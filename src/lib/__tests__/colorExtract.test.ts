import { describe, expect, it } from "vitest";
import {
  CHROME_INK_RGB_DARK,
  CHROME_INK_RGB_LIGHT,
  THEME_BASE_RGB_DARK,
  THEME_BASE_RGB_LIGHT,
  chooseAdaptiveChromeInk,
  contrastRatio,
  extractImageAverageRgb,
  relativeLuminance,
} from "../colorExtract";
import { normalizeGalleryBgIntensity } from "../../types/fs";

describe("WCAG Alpha 合成动态对比", () => {
  it("粉红 / 暖红套图在浅色主题下使用深黑字", () => {
    expect(
      chooseAdaptiveChromeInk([235, 160, 175], THEME_BASE_RGB_LIGHT, 0.5),
    ).toBe("dark");
    expect(
      chooseAdaptiveChromeInk([200, 80, 60], THEME_BASE_RGB_LIGHT, 0.5),
    ).toBe("dark");
  });

  it("深黑苗疆暗夜图 + 100% 全透时使用亮白字", () => {
    expect(
      chooseAdaptiveChromeInk([8, 6, 10], THEME_BASE_RGB_LIGHT, 0),
    ).toBe("light");
  });

  it("纯白图在浅色主题下使用深黑字", () => {
    expect(
      chooseAdaptiveChromeInk([255, 255, 255], THEME_BASE_RGB_LIGHT, 0.5),
    ).toBe("dark");
  });

  it("深色主题 + 高不透明度实底时使用亮白字", () => {
    expect(
      chooseAdaptiveChromeInk([220, 180, 160], THEME_BASE_RGB_DARK, 1),
    ).toBe("light");
  });

  it("没有氛围图时按主题底色兜底", () => {
    expect(chooseAdaptiveChromeInk(null, THEME_BASE_RGB_LIGHT, 0.5)).toBe("dark");
    expect(chooseAdaptiveChromeInk(null, THEME_BASE_RGB_DARK, 1)).toBe("light");
  });

  it("黑白字对比度计算遵循 WCAG 2.1 公式", () => {
    const whiteL = relativeLuminance([255, 255, 255]);
    const blackL = relativeLuminance([0, 0, 0]);
    expect(relativeLuminance(CHROME_INK_RGB_LIGHT)).toBeGreaterThan(0.94);
    expect(relativeLuminance(CHROME_INK_RGB_LIGHT)).toBeLessThan(0.97);
    expect(relativeLuminance(CHROME_INK_RGB_DARK)).toBeCloseTo(0.009, 3);
    expect(contrastRatio(whiteL, blackL)).toBeCloseTo(21, 5);
  });

  it("无图源时 extractImageAverageRgb 安全返回 null", () => {
    expect(
      extractImageAverageRgb({ currentSrc: "", src: "" } as HTMLImageElement),
    ).toBeNull();
  });
});

describe("画廊氛围浓度 0–100 迁移", () => {
  it("旧版 5 档字符串映射到连续档位", () => {
    expect(normalizeGalleryBgIntensity("subtle")).toBe(15);
    expect(normalizeGalleryBgIntensity("soft")).toBe(35);
    expect(normalizeGalleryBgIntensity("standard")).toBe(55);
    expect(normalizeGalleryBgIntensity("rich")).toBe(78);
    expect(normalizeGalleryBgIntensity("vivid")).toBe(95);
  });

  it("数字钳制到 0–100 并四舍五入", () => {
    expect(normalizeGalleryBgIntensity(0)).toBe(0);
    expect(normalizeGalleryBgIntensity(55.4)).toBe(55);
    expect(normalizeGalleryBgIntensity(999)).toBe(100);
    expect(normalizeGalleryBgIntensity(-8)).toBe(0);
  });

  it("非法值回退到默认 55", () => {
    expect(normalizeGalleryBgIntensity("extreme")).toBe(55);
    expect(normalizeGalleryBgIntensity(null)).toBe(55);
    expect(normalizeGalleryBgIntensity(undefined, 96)).toBe(96);
  });
});
