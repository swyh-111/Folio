mod app_paths;
mod clipboard;
mod diagnostics;
mod dupes;
mod fs_ops;
mod folder_stat_store;
mod index;
mod library;
mod mpv_player;
mod native_drag;
mod natural_sort;
mod ops_queue;
mod shell_menu;
mod thumb_manifest;
mod thumbnails;
mod updater;
mod watch;

use std::path::Path;
use std::sync::Mutex;
use tauri::{Emitter, Manager};

pub struct LaunchPathState(pub Mutex<Option<String>>);

/// 命令行里第一个真实存在的本地路径；跳过 `-`/`--` 开关参数。
fn first_existing_path<I>(args: I) -> Option<String>
where
    I: IntoIterator<Item = String>,
{
    args.into_iter()
        .filter(|arg| !arg.starts_with('-'))
        .find(|arg| Path::new(arg).exists())
}

fn focus_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// 多屏与高 DPI 边界保护：
/// 1) 拔掉副屏后窗口位置落在所有屏幕之外 → 自动居中找回；
/// 2) 标题栏跑出当前屏顶边导致无法拖动 → 钳制回 work_area 顶边；
/// 3) 从大屏切到高缩放笔记本屏导致窗口尺寸大于工作区 → 自动缩小到工作区以内。
fn ensure_window_on_screen(app: &tauri::AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if window.is_maximized().unwrap_or(false) || window.is_minimized().unwrap_or(false) {
        return;
    }
    let Ok(position) = window.outer_position() else {
        return;
    };
    let Ok(outer_size) = window.outer_size() else {
        return;
    };
    let monitors = window.available_monitors().unwrap_or_default();
    if monitors.is_empty() {
        return;
    }

    const MARGIN: i64 = 40;
    let matched = monitors.iter().find(|monitor| {
        let area = monitor.work_area();
        let left = area.position.x as i64 - MARGIN;
        let top = area.position.y as i64 - MARGIN;
        let right = area.position.x as i64 + area.size.width as i64 + MARGIN;
        let bottom = area.position.y as i64 + area.size.height as i64 + MARGIN;
        let x = position.x as i64;
        let y = position.y as i64;
        x >= left && x <= right && y >= top && y <= bottom
    });

    let target = matched
        .or_else(|| window.primary_monitor().ok().flatten().as_ref().and_then(|p| {
            monitors.iter().find(|m| m.name() == p.name())
        }))
        .or_else(|| monitors.first());

    let Some(monitor) = target else {
        return;
    };
    let area = monitor.work_area();
    let max_w = area.size.width.max(640);
    let max_h = area.size.height.max(480);

    if outer_size.width > max_w || outer_size.height > max_h {
        let clamped_w = outer_size.width.min(max_w);
        let clamped_h = outer_size.height.min(max_h);
        let _ = window.set_size(tauri::Size::Physical(tauri::PhysicalSize::new(
            clamped_w, clamped_h,
        )));
    }

    if matched.is_none() {
        let _ = window.center();
    } else if position.y < area.position.y {
        let _ = window.set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(
            position.x.max(area.position.x),
            area.position.y,
        )));
    }
}

#[tauri::command]
fn set_watched_directory(
    app: tauri::AppHandle,
    state: tauri::State<'_, watch::WatcherState>,
    path: Option<String>,
) -> Result<(), String> {
    watch::set_watched(&app, &state, path)
}

#[tauri::command]
fn set_system_clipboard(paths: Vec<String>, cut: bool) -> Result<(), String> {
    clipboard::set_system_clipboard(paths, cut)
}

#[tauri::command]
fn get_system_clipboard() -> Result<Option<clipboard::SystemClipboard>, String> {
    clipboard::get_system_clipboard()
}

#[tauri::command]
fn take_launch_path(state: tauri::State<'_, LaunchPathState>) -> Option<String> {
    state.0.lock().ok().and_then(|mut guard| guard.take())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // 单实例必须最先注册：二次启动只唤起窗口并把路径推给现有实例。
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            focus_main_window(app);
            if let Some(path) = first_existing_path(argv.into_iter().skip(1)) {
                let _ = app.emit("folio-open-path", path);
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        // 记住窗口大小/位置/最大化状态，下次启动恢复
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .register_asynchronous_uri_scheme_protocol("thumb", |ctx, request, responder| {
            thumbnails::handle_thumb_request(ctx.app_handle(), request, responder);
        })
        .setup(|app| {
            let handle = app.handle().clone();
            // 缓存路径必须在任何模块读写缓存之前就位。
            app_paths::init(&handle);
            // 后台线程懒加载上次会话的文件夹封面 / 体积缓存与缩略图反向映射表，不阻塞启动。
            folder_stat_store::init(app_paths::folder_stat_cache_file(&handle));
            thumb_manifest::init(app_paths::thumb_manifest_file(&handle));
            diagnostics::install_panic_hook(app_paths::logs_dir(&handle));

            app.manage(LaunchPathState(Mutex::new(first_existing_path(
                std::env::args().skip(1),
            ))));
            app.manage(ops_queue::JobQueue::new(handle.clone()));
            app.manage(watch::WatcherState::new());
            app.manage(index::IndexState::load(&handle));
            app.manage(mpv_player::MpvState::new());
            ensure_window_on_screen(&handle);
            // window-state 插件在 window ready 后恢复位置，可能晚于 setup；稍后再兜底检查一次。
            let bounds_handle = handle.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(300));
                ensure_window_on_screen(&bounds_handle);
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            // 拖动/缩放/跨 DPI 屏/Alt-Tab 焦点切换后都重新把视频层贴回主窗口正后方；
            // handle_window_event 只读原子字段，不会争抢 mpv core 锁。
            if let tauri::WindowEvent::Resized(_)
            | tauri::WindowEvent::Moved(_)
            | tauri::WindowEvent::ScaleFactorChanged { .. }
            | tauri::WindowEvent::Focused(_) = event
            {
                mpv_player::handle_window_event(window);
            }
        })
        .invoke_handler(tauri::generate_handler![
            fs_ops::get_quick_locations,
            fs_ops::list_subfolders,
            fs_ops::list_directory,
            fs_ops::list_directory_recursive,
            fs_ops::compute_folder_stats,
            fs_ops::copy_items,
            fs_ops::move_items,
            fs_ops::delete_items,
            fs_ops::rename_item,
            fs_ops::batch_rename,
            fs_ops::create_folder,
            fs_ops::reveal_in_explorer,
            fs_ops::open_with_default_app,
            fs_ops::scan_ad_files,
            fs_ops::probe_media,
            fs_ops::probe_image_info,
            fs_ops::set_skip_cloud_placeholders,
            fs_ops::set_paths_hidden_attr,
            native_drag::start_native_drag,
            shell_menu::show_windows_context_menu,
            thumbnails::get_thumbnail_cache_info,
            thumbnails::clear_thumbnail_cache,
            thumbnails::prune_thumbnail_cache,
            thumbnails::set_thumbnail_cache_limit,
            thumbnails::get_thumbnail_write_stats,
            app_paths::get_cache_storage_info,
            app_paths::set_cache_storage_location,
            app_paths::save_settings_mirror,
            app_paths::load_settings_mirror,
            app_paths::open_directory_in_explorer,
            app_paths::path_is_directory,
            diagnostics::get_app_diagnostics,
            updater::check_for_updates,
            take_launch_path,
            ops_queue::enqueue_operation,
            ops_queue::cancel_operation,
            set_watched_directory,
            set_system_clipboard,
            get_system_clipboard,
            library::list_roots,
            library::add_root,
            library::remove_root,
            library::get_tags,
            library::set_tags,
            library::list_tags,
            index::rebuild_index,
            index::index_stats,
            index::search_index,
            dupes::scan_duplicate_files,
            dupes::scan_duplicate_folders,
            mpv_player::mpv_get_status,
            mpv_player::mpv_set_config,
            mpv_player::mpv_load,
            mpv_player::mpv_stop,
            mpv_player::mpv_set_pause,
            mpv_player::mpv_toggle_pause,
            mpv_player::mpv_seek,
            mpv_player::mpv_set_volume,
            mpv_player::mpv_set_mute,
            mpv_player::mpv_set_speed,
            mpv_player::mpv_set_loop,
            mpv_player::mpv_set_view_transform,
            mpv_player::mpv_apply_video_settings,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                folder_stat_store::flush();
                thumb_manifest::flush();
                mpv_player::shutdown_mpv(app_handle);
            }
        });
}
