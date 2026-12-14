use super::*;
use crate::natural_sort::natural_cmp;
use rayon::prelude::*;
use std::fs;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::path::{Path, PathBuf};

#[tauri::command]
pub async fn get_quick_locations() -> Result<Vec<QuickLocation>, String> {
    tokio::task::spawn_blocking(get_quick_locations_sync)
        .await
        .map_err(|e| format!("任务失败: {}", e))?
}

#[cfg(target_os = "windows")]
fn get_drive_type_code(root: &str) -> u32 {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    extern "system" {
        fn GetDriveTypeW(lpRootPathName: *const u16) -> u32;
    }

    let wide: Vec<u16> = OsStr::new(root).encode_wide().chain(Some(0)).collect();
    unsafe { GetDriveTypeW(wide.as_ptr()) }
}

#[cfg(target_os = "windows")]
fn windows_drive_info(
    root: &str,
    drive_type_code: u32,
) -> (String, String, Option<u64>, Option<u64>, bool) {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    extern "system" {
        fn GetVolumeInformationW(
            lpRootPathName: *const u16,
            lpVolumeNameBuffer: *mut u16,
            nVolumeNameSize: u32,
            lpVolumeSerialNumber: *mut u32,
            lpMaximumComponentLength: *mut u32,
            lpFileSystemFlags: *mut u32,
            lpFileSystemNameBuffer: *mut u16,
            nFileSystemNameSize: u32,
        ) -> i32;
        fn GetDiskFreeSpaceExW(
            lpDirectoryName: *const u16,
            lpFreeBytesAvailableToCaller: *mut u64,
            lpTotalNumberOfBytes: *mut u64,
            lpTotalNumberOfFreeBytes: *mut u64,
        ) -> i32;
    }

    let wide: Vec<u16> = OsStr::new(root).encode_wide().chain(Some(0)).collect();
    let drive_type_str = match drive_type_code {
        2 => "removable",
        4 => "network",
        5 => "optical",
        _ => "fixed",
    }
    .to_string();

    // 网络盘/光驱：不做卷信息与容量查询，这两步在断连的映射盘上可能卡好几秒，
    // 而启动时的快捷目录枚举会因此一起变慢。
    let skip_io = drive_type_code == 4 || drive_type_code == 5;

    let mut label = String::new();
    let mut fs_name = String::new();
    if !skip_io {
        let mut vol_buf = vec![0u16; 261];
        let mut fs_buf = vec![0u16; 64];
        let ok = unsafe {
            GetVolumeInformationW(
                wide.as_ptr(),
                vol_buf.as_mut_ptr(),
                vol_buf.len() as u32,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                fs_buf.as_mut_ptr(),
                fs_buf.len() as u32,
            )
        };

        if ok != 0 {
            let len = vol_buf
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(vol_buf.len());
            label = String::from_utf16_lossy(&vol_buf[..len]).trim().to_string();
            let fs_len = fs_buf.iter().position(|&c| c == 0).unwrap_or(fs_buf.len());
            fs_name = String::from_utf16_lossy(&fs_buf[..fs_len])
                .trim()
                .to_string();
        }
    } else if drive_type_code == 4 {
        // 网络盘用已映射的盘符名当标题，避免额外一次 IO
        label = format!("网络驱动器 ({})", root.trim_end_matches('\\'));
    }

    if label.is_empty() {
        label = match drive_type_code {
            2 => "可移动磁盘".to_string(),
            4 => "网络驱动器".to_string(),
            5 => "光驱".to_string(),
            _ => "本地磁盘".to_string(),
        };
    }

    let (total_bytes, free_bytes) = if drive_type_code != 5 && drive_type_code != 4 {
        let mut free_avail: u64 = 0;
        let mut total: u64 = 0;
        let mut free_total: u64 = 0;
        let ok_space = unsafe {
            GetDiskFreeSpaceExW(wide.as_ptr(), &mut free_avail, &mut total, &mut free_total)
        };
        if ok_space != 0 && total > 0 {
            (Some(total), Some(free_avail))
        } else {
            (None, None)
        }
    } else {
        (None, None)
    };

    let fs_upper = fs_name.to_ascii_uppercase();
    let standard_local_fs = matches!(
        fs_upper.as_str(),
        "NTFS" | "FAT32" | "FAT" | "EXFAT" | "REFS"
    );
    let huge_virtual_capacity = total_bytes.unwrap_or(0) > 100 * 1024u64.pow(4);
    let is_remote = drive_type_code == 4
        || (!fs_upper.is_empty() && !standard_local_fs)
        || huge_virtual_capacity;

    if let Some(letter) = root.chars().next().map(|c| c.to_ascii_uppercase()) {
        if let Ok(mut cache) = drive_remote_cache().lock() {
            cache.insert(letter, is_remote);
        }
    }

    (label, drive_type_str, total_bytes, free_bytes, is_remote)
}

fn is_remote_or_virtual_path(path: &str) -> bool {
    if path.starts_with(r"\\") {
        return true;
    }
    #[cfg(target_os = "windows")]
    {
        let mut chars = path.chars();
        if let (Some(letter), Some(':')) = (chars.next(), chars.next()) {
            let upper = letter.to_ascii_uppercase();
            if let Ok(cache) = drive_remote_cache().lock() {
                if let Some(&cached) = cache.get(&upper) {
                    return cached;
                }
            }
            let root = format!("{}:\\", upper);
            let code = get_drive_type_code(&root);
            if code <= 1 {
                return false;
            }
            let (_, _, _, _, is_remote) = windows_drive_info(&root, code);
            return is_remote;
        }
    }
    false
}

fn get_quick_locations_sync() -> Result<Vec<QuickLocation>, String> {
    let mut locations = Vec::new();
    let candidates = [
        ("下载", dirs::download_dir()),
        ("图片", dirs::picture_dir()),
        ("桌面", dirs::desktop_dir()),
        ("文档", dirs::document_dir()),
        ("用户目录", dirs::home_dir()),
    ];

    for (label, maybe_dir) in candidates {
        if let Some(dir) = maybe_dir {
            if dir.exists() {
                locations.push(QuickLocation {
                    name: label.to_string(),
                    path: normalize_path_string(&dir),
                    kind: "user".to_string(),
                    badge: None,
                    total_bytes: None,
                    free_bytes: None,
                    drive_type: None,
                    is_remote: false,
                });
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        let letters: Vec<char> = (b'A'..=b'Z').map(|b| b as char).collect();
        let mut drives: Vec<(char, QuickLocation)> = letters
            .into_par_iter()
            .filter_map(|letter| {
                let root = format!("{}:\\", letter);
                // 用 GetDriveTypeW 判断盘符是否存在/类型：它是本地注册表级调用，
                // 比 Path::exists() 在断连的映射盘上快得多。
                let code = get_drive_type_code(&root);
                if code <= 1 {
                    return None;
                }
                let (label, drive_type, total_bytes, free_bytes, is_remote) =
                    windows_drive_info(&root, code);
                Some((
                    letter,
                    QuickLocation {
                        name: label,
                        path: root,
                        kind: "drive".to_string(),
                        badge: Some(format!("{}:", letter)),
                        total_bytes,
                        free_bytes,
                        drive_type: Some(drive_type),
                        is_remote,
                    },
                ))
            })
            .collect();
        drives.sort_by_key(|(letter, _)| *letter);
        for (_, loc) in drives {
            locations.push(loc);
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        if Path::new("/").exists() {
            locations.push(QuickLocation {
                name: "Root (/)".to_string(),
                path: "/".to_string(),
                kind: "drive".to_string(),
                badge: Some("/".to_string()),
                total_bytes: None,
                free_bytes: None,
                drive_type: Some("fixed".to_string()),
                is_remote: false,
            });
        }
    }

    Ok(locations)
}

fn is_hidden_or_system(name: &str, meta: &fs::Metadata) -> bool {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::fs::MetadataExt;
        let _ = name;
        const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
        const FILE_ATTRIBUTE_SYSTEM: u32 = 0x4;
        (meta.file_attributes() & (FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM)) != 0
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = meta;
        name.starts_with('.')
    }
}

#[tauri::command]
pub async fn list_subfolders(
    path: String,
    show_hidden: Option<bool>,
) -> Result<Vec<FolderEntry>, String> {
    let include_hidden = show_hidden.unwrap_or(false);
    tokio::task::spawn_blocking(move || list_subfolders_sync(path, include_hidden))
        .await
        .map_err(|e| format!("任务失败: {}", e))?
}

fn list_subfolders_sync(path: String, show_hidden: bool) -> Result<Vec<FolderEntry>, String> {
    let dir_path = to_extended_path(Path::new(&path));
    let read_dir = fs::read_dir(&dir_path)
        .map_err(|e| format_io_error("读取目录", Path::new(&path), &e))?;

    let mut raw_dirs: Vec<(String, PathBuf, i64, i64)> = Vec::new();
    for entry_res in read_dir {
        let Ok(entry) = entry_res else { continue };
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_dir() {
            continue;
        }
        let entry_path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        let meta = entry.metadata().ok();
        if !show_hidden {
            if let Some(ref m) = meta {
                if is_hidden_or_system(&name, m) {
                    continue;
                }
            }
        }
        let (modified_ms, created_ms) = meta
            .map(|m| (modified_ms_from_meta(&m), created_ms_from_meta(&m)))
            .unwrap_or((0, 0));
        raw_dirs.push((name, entry_path, modified_ms, created_ms));
    }

    let is_remote = is_remote_or_virtual_path(&path);
    let mut folders: Vec<FolderEntry> = if is_remote || raw_dirs.len() > 30 {
        raw_dirs
            .into_iter()
            .map(|(name, entry_path, modified_ms, created_ms)| FolderEntry {
                name,
                path: normalize_path_string(&entry_path),
                modified_ms,
                created_ms,
                has_children: true,
            })
            .collect()
    } else {
        raw_dirs
            .into_par_iter()
            .map(|(name, entry_path, modified_ms, created_ms)| {
                let has_children = fs::read_dir(&entry_path)
                    .ok()
                    .map(|mut rd| {
                        rd.any(|sub| {
                            sub.ok()
                                .and_then(|s| s.file_type().ok())
                                .map(|ft| ft.is_dir())
                                .unwrap_or(false)
                        })
                    })
                    .unwrap_or(false);

                FolderEntry {
                    name,
                    path: normalize_path_string(&entry_path),
                    modified_ms,
                    created_ms,
                    has_children,
                }
            })
            .collect()
    };

    folders.sort_by(|a, b| natural_cmp(&a.name, &b.name));
    Ok(folders)
}

#[tauri::command]
pub async fn list_directory(
    path: String,
    show_hidden: Option<bool>,
    keep_generation: Option<bool>,
) -> Result<DirectoryListing, String> {
    let include_hidden = show_hidden.unwrap_or(false);
    let keep_gen = keep_generation.unwrap_or(false);
    tokio::task::spawn_blocking(move || list_directory_sync(path, include_hidden, keep_gen))
        .await
        .map_err(|e| format!("任务失败: {}", e))?
}

static IMAGE_DIM_CACHE: std::sync::OnceLock<
    std::sync::Mutex<std::collections::HashMap<String, (u64, i64, u32, u32)>>,
> = std::sync::OnceLock::new();

fn image_dim_cache() -> &'static std::sync::Mutex<std::collections::HashMap<String, (u64, i64, u32, u32)>> {
    IMAGE_DIM_CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

fn read_image_dimensions_oriented(path: &str, ext: &str) -> Option<(u32, u32)> {
    let ext_path = to_extended_path(Path::new(path));
    if matches!(ext, "jpg" | "jpeg" | "jfif") {
        // 单次打开读取前 64 KiB，同时解析尺寸和 EXIF 方向，避免对同一张 JPEG 打开两次文件
        if let Ok(mut file) = fs::File::open(&ext_path) {
            use std::io::Read;
            let mut buf = vec![0u8; 64 * 1024];
            let mut total = 0usize;
            while total < buf.len() {
                match file.read(&mut buf[total..]) {
                    Ok(0) => break,
                    Ok(n) => total += n,
                    Err(_) => break,
                }
            }
            buf.truncate(total);
            if total >= 4 {
                let dim = imagesize::blob_size(&buf)
                    .ok()
                    .or_else(|| imagesize::size(&ext_path).ok())?;
                let (mut w, mut h) = (dim.width as u32, dim.height as u32);
                if let Some(5 | 6 | 7 | 8) = parse_jpeg_exif_orientation_bytes(&buf) {
                    std::mem::swap(&mut w, &mut h);
                }
                return Some((w, h));
            }
        }
        return None;
    }

    let dim = imagesize::size(&ext_path).ok()?;
    Some((dim.width as u32, dim.height as u32))
}

fn list_directory_sync(
    path: String,
    show_hidden: bool,
    keep_generation: bool,
) -> Result<DirectoryListing, String> {
    // keep_generation=true 用于「同一目录的原地刷新」（删除/移动后）：
    // 不推进 generation，前端虚拟容器不重建，已有缩略图 URL 不变，避免整页闪白重载。
    let generation = if keep_generation {
        crate::thumbnails::current_generation()
    } else {
        crate::thumbnails::bump_generation()
    };
    let dir_path = to_extended_path(Path::new(&path));
    if !dir_path.exists() {
        return Err(format!("路径不存在: {}", path));
    }
    if !dir_path.is_dir() {
        return Err(format!("不是有效文件夹: {}", path));
    }

    let read_dir = fs::read_dir(&dir_path)
        .map_err(|e| format_io_error("读取目录", Path::new(&path), &e))?;

    let mut raw_entries = Vec::new();
    for entry_res in read_dir {
        let Ok(entry) = entry_res else { continue };
        let entry_path = entry.path();
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let is_dir = meta.is_dir();
        let name = entry.file_name().to_string_lossy().to_string();
        if !show_hidden && is_hidden_or_system(&name, &meta) {
            continue;
        }
        let ext = if is_dir {
            String::new()
        } else {
            entry_path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.to_ascii_lowercase())
                .unwrap_or_default()
        };
        let kind = if is_dir {
            "folder".to_string()
        } else {
            classify_extension(&ext).to_string()
        };
        let modified_ms = modified_ms_from_meta(&meta);
        let created_ms = created_ms_from_meta(&meta);
        let norm_path = normalize_path_string(&entry_path);
        let size = if is_dir { 0 } else { meta.len() };

        let is_cloud_only = !is_dir && is_cloud_placeholder_meta(&meta);

        raw_entries.push(FileEntry {
            name,
            path: norm_path,
            ext,
            kind,
            size,
            modified_ms,
            created_ms,
            width: None,
            height: None,
            relative_dir: None,
            is_cloud_only,
        });
    }

    // 批量查一次文件夹体积缓存，避免在 read_dir 循环里逐条抢锁
    if raw_entries.iter().any(|e| e.kind == "folder") {
        if let Ok(mut cache) = folder_stat_cache().lock() {
            for item in &mut raw_entries {
                if item.kind == "folder" {
                    if let Some((mtime, stat)) = cache.get(&item.path) {
                        if mtime == item.modified_ms && !stat.covers_only {
                            item.size = stat.size;
                        }
                    }
                }
            }
        }
    }

    let is_remote = is_remote_or_virtual_path(&path);
    let skip_cloud = skip_cloud_placeholders_enabled();

    // 先从内存尺寸缓存批量回填（同一文件只要大小与修改时间未变，零磁盘 IO 命中）
    if !is_remote {
        if let Ok(cache) = image_dim_cache().lock() {
            for item in &mut raw_entries {
                if item.kind == "image" && item.ext != "svg" {
                    if let Some(&(sz, mtime, w, h)) = cache.get(&item.path) {
                        if sz == item.size && mtime == item.modified_ms {
                            item.width = Some(w);
                            item.height = Some(h);
                        }
                    }
                }
            }
        }
    }

    // 首屏只需要前 120 张未缓存图的真实宽高；剩下的交给前端「图片加载后按真实比例校正」，
    // 显著降低机械硬盘大目录首次打开的随机寻道耗时。
    // 云端占位文件开启保护时不读文件头，避免把 OneDrive 文件全部自动拉到本地。
    const DIM_PROBE_LIMIT: usize = 120;
    if !is_remote {
        let mut to_probe_indices: Vec<usize> = Vec::new();
        for (idx, item) in raw_entries.iter().enumerate() {
            if item.kind == "image"
                && item.ext != "svg"
                && item.width.is_none()
                && !(skip_cloud && item.is_cloud_only)
            {
                to_probe_indices.push(idx);
                if to_probe_indices.len() >= DIM_PROBE_LIMIT {
                    break;
                }
            }
        }
        if !to_probe_indices.is_empty() {
            let probed: Vec<(usize, Option<(u32, u32)>)> = to_probe_indices
                .into_par_iter()
                .map(|idx| {
                    let item = &raw_entries[idx];
                    (idx, read_image_dimensions_oriented(&item.path, &item.ext))
                })
                .collect();

            if let Ok(mut cache) = image_dim_cache().lock() {
                if cache.len() > 24_000 {
                    cache.clear();
                }
                for (idx, dim) in probed {
                    if let Some((w, h)) = dim {
                        let item = &mut raw_entries[idx];
                        item.width = Some(w);
                        item.height = Some(h);
                        cache.insert(item.path.clone(), (item.size, item.modified_ms, w, h));
                    }
                }
            } else {
                for (idx, dim) in probed {
                    if let Some((w, h)) = dim {
                        raw_entries[idx].width = Some(w);
                        raw_entries[idx].height = Some(h);
                    }
                }
            }
        }
    }

    raw_entries.sort_by(|a, b| {
        let a_dir = a.kind == "folder";
        let b_dir = b.kind == "folder";
        match (a_dir, b_dir) {
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            _ => natural_cmp(&a.name, &b.name),
        }
    });

    let mut total_folders = 0usize;
    let mut total_files = 0usize;
    let mut total_size = 0u64;
    for item in &raw_entries {
        if item.kind == "folder" {
            total_folders += 1;
        } else {
            total_files += 1;
            total_size += item.size;
        }
    }

    let canonical_or_input = normalize_path_string(&dir_path);
    let parent_path = compute_parent_path(&dir_path);

    Ok(DirectoryListing {
        path: canonical_or_input,
        parent_path,
        entries: raw_entries,
        total_files,
        total_folders,
        total_size,
        generation,
        recursive: false,
        truncated: false,
        is_remote,
        query: None,
    })
}

pub(crate) fn should_skip_dir_name(name: &str) -> bool {
    name.eq_ignore_ascii_case("$RECYCLE.BIN")
        || name.eq_ignore_ascii_case("System Volume Information")
        || name == ".git"
        || name == "node_modules"
}

/// 统计文件夹根目录下的直接子项数量（文件 + 文件夹），跳过隐藏 / 系统项与临时目录。
/// 与进入该文件夹后状态栏显示的条目数保持一致，用于文件夹卡片上的「N 项」。
fn count_direct_entries(root: &Path) -> u32 {
    let Ok(rd) = fs::read_dir(root) else {
        return 0;
    };
    let mut count = 0u32;
    for entry_res in rd {
        let Ok(entry) = entry_res else { continue };
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        let name = entry.file_name().to_string_lossy().to_string();
        if ft.is_dir() && should_skip_dir_name(&name) {
            continue;
        }
        let hidden = entry
            .metadata()
            .map(|meta| is_hidden_or_system(&name, &meta))
            .unwrap_or(false);
        if hidden {
            continue;
        }
        count = count.saturating_add(1);
    }
    count
}

#[tauri::command]
pub async fn list_directory_recursive(
    path: String,
    kind_filter: String,
    max_results: Option<usize>,
    show_hidden: Option<bool>,
    keep_generation: Option<bool>,
    query: Option<String>,
) -> Result<DirectoryListing, String> {
    let include_hidden = show_hidden.unwrap_or(false);
    let keep_gen = keep_generation.unwrap_or(false);
    tokio::task::spawn_blocking(move || {
        list_directory_recursive_sync(
            path,
            kind_filter,
            max_results,
            include_hidden,
            keep_gen,
            query,
        )
    })
    .await
    .map_err(|e| format!("任务失败: {}", e))?
}

/// 每发起一次递归搜索 +1；正在进行的旧扫描发现序号变化即自行取消。
static RECURSIVE_SEARCH_SEQ: AtomicU64 = AtomicU64::new(0);

/// 带关键词的递归扫描最多访问这么多条目，防止在超大目录树上无限期扫描。
const RECURSIVE_SEARCH_MAX_VISITED: usize = 250_000;
const RECURSIVE_SEARCH_CANCEL_CHECK_INTERVAL: usize = 256;

/// 递归搜索专用的有界线程池：与缩略图池、文件夹统计池隔离，搜索不会饿死它们。
static SEARCH_POOL: std::sync::OnceLock<rayon::ThreadPool> = std::sync::OnceLock::new();

fn search_pool() -> &'static rayon::ThreadPool {
    SEARCH_POOL.get_or_init(|| {
        rayon::ThreadPoolBuilder::new()
            .num_threads(4)
            .thread_name(|i| format!("folio-search-{}", i))
            .build()
            .expect("failed to build recursive search pool")
    })
}

/// 递归搜索的关键词匹配器：对每个文件名匹配时零堆分配。
#[derive(Debug, PartialEq)]
enum QueryMatcher {
    /// 关键词无大小写之分（纯中文 / 日文 / 韩文 / 数字 / 符号）：直接子串查找。
    Exact(String),
    /// 纯 ASCII 关键词：按字节做 ASCII 大小写无关比较。
    AsciiCaseInsensitive(Vec<u8>),
    /// 含大小写之分的非 ASCII 关键词（拉丁扩展 / 西里尔 / 希腊等）：退回逐个转小写。
    UnicodeCaseInsensitive(String),
}

impl QueryMatcher {
    /// 返回 `(去除首尾空白后的原始关键词, 匹配器)`；关键词为空时返回 `None`。
    fn from_query(raw: Option<&str>) -> Option<(String, Self)> {
        let trimmed = raw?.trim();
        if trimmed.is_empty() {
            return None;
        }
        let lower = trimmed.to_lowercase();
        let matcher = if trimmed.is_ascii() {
            Self::AsciiCaseInsensitive(lower.into_bytes())
        } else if lower == trimmed && trimmed.to_uppercase() == trimmed {
            Self::Exact(trimmed.to_string())
        } else {
            Self::UnicodeCaseInsensitive(lower)
        };
        Some((trimmed.to_string(), matcher))
    }

    fn matches(&self, haystack: &str) -> bool {
        match self {
            Self::Exact(q) => haystack.contains(q.as_str()),
            Self::AsciiCaseInsensitive(needle) => {
                if needle.len() == 1 {
                    haystack
                        .as_bytes()
                        .iter()
                        .any(|b| b.eq_ignore_ascii_case(&needle[0]))
                } else {
                    haystack
                        .as_bytes()
                        .windows(needle.len())
                        .any(|w| w.eq_ignore_ascii_case(needle))
                }
            }
            Self::UnicodeCaseInsensitive(q) => haystack.to_lowercase().contains(q.as_str()),
        }
    }
}

/// 递归搜索各工作线程共享的只读参数与原子 / 互斥状态。
struct SearchShared {
    root_path: PathBuf,
    kind_filter: String,
    limit: usize,
    show_hidden: bool,
    matcher: Option<QueryMatcher>,
    generation: u64,
    search_seq: u64,
    /// 已访问的目录条目数（文件 + 文件夹）
    visited_entries: AtomicUsize,
    matched_count: AtomicUsize,
    truncated: AtomicBool,
    /// 被更新的搜索或新的目录浏览取代
    cancelled: AtomicBool,
    /// 各目录扫描完成后一次性合并各自的命中结果，最小化锁竞争
    results: std::sync::Mutex<Vec<FileEntry>>,
}

impl SearchShared {
    #[inline]
    fn stopped(&self) -> bool {
        self.cancelled.load(Ordering::Relaxed) || self.truncated.load(Ordering::Relaxed)
    }

    #[inline]
    fn is_superseded(&self) -> bool {
        crate::thumbnails::current_generation() != self.generation
            || RECURSIVE_SEARCH_SEQ.load(Ordering::Relaxed) != self.search_seq
    }

    /// 记录一次命中；达到上限时标记截断并通知所有线程停止。
    #[inline]
    fn record_match(&self) {
        if self.matched_count.fetch_add(1, Ordering::Relaxed) + 1 >= self.limit {
            self.truncated.store(true, Ordering::Relaxed);
        }
    }
}

/// 扫描单个目录：命中收集到本地 Vec，子目录派发到线程池并行扫描，结束时合并一次。
fn scan_dir<'scope>(
    scope: &rayon::Scope<'scope>,
    shared: &'scope SearchShared,
    cur_dir: PathBuf,
) {
    if shared.stopped() {
        return;
    }
    if shared.is_superseded() {
        shared.cancelled.store(true, Ordering::Relaxed);
        return;
    }

    let Ok(read_dir) = fs::read_dir(&cur_dir) else {
        return;
    };

    let rel_dir = cur_dir
        .strip_prefix(&shared.root_path)
        .ok()
        .map(|p| normalize_path_string(p))
        .filter(|s| !s.is_empty());
    // 关键词命中当前所在子目录的相对路径时，该目录下的文件全部算命中
    let rel_dir_matches = match (&shared.matcher, &rel_dir) {
        (Some(m), Some(d)) => m.matches(d),
        (Some(_), None) => false,
        (None, _) => true,
    };

    let mut local_matches: Vec<FileEntry> = Vec::new();
    for entry_res in read_dir {
        let visited = shared.visited_entries.fetch_add(1, Ordering::Relaxed) + 1;
        if shared.matcher.is_some() && visited >= RECURSIVE_SEARCH_MAX_VISITED {
            shared.truncated.store(true, Ordering::Relaxed);
            break;
        }
        if visited % RECURSIVE_SEARCH_CANCEL_CHECK_INTERVAL == 0 && shared.is_superseded() {
            shared.cancelled.store(true, Ordering::Relaxed);
            break;
        }
        if shared.stopped() {
            break;
        }

        let Ok(entry) = entry_res else { continue };
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        let entry_path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();

        if ft.is_dir() {
            if !should_skip_dir_name(&name) {
                let dir_meta = if shared.show_hidden {
                    None
                } else {
                    entry.metadata().ok()
                };
                let hidden = dir_meta
                    .as_ref()
                    .map(|m| is_hidden_or_system(&name, m))
                    .unwrap_or(false);
                if !hidden {
                    // "all"（顶栏搜索）把子文件夹本身也作为结果返回，
                    // 这样搜文件夹名时能直接看到那个文件夹。
                    // 文件夹名不命中时它本身不算结果，但仍要下钻：它的子项可能命中。
                    let folder_matches_query = rel_dir_matches
                        || shared
                            .matcher
                            .as_ref()
                            .map(|m| m.matches(&name))
                            .unwrap_or(true);
                    if shared.kind_filter == "all" && folder_matches_query {
                        if let Some(meta) = dir_meta.or_else(|| entry.metadata().ok()) {
                            local_matches.push(FileEntry {
                                name,
                                path: normalize_path_string(&entry_path),
                                ext: String::new(),
                                kind: "folder".to_string(),
                                size: 0,
                                modified_ms: modified_ms_from_meta(&meta),
                                created_ms: created_ms_from_meta(&meta),
                                width: None,
                                height: None,
                                relative_dir: rel_dir.clone(),
                                is_cloud_only: false,
                            });
                            shared.record_match();
                            if shared.stopped() {
                                break;
                            }
                        }
                    }
                    if !shared.stopped() {
                        scope.spawn(move |scope| scan_dir(scope, shared, entry_path));
                    }
                }
            }
            continue;
        }

        if !ft.is_file() {
            continue;
        }

        let ext = entry_path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .unwrap_or_default();
        let kind = classify_extension(&ext);
        // "all" 表示不按类型过滤（搜索时递归扫描当前目录及所有子文件夹）
        if shared.kind_filter != "all" && kind != shared.kind_filter {
            continue;
        }

        // 关键词在读取 metadata 之前判断：不命中的文件不做昂贵的元数据系统调用
        if let Some(ref m) = shared.matcher {
            if !rel_dir_matches && !m.matches(&name) {
                continue;
            }
        }

        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if !shared.show_hidden && is_hidden_or_system(&name, &meta) {
            continue;
        }
        let size = meta.len();

        local_matches.push(FileEntry {
            name,
            path: normalize_path_string(&entry_path),
            ext,
            kind: kind.to_string(),
            size,
            modified_ms: modified_ms_from_meta(&meta),
            created_ms: created_ms_from_meta(&meta),
            width: None,
            height: None,
            relative_dir: rel_dir.clone(),
            is_cloud_only: is_cloud_placeholder_meta(&meta),
        });

        shared.record_match();
        if shared.stopped() {
            break;
        }
    }

    if !local_matches.is_empty() {
        shared
            .results
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .extend(local_matches);
    }
}

fn list_directory_recursive_sync(
    path: String,
    kind_filter: String,
    max_results: Option<usize>,
    show_hidden: bool,
    keep_generation: bool,
    query: Option<String>,
) -> Result<DirectoryListing, String> {
    let search_seq = RECURSIVE_SEARCH_SEQ.fetch_add(1, Ordering::Relaxed) + 1;
    let (query_trimmed, matcher) = match QueryMatcher::from_query(query.as_deref()) {
        Some((trimmed, m)) => (Some(trimmed), Some(m)),
        None => (None, None),
    };
    let generation = if keep_generation {
        crate::thumbnails::current_generation()
    } else {
        crate::thumbnails::bump_generation()
    };
    let root_path = to_extended_path(Path::new(&path));
    if !root_path.exists() {
        return Err(format!("路径不存在: {}", path));
    }
    if !root_path.is_dir() {
        return Err(format!("不是有效文件夹: {}", path));
    }

    let is_remote = is_remote_or_virtual_path(&path);
    let limit = max_results.unwrap_or(20_000);
    let shared = SearchShared {
        root_path: root_path.clone(),
        kind_filter,
        limit,
        show_hidden,
        matcher,
        generation,
        search_seq,
        visited_entries: AtomicUsize::new(0),
        matched_count: AtomicUsize::new(0),
        truncated: AtomicBool::new(false),
        cancelled: AtomicBool::new(false),
        results: std::sync::Mutex::new(Vec::new()),
    };

    search_pool().scope(|scope| scan_dir(scope, &shared, root_path.clone()));

    // 被更新的搜索或新的目录浏览取代：返回空结果，避免前端把旧搜索结果当成当前结果
    let cancelled = shared.cancelled.load(Ordering::Relaxed);
    let mut truncated = shared.truncated.load(Ordering::Relaxed);
    let mut matched = shared
        .results
        .into_inner()
        .unwrap_or_else(|poisoned| poisoned.into_inner());

    if cancelled {
        return Ok(DirectoryListing {
            path: normalize_path_string(&root_path),
            parent_path: compute_parent_path(&root_path),
            entries: Vec::new(),
            total_files: 0,
            total_folders: 0,
            total_size: 0,
            generation,
            recursive: true,
            truncated: false,
            is_remote,
            query: query_trimmed,
        });
    }

    // 各工作线程并行追加，命中数可能略超上限
    if matched.len() > limit {
        matched.truncate(limit);
        truncated = true;
    }
    let total_size = matched.iter().map(|e| e.size).sum::<u64>();

    matched.sort_by(|a, b| {
        let dir_cmp = natural_cmp(
            a.relative_dir.as_deref().unwrap_or(""),
            b.relative_dir.as_deref().unwrap_or(""),
        );
        if dir_cmp != std::cmp::Ordering::Equal {
            dir_cmp
        } else {
            natural_cmp(&a.name, &b.name)
        }
    });

    let total_files = matched.iter().filter(|e| e.kind != "folder").count();

    Ok(DirectoryListing {
        path: normalize_path_string(&root_path),
        parent_path: compute_parent_path(&root_path),
        total_files,
        total_folders: matched.len() - total_files,
        total_size,
        generation,
        recursive: true,
        truncated,
        is_remote,
        query: query_trimmed,
        entries: matched,
    })
}

#[tauri::command]
pub async fn compute_folder_stats(
    paths: Vec<String>,
    generation: u64,
    covers_only: Option<bool>,
    force_refresh: Option<bool>,
    seed_salt: Option<u64>,
) -> Result<Vec<FolderStat>, String> {
    let covers_only = covers_only.unwrap_or(false);
    let force_refresh = force_refresh.unwrap_or(false);
    tokio::task::spawn_blocking(move || {
        compute_folder_stats_inner(
            paths,
            generation,
            covers_only,
            force_refresh,
            seed_salt,
            &FolderScanBudget::for_mode(covers_only),
        )
    })
    .await
    .map_err(|e| format!("任务失败: {}", e))?
}

/// 后台预热的 generation 哨兵：不绑定任何目录，目录切换推进代际时不会被取消。
/// 真实代际从 1 开始递增，永远不会是 0。
pub const BACKGROUND_GENERATION: u64 = 0;

/// 前台请求绑定目录代际：用户切走目录后放弃剩余扫描；
/// 后台预热（generation = 0）与当前目录无关，始终跑完。
fn folder_stats_cancelled(generation: u64) -> bool {
    generation != BACKGROUND_GENERATION
        && crate::thumbnails::current_generation() != generation
}

/// 封面抽样随机种子：默认只由「文件夹路径 + 该文件夹 mtime」决定。
/// 同一文件夹内容不变时每次启动抽到的是同样的封面，
/// 缩略图磁盘缓存才能跨启动命中；目录 mtime 变化后才会重新抽样。
/// `seed_salt` 为 `None` / `0` 时不参与；非 0 时混入种子，
/// 用于「刷新封面」在目录内容不变的情况下重新抽样。
fn cover_sampling_seed(folder_path: &str, mtime: i64, seed_salt: Option<u64>) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    folder_path.hash(&mut h);
    mtime.hash(&mut h);
    if let Some(salt) = seed_salt.filter(|salt| *salt != 0) {
        salt.hash(&mut h);
    }
    // xorshift 状态不能为 0。
    h.finish() | 1
}

/// 单个文件夹一次遍历的时间 / 条目预算。
#[derive(Debug, Clone, Copy)]
struct FolderScanBudget {
    max_entries: usize,
    /// 主扫描阶段的时间预算；超时后体积与封面都视为不完整。
    max_duration: std::time::Duration,
    /// 封面抢救阶段在 `max_duration` 之外额外追加的时间预算。
    rescue_duration: std::time::Duration,
    /// 封面抢救阶段最多读取的目录数。
    rescue_max_dirs: usize,
}

impl FolderScanBudget {
    fn for_mode(covers_only: bool) -> Self {
        // 完整统计预算：1800ms / 5 万项。
        // 仅封面模式只需要凑满 4 张图片，预算压到 600ms / 800 项，
        // 保证 165+ 个文件夹的大目录也能在首屏快速出封面；
        // 一旦集满 4 张图会立即 break，绝不为体积统计继续遍历。
        // 机械盘上「根目录只有子文件夹、图片都在子目录里」的结构，
        // 首次寻道往往就要几百毫秒，预算给得太紧会在读到第一张图之前超时。
        const MAX_ENTRIES_PER_FOLDER: usize = 50_000;
        const MAX_COVER_ENTRIES_PER_FOLDER: usize = 800;
        if covers_only {
            FolderScanBudget {
                max_entries: MAX_COVER_ENTRIES_PER_FOLDER,
                max_duration: std::time::Duration::from_millis(600),
                rescue_duration: std::time::Duration::from_millis(2000),
                rescue_max_dirs: 24,
            }
        } else {
            FolderScanBudget {
                max_entries: MAX_ENTRIES_PER_FOLDER,
                max_duration: std::time::Duration::from_millis(1800),
                rescue_duration: std::time::Duration::from_millis(2000),
                rescue_max_dirs: 24,
            }
        }
    }
}

/// xorshift64* 风格的轻量伪随机数；`state` 不能为 0（种子已保证）。
fn xorshift_next(state: &mut u64) -> u64 {
    let mut x = *state;
    x ^= x << 13;
    x ^= x >> 7;
    x ^= x << 17;
    *state = x;
    x
}

/// 一次遍历的原始结果（尚未做「视频兜底 / 洗牌」）。
struct FolderScan {
    total_size: u64,
    file_count: u32,
    /// 遍历因超时或条目上限提前结束，没有走完整棵目录树。
    timed_out: bool,
    preview_images: Vec<String>,
    preview_videos: Vec<String>,
}

/// 广度优先遍历文件夹：收集体积与最多 4 张封面图 / 视频。
/// `cancelled` 返回 true 时立即放弃并返回 `None`。
fn scan_folder(
    root: &Path,
    covers_only: bool,
    seed: u64,
    budget: &FolderScanBudget,
    cancelled: impl Fn() -> bool,
) -> Option<FolderScan> {
    let started = std::time::Instant::now();
    let mut queue = std::collections::VecDeque::from([root.to_path_buf()]);
    let mut total_size = 0u64;
    let mut file_count = 0u32;
    let mut visited = 0usize;
    let mut timed_out = false;
    // 主扫描被中断时还没读完 / 还没开始读的那个目录，抢救阶段从它继续。
    let mut interrupted_at: Option<PathBuf> = None;
    let mut preview_images: Vec<String> = Vec::with_capacity(4);
    let mut preview_videos: Vec<String> = Vec::with_capacity(4);
    let mut image_seen = 0usize;
    let mut video_seen = 0usize;

    let mut rng_state: u64 = seed;

    // 广度优先遍历；仅封面模式集满 4 张图立刻结束整个扫描。
    'scan: while let Some(dir) = queue.pop_front() {
        if cancelled() {
            return None;
        }
        if covers_only && preview_images.len() >= 4 {
            break;
        }
        if started.elapsed() > budget.max_duration {
            timed_out = true;
            interrupted_at = Some(dir);
            break;
        }
        let Ok(rd) = fs::read_dir(&dir) else {
            continue;
        };
        for entry_res in rd {
            if covers_only && preview_images.len() >= 4 {
                break 'scan;
            }
            let Ok(entry) = entry_res else { continue };
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            visited += 1;
            if visited > budget.max_entries || started.elapsed() > budget.max_duration {
                timed_out = true;
                interrupted_at = Some(dir.clone());
                break 'scan;
            }
            if ft.is_dir() {
                let name = entry.file_name().to_string_lossy().to_string();
                if !should_skip_dir_name(&name) {
                    queue.push_back(entry.path());
                }
            } else if ft.is_file() {
                if !covers_only {
                    file_count = file_count.saturating_add(1);
                }
                let p = entry.path();
                let ext = p
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.to_ascii_lowercase())
                    .unwrap_or_default();
                let kind = classify_extension(&ext);
                if kind == "image" {
                    image_seen += 1;
                    if preview_images.len() < 4 {
                        preview_images.push(normalize_path_string(&p));
                    } else {
                        let j = (xorshift_next(&mut rng_state) as usize) % image_seen;
                        if j < 4 {
                            preview_images[j] = normalize_path_string(&p);
                        }
                    }
                } else if kind == "video" {
                    video_seen += 1;
                    if preview_videos.len() < 4 {
                        preview_videos.push(normalize_path_string(&p));
                    } else {
                        let j = (xorshift_next(&mut rng_state) as usize) % video_seen;
                        if j < 4 {
                            preview_videos[j] = normalize_path_string(&p);
                        }
                    }
                }
                // 仅封面模式不需要总大小，省掉每条文件的 metadata() 系统调用。
                if !covers_only {
                    if let Ok(meta) = entry.metadata() {
                        total_size = total_size.saturating_add(meta.len());
                    }
                }
            }
        }
    }

    // 封面抢救（Cover Rescue）：主扫描超时且一张封面都没找到，但还有没读过的子目录时，
    // 不能带着空封面退出——机械盘上图片往往就在第二、三层子目录里。
    // 这里只做轻量 read_dir 按扩展名找图 / 视频：不取 metadata、不算体积，
    // 额外最多 rescue_duration / rescue_max_dirs 个目录，一旦凑到封面立刻结束。
    if timed_out && preview_images.is_empty() && preview_videos.is_empty() {
        if let Some(dir) = interrupted_at.take() {
            queue.push_front(dir);
        }
        let rescue_deadline = budget.max_duration + budget.rescue_duration;
        let mut rescue_dirs = 0usize;
        // 被中断的目录重读时会把它已经排进队列的子目录再排一次，用已读列表去重，
        // 不让重复目录白白消耗 rescue_max_dirs 的额度。
        let mut rescue_seen: Vec<PathBuf> = Vec::new();
        'rescue: while let Some(dir) = queue.pop_front() {
            if cancelled() {
                return None;
            }
            if rescue_seen.iter().any(|seen| *seen == dir) {
                continue;
            }
            if rescue_dirs >= budget.rescue_max_dirs || started.elapsed() > rescue_deadline {
                break;
            }
            rescue_dirs += 1;
            rescue_seen.push(dir.clone());
            let Ok(rd) = fs::read_dir(&dir) else {
                continue;
            };
            for entry_res in rd {
                if started.elapsed() > rescue_deadline {
                    break 'rescue;
                }
                let Ok(entry) = entry_res else { continue };
                let Ok(ft) = entry.file_type() else {
                    continue;
                };
                if ft.is_dir() {
                    // 还没轮到的子目录排到队尾，总量受 rescue_max_dirs 约束
                    if rescue_dirs + queue.len() < budget.rescue_max_dirs {
                        let name = entry.file_name().to_string_lossy().to_string();
                        if !should_skip_dir_name(&name) {
                            queue.push_back(entry.path());
                        }
                    }
                    continue;
                }
                if !ft.is_file() {
                    continue;
                }
                let p = entry.path();
                let ext = p
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.to_ascii_lowercase())
                    .unwrap_or_default();
                match classify_extension(&ext) {
                    "image" => {
                        if preview_images.len() < 4 {
                            preview_images.push(normalize_path_string(&p));
                        }
                    }
                    "video" => {
                        if preview_videos.len() < 4 {
                            preview_videos.push(normalize_path_string(&p));
                        }
                    }
                    _ => {}
                }
                if preview_images.len() >= 4 || preview_videos.len() >= 4 {
                    break 'rescue;
                }
            }
            // 已经凑到封面：再读下一个目录就得再寻道一次，不值得
            if !preview_images.is_empty() || !preview_videos.is_empty() {
                break;
            }
        }
    }

    Some(FolderScan {
        total_size,
        file_count,
        timed_out,
        preview_images,
        preview_videos,
    })
}

/// 不刷新封面的普通入口（与旧的三参数签名兼容）；Tauri 命令直接走 `compute_folder_stats_inner`。
#[cfg(test)]
pub(crate) fn compute_folder_stats_sync(
    paths: Vec<String>,
    generation: u64,
    covers_only: bool,
) -> Result<Vec<FolderStat>, String> {
    compute_folder_stats_inner(
        paths,
        generation,
        covers_only,
        false,
        None,
        &FolderScanBudget::for_mode(covers_only),
    )
}

/// `force_refresh`：跳过缓存读取并强制重新遍历，用 `seed_salt` 重新抽样封面。
/// `budget` 正常调用走 [`FolderScanBudget::for_mode`]，测试可注入极小预算。
fn compute_folder_stats_inner(
    paths: Vec<String>,
    generation: u64,
    covers_only: bool,
    force_refresh: bool,
    seed_salt: Option<u64>,
    budget: &FolderScanBudget,
) -> Result<Vec<FolderStat>, String> {
    // 刷新封面但没给盐：用当前时间，保证每次刷新都能换一批。
    let seed_salt = if force_refresh {
        Some(seed_salt.unwrap_or_else(|| {
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos() as u64)
                .unwrap_or(1)
        }))
    } else {
        seed_salt
    };

    let local_paths: Vec<String> = paths
        .into_iter()
        .filter(|p| !is_remote_or_virtual_path(p))
        .collect();
    if local_paths.is_empty() {
        return Ok(Vec::new());
    }

    let stats: Vec<FolderStat> = folder_stat_pool().install(|| {
        local_paths
            .into_par_iter()
            .filter_map(|folder_path| {
                if folder_stats_cancelled(generation) {
                    return None;
                }
                let root = Path::new(&folder_path);
                let root_meta = match fs::metadata(root) {
                    Ok(meta) => meta,
                    Err(err) => {
                        // 路径已被删除：顺手清掉缓存，避免每次启动都为它重新探测。
                        if err.kind() == std::io::ErrorKind::NotFound {
                            if let Ok(mut cache) = folder_stat_cache().lock() {
                                if cache.remove(&folder_path) {
                                    drop(cache);
                                    crate::folder_stat_store::mark_dirty();
                                }
                            }
                        }
                        return None;
                    }
                };
                let mtime = modified_ms_from_meta(&root_meta);

                // 刷新封面时要避开的那张旧首图（候选多于 1 张时用于保证换图）。
                let mut old_first: Option<String> = None;
                // mtime 仍有效的完整统计：仅封面的刷新只换图，体积字段沿用它。
                let mut cached_complete: Option<FolderStat> = None;
                if let Ok(mut cache) = folder_stat_cache().lock() {
                    if let Some((cached_mtime, stat)) = cache.get(&folder_path) {
                        old_first = stat.preview_images.first().cloned();
                        // 缓存命中规则：
                        // - 仅封面请求：同 mtime 的完整缓存 / 封面缓存都能直接复用；
                        // - 完整请求：只有完整缓存才算命中，封面缓存必须重算并升级。
                        // 刷新封面、或缓存本身是「超时空封面」半成品时都不算命中。
                        if !force_refresh
                            && cached_mtime == mtime
                            && (covers_only || !stat.covers_only)
                            && !is_unfinished_empty_stat(&stat)
                        {
                            return Some(stat);
                        }
                        if cached_mtime == mtime && !stat.covers_only {
                            cached_complete = Some(stat);
                        }
                    }
                }

                let seed = cover_sampling_seed(&folder_path, mtime, seed_salt);
                let cancelled = || folder_stats_cancelled(generation);
                let Some(mut scan) = scan_folder(root, covers_only, seed, budget, cancelled) else {
                    return None;
                };

                let mut entry_count = 0u32;
                if !covers_only {
                    entry_count = count_direct_entries(root);
                }

                if scan.preview_images.is_empty() && !scan.preview_videos.is_empty() {
                    scan.preview_images = std::mem::take(&mut scan.preview_videos);
                }

                if scan.preview_images.len() > 1 {
                    let mut rng_state = seed;
                    for i in (1..scan.preview_images.len()).rev() {
                        let j = (xorshift_next(&mut rng_state) as usize) % (i + 1);
                        scan.preview_images.swap(i, j);
                    }
                }

                // 确保真正换图：新抽的首图恰好还是旧首图时旋转一位（候选只有 1 张时无从更换）。
                if force_refresh {
                    if let Some(old_first) = old_first.as_deref() {
                        if scan.preview_images.len() > 1 && scan.preview_images[0] == old_first {
                            scan.preview_images.rotate_left(1);
                        }
                    }
                }

                // 仅封面的刷新命中 mtime 仍有效的完整缓存：只换封面，体积 / 项数沿用，
                // 结果仍是完整统计，不会把已有的体积降级成占位 0。
                let merged_complete = if covers_only { cached_complete.as_ref() } else { None };
                let mut size = scan.total_size;
                let mut file_count = scan.file_count;
                let mut approximate = covers_only || scan.timed_out;
                if let Some(complete) = merged_complete {
                    size = complete.size;
                    file_count = complete.file_count;
                    entry_count = complete.entry_count;
                    approximate = complete.approximate;
                }

                let stat = FolderStat {
                    path: folder_path.clone(),
                    size,
                    file_count,
                    entry_count,
                    approximate,
                    preview_images: scan.preview_images,
                    covers_only: covers_only && merged_complete.is_none(),
                };

                // 超时且空封面的半成品绝不写缓存：否则空占位会被 mtime 校验一直当成有效结果，
                // 文件夹永远显示空封面。不落缓存，下次进入这个目录时会重新扫描。
                let unfinished_empty = scan.timed_out && stat.preview_images.is_empty();
                // 仅封面结果绝不覆盖已有完整缓存；完整统计可以升级封面缓存。
                let has_complete = folder_stat_cache()
                    .lock()
                    .map(|cache| {
                        cache
                            .peek(&folder_path)
                            .map_or(false, |(_, existing)| !existing.covers_only)
                    })
                    .unwrap_or(false);
                if !unfinished_empty && !(stat.covers_only && has_complete) {
                    if let Ok(mut cache) = folder_stat_cache().lock() {
                        cache.insert(folder_path, mtime, stat.clone());
                        drop(cache);
                        crate::folder_stat_store::mark_dirty();
                    }
                }

                Some(stat)
            })
            .collect()
    });

    Ok(stats)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;
    use std::time::{SystemTime, UNIX_EPOCH};

    /// 递归列举与文件夹统计都会读写全局缩略图代际；cargo test 默认多线程并行，
    /// 必须串行化这两个用例，否则统计用例可能因另一用例推进代际而得到空结果。
    static GENERATION_TEST_LOCK: Mutex<()> = Mutex::new(());

    fn lock_generation_test() -> std::sync::MutexGuard<'static, ()> {
        GENERATION_TEST_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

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
    fn recursive_listing_returns_images_without_dimension_probe() {
        let _guard = lock_generation_test();
        let root = make_temp_dir("recursive");
        // list_directory_recursive nested filter + 递归结果正确返回
        let nested = root.join("nested");
        let sub_a = nested.join("pack_a");
        let sub_b = nested.join("pack_b");
        fs::create_dir_all(&sub_a).unwrap();
        fs::create_dir_all(&sub_b).unwrap();
        let jpeg = image::RgbImage::from_pixel(64, 48, image::Rgb([180, 140, 120]));
        jpeg.save_with_format(sub_a.join("001.jpg"), image::ImageFormat::Jpeg)
            .unwrap();
        fs::write(sub_a.join("clip.mp4"), b"mp4").unwrap();
        let png = image::RgbImage::from_pixel(32, 32, image::Rgb([20, 40, 60]));
        png.save_with_format(sub_b.join("002.png"), image::ImageFormat::Png)
            .unwrap();

        let rec_imgs = list_directory_recursive_sync(
            nested.to_string_lossy().into(),
            "image".into(),
            None,
            false,
            false,
            None,
        )
        .unwrap();
        assert_eq!(rec_imgs.total_files, 2);
        assert!(rec_imgs.recursive);
        assert!(!rec_imgs.truncated);
        assert_eq!(rec_imgs.query, None);
        assert_eq!(rec_imgs.entries[0].relative_dir.as_deref(), Some("pack_a"));
        assert_eq!(rec_imgs.entries[1].relative_dir.as_deref(), Some("pack_b"));
        // 递归列表不再同步打开文件读尺寸，尺寸交给前端图片加载后自适应。
        assert!(rec_imgs.entries.iter().all(|entry| entry.width.is_none()));

        let _ = fs::remove_dir_all(&root);
    }

    fn write(dir: &Path, name: &str) {
        fs::write(dir.join(name), b"data").unwrap();
    }

    fn search(root: &Path, kind_filter: &str, max_results: Option<usize>, query: Option<&str>) -> DirectoryListing {
        // 必须持锁：并行用例会推进 RECURSIVE_SEARCH_SEQ / 缩略图代际而互相取消
        let _guard = lock_generation_test();
        list_directory_recursive_sync(
            root.to_string_lossy().into(),
            kind_filter.into(),
            max_results,
            false,
            false,
            query.map(str::to_string),
        )
        .unwrap()
    }

    #[test]
    fn recursive_search_finds_matches_despite_limit_and_non_matching_files() {
        let root = make_temp_dir("search_limit");
        fs::create_dir_all(root.join("noise")).unwrap();
        for i in 0..600 {
            write(&root, &format!("noise_{:04}.jpg", i));
            write(&root.join("noise"), &format!("noise_{:04}.jpg", i));
        }
        write(&root, "needle.png");

        let listing = search(&root, "all", Some(2), Some("needle"));
        assert_eq!(listing.query.as_deref(), Some("needle"));
        assert!(!listing.truncated);
        assert_eq!(listing.total_files, 1);
        assert_eq!(listing.entries[0].name, "needle.png");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn recursive_search_matches_files_inside_matching_folder() {
        let root = make_temp_dir("search_reldir");
        let album = root.join("vacation_2024");
        fs::create_dir_all(&album).unwrap();
        let other = root.join("other");
        fs::create_dir_all(&other).unwrap();
        write(&album, "beach.jpg");
        write(&album, "sunset.jpg");
        write(&other, "beach.jpg");
        write(&root, "vacation_2024.txt");

        let listing = search(&root, "image", None, Some("VACATION"));
        assert_eq!(listing.query.as_deref(), Some("VACATION"));
        assert_eq!(listing.total_files, 2);
        assert!(
            listing
                .entries
                .iter()
                .all(|e| e.relative_dir.as_deref() == Some("vacation_2024"))
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn recursive_search_includes_folders_only_for_all_filter() {
        let root = make_temp_dir("search_folder");
        let trips = root.join("trips");
        let misc = root.join("misc");
        fs::create_dir_all(trips.join("inner")).unwrap();
        fs::create_dir_all(&misc).unwrap();
        write(&trips.join("inner"), "photo.jpg");
        write(&misc, "photo.jpg");
        write(&root, "trips.txt");

        // "all"：文件夹 trips（名字命中）与 trips\inner（位于命中目录内）计入结果；
        // 文件为 inner\photo.jpg（目录命中）与 trips.txt（名字命中），misc 下的不返回
        let all = search(&root, "all", None, Some("trips"));
        assert_eq!(all.total_folders, 2);
        assert_eq!(all.total_files, 2);
        assert_eq!(all.entries.len(), 4);

        // "image"：文件夹不作为结果，但名字不命中的文件夹仍要下钻（inner/photo.jpg 位于命中目录内）
        let images = search(&root, "image", None, Some("trips"));
        assert_eq!(images.total_folders, 0);
        assert_eq!(images.total_files, 1);
        assert_eq!(images.entries[0].name, "photo.jpg");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_querymatcher_variants() {
        assert_eq!(
            QueryMatcher::from_query(Some("  林星阑  ")),
            Some((
                "林星阑".to_string(),
                QueryMatcher::Exact("林星阑".to_string())
            ))
        );
        // 纯 ASCII（含无字母的数字 / 符号）走字节比较分支
        assert_eq!(
            QueryMatcher::from_query(Some("2024-01")),
            Some((
                "2024-01".to_string(),
                QueryMatcher::AsciiCaseInsensitive(b"2024-01".to_vec())
            ))
        );
        assert_eq!(
            QueryMatcher::from_query(Some("（）")),
            Some(("（）".to_string(), QueryMatcher::Exact("（）".to_string())))
        );
        assert_eq!(
            QueryMatcher::from_query(Some("NoTePaD")),
            Some((
                "NoTePaD".to_string(),
                QueryMatcher::AsciiCaseInsensitive(b"notepad".to_vec())
            ))
        );
        assert_eq!(
            QueryMatcher::from_query(Some("ÜBER")),
            Some((
                "ÜBER".to_string(),
                QueryMatcher::UnicodeCaseInsensitive("über".to_string())
            ))
        );
        assert_eq!(QueryMatcher::from_query(None), None);
        assert_eq!(QueryMatcher::from_query(Some("   ")), None);
    }

    #[test]
    fn test_querymatcher_matches() {
        let exact = QueryMatcher::from_query(Some("林星阑")).unwrap().1;
        assert!(exact.matches("林星阑.jpg"));
        assert!(exact.matches("D:\\媒体\\林星阑\\封面.png"));
        assert!(!exact.matches("林星.jpg"));

        let ascii = QueryMatcher::from_query(Some("NoTePaD")).unwrap().1;
        assert!(ascii.matches("notepad.exe"));
        assert!(ascii.matches("C:\\Windows\\NOTEPAD.EXE"));
        assert!(ascii.matches(" Réunion Notepad++ Notes.txt"));
        assert!(!ascii.matches("note_pad.exe"));
        assert!(!ascii.matches("pad.exe"));

        let single = QueryMatcher::from_query(Some("A")).unwrap().1;
        assert!(single.matches("Alpha.TXT"));
        assert!(!single.matches("bcd.txt"));

        let unicode = QueryMatcher::from_query(Some("ÜBER")).unwrap().1;
        assert!(unicode.matches("über_file.jpg"));
        assert!(unicode.matches("Mein ÜBER Album"));
        assert!(!unicode.matches("uber_file.jpg"));
    }

    #[test]
    fn parallel_recursive_search_finds_matches_across_nested_siblings() {
        let root = make_temp_dir("search_parallel");
        for i in 0..12 {
            let sibling = root.join(format!("sibling_{:02}", i));
            let nested = sibling.join("nested");
            fs::create_dir_all(&nested).unwrap();
            // 名字不命中的 noise 目录也必须下钻
            let noise = sibling.join("noise");
            fs::create_dir_all(&noise).unwrap();
            for j in 0..40 {
                write(&sibling, &format!("noise_{:02}_{:02}.jpg", i, j));
                write(&nested, &format!("photo_{:02}_{:02}.jpg", i, j));
                write(&noise, &format!("other_{:02}_{:02}.jpg", i, j));
            }
            write(&nested, &format!("notepad_{:02}.exe", i));
            write(&noise, &format!("NOTEPAD_copy_{:02}.exe", i));
            write(&sibling, &format!("林星阑_{:02}.jpg", i));
        }
        fs::create_dir_all(root.join("node_modules").join("deep")).unwrap();
        write(&root.join("node_modules").join("deep"), "notepad_hidden.exe");

        let listing = search(&root, "all", None, Some("NoTePaD"));
        assert_eq!(listing.query.as_deref(), Some("NoTePaD"));
        assert!(!listing.truncated);
        assert_eq!(listing.total_files, 24);
        assert_eq!(listing.total_folders, 0);
        let names: Vec<&str> = listing.entries.iter().map(|e| e.name.as_str()).collect();
        for i in 0..12 {
            assert!(names.contains(&format!("notepad_{:02}.exe", i).as_str()));
            assert!(names.contains(&format!("NOTEPAD_copy_{:02}.exe", i).as_str()));
        }
        for e in &listing.entries {
            let parent = e.relative_dir.as_deref().unwrap().rsplit('\\').next().unwrap();
            assert!(parent == "nested" || parent == "noise", "{:?}", e.relative_dir);
            assert!(e.path.ends_with(&e.name));
        }
        // 结果按 (relative_dir, name) 自然排序
        let mut sorted_dirs: Vec<Option<&str>> = listing.entries.iter().map(|e| e.relative_dir.as_deref()).collect();
        let unsorted = sorted_dirs.clone();
        sorted_dirs.sort_by(|a, b| natural_cmp(a.unwrap_or(""), b.unwrap_or("")));
        assert_eq!(sorted_dirs, unsorted);

        let cjk = search(&root, "image", None, Some("林星阑"));
        assert_eq!(cjk.total_files, 12);
        assert!(
            cjk.entries
                .iter()
                .all(|e| e.relative_dir.as_deref().is_some_and(|d| d.starts_with("sibling_")))
        );

        // 上限：并行追加可能略超，最终必须裁到 limit 并标记截断
        let limited = search(&root, "all", Some(5), Some("notepad"));
        assert_eq!(limited.entries.len(), 5);
        assert!(limited.truncated);
        assert_eq!(limited.total_files, 5);
        assert!(limited.entries.iter().all(|e| e.name.to_ascii_lowercase().contains("notepad")));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn recursive_search_blank_query_reports_none() {
        let root = make_temp_dir("search_blank");
        write(&root, "a.jpg");
        assert_eq!(search(&root, "all", None, None).query, None);
        assert_eq!(search(&root, "all", None, Some("  ")).query, None);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_jpeg_exif_orientation_swap() {
        let root = make_temp_dir("exif");
        let jpg_path = root.join("rotated.jpg");

        // Build minimal JPEG with SOI + APP1(Exif Orientation=6) + SOF0(400x200) + EOI
        let mut bytes: Vec<u8> = vec![0xFF, 0xD8];
        // APP1 segment: "Exif\0\0" (6) + TIFF header "II" + 42 + offset 8 (8) + count 1 (2) + entry (12) + next_ifd (4) = 32 bytes payload; len = 34
        let app1_len: u16 = 34;
        bytes.extend_from_slice(&[0xFF, 0xE1]);
        bytes.extend_from_slice(&app1_len.to_be_bytes());
        bytes.extend_from_slice(b"Exif\0\0");
        bytes.extend_from_slice(b"II");
        bytes.extend_from_slice(&42u16.to_le_bytes());
        bytes.extend_from_slice(&8u32.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        // Tag 0x0112 (Orientation), Type 3 (SHORT), Count 1, Value 6
        bytes.extend_from_slice(&0x0112u16.to_le_bytes());
        bytes.extend_from_slice(&3u16.to_le_bytes());
        bytes.extend_from_slice(&1u32.to_le_bytes());
        bytes.extend_from_slice(&6u16.to_le_bytes());
        bytes.extend_from_slice(&0u16.to_le_bytes());
        bytes.extend_from_slice(&0u32.to_le_bytes());

        // SOF0 segment: precision=8, height=200, width=400, components=1
        bytes.extend_from_slice(&[0xFF, 0xC0, 0x00, 0x0B, 0x08]);
        bytes.extend_from_slice(&200u16.to_be_bytes());
        bytes.extend_from_slice(&400u16.to_be_bytes());
        bytes.extend_from_slice(&[0x01, 0x01, 0x11, 0x00]);
        bytes.extend_from_slice(&[0xFF, 0xD9]);

        fs::write(&jpg_path, &bytes).unwrap();
        let dims = read_image_dimensions_oriented(&jpg_path.to_string_lossy(), "jpg");
        assert_eq!(dims, Some((200, 400)));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_compute_folder_stats() {
        let _guard = lock_generation_test();
        let root = make_temp_dir("stats");
        let pack = root.join("pack");
        let sub = pack.join("inner");
        fs::create_dir_all(&sub).unwrap();
        fs::write(pack.join("a.jpg"), vec![0u8; 100]).unwrap();
        fs::write(sub.join("b.jpg"), vec![0u8; 250]).unwrap();

        let gen = crate::thumbnails::bump_generation();
        let stats =
            compute_folder_stats_sync(vec![pack.to_string_lossy().into()], gen, false).unwrap();
        assert_eq!(stats.len(), 1);
        assert_eq!(stats[0].size, 350);
        assert_eq!(stats[0].file_count, 2);
        assert!(!stats[0].approximate);
        assert!(!stats[0].covers_only);
        assert_eq!(stats[0].preview_images.len(), 2);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_compute_folder_stats_covers_only_fast_path() {
        let _guard = lock_generation_test();
        let root = make_temp_dir("covers_only");
        let pack = root.join("pack");
        let nested = pack.join("nested");
        fs::create_dir_all(&nested).unwrap();
        // 深一层也需要能抽到封面：BFS 会先扫完当前层再进入子目录。
        fs::write(pack.join("a.jpg"), vec![0u8; 100]).unwrap();
        fs::write(nested.join("b.jpg"), vec![0u8; 250]).unwrap();
        fs::write(nested.join("c.png"), vec![0u8; 250]).unwrap();

        let gen = crate::thumbnails::bump_generation();
        let stats =
            compute_folder_stats_sync(vec![pack.to_string_lossy().into()], gen, true).unwrap();
        assert_eq!(stats.len(), 1);
        // 仅封面统计不计算体积与项数，避免出现误导性的 0 B / 0 项。
        assert!(stats[0].covers_only);
        assert_eq!(stats[0].size, 0);
        assert_eq!(stats[0].file_count, 0);
        assert!(stats[0].approximate);
        assert!(!stats[0].preview_images.is_empty());
        assert!(stats[0].preview_images.len() <= 4);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_covers_only_does_not_overwrite_complete_cache() {
        let _guard = lock_generation_test();
        let root = make_temp_dir("covers_cache");
        let pack = root.join("pack");
        fs::create_dir_all(&pack).unwrap();
        fs::write(pack.join("a.jpg"), vec![0u8; 100]).unwrap();
        let key = pack.to_string_lossy().to_string();

        // 预置一条 mtime 不匹配的完整缓存，迫使仅封面请求真正走到写缓存分支。
        let complete = FolderStat {
            path: key.clone(),
            size: 12345,
            file_count: 7,
            entry_count: 3,
            approximate: false,
            preview_images: Vec::new(),
            covers_only: false,
        };
        folder_stat_cache()
            .lock()
            .unwrap()
            .insert(key.clone(), 0, complete);

        let gen = crate::thumbnails::bump_generation();
        let stats = compute_folder_stats_sync(vec![key.clone()], gen, true).unwrap();
        assert_eq!(stats.len(), 1);
        assert!(stats[0].covers_only);

        let cached = folder_stat_cache()
            .lock()
            .unwrap()
            .get(&key)
            .map(|(_, stat)| stat)
            .unwrap();
        // 完整缓存必须保持原样，不能被仅封面结果覆盖。
        assert!(!cached.covers_only);
        assert_eq!(cached.size, 12345);
        assert_eq!(cached.file_count, 7);

        let _ = fs::remove_dir_all(&root);
    }

    /// 建一个含 20 张图片（跨两层）的目录，足以触发蓄水池抽样。
    fn make_cover_pool(label: &str) -> PathBuf {
        let root = make_temp_dir(label);
        let nested = root.join("nested");
        fs::create_dir_all(&nested).unwrap();
        for i in 0..12 {
            write(&root, &format!("top_{:02}.jpg", i));
        }
        for i in 0..8 {
            write(&nested, &format!("deep_{:02}.png", i));
        }
        root
    }

    #[test]
    fn test_cover_sampling_is_deterministic_across_scans() {
        let _guard = lock_generation_test();
        let root = make_cover_pool("deterministic_covers");

        // 同一目录分别按「完整统计」与「仅封面」各算两遍，每遍之间清掉缓存，模拟重新启动。
        for covers_only in [false, true] {
            let mut runs: Vec<Vec<String>> = Vec::new();
            for _ in 0..2 {
                folder_stat_cache().lock().unwrap().remove(&root.to_string_lossy());
                let gen = crate::thumbnails::bump_generation();
                let stats = compute_folder_stats_sync(
                    vec![root.to_string_lossy().into()],
                    gen,
                    covers_only,
                )
                .unwrap();
                assert_eq!(stats.len(), 1);
                assert_eq!(stats[0].preview_images.len(), 4);
                runs.push(stats[0].preview_images.clone());
            }
            assert_eq!(runs[0], runs[1], "covers_only={}", covers_only);
        }

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_cover_sampling_seed_only_depends_on_path_and_mtime() {
        let base = cover_sampling_seed(r"C:\Photos\Trip", 1_700_000_000_000, None);
        // 同路径同 mtime：每次调用结果一致（跨进程也一致，DefaultHasher 不带随机 key）
        assert_eq!(base, cover_sampling_seed(r"C:\Photos\Trip", 1_700_000_000_000, None));
        // 盐为 0 等同于没传：保持纯确定性种子，缩略图缓存才能跨启动命中
        assert_eq!(base, cover_sampling_seed(r"C:\Photos\Trip", 1_700_000_000_000, Some(0)));
        // 种子是 xorshift 状态，不能为 0
        assert_ne!(base, 0);
        // mtime 变化或路径变化都会换种子；逐个偏移检查，避免单次哈希巧合
        for offset in 1..=8i64 {
            assert_ne!(
                base,
                cover_sampling_seed(r"C:\Photos\Trip", 1_700_000_000_000 + offset, None),
                "mtime offset {}",
                offset
            );
            assert_ne!(
                base,
                cover_sampling_seed(r"C:\Photos\Trip2", 1_700_000_000_000 + offset, None),
                "path offset {}",
                offset
            );
            // 非 0 的盐混入种子：同一目录换一批封面
            assert_ne!(
                base,
                cover_sampling_seed(r"C:\Photos\Trip", 1_700_000_000_000, Some(offset as u64)),
                "salt {}",
                offset
            );
        }
        // 不同盐彼此也要落在不同种子上
        let s1 = cover_sampling_seed(r"C:\Photos\Trip", 1, Some(1));
        let s2 = cover_sampling_seed(r"C:\Photos\Trip", 1, Some(2));
        assert_ne!(s1, s2);
    }

    /// 强制刷新：跳过缓存重新抽样，多图目录的首张封面保证与刷新前不同，
    /// 且新封面写回缓存后保持稳定，直到下一次刷新。
    #[test]
    fn test_force_refresh_resamples_and_changes_first_cover() {
        let _guard = lock_generation_test();
        let root = make_cover_pool("force_refresh");
        let key = root.to_string_lossy().to_string();
        folder_stat_cache().lock().unwrap().remove(&key);

        let gen = crate::thumbnails::bump_generation();
        let before = compute_folder_stats_sync(vec![key.clone()], gen, true)
            .unwrap()
            .remove(0)
            .preview_images;
        assert_eq!(before.len(), 4);

        // 不带 force_refresh：同 mtime 直接命中缓存，封面不变
        let cached = compute_folder_stats_sync(vec![key.clone()], gen, true)
            .unwrap()
            .remove(0)
            .preview_images;
        assert_eq!(cached, before);

        // 连续刷新多次：每次的首图都必须和上一次不同（候选有 20 张）
        let mut previous_first = before[0].clone();
        for salt in [7u64, 8, 9, 10, 11, 12] {
            let stats = compute_folder_stats_inner(
                vec![key.clone()],
                gen,
                true,
                true,
                Some(salt),
                &FolderScanBudget::for_mode(true),
            )
            .unwrap();
            assert_eq!(stats.len(), 1);
            let previews = &stats[0].preview_images;
            assert_eq!(previews.len(), 4);
            let mut unique = previews.clone();
            unique.sort();
            unique.dedup();
            assert_eq!(unique.len(), 4, "salt={} 抽样不应重复", salt);
            assert_ne!(previews[0], previous_first, "salt={}", salt);
            previous_first = previews[0].clone();
            // 刷新结果写回缓存：新封面稳定保留
            let in_cache = folder_stat_cache()
                .lock()
                .unwrap()
                .peek(&key)
                .map(|(_, s)| s.preview_images.clone())
                .unwrap();
            assert_eq!(in_cache, *previews, "salt={}", salt);
        }

        // 刷新后不带 force 的请求命中缓存：封面停留在最后一次刷新的结果
        let after = compute_folder_stats_sync(vec![key.clone()], gen, true)
            .unwrap()
            .remove(0)
            .preview_images;
        assert_eq!(after[0], previous_first);
        folder_stat_cache().lock().unwrap().remove(&key);
        let _ = fs::remove_dir_all(&root);
    }

    /// 没传盐的强制刷新用当前时间当盐，同样会换图。
    #[test]
    fn test_force_refresh_without_salt_still_resamples() {
        let _guard = lock_generation_test();
        let root = make_cover_pool("force_refresh_no_salt");
        let key = root.to_string_lossy().to_string();
        folder_stat_cache().lock().unwrap().remove(&key);
        let gen = crate::thumbnails::bump_generation();
        let before = compute_folder_stats_sync(vec![key.clone()], gen, true)
            .unwrap()
            .remove(0)
            .preview_images;
        let budget = FolderScanBudget::for_mode(true);
        let mut previous_first = before[0].clone();
        for _ in 0..5 {
            let after = compute_folder_stats_inner(vec![key.clone()], gen, true, true, None, &budget)
                .unwrap()
                .remove(0)
                .preview_images;
            assert_eq!(after.len(), 4);
            assert_ne!(after[0], previous_first);
            previous_first = after[0].clone();
        }
        folder_stat_cache().lock().unwrap().remove(&key);
        let _ = fs::remove_dir_all(&root);
    }

    /// 仅封面的刷新命中完整缓存时：只换封面，体积 / 项数沿用，不降级成占位 0。
    #[test]
    fn test_covers_only_refresh_keeps_complete_sizes() {
        let _guard = lock_generation_test();
        let root = make_cover_pool("refresh_keep_size");
        let key = root.to_string_lossy().to_string();
        folder_stat_cache().lock().unwrap().remove(&key);
        let gen = crate::thumbnails::bump_generation();

        let complete = compute_folder_stats_sync(vec![key.clone()], gen, false).unwrap().remove(0);
        assert!(!complete.covers_only);
        let size = complete.size;
        assert!(size > 0);

        let refreshed = compute_folder_stats_inner(
            vec![key.clone()],
            gen,
            true,
            true,
            Some(4242),
            &FolderScanBudget::for_mode(true),
        )
        .unwrap()
        .remove(0);
        assert!(!refreshed.covers_only);
        assert!(!refreshed.approximate);
        assert_eq!(refreshed.size, size);
        assert_eq!(refreshed.file_count, complete.file_count);
        assert_eq!(refreshed.entry_count, complete.entry_count);
        assert_ne!(refreshed.preview_images[0], complete.preview_images[0]);

        let in_cache = folder_stat_cache().lock().unwrap().peek(&key).unwrap().1.clone();
        assert!(!in_cache.covers_only);
        assert_eq!(in_cache.size, size);
        assert_eq!(in_cache.preview_images, refreshed.preview_images);

        folder_stat_cache().lock().unwrap().remove(&key);
        let _ = fs::remove_dir_all(&root);
    }

    fn tiny_budget(max_entries: usize, rescue_max_dirs: usize) -> FolderScanBudget {
        FolderScanBudget {
            max_entries,
            max_duration: std::time::Duration::from_secs(5),
            rescue_duration: std::time::Duration::from_secs(5),
            rescue_max_dirs,
        }
    }

    /// 机械盘复现结构：根目录只有 3 个子目录、没有直属图片，图片只在最后一个子目录里。
    /// 主扫描在读到图片之前就被条目上限打断 → 封面抢救阶段必须把图找出来。
    #[test]
    fn test_cover_rescue_finds_images_in_unvisited_subdirs() {
        let root = make_temp_dir("cover_rescue");
        for name in ["a_first", "b_second", "c_third"] {
            fs::create_dir_all(root.join(name)).unwrap();
        }
        // 前两个子目录只有非图片文件，图片在按字母序最后一个子目录里
        write(&root.join("a_first"), "readme.txt");
        write(&root.join("b_second"), "notes.pdf");
        write(&root.join("c_third"), "cover.jpg");
        write(&root.join("c_third"), "cover.png");

        // max_entries = 2：读完根目录的前两个子目录条目就中断，c_third 还没进队列
        let scan = scan_folder(&root, true, 12345, &tiny_budget(2, 24), || false).unwrap();
        assert!(scan.timed_out);
        assert!(!scan.preview_images.is_empty(), "抢救阶段必须找出子目录里的图片");
        assert!(scan.preview_images.iter().all(|p| p.ends_with("cover.jpg") || p.ends_with("cover.png")));

        // 主扫描一个条目都没读完就被打断：从被中断的目录重新开始抢救
        let scan = scan_folder(&root, true, 12345, &tiny_budget(0, 24), || false).unwrap();
        assert!(scan.timed_out);
        assert!(!scan.preview_images.is_empty());

        // 抢救预算为 0：找不到封面，且如实报告「没扫完」
        let scan = scan_folder(&root, true, 12345, &tiny_budget(2, 0), || false).unwrap();
        assert!(scan.timed_out);
        assert!(scan.preview_images.is_empty());

        // 预算充足时主扫描自己就能找到，不触发抢救
        let scan = scan_folder(&root, true, 12345, &FolderScanBudget::for_mode(true), || false).unwrap();
        assert!(!scan.timed_out);
        assert_eq!(scan.preview_images.len(), 2);

        // 视频同样可以被抢救出来作为封面兜底
        write(&root.join("c_third"), "clip.mp4");
        let scan = scan_folder(&root, true, 12345, &tiny_budget(2, 24), || false).unwrap();
        assert!(scan.timed_out);
        assert!(!scan.preview_images.is_empty() || !scan.preview_videos.is_empty());

        let _ = fs::remove_dir_all(&root);
    }

    /// 抢救阶段最多读 rescue_max_dirs 个目录，不会在巨大的目录树上无限扫描。
    #[test]
    fn test_cover_rescue_is_bounded_by_dir_limit() {
        let root = make_temp_dir("cover_rescue_limit");
        for i in 0..40 {
            let sub = root.join(format!("sub_{:02}", i));
            fs::create_dir_all(&sub).unwrap();
            write(&sub, "note.txt");
        }
        // 主扫描在读根目录时中断，抢救阶段最多读 5 个目录，全部没有图片
        let scan = scan_folder(&root, true, 1, &tiny_budget(1, 5), || false).unwrap();
        assert!(scan.timed_out);
        assert!(scan.preview_images.is_empty());
        // 放宽到足以覆盖「根目录 + 全部 40 个子目录」时才能找到
        write(&root.join("sub_39"), "late.jpg");
        let scan = scan_folder(&root, true, 1, &tiny_budget(1, 100), || false).unwrap();
        assert!(scan.timed_out);
        assert!(!scan.preview_images.is_empty());

        let _ = fs::remove_dir_all(&root);
    }

    /// 绝不缓存「超时 + 空封面」的半成品：返回给前端占位，但不进内存缓存。
    #[test]
    fn test_timed_out_empty_cover_result_is_never_cached() {
        let _guard = lock_generation_test();
        let root = make_temp_dir("poisoned_stat");
        let pack = root.join("pack");
        for name in ["a", "b", "c"] {
            fs::create_dir_all(pack.join(name)).unwrap();
        }
        write(&pack.join("c"), "deep.jpg");
        let key = pack.to_string_lossy().to_string();
        folder_stat_cache().lock().unwrap().remove(&key);
        let gen = crate::thumbnails::bump_generation();

        // 抢救预算为 0：主扫描在根目录就被条目上限打断，一张封面都没拿到
        let stats = compute_folder_stats_inner(
            vec![key.clone()],
            gen,
            true,
            false,
            None,
            &tiny_budget(2, 0),
        )
        .unwrap();
        assert_eq!(stats.len(), 1);
        assert!(stats[0].approximate);
        assert!(stats[0].preview_images.is_empty());
        assert_eq!(stats[0].size, 0);
        assert!(
            folder_stat_cache().lock().unwrap().peek(&key).is_none(),
            "超时空封面不能写入缓存"
        );

        // 完整统计模式下同样不缓存
        let stats = compute_folder_stats_inner(
            vec![key.clone()],
            gen,
            false,
            false,
            None,
            &tiny_budget(2, 0),
        )
        .unwrap();
        assert!(stats[0].approximate);
        assert!(stats[0].preview_images.is_empty());
        assert!(folder_stat_cache().lock().unwrap().peek(&key).is_none());

        // 内存里残留的毒化条目不算缓存命中：同 mtime 也会重新扫描，并换成有效结果
        let poisoned = FolderStat {
            path: key.clone(),
            size: 0,
            file_count: 0,
            entry_count: 0,
            approximate: true,
            preview_images: Vec::new(),
            covers_only: true,
        };
        let mtime = modified_ms_from_meta(&fs::metadata(&pack).unwrap());
        folder_stat_cache()
            .lock()
            .unwrap()
            .insert(key.clone(), mtime, poisoned);
        let stats =
            compute_folder_stats_sync(vec![key.clone()], gen, true).unwrap();
        assert_eq!(stats.len(), 1);
        assert!(!stats[0].preview_images.is_empty(), "毒化条目必须被重新扫描的结果取代");
        assert_eq!(
            folder_stat_cache().lock().unwrap().peek(&key).unwrap().1.preview_images,
            stats[0].preview_images
        );

        folder_stat_cache().lock().unwrap().remove(&key);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_cover_sampling_changes_after_folder_mtime_changes() {
        let _guard = lock_generation_test();
        let root = make_cover_pool("mtime_covers");
        let key = root.to_string_lossy().to_string();

        let mtime_ms = || {
            modified_ms_from_meta(&fs::metadata(&root).unwrap())
        };
        let seed_before = cover_sampling_seed(&key, mtime_ms(), None);
        let gen = crate::thumbnails::bump_generation();
        let before = compute_folder_stats_sync(vec![key.clone()], gen, true)
            .unwrap()
            .remove(0)
            .preview_images;
        assert_eq!(before.len(), 4);

        // 往目录里加文件会推进目录 mtime，抽样种子随之改变，下次扫描会重新抽样。
        let mtime_before = fs::metadata(&root).unwrap().modified().unwrap();
        let mut advanced = false;
        for _ in 0..100 {
            write(&root, &format!("extra_{}.jpg", std::process::id()));
            std::thread::sleep(std::time::Duration::from_millis(20));
            if fs::metadata(&root).unwrap().modified().unwrap() > mtime_before {
                advanced = true;
                break;
            }
        }
        assert!(advanced, "directory mtime should advance");
        assert_ne!(seed_before, cover_sampling_seed(&key, mtime_ms(), None));

        // mtime 变了，旧缓存条目失效，重新扫描得到的结果照常可用。
        folder_stat_cache().lock().unwrap().remove(&key);
        let gen = crate::thumbnails::bump_generation();
        let after = compute_folder_stats_sync(vec![key.clone()], gen, true)
            .unwrap()
            .remove(0)
            .preview_images;
        assert_eq!(after.len(), 4);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_background_generation_survives_navigation_but_foreground_is_cancelled() {
        let _guard = lock_generation_test();
        let root = make_cover_pool("background_gen");
        let key = root.to_string_lossy().to_string();

        // 前台请求带着旧代际：目录切换后必须放弃（返回空）。
        let stale = crate::thumbnails::bump_generation();
        crate::thumbnails::bump_generation();
        let stats = compute_folder_stats_sync(vec![key.clone()], stale, true).unwrap();
        assert!(stats.is_empty());

        // 后台预热不绑定代际：期间目录怎么切换都不会被取消，也不会改变当前代际。
        let generation_before = crate::thumbnails::current_generation();
        folder_stat_cache().lock().unwrap().remove(&key);
        let stats = compute_folder_stats_sync(vec![key.clone()], BACKGROUND_GENERATION, true).unwrap();
        assert_eq!(stats.len(), 1);
        assert!(!stats[0].preview_images.is_empty());
        assert_eq!(crate::thumbnails::current_generation(), generation_before);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_missing_folder_is_dropped_from_cache() {
        let _guard = lock_generation_test();
        let root = make_temp_dir("missing_folder");
        let gone = root.join("gone");
        fs::create_dir_all(&gone).unwrap();
        write(&gone, "a.jpg");
        let key = gone.to_string_lossy().to_string();
        let gen = crate::thumbnails::bump_generation();
        assert_eq!(
            compute_folder_stats_sync(vec![key.clone()], gen, true)
                .unwrap()
                .len(),
            1
        );
        assert!(folder_stat_cache().lock().unwrap().peek(&key).is_some());

        fs::remove_dir_all(&gone).unwrap();
        let stats = compute_folder_stats_sync(vec![key.clone()], gen, true).unwrap();
        assert!(stats.is_empty());
        assert!(folder_stat_cache().lock().unwrap().peek(&key).is_none());

        let _ = fs::remove_dir_all(&root);
    }
}
