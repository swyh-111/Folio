//! 缓存路径集中管理：用户可把「Folio缓存」放到任意磁盘，缩略图、索引与日志统一存放。
//!
//! 引导文件极小，只记录自定义父目录：
//! `%APPDATA%\com.folio.explorer\storage_paths.json`
//! `{ "custom_cache_parent": "D:\\Data" }` → 实际缓存根为 `D:\Data\Folio缓存`。

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{OnceLock, RwLock};
use tauri::{AppHandle, Manager, Runtime};

pub const FOLIO_CACHE_DIR_NAME: &str = "Folio缓存";
const STORAGE_PATHS_FILE: &str = "storage_paths.json";
const SETTINGS_MIRROR_FILE: &str = "settings_backup.json";
const MAX_SETTINGS_MIRROR_BYTES: usize = 5 * 1024 * 1024;
const WRITE_TEST_FILE: &str = ".folio_write_test";
/// 可迁移的缓存子目录；mpv 着色器缓存也属于可重建数据。
const CACHE_SUBDIRS: [&str; 4] = ["thumbnails", "index", "logs", "mpv-shaders"];
/// 文件夹统计缓存的磁盘镜像文件名，位于 index 子目录下。
const FOLDER_STAT_CACHE_FILE: &str = "folder_stats.json";
/// 缩略图反向映射表文件名，位于 index 子目录下，随缓存迁移一起带走。
const THUMB_MANIFEST_FILE: &str = "thumb_manifest.json";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct StoragePathsFile {
    custom_cache_parent: Option<String>,
}

#[derive(Debug, Clone)]
pub struct CachePathsState {
    pub cache_root: PathBuf,
    pub custom_parent: Option<PathBuf>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CacheStorageInfo {
    pub cache_root: String,
    pub custom_parent: Option<String>,
    pub is_custom: bool,
    pub thumb_dir: String,
    pub index_dir: String,
    pub logs_dir: String,
    pub thumb_files: usize,
    pub thumb_bytes: u64,
    pub index_bytes: u64,
    pub log_bytes: u64,
    pub total_bytes: u64,
}

static CACHE_PATHS: OnceLock<RwLock<CachePathsState>> = OnceLock::new();

/// 解析实际缓存根：自定义父目录本身已是「Folio缓存」时直接沿用，避免套娃。
pub fn resolve_folio_cache_dir(custom_parent: Option<&Path>, default_base: &Path) -> PathBuf {
    if let Some(parent) = custom_parent {
        if !parent.as_os_str().to_string_lossy().trim().is_empty() {
            let last = parent.file_name().and_then(|n| n.to_str()).map(str::trim);
            if last == Some(FOLIO_CACHE_DIR_NAME) {
                return parent.to_path_buf();
            }
            return parent.join(FOLIO_CACHE_DIR_NAME);
        }
    }
    default_base.join(FOLIO_CACHE_DIR_NAME)
}

fn default_cache_base<R: Runtime>(app: &AppHandle<R>) -> PathBuf {
    app.path()
        .app_cache_dir()
        .unwrap_or_else(|_| std::env::temp_dir())
}

fn config_dir<R: Runtime>(app: &AppHandle<R>) -> PathBuf {
    app.path()
        .app_config_dir()
        .unwrap_or_else(|_| std::env::temp_dir())
}

fn lock_paths() -> &'static RwLock<CachePathsState> {
    CACHE_PATHS.get_or_init(|| {
        RwLock::new(CachePathsState {
            cache_root: std::env::temp_dir().join(FOLIO_CACHE_DIR_NAME),
            custom_parent: None,
        })
    })
}

/// 启动最早阶段调用：读取引导文件、解析缓存根并做旧版缩略图平滑迁移。
pub fn init<R: Runtime>(app: &AppHandle<R>) {
    let config = config_dir(app);
    let default_base = default_cache_base(app);
    let guide_path = config.join(STORAGE_PATHS_FILE);

    let custom_parent = match fs::read_to_string(&guide_path) {
        Ok(raw) => serde_json::from_str::<StoragePathsFile>(&raw)
            .ok()
            .and_then(|parsed| parsed.custom_cache_parent)
            .map(PathBuf::from)
            .filter(|p| !p.as_os_str().is_empty()),
        Err(_) => {
            // 首次运行写入默认引导，之后即使只换盘也能一眼找到配置。
            if !guide_path.exists() {
                let _ = write_storage_paths_file(&config, None);
            }
            None
        }
    };

    let (cache_root, custom_parent) = match custom_parent {
        Some(parent) => match validate_and_prepare_root(&parent, &default_base) {
            Ok(root) => (root, Some(parent)),
            // 盘符被移除 / 无写权限等失效配置回退默认位置，下一次设置时再覆盖引导文件。
            Err(_) => (resolve_folio_cache_dir(None, &default_base), None),
        },
        None => (resolve_folio_cache_dir(None, &default_base), None),
    };
    ensure_cache_subdirs(&cache_root);
    migrate_legacy_thumbnails(&default_base, &cache_root);

    let state = CachePathsState {
        cache_root,
        custom_parent,
    };
    if let Ok(mut guard) = lock_paths().write() {
        *guard = state;
    }
}

fn ensure_cache_subdirs(cache_root: &Path) {
    for sub in CACHE_SUBDIRS {
        let _ = fs::create_dir_all(cache_root.join(sub));
    }
}

fn migrate_legacy_thumbnails(default_base: &Path, cache_root: &Path) {
    let legacy = default_base.join("folio_thumbnails");
    let target = cache_root.join("thumbnails");
    if !legacy.is_dir() {
        return;
    }
    // 目标为空时是正常的首次升级；若上次迁移被中断、目标已有部分文件，
    // 继续按同名覆盖完成迁移（缩略图文件名即内容寻址缓存键，覆盖等价）。
    if move_dir_contents(&legacy, &target).is_ok() {
        let _ = fs::remove_dir(&legacy);
    }
}

/// 返回当前生效的缓存路径；未初始化时按默认位置即时推导，保证任何调用都有落点。
pub fn current_state<R: Runtime>(app: &AppHandle<R>) -> CachePathsState {
    if let Some(state) = CACHE_PATHS.get() {
        if let Ok(guard) = state.read() {
            return guard.clone();
        }
    }
    CachePathsState {
        cache_root: resolve_folio_cache_dir(None, &default_cache_base(app)),
        custom_parent: None,
    }
}

pub fn cache_root<R: Runtime>(app: &AppHandle<R>) -> PathBuf {
    current_state(app).cache_root
}

pub fn thumb_cache_dir<R: Runtime>(app: &AppHandle<R>) -> PathBuf {
    cache_root(app).join("thumbnails")
}

pub fn index_file_path<R: Runtime>(app: &AppHandle<R>) -> PathBuf {
    cache_root(app).join("index").join("file_index.json")
}

/// 文件夹统计（封面抽样 / 体积）缓存的磁盘镜像；放在 index 目录下，迁移缓存位置时会一并带走。
pub fn folder_stat_cache_file<R: Runtime>(app: &AppHandle<R>) -> PathBuf {
    cache_root(app).join("index").join(FOLDER_STAT_CACHE_FILE)
}

/// 缩略图反向映射表（原文件路径 → 缩略图缓存文件名）；位于 index 目录，便于随缓存整体迁移。
pub fn thumb_manifest_file<R: Runtime>(app: &AppHandle<R>) -> PathBuf {
    cache_root(app).join("index").join(THUMB_MANIFEST_FILE)
}

pub fn logs_dir<R: Runtime>(app: &AppHandle<R>) -> PathBuf {
    cache_root(app).join("logs")
}

/// 配置自动磁盘镜像路径：`%APPDATA%\com.folio.explorer\settings_backup.json`
/// 当 WebView2 本地存储意外被清空时可自动恢复用户偏好、收藏与广告规则。
pub fn settings_mirror_path<R: Runtime>(app: &AppHandle<R>) -> PathBuf {
    config_dir(app).join(SETTINGS_MIRROR_FILE)
}

pub fn exe_dir_string() -> String {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_string_lossy().into_owned()))
        .unwrap_or_default()
}

fn write_settings_mirror_file(path: &Path, json: &str) -> Result<(), String> {
    if json.len() > MAX_SETTINGS_MIRROR_BYTES {
        return Err("配置备份体积超过 5 MB 上限".to_string());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建配置目录失败：{}", e))?;
    }
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json.as_bytes()).map_err(|e| format!("写入配置镜像失败：{}", e))?;
    fs::rename(&tmp, path).map_err(|e| format!("保存配置镜像失败：{}", e))
}

fn read_settings_mirror_file(path: &Path) -> Option<String> {
    let meta = fs::metadata(path).ok()?;
    if meta.len() as usize > MAX_SETTINGS_MIRROR_BYTES {
        return None;
    }
    fs::read_to_string(path).ok()
}

#[tauri::command]
pub fn save_settings_mirror(app: AppHandle, json: String) -> Result<(), String> {
    write_settings_mirror_file(&settings_mirror_path(&app), &json)
}

#[tauri::command]
pub fn load_settings_mirror(app: AppHandle) -> Option<String> {
    read_settings_mirror_file(&settings_mirror_path(&app))
}

/// 旧版索引位置，仅用于冷启动兼容读取。
pub fn legacy_index_file_path<R: Runtime>(app: &AppHandle<R>) -> PathBuf {
    config_dir(app).join("file_index.json")
}

fn write_storage_paths_file(config: &Path, custom_parent: Option<&Path>) -> Result<(), String> {
    fs::create_dir_all(config).map_err(|e| format!("创建配置目录失败：{}", e))?;
    let payload = StoragePathsFile {
        custom_cache_parent: custom_parent.map(|p| p.to_string_lossy().to_string()),
    };
    let bytes = serde_json::to_vec_pretty(&payload)
        .map_err(|e| format!("序列化缓存路径配置失败：{}", e))?;
    let tmp = config.join(format!("{}.tmp", STORAGE_PATHS_FILE));
    fs::write(&tmp, bytes).map_err(|e| format!("写入缓存路径配置失败：{}", e))?;
    fs::rename(&tmp, config.join(STORAGE_PATHS_FILE))
        .map_err(|e| format!("保存缓存路径配置失败：{}", e))
}

fn normalize_dir(path: &Path) -> String {
    path.to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_lowercase()
}

fn is_nested_dir(a: &str, b: &str) -> bool {
    a.starts_with(&format!("{}\\", b)) || b.starts_with(&format!("{}\\", a))
}

fn validate_and_prepare_root(parent: &Path, default_base: &Path) -> Result<PathBuf, String> {
    if parent.is_file() {
        return Err("所选路径是一个文件，请选择文件夹。".to_string());
    }
    let root = resolve_folio_cache_dir(Some(parent), default_base);
    if root.is_file() {
        return Err(format!("{} 是一个文件，无法作为缓存目录。", root.display()));
    }
    fs::create_dir_all(&root).map_err(|e| format!("无法创建缓存目录 {}：{}", root.display(), e))?;
    for sub in ["thumbnails", "index", "logs"] {
        let dir = root.join(sub);
        fs::create_dir_all(&dir)
            .map_err(|e| format!("无法创建缓存子目录 {}：{}", dir.display(), e))?;
    }
    let probe = root.join(WRITE_TEST_FILE);
    fs::write(&probe, b"folio").map_err(|e| {
        format!(
            "缓存目录不可写（{}）：{}。请换一个目录或检查权限。",
            root.display(),
            e
        )
    })?;
    let _ = fs::remove_file(&probe);
    Ok(root)
}

fn dir_file_stats(dir: &Path) -> (usize, u64) {
    let mut files = 0usize;
    let mut bytes = 0u64;
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            if let Ok(meta) = entry.metadata() {
                if meta.is_file() {
                    files += 1;
                    bytes = bytes.saturating_add(meta.len());
                }
            }
        }
    }
    (files, bytes)
}

fn collect_storage_info(state: &CachePathsState) -> CacheStorageInfo {
    let thumb_dir = state.cache_root.join("thumbnails");
    let index_dir = state.cache_root.join("index");
    let logs_dir = state.cache_root.join("logs");
    let (thumb_files, thumb_bytes) = dir_file_stats(&thumb_dir);
    let index_bytes = fs::metadata(index_dir.join("file_index.json"))
        .map(|m| m.len())
        .unwrap_or(0);
    let (_, log_bytes) = dir_file_stats(&logs_dir);
    CacheStorageInfo {
        cache_root: state.cache_root.to_string_lossy().to_string(),
        custom_parent: state
            .custom_parent
            .as_ref()
            .map(|p| p.to_string_lossy().to_string()),
        is_custom: state.custom_parent.is_some(),
        thumb_dir: thumb_dir.to_string_lossy().to_string(),
        index_dir: index_dir.to_string_lossy().to_string(),
        logs_dir: logs_dir.to_string_lossy().to_string(),
        thumb_files,
        thumb_bytes,
        index_bytes,
        log_bytes,
        total_bytes: thumb_bytes
            .saturating_add(index_bytes)
            .saturating_add(log_bytes),
    }
}

/// 将目录内容移动到目标目录；跨盘 rename 失败时降级为复制后删除。
fn move_dir_contents(src: &Path, dst: &Path) -> Result<(), String> {
    if !src.exists() {
        return Ok(());
    }
    fs::create_dir_all(dst).map_err(|e| format!("创建目标目录失败：{}", e))?;
    let entries: Vec<PathBuf> = fs::read_dir(src)
        .map_err(|e| format!("读取源目录失败：{}", e))?
        .flatten()
        .map(|entry| entry.path())
        .collect();
    // 先收集再移动：边枚举边 rename 会让目录枚举游标跳过部分条目。
    for from in entries {
        let to = dst.join(from.file_name().unwrap_or_default());
        move_entry(&from, &to)?;
    }
    Ok(())
}

fn move_entry(from: &Path, to: &Path) -> Result<(), String> {
    if from.is_dir() && to.is_dir() {
        return move_dir_contents(from, to).and_then(|_| {
            let _ = fs::remove_dir(from);
            Ok(())
        });
    }
    if to.exists() {
        if to.is_dir() {
            fs::remove_dir_all(&to)
        } else {
            fs::remove_file(&to)
        }
        .map_err(|e| format!("清理目标旧文件失败：{}", e))?;
    }
    if fs::rename(from, to).is_ok() {
        return Ok(());
    }
    copy_recursive(from, to)?;
    remove_source(from)
}

fn copy_recursive(from: &Path, to: &Path) -> Result<(), String> {
    if from.is_dir() {
        fs::create_dir_all(to).map_err(|e| format!("创建目标目录失败：{}", e))?;
        for entry in fs::read_dir(from)
            .map_err(|e| format!("读取源目录失败：{}", e))?
            .flatten()
        {
            copy_recursive(&entry.path(), &to.join(entry.file_name()))?;
        }
        Ok(())
    } else {
        fs::copy(from, to).map(|_| ()).map_err(|e| {
            format!(
                "复制缓存文件失败（{} → {}）：{}",
                from.display(),
                to.display(),
                e
            )
        })
    }
}

fn remove_source(path: &Path) -> Result<(), String> {
    if path.is_dir() {
        fs::remove_dir_all(path).map_err(|e| format!("删除旧缓存目录失败：{}", e))
    } else {
        fs::remove_file(path).map_err(|e| format!("删除旧缓存文件失败：{}", e))
    }
}

#[cfg(windows)]
fn is_reparse_path(path: &Path) -> bool {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    fs::symlink_metadata(path)
        .map(|meta| meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0)
        .unwrap_or(false)
}

#[cfg(not(windows))]
fn is_reparse_path(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .map(|meta| meta.file_type().is_symlink())
        .unwrap_or(false)
}

/// 把旧缓存复制到新位置；目标已有同名文件时保留目标，源始终保留。
/// 任何失败都会立即返回，已复制部分可下次继续（幂等）。
fn copy_cache_entry(from: &Path, to: &Path) -> Result<(), String> {
    if is_reparse_path(from) {
        return Err(format!(
            "缓存目录包含目录联接或符号链接，无法安全迁移：{}",
            from.display()
        ));
    }
    if !from.exists() {
        return Ok(());
    }
    if from.is_dir() {
        fs::create_dir_all(to).map_err(|e| format!("创建缓存目标目录失败：{}", e))?;
        for entry in fs::read_dir(from)
            .map_err(|e| format!("读取旧缓存目录失败：{}", e))?
            .flatten()
        {
            copy_cache_entry(&entry.path(), &to.join(entry.file_name()))?;
        }
        return Ok(());
    }
    if to.exists() {
        if to.is_file() && !from.is_dir() {
            // 目标已有同名文件时以目标为准，避免用旧缓存覆盖用户新位置的数据。
            return Ok(());
        }
        return Err(format!("缓存目标路径类型冲突，拒绝覆盖：{}", to.display()));
    }
    fs::copy(from, to).map(|_| ()).map_err(|e| {
        format!(
            "复制缓存文件失败（{} → {}）：{}",
            from.display(),
            to.display(),
            e
        )
    })
}

fn copy_cache_dirs(old_root: &Path, new_root: &Path) -> Result<(), String> {
    if normalize_dir(old_root) == normalize_dir(new_root) {
        return Ok(());
    }
    for sub in CACHE_SUBDIRS {
        let from = old_root.join(sub);
        if from.exists() {
            copy_cache_entry(&from, &new_root.join(sub))?;
        }
    }
    Ok(())
}

/// 配置写入成功后才清理旧缓存；只删除已知子目录，保留用户放在缓存根下的其它文件。
fn cleanup_migrated_cache(old_root: &Path) {
    for sub in CACHE_SUBDIRS {
        let path = old_root.join(sub);
        if path.exists() {
            let _ = remove_source(&path);
        }
    }
    let _ = fs::remove_dir(old_root);
}

fn apply_set_location(
    config: &Path,
    default_base: &Path,
    current: &CachePathsState,
    parent_dir: Option<String>,
    migrate_existing: bool,
) -> Result<CachePathsState, String> {
    let requested = parent_dir
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .map(PathBuf::from);

    let (candidate_root, new_parent) = match requested.as_deref() {
        Some(parent) => (
            resolve_folio_cache_dir(Some(parent), default_base),
            Some(parent.to_path_buf()),
        ),
        None => (resolve_folio_cache_dir(None, default_base), None),
    };

    let root_changed = normalize_dir(&candidate_root) != normalize_dir(&current.cache_root);
    if root_changed
        && is_nested_dir(
            &normalize_dir(&candidate_root),
            &normalize_dir(&current.cache_root),
        )
    {
        return Err("新缓存位置不能位于当前缓存目录内部，也不能包含当前缓存目录。".to_string());
    }

    let new_root = match requested.as_deref() {
        Some(parent) => validate_and_prepare_root(parent, default_base)?,
        None => candidate_root,
    };

    if root_changed {
        ensure_cache_subdirs(&new_root);
        if migrate_existing {
            // 先复制、不删源；配置写入成功后才切换并清理旧缓存。
            // 复制失败 / 配置写入失败时旧缓存仍完整可用。
            copy_cache_dirs(&current.cache_root, &new_root)
                .map_err(|e| format!("复制旧缓存失败：{}", e))?;
        }
    }

    let parent_changed = new_parent.as_deref().map(normalize_dir)
        != current.custom_parent.as_deref().map(normalize_dir);
    if root_changed || parent_changed {
        write_storage_paths_file(config, new_parent.as_deref())?;
        if root_changed {
            crate::thumbnails::clear_memory_cache();
            crate::folder_stat_store::set_path(
                new_root.join("index").join(FOLDER_STAT_CACHE_FILE),
            );
            crate::thumb_manifest::set_path(
                new_root.join("index").join(THUMB_MANIFEST_FILE),
            );
            if migrate_existing {
                // 配置已切换，旧缓存不再被使用；同步清理，避免用户立刻切回旧位置时
                // 与后台删除线程发生竞态。
                cleanup_migrated_cache(&current.cache_root);
            }
        }
        let next = CachePathsState {
            cache_root: new_root,
            custom_parent: new_parent,
        };
        if let Ok(mut guard) = lock_paths().write() {
            *guard = next.clone();
        }
        return Ok(next);
    }

    Ok(current.clone())
}

/// 统计必须走后台线程，避免 2 万+ 缩略图把主线程卡住。
fn count_storage_info(state: CachePathsState) -> CacheStorageInfo {
    collect_storage_info(&state)
}

#[tauri::command]
pub async fn get_cache_storage_info(app: AppHandle) -> Result<CacheStorageInfo, String> {
    let state = current_state(&app);
    tokio::task::spawn_blocking(move || count_storage_info(state))
        .await
        .map_err(|e| format!("统计缓存占用失败：{}", e))
}

#[tauri::command]
pub async fn set_cache_storage_location(
    app: AppHandle,
    parent_dir: Option<String>,
    migrate_existing: bool,
) -> Result<CacheStorageInfo, String> {
    let config = config_dir(&app);
    let default_base = default_cache_base(&app);
    let current = current_state(&app);
    tokio::task::spawn_blocking(move || {
        let next = apply_set_location(
            &config,
            &default_base,
            &current,
            parent_dir,
            migrate_existing,
        )?;
        Ok::<CacheStorageInfo, String>(count_storage_info(next))
    })
    .await
    .map_err(|e| format!("设置缓存位置失败：{}", e))?
}

#[tauri::command]
pub fn path_is_directory(path: String) -> bool {
    Path::new(path.trim()).is_dir()
}

#[tauri::command]
pub fn open_directory_in_explorer(path: String) -> Result<(), String> {
    let dir = PathBuf::from(path.trim());
    if !dir.exists() {
        return Err("目录不存在，可能已被移动或删除。".to_string());
    }
    if !dir.is_dir() {
        return Err("所选路径不是文件夹。".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer.exe")
            .arg(&dir)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("打开资源管理器失败：{}", e))
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = dir;
        Err("当前平台暂不支持打开资源管理器".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("folio_paths_{}_{}", tag, nanos));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn resolve_appends_folio_cache_dir() {
        let base = Path::new("C:\\Users\\me\\AppData\\Local\\com.folio.explorer");
        assert_eq!(
            resolve_folio_cache_dir(Some(Path::new("D:\\Data")), base),
            PathBuf::from("D:\\Data").join(FOLIO_CACHE_DIR_NAME)
        );
    }

    #[test]
    fn resolve_avoids_nested_folio_cache_dir() {
        let base = Path::new("C:\\cache");
        let dir = PathBuf::from("E:\\Media").join(FOLIO_CACHE_DIR_NAME);
        assert_eq!(resolve_folio_cache_dir(Some(&dir), base), dir);
        assert_eq!(
            resolve_folio_cache_dir(Some(Path::new("E:\\Media\\Folio缓存\\")), base),
            Path::new("E:\\Media\\Folio缓存\\").to_path_buf()
        );
    }

    #[test]
    fn resolve_falls_back_to_default_base() {
        let base = Path::new("C:\\DefaultCache");
        assert_eq!(
            resolve_folio_cache_dir(None, base),
            base.join(FOLIO_CACHE_DIR_NAME)
        );
        assert_eq!(
            resolve_folio_cache_dir(Some(Path::new("   ")), base),
            base.join(FOLIO_CACHE_DIR_NAME)
        );
    }

    #[test]
    fn copy_cache_copies_without_deleting_source_until_cleanup() {
        let old = temp_dir("old");
        let new = temp_dir("new");
        fs::create_dir_all(old.join("thumbnails")).unwrap();
        fs::create_dir_all(old.join("index")).unwrap();
        fs::create_dir_all(old.join("logs")).unwrap();
        fs::write(old.join("thumbnails").join("a.jpg"), b"thumb").unwrap();
        fs::write(old.join("index").join("file_index.json"), b"{}").unwrap();
        fs::write(old.join("logs").join("crash.log"), b"boom").unwrap();

        copy_cache_dirs(&old, &new).unwrap();

        assert_eq!(
            fs::read(new.join("thumbnails").join("a.jpg")).unwrap(),
            b"thumb"
        );
        assert!(new.join("index").join("file_index.json").exists());
        assert!(new.join("logs").join("crash.log").exists());
        // 配置尚未写入前，旧缓存必须完整保留，便于失败回滚。
        assert!(old.join("thumbnails").join("a.jpg").exists());
        assert!(old.join("index").join("file_index.json").exists());
        assert!(old.join("logs").join("crash.log").exists());

        cleanup_migrated_cache(&old);
        assert!(!old.exists(), "配置成功后才应清理旧缓存根");
        let _ = fs::remove_dir_all(&new);
    }

    #[test]
    fn copy_cache_keeps_existing_destination_files() {
        let old = temp_dir("old_merge");
        let new = temp_dir("new_merge");
        fs::create_dir_all(old.join("thumbnails")).unwrap();
        fs::create_dir_all(new.join("thumbnails")).unwrap();
        fs::write(old.join("thumbnails").join("a.jpg"), b"old").unwrap();
        fs::write(new.join("thumbnails").join("b.jpg"), b"keep").unwrap();
        fs::write(new.join("thumbnails").join("a.jpg"), b"new-wins").unwrap();

        copy_cache_dirs(&old, &new).unwrap();

        assert_eq!(
            fs::read(new.join("thumbnails").join("a.jpg")).unwrap(),
            b"new-wins"
        );
        assert!(new.join("thumbnails").join("b.jpg").exists());
        // 源始终保留，等配置成功后再清理。
        assert!(old.join("thumbnails").join("a.jpg").exists());
        let _ = fs::remove_dir_all(&old);
        let _ = fs::remove_dir_all(&new);
    }

    #[test]
    fn copy_cache_failure_keeps_source() {
        let old = temp_dir("old_fail");
        let new = temp_dir("new_fail");
        fs::create_dir_all(old.join("thumbnails")).unwrap();
        fs::write(old.join("thumbnails").join("a.jpg"), b"keep-me").unwrap();
        // 目标 thumbnails 被一个同名文件占住，复制必然失败。
        fs::write(new.join("thumbnails"), b"blocked").unwrap();

        let result = copy_cache_dirs(&old, &new);

        assert!(result.is_err(), "目标不可写时必须返回错误");
        assert_eq!(
            fs::read(old.join("thumbnails").join("a.jpg")).unwrap(),
            b"keep-me",
            "复制失败时绝不能删除源缓存"
        );
        let _ = fs::remove_dir_all(&old);
        let _ = fs::remove_dir_all(&new);
    }

    #[test]
    fn config_write_failure_keeps_old_cache() {
        let base = temp_dir("cfg_fail");
        let old_root = base.join("old_cache");
        fs::create_dir_all(old_root.join("thumbnails")).unwrap();
        fs::write(old_root.join("thumbnails").join("a.jpg"), b"survive").unwrap();

        let new_parent = base.join("new_parent");
        fs::create_dir_all(&new_parent).unwrap();
        // 把配置路径做成普通文件：写 config/storage_paths.json 必然失败。
        let config_file = base.join("not_a_dir");
        fs::write(&config_file, b"keep").unwrap();

        let current = CachePathsState {
            cache_root: old_root.clone(),
            custom_parent: None,
        };
        let result = apply_set_location(
            &config_file,
            &base,
            &current,
            Some(new_parent.to_string_lossy().into_owned()),
            true,
        );

        assert!(result.is_err(), "配置写入失败应返回错误");
        assert_eq!(
            fs::read(old_root.join("thumbnails").join("a.jpg")).unwrap(),
            b"survive",
            "配置失败时旧缓存必须完整保留"
        );
        assert_eq!(fs::read(&config_file).unwrap(), b"keep");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn legacy_thumbnail_migration_resumes_with_existing_target() {
        let base = temp_dir("legacy_base");
        let root = base.join(FOLIO_CACHE_DIR_NAME);
        fs::create_dir_all(root.join("thumbnails")).unwrap();
        fs::create_dir_all(base.join("folio_thumbnails")).unwrap();
        fs::write(base.join("folio_thumbnails").join("a.jpg"), b"legacy").unwrap();
        fs::write(root.join("thumbnails").join("b.jpg"), b"keep").unwrap();

        migrate_legacy_thumbnails(&base, &root);

        assert!(root.join("thumbnails").join("a.jpg").exists());
        assert!(root.join("thumbnails").join("b.jpg").exists());
        assert!(!base.join("folio_thumbnails").exists());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn collection_counts_each_kind_of_cache() {
        let root = temp_dir("info");
        fs::create_dir_all(root.join("thumbnails")).unwrap();
        fs::create_dir_all(root.join("index")).unwrap();
        fs::create_dir_all(root.join("logs")).unwrap();
        fs::write(root.join("thumbnails").join("a.jpg"), vec![0u8; 10]).unwrap();
        fs::write(root.join("thumbnails").join("b.jpg"), vec![0u8; 20]).unwrap();
        fs::write(root.join("index").join("file_index.json"), vec![0u8; 30]).unwrap();
        fs::write(root.join("logs").join("crash.log"), vec![0u8; 40]).unwrap();

        let info = collect_storage_info(&CachePathsState {
            cache_root: root.clone(),
            custom_parent: None,
        });
        assert_eq!(info.thumb_files, 2);
        assert_eq!(info.thumb_bytes, 30);
        assert_eq!(info.index_bytes, 30);
        assert_eq!(info.log_bytes, 40);
        assert_eq!(info.total_bytes, 100);
        assert!(!info.is_custom);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn settings_mirror_roundtrip_and_size_guard() {
        let dir = temp_dir("mirror");
        let path = dir.join(SETTINGS_MIRROR_FILE);
        assert!(read_settings_mirror_file(&path).is_none());

        let sample = r#"{"schemaVersion":1,"theme":"dark"}"#;
        write_settings_mirror_file(&path, sample).unwrap();
        assert_eq!(read_settings_mirror_file(&path).as_deref(), Some(sample));

        let too_big = "a".repeat(MAX_SETTINGS_MIRROR_BYTES + 1);
        assert!(write_settings_mirror_file(&path, &too_big).is_err());

        let _ = fs::remove_dir_all(&dir);
    }
}
