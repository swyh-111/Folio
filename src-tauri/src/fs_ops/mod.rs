mod ad_scan;
mod exif;
mod file_ops;
pub(crate) mod listing;
mod media_probe;

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::UNIX_EPOCH;

pub use ad_scan::*;
pub(crate) use exif::{parse_jpeg_exif_orientation_bytes, read_jpeg_exif_orientation};
pub use exif::*;
pub use file_ops::*;
// copy_items_sync / move_items_sync 仅由 file_ops 内的命令和测试使用，
// 这里保留导出以便其它模块的既有调用方保持兼容。
#[allow(unused_imports)]
pub(crate) use file_ops::{
    cleanup_after_delete, copy_items_sync, copy_items_sync_with_progress, delete_items_sync,
    move_items_sync, move_items_sync_with_progress, TransferControl,
};
pub(crate) use listing::should_skip_dir_name;
pub use listing::*;
pub use media_probe::*;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuickLocation {
    pub name: String,
    pub path: String,
    pub kind: String, // "user" | "drive"
    pub badge: Option<String>,
    pub total_bytes: Option<u64>,
    pub free_bytes: Option<u64>,
    pub drive_type: Option<String>, // "fixed" | "removable" | "network" | "optical"
    pub is_remote: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FolderEntry {
    pub name: String,
    pub path: String,
    pub modified_ms: i64,
    pub created_ms: i64,
    pub has_children: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FolderStat {
    pub path: String,
    pub size: u64,
    pub file_count: u32,
    /// 根目录下的直接子项数量（文件 + 文件夹），文件卡片上的「N 项」用它。
    #[serde(default)]
    pub entry_count: u32,
    pub approximate: bool,
    pub preview_images: Vec<String>,
    /// true 表示这条统计只抽样了封面图，size/file_count 均为占位值 0，
    /// 前端不得当成真实体积展示。旧序列化数据缺省为 false，保持向后兼容。
    #[serde(default)]
    pub covers_only: bool,
}

static FOLDER_STAT_CACHE: OnceLock<Mutex<FolderStatCache>> = OnceLock::new();
static DRIVE_REMOTE_CACHE: OnceLock<Mutex<HashMap<char, bool>>> = OnceLock::new();
static FOLDER_STAT_POOL: OnceLock<rayon::ThreadPool> = OnceLock::new();

const FOLDER_STAT_CACHE_MAX_ENTRIES: usize = 2048;

/// 文件夹统计缓存键：统一小写与分隔符，并去掉末尾的 `\` / `/`（盘符根目录除外），
/// 这样 `C:\Foo\` 与 `c:/foo` 命中同一条缓存，失效时也不会因为大小写差异漏删。
fn normalize_stat_cache_key(path: &str) -> String {
    let mut s: String = path.replace('\\', "/").to_lowercase();
    while s.len() > 1
        && s.ends_with('/')
        && !(s.len() == 3 && s.as_bytes()[1] == b':')
    {
        s.pop();
    }
    // `C:` 与 `C:\` 指向同一位置，统一成带斜杠的盘符根。
    let b = s.as_bytes();
    if b.len() == 2 && b[0].is_ascii_alphabetic() && b[1] == b':' {
        s.push('/');
    }
    s
}

/// 按 LRU 淘汰的文件夹统计缓存：到达上限时只淘汰最久未使用的一条，
/// 不再整表清空（整表清空会让当前画廊的封面集体重算）。
pub(super) struct FolderStatCache {
    /// key -> (目录 mtime, 统计, 最近使用时间戳)
    map: HashMap<String, (i64, FolderStat, u64)>,
    /// 访问记录 (key, 时间戳)，按时间递增；与 map 中时间戳不一致的即过期记录
    order: VecDeque<(String, u64)>,
    clock: u64,
    max_entries: usize,
}

impl FolderStatCache {
    fn with_capacity(max_entries: usize) -> Self {
        let max_entries = max_entries.max(1);
        FolderStatCache {
            map: HashMap::with_capacity(max_entries),
            order: VecDeque::with_capacity(max_entries),
            clock: 0,
            max_entries,
        }
    }

    fn new() -> Self {
        Self::with_capacity(FOLDER_STAT_CACHE_MAX_ENTRIES)
    }

    fn tick(&mut self) -> u64 {
        self.clock = self.clock.wrapping_add(1);
        self.clock
    }

    /// 丢弃 `order` 里已被覆盖 / 已移除的过期记录，保持均摊 O(1)。
    fn compact(&mut self) {
        let map = &self.map;
        self.order
            .retain(|(key, stamp)| map.get(key).map_or(false, |(_, _, s)| s == stamp));
    }

    fn get(&mut self, key: &str) -> Option<(i64, FolderStat)> {
        let key = normalize_stat_cache_key(key);
        let stamp = self.tick();
        let (mtime, stat, slot) = self.map.get_mut(&key)?;
        *slot = stamp;
        let value = (*mtime, stat.clone());
        self.order.push_back((key, stamp));
        if self.order.len() > self.map.len() * 4 + 256 {
            self.compact();
        }
        Some(value)
    }

    /// 不改变 LRU 顺序的只读查看。
    pub(crate) fn peek(&self, key: &str) -> Option<(i64, &FolderStat)> {
        let (mtime, stat, _) = self.map.get(&normalize_stat_cache_key(key))?;
        Some((*mtime, stat))
    }

    pub(crate) fn insert(&mut self, key: String, mtime: i64, stat: FolderStat) {
        let key = normalize_stat_cache_key(&key);
        let stamp = self.tick();
        if let Some(slot) = self.map.get_mut(&key) {
            slot.0 = mtime;
            slot.1 = stat;
            slot.2 = stamp;
        } else {
            if self.map.len() >= self.max_entries {
                self.evict_oldest();
            }
            self.map.insert(key.clone(), (mtime, stat, stamp));
        }
        self.order.push_back((key, stamp));
        if self.order.len() > self.map.len() * 4 + 256 {
            self.compact();
        }
    }

    /// 从 `order` 队头取出第一条仍然有效的记录（时间戳与 map 一致）并淘汰，
    /// 过期记录的清理成本已由产生它们的操作摊还。
    fn evict_oldest(&mut self) {
        while let Some((key, stamp)) = self.order.pop_front() {
            let live = self
                .map
                .get(&key)
                .map_or(false, |(_, _, current)| *current == stamp);
            if live {
                self.map.remove(&key);
                return;
            }
        }
    }

    /// 移除一条缓存；命中并移除时返回 true（调用方据此判断是否需要落盘）。
    pub(crate) fn remove(&mut self, key: &str) -> bool {
        self.map
            .remove(&normalize_stat_cache_key(key))
            .is_some()
    }

    /// 移除指定目录及其全部子目录的缓存（仅用于删除操作，防止被删文件夹内的子目录统计滞留）。
    pub(crate) fn remove_subtree(&mut self, root_key: &str) -> bool {
        let prefix = normalize_stat_cache_key(root_key);
        if prefix.is_empty() {
            return false;
        }
        let before = self.map.len();
        self.map.retain(|k, _| {
            if k == &prefix {
                return false;
            }
            if prefix.ends_with('/') {
                !k.starts_with(&prefix)
            } else {
                !(k.starts_with(&prefix) && k.as_bytes().get(prefix.len()) == Some(&b'/'))
            }
        });
        self.map.len() != before
    }

    /// 导出全部条目，按最近使用时间从旧到新排列（落盘用）。
    pub(crate) fn snapshot_lru(&self) -> Vec<(String, i64, FolderStat)> {
        self.order
            .iter()
            .filter_map(|(key, stamp)| {
                let (mtime, stat, current) = self.map.get(key)?;
                (*current == *stamp).then(|| (key.clone(), *mtime, stat.clone()))
            })
            .collect()
    }

    /// 从磁盘镜像恢复：按 LRU 顺序插入；内存里已有的条目更新，不让旧数据覆盖。
    pub(crate) fn import_entries(&mut self, entries: Vec<(String, i64, FolderStat)>) {
        for (key, mtime, stat) in entries {
            if self.map.contains_key(&normalize_stat_cache_key(&key)) {
                continue;
            }
            self.insert(key, mtime, stat);
        }
    }

    #[cfg(test)]
    fn contains_key(&self, key: &str) -> bool {
        self.map.contains_key(&normalize_stat_cache_key(key))
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.map.len()
    }
}

pub(crate) fn folder_stat_cache() -> &'static Mutex<FolderStatCache> {
    FOLDER_STAT_CACHE.get_or_init(|| Mutex::new(FolderStatCache::new()))
}

/// 「超时 + 空封面」的半成品统计：遍历没走完就超时返回，体积与封面都还是占位值。
/// 这种条目不能留在缓存里（内存与磁盘镜像），否则文件夹会一直显示空封面和 `≥ 0 B`；
/// 剔除之后，下次进入该目录会重新扫描。
pub(crate) fn is_unfinished_empty_stat(stat: &FolderStat) -> bool {
    stat.approximate && stat.preview_images.is_empty() && stat.size == 0
}

fn drive_remote_cache() -> &'static Mutex<HashMap<char, bool>> {
    DRIVE_REMOTE_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn folder_stat_pool() -> &'static rayon::ThreadPool {
    FOLDER_STAT_POOL.get_or_init(|| {
        rayon::ThreadPoolBuilder::new()
            .num_threads(2)
            .build()
            .expect("failed to build folder stat thread pool")
    })
}

/// 目录大小/封面缓存本身按「目录 mtime」校验，只会失效真正变化的目录。
/// 这里再针对性地剔除被修改项及其父目录，而不是整表 clear：
/// 整表清空会让当前画廊里所有文件夹的封面重新计算，视觉上就像整页重载。
fn invalidate_folder_stats_for(paths: &[String]) {
    let mut removed = false;
    if let Ok(mut cache) = folder_stat_cache().lock() {
        for raw in paths {
            // 键统一走 normalize_stat_cache_key，逐级向上失效；
            // 文件夹卡片的抽样封面来自递归扫描，
            // 删除 / 移走子目录深处的文件后，外层文件夹的缓存统计也必须重新计算，
            // 否则卡片会继续引用已被删除的封面（显示为破图）。
            let mut cur = Some(normalize_stat_cache_key(raw));
            while let Some(key) = cur {
                removed |= cache.remove(&key);
                let parent = key
                    .rfind('/')
                    .filter(|&i| i + 1 < key.len())
                    .map(|i| normalize_stat_cache_key(&key[..=i]));
                cur = parent.filter(|p| *p != key);
            }
        }
    }
    if removed {
        crate::folder_stat_store::mark_dirty();
    }
}

/// 删除文件 / 文件夹时的统计缓存失效：除了逐级向上清理祖先链（刷新外层封面与体积），
/// 还同步移除被删目录内部的全部子目录统计，避免 `folder_stats.json` 滞留已删目录的孤儿条目。
fn invalidate_folder_stats_on_delete(paths: &[String]) {
    let mut removed = false;
    if let Ok(mut cache) = folder_stat_cache().lock() {
        for raw in paths {
            let norm = normalize_stat_cache_key(raw);
            removed |= cache.remove_subtree(&norm);
            let mut cur = Some(norm);
            while let Some(key) = cur {
                removed |= cache.remove(&key);
                let parent = key
                    .rfind('/')
                    .filter(|&i| i + 1 < key.len())
                    .map(|i| normalize_stat_cache_key(&key[..=i]));
                cur = parent.filter(|p| *p != key);
            }
        }
    }
    if removed {
        crate::folder_stat_store::mark_dirty();
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub ext: String,
    pub kind: String, // "folder" | "image" | "video" | "audio" | "archive" | "document" | "other"
    pub size: u64,
    pub modified_ms: i64,
    pub created_ms: i64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub relative_dir: Option<String>,
    /// Windows 云盘占位文件（如 OneDrive 仅联机文件），开启保护时不主动读取以免触发自动下载
    #[serde(default)]
    pub is_cloud_only: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DirectoryListing {
    pub path: String,
    pub parent_path: Option<String>,
    pub entries: Vec<FileEntry>,
    pub total_files: usize,
    pub total_folders: usize,
    pub total_size: u64,
    pub generation: u64,
    pub recursive: bool,
    pub truncated: bool,
    pub is_remote: bool,
    /// 递归搜索时生效的关键词（已 trim）；非搜索或被取消时为 None。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub query: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpItemResult {
    pub source: String,
    pub destination: Option<String>,
    pub status: String, // "ok" | "skipped" | "error"
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BatchOpResult {
    pub succeeded: Vec<OpItemResult>,
    pub skipped: Vec<OpItemResult>,
    pub failed: Vec<OpItemResult>,
}

fn modified_ms_from_meta(meta: &fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn created_ms_from_meta(meta: &fs::Metadata) -> i64 {
    meta.created()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 是否跳过 OneDrive / 云盘占位文件的内容读取（默认开启，避免浏览目录时把云端文件自动下载到本地）。
static SKIP_CLOUD_PLACEHOLDERS: AtomicBool = AtomicBool::new(true);

pub fn skip_cloud_placeholders_enabled() -> bool {
    SKIP_CLOUD_PLACEHOLDERS.load(Ordering::Relaxed)
}

#[tauri::command]
pub fn set_skip_cloud_placeholders(enabled: bool) {
    SKIP_CLOUD_PLACEHOLDERS.store(enabled, Ordering::Relaxed);
}

/// Windows 文件属性位判定：OFFLINE / RECALL_ON_OPEN / RECALL_ON_DATA_ACCESS
/// 命中任一位均说明文件本体尚在云端，直接打开文件会触发系统自动下载。
pub fn is_cloud_placeholder_attributes(attrs: u32) -> bool {
    const FILE_ATTRIBUTE_OFFLINE: u32 = 0x0000_1000;
    const FILE_ATTRIBUTE_RECALL_ON_OPEN: u32 = 0x0004_0000;
    const FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS: u32 = 0x0040_0000;
    const CLOUD_MASK: u32 =
        FILE_ATTRIBUTE_OFFLINE | FILE_ATTRIBUTE_RECALL_ON_OPEN | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS;
    (attrs & CLOUD_MASK) != 0
}

pub fn is_cloud_placeholder_meta(meta: &fs::Metadata) -> bool {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::fs::MetadataExt;
        is_cloud_placeholder_attributes(meta.file_attributes())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = meta;
        false
    }
}

pub fn is_cloud_placeholder_path(path: &Path) -> bool {
    fs::metadata(to_extended_path(path))
        .map(|meta| is_cloud_placeholder_meta(&meta))
        .unwrap_or(false)
}

/// Windows 超长路径保护：绝对路径达到 248 字符时自动补 `\\?\` / `\\?\UNC\` 扩展前缀，
/// 避免超过 MAX_PATH (260) 时标准 Win32 API 报路径不存在或拒绝访问。
pub fn to_extended_path(path: &Path) -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        let raw = path.to_string_lossy();
        if raw.starts_with(r"\\?\") || raw.len() < 248 {
            return path.to_path_buf();
        }
        let normalized = raw.replace('/', "\\");
        if let Some(unc_tail) = normalized.strip_prefix(r"\\") {
            return PathBuf::from(format!(r"\\?\UNC\{}", unc_tail));
        }
        let bytes = normalized.as_bytes();
        if bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && bytes[2] == b'\\' {
            return PathBuf::from(format!(r"\\?\{}", normalized));
        }
        path.to_path_buf()
    }
    #[cfg(not(target_os = "windows"))]
    {
        path.to_path_buf()
    }
}

/// 把底层 IO 错误翻译成外部用户看得懂的中文提示（权限受限 / 只读盘 / 路径不存在）。
pub fn format_io_error(action: &str, path: &Path, err: &std::io::Error) -> String {
    match err.kind() {
        std::io::ErrorKind::PermissionDenied => {
            format!("{}失败（权限不足或介质为只读）：{}", action, path.display())
        }
        std::io::ErrorKind::NotFound => {
            format!("{}失败（路径不存在）：{}", action, path.display())
        }
        _ => format!("{}失败 {}：{}", action, path.display(), err),
    }
}

/// 现代照片 / 相机 RAW 格式：Rust image crate 未内置解码，交由 Windows Shell 缩略图通道兜底。
pub fn is_shell_fallback_image_ext(ext: &str) -> bool {
    matches!(
        ext,
        "heic"
            | "heif"
            | "avif"
            | "dng"
            | "cr2"
            | "cr3"
            | "nef"
            | "arw"
            | "orf"
            | "rw2"
            | "raf"
            | "pef"
            | "srw"
    )
}

pub fn classify_extension(ext: &str) -> &'static str {
    match ext {
        "jpg" | "jpeg" | "png" | "webp" | "gif" | "bmp" | "tiff" | "tif" | "ico" | "svg"
        | "avif" | "jfif" | "heic" | "heif" | "dng" | "cr2" | "cr3" | "nef" | "arw" | "orf"
        | "rw2" | "raf" | "pef" | "srw" => "image",
        "mp4" | "mkv" | "webm" | "mov" | "avi" | "wmv" | "m4v" | "flv" => "video",
        "mp3" | "wav" | "flac" | "aac" | "ogg" | "m4a" | "wma" => "audio",
        "zip" | "rar" | "7z" | "tar" | "gz" | "bz2" | "xz" | "zst" => "archive",
        "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "txt" | "md" | "csv"
        | "json" | "xml" | "html" | "rtf" | "epub" => "document",
        _ => "other",
    }
}

fn normalize_path_string(p: &Path) -> String {
    let s = p.to_string_lossy().to_string();
    // Strip Windows extended-length prefix if present
    if let Some(unc) = s.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{}", unc)
    } else if let Some(stripped) = s.strip_prefix(r"\\?\") {
        stripped.to_string()
    } else {
        s
    }
}

fn compute_parent_path(path: &Path) -> Option<String> {
    let parent = path.parent()?;
    let s = normalize_path_string(parent);
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_modern_photo_and_raw_extensions_as_image() {
        for ext in [
            "heic", "heif", "avif", "dng", "cr2", "cr3", "nef", "arw", "orf", "rw2", "raf",
        ] {
            assert_eq!(classify_extension(ext), "image", "ext={}", ext);
            assert!(is_shell_fallback_image_ext(ext), "fallback ext={}", ext);
        }
        assert!(!is_shell_fallback_image_ext("jpg"));
        assert!(!is_shell_fallback_image_ext("png"));
    }

    #[test]
    fn detects_cloud_placeholder_attribute_flags() {
        assert!(!is_cloud_placeholder_attributes(0));
        assert!(!is_cloud_placeholder_attributes(0x20)); // ARCHIVE
        assert!(is_cloud_placeholder_attributes(0x0000_1000)); // OFFLINE
        assert!(is_cloud_placeholder_attributes(0x0004_0000)); // RECALL_ON_OPEN
        assert!(is_cloud_placeholder_attributes(0x0040_0000)); // RECALL_ON_DATA_ACCESS
        assert!(is_cloud_placeholder_attributes(0x0040_0020)); // ARCHIVE | RECALL_ON_DATA_ACCESS
    }

    #[test]
    fn extended_path_adds_prefix_for_long_windows_paths_and_normalizes_back() {
        let short = Path::new(r"C:\Photos\a.jpg");
        assert_eq!(to_extended_path(short), short);

        #[cfg(target_os = "windows")]
        {
            let deep = format!(r"C:\{}\photo.jpg", "nested_folder_".repeat(20));
            let ext = to_extended_path(Path::new(&deep));
            assert!(ext.to_string_lossy().starts_with(r"\\?\C:\"));
            assert_eq!(normalize_path_string(&ext), deep);

            let deep_unc = format!(r"\\server\share\{}\photo.jpg", "nested_folder_".repeat(20));
            let ext_unc = to_extended_path(Path::new(&deep_unc));
            assert!(ext_unc.to_string_lossy().starts_with(r"\\?\UNC\server\share\"));
            assert_eq!(normalize_path_string(&ext_unc), deep_unc);
        }
    }

    #[test]
    fn formats_permission_denied_clearly() {
        let err = std::io::Error::new(std::io::ErrorKind::PermissionDenied, "access denied");
        let msg = format_io_error("读取目录", Path::new(r"E:\Locked"), &err);
        assert!(msg.contains("权限不足或介质为只读"));
    }

    #[test]
    fn invalidate_folder_stats_removes_all_ancestors() {
        let root = r"C:\temp\album";
        let inner = r"C:\temp\album\inner";
        let deep = r"C:\temp\album\inner\deeper";
        for key in [root, inner, deep] {
            folder_stat_cache().lock().unwrap().insert(key.to_string(), 0, dummy_stat(key));
        }
        // 大小写 / 分隔符 / 末尾斜杠不同的写法写入的是同一条缓存
        let mut cache = folder_stat_cache().lock().unwrap();
        assert!(cache.contains_key(r"c:\TEMP\Album\"));
        assert!(cache.contains_key("C:/temp/album"));
        cache.remove(r"C:\TEMP\ALBUM\");
        assert!(!cache.contains_key(root));
        cache.insert(r"C:\Temp\Album\".to_string(), 0, dummy_stat(root));
        drop(cache);
        invalidate_folder_stats_for(&[r"c:/TEMP/album/INNER/deeper\a.png".to_string()]);
        let cache = folder_stat_cache().lock().unwrap();
        assert!(!cache.contains_key(deep));
        assert!(!cache.contains_key(inner));
        assert!(!cache.contains_key(root));
    }

    #[test]
    fn invalidate_folder_stats_on_delete_removes_ancestors_and_descendants_only() {
        let parent = r"C:\temp\del_root";
        let target = r"C:\temp\del_root\album";
        let child = r"C:\temp\del_root\album\sub";
        let sibling = r"C:\temp\del_root\album2";
        for key in [parent, target, child, sibling] {
            folder_stat_cache()
                .lock()
                .unwrap()
                .insert(key.to_string(), 0, dummy_stat(key));
        }

        invalidate_folder_stats_on_delete(&[target.to_string()]);
        let mut cache = folder_stat_cache().lock().unwrap();
        assert!(!cache.contains_key(parent));
        assert!(!cache.contains_key(target));
        assert!(!cache.contains_key(child));
        assert!(cache.contains_key(sibling));
        cache.remove(sibling);
    }

    fn dummy_stat(path: &str) -> FolderStat {
        FolderStat {
            path: path.to_string(),
            size: 1,
            file_count: 1,
            entry_count: 1,
            approximate: false,
            preview_images: Vec::new(),
            covers_only: false,
        }
    }

    fn stat_paths(cache: &FolderStatCache) -> Vec<String> {
        let mut keys: Vec<String> = ["a", "b", "c", "d", "e"]
            .iter()
            .filter(|k| cache.contains_key(k))
            .map(|k| k.to_string())
            .collect();
        keys.sort();
        keys
    }

    #[test]
    fn stat_cache_normalizes_drive_roots_and_trailing_separators() {
        assert_eq!(normalize_stat_cache_key(r"C:\"), "c:/");
        assert_eq!(normalize_stat_cache_key("C:"), "c:/");
        assert_eq!(normalize_stat_cache_key("c:/"), "c:/");
        assert_eq!(normalize_stat_cache_key(r"C:\Foo\"), "c:/foo");
        assert_eq!(normalize_stat_cache_key("c:/foo"), "c:/foo");
        assert_eq!(normalize_stat_cache_key("/"), "/");
    }

    #[test]
    fn stat_cache_evicts_least_recently_used_without_clearing() {
        let mut cache = FolderStatCache::with_capacity(3);
        for k in ["a", "b", "c"] {
            cache.insert(k.to_string(), 1, dummy_stat(k));
        }
        assert_eq!(cache.len(), 3);

        // 触碰最旧的 a，使其变为最近使用
        assert_eq!(cache.get("a").map(|(m, _)| m), Some(1));
        cache.insert("d".to_string(), 1, dummy_stat("d"));

        assert_eq!(cache.len(), 3);
        assert_eq!(stat_paths(&cache), ["a", "c", "d"]);
        assert!(cache.get("b").is_none());

        // 原地更新不改变条目数
        cache.insert("c".to_string(), 2, dummy_stat("c"));
        assert_eq!(cache.len(), 3);
        assert_eq!(cache.get("c").map(|(m, _)| m), Some(2));

        // 持续插入时始终只淘汰一条，最近使用的条目保留（a、c、e 依次被淘汰）
        for k in ["e", "f", "g"] {
            let _ = cache.get("d");
            cache.insert(k.to_string(), 1, dummy_stat(k));
            assert_eq!(cache.len(), 3);
        }
        for (k, present) in [("a", false), ("c", false), ("d", true), ("e", false), ("f", true), ("g", true)] {
            assert_eq!(cache.contains_key(k), present, "key={}", k);
        }
    }

    #[test]
    fn stat_cache_new_uses_default_capacity() {
        let mut cache = FolderStatCache::new();
        for i in 0..=FOLDER_STAT_CACHE_MAX_ENTRIES {
            cache.insert(format!("k{}", i), 0, dummy_stat("k"));
        }
        assert_eq!(cache.len(), FOLDER_STAT_CACHE_MAX_ENTRIES);
        assert!(!cache.contains_key("k0"));
        assert!(cache.contains_key(&format!("k{}", FOLDER_STAT_CACHE_MAX_ENTRIES)));
    }

    #[test]
    fn stat_cache_peek_does_not_change_lru_order() {
        let mut cache = FolderStatCache::with_capacity(2);
        cache.insert("a".to_string(), 1, dummy_stat("a"));
        cache.insert("b".to_string(), 2, dummy_stat("b"));
        assert_eq!(cache.peek("B").map(|(m, _)| m), Some(2));
        cache.insert("c".to_string(), 3, dummy_stat("c"));
        // peek 不刷新 LRU：被淘汰的仍是最久未用的 a
        assert_eq!(stat_paths(&cache), ["b", "c"]);
    }

    #[test]
    fn stat_cache_snapshot_and_import_preserve_lru_order() {
        let mut cache = FolderStatCache::with_capacity(4);
        for k in ["a", "b"] {
            cache.insert(k.to_string(), 1, dummy_stat(k));
        }
        // 触摸 a 后，从旧到新应为 b、a
        let _ = cache.get("a");
        cache.insert("c".to_string(), 2, dummy_stat("c"));
        cache.insert(r"D:\Gone\".to_string(), 3, dummy_stat("gone"));
        assert!(cache.remove(r"d:\gone"));

        let snapshot = cache.snapshot_lru();
        let keys: Vec<&str> = snapshot.iter().map(|(k, _, _)| k.as_str()).collect();
        assert_eq!(keys, ["b", "a", "c"]);
        assert_eq!(snapshot[2].1, 2);

        // 恢复到新缓存：顺序不变，容量上限照常淘汰最旧条目
        let mut restored = FolderStatCache::with_capacity(2);
        restored.import_entries(snapshot);
        assert_eq!(stat_paths(&restored), ["a", "c"]);

        // 内存里已有的条目不会被镜像里的旧数据覆盖
        let mut live = FolderStatCache::with_capacity(3);
        let mut fresh = dummy_stat("data");
        fresh.size = 99;
        live.insert("C:/Data/".to_string(), 9, fresh);
        live.import_entries(vec![("c:/data".to_string(), 1, dummy_stat("data"))]);
        assert_eq!(live.get("c:\\DATA\\").map(|(_, s)| s.size), Some(99));
    }
}
