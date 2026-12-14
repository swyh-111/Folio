import { describe, expect, it } from "vitest";
import {
  HOME_PATH,
  type ExplorerTab,
  type FolderStat,
} from "../../types/fs";
import {
  FOLDER_STATS_MAX_ENTRIES,
  applyHistoryStep,
  createTab,
  filterScopePathFor,
  insertTabAfter,
  mergeFolderStats,
  nextTabId,
  pruneFolderStats,
  pushHistoryEntry,
  pushHistoryFromTab,
  resolveFilterForPath,
  selectTabAfterClose,
  selectTabAfterCloseToRight,
  stepHistory,
} from "../tabNavigation";

function makeTab(overrides: Partial<ExplorerTab> = {}): ExplorerTab {
  return {
    id: "tab_a",
    leftParentPath: HOME_PATH,
    activePath: HOME_PATH,
    history: [{ leftParentPath: HOME_PATH, activePath: HOME_PATH }],
    historyIndex: 0,
    typeFilter: "all",
    filterScopePath: null,
    searchQuery: "",
    viewMode: "square",
    scrollTop: 0,
    ...overrides,
  };
}

function makeStat(index: number): FolderStat {
  return {
    path: `C:\\stats\\f${index}`,
    size: index,
    file_count: 1,
    approximate: false,
  };
}

describe("resolveFilterForPath", () => {
  it("typeFilter 为 all 时始终回落 all/null", () => {
    expect(
      resolveFilterForPath(
        { typeFilter: "all", filterScopePath: "C:\\Photos" },
        "C:\\Photos\\2024",
      ),
    ).toEqual({ typeFilter: "all", filterScopePath: null });
  });

  it("停留在作用域根时保留筛选", () => {
    expect(
      resolveFilterForPath(
        { typeFilter: "image", filterScopePath: "C:\\Photos" },
        "C:\\Photos",
      ),
    ).toEqual({ typeFilter: "image", filterScopePath: "C:\\Photos" });
  });

  it("进入作用域子目录时保留筛选（大小写与斜杠不敏感）", () => {
    expect(
      resolveFilterForPath(
        { typeFilter: "video", filterScopePath: "C:\\Photos" },
        "c:/photos/2024/trip",
      ),
    ).toEqual({ typeFilter: "video", filterScopePath: "C:\\Photos" });
  });

  it("离开作用域子树时自动回落 all", () => {
    expect(
      resolveFilterForPath(
        { typeFilter: "image", filterScopePath: "C:\\Photos" },
        "C:\\Photos2\\2024",
      ),
    ).toEqual({ typeFilter: "all", filterScopePath: null });
  });

  it("返回主页或作用域缺失时回落 all", () => {
    expect(
      resolveFilterForPath(
        { typeFilter: "image", filterScopePath: "C:\\Photos" },
        HOME_PATH,
      ),
    ).toEqual({ typeFilter: "all", filterScopePath: null });
    expect(
      resolveFilterForPath({ typeFilter: "image", filterScopePath: null }, "C:\\Photos"),
    ).toEqual({ typeFilter: "all", filterScopePath: null });
  });
});

describe("filterScopePathFor", () => {
  it("all 不建立作用域", () => {
    expect(filterScopePathFor("all", "C:\\Photos")).toBeNull();
  });

  it("类型筛选记录当前非主页目录作为作用域根", () => {
    expect(filterScopePathFor("image", "C:\\Photos")).toBe("C:\\Photos");
    expect(filterScopePathFor("image", HOME_PATH)).toBeNull();
  });
});

describe("createTab", () => {
  it("缺省落在主页，并带单条历史", () => {
    const tab = createTab({ id: "tab_new", viewMode: "justified" });
    expect(tab).toMatchObject({
      id: "tab_new",
      activePath: HOME_PATH,
      leftParentPath: HOME_PATH,
      typeFilter: "all",
      filterScopePath: null,
      searchQuery: "",
      viewMode: "justified",
      scrollTop: 0,
    });
    expect(tab.history).toEqual([
      { leftParentPath: HOME_PATH, activePath: HOME_PATH },
    ]);
    expect(tab.historyIndex).toBe(0);
  });

  it("显式目录与左树根分别落位", () => {
    const tab = createTab({
      id: "tab_x",
      activePath: "C:\\Photos\\2024",
      leftParentPath: "C:\\Photos",
      viewMode: "list",
    });
    expect(tab.activePath).toBe("C:\\Photos\\2024");
    expect(tab.leftParentPath).toBe("C:\\Photos");
    expect(tab.history).toEqual([
      { leftParentPath: "C:\\Photos", activePath: "C:\\Photos\\2024" },
    ]);
  });
});

describe("pushHistoryEntry", () => {
  it("在末尾追加并推进索引", () => {
    const tab = makeTab();
    const next = pushHistoryEntry(tab, {
      leftParentPath: "C:\\Photos",
      activePath: "C:\\Photos\\2024",
    });
    expect(next.history).toHaveLength(2);
    expect(next.historyIndex).toBe(1);
    expect(next.history[1].activePath).toBe("C:\\Photos\\2024");
    // 原标签状态不可被修改
    expect(tab.history).toHaveLength(1);
  });

  it("在历史中间导航时截断前进分支", () => {
    const tab = makeTab({
      history: [
        { leftParentPath: "C:\\", activePath: "C:\\A" },
        { leftParentPath: "C:\\A", activePath: "C:\\A\\B" },
        { leftParentPath: "C:\\A", activePath: "C:\\A\\C" },
      ],
      historyIndex: 1,
    });
    const next = pushHistoryEntry(tab, {
      leftParentPath: "C:\\A\\B",
      activePath: "C:\\A\\B\\D",
    });
    expect(next.history.map((item) => item.activePath)).toEqual([
      "C:\\A",
      "C:\\A\\B",
      "C:\\A\\B\\D",
    ]);
    expect(next.historyIndex).toBe(2);
  });

  it("recordHistory=false 时保持原栈与索引", () => {
    const tab = makeTab({ historyIndex: 0 });
    const next = pushHistoryEntry(
      tab,
      { leftParentPath: "C:\\X", activePath: "C:\\X" },
      false,
    );
    expect(next.history).toBe(tab.history);
    expect(next.historyIndex).toBe(0);
  });
});

describe("stepHistory / applyHistoryStep", () => {
  const history = [
    { leftParentPath: "C:\\", activePath: "C:\\A" },
    { leftParentPath: "C:\\A", activePath: "C:\\A\\B" },
    { leftParentPath: "C:\\A", activePath: "C:\\A\\C" },
  ];

  it("后退返回前一条并重新解析筛选作用域", () => {
    const tab = makeTab({
      history,
      historyIndex: 2,
      typeFilter: "image",
      filterScopePath: "C:\\A\\B",
    });
    const step = stepHistory(tab, -1);
    expect(step).not.toBeNull();
    expect(step?.index).toBe(1);
    expect(step?.entry.activePath).toBe("C:\\A\\B");
    expect(step?.resolution).toEqual({
      typeFilter: "image",
      filterScopePath: "C:\\A\\B",
    });

    const applied = applyHistoryStep(tab, step!, 321);
    expect(applied.historyIndex).toBe(1);
    expect(applied.activePath).toBe("C:\\A\\B");
    expect(applied.leftParentPath).toBe("C:\\A");
    expect(applied.scrollTop).toBe(321);
  });

  it("前进回到后一条；目标离开筛选子树时自动回落 all", () => {
    const tab = makeTab({
      history,
      historyIndex: 0,
      typeFilter: "image",
      filterScopePath: "C:\\A\\B",
    });
    const step = stepHistory(tab, 1);
    expect(step?.index).toBe(1);
    expect(step?.resolution.typeFilter).toBe("image");

    const away = applyHistoryStep(
      makeTab({
        history,
        historyIndex: 1,
        typeFilter: "image",
        filterScopePath: "C:\\A\\B",
      }),
      stepHistory(
        makeTab({
          history,
          historyIndex: 1,
          typeFilter: "image",
          filterScopePath: "C:\\A\\B",
        }),
        1,
      )!,
      0,
    );
    expect(away.activePath).toBe("C:\\A\\C");
    expect(away.typeFilter).toBe("all");
    expect(away.filterScopePath).toBeNull();
  });

  it("历史边界返回 null", () => {
    expect(stepHistory(makeTab({ history, historyIndex: 0 }), -1)).toBeNull();
    expect(stepHistory(makeTab({ history, historyIndex: 2 }), 1)).toBeNull();
  });
});

describe("pushHistoryFromTab", () => {
  const O = "O:\\";
  const SUB = "O:\\\\作品\\\\林星阑";

  function push(
    tab: ExplorerTab,
    entry: { leftParentPath: string; activePath: string },
  ) {
    const historyUpdate = pushHistoryFromTab(tab, entry);
    return makeTab({ ...tab, ...historyUpdate, ...entry, searchQuery: "" });
  }

  it("离开搜索结果页时把搜索页补记为一条历史", () => {
    // Home -> O:\ -> 搜索 -> 进入子文件夹
    const atHome = makeTab();
    const atO = push(atHome, { leftParentPath: O, activePath: O });
    const searching = makeTab({ ...atO, searchQuery: " 林星阑 " });
    const inSub = push(searching, { leftParentPath: O, activePath: SUB });

    expect(inSub.history).toEqual([
      { leftParentPath: HOME_PATH, activePath: HOME_PATH },
      { leftParentPath: O, activePath: O, searchQuery: "" },
      { leftParentPath: O, activePath: O, searchQuery: "林星阑" },
      { leftParentPath: O, activePath: SUB, searchQuery: "" },
    ]);
    expect(inSub.historyIndex).toBe(3);
    // 输入状态不可被修改
    expect(searching.history).toHaveLength(2);
  });

  it("无搜索词时与 pushHistoryEntry 行为一致", () => {
    const tab = makeTab();
    const next = pushHistoryFromTab(tab, {
      leftParentPath: "C:\\Photos",
      activePath: "C:\\Photos\\2024",
    });
    expect(next.history).toEqual([
      { leftParentPath: HOME_PATH, activePath: HOME_PATH },
      { leftParentPath: "C:\\Photos", activePath: "C:\\Photos\\2024", searchQuery: "" },
    ]);
    expect(next.historyIndex).toBe(1);
  });

  it("栈顶已是同目录同搜索词时不重复补记", () => {
    const entry = { leftParentPath: O, activePath: O, searchQuery: "林星阑" };
    const tab = makeTab({
      leftParentPath: O,
      activePath: O,
      searchQuery: "林星阑",
      history: [{ leftParentPath: HOME_PATH, activePath: HOME_PATH }, entry],
      historyIndex: 1,
    });
    const next = pushHistoryFromTab(tab, { leftParentPath: O, activePath: SUB });
    expect(next.history).toHaveLength(3);
    expect(next.history[1]).toBe(entry);
  });

  it("recordHistory=false 时保持原栈与索引", () => {
    const tab = makeTab({ activePath: O, leftParentPath: O, searchQuery: "林星阑" });
    const next = pushHistoryFromTab(
      tab,
      { leftParentPath: O, activePath: SUB },
      false,
    );
    expect(next.history).toBe(tab.history);
    expect(next.historyIndex).toBe(0);
  });
});

describe("搜索词随历史前进 / 后退保留与恢复", () => {
  const O = "O:\\";
  const SUB = "O:\\\\作品\\\\林星阑";
  const history = [
    { leftParentPath: HOME_PATH, activePath: HOME_PATH, searchQuery: "" },
    { leftParentPath: O, activePath: O, searchQuery: "" },
    { leftParentPath: O, activePath: O, searchQuery: "林星阑" },
    { leftParentPath: O, activePath: SUB, searchQuery: "" },
  ];

  function back(tab: ExplorerTab): ExplorerTab {
    const step = stepHistory(tab, -1);
    expect(step).not.toBeNull();
    return applyHistoryStep(tab, step!, 0);
  }

  function forward(tab: ExplorerTab): ExplorerTab {
    const step = stepHistory(tab, 1);
    expect(step).not.toBeNull();
    return applyHistoryStep(tab, step!, 0);
  }

  it("多步后退：子文件夹 -> 搜索结果 -> 普通目录 -> 主页", () => {
    let tab = makeTab({ history, historyIndex: 3 });

    tab = back(tab);
    expect(tab.activePath).toBe(O);
    expect(tab.searchQuery).toBe("林星阑");
    expect(tab.historyIndex).toBe(2);

    tab = back(tab);
    expect(tab.activePath).toBe(O);
    expect(tab.searchQuery).toBe("");

    tab = back(tab);
    expect(tab.activePath).toBe(HOME_PATH);
    expect(tab.searchQuery).toBe("");
    expect(tab.historyIndex).toBe(0);
    expect(stepHistory(tab, -1)).toBeNull();
  });

  it("前进逐步恢复：普通目录 -> 搜索结果 -> 子文件夹", () => {
    let tab = makeTab({ history, historyIndex: 0 });

    tab = forward(tab);
    expect(tab.activePath).toBe(O);
    expect(tab.searchQuery).toBe("");

    tab = forward(tab);
    expect(tab.activePath).toBe(O);
    expect(tab.searchQuery).toBe("林星阑");

    tab = forward(tab);
    expect(tab.activePath).toBe(SUB);
    expect(tab.searchQuery).toBe("");
    expect(stepHistory(tab, 1)).toBeNull();
  });

  it("旧格式历史条目（无 searchQuery）恢复为空搜索", () => {
    const tab = makeTab({
      history: [
        { leftParentPath: HOME_PATH, activePath: HOME_PATH },
        { leftParentPath: "C:\\A", activePath: "C:\\A\\B" },
      ],
      historyIndex: 1,
      searchQuery: "林星阑",
    });
    expect(back(tab).searchQuery).toBe("");
  });
});

describe("folderStats 容量裁剪", () => {
  it("未超过 2000 条时原样返回", () => {
    const stats: Record<string, FolderStat> = {};
    for (let i = 0; i < FOLDER_STATS_MAX_ENTRIES; i += 1) {
      stats[`C:\\stats\\f${i}`] = makeStat(i);
    }
    expect(pruneFolderStats(stats)).toBe(stats);
  });

  it("超过 2000 条时淘汰最旧插入顺序的条目", () => {
    const stats: Record<string, FolderStat> = {};
    for (let i = 0; i < FOLDER_STATS_MAX_ENTRIES; i += 1) {
      stats[`C:\\stats\\f${i}`] = makeStat(i);
    }
    stats["C:\\stats\\new"] = { ...makeStat(9999), path: "C:\\stats\\new" };

    const pruned = pruneFolderStats(stats);
    expect(Object.keys(pruned)).toHaveLength(FOLDER_STATS_MAX_ENTRIES);
    expect(pruned["C:\\stats\\f0"]).toBeUndefined();
    expect(pruned["C:\\stats\\new"]).toBeDefined();
  });

  it("merge 更新已有条目会移到末尾，不会误淘汰", () => {
    const stats: Record<string, FolderStat> = {};
    for (let i = 0; i < FOLDER_STATS_MAX_ENTRIES; i += 1) {
      stats[`C:\\stats\\f${i}`] = makeStat(i);
    }
    const updated = { ...makeStat(0), size: 123456 };
    const merged = mergeFolderStats(stats, [updated]);
    const keys = Object.keys(merged);
    expect(keys).toHaveLength(FOLDER_STATS_MAX_ENTRIES);
    expect(keys[keys.length - 1]).toBe("C:\\stats\\f0");
    expect(merged["C:\\stats\\f0"].size).toBe(123456);
  });

  it("merge 新条目超过上限时淘汰最旧条目", () => {
    const stats: Record<string, FolderStat> = {};
    for (let i = 0; i < FOLDER_STATS_MAX_ENTRIES; i += 1) {
      stats[`C:\\stats\\f${i}`] = makeStat(i);
    }
    const merged = mergeFolderStats(stats, [
      { ...makeStat(9999), path: "C:\\stats\\new" },
    ]);
    expect(Object.keys(merged)).toHaveLength(FOLDER_STATS_MAX_ENTRIES);
    expect(merged["C:\\stats\\f0"]).toBeUndefined();
    expect(merged["C:\\stats\\new"]).toBeDefined();
  });

  it("支持自定义上限，便于小规模单测", () => {
    const stats = {
      a: { ...makeStat(1), path: "a" },
      b: { ...makeStat(2), path: "b" },
      c: { ...makeStat(3), path: "c" },
    };
    const merged = mergeFolderStats(stats, [{ ...makeStat(4), path: "d" }], 3);
    expect(Object.keys(merged)).toEqual(["b", "c", "d"]);
  });
});

describe("selectTabAfterClose", () => {
  const tabs = [makeTab({ id: "a" }), makeTab({ id: "b" }), makeTab({ id: "c" })];

  it("关闭激活的中间标签时优先接管右侧标签", () => {
    const result = selectTabAfterClose(tabs, "b", "b");
    expect(result?.remaining.map((tab) => tab.id)).toEqual(["a", "c"]);
    expect(result?.nextActiveTabId).toBe("c");
  });

  it("关闭激活的最后一个标签时接管左侧标签", () => {
    const result = selectTabAfterClose(tabs, "c", "c");
    expect(result?.remaining.map((tab) => tab.id)).toEqual(["a", "b"]);
    expect(result?.nextActiveTabId).toBe("b");
  });

  it("关闭非激活标签时保持当前激活标签", () => {
    const result = selectTabAfterClose(tabs, "a", "b");
    expect(result?.remaining.map((tab) => tab.id)).toEqual(["a", "c"]);
    expect(result?.nextActiveTabId).toBeNull();
  });

  it("只剩一个标签或目标不存在时拒绝关闭", () => {
    expect(selectTabAfterClose([makeTab({ id: "only" })], "only", "only")).toBeNull();
    expect(selectTabAfterClose(tabs, "a", "missing")).toBeNull();
  });
});

describe("selectTabAfterCloseToRight", () => {
  const tabs = [makeTab({ id: "a" }), makeTab({ id: "b" }), makeTab({ id: "c" })];

  it("当前激活标签在右侧时切换到锚点", () => {
    const result = selectTabAfterCloseToRight(tabs, "a", "c");
    expect(result?.remaining.map((tab) => tab.id)).toEqual(["a"]);
    expect(result?.nextActiveTabId).toBe("a");
  });

  it("当前激活标签在保留范围内时不切换", () => {
    const result = selectTabAfterCloseToRight(tabs, "b", "a");
    expect(result?.remaining.map((tab) => tab.id)).toEqual(["a", "b"]);
    expect(result?.nextActiveTabId).toBeNull();
  });

  it("锚点已是最后一个或不存在时无操作", () => {
    expect(selectTabAfterCloseToRight(tabs, "c", "a")).toBeNull();
    expect(selectTabAfterCloseToRight(tabs, "missing", "a")).toBeNull();
  });
});

describe("insertTabAfter / nextTabId", () => {
  const tabs = [makeTab({ id: "a" }), makeTab({ id: "b" }), makeTab({ id: "c" })];

  it("在锚点后插入复制标签", () => {
    const copy = makeTab({ id: "copy" });
    expect(insertTabAfter(tabs, "a", copy).map((tab) => tab.id)).toEqual([
      "a",
      "copy",
      "b",
      "c",
    ]);
    expect(insertTabAfter(tabs, "missing", copy).map((tab) => tab.id)).toEqual([
      "a",
      "b",
      "c",
      "copy",
    ]);
  });

  it("循环切换支持前后越界回绕", () => {
    expect(nextTabId(tabs, "c", 1)).toBe("a");
    expect(nextTabId(tabs, "a", -1)).toBe("c");
    expect(nextTabId([makeTab({ id: "only" })], "only", 1)).toBeNull();
  });
});
