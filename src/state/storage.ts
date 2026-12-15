import {
  animationDurationScale,
  DEFAULT_IMAGE_FILTER,
  DEFAULT_SETTINGS,
  DEFAULT_VIDEO_SETTINGS,
  FOLDER_COVER_ASPECT_RATIO,
  LIGHTBOX_EDGE_ACTIONS,
  normalizeAnimationSpeed,
  normalizeGalleryBgIntensity,
  normalizeGlassLevel,
  normalizeVideoEngine,
  resolveChromeBgAlpha,
  type AppSettings,
  type ChromeTextColorMode,
  type ThemePreference,
} from "../types/fs";
import {
  normalizeLanguagePreference,
  setActiveLanguage,
} from "../lib/i18n";
import {
  CHROME_INK_RGB_DARK,
  CHROME_INK_RGB_LIGHT,
  THEME_BASE_RGB_DARK,
  THEME_BASE_RGB_LIGHT,
  chooseAdaptiveChromeInk,
  type RgbTriple,
} from "../lib/colorExtract";

/**
 * localStorage 持久化与「设置 → CSS 变量 / 主题属性」落地的集中入口。
 *
 * 这些函数原先内联在 useExplorerStore 中，抽离后 store 只负责 React 状态编排，
 * 单测与环境降级（localStorage 被禁用、隐私模式 quota 超限）也更容易覆盖。
 */

/** 读取并 JSON 反序列化；缺失、损坏或 localStorage 不可用时回退默认值。 */
export function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** JSON 序列化写入；quota / 隐私模式等异常一律静默，绝不阻断 UI。 */
export function writeStorage<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

/**
 * 启动时一次性加载 `folio.settings`：
 * - 与 DEFAULT_SETTINGS 做深合并（imageFilter / videoSettings / driveTags / driveTagRules / typeViewPresets）
 * - 0.4.0 的滚轮语义迁移只执行一次，并用 `folio.lightboxWheelMigrated` 标记
 */
export function loadInitialSettings(): AppSettings {
  const saved = readStorage<Partial<AppSettings>>("folio.settings", {});
  const merged: AppSettings = {
    ...DEFAULT_SETTINGS,
    ...saved,
    imageFilter: {
      ...DEFAULT_IMAGE_FILTER,
      ...(saved.imageFilter ?? {}),
    },
    videoSettings: {
      ...DEFAULT_VIDEO_SETTINGS,
      ...(saved.videoSettings ?? {}),
    },
    typeViewPresets: {
      ...DEFAULT_SETTINGS.typeViewPresets,
      ...(saved.typeViewPresets ?? {}),
    },
    driveTags: {
      ...DEFAULT_SETTINGS.driveTags,
      ...(saved.driveTags ?? {}),
    },
    driveTagRules: {
      ...DEFAULT_SETTINGS.driveTagRules,
      ...(saved.driveTagRules ?? {}),
    },
  };
  // 旧版把 libmpv 优先策略记作 "auto"，语义等价于新的 "smart"，这里平滑迁移。
  merged.videoEngine = normalizeVideoEngine(merged.videoEngine);
  // 5 档氛围浓度字符串 → 0–100 连续档位；非法值回到默认 55。
  merged.galleryBgIntensity = normalizeGalleryBgIntensity(merged.galleryBgIntensity);
  merged.lightboxBgIntensity = normalizeGalleryBgIntensity(
    merged.lightboxBgIntensity,
  );
  const lightboxOpacity = Number(merged.lightboxBgOpacity);
  merged.lightboxBgOpacity = Number.isFinite(lightboxOpacity)
    ? Math.round(Math.min(100, Math.max(0, lightboxOpacity)))
    : DEFAULT_SETTINGS.lightboxBgOpacity;
  // 旧版 5 档磨砂字符串 → 0–100 连续档位；非法值回到默认 50。
  merged.glassLevel = normalizeGlassLevel(merged.glassLevel);
  merged.animationSpeed = normalizeAnimationSpeed(merged.animationSpeed);
  merged.language = normalizeLanguagePreference(merged.language);
  merged.videoThumbTimeSec =
    Number.isFinite(merged.videoThumbTimeSec) && merged.videoThumbTimeSec >= 0
      ? Math.trunc(merged.videoThumbTimeSec)
      : -1;
  merged.skipCloudPlaceholders =
    typeof merged.skipCloudPlaceholders === "boolean"
      ? merged.skipCloudPlaceholders
      : DEFAULT_SETTINGS.skipCloudPlaceholders;
  if (merged.recursiveGroupMode !== "folder" && merged.recursiveGroupMode !== "flat") {
    merged.recursiveGroupMode = DEFAULT_SETTINGS.recursiveGroupMode;
  }
  if (!LIGHTBOX_EDGE_ACTIONS.includes(merged.lightboxEdgeAction)) {
    merged.lightboxEdgeAction = DEFAULT_SETTINGS.lightboxEdgeAction;
  }
  // 0.4.0 把滚轮行为改成了「图上缩放 / 空白翻页」的智能模式，
  // 老配置里的 "zoom" 语义已变，这里迁移一次。
  if (!readStorage("folio.lightboxWheelMigrated", false)) {
    merged.lightboxWheelMode = "smart";
    merged.lightboxZoomAnchor = "cursor";
    writeStorage("folio.lightboxWheelMigrated", true);
  }
  // 组图关键词改为默认空；若旧配置里只包含历代内置默认词，则一次性清空，保留用户自定义词。
  if (!readStorage("folio.setKeywordsDefaultCleared", false)) {
    const legacyDefaults = new Set([
      "套图",
      "写真",
      "私房",
      "合集",
      "会员",
      "订阅",
      "精选",
      "图包",
      "原图",
      "壁纸",
      "cosplay",
      "coser",
      "无码",
      "步兵",
    ]);
    if (
      Array.isArray(merged.setFolderKeywords) &&
      merged.setFolderKeywords.length > 0 &&
      merged.setFolderKeywords.every((kw) => legacyDefaults.has(kw.trim().toLowerCase()))
    ) {
      merged.setFolderKeywords = [];
    }
    writeStorage("folio.setKeywordsDefaultCleared", true);
  }
  return merged;
}

/** 把设置数值夹取到 [min, max]；非有限值回退 fallback。 */
function clampRange(value: number | undefined, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/**
 * 把设置中与布局相关的数值同步到 `:root` CSS 变量。
 * 所有变量都带默认值，保证老配置缺字段时仍能正确渲染。
 */
export function applySettingsCssVars(settings: AppSettings): void {
  const rootEl = document.documentElement;
  const root = rootEl.style;
  root.setProperty("--tile-radius", `${settings.tileRadius}px`);
  root.setProperty("--ui-scale", `${clampRange(settings.uiScale, 70, 180, 100) / 100}`);
  root.setProperty("--home-card-scale", `${clampRange(settings.homeCardScale, 60, 220, 100) / 100}`);
  root.setProperty("--folder-row-height", `${clampRange(settings.folderRowHeight, 22, 80, 34)}px`);
  const coverAspectRatio =
    FOLDER_COVER_ASPECT_RATIO[
      settings.folderCoverAspect in FOLDER_COVER_ASPECT_RATIO
        ? settings.folderCoverAspect
        : "standard"
    ];
  root.setProperty("--folder-cover-aspect-ratio", `${coverAspectRatio}`);
  root.setProperty(
    "--folder-card-collage-h",
    `${Math.round(
      clampRange(settings.folderCardWidth, 120, 640, 190) * coverAspectRatio,
    )}px`,
  );
  root.setProperty(
    "--folder-card-gap",
    `${clampRange(settings.folderCardGap, 0, 48, 12)}px`,
  );
  root.setProperty(
    "--folder-card-radius",
    `${clampRange(settings.folderCardRadius, 0, 24, 10)}px`,
  );
  root.setProperty(
    "--folder-cover-gap",
    `${clampRange(settings.folderCoverGap, 0, 8, 2)}px`,
  );

  // 磨砂通透度 0–100：t=0 完全不透，t=1 100% 全透明无磨砂。
  // 线性写入 CSS 变量，所有玻璃表面共用同一套连续公式。
  const glassLevel = normalizeGlassLevel(settings.glassLevel);
  const t = glassLevel / 100;
  root.setProperty("--glass-chrome", `${Math.round(96 * (1 - t))}%`);
  root.setProperty("--glass-float", `${Math.round(98 - 86 * t)}%`);
  root.setProperty("--glass-pop", `${Math.round(98 - 30 * t)}%`);
  root.setProperty("--glass-blur-chrome", `${Math.round(32 * (1 - t))}px`);
  root.setProperty("--glass-blur-float", `${Math.round(34 * (1 - t))}px`);
  root.setProperty("--glass-blur-pop", `${Math.round(34 - 20 * t)}px`);
  root.setProperty(
    "--glass-saturate",
    glassLevel >= 100 ? "1" : (1 + 0.55 * (1 - t * t)).toFixed(2),
  );
  rootEl.dataset.glassClear = glassLevel >= 100 ? "1" : "0";

  // 画廊背景氛围浓度：0–100 → 0–1，CSS 用 calc() 连续驱动光晕/虚化/暗角。
  const intensity = normalizeGalleryBgIntensity(settings.galleryBgIntensity);
  root.setProperty("--bg-intensity", String(Number((intensity / 100).toFixed(3))));

  // 图片查看器独立背景（灯箱内部会用自己的内联变量覆盖，这里提供首帧 / 全局兜底）
  const lightboxIntensity = normalizeGalleryBgIntensity(
    settings.lightboxBgIntensity,
    DEFAULT_SETTINGS.lightboxBgIntensity,
  );
  root.setProperty(
    "--lb-bg-intensity",
    String(Number((lightboxIntensity / 100).toFixed(3))),
  );
  const lightboxOpacity = Number(settings.lightboxBgOpacity);
  const safeLightboxOpacity = Number.isFinite(lightboxOpacity)
    ? Math.round(clamp(lightboxOpacity, 0, 100))
    : DEFAULT_SETTINGS.lightboxBgOpacity;
  root.setProperty("--lb-bg-opacity", `${safeLightboxOpacity}%`);
  root.setProperty(
    "--lb-bg-opacity-num",
    String(Number((safeLightboxOpacity / 100).toFixed(3))),
  );
  rootEl.dataset.lbBg = settings.lightboxBgMode ?? "none";

  applyChromeTextVars(rootEl, settings);
  applyChromeBgAlpha(root, settings.chromeBgOpacity);

  // 界面动画速度：0 关闭（data-anim="off"），>0 显式开启（data-anim="on"），确保设置页优先于系统降动效开关
  const animScale = animationDurationScale(settings.animationSpeed);
  root.setProperty("--anim-scale", String(animScale));
  rootEl.dataset.anim = animScale <= 0 ? "off" : "on";

  setActiveLanguage(settings.language ?? "auto");
}

type Rgb = [number, number, number];

const CHROME_TEXT_RGB: Record<
  Exclude<ChromeTextColorMode, "auto" | "adaptive" | "custom">,
  Rgb
> = {
  dark: [31, 41, 55],
  black: [0, 0, 0],
  light: [229, 231, 235],
  white: [255, 255, 255],
};

/**
 * 当前激活标签页氛围图的平均 sRGB。
 * App 在氛围图加载完成（含缓存命中）后写入，供「动态对比」按真实 Alpha 合成选色。
 */
let adaptiveAmbientRgb: RgbTriple | null = null;

function prefersDarkTheme(rootEl: HTMLElement): boolean {
  const attr = rootEl.getAttribute("data-theme");
  if (attr === "dark") return true;
  if (attr === "light") return false;
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

/**
 * 写入当前氛围图平均 sRGB，并在提供 settings 时立即重算「动态对比」顶 / 底栏字色。
 * App 在切换标签页、主题或设置变化时调用。
 */
export function setAdaptiveAmbientRgb(
  rgb: RgbTriple | null | undefined,
  settings?: AppSettings,
): void {
  adaptiveAmbientRgb =
    rgb && rgb.length === 3 && rgb.every((channel) => Number.isFinite(channel))
      ? ([
          clamp(Math.round(rgb[0]), 0, 255),
          clamp(Math.round(rgb[1]), 0, 255),
          clamp(Math.round(rgb[2]), 0, 255),
        ] as const)
      : null;
  if (settings && typeof document !== "undefined") {
    applyChromeTextVars(document.documentElement, settings);
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function parseHexColor(value: string): Rgb | null {
  const match = /^#([0-9a-fA-F]{6})$/.exec(value.trim());
  if (!match) return null;
  const num = Number.parseInt(match[1], 16);
  return [(num >> 16) & 0xff, (num >> 8) & 0xff, num & 0xff];
}

/** 从 `rgb(17, 24, 39)` / `rgba(...)` 解析当前主题文字色，供「默认 + 降低透明度」使用 */
function parseComputedColor(value: string): Rgb | null {
  const match = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(value);
  if (!match) return null;
  return [
    clamp(Math.round(Number(match[1])), 0, 255),
    clamp(Math.round(Number(match[2])), 0, 255),
    clamp(Math.round(Number(match[3])), 0, 255),
  ];
}

function rgba([r, g, b]: Rgb, opacity: number): string {
  return `rgba(${r}, ${g}, ${b}, ${Number(opacity.toFixed(3))})`;
}

function resolveChromeTextRgb(
  rootEl: HTMLElement,
  settings: AppSettings,
  mode: ChromeTextColorMode,
  customColor: string,
): Rgb | null {
  if (mode === "auto") {
    // 只有降低透明度时才需要把当前主题色转成 rgba；100% 时完全移除覆盖变量
    const computed = parseComputedColor(getComputedStyle(rootEl).color);
    return computed;
  }
  if (mode === "adaptive") {
    const isDark = prefersDarkTheme(rootEl);
    const themeBase = isDark ? THEME_BASE_RGB_DARK : THEME_BASE_RGB_LIGHT;
    const bgAlpha = resolveChromeBgAlpha(
      settings.glassLevel,
      settings.chromeBgOpacity,
    );
    const glassClear = normalizeGlassLevel(settings.glassLevel) >= 100;
    const bgIntensity =
      normalizeGalleryBgIntensity(settings.galleryBgIntensity) / 100;

    // 计算顶/底栏背后「氛围图实际透出的权重」：
    // - 100% 全透明无磨砂时 .app-chrome-ambient 已关闭，背后露出的是画廊背景层；
    //   其中纯净模式 0% 透图，光晕/暗角最多叠加 ~25% 柔和色光，虚化模式被 --bg-blur-cover 遮罩柔化；
    // - 非 100% 磨砂时 .app-chrome-ambient 以 0.72 不透明度位于顶栏磨砂之下。
    let ambientWeight = 0;
    if (adaptiveAmbientRgb) {
      if (glassClear) {
        const bgMode = settings.galleryBgMode ?? "none";
        if (bgMode === "blur") {
          ambientWeight = (1 - bgAlpha) * bgIntensity * (isDark ? 0.5 : 0.45);
        } else if (bgMode === "glow" || bgMode === "vignette") {
          ambientWeight = (1 - bgAlpha) * bgIntensity * 0.24;
        } else {
          ambientWeight = 0;
        }
      } else {
        ambientWeight = (1 - bgAlpha) * 0.72;
      }
    }
    const effectiveBgAlpha = Math.min(1, Math.max(0, 1 - ambientWeight));
    const ink = chooseAdaptiveChromeInk(
      adaptiveAmbientRgb,
      themeBase,
      effectiveBgAlpha,
    );
    const rgb = ink === "dark" ? CHROME_INK_RGB_DARK : CHROME_INK_RGB_LIGHT;
    return [rgb[0], rgb[1], rgb[2]];
  }
  if (mode === "custom") {
    return parseHexColor(customColor) ?? parseHexColor(DEFAULT_SETTINGS.chromeCustomTextColor);
  }
  return CHROME_TEXT_RGB[mode];
}

/**
 * 顶栏 / 底栏文字色与透明度。
 * - auto 且 100%：移除所有覆盖变量，保持当前主题原样。
 * - auto 且 <100%：读取当前主题文字色并降透明度。
 * - adaptive：按氛围图平均色与真实 Alpha 合成的 WCAG 对比度自动选深黑 / 亮白，并照常应用不透明度。
 * - 显式色板 / 自定义：生成 primary / secondary / muted 三档 rgba。
 */
function applyChromeTextVars(
  rootEl: HTMLElement,
  settings: AppSettings,
): void {
  const root = rootEl.style;
  const mode = settings.chromeTextColorMode ?? "auto";
  const opacity = clamp(settings.chromeTextOpacity ?? 100, 50, 100) / 100;
  const percents = [
    "--chrome-fg",
    "--chrome-fg-secondary",
    "--chrome-fg-muted",
    "--chrome-fg-solid",
    "--chrome-fg-secondary-solid",
    "--chrome-fg-muted-solid",
  ];

  // 供 lightbox / 视频播放器判断是否需要套用自定义顶 / 底栏字色（auto 保持原生白字）
  rootEl.dataset.chromeText = mode;

  if (mode === "auto" && opacity >= 1) {
    percents.forEach((name) => root.removeProperty(name));
    root.removeProperty("--chrome-text-opacity");
    return;
  }

  const rgb = resolveChromeTextRgb(
    rootEl,
    settings,
    mode,
    settings.chromeCustomTextColor ?? DEFAULT_SETTINGS.chromeCustomTextColor,
  );
  if (!rgb) {
    percents.forEach((name) => root.removeProperty(name));
    root.removeProperty("--chrome-text-opacity");
    return;
  }

  root.setProperty("--chrome-fg", rgba(rgb, opacity));
  root.setProperty("--chrome-fg-secondary", rgba(rgb, opacity * 0.78));
  root.setProperty("--chrome-fg-muted", rgba(rgb, opacity * 0.58));
  // 不烘焙透明度的实色版本，供 lightbox / 视频播放器配合 --chrome-text-opacity 使用
  root.setProperty("--chrome-fg-solid", `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`);
  root.setProperty(
    "--chrome-fg-secondary-solid",
    `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`,
  );
  root.setProperty(
    "--chrome-fg-muted-solid",
    `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`,
  );
  root.setProperty("--chrome-text-opacity", String(Number(opacity.toFixed(2))));
}

/** 顶栏 / 底栏背景不透明度：null = 跟随磨砂通透度换算（移除覆盖变量） */
function applyChromeBgAlpha(root: CSSStyleDeclaration, value: number | null): void {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    root.removeProperty("--chrome-bg-alpha");
    return;
  }
  const percent = Math.round(clamp(value, 0, 100));
  root.setProperty("--chrome-bg-alpha", `${percent}%`);
}

/**
 * 主题属性：auto 交给系统 `prefers-color-scheme`（移除 data-theme），
 * light / dark 显式写入，和 index.html 的首帧引导脚本保持同一口径。
 */
export function applyThemeAttr(theme: ThemePreference): void {
  if (theme === "auto") {
    document.documentElement.removeAttribute("data-theme");
  } else {
    document.documentElement.setAttribute("data-theme", theme);
  }
}
