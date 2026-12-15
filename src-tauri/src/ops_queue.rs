//! 文件操作队列：复制 / 移动 / 删除串行执行，逐项汇报进度，可取消。
//!
//! 单个文件仍然复用 fs_ops 里已有的同步实现（冲突策略、递归复制、回收站），
//! 队列只负责「切分、上报、取消」这三件事，避免动到久经考验的文件逻辑。

use crate::fs_ops::{
    copy_items_sync_with_progress, delete_items_sync, move_items_sync_with_progress, OpItemResult,
    TransferControl,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpRequest {
    pub kind: String, // "copy" | "move" | "delete"
    pub sources: Vec<String>,
    #[serde(default)]
    pub dest_dir: Option<String>,
    #[serde(default)]
    pub conflict_mode: Option<String>,
    #[serde(default)]
    pub permanent: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct JobResult {
    pub succeeded: Vec<OpItemResult>,
    pub failed: Vec<OpItemResult>,
}

#[derive(Debug, Clone, Serialize)]
pub struct JobProgress {
    pub id: u64,
    pub kind: String,
    pub state: String, // running | done | cancelled
    pub processed: usize,
    pub total: usize,
    pub current: String,
    pub succeeded: usize,
    pub failed: usize,
    pub cancelled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<JobResult>,
    /// 已传输字节数（整个任务累计）
    pub bytes_transferred: u64,
    /// 任务开始前预估的总字节数（删除任务为 0）
    pub total_bytes: u64,
    /// 平滑后的瞬时传输速度（字节/秒），结束后为 0
    pub speed_bps: u64,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ByteProgress {
    pub bytes_transferred: u64,
    pub total_bytes: u64,
    pub speed_bps: u64,
}

/// 任务级的字节进度与速度状态。速度用 EMA 平滑，避免逐块回调导致数值剧烈跳动。
#[derive(Debug)]
struct ByteStats {
    progress: ByteProgress,
    /// 当前源条目已经通过 on_bytes 汇报的字节数
    item_bytes_reported: u64,
    ema_bps: f64,
    last_speed_at: Instant,
    last_speed_bytes: u64,
}

impl ByteStats {
    fn new(now: Instant) -> Self {
        ByteStats {
            progress: ByteProgress::default(),
            item_bytes_reported: 0,
            ema_bps: 0.0,
            last_speed_at: now,
            last_speed_bytes: 0,
        }
    }

    fn add_bytes(&mut self, delta: u64) {
        self.progress.bytes_transferred += delta;
        self.item_bytes_reported += delta;
    }

    fn update_speed(&mut self, now: Instant) {
        let delta_secs = now.duration_since(self.last_speed_at).as_secs_f64();
        if delta_secs <= 0.0 {
            return;
        }
        let transferred = self.progress.bytes_transferred;
        let inst = transferred.saturating_sub(self.last_speed_bytes) as f64 / delta_secs;
        self.ema_bps = if self.ema_bps == 0.0 {
            inst
        } else {
            self.ema_bps * 0.65 + inst * 0.35
        };
        self.progress.speed_bps = self.ema_bps.round().max(0.0) as u64;
        self.last_speed_at = now;
        self.last_speed_bytes = transferred;
    }
}

fn is_reparse_metadata(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }
    #[cfg(not(windows))]
    {
        meta.file_type().is_symlink()
    }
}

/// 递归统计目录内普通文件的总字节数，跳过目录联接 / 符号链接；
/// 超过时间预算即停止（结果偏小，任务执行中会按实际传输量修正）。
fn measure_dir_bytes(dir: &Path, deadline: Instant) -> u64 {
    let mut total = 0u64;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(cur) = stack.pop() {
        if Instant::now() >= deadline {
            break;
        }
        let Ok(rd) = fs::read_dir(&cur) else {
            continue;
        };
        for entry in rd.flatten() {
            let Ok(meta) = fs::symlink_metadata(entry.path()) else {
                continue;
            };
            if is_reparse_metadata(&meta) {
                continue;
            }
            if meta.is_dir() {
                stack.push(entry.path());
            } else if meta.is_file() {
                total += meta.len();
            }
        }
    }
    total
}

fn measure_source_bytes(path: &Path, deadline: Instant) -> u64 {
    let Ok(meta) = fs::symlink_metadata(crate::fs_ops::to_extended_path(path)) else {
        return 0;
    };
    if is_reparse_metadata(&meta) {
        return 0;
    }
    if meta.is_dir() {
        measure_dir_bytes(&crate::fs_ops::to_extended_path(path), deadline)
    } else if meta.is_file() {
        meta.len()
    } else {
        0
    }
}

/// 预估每个源条目的字节数及总和；整体有约 250ms 的软时间预算，
/// 超大目录树不会明显拖延任务开始。
fn measure_sources_bytes(sources: &[String]) -> (Vec<u64>, u64) {
    let deadline = Instant::now() + Duration::from_millis(250);
    let sizes: Vec<u64> = sources
        .iter()
        .map(|src| measure_source_bytes(Path::new(src), deadline))
        .collect();
    let total = sizes.iter().sum();
    (sizes, total)
}

struct Job {
    id: u64,
    request: OpRequest,
    cancel: Arc<AtomicBool>,
}

pub struct JobQueue {
    tx: Mutex<mpsc::Sender<Job>>,
    cancels: Arc<Mutex<HashMap<u64, Arc<AtomicBool>>>>,
}

impl JobQueue {
    pub fn new(app: AppHandle) -> Self {
        let (tx, rx) = mpsc::channel::<Job>();
        let cancels = Arc::new(Mutex::new(HashMap::<u64, Arc<AtomicBool>>::new()));
        let cancels_in_thread = cancels.clone();

        std::thread::spawn(move || {
            while let Ok(job) = rx.recv() {
                run_job(&app, job, &cancels_in_thread);
            }
        });

        Self {
            tx: Mutex::new(tx),
            cancels,
        }
    }

    // id 由前端生成：事件可能比 invoke 的返回更早到达，
    // 前端必须先知道 id 才能挂上监听，否则极小任务会丢完成事件。
    fn enqueue(&self, id: u64, request: OpRequest) -> Result<(), String> {
        let cancel = Arc::new(AtomicBool::new(false));
        {
            let mut map = self
                .cancels
                .lock()
                .map_err(|_| "任务表锁失败".to_string())?;
            map.insert(id, cancel.clone());
        }
        let sender = self.tx.lock().map_err(|_| "任务队列锁失败".to_string())?;
        sender
            .send(Job {
                id,
                request,
                cancel,
            })
            .map_err(|_| "任务队列已关闭".to_string())?;
        Ok(())
    }

    fn cancel(&self, id: u64) -> bool {
        if let Ok(map) = self.cancels.lock() {
            if let Some(flag) = map.get(&id) {
                flag.store(true, Ordering::SeqCst);
                return true;
            }
        }
        false
    }
}

#[tauri::command]
pub fn enqueue_operation(
    queue: tauri::State<'_, JobQueue>,
    id: u64,
    request: OpRequest,
) -> Result<(), String> {
    queue.enqueue(id, request)
}

#[tauri::command]
pub fn cancel_operation(queue: tauri::State<'_, JobQueue>, id: u64) -> bool {
    queue.cancel(id)
}

fn emit(app: &AppHandle, payload: JobProgress) {
    let _ = app.emit("folio-op-progress", payload);
}

fn build_progress(
    job: &Job,
    state: &str,
    processed: usize,
    current: &str,
    succeeded: usize,
    failed: usize,
    cancelled: bool,
    result: Option<JobResult>,
    bytes: &ByteProgress,
) -> JobProgress {
    JobProgress {
        id: job.id,
        kind: job.request.kind.clone(),
        state: state.to_string(),
        processed,
        total: job.request.sources.len(),
        current: current.to_string(),
        succeeded,
        failed,
        cancelled,
        result,
        bytes_transferred: bytes.bytes_transferred,
        total_bytes: bytes.total_bytes,
        speed_bps: bytes.speed_bps,
    }
}

fn run_job(app: &AppHandle, job: Job, cancels: &Mutex<HashMap<u64, Arc<AtomicBool>>>) {
    let total = job.request.sources.len();
    let mut succeeded: Vec<OpItemResult> = Vec::new();
    let mut failed: Vec<OpItemResult> = Vec::new();
    let mut cancelled = false;
    let mut processed = 0usize;
    let started_at = Instant::now();
    let mut last_emit = started_at;
    let mut stats = ByteStats::new(started_at);

    // 删除任务不传输数据，字节进度与速度保持 0。
    let transfers_bytes = matches!(job.request.kind.as_str(), "copy" | "move");
    let (item_sizes, total_bytes) = if transfers_bytes {
        measure_sources_bytes(&job.request.sources)
    } else {
        (Vec::new(), 0)
    };
    stats.progress.total_bytes = total_bytes;

    emit(
        app,
        build_progress(&job, "running", 0, "", 0, 0, false, None, &stats.progress),
    );

    for (index, source) in job.request.sources.iter().enumerate() {
        if job.cancel.load(Ordering::SeqCst) {
            cancelled = true;
            break;
        }

        stats.item_bytes_reported = 0;

        let batch = if transfers_bytes {
            let cancel_flag: &AtomicBool = &job.cancel;
            let source_name = source.clone();
            let succeeded_len = &succeeded;
            let failed_len = &failed;
            let stats_mut = &mut stats;
            let last_emit_mut = &mut last_emit;
            let mut on_bytes = |delta: u64| {
                stats_mut.add_bytes(delta);
                let now = Instant::now();
                if last_emit_mut.elapsed() >= Duration::from_millis(120) {
                    stats_mut.update_speed(now);
                    emit(
                        app,
                        build_progress(
                            &job,
                            "running",
                            index,
                            &source_name,
                            succeeded_len.len(),
                            failed_len.len(),
                            false,
                            None,
                            &stats_mut.progress,
                        ),
                    );
                    *last_emit_mut = now;
                }
            };
            let mut ctrl = TransferControl {
                cancel: cancel_flag,
                on_bytes: &mut on_bytes,
            };
            match job.request.kind.as_str() {
                "move" => move_items_sync_with_progress(
                    vec![source.clone()],
                    job.request.dest_dir.clone().unwrap_or_default(),
                    job
                        .request
                        .conflict_mode
                        .clone()
                        .unwrap_or_else(|| "rename".to_string()),
                    Some(&mut ctrl),
                ),
                _ => copy_items_sync_with_progress(
                    vec![source.clone()],
                    job.request.dest_dir.clone().unwrap_or_default(),
                    job
                        .request
                        .conflict_mode
                        .clone()
                        .unwrap_or_else(|| "rename".to_string()),
                    Some(&mut ctrl),
                ),
            }
        } else {
            match job.request.kind.as_str() {
                "delete" => delete_items_sync(vec![source.clone()], job.request.permanent),
                other => Err(format!("不支持的操作类型: {}", other)),
            }
        };

        if job.cancel.load(Ordering::SeqCst) {
            cancelled = true;
            processed = index + 1;
            break;
        }

        if transfers_bytes {
            // 同盘移动等场景不会产生字节回调，按预估值补齐，保证进度能走到 100%
            let measured = item_sizes.get(index).copied().unwrap_or(0);
            if stats.item_bytes_reported < measured {
                stats.progress.bytes_transferred += measured - stats.item_bytes_reported;
            }
            // 预估有 250ms 软预算，实际传输量可能超出预估值
            stats.progress.total_bytes = stats.progress.total_bytes.max(stats.progress.bytes_transferred);
        }

        match batch {
            Ok(result) => {
                succeeded.extend(result.succeeded);
                failed.extend(result.failed);
            }
            Err(error) => failed.push(OpItemResult {
                source: source.clone(),
                destination: None,
                status: "error".to_string(),
                error: Some(error),
            }),
        }

        processed = index + 1;
        if last_emit.elapsed() >= Duration::from_millis(120) || processed == total {
            stats.update_speed(Instant::now());
            emit(
                app,
                build_progress(
                    &job,
                    "running",
                    processed,
                    source,
                    succeeded.len(),
                    failed.len(),
                    false,
                    None,
                    &stats.progress,
                ),
            );
            last_emit = Instant::now();
        }
    }

    if job.request.kind == "delete" && !succeeded.is_empty() {
        let deleted: Vec<String> = succeeded.iter().map(|item| item.source.clone()).collect();
        crate::fs_ops::cleanup_after_delete(app, &deleted, job.request.permanent);
    }

    if !cancelled && stats.progress.total_bytes > 0 {
        stats.progress.bytes_transferred = stats.progress.total_bytes;
    }
    stats.progress.speed_bps = 0;

    let state = if cancelled { "cancelled" } else { "done" };
    emit(
        app,
        build_progress(
            &job,
            state,
            processed,
            "",
            succeeded.len(),
            failed.len(),
            cancelled,
            Some(JobResult { succeeded, failed }),
            &stats.progress,
        ),
    );

    if let Ok(mut map) = cancels.lock() {
        map.remove(&job.id);
    }
}
