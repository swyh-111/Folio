import { isPathWithinScope } from "../lib/pathScope";
import {
  HOME_PATH,
  type ExplorerTab,
  type FolderStat,
  type TypeFilter,
  type ViewMode,
} from "../types/fs";

/**
 * 标签页 / 历史栈 / 筛选作用域 / 文件夹统计缓存的纯函数状态机。
 *
 * 抽离原则：不依赖 React、不读写 DOM、不调用 Tauri IPC。
 * useExplorerStore 只负责把这些结果塞进 setState，因此相同输入必然得到相同输出，
 * 可被 Vitest 直接覆盖。
 */

/**
 * 长会话中文件夹统计缓存上限，超过后按最旧插入顺序淘汰。
 * 大目录（2000 个文件夹）来回滚动时不能把前面的封面缓存挤掉重算，
 * 因此从 600 放宽到 2000。
 */
export const FOLDER_STATS_MAX_ENTRIES = 2000;

export interface TabHistoryEntry {
  leftParentPath: string;
  activePath: string;
  /** 该历史位置激活的搜索词；缺省 / 空串表示普通列表 */
  searchQuery?: string;
}

export interface FilterResolution {
  typeFilter: TypeFilter;
  filterScopePath: string | null;
}

export function makeTabId(): string {
  return `tab_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export interface CreateTabParams {
  /** 显式 id（测试/复制场景）；缺省时生成新 id */
  id?: string;
  activePath?: string;
  leftParentPath?: string;
  viewMode: ViewMode;
}

/** 新建标签页的初始状态：单条历史、无筛选、无搜索。 */
export function createTab(params: CreateTabParams): ExplorerTab {
  const activePath = params.activePath ?? HOME_PATH;
  const leftParentPath = params.leftParentPath ?? activePath;
  return {
    id: params.id ?? makeTabId(),
    leftParentPath,
    activePath,
    history: [{ leftParentPath, activePath }],
    historyIndex: 0,
    typeFilter: "all",
    filterScopePath: null,
    searchQuery: "",
    viewMode: params.viewMode,
    scrollTop: 0,
  };
}

/**
 * 筛选作用域规则：
 * - 当前不是类型筛选 → 一律 all/null
 * - 目标路径仍在 filterScopePath 子树内 → 保留筛选与作用域
 * - 离开子树 / 回到主页 / 作用域缺失 → 自动回落 all
 */
export function resolveFilterForPath(
  tab: Pick<ExplorerTab, "typeFilter" | "filterScopePath">,
  nextPath: string,
): FilterResolution {
  if (tab.typeFilter === "all") {
    return { typeFilter: "all", filterScopePath: null };
  }
  if (
    tab.filterScopePath &&
    isPathWithinScope(nextPath, tab.filterScopePath, HOME_PATH)
  ) {
    return { typeFilter: tab.typeFilter, filterScopePath: tab.filterScopePath };
  }
  return { typeFilter: "all", filterScopePath: null };
}

/** 切换类型筛选时记录新的作用域根；主页与 all 不建立作用域。 */
export function filterScopePathFor(
  nextFilter: TypeFilter,
  activePath: string,
): string | null {
  if (nextFilter === "all") return null;
  return activePath && activePath !== HOME_PATH ? activePath : null;
}

export interface HistoryUpdate {
  history: TabHistoryEntry[];
  historyIndex: number;
}

/**
 * 推进历史栈。`recordHistory=false` 时（刷新 / keepGeneration）保持原栈不变；
 * 正常导航会先截断当前索引之后的前进分支，再追加新条目。
 */
export function pushHistoryEntry(
  tab: Pick<ExplorerTab, "history" | "historyIndex">,
  entry: TabHistoryEntry,
  recordHistory = true,
): HistoryUpdate {
  if (!recordHistory) {
    return { history: tab.history, historyIndex: tab.historyIndex };
  }
  const sliced = tab.history.slice(0, tab.historyIndex + 1);
  const history = [...sliced, entry];
  return { history, historyIndex: history.length - 1 };
}

/**
 * 推进历史栈并保留搜索结果页：离开有搜索词的位置前，先把「当前目录 + 搜索词」
 * 补记为一条历史，这样后退能先回到搜索结果，再退回普通列表。
 * 当前栈顶已经是同一目录、同一搜索词时不重复补记。
 */
export function pushHistoryFromTab(
  tab: Pick<
    ExplorerTab,
    "historyIndex" | "leftParentPath" | "activePath" | "searchQuery"
  > & { history: TabHistoryEntry[] },
  nextEntry: TabHistoryEntry,
  recordHistory = true,
): HistoryUpdate {
  if (!recordHistory) {
    return { history: tab.history, historyIndex: tab.historyIndex };
  }
  const sliced = tab.history.slice(0, tab.historyIndex + 1);
  const curQuery = tab.searchQuery.trim();
  if (curQuery !== "") {
    const last = sliced[sliced.length - 1];
    if (
      !last ||
      (last.searchQuery ?? "").trim() !== curQuery ||
      last.activePath !== tab.activePath
    ) {
      sliced.push({
        leftParentPath: tab.leftParentPath,
        activePath: tab.activePath,
        searchQuery: curQuery,
      });
    }
  }
  sliced.push({ ...nextEntry, searchQuery: nextEntry.searchQuery ?? "" });
  return { history: sliced, historyIndex: sliced.length - 1 };
}

export interface HistoryStep {
  index: number;
  entry: TabHistoryEntry;
  resolution: FilterResolution;
}

/** 计算后退（delta=-1）/ 前进（delta=1）的目标；越界返回 null。 */
export function stepHistory(
  // ExplorerTab.history 的声明类型尚未包含 searchQuery，这里按更精确的条目类型接收
  tab: Pick<ExplorerTab, "typeFilter" | "filterScopePath" | "historyIndex"> & {
    history: TabHistoryEntry[];
  },
  delta: -1 | 1,
): HistoryStep | null {
  const targetIndex = tab.historyIndex + delta;
  if (targetIndex < 0 || targetIndex >= tab.history.length) return null;
  const entry = tab.history[targetIndex];
  if (!entry) return null;
  return {
    index: targetIndex,
    entry,
    resolution: resolveFilterForPath(tab, entry.activePath),
  };
}

/** 把一次历史步进应用到最新标签状态，并恢复该目录的滚动位置。 */
export function applyHistoryStep(
  tab: ExplorerTab,
  step: HistoryStep,
  scrollTop: number,
): ExplorerTab {
  return {
    ...tab,
    historyIndex: step.index,
    leftParentPath: step.entry.leftParentPath,
    activePath: step.entry.activePath,
    searchQuery: step.entry.searchQuery ?? "",
    typeFilter: step.resolution.typeFilter,
    filterScopePath: step.resolution.filterScopePath,
    scrollTop,
  };
}

/** 只做容量裁剪；未超限时原样返回，避免无意义复制。 */
export function pruneFolderStats(
  stats: Record<string, FolderStat>,
  maxEntries = FOLDER_STATS_MAX_ENTRIES,
): Record<string, FolderStat> {
  const keys = Object.keys(stats);
  if (keys.length <= maxEntries) return stats;
  const next = { ...stats };
  for (let i = 0; i < keys.length - maxEntries; i += 1) {
    delete next[keys[i]];
  }
  return next;
}

/**
 * 合并后台返回的文件夹统计：已存在的条目先 delete 再赋值，移动到对象末尾，
 * 因此对象键顺序就是「最近更新」顺序；超过上限（默认 2000 条）时淘汰最久未更新的条目。
 */
export function mergeFolderStats(
  prev: Record<string, FolderStat>,
  stats: FolderStat[],
  maxEntries = FOLDER_STATS_MAX_ENTRIES,
): Record<string, FolderStat> {
  const next: Record<string, FolderStat> = { ...prev };
  for (const stat of stats) {
    delete next[stat.path];
    next[stat.path] = stat;
  }
  return pruneFolderStats(next, maxEntries);
}

export interface TabCloseSelection {
  remaining: ExplorerTab[];
  /** 关闭的是当前激活标签时，需要切换到的标签 id；否则为 null */
  nextActiveTabId: string | null;
}

/**
 * 关闭单个标签的激活选择：
 * - 关闭非激活标签：保持当前激活标签
 * - 关闭激活标签：优先接管右侧标签，没有右侧则接管左侧
 * - 只剩一个标签：拒绝关闭
 */
export function selectTabAfterClose(
  tabs: ExplorerTab[],
  activeTabId: string,
  closingTabId: string,
): TabCloseSelection | null {
  if (tabs.length <= 1) return null;
  const idx = tabs.findIndex((tab) => tab.id === closingTabId);
  if (idx < 0) return null;
  const remaining = tabs.filter((tab) => tab.id !== closingTabId);
  if (closingTabId !== activeTabId) {
    return { remaining, nextActiveTabId: null };
  }
  const nextActive = remaining[Math.min(idx, remaining.length - 1)] ?? null;
  return { remaining, nextActiveTabId: nextActive?.id ?? null };
}

export interface TabCloseRightSelection {
  remaining: ExplorerTab[];
  /** 当前激活标签被一并关闭时，需要切换到的标签 id；否则为 null */
  nextActiveTabId: string | null;
}

/** 关闭目标标签右侧的全部标签；目标本身永远保留。 */
export function selectTabAfterCloseToRight(
  tabs: ExplorerTab[],
  anchorTabId: string,
  activeTabId: string,
): TabCloseRightSelection | null {
  const idx = tabs.findIndex((tab) => tab.id === anchorTabId);
  if (idx < 0 || idx === tabs.length - 1) return null;
  const remaining = tabs.slice(0, idx + 1);
  const stillActive = remaining.some((tab) => tab.id === activeTabId);
  return {
    remaining,
    nextActiveTabId: stillActive ? null : remaining[remaining.length - 1].id,
  };
}

/** 在锚点标签后插入（复制标签用）；锚点不存在时追加到末尾。 */
export function insertTabAfter(
  tabs: ExplorerTab[],
  anchorTabId: string,
  tab: ExplorerTab,
): ExplorerTab[] {
  const idx = tabs.findIndex((item) => item.id === anchorTabId);
  if (idx < 0) return [...tabs, tab];
  const next = [...tabs];
  next.splice(idx + 1, 0, tab);
  return next;
}

/** Ctrl+Tab / Ctrl+Shift+Tab 的循环切换目标；只有一个标签时返回 null。 */
export function nextTabId(
  tabs: ExplorerTab[],
  activeTabId: string,
  delta: -1 | 1,
): string | null {
  if (tabs.length <= 1) return null;
  const idx = tabs.findIndex((tab) => tab.id === activeTabId);
  const nextIdx = (idx + delta + tabs.length) % tabs.length;
  return tabs[nextIdx]?.id ?? null;
}
