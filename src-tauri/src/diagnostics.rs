//! 崩溃兜底与本地诊断：panic 写入 `logs/crash.log`，并提供版本/目录信息给设置页。

use serde::Serialize;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Runtime;
use tauri::{AppHandle, Manager};

const CRASH_LOG: &str = "crash.log";
const CRASH_LOG_OLD: &str = "crash.log.old";
const MAX_CRASH_LOG_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
pub struct AppDiagnostics {
    pub name: String,
    pub version: String,
    pub identifier: String,
    pub exe_dir: String,
    pub cache_root: String,
    pub logs_dir: String,
    pub config_dir: String,
    pub has_crash_log: bool,
    pub has_settings_mirror: bool,
}

fn utc_timestamp() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    format!(
        "{:04}-{:02}-{:02} {:02}:{:02}:{:02} UTC",
        year,
        month,
        day,
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60
    )
}

/// Howard Hinnant 的 civil_from_days：把 Unix 天数换算成年月日，避免额外依赖。
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m as u32, d as u32)
}

/// 追加一行诊断；超过 2 MB 先轮转到 `crash.log.old`，避免无限增长。
pub fn append_crash_log(logs_dir: &Path, text: &str) {
    let _ = fs::create_dir_all(logs_dir);
    let path = logs_dir.join(CRASH_LOG);
    let oversized = fs::metadata(&path)
        .map(|m| m.len() > MAX_CRASH_LOG_BYTES)
        .unwrap_or(false);
    if oversized {
        let _ = fs::rename(&path, logs_dir.join(CRASH_LOG_OLD));
    }
    // 日志目录也不可写时保持静默：诊断绝不能反过来导致崩溃。
    let _ = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .and_then(|mut file| writeln!(file, "[{}] {}", utc_timestamp(), text.trim_end()));
}

/// 安装全局 panic hook；位置、线程与消息同时写入本地崩溃日志并保留原有控制台输出。
pub fn install_panic_hook(logs_dir: PathBuf) {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let thread = std::thread::current();
        let thread_name = thread.name().unwrap_or("unnamed");
        let location = info
            .location()
            .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
            .unwrap_or_else(|| "unknown".to_string());
        let payload = info
            .payload()
            .downcast_ref::<&str>()
            .map(|s| (*s).to_string())
            .or_else(|| info.payload().downcast_ref::<String>().cloned())
            .unwrap_or_else(|| "未知 panic 消息".to_string());
        append_crash_log(
            &logs_dir,
            &format!(
                "thread '{}' panicked at {}: {}",
                thread_name, location, payload
            ),
        );
        previous(info);
    }));
}

#[tauri::command]
pub fn get_app_diagnostics<R: Runtime>(app: AppHandle<R>) -> AppDiagnostics {
    let config_dir = app
        .path()
        .app_config_dir()
        .unwrap_or_else(|_| std::env::temp_dir());
    let logs_dir = crate::app_paths::logs_dir(&app);
    let mirror_path = crate::app_paths::settings_mirror_path(&app);
    AppDiagnostics {
        name: app.package_info().name.clone(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        identifier: app.config().identifier.clone(),
        exe_dir: crate::app_paths::exe_dir_string(),
        cache_root: crate::app_paths::cache_root(&app)
            .to_string_lossy()
            .to_string(),
        logs_dir: logs_dir.to_string_lossy().to_string(),
        config_dir: config_dir.to_string_lossy().to_string(),
        has_crash_log: logs_dir.join(CRASH_LOG).exists(),
        has_settings_mirror: mirror_path.is_file(),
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
        let dir = std::env::temp_dir().join(format!("folio_diag_{}_{}", tag, nanos));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn crash_log_appends_timestamp_and_message() {
        let dir = temp_dir("append");
        append_crash_log(&dir, "第一次诊断");
        append_crash_log(&dir, "第二次诊断");
        let text = fs::read_to_string(dir.join(CRASH_LOG)).unwrap();
        assert!(text.contains("UTC"));
        assert!(text.contains("第一次诊断"));
        assert!(text.contains("第二次诊断"));
        assert_eq!(text.lines().count(), 2);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn crash_log_rotates_when_over_two_megabytes() {
        let dir = temp_dir("rotate");
        let big = "x".repeat(MAX_CRASH_LOG_BYTES as usize + 32);
        append_crash_log(&dir, &big);
        append_crash_log(&dir, "轮转后的新日志");

        let old = fs::read_to_string(dir.join(CRASH_LOG_OLD)).unwrap();
        let current = fs::read_to_string(dir.join(CRASH_LOG)).unwrap();
        assert!(old.len() as u64 > MAX_CRASH_LOG_BYTES);
        assert!(current.contains("轮转后的新日志"));
        assert!(current.len() < 1024);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn timestamp_is_iso_like_utc() {
        let stamp = utc_timestamp();
        assert_eq!(stamp.len(), "2026-12-07 12:34:56 UTC".len());
        assert!(stamp.ends_with("UTC"));
    }
}
