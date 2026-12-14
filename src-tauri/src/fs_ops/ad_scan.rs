use super::*;
use crate::natural_sort::natural_cmp;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
// ---------------------------------------------------------------------------
// 广告文件扫描
// 用户在目录里右键「标记为广告」后，把文件名（小写）存到前端 localStorage；
// 扫描时把这些名字传进来，Rust 侧遍历目录找出同名文件，由前端确认后移入回收站。
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdPattern {
    pub pattern: String,
    #[serde(default)]
    pub contains: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdHit {
    pub path: String,
    pub name: String,
    pub parent: String,
    pub size: u64,
    pub modified_ms: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdScanReport {
    pub hits: Vec<AdHit>,
    pub scanned_dirs: usize,
    pub scanned_files: usize,
    pub truncated: bool,
    pub elapsed_ms: u64,
}

fn ad_name_matches(name_lower: &str, patterns: &[(String, bool)]) -> bool {
    patterns.iter().any(|(p, contains)| {
        if *contains {
            name_lower.contains(p)
        } else {
            name_lower == p
        }
    })
}

#[tauri::command]
pub async fn scan_ad_files(
    roots: Vec<String>,
    patterns: Vec<AdPattern>,
    max_depth: Option<usize>,
    max_results: Option<usize>,
) -> Result<AdScanReport, String> {
    tokio::task::spawn_blocking(move || scan_ad_files_sync(roots, patterns, max_depth, max_results))
        .await
        .map_err(|e| format!("任务失败: {}", e))?
}

fn scan_ad_files_sync(
    roots: Vec<String>,
    patterns: Vec<AdPattern>,
    max_depth: Option<usize>,
    max_results: Option<usize>,
) -> Result<AdScanReport, String> {
    use std::collections::VecDeque;

    let started = std::time::Instant::now();
    let budget = std::time::Duration::from_millis(20_000);
    let depth_limit = max_depth.unwrap_or(12);
    let result_limit = max_results.unwrap_or(2000);

    let prepared: Vec<(String, bool)> = patterns
        .into_iter()
        .filter_map(|p| {
            let trimmed = p.pattern.trim().to_lowercase();
            if trimmed.is_empty() {
                None
            } else {
                Some((trimmed, p.contains))
            }
        })
        .collect();

    let mut hits: Vec<AdHit> = Vec::new();
    let mut scanned_dirs = 0usize;
    let mut scanned_files = 0usize;
    let mut truncated = false;

    if prepared.is_empty() {
        return Ok(AdScanReport {
            hits,
            scanned_dirs,
            scanned_files,
            truncated,
            elapsed_ms: 0,
        });
    }

    'roots: for root in roots {
        let root_path = PathBuf::from(&root);
        if !root_path.is_dir() {
            continue;
        }
        let mut queue: VecDeque<(PathBuf, usize)> = VecDeque::from([(root_path, 0usize)]);
        while let Some((dir, depth)) = queue.pop_front() {
            if started.elapsed() > budget {
                truncated = true;
                break 'roots;
            }
            scanned_dirs += 1;
            let Ok(rd) = fs::read_dir(&dir) else { continue };
            for entry_res in rd {
                let Ok(entry) = entry_res else { continue };
                let Ok(ft) = entry.file_type() else { continue };
                if ft.is_symlink() {
                    continue;
                }
                if ft.is_dir() {
                    let name = entry.file_name().to_string_lossy().to_string();
                    if should_skip_dir_name(&name) {
                        continue;
                    }
                    let name_lower = name.to_lowercase();
                    // 广告文件夹命中后整目录记一条，不再钻取其内部文件，
                    // 避免同一个广告目录被拆成成百上千条子文件命中。
                    if ad_name_matches(&name_lower, &prepared) {
                        let meta = entry.metadata().ok();
                        hits.push(AdHit {
                            path: normalize_path_string(&entry.path()),
                            name,
                            parent: compute_parent_path(&entry.path()).unwrap_or_default(),
                            size: 0,
                            modified_ms: meta.as_ref().map(modified_ms_from_meta).unwrap_or(0),
                        });
                        if hits.len() >= result_limit {
                            truncated = true;
                            break 'roots;
                        }
                        continue;
                    }
                    if depth + 1 > depth_limit {
                        continue;
                    }
                    queue.push_back((entry.path(), depth + 1));
                } else if ft.is_file() {
                    scanned_files += 1;
                    let name = entry.file_name().to_string_lossy().to_string();
                    let name_lower = name.to_lowercase();
                    if !ad_name_matches(&name_lower, &prepared) {
                        continue;
                    }
                    let meta = entry.metadata().ok();
                    hits.push(AdHit {
                        path: normalize_path_string(&entry.path()),
                        name,
                        parent: compute_parent_path(&entry.path()).unwrap_or_default(),
                        size: meta.as_ref().map(|m| m.len()).unwrap_or(0),
                        modified_ms: meta.as_ref().map(modified_ms_from_meta).unwrap_or(0),
                    });
                    if hits.len() >= result_limit {
                        truncated = true;
                        break 'roots;
                    }
                }
            }
        }
    }

    hits.sort_by(|a, b| {
        natural_cmp(&a.parent, &b.parent).then_with(|| natural_cmp(&a.name, &b.name))
    });

    Ok(AdScanReport {
        hits,
        scanned_dirs,
        scanned_files,
        truncated,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};
    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("folio_test_{}_{}", label, nanos));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn test_scan_ad_files_exact_and_contains() {
        let root = make_temp_dir("adscan");
        let pack = root.join("set01");
        let nested = pack.join("inner");
        fs::create_dir_all(&nested).unwrap();
        fs::write(pack.join("example-ad-page.url"), b"http://ad").unwrap();
        fs::write(nested.join("更多套图-点击进入.txt"), b"ad").unwrap();
        fs::write(pack.join("001.jpg"), vec![0u8; 32]).unwrap();
        fs::write(nested.join("normal.txt"), b"keep").unwrap();

        let patterns = vec![
            AdPattern {
                pattern: "example-ad-page.url".into(),
                contains: false,
            },
            AdPattern {
                pattern: "更多套图".into(),
                contains: true,
            },
            // 大小写不敏感
            AdPattern {
                pattern: "NORMAL.TXT".into(),
                contains: false,
            },
        ];

        let report = scan_ad_files_sync(
            vec![root.to_string_lossy().into()],
            patterns,
            Some(6),
            Some(100),
        )
        .unwrap();

        let names: Vec<String> = report.hits.iter().map(|h| h.name.clone()).collect();
        assert_eq!(names.len(), 3, "命中: {:?}", names);
        assert!(names.iter().any(|n| n == "example-ad-page.url"));
        assert!(names.iter().any(|n| n.contains("更多套图")));
        assert!(names.iter().any(|n| n == "normal.txt"));
        assert!(!report.truncated);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_scan_ad_folders_hit_directory_and_skip_children() {
        let root = make_temp_dir("adscan_folder");
        let ad_dir = root.join("广告合集");
        fs::create_dir_all(&ad_dir).unwrap();
        fs::write(ad_dir.join("inside.txt"), b"should not be scanned").unwrap();

        let patterns = vec![
            AdPattern {
                pattern: "广告".into(),
                contains: true,
            },
            // 若错误地钻取广告目录，这个内部文件也会命中；用 0 命中断言没有下钻。
            AdPattern {
                pattern: "inside.txt".into(),
                contains: false,
            },
        ];

        let report = scan_ad_files_sync(
            vec![root.to_string_lossy().into()],
            patterns,
            Some(6),
            Some(100),
        )
        .unwrap();

        assert_eq!(report.hits.len(), 1, "命中: {:?}", report.hits);
        let hit = &report.hits[0];
        assert_eq!(hit.name, "广告合集");
        assert_eq!(hit.size, 0);
        assert_eq!(report.scanned_files, 0, "不应扫描广告目录内部文件");
        assert!(!report.truncated);

        let _ = fs::remove_dir_all(&root);
    }
}
