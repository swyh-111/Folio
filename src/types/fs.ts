import type { LanguagePreference, MessageKey } from "../lib/i18n";

export const HOME_PATH = "__home__";

export type FileKind =
  | "folder"
  | "image"
  | "video"
  | "audio"
  | "archive"
  | "document"
  | "other";

export type ViewMode = "square" | "justified" | "list";
export type FolderViewMode = "details" | "cards" | "compact";
export type SortField = "name" | "created" | "modified" | "size" | "kind";
export type SortOrder = "asc" | "desc";
export type TypeFilter = "all" | "image" | "video" | "document" | "archive" | "folder";
export type ConflictMode = "rename" | "overwrite" | "skip";
export type ThemePreference = "auto" | "light" | "dark";

/**
 * 顶栏 / 底栏文字与图标取色模式；
 * auto = 跟随当前主题，adaptive = 按当前氛围图亮度自动切换黑白（动态对比）。
 */
export type ChromeTextColorMode =
  | "auto"
  | "adaptive"
  | "dark"
  | "black"
  | "light"
  | "white"
  | "custom";

export const CHROME_TEXT_COLOR_MODES: readonly ChromeTextColorMode[] = [
  "auto",
  "adaptive",
  "dark",
  "black",
  "light",
  "white",
  "custom",
];

export const CHROME_TEXT_COLOR_LABELS: Record<ChromeTextColorMode, MessageKey> = {
  auto: "chromeColor.auto",
  adaptive: "chromeColor.adaptive",
  dark: "chromeColor.dark",
  black: "chromeColor.black",
  light: "chromeColor.light",
  white: "chromeColor.white",
  custom: "chromeColor.custom",
};

/** 「画廊背景氛围」浓度 0–100 精细档位（旧版 5 档字符串会平滑迁移） */
export type GalleryBgIntensity = number;

export const GALLERY_BG_INTENSITY_MIN = 0;
export const GALLERY_BG_INTENSITY_MAX = 100;
export const GALLERY_BG_INTENSITY_DEFAULT = 55;

/** 旧版 5 档字符串 → 新版 0–100 连续档位 */
export const LEGACY_GALLERY_BG_INTENSITIES: Readonly<Record<string, number>> = {
  subtle: 15,
  soft: 35,
  standard: 55,
  rich: 78,
  vivid: 95,
};

/** 把任意来源（旧字符串 / 数字 / 非法值）归一为 0–100 的整数。 */
export function normalizeGalleryBgIntensity(
  value: unknown,
  fallback: number = GALLERY_BG_INTENSITY_DEFAULT,
): number {
  if (typeof value === "string") {
    const mapped = LEGACY_GALLERY_BG_INTENSITIES[value.trim().toLowerCase()];
    if (mapped !== undefined) return mapped;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.round(
      Math.min(GALLERY_BG_INTENSITY_MAX, Math.max(GALLERY_BG_INTENSITY_MIN, value)),
    );
  }
  return fallback;
}

/** 驱动器分类标签 */
export type DriveTag = "system" | "apps" | "documents" | "media" | "cloud";

/** 每个标签对应的默认规则 */
export interface DriveTagRule {
  viewMode: ViewMode;
  computeFolderSizes: boolean;
}

export const DRIVE_TAG_LABELS: Record<DriveTag, MessageKey> = {
  system: "driveTag.system",
  apps: "driveTag.apps",
  documents: "driveTag.documents",
  media: "driveTag.media",
  cloud: "driveTag.cloud",
};

export interface ExplorerTab {
  id: string;
  leftParentPath: string;
  activePath: string;
  history: Array<{
    leftParentPath: string;
    activePath: string;
    searchQuery?: string;
  }>;
  historyIndex: number;
  typeFilter: TypeFilter;
  filterScopePath?: string | null;
  searchQuery: string;
  viewMode: ViewMode;
  scrollTop: number;
}

export interface QuickLocation {
  name: string;
  path: string;
  kind: "user" | "drive";
  badge?: string | null;
  total_bytes?: number | null;
  free_bytes?: number | null;
  drive_type?: "fixed" | "removable" | "network" | "optical" | null;
  is_remote?: boolean;
}

export interface FolderEntry {
  name: string;
  path: string;
  modified_ms: number;
  created_ms: number;
  has_children: boolean;
}

export interface FolderStat {
  path: string;
  size: number;
  file_count: number;
  /** 根目录下的直接子项数量（文件 + 文件夹），与进入该目录后状态栏的条目数一致 */
  entry_count?: number;
  approximate: boolean;
  preview_images?: string[];
  /** true = 仅抽样封面，size/file_count 为占位 0，不能当真实体积展示 */
  covers_only?: boolean;
}

export interface FileEntry {
  name: string;
  path: string;
  ext: string;
  kind: FileKind;
  size: number;
  modified_ms: number;
  created_ms: number;
  width: number | null;
  height: number | null;
  relative_dir?: string | null;
  /** Windows 云盘占位文件（如 OneDrive 仅联机文件） */
  is_cloud_only?: boolean;
}

export interface DirectoryListing {
  path: string;
  parent_path: string | null;
  entries: FileEntry[];
  total_files: number;
  total_folders: number;
  total_size: number;
  generation: number;
  recursive: boolean;
  truncated: boolean;
  is_remote?: boolean;
  /** 后端按关键字过滤时回传的查询词；未按关键字过滤时省略 */
  query?: string;
}

export interface OpItemResult {
  source: string;
  destination: string | null;
  status: "ok" | "skipped" | "error";
  error: string | null;
}

export interface BatchOpResult {
  succeeded: OpItemResult[];
  skipped: OpItemResult[];
  failed: OpItemResult[];
}

export interface ClipboardState {
  mode: "copy" | "cut";
  paths: string[];
}

export type UndoRecord =
  | {
      type: "move";
      pairs: Array<{ from: string; to: string }>;
      label: string;
    }
  | {
      type: "rename";
      pairs: Array<{ from: string; to: string }>;
      label: string;
    };

export interface ToastMessage {
  id: string;
  text: string;
  tone?: "info" | "success" | "error";
  undoable?: boolean;
}

export interface CacheInfo {
  file_count: number;
  total_bytes: number;
}

export interface PruneCacheResult {
  removed_count: number;
  freed_bytes: number;
  remaining_count: number;
  remaining_bytes: number;
}

/** 「Folio缓存」目录与实际占用；路径均由后端返回，前端只展示。 */
export interface CacheStorageInfo {
  cache_root: string;
  custom_parent: string | null;
  is_custom: boolean;
  thumb_dir: string;
  index_dir: string;
  logs_dir: string;
  thumb_files: number;
  thumb_bytes: number;
  index_bytes: number;
  log_bytes: number;
  total_bytes: number;
}

export interface AppDiagnostics {
  name: string;
  version: string;
  identifier: string;
  exe_dir: string;
  cache_root: string;
  logs_dir: string;
  config_dir: string;
  has_crash_log: boolean;
  has_settings_mirror: boolean;
}

export interface UpdateCheckResult {
  current_version: string;
  latest_version: string | null;
  has_update: boolean;
  release_name: string | null;
  release_notes: string | null;
  release_url: string;
  download_url: string | null;
  asset_name: string | null;
  asset_size: number | null;
  published_at: string | null;
}

/** 广告文件标记：pattern 一律以「小写文件名」保存 */
export interface AdMarker {
  pattern: string;
  /** false = 文件名完全一致；true = 文件名包含该片段 */
  contains: boolean;
  createdAt: number;
}

export interface AdHit {
  path: string;
  name: string;
  parent: string;
  size: number;
  modified_ms: number;
}

export interface AdScanReport {
  hits: AdHit[];
  scanned_dirs: number;
  scanned_files: number;
  truncated: boolean;
  elapsed_ms: number;
}

/** 媒体容器与编码探测结果（只读文件头尾，不解析整段流） */
export interface MpvStatus {
  available: boolean;
  dll_path: string | null;
  exe_dir?: string | null;
}

export interface MpvStateEvent {
  /** 本次加载的序号；与当前活动 load_id 不一致时必须丢弃（防止切视频串台） */
  load_id?: number;
  playing: boolean;
  time_pos: number;
  duration: number;
  eof_reached: boolean;
  width: number | null;
  height: number | null;
  video_codec: string | null;
  hwdec_current: string | null;
  audio_codec: string | null;
  fps: number | null;
  bitrate_kbps: number | null;
  pixel_format: string | null;
  gamma: string | null;
  error: string | null;
  file_loaded: boolean;
  vo_configured: boolean;
}

/** 高频播放进度事件（约 60ms 节流），只驱动进度条 DOM，不触发 React 状态更新 */
export interface MpvTimeEvent {
  load_id: number;
  time_pos: number;
  duration: number;
}

export interface MediaProbe {
  container: string;
  codec: string | null;
  is_hevc: boolean;
  has_audio: boolean;
  duration_sec?: number | null;
  bitrate_kbps?: number | null;
  fps?: number | null;
  width?: number | null;
  height?: number | null;
  audio_codec?: string | null;
}

/** 图片元信息：尺寸、格式、色度采样、EXIF 方向及拍摄参数 */
export interface ImageInfo {
  width: number;
  height: number;
  format: string;
  color_model: string | null;
  orientation: number;
  orientation_label: string;
  camera_make?: string | null;
  camera_model?: string | null;
  lens_model?: string | null;
  software?: string | null;
  date_taken?: string | null;
  exposure_time?: string | null;
  f_number?: string | null;
  iso?: number | null;
  focal_length?: string | null;
  gps_coords?: string | null;
}

/** 操作队列请求：复制 / 移动 / 删除 */
export interface OpJobRequest {
  kind: "copy" | "move" | "delete";
  sources: string[];
  destDir?: string | null;
  conflictMode?: ConflictMode;
  permanent?: boolean;
}

/** 操作队列的进度事件（Rust 端 `folio-op-progress`） */
export interface OpJobProgress {
  id: number;
  kind: string;
  state: "running" | "done" | "cancelled";
  processed: number;
  total: number;
  current: string;
  succeeded: number;
  failed: number;
  cancelled: boolean;
  /** 已传输字节数；大文件复制 / 移动时用于字节级进度条 */
  bytes_transferred?: number;
  /** 本次任务的总字节数；0 或缺失时回落到条目数进度 */
  total_bytes?: number;
  /** 实时传输速度（字节 / 秒）；删除或同盘瞬时移动时为 0 或缺失 */
  speed_bps?: number;
  result?: OpJobResult | null;
}

export interface OpJobResult {
  succeeded: OpItemResult[];
  failed: OpItemResult[];
}

/** 索引库根目录 */
export interface RootEntry {
  path: string;
  added_at: number;
}

/** 单个文件的标签元数据（存于根目录 .folio/meta.json） */
export interface TagInfo {
  tags: string[];
  note: string;
  rating: number;
}

export interface TagCount {
  tag: string;
  count: number;
}

export interface SearchHit {
  path: string;
  name: string;
  kind: string;
  size: number;
  mtime: number;
  tags: string[];
}

export interface IndexStats {
  entries: number;
  built_at: number;
  scanning: boolean;
  roots: number;
  truncated: boolean;
}

export interface DupFile {
  path: string;
  size: number;
  mtime: number;
}

export interface DupFileGroup {
  size: number;
  files: DupFile[];
}

export interface DupFileReport {
  groups: DupFileGroup[];
  scanned: number;
  truncated: boolean;
  elapsed_ms: number;
}

export interface DupFolder {
  path: string;
  file_count: number;
  total_size: number;
}

export interface DupFolderGroup {
  signature: string;
  file_count: number;
  total_size: number;
  dirs: DupFolder[];
}

export interface DupFolderReport {
  groups: DupFolderGroup[];
  candidates: number;
  truncated: boolean;
  elapsed_ms: number;
}

export interface TypeViewPresets {
  all: ViewMode;
  image: ViewMode;
  video: ViewMode;
  document: ViewMode;
  archive: ViewMode;
}

export type BasicFilterMode = "none" | "soften" | "soften_sharpen";
export type InterpolationMode = "bilinear" | "bicubic" | "lanczos";

export interface ImageFilterSettings {
  basicFilter: BasicFilterMode;
  sharpenStrength: number; // 0..100
  interpolation: InterpolationMode;
  invert: boolean;
  gammaEnabled: boolean;
  gamma: number; // 0.4..2.4
  brightnessEnabled: boolean;
  brightness: number; // 50..180
  contrastEnabled: boolean;
  contrast: number; // 50..180
  saturationEnabled: boolean;
  saturation: number; // 0..200
  applyToGallery: boolean;
}

export const DEFAULT_IMAGE_FILTER: ImageFilterSettings = {
  basicFilter: "none",
  sharpenStrength: 25,
  interpolation: "bicubic",
  invert: false,
  gammaEnabled: false,
  gamma: 1.0,
  brightnessEnabled: false,
  brightness: 100,
  contrastEnabled: false,
  contrast: 100,
  saturationEnabled: false,
  saturation: 100,
  applyToGallery: true,
};

export type GalleryBgMode = "none" | "glow" | "blur" | "vignette";

/**
 * 「磨砂通透度」连续档位 0–100：
 * - 0   = 完全不透（实色磨砂）
 * - 100 = 100% 全透明（无磨砂、无模糊）
 */
export const GLASS_LEVEL_MIN = 0;
export const GLASS_LEVEL_MAX = 100;
export const GLASS_LEVEL_DEFAULT = 50;

/** 界面动画速度：0 = 关闭动画，100 = 标准（1.0×），200 = 极速（2× 速度） */
export const ANIMATION_SPEED_MIN = 0;
export const ANIMATION_SPEED_MAX = 200;
export const ANIMATION_SPEED_DEFAULT = 100;

/** 把任意来源的动画速度归一为 0–200 的整数（0 表示关闭）。 */
export function normalizeAnimationSpeed(
  raw: unknown,
  fallback: number = ANIMATION_SPEED_DEFAULT,
): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.round(
      Math.min(ANIMATION_SPEED_MAX, Math.max(ANIMATION_SPEED_MIN, raw)),
    );
  }
  return fallback;
}

/**
 * 动画速度 (0–200) → CSS 时长倍率 `--anim-scale`：
 * - 0 → 0（关闭所有装饰性动画与过渡）
 * - 1..100 → 2.2 → 1.0（越低越舒缓，100 精确等于 1.0× 标准时长）
 * - 100..200 → 1.0 → 0.45（越高越干脆利落）
 */
export function animationDurationScale(rawSpeed: unknown): number {
  const speed = normalizeAnimationSpeed(rawSpeed);
  if (speed <= 0) return 0;
  if (speed <= 100) {
    return Number((2.2 - 1.2 * (speed / 100)).toFixed(3));
  }
  return Number((1.0 - 0.55 * ((speed - 100) / 100)).toFixed(3));
}

/** 旧版 5 档（及别名）→ 0–100 连续档位 */
export const LEGACY_GLASS_LEVELS: Readonly<Record<string, number>> = {
  solid: 15,
  subtle: 15,
  clear: 35,
  standard: 50,
  airy: 75,
  crystal: 95,
  vivid: 95,
};

/** 把任意来源（旧字符串 / 数字 / 非法值）归一为 0–100 的整数。 */
export function normalizeGlassLevel(
  raw: unknown,
  fallback: number = GLASS_LEVEL_DEFAULT,
): number {
  if (typeof raw === "string") {
    const mapped = LEGACY_GLASS_LEVELS[raw.trim().toLowerCase()];
    if (mapped !== undefined) return mapped;
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.round(
      Math.min(GLASS_LEVEL_MAX, Math.max(GLASS_LEVEL_MIN, raw)),
    );
  }
  return fallback;
}

/** 「跟随磨砂」时顶栏 / 底栏的实色不透明度（0–100，与 CSS `--glass-chrome` 同口径）。 */
export function glassChromeAlphaPercent(glassLevel: unknown): number {
  const t = normalizeGlassLevel(glassLevel) / 100;
  return Math.round(96 * (1 - t));
}

/**
 * 顶栏 / 底栏真实背景 Alpha（0..1）：用户显式设置优先，否则由磨砂通透度换算。
 * `--chrome-bg-alpha` / `--glass-chrome` 与「动态对比」的 WCAG 合成共用这一口径。
 */
export function resolveChromeBgAlpha(
  glassLevel: unknown,
  chromeBgOpacity: number | null | undefined,
): number {
  if (
    typeof chromeBgOpacity === "number" &&
    Number.isFinite(chromeBgOpacity)
  ) {
    return Math.min(100, Math.max(0, chromeBgOpacity)) / 100;
  }
  return (96 * (1 - normalizeGlassLevel(glassLevel) / 100)) / 100;
}
export interface VideoPlayerSettings {
  /** 画面裁切/缩放比例: 100 = 完整显示不裁切, 122 = 微裁切上下, 100..160 */
  zoom: number;
  /** 旋转角度: 0 | 90 | 180 | 270 */
  rotate: 0 | 90 | 180 | 270;
  /** 水平镜像 */
  mirror: boolean;
  /** 视频实时调色（均为 100 时零 CSS filter，保持 RTX VSR/HDR 硬件直通） */
  brightness: number;
  contrast: number;
  saturation: number;
  /** 快进/快退步长（秒） */
  seekStep: 3 | 5 | 10 | 15;
  /** 长按 → 临时倍速 */
  holdRate: 2 | 3 | 4;
  /** 播放结束后的行为：循环当前视频 / 播放下一个视频 / 停在最后一帧 */
  endBehavior: "loop" | "next" | "stop";
  /** RTX 超分 (VSR) */
  rtxVsr?: boolean;
  /** RTX Video HDR */
  rtxHdr?: boolean;
}

export const DEFAULT_VIDEO_SETTINGS: VideoPlayerSettings = {
  zoom: 100,
  rotate: 0,
  mirror: false,
  brightness: 100,
  contrast: 100,
  saturation: 100,
  seekStep: 5,
  holdRate: 3,
  endBehavior: "loop",
  rtxVsr: false,
  rtxHdr: false,
};

/**
 * 视频引擎策略：
 * - smart（推荐）：优先 WebView2 `<video>` 享受原生 RTX VSR / RTX Video HDR；
 *   遇到 MPEG4/MKV/HEVC 等不兼容格式或 WebView2 解码失败时，自动无缝切换到 libmpv。
 * - mpv：优先 libmpv，失败自动回退 WebView2。
 * - webview：仅使用 WebView2 内置 `<video>`。
 */
export type VideoEngine = "smart" | "mpv" | "webview";

export const VIDEO_ENGINES: readonly VideoEngine[] = ["smart", "mpv", "webview"];

/** 旧版本的 "auto" 与 "smart" 语义等价，统一平滑迁移为 "smart" */
export function normalizeVideoEngine(value: unknown): VideoEngine {
  if (value === "auto") return "smart";
  if (value === "smart" || value === "mpv" || value === "webview") return value;
  return "smart";
}

/** 大图查看器到达首/尾文件继续翻页时的边界行为 */
export type LightboxEdgeAction = "none" | "ask" | "loop" | "next_folder";

export const LIGHTBOX_EDGE_ACTIONS: readonly LightboxEdgeAction[] = [
  "none",
  "ask",
  "loop",
  "next_folder",
];

/** 递归筛选结果的展示方式：folder=按子文件夹分组；flat=聚合平铺（像手机相册） */
export type RecursiveGroupMode = "folder" | "flat";

export const RECURSIVE_GROUP_MODES: readonly RecursiveGroupMode[] = [
  "folder",
  "flat",
];

/** 文件夹封面卡片展示的图片张数：1 = 单张大图，2 = 左右并排，4 = 2×2 拼图 */
export type FolderCoverCount = 1 | 2 | 4;

export const FOLDER_COVER_COUNTS: readonly FolderCoverCount[] = [1, 2, 4];

/** 封面区域比例（高 / 宽）：wide=16:9（0.56），standard=默认（0.78），square=1:1，tall=3:4（1.33） */
export type FolderCoverAspect = "wide" | "standard" | "square" | "tall";

export const FOLDER_COVER_ASPECTS: readonly FolderCoverAspect[] = [
  "wide",
  "standard",
  "square",
  "tall",
];

/** 各封面比例对应的「高 / 宽」系数 */
export const FOLDER_COVER_ASPECT_RATIO: Record<FolderCoverAspect, number> = {
  wide: 0.56,
  standard: 0.78,
  square: 1,
  tall: 1.33,
};

/** 文件夹封面缩略图清晰度档位：auto=按张数智能推荐，fast=384px，standard=600px，high=800px，ultra=1024px */
export type FolderCoverQuality = "auto" | "fast" | "standard" | "high" | "ultra";

export const FOLDER_COVER_QUALITIES: readonly FolderCoverQuality[] = [
  "auto",
  "fast",
  "standard",
  "high",
  "ultra",
];

/** 按封面张数给出推荐的清晰度档位（供设置页提示与智能模式共用） */
export function recommendedCoverQualityForCount(
  count: FolderCoverCount,
): Exclude<FolderCoverQuality, "auto"> {
  if (count === 1) return "high";
  if (count === 2) return "standard";
  return "fast";
}

/** 把封面清晰度档位换算为 getThumbUrl(size, highQuality) 参数，直接对齐后端 384/600/800/1024 缓存桶 */
export function resolveFolderCoverThumbParams(
  quality: FolderCoverQuality,
  shownCount: number,
  cellWidth: number,
): { size: number; highQuality: boolean } {
  const effective: Exclude<FolderCoverQuality, "auto"> =
    quality !== "auto"
      ? quality
      : shownCount <= 1
        ? cellWidth >= 360
          ? "ultra"
          : "high"
        : shownCount === 2
          ? cellWidth >= 420
            ? "high"
            : "standard"
          : cellWidth >= 460
            ? "standard"
            : "fast";

  switch (effective) {
    case "fast":
      return { size: 320, highQuality: false }; // 384px
    case "standard":
      return { size: 560, highQuality: false }; // 600px
    case "high":
      return { size: 800, highQuality: false }; // 800px
    case "ultra":
      return { size: 1024, highQuality: true }; // 1024px
  }
}

export type FolderSortScope = "global" | "per_folder";
export const FOLDER_SORT_SCOPES = ["global", "per_folder"] as const;

export interface FolderSortPref {
  field: SortField;
  order: SortOrder;
}

export interface AppSettings {
  galleryGap: 2 | 3 | 6 | 10;
  tileRadius: 0 | 4 | 8;
  hoverZoom: boolean;
  hoverCaption: boolean;
  thumbQuality: "standard" | "high";
  singleClickOpensLightbox: boolean;
  /** true = 单击打开文件夹/磁盘；false = 单击选中、双击打开（主页与目录视图统一生效） */
  singleClickOpensFolder: boolean;
  /** 文件夹页视频缩略图取帧时间（秒）；-1 = 使用 Windows 推荐帧 */
  videoThumbTimeSec: number;
  confirmFolderDelete: boolean;
  defaultConflictMode: ConflictMode;
  externalDragMode: "copy" | "move";
  /** 滚轮行为：smart=图上缩放/空白翻页，zoom=始终缩放，navigate=始终翻页 */
  lightboxWheelMode: "smart" | "zoom" | "navigate";
  /** 缩放锚点：cursor=以鼠标位置为中心，center=以图片中心 */
  lightboxZoomAnchor: "cursor" | "center";
  /** 到达第一张/最后一张图像继续翻页时的操作 */
  lightboxEdgeAction: LightboxEdgeAction;
  recursiveMaxResults: 5000 | 20000 | 50000;
  showHiddenFiles: boolean;
  /** 进入目录后若命中广告标记，自动移入回收站（默认关闭，需显式开启） */
  autoCleanAds: boolean;
  /** 识别「组图」文件夹的关键词，用于重复文件夹扫描（留空则扫描全部文件夹） */
  setFolderKeywords: string[];
  /** 驱动器 → 分类标签（键形如 "C:"） */
  driveTags: Record<string, DriveTag>;
  /** 每个分类标签的默认规则 */
  driveTagRules: Record<DriveTag, DriveTagRule>;
  /** 进入目录后是否自动计算文件夹大小（会被驱动器标签规则改写） */
  computeFolderSizes: boolean;
  /** 缩略图磁盘缓存自动上限（MB，0 表示不限制） */
  thumbCacheMaxMb: number;
  /** 自定义 libmpv-2.dll 路径；留空表示自动查找 */
  mpvDllPath: string;
  /** 是否输出 libmpv 调试日志（mpv-debug.log），仅排错时开启 */
  mpvDebugLog: boolean;
  /** 视频引擎策略：smart=优先 WebView2 享受原生 RTX VSR/HDR，不兼容格式自动切 libmpv；mpv=优先 libmpv；webview=仅 WebView2 */
  videoEngine: VideoEngine;
  /** 递归筛选（图片/视频等）结果按子文件夹分组，还是跨目录聚合平铺 */
  recursiveGroupMode: RecursiveGroupMode;
  uiScale: number; // 90..140 (%)
  homeCardScale: number; // 60..220 (%)
  folderRowHeight: number; // 22..80 (px)
  folderCardWidth: number; // 120..640 (px)
  folderCardGap: number; // 0..48 (px)
  /** 文件夹封面卡片展示的图片张数：1 / 2 / 4 */
  folderCoverCount: FolderCoverCount;
  /** 文件夹封面区域比例 */
  folderCoverAspect: FolderCoverAspect;
  /** 文件夹封面卡片圆角（px，0..24） */
  folderCardRadius: number;
  /** 封面拼图内图片之间的缝隙（px，0..8） */
  folderCoverGap: number;
  /** 封面卡片底部是否显示修改日期 */
  folderShowDate: boolean;
  /** 封面卡片底部是否显示大小 · 项数 */
  folderShowSize: boolean;
  /** 鼠标悬停封面卡片时图片是否轻微放大 */
  folderHoverZoom: boolean;
  /** 文件夹封面缩略图清晰度 */
  folderCoverQuality: FolderCoverQuality;
  /** 每次进入目录时自动重新随机抽取文件夹封面 */
  refreshFolderCoversOnEnter: boolean;
  /** 是否在 Folio 内显示被「软件内隐藏」的文件/文件夹 */
  showAppHiddenItems: boolean;
  /** 隐藏文件/文件夹时是否同时写入 Windows 系统隐藏属性（默认 false，仅在软件内隐藏） */
  hideApplySystemAttr: boolean;
  /** 仅在 Folio 内隐藏的文件/文件夹完整路径列表 */
  hiddenPaths: string[];
  /** 排序方式作用域：global = 所有文件夹统一，per_folder = 每个文件夹独立记住 */
  folderSortScope: FolderSortScope;
  /** 每个文件夹的独立排序偏好（键为归一化路径，最多保留 512 条） */
  folderSortPrefs: Record<string, FolderSortPref>;
  galleryBgMode: GalleryBgMode;
  /** 画廊背景氛围浓度：0（几乎隐去）– 100（最浓郁） */
  galleryBgIntensity: number;
  /** 图片查看器（灯箱）独立背景氛围；视频模式始终纯黑 */
  lightboxBgMode: GalleryBgMode;
  /** 图片查看器背景氛围浓度 0–100 */
  lightboxBgIntensity: number;
  /** 图片查看器背景整体不透明度 0–100%，100 为完全不透明 */
  lightboxBgOpacity: number;
  /** 磨砂通透度 0–100（0 = 不透，100 = 全透） */
  glassLevel: number;
  /** 顶栏 / 底栏文字与图标取色模式 */
  chromeTextColorMode: ChromeTextColorMode;
  /** 自定义顶 / 底栏字色（#rrggbb），仅 chromeTextColorMode = custom 时生效 */
  chromeCustomTextColor: string;
  /** 顶栏 / 底栏文字不透明度（50..100） */
  chromeTextOpacity: number;
  /** 顶栏 / 底栏背景不透明度（0..100）；null = 跟随磨砂通透度换算 */
  chromeBgOpacity: number | null;
  /** 界面动画速度：0 = 关闭，100 = 标准，200 = 极速 */
  animationSpeed: number;
  /** 界面语言：auto = 跟随系统，zh-CN = 简体中文，en = English */
  language: LanguagePreference;
  /** 跳过云端占位文件（OneDrive 等），避免浏览或查重时自动下载云端文件 */
  skipCloudPlaceholders: boolean;
  videoSettings: VideoPlayerSettings;
  imageFilter: ImageFilterSettings;
  typeViewPresets: TypeViewPresets;
}

export const DEFAULT_SETTINGS: AppSettings = {
  galleryGap: 3,
  tileRadius: 4,
  hoverZoom: true,
  hoverCaption: true,
  thumbQuality: "standard",
  singleClickOpensLightbox: true,
  singleClickOpensFolder: false,
  videoThumbTimeSec: -1,
  confirmFolderDelete: true,
  defaultConflictMode: "rename",
  externalDragMode: "copy",
  lightboxWheelMode: "smart",
  lightboxZoomAnchor: "cursor",
  lightboxEdgeAction: "next_folder",
  recursiveMaxResults: 20000,
  showHiddenFiles: false,
  autoCleanAds: false,
  setFolderKeywords: [],
  driveTags: {},
  driveTagRules: {
    system: { viewMode: "list", computeFolderSizes: true },
    apps: { viewMode: "list", computeFolderSizes: false },
    documents: { viewMode: "list", computeFolderSizes: true },
    media: { viewMode: "justified", computeFolderSizes: true },
    cloud: { viewMode: "list", computeFolderSizes: false },
  },
  computeFolderSizes: true,
  thumbCacheMaxMb: 1024,
  mpvDllPath: "",
  mpvDebugLog: false,
  videoEngine: "smart",
  recursiveGroupMode: "folder",
  uiScale: 100,
  homeCardScale: 100,
  folderRowHeight: 34,
  folderCardWidth: 190,
  folderCardGap: 12,
  folderCoverCount: 4,
  folderCoverAspect: "standard",
  folderCardRadius: 10,
  folderCoverGap: 2,
  folderShowDate: true,
  folderShowSize: true,
  folderHoverZoom: true,
  folderCoverQuality: "auto",
  refreshFolderCoversOnEnter: false,
  showAppHiddenItems: false,
  hideApplySystemAttr: false,
  hiddenPaths: [],
  folderSortScope: "global",
  folderSortPrefs: {},
  galleryBgMode: "glow",
  galleryBgIntensity: GALLERY_BG_INTENSITY_DEFAULT,
  lightboxBgMode: "none",
  lightboxBgIntensity: GALLERY_BG_INTENSITY_DEFAULT,
  lightboxBgOpacity: 96,
  glassLevel: GLASS_LEVEL_DEFAULT,
  chromeTextColorMode: "auto",
  chromeCustomTextColor: "#111827",
  chromeTextOpacity: 100,
  chromeBgOpacity: null,
  animationSpeed: ANIMATION_SPEED_DEFAULT,
  language: "auto",
  skipCloudPlaceholders: true,
  videoSettings: DEFAULT_VIDEO_SETTINGS,
  imageFilter: DEFAULT_IMAGE_FILTER,
  typeViewPresets: {
    all: "square",
    image: "justified",
    video: "justified",
    document: "list",
    archive: "list",
  },
};
