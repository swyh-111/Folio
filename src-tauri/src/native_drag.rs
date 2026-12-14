use image::imageops::FilterType;
use image::{ImageDecoder, ImageReader};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

fn prepare_drag_preview_icon(cache_dir: &Path, first_path: &Path) -> Result<PathBuf, String> {
    let _ = fs::create_dir_all(cache_dir);
    let ext = first_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();

    let is_image = matches!(
        ext.as_str(),
        "jpg" | "jpeg" | "png" | "webp" | "gif" | "bmp" | "tiff" | "tif" | "ico"
    );

    if is_image {
        let preview_path = cache_dir.join("drag_preview.png");
        if let Ok(reader) = ImageReader::open(first_path) {
            if let Ok(guessed) = reader.with_guessed_format() {
                if let Ok(mut decoder) = guessed.into_decoder() {
                    let orient = decoder.orientation().ok();
                    if let Ok(mut img) = image::DynamicImage::from_decoder(decoder) {
                        if let Some(o) = orient {
                            img.apply_orientation(o);
                        }
                        let thumb = img.resize(96, 96, FilterType::Triangle);
                        if thumb.save_with_format(&preview_path, image::ImageFormat::Png).is_ok() {
                            return Ok(preview_path);
                        }
                    }
                }
            }
        }
    }

    let fallback_path = cache_dir.join("drag_default.png");
    if !fallback_path.exists() {
        let mut rgba = image::RgbaImage::new(48, 48);
        for (x, y, pixel) in rgba.enumerate_pixels_mut() {
            let border = x < 2 || y < 2 || x >= 46 || y >= 46;
            *pixel = if border {
                image::Rgba([37, 99, 235, 255])
            } else {
                image::Rgba([59, 130, 246, 220])
            };
        }
        let img = image::DynamicImage::ImageRgba8(rgba);
        img.save_with_format(&fallback_path, image::ImageFormat::Png)
            .map_err(|e| format!("生成拖拽图标失败: {}", e))?;
    }
    Ok(fallback_path)
}

#[tauri::command]
pub async fn start_native_drag(
    app: AppHandle,
    window: tauri::WebviewWindow,
    paths: Vec<String>,
    mode: String,
) -> Result<String, String> {
    let valid_paths: Vec<PathBuf> = paths
        .into_iter()
        .map(PathBuf::from)
        .filter(|p| p.exists())
        .collect();

    if valid_paths.is_empty() {
        return Err("没有可拖拽的有效文件".into());
    }

    let cache_dir = app
        .path()
        .app_cache_dir()
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("folio_drag_icons");

    let first = valid_paths[0].clone();
    let icon_path = tokio::task::spawn_blocking(move || prepare_drag_preview_icon(&cache_dir, &first))
        .await
        .map_err(|e| format!("准备拖拽图标失败: {}", e))??;

    let drag_mode = if mode == "move" {
        drag::DragMode::Move
    } else {
        drag::DragMode::Copy
    };

    let (tx, rx) = tokio::sync::oneshot::channel::<String>();
    let tx_cell = std::sync::Mutex::new(Some(tx));
    let win_clone = window.clone();

    let valid_paths_check = valid_paths.clone();

    window
        .run_on_main_thread(move || {
            let item = drag::DragItem::Files(valid_paths);
            let preview = drag::Image::File(icon_path);
            let options = drag::Options {
                mode: drag_mode,
                ..Default::default()
            };

            let res = drag::start_drag(
                &win_clone,
                item,
                preview,
                move |result, _cursor| {
                    let status = match result {
                        drag::DragResult::Dropped => {
                            if valid_paths_check.iter().any(|p| !p.exists()) {
                                "moved"
                            } else {
                                "copied"
                            }
                        }
                        drag::DragResult::Cancel => "cancelled",
                    };
                    if let Ok(mut guard) = tx_cell.lock() {
                        if let Some(sender) = guard.take() {
                            let _ = sender.send(status.to_string());
                        }
                    }
                },
                options,
            );

            if let Err(err) = res {
                // In case start_drag failed synchronously without invoking callback
                let _ = err;
            }
        })
        .map_err(|e| format!("主线程调度拖拽失败: {}", e))?;

    match rx.await {
        Ok(status) => Ok(status),
        Err(_) => Ok("cancelled".into()),
    }
}
