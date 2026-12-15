use super::*;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri_plugin_opener::OpenerExt;

fn unique_dest_path(dest_dir: &Path, file_name: &str, is_dir: bool) -> PathBuf {
    let candidate = dest_dir.join(file_name);
    if !candidate.exists() {
        return candidate;
    }

    let (stem, ext) = if is_dir {
        (file_name.to_string(), String::new())
    } else {
        let p = Path::new(file_name);
        let s = p
            .file_stem()
            .and_then(|x| x.to_str())
            .unwrap_or(file_name)
            .to_string();
        let e = p
            .extension()
            .and_then(|x| x.to_str())
            .map(|x| format!(".{}", x))
            .unwrap_or_default();
        (s, e)
    };

    let mut idx = 1usize;
    loop {
        let next_name = format!("{} ({}){}", stem, idx, ext);
        let next_path = dest_dir.join(next_name);
        if !next_path.exists() {
            return next_path;
        }
        idx += 1;
    }
}

/// 路径比较键：去掉 Windows 扩展长度前缀、统一分隔符，Windows 下再做小写化。
fn normalized_comparable(path: &Path) -> String {
    let mut s = path.to_string_lossy().replace('/', "\\");
    if let Some(stripped) = s.strip_prefix(r"\\?\") {
        s = stripped.to_string();
    }
    #[cfg(windows)]
    {
        s = s.to_lowercase();
    }
    // 盘符根（C:\）保留末尾反斜杠，其它路径去掉尾部反斜杠
    if s.len() > 3 {
        s.trim_end_matches('\\').to_string()
    } else {
        s
    }
}

fn same_file_path(a: &Path, b: &Path) -> bool {
    if let (Ok(canon_a), Ok(canon_b)) = (fs::canonicalize(a), fs::canonicalize(b)) {
        return normalized_comparable(&canon_a) == normalized_comparable(&canon_b);
    }
    normalized_comparable(a) == normalized_comparable(b)
}

fn is_same_or_descendant(src: &Path, dest_dir: &Path) -> bool {
    // canonicalize 失败时不能 fail-open：回退到规范化（Windows 小写）前缀比较
    let (src_key, dest_key) = match (fs::canonicalize(src), fs::canonicalize(dest_dir)) {
        (Ok(src_canon), Ok(dest_canon)) => (
            normalized_comparable(&src_canon),
            normalized_comparable(&dest_canon),
        ),
        _ => (normalized_comparable(src), normalized_comparable(dest_dir)),
    };
    if src_key == dest_key {
        return true;
    }
    let prefix = if src_key.ends_with('\\') {
        src_key
    } else {
        format!("{}\\", src_key)
    };
    dest_key.starts_with(&prefix)
}

#[cfg(windows)]
fn is_reparse_entry(entry: &fs::DirEntry, file_type: &fs::FileType) -> bool {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    if file_type.is_symlink() {
        return true;
    }
    // junction 在 Windows 上不是 symlink，但带 reparse point 属性；必须跳过，避免目录环
    fs::symlink_metadata(entry.path())
        .map(|meta| meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0)
        .unwrap_or(true)
}

#[cfg(not(windows))]
fn is_reparse_entry(_entry: &fs::DirEntry, file_type: &fs::FileType) -> bool {
    file_type.is_symlink()
}

/// 路径本身是否为目录联接 / 符号链接（不跟随目标）。
fn is_reparse_path(path: &Path) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        fs::symlink_metadata(path)
            .map(|meta| meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0)
            .unwrap_or(false)
    }
    #[cfg(not(windows))]
    {
        fs::symlink_metadata(path)
            .map(|meta| meta.file_type().is_symlink())
            .unwrap_or(false)
    }
}

/// 仅把「真正的跨盘」错误当作跨盘，权限不足、文件占用等错误必须原样失败。
fn is_cross_volume_error(err: &std::io::Error) -> bool {
    #[cfg(windows)]
    const CROSS_VOLUME_ERR: i32 = 17; // ERROR_NOT_SAME_DEVICE
    #[cfg(not(windows))]
    const CROSS_VOLUME_ERR: i32 = 18; // EXDEV
    err.raw_os_error() == Some(CROSS_VOLUME_ERR)
}

/// 复制过程的进度与取消控制：每写入一块数据回调一次 `on_bytes`（增量为本次写入的字节数）。
pub(crate) struct TransferControl<'a> {
    pub cancel: &'a AtomicBool,
    pub on_bytes: &'a mut dyn FnMut(u64),
}

const TRANSFER_CANCELLED_MSG: &str = "操作已取消";

fn transfer_cancelled(ctrl: Option<&TransferControl<'_>>) -> bool {
    ctrl.map_or(false, |c| c.cancel.load(Ordering::Relaxed))
}

/// 按 1 MiB 分块复制文件，逐块检查取消、逐块汇报进度；权限尽力与源保持一致。
/// 取消时返回 Err，由调用方负责清理临时文件。
pub(crate) fn copy_file_with_progress(
    src: &Path,
    dst: &Path,
    mut ctrl: Option<&mut TransferControl<'_>>,
) -> Result<(), String> {
    use std::io::{Read, Write};

    let err_ctx = |action: &str, path: &Path, e: std::io::Error| {
        format!("{}失败 {}: {}", action, path.display(), e)
    };

    if transfer_cancelled(ctrl.as_deref()) {
        return Err(TRANSFER_CANCELLED_MSG.to_string());
    }
    let mut reader =
        std::fs::File::open(src).map_err(|e| err_ctx("打开源文件", src, e))?;
    let mut writer =
        std::fs::File::create(dst).map_err(|e| err_ctx("创建目标文件", dst, e))?;

    let mut buffer = vec![0u8; 1024 * 1024];
    loop {
        if transfer_cancelled(ctrl.as_deref()) {
            return Err(TRANSFER_CANCELLED_MSG.to_string());
        }
        let n = reader
            .read(&mut buffer)
            .map_err(|e| err_ctx("读取源文件", src, e))?;
        if n == 0 {
            break;
        }
        writer
            .write_all(&buffer[..n])
            .map_err(|e| err_ctx("写入目标文件", dst, e))?;
        if let Some(c) = ctrl.as_deref_mut() {
            (c.on_bytes)(n as u64);
        }
    }
    writer
        .flush()
        .map_err(|e| err_ctx("写入目标文件", dst, e))?;
    drop(writer);

    if let Ok(meta) = fs::metadata(src) {
        let _ = fs::set_permissions(dst, meta.permissions());
    }
    Ok(())
}

fn copy_dir_recursive(
    src: &Path,
    dst: &Path,
    mut ctrl: Option<&mut TransferControl<'_>>,
) -> Result<(), String> {
    if is_reparse_path(src) {
        return Err(format!(
            "源目录本身是目录联接或符号链接，无法安全复制：{}",
            src.display()
        ));
    }
    fs::create_dir_all(dst).map_err(|e| format!("创建目录失败 {}: {}", dst.display(), e))?;
    let rd = fs::read_dir(src).map_err(|e| format!("读取目录失败 {}: {}", src.display(), e))?;
    for entry_res in rd {
        if transfer_cancelled(ctrl.as_deref()) {
            return Err(TRANSFER_CANCELLED_MSG.to_string());
        }
        let entry = entry_res.map_err(|e| e.to_string())?;
        let file_type = entry
            .file_type()
            .map_err(|e| format!("读取条目类型失败 {}: {}", entry.path().display(), e))?;
        if is_reparse_entry(&entry, &file_type) {
            return Err(format!(
                "目录包含目录联接或符号链接，无法安全复制：{}",
                entry.path().display()
            ));
        }
        let from = entry.path();
        let to = dst.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir_recursive(&from, &to, ctrl.as_deref_mut())?;
        } else if file_type.is_file() {
            copy_file_with_progress(&from, &to, ctrl.as_deref_mut())?;
        } else {
            return Err(format!(
                "目录包含不支持的文件类型，无法安全复制：{}",
                from.display()
            ));
        }
    }
    Ok(())
}

static TEMP_PATH_SEQ: AtomicU64 = AtomicU64::new(0);

fn unique_sibling_path(target: &Path, tag: &str) -> PathBuf {
    let parent = target.parent().unwrap_or_else(|| Path::new("."));
    let name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("item");
    loop {
        let seq = TEMP_PATH_SEQ.fetch_add(1, Ordering::Relaxed);
        let candidate = parent.join(format!(
            ".folio-{}-{}-{}-{}",
            tag,
            std::process::id(),
            seq,
            name
        ));
        if fs::symlink_metadata(&candidate).is_err() {
            return candidate;
        }
    }
}

fn remove_path_if_exists(path: &Path) -> Result<(), String> {
    let meta = match fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(err) => return Err(format!("读取路径失败 {}: {}", path.display(), err)),
    };
    if meta.is_dir() {
        fs::remove_dir_all(path).map_err(|e| format!("清理目录失败 {}: {}", path.display(), e))
    } else {
        fs::remove_file(path).map_err(|e| format!("清理文件失败 {}: {}", path.display(), e))
    }
}

/// 把已经准备好的临时文件/目录换入目标位置：目标先备份，失败时回滚。
/// 失败时不删除 tmp，交由调用方决定恢复还是丢弃。
fn swap_in_with_backup(tmp: &Path, target: &Path) -> Result<(), String> {
    let had_target = fs::symlink_metadata(target).is_ok();
    let backup = if had_target {
        Some(unique_sibling_path(target, "bak"))
    } else {
        None
    };

    if let Some(bak) = backup.as_ref() {
        fs::rename(target, bak).map_err(|e| {
            format!(
                "备份目标失败 {} -> {}: {}",
                target.display(),
                bak.display(),
                e
            )
        })?;
    }

    if let Err(err) = fs::rename(tmp, target) {
        if let Some(bak) = backup.as_ref() {
            let _ = fs::rename(bak, target);
        }
        return Err(format!("替换目标失败 {}: {}", target.display(), err));
    }

    if let Some(bak) = backup.as_ref() {
        let _ = remove_path_if_exists(bak);
    }
    Ok(())
}

fn copy_file_with_backup(
    src: &Path,
    target: &Path,
    ctrl: Option<&mut TransferControl<'_>>,
) -> Result<(), String> {
    // 先复制到同目录唯一临时文件，成功后再备份+原子替换
    let tmp = unique_sibling_path(target, "tmp");
    if let Err(err) = copy_file_with_progress(src, &tmp, ctrl) {
        let _ = remove_path_if_exists(&tmp);
        return Err(format!("复制到临时文件失败 {}: {}", tmp.display(), err));
    }
    match swap_in_with_backup(&tmp, target) {
        Ok(()) => Ok(()),
        Err(err) => {
            let _ = remove_path_if_exists(&tmp);
            Err(err)
        }
    }
}

fn copy_dir_with_backup(
    src: &Path,
    target: &Path,
    ctrl: Option<&mut TransferControl<'_>>,
) -> Result<(), String> {
    let tmp = unique_sibling_path(target, "tmp");
    if let Err(err) = copy_dir_recursive(src, &tmp, ctrl) {
        let _ = remove_path_if_exists(&tmp);
        return Err(err);
    }
    match swap_in_with_backup(&tmp, target) {
        Ok(()) => Ok(()),
        Err(err) => {
            let _ = remove_path_if_exists(&tmp);
            Err(err)
        }
    }
}

fn move_with_backup(
    src: &Path,
    target: &Path,
    mut ctrl: Option<&mut TransferControl<'_>>,
) -> Result<(), String> {
    // 目标不存在时优先直接 rename：同盘移动保持原子性，也避免进程中断后
    // 源数据停在 .folio-mv-* 临时名称上。
    if !target.exists() {
        match fs::rename(src, target) {
            Ok(()) => return Ok(()),
            Err(err) if is_cross_volume_error(&err) => {
                // 真正的跨盘，继续走下面的临时复制流程。
            }
            Err(err) => {
                return Err(format!(
                    "移动失败 {} -> {}: {}",
                    src.display(),
                    target.display(),
                    err
                ));
            }
        }
    }

    let tmp = unique_sibling_path(target, "mv");
    match fs::rename(src, &tmp) {
        Ok(()) => {
            // 同盘：源已原子移动到临时位置，替换失败时再移回去
            return match swap_in_with_backup(&tmp, target) {
                Ok(()) => Ok(()),
                Err(err) => {
                    // 替换失败时把源移回原位；若移回也失败，绝不能删除临时位置上的源数据
                    if fs::rename(&tmp, src).is_err() {
                        return Err(format!(
                            "{}（源数据暂存于 {}，未能自动移回）",
                            err,
                            tmp.display()
                        ));
                    }
                    Err(err)
                }
            };
        }
        Err(err) if is_cross_volume_error(&err) => {
            // 只有真正的跨盘错误才降级为复制；权限不足 / 占用等错误不应复制。
        }
        Err(err) => {
            return Err(format!(
                "移动失败 {} -> {}: {}",
                src.display(),
                target.display(),
                err
            ));
        }
    }

    // 跨盘：先复制到目标盘临时位置，替换成功后再清理源
    if is_reparse_path(src) {
        return Err(format!(
            "目录联接或符号链接不支持跨盘移动，源保持不变：{}",
            src.display()
        ));
    }
    if src.is_dir() {
        if let Err(err) = copy_dir_recursive(src, &tmp, ctrl.as_deref_mut()) {
            let _ = remove_path_if_exists(&tmp);
            return Err(err);
        }
        if let Err(err) = swap_in_with_backup(&tmp, target) {
            let _ = remove_path_if_exists(&tmp);
            return Err(err);
        }
        fs::remove_dir_all(src).map_err(|e| {
            format!(
                "跨盘移动已复制到 {}，但清理源目录失败，源仍保留在 {}: {}",
                target.display(),
                src.display(),
                e
            )
        })
    } else {
        if let Err(err) = copy_file_with_progress(src, &tmp, ctrl.as_deref_mut()) {
            let _ = remove_path_if_exists(&tmp);
            return Err(format!("跨盘复制失败: {}", err));
        }
        if let Err(err) = swap_in_with_backup(&tmp, target) {
            let _ = remove_path_if_exists(&tmp);
            return Err(err);
        }
        fs::remove_file(src).map_err(|e| {
            format!(
                "跨盘移动已复制到 {}，但清理源文件失败，源仍保留在 {}: {}",
                target.display(),
                src.display(),
                e
            )
        })
    }
}

fn resolve_target_path(
    src_path: &Path,
    dest_dir: &Path,
    conflict_mode: &str,
) -> Result<Option<PathBuf>, String> {
    let file_name = src_path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| format!("无效文件名: {}", src_path.display()))?;
    let target = dest_dir.join(file_name);

    if !target.exists() {
        return Ok(Some(target));
    }

    match conflict_mode {
        "skip" => Ok(None),
        "overwrite" => {
            // 大小写不同的同一文件（Windows）必须跳过，绝不能把源自己删掉/覆盖掉
            if same_file_path(src_path, &target) {
                return Ok(None);
            }
            // 不在这里提前删除目标，真正的安全替换由 copy/move 的备份+rename 流程完成
            Ok(Some(target))
        }
        _ => Ok(Some(unique_dest_path(
            dest_dir,
            file_name,
            src_path.is_dir(),
        ))),
    }
}

#[tauri::command]
pub async fn copy_items(
    sources: Vec<String>,
    dest_dir: String,
    conflict_mode: String,
) -> Result<BatchOpResult, String> {
    tokio::task::spawn_blocking(move || copy_items_sync(sources, dest_dir, conflict_mode))
        .await
        .map_err(|e| format!("任务失败: {}", e))?
}

pub(crate) fn copy_items_sync(
    sources: Vec<String>,
    dest_dir: String,
    conflict_mode: String,
) -> Result<BatchOpResult, String> {
    copy_items_sync_with_progress(sources, dest_dir, conflict_mode, None)
}

pub(crate) fn copy_items_sync_with_progress(
    sources: Vec<String>,
    dest_dir: String,
    conflict_mode: String,
    mut ctrl: Option<&mut TransferControl<'_>>,
) -> Result<BatchOpResult, String> {
    let dest_buf = to_extended_path(Path::new(&dest_dir));
    let dest = dest_buf.as_path();
    if !dest.exists() || !dest.is_dir() {
        return Err(format!("目标目录无效: {}", dest_dir));
    }

    let mut result = BatchOpResult {
        succeeded: Vec::new(),
        skipped: Vec::new(),
        failed: Vec::new(),
    };

    for src_str in sources {
        if transfer_cancelled(ctrl.as_deref()) {
            result.failed.push(OpItemResult {
                source: src_str,
                destination: None,
                status: "error".into(),
                error: Some(TRANSFER_CANCELLED_MSG.to_string()),
            });
            continue;
        }
        let src_buf = to_extended_path(Path::new(&src_str));
        let src = src_buf.as_path();
        if !src.exists() {
            result.failed.push(OpItemResult {
                source: src_str,
                destination: None,
                status: "error".into(),
                error: Some("源文件不存在".into()),
            });
            continue;
        }
        if src.is_dir() && is_same_or_descendant(src, dest) {
            result.failed.push(OpItemResult {
                source: src_str,
                destination: None,
                status: "error".into(),
                error: Some("不能将文件夹复制到自身或子目录中".into()),
            });
            continue;
        }

        let target = match resolve_target_path(src, dest, &conflict_mode) {
            Ok(Some(p)) => p,
            Ok(None) => {
                result.skipped.push(OpItemResult {
                    source: src_str,
                    destination: None,
                    status: "skipped".into(),
                    error: None,
                });
                continue;
            }
            Err(e) => {
                result.failed.push(OpItemResult {
                    source: src_str,
                    destination: None,
                    status: "error".into(),
                    error: Some(e),
                });
                continue;
            }
        };

        if is_reparse_path(src) {
            result.failed.push(OpItemResult {
                source: src_str,
                destination: None,
                status: "error".into(),
                error: Some("目录联接或符号链接不能作为复制源；请直接复制其目标内容".into()),
            });
            continue;
        }

        // 无论哪种冲突模式，都先复制到同目录临时路径，成功后再发布到最终目标；
        // 失败时不会留下半成品目录，也不会破坏已存在的目标。
        let op_res = if src.is_dir() {
            copy_dir_with_backup(src, &target, ctrl.as_deref_mut())
        } else {
            copy_file_with_backup(src, &target, ctrl.as_deref_mut())
        };

        match op_res {
            Ok(()) => result.succeeded.push(OpItemResult {
                source: src_str,
                destination: Some(normalize_path_string(&target)),
                status: "ok".into(),
                error: None,
            }),
            Err(e) => result.failed.push(OpItemResult {
                source: src_str,
                destination: None,
                status: "error".into(),
                error: Some(e),
            }),
        }
    }

    if !result.succeeded.is_empty() {
        invalidate_folder_stats_for(&[dest_dir.clone()]);
    }
    Ok(result)
}

#[tauri::command]
pub async fn move_items(
    sources: Vec<String>,
    dest_dir: String,
    conflict_mode: String,
) -> Result<BatchOpResult, String> {
    tokio::task::spawn_blocking(move || move_items_sync(sources, dest_dir, conflict_mode))
        .await
        .map_err(|e| format!("任务失败: {}", e))?
}

pub(crate) fn move_items_sync(
    sources: Vec<String>,
    dest_dir: String,
    conflict_mode: String,
) -> Result<BatchOpResult, String> {
    move_items_sync_with_progress(sources, dest_dir, conflict_mode, None)
}

pub(crate) fn move_items_sync_with_progress(
    sources: Vec<String>,
    dest_dir: String,
    conflict_mode: String,
    mut ctrl: Option<&mut TransferControl<'_>>,
) -> Result<BatchOpResult, String> {
    let dest_buf = to_extended_path(Path::new(&dest_dir));
    let dest = dest_buf.as_path();
    if !dest.exists() || !dest.is_dir() {
        return Err(format!("目标目录无效: {}", dest_dir));
    }

    let mut result = BatchOpResult {
        succeeded: Vec::new(),
        skipped: Vec::new(),
        failed: Vec::new(),
    };

    for src_str in sources {
        if transfer_cancelled(ctrl.as_deref()) {
            result.failed.push(OpItemResult {
                source: src_str,
                destination: None,
                status: "error".into(),
                error: Some(TRANSFER_CANCELLED_MSG.to_string()),
            });
            continue;
        }
        let src_buf = to_extended_path(Path::new(&src_str));
        let src = src_buf.as_path();
        if !src.exists() {
            result.failed.push(OpItemResult {
                source: src_str,
                destination: None,
                status: "error".into(),
                error: Some("源文件不存在".into()),
            });
            continue;
        }
        if src.parent() == Some(dest) {
            result.skipped.push(OpItemResult {
                source: src_str,
                destination: None,
                status: "skipped".into(),
                error: None,
            });
            continue;
        }
        if src.is_dir() && is_same_or_descendant(src, dest) {
            result.failed.push(OpItemResult {
                source: src_str,
                destination: None,
                status: "error".into(),
                error: Some("不能将文件夹移动到自身或子目录中".into()),
            });
            continue;
        }

        let target = match resolve_target_path(src, dest, &conflict_mode) {
            Ok(Some(p)) => p,
            Ok(None) => {
                result.skipped.push(OpItemResult {
                    source: src_str,
                    destination: None,
                    status: "skipped".into(),
                    error: None,
                });
                continue;
            }
            Err(e) => {
                result.failed.push(OpItemResult {
                    source: src_str,
                    destination: None,
                    status: "error".into(),
                    error: Some(e),
                });
                continue;
            }
        };

        // 同盘走原子 rename，跨盘走「临时目录复制 → 替换 → 清源」；
        // 只有 ERROR_NOT_SAME_DEVICE 才会进入跨盘分支，权限/占用错误原样失败。
        let move_res = move_with_backup(src, &target, ctrl.as_deref_mut());

        match move_res {
            Ok(()) => result.succeeded.push(OpItemResult {
                source: src_str,
                destination: Some(normalize_path_string(&target)),
                status: "ok".into(),
                error: None,
            }),
            Err(e) => result.failed.push(OpItemResult {
                source: src_str,
                destination: None,
                status: "error".into(),
                error: Some(e),
            }),
        }
    }

    if !result.succeeded.is_empty() {
        let mut affected: Vec<String> = result
            .succeeded
            .iter()
            .map(|item| item.source.clone())
            .collect();
        affected.push(dest_dir.clone());
        invalidate_folder_stats_for(&affected);
    }
    Ok(result)
}

/// 删除成功后同步清理附属缓存与元数据（策略 A）：
/// 1. 缩略图缓存（内存 LRU + 磁盘 `.jpg` + 反向映射）：回收站与永久删除均清理；
/// 2. 全局搜索索引：增量剔除被删路径及其子树并异步落盘；
/// 3. 标签元数据（`.folio/meta.json`）：仅永久删除时清理，移到回收站保留以便还原。
pub(crate) fn cleanup_after_delete(
    app: &tauri::AppHandle,
    deleted_paths: &[String],
    permanent: bool,
) {
    use tauri::Manager;

    if deleted_paths.is_empty() {
        return;
    }
    let thumb_dir = crate::app_paths::thumb_cache_dir(app);
    crate::thumbnails::evict_thumbnails_for_paths(thumb_dir, deleted_paths);

    if let Some(index_state) = app.try_state::<crate::index::IndexState>() {
        index_state.remove_paths(app, deleted_paths);
    }

    if permanent {
        crate::library::remove_tags_for_paths(app, deleted_paths);
    }
}

#[tauri::command]
pub async fn delete_items(
    app: tauri::AppHandle,
    paths: Vec<String>,
    permanent: bool,
) -> Result<BatchOpResult, String> {
    let result = tokio::task::spawn_blocking(move || delete_items_sync(paths, permanent))
        .await
        .map_err(|e| format!("任务失败: {}", e))??;

    if !result.succeeded.is_empty() {
        let deleted: Vec<String> = result
            .succeeded
            .iter()
            .map(|item| item.source.clone())
            .collect();
        cleanup_after_delete(&app, &deleted, permanent);
    }
    Ok(result)
}

pub(crate) fn delete_items_sync(
    paths: Vec<String>,
    permanent: bool,
) -> Result<BatchOpResult, String> {
    let mut result = BatchOpResult {
        succeeded: Vec::new(),
        skipped: Vec::new(),
        failed: Vec::new(),
    };

    for path_str in paths {
        let p_buf = to_extended_path(Path::new(&path_str));
        let p = p_buf.as_path();
        if !p.exists() {
            result.failed.push(OpItemResult {
                source: path_str,
                destination: None,
                status: "error".into(),
                error: Some("路径不存在".into()),
            });
            continue;
        }

        let op_res = if permanent {
            if p.is_dir() {
                fs::remove_dir_all(p)
                    .map_err(|e| format_io_error("删除目录", Path::new(&path_str), &e))
            } else {
                fs::remove_file(p)
                    .map_err(|e| format_io_error("删除文件", Path::new(&path_str), &e))
            }
        } else {
            trash::delete(p).map_err(|e| e.to_string())
        };

        match op_res {
            Ok(()) => result.succeeded.push(OpItemResult {
                source: path_str,
                destination: None,
                status: "ok".into(),
                error: None,
            }),
            Err(e) => result.failed.push(OpItemResult {
                source: path_str,
                destination: None,
                status: "error".into(),
                error: Some(e),
            }),
        }
    }

    if !result.succeeded.is_empty() {
        let affected: Vec<String> = result
            .succeeded
            .iter()
            .map(|item| item.source.clone())
            .collect();
        invalidate_folder_stats_on_delete(&affected);
    }
    Ok(result)
}

fn validate_file_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        return Err("名称不能为空".into());
    }
    let invalid = ['/', '\\', ':', '*', '?', '"', '<', '>', '|'];
    if trimmed.chars().any(|c| invalid.contains(&c)) {
        return Err("名称不能包含 / \\ : * ? \" < > |".into());
    }
    Ok(trimmed.to_string())
}

#[tauri::command]
pub fn rename_item(path: String, new_name: String) -> Result<String, String> {
    let valid_name = validate_file_name(&new_name)?;
    let src_buf = to_extended_path(Path::new(&path));
    let src = src_buf.as_path();
    if !src.exists() {
        return Err("文件或文件夹不存在".into());
    }
    let parent = src.parent().ok_or_else(|| "无法确定父级目录".to_string())?;
    let target = parent.join(&valid_name);

    let is_case_only_rename = src
        .file_name()
        .and_then(|n| n.to_str())
        .map(|n| n.eq_ignore_ascii_case(&valid_name))
        .unwrap_or(false);

    if target.exists() && !is_case_only_rename {
        return Err(format!("目标名称已存在: {}", valid_name));
    }

    fs::rename(src, &target).map_err(|e| format_io_error("重命名", Path::new(&path), &e))?;
    invalidate_folder_stats_for(&[path.clone(), normalize_path_string(&target)]);
    Ok(normalize_path_string(&target))
}

#[tauri::command]
pub fn batch_rename(pairs: Vec<(String, String)>) -> Result<BatchOpResult, String> {
    let mut result = BatchOpResult {
        succeeded: Vec::new(),
        skipped: Vec::new(),
        failed: Vec::new(),
    };

    // Phase 1: validate and move to unique temp names to avoid cyclic collisions
    let mut staged: Vec<(String, PathBuf, PathBuf)> = Vec::new();
    let mut seen_targets: HashSet<String> = HashSet::new();

    for (idx, (src_str, new_name)) in pairs.into_iter().enumerate() {
        let valid_name = match validate_file_name(&new_name) {
            Ok(v) => v,
            Err(e) => {
                result.failed.push(OpItemResult {
                    source: src_str,
                    destination: None,
                    status: "error".into(),
                    error: Some(e),
                });
                continue;
            }
        };

        let src = Path::new(&src_str);
        if !src.exists() {
            result.failed.push(OpItemResult {
                source: src_str,
                destination: None,
                status: "error".into(),
                error: Some("源文件不存在".into()),
            });
            continue;
        }
        let Some(parent) = src.parent() else {
            result.failed.push(OpItemResult {
                source: src_str,
                destination: None,
                status: "error".into(),
                error: Some("无法获取父目录".into()),
            });
            continue;
        };
        let target = parent.join(&valid_name);
        let target_key = normalize_path_string(&target).to_ascii_lowercase();
        if !seen_targets.insert(target_key) {
            result.failed.push(OpItemResult {
                source: src_str,
                destination: None,
                status: "error".into(),
                error: Some(format!("目标名重复: {}", valid_name)),
            });
            continue;
        }

        if src == target {
            result.skipped.push(OpItemResult {
                source: src_str,
                destination: Some(normalize_path_string(&target)),
                status: "skipped".into(),
                error: None,
            });
            continue;
        }

        let tmp = parent.join(format!(
            ".__folio_rename_tmp_{}_{}",
            std::process::id(),
            idx
        ));
        match fs::rename(src, &tmp) {
            Ok(()) => staged.push((src_str, tmp, target)),
            Err(e) => result.failed.push(OpItemResult {
                source: src_str,
                destination: None,
                status: "error".into(),
                error: Some(format!("重命名准备失败: {}", e)),
            }),
        }
    }

    // Phase 2: finalize temp -> target
    for (orig_src, tmp, target) in staged {
        if target.exists() {
            let _ = fs::rename(&tmp, &orig_src);
            result.failed.push(OpItemResult {
                source: orig_src,
                destination: None,
                status: "error".into(),
                error: Some("目标文件名已存在".into()),
            });
            continue;
        }

        match fs::rename(&tmp, &target) {
            Ok(()) => result.succeeded.push(OpItemResult {
                source: orig_src,
                destination: Some(normalize_path_string(&target)),
                status: "ok".into(),
                error: None,
            }),
            Err(e) => {
                let _ = fs::rename(&tmp, &orig_src);
                result.failed.push(OpItemResult {
                    source: orig_src,
                    destination: None,
                    status: "error".into(),
                    error: Some(format!("重命名失败: {}", e)),
                });
            }
        }
    }

    if !result.succeeded.is_empty() {
        let mut affected: Vec<String> = Vec::with_capacity(result.succeeded.len() * 2);
        for item in &result.succeeded {
            affected.push(item.source.clone());
            if let Some(dest) = &item.destination {
                affected.push(dest.clone());
            }
        }
        invalidate_folder_stats_for(&affected);
    }
    Ok(result)
}

#[tauri::command]
pub fn create_folder(parent_dir: String, name: String) -> Result<String, String> {
    let valid_name = validate_file_name(&name)?;
    let parent_buf = to_extended_path(Path::new(&parent_dir));
    let parent = parent_buf.as_path();
    if !parent.exists() || !parent.is_dir() {
        return Err(format!("父目录无效: {}", parent_dir));
    }
    let target = parent.join(&valid_name);
    if target.exists() {
        return Err(format!("文件夹已存在: {}", valid_name));
    }
    fs::create_dir(&target).map_err(|e| format_io_error("创建文件夹", &target, &e))?;
    invalidate_folder_stats_for(&[normalize_path_string(&target)]);
    Ok(normalize_path_string(&target))
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn drive_root_explorer_arg(target: &str) -> String {
    // target 已经带有盘符冒号（如 "X:"），只需补一个反斜杠，避免拼成 "X::\"
    format!("{}\\", target)
}

#[tauri::command]
pub fn reveal_in_explorer(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;

        let target = path.trim_end_matches(['\\', '/']).to_string();
        if target.is_empty() {
            return Err("路径为空".to_string());
        }
        // 盘符根目录（X:）没法 /select，直接打开盘符
        let is_drive_root = target.len() == 2 && target.ends_with(':');
        let mut command = std::process::Command::new("explorer.exe");
        if is_drive_root {
            // 根目录需要补反斜杠，否则 explorer 会当作当前目录
            command.raw_arg(drive_root_explorer_arg(&target));
        } else {
            // 必须用 raw_arg：普通 arg 会再次转义引号，含空格/中文的路径会定位失败
            command.raw_arg(format!("/select,\"{}\"", target));
        }
        command
            .spawn()
            .map_err(|e| format!("打开资源管理器失败: {}", e))?;
        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let p = Path::new(&path);
        let dir = if p.is_dir() {
            p
        } else {
            p.parent().unwrap_or(p)
        };
        std::process::Command::new("open")
            .arg(dir)
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}

#[tauri::command]
pub fn open_with_default_app(app: tauri::AppHandle, path: String) -> Result<(), String> {
    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|e| format!("打开文件失败: {}", e))
}

#[cfg(windows)]
fn set_path_hidden_attr(path: &Path, hidden: bool) -> Result<bool, std::io::Error> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    // 直接声明 Win32 API：Cargo.toml 未启用 windows crate 的 Win32_Storage_FileSystem feature，
    // 与 listing.rs 里 GetDriveTypeW 等调用保持同一做法。
    extern "system" {
        fn GetFileAttributesW(lpFileName: *const u16) -> u32;
        fn SetFileAttributesW(lpFileName: *const u16, dwFileAttributes: u32) -> i32;
    }
    const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
    const INVALID_FILE_ATTRIBUTES: u32 = 0xFFFF_FFFF;

    let wide: Vec<u16> = OsStr::new(path).encode_wide().chain(Some(0)).collect();
    // SAFETY: wide 以 NUL 结尾；两个 API 只读取该缓冲区。
    let attrs = unsafe { GetFileAttributesW(wide.as_ptr()) };
    if attrs == INVALID_FILE_ATTRIBUTES {
        return Err(std::io::Error::last_os_error());
    }
    let target = if hidden {
        attrs | FILE_ATTRIBUTE_HIDDEN
    } else {
        attrs & !FILE_ATTRIBUTE_HIDDEN
    };
    if target == attrs {
        return Ok(false);
    }
    if unsafe { SetFileAttributesW(wide.as_ptr(), target) } == 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(true)
}

#[cfg(not(windows))]
fn set_path_hidden_attr(_path: &Path, _hidden: bool) -> Result<bool, std::io::Error> {
    Ok(false)
}

/// 对每个存在的路径置位（`hidden = true`）或清除 Windows 隐藏属性，
/// 返回实际发生修改的路径数。不存在的路径直接跳过；单个路径失败（权限 / 只读盘）
/// 不影响其它路径。非 Windows 平台恒返回 0。
#[tauri::command]
pub fn set_paths_hidden_attr(paths: Vec<String>, hidden: bool) -> Result<u32, String> {
    let mut changed = 0u32;
    for path in paths {
        let full = to_extended_path(Path::new(&path));
        // 路径已不存在、权限不足等单个路径的失败只跳过这一条，不影响其余路径。
        if set_path_hidden_attr(&full, hidden).unwrap_or(false) {
            changed = changed.saturating_add(1);
        }
    }
    Ok(changed)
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
    fn test_create_rename_copy_move_and_conflicts() {
        let root = make_temp_dir("ops");
        let src_dir = root.join("src");
        let dst_dir = root.join("dst");
        fs::create_dir_all(&src_dir).unwrap();
        fs::create_dir_all(&dst_dir).unwrap();

        let file_a = src_dir.join("a.txt");
        fs::write(&file_a, b"hello").unwrap();

        // create_folder
        let created = create_folder(src_dir.to_string_lossy().into(), "sub".into()).unwrap();
        assert!(Path::new(&created).is_dir());

        // rename_item
        let renamed = rename_item(created, "sub2".into()).unwrap();
        assert!(Path::new(&renamed).is_dir());

        // copy_items + rename conflict mode
        let copy1 = copy_items_sync(
            vec![file_a.to_string_lossy().into()],
            dst_dir.to_string_lossy().into(),
            "rename".into(),
        )
        .unwrap();
        assert_eq!(copy1.succeeded.len(), 1);
        assert!(dst_dir.join("a.txt").exists());

        let copy2 = copy_items_sync(
            vec![file_a.to_string_lossy().into()],
            dst_dir.to_string_lossy().into(),
            "rename".into(),
        )
        .unwrap();
        assert_eq!(copy2.succeeded.len(), 1);
        assert!(dst_dir.join("a (1).txt").exists());

        // copy_items skip mode
        let copy_skip = copy_items_sync(
            vec![file_a.to_string_lossy().into()],
            dst_dir.to_string_lossy().into(),
            "skip".into(),
        )
        .unwrap();
        assert_eq!(copy_skip.skipped.len(), 1);

        // move_items
        let mv = move_items_sync(
            vec![file_a.to_string_lossy().into()],
            dst_dir.to_string_lossy().into(),
            "overwrite".into(),
        )
        .unwrap();
        assert_eq!(mv.succeeded.len(), 1);
        assert!(!file_a.exists());
        assert!(dst_dir.join("a.txt").exists());

        // batch_rename cyclic swap
        let b1 = dst_dir.join("0001.txt");
        let b2 = dst_dir.join("0002.txt");
        fs::write(&b1, b"one").unwrap();
        fs::write(&b2, b"two").unwrap();
        let br = batch_rename(vec![
            (b1.to_string_lossy().into(), "0002.txt".into()),
            (b2.to_string_lossy().into(), "0001.txt".into()),
        ])
        .unwrap();
        assert_eq!(br.succeeded.len(), 2);
        assert_eq!(fs::read_to_string(&b1).unwrap(), "two");
        assert_eq!(fs::read_to_string(&b2).unwrap(), "one");
    }

    fn no_temp_leftovers(dir: &Path) -> bool {
        fs::read_dir(dir)
            .unwrap()
            .flatten()
            .all(|entry| !entry.file_name().to_string_lossy().starts_with(".folio-"))
    }

    #[cfg(windows)]
    #[test]
    fn overwrite_same_file_with_different_case_keeps_source() {
        let root = make_temp_dir("same_case");
        let src = root.join("Foo.jpg");
        fs::write(&src, b"original-bytes").unwrap();

        // 目标目录用全大写形式表示，实际仍指向同一个文件夹/同一个文件
        let dest_dir_upper = root.to_string_lossy().to_uppercase();
        let copy_res = copy_items_sync(
            vec![src.to_string_lossy().into()],
            dest_dir_upper,
            "overwrite".into(),
        )
        .unwrap();
        assert_eq!(copy_res.skipped.len(), 1, "{:?}", copy_res);
        assert!(copy_res.succeeded.is_empty());
        assert!(src.exists(), "源文件被错误删除");
        assert_eq!(fs::read(&src).unwrap(), b"original-bytes");

        let mv_res = move_items_sync(
            vec![src.to_string_lossy().into()],
            root.to_string_lossy().to_uppercase(),
            "overwrite".into(),
        )
        .unwrap();
        assert_eq!(mv_res.skipped.len(), 1, "{:?}", mv_res);
        assert!(src.exists(), "同一文件的移动不应删除自身");
        assert_eq!(fs::read(&src).unwrap(), b"original-bytes");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn overwrite_file_is_replaced_and_temp_is_cleaned() {
        let root = make_temp_dir("overwrite_file");
        let src_dir = root.join("src");
        let dst_dir = root.join("dst");
        fs::create_dir_all(&src_dir).unwrap();
        fs::create_dir_all(&dst_dir).unwrap();

        let src = src_dir.join("cover.jpg");
        let dst = dst_dir.join("cover.jpg");
        fs::write(&src, b"new-content").unwrap();
        fs::write(&dst, b"old-content").unwrap();

        let res = copy_items_sync(
            vec![src.to_string_lossy().into()],
            dst_dir.to_string_lossy().into(),
            "overwrite".into(),
        )
        .unwrap();
        assert_eq!(res.succeeded.len(), 1, "{:?}", res);
        assert_eq!(fs::read(&src).unwrap(), b"new-content");
        assert_eq!(fs::read(&dst).unwrap(), b"new-content");
        assert!(no_temp_leftovers(&dst_dir));

        // 移动覆盖也应安全替换
        let src2 = src_dir.join("moved.jpg");
        let dst2 = dst_dir.join("moved.jpg");
        fs::write(&src2, b"moved-new").unwrap();
        fs::write(&dst2, b"moved-old").unwrap();
        let res = move_items_sync(
            vec![src2.to_string_lossy().into()],
            dst_dir.to_string_lossy().into(),
            "overwrite".into(),
        )
        .unwrap();
        assert_eq!(res.succeeded.len(), 1, "{:?}", res);
        assert!(!src2.exists());
        assert_eq!(fs::read(&dst2).unwrap(), b"moved-new");
        assert!(no_temp_leftovers(&dst_dir));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn overwrite_directory_is_swapped_and_backup_cleaned() {
        let root = make_temp_dir("overwrite_dir");
        let src = root.join("src").join("album");
        let dst = root.join("dst").join("album");
        fs::create_dir_all(&src).unwrap();
        fs::create_dir_all(&dst).unwrap();
        fs::write(src.join("a.txt"), b"new-a").unwrap();
        fs::write(src.join("b.txt"), b"new-b").unwrap();
        fs::write(dst.join("a.txt"), b"old-a").unwrap();
        fs::write(dst.join("only-in-old.txt"), b"old-only").unwrap();

        let res = copy_items_sync(
            vec![src.to_string_lossy().into()],
            root.join("dst").to_string_lossy().into(),
            "overwrite".into(),
        )
        .unwrap();
        assert_eq!(res.succeeded.len(), 1, "{:?}", res);
        assert_eq!(fs::read(dst.join("a.txt")).unwrap(), b"new-a");
        assert!(dst.join("b.txt").exists());
        assert!(!dst.join("only-in-old.txt").exists());
        assert!(src.join("a.txt").exists());
        assert!(no_temp_leftovers(&root.join("dst")));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn copy_file_with_progress_reports_exact_bytes_and_identical_content() {
        let root = make_temp_dir("progress_bytes");
        let src = root.join("src.bin");
        let dst = root.join("dst.bin");
        // 跨多个 1 MiB 分块，且不是整块大小
        let content: Vec<u8> = (0..(1024 * 1024 * 5 + 12345))
            .map(|i| (i * 31 % 251) as u8)
            .collect();
        fs::write(&src, &content).unwrap();

        let cancel = std::sync::atomic::AtomicBool::new(false);
        let mut reported = Vec::new();
        let mut total = 0u64;
        let mut ctrl = TransferControl {
            cancel: &cancel,
            on_bytes: &mut |delta: u64| {
                assert!(delta > 0);
                reported.push(delta);
                total += delta;
            },
        };
        copy_file_with_progress(&src, &dst, Some(&mut ctrl)).unwrap();

        assert_eq!(total, content.len() as u64);
        assert_eq!(fs::read(&dst).unwrap(), content);
        assert!(reported.iter().all(|d| *d <= 1024 * 1024));
        assert!(
            fs::metadata(&src).unwrap().permissions().readonly()
                == fs::metadata(&dst).unwrap().permissions().readonly()
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn copy_items_with_progress_cancel_before_start_leaves_no_partial() {
        let root = make_temp_dir("progress_cancel_pre");
        let src_dir = root.join("src");
        let dst_dir = root.join("dst");
        fs::create_dir_all(&src_dir).unwrap();
        fs::create_dir_all(&dst_dir).unwrap();
        let src = src_dir.join("big.bin");
        let content = vec![7u8; 1024 * 1024 * 3];
        fs::write(&src, &content).unwrap();

        let cancel = std::sync::atomic::AtomicBool::new(true);
        let mut ctrl = TransferControl {
            cancel: &cancel,
            on_bytes: &mut |_delta: u64| panic!("取消后不应再读写数据"),
        };
        let res = copy_items_sync_with_progress(
            vec![src.to_string_lossy().into()],
            dst_dir.to_string_lossy().into(),
            "rename".into(),
            Some(&mut ctrl),
        )
        .unwrap();

        assert_eq!(res.failed.len(), 1, "{:?}", res);
        assert_eq!(res.failed[0].error.as_deref(), Some("操作已取消"));
        assert!(res.succeeded.is_empty());
        assert!(!dst_dir.join("big.bin").exists());
        assert!(no_temp_leftovers(&dst_dir));
        assert_eq!(fs::read(&src).unwrap(), content);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn copy_items_with_progress_cancel_mid_file_leaves_no_partial() {
        let root = make_temp_dir("progress_cancel_mid");
        let src_dir = root.join("src");
        let dst_dir = root.join("dst");
        fs::create_dir_all(&src_dir).unwrap();
        fs::create_dir_all(&dst_dir).unwrap();
        let src = src_dir.join("big.bin");
        let content = vec![5u8; 1024 * 1024 * 4];
        fs::write(&src, &content).unwrap();

        // 第一块写完后立刻取消，后续分块不得再被处理
        let cancel = std::sync::atomic::AtomicBool::new(false);
        let mut seen = 0u64;
        let mut ctrl = TransferControl {
            cancel: &cancel,
            on_bytes: &mut |delta: u64| {
                seen += delta;
                if seen >= 1024 * 1024 {
                    cancel.store(true, Ordering::SeqCst);
                }
            },
        };
        let res = copy_items_sync_with_progress(
            vec![src.to_string_lossy().into()],
            dst_dir.to_string_lossy().into(),
            "rename".into(),
            Some(&mut ctrl),
        )
        .unwrap();

        assert_eq!(res.failed.len(), 1, "{:?}", res);
        assert!(
            res.failed[0]
                .error
                .as_deref()
                .is_some_and(|e| e.contains("操作已取消")),
            "{:?}",
            res
        );
        assert!(
            seen < content.len() as u64,
            "取消后不应继续复制剩余分块，实际已传 {}",
            seen
        );
        assert!(!dst_dir.join("big.bin").exists());
        assert!(no_temp_leftovers(&dst_dir));
        assert_eq!(fs::metadata(&src).unwrap().len(), content.len() as u64);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn copy_items_with_progress_reports_nested_directory_bytes() {
        let root = make_temp_dir("progress_dir");
        let src_dir = root.join("src");
        let dst_dir = root.join("dst");
        fs::create_dir_all(src_dir.join("inner")).unwrap();
        fs::create_dir_all(&dst_dir).unwrap();
        fs::write(src_dir.join("a.txt"), vec![1u8; 100]).unwrap();
        fs::write(src_dir.join("inner").join("b.txt"), vec![2u8; 250]).unwrap();

        let cancel = std::sync::atomic::AtomicBool::new(false);
        let mut total = 0u64;
        let mut ctrl = TransferControl {
            cancel: &cancel,
            on_bytes: &mut |delta: u64| total += delta,
        };
        let res = copy_items_sync_with_progress(
            vec![src_dir.to_string_lossy().into()],
            dst_dir.to_string_lossy().into(),
            "rename".into(),
            Some(&mut ctrl),
        )
        .unwrap();

        assert_eq!(res.succeeded.len(), 1, "{:?}", res);
        assert_eq!(total, 350);
        assert_eq!(
            fs::read(dst_dir.join("src").join("inner").join("b.txt")).unwrap().len(),
            250
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn only_real_cross_volume_error_is_treated_as_cross_volume() {
        #[cfg(windows)]
        let cross = 17; // ERROR_NOT_SAME_DEVICE
        #[cfg(not(windows))]
        let cross = 18; // EXDEV
        assert!(is_cross_volume_error(&std::io::Error::from_raw_os_error(
            cross
        )));
        assert!(!is_cross_volume_error(&std::io::Error::from_raw_os_error(
            5
        )));
        assert!(!is_cross_volume_error(&std::io::Error::from_raw_os_error(
            32
        )));
    }

    #[cfg(windows)]
    #[test]
    fn copy_folder_with_junction_fails_cleanly_and_keeps_source() {
        let root = make_temp_dir("junction_copy");
        let src = root.join("src");
        let target = root.join("target");
        let dst_dir = root.join("dst");
        fs::create_dir_all(&src).unwrap();
        fs::create_dir_all(&target).unwrap();
        fs::create_dir_all(&dst_dir).unwrap();
        fs::write(src.join("a.txt"), b"data").unwrap();

        let link = src.join("junction");
        let status = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&link)
            .arg(&target)
            .status();
        if !status.map(|s| s.success()).unwrap_or(false) {
            // 某些受限环境不允许创建 junction，跳过该场景。
            let _ = fs::remove_dir_all(&root);
            return;
        }

        let res = copy_items_sync(
            vec![src.to_string_lossy().into_owned()],
            dst_dir.to_string_lossy().into_owned(),
            "rename".into(),
        )
        .unwrap();

        assert_eq!(res.failed.len(), 1, "{:?}", res);
        assert!(res.succeeded.is_empty());
        assert!(link.exists(), "源目录联接必须保留");
        assert!(
            !dst_dir.join("src").exists(),
            "复制失败不能留下半成品目标目录"
        );
        assert!(no_temp_leftovers(&dst_dir));

        // 直接复制联接本身也必须明确失败，不能把目标目录内容再复制一份。
        let link_res = copy_items_sync(
            vec![link.to_string_lossy().into_owned()],
            dst_dir.to_string_lossy().into_owned(),
            "rename".into(),
        )
        .unwrap();
        assert_eq!(link_res.failed.len(), 1, "{:?}", link_res);
        assert!(target.is_dir(), "联接目标不能被动过");
        assert!(!dst_dir.join("junction").exists());

        let _ = fs::remove_dir(&link);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn drive_root_explorer_arg_has_no_double_colon() {
        assert_eq!(drive_root_explorer_arg("X:"), "X:\\");
        assert_eq!(drive_root_explorer_arg("d:"), "d:\\");
        assert!(!drive_root_explorer_arg("X:").contains("::"));
    }

    #[cfg(windows)]
    #[test]
    fn set_paths_hidden_attr_toggles_hidden_bit_on_files_and_folders() {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;

        let root = make_temp_dir("hidden_attr");
        let file = root.join("note.txt");
        let dir = root.join("album");
        fs::write(&file, b"data").unwrap();
        fs::create_dir_all(&dir).unwrap();
        let file_str = file.to_string_lossy().into_owned();
        let dir_str = dir.to_string_lossy().into_owned();
        let is_hidden = |p: &Path| fs::metadata(p).unwrap().file_attributes() & FILE_ATTRIBUTE_HIDDEN != 0;

        assert!(!is_hidden(&file));
        assert!(!is_hidden(&dir));

        // 置位：两条路径都被修改；不存在的路径跳过且不报错
        assert_eq!(
            set_paths_hidden_attr(vec![file_str.clone(), dir_str.clone(), root.join("missing.txt").to_string_lossy().into_owned()], true).unwrap(),
            2
        );
        assert!(is_hidden(&file));
        assert!(is_hidden(&dir));

        // 重复置位是幂等的：不再计为修改
        assert_eq!(set_paths_hidden_attr(vec![file_str.clone()], true).unwrap(), 0);
        assert!(is_hidden(&file));

        // 清除：恢复为不隐藏，其它属性位（如 ARCHIVE / DIRECTORY）保持原样
        let attrs_before = fs::metadata(&file).unwrap().file_attributes();
        assert_eq!(set_paths_hidden_attr(vec![file_str.clone(), dir_str.clone()], false).unwrap(), 2);
        assert!(!is_hidden(&file));
        assert!(!is_hidden(&dir));
        assert_eq!(fs::metadata(&file).unwrap().file_attributes(), attrs_before & !FILE_ATTRIBUTE_HIDDEN);
        assert_eq!(set_paths_hidden_attr(vec![file_str], false).unwrap(), 0);

        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(windows)]
    #[test]
    fn descendant_fallback_is_case_insensitive() {
        // 两个路径都不存在时 canonicalize 会失败，必须走规范化前缀比较而不是 fail-open
        assert!(is_same_or_descendant(
            Path::new(r"C:\FolioMissing\Album"),
            Path::new(r"c:\foliomissing\album\sub")
        ));
        assert!(!is_same_or_descendant(
            Path::new(r"C:\FolioMissing\Album"),
            Path::new(r"c:\foliomissing\album2")
        ));
    }
}
