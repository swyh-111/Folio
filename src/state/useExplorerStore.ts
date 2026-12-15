import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as api from "../lib/api";
import {
  pruneDeletedPathRecord,
  pruneDeletedPathSet,
  pruneDeletedPaths,
  pruneDirCacheMap,
} from "../lib/deletedPathCleanup";
import { t as tr } from "../lib/i18n";
import { getBaseName } from "../lib/layout";
import {
  compactRecentFolders,
  recordRecentFolderPath,
  removeRecentFolderPath,
} from "../lib/recentFolders";
import { resolveSearchFetchAction } from "../lib/searchScope";
import {
  exportSettingsSnapshot,
  parseSettingsSnapshot,
} from "../lib/settingsBackup";
import {
  VIEWER_INPUT_CHANGED_EVENT,
  exportAllViewerInputBindings,
  importAllViewerInputBindings,
  resetAllViewerInputBindings,
} from "../lib/viewerInput";
import {
  DEFAULT_IMAGE_FILTER,
  DEFAULT_SETTINGS,
  HOME_PATH,
  type AdMarker,
  type AppSettings,
  type ClipboardState,
  type ConflictMode,
  type DirectoryListing,
  type ExplorerTab,
  type FileEntry,
  type FolderEntry,
  type FolderSortPref,
  type FolderSortScope,
  type FolderViewMode,
  type ImageFilterSettings,
  type QuickLocation,
  type SortField,
  type SortOrder,
  type ThemePreference,
  type ToastMessage,
  type TypeFilter,
  type TypeViewPresets,
  type UndoRecord,
  type ViewMode,
} from "../types/fs";
import {
  applySettingsCssVars,
  applyThemeAttr,
  loadInitialSettings,
  readStorage,
  writeStorage,
} from "./storage";
import { useFolderStats } from "./useFolderStats";
import { useOperationQueue } from "./useOperationQueue";
import {
  applyHistoryStep,
  createTab,
  filterScopePathFor,
  insertTabAfter,
  makeTabId,
  nextTabId,
  pushHistoryFromTab,
  resolveFilterForPath,
  selectTabAfterClose,
  selectTabAfterCloseToRight,
  stepHistory,
} from "./tabNavigation";

/** 每个标签页、每个目录单独记滚动位置：点进子目录再返回时能回到原处 */
function scrollKey(tabId: string, path: string): string {
  return `${tabId}::${path.toLowerCase()}`;
}

const DIR_CACHE_MAX_ENTRIES = 40;

function dirCacheKey(
  path: string,
  filter: TypeFilter,
  showHidden: boolean,
  query = "",
): string {
  return `${path.trim().replace(/[\\/]+$/, "").toLowerCase()}::${filter}::${showHidden ? 1 : 0}::${query.trim().toLowerCase()}`;
}

function lruGet<V>(map: Map<string, V>, key: string): V | undefined {
  const val = map.get(key);
  if (val !== undefined) {
    map.delete(key);
    map.set(key, val);
  }
  return val;
}

function lruSet<V>(map: Map<string, V>, key: string, value: V, max = DIR_CACHE_MAX_ENTRIES) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

/** 软件内隐藏路径的比较键：Windows 下大小写不敏感，并忽略尾部斜杠（`C:\A\` 与 `c:\a` 视为同一条） */
export function hiddenPathKey(raw: string): string {
  return raw.replace(/[\\/]+$/, "").toLowerCase();
}

const MAX_FOLDER_SORT_PREFS = 512;

/** 文件夹独立排序缓存键：统一反斜杠、去尾斜杠、转小写 */
export function folderSortKey(raw: string): string {
  return raw.trim().replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
}

/** 按排序作用域解析当前目录实际生效的排序规则 */
export function resolveEffectiveSort(
  scope: FolderSortScope,
  prefs: Record<string, FolderSortPref>,
  activePath: string,
  globalField: SortField,
  globalOrder: SortOrder,
): { field: SortField; order: SortOrder; isCustom: boolean } {
  if (scope === "per_folder" && activePath && activePath !== HOME_PATH) {
    const key = folderSortKey(activePath);
    const custom = key ? prefs[key] : undefined;
    if (custom) {
      return { field: custom.field, order: custom.order, isCustom: true };
    }
  }
  return { field: globalField, order: globalOrder, isCustom: false };
}

/** 更新某文件夹的独立排序，保持最新写入在末尾并按上限裁剪最久未用的条目 */
export function updateFolderSortPrefsMap(
  prefs: Record<string, FolderSortPref>,
  folderPath: string,
  field: SortField,
  order: SortOrder,
): Record<string, FolderSortPref> {
  const key = folderSortKey(folderPath);
  if (!key) return prefs;
  const next: Record<string, FolderSortPref> = {};
  for (const [k, v] of Object.entries(prefs)) {
    if (k !== key) next[k] = v;
  }
  next[key] = { field, order };
  const keys = Object.keys(next);
  if (keys.length > MAX_FOLDER_SORT_PREFS) {
    const drop = keys.length - MAX_FOLDER_SORT_PREFS;
    for (let i = 0; i < drop; i += 1) {
      delete next[keys[i]];
    }
  }
  return next;
}

/** 把路径去重后追加到隐藏列表；保持原有顺序，新条目按传入顺序排在末尾 */
export function addHiddenPaths(list: string[], paths: string[]): string[] {
  const known = new Set(list.map(hiddenPathKey));
  const next = [...list];
  for (const raw of paths) {
    if (!raw) continue;
    const key = hiddenPathKey(raw);
    if (known.has(key)) continue;
    known.add(key);
    next.push(raw);
  }
  return next;
}

/** 从隐藏列表移除指定路径；没有命中任何条目时返回原数组 */
export function removeHiddenPaths(list: string[], paths: string[]): string[] {
  const gone = new Set(paths.filter(Boolean).map(hiddenPathKey));
  if (gone.size === 0) return list;
  const next = list.filter((p) => !gone.has(hiddenPathKey(p)));
  return next.length === list.length ? list : next;
}

/**
 * 乐观缓存命中后，判断后台最新返回的 DirectoryListing 是否需要替换当前 listing。
 * 除了条目集合发生变化外，只要 generation 与乐观渲染时附带的代际不一致，也必须替换，
 * 避免前端一直拿着旧 generation 发 thumb:// 被后端 204 静默丢弃。
 */
export function shouldReplaceOptimisticListing(
  cached: DirectoryListing | undefined,
  fresh: DirectoryListing,
  optimisticGeneration: number | null,
): boolean {
  if (!cached) return true;
  if (!isSameListingEntries(cached, fresh)) return true;
  if (optimisticGeneration !== null && optimisticGeneration !== fresh.generation) {
    return true;
  }
  return false;
}

function isSameListingEntries(a: DirectoryListing, b: DirectoryListing): boolean {  if (
    a.path !== b.path ||
    a.recursive !== b.recursive ||
    a.truncated !== b.truncated ||
    (a.query ?? "") !== (b.query ?? "") ||
    a.entries.length !== b.entries.length
  ) {
    return false;
  }
  for (let i = 0; i < a.entries.length; i += 1) {
    const ea = a.entries[i];
    const eb = b.entries[i];
    if (
      ea.path !== eb.path ||
      ea.size !== eb.size ||
      ea.modified_ms !== eb.modified_ms ||
      ea.width !== eb.width ||
      ea.height !== eb.height
    ) {
      return false;
    }
  }
  return true;
}

function isSameFolderList(a: FolderEntry[], b: FolderEntry[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (
      a[i].path !== b[i].path ||
      a[i].modified_ms !== b[i].modified_ms ||
      a[i].has_children !== b[i].has_children
    ) {
      return false;
    }
  }
  return true;
}

export function useExplorerStore() {
  const [quickLocations, setQuickLocations] = useState<QuickLocation[]>([]);
  const [tabs, setTabs] = useState<ExplorerTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>("");
  const [leftFolders, setLeftFolders] = useState<FolderEntry[]>([]);
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [loadingRight, setLoadingRight] = useState<boolean>(false);
  const [errorRight, setErrorRight] = useState<string | null>(null);

  const [defaultViewMode, setDefaultViewMode] = useState<ViewMode>(() =>
    readStorage("folio.viewMode", "square"),
  );
  const [folderViewMode, setFolderViewMode] = useState<FolderViewMode>(() =>
    readStorage("folio.folderViewMode", "details"),
  );
  const [thumbSize, setThumbSize] = useState<number>(() =>
    readStorage("folio.thumbSize", 168),
  );
  const [showFilenames, setShowFilenames] = useState<boolean>(() =>
    readStorage("folio.showFilenames", false),
  );
  const [globalSortField, setGlobalSortField] = useState<SortField>(() =>
    readStorage("folio.sortField", "name"),
  );
  const [globalSortOrder, setGlobalSortOrder] = useState<SortOrder>(() =>
    readStorage("folio.sortOrder", "asc"),
  );
  const [theme, setTheme] = useState<ThemePreference>(() =>
    readStorage("folio.theme", "light"),
  );
  const [leftPaneWidth, setLeftPaneWidth] = useState<number>(() =>
    readStorage("folio.leftPaneWidth", 270),
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() =>
    readStorage("folio.sidebarCollapsed", false),
  );
  const [settings, setSettings] = useState<AppSettings>(loadInitialSettings);
  /** 顶栏刷新时 +1：通知 useFolderStats 给当前目录的文件夹强制换一批封面 */
  const [coverRefreshToken, setCoverRefreshToken] = useState(0);
  // 记录首次挂载前 localStorage 是否已有配置：为空时若磁盘存在 settings_backup.json 则自动恢复。
  const hadLocalSettingsOnBootRef = useRef<boolean>((() => {
    try {
      return localStorage.getItem("folio.settings") !== null;
    } catch {
      return true;
    }
  })());
  const mirrorHydratedRef = useRef<boolean>(false);

  const [pinnedFolders, setPinnedFolders] = useState<string[]>(() =>
    readStorage("folio.pinnedFolders", []),
  );
  const [pinnedDestinations, setPinnedDestinations] = useState<string[]>(() =>
    readStorage("folio.pinnedDestinations", []),
  );
  const [recentDestinations, setRecentDestinations] = useState<string[]>(() =>
    readStorage("folio.recentDestinations", []),
  );
  const [recentFolders, setRecentFolders] = useState<string[]>(() =>
    compactRecentFolders(readStorage<string[]>("folio.recentFolders", [])),
  );
  const [visitedFolders, setVisitedFolders] = useState<Set<string>>(() => {
    const arr = readStorage<string[]>("folio.visitedFolders", []);
    return new Set(arr);
  });
  const [adMarkers, setAdMarkers] = useState<AdMarker[]>(() =>
    readStorage("folio.adMarkers", []),
  );

  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [lastSelectedPath, setLastSelectedPath] = useState<string | null>(null);
  const [multiSelectMode, setMultiSelectMode] = useState<boolean>(false);
  const [clipboardState, setClipboardState] = useState<ClipboardState | null>(null);
  // 写入 Folio 内部剪贴板的同时，把路径写进系统剪贴板（CF_HDROP），
  // 这样在资源管理器里也能 Ctrl+V；反过来粘贴时也会优先读系统剪贴板。
  const setClipboard = useCallback((next: ClipboardState | null) => {
    setClipboardState(next);
    if (next) {
      void api.setSystemClipboard(next.paths, next.mode === "cut").catch(() => {
        // 剪贴板被别的程序占用时静默失败，Folio 内部复制/粘贴仍然可用
      });
    }
  }, []);
  const [undoStack, setUndoStack] = useState<UndoRecord[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const activeRequestId = useRef(0);
  const inFlightDirFetchRef = useRef<{
    reqId: number;
    path: string;
    filter: TypeFilter;
    recursive: boolean;
    query: string;
  } | null>(null);
  const leftRequestId = useRef(0);
  const tabsRef = useRef<ExplorerTab[]>(tabs);
  const activeTabIdRef = useRef<string>(activeTabId);
  const showHiddenRef = useRef<boolean>(settings.showHiddenFiles);
  const scrollPositionsRef = useRef<Record<string, number>>({});
  const pathScrollRef = useRef<Record<string, number>>({});
  /** 目录列表 & 左侧子目录 LRU 缓存（前进/后退/切标签页/重进目录秒开，再静默校验） */
  const listingCacheRef = useRef<Map<string, DirectoryListing>>(new Map());
  const leftFoldersCacheRef = useRef<Map<string, FolderEntry[]>>(new Map());
  const latestGenerationRef = useRef<number>(1);
  const listingRef = useRef<DirectoryListing | null>(listing);
  const settingsRef = useRef(settings);
  tabsRef.current = tabs;
  activeTabIdRef.current = activeTabId;
  showHiddenRef.current = settings.showHiddenFiles;
  listingRef.current = listing;
  settingsRef.current = settings;

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0] ?? null,
    [tabs, activeTabId],
  );

  const leftParentPath = activeTab?.leftParentPath ?? "";
  const activePath = activeTab?.activePath ?? "";
  const typeFilter: TypeFilter = activeTab?.typeFilter ?? "all";
  const searchQuery = activeTab?.searchQuery ?? "";
  const viewMode: ViewMode = activeTab?.viewMode ?? defaultViewMode;
  const canGoBack = activeTab ? activeTab.historyIndex > 0 : false;
  const canGoForward = activeTab
    ? activeTab.historyIndex < activeTab.history.length - 1
    : false;

  // Persist settings
  useEffect(() => writeStorage("folio.viewMode", defaultViewMode), [defaultViewMode]);
  useEffect(() => writeStorage("folio.folderViewMode", folderViewMode), [folderViewMode]);
  useEffect(() => writeStorage("folio.thumbSize", thumbSize), [thumbSize]);
  useEffect(() => writeStorage("folio.showFilenames", showFilenames), [showFilenames]);
  useEffect(() => writeStorage("folio.sortField", globalSortField), [globalSortField]);
  useEffect(() => writeStorage("folio.sortOrder", globalSortOrder), [globalSortOrder]);
  useEffect(() => writeStorage("folio.leftPaneWidth", leftPaneWidth), [leftPaneWidth]);
  useEffect(() => writeStorage("folio.sidebarCollapsed", sidebarCollapsed), [sidebarCollapsed]);
  useEffect(() => {
    writeStorage("folio.settings", settings);
    applySettingsCssVars(settings);
  }, [settings]);
  // libmpv 配置（自定义 DLL 路径 / 调试日志）启动时与变更后同步给后端
  useEffect(() => {
    void api
      .mpvSetConfig(
        (settings.mpvDllPath ?? "").trim() || null,
        Boolean(settings.mpvDebugLog),
      )
      .catch(() => undefined);
  }, [settings.mpvDllPath, settings.mpvDebugLog]);
  // 云端占位文件保护开关同步给后端（OneDrive 等仅联机文件不触发自动下载）
  useEffect(() => {
    void api
      .setSkipCloudPlaceholders(Boolean(settings.skipCloudPlaceholders))
      .catch(() => undefined);
  }, [settings.skipCloudPlaceholders]);
  useEffect(() => writeStorage("folio.pinnedFolders", pinnedFolders), [pinnedFolders]);
  useEffect(
    () => writeStorage("folio.pinnedDestinations", pinnedDestinations),
    [pinnedDestinations],
  );
  useEffect(
    () => writeStorage("folio.recentDestinations", recentDestinations),
    [recentDestinations],
  );
  useEffect(() => writeStorage("folio.recentFolders", recentFolders), [recentFolders]);
  useEffect(
    () => writeStorage("folio.visitedFolders", Array.from(visitedFolders).slice(-500)),
    [visitedFolders],
  );
  useEffect(() => writeStorage("folio.adMarkers", adMarkers), [adMarkers]);
  useEffect(() => {
    writeStorage("folio.theme", theme);
    applyThemeAttr(theme);
    // 主题切换后重新解析「默认字色 + 降低透明度」所依赖的计算色，
    // 避免顶 / 底栏字色停留在切换前的主题色。
    applySettingsCssVars(settings);
  }, [theme, settings]);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const updateImageFilter = useCallback(
    (patch: Partial<ImageFilterSettings>) => {
      setSettings((prev) => ({
        ...prev,
        imageFilter: { ...prev.imageFilter, ...patch },
      }));
    },
    [],
  );

  const resetImageFilter = useCallback(() => {
    setSettings((prev) => ({
      ...prev,
      imageFilter: DEFAULT_IMAGE_FILTER,
    }));
  }, []);

  const updateActiveTab = useCallback(
    (updater: (tab: ExplorerTab) => ExplorerTab) => {
      const targetId = activeTabIdRef.current;
      setTabs((prev) =>
        prev.map((t) => (t.id === targetId ? updater(t) : t)),
      );
    },
    [],
  );

  const setViewMode = useCallback(
    (next: ViewMode) => {
      setDefaultViewMode(next);
      updateActiveTab((t) => ({ ...t, viewMode: next }));
    },
    [updateActiveTab],
  );

  const setSearchQuery = useCallback(
    (q: string) => {
      updateActiveTab((t) => ({ ...t, searchQuery: q }));
    },
    [updateActiveTab],
  );

  const updateTypePreset = useCallback(
    (key: keyof TypeViewPresets, mode: ViewMode) => {
      setSettings((prev) => ({
        ...prev,
        typeViewPresets: {
          ...prev.typeViewPresets,
          [key]: mode,
        },
      }));
      if (typeFilter === key) {
        setViewMode(mode);
      }
    },
    [setViewMode, typeFilter],
  );

  const resetSettings = useCallback(() => {
    setSettings(DEFAULT_SETTINGS);
    setFolderViewMode("details");
    setTheme("light");
    resetAllViewerInputBindings();
  }, []);

  // 键位 / 鼠标映射变更时刷新导出快照，触发防抖磁盘镜像
  const [viewerInputVersion, setViewerInputVersion] = useState(0);
  useEffect(() => {
    const bump = () => setViewerInputVersion((v) => v + 1);
    window.addEventListener(VIEWER_INPUT_CHANGED_EVENT, bump);
    return () => window.removeEventListener(VIEWER_INPUT_CHANGED_EVENT, bump);
  }, []);

  /** 导出当前全部偏好为可序列化 JSON 字符串 */
  const exportSettingsJson = useCallback((): string => {
    return JSON.stringify(
      exportSettingsSnapshot({
        viewerInput: exportAllViewerInputBindings(),
        theme,
        defaultViewMode,
        folderViewMode,
        thumbSize,
        showFilenames,
        sortField: globalSortField,
        sortOrder: globalSortOrder,
        settings,
        pinnedFolders,
        pinnedDestinations,
        adMarkers,
      }),
      null,
      2,
    );
  }, [
    adMarkers,
    defaultViewMode,
    folderViewMode,
    globalSortField,
    globalSortOrder,
    pinnedDestinations,
    pinnedFolders,
    settings,
    showFilenames,
    theme,
    thumbSize,
    viewerInputVersion,
  ]);

  /** 导入设置备份：校验通过后一次性更新全部状态并自动落盘 */
  const importSettingsJson = useCallback(
    (raw: string): { ok: true } | { ok: false; error: string } => {
      const parsed = parseSettingsSnapshot(raw);
      if (!parsed.ok) return { ok: false, error: parsed.error };
      const snapshot = parsed.snapshot;
      setTheme(snapshot.theme);
      setDefaultViewMode(snapshot.defaultViewMode);
      setFolderViewMode(snapshot.folderViewMode);
      setThumbSize(snapshot.thumbSize);
      setShowFilenames(snapshot.showFilenames);
      setGlobalSortField(snapshot.sortField);
      setGlobalSortOrder(snapshot.sortOrder);
      setSettings(snapshot.settings);
      setPinnedFolders(snapshot.pinnedFolders);
      if (snapshot.pinnedDestinations) {
        setPinnedDestinations(snapshot.pinnedDestinations);
      }
      setAdMarkers(snapshot.adMarkers);
      if (snapshot.viewerInput) {
        importAllViewerInputBindings(snapshot.viewerInput);
      }
      updateActiveTab((tab) => ({
        ...tab,
        viewMode: snapshot.defaultViewMode,
      }));
      // 各状态由上方 writeStorage effects 自动写入 localStorage
      return { ok: true };
    },
    [updateActiveTab],
  );

  const clearVisitedFolders = useCallback(() => {
    setVisitedFolders(new Set());
  }, []);

  const pushToast = useCallback(
    (text: string, tone: ToastMessage["tone"] = "info", undoable = false) => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, text, tone, undoable }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3000);
    },
    [],
  );

  // 冷启动磁盘镜像兜底：若 WebView2 本地存储被清空，自动从 settings_backup.json 恢复配置。
  useEffect(() => {
    let cancelled = false;
    if (hadLocalSettingsOnBootRef.current) {
      mirrorHydratedRef.current = true;
      return;
    }
    void api
      .loadSettingsMirror()
      .then((raw) => {
        if (cancelled) return;
        if (raw) {
          const res = importSettingsJson(raw);
          if (res.ok) {
            pushToast(tr("store.mirrorRecovered"), "info");
          }
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) {
          mirrorHydratedRef.current = true;
        }
      });
    return () => {
      cancelled = true;
    };
  }, [importSettingsJson, pushToast]);

  // 配置变更防抖自动镜像到磁盘 `%APPDATA%\com.folio.explorer\settings_backup.json`
  useEffect(() => {
    if (!mirrorHydratedRef.current) return;
    const timer = window.setTimeout(() => {
      void api.saveSettingsMirror(exportSettingsJson()).catch(() => undefined);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [exportSettingsJson]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const {
    folderStats,
    computingFolderStats,
    requestFolderCovers,
    requestFolderCoversInBackground,
    requestFolderSizes,
    refreshFolderCovers,
    invalidateFolderStats,
    autoStatsSkipped,
  } = useFolderStats({
    listing,
    listingRef,
    computeFolderSizes: settings.computeFolderSizes,
    refreshFolderCoversOnEnter: Boolean(settings.refreshFolderCoversOnEnter),
    coverRefreshToken,
  });

  const loadLeftFolders = useCallback(async (parentPath: string, bypassCache = false) => {
    const reqId = ++leftRequestId.current;
    if (!parentPath || parentPath === HOME_PATH) {
      setLeftFolders([]);
      return;
    }
    const cacheKey = dirCacheKey(parentPath, "folder", showHiddenRef.current);
    const cached = bypassCache ? undefined : lruGet(leftFoldersCacheRef.current, cacheKey);
    if (cached) {
      setLeftFolders(cached);
    }
    try {
      const folders = await api.listSubfolders(parentPath, showHiddenRef.current);
      lruSet(leftFoldersCacheRef.current, cacheKey, folders);
      if (reqId === leftRequestId.current) {
        if (!cached || !isSameFolderList(cached, folders)) {
          setLeftFolders(folders);
        }
      }
    } catch {
      if (reqId === leftRequestId.current && !cached) {
        setLeftFolders([]);
      }
    }
  }, []);

  const recordRecentFolder = useCallback((folderPath: string) => {
    setRecentFolders((prev) => recordRecentFolderPath(prev, folderPath));
  }, []);

  const removeRecentFolder = useCallback((folderPath: string) => {
    setRecentFolders((prev) => removeRecentFolderPath(prev, folderPath));
  }, []);

  const loadRightDirectory = useCallback(
    async (
      dirPath: string,
      filterOverride?: TypeFilter,
      keepGeneration = false,
      bypassCache = false,
      forceRecursive = false,
      searchQueryOverride?: string,
    ) => {
      if (!dirPath) return;
      const reqId = ++activeRequestId.current;
      if (dirPath === HOME_PATH) {
        setListing(null);
        setErrorRight(null);
        setLoadingRight(false);
        setSelectedPaths(new Set());
        setLastSelectedPath(null);
        return;
      }
      const trimmedQuery = searchQueryOverride?.trim() || undefined;
      const filter = filterOverride ?? typeFilter;
      // 递归：类型筛选本身就是递归；搜索时（filter=all）也强制递归，才能搜到子文件夹里的内容
      const recursiveFetch = forceRecursive || filter !== "all";
      const cacheKey = dirCacheKey(dirPath, filter, showHiddenRef.current, trimmedQuery);
      // 普通列表与「带关键字的递归搜索结果」都可缓存：
      // 首次搜索（keepGeneration=true）写入缓存，后退/前进到搜索结果页（keepGeneration=false）时 0ms 秒开再后台静默校验
      const canWriteCache =
        Boolean(trimmedQuery) || (filter === "all" && !forceRecursive);
      const canReadCache = !keepGeneration && !bypassCache && canWriteCache;
      const cached = canReadCache
        ? lruGet(listingCacheRef.current, cacheKey)
        : undefined;

      setErrorRight(null);
      setSelectedPaths(new Set());
      setLastSelectedPath(null);

      const optimisticGeneration = cached ? latestGenerationRef.current : null;

      if (cached) {
        // 秒开：复用缓存并附带最新后端 generation（保证 thumb:// 不返回 204），后台静默校验
        const optimistic: DirectoryListing = {
          ...cached,
          generation: optimisticGeneration ?? cached.generation,
        };
        setListing(optimistic);
        setLoadingRight(false);
        recordRecentFolder(optimistic.path);
      } else if (!keepGeneration || forceRecursive) {
        // keepGeneration=true 时只做数据刷新，不推进缩略图代际，
        // 已有 <img> 的 src 完全不变，删除/移动后不会再整页闪白重载。
        setLoadingRight(true);
      }

      const fetchKeepGen = keepGeneration || Boolean(cached);
      const normPathKey = dirPath
        .trim()
        .replace(/\\/g, "/")
        .replace(/\/+$/, "")
        .toLowerCase();
      inFlightDirFetchRef.current = {
        reqId,
        path: normPathKey,
        filter,
        recursive: recursiveFetch,
        query: (trimmedQuery ?? "").toLowerCase(),
      };

      try {
        const res = recursiveFetch
          ? await api.listDirectoryRecursive(
              dirPath,
              filter,
              settings.recursiveMaxResults,
              showHiddenRef.current,
              fetchKeepGen,
              trimmedQuery,
            )
          : await api.listDirectory(dirPath, showHiddenRef.current, fetchKeepGen);
        latestGenerationRef.current = Math.max(
          latestGenerationRef.current,
          res.generation,
        );
        if (canWriteCache && reqId === activeRequestId.current) {
          lruSet(listingCacheRef.current, cacheKey, res);
        }
        if (reqId !== activeRequestId.current) return;
        if (shouldReplaceOptimisticListing(cached, res, optimisticGeneration)) {
          setListing(res);
        }
        recordRecentFolder(res.path);
        setVisitedFolders((prev) => {
          if (prev.has(res.path)) return prev;
          const next = new Set(prev);
          next.add(res.path);
          return next;
        });
      } catch (err) {
        listingCacheRef.current.delete(cacheKey);
        if (reqId !== activeRequestId.current) return;
        setErrorRight(String(err));
        setListing(null);
      } finally {
        if (inFlightDirFetchRef.current?.reqId === reqId) {
          inFlightDirFetchRef.current = null;
        }
        if (reqId === activeRequestId.current) {
          setLoadingRight(false);
        }
      }
    },
    [recordRecentFolder, settings.recursiveMaxResults, typeFilter],
  );

  const changeTypeFilter = useCallback(
    (nextFilter: TypeFilter) => {
      const curTab = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
      updateActiveTab((t) => ({
        ...t,
        typeFilter: nextFilter,
        filterScopePath: filterScopePathFor(nextFilter, t.activePath),
      }));
      if (curTab?.activePath) {
        // 搜索词还在时切回「全部」也要保持递归，否则搜索结果会瞬间变成普通目录
        void loadRightDirectory(
          curTab.activePath,
          nextFilter,
          false,
          false,
          Boolean(curTab.searchQuery?.trim()),
          curTab.searchQuery?.trim() || undefined,
        );
      }
    },
    [loadRightDirectory, updateActiveTab],
  );

  // 进入「驱动器根目录」时套用该盘分类标签的默认规则
  const driveRuleFor = useCallback(
    (path: string) => {
      const match = /^([A-Za-z]):\\?$/.exec(path.trim());
      if (!match) return null;
      const key = `${match[1].toUpperCase()}:`;
      const tag = settings.driveTags[key];
      if (!tag) return null;
      return settings.driveTagRules[tag] ?? null;
    },
    [settings.driveTagRules, settings.driveTags],
  );

  const navigateTo = useCallback(
    async (
      nextActivePath: string,
      nextLeftParentPath?: string,
      recordHistory = true,
    ) => {
      const curTab = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
      if (!curTab) return;
      const targetLeft = nextLeftParentPath ?? nextActivePath;
      const leftChanged = targetLeft !== curTab.leftParentPath;
      const resolved = resolveFilterForPath(curTab, nextActivePath);
      const nextScroll = pathScrollRef.current[scrollKey(curTab.id, nextActivePath)] ?? 0;
      const driveRule = driveRuleFor(nextActivePath);
      if (driveRule) {
        setDefaultViewMode(driveRule.viewMode);
        updateSettings({ computeFolderSizes: driveRule.computeFolderSizes });
      }

      updateActiveTab((t) => {
        const historyUpdate = pushHistoryFromTab(
          t,
          { leftParentPath: targetLeft, activePath: nextActivePath },
          recordHistory,
        );
        return {
          ...t,
          leftParentPath: targetLeft,
          activePath: nextActivePath,
          searchQuery: nextActivePath === t.activePath ? t.searchQuery : "",
          typeFilter: resolved.typeFilter,
          filterScopePath: resolved.filterScopePath,
          viewMode: driveRule?.viewMode ?? t.viewMode,
          ...historyUpdate,
          scrollTop: nextScroll,
        };
      });

      if (leftChanged) {
        void loadLeftFolders(targetLeft);
      }
      await loadRightDirectory(nextActivePath, resolved.typeFilter);
    },
    [driveRuleFor, loadLeftFolders, loadRightDirectory, updateActiveTab, updateSettings],
  );

  const previewFolderFromLeft = useCallback(
    async (folderPath: string) => {
      const curTab = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
      if (!curTab) return;
      const resolved = resolveFilterForPath(curTab, folderPath);
      const nextScroll = pathScrollRef.current[scrollKey(curTab.id, folderPath)] ?? 0;
      updateActiveTab((t) => {
        const historyUpdate = pushHistoryFromTab(t, {
          leftParentPath: t.leftParentPath,
          activePath: folderPath,
        });
        return {
          ...t,
          activePath: folderPath,
          searchQuery: folderPath === t.activePath ? t.searchQuery : "",
          typeFilter: resolved.typeFilter,
          filterScopePath: resolved.filterScopePath,
          ...historyUpdate,
          scrollTop: nextScroll,
        };
      });
      await loadRightDirectory(folderPath, resolved.typeFilter);
    },
    [loadRightDirectory, updateActiveTab],
  );

  const openFolderSmart = useCallback(
    async (folderPath: string) => {
      const curTab = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
      if (!curTab) return;
      const resolved = resolveFilterForPath(curTab, folderPath);
      const reqId = ++activeRequestId.current;
      const nextScroll = pathScrollRef.current[scrollKey(curTab.id, folderPath)] ?? 0;
      const cacheKey = dirCacheKey(folderPath, resolved.typeFilter, showHiddenRef.current);
      const cached =
        resolved.typeFilter === "all"
          ? lruGet(listingCacheRef.current, cacheKey)
          : undefined;

      setErrorRight(null);
      setSelectedPaths(new Set());
      setLastSelectedPath(null);

      const optimisticGeneration = cached ? latestGenerationRef.current : null;

      if (cached) {
        const optimistic: DirectoryListing = {
          ...cached,
          generation: optimisticGeneration ?? cached.generation,
        };
        const targetLeft =
          optimistic.total_folders > 0
            ? optimistic.path
            : (optimistic.parent_path ?? optimistic.path);
        setListing(optimistic);
        setLoadingRight(false);
        recordRecentFolder(optimistic.path);
        if (targetLeft !== curTab.leftParentPath) {
          void loadLeftFolders(targetLeft);
        }
        setTabs((prev) =>
          prev.map((t) => {
            if (t.id !== curTab.id) return t;
            const historyUpdate = pushHistoryFromTab(t, {
              leftParentPath: targetLeft,
              activePath: optimistic.path,
            });
            return {
              ...t,
              leftParentPath: targetLeft,
              activePath: optimistic.path,
              searchQuery: "",
              typeFilter: resolved.typeFilter,
              filterScopePath: resolved.filterScopePath,
              scrollTop: nextScroll,
              ...historyUpdate,
            };
          }),
        );
      } else {
        updateActiveTab((t) => ({
          ...t,
          activePath: folderPath,
          typeFilter: resolved.typeFilter,
          filterScopePath: resolved.filterScopePath,
          scrollTop: nextScroll,
        }));
        setLoadingRight(true);
      }

      try {
        const res =
          resolved.typeFilter === "all"
            ? await api.listDirectory(folderPath, showHiddenRef.current, Boolean(cached))
            : await api.listDirectoryRecursive(
                folderPath,
                resolved.typeFilter,
                settings.recursiveMaxResults,
                showHiddenRef.current,
              );
        latestGenerationRef.current = Math.max(
          latestGenerationRef.current,
          res.generation,
        );
        if (resolved.typeFilter === "all") {
          lruSet(listingCacheRef.current, cacheKey, res);
        }
        if (reqId !== activeRequestId.current) return;
        if (shouldReplaceOptimisticListing(cached, res, optimisticGeneration)) {
          setListing(res);
        }
        recordRecentFolder(res.path);
        setVisitedFolders((prev) => {
          if (prev.has(res.path)) return prev;
          const next = new Set(prev);
          next.add(res.path);
          return next;
        });

        if (!cached) {
          const targetLeft =
            res.total_folders > 0 ? res.path : (res.parent_path ?? res.path);
          if (targetLeft !== curTab.leftParentPath) {
            void loadLeftFolders(targetLeft);
          }

          setTabs((prev) =>
            prev.map((t) => {
              if (t.id !== curTab.id) return t;
              const historyUpdate = pushHistoryFromTab(t, {
                leftParentPath: targetLeft,
                activePath: res.path,
              });
              return {
                ...t,
                leftParentPath: targetLeft,
                activePath: res.path,
                searchQuery: "",
                ...historyUpdate,
              };
            }),
          );
        }
      } catch (err) {
        listingCacheRef.current.delete(cacheKey);
        if (reqId !== activeRequestId.current) return;
        setErrorRight(String(err));
        setListing(null);
      } finally {
        if (inFlightDirFetchRef.current?.reqId === reqId) {
          inFlightDirFetchRef.current = null;
        }
        if (reqId === activeRequestId.current) {
          setLoadingRight(false);
        }
      }
    },
    [loadLeftFolders, recordRecentFolder, settings.recursiveMaxResults, updateActiveTab],
  );

  const goBack = useCallback(() => {
    const curTab = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
    if (!curTab) return;
    const step = stepHistory(curTab, -1);
    if (!step) return;
    const restoredQuery = step.entry.searchQuery?.trim() || undefined;
    const nextScroll =
      pathScrollRef.current[scrollKey(curTab.id, step.entry.activePath)] ?? 0;
    updateActiveTab((t) => applyHistoryStep(t, step, nextScroll));
    void loadLeftFolders(step.entry.leftParentPath);
    void loadRightDirectory(
      step.entry.activePath,
      step.resolution.typeFilter,
      false,
      false,
      Boolean(restoredQuery),
      restoredQuery,
    );
  }, [loadLeftFolders, loadRightDirectory, updateActiveTab]);

  const goForward = useCallback(() => {
    const curTab = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
    if (!curTab) return;
    const step = stepHistory(curTab, 1);
    if (!step) return;
    const restoredQuery = step.entry.searchQuery?.trim() || undefined;
    const nextScroll =
      pathScrollRef.current[scrollKey(curTab.id, step.entry.activePath)] ?? 0;
    updateActiveTab((t) => applyHistoryStep(t, step, nextScroll));
    void loadLeftFolders(step.entry.leftParentPath);
    void loadRightDirectory(
      step.entry.activePath,
      step.resolution.typeFilter,
      false,
      false,
      Boolean(restoredQuery),
      restoredQuery,
    );
  }, [loadLeftFolders, loadRightDirectory, updateActiveTab]);

  // 有搜索词时把列表切换为「当前目录 + 子文件夹」的递归结果，清空后回到普通列表。
  // 这里不只监听「输入框变空 / 变非空」：任何一次刷新（文件监听、F5、操作完成）把列表
  // 换回普通目录后，只要搜索词还在，就重新拉一次递归结果，避免搜索结果莫名其妙消失。
  const searchModeRef = useRef(false);
  const searchActive = searchQuery.trim().length > 0;
  useEffect(() => {
    const tab = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
    const tabPath = tab?.activePath ?? "";
    const listingNow = listingRef.current;

    const decision = resolveSearchFetchAction({
      tabPath,
      typeFilter,
      searchQuery,
      listing: listingNow,
      wasSearching: searchModeRef.current,
    });

    if (decision.action === "none") {
      searchModeRef.current = searchActive;
      return;
    }

    const normTabPath = tabPath
      .trim()
      .replace(/\\/g, "/")
      .replace(/\/+$/, "")
      .toLowerCase();
    const inFlight = inFlightDirFetchRef.current;

    if (decision.action === "fetch-normal") {
      if (
        inFlight &&
        inFlight.path === normTabPath &&
        inFlight.filter === "all" &&
        !inFlight.recursive &&
        inFlight.query === ""
      ) {
        searchModeRef.current = false;
        return;
      }
      // 搜索结束：把递归结果换回普通列表
      searchModeRef.current = false;
      void loadRightDirectory(tabPath, "all", true, false, false, undefined);
      return;
    }

    const desiredQueryLower = (decision.query ?? "").trim().toLowerCase();
    if (
      inFlight &&
      inFlight.path === normTabPath &&
      inFlight.filter === typeFilter &&
      inFlight.recursive &&
      inFlight.query === desiredQueryLower
    ) {
      // 切标签 / 刷新已经发起了完全相同的递归请求，不重复触发以免中途互相取消
      searchModeRef.current = searchActive;
      return;
    }

    if (!decision.query) {
      // 类型筛选下清空搜索词：重拉该类型的全量递归结果
      searchModeRef.current = false;
      void loadRightDirectory(tabPath, typeFilter, true, false, true, undefined);
      return;
    }

    // 稍作延迟，避免输入第一个字符就立刻扫描整棵目录树
    const timer = window.setTimeout(() => {
      searchModeRef.current = true;
      void loadRightDirectory(tabPath, typeFilter, true, false, true, decision.query);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [searchActive, searchQuery, typeFilter, activePath, listing, loadRightDirectory]);

  // Multi-tab operations
  const switchTab = useCallback(
    async (tabId: string) => {
      if (tabId === activeTabIdRef.current) return;
      const target = tabsRef.current.find((t) => t.id === tabId);
      if (!target) return;
      setActiveTabId(tabId);
      activeTabIdRef.current = tabId;
      setSelectedPaths(new Set());
      setLastSelectedPath(null);
      void loadLeftFolders(target.leftParentPath);
      await loadRightDirectory(
        target.activePath,
        target.typeFilter,
        false,
        false,
        Boolean(target.searchQuery?.trim()),
        target.searchQuery?.trim() || undefined,
      );
    },
    [loadLeftFolders, loadRightDirectory],
  );

  const openNewTab = useCallback(
    async (targetPath?: string, leftParent?: string, activate = true) => {
      const newTab = createTab({
        activePath: targetPath,
        leftParentPath: leftParent,
        viewMode: defaultViewMode,
      });
      const nextActive = newTab.activePath;
      const nextLeft = newTab.leftParentPath;
      setTabs((prev) => [...prev, newTab]);
      if (activate) {
        setActiveTabId(newTab.id);
        activeTabIdRef.current = newTab.id;
        setSelectedPaths(new Set());
        setLastSelectedPath(null);
        void loadLeftFolders(nextLeft);
        await loadRightDirectory(nextActive, "all");
      }
    },
    [defaultViewMode, loadLeftFolders, loadRightDirectory],
  );

  const duplicateTab = useCallback(
    async (tabId: string) => {
      const src = tabsRef.current.find((t) => t.id === tabId);
      if (!src) return;
      const copy: ExplorerTab = {
        ...src,
        id: makeTabId(),
        history: [...src.history],
        scrollTop: 0,
      };
      setTabs((prev) => insertTabAfter(prev, tabId, copy));
      setActiveTabId(copy.id);
      activeTabIdRef.current = copy.id;
      void loadLeftFolders(copy.leftParentPath);
      await loadRightDirectory(copy.activePath, copy.typeFilter, false, false, Boolean(copy.searchQuery?.trim()), copy.searchQuery?.trim() || undefined);
    },
    [loadLeftFolders, loadRightDirectory],
  );

  const closeTab = useCallback(
    async (tabId: string) => {
      const selection = selectTabAfterClose(
        tabsRef.current,
        activeTabIdRef.current,
        tabId,
      );
      if (!selection) return;
      delete scrollPositionsRef.current[tabId];
      setTabs(selection.remaining);

      if (selection.nextActiveTabId) {
        const nextActive = selection.remaining.find(
          (tab) => tab.id === selection.nextActiveTabId,
        );
        if (nextActive) {
          setActiveTabId(nextActive.id);
          activeTabIdRef.current = nextActive.id;
          setSelectedPaths(new Set());
          setLastSelectedPath(null);
          void loadLeftFolders(nextActive.leftParentPath);
          await loadRightDirectory(nextActive.activePath, nextActive.typeFilter, false, false, Boolean(nextActive.searchQuery?.trim()), nextActive.searchQuery?.trim() || undefined);
        }
      }
    },
    [loadLeftFolders, loadRightDirectory],
  );

  const closeOtherTabs = useCallback(
    async (keepTabId: string) => {
      const target = tabsRef.current.find((t) => t.id === keepTabId);
      if (!target) return;
      setTabs([target]);
      if (activeTabIdRef.current !== keepTabId) {
        setActiveTabId(keepTabId);
        activeTabIdRef.current = keepTabId;
        void loadLeftFolders(target.leftParentPath);
        await loadRightDirectory(target.activePath, target.typeFilter, false, false, Boolean(target.searchQuery?.trim()), target.searchQuery?.trim() || undefined);
      }
    },
    [loadLeftFolders, loadRightDirectory],
  );

  const closeTabsToRight = useCallback(
    async (tabId: string) => {
      const selection = selectTabAfterCloseToRight(
        tabsRef.current,
        tabId,
        activeTabIdRef.current,
      );
      if (!selection) return;
      setTabs(selection.remaining);
      if (selection.nextActiveTabId) {
        const last = selection.remaining.find(
          (tab) => tab.id === selection.nextActiveTabId,
        );
        if (last) {
          setActiveTabId(last.id);
          activeTabIdRef.current = last.id;
          void loadLeftFolders(last.leftParentPath);
          await loadRightDirectory(last.activePath, last.typeFilter, false, false, Boolean(last.searchQuery?.trim()), last.searchQuery?.trim() || undefined);
        }
      }
    },
    [loadLeftFolders, loadRightDirectory],
  );

  const cycleTab = useCallback(
    (delta: 1 | -1) => {
      const nextId = nextTabId(tabsRef.current, activeTabIdRef.current, delta);
      if (!nextId) return;
      void switchTab(nextId);
    },
    [switchTab],
  );

  const setTabScrollTop = useCallback(
    (tabId: string, path: string, scrollTop: number) => {
      scrollPositionsRef.current[tabId] = scrollTop;
      if (path) {
        pathScrollRef.current[scrollKey(tabId, path)] = scrollTop;
      }
    },
    [],
  );

  const getTabScrollTop = useCallback((tabId: string): number => {
    return scrollPositionsRef.current[tabId] ?? 0;
  }, []);

  const getPathScrollTop = useCallback((tabId: string, path: string): number => {
    if (!path) return 0;
    return pathScrollRef.current[scrollKey(tabId, path)] ?? 0;
  }, []);

  const refreshQuickLocations = useCallback(async () => {
    try {
      const locs = await api.getQuickLocations();
      setQuickLocations(locs);
    } catch {
      // ignore refresh error
    }
  }, []);

  const goHome = useCallback(() => {
    void navigateTo(HOME_PATH, HOME_PATH, true);
  }, [navigateTo]);

  const refreshAll = useCallback(
    async (keepGeneration = false, refreshCovers = !keepGeneration) => {
      listingCacheRef.current.clear();
      leftFoldersCacheRef.current.clear();
      // 顶栏刷新 / F5 顺带换一批文件夹封面；删除、移动等操作后的原地刷新
      // （keepGeneration = true）默认不换，避免每次文件操作都把整页封面重扫一遍。
      if (refreshCovers) setCoverRefreshToken((token) => token + 1);
      const curTab = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
      if (!curTab) return;
      if (curTab.activePath === HOME_PATH) {
        await refreshQuickLocations();
        return;
      }
      if (curTab.leftParentPath) void loadLeftFolders(curTab.leftParentPath, true);
      if (curTab.activePath) {
        await loadRightDirectory(
          curTab.activePath,
          curTab.typeFilter,
          keepGeneration,
          true,
          Boolean(curTab.searchQuery?.trim()),
          curTab.searchQuery?.trim() || undefined,
        );
      }
    },
    [loadLeftFolders, loadRightDirectory, refreshQuickLocations],
  );

  const hiddenInitRef = useRef(true);
  useEffect(() => {
    if (hiddenInitRef.current) {
      hiddenInitRef.current = false;
      return;
    }
    void refreshAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.showHiddenFiles]);

  // Initial load: default to Home ("此电脑") page
  useEffect(() => {
    let mounted = true;
    const firstTab = createTab({ viewMode: defaultViewMode });
    setTabs([firstTab]);
    setActiveTabId(firstTab.id);
    tabsRef.current = [firstTab];
    activeTabIdRef.current = firstTab.id;

    api
      .getQuickLocations()
      .then((locs) => {
        if (!mounted) return;
        setQuickLocations(locs);
      })
      .catch((err) =>
      pushToast(
        tr("store.toast.readQuickFailed", { error: String(err) }),
        "error",
      ),
    );
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const recordRecentDestination = useCallback((destDir: string) => {
    setRecentDestinations((prev) => {
      const next = [destDir, ...prev.filter((p) => p !== destDir)];
      return next.slice(0, 8);
    });
  }, []);

  const togglePinFolder = useCallback((folderPath: string) => {
    setPinnedFolders((prev) =>
      prev.includes(folderPath)
        ? prev.filter((p) => p !== folderPath)
        : [...prev, folderPath],
    );
  }, []);

  const togglePinDestination = useCallback((destDir: string) => {
    setPinnedDestinations((prev) =>
      prev.includes(destDir)
        ? prev.filter((p) => p !== destDir)
        : [...prev, destDir],
    );
  }, []);

  /**
   * 在软件内隐藏文件 / 文件夹：路径去重后加入 settings.hiddenPaths。
   * 开启「同时写入系统隐藏属性」时，一并置位 Windows 隐藏属性（资源管理器里同样隐藏）。
   * 隐藏当前选中的条目后，把它们从选区里剔除（除非开着「显示软件内隐藏项」）。
   */
  const hidePaths = useCallback(async (paths: string[]) => {
    const targets = paths.filter(Boolean);
    if (targets.length === 0) return;
    setSettings((prev) => ({
      ...prev,
      hiddenPaths: addHiddenPaths(prev.hiddenPaths, targets),
    }));
    if (settingsRef.current.hideApplySystemAttr) {
      // 系统属性写不进去（只读盘 / 权限不足）时软件内隐藏仍然生效，不向上抛错
      await api.setPathsHiddenAttr(targets, true).catch(() => 0);
    }
    if (!settingsRef.current.showAppHiddenItems) {
      const hidden = new Set(targets.map(hiddenPathKey));
      setSelectedPaths((prev) => {
        const next = new Set(
          [...prev].filter((p) => !hidden.has(hiddenPathKey(p))),
        );
        return next.size === prev.size ? prev : next;
      });
      setLastSelectedPath((prev) =>
        prev !== null && hidden.has(hiddenPathKey(prev)) ? null : prev,
      );
    }
  }, []);

  /**
   * 取消软件内隐藏：从 settings.hiddenPaths 移除。
   * 系统隐藏属性只要还置着位就一并清除（不管当前是否开着「同时写入系统隐藏属性」），
   * 否则先开着开关隐藏、再关掉开关取消隐藏的条目会在资源管理器里一直消失。
   */
  const unhidePaths = useCallback(async (paths: string[]) => {
    const targets = paths.filter(Boolean);
    if (targets.length === 0) return;
    setSettings((prev) => ({
      ...prev,
      hiddenPaths: removeHiddenPaths(prev.hiddenPaths, targets),
    }));
    // 对没有隐藏属性的路径是空操作
    await api.setPathsHiddenAttr(targets, false).catch(() => 0);
  }, []);

  /** 清空软件内隐藏列表，并清掉这些路径上由隐藏操作写入的系统隐藏属性 */
  const clearHiddenPaths = useCallback(async () => {
    const all = settingsRef.current.hiddenPaths;
    setSettings((prev) => ({ ...prev, hiddenPaths: [] }));
    await api.setPathsHiddenAttr(all, false).catch(() => 0);
  }, []);

  // 广告文件标记：按小写文件名保存，进入目录后可直接比对，无需扫描
  const addAdMarker = useCallback((fileName: string, contains = false) => {
    const pattern = fileName.trim().toLowerCase();
    if (!pattern) return;
    setAdMarkers((prev) => {
      if (prev.some((m) => m.pattern === pattern)) {
        return prev.map((m) =>
          m.pattern === pattern ? { ...m, contains: m.contains || contains } : m,
        );
      }
      return [...prev, { pattern, contains, createdAt: Date.now() }];
    });
  }, []);

  const removeAdMarker = useCallback((pattern: string) => {
    setAdMarkers((prev) => prev.filter((m) => m.pattern !== pattern));
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedPaths(new Set());
    setLastSelectedPath(null);
  }, []);

  const selectAll = useCallback((visibleEntries: FileEntry[]) => {
    setSelectedPaths(new Set(visibleEntries.map((e) => e.path)));
    if (visibleEntries.length > 0) {
      setLastSelectedPath(visibleEntries[visibleEntries.length - 1].path);
    }
  }, []);

  const handleItemSelect = useCallback(
    (
      path: string,
      orderedVisible: FileEntry[],
      opts: { ctrl?: boolean; shift?: boolean; forceToggle?: boolean } = {},
    ) => {
      if (opts.shift && lastSelectedPath) {
        const idxA = orderedVisible.findIndex((e) => e.path === lastSelectedPath);
        const idxB = orderedVisible.findIndex((e) => e.path === path);
        if (idxA !== -1 && idxB !== -1) {
          const [start, end] = idxA <= idxB ? [idxA, idxB] : [idxB, idxA];
          const range = orderedVisible.slice(start, end + 1).map((e) => e.path);
          setSelectedPaths((prev) => {
            const next = opts.ctrl ? new Set(prev) : new Set<string>();
            for (const p of range) next.add(p);
            return next;
          });
          return;
        }
      }

      if (opts.ctrl || opts.forceToggle || multiSelectMode) {
        setSelectedPaths((prev) => {
          const next = new Set(prev);
          if (next.has(path)) next.delete(path);
          else next.add(path);
          return next;
        });
        setLastSelectedPath(path);
        return;
      }

      setSelectedPaths(new Set([path]));
      setLastSelectedPath(path);
    },
    [lastSelectedPath, multiSelectMode],
  );

  const {
    jobs,
    isWatchSuppressed,
    startJob,
    applyJobProgress,
    cancelJob,
    dismissJob,
  } = useOperationQueue({ pushToast });

  const performMove = useCallback(
    async (
      sources: string[],
      destDir: string,
      conflictMode: ConflictMode = "rename",
    ) => {
      if (sources.length === 0) return;
      const res = await startJob({ kind: "move", sources, destDir, conflictMode });
      if (!res) {
        pushToast(tr("store.toast.moveCancelled"), "info");
        await refreshAll(true);
        return;
      }
      if (res.succeeded.length > 0) {
        recordRecentDestination(destDir);
        invalidateFolderStats([
          destDir,
          ...res.succeeded.map((r) => r.source),
        ]);
        const pairs = res.succeeded
          .filter((r) => r.destination)
          .map((r) => ({ from: r.source, to: r.destination! }));
        if (pairs.length > 0) {
          setUndoStack((prev) => [
            ...prev.slice(-19),
            {
              type: "move",
              pairs,
              label: tr("store.task.moveItems", {
                count: pairs.length,
                dest: getBaseName(destDir),
              }),
            },
          ]);
        }
        pushToast(
          tr("store.toast.moved", {
            count: res.succeeded.length,
            dest: getBaseName(destDir),
          }),
          "success",
          pairs.length > 0,
        );
      }
      if (res.failed.length > 0) {
        pushToast(
          tr("store.toast.moveFailed", {
            count: res.failed.length,
            error: res.failed[0].error ?? "",
          }),
          "error",
        );
      }
      await refreshAll(true);
    },
    [invalidateFolderStats, pushToast, recordRecentDestination, refreshAll, startJob],
  );

  const performCopy = useCallback(
    async (
      sources: string[],
      destDir: string,
      conflictMode: ConflictMode = "rename",
    ) => {
      if (sources.length === 0) return;
      const res = await startJob({ kind: "copy", sources, destDir, conflictMode });
      if (!res) {
        pushToast(tr("store.toast.copyCancelled"), "info");
        await refreshAll(true);
        return;
      }
      if (res.succeeded.length > 0) {
        recordRecentDestination(destDir);
        invalidateFolderStats([destDir]);
        pushToast(
          tr("store.toast.copied", {
            count: res.succeeded.length,
            dest: getBaseName(destDir),
          }),
          "success",
        );
      }
      if (res.failed.length > 0) {
        pushToast(
          tr("store.toast.copyFailed", {
            count: res.failed.length,
            error: res.failed[0].error ?? "",
          }),
          "error",
        );
      }
      await refreshAll(true);
    },
    [invalidateFolderStats, pushToast, recordRecentDestination, refreshAll, startJob],
  );

  /** 删除成功后同步清理前端关联状态（文件夹统计含子树、目录缓存、最近访问、收藏、隐藏路径、独立排序） */
  const cleanupDeletedFrontendState = useCallback(
    (deletedPaths: string[]) => {
      if (deletedPaths.length === 0) return;
      invalidateFolderStats(deletedPaths, { includeDescendants: true });
      pruneDirCacheMap(listingCacheRef.current, deletedPaths);
      pruneDirCacheMap(leftFoldersCacheRef.current, deletedPaths);
      setRecentFolders((prev) => pruneDeletedPaths(prev, deletedPaths));
      setPinnedFolders((prev) => pruneDeletedPaths(prev, deletedPaths));
      setPinnedDestinations((prev) => pruneDeletedPaths(prev, deletedPaths));
      setRecentDestinations((prev) => pruneDeletedPaths(prev, deletedPaths));
      setVisitedFolders((prev) => pruneDeletedPathSet(prev, deletedPaths));
      setSettings((prev) => {
        const nextHidden = pruneDeletedPaths(prev.hiddenPaths, deletedPaths);
        const nextSortPrefs = pruneDeletedPathRecord(prev.folderSortPrefs, deletedPaths);
        if (nextHidden === prev.hiddenPaths && nextSortPrefs === prev.folderSortPrefs) {
          return prev;
        }
        return {
          ...prev,
          hiddenPaths: nextHidden,
          folderSortPrefs: nextSortPrefs,
        };
      });
    },
    [invalidateFolderStats],
  );

  const performDelete = useCallback(
    async (
      paths: string[],
      permanent = false,
      opts?: {
        silentQueue?: boolean;
        customSuccessToast?: (count: number) => string;
      },
    ) => {
      if (paths.length === 0) return;
      if (opts?.silentQueue) {
        try {
          const res = await api.deleteItems(paths, permanent);
          if (res.succeeded.length > 0) {
            cleanupDeletedFrontendState(res.succeeded.map((r) => r.source));
            const msg = opts.customSuccessToast
              ? opts.customSuccessToast(res.succeeded.length)
              : permanent
                ? tr("store.toast.deletedForever", {
                    count: res.succeeded.length,
                  })
                : tr("store.toast.recycled", {
                    count: res.succeeded.length,
                  });
            pushToast(msg, "success");
          }
          if (res.failed.length > 0) {
            pushToast(
              tr("store.toast.deleteFailed", {
                count: res.failed.length,
                error: res.failed[0].error ?? "",
              }),
              "error",
            );
          }
        } catch (err) {
          pushToast(
            tr("store.toast.deleteFailedErr", { error: String(err) }),
            "error",
          );
        }
        await refreshAll(true);
        return;
      }

      const res = await startJob({ kind: "delete", sources: paths, permanent });
      if (!res) {
        pushToast(tr("store.toast.deleteCancelled"), "info");
        await refreshAll(true);
        return;
      }
      if (res.succeeded.length > 0) {
        cleanupDeletedFrontendState(res.succeeded.map((r) => r.source));
      }
      if (res.failed.length > 0) {
        pushToast(
          tr("store.toast.deleteFailed", {
            count: res.failed.length,
            error: res.failed[0].error ?? "",
          }),
          "error",
        );
      }
      await refreshAll(true);
    },
    [cleanupDeletedFrontendState, pushToast, refreshAll, startJob],
  );

  const performUndo = useCallback(async () => {
    const last = undoStack[undoStack.length - 1];
    if (!last) return;
    setUndoStack((prev) => prev.slice(0, -1));

    if (last.type === "move") {
      let okCount = 0;
      const changed: string[] = [];
      for (const pair of last.pairs) {
        const origParent = pair.from.slice(
          0,
          Math.max(pair.from.lastIndexOf("\\"), pair.from.lastIndexOf("/")),
        );
        changed.push(pair.from, pair.to);
        if (origParent) {
          changed.push(origParent);
          const res = await api.moveItems([pair.to], origParent, "rename");
          okCount += res.succeeded.length;
        }
      }
      invalidateFolderStats(changed);
      pushToast(tr("store.toast.undoMove", { count: okCount }), "info");
      await refreshAll(true);
    } else if (last.type === "rename") {
      const reversePairs: Array<[string, string]> = last.pairs.map((p) => [
        p.to,
        getBaseName(p.from),
      ]);
      const res = await api.batchRename(reversePairs);
      if (res.succeeded.length > 0) {
        invalidateFolderStats(last.pairs.flatMap((p) => [p.from, p.to]));
      }
      pushToast(
        tr("store.toast.undoRename", { count: res.succeeded.length }),
        "info",
      );
      await refreshAll(true);
    }
  }, [invalidateFolderStats, pushToast, refreshAll, undoStack]);

  const effectiveSort = useMemo(
    () =>
      resolveEffectiveSort(
        settings.folderSortScope,
        settings.folderSortPrefs,
        activePath,
        globalSortField,
        globalSortOrder,
      ),
    [
      settings.folderSortScope,
      settings.folderSortPrefs,
      activePath,
      globalSortField,
      globalSortOrder,
    ],
  );

  const changeSort = useCallback(
    (field: SortField, order: SortOrder) => {
      if (
        settingsRef.current.folderSortScope === "per_folder" &&
        activePath &&
        activePath !== HOME_PATH
      ) {
        setSettings((prev) => ({
          ...prev,
          folderSortPrefs: updateFolderSortPrefsMap(
            prev.folderSortPrefs,
            activePath,
            field,
            order,
          ),
        }));
        return;
      }
      setGlobalSortField(field);
      setGlobalSortOrder(order);
    },
    [activePath],
  );

  const setSortField = useCallback(
    (field: SortField) => {
      changeSort(field, effectiveSort.order);
    },
    [changeSort, effectiveSort.order],
  );

  const setSortOrder = useCallback(
    (order: SortOrder) => {
      changeSort(effectiveSort.field, order);
    },
    [changeSort, effectiveSort.field],
  );

  const setFolderSortScope = useCallback(
    (scope: FolderSortScope) => {
      if (scope === "global" && settingsRef.current.folderSortScope === "per_folder") {
        // 切回统一排序时，把当前文件夹正在使用的排序同步成全局默认，界面不突跳
        setGlobalSortField(effectiveSort.field);
        setGlobalSortOrder(effectiveSort.order);
      }
      setSettings((prev) =>
        prev.folderSortScope === scope ? prev : { ...prev, folderSortScope: scope },
      );
    },
    [effectiveSort.field, effectiveSort.order],
  );

  const clearFolderSortPrefs = useCallback(() => {
    setSettings((prev) =>
      Object.keys(prev.folderSortPrefs).length === 0
        ? prev
        : { ...prev, folderSortPrefs: {} },
    );
  }, []);

  return {
    quickLocations,
    tabs,
    activeTabId,
    activeTab,
    openNewTab,
    duplicateTab,
    switchTab,
    closeTab,
    closeOtherTabs,
    closeTabsToRight,
    cycleTab,
    getTabScrollTop,
    setTabScrollTop,
    getPathScrollTop,
    leftParentPath,
    leftFolders,
    activePath,
    listing,
    loadingRight,
    errorRight,
    canGoBack,
    canGoForward,
    viewMode,
    setViewMode,
    folderViewMode,
    setFolderViewMode,
    folderStats,
    computingFolderStats,
    requestFolderCovers,
    requestFolderCoversInBackground,
    requestFolderSizes,
    refreshFolderCovers,
    invalidateFolderStats,
    autoStatsSkipped,
    thumbSize,
    setThumbSize,
    showFilenames,
    setShowFilenames,
    sortField: effectiveSort.field,
    setSortField,
    sortOrder: effectiveSort.order,
    setSortOrder,
    changeSort,
    isFolderCustomSort: effectiveSort.isCustom,
    setFolderSortScope,
    clearFolderSortPrefs,
    typeFilter,
    setTypeFilter: changeTypeFilter,
    searchQuery,
    setSearchQuery,
    theme,
    setTheme,
    leftPaneWidth,
    setLeftPaneWidth,
    sidebarCollapsed,
    setSidebarCollapsed,
    settings,
    updateSettings,
    exportSettingsJson,
    importSettingsJson,
    updateImageFilter,
    resetImageFilter,
    updateTypePreset,
    resetSettings,
    clearVisitedFolders,
    pinnedFolders,
    togglePinFolder,
    pinnedDestinations,
    togglePinDestination,
    hidePaths,
    unhidePaths,
    clearHiddenPaths,
    adMarkers,
    addAdMarker,
    removeAdMarker,
    recentDestinations,
    recentFolders,
    removeRecentFolder,
    visitedFolders,
    selectedPaths,
    setSelectedPaths,
    multiSelectMode,
    setMultiSelectMode,
    clipboard: clipboardState,
    setClipboard,
    jobs,
    applyJobProgress,
    cancelJob,
    dismissJob,
    isWatchSuppressed,
    undoStack,
    toasts,
    pushToast,
    dismissToast,
    navigateTo,
    previewFolderFromLeft,
    openFolderSmart,
    goBack,
    goForward,
    goHome,
    refreshAll,
    clearSelection,
    selectAll,
    handleItemSelect,
    performMove,
    performCopy,
    performDelete,
    performUndo,
  };
}
