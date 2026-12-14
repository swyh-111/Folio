/*
 * Folio 首帧主题引导脚本（FOUC 防护）
 *
 * 该文件由 index.html 在 <head> 中同步加载，必须保持为「无依赖的纯静态脚本」：
 *  - 不通过内联 <script> 执行，因此兼容严格 `script-src 'self'` 的 CSP；
 *  - 不使用 import / export，避免模块脚本的延迟执行导致首帧白闪；
 *  - 所有 localStorage / JSON 访问都包在 try/catch 中，隐私模式或被禁用时静默降级。
 *
 * 这里只做「首帧预置」：React 挂载后仍由 useExplorerStore 负责后续主题与视觉变量的同步。
 */
(function () {
  "use strict";

  var root = document.documentElement;
  if (!root) return;

  function readStorage(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (err) {
      return null;
    }
  }

  function toNumber(value) {
    if (typeof value !== "number" && typeof value !== "string") return null;
    var num = typeof value === "number" ? value : parseFloat(value);
    return isFinite(num) ? num : null;
  }

  // 1) 主题：light / dark 立即落到 <html data-theme>，auto 则交还媒体查询
  try {
    var theme = readStorage("folio.theme");
    if (theme === "light" || theme === "dark") {
      root.setAttribute("data-theme", theme);
    } else if (theme === "auto") {
      root.removeAttribute("data-theme");
    }
  } catch (err) {
    /* 忽略：保持 HTML 默认主题 */
  }

  // 2) 外观设置：磨砂档位与尺寸变量在样式表加载前预置，避免首帧跳变
  try {
    var settings = null;
    var rawSettings = readStorage("folio.settings");
    if (rawSettings) {
      try {
        settings = JSON.parse(rawSettings);
      } catch (parseErr) {
        settings = null;
      }
    }
    if (!settings || typeof settings !== "object") return;

    var style = root.style;
    if (!style || typeof style.setProperty !== "function") return;

    // 磨砂通透度 0–100（兼容旧版 5 档字符串）：t=0 不透，t=1 全透。
    // 与 storage.ts 的 applySettingsCssVars 保持同一套线性公式，不再写 data-glass。
    var LEGACY_GLASS_LEVELS = {
      solid: 15,
      subtle: 15,
      clear: 35,
      standard: 50,
      airy: 75,
      crystal: 95,
      vivid: 95,
    };
    var rawGlass = settings.glassLevel;
    if (typeof rawGlass === "string" && LEGACY_GLASS_LEVELS[rawGlass] !== undefined) {
      rawGlass = LEGACY_GLASS_LEVELS[rawGlass];
    }
    var glass = toNumber(rawGlass);
    if (glass === null) glass = 50;
    glass = Math.min(100, Math.max(0, Math.round(glass)));
    var gt = glass / 100;
    style.setProperty("--glass-chrome", Math.round(96 * (1 - gt)) + "%");
    style.setProperty("--glass-float", Math.round(98 - 86 * gt) + "%");
    style.setProperty("--glass-pop", Math.round(98 - 30 * gt) + "%");
    style.setProperty("--glass-blur-chrome", Math.round(32 * (1 - gt)) + "px");
    style.setProperty("--glass-blur-float", Math.round(34 * (1 - gt)) + "px");
    style.setProperty("--glass-blur-pop", Math.round(34 - 20 * gt) + "px");
    style.setProperty(
      "--glass-saturate",
      glass >= 100 ? "1" : (1 + 0.55 * (1 - gt * gt)).toFixed(2),
    );
    root.setAttribute("data-glass-clear", glass >= 100 ? "1" : "0");

    // 画廊背景氛围浓度 0–100（兼容旧版 5 档字符串），样式表加载前写入 CSS 变量
    var LEGACY_BG_INTENSITY = {
      subtle: 15,
      soft: 35,
      standard: 55,
      rich: 78,
      vivid: 95,
    };
    var rawIntensity = settings.galleryBgIntensity;
    if (typeof rawIntensity === "string" && LEGACY_BG_INTENSITY[rawIntensity] !== undefined) {
      rawIntensity = LEGACY_BG_INTENSITY[rawIntensity];
    }
    var bgIntensity = toNumber(rawIntensity);
    if (bgIntensity === null) bgIntensity = 55;
    bgIntensity = Math.min(100, Math.max(0, Math.round(bgIntensity)));
    style.setProperty("--bg-intensity", String(bgIntensity / 100));

    // 图片查看器独立背景：首帧写入全局兜底变量（灯箱内部会用自己的内联值覆盖）
    var LB_BG_MODES = { none: 1, glow: 1, blur: 1, vignette: 1 };
    var lbBgMode =
      typeof settings.lightboxBgMode === "string" &&
      LB_BG_MODES[settings.lightboxBgMode]
        ? settings.lightboxBgMode
        : "none";
    root.setAttribute("data-lb-bg", lbBgMode);
    var lbBgIntensity = toNumber(settings.lightboxBgIntensity);
    if (lbBgIntensity === null) lbBgIntensity = 55;
    lbBgIntensity = Math.min(100, Math.max(0, Math.round(lbBgIntensity)));
    style.setProperty("--lb-bg-intensity", String(lbBgIntensity / 100));
    var lbBgOpacity = toNumber(settings.lightboxBgOpacity);
    if (lbBgOpacity === null) lbBgOpacity = 96;
    lbBgOpacity = Math.min(100, Math.max(0, Math.round(lbBgOpacity)));
    style.setProperty("--lb-bg-opacity", lbBgOpacity + "%");
    style.setProperty("--lb-bg-opacity-num", String(lbBgOpacity / 100));

    // 顶栏 / 底栏文字色与透明度（与 storage.ts 的 applySettingsCssVars 保持同一口径）
    var chromeOpacity = toNumber(settings.chromeTextOpacity);
    if (chromeOpacity === null) chromeOpacity = 100;
    chromeOpacity = Math.min(100, Math.max(50, chromeOpacity)) / 100;
    var chromeMode =
      typeof settings.chromeTextColorMode === "string"
        ? settings.chromeTextColorMode
        : "auto";
    root.setAttribute("data-chrome-text", chromeMode);

    function parseHex(value) {
      if (typeof value !== "string") return null;
      var matched = /^#([0-9a-fA-F]{6})$/.exec(value.replace(/^\s+|\s+$/g, ""));
      if (!matched) return null;
      var num = parseInt(matched[1], 16);
      return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
    }

    var chromeRgb = null;
    if (chromeMode === "adaptive") {
      // 首帧还没有氛围图亮度：先按当前主题取安全对比色，React 加载缩略图后再精确切换
      var themeAttr = root.getAttribute("data-theme");
      var darkFirst =
        themeAttr === "dark" ||
        (themeAttr !== "light" &&
          typeof window.matchMedia === "function" &&
          window.matchMedia("(prefers-color-scheme: dark)").matches);
      chromeRgb = darkFirst ? [248, 250, 252] : [15, 23, 42];
    } else if (chromeMode === "dark") chromeRgb = [31, 41, 55];
    else if (chromeMode === "black") chromeRgb = [0, 0, 0];
    else if (chromeMode === "light") chromeRgb = [229, 231, 235];
    else if (chromeMode === "white") chromeRgb = [255, 255, 255];
    else if (chromeMode === "custom") {
      chromeRgb = parseHex(settings.chromeCustomTextColor);
    }

    if (chromeRgb) {
      var chromeSolid =
        "rgb(" + chromeRgb[0] + ", " + chromeRgb[1] + ", " + chromeRgb[2] + ")";
      style.setProperty("--chrome-fg-solid", chromeSolid);
      style.setProperty("--chrome-fg-secondary-solid", chromeSolid);
      style.setProperty("--chrome-fg-muted-solid", chromeSolid);
      style.setProperty(
        "--chrome-fg",
        "rgba(" + chromeRgb[0] + ", " + chromeRgb[1] + ", " + chromeRgb[2] + ", " + chromeOpacity + ")",
      );
      style.setProperty(
        "--chrome-fg-secondary",
        "rgba(" + chromeRgb[0] + ", " + chromeRgb[1] + ", " + chromeRgb[2] + ", " + chromeOpacity * 0.78 + ")",
      );
      style.setProperty(
        "--chrome-fg-muted",
        "rgba(" + chromeRgb[0] + ", " + chromeRgb[1] + ", " + chromeRgb[2] + ", " + chromeOpacity * 0.58 + ")",
      );
    }
    if (chromeOpacity < 1) {
      style.setProperty("--chrome-text-opacity", String(chromeOpacity));
    }

    // 顶栏 / 底栏背景不透明度：null / 非法值 = 跟随 5 档磨砂预设
    if (typeof settings.chromeBgOpacity === "number" && isFinite(settings.chromeBgOpacity)) {
      var chromeBgAlpha = Math.min(100, Math.max(0, Math.round(settings.chromeBgOpacity)));
      style.setProperty("--chrome-bg-alpha", chromeBgAlpha + "%");
    }

    var uiScale = toNumber(settings.uiScale);
    if (uiScale !== null && uiScale > 0) {
      style.setProperty("--ui-scale", String(uiScale / 100));
    }

    var tileRadius = toNumber(settings.tileRadius);
    if (tileRadius !== null && tileRadius >= 0) {
      style.setProperty("--tile-radius", tileRadius + "px");
    }

    var homeCardScale = toNumber(settings.homeCardScale);
    if (homeCardScale !== null && homeCardScale > 0) {
      style.setProperty("--home-card-scale", String(homeCardScale / 100));
    }

    var folderRowHeight = toNumber(settings.folderRowHeight);
    if (folderRowHeight !== null && folderRowHeight > 0) {
      style.setProperty("--folder-row-height", folderRowHeight + "px");
    }

    var folderCardWidth = toNumber(settings.folderCardWidth);
    if (folderCardWidth !== null && folderCardWidth > 0) {
      style.setProperty(
        "--folder-card-collage-h",
        Math.round(folderCardWidth * 0.78) + "px",
      );
    }

    var folderCardGap = toNumber(settings.folderCardGap);
    if (folderCardGap !== null && folderCardGap >= 0) {
      style.setProperty("--folder-card-gap", folderCardGap + "px");
    }

    // 动画速度 0–200：与 storage.ts / types/fs.ts 的 animationDurationScale 保持同一口径
    var animSpeed = toNumber(settings.animationSpeed);
    if (animSpeed === null) animSpeed = 100;
    animSpeed = Math.min(200, Math.max(0, Math.round(animSpeed)));
    var animScale =
      animSpeed <= 0
        ? 0
        : animSpeed <= 100
          ? Number((2.2 - 1.2 * (animSpeed / 100)).toFixed(3))
          : Number((1.0 - 0.55 * ((animSpeed - 100) / 100)).toFixed(3));
    style.setProperty("--anim-scale", String(animScale));
    root.setAttribute("data-anim", animScale <= 0 ? "off" : "on");
  } catch (err) {
    /* 忽略：任何异常都不能阻断页面渲染 */
  }
})();
