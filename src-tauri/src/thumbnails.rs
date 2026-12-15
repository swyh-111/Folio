use fast_image_resize::images::Image as FirImage;
use fast_image_resize::{FilterType as FirFilter, PixelType, ResizeAlg, ResizeOptions, Resizer};
use image::codecs::jpeg::JpegEncoder;
use image::{ImageDecoder, ImageReader};
use std::collections::hash_map::DefaultHasher;
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender, TrySendError};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::AppHandle;
use tokio::sync::{watch, Semaphore};

static IMAGE_SEMAPHORE: std::sync::OnceLock<Arc<Semaphore>> = std::sync::OnceLock::new();
static VIDEO_SEMAPHORE: std::sync::OnceLock<Arc<Semaphore>> = std::sync::OnceLock::new();
static MEM_CACHE: std::sync::OnceLock<Mutex<ThumbMemCache>> = std::sync::OnceLock::new();
static THUMB_FLIGHTS: std::sync::OnceLock<
    Mutex<HashMap<String, watch::Sender<Option<ThumbResult>>>>,
> = std::sync::OnceLock::new();
static DISK_CACHE_WRITES: AtomicU64 = AtomicU64::new(0);
static LAST_DISK_PRUNE_MS: AtomicU64 = AtomicU64::new(0);
/// 磁盘缩略图自动上限（字节，0 = 不限制）；由设置页实时同步。
static DISK_CACHE_LIMIT_BYTES: AtomicU64 = AtomicU64::new(1024 * 1024 * 1024);
pub static ACTIVE_GENERATION: AtomicU64 = AtomicU64::new(1);

const MEM_CACHE_MAX_BYTES: usize = 128 * 1024 * 1024;
const DISK_PRUNE_TARGET_PERCENT: u64 = 85;
const DISK_PRUNE_INTERVAL_MS: u64 = 5 * 60 * 1000;
const DISK_MTIME_REFRESH_AFTER_SECS: u64 = 60 * 60;
/// 落盘队列：缩略图随时可重建，慢盘积压时宁可丢弃，也不能拖住解码线程或吃满内存。
const THUMB_WRITE_QUEUE_CAPACITY: usize = 256;
const THUMB_WRITE_WORKERS: usize = 2;

type ThumbResult = Result<(Arc<[u8]>, &'static str), u16>;

struct ThumbMemCache {
    map: HashMap<String, (Arc<[u8]>, &'static str, u64)>,
    order: VecDeque<(String, u64)>,
    clock: u64,
    total_bytes: usize,
    max_bytes: usize,
}

impl ThumbMemCache {
    fn new() -> Self {
        Self::with_capacity(MEM_CACHE_MAX_BYTES)
    }

    fn with_capacity(max_bytes: usize) -> Self {
        Self {
            map: HashMap::new(),
            order: VecDeque::new(),
            clock: 0,
            total_bytes: 0,
            max_bytes,
        }
    }

    fn maybe_compact_order(&mut self) {
        if self.order.len() > self.map.len().saturating_mul(4).saturating_add(256) {
            let map = &self.map;
            self.order
                .retain(|(k, stamp)| map.get(k).map(|e| e.2) == Some(*stamp));
        }
    }

    /// O(1) 均摊 LRU：命中只推进时间戳并追加队尾，淘汰时跳过过期旧戳，避免每次命中 O(N) 扫描。
    fn get(&mut self, key: &str) -> Option<(Arc<[u8]>, &'static str)> {
        let entry = self.map.get_mut(key)?;
        self.clock = self.clock.wrapping_add(1);
        let stamp = self.clock;
        entry.2 = stamp;
        let value = (Arc::clone(&entry.0), entry.1);
        self.order.push_back((key.to_string(), stamp));
        self.maybe_compact_order();
        Some(value)
    }

    fn insert(&mut self, key: String, bytes: Arc<[u8]>, mime: &'static str) {
        let len = bytes.len();
        if len == 0 || len > self.max_bytes / 4 {
            return;
        }
        if let Some((old, _, _)) = self.map.remove(&key) {
            self.total_bytes = self.total_bytes.saturating_sub(old.len());
        }
        while self.total_bytes + len > self.max_bytes {
            if let Some((oldest_key, oldest_stamp)) = self.order.pop_front() {
                let is_live = self
                    .map
                    .get(&oldest_key)
                    .map(|entry| entry.2 == oldest_stamp)
                    .unwrap_or(false);
                if is_live {
                    if let Some((removed, _, _)) = self.map.remove(&oldest_key) {
                        self.total_bytes = self.total_bytes.saturating_sub(removed.len());
                    }
                }
            } else {
                break;
            }
        }
        self.clock = self.clock.wrapping_add(1);
        let stamp = self.clock;
        self.total_bytes += len;
        self.order.push_back((key.clone(), stamp));
        self.map.insert(key, (bytes, mime, stamp));
        self.maybe_compact_order();
    }

    fn remove(&mut self, key: &str) -> bool {
        if let Some((removed, _, _)) = self.map.remove(key) {
            self.total_bytes = self.total_bytes.saturating_sub(removed.len());
            self.maybe_compact_order();
            true
        } else {
            false
        }
    }

    fn clear(&mut self) {
        self.map.clear();
        self.order.clear();
        self.clock = 0;
        self.total_bytes = 0;
    }
}

fn mem_cache() -> &'static Mutex<ThumbMemCache> {
    MEM_CACHE.get_or_init(|| Mutex::new(ThumbMemCache::new()))
}

fn thumb_flights() -> &'static Mutex<HashMap<String, watch::Sender<Option<ThumbResult>>>> {
    THUMB_FLIGHTS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// 单飞 leader 结束时（包括 panic/提前 return）清理登记表，避免 follower 永久等待。
struct ThumbFlightGuard {
    key: String,
}

impl Drop for ThumbFlightGuard {
    fn drop(&mut self) {
        if let Ok(mut flights) = thumb_flights().lock() {
            flights.remove(&self.key);
        }
    }
}

pub fn bump_generation() -> u64 {
    ACTIVE_GENERATION.fetch_add(1, Ordering::SeqCst) + 1
}

pub fn current_generation() -> u64 {
    ACTIVE_GENERATION.load(Ordering::SeqCst)
}

/// 设置页把 MB 上限同步到后端；0 表示不限制。
pub fn set_disk_cache_limit_mb(max_mb: u64) {
    DISK_CACHE_LIMIT_BYTES.store(max_mb.saturating_mul(1024 * 1024), Ordering::Relaxed);
}

#[tauri::command]
pub fn set_thumbnail_cache_limit(max_mb: u64) {
    set_disk_cache_limit_mb(max_mb);
}

/// 缓存目录切换时清空内存 LRU，并让已排队的旧目录写入失效，避免在旧位置重新长出缓存。
pub fn clear_memory_cache() {
    thumb_write_queue().invalidate();
    if let Ok(mut guard) = mem_cache().lock() {
        guard.clear();
    }
}

fn get_image_semaphore() -> Arc<Semaphore> {
    IMAGE_SEMAPHORE
        .get_or_init(|| {
            let permits = std::thread::available_parallelism()
                .map(|n| n.get())
                .unwrap_or(8)
                .clamp(6, 12);
            Arc::new(Semaphore::new(permits))
        })
        .clone()
}

fn get_video_semaphore() -> Arc<Semaphore> {
    VIDEO_SEMAPHORE
        .get_or_init(|| Arc::new(Semaphore::new(4)))
        .clone()
}

fn parse_query(query: &str) -> (Option<String>, u32, Option<u64>, String, Option<u32>) {
    let mut path = None;
    let mut size: u32 = 480;
    let mut gen = None;
    let mut interp = "bicubic".to_string();
    let mut video_time = None;

    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            match k {
                "path" => {
                    if let Ok(decoded) = urlencoding::decode(v) {
                        path = Some(decoded.into_owned());
                    }
                }
                "size" => {
                    if let Ok(parsed) = v.parse::<u32>() {
                        size = parsed.clamp(128, 1400);
                    }
                }
                "gen" => {
                    if let Ok(parsed) = v.parse::<u64>() {
                        gen = Some(parsed);
                    }
                }
                "interp" => {
                    interp = v.to_ascii_lowercase();
                }
                "vt" => {
                    if let Ok(parsed) = v.parse::<u32>() {
                        // 1 天以内，避免异常参数把解码器推到离谱位置。
                        video_time = Some(parsed.min(86_400));
                    }
                }
                _ => {}
            }
        }
    }

    (path, size, gen, interp, video_time)
}

fn cache_key(
    path: &str,
    len: u64,
    mtime_ms: u128,
    size: u32,
    interp: &str,
    video_time: Option<u32>,
) -> String {
    let mut hasher = DefaultHasher::new();
    2u8.hash(&mut hasher); // v2 cache format (CatmullRom/Lanczos3 + Q90)
    path.hash(&mut hasher);
    len.hash(&mut hasher);
    mtime_ms.hash(&mut hasher);
    size.hash(&mut hasher);
    interp.hash(&mut hasher);
    // 视频截帧时间参与 key：同一个视频在 0s / 5s / 5min 之间切换时不会命中旧图。
    video_time.unwrap_or(u32::MAX).hash(&mut hasher);
    format!("{:016x}_{}.jpg", hasher.finish(), size)
}

fn http_response(status: u16, content_type: &str, body: Vec<u8>) -> http::Response<Vec<u8>> {
    let cache_control = if status == 200 {
        // 缩略图本体已由磁盘缓存托底；WebView2 只需短暂复用，避免在 C 盘 EBWebView 重复堆积。
        "private, max-age=300"
    } else {
        "no-store"
    };
    http::Response::builder()
        .status(status)
        .header("Content-Type", content_type)
        .header("Access-Control-Allow-Origin", "*")
        .header("Cache-Control", cache_control)
        .body(body)
        .unwrap_or_else(|_| http::Response::new(Vec::new()))
}

const SVG_MAX_BYTES: u64 = 2 * 1024 * 1024;
const MAX_DECODE_DIMENSION: u32 = 20_000;
const MAX_DECODE_ALLOC_BYTES: u64 = 256 * 1024 * 1024;

/// 图片扩展名白名单：thumb:// 只允许读取真正的媒体文件（含现代照片与相机 RAW 兜底格式）。
fn is_image_ext(ext: &str) -> bool {
    matches!(
        ext,
        "jpg"
            | "jpeg"
            | "jfif"
            | "png"
            | "webp"
            | "gif"
            | "bmp"
            | "tiff"
            | "tif"
            | "ico"
            | "svg"
            | "avif"
            | "heic"
            | "heif"
            | "dng"
            | "cr2"
            | "cr3"
            | "nef"
            | "arw"
            | "orf"
            | "rw2"
            | "raf"
            | "pef"
            | "srw"
    )
}

fn is_media_ext(ext: &str) -> bool {
    is_image_ext(ext) || is_video_ext(ext)
}

fn media_extension(path: &Path) -> String {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default()
}

fn decode_limits() -> image::Limits {
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_DECODE_DIMENSION);
    limits.max_image_height = Some(MAX_DECODE_DIMENSION);
    limits.max_alloc = Some(MAX_DECODE_ALLOC_BYTES);
    limits
}

fn refresh_disk_cache_mtime_if_stale(path: &Path) {
    let Ok(meta) = fs::metadata(path) else {
        return;
    };
    let is_stale = meta
        .modified()
        .ok()
        .and_then(|mtime| SystemTime::now().duration_since(mtime).ok())
        .map(|age| age.as_secs() > DISK_MTIME_REFRESH_AFTER_SECS)
        .unwrap_or(true);
    if !is_stale {
        return;
    }
    // 只在超过 1 小时旧时刷新，避免每次缓存命中都写一次文件元数据。
    if let Ok(file) = fs::OpenOptions::new().write(true).open(path) {
        let _ = file.set_modified(SystemTime::now());
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn cache_dir_size(cache_dir: &Path) -> u64 {
    let Ok(rd) = fs::read_dir(cache_dir) else {
        return 0;
    };
    let mut total = 0u64;
    for entry in rd.flatten() {
        if let Ok(meta) = entry.metadata() {
            if meta.is_file() {
                total = total.saturating_add(meta.len());
            }
        }
    }
    total
}

/// 每 100 次磁盘写入或每 5 分钟检查一次；按设置页同步的动态上限在后台线程按 mtime 清理。
fn maybe_prune_disk_cache(cache_dir: &Path) {
    let limit = DISK_CACHE_LIMIT_BYTES.load(Ordering::Relaxed);
    if limit == 0 {
        return;
    }
    let writes = DISK_CACHE_WRITES.fetch_add(1, Ordering::Relaxed) + 1;
    let now = now_ms();
    let last = LAST_DISK_PRUNE_MS.load(Ordering::Relaxed);
    let due = writes % 100 == 0 || (last > 0 && now.saturating_sub(last) >= DISK_PRUNE_INTERVAL_MS);
    if !due {
        if last == 0 {
            let _ =
                LAST_DISK_PRUNE_MS.compare_exchange(0, now, Ordering::Relaxed, Ordering::Relaxed);
        }
        return;
    }
    if LAST_DISK_PRUNE_MS
        .compare_exchange(last, now, Ordering::Relaxed, Ordering::Relaxed)
        .is_err()
    {
        return;
    }

    let dir = cache_dir.to_path_buf();
    std::thread::spawn(move || {
        let limit = DISK_CACHE_LIMIT_BYTES.load(Ordering::Relaxed);
        let _ = prune_disk_cache_if_needed(&dir, limit);
    });
}

/// 同步执行一次「超限则整理到 85%」；返回 None 表示未超限或不限制。
fn prune_disk_cache_if_needed(cache_dir: &Path, limit_bytes: u64) -> Option<PruneResult> {
    if limit_bytes == 0 || cache_dir_size(cache_dir) <= limit_bytes {
        return None;
    }
    let target = limit_bytes.saturating_mul(DISK_PRUNE_TARGET_PERCENT) / 100;
    prune_thumbnail_cache_sync(cache_dir, target).ok()
}

/// 临时文件名里带全局序号：两个 worker 即使同时写同一个 key，也不会互相覆盖临时文件。
fn write_thumbnail_to_disk(cache_dir: &Path, cached_path: &Path, bytes: &[u8]) {
    static TMP_SEQ: AtomicU64 = AtomicU64::new(0);
    let _ = fs::create_dir_all(cache_dir);
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_path = cache_dir.join(format!(
        "tmp_{}_{}_{}",
        std::process::id(),
        seq,
        cached_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("thumb.jpg")
    ));
    if fs::write(&tmp_path, bytes).is_ok() {
        if fs::rename(&tmp_path, cached_path).is_err() {
            let _ = fs::remove_file(&tmp_path);
        }
        maybe_prune_disk_cache(cache_dir);
    } else {
        let _ = fs::remove_file(&tmp_path);
    }
}

struct ThumbWriteJob {
    cache_dir: PathBuf,
    target: PathBuf,
    key: String,
    bytes: Arc<[u8]>,
    epoch: u64,
    seq: u64,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize)]
pub struct ThumbWriteStats {
    pub pending: u64,
    pub completed: u64,
    pub dropped: u64,
    pub capacity: usize,
}

/// 固定 worker + 有界队列的缩略图落盘器。
///
/// 旧实现为每张新缩略图单独 `spawn_blocking`，一次加载几千张时会在慢盘 / 机械盘上
/// 堆积大量待写任务并各自持有图片字节。这里改为低优先级顺序写盘：
/// 队列满时直接丢弃（缩略图可从原图重建），内存缓存仍然立即可用。
struct ThumbWriteQueue {
    tx: SyncSender<ThumbWriteJob>,
    /// 即使 0 个 worker，也持有接收端，保证 `try_send` 返回 Full 而不是 Disconnected。
    _rx: Arc<Mutex<Receiver<ThumbWriteJob>>>,
    epoch: Arc<AtomicU64>,
    next_seq: Arc<AtomicU64>,
    /// 记录被删除的缩略图 key 及其失效序号，防止删除前已排队的落盘任务把删掉的 `.jpg` 又写回来。
    evicted_before: Arc<Mutex<HashMap<String, u64>>>,
    pending: Arc<AtomicU64>,
    completed: Arc<AtomicU64>,
    dropped: Arc<AtomicU64>,
    capacity: usize,
}

impl ThumbWriteQueue {
    fn spawn(capacity: usize, workers: usize) -> Self {
        let (tx, rx) = sync_channel(capacity);
        let rx = Arc::new(Mutex::new(rx));
        let epoch = Arc::new(AtomicU64::new(0));
        let next_seq = Arc::new(AtomicU64::new(1));
        let evicted_before = Arc::new(Mutex::new(HashMap::<String, u64>::new()));
        let pending = Arc::new(AtomicU64::new(0));
        let completed = Arc::new(AtomicU64::new(0));
        let dropped = Arc::new(AtomicU64::new(0));
        for index in 0..workers {
            let rx = Arc::clone(&rx);
            let epoch = Arc::clone(&epoch);
            let evicted_before = Arc::clone(&evicted_before);
            let pending = Arc::clone(&pending);
            let completed = Arc::clone(&completed);
            let dropped = Arc::clone(&dropped);
            let _ = std::thread::Builder::new()
                .name(format!("folio-thumb-writer-{index}"))
                .spawn(move || loop {
                    let job = {
                        let guard = rx.lock().unwrap_or_else(|e| e.into_inner());
                        guard.recv()
                    };
                    let Ok(job) = job else { break };
                    process_thumb_write_job(
                        job,
                        &epoch,
                        &evicted_before,
                        &pending,
                        &completed,
                        &dropped,
                    );
                });
        }
        Self {
            tx,
            _rx: rx,
            epoch,
            next_seq,
            evicted_before,
            pending,
            completed,
            dropped,
            capacity,
        }
    }

    fn enqueue(&self, cache_dir: &Path, target: &Path, bytes: Arc<[u8]>) {
        let key = target
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string();
        let seq = self.next_seq.fetch_add(1, Ordering::AcqRel);
        let job = ThumbWriteJob {
            cache_dir: cache_dir.to_path_buf(),
            target: target.to_path_buf(),
            key,
            bytes,
            epoch: self.epoch.load(Ordering::Acquire),
            seq,
        };
        // 先加 pending 再入队：worker 可能在 try_send 返回前就完成并减 1。
        self.pending.fetch_add(1, Ordering::AcqRel);
        match self.tx.try_send(job) {
            Ok(()) => {}
            Err(TrySendError::Full(_)) | Err(TrySendError::Disconnected(_)) => {
                self.pending.fetch_sub(1, Ordering::AcqRel);
                self.dropped.fetch_add(1, Ordering::Relaxed);
            }
        }
    }

    /// 删除源文件时登记对应缩略图 key 的失效序号，拦截尚未落盘的旧写任务。
    fn evict_keys(&self, keys: &[String]) {
        if keys.is_empty() {
            return;
        }
        let cutoff = self.next_seq.fetch_add(1, Ordering::AcqRel);
        if let Ok(mut guard) = self.evicted_before.lock() {
            // 写队列容量仅 256，保留上限 2048 足够覆盖所有在途任务且内存有界。
            if guard.len() + keys.len() > 2048 {
                let floor = cutoff.saturating_sub(1024);
                guard.retain(|_, seq| *seq >= floor);
            }
            for key in keys {
                guard.insert(key.clone(), cutoff);
            }
        }
    }

    /// 清空 / 迁移缓存目录时调用：已经在队列里的旧目录写入会在 worker 里被丢弃。
    fn invalidate(&self) {
        self.epoch.fetch_add(1, Ordering::AcqRel);
        if let Ok(mut guard) = self.evicted_before.lock() {
            guard.clear();
        }
    }

    fn stats(&self) -> ThumbWriteStats {
        ThumbWriteStats {
            pending: self.pending.load(Ordering::Acquire),
            completed: self.completed.load(Ordering::Relaxed),
            dropped: self.dropped.load(Ordering::Relaxed),
            capacity: self.capacity,
        }
    }
}

fn process_thumb_write_job(
    job: ThumbWriteJob,
    epoch: &AtomicU64,
    evicted_before: &Mutex<HashMap<String, u64>>,
    pending: &AtomicU64,
    completed: &AtomicU64,
    dropped: &AtomicU64,
) {
    pending.fetch_sub(1, Ordering::AcqRel);
    if job.epoch != epoch.load(Ordering::Acquire) {
        dropped.fetch_add(1, Ordering::Relaxed);
        return;
    }
    let evicted = evicted_before
        .lock()
        .ok()
        .and_then(|guard| guard.get(&job.key).copied())
        .is_some_and(|cutoff| job.seq <= cutoff);
    if evicted {
        dropped.fetch_add(1, Ordering::Relaxed);
        return;
    }
    write_thumbnail_to_disk(&job.cache_dir, &job.target, &job.bytes);
    completed.fetch_add(1, Ordering::Relaxed);
}

static THUMB_WRITE_QUEUE: std::sync::OnceLock<ThumbWriteQueue> = std::sync::OnceLock::new();

fn thumb_write_queue() -> &'static ThumbWriteQueue {
    THUMB_WRITE_QUEUE.get_or_init(|| {
        ThumbWriteQueue::spawn(THUMB_WRITE_QUEUE_CAPACITY, THUMB_WRITE_WORKERS)
    })
}

/// 内存缓存已写入后，把缩略图交给低优先级落盘队列：不阻塞当前 HTTP 200 返回给 WebView2 渲染。
fn write_thumbnail_to_disk_async(cache_dir: &Path, cached_path: &Path, bytes: Arc<[u8]>) {
    thumb_write_queue().enqueue(cache_dir, cached_path, bytes);
}

/// 诊断用：查看缩略图落盘队列的积压 / 丢弃 / 完成数量。
#[tauri::command]
pub fn get_thumbnail_write_stats() -> ThumbWriteStats {
    thumb_write_queue().stats()
}

fn try_read_cached_thumbnail(
    cache_dir: &Path,
    file_path: &Path,
    size: u32,
    interp: &str,
    video_time: Option<u32>,
) -> Result<(Option<(Arc<[u8]>, &'static str, PathBuf)>, Option<String>), u16> {
    let ext = media_extension(file_path);
    if !is_media_ext(&ext) {
        return Err(403u16);
    }

    let ext_path = crate::fs_ops::to_extended_path(file_path);

    if ext == "svg" {
        let meta = fs::metadata(&ext_path).map_err(|_| 404u16)?;
        if crate::fs_ops::skip_cloud_placeholders_enabled()
            && crate::fs_ops::is_cloud_placeholder_meta(&meta)
        {
            return Err(204u16);
        }
        if meta.len() > SVG_MAX_BYTES {
            return Err(413u16);
        }
        let bytes = fs::read(&ext_path).map_err(|_| 404u16)?;
        return Ok((
            Some((Arc::from(bytes), "image/svg+xml", PathBuf::new())),
            None,
        ));
    }

    let meta = fs::metadata(&ext_path).map_err(|_| 404u16)?;
    let mtime_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis())
        .unwrap_or(0);

    let cache_interp = if is_video_ext(&ext) { "video" } else { interp };
    let key = cache_key(
        &file_path.to_string_lossy(),
        meta.len(),
        mtime_ms,
        size,
        cache_interp,
        video_time,
    );

    if let Ok(mut guard) = mem_cache().lock() {
        if let Some((bytes, mime)) = guard.get(&key) {
            return Ok((Some((bytes, mime, PathBuf::new())), Some(key)));
        }
    }

    let cached_path = cache_dir.join(&key);

    if let Ok(bytes) = fs::read(&cached_path) {
        refresh_disk_cache_mtime_if_stale(&cached_path);
        // 顺手补登到反向映射表，让升级前已生成的旧缩略图在浏览命中后也能随删除精准清理。
        crate::thumb_manifest::record(file_path, &key);
        let bytes: Arc<[u8]> = Arc::from(bytes);
        if let Ok(mut guard) = mem_cache().lock() {
            guard.insert(key.clone(), Arc::clone(&bytes), "image/jpeg");
        }
        return Ok((Some((bytes, "image/jpeg", cached_path)), Some(key)));
    }

    Ok((None, Some(key)))
}

fn is_video_ext(ext: &str) -> bool {
    matches!(
        ext,
        "mp4" | "mkv" | "webm" | "mov" | "avi" | "wmv" | "m4v" | "flv"
    )
}

#[cfg(target_os = "windows")]
fn video_orientation_degrees(file_path: &Path) -> u32 {
    // MP4 / MOV 的旋转矩阵最可靠，先自行解析 tkhd；解析不到再问 Shell 属性。
    let mp4_rotation = mp4_rotation_degrees(file_path);
    if mp4_rotation > 0 {
        return mp4_rotation;
    }

    use windows::core::{HSTRING, GUID};
    use windows::Win32::Foundation::PROPERTYKEY;
    use windows::Win32::UI::Shell::{IShellItem2, SHCreateItemFromParsingName};

    // System.Video.Orientation：0=正常，1=顺时针 90°，2=180°，3=270°。
    const PKEY_VIDEO_ORIENTATION: PROPERTYKEY = PROPERTYKEY {
        fmtid: GUID::from_u128(0x64440491_4c8b_11d1_8b70_080036b11a03),
        pid: 99,
    };

    let wide_path = HSTRING::from(file_path.as_os_str());
    let item: IShellItem2 =
        match unsafe { SHCreateItemFromParsingName(&wide_path, None) } {
            Ok(item) => item,
            Err(_) => return 0,
        };
    match unsafe { item.GetUInt32(&PKEY_VIDEO_ORIENTATION) } {
        Ok(1) => 90,
        Ok(2) => 180,
        Ok(3) => 270,
        _ => 0,
    }
}

#[cfg(not(target_os = "windows"))]
fn video_orientation_degrees(file_path: &Path) -> u32 {
    mp4_rotation_degrees(file_path)
}

/// 读取 MP4 / MOV 的 `moov/trak/tkhd` 旋转矩阵（16.16 定点数）。
fn mp4_rotation_degrees(file_path: &Path) -> u32 {
    use std::io::{Read, Seek, SeekFrom};

    fn read_box_header(
        file: &mut std::fs::File,
        pos: u64,
        file_len: u64,
    ) -> Option<([u8; 4], u64, u64)> {
        if pos.saturating_add(8) > file_len {
            return None;
        }
        file.seek(SeekFrom::Start(pos)).ok()?;
        let mut head = [0u8; 8];
        file.read_exact(&mut head).ok()?;
        let small_size = u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as u64;
        let box_type = [head[4], head[5], head[6], head[7]];
        let (size, header_len) = if small_size == 1 {
            let mut large = [0u8; 8];
            file.read_exact(&mut large).ok()?;
            (u64::from_be_bytes(large), 16u64)
        } else if small_size == 0 {
            (file_len.saturating_sub(pos), 8u64)
        } else {
            (small_size, 8u64)
        };
        if size < header_len || pos.saturating_add(size) > file_len {
            return None;
        }
        Some((box_type, pos + header_len, pos + size))
    }

    fn rotation_from_tkhd(file: &mut std::fs::File, payload: u64, end: u64) -> u32 {
        use std::io::{Read, Seek, SeekFrom};

        let mut version = [0u8; 1];
        if file.seek(SeekFrom::Start(payload)).is_err()
            || file.read_exact(&mut version).is_err()
        {
            return 0;
        }
        // version 0：fullbox 4 + 20 + 8 + 8 = 40；version 1：4 + 32 + 8 + 8 = 52。
        let matrix_offset = payload + if version[0] == 1 { 52 } else { 40 };
        if matrix_offset.saturating_add(36) > end {
            return 0;
        }
        if file.seek(SeekFrom::Start(matrix_offset)).is_err() {
            return 0;
        }
        let mut raw = [0u8; 36];
        if file.read_exact(&mut raw).is_err() {
            return 0;
        }
        let value = |index: usize| -> i32 {
            let start = index * 4;
            i32::from_be_bytes([
                raw[start],
                raw[start + 1],
                raw[start + 2],
                raw[start + 3],
            ])
        };
        let normalized = |index: usize| -> i32 {
            (f64::from(value(index)) / 65536.0).round() as i32
        };
        let (a, b, c, d) = (
            normalized(0),
            normalized(1),
            normalized(3),
            normalized(4),
        );
        if a == 1 && b == 0 && c == 0 && d == 1 {
            0
        } else if a == 0 && b == -1 && c == 1 && d == 0 {
            90
        } else if a == -1 && b == 0 && c == 0 && d == -1 {
            180
        } else if a == 0 && b == 1 && c == -1 && d == 0 {
            270
        } else {
            0
        }
    }

    let mut file = match std::fs::File::open(file_path) {
        Ok(file) => file,
        Err(_) => return 0,
    };
    let file_len = match file.metadata() {
        Ok(meta) => meta.len(),
        Err(_) => return 0,
    };

    let mut pos = 0u64;
    while let Some((box_type, payload, box_end)) = read_box_header(&mut file, pos, file_len) {
        if &box_type == b"moov" {
            let mut moov_pos = payload;
            while let Some((child_type, child_payload, child_end)) =
                read_box_header(&mut file, moov_pos, box_end)
            {
                if &child_type == b"trak" {
                    let mut trak_pos = child_payload;
                    while let Some((leaf_type, leaf_payload, leaf_end)) =
                        read_box_header(&mut file, trak_pos, child_end)
                    {
                        if &leaf_type == b"tkhd" {
                            let degrees = rotation_from_tkhd(&mut file, leaf_payload, leaf_end);
                            if degrees > 0 {
                                return degrees;
                            }
                        }
                        trak_pos = leaf_end;
                    }
                }
                moov_pos = child_end;
            }
            return 0;
        }
        pos = box_end;
    }
    0
}

/// 把视频缩略图转到正确的显示方向。
///
/// Shell 缩略图对部分 MOV 已经应用过旋转，因此 90°/270° 只有在输出仍是横图时
/// 才补转；自定义 Media Foundation 截帧一定是编码原始方向，全部按元数据旋转。
fn apply_video_rotation(
    image: image::RgbImage,
    degrees: u32,
    from_shell: bool,
) -> image::RgbImage {
    match degrees {
        90 if !(from_shell && image.width() <= image.height()) => {
            image::imageops::rotate90(&image)
        }
        270 if !(from_shell && image.width() <= image.height()) => {
            image::imageops::rotate270(&image)
        }
        180 if !from_shell => image::imageops::rotate180(&image),
        _ => image,
    }
}

#[cfg(target_os = "windows")]
fn extract_video_frame_at(file_path: &Path, seconds: u32) -> Result<image::RgbImage, u16> {
    use windows::core::{HSTRING, GUID};
    use windows::Win32::Foundation::{S_FALSE, S_OK};
    use windows::Win32::Media::MediaFoundation::{
        IMFAttributes, IMFMediaBuffer, IMFMediaType, IMFSample, IMFSourceReader, MFCreateMediaType,
        MFCreateSourceReaderFromURL, MFMediaType_Video, MFStartup, MFVideoFormat_RGB32,
        MF_MT_DEFAULT_STRIDE, MF_MT_FRAME_SIZE, MF_MT_MAJOR_TYPE, MF_MT_SUBTYPE,
        MF_SOURCE_READERF_ENDOFSTREAM, MF_SOURCE_READERF_ERROR,
        MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING, MF_SOURCE_READER_FIRST_VIDEO_STREAM,
        MFCreateAttributes, MFSTARTUP_FULL, MF_VERSION,
    };
    use windows::Win32::System::Com::StructuredStorage::{
        PROPVARIANT, PROPVARIANT_0, PROPVARIANT_0_0, PROPVARIANT_0_0_0,
    };
    use windows::Win32::System::Com::{
        CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    };
    use windows::Win32::System::Variant::VT_I8;

    struct ComGuard(bool);
    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.0 {
                unsafe { CoUninitialize() };
            }
        }
    }

    struct BufferGuard(IMFMediaBuffer);
    impl Drop for BufferGuard {
        fn drop(&mut self) {
            unsafe {
                let _ = self.0.Unlock();
            }
        }
    }

    // Media Foundation 进程级只初始化一次；失败时直接回退 Shell 推荐帧。
    static MF_READY: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) };
    let _com_guard = ComGuard(hr == S_OK || hr == S_FALSE);
    let mf_ready = *MF_READY.get_or_init(|| unsafe {
        MFStartup(MF_VERSION, MFSTARTUP_FULL).is_ok()
    });
    if !mf_ready {
        return Err(415u16);
    }

    let mut attributes: Option<IMFAttributes> = None;
    unsafe { MFCreateAttributes(&mut attributes, 1) }.map_err(|_| 415u16)?;
    let attributes = attributes.ok_or(415u16)?;
    // 允许 SourceReader 插入视频处理器，把 NV12 / YUV 输出统一转成 RGB32。
    unsafe { attributes.SetUINT32(&MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING, 1) }
        .map_err(|_| 415u16)?;

    let normalized = file_path.to_string_lossy().replace('\\', "/");
    let url = HSTRING::from(if let Some(unc) = normalized.strip_prefix("//") {
        format!("file://{unc}")
    } else {
        format!("file:///{}", normalized.trim_start_matches('/'))
    });
    let reader: IMFSourceReader =
        unsafe { MFCreateSourceReaderFromURL(&url, &attributes) }.map_err(|_| 415u16)?;
    let stream = MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32;

    unsafe { reader.SetStreamSelection(stream, true) }.map_err(|_| 415u16)?;
    let media_type: IMFMediaType = unsafe { MFCreateMediaType() }.map_err(|_| 415u16)?;
    unsafe { media_type.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video) }
        .map_err(|_| 415u16)?;
    unsafe { media_type.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_RGB32) }
        .map_err(|_| 415u16)?;
    unsafe { reader.SetCurrentMediaType(stream, None, &media_type) }
        .map_err(|_| 415u16)?;

    let position = PROPVARIANT {
        Anonymous: PROPVARIANT_0 {
            Anonymous: std::mem::ManuallyDrop::new(PROPVARIANT_0_0 {
                vt: VT_I8,
                wReserved1: 0,
                wReserved2: 0,
                wReserved3: 0,
                Anonymous: PROPVARIANT_0_0_0 {
                    hVal: i64::from(seconds).saturating_mul(10_000_000),
                },
            }),
        },
    };
    let time_format = GUID::zeroed();
    unsafe { reader.SetCurrentPosition(&time_format, &position) }.map_err(|_| 415u16)?;

    let mut sample: Option<IMFSample> = None;
    for _ in 0..240 {
        let mut flags = 0u32;
        unsafe {
            reader.ReadSample(
                stream,
                0,
                None,
                Some(&mut flags),
                None,
                Some(&mut sample),
            )
        }
        .map_err(|_| 415u16)?;
        if sample.is_some() {
            break;
        }
        if flags & MF_SOURCE_READERF_ERROR.0 as u32 != 0 {
            return Err(415u16);
        }
        if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 {
            break;
        }
    }
    let sample = sample.ok_or(415u16)?;

    let current_type = unsafe { reader.GetCurrentMediaType(stream) }.map_err(|_| 415u16)?;
    let frame_size = unsafe { current_type.GetUINT64(&MF_MT_FRAME_SIZE) }.map_err(|_| 415u16)?;
    let width = (frame_size >> 32) as u32;
    let height = (frame_size & 0xFFFF_FFFF) as u32;
    if width == 0 || height == 0 {
        return Err(415u16);
    }
    let stride = unsafe { current_type.GetUINT32(&MF_MT_DEFAULT_STRIDE) }
        .map(|value| value as i32)
        .unwrap_or((width * 4) as i32);
    let bottom_up = stride < 0;
    let row_stride = if stride == 0 {
        (width * 4) as usize
    } else {
        stride.unsigned_abs() as usize
    };
    if row_stride < (width * 4) as usize {
        return Err(415u16);
    }

    let buffer = unsafe { sample.ConvertToContiguousBuffer() }.map_err(|_| 415u16)?;
    let mut data_ptr: *mut u8 = std::ptr::null_mut();
    let mut max_len = 0u32;
    let mut current_len = 0u32;
    unsafe { buffer.Lock(&mut data_ptr, Some(&mut max_len), Some(&mut current_len)) }
        .map_err(|_| 415u16)?;
    let _buffer_guard = BufferGuard(buffer);
    if data_ptr.is_null()
        || (current_len as usize)
            < (height as usize - 1) * row_stride + (width * 4) as usize
    {
        return Err(415u16);
    }
    let data = unsafe { std::slice::from_raw_parts(data_ptr, current_len as usize) };

    // RGB32 内存布局为 B,G,R,A；SourceReader 输出的 RGB 图像通常是自底向上。
    let mut rgb = Vec::with_capacity((width * height * 3) as usize);
    for row in 0..height as usize {
        let src_row = if bottom_up { height as usize - 1 - row } else { row };
        let start = src_row * row_stride;
        let row_data = &data[start..start + (width * 4) as usize];
        for px in row_data.chunks_exact(4) {
            rgb.push(px[2]);
            rgb.push(px[1]);
            rgb.push(px[0]);
        }
    }
    image::RgbImage::from_raw(width, height, rgb).ok_or(415u16)
}

#[cfg(not(target_os = "windows"))]
fn extract_video_frame_at(_file_path: &Path, _seconds: u32) -> Result<image::RgbImage, u16> {
    Err(415u16)
}

#[cfg(target_os = "windows")]
fn extract_shell_thumbnail_rgb(
    file_path: &Path,
    size: u32,
    cache_only: bool,
) -> Result<image::RgbImage, u16> {
    use windows::core::HSTRING;
    use windows::Win32::Foundation::{SIZE, S_FALSE, S_OK};
    use windows::Win32::Graphics::Gdi::{
        DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO,
        BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
    };
    use windows::Win32::System::Com::{
        CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    };
    use windows::Win32::UI::Shell::{
        IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_BIGGERSIZEOK,
        SIIGBF_INCACHEONLY, SIIGBF_RESIZETOFIT, SIIGBF_THUMBNAILONLY,
    };

    struct ComGuard(bool);
    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.0 {
                unsafe { CoUninitialize() };
            }
        }
    }

    let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) };
    let _com_guard = ComGuard(hr == S_OK || hr == S_FALSE);

    let wide_path = HSTRING::from(file_path.as_os_str());
    let factory: IShellItemImageFactory =
        unsafe { SHCreateItemFromParsingName(&wide_path, None) }.map_err(|_| 404u16)?;

    // 上限放宽到 1024px，让 HEIC / AVIF / RAW 在灯箱回退预览时也能保持清晰。
    let req_dim = size.min(1024) as i32;
    let req_size = SIZE {
        cx: req_dim,
        cy: req_dim,
    };

    let hbitmap = if cache_only {
        // 云端占位文件仅读取 Windows 已缓存缩略图，绝不触发 OneDrive 自动下载。
        unsafe {
            factory.GetImage(
                req_size,
                SIIGBF_THUMBNAILONLY | SIIGBF_INCACHEONLY | SIIGBF_BIGGERSIZEOK,
            )
        }
        .map_err(|_| 204u16)?
    } else {
        unsafe {
            factory
                .GetImage(
                    req_size,
                    SIIGBF_THUMBNAILONLY | SIIGBF_INCACHEONLY | SIIGBF_BIGGERSIZEOK,
                )
                .or_else(|_| {
                    factory.GetImage(req_size, SIIGBF_THUMBNAILONLY | SIIGBF_BIGGERSIZEOK)
                })
                .or_else(|_| {
                    factory.GetImage(req_size, SIIGBF_THUMBNAILONLY | SIIGBF_RESIZETOFIT)
                })
                .or_else(|_| factory.GetImage(req_size, SIIGBF_THUMBNAILONLY))
        }
        .map_err(|_| 404u16)?
    };

    struct BitmapGuard(windows::Win32::Graphics::Gdi::HBITMAP);
    impl Drop for BitmapGuard {
        fn drop(&mut self) {
            unsafe {
                let _ = DeleteObject(self.0.into());
            }
        }
    }
    let _bmp_guard = BitmapGuard(hbitmap);

    let mut bmp = BITMAP::default();
    let got = unsafe {
        GetObjectW(
            hbitmap.into(),
            std::mem::size_of::<BITMAP>() as i32,
            Some(&mut bmp as *mut _ as *mut std::ffi::c_void),
        )
    };
    if got == 0 || bmp.bmWidth <= 0 || bmp.bmHeight == 0 {
        return Err(500u16);
    }

    let w = bmp.bmWidth as usize;
    let h = bmp.bmHeight.unsigned_abs() as usize;
    let mut bgra = vec![0u8; w * h * 4];

    let mut bmi = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: bmp.bmWidth,
            biHeight: -(h as i32), // top-down DIB
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    };

    let hdc = unsafe { GetDC(None) };
    if hdc.is_invalid() {
        return Err(500u16);
    }
    let scanlines = unsafe {
        GetDIBits(
            hdc,
            hbitmap,
            0,
            h as u32,
            Some(bgra.as_mut_ptr() as *mut std::ffi::c_void),
            &mut bmi,
            DIB_RGB_COLORS,
        )
    };
    unsafe {
        ReleaseDC(None, hdc);
    }

    if scanlines == 0 {
        return Err(500u16);
    }

    let mut rgb = Vec::with_capacity(w * h * 3);
    for px in bgra.chunks_exact(4) {
        rgb.push(px[2]); // R
        rgb.push(px[1]); // G
        rgb.push(px[0]); // B
    }

    image::RgbImage::from_raw(w as u32, h as u32, rgb).ok_or(500u16)
}

#[cfg(not(target_os = "windows"))]
fn extract_shell_thumbnail_rgb(
    _file_path: &Path,
    _size: u32,
    _cache_only: bool,
) -> Result<image::RgbImage, u16> {
    Err(404u16)
}

fn resize_rgb_fast(
    img: &image::DynamicImage,
    max_size: u32,
    interp: &str,
) -> Result<image::RgbImage, u16> {
    let rgb = img.to_rgb8();
    let (src_w, src_h) = rgb.dimensions();
    if src_w == 0 || src_h == 0 {
        return Err(500u16);
    }
    if src_w <= max_size && src_h <= max_size {
        return Ok(rgb);
    }

    let scale = (max_size as f64 / src_w as f64).min(max_size as f64 / src_h as f64);
    let dst_w = ((src_w as f64 * scale).round() as u32).max(1);
    let dst_h = ((src_h as f64 * scale).round() as u32).max(1);

    let src_image =
        FirImage::from_vec_u8(src_w, src_h, rgb.into_raw(), PixelType::U8x3).map_err(|_| 500u16)?;
    let mut dst_image = FirImage::new(dst_w, dst_h, PixelType::U8x3);

    let filter = match interp {
        "bilinear" => FirFilter::Bilinear,
        "lanczos" => FirFilter::Lanczos3,
        _ => FirFilter::CatmullRom,
    };
    let mut resizer = Resizer::new();
    let options = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(filter));
    resizer
        .resize(&src_image, &mut dst_image, &options)
        .map_err(|_| 500u16)?;

    image::RgbImage::from_raw(dst_w, dst_h, dst_image.into_vec()).ok_or(500u16)
}

/// 大图 JPEG 的快速路径：先让解码器按 1/8 ~ 1/1 的整数比例缩小解码，
/// 再用 fast_image_resize 做最后一次精确缩放。
/// 2000 万像素的图解码量能直接降到 1/16 ~ 1/4，这是缩略图生成里最贵的一步。
fn decode_jpeg_scaled(path: &Path, max_size: u32) -> Option<image::RgbImage> {
    let file = fs::File::open(path).ok()?;
    let mut decoder = jpeg_decoder::Decoder::new(std::io::BufReader::new(file));
    decoder.read_info().ok()?;
    let info = decoder.info()?;
    let src_w = info.width as u32;
    let src_h = info.height as u32;
    if src_w == 0 || src_h == 0 {
        return None;
    }
    let want = max_size.max(32);
    if src_w > want * 2 || src_h > want * 2 {
        let scale = want as f64 / src_w.max(src_h) as f64;
        let target_w = (((src_w as f64) * scale).ceil() as u32).clamp(1, u16::MAX as u32) as u16;
        let target_h = (((src_h as f64) * scale).ceil() as u32).clamp(1, u16::MAX as u32) as u16;
        decoder.scale(target_w, target_h).ok()?;
    }

    let pixels = decoder.decode().ok()?;
    let info = decoder.info()?;
    let w = info.width as u32;
    let h = info.height as u32;

    let rgb = match info.pixel_format {
        jpeg_decoder::PixelFormat::RGB24 => image::RgbImage::from_raw(w, h, pixels)?,
        jpeg_decoder::PixelFormat::L8 => {
            let mut out = Vec::with_capacity((w as usize) * (h as usize) * 3);
            for v in pixels {
                out.push(v);
                out.push(v);
                out.push(v);
            }
            image::RgbImage::from_raw(w, h, out)?
        }
        // CMYK/YCCK 等少见格式交回通用解码路径
        _ => return None,
    };

    // 缩放解码不会读 EXIF，方向要自己补，否则竖拍照片会躺倒
    let oriented = match crate::fs_ops::read_jpeg_exif_orientation(path) {
        Some(2) => image::imageops::flip_horizontal(&rgb),
        Some(3) => image::imageops::rotate180(&rgb),
        Some(4) => image::imageops::flip_vertical(&rgb),
        Some(5) => image::imageops::flip_horizontal(&image::imageops::rotate90(&rgb)),
        Some(6) => image::imageops::rotate90(&rgb),
        Some(7) => image::imageops::flip_horizontal(&image::imageops::rotate270(&rgb)),
        Some(8) => image::imageops::rotate270(&rgb),
        _ => rgb,
    };

    Some(oriented)
}

fn decode_and_cache_thumbnail(
    cache_dir: &Path,
    file_path: &Path,
    size: u32,
    interp: &str,
    video_time: Option<u32>,
) -> ThumbResult {
    let ext = media_extension(file_path);
    if !is_media_ext(&ext) {
        return Err(403u16);
    }

    let ext_path = crate::fs_ops::to_extended_path(file_path);
    let meta = fs::metadata(&ext_path).map_err(|_| 404u16)?;
    let is_cloud_only = crate::fs_ops::skip_cloud_placeholders_enabled()
        && crate::fs_ops::is_cloud_placeholder_meta(&meta);
    let mtime_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let cache_interp = if is_video_ext(&ext) { "video" } else { interp };
    let key = cache_key(
        &file_path.to_string_lossy(),
        meta.len(),
        mtime_ms,
        size,
        cache_interp,
        video_time,
    );

    if let Ok(mut guard) = mem_cache().lock() {
        if let Some((bytes, mime)) = guard.get(&key) {
            return Ok((bytes, mime));
        }
    }

    let cached_path = cache_dir.join(&key);

    if let Ok(bytes) = fs::read(&cached_path) {
        refresh_disk_cache_mtime_if_stale(&cached_path);
        crate::thumb_manifest::record(file_path, &key);
        let bytes: Arc<[u8]> = Arc::from(bytes);
        if let Ok(mut guard) = mem_cache().lock() {
            guard.insert(key.clone(), Arc::clone(&bytes), "image/jpeg");
        }
        return Ok((bytes, "image/jpeg"));
    }

    // OneDrive 等云端占位文件：只尝试读取 Windows Shell 本地缓存缩略图，绝不直接读原文件触发自动下载。
    if is_cloud_only {
        let rgb_raw = extract_shell_thumbnail_rgb(file_path, size, true)?;
        let img = image::DynamicImage::ImageRgb8(rgb_raw);
        let rgb = resize_rgb_fast(&img, size, interp)?;
        let mut out = Vec::new();
        let mut encoder = JpegEncoder::new_with_quality(Cursor::new(&mut out), 85);
        encoder.encode_image(&rgb).map_err(|_| 500u16)?;
        let out: Arc<[u8]> = Arc::from(out);
        crate::thumb_manifest::record(file_path, &key);
        if let Ok(mut guard) = mem_cache().lock() {
            guard.insert(key, Arc::clone(&out), "image/jpeg");
        }
        write_thumbnail_to_disk_async(cache_dir, &cached_path, Arc::clone(&out));
        return Ok((out, "image/jpeg"));
    }

    if is_video_ext(&ext) {
        let (rgb_raw, from_shell) = match video_time {
            // 指定时间：优先让 Media Foundation 在目标位置解码一帧；
            // 编码不支持 / MF 不可用时回退到 Windows Shell 推荐帧。
            Some(seconds) => match extract_video_frame_at(file_path, seconds) {
                Ok(frame) => (frame, false),
                Err(_) => (extract_shell_thumbnail_rgb(file_path, size, false)?, true),
            },
            None => (extract_shell_thumbnail_rgb(file_path, size, false)?, true),
        };
        let rgb_raw = apply_video_rotation(
            rgb_raw,
            video_orientation_degrees(file_path),
            from_shell,
        );
        let img = image::DynamicImage::ImageRgb8(rgb_raw);
        let rgb = resize_rgb_fast(&img, size, interp)?;

        let mut out = Vec::new();
        let mut encoder = JpegEncoder::new_with_quality(Cursor::new(&mut out), 85);
        encoder.encode_image(&rgb).map_err(|_| 500u16)?;
        let out: Arc<[u8]> = Arc::from(out);

        crate::thumb_manifest::record(file_path, &key);
        if let Ok(mut guard) = mem_cache().lock() {
            guard.insert(key, Arc::clone(&out), "image/jpeg");
        }
        write_thumbnail_to_disk_async(cache_dir, &cached_path, Arc::clone(&out));
        return Ok((out, "image/jpeg"));
    }

    let decode_attempt = (|| -> ThumbResult {
        // 现代照片（HEIC/HEIF/AVIF）与相机 RAW 直接走 Windows Shell 缩略图通道，
        // 只要系统安装了微软 HEIF/AVIF/Raw 扩展即可出图；其它格式解码失败时也统一兜底。
        let rgb = if crate::fs_ops::is_shell_fallback_image_ext(&ext) {
            let shell_rgb = extract_shell_thumbnail_rgb(file_path, size, false)?;
            let dynamic = image::DynamicImage::ImageRgb8(shell_rgb);
            resize_rgb_fast(&dynamic, size, interp)?
        } else {
            // JPEG 先尝试「缩放解码」：大图解码量能降到 1/16 ~ 1/4
            let fast_rgb = if ext == "jpg" || ext == "jpeg" || ext == "jfif" {
                decode_jpeg_scaled(&ext_path, size)
            } else {
                None
            };

            if let Some(scaled) = fast_rgb {
                let dynamic = image::DynamicImage::ImageRgb8(scaled);
                resize_rgb_fast(&dynamic, size, interp)?
            } else {
                let native_res = (|| -> Result<image::RgbImage, u16> {
                    let mut reader = ImageReader::open(&ext_path)
                        .map_err(|_| 404u16)?
                        .with_guessed_format()
                        .map_err(|_| 415u16)?;

                    // 非 JPEG 走通用解码器前先加限制，防止超大尺寸/解压炸弹把内存打满
                    reader.limits(decode_limits());
                    let mut decoder = reader.into_decoder().map_err(|_| 415u16)?;
                    let orientation = decoder.orientation().ok();
                    let mut img =
                        image::DynamicImage::from_decoder(decoder).map_err(|_| 415u16)?;
                    if let Some(orient) = orientation {
                        img.apply_orientation(orient);
                    }
                    resize_rgb_fast(&img, size, interp)
                })();

                match native_res {
                    Ok(img) => img,
                    Err(415) => {
                        let shell_rgb = extract_shell_thumbnail_rgb(file_path, size, false)?;
                        let dynamic = image::DynamicImage::ImageRgb8(shell_rgb);
                        resize_rgb_fast(&dynamic, size, interp)?
                    }
                    Err(code) => return Err(code),
                }
            }
        };

        let mut out = Vec::new();
        let mut encoder = JpegEncoder::new_with_quality(Cursor::new(&mut out), 85);
        encoder.encode_image(&rgb).map_err(|_| 500u16)?;
        let out: Arc<[u8]> = Arc::from(out);

        crate::thumb_manifest::record(file_path, &key);
        if let Ok(mut guard) = mem_cache().lock() {
            guard.insert(key.clone(), Arc::clone(&out), "image/jpeg");
        }
        write_thumbnail_to_disk_async(cache_dir, &cached_path, Arc::clone(&out));

        Ok((out, "image/jpeg"))
    })();

    decode_attempt
}

pub fn handle_thumb_request(
    app: &AppHandle,
    request: http::Request<Vec<u8>>,
    responder: tauri::UriSchemeResponder,
) {
    let query = request.uri().query().unwrap_or("").to_string();
    let (maybe_path, size, req_gen, interp, video_time) = parse_query(&query);

    if let Some(g) = req_gen {
        if g != current_generation() {
            responder.respond(http_response(204, "text/plain", Vec::new()));
            return;
        }
    }

    let Some(raw_path) = maybe_path else {
        responder.respond(http_response(400, "text/plain", b"Missing path".to_vec()));
        return;
    };

    // 协议入口先做白名单校验：非媒体扩展名直接 403，绝不读取任意文件
    let requested_ext = media_extension(Path::new(&raw_path));
    if !is_media_ext(&requested_ext) {
        responder.respond(http_response(
            403,
            "text/plain",
            b"Forbidden media type".to_vec(),
        ));
        return;
    }

    let cache_dir: PathBuf = crate::app_paths::thumb_cache_dir(app);

    let semaphore = if is_video_ext(&requested_ext) {
        get_video_semaphore()
    } else {
        get_image_semaphore()
    };
    tauri::async_runtime::spawn(async move {
        // Fast-path cache hit without waiting on decode semaphore
        let path_for_cache = raw_path.clone();
        let cache_dir_for_check = cache_dir.clone();
        let interp_for_check = interp.clone();
        let fast_check = tokio::task::spawn_blocking(move || {
            try_read_cached_thumbnail(
                &cache_dir_for_check,
                Path::new(&path_for_cache),
                size,
                &interp_for_check,
                video_time,
            )
        })
        .await;

        let (cached_hit, flight_key) = match fast_check {
            Ok(Ok(value)) => value,
            Ok(Err(code)) => {
                responder.respond(http_response(
                    code,
                    "text/plain",
                    b"Thumbnail error".to_vec(),
                ));
                return;
            }
            Err(_) => {
                responder.respond(http_response(500, "text/plain", b"Join error".to_vec()));
                return;
            }
        };
        if let Some((bytes, mime, _)) = cached_hit {
            responder.respond(http_response(200, mime, bytes.to_vec()));
            return;
        }
        let Some(flight_key) = flight_key else {
            responder.respond(http_response(
                500,
                "text/plain",
                b"Missing cache key".to_vec(),
            ));
            return;
        };

        // Singleflight：同一个缓存 key 只允许一个 leader 解码，其余请求订阅同一结果。
        let (leader_tx, follower_rx) = {
            let mut flights = thumb_flights().lock().unwrap_or_else(|e| e.into_inner());
            if let Some(tx) = flights.get(&flight_key) {
                (None, Some(tx.subscribe()))
            } else {
                let (tx, _) = watch::channel(None);
                flights.insert(flight_key.clone(), tx.clone());
                (Some(tx), None)
            }
        };

        let result: ThumbResult = if let Some(mut rx) = follower_rx {
            loop {
                if let Some(result) = rx.borrow().clone() {
                    break result;
                }
                if rx.changed().await.is_err() {
                    break Err(500u16);
                }
            }
        } else {
            let Some(tx) = leader_tx else {
                responder.respond(http_response(500, "text/plain", b"Flight error".to_vec()));
                return;
            };
            let guard = ThumbFlightGuard {
                key: flight_key.clone(),
            };
            let result = async {
                let Ok(_permit) = semaphore.acquire_owned().await else {
                    return Err(500u16);
                };

                // Re-check generation right after acquiring permit so stale folders cancel instantly
                if let Some(g) = req_gen {
                    if g != current_generation() {
                        return Err(204u16);
                    }
                }

                match tokio::task::spawn_blocking(move || {
                    decode_and_cache_thumbnail(
                        &cache_dir,
                        Path::new(&raw_path),
                        size,
                        &interp,
                        video_time,
                    )
                })
                .await
                {
                    Ok(inner) => inner,
                    Err(_) => Err(500u16),
                }
            }
            .await;
            let _ = tx.send(Some(result.clone()));
            drop(guard);
            result
        };

        match result {
            Ok((bytes, mime)) => {
                responder.respond(http_response(200, mime, bytes.to_vec()));
            }
            Err(code) => {
                let body = if code == 204 {
                    Vec::new()
                } else {
                    b"Thumbnail error".to_vec()
                };
                responder.respond(http_response(code, "text/plain", body));
            }
        }
    });
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct CacheInfo {
    pub file_count: usize,
    pub total_bytes: u64,
}

#[tauri::command]
pub async fn get_thumbnail_cache_info(app: AppHandle) -> Result<CacheInfo, String> {
    let cache_dir = crate::app_paths::thumb_cache_dir(&app);

    tokio::task::spawn_blocking(move || {
        let mut file_count = 0usize;
        let mut total_bytes = 0u64;
        if let Ok(rd) = fs::read_dir(&cache_dir) {
            for entry in rd.flatten() {
                if let Ok(meta) = entry.metadata() {
                    if meta.is_file() {
                        file_count += 1;
                        total_bytes += meta.len();
                    }
                }
            }
        }
        Ok(CacheInfo {
            file_count,
            total_bytes,
        })
    })
    .await
    .map_err(|e| format!("读取缓存信息失败: {}", e))?
}

#[tauri::command]
pub async fn clear_thumbnail_cache(app: AppHandle) -> Result<(), String> {
    clear_memory_cache();
    crate::thumb_manifest::clear();
    let cache_dir = crate::app_paths::thumb_cache_dir(&app);

    tokio::task::spawn_blocking(move || {
        if let Ok(rd) = fs::read_dir(&cache_dir) {
            for entry in rd.flatten() {
                let p = entry.path();
                if p.is_file() {
                    let _ = fs::remove_file(p);
                }
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("清空缓存失败: {}", e))?
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct PruneResult {
    pub removed_count: usize,
    pub freed_bytes: u64,
    pub remaining_count: usize,
    pub remaining_bytes: u64,
}

fn prune_thumbnail_cache_sync(cache_dir: &Path, max_bytes: u64) -> Result<PruneResult, String> {
    if max_bytes == 0 {
        let mut count = 0usize;
        let mut total = 0u64;
        if let Ok(rd) = fs::read_dir(cache_dir) {
            for entry in rd.flatten() {
                if let Ok(meta) = entry.metadata() {
                    if meta.is_file() {
                        count += 1;
                        total += meta.len();
                    }
                }
            }
        }
        return Ok(PruneResult {
            removed_count: 0,
            freed_bytes: 0,
            remaining_count: count,
            remaining_bytes: total,
        });
    }

    let mut items: Vec<(PathBuf, u64, std::time::SystemTime)> = Vec::new();
    let mut total_bytes: u64 = 0;

    if let Ok(rd) = fs::read_dir(cache_dir) {
        for entry in rd.flatten() {
            let p = entry.path();
            let is_tmp = p
                .file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.starts_with("tmp_"))
                .unwrap_or(false);
            if is_tmp {
                continue;
            }
            if let Ok(meta) = entry.metadata() {
                if meta.is_file() {
                    let len = meta.len();
                    let mtime = meta.modified().unwrap_or(UNIX_EPOCH);
                    total_bytes += len;
                    items.push((p, len, mtime));
                }
            }
        }
    }

    if total_bytes <= max_bytes {
        return Ok(PruneResult {
            removed_count: 0,
            freed_bytes: 0,
            remaining_count: items.len(),
            remaining_bytes: total_bytes,
        });
    }

    items.sort_by_key(|(_, _, mtime)| *mtime);

    let mut removed_count = 0usize;
    let mut freed_bytes = 0u64;
    let total_items = items.len();
    let mut removed_keys: HashSet<String> = HashSet::new();

    for (p, len, _) in items {
        if total_bytes <= max_bytes {
            break;
        }
        if fs::remove_file(&p).is_ok() {
            total_bytes = total_bytes.saturating_sub(len);
            freed_bytes += len;
            removed_count += 1;
            if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                removed_keys.insert(name.to_string());
            }
        }
    }

    if !removed_keys.is_empty() {
        crate::thumb_manifest::remove_cache_keys(&removed_keys);
    }

    Ok(PruneResult {
        removed_count,
        freed_bytes,
        remaining_count: total_items.saturating_sub(removed_count),
        remaining_bytes: total_bytes,
    })
}

/// 删除文件 / 文件夹后同步从内存 LRU 与反向映射移除缩略图，并在后台线程清理磁盘 `.jpg`，
/// 不阻塞删除操作本身。
pub fn evict_thumbnails_for_paths(cache_dir: PathBuf, deleted_paths: &[String]) -> usize {
    let keys = evict_thumbnails_in_memory(deleted_paths);
    let count = keys.len();
    if count > 0 {
        std::thread::Builder::new()
            .name("folio-thumb-evict".into())
            .spawn(move || {
                for key in keys {
                    let _ = fs::remove_file(cache_dir.join(&key));
                }
            })
            .ok();
    }
    count
}

fn evict_thumbnails_in_memory(deleted_paths: &[String]) -> Vec<String> {
    let keys = crate::thumb_manifest::remove_paths(deleted_paths);
    if keys.is_empty() {
        return keys;
    }
    thumb_write_queue().evict_keys(&keys);
    if let Ok(mut guard) = mem_cache().lock() {
        for key in &keys {
            guard.remove(key);
        }
    }
    keys
}

#[cfg(test)]
pub(crate) fn evict_thumbnails_for_paths_sync(cache_dir: &Path, deleted_paths: &[String]) -> usize {
    let keys = evict_thumbnails_in_memory(deleted_paths);
    for key in &keys {
        let _ = fs::remove_file(cache_dir.join(key));
    }
    keys.len()
}

#[tauri::command]
pub async fn prune_thumbnail_cache(app: AppHandle, max_mb: u64) -> Result<PruneResult, String> {
    let cache_dir = crate::app_paths::thumb_cache_dir(&app);

    let max_bytes = max_mb.saturating_mul(1024 * 1024);
    tokio::task::spawn_blocking(move || prune_thumbnail_cache_sync(&cache_dir, max_bytes))
        .await
        .map_err(|e| format!("整理缓存失败: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn scaled_jpeg_decode_downscales_and_keeps_aspect() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("folio_thumb_test_{}", nanos));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("big.jpg");

        let mut img = image::RgbImage::new(1600, 1000);
        for (x, y, pixel) in img.enumerate_pixels_mut() {
            *pixel = image::Rgb([(x % 251) as u8, (y % 241) as u8, 128]);
        }
        img.save_with_format(&path, image::ImageFormat::Jpeg)
            .unwrap();

        let out = decode_jpeg_scaled(&path, 320).expect("scaled decode failed");
        // 解码器按 1/8..1 缩放，输出至少覆盖请求尺寸，随后还会被精确缩放
        assert!(out.width() <= 640, "width {}", out.width());
        assert!(out.height() <= 640, "height {}", out.height());
        let ratio = out.width() as f32 / out.height() as f32;
        assert!((ratio - 1.6).abs() < 0.05, "aspect ratio {}", ratio);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_non_media_extensions_and_oversized_svg() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("folio_thumb_guard_{}", nanos));
        fs::create_dir_all(&dir).unwrap();

        let ini = dir.join("secret.ini");
        fs::write(&ini, b"[private]\npassword=1").unwrap();
        assert_eq!(
            try_read_cached_thumbnail(&dir, &ini, 480, "bicubic", None).unwrap_err(),
            403
        );

        let txt = dir.join("secret.txt");
        fs::write(&txt, b"hello").unwrap();
        assert_eq!(
            try_read_cached_thumbnail(&dir, &txt, 480, "bicubic", None).unwrap_err(),
            403
        );
        assert_eq!(
            decode_and_cache_thumbnail(&dir, &ini, 480, "bicubic", None).unwrap_err(),
            403
        );

        // 白名单内的媒体扩展名不会被 403 拦截（含现代照片 HEIC/AVIF 与相机 RAW）
        assert!(is_media_ext("jpg"));
        assert!(is_media_ext("heic"));
        assert!(is_media_ext("avif"));
        assert!(is_media_ext("dng"));
        assert!(is_media_ext("cr2"));
        assert!(is_media_ext("nef"));
        assert!(is_media_ext("arw"));
        assert!(is_media_ext("mp4"));
        assert!(!is_media_ext("ini"));
        assert!(!is_media_ext(""));

        let huge_svg = dir.join("huge.svg");
        let file = fs::File::create(&huge_svg).unwrap();
        file.set_len(SVG_MAX_BYTES + 1).unwrap();
        drop(file);
        assert_eq!(
            try_read_cached_thumbnail(&dir, &huge_svg, 480, "bicubic", None).unwrap_err(),
            413
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn error_responses_use_no_store_cache() {
        let ok = http_response(200, "image/jpeg", vec![1, 2, 3]);
        assert_eq!(
            ok.headers().get("cache-control").unwrap().to_str().unwrap(),
            "private, max-age=300"
        );

        for status in [204u16, 403, 415, 422, 413, 500] {
            let resp = http_response(status, "text/plain", Vec::new());
            assert_eq!(
                resp.headers()
                    .get("cache-control")
                    .unwrap()
                    .to_str()
                    .unwrap(),
                "no-store",
                "status {}",
                status
            );
        }
    }

    #[test]
    fn mem_cache_evicts_least_recently_used_not_fifo() {
        let mut cache = ThumbMemCache::with_capacity(16);
        let bytes = |v: u8| -> Arc<[u8]> { Arc::from(vec![v; 4]) };
        cache.insert("a".to_string(), bytes(1), "image/jpeg");
        cache.insert("b".to_string(), bytes(2), "image/jpeg");
        cache.insert("c".to_string(), bytes(3), "image/jpeg");

        // 命中 a 后 a 变成最新，真正的 LRU 是 b。
        assert!(cache.get("a").is_some());
        cache.insert("d".to_string(), bytes(4), "image/jpeg");
        cache.insert("e".to_string(), bytes(5), "image/jpeg");

        assert!(cache.get("a").is_some(), "命中过的 a 不应被优先淘汰");
        assert!(cache.get("b").is_none(), "b 才是最早未使用的 key");

        // c 命中后，再插入 f 时被淘汰的应是最久未使用的 d。
        assert!(cache.get("c").is_some());
        cache.insert("f".to_string(), bytes(6), "image/jpeg");
        assert!(cache.get("a").is_some());
        assert!(cache.get("d").is_none());
        assert_eq!(cache.total_bytes, 16);
    }

    #[test]
    fn dynamic_disk_limit_disables_at_zero_and_prunes_to_85_percent() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("folio_limit_test_{}", nanos));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("a.jpg");
        fs::write(&file, vec![7u8; 1000]).unwrap();

        // 0 = 不限制：即使远超任何上限也不动文件
        assert!(prune_disk_cache_if_needed(&dir, 0).is_none());
        assert_eq!(fs::metadata(&file).unwrap().len(), 1000);
        // 未超限同样不动
        assert!(prune_disk_cache_if_needed(&dir, 2000).is_none());
        assert_eq!(fs::metadata(&file).unwrap().len(), 1000);

        set_disk_cache_limit_mb(256);
        assert_eq!(
            DISK_CACHE_LIMIT_BYTES.load(Ordering::Relaxed),
            256 * 1024 * 1024
        );
        set_disk_cache_limit_mb(1024);
        assert_eq!(
            DISK_CACHE_LIMIT_BYTES.load(Ordering::Relaxed),
            1024 * 1024 * 1024
        );

        // 上限 500 → 整理目标 425，1000 字节的旧文件被淘汰
        let res = prune_disk_cache_if_needed(&dir, 500).expect("应当触发整理");
        assert_eq!(res.remaining_bytes, 0);
        assert!(!file.exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_prune_thumbnail_cache_evicts_oldest() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("folio_prune_test_{}", nanos));
        fs::create_dir_all(&dir).unwrap();

        let p1 = dir.join("old.jpg");
        let p2 = dir.join("mid.jpg");
        let p3 = dir.join("new.jpg");

        fs::write(&p1, vec![1u8; 600]).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(30));
        fs::write(&p2, vec![2u8; 600]).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(30));
        fs::write(&p3, vec![3u8; 600]).unwrap();

        // Limit 1000 bytes -> must evict oldest(s) until <= 1000 bytes (leaves only new.jpg = 600 bytes)
        let res = prune_thumbnail_cache_sync(&dir, 1000).expect("prune failed");
        assert_eq!(res.removed_count, 2);
        assert_eq!(res.freed_bytes, 1200);
        assert_eq!(res.remaining_count, 1);
        assert_eq!(res.remaining_bytes, 600);
        assert!(!p1.exists());
        assert!(!p2.exists());
        assert!(p3.exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn video_thumbnail_time_is_part_of_cache_key() {
        let auto = cache_key("C:\\video.mp4", 100, 200, 480, "video", None);
        let at_zero = cache_key("C:\\video.mp4", 100, 200, 480, "video", Some(0));
        let at_five = cache_key("C:\\video.mp4", 100, 200, 480, "video", Some(5));
        assert_ne!(auto, at_zero);
        assert_ne!(at_zero, at_five);
        assert_eq!(
            at_five,
            cache_key("C:\\video.mp4", 100, 200, 480, "video", Some(5))
        );
    }

    #[test]
    fn extract_video_frame_at_env_sample() {
        // 手动验证：设置 FOLIO_TEST_VIDEO 指向一个本地视频后运行该测试。
        // CI / 普通用户没有样本时直接跳过，不影响测试套件。
        let Ok(path) = std::env::var("FOLIO_TEST_VIDEO") else {
            return;
        };
        let seconds = std::env::var("FOLIO_TEST_VIDEO_TIME")
            .ok()
            .and_then(|value| value.parse::<u32>().ok())
            .unwrap_or(1);
        let frame = extract_video_frame_at(Path::new(&path), seconds)
            .expect("decode frame at requested second");
        assert!(frame.width() > 0 && frame.height() > 0);
        if let Ok(out) = std::env::var("FOLIO_TEST_VIDEO_OUT") {
            let _ = frame.save(out);
        }
    }

    #[test]
    fn decode_video_thumbnail_at_time_env_sample() {
        let Ok(path) = std::env::var("FOLIO_TEST_VIDEO") else {
            return;
        };
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("folio_video_thumb_{}", nanos));
        fs::create_dir_all(&dir).unwrap();
        let (bytes, mime) =
            decode_and_cache_thumbnail(&dir, Path::new(&path), 320, "bicubic", Some(3))
                .expect("decode video thumbnail at 3s");
        assert_eq!(mime, "image/jpeg");
        assert!(bytes.len() > 512);
        let image = image::load_from_memory(&bytes).expect("valid jpeg");
        assert!(image.width() <= 320 && image.height() <= 320);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn video_rotation_rotates_clockwise_and_keeps_shell_portrait() {
        let landscape = image::RgbImage::from_pixel(4, 2, image::Rgb([1, 2, 3]));
        let rotated = apply_video_rotation(landscape.clone(), 90, false);
        assert_eq!((rotated.width(), rotated.height()), (2, 4));
        // Shell 已经给出竖图时不再二次旋转。
        let portrait = image::RgbImage::from_pixel(2, 4, image::Rgb([1, 2, 3]));
        let untouched = apply_video_rotation(portrait, 90, true);
        assert_eq!((untouched.width(), untouched.height()), (2, 4));
    }

    #[test]
    fn video_orientation_env_sample() {
        let Ok(path) = std::env::var("FOLIO_TEST_VIDEO") else {
            return;
        };
        let degrees = video_orientation_degrees(Path::new(&path));
        eprintln!("video orientation for {path}: {degrees} degrees");
        let frame = extract_video_frame_at(Path::new(&path), 0).expect("decode frame at 0s");
        let rotated = apply_video_rotation(frame, degrees, false);
        assert!(rotated.width() > 0 && rotated.height() > 0);
        if let Ok(out) = std::env::var("FOLIO_TEST_VIDEO_OUT") {
            let _ = rotated.save(out);
        }
    }

    #[test]
    fn decode_video_thumbnail_auto_env_sample() {
        let Ok(path) = std::env::var("FOLIO_TEST_VIDEO") else {
            return;
        };
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("folio_video_auto_{}", nanos));
        fs::create_dir_all(&dir).unwrap();
        let (bytes, _mime) =
            decode_and_cache_thumbnail(&dir, Path::new(&path), 320, "bicubic", None)
                .expect("decode auto video thumbnail");
        let image = image::load_from_memory(&bytes).expect("valid jpeg");
        eprintln!("auto thumbnail size: {}x{}", image.width(), image.height());
        if let Ok(out) = std::env::var("FOLIO_TEST_VIDEO_OUT") {
            let _ = bytes; // 保存旋转后的 JPEG 由调用方按需处理
            let _ = fs::write(out, &bytes);
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn thumb_write_queue_writes_in_background() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("folio_write_queue_{}", nanos));
        fs::create_dir_all(&dir).unwrap();
        let target = dir.join("thumb.jpg");
        let payload: Arc<[u8]> = Arc::from(vec![9u8; 32].into_boxed_slice());

        let queue = ThumbWriteQueue::spawn(4, 1);
        queue.enqueue(&dir, &target, Arc::clone(&payload));

        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while queue.stats().completed == 0 && std::time::Instant::now() < deadline {
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert_eq!(fs::read(&target).unwrap(), &payload[..]);

        let stats = queue.stats();
        assert_eq!(stats.completed, 1);
        assert_eq!(stats.pending, 0);
        assert_eq!(stats.dropped, 0);
        assert_eq!(stats.capacity, 4);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn thumb_write_queue_drops_without_blocking_when_full() {
        let queue = ThumbWriteQueue::spawn(1, 0);
        let dir = Path::new("unused-cache-dir");
        let target = Path::new("unused-thumb.jpg");
        let payload: Arc<[u8]> = Arc::from(vec![1u8; 8].into_boxed_slice());

        queue.enqueue(dir, target, Arc::clone(&payload));
        queue.enqueue(dir, target, Arc::clone(&payload));

        let stats = queue.stats();
        assert_eq!(stats.pending, 1, "第一张排队后应等待写入");
        assert_eq!(stats.dropped, 1, "队列满时第二张应被丢弃而非阻塞");
        assert_eq!(stats.completed, 0);
    }

    #[test]
    fn thumb_write_job_is_skipped_after_cache_invalidation() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("folio_write_epoch_{}", nanos));
        fs::create_dir_all(&dir).unwrap();
        let target = dir.join("stale.jpg");
        let payload: Arc<[u8]> = Arc::from(vec![3u8; 8].into_boxed_slice());

        let epoch = AtomicU64::new(0);
        let evicted_before = Mutex::new(HashMap::new());
        let pending = AtomicU64::new(1);
        let completed = AtomicU64::new(0);
        let dropped = AtomicU64::new(0);
        let job = ThumbWriteJob {
            cache_dir: dir.clone(),
            target: target.clone(),
            key: "stale.jpg".to_string(),
            bytes: payload,
            epoch: 0,
            seq: 1,
        };

        // 清空 / 迁移缓存后 epoch 前进：旧目录的排队写入必须被丢弃。
        epoch.fetch_add(1, Ordering::SeqCst);
        process_thumb_write_job(job, &epoch, &evicted_before, &pending, &completed, &dropped);

        assert!(!target.exists());
        assert_eq!(completed.load(Ordering::Relaxed), 0);
        assert_eq!(dropped.load(Ordering::Relaxed), 1);
        assert_eq!(pending.load(Ordering::Relaxed), 0);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn thumb_write_job_is_skipped_when_key_evicted_before_flush() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("folio_write_evict_{}", nanos));
        fs::create_dir_all(&dir).unwrap();
        let target = dir.join("deleted_480.jpg");
        let payload: Arc<[u8]> = Arc::from(vec![5u8; 16].into_boxed_slice());

        let epoch = AtomicU64::new(0);
        let evicted_before = Mutex::new(HashMap::from([("deleted_480.jpg".to_string(), 10u64)]));
        let pending = AtomicU64::new(1);
        let completed = AtomicU64::new(0);
        let dropped = AtomicU64::new(0);
        let job = ThumbWriteJob {
            cache_dir: dir.clone(),
            target: target.clone(),
            key: "deleted_480.jpg".to_string(),
            bytes: payload,
            epoch: 0,
            seq: 5,
        };

        process_thumb_write_job(job, &epoch, &evicted_before, &pending, &completed, &dropped);
        assert!(!target.exists());
        assert_eq!(dropped.load(Ordering::Relaxed), 1);
        assert_eq!(completed.load(Ordering::Relaxed), 0);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn evict_thumbnails_removes_memory_and_disk_entries_for_deleted_file_and_folder() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("folio_thumb_evict_e2e_{}", nanos));
        let cache_dir = root.join("cache");
        let album_dir = root.join("album");
        let keep_dir = root.join("album2");
        fs::create_dir_all(&cache_dir).unwrap();
        fs::create_dir_all(&album_dir).unwrap();
        fs::create_dir_all(&keep_dir).unwrap();

        let img_a = album_dir.join("a.jpg");
        let img_b = album_dir.join("b.jpg");
        let img_keep = keep_dir.join("c.jpg");
        for path in [&img_a, &img_b, &img_keep] {
            let img = image::RgbImage::from_pixel(64, 64, image::Rgb([120, 140, 160]));
            img.save_with_format(path, image::ImageFormat::Jpeg)
                .unwrap();
        }

        // 生成缩略图并直接落盘模拟缓存命中状态
        let make_key = |p: &Path, sz: u32| {
            let meta = fs::metadata(p).unwrap();
            let mtime = meta
                .modified()
                .unwrap()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_millis();
            cache_key(&p.to_string_lossy(), meta.len(), mtime, sz, "bicubic", None)
        };
        let key_a_480 = make_key(&img_a, 480);
        let key_a_256 = make_key(&img_a, 256);
        let key_b_480 = make_key(&img_b, 480);
        let key_keep = make_key(&img_keep, 480);

        for (src, key) in [
            (&img_a, &key_a_480),
            (&img_a, &key_a_256),
            (&img_b, &key_b_480),
            (&img_keep, &key_keep),
        ] {
            fs::write(cache_dir.join(key), b"fake-jpeg").unwrap();
            crate::thumb_manifest::record(src, key);
            mem_cache()
                .lock()
                .unwrap()
                .insert(key.clone(), Arc::from(b"fake-jpeg".as_slice()), "image/jpeg");
        }

        // 1. 删除单个文件：清除它的全部尺寸缩略图（内存 + 磁盘）
        let removed_a = evict_thumbnails_for_paths_sync(
            &cache_dir,
            &[img_a.to_string_lossy().to_string()],
        );
        assert_eq!(removed_a, 2);
        assert!(!cache_dir.join(&key_a_480).exists());
        assert!(!cache_dir.join(&key_a_256).exists());
        assert!(mem_cache().lock().unwrap().get(&key_a_480).is_none());
        assert!(cache_dir.join(&key_b_480).exists());
        assert!(cache_dir.join(&key_keep).exists());

        // 2. 删除整个文件夹：清除子树下剩余文件缩略图，但不影响同名长前缀目录 album2
        let removed_dir = evict_thumbnails_for_paths_sync(
            &cache_dir,
            &[album_dir.to_string_lossy().to_string()],
        );
        assert_eq!(removed_dir, 1);
        assert!(!cache_dir.join(&key_b_480).exists());
        assert!(mem_cache().lock().unwrap().get(&key_b_480).is_none());
        assert!(cache_dir.join(&key_keep).exists());
        assert!(mem_cache().lock().unwrap().get(&key_keep).is_some());

        // 清理测试残留
        evict_thumbnails_for_paths_sync(&cache_dir, &[keep_dir.to_string_lossy().to_string()]);
        let _ = fs::remove_dir_all(&root);
    }
}
