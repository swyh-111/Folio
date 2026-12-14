import { describe, expect, it } from "vitest";
import {
  __I18N_DICTS_FOR_TEST__,
  normalizeLanguagePreference,
  resolveLanguage,
  setActiveLanguage,
  t,
  type MessageKey,
} from "../i18n";

describe("i18n dictionary integrity & runtime switching", () => {
  it("keeps zh-CN and en keys and placeholder variables 100% in sync", () => {
    const { ZH_CN, EN } = __I18N_DICTS_FOR_TEST__;
    const zhKeys = Object.keys(ZH_CN).sort();
    const enKeys = Object.keys(EN).sort();
    expect(enKeys).toEqual(zhKeys);

    const extractVars = (str: string) =>
      Array.from(str.matchAll(/\{(\w+)\}/g))
        .map((m) => m[1])
        .sort();

    for (const key of zhKeys as MessageKey[]) {
      expect(ZH_CN[key].trim().length, `zh-CN empty: ${key}`).toBeGreaterThan(0);
      expect(EN[key].trim().length, `en empty: ${key}`).toBeGreaterThan(0);
      expect(extractVars(EN[key]), `placeholder mismatch: ${key}`).toEqual(
        extractVars(ZH_CN[key]),
      );
    }
  });

  it("formats placeholders and switches active language cleanly", () => {
    expect(normalizeLanguagePreference("en")).toBe("en");
    expect(normalizeLanguagePreference("zh-CN")).toBe("zh-CN");
    expect(normalizeLanguagePreference("invalid")).toBe("auto");

    expect(resolveLanguage("en")).toBe("en");
    expect(resolveLanguage("zh-CN")).toBe("zh-CN");

    setActiveLanguage("en");
    expect(t("home.drivesCount", { count: 4 })).toBe("4 devices & drives");

    setActiveLanguage("zh-CN");
    expect(t("home.drivesCount", { count: 4 })).toBe("4 个设备与驱动器");
  });
});
