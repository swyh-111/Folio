import { describe, expect, it, vi } from "vitest";
import {
  buildBackgroundContextMenu,
  buildEntryContextMenu,
  buildFolderContextMenu,
  type ContextMenuRuntime,
} from "../contextMenuBuilders";
import type { ContextMenuItem } from "../../components/ContextMenu";
import { DEFAULT_SETTINGS, type AdMarker, type FileEntry } from "../../types/fs";

function makeEntry(name: string, dir = "X:\\demo"): FileEntry {
  const dot = name.lastIndexOf(".");
  return {
    name,
    path: `${dir}\\${name}`,
    size: 1024,
    modified_ms: 1700000000000,
    created_ms: 1700000000000,
    ext: dot >= 0 ? name.slice(dot + 1) : "",
    kind: "image",
    width: 800,
    height: 600,
  };
}

function marker(pattern: string, contains = false): AdMarker {
  return { pattern, contains, createdAt: 1700000000000 };
}

interface Mocks {
  addAdMarker: ReturnType<typeof vi.fn>;
  removeAdMarker: ReturnType<typeof vi.fn>;
  pushToast: ReturnType<typeof vi.fn>;
  showWindowsContextMenu: ReturnType<typeof vi.fn>;
}

function makeRuntime(
  overrides: Partial<ContextMenuRuntime> = {},
): { ctx: ContextMenuRuntime; mocks: Mocks } {
  const addAdMarker = vi.fn();
  const removeAdMarker = vi.fn();
  const pushToast = vi.fn();
  const showWindowsContextMenu = vi.fn();
  const ctx: ContextMenuRuntime = {
    activePath: "X:\\demo",
    settings: DEFAULT_SETTINGS,
    pinnedFolders: [],
    pinnedDestinations: [],
    recentDestinations: [],
    recentFolders: [],
    clipboard: null,
    adMarkers: [],
    selectedPaths: new Set<string>(),
    selectedTotalSize: 0,
    visibleEntries: [],
    tabs: [],
    performMove: vi.fn(),
    performCopy: vi.fn(),
    performDelete: vi.fn(),
    pickFolder: vi.fn(async () => null),
    setClipboard: vi.fn(),
    pushToast,
    openNewTab: vi.fn(),
    navigateTo: vi.fn(),
    togglePinFolder: vi.fn(),
    togglePinDestination: vi.fn(),
    removeRecentFolder: vi.fn(),
    openEntry: vi.fn(),
    addAdMarker,
    removeAdMarker,
    updateSettings: vi.fn(),
    refreshAll: vi.fn(),
    revealInExplorer: vi.fn(),
    showWindowsContextMenu,
    openWithDefaultApp: vi.fn(),
    pasteToActive: vi.fn(),
    duplicateTab: vi.fn(),
    closeTab: vi.fn(),
    closeOtherTabs: vi.fn(),
    closeTabsToRight: vi.fn(),
    requestNewFolder: vi.fn(),
    requestRename: vi.fn(),
    requestTag: vi.fn(),
    ...overrides,
  };
  return { ctx, mocks: { addAdMarker, removeAdMarker, pushToast, showWindowsContextMenu } };
}

function adItems(items: ContextMenuItem[]): ContextMenuItem[] {
  return items.filter((item) => item.label.includes("广告"));
}

describe("buildEntryContextMenu 广告标记入口", () => {
  it("筛选到子目录条目时提供打开所在文件夹，当前目录条目不重复显示", () => {
    const nested = makeEntry("a.jpg", "X:\\demo\\sub");
    const { ctx } = makeRuntime({ activePath: "X:\\demo" });
    const nestedItems = buildEntryContextMenu(ctx, nested);
    const openDir = nestedItems.find(
      (item) => item.label === "打开所在文件夹",
    );
    expect(openDir).toBeDefined();
    openDir?.onClick?.();
    expect(ctx.navigateTo).toHaveBeenCalledWith("X:\\demo\\sub", "X:\\demo\\sub");

    const direct = makeEntry("b.jpg", "X:\\demo");
    expect(
      buildEntryContextMenu(ctx, direct).map((item) => item.label),
    ).not.toContain("打开所在文件夹");
  });

  it("移除打开 / 新建并移入 / 永久删除，保留复制名称与复制到", () => {
    const entry = makeEntry("a.jpg");
    const { ctx } = makeRuntime({ visibleEntries: [entry] });
    const items = buildEntryContextMenu(ctx, entry);
    const labels = items.map((item) => item.label);

    expect(labels).not.toContain("打开 / 预览");
    expect(labels).not.toContain("使用系统默认程序打开");
    expect(labels).not.toContain("新建文件夹并移入…");
    expect(labels).not.toContain("永久删除");
    expect(labels).toContain("复制文件（夹）名");

    // 复制到排在移动到上面，且都带目标子菜单
    const copyToIndex = labels.indexOf("复制到");
    const moveToIndex = labels.indexOf("移动到");
    expect(copyToIndex).toBeGreaterThan(-1);
    expect(moveToIndex).toBe(copyToIndex + 1);
    expect(items[copyToIndex].submenu?.length).toBeGreaterThan(0);
    expect(items[moveToIndex].submenu?.length).toBeGreaterThan(0);
  });

  it("多选未标记时只保留一个批量入口，并作用于全部选中项", () => {
    const a = makeEntry("a.jpg");
    const b = makeEntry("b.jpg");
    const c = makeEntry("c.jpg");
    const { ctx, mocks } = makeRuntime({
      visibleEntries: [a, b, c],
      selectedPaths: new Set([a.path, b.path, c.path]),
      selectedTotalSize: 3072,
    });

    const items = buildEntryContextMenu(ctx, b);
    const ads = adItems(items);

    // 旧实现会同时出现「标记为广告」和「标记 3 个选中项为广告」两个入口。
    expect(ads.map((item) => item.label)).toEqual(["标记 3 个选中项为广告"]);

    ads[0].onClick?.();

    expect(mocks.addAdMarker.mock.calls.map(([name]) => name)).toEqual([
      "a.jpg",
      "b.jpg",
      "c.jpg",
    ]);
    expect(mocks.removeAdMarker).not.toHaveBeenCalled();
    expect(mocks.pushToast).toHaveBeenCalledWith(
      "已标记 3 个选中项的名称，之后遇到同名项目会自动识别",
      "success",
    );
  });

  it("多选全部已标记时反向取消全部选中项的标记", () => {
    const a = makeEntry("a.jpg");
    const b = makeEntry("b.jpg");
    const c = makeEntry("c.jpg");
    const { ctx, mocks } = makeRuntime({
      visibleEntries: [a, b, c],
      selectedPaths: new Set([a.path, b.path, c.path]),
      adMarkers: [marker("a.jpg"), marker("b.jpg"), marker("c.jpg")],
    });

    const ads = adItems(buildEntryContextMenu(ctx, a));

    expect(ads.map((item) => item.label)).toEqual([
      "取消 3 个选中项的广告标记",
    ]);

    ads[0].onClick?.();

    expect(mocks.removeAdMarker.mock.calls.map(([pattern]) => pattern)).toEqual([
      "a.jpg",
      "b.jpg",
      "c.jpg",
    ]);
    expect(mocks.addAdMarker).not.toHaveBeenCalled();
    expect(mocks.pushToast).toHaveBeenCalledWith(
      "已取消 3 个选中项的广告标记",
      "info",
    );
  });

  it("混合状态无论右键选中哪一项都只补标记", () => {
    const a = makeEntry("a.jpg");
    const b = makeEntry("b.jpg");
    const c = makeEntry("c.jpg");
    const { ctx, mocks } = makeRuntime({
      visibleEntries: [a, b, c],
      selectedPaths: new Set([a.path, b.path, c.path]),
      adMarkers: [marker("a.jpg"), marker("b.jpg")],
    });

    expect(adItems(buildEntryContextMenu(ctx, c)).map((item) => item.label))
      .toEqual(["标记 3 个选中项为广告"]);
    const ads = adItems(buildEntryContextMenu(ctx, a));

    expect(ads.map((item) => item.label)).toEqual(["标记 3 个选中项为广告"]);
    expect(ads[0].title).toContain("已标记的项目会跳过");

    ads[0].onClick?.();

    // a/b 已有标记，只补 c；不会重复写入。
    expect(mocks.addAdMarker.mock.calls.map(([name]) => name)).toEqual([
      "c.jpg",
    ]);
    expect(mocks.removeAdMarker).not.toHaveBeenCalled();
    expect(mocks.pushToast).toHaveBeenCalledWith(
      "已标记 1 个选中项的名称，之后遇到同名项目会自动识别",
      "success",
    );
  });

  it("右键非选中目标时保持单项语义，不作用于原有选中项", () => {
    const a = makeEntry("a.jpg");
    const b = makeEntry("b.jpg");
    const d = makeEntry("d.jpg");
    const { ctx, mocks } = makeRuntime({
      visibleEntries: [a, b, d],
      selectedPaths: new Set([a.path, b.path]),
    });

    const items = buildEntryContextMenu(ctx, d);
    const ads = adItems(items);

    expect(ads.map((item) => item.label)).toEqual(["标记为广告"]);
    expect(items.some((item) => item.header)).toBe(false);

    ads[0].onClick?.();

    expect(mocks.addAdMarker.mock.calls.map(([name]) => name)).toEqual([
      "d.jpg",
    ]);
    expect(mocks.pushToast).toHaveBeenCalledWith(
      "已标记「d.jpg」：进入含同名项目的目录会自动识别",
      "success",
    );
  });

  it("包含式标记命中多个选中项时只移除一次规则", () => {
    const a = makeEntry("AD_001.jpg");
    const b = makeEntry("AD_002.jpg");
    const { ctx, mocks } = makeRuntime({
      visibleEntries: [a, b],
      selectedPaths: new Set([a.path, b.path]),
      adMarkers: [marker("ad", true)],
    });

    const ads = adItems(buildEntryContextMenu(ctx, a));

    expect(ads.map((item) => item.label)).toEqual([
      "取消 2 个选中项的广告标记",
    ]);

    ads[0].onClick?.();

    expect(mocks.removeAdMarker.mock.calls.map(([pattern]) => pattern)).toEqual([
      "ad",
    ]);
    expect(mocks.pushToast).toHaveBeenCalledWith(
      "已取消 2 个选中项的广告标记",
      "info",
    );
  });

  it("单项取消会移除该名称命中的全部规则，避免取消后仍被命中", () => {
    const a = makeEntry("ad.jpg");
    const { ctx, mocks } = makeRuntime({
      visibleEntries: [a],
      selectedPaths: new Set([a.path]),
      adMarkers: [marker("ad.jpg"), marker("ad", true)],
    });

    const ads = adItems(buildEntryContextMenu(ctx, a));

    expect(ads.map((item) => item.label)).toEqual(["取消广告标记"]);

    ads[0].onClick?.();

    expect(mocks.removeAdMarker.mock.calls.map(([pattern]) => pattern)).toEqual([
      "ad.jpg",
      "ad",
    ]);
    expect(mocks.pushToast).toHaveBeenCalledWith(
      "已取消「ad.jpg」的广告标记",
      "info",
    );
  });

  it("多选中同名文件只登记一次标记", () => {
    const a = makeEntry("same.jpg", "X:\\one");
    const b = makeEntry("same.jpg", "X:\\two");
    const { ctx, mocks } = makeRuntime({
      visibleEntries: [a, b],
      selectedPaths: new Set([a.path, b.path]),
    });

    const ads = adItems(buildEntryContextMenu(ctx, a));
    expect(ads.map((item) => item.label)).toEqual(["标记 2 个选中项为广告"]);

    ads[0].onClick?.();

    expect(mocks.addAdMarker.mock.calls.map(([name]) => name)).toEqual([
      "same.jpg",
    ]);
  });
});

describe("Windows 原生右键菜单入口", () => {
  it("条目菜单紧跟在资源管理器中显示之后，并把多选路径全部交给系统菜单", () => {
    const a = makeEntry("a.jpg");
    const b = makeEntry("b.jpg");
    const { ctx, mocks } = makeRuntime({
      visibleEntries: [a, b],
      selectedPaths: new Set([a.path, b.path]),
      selectedTotalSize: 2048,
    });

    const items = buildEntryContextMenu(ctx, a);
    const labels = items.map((item) => item.label);
    const revealIndex = labels.indexOf("在资源管理器中显示");
    expect(revealIndex).toBeGreaterThan(-1);
    expect(labels[revealIndex + 1]).toBe("Windows 原生右键菜单");

    const item = items[revealIndex + 1];
    expect(item.hint).toBe("Shift+右键");
    item.onClick?.();
    expect(mocks.showWindowsContextMenu).toHaveBeenCalledWith(
      [a.path, b.path],
      false,
    );
  });

  it("文件夹菜单与空白处菜单同样提供该入口", () => {
    const { ctx, mocks } = makeRuntime({ activePath: "X:\demo" });

    const folderItems = buildFolderContextMenu(ctx, "X:\demo\sub");
    const folderItem = folderItems.find(
      (item) => item.label === "Windows 原生右键菜单",
    );
    expect(folderItem).toBeDefined();
    folderItem?.onClick?.();
    expect(mocks.showWindowsContextMenu).toHaveBeenLastCalledWith(
      ["X:\demo\sub"],
      false,
    );

    const bgItems = buildBackgroundContextMenu(ctx);
    const bgItem = bgItems.find(
      (item) => item.label === "Windows 原生右键菜单",
    );
    expect(bgItem).toBeDefined();
    bgItem?.onClick?.();
    expect(mocks.showWindowsContextMenu).toHaveBeenLastCalledWith(
      ["X:\demo"],
      false,
    );
  });

  it("空白处右键在有选中项时作用于全部选中项", () => {
    const a = makeEntry("a.jpg");
    const b = makeEntry("b.jpg");
    const { ctx, mocks } = makeRuntime({
      activePath: "X:\demo",
      visibleEntries: [a, b],
      selectedPaths: new Set([a.path, b.path]),
      selectedTotalSize: 2048,
    });

    const item = buildBackgroundContextMenu(ctx).find(
      (menuItem) => menuItem.label === "Windows 原生右键菜单",
    );
    item?.onClick?.();
    expect(mocks.showWindowsContextMenu).toHaveBeenCalledWith(
      [a.path, b.path],
      false,
    );
  });
});

function makeFolderEntry(name: string, dir = "X:\\demo"): FileEntry {
  return { ...makeEntry(name, dir), kind: "folder", ext: "" };
}

function coverHideMocks() {
  return {
    refreshFolderCovers: vi.fn(),
    hidePaths: vi.fn(),
    unhidePaths: vi.fn(),
  };
}

describe("右键菜单：刷新封面", () => {
  it("文件夹菜单：非驱动器根目录提供刷新封面并传入该路径", () => {
    const refreshFolderCovers = vi.fn();
    const { ctx } = makeRuntime({ refreshFolderCovers });
    const items = buildFolderContextMenu(ctx, "X:\\demo\\sub");
    const item = items.find((menuItem) => menuItem.label === "刷新封面");
    expect(item).toBeDefined();
    item?.onClick?.();
    expect(refreshFolderCovers).toHaveBeenCalledWith(["X:\\demo\\sub"]);
  });

  it("文件夹菜单：驱动器根目录或未提供回调时不显示", () => {
    const refreshFolderCovers = vi.fn();
    const { ctx } = makeRuntime({ refreshFolderCovers });
    expect(
      buildFolderContextMenu(ctx, "X:\\").some((menuItem) => menuItem.label === "刷新封面"),
    ).toBe(false);

    const { ctx: bare } = makeRuntime();
    expect(
      buildFolderContextMenu(bare, "X:\\demo\\sub").some(
        (menuItem) => menuItem.label === "刷新封面",
      ),
    ).toBe(false);
  });

  it("条目菜单：文件夹单选显示刷新封面，文件不显示", () => {
    const refreshFolderCovers = vi.fn();
    const folder = makeFolderEntry("album");
    const file = makeEntry("a.jpg");
    const { ctx } = makeRuntime({
      refreshFolderCovers,
      visibleEntries: [folder, file],
      selectedPaths: new Set([folder.path]),
    });

    const folderItems = buildEntryContextMenu(ctx, folder);
    const item = folderItems.find((menuItem) => menuItem.label === "刷新封面");
    expect(item).toBeDefined();
    item?.onClick?.();
    expect(refreshFolderCovers).toHaveBeenCalledWith([folder.path]);

    expect(
      buildEntryContextMenu(ctx, file).some((menuItem) => menuItem.label === "刷新封面"),
    ).toBe(false);
  });

  it("条目菜单：多选时只对文件夹生效并带数量文案", () => {
    const refreshFolderCovers = vi.fn();
    const a = makeFolderEntry("album-a");
    const b = makeFolderEntry("album-b");
    const c = makeEntry("c.jpg");
    const { ctx } = makeRuntime({
      refreshFolderCovers,
      visibleEntries: [a, b, c],
      selectedPaths: new Set([a.path, b.path, c.path]),
      selectedTotalSize: 3072,
    });

    const item = buildEntryContextMenu(ctx, a).find(
      (menuItem) => menuItem.label === "刷新所选 2 个文件夹封面",
    );
    expect(item).toBeDefined();
    item?.onClick?.();
    expect(refreshFolderCovers).toHaveBeenCalledWith([a.path, b.path]);
  });

  it("条目菜单：多选中没有文件夹时不显示刷新封面", () => {
    const refreshFolderCovers = vi.fn();
    const a = makeEntry("a.jpg");
    const b = makeEntry("b.jpg");
    const { ctx } = makeRuntime({
      refreshFolderCovers,
      visibleEntries: [a, b],
      selectedPaths: new Set([a.path, b.path]),
    });
    expect(
      buildEntryContextMenu(ctx, a).some((menuItem) => menuItem.label.includes("刷新")),
    ).toBe(false);
    expect(refreshFolderCovers).not.toHaveBeenCalled();
  });
});

describe("右键菜单：隐藏 / 取消隐藏", () => {
  it("文件夹菜单：未隐藏显示隐藏，已隐藏显示取消隐藏", () => {
    const mocks = coverHideMocks();
    const folderPath = "X:\\demo\\sub";
    const { ctx } = makeRuntime({
      ...mocks,
      isPathAppHidden: (path) => path === folderPath,
    });

    // 未隐藏
    const { ctx: visibleCtx } = makeRuntime({ ...mocks });
    const hide = buildFolderContextMenu(visibleCtx, folderPath).find(
      (menuItem) => menuItem.label === "隐藏",
    );
    expect(hide).toBeDefined();
    hide?.onClick?.();
    expect(mocks.hidePaths).toHaveBeenCalledWith([folderPath]);
    expect(visibleCtx.pushToast).toHaveBeenCalledWith(
      "已隐藏「sub」，可在设置 → 文件夹中恢复",
      "info",
    );

    // 已隐藏
    const unhide = buildFolderContextMenu(ctx, folderPath).find(
      (menuItem) => menuItem.label === "取消隐藏",
    );
    expect(unhide).toBeDefined();
    unhide?.onClick?.();
    expect(mocks.unhidePaths).toHaveBeenCalledWith([folderPath]);
    expect(ctx.pushToast).toHaveBeenCalledWith("已取消隐藏「sub」", "success");
    expect(
      buildFolderContextMenu(ctx, folderPath).some((menuItem) => menuItem.label === "隐藏"),
    ).toBe(false);
  });

  it("文件夹菜单：驱动器根目录不提供隐藏", () => {
    const mocks = coverHideMocks();
    const { ctx } = makeRuntime(mocks);
    const labels = buildFolderContextMenu(ctx, "X:\\").map((item) => item.label);
    expect(labels).not.toContain("隐藏");
    expect(labels).not.toContain("取消隐藏");
  });

  it("条目菜单：单选文件与文件夹可隐藏，混合多选统一隐藏并带数量", () => {
    const mocks = coverHideMocks();
    const folder = makeFolderEntry("album");
    const file = makeEntry("a.jpg");
    const { ctx } = makeRuntime({
      ...mocks,
      visibleEntries: [folder, file],
      selectedPaths: new Set([folder.path, file.path]),
      selectedTotalSize: 2048,
    });

    const hide = buildEntryContextMenu(ctx, folder).find(
      (menuItem) => menuItem.label === "隐藏所选 2 个项目",
    );
    expect(hide).toBeDefined();
    hide?.onClick?.();
    expect(mocks.hidePaths).toHaveBeenCalledWith([folder.path, file.path]);
    expect(ctx.pushToast).toHaveBeenCalledWith(
      "已隐藏 2 个项目，可在设置 → 文件夹中恢复",
      "info",
    );
  });

  it("条目菜单：全部已隐藏的多选提供取消隐藏并作用于全部", () => {
    const mocks = coverHideMocks();
    const a = makeEntry("a.jpg");
    const b = makeFolderEntry("album");
    const { ctx } = makeRuntime({
      ...mocks,
      visibleEntries: [a, b],
      selectedPaths: new Set([a.path, b.path]),
      selectedTotalSize: 2048,
      isPathAppHidden: () => true,
    });

    const items = buildEntryContextMenu(ctx, a);
    const unhide = items.find(
      (menuItem) => menuItem.label === "取消隐藏所选 2 个项目",
    );
    expect(unhide).toBeDefined();
    unhide?.onClick?.();
    expect(mocks.unhidePaths).toHaveBeenCalledWith([a.path, b.path]);
    expect(mocks.hidePaths).not.toHaveBeenCalled();
    expect(ctx.pushToast).toHaveBeenCalledWith("已取消隐藏 2 个项目", "success");
    expect(items.some((menuItem) => menuItem.label.startsWith("隐藏所选"))).toBe(false);
  });

  it("条目菜单：部分已隐藏的多选仍显示隐藏；未提供回调时不显示入口", () => {
    const mocks = coverHideMocks();
    const a = makeEntry("a.jpg");
    const b = makeEntry("b.jpg");
    const { ctx } = makeRuntime({
      ...mocks,
      visibleEntries: [a, b],
      selectedPaths: new Set([a.path, b.path]),
      isPathAppHidden: (path) => path === a.path,
    });
    const hide = buildEntryContextMenu(ctx, a).find(
      (menuItem) => menuItem.label === "隐藏所选 2 个项目",
    );
    expect(hide).toBeDefined();

    const { ctx: bare } = makeRuntime({
      visibleEntries: [a],
      isPathAppHidden: () => true,
    });
    const labels = buildEntryContextMenu(bare, a).map((item) => item.label);
    expect(labels).not.toContain("隐藏");
    expect(labels).not.toContain("取消隐藏");
  });

  it("最近访问菜单支持大小写与斜杠归一化的单条移除", () => {
    const { ctx } = makeRuntime({
      recentFolders: ["X:\\展示\\绯英", "X:\\展示\\织女"],
    });
    const items = buildFolderContextMenu(ctx, "x:\\展示\\绯英\\");
    const remove = items.find((item) => item.label === "从最近访问移除");
    expect(remove).toBeDefined();
    remove?.onClick?.();
    expect(ctx.removeRecentFolder).toHaveBeenCalledWith("x:\\展示\\绯英\\");
  });
});
