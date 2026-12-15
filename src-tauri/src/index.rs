//! 文件索引：把所有索引库根目录的条目扫进内存，支持按名称/类型/标签快速搜索。
//!
//! 索引只是缓存：真正的元数据（标签）在各自的 `.folio/meta.json` 里，
//! 所以根目录整体搬走后重新添加 + 重建索引即可，标签不会丢。

use crate::library;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use tauri::{AppHandle, Emitter, Manager};
use walkdir::WalkDir;

const MAX_ENTRIES: usize = 500_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IndexEntry {
    pub path: String,
    pub name: String,
    pub lower: String,
    pub kind: String,
    pub size: u64,
    pub mtime: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct IndexFile {
    version: u32,
    built_at: i64,
    entries: Vec<IndexEntry>,
}

/// 写盘时借用同一份 Arc<Vec<IndexEntry>>，避免为了序列化再克隆 50 万条记录。
#[derive(Serialize)]
struct IndexFileRef<'a> {
    version: u32,
    built_at: i64,
    entries: &'a [IndexEntry],
}

#[derive(Debug, Clone, Serialize)]
pub struct SearchHit {
    pub path: String,
    pub name: String,
    pub kind: String,
    pub size: u64,
    pub mtime: i64,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct IndexStats {
    pub entries: usize,
    pub built_at: i64,
    pub scanning: bool,
    pub roots: usize,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize)]
struct IndexProgress {
    scanned: usize,
    roots_done: usize,
    roots_total: usize,
    done: bool,
    /// done=true 时表示索引是否已成功持久化；写盘失败不影响本次内存搜索。
    persisted: bool,
}

pub struct IndexState {
    /// 读锁只保护 Arc 指针；search 拿到 Arc 后立即释放读锁再扫描。
    pub entries: Arc<RwLock<Arc<Vec<IndexEntry>>>>,
    pub built_at: Arc<AtomicI64>,
    pub scanning: AtomicBool,
    pub truncated: AtomicBool,
    /// 串行化增量删除落盘，避免连续快速删除时旧快照覆盖新快照。
    persist_lock: Arc<Mutex<()>>,
}

impl IndexState {
    pub fn load(app: &AppHandle) -> Self {
        let entries = Arc::new(RwLock::new(Arc::new(Vec::new())));
        let built_at = Arc::new(AtomicI64::new(0));
        let state = Self {
            entries: Arc::clone(&entries),
            built_at: Arc::clone(&built_at),
            scanning: AtomicBool::new(false),
            truncated: AtomicBool::new(false),
            persist_lock: Arc::new(Mutex::new(())),
        };

        // 冷启动立即返回空索引；大 JSON 的读盘/反序列化放到后台线程，
        // 避免 50 万条记录把 setup 和首帧卡死。
        let app = app.clone();
        std::thread::spawn(move || {
            let Some(file) = read_index_file(&app) else {
                return;
            };
            let Ok(parsed) = serde_json::from_str::<IndexFile>(&file) else {
                return;
            };
            // 如果后台读盘期间用户已经触发了重建索引，丢弃这份过期快照。
            if built_at.load(Ordering::SeqCst) != 0 {
                return;
            }
            if let Ok(mut guard) = entries.write() {
                *guard = Arc::new(parsed.entries);
            }
            built_at.store(parsed.built_at, Ordering::SeqCst);
        });
        state
    }

    /// 删除文件 / 文件夹后，增量剔除全局搜索索引中的失效条目（含子树），
    /// 并异步重写 `file_index.json`，避免已删文件继续出现在搜索结果中。
    pub fn remove_paths(&self, app: &AppHandle, deleted_paths: &[String]) -> usize {
        if deleted_paths.is_empty() {
            return 0;
        }
        let current = match self.entries.read() {
            Ok(guard) => Arc::clone(&guard),
            Err(_) => return 0,
        };
        if current.is_empty() {
            return 0;
        }
        let Some(filtered) = filter_removed_entries(&current, deleted_paths) else {
            return 0;
        };
        let removed = current.len().saturating_sub(filtered.len());
        let next_arc = Arc::new(filtered);
        if let Ok(mut guard) = self.entries.write() {
            // 若在过滤期间索引尚未被重建替换，才写入；否则重新在最新快照上过滤一次。
            if Arc::ptr_eq(&guard, &current) {
                *guard = Arc::clone(&next_arc);
            } else if let Some(re_filtered) = filter_removed_entries(&guard, deleted_paths) {
                *guard = Arc::new(re_filtered);
            }
        }

        if !self.scanning.load(Ordering::SeqCst) && self.built_at.load(Ordering::SeqCst) > 0 {
            let file = index_file(app);
            let entries_ref = Arc::clone(&self.entries);
            let built_at_ref = Arc::clone(&self.built_at);
            let persist_lock = Arc::clone(&self.persist_lock);
            std::thread::Builder::new()
                .name("folio-index-prune".into())
                .spawn(move || {
                    let _guard = persist_lock.lock().unwrap_or_else(|e| e.into_inner());
                    let built_at = built_at_ref.load(Ordering::SeqCst);
                    if built_at <= 0 {
                        return;
                    }
                    let snapshot = match entries_ref.read() {
                        Ok(g) => Arc::clone(&g),
                        Err(_) => return,
                    };
                    let payload = IndexFileRef {
                        version: 1,
                        built_at,
                        entries: snapshot.as_slice(),
                    };
                    let _ = write_index_file(&file, &payload);
                })
                .ok();
        }
        removed
    }
}

/// 纯函数过滤：没有命中任何条目时返回 None，避免无谓克隆大索引数组。
fn filter_removed_entries(
    entries: &[IndexEntry],
    deleted_paths: &[String],
) -> Option<Vec<IndexEntry>> {
    let targets: Vec<String> = deleted_paths
        .iter()
        .map(|p| crate::thumb_manifest::normalize_source_path(p))
        .filter(|p| !p.is_empty())
        .collect();
    if targets.is_empty() || entries.is_empty() {
        return None;
    }
    let has_match = entries.iter().any(|entry| {
        let norm = crate::thumb_manifest::normalize_source_path(&entry.path);
        targets
            .iter()
            .any(|t| crate::thumb_manifest::path_matches_target(&norm, t))
    });
    if !has_match {
        return None;
    }
    let filtered = entries
        .iter()
        .filter(|entry| {
            let norm = crate::thumb_manifest::normalize_source_path(&entry.path);
            !targets
                .iter()
                .any(|t| crate::thumb_manifest::path_matches_target(&norm, t))
        })
        .cloned()
        .collect();
    Some(filtered)
}

fn index_file(app: &AppHandle) -> PathBuf {
    crate::app_paths::index_file_path(app)
}

/// 新版缓存位置优先；冷启动时兼容读取旧版 `%APPDATA%\com.folio.explorer\file_index.json`。
fn read_index_file(app: &AppHandle) -> Option<String> {
    let current = index_file(app);
    if let Ok(raw) = std::fs::read_to_string(&current) {
        return Some(raw);
    }
    let legacy = crate::app_paths::legacy_index_file_path(app);
    if legacy != current {
        if let Ok(raw) = std::fs::read_to_string(&legacy) {
            return Some(raw);
        }
    }
    None
}

/// 先写同目录临时文件并 sync，再原子替换旧索引；失败时旧索引保持不变。
fn write_index_file(file: &Path, payload: &IndexFileRef<'_>) -> Result<(), String> {
    let parent = file.parent().unwrap_or_else(|| Path::new("."));
    std::fs::create_dir_all(parent)
        .map_err(|e| format!("创建索引目录失败 {}: {}", parent.display(), e))?;
    // 清理上次中断留下的临时索引文件；正式索引不受影响。
    if let Ok(rd) = std::fs::read_dir(parent) {
        for entry in rd.flatten() {
            if entry
                .file_name()
                .to_string_lossy()
                .starts_with(".file_index.tmp-")
            {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }

    let mut tmp = parent.join(format!(
        ".file_index.tmp-{}-{}",
        std::process::id(),
        now_ms()
    ));
    let mut seq = 0u32;
    while tmp.exists() {
        seq = seq.saturating_add(1);
        tmp = parent.join(format!(
            ".file_index.tmp-{}-{}-{}",
            std::process::id(),
            now_ms(),
            seq
        ));
    }

    let result = (|| -> Result<(), String> {
        let out = std::fs::File::create(&tmp)
            .map_err(|e| format!("创建索引临时文件失败 {}: {}", tmp.display(), e))?;
        let mut writer = std::io::BufWriter::new(out);
        serde_json::to_writer(&mut writer, payload)
            .map_err(|e| format!("序列化索引失败: {}", e))?;
        writer
            .flush()
            .map_err(|e| format!("刷新索引临时文件失败: {}", e))?;
        writer
            .get_ref()
            .sync_all()
            .map_err(|e| format!("同步索引临时文件失败: {}", e))?;
        drop(writer);
        std::fs::rename(&tmp, file)
            .map_err(|e| format!("替换索引文件失败 {}: {}", file.display(), e))?;
        Ok(())
    })();

    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    result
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

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn modified_ms(meta: &std::fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn classify(name: &str) -> String {
    let ext = Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    crate::fs_ops::classify_extension(&ext).to_string()
}

fn build_index(app: &AppHandle, state: &IndexState) {
    if state.scanning.swap(true, Ordering::SeqCst) {
        return;
    }

    let roots = library::load_roots(app);
    let mut entries: Vec<IndexEntry> = Vec::new();
    let mut truncated = false;

    for (index, root) in roots.iter().enumerate() {
        let root_path = PathBuf::from(&root.path);
        if !root_path.is_dir() {
            continue;
        }
        for walker in WalkDir::new(&root_path)
            .follow_links(false)
            .into_iter()
            .filter_entry(|entry| {
                if entry.depth() == 0 || !entry.file_type().is_dir() {
                    return true;
                }
                let name = entry.file_name().to_string_lossy().to_string();
                !should_skip_dir(&name)
            })
        {
            let Ok(entry) = walker else { continue };
            if entries.len() >= MAX_ENTRIES {
                truncated = true;
                break;
            }
            let Some(meta) = entry.metadata().ok() else {
                continue;
            };
            let name = entry.file_name().to_string_lossy().to_string();
            let is_dir = meta.is_dir();
            entries.push(IndexEntry {
                path: entry.path().to_string_lossy().to_string(),
                name: name.clone(),
                lower: name.to_lowercase(),
                kind: if is_dir {
                    "folder".to_string()
                } else {
                    classify(&name)
                },
                size: if is_dir { 0 } else { meta.len() },
                mtime: modified_ms(&meta),
            });

            if entries.len() % 5000 == 0 {
                let _ = app.emit(
                    "folio-index-progress",
                    IndexProgress {
                        scanned: entries.len(),
                        roots_done: index,
                        roots_total: roots.len(),
                        done: false,
                        persisted: true,
                    },
                );
            }
        }
        if truncated {
            break;
        }
    }

    let built_at = now_ms();
    let entries = Arc::new(entries);
    // 先发布 built_at，再替换 entries：后台读盘的旧快照会据此放弃覆盖新索引。
    state.built_at.store(built_at, Ordering::SeqCst);
    if let Ok(mut guard) = state.entries.write() {
        *guard = Arc::clone(&entries);
    }
    state.truncated.store(truncated, Ordering::SeqCst);

    let payload = IndexFileRef {
        version: 1,
        built_at,
        entries: entries.as_slice(),
    };
    let file = index_file(app);
    let persisted = write_index_file(&file, &payload).is_ok();

    state.scanning.store(false, Ordering::SeqCst);
    let _ = app.emit(
        "folio-index-progress",
        IndexProgress {
            scanned: entries.len(),
            roots_done: roots.len(),
            roots_total: roots.len(),
            done: true,
            persisted,
        },
    );
}

#[tauri::command]
pub async fn rebuild_index(
    app: AppHandle,
    state: tauri::State<'_, IndexState>,
) -> Result<(), String> {
    if state.scanning.load(Ordering::SeqCst) {
        return Ok(());
    }
    // tauri::State 不能直接 move 进线程，这里用 AppHandle 重新取一次
    let app_clone = app.clone();
    std::thread::spawn(move || {
        if let Some(index_state) = app_clone.try_state::<IndexState>() {
            build_index(&app_clone, &index_state);
        }
    });
    Ok(())
}

#[tauri::command]
pub fn index_stats(app: AppHandle, state: tauri::State<'_, IndexState>) -> IndexStats {
    IndexStats {
        entries: state.entries.read().map(|e| e.len()).unwrap_or(0),
        built_at: state.built_at.load(Ordering::SeqCst),
        scanning: state.scanning.load(Ordering::SeqCst),
        roots: library::load_roots(&app).len(),
        truncated: state.truncated.load(Ordering::SeqCst),
    }
}

#[tauri::command]
pub async fn search_index(
    app: AppHandle,
    state: tauri::State<'_, IndexState>,
    query: String,
    limit: Option<usize>,
    kinds: Option<Vec<String>>,
    tag: Option<String>,
) -> Result<Vec<SearchHit>, String> {
    let q = query.trim().to_lowercase();
    let tag_filter = tag
        .map(|t| t.trim().to_lowercase())
        .filter(|t| !t.is_empty());
    let kind_filter: Option<Vec<String>> = kinds.filter(|k| !k.is_empty());
    let max = limit.unwrap_or(300).min(2000);

    let tag_map = if tag_filter.is_some() {
        library::load_tag_map(&app)
    } else {
        HashMap::new()
    };

    // 只克隆 Arc 指针，拿完立即释放读锁；后续全量扫描不阻塞 rebuild 写锁。
    let entries = {
        let guard = state.entries.read().map_err(|_| "索引锁失败".to_string())?;
        Arc::clone(&guard)
    };
    let mut hits: Vec<SearchHit> = Vec::new();

    for entry in entries.iter() {
        if let Some(kinds) = &kind_filter {
            if !kinds.iter().any(|k| k == &entry.kind) {
                continue;
            }
        }

        let name_match = !q.is_empty() && entry.lower.contains(&q);
        let path_match = !q.is_empty() && entry.path.to_lowercase().contains(&q);
        if !q.is_empty() && !name_match && !path_match {
            continue;
        }

        let tags = tag_map
            .get(&entry.path.to_lowercase())
            .map(|info| info.tags.clone())
            .unwrap_or_default();
        if let Some(need) = &tag_filter {
            if !tags.iter().any(|t| t.to_lowercase() == *need) {
                continue;
            }
        }

        hits.push(SearchHit {
            path: entry.path.clone(),
            name: entry.name.clone(),
            kind: entry.kind.clone(),
            size: entry.size,
            mtime: entry.mtime,
            tags,
        });
        if hits.len() >= max {
            break;
        }
    }

    hits.sort_by(|a, b| b.mtime.cmp(&a.mtime));
    Ok(hits)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("folio_index_{}_{}", label, nanos));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn sample_entry() -> IndexEntry {
        IndexEntry {
            path: "X:\\demo\\a.jpg".to_string(),
            name: "a.jpg".to_string(),
            lower: "a.jpg".to_string(),
            kind: "image".to_string(),
            size: 1024,
            mtime: 1700000000000,
        }
    }

    #[test]
    fn write_index_replaces_existing_file_atomically() {
        let dir = temp_dir("replace");
        let file = dir.join("file_index.json");
        std::fs::write(&file, b"old").unwrap();
        let entry = sample_entry();
        let payload = IndexFileRef {
            version: 1,
            built_at: 1700000000000,
            entries: std::slice::from_ref(&entry),
        };

        write_index_file(&file, &payload).unwrap();

        let raw = std::fs::read_to_string(&file).unwrap();
        let parsed: IndexFile = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed.entries.len(), 1);
        assert_eq!(parsed.entries[0].name, "a.jpg");
        assert!(
            std::fs::read_dir(&dir).unwrap().flatten().all(|e| !e
                .file_name()
                .to_string_lossy()
                .starts_with(".file_index.tmp")),
            "临时索引文件必须清理"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_index_failure_preserves_existing_target() {
        let dir = temp_dir("fail");
        // 目标是一个目录，rename 必然失败；旧“索引”目录必须保留。
        let file = dir.join("file_index.json");
        std::fs::create_dir(&file).unwrap();
        let entry = sample_entry();
        let payload = IndexFileRef {
            version: 1,
            built_at: 1700000000000,
            entries: std::slice::from_ref(&entry),
        };

        assert!(write_index_file(&file, &payload).is_err());
        assert!(file.is_dir());
        assert!(
            std::fs::read_dir(&dir).unwrap().flatten().all(|e| !e
                .file_name()
                .to_string_lossy()
                .starts_with(".file_index.tmp")),
            "失败后必须清理临时索引文件"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn filter_removed_entries_drops_exact_files_and_subtrees_only() {
        let mk = |path: &str| IndexEntry {
            path: path.to_string(),
            name: Path::new(path)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_string(),
            lower: path.to_lowercase(),
            kind: "image".to_string(),
            size: 10,
            mtime: 1,
        };
        let entries = vec![
            mk(r"X:\Photos\Album\a.jpg"),
            mk(r"X:\Photos\Album\Sub\b.jpg"),
            mk(r"X:\Photos\Album2\c.jpg"),
            mk(r"X:\Photos\single.jpg"),
        ];

        // 未命中时返回 None（不触发克隆与写盘）
        assert!(filter_removed_entries(&entries, &[r"Y:\Other".to_string()]).is_none());

        // 删除目录与单文件：精准移除子树与文件，保留同名长前缀 Album2
        let kept = filter_removed_entries(
            &entries,
            &[r"x:/photos/album".to_string(), r"X:\PHOTOS\SINGLE.JPG".to_string()],
        )
        .expect("should filter matched entries");
        let paths: Vec<&str> = kept.iter().map(|e| e.path.as_str()).collect();
        assert_eq!(paths, vec![r"X:\Photos\Album2\c.jpg"]);
    }
}
