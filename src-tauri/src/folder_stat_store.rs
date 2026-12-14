//! 文件夹统计缓存（封面抽样 / 体积）的磁盘镜像。
//!
//! 内存缓存重启即丢，每个文件夹都要重新扫描目录才能得到封面；
//! 这里把它合并写到缓存目录下的单个 JSON 文件里。
//! 读入的条目仍按「目录 mtime」校验，所以不会把过期封面展示出来。

use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

use crate::fs_ops::{folder_stat_cache, is_unfinished_empty_stat, FolderStat};

/// 镜像格式版本；版本不符的文件直接忽略。
const CACHE_FILE_VERSION: u32 = 1;
/// 最后一次改动后静默这么久才合并写一次。
const FLUSH_DEBOUNCE: Duration = Duration::from_millis(4000);
/// 进程退出前等待后台写完的最长时间。
const EXIT_FLUSH_TIMEOUT: Duration = Duration::from_millis(1500);
/// 正常情况下 2048 条远小于此值；超限说明文件异常，直接忽略，避免读入占满内存。
const MAX_CACHE_FILE_BYTES: u64 = 8 * 1024 * 1024;

#[derive(serde::Serialize, serde::Deserialize)]
struct CacheEntry {
    key: String,
    mtime: i64,
    stat: FolderStat,
}

#[derive(serde::Serialize, serde::Deserialize)]
struct CacheFile {
    version: u32,
    entries: Vec<CacheEntry>,
}

struct StoreState {
    /// 未初始化（如测试进程）时为 None，此时不读写磁盘。
    path: Option<PathBuf>,
    /// 每次缓存改动加一。
    revision: u64,
    /// 已经写进文件的版本号。
    flushed_revision: u64,
    /// 退出前 flush：跳过防抖立即写。
    flush_now: bool,
}

static STORE: OnceLock<(Mutex<StoreState>, Condvar)> = OnceLock::new();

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
    store().0.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// 启动时调用一次：登记文件位置，并交给后台线程懒加载，不阻塞启动。
pub fn init(path: PathBuf) {
    {
        let mut state = lock_store();
        state.path = Some(path);
    }
    std::thread::Builder::new()
        .name("folder-stat-store".into())
        .spawn(writer_loop)
        .ok();
}

/// 缓存位置切换成功后调用：改写到新位置，并强制重写一次
/// （新位置可能没有镜像，或只带着切换前的旧内容）。
pub fn set_path(path: PathBuf) {
    let (lock, cvar) = store();
    let mut state = lock.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    state.path = Some(path);
    state.revision = state.revision.wrapping_add(1);
    cvar.notify_all();
}

/// 缓存内容有增删改时调用；代价只是一次原子计数加一次唤醒。
pub fn mark_dirty() {
    let (lock, cvar) = store();
    {
        let mut state = lock.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        state.revision = state.revision.wrapping_add(1);
    }
    cvar.notify_all();
}

/// 进程退出前尽量把改动写盘；超时或从未初始化时直接返回，不拖住退出。
pub fn flush() {
    let (lock, cvar) = store();
    let mut state = lock.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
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

/// 单个后台线程：先懒加载镜像，再在缓存安静下来后合并写盘。
/// 只有这个线程执行文件读写，并且写文件期间不持有缓存锁。
fn writer_loop() {
    let cvar = &store().1;
    let path = match lock_store().path.clone() {
        Some(path) => path,
        None => return,
    };

    if let Some(entries) = load_file(&path) {
        if let Ok(mut cache) = folder_stat_cache().lock() {
            cache.import_entries(entries);
        }
    }

    loop {
        let path = {
            let mut state = lock_store();
            // 等到有尚未落盘的改动
            while state.flushed_revision == state.revision {
                state = cvar
                    .wait(state)
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
            }
            let Some(path) = state.path.clone() else {
                return;
            };
            // 防抖：等待期间又有改动就顺延，大批量插入只触发一次写盘；
            // 退出前的 flush 会要求立即写。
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
        let snapshot = folder_stat_cache()
            .lock()
            .map(|cache| cache.snapshot_lru())
            .unwrap_or_default();
        write_file(&path, &snapshot);

        let mut state = lock_store();
        state.flushed_revision = revision;
        cvar.notify_all();
    }
}

/// 读出镜像；文件不存在、损坏、版本不符或超出大小上限时返回 None。
pub(crate) fn load_file(path: &Path) -> Option<Vec<(String, i64, FolderStat)>> {
    let meta = fs::metadata(path).ok()?;
    if meta.len() > MAX_CACHE_FILE_BYTES {
        return None;
    }
    let bytes = fs::read(path).ok()?;
    let parsed: CacheFile = serde_json::from_slice(&bytes).ok()?;
    if parsed.version != CACHE_FILE_VERSION {
        return None;
    }
    // 旧版本会把「超时 + 空封面」的半成品写进镜像，老用户升级后文件夹因此永远显示空封面；
    // 读入时直接剔除，这类目录会按 mtime 重新扫描，实现自愈。
    let entries = parsed
        .entries
        .into_iter()
        .filter(|entry| !is_unfinished_empty_stat(&entry.stat))
        .map(|entry| (entry.key, entry.mtime, entry.stat))
        .collect::<Vec<_>>();
    Some(entries)
}

/// 先写同目录临时文件，再原子替换旧镜像；失败时旧文件保持不变。
/// 半成品统计（超时且无封面）不落盘，见 `is_unfinished_empty_stat`。
pub(crate) fn write_file(path: &Path, entries: &[(String, i64, FolderStat)]) -> bool {
    let entries: Vec<CacheEntry> = entries
        .iter()
        .filter(|(_, _, stat)| !is_unfinished_empty_stat(stat))
        .map(|(key, mtime, stat)| CacheEntry {
            key: key.clone(),
            mtime: *mtime,
            stat: stat.clone(),
        })
        .collect();
    let result = (|| -> std::io::Result<()> {
        let parent = path.parent().unwrap_or_else(|| Path::new("."));
        fs::create_dir_all(parent)?;
        let tmp = PathBuf::from(format!("{}.tmp-{}", path.display(), std::process::id()));
        let result = (|| -> std::io::Result<()> {
            let mut writer = BufWriter::new(File::create(&tmp)?);
            serde_json::to_writer(
                &mut writer,
                &CacheFile {
                    version: CACHE_FILE_VERSION,
                    entries,
                },
            )?;
            writer.flush()?;
            drop(writer);
            fs::rename(&tmp, path)
        })();
        if result.is_err() {
            let _ = fs::remove_file(&tmp);
        }
        result
    })();
    result.is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fs_ops::listing::compute_folder_stats_sync;
    use crate::fs_ops::{folder_stat_cache, BACKGROUND_GENERATION};

    fn temp_path(label: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("folio_stat_store_{}_{}.json", label, nanos))
    }

    fn stat(path: &str, size: u64, covers_only: bool) -> FolderStat {
        FolderStat {
            path: path.to_string(),
            size,
            file_count: 1,
            entry_count: 1,
            approximate: covers_only,
            preview_images: vec![format!("{}\\a.jpg", path)],
            covers_only,
        }
    }

    #[test]
    fn write_then_load_round_trips_entries_in_order() {
        let path = temp_path("roundtrip");
        let entries = vec![
            ("c:/old".to_string(), 1i64, stat("C:\\old", 10, true)),
            ("c:/new".to_string(), 2i64, stat("C:\\new", 20, false)),
        ];
        assert!(write_file(&path, &entries));
        let loaded = load_file(&path).expect("mirror should load");
        assert_eq!(loaded.len(), 2);
        assert_eq!(loaded[0].0, "c:/old");
        assert_eq!(loaded[0].1, 1);
        assert_eq!(loaded[0].2.preview_images, vec!["C:\\old\\a.jpg".to_string()]);
        assert!(loaded[0].2.covers_only);
        assert_eq!(loaded[1].2.size, 20);
        assert!(!loaded[1].2.covers_only);
        // 临时文件必须被清掉
        let leftovers: Vec<_> = fs::read_dir(path.parent().unwrap())
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with("folio_stat_store_roundtrip"))
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(leftovers, vec![path.file_name().unwrap().to_string_lossy().to_string()]);
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn poisoned_empty_timeout_entries_are_dropped_on_load_and_never_written() {
        let path = temp_path("poisoned");
        // 模拟旧版本留下的镜像：一条毒化条目夹在两条健康条目之间
        let mut poisoned = stat(r"C:\Library\NoCoverYet", 0, true);
        poisoned.preview_images.clear();
        poisoned.entry_count = 0;
        // 完整统计即使没有图片也不是毒化：approximate = false
        let mut complete_without_images = stat(r"C:\Library\DocsOnly", 4096, false);
        complete_without_images.preview_images.clear();
        // 超时但已有体积的结果不算毒化，保留以免每次启动重扫大目录
        let mut timed_out_with_size = stat(r"C:\Library\Huge", 8192, false);
        timed_out_with_size.preview_images.clear();
        timed_out_with_size.approximate = true;
        let raw = format!(
            "{{\"version\":1,\"entries\":[{}]}}",
            [
                serde_json::to_string(&CacheEntry {
                    key: "c:/library/nocoveryet".to_string(),
                    mtime: 1,
                    stat: poisoned.clone(),
                })
                .unwrap(),
                serde_json::to_string(&CacheEntry {
                    key: "c:/library/docsonly".to_string(),
                    mtime: 2,
                    stat: complete_without_images.clone(),
                })
                .unwrap(),
                serde_json::to_string(&CacheEntry {
                    key: "c:/library/healthy".to_string(),
                    mtime: 3,
                    stat: stat(r"C:\Library\Healthy", 30, true),
                })
                .unwrap(),
                serde_json::to_string(&CacheEntry {
                    key: "c:/library/huge".to_string(),
                    mtime: 4,
                    stat: timed_out_with_size.clone(),
                })
                .unwrap(),
            ]
            .join(",")
        );
        fs::write(&path, raw).unwrap();

        let loaded = load_file(&path).expect("mirror should load");
        let keys: Vec<&str> = loaded.iter().map(|(k, _, _)| k.as_str()).collect();
        assert_eq!(keys, ["c:/library/docsonly", "c:/library/healthy", "c:/library/huge"]);

        // 写回时毒化条目同样不会进入镜像
        assert!(write_file(
            &path,
            &[
                ("c:/library/nocoveryet".to_string(), 1, poisoned),
                ("c:/library/healthy".to_string(), 3, stat(r"C:\Library\Healthy", 30, true)),
            ]
        ));
        let loaded = load_file(&path).unwrap();
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].0, "c:/library/healthy");
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn empty_mirror_overwrites_previous_contents() {
        let path = temp_path("overwrite");
        assert!(write_file(&path, &[("c:/x".to_string(), 1, stat("C:\\x", 1, true))]));
        assert!(write_file(&path, &[]));
        assert_eq!(load_file(&path).unwrap().len(), 0);
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn corrupted_or_unknown_version_files_are_ignored() {
        let path = temp_path("corrupt");
        fs::write(&path, b"{ not json").unwrap();
        assert!(load_file(&path).is_none());

        fs::write(&path, b"").unwrap();
        assert!(load_file(&path).is_none());

        // 截断的合法 JSON 前缀
        fs::write(&path, b"{\"version\":1,\"entries\":[{\"key\":\"a\"").unwrap();
        assert!(load_file(&path).is_none());

        fs::write(&path, br#"{"version":2,"entries":[]}"#).unwrap();
        assert!(load_file(&path).is_none());

        // 缺少必填字段的条目
        fs::write(&path, br#"{"version":1,"entries":[{"key":"a","mtime":1}]}"#).unwrap();
        assert!(load_file(&path).is_none());

        assert!(load_file(&temp_path("missing")).is_none());
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn oversized_file_is_ignored() {
        let path = temp_path("oversize");
        let file = File::create(&path).unwrap();
        file.set_len(MAX_CACHE_FILE_BYTES + 1).unwrap();
        drop(file);
        assert!(load_file(&path).is_none());
        let _ = fs::remove_file(&path);
    }

    /// 全进程只会初始化一次存储：损坏的镜像在启动时被忽略，之后的改动经 flush 落盘。
    #[test]
    fn store_ignores_corrupt_mirror_on_boot_and_flushes_changes() {
        let path = temp_path("store");
        fs::write(&path, b"{ broken").unwrap();
        let key = format!("c:/folio_store_test_{}", std::process::id());
        init(path.clone());

        // 损坏镜像不能进入内存缓存
        assert!(folder_stat_cache().lock().unwrap().peek(&key).is_none());

        folder_stat_cache()
            .lock()
            .unwrap()
            .insert(key.clone(), 5, stat(&key, 42, true));
        mark_dirty();
        flush();

        let loaded = load_file(&path).expect("flush should rewrite a valid mirror");
        let entry = loaded
            .iter()
            .find(|(k, _, _)| *k == key)
            .expect("entry should be persisted");
        assert_eq!(entry.1, 5);
        assert_eq!(entry.2.size, 42);
        assert!(entry.2.covers_only);

        // 清理：条目移除后也要反映到镜像里
        assert!(folder_stat_cache().lock().unwrap().remove(&key));
        mark_dirty();
        flush();
        let loaded = load_file(&path).unwrap();
        assert!(loaded.iter().all(|(k, _, _)| *k != key));
        let _ = fs::remove_file(&path);
    }

    /// 落盘的条目恢复后，目录 mtime 不变时直接命中，mtime 变化后重新扫描。
    #[test]
    fn restored_entries_are_validated_by_directory_mtime() {
        let root = std::env::temp_dir().join(format!(
            "folio_stat_store_mtime_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let pack = root.join("pack");
        fs::create_dir_all(&pack).unwrap();
        fs::write(pack.join("a.jpg"), vec![0u8; 16]).unwrap();
        let key = pack.to_string_lossy().to_string();
        let path = temp_path("mtime");

        // 另一个会话算出的完整统计落盘
        let cached_size = 777;
        folder_stat_cache().lock().unwrap().remove(&key);
        let mtime = fs::metadata(&pack).unwrap().modified().unwrap();
        let mtime_ms = mtime
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as i64;
        let mut saved = stat(&key, cached_size, false);
        saved.preview_images.clear();
        assert!(write_file(&path, &[(key.to_lowercase(), mtime_ms, saved)]));

        // 恢复到内存缓存：mtime 一致，直接返回落盘的统计，不扫描目录
        let loaded = load_file(&path).unwrap();
        folder_stat_cache()
            .lock()
            .unwrap()
            .import_entries(loaded);
        let stats = compute_folder_stats_sync(vec![key.clone()], BACKGROUND_GENERATION, false).unwrap();
        assert_eq!(stats.len(), 1);
        assert_eq!(stats[0].size, cached_size);
        assert_eq!(stats[0].preview_images.len(), 0);

        // 目录内容变化 → mtime 变化 → 旧条目失效，重新扫描得到真实体积与封面
        let before = fs::metadata(&pack).unwrap().modified().unwrap();
        let mut bumped = false;
        for _ in 0..50 {
            let now = fs::metadata(&pack).unwrap().modified().unwrap();
            if now > before {
                bumped = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
            fs::write(pack.join("b.jpg"), vec![0u8; 32]).unwrap();
        }
        assert!(bumped, "directory mtime should advance after adding a file");
        let stats = compute_folder_stats_sync(vec![key.clone()], BACKGROUND_GENERATION, false).unwrap();
        assert_eq!(stats.len(), 1);
        assert_eq!(stats[0].size, 16 + 32);
        assert!(!stats[0].preview_images.is_empty());

        folder_stat_cache().lock().unwrap().remove(&key);
        let _ = fs::remove_file(&path);
        let _ = fs::remove_dir_all(&root);
    }
}
