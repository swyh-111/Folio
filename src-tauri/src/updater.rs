//! 基于 GitHub Releases 的轻量更新检测：
//! - 使用 Windows 原生 WinHTTP（零额外 TLS/HTTP 依赖，自动复用系统代理与 TLS 1.2/1.3）；
//! - 优先请求 `api.github.com/repos/swyh-111/Folio/releases/latest` 获取版本号、更新说明与安装包直链；
//! - 若遇到 API 限流（403/429），自动回退到 `github.com/swyh-111/Folio/releases/latest` 的 302 跳转头解析最新标签；
//! - 仓库尚未发布任何 Release（404）时平静返回 `has_update: false`，不报错、不打扰用户。

use serde::{Deserialize, Serialize};

const GITHUB_API_HOST: &str = "api.github.com";
const GITHUB_WEB_HOST: &str = "github.com";
const RELEASES_LATEST_API_PATH: &str = "/repos/swyh-111/Folio/releases/latest";
const RELEASES_LATEST_WEB_PATH: &str = "/swyh-111/Folio/releases/latest";
const RELEASES_PAGE_URL: &str = "https://github.com/swyh-111/Folio/releases";
const MAX_RESPONSE_BYTES: usize = 512 * 1024;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub has_update: bool,
    pub release_name: Option<String>,
    pub release_notes: Option<String>,
    pub release_url: String,
    pub download_url: Option<String>,
    pub asset_name: Option<String>,
    pub asset_size: Option<u64>,
    pub published_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GitHubRelease {
    tag_name: Option<String>,
    name: Option<String>,
    body: Option<String>,
    html_url: Option<String>,
    published_at: Option<String>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    assets: Vec<GitHubAsset>,
}

#[derive(Debug, Deserialize)]
struct GitHubAsset {
    name: String,
    browser_download_url: String,
    #[serde(default)]
    size: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct ParsedSemver {
    major: u64,
    minor: u64,
    patch: u64,
    is_prerelease: bool,
}

/// 归一化版本字符串（去掉前导 `v`/`V` 与空白）。
fn normalize_version_tag(raw: &str) -> String {
    let trimmed = raw.trim();
    let stripped = trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed);
    stripped.trim().to_string()
}

/// 解析常见语义化版本号：`1.0.0` / `v1.2.3` / `1.2` / `v1.2.0-rc.1+build`。
fn parse_semver(raw: &str) -> Option<ParsedSemver> {
    let norm = normalize_version_tag(raw);
    if norm.is_empty() {
        return None;
    }
    let without_build = norm.split('+').next().unwrap_or("");
    let (core, is_prerelease) = match without_build.split_once('-') {
        Some((c, pre)) => (c, !pre.trim().is_empty()),
        None => (without_build, false),
    };
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = match parts.next() {
        Some(p) => p.parse::<u64>().ok()?,
        None => 0,
    };
    if parts.next().is_some() {
        return None;
    }
    Some(ParsedSemver {
        major,
        minor,
        patch,
        is_prerelease,
    })
}

/// 仅当 `latest` 严格高于 `current` 时返回 `true`。
/// 同主次修订号下，正式版高于预发布版（`1.0.0` > `1.0.0-rc.1`）。
pub fn is_newer_version(current: &str, latest: &str) -> bool {
    let (Some(cur), Some(lat)) = (parse_semver(current), parse_semver(latest)) else {
        return false;
    };
    let cur_tuple = (cur.major, cur.minor, cur.patch, !cur.is_prerelease);
    let lat_tuple = (lat.major, lat.minor, lat.patch, !lat.is_prerelease);
    lat_tuple > cur_tuple
}

fn is_safe_github_url(url: &str) -> bool {
    let lower = url.trim().to_ascii_lowercase();
    lower.starts_with("https://github.com/")
        || lower.starts_with("https://objects.githubusercontent.com/")
        || lower.starts_with("https://release-assets.githubusercontent.com/")
}

fn no_update_result(current: &str) -> UpdateCheckResult {
    UpdateCheckResult {
        current_version: normalize_version_tag(current),
        latest_version: None,
        has_update: false,
        release_name: None,
        release_notes: None,
        release_url: RELEASES_PAGE_URL.to_string(),
        download_url: None,
        asset_name: None,
        asset_size: None,
        published_at: None,
    }
}

fn pick_preferred_asset(assets: &[GitHubAsset]) -> Option<&GitHubAsset> {
    let find_ext = |exts: &[&str]| {
        assets.iter().find(|a| {
            let lower = a.name.to_ascii_lowercase();
            is_safe_github_url(&a.browser_download_url)
                && exts.iter().any(|ext| lower.ends_with(ext))
        })
    };
    find_ext(&[".exe"])
        .or_else(|| find_ext(&[".msi"]))
        .or_else(|| find_ext(&[".zip", ".7z"]))
}

fn build_result_from_release(current: &str, release: GitHubRelease) -> UpdateCheckResult {
    if release.draft || release.prerelease {
        return no_update_result(current);
    }
    let Some(raw_tag) = release.tag_name.as_deref() else {
        return no_update_result(current);
    };
    let latest_version = normalize_version_tag(raw_tag);
    if parse_semver(&latest_version).is_none() {
        return no_update_result(current);
    }
    let has_update = is_newer_version(current, &latest_version);
    let release_url = release
        .html_url
        .filter(|u| is_safe_github_url(u))
        .unwrap_or_else(|| format!("{RELEASES_PAGE_URL}/tag/{}", raw_tag.trim()));
    let release_name = release
        .name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let release_notes = release
        .body
        .map(|s| s.replace("\r\n", "\n").trim().to_string())
        .filter(|s| !s.is_empty());
    let preferred = pick_preferred_asset(&release.assets);

    UpdateCheckResult {
        current_version: normalize_version_tag(current),
        latest_version: Some(latest_version),
        has_update,
        release_name,
        release_notes,
        release_url,
        download_url: preferred.map(|a| a.browser_download_url.clone()),
        asset_name: preferred.map(|a| a.name.clone()),
        asset_size: preferred.and_then(|a| a.size),
        published_at: release
            .published_at
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
    }
}

fn parse_github_release_json(current: &str, json_bytes: &[u8]) -> Result<UpdateCheckResult, String> {
    let release: GitHubRelease =
        serde_json::from_slice(json_bytes).map_err(|e| format!("Invalid GitHub release JSON: {e}"))?;
    Ok(build_result_from_release(current, release))
}

/// 从 `https://github.com/swyh-111/Folio/releases/latest` 的 `Location` 头中提取 tag。
fn extract_tag_from_redirect_location(location: &str) -> Option<String> {
    let trimmed = location.trim();
    let idx = trimmed.find("/releases/tag/")?;
    let rest = &trimmed[idx + "/releases/tag/".len()..];
    let tag = rest.split(['?', '#', '/']).next()?.trim();
    if tag.is_empty() {
        None
    } else {
        Some(tag.to_string())
    }
}

#[cfg(windows)]
mod http_win {
    use super::MAX_RESPONSE_BYTES;
    use std::ffi::c_void;
    use windows::core::PCWSTR;
    use windows::Win32::Networking::WinHttp::{
        WinHttpCloseHandle, WinHttpConnect, WinHttpOpen, WinHttpOpenRequest,
        WinHttpQueryDataAvailable, WinHttpQueryHeaders, WinHttpReadData, WinHttpReceiveResponse,
        WinHttpSendRequest, WinHttpSetOption, WinHttpSetTimeouts,
        WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
        WINHTTP_DISABLE_REDIRECTS, WINHTTP_FLAG_SECURE, WINHTTP_OPTION_DISABLE_FEATURE,
        WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_QUERY_LOCATION, WINHTTP_QUERY_STATUS_CODE,
    };

    pub struct HttpResponse {
        pub status: u32,
        pub location: Option<String>,
        pub body: Vec<u8>,
    }

    struct WinHttpHandle(*mut c_void);

    impl WinHttpHandle {
        fn new(ptr: *mut c_void) -> Option<Self> {
            if ptr.is_null() {
                None
            } else {
                Some(Self(ptr))
            }
        }
    }

    impl Drop for WinHttpHandle {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    let _ = WinHttpCloseHandle(self.0);
                }
            }
        }
    }

    fn to_wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn query_status_code(request: *mut c_void) -> Result<u32, String> {
        let mut status: u32 = 0;
        let mut len: u32 = std::mem::size_of::<u32>() as u32;
        unsafe {
            WinHttpQueryHeaders(
                request,
                WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                PCWSTR::null(),
                Some((&mut status as *mut u32).cast::<c_void>()),
                &mut len,
                std::ptr::null_mut(),
            )
            .map_err(|e| format!("WinHttpQueryHeaders(status) failed: {e}"))?;
        }
        Ok(status)
    }

    fn query_location_header(request: *mut c_void) -> Option<String> {
        let mut buf = vec![0u16; 1024];
        let mut byte_len = (buf.len() * 2) as u32;
        let ok = unsafe {
            WinHttpQueryHeaders(
                request,
                WINHTTP_QUERY_LOCATION,
                PCWSTR::null(),
                Some(buf.as_mut_ptr().cast::<c_void>()),
                &mut byte_len,
                std::ptr::null_mut(),
            )
            .is_ok()
        };
        if !ok || byte_len == 0 {
            return None;
        }
        let u16_len = (byte_len as usize / 2).min(buf.len());
        let text = String::from_utf16_lossy(&buf[..u16_len]);
        let trimmed = text.trim_end_matches('\0').trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    }

    pub fn https_get(
        host: &str,
        path: &str,
        user_agent: &str,
        extra_headers: &str,
        follow_redirects: bool,
        read_body: bool,
    ) -> Result<HttpResponse, String> {
        let ua_w = to_wide_null(user_agent);
        let session = unsafe {
            WinHttpHandle::new(WinHttpOpen(
                PCWSTR(ua_w.as_ptr()),
                WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                PCWSTR::null(),
                PCWSTR::null(),
                0,
            ))
            .or_else(|| {
                WinHttpHandle::new(WinHttpOpen(
                    PCWSTR(ua_w.as_ptr()),
                    WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                    PCWSTR::null(),
                    PCWSTR::null(),
                    0,
                ))
            })
        }
        .ok_or_else(|| "WinHttpOpen failed".to_string())?;

        unsafe {
            let _ = WinHttpSetTimeouts(session.0, 5_000, 6_000, 6_000, 8_000);
        }

        let host_w = to_wide_null(host);
        let connect = unsafe {
            WinHttpHandle::new(WinHttpConnect(session.0, PCWSTR(host_w.as_ptr()), 443, 0))
        }
        .ok_or_else(|| "WinHttpConnect failed".to_string())?;

        let verb_w = to_wide_null("GET");
        let path_w = to_wide_null(path);
        let request = unsafe {
            WinHttpHandle::new(WinHttpOpenRequest(
                connect.0,
                PCWSTR(verb_w.as_ptr()),
                PCWSTR(path_w.as_ptr()),
                PCWSTR::null(),
                PCWSTR::null(),
                std::ptr::null(),
                WINHTTP_FLAG_SECURE,
            ))
        }
        .ok_or_else(|| "WinHttpOpenRequest failed".to_string())?;

        if !follow_redirects {
            let disable_flag: u32 = WINHTTP_DISABLE_REDIRECTS;
            unsafe {
                let _ = WinHttpSetOption(
                    Some(request.0),
                    WINHTTP_OPTION_DISABLE_FEATURE,
                    Some(&disable_flag.to_ne_bytes()),
                );
            }
        }

        let headers_w: Vec<u16> = extra_headers.encode_utf16().collect();
        unsafe {
            WinHttpSendRequest(
                request.0,
                if headers_w.is_empty() {
                    None
                } else {
                    Some(headers_w.as_slice())
                },
                None,
                0,
                0,
                0,
            )
            .map_err(|e| format!("WinHttpSendRequest failed: {e}"))?;

            WinHttpReceiveResponse(request.0, std::ptr::null_mut())
                .map_err(|e| format!("WinHttpReceiveResponse failed: {e}"))?;
        }

        let status = query_status_code(request.0)?;
        let location = query_location_header(request.0);

        let mut body = Vec::new();
        if read_body {
            loop {
                let mut available: u32 = 0;
                unsafe {
                    WinHttpQueryDataAvailable(request.0, &mut available)
                        .map_err(|e| format!("WinHttpQueryDataAvailable failed: {e}"))?;
                }
                if available == 0 {
                    break;
                }
                let remaining_cap = MAX_RESPONSE_BYTES.saturating_sub(body.len());
                if remaining_cap == 0 {
                    break;
                }
                let to_read = (available as usize).min(remaining_cap).min(16 * 1024);
                let mut chunk = vec![0u8; to_read];
                let mut read_bytes: u32 = 0;
                unsafe {
                    WinHttpReadData(
                        request.0,
                        chunk.as_mut_ptr().cast::<c_void>(),
                        to_read as u32,
                        &mut read_bytes,
                    )
                    .map_err(|e| format!("WinHttpReadData failed: {e}"))?;
                }
                if read_bytes == 0 {
                    break;
                }
                body.extend_from_slice(&chunk[..read_bytes as usize]);
            }
        }

        Ok(HttpResponse {
            status,
            location,
            body,
        })
    }
}

#[cfg(windows)]
fn check_for_updates_blocking() -> Result<UpdateCheckResult, String> {
    let current = env!("CARGO_PKG_VERSION");
    let ua = format!("Folio/{current}");
    let api_headers = "Accept: application/vnd.github+json\r\nX-GitHub-Api-Version: 2022-11-28\r\n";

    let api_attempt = http_win::https_get(
        GITHUB_API_HOST,
        RELEASES_LATEST_API_PATH,
        &ua,
        api_headers,
        true,
        true,
    );

    match api_attempt {
        Ok(resp) if resp.status == 200 => return parse_github_release_json(current, &resp.body),
        Ok(resp) if resp.status == 404 => return Ok(no_update_result(current)),
        // API 限流（403/429）或临时错误：回退到网页 302 跳转探测，无速率限制
        Ok(_) | Err(_) => {}
    }

    let web_resp = http_win::https_get(
        GITHUB_WEB_HOST,
        RELEASES_LATEST_WEB_PATH,
        &ua,
        "",
        false,
        false,
    )?;

    if (300..400).contains(&web_resp.status) {
        if let Some(loc) = web_resp.location.as_deref() {
            if let Some(raw_tag) = extract_tag_from_redirect_location(loc) {
                let latest_version = normalize_version_tag(&raw_tag);
                if parse_semver(&latest_version).is_some() {
                    let release_url = if is_safe_github_url(loc) {
                        loc.to_string()
                    } else {
                        format!("{RELEASES_PAGE_URL}/tag/{raw_tag}")
                    };
                    return Ok(UpdateCheckResult {
                        current_version: normalize_version_tag(current),
                        latest_version: Some(latest_version.clone()),
                        has_update: is_newer_version(current, &latest_version),
                        release_name: Some(format!("Folio v{latest_version}")),
                        release_notes: None,
                        release_url,
                        download_url: None,
                        asset_name: None,
                        asset_size: None,
                        published_at: None,
                    });
                }
            }
            // 重定向回 `/releases` 列表页说明仓库尚无正式 Release
            return Ok(no_update_result(current));
        }
    }

    if web_resp.status == 404 || web_resp.status == 200 {
        return Ok(no_update_result(current));
    }

    Err(format!(
        "GitHub release check returned HTTP {}",
        web_resp.status
    ))
}

#[cfg(not(windows))]
fn check_for_updates_blocking() -> Result<UpdateCheckResult, String> {
    Ok(no_update_result(env!("CARGO_PKG_VERSION")))
}

/// 检测 GitHub 仓库 `swyh-111/Folio` 是否发布了更高版本。
#[tauri::command]
pub async fn check_for_updates() -> Result<UpdateCheckResult, String> {
    tokio::task::spawn_blocking(check_for_updates_blocking)
        .await
        .map_err(|e| format!("Update check task failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison_handles_v_prefix_and_prerelease() {
        assert!(is_newer_version("1.0.0", "1.0.1"));
        assert!(is_newer_version("1.0.0", "v1.1.0"));
        assert!(is_newer_version("1.0.0", "V2.0.0"));
        assert!(is_newer_version("0.7.0", "1.0.0"));
        assert!(is_newer_version("1.0.0", "1.2"));
        assert!(is_newer_version("1.0.0-rc.1", "1.0.0"));

        assert!(!is_newer_version("1.0.0", "1.0.0"));
        assert!(!is_newer_version("1.0.0", "v1.0.0"));
        assert!(!is_newer_version("1.0.0", "0.9.9"));
        assert!(!is_newer_version("1.0.0", "1.0.0-beta.1"));
        assert!(!is_newer_version("1.0.0", "not-a-version"));
    }

    #[test]
    fn parse_release_json_picks_exe_asset_and_detects_update() {
        let json = br####"{
          "tag_name": "v1.1.0",
          "name": "Folio v1.1.0",
          "body": "### Highlights\r\n- Faster thumbnails\r\n- Bug fixes",
          "html_url": "https://github.com/swyh-111/Folio/releases/tag/v1.1.0",
          "published_at": "2026-12-20T08:00:00Z",
          "draft": false,
          "prerelease": false,
          "assets": [
            {
              "name": "SHA256SUMS.txt",
              "browser_download_url": "https://github.com/swyh-111/Folio/releases/download/v1.1.0/SHA256SUMS.txt",
              "size": 128
            },
            {
              "name": "folio_explorer.exe",
              "browser_download_url": "https://github.com/swyh-111/Folio/releases/download/v1.1.0/folio_explorer.exe",
              "size": 19241984
            }
          ]
        }"####;

        let res = parse_github_release_json("1.0.0", json).expect("parse ok");
        assert_eq!(res.current_version, "1.0.0");
        assert_eq!(res.latest_version.as_deref(), Some("1.1.0"));
        assert!(res.has_update);
        assert_eq!(res.release_name.as_deref(), Some("Folio v1.1.0"));
        assert_eq!(
            res.release_notes.as_deref(),
            Some("### Highlights\n- Faster thumbnails\n- Bug fixes")
        );
        assert_eq!(res.asset_name.as_deref(), Some("folio_explorer.exe"));
        assert_eq!(res.asset_size, Some(19241984));
        assert!(res
            .download_url
            .as_deref()
            .unwrap()
            .ends_with("/folio_explorer.exe"));
    }

    #[test]
    fn parse_release_json_ignores_same_version_or_draft() {
        let same = br#"{"tag_name":"v1.0.0","draft":false,"prerelease":false}"#;
        let res_same = parse_github_release_json("1.0.0", same).expect("parse ok");
        assert!(!res_same.has_update);
        assert_eq!(res_same.latest_version.as_deref(), Some("1.0.0"));

        let draft = br#"{"tag_name":"v2.0.0","draft":true,"prerelease":false}"#;
        let res_draft = parse_github_release_json("1.0.0", draft).expect("parse ok");
        assert!(!res_draft.has_update);
        assert_eq!(res_draft.latest_version, None);
    }

    #[test]
    fn extract_tag_from_redirect_works() {
        assert_eq!(
            extract_tag_from_redirect_location(
                "https://github.com/swyh-111/Folio/releases/tag/v1.0.2"
            ),
            Some("v1.0.2".to_string())
        );
        assert_eq!(
            extract_tag_from_redirect_location(
                "https://github.com/swyh-111/Folio/releases/tag/1.2.0?foo=bar"
            ),
            Some("1.2.0".to_string())
        );
        assert_eq!(
            extract_tag_from_redirect_location("https://github.com/swyh-111/Folio/releases"),
            None
        );
    }

    #[test]
    #[ignore]
    fn live_github_release_check() {
        let res = check_for_updates_blocking().expect("live WinHTTP check should succeed");
        println!("live_result={res:?}");
        assert_eq!(res.current_version, env!("CARGO_PKG_VERSION"));
    }
}
