//! 索引库根目录 + 标签元数据。
//!
//! 标签存在**根目录内部**的 `.folio/meta.json` 里（相对路径为键），
//! 因此把整个文件夹搬走/改名，标签会跟着一起走；索引本身只是缓存，可以随时重建。

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::Manager;

pub const META_DIR: &str = ".folio";
pub const META_FILE: &str = "meta.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RootEntry {
    pub path: String,
    pub added_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TagInfo {
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub rating: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct MetaFile {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    entries: HashMap<String, TagInfo>,
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn normalize(path: &str) -> String {
    let trimmed = path.replace('/', "\\");
    if trimmed.len() > 3 {
        trimmed.trim_end_matches('\\').to_string()
    } else {
        trimmed
    }
}

pub fn roots_file(app: &tauri::AppHandle) -> PathBuf {
    app.path()
        .app_config_dir()
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("roots.json")
}

pub fn load_roots(app: &tauri::AppHandle) -> Vec<RootEntry> {
    let file = roots_file(app);
    let Ok(text) = fs::read_to_string(&file) else {
        return Vec::new();
    };
    serde_json::from_str::<Vec<RootEntry>>(&text).unwrap_or_default()
}

pub fn save_roots(app: &tauri::AppHandle, roots: &[RootEntry]) -> Result<(), String> {
    let file = roots_file(app);
    if let Some(parent) = file.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let text = serde_json::to_string_pretty(roots).map_err(|e| e.to_string())?;
    fs::write(file, text).map_err(|e| format!("保存索引库配置失败: {}", e))
}

/// 目录根（如 `C:\`）本身以反斜杠结尾，直接拼接会得到 `C:\\`，这里统一补齐边界。
fn boundary_prefix(root: &str) -> String {
    if root.ends_with('\\') {
        root.to_string()
    } else {
        format!("{}\\", root)
    }
}

fn path_components_lower(path: &str) -> Vec<String> {
    Path::new(&normalize(path))
        .components()
        .map(|part| part.as_os_str().to_string_lossy().to_lowercase())
        .collect()
}

/// 找出路径所属的根目录（最长前缀匹配）
pub fn find_root(path: &str, roots: &[RootEntry]) -> Option<RootEntry> {
    let target = normalize(path).to_lowercase();
    roots
        .iter()
        .filter(|root| {
            let root_path = normalize(&root.path).to_lowercase();
            target == root_path || target.starts_with(&boundary_prefix(&root_path))
        })
        .max_by_key(|root| normalize(&root.path).len())
        .cloned()
}

pub fn relative_to_root(path: &str, root: &str) -> Option<String> {
    let target_norm = normalize(path);
    let root_norm = normalize(root);
    let root_parts = path_components_lower(&root_norm);
    let target_parts = path_components_lower(&target_norm);

    // 组件级、大小写不敏感的前缀匹配：既处理 `\` 边界，也避免按字节下标切片 panic。
    if target_parts.len() <= root_parts.len() || !target_parts.starts_with(&root_parts) {
        return None;
    }

    let mut relative: Vec<String> = Vec::new();
    for component in Path::new(&target_norm).components().skip(root_parts.len()) {
        match component {
            std::path::Component::Normal(part) => {
                relative.push(part.to_string_lossy().into_owned());
            }
            // 相对路径里不应再出现盘符/根目录
            _ => return None,
        }
    }

    if relative.is_empty() {
        None
    } else {
        Some(relative.join("\\"))
    }
}

fn meta_path(root: &str) -> PathBuf {
    Path::new(root).join(META_DIR).join(META_FILE)
}

fn read_meta(root: &str) -> Result<MetaFile, String> {
    let file = meta_path(root);
    match fs::read_to_string(&file) {
        Ok(text) => serde_json::from_str::<MetaFile>(&text)
            .map_err(|e| format!("标签元数据已损坏 {}: {}", file.display(), e)),
        // 文件不存在视为「还没有标签」，这是正常情况
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(MetaFile::default()),
        Err(err) => Err(format!("读取标签元数据失败 {}: {}", file.display(), err)),
    }
}

fn write_meta(root: &str, meta: &MetaFile) -> Result<(), String> {
    let file = meta_path(root);
    let parent = file
        .parent()
        .ok_or_else(|| "无效的元数据路径".to_string())?;
    fs::create_dir_all(parent).map_err(|e| format!("创建 .folio 目录失败: {}", e))?;

    let text = serde_json::to_string_pretty(meta).map_err(|e| e.to_string())?;
    let tmp = file.with_file_name(format!("{}.tmp", META_FILE));
    let bak = file.with_file_name(format!("{}.bak", META_FILE));

    // 1) 先完整写入同目录临时文件，避免写到一半留下损坏的 meta.json
    fs::write(&tmp, text).map_err(|e| format!("写入标签临时文件失败: {}", e))?;

    // 2) 旧文件先备份，替换失败时回滚
    let had_old = fs::metadata(&file).is_ok();
    if had_old {
        if fs::metadata(&bak).is_ok() {
            let _ = fs::remove_file(&bak);
        }
        if let Err(e) = fs::rename(&file, &bak) {
            let _ = fs::remove_file(&tmp);
            return Err(format!("备份旧标签文件失败: {}", e));
        }
    }

    // 3) 原子替换；失败则把备份换回去
    if let Err(e) = fs::rename(&tmp, &file) {
        if had_old {
            let _ = fs::rename(&bak, &file);
        }
        let _ = fs::remove_file(&tmp);
        return Err(format!("替换标签文件失败: {}", e));
    }

    Ok(())
}

/// 读取元数据、合并单文件标签并原子写回。
/// 元数据损坏时直接报错，绝不静默用空表覆盖已有的标签。
fn upsert_tags(
    root: &str,
    rel: &str,
    tags: Vec<String>,
    note: Option<String>,
    rating: Option<u8>,
) -> Result<(), String> {
    let mut meta = read_meta(root)?;
    let key = rel.to_lowercase();
    let mut info = meta.entries.get(&key).cloned().unwrap_or_default();
    info.tags = tags
        .into_iter()
        .map(|tag| tag.trim().to_string())
        .filter(|tag| !tag.is_empty())
        .collect();
    info.tags.sort();
    info.tags.dedup();
    if let Some(note) = note {
        info.note = note;
    }
    if let Some(rating) = rating {
        info.rating = rating;
    }

    if info.tags.is_empty() && info.note.is_empty() && info.rating == 0 {
        meta.entries.remove(&key);
    } else {
        meta.entries.insert(key, info);
    }
    meta.version = 1;
    write_meta(root, &meta)
}

fn normalize_meta_rel(raw: &str) -> String {
    raw.trim()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_lowercase()
}

/// 从单个索引库的 `.folio/meta.json` 移除指定相对路径（及其子树）对应的标签/评分/备注。
/// 若 `.folio/meta.json` 不存在或没有命中条目，不会创建或重写文件。
fn remove_meta_entries(root: &str, deleted_rels: &[String]) -> Result<usize, String> {
    if deleted_rels.is_empty() || !meta_path(root).exists() {
        return Ok(0);
    }
    let targets: Vec<String> = deleted_rels
        .iter()
        .map(|r| normalize_meta_rel(r))
        .filter(|r| !r.is_empty())
        .collect();
    if targets.is_empty() {
        return Ok(0);
    }
    let mut meta = read_meta(root)?;
    let before = meta.entries.len();
    meta.entries.retain(|key, _| {
        let norm_key = normalize_meta_rel(key);
        !targets.iter().any(|target| {
            norm_key == *target
                || (norm_key.starts_with(target)
                    && norm_key.as_bytes().get(target.len()) == Some(&b'\\'))
        })
    });
    let removed = before.saturating_sub(meta.entries.len());
    if removed > 0 {
        meta.version = 1;
        write_meta(root, &meta)?;
    }
    Ok(removed)
}

/// 永久删除文件 / 文件夹后，同步清理所属索引库 `.folio/meta.json` 中的失效标签条目。
/// （移到回收站时不调用本函数，以便用户从回收站还原后仍保留原标签。）
pub fn remove_tags_for_paths(app: &tauri::AppHandle, deleted_paths: &[String]) -> usize {
    if deleted_paths.is_empty() {
        return 0;
    }
    let roots = load_roots(app);
    if roots.is_empty() {
        return 0;
    }
    let mut per_root: HashMap<String, Vec<String>> = HashMap::new();
    for path in deleted_paths {
        let Some(root) = find_root(path, &roots) else {
            continue;
        };
        let Some(rel) = relative_to_root(path, &root.path) else {
            continue;
        };
        per_root.entry(root.path).or_default().push(rel);
    }
    let mut total_removed = 0usize;
    for (root_path, rels) in per_root {
        if let Ok(n) = remove_meta_entries(&root_path, &rels) {
            total_removed += n;
        }
    }
    total_removed
}

/// 读取单个文件的标签；不在任何索引库内时返回空。
pub fn read_tags(app: &tauri::AppHandle, path: &str) -> TagInfo {
    let roots = load_roots(app);
    let Some(root) = find_root(path, &roots) else {
        return TagInfo::default();
    };
    let Some(rel) = relative_to_root(path, &root.path) else {
        return TagInfo::default();
    };
    let meta = match read_meta(&root.path) {
        Ok(meta) => meta,
        Err(err) => {
            eprintln!("{}", err);
            return TagInfo::default();
        }
    };
    meta.entries
        .get(&rel.to_lowercase())
        .cloned()
        .unwrap_or_default()
}

pub fn write_tags(
    app: &tauri::AppHandle,
    path: &str,
    tags: Vec<String>,
    note: Option<String>,
    rating: Option<u8>,
) -> Result<(), String> {
    let roots = load_roots(app);
    let Some(root) = find_root(path, &roots) else {
        return Err("该文件不在任何索引库里，请先在设置中添加索引库".to_string());
    };
    let Some(rel) = relative_to_root(path, &root.path) else {
        return Err("无法计算相对路径".to_string());
    };

    upsert_tags(&root.path, &rel, tags, note, rating)
}

/// 聚合所有索引库里的标签，供搜索筛选与自动补全使用。
pub fn collect_tags(app: &tauri::AppHandle) -> Vec<(String, usize)> {
    let roots = load_roots(app);
    let mut counts: HashMap<String, usize> = HashMap::new();
    for root in roots {
        let Ok(meta) = read_meta(&root.path) else {
            continue;
        };
        for info in meta.entries.values() {
            for tag in &info.tags {
                *counts.entry(tag.clone()).or_insert(0) += 1;
            }
        }
    }
    let mut list: Vec<(String, usize)> = counts.into_iter().collect();
    list.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    list
}

/// 绝对路径（小写）→ 标签，供索引搜索按标签过滤。
pub fn load_tag_map(app: &tauri::AppHandle) -> HashMap<String, TagInfo> {
    let roots = load_roots(app);
    let mut map: HashMap<String, TagInfo> = HashMap::new();
    for root in roots {
        let Ok(meta) = read_meta(&root.path) else {
            continue;
        };
        for (rel, info) in meta.entries {
            if info.tags.is_empty() {
                continue;
            }
            let full = format!("{}\\{}", normalize(&root.path), rel);
            map.insert(full.to_lowercase(), info);
        }
    }
    map
}

pub fn ensure_root(app: &tauri::AppHandle, path: &str) -> Result<Vec<RootEntry>, String> {
    let normalized = normalize(path);
    if !Path::new(&normalized).is_dir() {
        return Err("不是有效文件夹".to_string());
    }
    let mut roots = load_roots(app);
    if !roots
        .iter()
        .any(|r| normalize(&r.path).eq_ignore_ascii_case(&normalized))
    {
        roots.push(RootEntry {
            path: normalized,
            added_at: now_ms(),
        });
        save_roots(app, &roots)?;
    }
    Ok(roots)
}

#[derive(Debug, Clone, Serialize)]
pub struct TagCount {
    pub tag: String,
    pub count: usize,
}

#[tauri::command]
pub fn list_roots(app: tauri::AppHandle) -> Vec<RootEntry> {
    load_roots(&app)
}

#[tauri::command]
pub fn add_root(app: tauri::AppHandle, path: String) -> Result<Vec<RootEntry>, String> {
    ensure_root(&app, &path)
}

#[tauri::command]
pub fn remove_root(app: tauri::AppHandle, path: String) -> Result<Vec<RootEntry>, String> {
    let target = normalize(&path).to_lowercase();
    let mut roots = load_roots(&app);
    roots.retain(|root| normalize(&root.path).to_lowercase() != target);
    save_roots(&app, &roots)?;
    Ok(roots)
}

#[tauri::command]
pub fn get_tags(app: tauri::AppHandle, path: String) -> TagInfo {
    read_tags(&app, &path)
}

#[tauri::command]
pub fn set_tags(
    app: tauri::AppHandle,
    path: String,
    tags: Vec<String>,
    note: Option<String>,
    rating: Option<u8>,
) -> Result<(), String> {
    write_tags(&app, &path, tags, note, rating)
}

#[tauri::command]
pub fn list_tags(app: tauri::AppHandle) -> Vec<TagCount> {
    collect_tags(&app)
        .into_iter()
        .map(|(tag, count)| TagCount { tag, count })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn root_matching_prefers_longest_prefix() {
        let roots = vec![
            RootEntry {
                path: "C:\\a".to_string(),
                added_at: 0,
            },
            RootEntry {
                path: "C:\\a\\b".to_string(),
                added_at: 0,
            },
        ];
        assert_eq!(
            find_root("C:\\a\\b\\c.jpg", &roots).unwrap().path,
            "C:\\a\\b"
        );
        assert_eq!(find_root("C:\\a\\d.jpg", &roots).unwrap().path, "C:\\a");
        assert!(find_root("D:\\x.jpg", &roots).is_none());
        assert_eq!(
            relative_to_root("C:\\a\\b\\c.jpg", "C:\\a\\b").unwrap(),
            "c.jpg"
        );
    }

    #[test]
    fn tag_meta_roundtrip_inside_root() {
        let dir = std::env::temp_dir().join(format!("folio_tag_test_{}", now_ms()));
        fs::create_dir_all(&dir).unwrap();
        let root = dir.to_string_lossy().to_string();

        let mut meta = MetaFile::default();
        meta.entries.insert(
            "sub\\a.jpg".to_string(),
            TagInfo {
                tags: vec!["黑丝".to_string(), "精选".to_string()],
                note: String::new(),
                rating: 0,
            },
        );
        write_meta(&root, &meta).unwrap();

        // 元数据文件必须落在根目录内部，才能跟着文件夹一起搬走
        assert!(meta_path(&root).starts_with(&dir));
        let read = read_meta(&root).unwrap();
        assert_eq!(
            read.entries.get("sub\\a.jpg").unwrap().tags,
            vec!["黑丝", "精选"]
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn drive_root_matches_and_relativizes() {
        let roots = vec![RootEntry {
            path: "C:\\".to_string(),
            added_at: 0,
        }];
        let found = find_root("c:\\Users\\someone\\photo.jpg", &roots).unwrap();
        assert_eq!(found.path, "C:\\");
        assert_eq!(
            relative_to_root("C:\\Users\\someone\\photo.jpg", "C:\\").unwrap(),
            "Users\\someone\\photo.jpg"
        );

        // 盘符根与非根目录混用时仍取最长前缀
        let roots = vec![
            RootEntry {
                path: "C:\\".to_string(),
                added_at: 0,
            },
            RootEntry {
                path: "C:\\photos".to_string(),
                added_at: 0,
            },
        ];
        assert_eq!(
            find_root("C:\\photos\\a.jpg", &roots).unwrap().path,
            "C:\\photos"
        );
        assert_eq!(find_root("C:\\music\\a.mp3", &roots).unwrap().path, "C:\\");
    }

    #[test]
    fn relative_path_with_unicode_does_not_panic() {
        let rel = relative_to_root("c:\\照片\\子目录\\文件.jpg", "C:\\照片").unwrap();
        assert_eq!(rel, "子目录\\文件.jpg");

        // 大小写不同的同一根目录也能安全提取
        let rel = relative_to_root("C:\\Photos\\Sub\\A.JPG", "c:\\photos").unwrap();
        assert_eq!(rel, "Sub\\A.JPG");

        // 仅仅共享字符串前缀、但没有目录边界的不算子路径
        assert!(relative_to_root("C:\\photos2\\a.jpg", "C:\\photos").is_none());
        assert!(relative_to_root("C:\\photos", "C:\\photos").is_none());
    }

    #[test]
    fn corrupt_meta_is_not_silently_overwritten() {
        let dir = std::env::temp_dir().join(format!("folio_tag_corrupt_{}", now_ms()));
        let root = dir.to_string_lossy().to_string();
        let file = meta_path(&root);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, "{ this is not valid json").unwrap();

        // 文件不存在时返回空默认
        let missing_root = dir.join("missing");
        assert!(read_meta(&missing_root.to_string_lossy())
            .unwrap()
            .entries
            .is_empty());

        // 文件存在但损坏时必须报错，且原文件内容保持不变
        assert!(read_meta(&root).is_err());
        let before = fs::read_to_string(&file).unwrap();
        let err = upsert_tags(&root, "a.jpg", vec!["新标签".to_string()], None, None);
        assert!(err.is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), before);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_meta_uses_tmp_and_keeps_backup() {
        let dir = std::env::temp_dir().join(format!("folio_tag_atomic_{}", now_ms()));
        let root = dir.to_string_lossy().to_string();
        let mut meta = MetaFile::default();
        meta.entries.insert("a.jpg".to_string(), TagInfo::default());
        write_meta(&root, &meta).unwrap();
        assert!(!meta_path(&root).with_file_name("meta.json.tmp").exists());

        meta.entries.insert("b.jpg".to_string(), TagInfo::default());
        write_meta(&root, &meta).unwrap();
        assert!(meta_path(&root).with_file_name("meta.json.bak").exists());
        assert!(read_meta(&root).unwrap().entries.contains_key("b.jpg"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn remove_meta_entries_cleans_files_and_subtrees_without_touching_siblings() {
        let dir = std::env::temp_dir().join(format!("folio_tag_delete_{}", now_ms()));
        fs::create_dir_all(&dir).unwrap();
        let root = dir.to_string_lossy().to_string();

        // 尚未创建 meta.json 时直接返回 0 且不创建 .folio 目录
        assert_eq!(remove_meta_entries(&root, &["a.jpg".to_string()]).unwrap(), 0);
        assert!(!meta_path(&root).exists());

        upsert_tags(&root, r"Album\a.jpg", vec!["精选".into()], None, Some(5)).unwrap();
        upsert_tags(&root, r"Album\Sub\b.jpg", vec!["风景".into()], None, None).unwrap();
        upsert_tags(&root, r"Album2\c.jpg", vec!["保留".into()], None, None).unwrap();
        upsert_tags(&root, r"solo.jpg", vec!["单张".into()], None, None).unwrap();

        let removed = remove_meta_entries(
            &root,
            &["album".to_string(), "SOLO.JPG".to_string()],
        )
        .unwrap();
        assert_eq!(removed, 3);

        let after = read_meta(&root).unwrap();
        let keys: Vec<&String> = after.entries.keys().collect();
        assert_eq!(keys, vec!["album2\\c.jpg"]);

        let _ = fs::remove_dir_all(&dir);
    }
}
