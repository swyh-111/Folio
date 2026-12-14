use serde::Serialize;
use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_double, c_int, c_void};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Once};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewWindow};

#[derive(Debug, Clone, Serialize)]
pub struct MpvStatus {
    pub available: bool,
    pub dll_path: Option<String>,
    pub exe_dir: Option<String>,
}

/// 用户可配置的 mpv 选项；通过 `mpv_set_config` IPC 更新。
#[derive(Debug, Clone, Default, Serialize)]
pub struct MpvConfig {
    /// 自定义 libmpv DLL 路径：可以是 DLL 文件本身，也可以是包含 DLL 的目录。
    pub custom_dll_path: Option<String>,
    /// 是否在 release 下也写 mpv-debug.log（debug 构建默认开启）。
    pub debug_log: bool,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct MpvStateEvent {
    /// 每次 loadfile 生成的单调递增代号；前端用它丢弃旧视频残留的事件。
    pub load_id: u64,
    pub playing: bool,
    pub time_pos: f64,
    pub duration: f64,
    pub eof_reached: bool,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub video_codec: Option<String>,
    pub hwdec_current: Option<String>,
    pub audio_codec: Option<String>,
    pub fps: Option<f64>,
    pub bitrate_kbps: Option<u32>,
    pub pixel_format: Option<String>,
    pub gamma: Option<String>,
    pub error: Option<String>,
    pub file_loaded: bool,
    pub vo_configured: bool,
}

/// 高频播放进度事件：与低频 `mpv-state` 分离，避免进度更新触发整块状态重绘。
#[derive(Debug, Clone, Serialize)]
pub struct MpvTimeEvent {
    pub load_id: u64,
    pub time_pos: f64,
    pub duration: f64,
}

#[repr(C)]
struct MpvEvent {
    event_id: c_int,
    error: c_int,
    reply_userdata: u64,
    data: *mut c_void,
}

#[repr(C)]
struct MpvEventProperty {
    name: *const c_char,
    format: c_int,
    data: *mut c_void,
}

#[repr(C)]
struct MpvEventEndFile {
    reason: c_int,
    error: c_int,
    playlist_entry_id: i64,
}

const MPV_EVENT_SHUTDOWN: c_int = 1;
const MPV_EVENT_END_FILE: c_int = 7;
const MPV_EVENT_FILE_LOADED: c_int = 8;
const MPV_EVENT_PROPERTY_CHANGE: c_int = 22;

const MPV_FORMAT_STRING: c_int = 1;
const MPV_FORMAT_FLAG: c_int = 3;
const MPV_FORMAT_INT64: c_int = 4;
const MPV_FORMAT_DOUBLE: c_int = 5;

const MPV_END_FILE_REASON_ERROR: c_int = 4;

type FnMpvCreate = unsafe extern "C" fn() -> *mut c_void;
type FnMpvInitialize = unsafe extern "C" fn(ctx: *mut c_void) -> c_int;
type FnMpvTerminateDestroy = unsafe extern "C" fn(ctx: *mut c_void);
type FnMpvSetOption = unsafe extern "C" fn(
    ctx: *mut c_void,
    name: *const c_char,
    format: c_int,
    data: *mut c_void,
) -> c_int;
type FnMpvSetOptionString =
    unsafe extern "C" fn(ctx: *mut c_void, name: *const c_char, data: *const c_char) -> c_int;
type FnMpvCommand = unsafe extern "C" fn(ctx: *mut c_void, args: *const *const c_char) -> c_int;
type FnMpvSetPropertyString =
    unsafe extern "C" fn(ctx: *mut c_void, name: *const c_char, data: *const c_char) -> c_int;
type FnMpvObserveProperty = unsafe extern "C" fn(
    ctx: *mut c_void,
    reply_userdata: u64,
    name: *const c_char,
    format: c_int,
) -> c_int;
type FnMpvWaitEvent = unsafe extern "C" fn(ctx: *mut c_void, timeout: c_double) -> *mut MpvEvent;
type FnMpvFree = unsafe extern "C" fn(data: *mut c_void);

struct MpvLib {
    #[cfg(windows)]
    _module: isize,
    mpv_create: FnMpvCreate,
    mpv_initialize: FnMpvInitialize,
    mpv_terminate_destroy: FnMpvTerminateDestroy,
    mpv_set_option: FnMpvSetOption,
    mpv_set_option_string: FnMpvSetOptionString,
    mpv_command: FnMpvCommand,
    mpv_set_property_string: FnMpvSetPropertyString,
    mpv_observe_property: FnMpvObserveProperty,
    mpv_wait_event: FnMpvWaitEvent,
    _mpv_free: FnMpvFree,
}

unsafe impl Send for MpvLib {}
unsafe impl Sync for MpvLib {}

impl MpvLib {
    #[cfg(windows)]
    fn load(dll_path: &Path) -> Result<Self, String> {
        use std::os::windows::ffi::OsStrExt;
        use windows::core::PCWSTR;
        use windows::Win32::System::LibraryLoader::{
            GetProcAddress, LoadLibraryExW, LOAD_WITH_ALTERED_SEARCH_PATH,
        };

        let wide: Vec<u16> = dll_path
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let module =
            unsafe { LoadLibraryExW(PCWSTR(wide.as_ptr()), None, LOAD_WITH_ALTERED_SEARCH_PATH) }
                .map_err(|e| format!("加载 libmpv 失败: {}", e))?;

        unsafe fn sym<T>(
            module: windows::Win32::Foundation::HMODULE,
            name: &[u8],
        ) -> Result<T, String> {
            let proc =
                GetProcAddress(module, windows::core::PCSTR(name.as_ptr())).ok_or_else(|| {
                    format!(
                        "libmpv 缺少符号: {}",
                        String::from_utf8_lossy(name).trim_end_matches('\0')
                    )
                })?;
            Ok(std::mem::transmute_copy(&proc))
        }

        unsafe {
            Ok(Self {
                _module: module.0 as isize,
                mpv_create: sym(module, b"mpv_create\0")?,
                mpv_initialize: sym(module, b"mpv_initialize\0")?,
                mpv_terminate_destroy: sym(module, b"mpv_terminate_destroy\0")?,
                mpv_set_option: sym(module, b"mpv_set_option\0")?,
                mpv_set_option_string: sym(module, b"mpv_set_option_string\0")?,
                mpv_command: sym(module, b"mpv_command\0")?,
                mpv_set_property_string: sym(module, b"mpv_set_property_string\0")?,
                mpv_observe_property: sym(module, b"mpv_observe_property\0")?,
                mpv_wait_event: sym(module, b"mpv_wait_event\0")?,
                _mpv_free: sym(module, b"mpv_free\0")?,
            })
        }
    }

    #[cfg(not(windows))]
    fn load(_dll_path: &Path) -> Result<Self, String> {
        Err("当前仅支持 Windows libmpv".to_string())
    }
}

const LIBMPV_DLL_NAMES: [&str; 2] = ["libmpv-2.dll", "mpv-2.dll"];

/// 解析用户配置的 DLL 路径：文件直接用；目录则依次拼接常见的 DLL 文件名。
pub(crate) fn resolve_custom_dll_path(raw: Option<&str>) -> Option<PathBuf> {
    let raw = raw?.trim();
    if raw.is_empty() {
        return None;
    }
    let path = PathBuf::from(raw);
    if path.is_file() {
        return Some(path);
    }
    if path.is_dir() {
        for name in LIBMPV_DLL_NAMES {
            let candidate = path.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

pub fn find_libmpv_dll<R: Runtime>(
    app: &AppHandle<R>,
    custom_dll_path: Option<&str>,
) -> Option<PathBuf> {
    // 用户显式配置优先；配置无效时回退到原有探测列表
    if let Some(custom) = resolve_custom_dll_path(custom_dll_path) {
        return Some(custom);
    }

    let names = LIBMPV_DLL_NAMES;
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            for name in names {
                candidates.push(dir.join(name));
            }
        }
    }

    if let Ok(data_dir) = app.path().app_data_dir() {
        for name in names {
            candidates.push(data_dir.join(name));
        }
    }

    for dir in [
        r"D:\SVP4\mpv64",
        r"C:\Program Files\SVP 4\mpv64",
        r"C:\Program Files\mpv",
        r"C:\mpv",
    ] {
        let p = Path::new(dir);
        for name in names {
            candidates.push(p.join(name));
        }
    }

    if let Some(path_env) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_env) {
            for name in names {
                candidates.push(dir.join(name));
            }
        }
    }

    candidates.into_iter().find(|p| p.is_file())
}

#[cfg(windows)]
static REGISTER_CLASS_ONCE: Once = Once::new();

#[cfg(windows)]
unsafe extern "system" fn mpv_wnd_proc(
    hwnd: windows::Win32::Foundation::HWND,
    msg: u32,
    wparam: windows::Win32::Foundation::WPARAM,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::Win32::Foundation::LRESULT {
    use windows::Win32::Foundation::LRESULT;
    use windows::Win32::UI::WindowsAndMessaging::{HTTRANSPARENT, MA_NOACTIVATEANDEAT};

    unsafe {
        match msg {
            // 视频层只负责显示：所有鼠标命中测试都穿透给上层的 WebView2。
            0x0084 => LRESULT(HTTRANSPARENT as isize), // WM_NCHITTEST
            // 点击视频层不允许激活/抢走主窗口焦点，也不吞掉点击。
            0x0021 => LRESULT(MA_NOACTIVATEANDEAT as isize), // WM_MOUSEACTIVATE
            _ => windows::Win32::UI::WindowsAndMessaging::DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }
}

#[cfg(windows)]
fn create_mpv_child_hwnd<R: Runtime>(window: &WebviewWindow<R>) -> Result<isize, String> {
    use std::sync::mpsc;
    use windows::core::w;
    use windows::Win32::Foundation::{HWND, POINT, RECT};
    use windows::Win32::Graphics::Gdi::{ClientToScreen, GetStockObject, BLACK_BRUSH, HBRUSH};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, GetClientRect, RegisterClassW, WNDCLASSW, WS_CLIPSIBLINGS,
        WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT, WS_POPUP,
    };

    let parent_raw = window
        .hwnd()
        .map_err(|e| format!("获取窗口句柄失败: {}", e))?
        .0 as isize;

    let (tx, rx) = mpsc::channel();
    window
        .run_on_main_thread(move || {
            let res = unsafe {
                let hinstance = GetModuleHandleW(None).unwrap_or_default();
                let class_name = w!("FolioMpvSurface");
                REGISTER_CLASS_ONCE.call_once(|| {
                    let wc = WNDCLASSW {
                        lpfnWndProc: Some(mpv_wnd_proc),
                        hInstance: hinstance.into(),
                        lpszClassName: class_name,
                        hbrBackground: HBRUSH(GetStockObject(BLACK_BRUSH).0),
                        ..Default::default()
                    };
                    let _ = RegisterClassW(&wc);
                });

                let parent_hwnd = HWND(parent_raw as *mut c_void);
                let mut rect = RECT::default();
                let _ = GetClientRect(parent_hwnd, &mut rect);
                let mut pt = POINT {
                    x: rect.left,
                    y: rect.top,
                };
                let _ = ClientToScreen(parent_hwnd, &mut pt);
                let w = (rect.right - rect.left).max(1);
                let h = (rect.bottom - rect.top).max(1);

                CreateWindowExW(
                    WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT,
                    class_name,
                    w!("mpv-surface"),
                    WS_POPUP | WS_CLIPSIBLINGS,
                    pt.x,
                    pt.y,
                    w,
                    h,
                    // 关键：绝不能让主窗口成为 Owner。Owned popup 会被 DWM 强制排到
                    // WebView2 上方并吞掉工具栏/控制条的全部鼠标操作。
                    None,
                    None,
                    Some(hinstance.into()),
                    None,
                )
                .map(|h| h.0 as isize)
                .map_err(|e| format!("创建视频宿主窗口失败: {}", e))
            };
            let _ = tx.send(res);
        })
        .map_err(|e| format!("调度主线程失败: {}", e))?;

    rx.recv().map_err(|e| format!("接收窗口句柄失败: {}", e))?
}

#[cfg(not(windows))]
fn create_mpv_child_hwnd<R: Runtime>(_window: &WebviewWindow<R>) -> Result<isize, String> {
    Err("仅支持 Windows".to_string())
}

#[cfg(windows)]
fn sync_mpv_hwnd_bounds(parent_raw: isize, mpv_raw: isize, active_visible: bool) {
    use windows::Win32::Foundation::{HWND, POINT, RECT};
    use windows::Win32::Graphics::Gdi::ClientToScreen;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetClientRect, IsIconic, IsWindowVisible, SetWindowPos, ShowWindow, SWP_NOACTIVATE,
        SWP_NOOWNERZORDER, SWP_SHOWWINDOW, SW_HIDE,
    };
    if parent_raw == 0 || mpv_raw == 0 {
        return;
    }
    unsafe {
        let parent = HWND(parent_raw as *mut c_void);
        let child = HWND(mpv_raw as *mut c_void);

        // 最小化/隐藏/正在关闭时不能把视频层留在屏幕上，否则会盖住其它窗口。
        if !active_visible || IsIconic(parent).as_bool() || !IsWindowVisible(parent).as_bool() {
            let _ = ShowWindow(child, SW_HIDE);
            return;
        }

        let mut rect = RECT::default();
        if GetClientRect(parent, &mut rect).is_err() {
            let _ = ShowWindow(child, SW_HIDE);
            return;
        }
        let mut pt = POINT {
            x: rect.left,
            y: rect.top,
        };
        let _ = ClientToScreen(parent, &mut pt);
        let w = (rect.right - rect.left).max(1);
        let h = (rect.bottom - rect.top).max(1);

        // 没有 Owner：把 child 插到 parent 之后，即精确紧贴在主窗口正后方。
        // 位置/尺寸与「显示」合并为一次 SetWindowPos，避免先 ShowWindow 再定位时
        // 出现 1 帧「视频层闪现在主窗口上方」，也减少一次窗口管理器往返。
        let _ = SetWindowPos(
            child,
            Some(parent),
            pt.x,
            pt.y,
            w,
            h,
            SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_SHOWWINDOW,
        );
    }
}

#[cfg(not(windows))]
fn sync_mpv_hwnd_bounds(_parent_raw: isize, _mpv_raw: isize, _active_visible: bool) {}

#[cfg(windows)]
fn set_mpv_hwnd_visible(parent_raw: isize, mpv_raw: isize, visible: bool) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};
    if mpv_raw == 0 {
        return;
    }
    if !visible {
        unsafe {
            let _ = ShowWindow(HWND(mpv_raw as *mut c_void), SW_HIDE);
        }
        return;
    }
    sync_mpv_hwnd_bounds(parent_raw, mpv_raw, true);
}

#[cfg(not(windows))]
fn set_mpv_hwnd_visible(_parent_raw: isize, _mpv_raw: isize, _visible: bool) {}

struct MpvCore {
    lib: Arc<MpvLib>,
    ctx: *mut c_void,
    mpv_hwnd: isize,
    shutdown: Arc<AtomicBool>,
    /// 事件线程句柄：退出时必须先 join，再 terminate_destroy，消除 UAF 竞态。
    event_thread: Option<std::thread::JoinHandle<()>>,
}

unsafe impl Send for MpvCore {}
unsafe impl Sync for MpvCore {}

impl MpvCore {
    fn set_option(&self, name: &str, val: &str) -> Result<(), String> {
        let c_name = CString::new(name).map_err(|_| "无效选项名")?;
        let c_val = CString::new(val).map_err(|_| "无效选项值")?;
        let rc =
            unsafe { (self.lib.mpv_set_option_string)(self.ctx, c_name.as_ptr(), c_val.as_ptr()) };
        if rc < 0 {
            return Err(format!("mpv_set_option_string({}) 失败: {}", name, rc));
        }
        Ok(())
    }

    fn set_option_i64(&self, name: &str, mut val: i64) -> Result<(), String> {
        let c_name = CString::new(name).map_err(|_| "无效选项名")?;
        let rc = unsafe {
            (self.lib.mpv_set_option)(
                self.ctx,
                c_name.as_ptr(),
                MPV_FORMAT_INT64,
                (&mut val as *mut i64).cast::<c_void>(),
            )
        };
        if rc < 0 {
            return Err(format!("mpv_set_option({}) 失败: {}", name, rc));
        }
        Ok(())
    }

    fn set_property(&self, name: &str, val: &str) -> Result<(), String> {
        let c_name = CString::new(name).map_err(|_| "无效属性名")?;
        let c_val = CString::new(val).map_err(|_| "无效属性值")?;
        let rc = unsafe {
            (self.lib.mpv_set_property_string)(self.ctx, c_name.as_ptr(), c_val.as_ptr())
        };
        if rc < 0 {
            return Err(format!("mpv_set_property_string({}) 失败: {}", name, rc));
        }
        Ok(())
    }

    fn command(&self, args: &[&str]) -> Result<(), String> {
        let c_args: Vec<CString> = args
            .iter()
            .map(|s| CString::new(*s).map_err(|_| "无效命令参数".to_string()))
            .collect::<Result<Vec<_>, _>>()?;
        let mut ptrs: Vec<*const c_char> = c_args.iter().map(|s| s.as_ptr()).collect();
        ptrs.push(std::ptr::null());
        let rc = unsafe { (self.lib.mpv_command)(self.ctx, ptrs.as_ptr()) };
        if rc < 0 {
            return Err(format!("mpv_command({:?}) 失败: {}", args.first(), rc));
        }
        Ok(())
    }

    fn observe(&self, name: &str, format: c_int) {
        if let Ok(c_name) = CString::new(name) {
            unsafe {
                (self.lib.mpv_observe_property)(self.ctx, 0, c_name.as_ptr(), format);
            }
        }
    }
}

pub struct MpvState {
    core: Mutex<Option<MpvCore>>,
    snapshot: Arc<Mutex<MpvStateEvent>>,
    config: Mutex<MpvConfig>,
    /// 单调递增的视频加载代号，用于让旧视频的迟到事件自动过期。
    load_seq: AtomicU64,
    /// 用户显式暂停意图。`FILE_LOADED` 只在没有被显式暂停时把快照纠正为播放中，
    /// 避免「加载尚未完成时用户点了暂停」又被事件循环强行改回 playing。
    pause_intent: Arc<AtomicBool>,
    /// 以下窗口句柄/可见状态用独立原子保存，`on_window_event` 只读原子，
    /// 绝不碰 `core` 锁，避免窗口拖动/缩放时和 IPC 线程争锁甚至主线程死锁。
    mpv_hwnd: AtomicIsize,
    parent_hwnd: AtomicIsize,
    active_visible: AtomicBool,
}

impl MpvState {
    pub fn new() -> Self {
        Self {
            core: Mutex::new(None),
            snapshot: Arc::new(Mutex::new(MpvStateEvent::default())),
            config: Mutex::new(MpvConfig::default()),
            load_seq: AtomicU64::new(0),
            pause_intent: Arc::new(AtomicBool::new(false)),
            mpv_hwnd: AtomicIsize::new(0),
            parent_hwnd: AtomicIsize::new(0),
            active_visible: AtomicBool::new(false),
        }
    }

    fn next_load_id(&self) -> u64 {
        self.load_seq.fetch_add(1, Ordering::SeqCst) + 1
    }

    fn reset_snapshot(&self, load_id: u64) {
        if let Ok(mut snapshot) = self.snapshot.lock() {
            *snapshot = MpvStateEvent {
                load_id,
                ..MpvStateEvent::default()
            };
        }
    }

    /// 立即把播放态写进快照并返回副本，供命令层主动 emit。
    ///
    /// 关键点：绝不依赖 mpv 是否回发 `pause` 属性事件。当 mpv 的 pause 值
    /// 本来就是 no 时，再次设置 no 不会触发 `MPV_EVENT_PROPERTY_CHANGE`，
    /// 若只在事件线程里更新，`snapshot.playing` 会永久卡在错误值。
    fn sync_playback_snapshot(
        &self,
        playing: bool,
        eof_reached: Option<bool>,
    ) -> Option<MpvStateEvent> {
        let mut snapshot = self.snapshot.lock().ok()?;
        snapshot.playing = playing;
        if let Some(eof) = eof_reached {
            snapshot.eof_reached = eof;
        }
        Some(snapshot.clone())
    }
}

/// 播放按钮下一次点击后的目标播放态。
///
/// EOF 后再次点击应「从头重播」而不是再发一次 pause=no 却停在结尾。
fn next_playing_after_toggle(snapshot: &MpvStateEvent) -> bool {
    if snapshot.eof_reached {
        true
    } else {
        !snapshot.playing
    }
}

#[tauri::command]
pub fn mpv_set_config(
    state: tauri::State<'_, MpvState>,
    dll_path: Option<String>,
    debug_log: bool,
) -> Result<(), String> {
    let mut config = state
        .config
        .lock()
        .map_err(|_| "mpv 配置锁失败".to_string())?;
    config.custom_dll_path = dll_path
        .map(|path| path.trim().to_string())
        .filter(|path| !path.is_empty());
    config.debug_log = debug_log;
    Ok(())
}

fn spawn_event_loop<R: Runtime>(
    app: AppHandle<R>,
    lib: Arc<MpvLib>,
    ctx_addr: usize,
    shutdown: Arc<AtomicBool>,
    snapshot_arc: Arc<Mutex<MpvStateEvent>>,
    pause_intent: Arc<AtomicBool>,
) -> std::thread::JoinHandle<()> {
    std::thread::spawn(move || {
        let ctx = ctx_addr as *mut c_void;
        // 第一条进度事件立即放行，之后按 60ms 节流。
        let mut last_time_emit = Instant::now() - Duration::from_millis(60);

        while !shutdown.load(Ordering::Relaxed) {
            let ev_ptr = unsafe { (lib.mpv_wait_event)(ctx, 0.2) };
            if ev_ptr.is_null() {
                continue;
            }
            let ev = unsafe { &*ev_ptr };
            if ev.event_id == MPV_EVENT_SHUTDOWN {
                break;
            }

            let mut should_emit = false;
            let mut time_dirty = false;

            match ev.event_id {
                MPV_EVENT_FILE_LOADED => {
                    if let Ok(mut snap) = snapshot_arc.lock() {
                        snap.file_loaded = true;
                        snap.error = None;
                        snap.eof_reached = false;
                        // mpv 在 pause 本来就为 no 时不会回发属性事件，加载完成这里
                        // 必须主动维持播放态；但如果用户已显式暂停则尊重用户意图。
                        if !pause_intent.load(Ordering::Relaxed) {
                            snap.playing = true;
                        }
                    }
                    should_emit = true;
                }
                MPV_EVENT_END_FILE => {
                    if !ev.data.is_null() {
                        let end = unsafe { &*(ev.data as *const MpvEventEndFile) };
                        if end.reason == MPV_END_FILE_REASON_ERROR {
                            if let Ok(mut snap) = snapshot_arc.lock() {
                                snap.playing = false;
                                snap.error =
                                    Some(format!("libmpv 解码失败 (错误码 {})", end.error));
                            }
                            should_emit = true;
                        }
                    }
                }
                MPV_EVENT_PROPERTY_CHANGE => {
                    if !ev.data.is_null() {
                        let prop = unsafe { &*(ev.data as *const MpvEventProperty) };
                        if !prop.name.is_null() {
                            let name = unsafe { CStr::from_ptr(prop.name) }.to_string_lossy();
                            if let Ok(mut snap) = snapshot_arc.lock() {
                                match name.as_ref() {
                                    "time-pos"
                                        if prop.format == MPV_FORMAT_DOUBLE
                                            && !prop.data.is_null() =>
                                    {
                                        snap.time_pos = unsafe { *(prop.data as *const f64) };
                                        // 高频进度只走 mpv-time，不再触发整块 mpv-state。
                                        time_dirty = true;
                                    }
                                    "duration"
                                        if prop.format == MPV_FORMAT_DOUBLE
                                            && !prop.data.is_null() =>
                                    {
                                        snap.duration = unsafe { *(prop.data as *const f64) };
                                        should_emit = true;
                                    }
                                    "pause"
                                        if prop.format == MPV_FORMAT_FLAG
                                            && !prop.data.is_null() =>
                                    {
                                        let paused = unsafe { *(prop.data as *const c_int) } != 0;
                                        pause_intent.store(paused, Ordering::Relaxed);
                                        snap.playing = !paused;
                                        should_emit = true;
                                    }
                                    "vo-configured"
                                        if prop.format == MPV_FORMAT_FLAG
                                            && !prop.data.is_null() =>
                                    {
                                        snap.vo_configured =
                                            unsafe { *(prop.data as *const c_int) } != 0;
                                        should_emit = true;
                                    }
                                    "eof-reached"
                                        if prop.format == MPV_FORMAT_FLAG
                                            && !prop.data.is_null() =>
                                    {
                                        snap.eof_reached =
                                            unsafe { *(prop.data as *const c_int) } != 0;
                                        if snap.eof_reached {
                                            snap.playing = false;
                                        }
                                        should_emit = true;
                                    }
                                    "video-params/w"
                                        if prop.format == MPV_FORMAT_INT64
                                            && !prop.data.is_null() =>
                                    {
                                        let w = unsafe { *(prop.data as *const i64) };
                                        snap.width = if w > 0 { Some(w as u32) } else { None };
                                        should_emit = true;
                                    }
                                    "video-params/h"
                                        if prop.format == MPV_FORMAT_INT64
                                            && !prop.data.is_null() =>
                                    {
                                        let h = unsafe { *(prop.data as *const i64) };
                                        snap.height = if h > 0 { Some(h as u32) } else { None };
                                        should_emit = true;
                                    }
                                    "container-fps"
                                        if prop.format == MPV_FORMAT_DOUBLE
                                            && !prop.data.is_null() =>
                                    {
                                        let fps = unsafe { *(prop.data as *const f64) };
                                        snap.fps = if fps > 0.0 {
                                            Some((fps * 100.0).round() / 100.0)
                                        } else {
                                            None
                                        };
                                        should_emit = true;
                                    }
                                    "video-bitrate"
                                        if prop.format == MPV_FORMAT_DOUBLE
                                            && !prop.data.is_null() =>
                                    {
                                        let bps = unsafe { *(prop.data as *const f64) };
                                        snap.bitrate_kbps = if bps > 0.0 {
                                            Some((bps / 1000.0).round() as u32)
                                        } else {
                                            None
                                        };
                                        should_emit = true;
                                    }
                                    "video-codec"
                                        if prop.format == MPV_FORMAT_STRING
                                            && !prop.data.is_null() =>
                                    {
                                        let ptr = unsafe { *(prop.data as *const *const c_char) };
                                        if !ptr.is_null() {
                                            snap.video_codec = Some(
                                                unsafe { CStr::from_ptr(ptr) }
                                                    .to_string_lossy()
                                                    .into_owned(),
                                            );
                                        }
                                        should_emit = true;
                                    }
                                    "hwdec-current"
                                        if prop.format == MPV_FORMAT_STRING
                                            && !prop.data.is_null() =>
                                    {
                                        let ptr = unsafe { *(prop.data as *const *const c_char) };
                                        if !ptr.is_null() {
                                            let val = unsafe { CStr::from_ptr(ptr) }
                                                .to_string_lossy()
                                                .into_owned();
                                            snap.hwdec_current = if val.is_empty() || val == "no" {
                                                None
                                            } else {
                                                Some(val)
                                            };
                                        } else {
                                            snap.hwdec_current = None;
                                        }
                                        should_emit = true;
                                    }
                                    "audio-codec-name"
                                        if prop.format == MPV_FORMAT_STRING
                                            && !prop.data.is_null() =>
                                    {
                                        let ptr = unsafe { *(prop.data as *const *const c_char) };
                                        if !ptr.is_null() {
                                            snap.audio_codec = Some(
                                                unsafe { CStr::from_ptr(ptr) }
                                                    .to_string_lossy()
                                                    .into_owned(),
                                            );
                                        }
                                        should_emit = true;
                                    }
                                    "video-params/pixelformat"
                                        if prop.format == MPV_FORMAT_STRING
                                            && !prop.data.is_null() =>
                                    {
                                        let ptr = unsafe { *(prop.data as *const *const c_char) };
                                        if !ptr.is_null() {
                                            snap.pixel_format = Some(
                                                unsafe { CStr::from_ptr(ptr) }
                                                    .to_string_lossy()
                                                    .into_owned(),
                                            );
                                        }
                                        should_emit = true;
                                    }
                                    "video-params/gamma"
                                        if prop.format == MPV_FORMAT_STRING
                                            && !prop.data.is_null() =>
                                    {
                                        let ptr = unsafe { *(prop.data as *const *const c_char) };
                                        if !ptr.is_null() {
                                            snap.gamma = Some(
                                                unsafe { CStr::from_ptr(ptr) }
                                                    .to_string_lossy()
                                                    .into_owned(),
                                            );
                                        }
                                        should_emit = true;
                                    }
                                    _ => {}
                                }
                            }
                        }
                    }
                }
                _ => {}
            }

            if should_emit {
                if let Ok(snap) = snapshot_arc.lock() {
                    let _ = app.emit("mpv-state", &*snap);
                }
            }
            if time_dirty && last_time_emit.elapsed() >= Duration::from_millis(60) {
                last_time_emit = Instant::now();
                if let Ok(snap) = snapshot_arc.lock() {
                    let _ = app.emit(
                        "mpv-time",
                        MpvTimeEvent {
                            load_id: snap.load_id,
                            time_pos: snap.time_pos,
                            duration: snap.duration,
                        },
                    );
                }
            }
        }
    })
}

#[cfg(windows)]
fn destroy_mpv_hwnd(mpv_raw: isize) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::DestroyWindow;
    if mpv_raw != 0 {
        unsafe {
            let _ = DestroyWindow(HWND(mpv_raw as *mut c_void));
        }
    }
}

#[cfg(not(windows))]
fn destroy_mpv_hwnd(_mpv_raw: isize) {}

fn ensure_mpv_initialized<R: Runtime>(
    app: &AppHandle<R>,
    window: &WebviewWindow<R>,
    state: &MpvState,
) -> Result<(), String> {
    let (custom_dll_path, debug_log) = {
        let config = state
            .config
            .lock()
            .map_err(|_| "mpv 配置锁失败".to_string())?;
        (config.custom_dll_path.clone(), config.debug_log)
    };

    let mut guard = state
        .core
        .lock()
        .map_err(|_| "mpv 状态锁失败".to_string())?;
    if guard.is_some() {
        return Ok(());
    }

    let dll_path = find_libmpv_dll(app, custom_dll_path.as_deref())
        .ok_or_else(|| "未找到 libmpv-2.dll".to_string())?;
    let lib = Arc::new(MpvLib::load(&dll_path)?);

    let parent_hwnd = window
        .hwnd()
        .map_err(|e| format!("获取主窗口句柄失败: {}", e))?
        .0 as isize;
    let mpv_hwnd = create_mpv_child_hwnd(window)?;
    state.parent_hwnd.store(parent_hwnd, Ordering::SeqCst);
    state.mpv_hwnd.store(mpv_hwnd, Ordering::SeqCst);

    let ctx = unsafe { (lib.mpv_create)() };
    if ctx.is_null() {
        destroy_mpv_hwnd(mpv_hwnd);
        state.mpv_hwnd.store(0, Ordering::SeqCst);
        return Err("mpv_create 返回空指针".to_string());
    }

    let mut core = MpvCore {
        lib: lib.clone(),
        ctx,
        mpv_hwnd,
        shutdown: Arc::new(AtomicBool::new(false)),
        event_thread: None,
    };

    let setup_result: Result<(), String> = (|| {
        // 仅 debug 构建或用户显式开启时才落调试日志，避免生产环境无谓写盘
        if cfg!(debug_assertions) || debug_log {
            let logs_dir = crate::app_paths::logs_dir(app);
            let _ = std::fs::create_dir_all(&logs_dir);
            let log_path = logs_dir.join("mpv-debug.log");
            let _ = core.set_option("log-file", &log_path.to_string_lossy());
            let _ = core.set_option("msg-level", "all=v");
        }

        core.set_option_i64("wid", mpv_hwnd as i64)?;
        core.set_option("vo", "gpu-next")?;
        core.set_option("gpu-api", "d3d11")?;
        core.set_option("hwdec", "d3d11va")?;
        let _ = core.set_option("hwdec-codecs", "all");
        // 持久化 GPU 着色器缓存，避免每次启动 gpu-next 重新编译 D3D11 着色器导致首帧卡顿
        let shader_cache_dir = crate::app_paths::current_state(app)
            .cache_root
            .join("mpv-shaders");
        let _ = std::fs::create_dir_all(&shader_cache_dir);
        let _ = core.set_option("gpu-shader-cache", "yes");
        let _ = core.set_option(
            "gpu-shader-cache-dir",
            &shader_cache_dir.to_string_lossy(),
        );
        // 预读缓冲：机械硬盘与高码率视频快速拖拽更流畅
        let _ = core.set_option("cache", "yes");
        let _ = core.set_option("demuxer-max-bytes", "64MiB");
        let _ = core.set_option("demuxer-max-back-bytes", "32MiB");
        let _ = core.set_option("demuxer-readahead-secs", "10");
        core.set_option("keep-open", "yes")?;
        core.set_option("idle", "yes")?;
        core.set_option("osc", "no")?;
        core.set_option("osd-level", "0")?;
        core.set_option("input-default-bindings", "no")?;
        core.set_option("input-vo-keyboard", "no")?;
        core.set_option("target-colorspace-hint", "yes")?;
        // 10-bit HDR10 swapchain：RTX Video HDR / nvidia-true-hdr 的硬性前提。
        // 老显卡或不支持 rgb10_a2 的驱动会拒绝该选项，因此忽略失败、绝不阻断启动。
        let _ = core.set_option("d3d11-output-format", "rgb10_a2");
        let _ = core.set_option("d3d11-output-csp", "auto");
        core.set_option("audio-display", "no")?;

        let mut rc = unsafe { (lib.mpv_initialize)(ctx) };
        if rc < 0 {
            let _ = core.set_option("vo", "gpu");
            let _ = core.set_option("gpu-api", "d3d11");
            rc = unsafe { (lib.mpv_initialize)(ctx) };
        }
        if rc < 0 {
            return Err(format!("mpv_initialize 失败: {}", rc));
        }
        Ok(())
    })();

    if let Err(err) = setup_result {
        // 初始化失败：释放 mpv 并回收宿主窗口，避免句柄泄漏
        unsafe { (lib.mpv_terminate_destroy)(ctx) };
        destroy_mpv_hwnd(mpv_hwnd);
        state.mpv_hwnd.store(0, Ordering::SeqCst);
        return Err(err);
    }

    core.observe("time-pos", MPV_FORMAT_DOUBLE);
    core.observe("duration", MPV_FORMAT_DOUBLE);
    core.observe("pause", MPV_FORMAT_FLAG);
    core.observe("vo-configured", MPV_FORMAT_FLAG);
    core.observe("eof-reached", MPV_FORMAT_FLAG);
    core.observe("video-params/w", MPV_FORMAT_INT64);
    core.observe("video-params/h", MPV_FORMAT_INT64);
    core.observe("container-fps", MPV_FORMAT_DOUBLE);
    core.observe("video-bitrate", MPV_FORMAT_DOUBLE);
    core.observe("video-codec", MPV_FORMAT_STRING);
    core.observe("hwdec-current", MPV_FORMAT_STRING);
    core.observe("audio-codec-name", MPV_FORMAT_STRING);
    core.observe("video-params/pixelformat", MPV_FORMAT_STRING);
    core.observe("video-params/gamma", MPV_FORMAT_STRING);

    core.event_thread = Some(spawn_event_loop(
        app.clone(),
        lib,
        ctx as usize,
        core.shutdown.clone(),
        state.snapshot.clone(),
        state.pause_intent.clone(),
    ));

    *guard = Some(core);
    Ok(())
}

/// 窗口 Resized / Moved / Focused 统一入口。
///
/// 这里只读 `MpvState` 上的独立原子，不碰 `core` 互斥锁：
/// 拖动/缩放时窗口消息与 IPC 命令可以并发执行，不会把主线程卡死。
pub fn handle_window_event<R: Runtime>(window: &tauri::Window<R>) {
    let Some(state) = window.app_handle().try_state::<MpvState>() else {
        return;
    };
    let active_visible = state.active_visible.load(Ordering::Relaxed);
    let parent_hwnd = state.parent_hwnd.load(Ordering::Relaxed);
    let mpv_hwnd = state.mpv_hwnd.load(Ordering::Relaxed);
    if parent_hwnd != 0 && mpv_hwnd != 0 {
        sync_mpv_hwnd_bounds(parent_hwnd, mpv_hwnd, active_visible);
    }
}

pub fn shutdown_mpv<R: Runtime>(app: &AppHandle<R>) {
    let Some(state) = app.try_state::<MpvState>() else {
        return;
    };
    state.active_visible.store(false, Ordering::SeqCst);
    let mpv_hwnd = state.mpv_hwnd.swap(0, Ordering::SeqCst);
    let parent_hwnd = state.parent_hwnd.load(Ordering::SeqCst);
    if mpv_hwnd != 0 {
        set_mpv_hwnd_visible(parent_hwnd, mpv_hwnd, false);
    }

    let core = match state.core.lock() {
        Ok(mut guard) => guard.take(),
        Err(_) => None,
    };
    let Some(mut core) = core else {
        return;
    };

    // 1) 先让事件循环退出，并尽力让 mpv 自己结束播放
    core.shutdown.store(true, Ordering::SeqCst);
    let _ = core.command(&["quit"]);

    // 2) join 事件线程：mpv_wait_event 最长 200ms 超时，正常会很快返回
    if let Some(handle) = core.event_thread.take() {
        let _ = handle.join();
    }

    // 3) 事件线程已退出，此时销毁 mpv 上下文和宿主窗口不会再有 UAF
    unsafe {
        (core.lib.mpv_terminate_destroy)(core.ctx);
    }
    destroy_mpv_hwnd(core.mpv_hwnd);
    state.parent_hwnd.store(0, Ordering::SeqCst);
}

pub fn zoom_percent_to_mpv_log2(zoom_percent: f64) -> f64 {
    (zoom_percent / 100.0).max(0.5).log2()
}

/// VSR 的安全放大倍率。
///
/// 高分辨率视频再乘 `scale=2.0` 会突破部分显卡/驱动的 True HDR 像素带宽阈值，
/// 导致 `nvidia-true-hdr` 被驱动静默拒绝。按源分辨率分档：
/// - 未知分辨率 / 短边 ≤ 720：2.0
/// - 1080p 及以下（长边 ≤ 1920）：1.5
/// - 2K/4K 及以上：1.0（保留 nvidia 缩放管线，保证 True HDR 生效）
pub fn vsr_scale_for(video_w: Option<u32>, video_h: Option<u32>) -> f64 {
    match (video_w, video_h) {
        (Some(w), Some(h)) if w > 0 && h > 0 => {
            let max_dim = w.max(h);
            let min_dim = w.min(h);
            if min_dim <= 720 {
                2.0
            } else if min_dim <= 1080 && max_dim <= 1920 {
                1.5
            } else {
                1.0
            }
        }
        _ => 2.0,
    }
}

pub fn build_vf_string(
    mirror: bool,
    rtx_vsr: bool,
    rtx_hdr: bool,
    is_sdr: bool,
    video_w: Option<u32>,
    video_h: Option<u32>,
) -> String {
    let mut filters: Vec<String> = Vec::new();
    if mirror {
        filters.push("hflip".to_string());
    }
    let want_hdr = rtx_hdr && is_sdr;
    if rtx_vsr {
        let scale = vsr_scale_for(video_w, video_h);
        let hdr_suffix = if want_hdr { ":nvidia-true-hdr" } else { "" };
        filters.push(format!(
            "d3d11vpp=scaling-mode=nvidia:scale={scale:.1}{hdr_suffix}"
        ));
    } else if want_hdr {
        // 不放大时也要保留 nvidia 缩放管线，True HDR 才会稳定生效。
        filters.push("d3d11vpp=scaling-mode=nvidia:scale=1.0:nvidia-true-hdr".to_string());
    }
    filters.join(",")
}

#[tauri::command]
pub fn mpv_get_status(app: AppHandle, state: tauri::State<'_, MpvState>) -> MpvStatus {
    let custom = state
        .config
        .lock()
        .ok()
        .and_then(|config| config.custom_dll_path.clone());
    let dll = find_libmpv_dll(&app, custom.as_deref());
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_string_lossy().into_owned()));
    MpvStatus {
        available: dll.is_some(),
        dll_path: dll.map(|p| p.to_string_lossy().into_owned()),
        exe_dir,
    }
}

#[tauri::command]
pub fn mpv_load(
    app: AppHandle,
    window: WebviewWindow,
    state: tauri::State<'_, MpvState>,
    path: String,
    volume: f64,
    muted: bool,
    rate: f64,
    loop_file: bool,
) -> Result<u64, String> {
    ensure_mpv_initialized(&app, &window, &state)?;
    let _ = window.set_background_color(Some(tauri::window::Color(0, 0, 0, 0)));

    let load_id = state.next_load_id();
    state.reset_snapshot(load_id);
    state.active_visible.store(true, Ordering::SeqCst);

    let parent_hwnd = state.parent_hwnd.load(Ordering::SeqCst);
    let mpv_hwnd = state.mpv_hwnd.load(Ordering::SeqCst);
    set_mpv_hwnd_visible(parent_hwnd, mpv_hwnd, true);

    {
        let guard = state
            .core
            .lock()
            .map_err(|_| "mpv 状态锁失败".to_string())?;
        let core = guard.as_ref().ok_or("mpv 未初始化")?;

        core.set_property("volume", &format!("{:.1}", volume.clamp(0.0, 100.0)))?;
        core.set_property("mute", if muted { "yes" } else { "no" })?;
        core.set_property("speed", &format!("{:.2}", rate.clamp(0.25, 8.0)))?;
        core.set_property("loop-file", if loop_file { "inf" } else { "no" })?;
        core.set_property("pause", "no")?;
        core.command(&["loadfile", &path, "replace"])?;
    }

    // mpv 原本 pause=no 时不会回发属性事件，若不在这里主动同步，
    // snapshot.playing 会一直停留在 reset 后的 false，前端每次点击都会误发 pause=false。
    state.pause_intent.store(false, Ordering::SeqCst);
    if let Some(snap) = state.sync_playback_snapshot(true, Some(false)) {
        let _ = app.emit("mpv-state", &snap);
    }
    Ok(load_id)
}

#[tauri::command]
pub fn mpv_stop(window: WebviewWindow, state: tauri::State<'_, MpvState>) -> Result<(), String> {
    let load_id = state.next_load_id();
    state.reset_snapshot(load_id);
    state.pause_intent.store(false, Ordering::SeqCst);
    state.active_visible.store(false, Ordering::SeqCst);
    let parent_hwnd = state.parent_hwnd.load(Ordering::SeqCst);
    let mpv_hwnd = state.mpv_hwnd.load(Ordering::SeqCst);
    set_mpv_hwnd_visible(parent_hwnd, mpv_hwnd, false);

    if let Ok(guard) = state.core.lock() {
        if let Some(core) = guard.as_ref() {
            let _ = core.command(&["stop"]);
        }
    }
    let _ = window.set_background_color(None);
    Ok(())
}

#[tauri::command]
pub fn mpv_set_pause(
    app: AppHandle,
    state: tauri::State<'_, MpvState>,
    paused: bool,
) -> Result<(), String> {
    let has_core = {
        let guard = state
            .core
            .lock()
            .map_err(|_| "mpv 状态锁失败".to_string())?;
        if let Some(core) = guard.as_ref() {
            core.set_property("pause", if paused { "yes" } else { "no" })?;
            true
        } else {
            false
        }
    };
    if has_core {
        state.pause_intent.store(paused, Ordering::SeqCst);
        if let Some(snap) = state.sync_playback_snapshot(!paused, None) {
            let _ = app.emit("mpv-state", &snap);
        }
    }
    Ok(())
}

/// 切换播放/暂停，并立即返回切换后是否正在播放。
///
/// 与 `mpv_set_pause` 不同，这里以内部快照为唯一真源：不等待 mpv 回发
/// `pause`/`eof-reached` 属性事件，设置属性后立刻更新快照并 emit，
/// 保证 UI 图标与实际播放态毫秒级同步。EOF 状态下点击则从头重播。
#[tauri::command]
pub fn mpv_toggle_pause(app: AppHandle, state: tauri::State<'_, MpvState>) -> Result<bool, String> {
    let (next_playing, eof_reached) = {
        let snapshot = state
            .snapshot
            .lock()
            .map_err(|_| "mpv 状态锁失败".to_string())?;
        (next_playing_after_toggle(&snapshot), snapshot.eof_reached)
    };

    {
        let guard = state
            .core
            .lock()
            .map_err(|_| "mpv 状态锁失败".to_string())?;
        let core = guard.as_ref().ok_or("mpv 未初始化")?;
        if eof_reached {
            core.command(&["seek", "0", "absolute+exact"])?;
        }
        core.set_property("pause", if next_playing { "no" } else { "yes" })?;
    }

    state.pause_intent.store(!next_playing, Ordering::SeqCst);
    let snapshot = state
        .sync_playback_snapshot(next_playing, Some(false))
        .ok_or_else(|| "mpv 状态锁失败".to_string())?;
    let _ = app.emit("mpv-state", &snapshot);
    Ok(next_playing)
}

#[tauri::command]
pub fn mpv_seek(
    state: tauri::State<'_, MpvState>,
    seconds: f64,
    exact: bool,
) -> Result<(), String> {
    let guard = state
        .core
        .lock()
        .map_err(|_| "mpv 状态锁失败".to_string())?;
    if let Some(core) = guard.as_ref() {
        let mode = if exact {
            "absolute+exact"
        } else {
            "absolute+keyframes"
        };
        core.command(&["seek", &format!("{:.3}", seconds.max(0.0)), mode])?;
    }
    Ok(())
}

#[tauri::command]
pub fn mpv_set_volume(state: tauri::State<'_, MpvState>, volume: f64) -> Result<(), String> {
    let guard = state
        .core
        .lock()
        .map_err(|_| "mpv 状态锁失败".to_string())?;
    if let Some(core) = guard.as_ref() {
        core.set_property("volume", &format!("{:.1}", volume.clamp(0.0, 100.0)))?;
    }
    Ok(())
}

#[tauri::command]
pub fn mpv_set_mute(state: tauri::State<'_, MpvState>, muted: bool) -> Result<(), String> {
    let guard = state
        .core
        .lock()
        .map_err(|_| "mpv 状态锁失败".to_string())?;
    if let Some(core) = guard.as_ref() {
        core.set_property("mute", if muted { "yes" } else { "no" })?;
    }
    Ok(())
}

#[tauri::command]
pub fn mpv_set_speed(state: tauri::State<'_, MpvState>, speed: f64) -> Result<(), String> {
    let guard = state
        .core
        .lock()
        .map_err(|_| "mpv 状态锁失败".to_string())?;
    if let Some(core) = guard.as_ref() {
        core.set_property("speed", &format!("{:.2}", speed.clamp(0.25, 8.0)))?;
    }
    Ok(())
}

#[tauri::command]
pub fn mpv_set_loop(state: tauri::State<'_, MpvState>, loop_file: bool) -> Result<(), String> {
    let guard = state
        .core
        .lock()
        .map_err(|_| "mpv 状态锁失败".to_string())?;
    if let Some(core) = guard.as_ref() {
        core.set_property("loop-file", if loop_file { "inf" } else { "no" })?;
    }
    Ok(())
}

#[tauri::command]
pub fn mpv_set_view_transform(
    state: tauri::State<'_, MpvState>,
    zoom: f64,
    pan_x: f64,
    pan_y: f64,
) -> Result<(), String> {
    let guard = state
        .core
        .lock()
        .map_err(|_| "mpv 状态锁失败".to_string())?;
    if let Some(core) = guard.as_ref() {
        core.set_property(
            "video-zoom",
            &format!("{:.4}", zoom_percent_to_mpv_log2(zoom)),
        )?;
        core.set_property("video-pan-x", &format!("{:.6}", pan_x))?;
        core.set_property("video-pan-y", &format!("{:.6}", pan_y))?;
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub fn mpv_apply_video_settings(
    state: tauri::State<'_, MpvState>,
    zoom: f64,
    rotate: i32,
    mirror: bool,
    brightness: i32,
    contrast: i32,
    saturation: i32,
    rtx_vsr: bool,
    rtx_hdr: bool,
    is_sdr: bool,
    video_w: Option<u32>,
    video_h: Option<u32>,
) -> Result<(), String> {
    // 前端未显式传分辨率时，使用事件线程已探测到的当前视频尺寸做 VSR 分档；
    // 探测尚未完成则保持 None，回退到 2.0 倍率。
    let (snapshot_w, snapshot_h) = state
        .snapshot
        .lock()
        .map(|snapshot| (snapshot.width, snapshot.height))
        .unwrap_or((None, None));
    let video_w = video_w.or(snapshot_w);
    let video_h = video_h.or(snapshot_h);

    let guard = state
        .core
        .lock()
        .map_err(|_| "mpv 状态锁失败".to_string())?;
    if let Some(core) = guard.as_ref() {
        core.set_property(
            "video-zoom",
            &format!("{:.4}", zoom_percent_to_mpv_log2(zoom)),
        )?;
        core.set_property("video-rotate", &rotate.to_string())?;
        core.set_property("brightness", &(brightness - 100).to_string())?;
        core.set_property("contrast", &(contrast - 100).to_string())?;
        core.set_property("saturation", &(saturation - 100).to_string())?;
        let vf = build_vf_string(mirror, rtx_vsr, rtx_hdr, is_sdr, video_w, video_h);
        core.set_property("vf", &vf)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        build_vf_string, next_playing_after_toggle, resolve_custom_dll_path, vsr_scale_for,
        zoom_percent_to_mpv_log2, MpvConfig, MpvState, MpvStateEvent, MpvTimeEvent,
    };
    use std::fs;

    fn temp_dir(label: &str) -> std::path::PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("folio_mpv_{}_{}", label, nanos));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn mpv_config_defaults_and_update() {
        let mut config = MpvConfig::default();
        assert!(config.custom_dll_path.is_none());
        assert!(!config.debug_log);

        config.custom_dll_path = Some("D:\\mpv\\libmpv-2.dll".to_string());
        config.debug_log = true;
        assert_eq!(
            config.custom_dll_path.as_deref(),
            Some("D:\\mpv\\libmpv-2.dll")
        );
        assert!(config.debug_log);
    }

    #[test]
    fn custom_dll_path_accepts_file_or_directory() {
        assert!(resolve_custom_dll_path(None).is_none());
        assert!(resolve_custom_dll_path(Some("   ")).is_none());
        assert!(resolve_custom_dll_path(Some("Z:\\definitely-missing\\mpv.dll")).is_none());

        let dir = temp_dir("custom_dll");
        let dll_file = dir.join("custom-libmpv.dll");
        fs::write(&dll_file, b"not a real dll").unwrap();
        assert_eq!(
            resolve_custom_dll_path(Some(dll_file.to_string_lossy().as_ref())),
            Some(dll_file.clone())
        );

        // 目录形式：优先 libmpv-2.dll，其次 mpv-2.dll
        let dll_dir = dir.join("mpv64");
        fs::create_dir_all(&dll_dir).unwrap();
        fs::write(dll_dir.join("mpv-2.dll"), b"x").unwrap();
        assert_eq!(
            resolve_custom_dll_path(Some(dll_dir.to_string_lossy().as_ref())),
            Some(dll_dir.join("mpv-2.dll"))
        );
        fs::write(dll_dir.join("libmpv-2.dll"), b"x").unwrap();
        assert_eq!(
            resolve_custom_dll_path(Some(dll_dir.to_string_lossy().as_ref())),
            Some(dll_dir.join("libmpv-2.dll"))
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn load_id_increments_and_events_serialize_contract() {
        let state = MpvState::new();
        assert_eq!(state.next_load_id(), 1);
        assert_eq!(state.next_load_id(), 2);
        assert_eq!(state.next_load_id(), 3);

        state.reset_snapshot(7);
        let snapshot: MpvStateEvent = state.snapshot.lock().unwrap().clone();
        assert_eq!(snapshot.load_id, 7);
        let snapshot_json = serde_json::to_value(&snapshot).unwrap();
        assert_eq!(snapshot_json["load_id"], 7);

        let time = MpvTimeEvent {
            load_id: 7,
            time_pos: 12.5,
            duration: 90.0,
        };
        let json = serde_json::to_value(&time).unwrap();
        assert_eq!(json["load_id"], 7);
        assert_eq!(json["time_pos"], 12.5);
        assert_eq!(json["duration"], 90.0);
        assert!(json.get("playing").is_none());
    }

    #[test]
    fn test_vsr_scale_tiers() {
        // 无分辨率信息：保持旧的 2.0 倍率
        assert_eq!(vsr_scale_for(None, None), 2.0);
        assert_eq!(vsr_scale_for(Some(1280), None), 2.0);
        // 720p 及以下：2.0
        assert_eq!(vsr_scale_for(Some(1280), Some(720)), 2.0);
        assert_eq!(vsr_scale_for(Some(640), Some(480)), 2.0);
        // 1080p（含竖屏）：1.5
        assert_eq!(vsr_scale_for(Some(1920), Some(1080)), 1.5);
        assert_eq!(vsr_scale_for(Some(1080), Some(1920)), 1.5);
        // 2K / 4K：1.0
        assert_eq!(vsr_scale_for(Some(2560), Some(1440)), 1.0);
        assert_eq!(vsr_scale_for(Some(3840), Some(2160)), 1.0);
    }

    #[test]
    fn test_build_vf_string() {
        // 关闭 VSR/HDR 时只保留镜像
        assert_eq!(build_vf_string(false, false, false, true, None, None), "");
        assert_eq!(
            build_vf_string(true, false, false, true, None, None),
            "hflip"
        );

        // 720p：VSR + True HDR 使用 2.0 倍率
        assert_eq!(
            build_vf_string(false, true, true, true, Some(1280), Some(720)),
            "d3d11vpp=scaling-mode=nvidia:scale=2.0:nvidia-true-hdr"
        );
        assert_eq!(
            build_vf_string(false, true, false, true, Some(1280), Some(720)),
            "d3d11vpp=scaling-mode=nvidia:scale=2.0"
        );

        // 1080p：降到 1.5，避免 True HDR 像素带宽超限
        assert_eq!(
            build_vf_string(false, true, true, true, Some(1920), Some(1080)),
            "d3d11vpp=scaling-mode=nvidia:scale=1.5:nvidia-true-hdr"
        );
        assert_eq!(
            build_vf_string(true, true, false, true, Some(1920), Some(1080)),
            "hflip,d3d11vpp=scaling-mode=nvidia:scale=1.5"
        );

        // 4K：不再放大，但仍保留 nvidia 管线让 True HDR 生效
        assert_eq!(
            build_vf_string(false, true, true, true, Some(3840), Some(2160)),
            "d3d11vpp=scaling-mode=nvidia:scale=1.0:nvidia-true-hdr"
        );
        assert_eq!(
            build_vf_string(false, true, false, true, Some(3840), Some(2160)),
            "d3d11vpp=scaling-mode=nvidia:scale=1.0"
        );

        // 无分辨率信息时回退 2.0
        assert_eq!(
            build_vf_string(false, true, true, true, None, None),
            "d3d11vpp=scaling-mode=nvidia:scale=2.0:nvidia-true-hdr"
        );

        // 仅 True HDR：固定 1.0
        assert_eq!(
            build_vf_string(false, false, true, true, None, None),
            "d3d11vpp=scaling-mode=nvidia:scale=1.0:nvidia-true-hdr"
        );
        // 非 SDR 源不叠加 nvidia-true-hdr
        assert_eq!(
            build_vf_string(false, true, true, false, Some(1280), Some(720)),
            "d3d11vpp=scaling-mode=nvidia:scale=2.0"
        );
        assert_eq!(build_vf_string(false, false, true, false, None, None), "");
    }

    #[test]
    fn playback_toggle_target_respects_eof_and_playing() {
        // 回归：mpv_load 重置快照后 playing=false、eof=false，
        // 首帧点击必须切换到「播放」而不是再次暂停。
        let mut snapshot = MpvStateEvent::default();
        assert!(!snapshot.playing);
        assert!(next_playing_after_toggle(&snapshot));

        snapshot.playing = true;
        assert!(!next_playing_after_toggle(&snapshot));

        snapshot.playing = false;
        snapshot.eof_reached = true;
        assert!(next_playing_after_toggle(&snapshot));
    }

    #[test]
    fn snapshot_playback_sync_does_not_wait_for_mpv_events() {
        let state = MpvState::new();
        state.reset_snapshot(11);
        let snapshot = state.sync_playback_snapshot(true, Some(false)).unwrap();
        assert!(snapshot.playing);
        assert!(!snapshot.eof_reached);
        assert_eq!(snapshot.load_id, 11);
        assert!(state.snapshot.lock().unwrap().playing);

        // 暂停时只改 playing，不动 EOF 标记
        let snapshot = state.sync_playback_snapshot(false, None).unwrap();
        assert!(!snapshot.playing);
        assert!(!snapshot.eof_reached);

        // 从头重播时 EOF 必须同步清零
        let snapshot = state.sync_playback_snapshot(true, Some(false)).unwrap();
        assert!(snapshot.playing);
        assert!(!snapshot.eof_reached);
    }

    #[test]
    fn test_zoom_percent_to_mpv_log2() {
        assert!((zoom_percent_to_mpv_log2(100.0) - 0.0).abs() < 1e-6);
        assert!((zoom_percent_to_mpv_log2(122.0) - 1.22_f64.log2()).abs() < 1e-6);
    }
}
