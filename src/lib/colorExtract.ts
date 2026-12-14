const tintCache = new Map<string, string | null>();
const averageRgbCache = new Map<string, [number, number, number] | null>();
const MAX_CACHE_ENTRIES = 120;
const AVERAGE_RGB_CACHE_LIMIT = 160;

export type RgbTriple = readonly [number, number, number];

/** 顶栏 / 底栏主题底色：浅色 = #eceef2，暗色 = #0b0d12 */
export const THEME_BASE_RGB_LIGHT: RgbTriple = [236, 238, 242];
export const THEME_BASE_RGB_DARK: RgbTriple = [11, 13, 18];

/** 动态对比的深黑字 #0f172a / 亮白字 #f8fafc */
export const CHROME_INK_RGB_DARK: RgbTriple = [15, 23, 42];
export const CHROME_INK_RGB_LIGHT: RgbTriple = [248, 250, 252];

let offscreenCanvas: HTMLCanvasElement | null = null;
let offscreenCtx: CanvasRenderingContext2D | null = null;

function getOffscreenContext(): CanvasRenderingContext2D | null {
  if (typeof document === "undefined") return null;
  if (!offscreenCanvas) {
    offscreenCanvas = document.createElement("canvas");
    offscreenCanvas.width = 16;
    offscreenCanvas.height = 16;
    offscreenCtx = offscreenCanvas.getContext("2d", {
      willReadFrequently: true,
    });
  }
  return offscreenCtx;
}

/**
 * 缩略图 URL 带 size/interp/gen 等参数；gen 每次目录刷新都会变，
 * 不能作为取色缓存键。这里统一拆出文件 path 并做 Windows 归一化。
 */
function normalizeTintCacheKey(img: HTMLImageElement): string | null {
  const raw = img.currentSrc || img.src;
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const path = url.searchParams.get("path");
    const normalized = path
      ? path
      : decodeURIComponent(url.pathname).replace(/^\/+/, "");
    const key = normalized.replace(/\//g, "\\").trim().toLowerCase();
    return key || null;
  } catch {
    return raw.replace(/[?&]gen=[^&]*/g, "").trim().toLowerCase() || null;
  }
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;

  if (max === min) return [0, 0, l];

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) {
    h = (gn - bn) / d + (gn < bn ? 6 : 0);
  } else if (max === gn) {
    h = (bn - rn) / d + 2;
  } else {
    h = (rn - gn) / d + 4;
  }
  return [h / 6, s, l];
}

function hueToRgb(p: number, q: number, t: number): number {
  let tn = t;
  if (tn < 0) tn += 1;
  if (tn > 1) tn -= 1;
  if (tn < 1 / 6) return p + (q - p) * 6 * tn;
  if (tn < 1 / 2) return q;
  if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6;
  return p;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hueToRgb(p, q, h + 1 / 3) * 255),
    Math.round(hueToRgb(p, q, h) * 255),
    Math.round(hueToRgb(p, q, h - 1 / 3) * 255),
  ];
}

/**
 * Extract a soft, harmonious dominant accent RGB string ("r, g, b") from an image,
 * or null if the image is monochrome/neutral or cannot be sampled.
 */
export function extractDominantTint(img: HTMLImageElement): string | null {
  const key = normalizeTintCacheKey(img);
  if (!key) return null;

  if (tintCache.has(key)) {
    return tintCache.get(key) ?? null;
  }

  const ctx = getOffscreenContext();
  if (!ctx) return null;

  let result: string | null = null;
  try {
    ctx.clearRect(0, 0, 16, 16);
    ctx.drawImage(img, 0, 0, 16, 16);
    const data = ctx.getImageData(0, 0, 16, 16).data;

    let wSum = 0;
    let rWeighted = 0;
    let gWeighted = 0;
    let bWeighted = 0;

    let countAll = 0;
    let rAll = 0;
    let gAll = 0;
    let bAll = 0;

    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 24) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];

      rAll += r;
      gAll += g;
      bAll += b;
      countAll += 1;

      const [, s, l] = rgbToHsl(r, g, b);
      if (l < 0.12 || l > 0.9 || s < 0.12) continue;

      const weight = s * (1 - Math.abs(l - 0.52) * 0.9);
      rWeighted += r * weight;
      gWeighted += g * weight;
      bWeighted += b * weight;
      wSum += weight;
    }

    if (countAll > 0) {
      const avgR = wSum > 0 ? rWeighted / wSum : rAll / countAll;
      const avgG = wSum > 0 ? gWeighted / wSum : gAll / countAll;
      const avgB = wSum > 0 ? bWeighted / wSum : bAll / countAll;

      const [h, s, l] = rgbToHsl(avgR, avgG, avgB);
      if (s >= 0.1) {
        const clampedS = Math.min(0.66, Math.max(0.42, s));
        const clampedL = Math.min(0.56, Math.max(0.46, l));
        const [outR, outG, outB] = hslToRgb(h, clampedS, clampedL);
        result = `${outR}, ${outG}, ${outB}`;
      }
    }
  } catch {
    result = null;
  }

  if (tintCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = tintCache.keys().next().value;
    if (oldestKey !== undefined) {
      tintCache.delete(oldestKey);
    }
  }
  tintCache.set(key, result);
  return result;
}

/** sRGB 通道线性化（WCAG 2.1 相对亮度计算的前置步骤） */
function srgbToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** WCAG 2.1 相对亮度 L（0..1） */
export function relativeLuminance(rgb: RgbTriple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

/** WCAG 2.1 对比度：(L1 + 0.05) / (L2 + 0.05) */
export function contrastRatio(a: number, b: number): number {
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

function clampChannel(value: number): number {
  return Math.min(255, Math.max(0, Math.round(value)));
}

/**
 * 采样整张图（尤其偏上中部）的平均 sRGB。
 * 16×16 离屏 Canvas + 中心/上中部加权，按归一化文件路径缓存。
 */
export function extractImageAverageRgb(
  img: HTMLImageElement,
): [number, number, number] | null {
  const key = normalizeTintCacheKey(img);
  if (!key) return null;
  if (averageRgbCache.has(key)) {
    return averageRgbCache.get(key) ?? null;
  }

  const ctx = getOffscreenContext();
  if (!ctx) return null;

  let result: [number, number, number] | null = null;
  try {
    ctx.clearRect(0, 0, 16, 16);
    ctx.drawImage(img, 0, 0, 16, 16);
    const data = ctx.getImageData(0, 0, 16, 16).data;

    let weightSum = 0;
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3];
      if (alpha < 24) continue;
      const pixel = i / 4;
      const x = pixel % 16;
      const y = Math.floor(pixel / 16);
      // 上中部是顶栏背景最常见的采样区域：中心横向 + 上半部加权。
      const horizontal = 1 - (Math.abs(x - 7.5) / 7.5) * 0.45;
      const vertical = y < 9 ? 1.25 : 0.8;
      const weight = (alpha / 255) * horizontal * vertical;
      rSum += data[i] * weight;
      gSum += data[i + 1] * weight;
      bSum += data[i + 2] * weight;
      weightSum += weight;
    }
    if (weightSum > 0) {
      result = [
        clampChannel(rSum / weightSum),
        clampChannel(gSum / weightSum),
        clampChannel(bSum / weightSum),
      ];
    }
  } catch {
    result = null;
  }

  if (averageRgbCache.size >= AVERAGE_RGB_CACHE_LIMIT) {
    const oldestKey = averageRgbCache.keys().next().value;
    if (oldestKey !== undefined) averageRgbCache.delete(oldestKey);
  }
  averageRgbCache.set(key, result);
  return result;
}

/**
 * W3C WCAG 2.1 真实 Alpha 合成对比度：
 * 1. eff = 主题底色 × bgAlpha + 氛围图 × (1 - bgAlpha)
 * 2. 用 sRGB gamma 展开后的相对亮度 L 比较深黑字 / 纯白字
 * 3. 对比度更高者胜出（相等时取深黑）
 */
export function chooseAdaptiveChromeInk(
  imgRgb: RgbTriple | null,
  themeBaseRgb: RgbTriple,
  bgAlpha: number,
): "dark" | "light" {
  const alpha = Number.isFinite(bgAlpha)
    ? Math.min(1, Math.max(0, bgAlpha))
    : 1;
  const image = imgRgb ?? themeBaseRgb;
  const effective: [number, number, number] = [
    clampChannel(themeBaseRgb[0] * alpha + image[0] * (1 - alpha)),
    clampChannel(themeBaseRgb[1] * alpha + image[1] * (1 - alpha)),
    clampChannel(themeBaseRgb[2] * alpha + image[2] * (1 - alpha)),
  ];
  const effectiveL = relativeLuminance(effective);
  const darkContrast = contrastRatio(
    effectiveL,
    relativeLuminance(CHROME_INK_RGB_DARK),
  );
  const lightContrast = contrastRatio(
    effectiveL,
    relativeLuminance(CHROME_INK_RGB_LIGHT),
  );
  return darkContrast >= lightContrast ? "dark" : "light";
}
