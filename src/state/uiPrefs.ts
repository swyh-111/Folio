/**
 * 集中管理散落在各组件中的 UI 偏好（localStorage）。
 *
 * 设计约束：
 * - 键名与历史实现完全一致，老用户已保存的值无需迁移即可继续生效。
 * - 序列化格式保持原样（"1"/"0"、"true"/"false"、数字字符串、JSON）。
 * - 所有读写都做异常保护：隐私模式、配额耗尽、存储被禁用时静默回退默认值。
 */

export const UI_PREF_KEYS = {
  onboardingDismissed: "folio.onboardingDismissed",
  homeGroupByTag: "folio.homeGroupDrives",
  slideshow: "folio.slideshow",
  videoVolume: "folio.videoVolume",
  videoMuted: "folio.videoMuted",
  videoRate: "folio.videoRate",
  lightboxTopPinned: "folio.lbTopPinned",
  lightboxFilmPinned: "folio.lbFilmPinned",
  sidebarCollapsed: "folio.sidebarSections",
} as const;

export interface SidebarSectionPrefs {
  quick: boolean;
  drives: boolean;
  recent: boolean;
}

export const DEFAULT_SIDEBAR_SECTION_PREFS: SidebarSectionPrefs = {
  quick: false,
  drives: false,
  recent: true,
};

export interface SlideshowPrefs {
  interval: number;
  loop: boolean;
  random: boolean;
  progress: boolean;
}

export const DEFAULT_SLIDESHOW_PREFS: SlideshowPrefs = {
  interval: 5,
  loop: true,
  random: false,
  progress: true,
};

const DEFAULT_VIDEO_VOLUME = 0.8;
const MIN_VIDEO_VOLUME = 0;
const MAX_VIDEO_VOLUME = 1;
const DEFAULT_VIDEO_RATE = 1;
const MIN_VIDEO_RATE = 0.25;
const MAX_VIDEO_RATE = 4;
const MIN_SLIDESHOW_INTERVAL = 1;
const MAX_SLIDESHOW_INTERVAL = 9;

function readRaw(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeRaw(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore storage write error
  }
}

function removeRaw(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore storage remove error
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function readBoolFlag(key: string): boolean {
  return readRaw(key) === "1";
}

function writeBoolFlag(key: string, value: boolean): void {
  writeRaw(key, value ? "1" : "0");
}

function readNumberInRange(
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = readRaw(key);
  if (raw === null || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return clamp(n, min, max);
}

/* ------------------------------ onboarding ------------------------------ */

export function loadOnboardingDismissed(): boolean {
  return readBoolFlag(UI_PREF_KEYS.onboardingDismissed);
}

export function saveOnboardingDismissed(hidden: boolean): void {
  writeBoolFlag(UI_PREF_KEYS.onboardingDismissed, hidden);
}

export function resetOnboardingDismissed(): void {
  removeRaw(UI_PREF_KEYS.onboardingDismissed);
}

/* ------------------------------ 首页分组 ------------------------------ */

/** 默认按标签分组，只有显式保存过 "false" 才关闭。 */
export function loadHomeGroupByTag(): boolean {
  return readRaw(UI_PREF_KEYS.homeGroupByTag) === "true";
}

export function saveHomeGroupByTag(enabled: boolean): void {
  writeRaw(UI_PREF_KEYS.homeGroupByTag, String(enabled));
}

/* ------------------------------- 幻灯片 ------------------------------- */

export function loadSlideshowPrefs(): SlideshowPrefs {
  const raw = readRaw(UI_PREF_KEYS.slideshow);
  if (raw === null) return { ...DEFAULT_SLIDESHOW_PREFS };
  try {
    const saved = JSON.parse(raw) as Partial<SlideshowPrefs> | null;
    if (!saved || typeof saved !== "object") {
      return { ...DEFAULT_SLIDESHOW_PREFS };
    }
    const interval = Number(saved.interval);
    return {
      interval: Number.isFinite(interval) && interval > 0
        ? clamp(interval, MIN_SLIDESHOW_INTERVAL, MAX_SLIDESHOW_INTERVAL)
        : DEFAULT_SLIDESHOW_PREFS.interval,
      loop: saved.loop !== false,
      random: Boolean(saved.random),
      progress: saved.progress !== false,
    };
  } catch {
    return { ...DEFAULT_SLIDESHOW_PREFS };
  }
}

export function saveSlideshowPrefs(prefs: SlideshowPrefs): void {
  const interval = Number(prefs.interval);
  writeRaw(
    UI_PREF_KEYS.slideshow,
    JSON.stringify({
      interval: Number.isFinite(interval)
        ? clamp(interval, MIN_SLIDESHOW_INTERVAL, MAX_SLIDESHOW_INTERVAL)
        : DEFAULT_SLIDESHOW_PREFS.interval,
      loop: prefs.loop !== false,
      random: Boolean(prefs.random),
      progress: prefs.progress !== false,
    }),
  );
}

function readSectionFlag(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

export function loadSidebarSectionPrefs(): SidebarSectionPrefs {
  const raw = readRaw(UI_PREF_KEYS.sidebarCollapsed);
  if (raw === null) return { ...DEFAULT_SIDEBAR_SECTION_PREFS };
  try {
    const saved = JSON.parse(raw) as Partial<SidebarSectionPrefs> | null;
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) {
      return { ...DEFAULT_SIDEBAR_SECTION_PREFS };
    }
    return {
      quick: readSectionFlag(saved.quick, DEFAULT_SIDEBAR_SECTION_PREFS.quick),
      drives: readSectionFlag(saved.drives, DEFAULT_SIDEBAR_SECTION_PREFS.drives),
      recent: readSectionFlag(saved.recent, DEFAULT_SIDEBAR_SECTION_PREFS.recent),
    };
  } catch {
    return { ...DEFAULT_SIDEBAR_SECTION_PREFS };
  }
}

export function saveSidebarSectionPrefs(prefs: SidebarSectionPrefs): void {
  writeRaw(
    UI_PREF_KEYS.sidebarCollapsed,
    JSON.stringify({
      quick: Boolean(prefs.quick),
      drives: Boolean(prefs.drives),
      recent: Boolean(prefs.recent),
    }),
  );
}

/* ------------------------------- 视频播放 ------------------------------- */

export function loadVideoVolume(): number {
  return readNumberInRange(
    UI_PREF_KEYS.videoVolume,
    DEFAULT_VIDEO_VOLUME,
    MIN_VIDEO_VOLUME,
    MAX_VIDEO_VOLUME,
  );
}

export function saveVideoVolume(volume: number): void {
  const n = Number(volume);
  const next = Number.isFinite(n)
    ? clamp(n, MIN_VIDEO_VOLUME, MAX_VIDEO_VOLUME)
    : DEFAULT_VIDEO_VOLUME;
  writeRaw(UI_PREF_KEYS.videoVolume, String(next));
}

export function loadVideoMuted(): boolean {
  return readBoolFlag(UI_PREF_KEYS.videoMuted);
}

export function saveVideoMuted(muted: boolean): void {
  writeBoolFlag(UI_PREF_KEYS.videoMuted, muted);
}

export function loadVideoRate(): number {
  return readNumberInRange(
    UI_PREF_KEYS.videoRate,
    DEFAULT_VIDEO_RATE,
    MIN_VIDEO_RATE,
    MAX_VIDEO_RATE,
  );
}

export function saveVideoRate(rate: number): void {
  const n = Number(rate);
  const next = Number.isFinite(n)
    ? clamp(n, MIN_VIDEO_RATE, MAX_VIDEO_RATE)
    : DEFAULT_VIDEO_RATE;
  writeRaw(UI_PREF_KEYS.videoRate, String(next));
}

/* ------------------------------- 灯箱固定 ------------------------------- */

export function loadLightboxTopPinned(): boolean {
  return readBoolFlag(UI_PREF_KEYS.lightboxTopPinned);
}

export function saveLightboxTopPinned(pinned: boolean): void {
  writeBoolFlag(UI_PREF_KEYS.lightboxTopPinned, pinned);
}

export function loadLightboxFilmPinned(): boolean {
  return readBoolFlag(UI_PREF_KEYS.lightboxFilmPinned);
}

export function saveLightboxFilmPinned(pinned: boolean): void {
  writeBoolFlag(UI_PREF_KEYS.lightboxFilmPinned, pinned);
}

/* --------------------------------- 重置 --------------------------------- */

export function resetAllUiPrefs(): void {
  for (const key of Object.values(UI_PREF_KEYS)) {
    removeRaw(key);
  }
}
