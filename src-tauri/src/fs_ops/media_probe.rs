use serde::Serialize;
use std::fs;
use std::path::Path;
// ---------------------------------------------------------------------------
// 媒体探测：只读文件头尾各 8 MB，找出容器与视频编码。
// WebView2 对 HEVC/H.265 需要系统里的「HEVC 视频扩展」，缺失时不会报错，
// 只会一直停在「有控件、没画面」——前端靠这个结果给出可解释的提示。
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
pub struct MediaProbe {
    pub container: String,
    pub codec: Option<String>,
    pub is_hevc: bool,
    pub has_audio: bool,
    pub duration_sec: Option<f64>,
    pub bitrate_kbps: Option<u32>,
    pub fps: Option<f64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub audio_codec: Option<String>,
}

#[derive(Default)]
struct Mp4Meta {
    duration_sec: Option<f64>,
    bitrate_kbps: Option<u32>,
    fps: Option<f64>,
    width: Option<u32>,
    height: Option<u32>,
}

fn read_be_u32(b: &[u8], off: usize) -> Option<u32> {
    let s = b.get(off..off + 4)?;
    Some(u32::from_be_bytes([s[0], s[1], s[2], s[3]]))
}

fn read_be_u64(b: &[u8], off: usize) -> Option<u64> {
    let s = b.get(off..off + 8)?;
    Some(u64::from_be_bytes([
        s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7],
    ]))
}

fn iter_mp4_boxes(buf: &[u8]) -> Vec<([u8; 4], &[u8])> {
    let mut out = Vec::new();
    let mut pos = 0usize;
    while pos + 8 <= buf.len() {
        let size32 = match read_be_u32(buf, pos) {
            Some(v) => v as u64,
            None => break,
        };
        let fourcc = match buf.get(pos + 4..pos + 8) {
            Some(s) => [s[0], s[1], s[2], s[3]],
            None => break,
        };
        let (hdr, total) = if size32 == 1 {
            let sz64 = match read_be_u64(buf, pos + 8) {
                Some(v) => v,
                None => break,
            };
            (16usize, sz64)
        } else if size32 == 0 {
            (8usize, (buf.len() - pos) as u64)
        } else {
            (8usize, size32)
        };
        if total < hdr as u64 {
            break;
        }
        let end = pos.saturating_add(total.min((buf.len() - pos) as u64) as usize);
        if end > pos + hdr {
            out.push((fourcc, &buf[pos + hdr..end]));
        }
        if pos + (total as usize) > buf.len() || total == 0 {
            break;
        }
        pos += total as usize;
    }
    out
}

fn find_moov_payload(bytes: &[u8]) -> Option<&[u8]> {
    for (tag, payload) in iter_mp4_boxes(bytes) {
        if &tag == b"moov" {
            return Some(payload);
        }
    }
    // 当文件 > 16MB 且 moov 在文件末尾 chunk 中时，头尾拼接缓冲区中部不是 box 边界，直接搜索 moov 特征
    for (idx, w) in bytes.windows(4).enumerate() {
        if w == b"moov" && idx >= 4 {
            if let Some(sz) = read_be_u32(bytes, idx - 4) {
                let sz = sz as usize;
                if sz >= 16 && idx - 4 + sz <= bytes.len() {
                    let payload = &bytes[idx + 4..idx - 4 + sz];
                    if iter_mp4_boxes(payload)
                        .iter()
                        .any(|(t, _)| t == b"mvhd" || t == b"trak")
                    {
                        return Some(payload);
                    }
                }
            }
        }
    }
    None
}

fn parse_mp4_meta(bytes: &[u8], file_len: u64) -> Mp4Meta {
    let mut meta = Mp4Meta::default();
    let moov = match find_moov_payload(bytes) {
        Some(m) => m,
        None => return meta,
    };

    for (tag, payload) in iter_mp4_boxes(moov) {
        if &tag == b"mvhd" && payload.len() >= 20 {
            let version = payload[0];
            let (timescale, duration) = if version == 1 && payload.len() >= 32 {
                (
                    read_be_u32(payload, 20).unwrap_or(0) as u64,
                    read_be_u64(payload, 24).unwrap_or(0),
                )
            } else if version == 0 && payload.len() >= 20 {
                (
                    read_be_u32(payload, 12).unwrap_or(0) as u64,
                    read_be_u32(payload, 16).unwrap_or(0) as u64,
                )
            } else {
                (0, 0)
            };
            if timescale > 0 && duration > 0 {
                let sec = duration as f64 / timescale as f64;
                if sec.is_finite() && sec > 0.05 {
                    meta.duration_sec = Some((sec * 100.0).round() / 100.0);
                    let kbps = ((file_len as f64 * 8.0) / sec / 1000.0).round();
                    if kbps.is_finite() && kbps > 0.0 {
                        meta.bitrate_kbps = Some(kbps as u32);
                    }
                }
            }
        } else if &tag == b"trak" {
            let mut is_video = false;
            let mut tk_w: Option<u32> = None;
            let mut tk_h: Option<u32> = None;
            let mut md_timescale: u64 = 0;
            let mut stts_samples: u64 = 0;
            let mut stts_delta: u64 = 0;

            for (ttag, tpay) in iter_mp4_boxes(payload) {
                if &ttag == b"tkhd" && tpay.len() >= 84 {
                    let version = tpay[0];
                    let w_off = if version == 1 { 88 } else { 76 };
                    if tpay.len() >= w_off + 8 {
                        let w = read_be_u32(tpay, w_off).unwrap_or(0) >> 16;
                        let h = read_be_u32(tpay, w_off + 4).unwrap_or(0) >> 16;
                        if w > 0 && h > 0 {
                            tk_w = Some(w);
                            tk_h = Some(h);
                        }
                    }
                } else if &ttag == b"mdia" {
                    for (mtag, mpay) in iter_mp4_boxes(tpay) {
                        if &mtag == b"hdlr" && mpay.len() >= 12 {
                            if mpay.get(8..12) == Some(b"vide") {
                                is_video = true;
                            }
                        } else if &mtag == b"mdhd" {
                            let version = mpay.first().copied().unwrap_or(0);
                            if version == 1 && mpay.len() >= 24 {
                                md_timescale = read_be_u32(mpay, 20).unwrap_or(0) as u64;
                            } else if version == 0 && mpay.len() >= 16 {
                                md_timescale = read_be_u32(mpay, 12).unwrap_or(0) as u64;
                            }
                        } else if &mtag == b"minf" {
                            for (mintag, minpay) in iter_mp4_boxes(mpay) {
                                if &mintag == b"stbl" {
                                    for (stag, spay) in iter_mp4_boxes(minpay) {
                                        if &stag == b"stts" && spay.len() >= 8 {
                                            let count = read_be_u32(spay, 4).unwrap_or(0) as usize;
                                            for i in 0..count.min(4096) {
                                                let off = 8 + i * 8;
                                                if off + 8 > spay.len() {
                                                    break;
                                                }
                                                let sc = read_be_u32(spay, off).unwrap_or(0) as u64;
                                                let sd =
                                                    read_be_u32(spay, off + 4).unwrap_or(0) as u64;
                                                stts_samples = stts_samples.saturating_add(sc);
                                                stts_delta = stts_delta
                                                    .saturating_add(sc.saturating_mul(sd));
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            if is_video {
                if meta.width.is_none() {
                    meta.width = tk_w;
                    meta.height = tk_h;
                }
                if meta.fps.is_none() && md_timescale > 0 && stts_samples > 0 && stts_delta > 0 {
                    let fps = (stts_samples as f64 * md_timescale as f64) / stts_delta as f64;
                    if fps.is_finite() && (1.0..=240.0).contains(&fps) {
                        meta.fps = Some((fps * 100.0).round() / 100.0);
                    }
                }
            }
        }
    }

    meta
}

fn bytes_contain(haystack: &[u8], needle: &[u8]) -> bool {
    if needle.is_empty() || haystack.len() < needle.len() {
        return false;
    }
    haystack.windows(needle.len()).any(|w| w == needle)
}

fn read_head_and_tail(path: &Path, chunk: u64) -> Result<Vec<u8>, String> {
    use std::io::{Read, Seek, SeekFrom};

    let mut file = fs::File::open(path).map_err(|e| format!("打开文件失败: {}", e))?;
    let len = file.metadata().map_err(|e| e.to_string())?.len();
    let mut out = Vec::new();

    let head_len = chunk.min(len);
    let mut head = vec![0u8; head_len as usize];
    file.read_exact(&mut head).map_err(|e| e.to_string())?;
    out.extend_from_slice(&head);

    if len > chunk {
        let tail_len = chunk.min(len - chunk);
        file.seek(SeekFrom::Start(len - tail_len))
            .map_err(|e| e.to_string())?;
        let mut tail = vec![0u8; tail_len as usize];
        file.read_exact(&mut tail).map_err(|e| e.to_string())?;
        out.extend_from_slice(&tail);
    }

    Ok(out)
}

#[tauri::command]
pub async fn probe_media(path: String) -> Result<MediaProbe, String> {
    tokio::task::spawn_blocking(move || probe_media_sync(path))
        .await
        .map_err(|e| format!("任务失败: {}", e))?
}

fn probe_media_sync(path: String) -> Result<MediaProbe, String> {
    let p = Path::new(&path);
    if !p.is_file() {
        return Err("文件不存在".to_string());
    }
    let bytes = read_head_and_tail(p, 8 * 1024 * 1024)?;

    let container = if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" {
        "mp4"
    } else if bytes.len() >= 4 && bytes[0..4] == [0x1A, 0x45, 0xDF, 0xA3] {
        "mkv"
    } else if bytes.len() >= 4 && &bytes[0..4] == b"RIFF" {
        "avi"
    } else {
        "unknown"
    }
    .to_string();

    // 采样条目 fourcc：moov 通常在文件尾，所以头尾都要扫
    let video_tags: [(&[u8], &str); 7] = [
        (b"hvc1", "hevc"),
        (b"hev1", "hevc"),
        (b"av01", "av1"),
        (b"avc1", "h264"),
        (b"avc3", "h264"),
        (b"vp09", "vp9"),
        (b"mp4v", "mpeg4"),
    ];
    let matroska_video: [(&[u8], &str); 4] = [
        (b"V_MPEGH/ISO/HEVC", "hevc"),
        (b"V_MPEG4/ISO/AVC", "h264"),
        (b"V_AV1", "av1"),
        (b"V_VP9", "vp9"),
    ];

    let mut codec: Option<&str> = None;
    for (tag, name) in video_tags {
        if bytes_contain(&bytes, tag) {
            codec = Some(name);
            break;
        }
    }
    if codec.is_none() {
        for (tag, name) in matroska_video {
            if bytes_contain(&bytes, tag) {
                codec = Some(name);
                break;
            }
        }
    }

    let audio_codec = [
        (b"mp4a".as_slice(), "AAC"),
        (b"A_AAC".as_slice(), "AAC"),
        (b"ac-3".as_slice(), "AC-3"),
        (b"A_AC3".as_slice(), "AC-3"),
        (b"ec-3".as_slice(), "E-AC-3"),
        (b"A_EAC3".as_slice(), "E-AC-3"),
        (b"Opus".as_slice(), "Opus"),
        (b"A_OPUS".as_slice(), "Opus"),
        (b"fLaC".as_slice(), "FLAC"),
        (b"A_FLAC".as_slice(), "FLAC"),
        (b".mp3".as_slice(), "MP3"),
        (b"A_MPEG/L3".as_slice(), "MP3"),
    ]
    .iter()
    .find(|(tag, _)| bytes_contain(&bytes, tag))
    .map(|(_, name)| (*name).to_string());

    let has_audio = audio_codec.is_some();
    let file_len = fs::metadata(p).map(|m| m.len()).unwrap_or(0);
    let mp4_meta = if container == "mp4" {
        parse_mp4_meta(&bytes, file_len)
    } else {
        Mp4Meta::default()
    };

    let codec = codec.map(|c| c.to_string());
    let is_hevc = codec.as_deref() == Some("hevc");

    Ok(MediaProbe {
        container,
        codec,
        is_hevc,
        has_audio,
        duration_sec: mp4_meta.duration_sec,
        bitrate_kbps: mp4_meta.bitrate_kbps,
        fps: mp4_meta.fps,
        width: mp4_meta.width,
        height: mp4_meta.height,
        audio_codec,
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
    fn test_probe_media_detects_hevc() {
        let root = make_temp_dir("probe");
        let mp4 = root.join("clip.mp4");

        // ftyp box + 伪造的 moov 片段（hvc1 采样条目 + mp4a 音轨）
        let mut bytes: Vec<u8> = Vec::new();
        bytes.extend_from_slice(&24u32.to_be_bytes());
        bytes.extend_from_slice(b"ftypisom");
        bytes.extend_from_slice(&[0u8; 12]);
        bytes.extend_from_slice(&100u32.to_be_bytes());
        bytes.extend_from_slice(b"moov");
        bytes.extend_from_slice(&[0u8; 40]);
        bytes.extend_from_slice(b"hvc1");
        bytes.extend_from_slice(&[0u8; 20]);
        bytes.extend_from_slice(b"mp4a");
        fs::write(&mp4, &bytes).unwrap();

        let probe = probe_media_sync(mp4.to_string_lossy().into()).unwrap();
        assert_eq!(probe.container, "mp4");
        assert_eq!(probe.codec.as_deref(), Some("hevc"));
        assert!(probe.is_hevc);
        assert!(probe.has_audio);

        let h264 = root.join("legacy.mp4");
        let mut bytes2: Vec<u8> = Vec::new();
        bytes2.extend_from_slice(&16u32.to_be_bytes());
        bytes2.extend_from_slice(b"ftypmp42");
        bytes2.extend_from_slice(&[0u8; 4]);
        bytes2.extend_from_slice(b"avc1");
        fs::write(&h264, &bytes2).unwrap();
        let probe2 = probe_media_sync(h264.to_string_lossy().into()).unwrap();
        assert_eq!(probe2.codec.as_deref(), Some("h264"));
        assert!(!probe2.is_hevc);

        let _ = fs::remove_dir_all(&root);
    }

    fn mp4_box(fourcc: &[u8; 4], payload: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(8 + payload.len());
        out.extend_from_slice(&((8 + payload.len()) as u32).to_be_bytes());
        out.extend_from_slice(fourcc);
        out.extend_from_slice(payload);
        out
    }

    #[test]
    fn test_parse_mp4_meta_extracts_duration_fps_resolution() {
        let mut mvhd = vec![0u8; 20];
        mvhd[12..16].copy_from_slice(&1000u32.to_be_bytes()); // timescale = 1000
        mvhd[16..20].copy_from_slice(&10000u32.to_be_bytes()); // duration = 10s

        let mut tkhd = vec![0u8; 84];
        tkhd[76..80].copy_from_slice(&(1920u32 << 16).to_be_bytes());
        tkhd[80..84].copy_from_slice(&(1080u32 << 16).to_be_bytes());

        let mut hdlr = vec![0u8; 16];
        hdlr[8..12].copy_from_slice(b"vide");

        let mut mdhd = vec![0u8; 20];
        mdhd[12..16].copy_from_slice(&60000u32.to_be_bytes());

        let mut stts = vec![0u8; 16];
        stts[4..8].copy_from_slice(&1u32.to_be_bytes());
        stts[8..12].copy_from_slice(&600u32.to_be_bytes()); // 600 samples
        stts[12..16].copy_from_slice(&1000u32.to_be_bytes()); // delta 1000 => 60fps

        let stbl = mp4_box(b"stbl", &mp4_box(b"stts", &stts));
        let minf = mp4_box(b"minf", &stbl);
        let mut mdia_p = Vec::new();
        mdia_p.extend_from_slice(&mp4_box(b"hdlr", &hdlr));
        mdia_p.extend_from_slice(&mp4_box(b"mdhd", &mdhd));
        mdia_p.extend_from_slice(&minf);
        let mdia = mp4_box(b"mdia", &mdia_p);

        let mut trak_p = Vec::new();
        trak_p.extend_from_slice(&mp4_box(b"tkhd", &tkhd));
        trak_p.extend_from_slice(&mdia);
        let trak = mp4_box(b"trak", &trak_p);

        let mut moov_p = Vec::new();
        moov_p.extend_from_slice(&mp4_box(b"mvhd", &mvhd));
        moov_p.extend_from_slice(&trak);
        let moov = mp4_box(b"moov", &moov_p);

        let mut file = mp4_box(b"ftyp", b"isom\0\0\x02\0isom");
        file.extend_from_slice(&moov);

        let meta = parse_mp4_meta(&file, 10_000_000);
        assert_eq!(meta.duration_sec, Some(10.0));
        assert_eq!(meta.bitrate_kbps, Some(8000));
        assert_eq!(meta.width, Some(1920));
        assert_eq!(meta.height, Some(1080));
        assert_eq!(meta.fps, Some(60.0));
    }
}
