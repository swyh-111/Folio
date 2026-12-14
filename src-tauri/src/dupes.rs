//! 重复文件 / 重复组图文件夹扫描。
//!
//! - 文件去重：按大小分组 → 首尾各 128 KB 指纹 → 指尖重合再算一次整文件指纹。
//!   对图片/视频这种大文件，读首尾比读整文件快一个数量级，误判率极低。
//! - 文件夹去重：按关键词（留空时匹配全部子文件夹）挑出候选目录，
//!   用「文件名+大小的排序列表」做签名，签名相同即视为同一组图。

use serde::Serialize;
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use walkdir::WalkDir;
use xxhash_rust::xxh3::xxh3_64;

const HEAD_TAIL_BYTES: u64 = 128 * 1024;
const MAX_SCAN_FILES: usize = 300_000;
const SCAN_BUDGET: Duration = Duration::from_secs(45);

#[derive(Debug, Clone, Serialize)]
pub struct DupFile {
    pub path: String,
    pub size: u64,
    pub mtime: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct DupFileGroup {
    pub size: u64,
    pub files: Vec<DupFile>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DupFileReport {
    pub groups: Vec<DupFileGroup>,
    pub scanned: usize,
    pub truncated: bool,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct DupFolder {
    pub path: String,
    pub file_count: usize,
    pub total_size: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct DupFolderGroup {
    pub signature: String,
    pub file_count: usize,
    pub total_size: u64,
    pub dirs: Vec<DupFolder>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DupFolderReport {
    pub groups: Vec<DupFolderGroup>,
    pub candidates: usize,
    pub truncated: bool,
    pub elapsed_ms: u64,
}

fn should_skip_dir(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        ".folio"
            | ".git"
            | "node_modules"
            | "$recycle.bin"
            | "system volume information"
            | ".trash"
    )
}

fn modified_ms(meta: &std::fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 首 128 KB + 尾 128 KB 的 64 位指纹
fn edge_fingerprint(path: &Path, size: u64, started: Instant, budget: Duration) -> Option<u64> {
    if started.elapsed() > budget {
        return None;
    }
    let mut file = File::open(path).ok()?;
    let mut head = vec![0u8; HEAD_TAIL_BYTES.min(size) as usize];
    file.read_exact(&mut head).ok()?;

    let tail_len = HEAD_TAIL_BYTES.min(size) as usize;
    let mut tail = vec![0u8; tail_len];
    if size > HEAD_TAIL_BYTES {
        file.seek(SeekFrom::Start(size - HEAD_TAIL_BYTES)).ok()?;
        file.read_exact(&mut tail).ok()?;
    }

    head.extend_from_slice(&tail);
    Some(xxh3_64(&head))
}

fn full_fingerprint(path: &Path, started: Instant, budget: Duration) -> Option<u64> {
    let mut file = File::open(path).ok()?;
    let mut hasher = xxhash_rust::xxh3::Xxh3::new();
    let mut buf = vec![0u8; 1024 * 1024];
    loop {
        // 大文件整文件哈希是最容易「假死」的阶段：每读 1 MB 都检查预算。
        if started.elapsed() > budget {
            return None;
        }
        let read = file.read(&mut buf).ok()?;
        if read == 0 {
            break;
        }
        hasher.update(&buf[..read]);
    }
    Some(hasher.digest())
}

#[tauri::command]
pub async fn scan_duplicate_files(
    roots: Vec<String>,
    max_depth: Option<usize>,
    min_size: Option<u64>,
) -> Result<DupFileReport, String> {
    tokio::task::spawn_blocking(move || {
        scan_duplicate_files_sync(roots, max_depth.unwrap_or(16), min_size.unwrap_or(1024))
    })
    .await
    .map_err(|e| format!("任务失败: {}", e))?
}

fn scan_duplicate_files_sync(
    roots: Vec<String>,
    max_depth: usize,
    min_size: u64,
) -> Result<DupFileReport, String> {
    scan_duplicate_files_sync_with_budget(roots, max_depth, min_size, SCAN_BUDGET)
}

fn scan_duplicate_files_sync_with_budget(
    roots: Vec<String>,
    max_depth: usize,
    min_size: u64,
    budget: Duration,
) -> Result<DupFileReport, String> {
    let started = Instant::now();
    let mut by_size: HashMap<u64, Vec<(String, i64)>> = HashMap::new();
    let mut scanned = 0usize;
    let mut truncated = false;

    'roots: for root in &roots {
        let root_path = PathBuf::from(root);
        if !root_path.is_dir() {
            continue;
        }
        for walker in WalkDir::new(&root_path)
            .max_depth(max_depth)
            .follow_links(false)
            .into_iter()
            .filter_entry(|entry| {
                if entry.depth() == 0 || !entry.file_type().is_dir() {
                    return true;
                }
                !should_skip_dir(&entry.file_name().to_string_lossy())
            })
        {
            if started.elapsed() > budget || scanned >= MAX_SCAN_FILES {
                truncated = true;
                break 'roots;
            }
            let Ok(entry) = walker else { continue };
            let Ok(meta) = entry.metadata() else { continue };
            if !meta.is_file() || meta.len() < min_size {
                continue;
            }
            if crate::fs_ops::skip_cloud_placeholders_enabled()
                && crate::fs_ops::is_cloud_placeholder_meta(&meta)
            {
                continue;
            }
            scanned += 1;
            by_size.entry(meta.len()).or_default().push((
                entry.path().to_string_lossy().to_string(),
                modified_ms(&meta),
            ));
        }
    }

    let mut groups: Vec<DupFileGroup> = Vec::new();
    'groups: for (size, files) in by_size {
        if files.len() < 2 {
            continue;
        }
        if started.elapsed() > budget {
            truncated = true;
            break;
        }

        // 第二层：首尾指纹（每次读取前检查预算）
        let mut by_edge: HashMap<u64, Vec<(String, i64)>> = HashMap::new();
        for (path, mtime) in files {
            if started.elapsed() > budget {
                truncated = true;
                break 'groups;
            }
            if let Some(hash) = edge_fingerprint(Path::new(&path), size, started, budget) {
                by_edge.entry(hash).or_default().push((path, mtime));
            }
        }

        for (_, candidates) in by_edge {
            if candidates.len() < 2 {
                continue;
            }
            // 第三层：整文件指纹，排除「大小 + 首尾相同但中间不同」的极端情况
            let mut by_full: HashMap<u64, Vec<(String, i64)>> = HashMap::new();
            for (path, mtime) in candidates {
                if started.elapsed() > budget {
                    truncated = true;
                    break 'groups;
                }
                if let Some(hash) = full_fingerprint(Path::new(&path), started, budget) {
                    by_full.entry(hash).or_default().push((path, mtime));
                }
            }
            for (_, same) in by_full {
                if started.elapsed() > budget {
                    truncated = true;
                    break 'groups;
                }
                if same.len() < 2 {
                    continue;
                }
                groups.push(DupFileGroup {
                    size,
                    files: same
                        .into_iter()
                        .map(|(path, mtime)| DupFile { path, size, mtime })
                        .collect(),
                });
            }
        }
    }

    groups.sort_by(|a, b| {
        let waste_a = a.size * (a.files.len() as u64 - 1);
        let waste_b = b.size * (b.files.len() as u64 - 1);
        waste_b.cmp(&waste_a)
    });

    Ok(DupFileReport {
        groups,
        scanned,
        truncated,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

#[tauri::command]
pub async fn scan_duplicate_folders(
    root: String,
    keywords: Vec<String>,
    max_depth: Option<usize>,
) -> Result<DupFolderReport, String> {
    tokio::task::spawn_blocking(move || {
        scan_duplicate_folders_sync(root, keywords, max_depth.unwrap_or(5))
    })
    .await
    .map_err(|e| format!("任务失败: {}", e))?
}

fn folder_signature(path: &Path) -> Option<(String, usize, u64)> {
    let mut items: Vec<String> = Vec::new();
    let mut total = 0u64;
    let mut count = 0usize;

    for walker in WalkDir::new(path)
        .max_depth(6)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| {
            if entry.depth() == 0 || !entry.file_type().is_dir() {
                return true;
            }
            !should_skip_dir(&entry.file_name().to_string_lossy())
        })
    {
        let Ok(entry) = walker else { continue };
        if !entry.file_type().is_file() {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        count += 1;
        total += meta.len();
        let rel = entry
            .path()
            .strip_prefix(path)
            .unwrap_or(entry.path())
            .to_string_lossy()
            .to_lowercase();
        items.push(format!("{}|{}", rel, meta.len()));
        if items.len() >= 3000 {
            break;
        }
    }

    if count == 0 {
        return None;
    }

    items.sort();
    let joined = items.join("\n");
    let hash = xxh3_64(joined.as_bytes());
    Some((format!("{:016x}", hash), count, total))
}

fn scan_duplicate_folders_sync(
    root: String,
    keywords: Vec<String>,
    max_depth: usize,
) -> Result<DupFolderReport, String> {
    let started = Instant::now();
    let root_path = PathBuf::from(&root);
    if !root_path.is_dir() {
        return Err("扫描根目录无效".to_string());
    }
    let lowered: Vec<String> = keywords
        .into_iter()
        .map(|k| k.trim().to_lowercase())
        .filter(|k| !k.is_empty())
        .collect();

    let mut candidates: Vec<PathBuf> = Vec::new();
    for walker in WalkDir::new(&root_path)
        .min_depth(1)
        .max_depth(max_depth)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| {
            if entry.depth() == 0 || !entry.file_type().is_dir() {
                return true;
            }
            !should_skip_dir(&entry.file_name().to_string_lossy())
        })
    {
        let Ok(entry) = walker else { continue };
        if !entry.file_type().is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_lowercase();
        if lowered.is_empty() || lowered.iter().any(|keyword| name.contains(keyword)) {
            candidates.push(entry.path().to_path_buf());
        }
        if candidates.len() >= 5000 {
            break;
        }
    }

    let mut by_signature: HashMap<String, Vec<DupFolder>> = HashMap::new();
    let mut meta_by_signature: HashMap<String, (usize, u64)> = HashMap::new();
    let mut truncated = false;
    for candidate in &candidates {
        if started.elapsed() > SCAN_BUDGET {
            truncated = true;
            break;
        }
        let Some((signature, count, total)) = folder_signature(candidate) else {
            continue;
        };
        meta_by_signature.insert(signature.clone(), (count, total));
        by_signature.entry(signature).or_default().push(DupFolder {
            path: candidate.to_string_lossy().to_string(),
            file_count: count,
            total_size: total,
        });
    }

    let mut groups: Vec<DupFolderGroup> = by_signature
        .into_iter()
        .filter(|(_, dirs)| dirs.len() > 1)
        .map(|(signature, dirs)| {
            let (file_count, total_size) =
                meta_by_signature.get(&signature).copied().unwrap_or((0, 0));
            DupFolderGroup {
                signature,
                file_count,
                total_size,
                dirs,
            }
        })
        .collect();

    groups.sort_by(|a, b| b.total_size.cmp(&a.total_size));

    Ok(DupFolderReport {
        groups,
        candidates: candidates.len(),
        truncated,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_dir(label: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("folio_dup_{}_{}", label, nanos));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn duplicate_files_are_grouped_by_content_not_name() {
        let root = temp_dir("files");
        fs::write(root.join("a.jpg"), vec![7u8; 4096]).unwrap();
        fs::write(root.join("b.jpg"), vec![7u8; 4096]).unwrap();
        fs::write(root.join("c.jpg"), vec![9u8; 4096]).unwrap();
        fs::write(root.join("tiny.txt"), b"x").unwrap();

        let report = scan_duplicate_files_sync(vec![root.to_string_lossy().into()], 4, 1).unwrap();
        assert_eq!(report.groups.len(), 1);
        let mut names: Vec<String> = report.groups[0]
            .files
            .iter()
            .map(|file| {
                Path::new(&file.path)
                    .file_name()
                    .unwrap()
                    .to_string_lossy()
                    .to_string()
            })
            .collect();
        names.sort();
        assert_eq!(names, vec!["a.jpg", "b.jpg"]);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn duplicate_scan_respects_hash_budget_and_marks_truncated() {
        let root = temp_dir("budget");
        fs::write(root.join("a.jpg"), vec![1u8; 4096]).unwrap();
        fs::write(root.join("b.jpg"), vec![1u8; 4096]).unwrap();

        let started = Instant::now();
        let report = scan_duplicate_files_sync_with_budget(
            vec![root.to_string_lossy().into()],
            4,
            1,
            Duration::ZERO,
        )
        .unwrap();
        assert!(report.truncated, "预算耗尽必须标记 truncated");
        assert!(started.elapsed() < Duration::from_secs(5));
        // 预算为 0 时连目录枚举都应立即退出，不能继续做哈希。
        assert!(report.groups.is_empty());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn duplicate_set_folders_are_grouped_by_signature() {
        let root = temp_dir("folders");
        for name in ["套图A", "套图B"] {
            let dir = root.join(name);
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join("001.jpg"), vec![1u8; 2048]).unwrap();
            fs::write(dir.join("002.jpg"), vec![2u8; 2048]).unwrap();
            fs::write(dir.join("readme.txt"), b"same").unwrap();
        }
        // 名字命中关键词但内容不同的第三组
        let other = root.join("套图C");
        fs::create_dir_all(&other).unwrap();
        fs::write(other.join("001.jpg"), vec![3u8; 2048]).unwrap();

        let report =
            scan_duplicate_folders_sync(root.to_string_lossy().into(), vec!["套图".to_string()], 3)
                .unwrap();

        assert_eq!(report.candidates, 3);
        assert_eq!(report.groups.len(), 1);
        assert_eq!(report.groups[0].dirs.len(), 2);
        assert_eq!(report.groups[0].file_count, 3);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn empty_keywords_scans_all_subfolders() {
        let root = temp_dir("folders_empty_kw");
        for name in ["组图A", "组图B"] {
            let dir = root.join(name);
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join("001.jpg"), vec![1u8; 1024]).unwrap();
        }
        let other = root.join("其他目录");
        fs::create_dir_all(&other).unwrap();
        fs::write(other.join("999.jpg"), vec![9u8; 512]).unwrap();

        let report = scan_duplicate_folders_sync(root.to_string_lossy().into(), vec![], 3).unwrap();
        assert_eq!(report.candidates, 3);
        assert_eq!(report.groups.len(), 1);
        assert_eq!(report.groups[0].dirs.len(), 2);

        let _ = fs::remove_dir_all(&root);
    }
}
