import {
  normalizeLanguagePreference,
  t,
} from "./i18n";
import {
  CHROME_TEXT_COLOR_MODES,
  DEFAULT_IMAGE_FILTER,
  DEFAULT_SETTINGS,
  DEFAULT_VIDEO_SETTINGS,
  FOLDER_COVER_ASPECTS,
  FOLDER_COVER_COUNTS,
  FOLDER_COVER_QUALITIES,
  FOLDER_SORT_SCOPES,
  LIGHTBOX_EDGE_ACTIONS,
  normalizeAnimationSpeed,
  normalizeGalleryBgIntensity,
  normalizeGlassLevel,
  normalizeVideoEngine,
  type AdMarker,
  type AppSettings,
  type ChromeTextColorMode,
  type FolderSortPref,
  type FolderViewMode,
  type RecursiveGroupMode,
  type SortField,
  type SortOrder,
  type ThemePreference,
  type VideoEngine,
  type ViewMode,
} from "../types/fs";
import {
  sanitizeViewerInputBackup,
  type ViewerInputBackup,
} from "./viewerInput";

/** 当前备份格式版本；不兼容的旧/新版本会被明确拒绝 */
export const SETTINGS_BACKUP_SCHEMA_VERSION = 1;

export interface SettingsSnapshot {
  schemaVersion: 1;
  exportedAt: string;
  theme: ThemePreference;
  defaultViewMode: ViewMode;
  folderViewMode: FolderViewMode;
  thumbSize: number;
  showFilenames: boolean;
  sortField: SortField;
  sortOrder: SortOrder;
  settings: AppSettings;
  pinnedFolders: string[];
  pinnedDestinations?: string[];
  adMarkers: AdMarker[];
  viewerInput?: ViewerInputBackup;
}

export interface SettingsSnapshotInput {
  theme: ThemePreference;
  defaultViewMode: ViewMode;
  folderViewMode: FolderViewMode;
  thumbSize: number;
  showFilenames: boolean;
  sortField: SortField;
  sortOrder: SortOrder;
  settings: AppSettings;
  pinnedFolders: string[];
  pinnedDestinations?: string[];
  adMarkers: AdMarker[];
  viewerInput?: ViewerInputBackup;
}

export type SettingsBackupParseResult =
  | { ok: true; snapshot: SettingsSnapshot; warnings: string[] }
  | { ok: false; error: string };

type JsonRecord = Record<string, unknown>;

const THEMES = ["auto", "light", "dark"] as const;
const VIEW_MODES = ["square", "justified", "list"] as const;
const FOLDER_VIEW_MODES = ["details", "cards", "compact"] as const;
const SORT_FIELDS = ["name", "created", "modified", "size", "kind"] as const;
const SORT_ORDERS = ["asc", "desc"] as const;
const DRIVE_TAGS = ["system", "apps", "documents", "media", "cloud"] as const;
const GALLERY_BG_MODES = ["none", "glow", "blur", "vignette"] as const;
const CONFLICT_MODES = ["rename", "overwrite", "skip"] as const;
const WHEEL_MODES = ["smart", "zoom", "navigate"] as const;
const ZOOM_ANCHORS = ["cursor", "center"] as const;
const THUMB_QUALITIES = ["standard", "high"] as const;
const EXTERNAL_DRAG_MODES = ["copy", "move"] as const;
const VIDEO_ENGINES = ["smart", "mpv", "webview"] as const;
const RECURSIVE_GROUP_MODES = ["folder", "flat"] as const;
const BASIC_FILTERS = ["none", "soften", "soften_sharpen"] as const;
const INTERPOLATIONS = ["bilinear", "bicubic", "lanczos"] as const;

const THUMB_SIZE_MIN = 84;
const THUMB_SIZE_MAX = 560;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.slice(0, 4096) : fallback;
}

function asIntegerInRange(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) return fallback;
  return value;
}

function asNumberInRange(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  if (value < min || value > max) return fallback;
  return value;
}

function asEnum<T extends string | number>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

/** 仅接受 #rrggbb（大小写归一为小写）；其余一律回退默认色 */
function asHexColor(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const normalized = value.trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(normalized) ? normalized : fallback;
}

/** chromeBgOpacity：null / 缺失 / 非法值都表示「跟随磨砂预设」 */
function asNullablePercent(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (!Number.isInteger(value) || value < 0 || value > 100) return null;
  return value;
}

function sanitizeChromeTextColorMode(value: unknown): ChromeTextColorMode {
  return asEnum(value, CHROME_TEXT_COLOR_MODES, DEFAULT_SETTINGS.chromeTextColorMode);
}

/** 0–100 整数；同时兼容旧备份里的 5 档字符串（subtle→15 … vivid→95） */
function sanitizeGalleryBgIntensity(value: unknown): number {
  return normalizeGalleryBgIntensity(value, DEFAULT_SETTINGS.galleryBgIntensity);
}

/** 灯箱背景整体不透明度：0–100 整数 */
function sanitizeLightboxBgOpacity(value: unknown): number {
  return normalizeGalleryBgIntensity(value, DEFAULT_SETTINGS.lightboxBgOpacity);
}

function asStringArray(
  value: unknown,
  fallback: string[],
  limit: number,
  maxLength = 256,
): string[] {
  if (!Array.isArray(value)) return [...fallback];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim().slice(0, maxLength);
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= limit) break;
  }
  return out;
}

function sanitizeDriveTags(value: unknown): AppSettings["driveTags"] {
  if (!isRecord(value)) return {};
  const out: AppSettings["driveTags"] = {};
  for (const [key, tag] of Object.entries(value)) {
    if (!/^[A-Za-z]:$/.test(key)) continue;
    if (!DRIVE_TAGS.includes(tag as (typeof DRIVE_TAGS)[number])) continue;
    out[`${key[0].toUpperCase()}:`] = tag as AppSettings["driveTags"][string];
  }
  return out;
}

function sanitizeDriveTagRules(
  value: unknown,
): AppSettings["driveTagRules"] {
  const raw = isRecord(value) ? value : {};
  const out = { ...DEFAULT_SETTINGS.driveTagRules };
  for (const tag of DRIVE_TAGS) {
    const rule = raw[tag];
    if (!isRecord(rule)) continue;
    out[tag] = {
      viewMode: asEnum(rule.viewMode, VIEW_MODES, DEFAULT_SETTINGS.driveTagRules[tag].viewMode),
      computeFolderSizes: asBoolean(
        rule.computeFolderSizes,
        DEFAULT_SETTINGS.driveTagRules[tag].computeFolderSizes,
      ),
    };
  }
  return out;
}

function sanitizeImageFilter(value: unknown): AppSettings["imageFilter"] {
  const raw = isRecord(value) ? value : {};
  return {
    basicFilter: asEnum(raw.basicFilter, BASIC_FILTERS, DEFAULT_IMAGE_FILTER.basicFilter),
    sharpenStrength: asIntegerInRange(
      raw.sharpenStrength,
      DEFAULT_IMAGE_FILTER.sharpenStrength,
      0,
      100,
    ),
    interpolation: asEnum(raw.interpolation, INTERPOLATIONS, DEFAULT_IMAGE_FILTER.interpolation),
    invert: asBoolean(raw.invert, DEFAULT_IMAGE_FILTER.invert),
    gammaEnabled: asBoolean(raw.gammaEnabled, DEFAULT_IMAGE_FILTER.gammaEnabled),
    gamma: asNumberInRange(raw.gamma, DEFAULT_IMAGE_FILTER.gamma, 0.4, 2.4),
    brightnessEnabled: asBoolean(
      raw.brightnessEnabled,
      DEFAULT_IMAGE_FILTER.brightnessEnabled,
    ),
    brightness: asIntegerInRange(
      raw.brightness,
      DEFAULT_IMAGE_FILTER.brightness,
      50,
      180,
    ),
    contrastEnabled: asBoolean(raw.contrastEnabled, DEFAULT_IMAGE_FILTER.contrastEnabled),
    contrast: asIntegerInRange(raw.contrast, DEFAULT_IMAGE_FILTER.contrast, 50, 180),
    saturationEnabled: asBoolean(
      raw.saturationEnabled,
      DEFAULT_IMAGE_FILTER.saturationEnabled,
    ),
    saturation: asIntegerInRange(raw.saturation, DEFAULT_IMAGE_FILTER.saturation, 0, 200),
    applyToGallery: asBoolean(raw.applyToGallery, DEFAULT_IMAGE_FILTER.applyToGallery),
  };
}

function sanitizeVideoSettings(value: unknown): AppSettings["videoSettings"] {
  const raw = isRecord(value) ? value : {};
  return {
    zoom: asIntegerInRange(raw.zoom, DEFAULT_VIDEO_SETTINGS.zoom, 100, 160),
    rotate: asEnum(raw.rotate, [0, 90, 180, 270] as const, DEFAULT_VIDEO_SETTINGS.rotate),
    mirror: asBoolean(raw.mirror, DEFAULT_VIDEO_SETTINGS.mirror),
    brightness: asIntegerInRange(
      raw.brightness,
      DEFAULT_VIDEO_SETTINGS.brightness,
      50,
      150,
    ),
    contrast: asIntegerInRange(raw.contrast, DEFAULT_VIDEO_SETTINGS.contrast, 50, 150),
    saturation: asIntegerInRange(
      raw.saturation,
      DEFAULT_VIDEO_SETTINGS.saturation,
      0,
      200,
    ),
    seekStep: asEnum(raw.seekStep, [3, 5, 10, 15] as const, DEFAULT_VIDEO_SETTINGS.seekStep),
    holdRate: asEnum(raw.holdRate, [2, 3, 4] as const, DEFAULT_VIDEO_SETTINGS.holdRate),
    endBehavior: asEnum(
      raw.endBehavior,
      ["loop", "next", "stop"] as const,
      DEFAULT_VIDEO_SETTINGS.endBehavior,
    ),
    rtxVsr: asBoolean(raw.rtxVsr, Boolean(DEFAULT_VIDEO_SETTINGS.rtxVsr)),
    rtxHdr: asBoolean(raw.rtxHdr, Boolean(DEFAULT_VIDEO_SETTINGS.rtxHdr)),
  };
}

function sanitizeTypeViewPresets(value: unknown): AppSettings["typeViewPresets"] {
  const raw = isRecord(value) ? value : {};
  const defaults = DEFAULT_SETTINGS.typeViewPresets;
  return {
    all: asEnum(raw.all, VIEW_MODES, defaults.all),
    image: asEnum(raw.image, VIEW_MODES, defaults.image),
    video: asEnum(raw.video, VIEW_MODES, defaults.video),
    document: asEnum(raw.document, VIEW_MODES, defaults.document),
    archive: asEnum(raw.archive, VIEW_MODES, defaults.archive),
  };
}

/** 兼容旧备份里的 "auto"：统一迁移为 "smart"，非法值回退默认 */
function sanitizeVideoEngine(value: unknown): VideoEngine {
  return asEnum(normalizeVideoEngine(value), VIDEO_ENGINES, DEFAULT_SETTINGS.videoEngine);
}

function sanitizeRecursiveGroupMode(value: unknown): RecursiveGroupMode {
  return asEnum(value, RECURSIVE_GROUP_MODES, DEFAULT_SETTINGS.recursiveGroupMode);
}

function sanitizeFolderSortPrefs(
  value: unknown,
): Record<string, FolderSortPref> {
  if (!isRecord(value)) return {};
  const out: Record<string, FolderSortPref> = {};
  let count = 0;
  for (const [rawKey, rawPref] of Object.entries(value)) {
    if (count >= 512) break;
    if (!isRecord(rawPref)) continue;
    const key = rawKey.trim().replace(/\//g, "\\").replace(/[\\]+$/, "").toLowerCase();
    if (!key || key.length > 512) continue;
    const field = asEnum(rawPref.field, SORT_FIELDS, "name");
    const order = asEnum(rawPref.order, SORT_ORDERS, "asc");
    if (rawPref.field !== field || rawPref.order !== order) continue;
    out[key] = { field, order };
    count += 1;
  }
  return out;
}

/** 把任意来源的 AppSettings 过滤成完整、合法、可序列化的设置对象 */
export function sanitizeAppSettings(value: unknown): AppSettings {
  const raw = isRecord(value) ? value : {};
  const d = DEFAULT_SETTINGS;
  return {
    galleryGap: asEnum(raw.galleryGap, [2, 3, 6, 10] as const, d.galleryGap),
    tileRadius: asEnum(raw.tileRadius, [0, 4, 8] as const, d.tileRadius),
    hoverZoom: asBoolean(raw.hoverZoom, d.hoverZoom),
    hoverCaption: asBoolean(raw.hoverCaption, d.hoverCaption),
    thumbQuality: asEnum(raw.thumbQuality, THUMB_QUALITIES, d.thumbQuality),
    singleClickOpensLightbox: asBoolean(
      raw.singleClickOpensLightbox,
      d.singleClickOpensLightbox,
    ),
    singleClickOpensFolder: asBoolean(
      raw.singleClickOpensFolder,
      d.singleClickOpensFolder,
    ),
    videoThumbTimeSec: asIntegerInRange(
      raw.videoThumbTimeSec,
      d.videoThumbTimeSec,
      -1,
      86_400,
    ),
    confirmFolderDelete: asBoolean(raw.confirmFolderDelete, d.confirmFolderDelete),
    defaultConflictMode: asEnum(raw.defaultConflictMode, CONFLICT_MODES, d.defaultConflictMode),
    externalDragMode: asEnum(raw.externalDragMode, EXTERNAL_DRAG_MODES, d.externalDragMode),
    lightboxWheelMode: asEnum(raw.lightboxWheelMode, WHEEL_MODES, d.lightboxWheelMode),
    lightboxZoomAnchor: asEnum(raw.lightboxZoomAnchor, ZOOM_ANCHORS, d.lightboxZoomAnchor),
    lightboxEdgeAction: asEnum(
      raw.lightboxEdgeAction,
      LIGHTBOX_EDGE_ACTIONS,
      d.lightboxEdgeAction,
    ),
    recursiveMaxResults: asEnum(
      raw.recursiveMaxResults,
      [5000, 20000, 50000] as const,
      d.recursiveMaxResults,
    ),
    showHiddenFiles: asBoolean(raw.showHiddenFiles, d.showHiddenFiles),
    autoCleanAds: asBoolean(raw.autoCleanAds, d.autoCleanAds),
    setFolderKeywords: asStringArray(raw.setFolderKeywords, d.setFolderKeywords, 64, 64),
    driveTags: sanitizeDriveTags(raw.driveTags),
    driveTagRules: sanitizeDriveTagRules(raw.driveTagRules),
    computeFolderSizes: asBoolean(raw.computeFolderSizes, d.computeFolderSizes),
    thumbCacheMaxMb: asIntegerInRange(
      raw.thumbCacheMaxMb,
      d.thumbCacheMaxMb,
      0,
      1024 * 1024,
    ),
    mpvDllPath: asString(raw.mpvDllPath, d.mpvDllPath).trim(),
    mpvDebugLog: asBoolean(raw.mpvDebugLog, d.mpvDebugLog),
    videoEngine: sanitizeVideoEngine(raw.videoEngine),
    recursiveGroupMode: sanitizeRecursiveGroupMode(raw.recursiveGroupMode),
    uiScale: asIntegerInRange(raw.uiScale, d.uiScale, 70, 180),
    homeCardScale: asIntegerInRange(raw.homeCardScale, d.homeCardScale, 60, 220),
    folderRowHeight: asIntegerInRange(raw.folderRowHeight, d.folderRowHeight, 22, 80),
    folderCardWidth: asIntegerInRange(raw.folderCardWidth, d.folderCardWidth, 120, 640),
    folderCardGap: asIntegerInRange(raw.folderCardGap, d.folderCardGap, 0, 48),
    folderCoverCount: asEnum(raw.folderCoverCount, FOLDER_COVER_COUNTS, d.folderCoverCount),
    folderCoverAspect: asEnum(raw.folderCoverAspect, FOLDER_COVER_ASPECTS, d.folderCoverAspect),
    folderCardRadius: asIntegerInRange(raw.folderCardRadius, d.folderCardRadius, 0, 24),
    folderCoverGap: asIntegerInRange(raw.folderCoverGap, d.folderCoverGap, 0, 8),
    folderShowDate: asBoolean(raw.folderShowDate, d.folderShowDate),
    folderShowSize: asBoolean(raw.folderShowSize, d.folderShowSize),
    folderHoverZoom: asBoolean(raw.folderHoverZoom, d.folderHoverZoom),
    folderCoverQuality: asEnum(
      raw.folderCoverQuality,
      FOLDER_COVER_QUALITIES,
      d.folderCoverQuality,
    ),
    refreshFolderCoversOnEnter: asBoolean(
      raw.refreshFolderCoversOnEnter,
      d.refreshFolderCoversOnEnter,
    ),
    showAppHiddenItems: asBoolean(raw.showAppHiddenItems, d.showAppHiddenItems),
    hideApplySystemAttr: asBoolean(raw.hideApplySystemAttr, d.hideApplySystemAttr),
    hiddenPaths: asStringArray(raw.hiddenPaths, d.hiddenPaths, 2000, 512),
    folderSortScope: asEnum(
      raw.folderSortScope,
      FOLDER_SORT_SCOPES,
      d.folderSortScope,
    ),
    folderSortPrefs: sanitizeFolderSortPrefs(raw.folderSortPrefs),
    galleryBgMode: asEnum(raw.galleryBgMode, GALLERY_BG_MODES, d.galleryBgMode),
    galleryBgIntensity: sanitizeGalleryBgIntensity(raw.galleryBgIntensity),
    lightboxBgMode: asEnum(raw.lightboxBgMode, GALLERY_BG_MODES, d.lightboxBgMode),
    lightboxBgIntensity: normalizeGalleryBgIntensity(
      raw.lightboxBgIntensity,
      d.lightboxBgIntensity,
    ),
    lightboxBgOpacity: sanitizeLightboxBgOpacity(raw.lightboxBgOpacity),
    glassLevel: normalizeGlassLevel(raw.glassLevel, d.glassLevel),
    chromeTextColorMode: sanitizeChromeTextColorMode(raw.chromeTextColorMode),
    chromeCustomTextColor: asHexColor(
      raw.chromeCustomTextColor,
      d.chromeCustomTextColor,
    ),
    chromeTextOpacity: asIntegerInRange(raw.chromeTextOpacity, d.chromeTextOpacity, 50, 100),
    chromeBgOpacity: asNullablePercent(raw.chromeBgOpacity),
    animationSpeed: normalizeAnimationSpeed(raw.animationSpeed, d.animationSpeed),
    language: normalizeLanguagePreference(raw.language),
    skipCloudPlaceholders: asBoolean(raw.skipCloudPlaceholders, d.skipCloudPlaceholders),
    videoSettings: sanitizeVideoSettings(raw.videoSettings),
    imageFilter: sanitizeImageFilter(raw.imageFilter),
    typeViewPresets: sanitizeTypeViewPresets(raw.typeViewPresets),
  };
}

function sanitizeAdMarkers(value: unknown): AdMarker[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: AdMarker[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    if (typeof item.pattern !== "string") continue;
    const pattern = item.pattern.trim().toLowerCase().slice(0, 256);
    if (!pattern || seen.has(pattern)) continue;
    seen.add(pattern);
    out.push({
      pattern,
      contains: item.contains === true,
      createdAt:
        typeof item.createdAt === "number" && Number.isFinite(item.createdAt)
          ? Math.max(0, Math.trunc(item.createdAt))
          : Date.now(),
    });
    if (out.length >= 500) break;
  }
  return out;
}

/** 生成一份包含 schemaVersion / exportedAt 的完整备份快照 */
export function exportSettingsSnapshot(input: SettingsSnapshotInput): SettingsSnapshot {
  const sanitizedViewerInput =
    input.viewerInput === undefined
      ? undefined
      : sanitizeViewerInputBackup(input.viewerInput);
  return {
    schemaVersion: SETTINGS_BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    theme: asEnum(input.theme, THEMES, "light"),
    defaultViewMode: asEnum(input.defaultViewMode, VIEW_MODES, "square"),
    folderViewMode: asEnum(input.folderViewMode, FOLDER_VIEW_MODES, "details"),
    thumbSize: asIntegerInRange(
      input.thumbSize,
      168,
      THUMB_SIZE_MIN,
      THUMB_SIZE_MAX,
    ),
    showFilenames: Boolean(input.showFilenames),
    sortField: asEnum(input.sortField, SORT_FIELDS, "name"),
    sortOrder: asEnum(input.sortOrder, SORT_ORDERS, "asc"),
    settings: sanitizeAppSettings(input.settings),
    pinnedFolders: asStringArray(input.pinnedFolders, [], 200),
    pinnedDestinations: asStringArray(input.pinnedDestinations, [], 200),
    adMarkers: sanitizeAdMarkers(input.adMarkers),
    ...(sanitizedViewerInput ? { viewerInput: sanitizedViewerInput } : {}),
  };
}

function parseError(message: string): SettingsBackupParseResult {
  return { ok: false, error: message };
}

/**
 * 解析并严格校验备份 JSON。
 * - JSON 非法 / 根节点结构错误 / 版本不支持 → 返回中文错误
 * - 字段类型错误或未知字段 → 过滤并使用安全默认值（记录 warning）
 */
export function parseSettingsSnapshot(rawJson: string): SettingsBackupParseResult {
  if (typeof rawJson !== "string" || rawJson.trim() === "") {
    return parseError(t("backup.error.empty"));
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return parseError(t("backup.error.invalidJson"));
  }

  if (!isRecord(parsed)) {
    return parseError(t("backup.error.rootNotObject"));
  }

  const version = parsed.schemaVersion;
  if (typeof version !== "number" || !Number.isInteger(version)) {
    return parseError(t("backup.error.missingSchema"));
  }
  if (version !== SETTINGS_BACKUP_SCHEMA_VERSION) {
    return parseError(
      t("backup.error.unsupportedVersion", {
        version,
        current: SETTINGS_BACKUP_SCHEMA_VERSION,
      }),
    );
  }

  if (!isRecord(parsed.settings)) {
    return parseError(t("backup.error.missingSettings"));
  }

  if (parsed.pinnedFolders !== undefined && !Array.isArray(parsed.pinnedFolders)) {
    return parseError(t("backup.warn.pinnedFolders"));
  }
  if (
    parsed.pinnedDestinations !== undefined &&
    !Array.isArray(parsed.pinnedDestinations)
  ) {
    return parseError(t("backup.warn.pinnedDestinations"));
  }
  if (parsed.adMarkers !== undefined && !Array.isArray(parsed.adMarkers)) {
    return parseError(t("backup.warn.adMarkers"));
  }

  const warnings: string[] = [];
  const theme = asEnum(parsed.theme, THEMES, "light" as ThemePreference);
  if (parsed.theme !== undefined && theme !== parsed.theme) {
    warnings.push(t("backup.warn.theme"));
  }
  const defaultViewMode = asEnum(parsed.defaultViewMode, VIEW_MODES, "square" as ViewMode);
  if (parsed.defaultViewMode !== undefined && defaultViewMode !== parsed.defaultViewMode) {
    warnings.push(t("backup.warn.view"));
  }
  const folderViewMode = asEnum(
    parsed.folderViewMode,
    FOLDER_VIEW_MODES,
    "details" as FolderViewMode,
  );
  const sortField = asEnum(parsed.sortField, SORT_FIELDS, "name" as SortField);
  const sortOrder = asEnum(parsed.sortOrder, SORT_ORDERS, "asc" as SortOrder);

  const thumbSize = asIntegerInRange(parsed.thumbSize, 168, THUMB_SIZE_MIN, THUMB_SIZE_MAX);
  if (parsed.thumbSize !== undefined && thumbSize !== parsed.thumbSize) {
    warnings.push(
      t("backup.warn.thumbSize", {
        min: THUMB_SIZE_MIN,
        max: THUMB_SIZE_MAX,
      }),
    );
  }

  const snapshot: SettingsSnapshot = {
    schemaVersion: SETTINGS_BACKUP_SCHEMA_VERSION,
    exportedAt:
      typeof parsed.exportedAt === "string" && parsed.exportedAt.trim() !== ""
        ? parsed.exportedAt
        : new Date().toISOString(),
    theme,
    defaultViewMode,
    folderViewMode,
    thumbSize,
    showFilenames: asBoolean(parsed.showFilenames, false),
    sortField,
    sortOrder,
    settings: sanitizeAppSettings(parsed.settings),
    pinnedFolders: asStringArray(parsed.pinnedFolders, [], 200),
    pinnedDestinations: asStringArray(parsed.pinnedDestinations, [], 200),
    adMarkers: sanitizeAdMarkers(parsed.adMarkers),
  };

  if (parsed.viewerInput !== undefined) {
    const viewerInput = sanitizeViewerInputBackup(parsed.viewerInput);
    if (viewerInput) snapshot.viewerInput = viewerInput;
  }

  return { ok: true, snapshot, warnings };
}
