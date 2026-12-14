import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_EXPLORER_KEY_BINDINGS,
  DEFAULT_IMAGE_KEY_BINDINGS,
  DEFAULT_IMAGE_MOUSE_BINDINGS,
  DEFAULT_VIDEO_KEY_BINDINGS,
  DEFAULT_VIDEO_MOUSE_BINDINGS,
  clearViewerInputCache,
  commandsForContext,
  defaultBindingForEvent,
  defaultKeyBindings,
  defaultMouseBindings,
  exportAllViewerInputBindings,
  findKeyBindingForEvent,
  importAllViewerInputBindings,
  loadViewerKeyBindings,
  loadViewerMouseBindings,
  resetAllViewerInputBindings,
  sanitizeViewerInputBackup,
  saveViewerKeyBindings,
  saveViewerMouseBindings,
  type ViewerInputBackup,
  type ViewerKeyBinding,
} from "../viewerInput";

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
let dispatchEvent: ReturnType<typeof vi.fn>;

function makeKeyEvent(
  code: string,
  modifiers: Partial<Pick<KeyboardEvent, "ctrlKey" | "shiftKey" | "altKey" | "metaKey">> = {},
): KeyboardEvent {
  return {
    code,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ...modifiers,
  } as KeyboardEvent;
}

beforeEach(() => {
  storage = new MemoryStorage();
  dispatchEvent = vi.fn();
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("window", { dispatchEvent });
  clearViewerInputCache();
});

afterEach(() => {
  clearViewerInputCache();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("viewerInput 三套配置互不影响", () => {
  it("默认值来自各自的常量表", () => {
    expect(loadViewerKeyBindings("explorer")).toEqual(DEFAULT_EXPLORER_KEY_BINDINGS);
    expect(loadViewerKeyBindings("image")).toEqual(DEFAULT_IMAGE_KEY_BINDINGS);
    expect(loadViewerMouseBindings("image")).toEqual(DEFAULT_IMAGE_MOUSE_BINDINGS);
  });

  it("保存某个场景不会影响另外两个场景", () => {
    const explorerRows: ViewerKeyBinding[] = [
      { id: "explorer-open", code: "KeyO", command: "open", enabled: true },
    ];
    saveViewerKeyBindings(explorerRows, "explorer");

    expect(loadViewerKeyBindings("explorer")).toEqual([
      {
        id: "explorer-open",
        code: "KeyO",
        command: "open",
        enabled: true,
        ctrl: false,
        shift: false,
        alt: false,
        meta: false,
      },
    ]);
    expect(loadViewerKeyBindings("video")).toEqual(defaultKeyBindings("video"));
    expect(loadViewerKeyBindings("image")).toEqual(DEFAULT_IMAGE_KEY_BINDINGS);
    expect(storage.getItem("folio.viewer.keybindings.video")).toBeNull();
  });

  it("鼠标绑定按场景独立保存", () => {
    const rows = defaultMouseBindings("video").map((row) =>
      row.control === "left" ? { ...row, command: "none" as const, enabled: false } : row,
    );
    saveViewerMouseBindings(rows, "video");
    expect(loadViewerMouseBindings("video")).toEqual(rows);
    expect(loadViewerMouseBindings("image")).toEqual(DEFAULT_IMAGE_MOUSE_BINDINGS);
  });

  it("非法存储内容回退默认值", () => {
    storage.setItem("folio.viewer.keybindings", "{broken");
    expect(loadViewerKeyBindings("image")).toEqual(DEFAULT_IMAGE_KEY_BINDINGS);

    storage.setItem("folio.viewer.mousebindings", JSON.stringify([{ bogus: true }]));
    expect(loadViewerMouseBindings("image")).toEqual(DEFAULT_IMAGE_MOUSE_BINDINGS);
  });
});

describe("viewerInput 内存缓存", () => {
  it("命中缓存时不再 JSON.parse", () => {
    saveViewerKeyBindings(defaultKeyBindings("image"), "image");
    const parseSpy = vi.spyOn(JSON, "parse");

    const first = loadViewerKeyBindings("image");
    const afterFirst = parseSpy.mock.calls.length;
    const second = loadViewerKeyBindings("image");
    expect(parseSpy.mock.calls.length).toBe(afterFirst);
    expect(second).toEqual(first);
  });

  it("外部直接改写 localStorage 后仍能读到新值", () => {
    loadViewerKeyBindings("image");
    storage.setItem(
      "folio.viewer.keybindings",
      JSON.stringify([
        { id: "key-next", code: "KeyJ", command: "next", enabled: true },
      ]),
    );
    const rows = loadViewerKeyBindings("image");
    expect(rows).toHaveLength(1);
    expect(rows[0].code).toBe("KeyJ");
  });

  it("localStorage.clear() 后回退默认值", () => {
    saveViewerMouseBindings(defaultMouseBindings("explorer"), "explorer");
    expect(loadViewerMouseBindings("explorer")).toHaveLength(
      defaultMouseBindings("explorer").length,
    );
    storage.clear();
    expect(loadViewerMouseBindings("explorer")).toEqual(
      defaultMouseBindings("explorer"),
    );
  });

  it("clearViewerInputCache 后重新读取 localStorage", () => {
    loadViewerKeyBindings("image");
    storage.setItem(
      "folio.viewer.keybindings",
      JSON.stringify([
        { id: "key-next", code: "KeyK", command: "next", enabled: true },
      ]),
    );
    clearViewerInputCache();
    expect(loadViewerKeyBindings("image")[0].code).toBe("KeyK");
  });

  it("调用方修改返回值不会污染缓存", () => {
    const first = loadViewerKeyBindings("image");
    first[0].code = "KeyZ";
    first.pop();
    expect(loadViewerKeyBindings("image")).toEqual(DEFAULT_IMAGE_KEY_BINDINGS);
  });
});

describe("viewerInput 全量导入 / 导出 / 重置", () => {
  function customBackup(): ViewerInputBackup {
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

  it("exportAllViewerInputBindings 返回三个场景的克隆", () => {
    saveViewerKeyBindings(customBackup().keys.explorer, "explorer");
    const backup = exportAllViewerInputBindings();
    expect(Object.keys(backup.keys).sort()).toEqual(["explorer", "image", "video"]);
    expect(Object.keys(backup.mouse).sort()).toEqual(["explorer", "image", "video"]);
    expect(backup.keys.explorer[0].code).toBe("KeyO");

    backup.keys.explorer[0].code = "Broken";
    expect(loadViewerKeyBindings("explorer")[0].code).toBe("KeyO");
  });

  it("importAllViewerInputBindings 写入 6 个键且只广播一次", () => {
    const backup = customBackup();
    dispatchEvent.mockClear();
    importAllViewerInputBindings(backup);

    expect(dispatchEvent).toHaveBeenCalledTimes(1);
    for (const key of [
      "folio.viewer.keybindings",
      "folio.viewer.keybindings.video",
      "folio.viewer.keybindings.explorer",
      "folio.viewer.mousebindings",
      "folio.viewer.mousebindings.video",
      "folio.viewer.mousebindings.explorer",
    ]) {
      expect(storage.getItem(key)).not.toBeNull();
    }
    expect(loadViewerKeyBindings("explorer")[0].code).toBe("KeyO");
  });

  it("resetAllViewerInputBindings 清空 6 个键、恢复默认且只广播一次", () => {
    importAllViewerInputBindings(customBackup());
    dispatchEvent.mockClear();

    resetAllViewerInputBindings();

    expect(dispatchEvent).toHaveBeenCalledTimes(1);
    expect(storage.getItem("folio.viewer.keybindings.explorer")).toBeNull();
    expect(storage.getItem("folio.viewer.mousebindings.explorer")).toBeNull();
    expect(loadViewerKeyBindings("explorer")).toEqual(DEFAULT_EXPLORER_KEY_BINDINGS);
    expect(loadViewerMouseBindings("explorer")).toEqual(
      defaultMouseBindings("explorer"),
    );
  });

  it("sanitizeViewerInputBackup 拒绝非对象与缺少 keys/mouse 的输入", () => {
    expect(sanitizeViewerInputBackup(undefined)).toBeUndefined();
    expect(sanitizeViewerInputBackup(null)).toBeUndefined();
    expect(sanitizeViewerInputBackup("x")).toBeUndefined();
    expect(sanitizeViewerInputBackup([])).toBeUndefined();
    expect(sanitizeViewerInputBackup({})).toBeUndefined();
    expect(sanitizeViewerInputBackup({ keys: [], mouse: "x" })).toBeUndefined();
  });

  it("sanitizeViewerInputBackup 按场景回退默认值", () => {
    const backup = sanitizeViewerInputBackup({
      keys: {
        explorer: [{ id: "explorer-open", code: "KeyO", command: "open", enabled: true }],
        image: [{ id: "bad", code: "KeyQ", command: "not-a-command" }],
      },
      mouse: "nope",
    });
    expect(backup).toBeDefined();
    if (!backup) return;
    expect(backup.keys.explorer[0].code).toBe("KeyO");
    expect(backup.keys.image).toEqual(DEFAULT_IMAGE_KEY_BINDINGS);
    expect(backup.keys.video).toEqual(defaultKeyBindings("video"));
    expect(backup.mouse.explorer).toEqual(defaultMouseBindings("explorer"));
    expect(backup.mouse.image).toEqual(DEFAULT_IMAGE_MOUSE_BINDINGS);
  });
});

describe("按键匹配", () => {
  it("findKeyBindingForEvent 命中相同 code + 修饰键", () => {
    const rows = defaultKeyBindings("explorer");
    const ctrlT = findKeyBindingForEvent(rows, makeKeyEvent("KeyT", { ctrlKey: true }));
    expect(ctrlT?.command).toBe("newTab");

    expect(findKeyBindingForEvent(rows, makeKeyEvent("KeyT"))).toBeUndefined();
  });

  it("defaultBindingForEvent 针对常量表查找", () => {
    expect(defaultBindingForEvent("image", makeKeyEvent("ArrowRight"))?.command).toBe(
      "next",
    );
    expect(defaultBindingForEvent("video", makeKeyEvent("Space"))?.command).toBe(
      "playPause",
    );
    expect(defaultBindingForEvent("explorer", makeKeyEvent("F5"))?.command).toBe(
      "refresh",
    );
    expect(defaultBindingForEvent("explorer", makeKeyEvent("KeyQ"))).toBeUndefined();
  });

  it("defaultBindingForEvent 返回副本，修改不影响常量", () => {
    const found = defaultBindingForEvent("image", makeKeyEvent("ArrowRight"));
    expect(found).toBeDefined();
    if (!found) return;
    found.code = "KeyZ";
    expect(DEFAULT_IMAGE_KEY_BINDINGS[0].code).toBe("ArrowRight");
  });
});

describe("v2 默认映射表", () => {
  it("图片鼠标默认值全部可见且启用", () => {
    expect(DEFAULT_IMAGE_MOUSE_BINDINGS).toEqual([
      { control: "left", command: "none", enabled: true },
      { control: "double", command: "toggleFit", enabled: true },
      { control: "middle", command: "none", enabled: true },
      { control: "right", command: "contextMenu", enabled: true },
      { control: "wheelUp", command: "smartWheel", enabled: true },
      { control: "wheelDown", command: "smartWheel", enabled: true },
    ]);
  });

  it("视频鼠标默认值全部可见且启用", () => {
    expect(DEFAULT_VIDEO_MOUSE_BINDINGS).toEqual([
      { control: "left", command: "playPause", enabled: true },
      { control: "double", command: "maximize", enabled: true },
      { control: "middle", command: "none", enabled: true },
      { control: "right", command: "contextMenu", enabled: true },
      { control: "wheelUp", command: "zoomIn", enabled: true },
      { control: "wheelDown", command: "zoomOut", enabled: true },
    ]);
  });

  it("图片快捷键暴露全部内置默认键", () => {
    const map = new Map(
      DEFAULT_IMAGE_KEY_BINDINGS.map((row) => [row.code, row.command]),
    );
    expect(map.get("ArrowRight")).toBe("next");
    expect(map.get("ArrowLeft")).toBe("prev");
    expect(map.get("Numpad6")).toBe("next10");
    expect(map.get("Numpad4")).toBe("prev10");
    expect(map.get("ArrowUp")).toBe("zoomIn");
    expect(map.get("ArrowDown")).toBe("zoomOut");
    expect(map.get("KeyR")).toBe("rotate");
    expect(map.get("Digit0")).toBe("fit");
    expect(map.get("Digit1")).toBe("actual");
    expect(map.get("Tab")).toBe("info");
    expect(map.get("Space")).toBe("slideshow");
    expect(map.get("Delete")).toBe("delete");
    expect(map.get("Escape")).toBe("close");
    expect(DEFAULT_IMAGE_KEY_BINDINGS.every((row) => row.enabled)).toBe(true);
  });

  it("视频快捷键暴露全部内置默认键", () => {
    const map = new Map(
      DEFAULT_VIDEO_KEY_BINDINGS.map((row) => [row.code, row.command]),
    );
    expect(map.get("Space")).toBe("playPause");
    expect(map.get("ArrowLeft")).toBe("seekBack");
    expect(map.get("ArrowRight")).toBe("seekForward");
    expect(map.get("ArrowUp")).toBe("volumeUp");
    expect(map.get("ArrowDown")).toBe("volumeDown");
    expect(map.get("Digit0")).toBe("fit");
    expect(map.get("Tab")).toBe("info");
    expect(map.get("Delete")).toBe("delete");
    expect(map.get("Escape")).toBe("close");
    expect(DEFAULT_VIDEO_KEY_BINDINGS.every((row) => row.enabled)).toBe(true);
  });

  it("contextMenu 在图片/视频场景可用，smartWheel 仅限图片", () => {
    const image = commandsForContext("image").map((item) => item.id);
    const video = commandsForContext("video").map((item) => item.id);
    expect(image).toContain("contextMenu");
    expect(image).toContain("smartWheel");
    expect(video).toContain("contextMenu");
    expect(video).not.toContain("smartWheel");
    expect(video).toContain("fit");
    expect(video).toContain("close");
    expect(video).toContain("delete");
  });

  it("资源管理器鼠标默认值保持平滑（左键不覆盖单击行为）", () => {
    expect(defaultMouseBindings("explorer")).toEqual([
      { control: "left", command: "none", enabled: false },
      { control: "double", command: "open", enabled: true },
      { control: "middle", command: "newTab", enabled: true },
      { control: "right", command: "contextMenu", enabled: true },
      { control: "wheelUp", command: "scroll", enabled: true },
      { control: "wheelDown", command: "scroll", enabled: true },
    ]);
  });
});

describe("v1 → v2 localStorage 迁移", () => {
  const SCHEMA_KEY = "folio.viewer.inputSchemaVersion";

  it("空 localStorage 不做任何写入", () => {
    loadViewerKeyBindings("image");
    loadViewerMouseBindings("image");
    expect(storage.getItem(SCHEMA_KEY)).toBeNull();
    expect(storage.getItem("folio.viewer.keybindings")).toBeNull();
    expect(storage.getItem("folio.viewer.mousebindings")).toBeNull();
  });

  it("图片鼠标：用户改过但未勾选的动作被自动启用，占位行升级为 v2 默认", () => {
    storage.setItem(
      "folio.viewer.mousebindings",
      JSON.stringify([
        { control: "left", command: "none", enabled: false },
        { control: "double", command: "toggleFit", enabled: true },
        { control: "middle", command: "none", enabled: false },
        { control: "right", command: "next", enabled: false },
        { control: "wheelUp", command: "none", enabled: false },
        { control: "wheelDown", command: "prev", enabled: false },
      ]),
    );

    expect(loadViewerMouseBindings("image")).toEqual([
      { control: "left", command: "none", enabled: true },
      { control: "double", command: "toggleFit", enabled: true },
      { control: "middle", command: "none", enabled: true },
      { control: "right", command: "next", enabled: true },
      { control: "wheelUp", command: "smartWheel", enabled: true },
      { control: "wheelDown", command: "prev", enabled: true },
    ]);
    expect(storage.getItem(SCHEMA_KEY)).toBe("2");
  });

  it("视频鼠标：占位行升级为 v2 默认，改过的动作保留并启用", () => {
    storage.setItem(
      "folio.viewer.mousebindings.video",
      JSON.stringify([
        { control: "left", command: "none", enabled: false },
        { control: "double", command: "maximize", enabled: false },
        { control: "middle", command: "none", enabled: false },
        { control: "right", command: "none", enabled: false },
        { control: "wheelUp", command: "zoomIn", enabled: true },
        { control: "wheelDown", command: "zoomOut", enabled: true },
      ]),
    );

    expect(loadViewerMouseBindings("video")).toEqual([
      { control: "left", command: "playPause", enabled: true },
      { control: "double", command: "maximize", enabled: true },
      { control: "middle", command: "none", enabled: true },
      { control: "right", command: "contextMenu", enabled: true },
      { control: "wheelUp", command: "zoomIn", enabled: true },
      { control: "wheelDown", command: "zoomOut", enabled: true },
    ]);
  });

  it("图片快捷键：保留已有行，补齐不冲突的新默认键", () => {
    storage.setItem(
      "folio.viewer.keybindings",
      JSON.stringify([
        { id: "key-next", code: "ArrowRight", command: "next", enabled: true },
        { id: "key-custom", code: "KeyJ", command: "next", enabled: true },
      ]),
    );

    const rows = loadViewerKeyBindings("image");
    // 原有两行保持在前
    expect(rows.slice(0, 2).map((row) => row.id)).toEqual([
      "key-next",
      "key-custom",
    ]);
    // key-next 已存在 → 不重复；其余 12 个默认键全部补齐
    expect(rows).toHaveLength(2 + DEFAULT_IMAGE_KEY_BINDINGS.length - 1);
    const codes = rows.map((row) => row.code);
    expect(codes).toContain("KeyR");
    expect(codes).toContain("Escape");
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
  });

  it("快捷键：键位组合已被占用时跳过该默认行", () => {
    storage.setItem(
      "folio.viewer.keybindings",
      JSON.stringify([
        { id: "my-left", code: "ArrowLeft", command: "next", enabled: true },
      ]),
    );

    const rows = loadViewerKeyBindings("image");
    expect(rows.map((row) => row.id)).not.toContain("key-prev");
    expect(rows).toHaveLength(1 + DEFAULT_IMAGE_KEY_BINDINGS.length - 1);
    const arrowLeftRows = rows.filter((row) => row.code === "ArrowLeft");
    expect(arrowLeftRows).toHaveLength(1);
    expect(arrowLeftRows[0].command).toBe("next");
  });

  it("视频快捷键补齐默认行且只迁移一次", () => {
    storage.setItem(
      "folio.viewer.keybindings.video",
      JSON.stringify([
        { id: "video-play", code: "Space", command: "playPause", enabled: true },
      ]),
    );

    const first = loadViewerKeyBindings("video");
    expect(first).toHaveLength(DEFAULT_VIDEO_KEY_BINDINGS.length);
    expect(storage.getItem(SCHEMA_KEY)).toBe("2");

    clearViewerInputCache();
    const second = loadViewerKeyBindings("video");
    expect(second).toHaveLength(DEFAULT_VIDEO_KEY_BINDINGS.length);
    expect(second).toEqual(first);
  });

  it("已迁移过的数据不再改动（停用的行保持停用）", () => {
    storage.setItem(SCHEMA_KEY, "2");
    const disabled = [
      { control: "left", command: "playPause", enabled: false },
      { control: "double", command: "maximize", enabled: false },
      { control: "middle", command: "none", enabled: false },
      { control: "right", command: "contextMenu", enabled: false },
      { control: "wheelUp", command: "zoomIn", enabled: false },
      { control: "wheelDown", command: "zoomOut", enabled: false },
    ];
    storage.setItem("folio.viewer.mousebindings.video", JSON.stringify(disabled));

    expect(loadViewerMouseBindings("video")).toEqual(disabled);
  });

  it("保存 v2 绑定后写入 schema 版本，避免二次迁移", () => {
    const rows = defaultMouseBindings("image").map((row) =>
      row.control === "right" ? { ...row, enabled: false } : row,
    );
    saveViewerMouseBindings(rows, "image");
    expect(storage.getItem(SCHEMA_KEY)).toBe("2");

    clearViewerInputCache();
    expect(loadViewerMouseBindings("image")).toEqual(rows);
  });
});
