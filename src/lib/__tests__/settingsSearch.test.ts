import { describe, expect, it } from "vitest";
import { t, setActiveLanguage } from "../i18n";
import { searchSettingsItems } from "../settingsSearch";

describe("settingsSearch", () => {
  it("returns empty results for blank query", () => {
    setActiveLanguage("zh-CN");
    expect(searchSettingsItems("", t)).toEqual([]);
    expect(searchSettingsItems("   ", t)).toEqual([]);
  });

  it("finds relevant settings by Chinese labels and synonyms", () => {
    setActiveLanguage("zh-CN");
    const coverHits = searchSettingsItems("封面", t);
    expect(coverHits.length).toBeGreaterThanOrEqual(4);
    expect(coverHits.some((m) => m.entry.tab === "folders")).toBe(true);

    const mpvHits = searchSettingsItems("rtx hdr", t);
    expect(mpvHits[0]?.entry.id).toBe("behavior-mpv");

    const updateHits = searchSettingsItems("更新", t);
    expect(updateHits.some((m) => m.entry.tab === "about")).toBe(true);

    const wheelHits = searchSettingsItems("滚轮", t);
    expect(wheelHits.some((m) => m.entry.tab === "mouse")).toBe(true);
  });

  it("finds relevant settings in English locale too", () => {
    setActiveLanguage("en");
    const themeHits = searchSettingsItems("theme", t);
    expect(themeHits[0]?.entry.tab).toBe("appearance");

    const cacheHits = searchSettingsItems("lru cache", t);
    expect(cacheHits.some((m) => m.entry.tab === "cache")).toBe(true);
    setActiveLanguage("zh-CN");
  });
});
