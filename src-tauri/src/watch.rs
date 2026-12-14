//! 目录实时监听：只监听当前浏览的目录（非递归），变化去抖交给前端。

use notify::{RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const FS_CHANGE_DEBOUNCE: Duration = Duration::from_millis(150);

#[derive(Clone, Serialize)]
pub struct FsChange {
    pub dir: String,
    pub paths: Vec<String>,
}

pub struct WatcherState {
    current: Mutex<Option<(PathBuf, notify::RecommendedWatcher)>>,
}

impl WatcherState {
    pub fn new() -> Self {
        Self {
            current: Mutex::new(None),
        }
    }
}

/// 150ms 合批：批量解压/复制时 notify 会瞬间产生上千条 event，
/// 后台线程去重合并后只向前端发一次，避免 IPC 和 React 状态更新被冲垮。
fn spawn_debounce_worker(app: AppHandle, watched_dir: String, rx: mpsc::Receiver<Vec<String>>) {
    std::thread::spawn(move || {
        let mut pending: HashSet<String> = HashSet::new();
        loop {
            let first = match rx.recv() {
                Ok(paths) => paths,
                Err(_) => break,
            };
            pending.extend(first);

            let deadline = Instant::now() + FS_CHANGE_DEBOUNCE;
            let mut disconnected = false;
            loop {
                let now = Instant::now();
                if now >= deadline {
                    break;
                }
                match rx.recv_timeout(deadline - now) {
                    Ok(paths) => pending.extend(paths),
                    Err(mpsc::RecvTimeoutError::Timeout) => break,
                    Err(mpsc::RecvTimeoutError::Disconnected) => {
                        disconnected = true;
                        break;
                    }
                }
            }

            if !pending.is_empty() {
                let mut paths: Vec<String> = pending.drain().collect();
                paths.sort();
                let _ = app.emit(
                    "folio-fs-change",
                    FsChange {
                        dir: watched_dir.clone(),
                        paths,
                    },
                );
            }
            if disconnected {
                break;
            }
        }
    });
}

/// 切换监听目标；传 None 表示停止监听。旧的 watcher 被 drop 时会自动停止。
pub fn set_watched(
    app: &AppHandle,
    state: &WatcherState,
    path: Option<String>,
) -> Result<(), String> {
    let mut guard = state
        .current
        .lock()
        .map_err(|_| "监听状态锁失败".to_string())?;
    *guard = None;

    let Some(dir) = path else {
        return Ok(());
    };
    let dir_path = PathBuf::from(&dir);
    if !dir_path.is_dir() {
        return Ok(());
    }

    let (change_tx, change_rx) = mpsc::channel::<Vec<String>>();
    spawn_debounce_worker(app.clone(), dir.clone(), change_rx);

    let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        let Ok(event) = result else { return };
        // 只转发「内容变化」，访问时间之类的噪音直接丢掉
        if matches!(event.kind, notify::EventKind::Access(_)) {
            return;
        }
        let paths: Vec<String> = event
            .paths
            .iter()
            .filter_map(|p| p.to_str().map(|s| s.to_string()))
            .collect();
        if !paths.is_empty() {
            let _ = change_tx.send(paths);
        }
    })
    .map_err(|e| format!("创建目录监听失败: {}", e))?;

    watcher
        .watch(&dir_path, RecursiveMode::NonRecursive)
        .map_err(|e| format!("监听目录失败: {}", e))?;

    *guard = Some((dir_path, watcher));
    Ok(())
}
