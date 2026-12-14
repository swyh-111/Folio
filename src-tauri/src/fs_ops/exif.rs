use serde::Serialize;
use std::fs;
use std::path::Path;

pub(crate) fn parse_jpeg_exif_orientation_bytes(buf: &[u8]) -> Option<u16> {
    if buf.len() < 4 || buf[0] != 0xFF || buf[1] != 0xD8 {
        return None;
    }

    let mut pos = 2usize;
    while pos + 4 <= buf.len() {
        if buf[pos] != 0xFF {
            pos += 1;
            continue;
        }
        while pos < buf.len() && buf[pos] == 0xFF {
            pos += 1;
        }
        if pos >= buf.len() {
            break;
        }
        let marker = buf[pos];
        pos += 1;

        if marker == 0xD9 || marker == 0xDA {
            break; // EOI or SOS
        }
        if marker == 0x00 || (0xD0..=0xD8).contains(&marker) {
            continue;
        }
        if pos + 2 > buf.len() {
            break;
        }
        let seg_len = u16::from_be_bytes([buf[pos], buf[pos + 1]]) as usize;
        if seg_len < 2 || pos + seg_len > buf.len() {
            break;
        }
        let payload = &buf[pos + 2..pos + seg_len];
        if marker == 0xE1 && payload.len() >= 14 && &payload[..6] == b"Exif\0\0" {
            let tiff = &payload[6..];
            let le = match &tiff[..2] {
                b"II" => true,
                b"MM" => false,
                _ => return None,
            };
            let read_u16 = |b: &[u8]| -> u16 {
                if le {
                    u16::from_le_bytes([b[0], b[1]])
                } else {
                    u16::from_be_bytes([b[0], b[1]])
                }
            };
            let read_u32 = |b: &[u8]| -> u32 {
                if le {
                    u32::from_le_bytes([b[0], b[1], b[2], b[3]])
                } else {
                    u32::from_be_bytes([b[0], b[1], b[2], b[3]])
                }
            };
            if read_u16(&tiff[2..4]) != 42 {
                return None;
            }
            let ifd0_offset = read_u32(&tiff[4..8]) as usize;
            if ifd0_offset + 2 > tiff.len() {
                return None;
            }
            let count = read_u16(&tiff[ifd0_offset..ifd0_offset + 2]) as usize;
            let entries_start = ifd0_offset + 2;
            for idx in 0..count {
                let entry_off = entries_start + idx * 12;
                if entry_off + 12 > tiff.len() {
                    break;
                }
                let tag = read_u16(&tiff[entry_off..entry_off + 2]);
                if tag == 0x0112 {
                    return Some(read_u16(&tiff[entry_off + 8..entry_off + 10]));
                }
            }
            return None;
        }
        pos += seg_len;
    }
    None
}

pub(crate) fn read_jpeg_exif_orientation(path: &Path) -> Option<u16> {
    use std::io::Read;
    let file = fs::File::open(path).ok()?;
    let mut buf = Vec::with_capacity(16_384);
    file.take(65_536).read_to_end(&mut buf).ok()?;
    parse_jpeg_exif_orientation_bytes(&buf)
}

// ---------------------------------------------------------------------------
// 图片元信息：给灯箱信息面板用（尺寸、格式、色度采样、EXIF 方向）
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
pub struct ImageInfo {
    pub width: u32,
    pub height: u32,
    pub format: String,
    pub color_model: Option<String>,
    pub orientation: u16,
    pub orientation_label: String,
    pub camera_make: Option<String>,
    pub camera_model: Option<String>,
    pub lens_model: Option<String>,
    pub software: Option<String>,
    pub date_taken: Option<String>,
    pub exposure_time: Option<String>,
    pub f_number: Option<String>,
    pub iso: Option<u32>,
    pub focal_length: Option<String>,
    pub gps_coords: Option<String>,
}

#[derive(Default)]
struct ExifMeta {
    camera_make: Option<String>,
    camera_model: Option<String>,
    lens_model: Option<String>,
    software: Option<String>,
    date_taken: Option<String>,
    exposure_time: Option<String>,
    f_number: Option<String>,
    iso: Option<u32>,
    focal_length: Option<String>,
    gps_coords: Option<String>,
}

fn exif_u16(b: &[u8], off: usize, le: bool) -> Option<u16> {
    let s = b.get(off..off + 2)?;
    Some(if le {
        u16::from_le_bytes([s[0], s[1]])
    } else {
        u16::from_be_bytes([s[0], s[1]])
    })
}

fn exif_u32(b: &[u8], off: usize, le: bool) -> Option<u32> {
    let s = b.get(off..off + 4)?;
    Some(if le {
        u32::from_le_bytes([s[0], s[1], s[2], s[3]])
    } else {
        u32::from_be_bytes([s[0], s[1], s[2], s[3]])
    })
}

fn exif_rational(tiff: &[u8], val_off: usize, le: bool) -> Option<(u32, u32)> {
    let num = exif_u32(tiff, val_off, le)?;
    let den = exif_u32(tiff, val_off + 4, le)?;
    if den == 0 {
        return None;
    }
    Some((num, den))
}

fn exif_ascii(tiff: &[u8], entry_off: usize, count: usize, le: bool) -> Option<String> {
    if count == 0 || count > 256 {
        return None;
    }
    let start = if count <= 4 {
        entry_off + 8
    } else {
        exif_u32(tiff, entry_off + 8, le)? as usize
    };
    let slice = tiff.get(start..start + count)?;
    let trimmed = slice.split(|&c| c == 0).next().unwrap_or(slice);
    let s = String::from_utf8_lossy(trimmed).trim().to_string();
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

fn parse_jpeg_exif_meta(bytes: &[u8]) -> ExifMeta {
    let mut meta = ExifMeta::default();
    if bytes.len() < 12 || bytes[0] != 0xFF || bytes[1] != 0xD8 {
        return meta;
    }

    // 查找 APP1 (0xFFE1) 且以 "Exif\0\0" 开头
    let mut pos = 2usize;
    let mut tiff: Option<&[u8]> = None;
    while pos + 4 <= bytes.len() {
        if bytes[pos] != 0xFF {
            pos += 1;
            continue;
        }
        let marker = bytes[pos + 1];
        if marker == 0xD9 || marker == 0xDA {
            break;
        }
        if marker == 0xD8 || marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
            pos += 2;
            continue;
        }
        let seg_len = match bytes.get(pos + 2..pos + 4) {
            Some(s) => u16::from_be_bytes([s[0], s[1]]) as usize,
            None => break,
        };
        if seg_len < 2 || pos + 2 + seg_len > bytes.len() {
            break;
        }
        if marker == 0xE1 && bytes.get(pos + 4..pos + 10) == Some(b"Exif\0\0") {
            tiff = Some(&bytes[pos + 10..pos + 2 + seg_len]);
            break;
        }
        pos += 2 + seg_len;
    }

    let tiff = match tiff {
        Some(t) if t.len() >= 8 => t,
        _ => return meta,
    };
    let le = match tiff.get(0..2) {
        Some(b"II") => true,
        Some(b"MM") => false,
        _ => return meta,
    };
    if exif_u16(tiff, 2, le) != Some(42) {
        return meta;
    }
    let ifd0_off = match exif_u32(tiff, 4, le) {
        Some(v) => v as usize,
        None => return meta,
    };

    let mut exif_ifd_off: Option<usize> = None;
    let mut gps_ifd_off: Option<usize> = None;

    if let Some(n0) = exif_u16(tiff, ifd0_off, le) {
        for i in 0..(n0 as usize).min(128) {
            let eoff = ifd0_off + 2 + i * 12;
            if eoff + 12 > tiff.len() {
                break;
            }
            let tag = exif_u16(tiff, eoff, le).unwrap_or(0);
            let ty = exif_u16(tiff, eoff + 2, le).unwrap_or(0);
            let cnt = exif_u32(tiff, eoff + 4, le).unwrap_or(0) as usize;
            match tag {
                0x010F if ty == 2 => meta.camera_make = exif_ascii(tiff, eoff, cnt, le),
                0x0110 if ty == 2 => meta.camera_model = exif_ascii(tiff, eoff, cnt, le),
                0x0131 if ty == 2 => meta.software = exif_ascii(tiff, eoff, cnt, le),
                0x0132 if ty == 2 && meta.date_taken.is_none() => {
                    meta.date_taken = exif_ascii(tiff, eoff, cnt, le);
                }
                0x8769 => exif_ifd_off = exif_u32(tiff, eoff + 8, le).map(|v| v as usize),
                0x8825 => gps_ifd_off = exif_u32(tiff, eoff + 8, le).map(|v| v as usize),
                _ => {}
            }
        }
    }

    if let Some(eifd) = exif_ifd_off {
        if let Some(ne) = exif_u16(tiff, eifd, le) {
            for i in 0..(ne as usize).min(128) {
                let eoff = eifd + 2 + i * 12;
                if eoff + 12 > tiff.len() {
                    break;
                }
                let tag = exif_u16(tiff, eoff, le).unwrap_or(0);
                let ty = exif_u16(tiff, eoff + 2, le).unwrap_or(0);
                let cnt = exif_u32(tiff, eoff + 4, le).unwrap_or(0) as usize;
                match tag {
                    0x9003 if ty == 2 => meta.date_taken = exif_ascii(tiff, eoff, cnt, le),
                    0xA434 if ty == 2 => meta.lens_model = exif_ascii(tiff, eoff, cnt, le),
                    0x829A if ty == 5 => {
                        if let Some(voff) = exif_u32(tiff, eoff + 8, le).map(|v| v as usize) {
                            if let Some((num, den)) = exif_rational(tiff, voff, le) {
                                if num > 0 && num < den {
                                    let inv = (den as f64 / num as f64).round() as u32;
                                    meta.exposure_time = Some(format!("1/{} s", inv.max(1)));
                                } else {
                                    let sec = (num as f64 / den as f64 * 10.0).round() / 10.0;
                                    meta.exposure_time = Some(format!("{} s", sec));
                                }
                            }
                        }
                    }
                    0x829D if ty == 5 => {
                        if let Some(voff) = exif_u32(tiff, eoff + 8, le).map(|v| v as usize) {
                            if let Some((num, den)) = exif_rational(tiff, voff, le) {
                                let f = (num as f64 / den as f64 * 10.0).round() / 10.0;
                                meta.f_number = Some(format!("f/{}", f));
                            }
                        }
                    }
                    0x8827 if ty == 3 => {
                        meta.iso = exif_u16(tiff, eoff + 8, le).map(|v| v as u32);
                    }
                    0x920A if ty == 5 => {
                        if let Some(voff) = exif_u32(tiff, eoff + 8, le).map(|v| v as usize) {
                            if let Some((num, den)) = exif_rational(tiff, voff, le) {
                                let mm = (num as f64 / den as f64 * 10.0).round() / 10.0;
                                meta.focal_length = Some(format!("{} mm", mm));
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
    }

    if let Some(gifd) = gps_ifd_off {
        let mut lat_ref: Option<String> = None;
        let mut lon_ref: Option<String> = None;
        let mut lat_deg: Option<f64> = None;
        let mut lon_deg: Option<f64> = None;

        if let Some(ng) = exif_u16(tiff, gifd, le) {
            for i in 0..(ng as usize).min(64) {
                let eoff = gifd + 2 + i * 12;
                if eoff + 12 > tiff.len() {
                    break;
                }
                let tag = exif_u16(tiff, eoff, le).unwrap_or(0);
                let ty = exif_u16(tiff, eoff + 2, le).unwrap_or(0);
                let cnt = exif_u32(tiff, eoff + 4, le).unwrap_or(0) as usize;
                match tag {
                    0x0001 if ty == 2 => lat_ref = exif_ascii(tiff, eoff, cnt, le),
                    0x0003 if ty == 2 => lon_ref = exif_ascii(tiff, eoff, cnt, le),
                    0x0002 | 0x0004 if ty == 5 && cnt >= 3 => {
                        if let Some(voff) = exif_u32(tiff, eoff + 8, le).map(|v| v as usize) {
                            if let (Some((d0, d1)), Some((m0, m1)), Some((s0, s1))) = (
                                exif_rational(tiff, voff, le),
                                exif_rational(tiff, voff + 8, le),
                                exif_rational(tiff, voff + 16, le),
                            ) {
                                let deg = (d0 as f64 / d1 as f64)
                                    + (m0 as f64 / m1 as f64) / 60.0
                                    + (s0 as f64 / s1 as f64) / 3600.0;
                                if deg.is_finite() {
                                    if tag == 0x0002 {
                                        lat_deg = Some(deg);
                                    } else {
                                        lon_deg = Some(deg);
                                    }
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
        if let (Some(la), Some(lo)) = (lat_deg, lon_deg) {
            let lr = lat_ref.unwrap_or_else(|| "N".into());
            let lor = lon_ref.unwrap_or_else(|| "E".into());
            meta.gps_coords = Some(format!("{:.4}° {}, {:.4}° {}", la, lr, lo, lor));
        }
    }

    meta
}

fn orientation_label(orientation: u16) -> &'static str {
    match orientation {
        2 => "Mirror horizontal",
        3 => "Rotate 180",
        4 => "Mirror vertical",
        5 => "Mirror horizontal + rotate 270 CW",
        6 => "Rotate 90 CW",
        7 => "Mirror horizontal + rotate 90 CW",
        8 => "Rotate 270 CW",
        _ => "Normal",
    }
}

fn sniff_format(ext: &str) -> &'static str {
    match ext {
        "jpg" | "jpeg" | "jfif" => "jpeg",
        "png" => "png",
        "webp" => "webp",
        "gif" => "gif",
        "bmp" => "bmp",
        "tif" | "tiff" => "tiff",
        "avif" => "avif",
        "heic" => "heic",
        "heif" => "heif",
        "dng" => "dng",
        "cr2" | "cr3" => "canon-raw",
        "nef" => "nikon-raw",
        "arw" => "sony-raw",
        "orf" => "olympus-raw",
        "rw2" => "panasonic-raw",
        "raf" => "fuji-raw",
        "pef" => "pentax-raw",
        "srw" => "samsung-raw",
        "ico" => "ico",
        "svg" => "svg",
        _ => "unknown",
    }
}

/// 解析 JPEG SOF：返回 (宽, 高, 分量数, 各分量的 h/v 采样因子)
fn jpeg_layout(bytes: &[u8]) -> Option<(u32, u32, usize, Vec<(u8, u8)>)> {
    if bytes.len() < 4 || bytes[0] != 0xFF || bytes[1] != 0xD8 {
        return None;
    }
    let mut pos = 2usize;
    while pos + 4 <= bytes.len() {
        if bytes[pos] != 0xFF {
            pos += 1;
            continue;
        }
        let marker = bytes[pos + 1];
        if marker == 0xD8 || marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
            pos += 2;
            continue;
        }
        if marker == 0xD9 || marker == 0xDA {
            break;
        }
        let len = u16::from_be_bytes([bytes[pos + 2], bytes[pos + 3]]) as usize;
        if len < 2 || pos + 2 + len > bytes.len() {
            break;
        }
        let is_sof =
            (0xC0..=0xCF).contains(&marker) && marker != 0xC4 && marker != 0xC8 && marker != 0xCC;
        if is_sof {
            let seg = &bytes[pos + 4..pos + 2 + len];
            if seg.len() < 6 {
                return None;
            }
            let height = u16::from_be_bytes([seg[1], seg[2]]) as u32;
            let width = u16::from_be_bytes([seg[3], seg[4]]) as u32;
            let comps = seg[5] as usize;
            let mut sampling = Vec::with_capacity(comps);
            for i in 0..comps {
                let base = 6 + i * 3;
                if base + 1 >= seg.len() {
                    break;
                }
                let s = seg[base + 1];
                sampling.push((s >> 4, s & 0x0F));
            }
            return Some((width, height, comps, sampling));
        }
        pos += 2 + len;
    }
    None
}

fn color_model_from_sampling(comps: usize, sampling: &[(u8, u8)]) -> Option<String> {
    if comps == 1 {
        return Some("Gray".to_string());
    }
    if comps == 3 {
        let (h, v) = sampling.first().copied().unwrap_or((1, 1));
        return Some(match (h, v) {
            (2, 2) => "YUV420".to_string(),
            (2, 1) => "YUV422".to_string(),
            (1, 1) => "YUV444".to_string(),
            (1, 2) => "YUV440".to_string(),
            (4, 1) => "YUV411".to_string(),
            _ => format!("YUV{}{}", v, h),
        });
    }
    if comps == 4 {
        return Some("CMYK".to_string());
    }
    None
}

fn png_color_model(bytes: &[u8]) -> Option<String> {
    // PNG: 8 字节签名 + 4 字节长度 + "IHDR" + w(4) + h(4) + bitdepth(1) + colortype(1)
    if bytes.len() < 26 || &bytes[12..16] != b"IHDR" {
        return None;
    }
    let bit_depth = bytes[24];
    let color_type = bytes[25];
    Some(match color_type {
        0 => format!("Gray{}", bit_depth),
        2 => format!("RGB{}", bit_depth),
        3 => format!("Indexed{}", bit_depth),
        4 => format!("GrayAlpha{}", bit_depth),
        6 => format!("RGBA{}", bit_depth),
        _ => format!("type{}", color_type),
    })
}

#[tauri::command]
pub async fn probe_image_info(path: String) -> Result<ImageInfo, String> {
    tokio::task::spawn_blocking(move || probe_image_info_sync(path))
        .await
        .map_err(|e| format!("任务失败: {}", e))?
}

fn probe_image_info_sync(path: String) -> Result<ImageInfo, String> {
    use std::io::Read;

    let ext_p = super::to_extended_path(Path::new(&path));
    let p = ext_p.as_path();
    if !p.is_file() {
        return Err("文件不存在".to_string());
    }
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let format = sniff_format(&ext).to_string();

    if super::skip_cloud_placeholders_enabled() && super::is_cloud_placeholder_path(p) {
        return Ok(ImageInfo {
            width: 0,
            height: 0,
            format,
            color_model: Some("云端仅联机文件".to_string()),
            orientation: 1,
            orientation_label: orientation_label(1).to_string(),
            camera_make: None,
            camera_model: None,
            lens_model: None,
            software: None,
            date_taken: None,
            exposure_time: None,
            f_number: None,
            iso: None,
            focal_length: None,
            gps_coords: None,
        });
    }

    let mut buf = vec![0u8; 1_048_576];
    let read = {
        let mut file = fs::File::open(p).map_err(|e| format!("打开文件失败: {}", e))?;
        file.read(&mut buf)
            .map_err(|e| format!("读取文件失败: {}", e))?
    };
    let bytes = &buf[..read];

    let mut width = 0u32;
    let mut height = 0u32;
    let mut color_model = None;

    if format == "jpeg" {
        if let Some((w, h, comps, sampling)) = jpeg_layout(bytes) {
            width = w;
            height = h;
            color_model = color_model_from_sampling(comps, &sampling);
        }
    } else {
        if let Ok(size) = imagesize::blob_size(bytes) {
            width = size.width as u32;
            height = size.height as u32;
        }
        if format == "png" {
            color_model = png_color_model(bytes);
        }
    }

    if width == 0 || height == 0 {
        if let Ok(size) = imagesize::size(p) {
            width = size.width as u32;
            height = size.height as u32;
        }
    }

    if (width == 0 || height == 0) && !super::is_shell_fallback_image_ext(&ext) {
        return Err("无法读取图片尺寸".to_string());
    }

    let orientation = if format == "jpeg" {
        read_jpeg_exif_orientation(p).unwrap_or(1)
    } else {
        1
    };
    let exif_meta = if format == "jpeg" {
        parse_jpeg_exif_meta(bytes)
    } else {
        ExifMeta::default()
    };

    Ok(ImageInfo {
        width,
        height,
        format,
        color_model,
        orientation,
        orientation_label: orientation_label(orientation).to_string(),
        camera_make: exif_meta.camera_make,
        camera_model: exif_meta.camera_model,
        lens_model: exif_meta.lens_model,
        software: exif_meta.software,
        date_taken: exif_meta.date_taken,
        exposure_time: exif_meta.exposure_time,
        f_number: exif_meta.f_number,
        iso: exif_meta.iso,
        focal_length: exif_meta.focal_length,
        gps_coords: exif_meta.gps_coords,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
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
    fn test_probe_image_info_parses_jpeg_layout() {
        let root = make_temp_dir("imginfo");
        let jpg = root.join("sample.jpg");

        let mut bytes: Vec<u8> = vec![0xFF, 0xD8];
        // APP0 JFIF（长度 16，payload 14 字节）
        bytes.extend_from_slice(&[0xFF, 0xE0, 0x00, 0x10]);
        bytes.extend_from_slice(b"JFIF\0");
        bytes.extend_from_slice(&[0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);
        // SOF0：400x200，3 分量，Y 采样 2x2 → YUV420
        bytes.extend_from_slice(&[0xFF, 0xC0, 0x00, 0x11, 0x08]);
        bytes.extend_from_slice(&200u16.to_be_bytes());
        bytes.extend_from_slice(&400u16.to_be_bytes());
        bytes.extend_from_slice(&[0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01]);
        bytes.extend_from_slice(&[0xFF, 0xD9]);
        fs::write(&jpg, &bytes).unwrap();

        let info = probe_image_info_sync(jpg.to_string_lossy().into()).unwrap();
        assert_eq!(info.width, 400);
        assert_eq!(info.height, 200);
        assert_eq!(info.format, "jpeg");
        assert_eq!(info.color_model.as_deref(), Some("YUV420"));
        assert_eq!(info.orientation_label, "Normal");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_parse_jpeg_exif_meta_extracts_camera_and_iso() {
        // 构造极简小端 TIFF (IFD0 -> Make, Model, ExifIFD -> ISO 400)
        let mut tiff = Vec::new();
        tiff.extend_from_slice(b"II");
        tiff.extend_from_slice(&42u16.to_le_bytes());
        tiff.extend_from_slice(&8u32.to_le_bytes()); // IFD0 offset = 8

        let ifd0_count = 3u16;
        let ifd0_size = 2 + 3 * 12 + 4;
        let make_off = (8 + ifd0_size) as u32; // "Sony\0" (5 bytes)
        let model_off = make_off + 6; // "A7M4\0" (5 bytes)
        let exif_ifd_off = model_off + 6;

        tiff.extend_from_slice(&ifd0_count.to_le_bytes());
        // 0x010F Make
        tiff.extend_from_slice(&0x010Fu16.to_le_bytes());
        tiff.extend_from_slice(&2u16.to_le_bytes());
        tiff.extend_from_slice(&5u32.to_le_bytes());
        tiff.extend_from_slice(&make_off.to_le_bytes());
        // 0x0110 Model
        tiff.extend_from_slice(&0x0110u16.to_le_bytes());
        tiff.extend_from_slice(&2u16.to_le_bytes());
        tiff.extend_from_slice(&5u32.to_le_bytes());
        tiff.extend_from_slice(&model_off.to_le_bytes());
        // 0x8769 ExifIFD
        tiff.extend_from_slice(&0x8769u16.to_le_bytes());
        tiff.extend_from_slice(&4u16.to_le_bytes());
        tiff.extend_from_slice(&1u32.to_le_bytes());
        tiff.extend_from_slice(&exif_ifd_off.to_le_bytes());
        tiff.extend_from_slice(&0u32.to_le_bytes()); // next IFD

        tiff.extend_from_slice(b"Sony\0\0");
        tiff.extend_from_slice(b"A7M4\0\0");

        // ExifIFD: 1 entry (ISO 400)
        tiff.extend_from_slice(&1u16.to_le_bytes());
        tiff.extend_from_slice(&0x8827u16.to_le_bytes());
        tiff.extend_from_slice(&3u16.to_le_bytes());
        tiff.extend_from_slice(&1u32.to_le_bytes());
        tiff.extend_from_slice(&400u32.to_le_bytes());
        tiff.extend_from_slice(&0u32.to_le_bytes());

        let mut jpg = vec![0xFF, 0xD8, 0xFF, 0xE1];
        let seg_len = (2 + 6 + tiff.len()) as u16;
        jpg.extend_from_slice(&seg_len.to_be_bytes());
        jpg.extend_from_slice(b"Exif\0\0");
        jpg.extend_from_slice(&tiff);
        jpg.extend_from_slice(&[0xFF, 0xD9]);

        let meta = parse_jpeg_exif_meta(&jpg);
        assert_eq!(meta.camera_make.as_deref(), Some("Sony"));
        assert_eq!(meta.camera_model.as_deref(), Some("A7M4"));
        assert_eq!(meta.iso, Some(400));
    }
}
