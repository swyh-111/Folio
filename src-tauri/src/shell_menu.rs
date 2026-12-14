//! Windows 资源管理器原生右键菜单（Shell `IContextMenu`）。
//!
//! 菜单在独立的 STA 线程上以隐藏窗口为宿主弹出，并把菜单消息转发给
//! `IContextMenu2/3`，使 7-Zip / Bandizip / WinRAR 的级联子菜单与自绘图标正常工作。

use std::path::PathBuf;

/// 把 `/` 换成 `\`，去掉 `\\?\` 扩展前缀（UNC 形式还原为 `\\server\share`），
/// 并把不带斜杠的盘符根（`C:`）规范为 `C:\`。
fn normalize_path(raw: &str) -> String {
    let mut p = raw.trim().replace('/', "\\");
    if let Some(rest) = p.strip_prefix("\\\\?\\UNC\\") {
        p = format!("\\\\{rest}");
    } else if let Some(rest) = p.strip_prefix("\\\\?\\") {
        p = rest.to_string();
    }
    let bytes = p.as_bytes();
    if bytes.len() == 2 && bytes[1] == b':' {
        p.push('\\');
    } else if bytes.len() > 3 && p.ends_with('\\') {
        p.pop();
    }
    p
}

/// 词法父目录：`C:\a\b` -> `C:\a`，`C:\a` -> `C:\`，相对名 -> `None`。
/// 只做字符串处理，不访问文件系统。
fn lexical_parent(path: &str) -> Option<String> {
    let idx = path.rfind('\\')?;
    let bytes = path.as_bytes();
    // `\a`、`\\a`：没有可比较的父目录
    if idx <= 1 {
        return None;
    }
    if idx == 2 && bytes[1] == b':' {
        return Some(format!("{}\\", &path[..2]));
    }
    Some(path[..idx].to_string())
}

/// 选出交给 Shell 的目标。
///
/// 空路径与不存在的路径被过滤；多选仅当全部位于同一父目录（Windows 下不区分大小写）
/// 时保留，否则退回首个（锚点）路径，保证 `GetUIObjectOf` 能正常打开。
pub(crate) fn select_menu_targets(paths: &[String]) -> Result<Vec<PathBuf>, String> {
    let mut valid: Vec<String> = paths
        .iter()
        .filter(|p| !p.trim().is_empty())
        .map(|p| normalize_path(p))
        .filter(|p| std::path::Path::new(p).exists())
        .collect();
    if valid.is_empty() {
        return Err("没有有效的目标路径".to_string());
    }
    let parents: Vec<Option<String>> = valid.iter().map(|p| lexical_parent(p)).collect();
    let same_parent = parents.iter().all(|p| match (&parents[0], p) {
        (Some(a), Some(b)) => a.eq_ignore_ascii_case(b),
        (None, None) => true,
        _ => false,
    });
    if !same_parent {
        valid.truncate(1);
    }
    Ok(valid.into_iter().map(PathBuf::from).collect())
}

#[cfg(windows)]
mod win {
    use std::cell::Cell;
    use std::mem::ManuallyDrop;
    use std::path::PathBuf;
    use std::ptr::null_mut;
    use std::sync::OnceLock;
    use std::time::{Duration, Instant};
    use windows::core::{Interface, PCSTR, PCWSTR};
    use windows::Win32::Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, POINT, WPARAM};
    use windows::Win32::System::Com::CoTaskMemFree;
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::Ole::{OleInitialize, OleUninitialize};
    use windows::Win32::UI::Shell::Common::ITEMIDLIST;
    use windows::Win32::UI::Shell::{
        IContextMenu, IContextMenu2, IContextMenu3, IShellFolder, ILFindLastID, SHBindToParent,
        SHParseDisplayName, CMINVOKECOMMANDINFO, CMINVOKECOMMANDINFOEX, CMF_EXPLORE,
        CMF_EXTENDEDVERBS, CMF_NORMAL, CMIC_MASK_PTINVOKE,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreatePopupMenu, CreateWindowExW, DefWindowProcW, DestroyMenu, DestroyWindow,
        DispatchMessageW, GetCursorPos, PeekMessageW, PostMessageW, RegisterClassExW,
        SetForegroundWindow, TrackPopupMenuEx, TranslateMessage, HMENU, MSG, PM_REMOVE,
        SW_SHOWNORMAL, TPM_LEFTALIGN, TPM_RETURNCMD, TPM_RIGHTBUTTON, WINDOW_EX_STYLE, WM_DRAWITEM,
        WM_INITMENUPOPUP, WM_MEASUREITEM, WM_MENUCHAR, WM_NULL, WNDCLASSEXW, WS_POPUP,
    };

    const CLASS_NAME: PCWSTR = windows::core::w!("FolioShellMenuOwner");
    // windows crate 未导出该常量（shobjidl_core.h: CMIC_MASK_UNICODE 0x00004000）
    const CMIC_MASK_UNICODE: u32 = 0x0000_4000;
    const ID_CMD_FIRST: u32 = 1;
    const ID_CMD_LAST: u32 = 0x7FFF;

    thread_local! {
        static CM3: Cell<*mut IContextMenu3> = const { Cell::new(null_mut()) };
        static CM2: Cell<*mut IContextMenu2> = const { Cell::new(null_mut()) };
    }

    fn set_menu_ptrs(p3: *mut IContextMenu3, p2: *mut IContextMenu2) {
        CM3.with(|c| c.set(p3));
        CM2.with(|c| c.set(p2));
    }

    /// 析构时清空线程局部的菜单指针，避免之后的窗口消息访问已释放的 Shell 对象。
    struct ClearMenuPtrs;
    impl Drop for ClearMenuPtrs {
        fn drop(&mut self) {
            set_menu_ptrs(null_mut(), null_mut());
        }
    }

    /// 释放完整 PIDL。
    struct Pidl(*mut ITEMIDLIST);
    impl Drop for Pidl {
        fn drop(&mut self) {
            unsafe { CoTaskMemFree(Some(self.0.cast())) };
        }
    }

    /// 销毁弹出菜单。
    struct MenuGuard(HMENU);
    impl Drop for MenuGuard {
        fn drop(&mut self) {
            unsafe {
                let _ = DestroyMenu(self.0);
            }
        }
    }

    /// 销毁隐藏的宿主窗口。
    struct HwndGuard(HWND);
    impl Drop for HwndGuard {
        fn drop(&mut self) {
            unsafe {
                let _ = DestroyWindow(self.0);
            }
        }
    }

    /// 保证 `OleUninitialize` 执行；必须最先声明，最后析构。
    struct OleGuard;
    impl Drop for OleGuard {
        fn drop(&mut self) {
            unsafe { OleUninitialize() };
        }
    }

    /// 把需要 Shell 自处理的菜单消息转给 `IContextMenu3`，失败再退回 `IContextMenu2`。
    /// 返回 `None` 表示交给 `DefWindowProc`。
    unsafe fn forward_menu_msg(msg: u32, wparam: WPARAM, lparam: LPARAM) -> Option<LRESULT> {
        let p3 = CM3.with(Cell::get);
        if !p3.is_null() {
            // 只借用接口，引用计数仍由 popup_menu 里的接口变量持有
            let cm3 = ManuallyDrop::new(IContextMenu3::from_raw(p3.cast()));
            let mut lres = LRESULT(0);
            if cm3
                .HandleMenuMsg2(msg, wparam, lparam, Some(&mut lres))
                .is_ok()
            {
                return Some(lres);
            }
        }
        if msg == WM_MENUCHAR {
            return None;
        }
        let p2 = CM2.with(Cell::get);
        if !p2.is_null() {
            let cm2 = ManuallyDrop::new(IContextMenu2::from_raw(p2.cast()));
            if cm2.HandleMenuMsg(msg, wparam, lparam).is_ok() {
                return Some(LRESULT(0));
            }
        }
        None
    }

    unsafe extern "system" fn owner_wndproc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        match msg {
            WM_INITMENUPOPUP | WM_DRAWITEM | WM_MEASUREITEM | WM_MENUCHAR => {
                match forward_menu_msg(msg, wparam, lparam) {
                    Some(res) => res,
                    None => DefWindowProcW(hwnd, msg, wparam, lparam),
                }
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }

    fn module_instance() -> Result<HINSTANCE, String> {
        let module = unsafe { GetModuleHandleW(None) }.map_err(|e| format!("获取模块句柄失败: {e}"))?;
        Ok(HINSTANCE(module.0))
    }

    /// 注册宿主窗口类（进程内只注册一次），返回类名原子。
    fn ensure_class(hinstance: HINSTANCE) -> Result<u16, String> {
        static ATOM: OnceLock<u16> = OnceLock::new();
        if let Some(a) = ATOM.get() {
            return Ok(*a);
        }
        let wc = WNDCLASSEXW {
            cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
            style: Default::default(),
            lpfnWndProc: Some(owner_wndproc),
            cbClsExtra: 0,
            cbWndExtra: 0,
            hInstance: hinstance,
            hIcon: Default::default(),
            hCursor: Default::default(),
            hbrBackground: Default::default(),
            lpszMenuName: PCWSTR::null(),
            lpszClassName: CLASS_NAME,
            hIconSm: Default::default(),
        };
        let atom = unsafe { RegisterClassExW(&wc) };
        if atom == 0 {
            return Err(format!(
                "注册菜单宿主窗口类失败: {}",
                std::io::Error::last_os_error()
            ));
        }
        let _ = ATOM.set(atom);
        Ok(atom)
    }

    /// 简短地泵一遍消息，让同步初始化的 Shell 扩展在拆掉宿主窗口前收尾。
    unsafe fn pump_messages(duration: Duration) {
        let deadline = Instant::now() + duration;
        let mut msg = MSG::default();
        while Instant::now() < deadline {
            if PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            } else {
                std::thread::sleep(Duration::from_millis(1));
            }
        }
    }

    /// 在已 `OleInitialize` 的 STA 线程上弹出菜单；返回用户是否执行了菜单命令。
    unsafe fn popup_menu(
        main_hwnd: isize,
        targets: &[PathBuf],
        extended: bool,
    ) -> Result<bool, String> {
        let mut full_pidls: Vec<Pidl> = Vec::with_capacity(targets.len());
        for t in targets {
            let wide: Vec<u16> = t
                .to_string_lossy()
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();
            let mut pidl: *mut ITEMIDLIST = null_mut();
            SHParseDisplayName(PCWSTR(wide.as_ptr()), None, &mut pidl, 0, None)
                .map_err(|e| format!("解析路径失败 ({}): {e}", t.display()))?;
            full_pidls.push(Pidl(pidl));
        }

        // 单个目标：父文件夹 + 该项的相对 PIDL（文件、文件夹、盘符根都适用）。
        // 多个目标已保证同一父目录：逐个取最后一个 ID。
        let (parent_folder, child_pidls): (IShellFolder, Vec<*const ITEMIDLIST>) =
            if full_pidls.len() == 1 {
                let mut child: *mut ITEMIDLIST = null_mut();
                let folder = SHBindToParent::<IShellFolder>(full_pidls[0].0, Some(&mut child))
                    .map_err(|e| format!("绑定父文件夹失败: {e}"))?;
                (folder, vec![child])
            } else {
                let folder = SHBindToParent::<IShellFolder>(full_pidls[0].0, None)
                    .map_err(|e| format!("绑定父文件夹失败: {e}"))?;
                (
                    folder,
                    full_pidls
                        .iter()
                        .map(|p| ILFindLastID(p.0) as *const ITEMIDLIST)
                        .collect(),
                )
            };

        let hinstance = module_instance()?;
        ensure_class(hinstance)?;
        let helper_hwnd = CreateWindowExW(
            WINDOW_EX_STYLE(0),
            CLASS_NAME,
            PCWSTR::null(),
            WS_POPUP,
            0,
            0,
            0,
            0,
            None,
            None,
            Some(hinstance),
            None,
        )
        .map_err(|e| format!("创建菜单宿主窗口失败: {e}"))?;
        let _hwnd_guard = HwndGuard(helper_hwnd);

        let cm: IContextMenu = parent_folder
            .GetUIObjectOf(helper_hwnd, &child_pidls, None)
            .map_err(|e| format!("创建右键菜单失败: {e}"))?;

        let hmenu = CreatePopupMenu().map_err(|e| format!("创建菜单失败: {e}"))?;
        let _menu_guard = MenuGuard(hmenu);
        let mut flags = CMF_NORMAL | CMF_EXPLORE;
        if extended {
            flags |= CMF_EXTENDEDVERBS;
        }
        cm.QueryContextMenu(hmenu, 0, ID_CMD_FIRST, ID_CMD_LAST, flags)
            .ok()
            .map_err(|e| format!("填充右键菜单失败: {e}"))?;

        let cm3 = cm.cast::<IContextMenu3>().ok();
        let cm2 = cm.cast::<IContextMenu2>().ok();
        set_menu_ptrs(
            cm3.as_ref().map_or(null_mut(), |c| c.as_raw() as *mut IContextMenu3),
            cm2.as_ref().map_or(null_mut(), |c| c.as_raw() as *mut IContextMenu2),
        );
        let _clear = ClearMenuPtrs;

        let mut pt = POINT::default();
        GetCursorPos(&mut pt).map_err(|e| format!("获取光标位置失败: {e}"))?;
        let _ = SetForegroundWindow(helper_hwnd);
        let selected = TrackPopupMenuEx(
            hmenu,
            (TPM_RETURNCMD | TPM_RIGHTBUTTON | TPM_LEFTALIGN).0,
            pt.x,
            pt.y,
            helper_hwnd,
            None,
        );
        let _ = PostMessageW(Some(helper_hwnd), WM_NULL, WPARAM(0), LPARAM(0));
        set_menu_ptrs(null_mut(), null_mut());

        if selected.0 > 0 {
            let cmd_offset = (selected.0 as u32).saturating_sub(ID_CMD_FIRST) as usize;
            let ici = CMINVOKECOMMANDINFOEX {
                cbSize: std::mem::size_of::<CMINVOKECOMMANDINFOEX>() as u32,
                fMask: CMIC_MASK_UNICODE | CMIC_MASK_PTINVOKE,
                hwnd: HWND(main_hwnd as *mut _),
                lpVerb: PCSTR(cmd_offset as *const u8),
                lpParameters: PCSTR::null(),
                lpDirectory: PCSTR::null(),
                nShow: SW_SHOWNORMAL.0,
                dwHotKey: 0,
                hIcon: Default::default(),
                lpTitle: PCSTR::null(),
                lpVerbW: PCWSTR(cmd_offset as *const u16),
                lpParametersW: PCWSTR::null(),
                lpDirectoryW: PCWSTR::null(),
                lpTitleW: PCWSTR::null(),
                ptInvoke: pt,
            };
            cm.InvokeCommand(&ici as *const CMINVOKECOMMANDINFOEX as *const CMINVOKECOMMANDINFO)
            .map_err(|e| format!("执行菜单命令失败: {e}"))?;
            pump_messages(Duration::from_millis(50));
            Ok(true)
        } else {
            Ok(false)
        }
    }

    /// 在专用 STA 线程上弹出菜单，并把结果送回异步调用方。
    pub(super) fn run(
        main_hwnd: isize,
        targets: Vec<PathBuf>,
        extended: bool,
    ) -> Result<tokio::sync::oneshot::Receiver<Result<bool, String>>, String> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let spawned = std::thread::Builder::new()
            .name("folio-shell-menu".into())
            .spawn(move || {
                let result = (|| {
                    // 已初始化时返回 S_FALSE，同样需要配对 Uninitialize
                    unsafe { OleInitialize(None) }.map_err(|e| format!("初始化 OLE 失败: {e}"))?;
                    let _ole = OleGuard;
                    unsafe { popup_menu(main_hwnd, &targets, extended) }
                })();
                let _ = tx.send(result);
            });
        if let Err(e) = spawned {
            return Err(format!("启动菜单线程失败: {e}"));
        }
        Ok(rx)
    }
}

/// 在鼠标位置弹出资源管理器的原生右键菜单。
/// 返回 `true` 表示执行了菜单命令，`false` 表示直接关闭了菜单。
#[cfg(windows)]
#[tauri::command]
pub async fn show_windows_context_menu(
    window: tauri::WebviewWindow,
    paths: Vec<String>,
    extended: Option<bool>,
) -> Result<bool, String> {
    // HWND 不是 Send，取出整数句柄再跨线程传递
    let main_hwnd = window
        .hwnd()
        .map_err(|e| format!("获取窗口句柄失败: {e}"))?
        .0 as isize;
    let targets = select_menu_targets(&paths)?;
    win::run(main_hwnd, targets, extended.unwrap_or(false))?
        .await
        .map_err(|_| "右键菜单线程异常退出".to_string())?
}

#[cfg(not(windows))]
#[tauri::command]
pub async fn show_windows_context_menu(
    window: tauri::WebviewWindow,
    paths: Vec<String>,
    extended: Option<bool>,
) -> Result<bool, String> {
    Err("仅 Windows 支持系统原生右键菜单".to_string())
}

#[cfg(test)]
mod tests {
    use super::select_menu_targets;
    use std::fs;
    use std::path::PathBuf;

    /// 建一个唯一的临时目录，返回 (root, dir_a, dir_b)
    fn fixture() -> (PathBuf, PathBuf, PathBuf) {
        static SEQ: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let n = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let root = std::env::temp_dir().join(format!(
            "folio_shell_menu_{}_{}",
            std::process::id(),
            n
        ));
        let (a, b) = (root.join("a"), root.join("b"));
        fs::create_dir_all(&a).unwrap();
        fs::create_dir_all(&b).unwrap();
        (root, a, b)
    }

    fn s(p: &std::path::Path) -> String {
        p.to_string_lossy().into_owned()
    }

    #[test]
    fn single_file() {
        let (root, a, _) = fixture();
        let f = a.join("one.7z");
        fs::write(&f, b"x").unwrap();
        let out = select_menu_targets(&[s(&f)]).unwrap();
        assert_eq!(out, vec![f.clone()]);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn multiple_files_same_folder_keeps_all() {
        let (root, a, _) = fixture();
        let files: Vec<PathBuf> = (0..14).map(|i| a.join(format!("{i:02}.7z"))).collect();
        for f in &files {
            fs::write(f, b"x").unwrap();
        }
        let names: Vec<String> = files.iter().map(|f| s(f)).collect();
        let out = select_menu_targets(&names).unwrap();
        assert_eq!(out, files);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn multiple_files_across_folders_falls_back_to_anchor() {
        let (root, a, b) = fixture();
        let f1 = a.join("first.7z");
        let f2 = b.join("second.7z");
        let f3 = a.join("third.7z");
        for f in [&f1, &f2, &f3] {
            fs::write(f, b"x").unwrap();
        }
        let out = select_menu_targets(&[s(&f1), s(&f2), s(&f3)]).unwrap();
        assert_eq!(out, vec![f1.clone()]);
        // 锚点是首个有效路径，而非首个传入的路径
        let out = select_menu_targets(&["".to_string(), s(&f2), s(&f1)]).unwrap();
        assert_eq!(out, vec![f2.clone()]);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn same_folder_different_case_keeps_all() {
        let (root, a, _) = fixture();
        let f = a.join("one.7z");
        fs::write(&f, b"x").unwrap();
        let g = a.join("two.7z");
        fs::write(&g, b"x").unwrap();
        let up = s(&a).to_uppercase();
        // 同一目录的大写与小写写法视为同一父目录，两个文件都保留（路径按传入原样返回）
        let out = select_menu_targets(&[s(&f), format!("{up}\\two.7z")]).unwrap();
        assert_eq!(out.len(), 2);
        assert_eq!(out[0], f.clone());
        assert!(out[1].to_string_lossy().eq_ignore_ascii_case(&s(&g)));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn drive_root_gets_backslash() {
        // 取临时目录所在盘符，保证测试在任何机器上都指向真实存在的盘符根
        let anchor = std::env::temp_dir().ancestors().last().unwrap().to_string_lossy().into_owned();
        let letter = anchor.trim_end_matches('\\').to_string();
        assert_eq!(letter.len(), 2);
        let out = select_menu_targets(&[letter.clone()]).unwrap();
        assert_eq!(out, vec![PathBuf::from(format!("{letter}\\"))]);
    }

    #[test]
    fn strips_extended_prefix_and_slashes() {
        let (root, a, _) = fixture();
        let f = a.join("one.7z");
        fs::write(&f, b"x").unwrap();
        let text = s(&f);
        let extended = format!("\\\\?\\{text}");
        let slashed = text.replace('\\', "/");
        let out = select_menu_targets(&[extended, slashed]).unwrap();
        assert_eq!(out, vec![f.clone(), f.clone()]);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn missing_paths_are_errors() {
        let (root, a, b) = fixture();
        let gone = a.join("nope.7z");
        assert_eq!(
            select_menu_targets(&[]).unwrap_err(),
            "没有有效的目标路径"
        );
        assert_eq!(
            select_menu_targets(&["".to_string(), "   ".to_string()]).unwrap_err(),
            "没有有效的目标路径"
        );
        assert_eq!(
            select_menu_targets(&[s(&gone)]).unwrap_err(),
            "没有有效的目标路径"
        );
        let keep = b.join("keep.7z");
        fs::write(&keep, b"x").unwrap();
        let out = select_menu_targets(&[s(&gone), s(&keep)]).unwrap();
        assert_eq!(out, vec![keep.clone()]);
        let _ = fs::remove_dir_all(root);
    }
}
