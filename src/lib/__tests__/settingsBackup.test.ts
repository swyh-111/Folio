import { describe, expect, it } from "vitest";
import {
  exportSettingsSnapshot,
  parseSettingsSnapshot,
  type SettingsSnapshotInput,
} from "../settingsBackup";
import {
  animationDurationScale,
  DEFAULT_SETTINGS,
  normalizeAnimationSpeed,
  normalizeGlassLevel,
} from "../../types/fs";
import {
  defaultKeyBindings,
  defaultMouseBindings,
  type ViewerInputBackup,
} from "../viewerInput";

function makeInput(): SettingsSnapshotInput {
  return {
    theme: "dark",
    defaultViewMode: "justified",
    folderViewMode: "cards",
    thumbSize: 220,
    showFilenames: true,
    sortField: "modified",
    sortOrder: "desc",
    settings: {
      ...DEFAULT_SETTINGS,
      uiScale: 115,
      galleryGap: 6,
      mpvDllPath: "D:\\Tools\\libmpv-2.dll",
      mpvDebugLog: true,
      videoEngine: "webview",
      recursiveGroupMode: "flat",
    },
    pinnedFolders: ["D:\\Pics", "E:\\Sets"],
    adMarkers: [{ pattern: "广告.txt", contains: true, createdAt: 1700000000000 }],
  };
}

describe("settingsBackup 导出/导入", () => {
  it("正常导出再导入可完整往返", () => {
    const exported = exportSettingsSnapshot(makeInput());
    expect(exported.schemaVersion).toBe(1);
    expect(typeof exported.exportedAt).toBe("string");

    const parsed = parseSettingsSnapshot(JSON.stringify(exported));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.snapshot.theme).toBe("dark");
    expect(parsed.snapshot.defaultViewMode).toBe("justified");
    expect(parsed.snapshot.folderViewMode).toBe("cards");
    expect(parsed.snapshot.thumbSize).toBe(220);
    expect(parsed.snapshot.showFilenames).toBe(true);
    expect(parsed.snapshot.sortField).toBe("modified");
    expect(parsed.snapshot.sortOrder).toBe("desc");
    expect(parsed.snapshot.settings.uiScale).toBe(115);
    expect(parsed.snapshot.settings.mpvDllPath).toBe("D:\\Tools\\libmpv-2.dll");
    expect(parsed.snapshot.settings.mpvDebugLog).toBe(true);
    expect(parsed.snapshot.settings.videoEngine).toBe("webview");
    expect(parsed.snapshot.settings.recursiveGroupMode).toBe("flat");
    expect(parsed.snapshot.pinnedFolders).toEqual(["D:\\Pics", "E:\\Sets"]);
    expect(parsed.snapshot.adMarkers).toEqual([
      { pattern: "广告.txt", contains: true, createdAt: 1700000000000 },
    ]);
    expect(parsed.warnings).toEqual([]);
  });

  it("视频缩略图截取时间可往返，非法值回退自动", () => {
    const input = makeInput();
    input.settings.videoThumbTimeSec = 300;
    const exported = exportSettingsSnapshot(input);
    const parsed = parseSettingsSnapshot(JSON.stringify(exported));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.snapshot.settings.videoThumbTimeSec).toBe(300);

    const broken = JSON.parse(JSON.stringify(exported));
    broken.settings.videoThumbTimeSec = -5;
    const fallback = parseSettingsSnapshot(JSON.stringify(broken));
    expect(fallback.ok).toBe(true);
    if (!fallback.ok) return;
    expect(fallback.snapshot.settings.videoThumbTimeSec).toBe(-1);
  });

  it("视频结束行为可往返，非法值回退循环", () => {
    const input = makeInput();
    input.settings.videoSettings = {
      ...input.settings.videoSettings,
      endBehavior: "next",
    };
    const exported = exportSettingsSnapshot(input);
    const parsed = parseSettingsSnapshot(JSON.stringify(exported));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.snapshot.settings.videoSettings.endBehavior).toBe("next");

    const broken = JSON.parse(JSON.stringify(exported));
    broken.settings.videoSettings.endBehavior = "pause";
    const fallback = parseSettingsSnapshot(JSON.stringify(broken));
    expect(fallback.ok).toBe(true);
    if (!fallback.ok) return;
    expect(fallback.snapshot.settings.videoSettings.endBehavior).toBe("loop");

    broken.settings.videoSettings.endBehavior = "stop";
    const stopped = parseSettingsSnapshot(JSON.stringify(broken));
    expect(stopped.ok).toBe(true);
    if (!stopped.ok) return;
    expect(stopped.snapshot.settings.videoSettings.endBehavior).toBe("stop");
  });

  it("拒绝损坏的 JSON 并给出明确中文错误", () => {
    const parsed = parseSettingsSnapshot("{not valid json");
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.error).toContain("无法解析 JSON");
  });

  it("拒绝空内容、错误根节点与不支持的版本", () => {
    expect(parseSettingsSnapshot("   ").ok).toBe(false);
    expect(parseSettingsSnapshot("[]").ok).toBe(false);
    expect(parseSettingsSnapshot('{"schemaVersion": 2, "settings": {}}').ok).toBe(
      false,
    );
    const versionMessage = parseSettingsSnapshot(
      '{"schemaVersion": 2, "settings": {}}',
    );
    if (!versionMessage.ok) {
      expect(versionMessage.error).toContain("不支持的备份版本");
    }
  });

  it("过滤非法枚举与越界数值，回退到默认值", () => {
    const raw = JSON.stringify({
      schemaVersion: 1,
      theme: "neon",
      defaultViewMode: "mosaic",
      folderViewMode: "unknown",
      thumbSize: 9999,
      showFilenames: "yes",
      sortField: "bogus",
      sortOrder: "sideways",
      settings: {
        ...DEFAULT_SETTINGS,
        uiScale: 999,
        galleryGap: 7,
        thumbQuality: "ultra",
        folderRowHeight: 999,
        mpvDebugLog: "yes",
        videoEngine: "native",
        unknownField: "should be dropped",
        videoSettings: { ...DEFAULT_SETTINGS.videoSettings, seekStep: 7 },
        imageFilter: { ...DEFAULT_SETTINGS.imageFilter, gamma: 99 },
      },
    });

    const parsed = parseSettingsSnapshot(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const snapshot = parsed.snapshot;
    expect(snapshot.theme).toBe("light");
    expect(snapshot.defaultViewMode).toBe("square");
    expect(snapshot.folderViewMode).toBe("details");
    expect(snapshot.thumbSize).toBe(168);
    expect(snapshot.showFilenames).toBe(false);
    expect(snapshot.sortField).toBe("name");
    expect(snapshot.sortOrder).toBe("asc");
    expect(snapshot.settings.uiScale).toBe(DEFAULT_SETTINGS.uiScale);
    expect(snapshot.settings.galleryGap).toBe(DEFAULT_SETTINGS.galleryGap);
    expect(snapshot.settings.thumbQuality).toBe("standard");
    expect(snapshot.settings.folderRowHeight).toBe(DEFAULT_SETTINGS.folderRowHeight);
    expect(snapshot.settings.mpvDebugLog).toBe(false);
    expect(snapshot.settings.videoEngine).toBe("smart");
    expect(snapshot.settings.recursiveGroupMode).toBe("folder");
    expect(snapshot.settings.videoSettings.seekStep).toBe(
      DEFAULT_SETTINGS.videoSettings.seekStep,
    );
    expect(snapshot.settings.imageFilter.gamma).toBe(
      DEFAULT_SETTINGS.imageFilter.gamma,
    );
    expect("unknownField" in snapshot.settings).toBe(false);
    expect(parsed.warnings.length).toBeGreaterThan(0);
  });

  it("过滤非法固定文件夹与广告标记条目", () => {
    const parsed = parseSettingsSnapshot(
      JSON.stringify({
        schemaVersion: 1,
        settings: {},
        pinnedFolders: ["D:\\Pics", "D:\\Pics", 42, "  ", "E:\\Sets"],
        adMarkers: [
          { pattern: "AD.TXT", contains: true, createdAt: 1 },
          { pattern: "ad.txt", contains: false, createdAt: 2 },
          { pattern: 123 },
          "bad",
        ],
      }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.snapshot.pinnedFolders).toEqual(["D:\\Pics", "E:\\Sets"]);
    expect(parsed.snapshot.adMarkers).toEqual([
      { pattern: "ad.txt", contains: true, createdAt: 1 },
    ]);
  });
});

describe("视频引擎与递归筛选展示方式", () => {  function parseSettings(settings: Record<string, unknown>) {
    return parseSettingsSnapshot(
      JSON.stringify({
        schemaVersion: 1,
        settings: { ...DEFAULT_SETTINGS, ...settings },
      }),
    );
  }

  it("默认设置使用智能引擎 + 按文件夹分组", () => {
    expect(DEFAULT_SETTINGS.videoEngine).toBe("smart");
    expect(DEFAULT_SETTINGS.recursiveGroupMode).toBe("folder");
  });

  it("接受 smart / mpv / webview 三档引擎并原样往返", () => {
    for (const engine of ["smart", "mpv", "webview"] as const) {
      const parsed = parseSettings({ videoEngine: engine });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.snapshot.settings.videoEngine).toBe(engine);
      expect(parsed.warnings).toEqual([]);
    }
  });

  it("把旧备份里的 auto 平滑迁移为 smart", () => {
    const parsed = parseSettings({ videoEngine: "auto" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.snapshot.settings.videoEngine).toBe("smart");
  });

  it("非法或缺失的 videoEngine 回退 smart", () => {
    const invalid = parseSettings({ videoEngine: "native" });
    expect(invalid.ok).toBe(true);
    if (invalid.ok) {
      expect(invalid.snapshot.settings.videoEngine).toBe("smart");
    }

    const missing = parseSettings({ videoEngine: undefined });
    expect(missing.ok).toBe(true);
    if (missing.ok) {
      expect(missing.snapshot.settings.videoEngine).toBe("smart");
    }
  });

  it("接受 folder / flat 并原样往返", () => {
    for (const mode of ["folder", "flat"] as const) {
      const parsed = parseSettings({ recursiveGroupMode: mode });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.snapshot.settings.recursiveGroupMode).toBe(mode);
    }
  });

  it("非法或缺失的 recursiveGroupMode 回退 folder", () => {
    const invalid = parseSettings({ recursiveGroupMode: "mosaic" });
    expect(invalid.ok).toBe(true);
    if (invalid.ok) {
      expect(invalid.snapshot.settings.recursiveGroupMode).toBe("folder");
    }

    const missing = parseSettings({ recursiveGroupMode: undefined });
    expect(missing.ok).toBe(true);
    if (missing.ok) {
      expect(missing.snapshot.settings.recursiveGroupMode).toBe("folder");
    }
  });
});

describe("顶底栏字色透明度与背景氛围浓度", () => {
  function parseSettings(settings: Record<string, unknown>) {
    return parseSettingsSnapshot(
      JSON.stringify({
        schemaVersion: 1,
        settings: { ...DEFAULT_SETTINGS, ...settings },
      }),
    );
  }

  it("默认值符合规格", () => {
    expect(DEFAULT_SETTINGS.chromeTextColorMode).toBe("auto");
    expect(DEFAULT_SETTINGS.chromeCustomTextColor).toBe("#111827");
    expect(DEFAULT_SETTINGS.chromeTextOpacity).toBe(100);
    expect(DEFAULT_SETTINGS.chromeBgOpacity).toBeNull();
    expect(DEFAULT_SETTINGS.glassLevel).toBe(50);
    expect(DEFAULT_SETTINGS.galleryBgIntensity).toBe(55);
    expect(DEFAULT_SETTINGS.lightboxBgMode).toBe("none");
    expect(DEFAULT_SETTINGS.lightboxBgIntensity).toBe(55);
    expect(DEFAULT_SETTINGS.lightboxBgOpacity).toBe(96);
  });

  it("动态对比 + 0–100 浓度 + 灯箱独立背景可完整导出并原样往返", () => {
    const exported = exportSettingsSnapshot({
      ...makeInput(),
      settings: {
        ...DEFAULT_SETTINGS,
        chromeTextColorMode: "adaptive",
        chromeCustomTextColor: "#12ab34",
        chromeTextOpacity: 73,
        chromeBgOpacity: 42,
        galleryBgIntensity: 78,
        lightboxBgMode: "blur",
        lightboxBgIntensity: 64,
        lightboxBgOpacity: 52,
      },
    });

    const parsed = parseSettingsSnapshot(JSON.stringify(exported));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.snapshot.settings.chromeTextColorMode).toBe("adaptive");
    expect(parsed.snapshot.settings.chromeCustomTextColor).toBe("#12ab34");
    expect(parsed.snapshot.settings.chromeTextOpacity).toBe(73);
    expect(parsed.snapshot.settings.chromeBgOpacity).toBe(42);
    expect(parsed.snapshot.settings.galleryBgIntensity).toBe(78);
    expect(parsed.snapshot.settings.lightboxBgMode).toBe("blur");
    expect(parsed.snapshot.settings.lightboxBgIntensity).toBe(64);
    expect(parsed.snapshot.settings.lightboxBgOpacity).toBe(52);
    expect(parsed.warnings).toEqual([]);
  });

  it("接受 0–100 整数浓度并原样往返", () => {
    for (const intensity of [0, 15, 55, 78, 100]) {
      const parsed = parseSettings({ galleryBgIntensity: intensity });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.snapshot.settings.galleryBgIntensity).toBe(intensity);
    }
  });

  it("旧备份里的 5 档字符串平滑迁移到 0–100", () => {
    const legacy: Array<[string, number]> = [
      ["subtle", 15],
      ["soft", 35],
      ["standard", 55],
      ["rich", 78],
      ["vivid", 95],
    ];
    for (const [value, expected] of legacy) {
      const parsed = parseSettings({ galleryBgIntensity: value });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.snapshot.settings.galleryBgIntensity).toBe(expected);
    }
  });

  it("非法枚举、越界数值与非 hex 颜色安全回退 / 钳制", () => {
    const parsed = parseSettings({
      chromeTextColorMode: "neon",
      chromeCustomTextColor: "red",
      chromeTextOpacity: 180,
      chromeBgOpacity: 140,
      galleryBgIntensity: 999,
      lightboxBgMode: "neon",
      lightboxBgIntensity: -20,
      lightboxBgOpacity: 180,
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const s = parsed.snapshot.settings;
    expect(s.chromeTextColorMode).toBe("auto");
    expect(s.chromeCustomTextColor).toBe(DEFAULT_SETTINGS.chromeCustomTextColor);
    expect(s.chromeTextOpacity).toBe(100);
    expect(s.chromeBgOpacity).toBeNull();
    // 0–100 采用「钳制」而非回退
    expect(s.galleryBgIntensity).toBe(100);
    expect(s.lightboxBgMode).toBe("none");
    expect(s.lightboxBgIntensity).toBe(0);
    expect(s.lightboxBgOpacity).toBe(100);
  });

  it("旧备份缺失灯箱字段时使用默认值", () => {
    const parsed = parseSettings({
      lightboxBgMode: undefined,
      lightboxBgIntensity: undefined,
      lightboxBgOpacity: undefined,
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.snapshot.settings.lightboxBgMode).toBe("none");
    expect(parsed.snapshot.settings.lightboxBgIntensity).toBe(55);
    expect(parsed.snapshot.settings.lightboxBgOpacity).toBe(96);
  });

  it("校验颜色 hex、透明度边界与背景 null 语义", () => {
    const shortHex = parseSettings({ chromeCustomTextColor: "#abc" });
    expect(shortHex.ok).toBe(true);
    if (shortHex.ok) {
      expect(shortHex.snapshot.settings.chromeCustomTextColor).toBe(
        DEFAULT_SETTINGS.chromeCustomTextColor,
      );
    }

    const wrongChars = parseSettings({ chromeCustomTextColor: "#12345g" });
    expect(wrongChars.ok).toBe(true);
    if (wrongChars.ok) {
      expect(wrongChars.snapshot.settings.chromeCustomTextColor).toBe(
        DEFAULT_SETTINGS.chromeCustomTextColor,
      );
    }

    const uppercase = parseSettings({ chromeCustomTextColor: "#AABBCC" });
    expect(uppercase.ok).toBe(true);
    if (uppercase.ok) {
      expect(uppercase.snapshot.settings.chromeCustomTextColor).toBe("#aabbcc");
    }

    const bounds = parseSettings({
      chromeTextOpacity: 50,
      chromeBgOpacity: 0,
    });
    expect(bounds.ok).toBe(true);
    if (bounds.ok) {
      expect(bounds.snapshot.settings.chromeTextOpacity).toBe(50);
      expect(bounds.snapshot.settings.chromeBgOpacity).toBe(0);
    }

    const nullBg = parseSettings({ chromeBgOpacity: null });
    expect(nullBg.ok).toBe(true);
    if (nullBg.ok) {
      expect(nullBg.snapshot.settings.chromeBgOpacity).toBeNull();
    }

    const invalidTextOpacity = parseSettings({ chromeTextOpacity: 49 });
    expect(invalidTextOpacity.ok).toBe(true);
    if (invalidTextOpacity.ok) {
      expect(invalidTextOpacity.snapshot.settings.chromeTextOpacity).toBe(100);
    }
  });

  it("磨砂通透度支持 0–100 数值并平滑迁移旧字符串", () => {
    expect(normalizeGlassLevel("solid")).toBe(15);
    expect(normalizeGlassLevel("subtle")).toBe(15);
    expect(normalizeGlassLevel("clear")).toBe(35);
    expect(normalizeGlassLevel("standard")).toBe(50);
    expect(normalizeGlassLevel("airy")).toBe(75);
    expect(normalizeGlassLevel("crystal")).toBe(95);
    expect(normalizeGlassLevel("vivid")).toBe(95);
    expect(normalizeGlassLevel(73.6)).toBe(74);
    expect(normalizeGlassLevel(-20)).toBe(0);
    expect(normalizeGlassLevel(999)).toBe(100);
    expect(normalizeGlassLevel("unknown")).toBe(50);

    for (const [raw, expected] of [
      [0, 0],
      [35, 35],
      [74, 74],
      [100, 100],
      ["crystal", 95],
      ["standard", 50],
    ] as const) {
      const parsed = parseSettings({ glassLevel: raw });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.snapshot.settings.glassLevel).toBe(expected);
    }
  });
});

describe("公开版缓存默认值与中性关键词", () => {
  function parseSettings(settings: Record<string, unknown>) {
    return parseSettingsSnapshot(
      JSON.stringify({
        schemaVersion: 1,
        settings: { ...DEFAULT_SETTINGS, ...settings },
      }),
    );
  }

  it("缩略图默认上限为 1 GB，并接受设置页提供的档位", () => {
    expect(DEFAULT_SETTINGS.thumbCacheMaxMb).toBe(1024);
    for (const limit of [0, 256, 512, 1024, 2048, 4096]) {
      const parsed = parseSettings({ thumbCacheMaxMb: limit });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.snapshot.settings.thumbCacheMaxMb).toBe(limit);
      expect(parsed.warnings).toEqual([]);
    }
  });

  it("旧备份缺失 thumbCacheMaxMb 时回退 1024", () => {
    const parsed = parseSettings({ thumbCacheMaxMb: undefined });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.snapshot.settings.thumbCacheMaxMb).toBe(1024);
  });

  it("默认组图关键词为空数组，不含任何预设或敏感词", () => {
    expect(DEFAULT_SETTINGS.setFolderKeywords).toEqual([]);
  });

  it("支持 language、skipCloudPlaceholders 与 pinnedDestinations 往返及旧备份兼容", () => {
    const exported = exportSettingsSnapshot({
      ...makeInput(),
      pinnedDestinations: ["D:\\Archive\\Best", "D:\\Archive\\Best", "E:\\Keep"],
      settings: {
        ...DEFAULT_SETTINGS,
        language: "en",
        skipCloudPlaceholders: false,
      },
    });
    const parsed = parseSettingsSnapshot(JSON.stringify(exported));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.snapshot.settings.language).toBe("en");
    expect(parsed.snapshot.settings.skipCloudPlaceholders).toBe(false);
    expect(parsed.snapshot.pinnedDestinations).toEqual([
      "D:\\Archive\\Best",
      "E:\\Keep",
    ]);

    // 缺失新字段的旧备份能平滑回退默认值
    const legacy = parseSettings({
      language: "jp",
      skipCloudPlaceholders: "yes",
    });
    expect(legacy.ok).toBe(true);
    if (!legacy.ok) return;
    expect(legacy.snapshot.settings.language).toBe("auto");
    expect(legacy.snapshot.settings.skipCloudPlaceholders).toBe(true);
    expect(legacy.snapshot.pinnedDestinations).toEqual([]);
  });

  it("支持 animationSpeed 归一、倍率换算与备份往返", () => {
    expect(normalizeAnimationSpeed(undefined)).toBe(100);
    expect(normalizeAnimationSpeed(-20)).toBe(0);
    expect(normalizeAnimationSpeed(260)).toBe(200);
    expect(animationDurationScale(0)).toBe(0);
    expect(animationDurationScale(50)).toBe(1.6);
    expect(animationDurationScale(100)).toBe(1);
    expect(animationDurationScale(200)).toBe(0.45);

    const exported = exportSettingsSnapshot({
      ...makeInput(),
      settings: { ...DEFAULT_SETTINGS, animationSpeed: 160 },
    });
    const parsed = parseSettingsSnapshot(JSON.stringify(exported));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.snapshot.settings.animationSpeed).toBe(160);
  });

  it("支持 lightboxEdgeAction 四档边界翻页策略往返及非法值回退", () => {
    expect(DEFAULT_SETTINGS.lightboxEdgeAction).toBe("next_folder");
    for (const action of ["none", "ask", "loop", "next_folder"] as const) {
      const parsed = parseSettings({ lightboxEdgeAction: action });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.snapshot.settings.lightboxEdgeAction).toBe(action);
      expect(parsed.warnings).toEqual([]);
    }
    const invalid = parseSettings({ lightboxEdgeAction: "teleport" });
    expect(invalid.ok).toBe(true);
    if (invalid.ok) {
      expect(invalid.snapshot.settings.lightboxEdgeAction).toBe("next_folder");
    }
  });

  it("支持 singleClickOpensFolder 文件夹打开方式往返及旧备份兼容", () => {
    expect(DEFAULT_SETTINGS.singleClickOpensFolder).toBe(false);

    const exported = exportSettingsSnapshot({
      ...makeInput(),
      settings: { ...DEFAULT_SETTINGS, singleClickOpensFolder: true },
    });
    const parsed = parseSettingsSnapshot(JSON.stringify(exported));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.snapshot.settings.singleClickOpensFolder).toBe(true);

    const invalid = parseSettings({ singleClickOpensFolder: "single" });
    expect(invalid.ok).toBe(true);
    if (invalid.ok) {
      expect(invalid.snapshot.settings.singleClickOpensFolder).toBe(false);
    }

    const legacy = parseSettings({ singleClickOpensFolder: undefined });
    expect(legacy.ok).toBe(true);
    if (legacy.ok) {
      expect(legacy.snapshot.settings.singleClickOpensFolder).toBe(false);
    }
  });
});

describe("文件夹封面卡片外观字段与放宽后的范围", () => {
  function parseSettings(settings: Record<string, unknown>) {
    return parseSettingsSnapshot(
      JSON.stringify({
        schemaVersion: 1,
        settings: { ...DEFAULT_SETTINGS, ...settings },
      }),
    );
  }

  it("封面数量、比例、圆角、缝隙与三个开关可完整往返", () => {
    const exported = exportSettingsSnapshot({
      ...makeInput(),
      settings: {
        ...DEFAULT_SETTINGS,
        folderCoverCount: 2,
        folderCoverAspect: "wide",
        folderCardRadius: 16,
        folderCoverGap: 5,
        folderShowDate: false,
        folderShowSize: false,
        folderHoverZoom: false,
      },
    });
    const parsed = parseSettingsSnapshot(JSON.stringify(exported));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.snapshot.settings.folderCoverCount).toBe(2);
    expect(parsed.snapshot.settings.folderCoverAspect).toBe("wide");
    expect(parsed.snapshot.settings.folderCardRadius).toBe(16);
    expect(parsed.snapshot.settings.folderCoverGap).toBe(5);
    expect(parsed.snapshot.settings.folderShowDate).toBe(false);
    expect(parsed.snapshot.settings.folderShowSize).toBe(false);
    expect(parsed.snapshot.settings.folderHoverZoom).toBe(false);
    expect(parsed.warnings).toEqual([]);
  });

  it("封面数量只接受 1 / 2 / 4，非法值回退默认", () => {
    for (const count of [1, 2, 4]) {
      const parsed = parseSettings({ folderCoverCount: count });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.snapshot.settings.folderCoverCount).toBe(count);
    }
    for (const count of [0, 3, 5, -1, "4", null, 2.5]) {
      const parsed = parseSettings({ folderCoverCount: count });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.snapshot.settings.folderCoverCount).toBe(DEFAULT_SETTINGS.folderCoverCount);
    }
  });

  it("封面比例四档可往返，非法值与缺失值回退默认", () => {
    for (const aspect of ["wide", "standard", "square", "tall"] as const) {
      const parsed = parseSettings({ folderCoverAspect: aspect });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.snapshot.settings.folderCoverAspect).toBe(aspect);
    }
    for (const aspect of ["portrait", "", undefined]) {
      const parsed = parseSettings({ folderCoverAspect: aspect });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.snapshot.settings.folderCoverAspect).toBe(DEFAULT_SETTINGS.folderCoverAspect);
    }
  });

  it("圆角 0–24、缝隙 0–8 边界保留，越界或非整数回退默认", () => {
    const bounds = parseSettings({ folderCardRadius: 24, folderCoverGap: 8 });
    expect(bounds.ok).toBe(true);
    if (bounds.ok) {
      expect(bounds.snapshot.settings.folderCardRadius).toBe(24);
      expect(bounds.snapshot.settings.folderCoverGap).toBe(8);
    }

    const zeros = parseSettings({ folderCardRadius: 0, folderCoverGap: 0 });
    expect(zeros.ok).toBe(true);
    if (zeros.ok) {
      expect(zeros.snapshot.settings.folderCardRadius).toBe(0);
      expect(zeros.snapshot.settings.folderCoverGap).toBe(0);
    }

    const invalid = parseSettings({
      folderCardRadius: 25,
      folderCoverGap: 9,
    });
    expect(invalid.ok).toBe(true);
    if (invalid.ok) {
      expect(invalid.snapshot.settings.folderCardRadius).toBe(DEFAULT_SETTINGS.folderCardRadius);
      expect(invalid.snapshot.settings.folderCoverGap).toBe(DEFAULT_SETTINGS.folderCoverGap);
    }

    const legacy = parseSettings({
      folderCardRadius: undefined,
      folderCoverGap: undefined,
    });
    expect(legacy.ok).toBe(true);
    if (legacy.ok) {
      expect(legacy.snapshot.settings.folderCardRadius).toBe(DEFAULT_SETTINGS.folderCardRadius);
      expect(legacy.snapshot.settings.folderCoverGap).toBe(DEFAULT_SETTINGS.folderCoverGap);
    }
  });

  it("显示日期 / 大小 / 悬停放大开关往返，非布尔值回退默认", () => {
    const off = parseSettings({
      folderShowDate: false,
      folderShowSize: false,
      folderHoverZoom: false,
    });
    expect(off.ok).toBe(true);
    if (off.ok) {
      expect(off.snapshot.settings.folderShowDate).toBe(false);
      expect(off.snapshot.settings.folderShowSize).toBe(false);
      expect(off.snapshot.settings.folderHoverZoom).toBe(false);
    }

    const invalid = parseSettings({
      folderShowDate: "no",
      folderShowSize: 0,
      folderHoverZoom: null,
    });
    expect(invalid.ok).toBe(true);
    if (invalid.ok) {
      expect(invalid.snapshot.settings.folderShowDate).toBe(DEFAULT_SETTINGS.folderShowDate);
      expect(invalid.snapshot.settings.folderShowSize).toBe(DEFAULT_SETTINGS.folderShowSize);
      expect(invalid.snapshot.settings.folderHoverZoom).toBe(DEFAULT_SETTINGS.folderHoverZoom);
    }
  });

  it("放宽后的上下限边界可往返，越界值回退默认", () => {
    const edges = parseSettings({
      uiScale: 180,
      homeCardScale: 220,
      folderRowHeight: 80,
      folderCardWidth: 640,
      folderCardGap: 48,
    });
    expect(edges.ok).toBe(true);
    if (edges.ok) {
      expect(edges.snapshot.settings.uiScale).toBe(180);
      expect(edges.snapshot.settings.homeCardScale).toBe(220);
      expect(edges.snapshot.settings.folderRowHeight).toBe(80);
      expect(edges.snapshot.settings.folderCardWidth).toBe(640);
      expect(edges.snapshot.settings.folderCardGap).toBe(48);
      expect(edges.warnings).toEqual([]);
    }

    const lower = parseSettings({
      uiScale: 70,
      homeCardScale: 60,
      folderRowHeight: 22,
      folderCardWidth: 120,
      folderCardGap: 0,
    });
    expect(lower.ok).toBe(true);
    if (lower.ok) {
      expect(lower.snapshot.settings.uiScale).toBe(70);
      expect(lower.snapshot.settings.homeCardScale).toBe(60);
      expect(lower.snapshot.settings.folderRowHeight).toBe(22);
      expect(lower.snapshot.settings.folderCardWidth).toBe(120);
      expect(lower.snapshot.settings.folderCardGap).toBe(0);
    }

    const over = parseSettings({
      uiScale: 185,
      homeCardScale: 225,
      folderRowHeight: 82,
      folderCardWidth: 700,
      folderCardGap: 50,
    });
    expect(over.ok).toBe(true);
    if (over.ok) {
      expect(over.snapshot.settings.uiScale).toBe(DEFAULT_SETTINGS.uiScale);
      expect(over.snapshot.settings.homeCardScale).toBe(DEFAULT_SETTINGS.homeCardScale);
      expect(over.snapshot.settings.folderRowHeight).toBe(DEFAULT_SETTINGS.folderRowHeight);
      expect(over.snapshot.settings.folderCardWidth).toBe(DEFAULT_SETTINGS.folderCardWidth);
      expect(over.snapshot.settings.folderCardGap).toBe(DEFAULT_SETTINGS.folderCardGap);
    }

    const under = parseSettings({
      uiScale: 65,
      homeCardScale: 55,
      folderRowHeight: 20,
      folderCardWidth: 110,
      folderCardGap: -1,
    });
    expect(under.ok).toBe(true);
    if (under.ok) {
      expect(under.snapshot.settings.uiScale).toBe(DEFAULT_SETTINGS.uiScale);
      expect(under.snapshot.settings.homeCardScale).toBe(DEFAULT_SETTINGS.homeCardScale);
      expect(under.snapshot.settings.folderRowHeight).toBe(DEFAULT_SETTINGS.folderRowHeight);
      expect(under.snapshot.settings.folderCardWidth).toBe(DEFAULT_SETTINGS.folderCardWidth);
      expect(under.snapshot.settings.folderCardGap).toBe(DEFAULT_SETTINGS.folderCardGap);
    }
  });

  it("旧范围外的值经导出再导入不会被裁掉", () => {
    const input = makeInput();
    input.settings = {
      ...input.settings,
      uiScale: 160,
      homeCardScale: 200,
      folderCardWidth: 520,
      folderCardGap: 0,
    };
    const parsed = parseSettingsSnapshot(JSON.stringify(exportSettingsSnapshot(input)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.snapshot.settings.uiScale).toBe(160);
    expect(parsed.snapshot.settings.homeCardScale).toBe(200);
    expect(parsed.snapshot.settings.folderCardWidth).toBe(520);
    expect(parsed.snapshot.settings.folderCardGap).toBe(0);
  });
});

describe("输入绑定随设置备份往返", () => {
  function makeViewerInput(): ViewerInputBackup {
    return {
      keys: {
        explorer: [
          { id: "explorer-open", code: "KeyO", command: "open", enabled: true },
        ],
        video: defaultKeyBindings("video"),
        image: defaultKeyBindings("image"),
      },
      mouse: {
        explorer: defaultMouseBindings("explorer"),
        video: defaultMouseBindings("video"),
        image: defaultMouseBindings("image"),
      },
    };
  }

  it("导出再导入可完整往返三套绑定", () => {
    const exported = exportSettingsSnapshot({
      ...makeInput(),
      viewerInput: makeViewerInput(),
    });
    expect(exported.viewerInput).toBeDefined();

    const parsed = parseSettingsSnapshot(JSON.stringify(exported));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const viewerInput = parsed.snapshot.viewerInput;
    expect(viewerInput).toBeDefined();
    if (!viewerInput) return;
    expect(viewerInput.keys.explorer[0].code).toBe("KeyO");
    expect(viewerInput.keys.video.map((row) => row.code)).toEqual(
      defaultKeyBindings("video").map((row) => row.code),
    );
    expect(viewerInput.mouse.image).toEqual(defaultMouseBindings("image"));
  });

  it("非法 viewerInput 被清洗或剔除", () => {
    const sanitized = parseSettingsSnapshot(
      JSON.stringify({
        schemaVersion: 1,
        settings: {},
        viewerInput: {
          keys: { image: "not-an-array", video: [{ id: 1 }] },
          mouse: defaultMouseBindings("explorer"),
        },
      }),
    );
    expect(sanitized.ok).toBe(true);
    if (sanitized.ok) {
      expect(sanitized.snapshot.viewerInput?.keys.image).toEqual(
        defaultKeyBindings("image"),
      );
      expect(sanitized.snapshot.viewerInput?.keys.video).toEqual(
        defaultKeyBindings("video"),
      );
      expect(sanitized.snapshot.viewerInput?.mouse.explorer).toEqual(
        defaultMouseBindings("explorer"),
      );
    }

    const dropped = parseSettingsSnapshot(
      JSON.stringify({
        schemaVersion: 1,
        settings: {},
        viewerInput: "garbage",
      }),
    );
    expect(dropped.ok).toBe(true);
    if (dropped.ok) {
      expect(dropped.snapshot.viewerInput).toBeUndefined();
    }
  });

  it("不带 viewerInput 的旧备份保持向后兼容", () => {
    const legacyJson = JSON.stringify({
      schemaVersion: 1,
      settings: { ...DEFAULT_SETTINGS },
    });
    const parsed = parseSettingsSnapshot(legacyJson);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.snapshot.viewerInput).toBeUndefined();
    expect(parsed.warnings).toEqual([]);

    const exported = exportSettingsSnapshot(makeInput());
    expect("viewerInput" in exported).toBe(false);
  });
});

describe("封面清晰度、进入刷新与软件内隐藏设置", () => {
  function parseSettings(settings: Record<string, unknown>) {
    return parseSettingsSnapshot(
      JSON.stringify({
        schemaVersion: 1,
        settings: { ...DEFAULT_SETTINGS, ...settings },
      }),
    );
  }

  it("默认值符合规格", () => {
    expect(DEFAULT_SETTINGS.folderCoverQuality).toBe("auto");
    expect(DEFAULT_SETTINGS.refreshFolderCoversOnEnter).toBe(false);
    expect(DEFAULT_SETTINGS.showAppHiddenItems).toBe(false);
    expect(DEFAULT_SETTINGS.hideApplySystemAttr).toBe(false);
    expect(DEFAULT_SETTINGS.hiddenPaths).toEqual([]);
  });

  it("五个新字段可完整往返", () => {
    const input = makeInput();
    input.settings = {
      ...input.settings,
      folderCoverQuality: "ultra",
      refreshFolderCoversOnEnter: true,
      showAppHiddenItems: true,
      hideApplySystemAttr: true,
      hiddenPaths: ["D:\\Pics\\a.jpg", "E:\\Sets"],
    };
    const parsed = parseSettingsSnapshot(JSON.stringify(exportSettingsSnapshot(input)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.snapshot.settings.folderCoverQuality).toBe("ultra");
    expect(parsed.snapshot.settings.refreshFolderCoversOnEnter).toBe(true);
    expect(parsed.snapshot.settings.showAppHiddenItems).toBe(true);
    expect(parsed.snapshot.settings.hideApplySystemAttr).toBe(true);
    expect(parsed.snapshot.settings.hiddenPaths).toEqual([
      "D:\\Pics\\a.jpg",
      "E:\\Sets",
    ]);
    expect(parsed.warnings).toEqual([]);
  });

  it("封面清晰度五档可往返，非法值与缺失值回退 auto", () => {
    for (const quality of ["auto", "fast", "standard", "high", "ultra"] as const) {
      const parsed = parseSettings({ folderCoverQuality: quality });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.snapshot.settings.folderCoverQuality).toBe(quality);
    }
    for (const quality of ["hd", "", 2, null, undefined]) {
      const parsed = parseSettings({ folderCoverQuality: quality });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.snapshot.settings.folderCoverQuality).toBe("auto");
    }
  });

  it("三个布尔开关往返，非布尔值与缺失值回退默认", () => {
    const on = parseSettings({
      refreshFolderCoversOnEnter: true,
      showAppHiddenItems: true,
      hideApplySystemAttr: true,
    });
    expect(on.ok).toBe(true);
    if (on.ok) {
      expect(on.snapshot.settings.refreshFolderCoversOnEnter).toBe(true);
      expect(on.snapshot.settings.showAppHiddenItems).toBe(true);
      expect(on.snapshot.settings.hideApplySystemAttr).toBe(true);
    }

    const bad = parseSettings({
      refreshFolderCoversOnEnter: "yes",
      showAppHiddenItems: 1,
      hideApplySystemAttr: "true",
    });
    expect(bad.ok).toBe(true);
    if (bad.ok) {
      expect(bad.snapshot.settings.refreshFolderCoversOnEnter).toBe(false);
      expect(bad.snapshot.settings.showAppHiddenItems).toBe(false);
      expect(bad.snapshot.settings.hideApplySystemAttr).toBe(false);
    }

    const legacy = parseSettings({
      refreshFolderCoversOnEnter: undefined,
      showAppHiddenItems: undefined,
      hideApplySystemAttr: undefined,
    });
    expect(legacy.ok).toBe(true);
    if (legacy.ok) {
      expect(legacy.snapshot.settings.refreshFolderCoversOnEnter).toBe(false);
      expect(legacy.snapshot.settings.showAppHiddenItems).toBe(false);
      expect(legacy.snapshot.settings.hideApplySystemAttr).toBe(false);
    }
  });

  it("隐藏路径过滤空白、非字符串与重复项；缺失或非法时回退空数组", () => {
    const parsed = parseSettings({
      hiddenPaths: ["D:\\Pics\\a.jpg", "D:\\Pics\\a.jpg", "  ", 42, null, "E:\\Sets"],
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.snapshot.settings.hiddenPaths).toEqual([
      "D:\\Pics\\a.jpg",
      "E:\\Sets",
    ]);

    for (const raw of [undefined, "not-an-array", null]) {
      const fallback = parseSettings({ hiddenPaths: raw });
      expect(fallback.ok).toBe(true);
      if (!fallback.ok) continue;
      expect(fallback.snapshot.settings.hiddenPaths).toEqual([]);
    }
  });

  it("支持 folderSortScope 与 folderSortPrefs 往返、路径归一及非法项剔除", () => {
    expect(DEFAULT_SETTINGS.folderSortScope).toBe("global");
    expect(DEFAULT_SETTINGS.folderSortPrefs).toEqual({});

    const parsed = parseSettings({
      folderSortScope: "per_folder",
      folderSortPrefs: {
        "X:/Photos/SetA/": { field: "modified", order: "desc" },
        "D:\\Archive": { field: "size", order: "asc" },
        "invalid_field": { field: "random", order: "asc" },
        "invalid_order": { field: "name", order: "up" },
        "   ": { field: "name", order: "asc" },
      },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.snapshot.settings.folderSortScope).toBe("per_folder");
    expect(parsed.snapshot.settings.folderSortPrefs).toEqual({
      "x:\\photos\\seta": { field: "modified", order: "desc" },
      "d:\\archive": { field: "size", order: "asc" },
    });

    const bad = parseSettings({
      folderSortScope: "custom",
      folderSortPrefs: ["not-a-record"],
    });
    expect(bad.ok).toBe(true);
    if (bad.ok) {
      expect(bad.snapshot.settings.folderSortScope).toBe("global");
      expect(bad.snapshot.settings.folderSortPrefs).toEqual({});
    }
  });
});
