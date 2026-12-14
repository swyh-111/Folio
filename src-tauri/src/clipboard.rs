//! 与 Windows 系统剪贴板互操作：CF_HDROP + Preferred DropEffect。
//!
//! 目标：在 Folio 里 Ctrl+C 之后能在资源管理器里 Ctrl+V，反过来也成立。
//! 非 Windows 平台提供空实现，保证其它平台仍能编译。

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct SystemClipboard {
    pub paths: Vec<String>,
    pub cut: bool,
}

/// DROPFILES 里的宽字符路径区：每个路径以 NUL 结尾，整体再补一个 NUL（双 NUL 结束）。
pub(crate) fn build_wide_paths(paths: &[String]) -> Vec<u16> {
    let mut wide: Vec<u16> = Vec::new();
    for path in paths {
        wide.extend(path.encode_utf16());
        wide.push(0);
    }
    wide.push(0);
    wide
}

#[cfg(target_os = "windows")]
mod imp {
    use super::SystemClipboard;
    use std::time::Duration;
    use windows::core::HSTRING;
    use windows::Win32::Foundation::{GlobalFree, HANDLE, HGLOBAL, POINT};
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, GetClipboardData, IsClipboardFormatAvailable,
        OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
    };
    use windows::Win32::System::Memory::{
        GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE,
    };
    use windows::Win32::System::Ole::CF_HDROP;
    use windows::Win32::UI::Shell::{DragQueryFileW, DROPFILES, HDROP};

    const DROPEFFECT_COPY: u32 = 1;
    const DROPEFFECT_MOVE: u32 = 2;

    struct ClipboardGuard;

    impl Drop for ClipboardGuard {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseClipboard();
            }
        }
    }

    fn open_with_retry() -> Result<ClipboardGuard, String> {
        // 剪贴板会被其它程序短暂占用，重试几次比直接失败体验好得多
        for _ in 0..8 {
            if unsafe { OpenClipboard(None) }.is_ok() {
                return Ok(ClipboardGuard);
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        Err("剪贴板正被其它程序占用".to_string())
    }

    fn alloc_global(bytes: usize) -> Result<HANDLE, String> {
        unsafe { GlobalAlloc(GMEM_MOVEABLE, bytes) }
            .map(|handle| HANDLE(handle.0))
            .map_err(|_| "分配剪贴板内存失败".to_string())
    }

    pub fn set_clipboard(paths: &[String], cut: bool) -> Result<(), String> {
        if paths.is_empty() {
            return Ok(());
        }

        let wide = super::build_wide_paths(paths);

        let header = std::mem::size_of::<DROPFILES>();
        let total = header + wide.len() * 2;

        let _guard = open_with_retry()?;
        unsafe {
            EmptyClipboard().map_err(|_| "清空剪贴板失败".to_string())?;
        }

        let hmem = alloc_global(total)?;
        unsafe {
            let ptr = GlobalLock(HGLOBAL(hmem.0)) as *mut u8;
            if ptr.is_null() {
                // 尚未交给 SetClipboardData，内存仍归我们所有
                let _ = GlobalFree(Some(HGLOBAL(hmem.0)));
                return Err("锁定剪贴板内存失败".to_string());
            }
            let dropfiles = DROPFILES {
                pFiles: header as u32,
                pt: POINT { x: 0, y: 0 },
                fNC: windows::core::BOOL(0),
                fWide: windows::core::BOOL(1),
            };
            std::ptr::write_unaligned(ptr as *mut DROPFILES, dropfiles);
            std::ptr::copy_nonoverlapping(
                wide.as_ptr() as *const u8,
                ptr.add(header),
                wide.len() * 2,
            );
            let _ = GlobalUnlock(HGLOBAL(hmem.0));
        }

        // SetClipboardData 成功后内存归系统所有，不能自己释放；失败时必须释放
        if unsafe { SetClipboardData(CF_HDROP.0 as u32, Some(hmem)) }.is_err() {
            unsafe {
                let _ = GlobalFree(Some(HGLOBAL(hmem.0)));
            }
            return Err("写入剪贴板失败".to_string());
        }

        // Preferred DropEffect：让资源管理器知道这是「剪切」还是「复制」
        let format = unsafe { RegisterClipboardFormatW(&HSTRING::from("Preferred DropEffect")) };
        if format != 0 {
            if let Ok(effect_mem) = alloc_global(4) {
                unsafe {
                    let ptr = GlobalLock(HGLOBAL(effect_mem.0)) as *mut u32;
                    if ptr.is_null() {
                        let _ = GlobalFree(Some(HGLOBAL(effect_mem.0)));
                    } else {
                        *ptr = if cut {
                            DROPEFFECT_MOVE
                        } else {
                            DROPEFFECT_COPY
                        };
                        let _ = GlobalUnlock(HGLOBAL(effect_mem.0));
                        if SetClipboardData(format, Some(effect_mem)).is_err() {
                            let _ = GlobalFree(Some(HGLOBAL(effect_mem.0)));
                        }
                    }
                }
            }
        }

        Ok(())
    }

    pub fn get_clipboard() -> Result<Option<SystemClipboard>, String> {
        if unsafe { IsClipboardFormatAvailable(CF_HDROP.0 as u32) }.is_err() {
            return Ok(None);
        }

        let _guard = open_with_retry()?;

        let handle = unsafe { GetClipboardData(CF_HDROP.0 as u32) }
            .map_err(|_| "读取剪贴板失败".to_string())?;
        if handle.0.is_null() {
            return Ok(None);
        }
        let hdrop = HDROP(handle.0);

        let count = unsafe { DragQueryFileW(hdrop, u32::MAX, None) };
        let mut paths = Vec::with_capacity(count as usize);
        for index in 0..count {
            let len = unsafe { DragQueryFileW(hdrop, index, None) };
            if len == 0 {
                continue;
            }
            let mut buf = vec![0u16; len as usize + 1];
            let written = unsafe { DragQueryFileW(hdrop, index, Some(&mut buf)) };
            if written == 0 {
                continue;
            }
            buf.truncate(written as usize);
            paths.push(String::from_utf16_lossy(&buf));
        }
        // CF_HDROP 的句柄内存归剪贴板所有，由系统管理；这里绝不能调用 DragFinish 释放。

        let mut cut = false;
        let effect_format =
            unsafe { RegisterClipboardFormatW(&HSTRING::from("Preferred DropEffect")) };
        if effect_format != 0 {
            if let Ok(effect_handle) = unsafe { GetClipboardData(effect_format) } {
                let effect_mem = HGLOBAL(effect_handle.0);
                // 提前校验大小，避免把过小的 HGLOBAL 当成 u32 读取
                if unsafe { GlobalSize(effect_mem) } >= std::mem::size_of::<u32>() {
                    let ptr = unsafe { GlobalLock(effect_mem) } as *const u32;
                    if !ptr.is_null() {
                        cut = unsafe { *ptr } & DROPEFFECT_MOVE != 0;
                        let _ = unsafe { GlobalUnlock(effect_mem) };
                    }
                }
            }
        }

        if paths.is_empty() {
            Ok(None)
        } else {
            Ok(Some(SystemClipboard { paths, cut }))
        }
    }
}

#[cfg(target_os = "windows")]
pub fn set_system_clipboard(paths: Vec<String>, cut: bool) -> Result<(), String> {
    imp::set_clipboard(&paths, cut)
}

#[cfg(target_os = "windows")]
pub fn get_system_clipboard() -> Result<Option<SystemClipboard>, String> {
    imp::get_clipboard()
}

#[cfg(not(target_os = "windows"))]
pub fn set_system_clipboard(_paths: Vec<String>, _cut: bool) -> Result<(), String> {
    Err("当前平台不支持系统剪贴板".to_string())
}

#[cfg(not(target_os = "windows"))]
pub fn get_system_clipboard() -> Result<Option<SystemClipboard>, String> {
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wide_paths_are_double_null_terminated() {
        let paths = vec![
            "C:\\photos\\cover.jpg".to_string(),
            "X:\\1.下载\\套图\\说明.txt".to_string(),
        ];
        let wide = build_wide_paths(&paths);

        // 末尾必须是两个 NUL（DROPFILES 的结束约定）
        assert_eq!(wide[wide.len() - 1], 0);
        assert_eq!(wide[wide.len() - 2], 0);

        // 按 NUL 切分应得到两条路径，且没有空片段
        let mut segments: Vec<String> = Vec::new();
        let mut current: Vec<u16> = Vec::new();
        for unit in &wide {
            if *unit == 0 {
                if !current.is_empty() {
                    segments.push(String::from_utf16_lossy(&current));
                    current.clear();
                }
            } else {
                current.push(*unit);
            }
        }
        assert_eq!(segments, paths);
    }
}
