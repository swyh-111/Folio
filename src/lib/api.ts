import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { t } from "./i18n";
import type {
  AdScanReport,
  AppDiagnostics,
  BatchOpResult,
  CacheInfo,
  CacheStorageInfo,
  ConflictMode,
  DirectoryListing,
  DupFileReport,
  DupFolderReport,
  FolderEntry,
  FolderStat,
  ImageInfo,
  IndexStats,
  InterpolationMode,
  MediaProbe,
  MpvStatus,
  OpJobRequest,
  PruneCacheResult,
  QuickLocation,
  RootEntry,
  SearchHit,
  TagCount,
  TagInfo,
  UpdateCheckResult,
} from "../types/fs";

const VIDEO_EXT_RE = /\.(mp4|mkv|webm|mov|avi|wmv|m4v|flv)$/i;
let currentVideoThumbTimeSec = -1;

/** 由 App 在设置变化时同步；-1 = 使用 Windows 推荐帧。 */
export function setVideoThumbTimeSec(seconds: number): void {
  currentVideoThumbTimeSec =
    Number.isFinite(seconds) && seconds >= 0 ? Math.trunc(seconds) : -1;
}

export function getThumbUrl(
  filePath: string,
  size = 480,
  generation?: number,
  highQuality = false,
  interp: InterpolationMode = "bicubic",
  videoTimeSec: number = currentVideoThumbTimeSec,
): string {
  const bucket = highQuality
    ? size <= 320
      ? 512
      : size <= 560
        ? 768
        : 1024
    : size <= 320
      ? 384
      : size <= 560
        ? 600
        : size <= 860
          ? 800
          : 1024;
  const genParam = generation !== undefined ? `&gen=${generation}` : "";
  const timeParam =
    VIDEO_EXT_RE.test(filePath) && videoTimeSec >= 0
      ? `&vt=${Math.trunc(videoTimeSec)}`
      : "";
  return `http://thumb.localhost/?path=${encodeURIComponent(filePath)}&size=${bucket}${genParam}&interp=${interp}${timeParam}`;
}

export function getOriginalMediaUrl(filePath: string): string {
  return convertFileSrc(filePath);
}

export async function getQuickLocations(): Promise<QuickLocation[]> {
  return invoke("get_quick_locations");
}

export async function listSubfolders(
  path: string,
  showHidden = false,
): Promise<FolderEntry[]> {
  return invoke("list_subfolders", { path, showHidden });
}

export async function listDirectory(
  path: string,
  showHidden = false,
  keepGeneration = false,
): Promise<DirectoryListing> {
  return invoke("list_directory", { path, showHidden, keepGeneration });
}

export async function listDirectoryRecursive(
  path: string,
  kindFilter: string,
  maxResults = 20000,
  showHidden = false,
  keepGeneration = false,
  query?: string,
): Promise<DirectoryListing> {
  const trimmedQuery = query?.trim();
  return invoke("list_directory_recursive", {
    path,
    kindFilter,
    maxResults,
    showHidden,
    keepGeneration,
    ...(trimmedQuery ? { query: trimmedQuery } : {}),
  });
}

/**
 * 计算文件夹体积 / 抽样封面。
 * - `coversOnly`：只抽样封面，不算体积（大目录按可视区域补拉封面用）。
 * - `forceRefresh`：跳过后端缓存重新抽样封面；配合 `seedSalt`（非 0 随机数）
 *   在目录内容不变时也能换一批图。仅在需要换封面时传入，普通请求走缓存。
 * - `seedSalt` 必须是 0 ~ 2^53-1 的整数（后端是 u64），0 等同于未传。
 */
export async function computeFolderStats(
  paths: string[],
  generation: number,
  coversOnly = false,
  forceRefresh?: boolean,
  seedSalt?: number,
): Promise<FolderStat[]> {
  return invoke("compute_folder_stats", {
    paths,
    generation,
    coversOnly,
    ...(forceRefresh !== undefined ? { forceRefresh } : {}),
    ...(seedSalt !== undefined ? { seedSalt } : {}),
  });
}

/**
 * 置位 / 清除路径的 Windows「隐藏」属性（右键「属性」里的那个勾，资源管理器同样生效）。
 * 返回实际发生修改的路径数；路径不存在或属性已是目标状态时不计入，非 Windows 恒为 0。
 */
export async function setPathsHiddenAttr(
  paths: string[],
  hidden: boolean,
): Promise<number> {
  return invoke("set_paths_hidden_attr", { paths, hidden });
}

/**
 * 主页「最近访问」的后台封面预热：generation = 0 表示不绑定任何目录，
 * 用户切换目录时不会被缩略图代际取消，也不会影响当前目录的请求。
 */
export function computeFolderCoversInBackground(paths: string[]): Promise<FolderStat[]> {
  return computeFolderStats(paths, 0, true);
}

export async function copyItems(
  sources: string[],
  destDir: string,
  conflictMode: ConflictMode = "rename",
): Promise<BatchOpResult> {
  return invoke("copy_items", { sources, destDir, conflictMode });
}

export async function moveItems(
  sources: string[],
  destDir: string,
  conflictMode: ConflictMode = "rename",
): Promise<BatchOpResult> {
  return invoke("move_items", { sources, destDir, conflictMode });
}

export async function deleteItems(
  paths: string[],
  permanent = false,
): Promise<BatchOpResult> {
  return invoke("delete_items", { paths, permanent });
}

export async function renameItem(path: string, newName: string): Promise<string> {
  return invoke("rename_item", { path, newName });
}

export async function batchRename(
  pairs: Array<[string, string]>,
): Promise<BatchOpResult> {
  return invoke("batch_rename", { pairs });
}

export async function createFolder(
  parentDir: string,
  name: string,
): Promise<string> {
  return invoke("create_folder", { parentDir, name });
}

export async function revealInExplorer(path: string): Promise<void> {
  return invoke("reveal_in_explorer", { path });
}

/**
 * 弹出 Windows 原生右键菜单（含第三方扩展项，如 7-Zip 解压）。
 * 返回 true 表示用户确实执行了某个 shell 命令，false 表示只是关闭了菜单。
 */
export async function showWindowsContextMenu(
  paths: string[],
  extended = false,
): Promise<boolean> {
  return invoke("show_windows_context_menu", { paths, extended });
}

export async function openWithDefaultApp(path: string): Promise<void> {
  return invoke("open_with_default_app", { path });
}

export async function pickFolderDialog(title = t("api.pickDest")): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title,
  });
  return typeof selected === "string" ? selected : null;
}

export async function startNativeDrag(
  paths: string[],
  mode: "copy" | "move",
): Promise<string> {
  return invoke("start_native_drag", { paths, mode });
}

export async function getThumbnailCacheInfo(): Promise<CacheInfo> {
  return invoke("get_thumbnail_cache_info");
}

export async function clearThumbnailCache(): Promise<void> {
  return invoke("clear_thumbnail_cache");
}

export async function pruneThumbnailCache(maxMb: number): Promise<PruneCacheResult> {
  return invoke("prune_thumbnail_cache", { maxMb });
}

export async function setThumbnailCacheLimit(maxMb: number): Promise<void> {
  return invoke("set_thumbnail_cache_limit", { maxMb });
}

export async function getCacheStorageInfo(): Promise<CacheStorageInfo> {
  return invoke("get_cache_storage_info");
}

export async function setCacheStorageLocation(
  parentDir: string | null,
  migrateExisting: boolean,
): Promise<CacheStorageInfo> {
  return invoke("set_cache_storage_location", { parentDir, migrateExisting });
}

export async function saveSettingsMirror(json: string): Promise<void> {
  return invoke("save_settings_mirror", { json });
}

export async function loadSettingsMirror(): Promise<string | null> {
  return invoke("load_settings_mirror");
}

export async function setSkipCloudPlaceholders(enabled: boolean): Promise<void> {
  return invoke("set_skip_cloud_placeholders", { enabled });
}

export async function openDirectoryInExplorer(path: string): Promise<void> {
  return invoke("open_directory_in_explorer", { path });
}

export async function pathIsDirectory(path: string): Promise<boolean> {
  return invoke("path_is_directory", { path });
}

export async function getAppDiagnostics(): Promise<AppDiagnostics> {
  return invoke("get_app_diagnostics");
}

export async function takeLaunchPath(): Promise<string | null> {
  return invoke("take_launch_path");
}

/** 按「文件名标记」扫描广告文件；roots 可以是单个文件夹，也可以是整盘根目录 */
export async function scanAdFiles(
  roots: string[],
  patterns: Array<{ pattern: string; contains: boolean }>,
  maxDepth = 8,
  maxResults = 2000,
): Promise<AdScanReport> {
  return invoke("scan_ad_files", { roots, patterns, maxDepth, maxResults });
}

/** 探测容器与视频编码（HEVC/AV1 等 WebView2 可能没有解码器的格式） */
export async function probeMedia(path: string): Promise<MediaProbe> {
  return invoke("probe_media", { path });
}

/** 图片元信息：尺寸、格式、色度采样、EXIF 方向 */
export async function probeImageInfo(path: string): Promise<ImageInfo> {
  return invoke("probe_image_info", { path });
}

export async function mpvGetStatus(): Promise<MpvStatus> {
  return invoke("mpv_get_status");
}

/** 更新 libmpv 配置（自定义 DLL 路径 + 调试日志开关） */
export async function mpvSetConfig(
  dllPath: string | null,
  debugLog: boolean,
): Promise<void> {
  return invoke("mpv_set_config", { dllPath, debugLog });
}

/** 选择 libmpv-2.dll 文件；取消返回 null */
export async function pickMpvDllDialog(): Promise<string | null> {
  const selected = await open({
    multiple: false,
    directory: false,
    title: t("api.pickDll"),
    filters: [{ name: t("api.dllFilter"), extensions: ["dll"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function mpvLoad(
  path: string,
  volume: number,
  muted: boolean,
  rate: number,
  loopFile: boolean,
): Promise<number> {
  return invoke<number>("mpv_load", { path, volume, muted, rate, loopFile });
}

export async function mpvStop(): Promise<void> {
  return invoke("mpv_stop");
}

export async function mpvSetPause(paused: boolean): Promise<void> {
  return invoke("mpv_set_pause", { paused });
}

/**
 * 切换播放/暂停，并返回切换后的 playing 状态。
 * 播放到结尾时会自动从头重播（后端负责），前端据此显示准确 OSD。
 */
export async function mpvTogglePause(): Promise<boolean> {
  return invoke<boolean>("mpv_toggle_pause");
}

export async function mpvSeek(seconds: number, exact: boolean): Promise<void> {
  return invoke("mpv_seek", { seconds, exact });
}

export async function mpvSetVolume(volume: number): Promise<void> {
  return invoke("mpv_set_volume", { volume });
}

export async function mpvSetMute(muted: boolean): Promise<void> {
  return invoke("mpv_set_mute", { muted });
}

export async function mpvSetSpeed(speed: number): Promise<void> {
  return invoke("mpv_set_speed", { speed });
}

export async function mpvSetLoop(loopFile: boolean): Promise<void> {
  return invoke("mpv_set_loop", { loopFile });
}

export async function mpvApplyVideoSettings(params: {
  zoom: number;
  rotate: number;
  mirror: boolean;
  brightness: number;
  contrast: number;
  saturation: number;
  rtxVsr: boolean;
  rtxHdr: boolean;
  isSdr: boolean;
  /** 视频像素宽高（Tauri 2 自动映射为 video_w / video_h），用于后端口径的裁剪计算 */
  videoW?: number;
  videoH?: number;
}): Promise<void> {
  return invoke("mpv_apply_video_settings", params);
}

/** 只调整 libmpv 的查看缩放与平移（不重设滤镜 / VSR / HDR，避免滚轮缩放触发重滤镜） */
export async function mpvSetViewTransform(
  zoomPercent: number,
  panX: number,
  panY: number,
): Promise<void> {
  return invoke("mpv_set_view_transform", {
    zoom: zoomPercent,
    panX,
    panY,
  });
}

/** 把路径写入系统剪贴板（CF_HDROP），cut=true 时带上「剪切」标记 */
export async function setSystemClipboard(paths: string[], cut: boolean): Promise<void> {
  return invoke("set_system_clipboard", { paths, cut });
}

/** 读系统剪贴板里的文件列表；没有文件时返回 null */
export async function getSystemClipboard(): Promise<{
  paths: string[];
  cut: boolean;
} | null> {
  return invoke("get_system_clipboard");
}

/** 监听当前目录（传 null 停止监听） */
export async function setWatchedDirectory(path: string | null): Promise<void> {
  return invoke("set_watched_directory", { path });
}

/** 入队一个复制/移动/删除任务；id 由前端生成，进度通过 folio-op-progress 事件推送 */
export async function enqueueOperation(
  request: OpJobRequest,
  id: number,
): Promise<void> {
  return invoke("enqueue_operation", { id, request });
}

export async function cancelOperation(id: number): Promise<boolean> {
  return invoke("cancel_operation", { id });
}

// ── 索引库 / 标签 / 搜索 / 去重 ─────────────────────────────

export async function listRoots(): Promise<RootEntry[]> {
  return invoke("list_roots");
}

export async function addRoot(path: string): Promise<RootEntry[]> {
  return invoke("add_root", { path });
}

export async function removeRoot(path: string): Promise<RootEntry[]> {
  return invoke("remove_root", { path });
}

export async function getTags(path: string): Promise<TagInfo> {
  return invoke("get_tags", { path });
}

export async function setTags(
  path: string,
  tags: string[],
  note?: string,
  rating?: number,
): Promise<void> {
  return invoke("set_tags", { path, tags, note, rating });
}

export async function listTags(): Promise<TagCount[]> {
  return invoke("list_tags");
}

export async function rebuildIndex(): Promise<void> {
  return invoke("rebuild_index");
}

export async function indexStats(): Promise<IndexStats> {
  return invoke("index_stats");
}

export async function searchIndex(
  query: string,
  options: { limit?: number; kinds?: string[]; tag?: string } = {},
): Promise<SearchHit[]> {
  return invoke("search_index", {
    query,
    limit: options.limit ?? 300,
    kinds: options.kinds ?? null,
    tag: options.tag ?? null,
  });
}

export async function scanDuplicateFiles(
  roots: string[],
  maxDepth = 16,
  minSize = 1024,
): Promise<DupFileReport> {
  return invoke("scan_duplicate_files", { roots, maxDepth, minSize });
}

export async function scanDuplicateFolders(
  root: string,
  keywords: string[],
  maxDepth = 5,
): Promise<DupFolderReport> {
  return invoke("scan_duplicate_folders", { root, keywords, maxDepth });
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  return invoke("check_for_updates");
}
