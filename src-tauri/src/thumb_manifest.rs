//! 缩略图反向索引表：维护「原文件路径 → 缩略图缓存文件名列表」，
//! 让删除文件/文件夹时可以精准清除内存与磁盘上对应的缩略图（含多尺寸、多截帧）。
//!
//! 落盘策略与 `folder_stat_store` 一致：单后台线程启动懒加载 + 4 秒防抖原子写盘 + 退出前 flush，
//! 放在 `Folio缓存\index\thumb_manifest.json`，不污染 `thumbnails\` 目录，迁移缓存位置时自动随行。

use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

const MANIFEST_VERSION: u32 = 1;
const FLUSH_DEBOUNCE: Duration = Duration::from_millis(4000);
const EXIT_FLUSH_TIMEOUT: Duration = Duration::from_millis(1500);
/// 保护性上限：防止异常或损坏文件导致启动读盘占满内存。
const MAX_MANIFEST_FILE_BYTES: u64 = 32 * 1024 * 1024;

#[derive(serde::Deserialize)]
struct ManifestFile {
    version: u32,
    entries: HashMap<String, Vec<String>>,
}

#[derive(serde::Serialize)]
struct ManifestFileRef<'a> {
    version: u32,
    entries: &'a HashMap<String, Vec<String>>,
}

/// 统一原文件路径键：去掉 Windows 扩展长度前缀、反斜杠转正斜杠、小写化、去尾斜杠（盘符根 `c:/` 保留）。
pub(crate) fn normalize_source_path(raw: &str) -> String {
    let mut s = raw.trim().replace('\\', "/");
    if let Some(unc) = s
        .strip_prefix("//?/UNC/")
        .or_else(|| s.strip_prefix("//?/unc/"))
    {
        s = format!("//{}", unc);
    } else if let Some(stripped) = s.strip_prefix("//?/") {
        s = stripped.to_string();
    }
    s = s.to_lowercase();
    while s.len() > 1 && s.ends_with('/') && !(s.len() == 3 && s.as_bytes()[1] == b':') {
        s.pop();
    }
    let b = s.as_bytes();
    if b.len() == 2 && b[0].is_ascii_alphabetic() && b[1] == b':' {
        s.push('/');
    }
    s
}

/// 判断已归一化的候选路径 `candidate_norm` 是否等于或位于被删路径 `deleted_norm` 之内。
/// 严格要求目录分隔符边界：`c:/photos` 不会误匹配 `c:/photos2/a.jpg`。
pub(crate) fn path_matches_target(candidate_norm: &str, deleted_norm: &str) -> bool {
    if deleted_norm.is_empty() {
        return false;
    }
    if candidate_norm == deleted_norm {
        return true;
    }
    if deleted_norm.ends_with('/') {
        candidate_norm.starts_with(deleted_norm)
    } else {
        candidate_norm.starts_with(deleted_norm)
            && candidate_norm.as_bytes().get(deleted_norm.len()) == Some(&b'/')
    }
}

#[derive(Default)]
pub(crate) struct ThumbManifest {
    entries: HashMap<String, Vec<String>>,
}

impl ThumbManifest {
    pub(crate) fn record(&mut self, source_path: &str, cache_key: &str) -> bool {
        let norm = normalize_source_path(source_path);
        if norm.is_empty() || cache_key.is_empty() {
            return false;
        }
        let keys = self.entries.entry(norm).or_default();
        if keys.iter().any(|k| k == cache_key) {
            return false;
        }
        keys.push(cache_key.to_string());
        true
    }

    /// 移除被删路径（含文件夹子树）对应的所有记录，返回需要清理的去重缩略图缓存文件名列表。
    pub(crate) fn remove_paths(&mut self, deleted_paths: &[String]) -> Vec<String> {
        let targets: Vec<String> = deleted_paths
            .iter()
            .map(|p| normalize_source_path(p))
            .filter(|p| !p.is_empty())
            .collect();
        if targets.is_empty() || self.entries.is_empty() {
            return Vec::new();
        }
        let matched_sources: Vec<String> = self
            .entries
            .keys()
            .filter(|src| targets.iter().any(|t| path_matches_target(src, t)))
            .cloned()
            .collect();
        if matched_sources.is_empty() {
            return Vec::new();
        }
        let mut removed_keys: HashSet<String> = HashSet::new();
        for src in matched_sources {
            if let Some(keys) = self.entries.remove(&src) {
                removed_keys.extend(keys);
            }
        }
        removed_keys.into_iter().collect()
    }

    /// 磁盘缓存按上限 LRU 淘汰后同步剔除已删除的缩略图文件名，避免映射表无限膨胀。
    pub(crate) fn remove_cache_keys(&mut self, removed_keys: &HashSet<String>) -> bool {
        if removed_keys.is_empty() || self.entries.is_empty() {
            return false;
        }
        let mut changed = false;
        self.entries.retain(|_, keys| {
            let before = keys.len();
            keys.retain(|k| !removed_keys.contains(k));
            if keys.len() != before {
                changed = true;
            }
            !keys.is_empty()
        });
        changed
    }

    pub(crate) fn clear(&mut self) -> bool {
        if self.entries.is_empty() {
            return false;
        }
        self.entries.clear();
        true
    }

    /// 启动懒加载时合并磁盘镜像，不覆盖启动期间新登记的条目。
    pub(crate) fn import_entries(&mut self, loaded: HashMap<String, Vec<String>>) {
        for (raw_source, keys) in loaded {
            let norm = normalize_source_path(&raw_source);
            if norm.is_empty() {
                continue;
            }
            let slot = self.entries.entry(norm).or_default();
            for key in keys {
                if !key.is_empty() && !slot.iter().any(|k| k == &key) {
                    slot.push(key);
                }
            }
            if slot.is_empty() {
                self.entries.remove(&normalize_source_path(&raw_source));
            }
        }
    }

    pub(crate) fn snapshot(&self) -> HashMap<String, Vec<String>> {
        self.entries.clone()
    }
}

struct StoreState {
    path: Option<PathBuf>,
    revision: u64,
    flushed_revision: u64,
    flush_now: bool,
}

static MANIFEST: OnceLock<Mutex<ThumbManifest>> = OnceLock::new();
static STORE: OnceLock<(Mutex<StoreState>, Condvar)> = OnceLock::new();

pub(crate) fn manifest() -> &'static Mutex<ThumbManifest> {
    MANIFEST.get_or_init(|| Mutex::new(ThumbManifest::default()))
}

fn store() -> &'static (Mutex<StoreState>, Condvar) {
    STORE.get_or_init(|| {
        (
            Mutex::new(StoreState {
                path: None,
                revision: 0,
                flushed_revision: 0,
                flush_now: false,
            }),
            Condvar::new(),
        )
    })
}

fn lock_store() -> std::sync::MutexGuard<'static, StoreState> {
    store()
        .0
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

pub fn init(path: PathBuf) {
    {
        let mut state = lock_store();
        state.path = Some(path);
    }
    std::thread::Builder::new()
        .name("thumb-manifest-store".into())
        .spawn(writer_loop)
        .ok();
}

pub fn set_path(path: PathBuf) {
    let (lock, cvar) = store();
    let mut state = lock
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    state.path = Some(path);
    state.revision = state.revision.wrapping_add(1);
    cvar.notify_all();
}

pub fn mark_dirty() {
    let (lock, cvar) = store();
    {
        let mut state = lock
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        state.revision = state.revision.wrapping_add(1);
    }
    cvar.notify_all();
}

pub fn flush() {
    let (lock, cvar) = store();
    let mut state = lock
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if state.path.is_none() || state.flushed_revision == state.revision {
        return;
    }
    state.flush_now = true;
    let revision = state.revision;
    cvar.notify_all();
    let deadline = Instant::now() + EXIT_FLUSH_TIMEOUT;
    while state.flushed_revision < revision {
        let Some(rest) = deadline.checked_duration_since(Instant::now()) else {
            break;
        };
        let (guard, _) = cvar
            .wait_timeout(state, rest)
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        state = guard;
        if state.path.is_none() {
            break;
        }
    }
}

pub fn record(source_path: &Path, cache_key: &str) {
    let changed = manifest()
        .lock()
        .map(|mut guard| guard.record(&source_path.to_string_lossy(), cache_key))
        .unwrap_or(false);
    if changed {
        mark_dirty();
    }
}

pub fn remove_paths(deleted_paths: &[String]) -> Vec<String> {
    let keys = manifest()
        .lock()
        .map(|mut guard| guard.remove_paths(deleted_paths))
        .unwrap_or_default();
    if !keys.is_empty() {
        mark_dirty();
    }
    keys
}

pub fn remove_cache_keys(removed_keys: &HashSet<String>) {
    let changed = manifest()
        .lock()
        .map(|mut guard| guard.remove_cache_keys(removed_keys))
        .unwrap_or(false);
    if changed {
        mark_dirty();
    }
}

pub fn clear() {
    let changed = manifest()
        .lock()
        .map(|mut guard| guard.clear())
        .unwrap_or(false);
    if changed {
        mark_dirty();
    }
}

fn writer_loop() {
    let cvar = &store().1;
    let path = match lock_store().path.clone() {
        Some(path) => path,
        None => return,
    };

    if let Some(entries) = load_file(&path) {
        if let Ok(mut guard) = manifest().lock() {
            guard.import_entries(entries);
        }
    }

    loop {
        let path = {
            let mut state = lock_store();
            while state.flushed_revision == state.revision {
                state = cvar
                    .wait(state)
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
            }
            let Some(path) = state.path.clone() else {
                return;
            };
            if !state.flush_now {
                let deadline = Instant::now() + FLUSH_DEBOUNCE;
                while !state.flush_now {
                    let Some(rest) = deadline.checked_duration_since(Instant::now()) else {
                        break;
                    };
                    let (guard, _) = cvar
                        .wait_timeout(state, rest)
                        .unwrap_or_else(|poisoned| poisoned.into_inner());
                    state = guard;
                }
            }
            state.flush_now = false;
            path
        };

        let revision = lock_store().revision;
        let snapshot = manifest()
            .lock()
            .map(|guard| guard.snapshot())
            .unwrap_or_default();
        write_file(&path, &snapshot);

        let mut state = lock_store();
        state.flushed_revision = revision;
        cvar.notify_all();
    }
}

pub(crate) fn load_file(path: &Path) -> Option<HashMap<String, Vec<String>>> {
    let meta = fs::metadata(path).ok()?;
    if meta.len() > MAX_MANIFEST_FILE_BYTES {
        return None;
    }
    let bytes = fs::read(path).ok()?;
    let parsed: ManifestFile = serde_json::from_slice(&bytes).ok()?;
    if parsed.version != MANIFEST_VERSION {
        return None;
    }
    Some(parsed.entries)
}

pub(crate) fn write_file(path: &Path, entries: &HashMap<String, Vec<String>>) -> bool {
    let result = (|| -> std::io::Result<()> {
        let parent = path.parent().unwrap_or_else(|| Path::new("."));
        fs::create_dir_all(parent)?;
        let tmp = PathBuf::from(format!("{}.tmp-{}", path.display(), std::process::id()));
        let res = (|| -> std::io::Result<()> {
            let mut writer = BufWriter::new(File::create(&tmp)?);
            serde_json::to_writer(
                &mut writer,
                &ManifestFileRef {
                    version: MANIFEST_VERSION,
                    entries,
                },
            )?;
            writer.flush()?;
            drop(writer);
            fs::rename(&tmp, path)
        })();
        if res.is_err() {
            let _ = fs::remove_file(&tmp);
        }
        res
    })();
    result.is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_path(label: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("folio_thumb_manifest_{}_{}.json", label, nanos))
    }

    #[test]
    fn normalize_and_prefix_match_respect_directory_boundaries() {
        assert_eq!(normalize_source_path(r"\\?\C:\Photos\Sub\"), "c:/photos/sub");
        assert_eq!(normalize_source_path(r"\\?\UNC\server\share\a\"), "//server/share/a");
        assert_eq!(normalize_source_path(r"C:\"), "c:/");
        assert_eq!(normalize_source_path("c:"), "c:/");

        assert!(path_matches_target("c:/photos/a.jpg", "c:/photos/a.jpg"));
        assert!(path_matches_target("c:/photos/sub/a.jpg", "c:/photos"));
        assert!(!path_matches_target("c:/photos2/a.jpg", "c:/photos"));
        assert!(path_matches_target("c:/a.jpg", "c:/"));
    }

    #[test]
    fn manifest_records_dedupes_and_evicts_files_and_subtrees() {
        let mut m = ThumbManifest::default();
        assert!(m.record(r"D:\Album\a.jpg", "k1_480.jpg"));
        assert!(!m.record(r"d:/album/A.JPG", "k1_480.jpg"));
        assert!(m.record(r"D:\Album\a.jpg", "k1_256.jpg"));
        assert!(m.record(r"D:\Album\Sub\b.jpg", "k2_480.jpg"));
        assert!(m.record(r"D:\Album2\c.jpg", "k3_480.jpg"));

        // 单文件删除只清该文件对应的全部尺寸缩略图
        let mut removed = m.remove_paths(&[r"d:/album/a.jpg".to_string()]);
        removed.sort();
        assert_eq!(removed, vec!["k1_256.jpg", "k1_480.jpg"]);
        assert_eq!(m.entries.len(), 2);

        // 文件夹删除清理整个子树，但绝不误删同名长前缀目录 D:\Album2
        let removed_dir = m.remove_paths(&[r"D:\Album".to_string()]);
        assert_eq!(removed_dir, vec!["k2_480.jpg"]);
        assert_eq!(m.entries.len(), 1);
        assert!(m.entries.contains_key("d:/album2/c.jpg"));
    }

    #[test]
    fn remove_cache_keys_prunes_empty_sources() {
        let mut m = ThumbManifest::default();
        m.record(r"D:\a.jpg", "k1.jpg");
        m.record(r"D:\a.jpg", "k2.jpg");
        m.record(r"D:\b.jpg", "k3.jpg");

        let pruned: HashSet<String> = ["k1.jpg".to_string(), "k3.jpg".to_string()]
            .into_iter()
            .collect();
        assert!(m.remove_cache_keys(&pruned));
        assert_eq!(m.entries.len(), 1);
        assert_eq!(m.entries.get("d:/a.jpg").unwrap(), &vec!["k2.jpg".to_string()]);
        assert!(!m.remove_cache_keys(&pruned));
    }

    #[test]
    fn write_and_load_round_trips_and_rejects_corrupt_files() {
        let path = temp_path("roundtrip");
        let mut m = ThumbManifest::default();
        m.record(r"D:\x\1.jpg", "aaa_480.jpg");
        m.record(r"D:\x\1.jpg", "bbb_256.jpg");

        assert!(write_file(&path, &m.snapshot()));
        let loaded = load_file(&path).expect("manifest should load");
        assert_eq!(loaded.get("d:/x/1.jpg").unwrap().len(), 2);

        fs::write(&path, b"{ broken").unwrap();
        assert!(load_file(&path).is_none());

        fs::write(&path, br#"{"version":99,"entries":{}}"#).unwrap();
        assert!(load_file(&path).is_none());

        let _ = fs::remove_file(&path);
    }
}
