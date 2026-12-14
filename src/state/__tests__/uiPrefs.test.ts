import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SLIDESHOW_PREFS,
  DEFAULT_SIDEBAR_SECTION_PREFS,
  UI_PREF_KEYS,
  loadSidebarSectionPrefs,
  loadHomeGroupByTag,
  loadLightboxFilmPinned,
  loadLightboxTopPinned,
  loadOnboardingDismissed,
  loadSlideshowPrefs,
  loadVideoMuted,
  loadVideoRate,
  loadVideoVolume,
  resetAllUiPrefs,
  resetOnboardingDismissed,
  saveHomeGroupByTag,
  saveLightboxFilmPinned,
  saveLightboxTopPinned,
  saveOnboardingDismissed,
  saveSlideshowPrefs,
  saveSidebarSectionPrefs,
  saveVideoMuted,
  saveVideoRate,
  saveVideoVolume,
} from "../uiPrefs";

/** 极简内存版 localStorage，测试环境（node）没有原生实现。 */
class MemoryStorage {
  private data = new Map<string, string>();

  get length(): number {
    return this.data.size;
  }

  clear(): void {
    this.data.clear();
  }

  getItem(key: string): string | null {
    return this.data.has(key) ? (this.data.get(key) as string) : null;
  }

  key(index: number): string | null {
    return Array.from(this.data.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.data.delete(key);
  }

  setItem(key: string, value: string): void {
    this.data.set(key, String(value));
  }
}

let storage: MemoryStorage;

beforeEach(() => {
  storage = new MemoryStorage();
  vi.stubGlobal("localStorage", storage);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("UI_PREF_KEYS 保持历史键名", () => {
  it("键名与旧实现完全一致", () => {
    expect(UI_PREF_KEYS).toEqual({
      onboardingDismissed: "folio.onboardingDismissed",
      homeGroupByTag: "folio.homeGroupDrives",
      slideshow: "folio.slideshow",
      videoVolume: "folio.videoVolume",
      videoMuted: "folio.videoMuted",
      videoRate: "folio.videoRate",
      lightboxTopPinned: "folio.lbTopPinned",
      lightboxFilmPinned: "folio.lbFilmPinned",
      sidebarCollapsed: "folio.sidebarSections",
    });
  });
});

describe("空存储时的默认值", () => {
  it("所有 getter 返回默认值", () => {
    expect(loadOnboardingDismissed()).toBe(false);
    expect(loadHomeGroupByTag()).toBe(false);
    expect(loadSlideshowPrefs()).toEqual(DEFAULT_SLIDESHOW_PREFS);
    expect(loadVideoVolume()).toBe(0.8);
    expect(loadVideoMuted()).toBe(false);
    expect(loadVideoRate()).toBe(1);
    expect(loadLightboxTopPinned()).toBe(false);
    expect(loadLightboxFilmPinned()).toBe(false);
    expect(loadSidebarSectionPrefs()).toEqual(DEFAULT_SIDEBAR_SECTION_PREFS);
  });

  it("默认幻灯片同样是 5 秒 / 循环 / 不随机 / 显示进度", () => {
    expect(DEFAULT_SLIDESHOW_PREFS).toEqual({
      interval: 5,
      loop: true,
      random: false,
      progress: true,
    });
  });
});

describe("写入后读回的往返一致性", () => {
  it("onboarding 使用 \"1\"/\"0\"", () => {
    saveOnboardingDismissed(true);
    expect(storage.getItem("folio.onboardingDismissed")).toBe("1");
    expect(loadOnboardingDismissed()).toBe(true);

    saveOnboardingDismissed(false);
    expect(storage.getItem("folio.onboardingDismissed")).toBe("0");
    expect(loadOnboardingDismissed()).toBe(false);
  });

  it("首页分组使用 \"true\"/\"false\"", () => {
    saveHomeGroupByTag(false);
    expect(storage.getItem("folio.homeGroupDrives")).toBe("false");
    expect(loadHomeGroupByTag()).toBe(false);

    saveHomeGroupByTag(true);
    expect(storage.getItem("folio.homeGroupDrives")).toBe("true");
    expect(loadHomeGroupByTag()).toBe(true);
  });

  it("幻灯片序列化为 JSON", () => {
    const prefs = { interval: 3, loop: false, random: true, progress: false };
    saveSlideshowPrefs(prefs);
    expect(JSON.parse(storage.getItem("folio.slideshow") as string)).toEqual(prefs);
    expect(loadSlideshowPrefs()).toEqual(prefs);
  });

  it("侧栏分区折叠状态序列化为 JSON", () => {
    const prefs = { quick: true, drives: true, recent: false };
    saveSidebarSectionPrefs(prefs);
    expect(JSON.parse(storage.getItem("folio.sidebarSections") as string)).toEqual(prefs);
    expect(loadSidebarSectionPrefs()).toEqual(prefs);
  });

  it("音量为数字字符串", () => {
    saveVideoVolume(0.35);
    expect(storage.getItem("folio.videoVolume")).toBe("0.35");
    expect(loadVideoVolume()).toBe(0.35);
  });

  it("静音使用 \"1\"/\"0\"", () => {
    saveVideoMuted(true);
    expect(storage.getItem("folio.videoMuted")).toBe("1");
    expect(loadVideoMuted()).toBe(true);

    saveVideoMuted(false);
    expect(storage.getItem("folio.videoMuted")).toBe("0");
    expect(loadVideoMuted()).toBe(false);
  });

  it("倍速为数字字符串", () => {
    saveVideoRate(1.5);
    expect(storage.getItem("folio.videoRate")).toBe("1.5");
    expect(loadVideoRate()).toBe(1.5);
  });

  it("灯箱固定状态使用 \"1\"/\"0\"", () => {
    saveLightboxTopPinned(true);
    expect(storage.getItem("folio.lbTopPinned")).toBe("1");
    expect(loadLightboxTopPinned()).toBe(true);

    saveLightboxFilmPinned(true);
    expect(storage.getItem("folio.lbFilmPinned")).toBe("1");
    expect(loadLightboxFilmPinned()).toBe(true);

    saveLightboxFilmPinned(false);
    expect(storage.getItem("folio.lbFilmPinned")).toBe("0");
    expect(loadLightboxFilmPinned()).toBe(false);
  });
});

describe("损坏 / 越界数据的清理", () => {
  it("音量：非数字回退默认值，负数与超上限被夹紧", () => {
    storage.setItem("folio.videoVolume", "abc");
    expect(loadVideoVolume()).toBe(0.8);

    storage.setItem("folio.videoVolume", "-0.4");
    expect(loadVideoVolume()).toBe(0);

    storage.setItem("folio.videoVolume", "2");
    expect(loadVideoVolume()).toBe(1);

    storage.setItem("folio.videoVolume", "NaN");
    expect(loadVideoVolume()).toBe(0.8);
  });

  it("倍速：非数字回退 1，越界夹到 0.25~4", () => {
    storage.setItem("folio.videoRate", "");
    expect(loadVideoRate()).toBe(1);

    storage.setItem("folio.videoRate", "not-a-number");
    expect(loadVideoRate()).toBe(1);

    storage.setItem("folio.videoRate", "0.01");
    expect(loadVideoRate()).toBe(0.25);

    storage.setItem("folio.videoRate", "8");
    expect(loadVideoRate()).toBe(4);

    storage.setItem("folio.videoRate", "0");
    expect(loadVideoRate()).toBe(0.25);
  });

  it("幻灯片：无效 JSON 回退默认值", () => {
    storage.setItem("folio.slideshow", "{broken");
    expect(loadSlideshowPrefs()).toEqual(DEFAULT_SLIDESHOW_PREFS);
  });

  it("幻灯片：非对象 JSON 回退默认值", () => {
    storage.setItem("folio.slideshow", "null");
    expect(loadSlideshowPrefs()).toEqual(DEFAULT_SLIDESHOW_PREFS);

    storage.setItem("folio.slideshow", "42");
    expect(loadSlideshowPrefs()).toEqual(DEFAULT_SLIDESHOW_PREFS);
  });

  it("幻灯片：interval 越界被夹到 1~9，非法值回退 5", () => {
    storage.setItem("folio.slideshow", JSON.stringify({ interval: 100 }));
    expect(loadSlideshowPrefs().interval).toBe(9);

    storage.setItem("folio.slideshow", JSON.stringify({ interval: -3 }));
    expect(loadSlideshowPrefs().interval).toBe(5);

    storage.setItem("folio.slideshow", JSON.stringify({ interval: 0 }));
    expect(loadSlideshowPrefs().interval).toBe(5);

    storage.setItem("folio.slideshow", JSON.stringify({ interval: "abc" }));
    expect(loadSlideshowPrefs().interval).toBe(5);

    storage.setItem("folio.slideshow", JSON.stringify({ interval: 2.5 }));
    expect(loadSlideshowPrefs().interval).toBe(2.5);
  });

  it("幻灯片：省略的布尔字段保持默认（loop/progress 默认 true）", () => {
    storage.setItem("folio.slideshow", JSON.stringify({ interval: 4 }));
    expect(loadSlideshowPrefs()).toEqual({
      interval: 4,
      loop: true,
      random: false,
      progress: true,
    });
  });

  it("幻灯片写入时也会纠正越界 interval", () => {
    saveSlideshowPrefs({ interval: 99, loop: true, random: false, progress: true });
    expect(loadSlideshowPrefs().interval).toBe(9);
  });

  it("boolean 标记只认 \"1\"", () => {
    storage.setItem("folio.videoMuted", "true");
    expect(loadVideoMuted()).toBe(false);

    storage.setItem("folio.lbTopPinned", "yes");
    expect(loadLightboxTopPinned()).toBe(false);

    storage.setItem("folio.onboardingDismissed", "1");
    expect(loadOnboardingDismissed()).toBe(true);
  });

  it("侧栏分区：非法 JSON 回退默认值", () => {
    storage.setItem("folio.sidebarSections", "{oops");
    expect(loadSidebarSectionPrefs()).toEqual(DEFAULT_SIDEBAR_SECTION_PREFS);
  });

  it("侧栏分区：非对象或数组回退默认值", () => {
    storage.setItem("folio.sidebarSections", "null");
    expect(loadSidebarSectionPrefs()).toEqual(DEFAULT_SIDEBAR_SECTION_PREFS);

    storage.setItem("folio.sidebarSections", "[true,true,false]");
    expect(loadSidebarSectionPrefs()).toEqual(DEFAULT_SIDEBAR_SECTION_PREFS);
  });

  it("侧栏分区：缺失或非布尔字段逐项回退默认值", () => {
    storage.setItem("folio.sidebarSections", JSON.stringify({}));
    expect(loadSidebarSectionPrefs()).toEqual(DEFAULT_SIDEBAR_SECTION_PREFS);

    storage.setItem(
      "folio.sidebarSections",
      JSON.stringify({ quick: true, drives: "yes", recent: 0 }),
    );
    expect(loadSidebarSectionPrefs()).toEqual({
      quick: true,
      drives: false,
      recent: true,
    });
  });

  it("侧栏分区：写入时非布尔值被规范为布尔", () => {
    saveSidebarSectionPrefs({ quick: 1 as unknown as boolean, drives: false, recent: 0 as unknown as boolean });
    expect(JSON.parse(storage.getItem("folio.sidebarSections") as string)).toEqual({
      quick: true,
      drives: false,
      recent: false,
    });
  });

  it("首页分组只有显式 \"true\" 才开启（默认平铺）", () => {
    storage.setItem("folio.homeGroupDrives", "garbage");
    expect(loadHomeGroupByTag()).toBe(false);
    storage.setItem("folio.homeGroupDrives", "true");
    expect(loadHomeGroupByTag()).toBe(true);
  });
});

describe("重置", () => {
  it("resetOnboardingDismissed 只删除 onboarding 键", () => {
    saveOnboardingDismissed(true);
    saveHomeGroupByTag(false);

    resetOnboardingDismissed();

    expect(storage.getItem("folio.onboardingDismissed")).toBeNull();
    expect(storage.getItem("folio.homeGroupDrives")).toBe("false");
    expect(loadOnboardingDismissed()).toBe(false);
  });

  it("resetAllUiPrefs 清空全部 UI 偏好键", () => {
    saveOnboardingDismissed(true);
    saveHomeGroupByTag(false);
    saveSlideshowPrefs({ interval: 2, loop: false, random: true, progress: false });
    saveVideoVolume(0.2);
    saveVideoMuted(true);
    saveVideoRate(2);
    saveLightboxTopPinned(true);
    saveLightboxFilmPinned(true);
    saveSidebarSectionPrefs({ quick: true, drives: true, recent: false });

    resetAllUiPrefs();

    for (const key of Object.values(UI_PREF_KEYS)) {
      expect(storage.getItem(key)).toBeNull();
    }
    expect(storage.length).toBe(0);
    expect(loadOnboardingDismissed()).toBe(false);
    expect(loadHomeGroupByTag()).toBe(false);
    expect(loadSlideshowPrefs()).toEqual(DEFAULT_SLIDESHOW_PREFS);
    expect(loadVideoVolume()).toBe(0.8);
    expect(loadVideoMuted()).toBe(false);
    expect(loadVideoRate()).toBe(1);
    expect(loadLightboxTopPinned()).toBe(false);
    expect(loadLightboxFilmPinned()).toBe(false);
    expect(loadSidebarSectionPrefs()).toEqual(DEFAULT_SIDEBAR_SECTION_PREFS);
  });
});

describe("存储不可用时静默降级", () => {
  it("getItem 抛错时返回默认值", () => {
    const throwing = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    };
    vi.stubGlobal("localStorage", throwing);

    expect(loadOnboardingDismissed()).toBe(false);
    expect(loadHomeGroupByTag()).toBe(false);
    expect(loadSlideshowPrefs()).toEqual(DEFAULT_SLIDESHOW_PREFS);
    expect(loadVideoVolume()).toBe(0.8);
    expect(loadVideoRate()).toBe(1);
    expect(loadSidebarSectionPrefs()).toEqual(DEFAULT_SIDEBAR_SECTION_PREFS);
    expect(() => saveVideoVolume(0.5)).not.toThrow();
    expect(() => resetAllUiPrefs()).not.toThrow();
  });
});
