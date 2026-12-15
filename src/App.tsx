import {
  Suspense,
  lazy,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { confirm } from "@tauri-apps/plugin-dialog";
import { Copy, CornerRightUp, Loader2, X, ZoomIn, ZoomOut } from "lucide-react";
import { useInAppFileDrag, type DropAction } from "./hooks/useInAppFileDrag";
import * as api from "./lib/api";
import {
  formatBytes,
  getBaseName,
  getParentDir,
  sortAndFilterEntries,
} from "./lib/layout";
import { isSamePath } from "./lib/pathScope";
import { extractDominantTint, extractImageAverageRgb } from "./lib/colorExtract";
import {
  buildBackgroundContextMenu,
  buildEntryContextMenu,
  buildFolderContextMenu,
  buildTabContextMenu,
  type ContextMenuRuntime,
} from "./lib/contextMenuBuilders";
import { useExplorerStore } from "./state/useExplorerStore";
import { setAdaptiveAmbientRgb } from "./state/storage";
import { useI18n } from "./lib/i18n";
import {
  defaultBindingForEvent,
  findKeyBindingForEvent,
  loadViewerKeyBindings,
} from "./lib/viewerInput";
import {
  HOME_PATH,
  type AdScanReport,
  type DupFileReport,
  type DupFolderReport,
  type ExplorerTab,
  type FileEntry,
  type IndexStats,
  type OpJobProgress,
  type RootEntry,
  type SearchHit,
  type UpdateCheckResult,
} from "./types/fs";
import {
  getIgnoredUpdateVersion,
  setIgnoredUpdateVersion,
  shouldShowStartupUpdateModal,
} from "./lib/updateCheck";
import { TabBar } from "./components/TabBar";
import { TopBar } from "./components/TopBar";
import { LeftSidebar } from "./components/LeftSidebar";
import { RightPane } from "./components/RightPane";
import { HomeView } from "./components/HomeView";
import { Modals, type ModalState } from "./components/Modals";
import { OperationQueue } from "./components/OperationQueue";
import { TagDialog } from "./components/TagDialog";
import { ContextMenu, type ContextMenuItem } from "./components/ContextMenu";
import type { SettingsTab } from "./components/SettingsModal";
import { ToastStack } from "./components/Toast";

const LightboxModal = lazy(() =>
  import("./components/LightboxModal").then((m) => ({ default: m.LightboxModal })),
);
const SettingsModal = lazy(() =>
  import("./components/SettingsModal").then((m) => ({ default: m.SettingsModal })),
);
const AdScanModal = lazy(() =>
  import("./components/AdScanModal").then((m) => ({ default: m.AdScanModal })),
);
const DuplicateModal = lazy(() =>
  import("./components/DuplicateModal").then((m) => ({ default: m.DuplicateModal })),
);
const SearchOverlay = lazy(() =>
  import("./components/SearchOverlay").then((m) => ({ default: m.SearchOverlay })),
);
const ShortcutsModal = lazy(() =>
  import("./components/ShortcutsModal").then((m) => ({ default: m.ShortcutsModal })),
);
const UpdateModal = lazy(() =>
  import("./components/UpdateModal").then((m) => ({ default: m.UpdateModal })),
);

function getDriveKey(p: string): string {
  const trimmed = p.trim();
  const m = /^([a-zA-Z]:)/.exec(trimmed);
  if (m) return m[1].toLowerCase();
  const unc = /^(\\\\[^\\]+\\[^\\]+)/.exec(trimmed);
  if (unc) return unc[1].toLowerCase();
  return "";
}

function isSameDrive(src: string, dest: string): boolean {
  const a = getDriveKey(src);
  const b = getDriveKey(dest);
  return Boolean(a && b && a === b);
}

/**
 * 从候选媒体里按「不同子文件夹 / 不同媒体来源」各取一张代表封面，最多 4 张。
 * 普通平铺目录只有一个分组，自然只返回 1 张（保持单图铺满效果）。
 */
function sampleAmbientThumbPaths(
  items: Array<{ path: string; groupKey: string }>,
): string[] {
  const seen = new Set<string>();
  const picked: string[] = [];
  for (const item of items) {
    const key = item.groupKey.trim().toLowerCase() || item.path.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(item.path);
    if (picked.length >= 4) break;
  }
  return picked;
}

function sameRgb(
  a: [number, number, number] | null | undefined,
  b: [number, number, number] | null | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

export function App() {
  const { t } = useI18n();
  const store = useExplorerStore();
  const [modal, setModal] = useState<ModalState>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab | undefined>(
    undefined,
  );
  const [onboardingRevision, setOnboardingRevision] = useState(0);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [pendingLightboxEdge, setPendingLightboxEdge] = useState<{
    targetPath: string;
    edge: "first" | "last";
    frozenItems: FileEntry[];
  } | null>(null);
  const [paneScrolled, setPaneScrolled] = useState(false);
  const [tabAmbients, setTabAmbients] = useState<
    Record<
      string,
      {
        dirPath: string;
        thumbPath: string;
        /** 最多 4 张来自不同子文件夹 / 不同媒体的代表缩略图 */
        thumbPaths?: string[];
        tintRgb?: string;
        /** 与 thumbPaths 对应的主色（最多 4 个不同色） */
        tintRgbs?: string[];
        /** 当前主氛围图的平均 sRGB，供「动态对比」做 WCAG Alpha 合成 */
        avgRgb?: [number, number, number] | null;
      }
    >
  >({});
  const [ambientLoaded, setAmbientLoaded] = useState(false);
  const [outgoingChromeAmbient, setOutgoingChromeAmbient] = useState<string | null>(null);
  const lastChromeAmbientRef = useRef<string | null>(null);
  const chromeAmbientTimerRef = useRef<number | null>(null);
  const [nativeDropTargetPath, setNativeDropTargetPath] = useState<string | null>(null);
  const [nativeDropAction, setNativeDropAction] = useState<"move" | "copy" | null>(null);

  useEffect(() => {
    return () => {
      if (chromeAmbientTimerRef.current !== null) {
        window.clearTimeout(chromeAmbientTimerRef.current);
      }
    };
  }, []);

  // 切回主页或无图目录时，把上一张顶栏氛围平滑淡出而不是生硬消失
  useEffect(() => {
    if (store.activePath === HOME_PATH && lastChromeAmbientRef.current) {
      setOutgoingChromeAmbient(lastChromeAmbientRef.current);
      lastChromeAmbientRef.current = null;
      if (chromeAmbientTimerRef.current !== null) {
        window.clearTimeout(chromeAmbientTimerRef.current);
      }
      const rawScale = Number(
        getComputedStyle(document.documentElement).getPropertyValue("--anim-scale") || "1",
      );
      const scale = Number.isFinite(rawScale) && rawScale > 0 ? rawScale : 0;
      chromeAmbientTimerRef.current = window.setTimeout(
        () => {
          setOutgoingChromeAmbient(null);
          chromeAmbientTimerRef.current = null;
        },
        scale <= 0 ? 40 : Math.round(920 * scale) + 80,
      );
    }
  }, [store.activePath]);
  const [externalDragActive, setExternalDragActive] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    items: ContextMenuItem[];
  } | null>(null);
  const [adScanReport, setAdScanReport] = useState<AdScanReport | null>(null);
  const [adScanning, setAdScanning] = useState(false);
  const [dismissedAdPaths, setDismissedAdPaths] = useState<Set<string>>(new Set());
  const [searchOpen, setSearchOpen] = useState(false);
  const [tagTarget, setTagTarget] = useState<{ path: string; name: string } | null>(null);
  const [dupFileReport, setDupFileReport] = useState<DupFileReport | null>(null);
  const [dupFolderReport, setDupFolderReport] = useState<DupFolderReport | null>(null);
  const [dupScanning, setDupScanning] = useState(false);
  const [roots, setRoots] = useState<RootEntry[]>([]);
  const [indexStats, setIndexStats] = useState<IndexStats | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const resizingRef = useRef(false);
  const internalDragRef = useRef<{
    paths: string[];
    mode: "copy" | "move";
    explicitMode: "copy" | "move" | null;
  } | null>(null);
  const dragInFlightRef = useRef(false);
  const lastInternalDragEndRef = useRef(0);
  const lastInternalDragExplicitModeRef = useRef<"copy" | "move" | null>(null);
  const storeRef = useRef(store);
  storeRef.current = store;
  const overlayOpenRef = useRef(false);
  overlayOpenRef.current =
    lightboxIndex !== null || modal !== null || settingsOpen || updateInfo !== null;

  // 每次启动后延迟静默检测 GitHub 最新 Release：有新版本就弹窗，没有或离线完全静默不打扰。
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void api
        .checkForUpdates()
        .then((res) => {
          if (cancelled) return;
          if (shouldShowStartupUpdateModal(res, getIgnoredUpdateVersion())) {
            setUpdateInfo(res);
          }
        })
        .catch(() => {
          // 离线或 GitHub 不可达时静默忽略，不弹错干扰使用
        });
    }, 1500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  const handleManualCheckUpdates = useCallback(async () => {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    try {
      const res = await api.checkForUpdates();
      if (res.has_update && res.latest_version) {
        setUpdateInfo(res);
      } else {
        storeRef.current.pushToast(
          t("update.upToDate", { version: res.current_version }),
          "success",
        );
      }
    } catch {
      storeRef.current.pushToast(t("update.checkFailed"), "error");
    } finally {
      setCheckingUpdate(false);
    }
  }, [checkingUpdate, t]);

  // 窗口关闭保护：仍有复制/移动/删除任务运行时，先让用户确认再退出。
  // 按 Tauri 2 官方模式：不调用 preventDefault() 时，SDK 会在处理器返回后自动 destroy()。
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;
    let confirming = false;

    void getCurrentWindow()
      .onCloseRequested(async (event) => {
        const runningCount = storeRef.current.jobs.filter(
          (job) => job.state === "running",
        ).length;
        // 没有运行中的任务：直接放行，由 SDK 自动 destroy() 关闭窗口。
        if (runningCount === 0) return;
        // 确认框已打开（重复点击关闭按钮 / 系统关闭请求）：保持拦截。
        if (confirming) {
          event.preventDefault();
          return;
        }
        confirming = true;
        try {
          const leave = await confirm(
            t("app.dialog.tasksRunning", { count: runningCount }),
            {
              title: t("app.dialog.tasksRunningTitle"),
              kind: "warning",
              okLabel: t("app.dialog.quitAnyway"),
              cancelLabel: t("app.dialog.keepWaiting"),
            },
          );
          // 用户选择留下：拦截本次关闭。确认离开时不拦截，SDK 自动 destroy()。
          if (!leave && !disposed) event.preventDefault();
        } finally {
          confirming = false;
        }
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => undefined);

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  // 目录切换/切标签页期间，listing 可能仍属于上一个路径；此时绝不渲染旧条目
  const listingStale = Boolean(
    store.listing &&
      store.activePath !== HOME_PATH &&
      !isSamePath(store.listing.path, store.activePath),
  );

  // 输入框保持同步响应，目录内 2 万条的过滤/排序交给低优先级更新。
  const deferredSearchQuery = useDeferredValue(store.searchQuery);
  // 只有按大小排序时文件夹统计才参与排序；其他模式后台统计返回不应重建画廊。
  const folderStatsForSort =
    store.sortField === "size" ? store.folderStats : undefined;

  // 排序始终按子文件夹聚集：无论「按文件夹」还是「聚合平铺」，同一套图里的
  // 视频/图片都紧挨在一起，不会因为跨目录按名称混排而被打散穿插。
  const sortEntriesByFolder = Boolean(store.listing?.recursive);
  // 分组标题与吸顶条是否渲染："flat"（聚合平铺）只取消分割标题与强制换行，
  // 保留上面的同文件夹相邻排序，让各套素材无缝连续平铺填满每一行。
  const groupRecursiveByFolder =
    Boolean(store.listing?.recursive) && store.settings.recursiveGroupMode !== "flat";

  const hiddenPathSet = useMemo(
    () =>
      new Set(
        store.settings.hiddenPaths.map((p) =>
          p.replace(/[\\/]+$/, "").toLowerCase(),
        ),
      ),
    [store.settings.hiddenPaths],
  );

  const currentPageHiddenCount = useMemo(() => {
    if (hiddenPathSet.size === 0) return 0;
    if (store.activePath === HOME_PATH) {
      let count = 0;
      for (const p of store.recentFolders) {
        if (hiddenPathSet.has(p.replace(/[\\/]+$/, "").toLowerCase())) count++;
      }
      return count;
    }
    if (!store.listing || !isSamePath(store.listing.path, store.activePath)) {
      return 0;
    }
    let count = 0;
    for (const e of store.listing.entries) {
      if (hiddenPathSet.has(e.path.replace(/[\\/]+$/, "").toLowerCase())) count++;
    }
    return count;
  }, [hiddenPathSet, store.activePath, store.listing, store.recentFolders]);

  const visibleEntries = useMemo(() => {
    if (!store.listing) return [];
    if (!isSamePath(store.listing.path, store.activePath)) return [];
    const baseEntries =
      !store.settings.showAppHiddenItems && hiddenPathSet.size > 0
        ? store.listing.entries.filter(
            (e) =>
              !hiddenPathSet.has(e.path.replace(/[\\/]+$/, "").toLowerCase()),
          )
        : store.listing.entries;
    return sortAndFilterEntries(
      baseEntries,
      deferredSearchQuery,
      store.typeFilter,
      store.sortField,
      store.sortOrder,
      sortEntriesByFolder,
      folderStatsForSort,
    );
  }, [
    store.activePath,
    store.settings.showAppHiddenItems,
    hiddenPathSet,
    folderStatsForSort,
    sortEntriesByFolder,
    store.listing,
    deferredSearchQuery,
    store.sortField,
    store.sortOrder,
    store.typeFilter,
  ]);

  const visibleLeftFolders = useMemo(() => {
    if (store.settings.showAppHiddenItems || hiddenPathSet.size === 0) {
      return store.leftFolders;
    }
    return store.leftFolders.filter(
      (f) => !hiddenPathSet.has(f.path.replace(/[\\/]+$/, "").toLowerCase()),
    );
  }, [store.leftFolders, store.settings.showAppHiddenItems, hiddenPathSet]);

  const visibleRecentFolders = useMemo(() => {
    if (store.settings.showAppHiddenItems || hiddenPathSet.size === 0) {
      return store.recentFolders;
    }
    return store.recentFolders.filter(
      (p) => !hiddenPathSet.has(p.replace(/[\\/]+$/, "").toLowerCase()),
    );
  }, [store.recentFolders, store.settings.showAppHiddenItems, hiddenPathSet]);

  const mediaItems = useMemo(() => {
    const videos: FileEntry[] = [];
    const images: FileEntry[] = [];
    for (const e of visibleEntries) {
      if (e.kind === "video") videos.push(e);
      else if (e.kind === "image") images.push(e);
    }
    return [...videos, ...images];
  }, [visibleEntries]);

  // 灯箱跨同级文件夹切换：等 listing 与 activePath 都切到目标目录后，再定位到首张 / 末张，
  // 过渡期间始终保持冻结的旧列表与安全索引，避免因新目录条目数更少而闪退回文件夹页。
  useEffect(() => {
    if (!pendingLightboxEdge) return;
    if (
      !store.listing ||
      !isSamePath(store.listing.path, pendingLightboxEdge.targetPath) ||
      !isSamePath(store.activePath, pendingLightboxEdge.targetPath)
    ) {
      return;
    }
    if (mediaItems.length > 0) {
      setLightboxIndex(
        pendingLightboxEdge.edge === "first" ? 0 : mediaItems.length - 1,
      );
    } else {
      setLightboxIndex(null);
    }
    setPendingLightboxEdge(null);
  }, [mediaItems, pendingLightboxEdge, store.activePath, store.listing]);

  const handleStepSiblingFolder = useCallback(
    async (
      dir: "prev" | "next",
    ): Promise<{ switched: boolean; folderName?: string; reason?: string }> => {
      const activePath = storeRef.current.activePath;
      if (!activePath || activePath === HOME_PATH) {
        return { switched: false, reason: t("app.folderNav.unsupported") };
      }
      const parentPath =
        storeRef.current.listing?.parent_path || getParentDir(activePath);
      if (!parentPath || isSamePath(parentPath, activePath)) {
        return { switched: false, reason: t("app.folderNav.topLevel") };
      }

      const showHidden = storeRef.current.settings.showHiddenFiles;
      const showAppHidden = storeRef.current.settings.showAppHiddenItems;
      const hiddenSet = new Set(
        storeRef.current.settings.hiddenPaths.map((p) =>
          p.replace(/[\\/]+$/, "").toLowerCase(),
        ),
      );
      const curFilter = storeRef.current.typeFilter;
      let siblings: Array<{ name: string; path: string }> = [];
      try {
        const folders = await api.listSubfolders(parentPath, showHidden);
        const visibleSiblings =
          !showAppHidden && hiddenSet.size > 0
            ? folders.filter(
                (f) =>
                  isSamePath(f.path, activePath) ||
                  !hiddenSet.has(f.path.replace(/[\\/]+$/, "").toLowerCase()),
              )
            : folders;
        const collator = new Intl.Collator("zh-CN", {
          numeric: true,
          sensitivity: "base",
        });
        siblings = [...visibleSiblings].sort((a, b) => collator.compare(a.name, b.name));
      } catch {
        return { switched: false, reason: t("app.folderNav.readFailed") };
      }

      const curIdx = siblings.findIndex((f) => isSamePath(f.path, activePath));
      if (curIdx < 0) {
        return { switched: false, reason: t("app.folderNav.noSibling") };
      }

      const step = dir === "next" ? 1 : -1;
      const maxProbes = 24;
      let probes = 0;
      for (
        let i = curIdx + step;
        i >= 0 && i < siblings.length && probes < maxProbes;
        i += step
      ) {
        const candidate = siblings[i];
        probes += 1;
        try {
          // 探测候选同级文件夹必须 keepGeneration=true，绝不能推进后端缩略图代际，
          // 否则会导致当前或缓存目录的 thumb:// 请求全部返回 204 无法加载。
          const listing = await api.listDirectory(candidate.path, showHidden, true);
          const hasAnyMedia = listing.entries.some((e) => {
            if (
              !showAppHidden &&
              hiddenSet.size > 0 &&
              hiddenSet.has(e.path.replace(/[\\/]+$/, "").toLowerCase())
            ) {
              return false;
            }
            if (curFilter === "image") return e.kind === "image";
            if (curFilter === "video") return e.kind === "video";
            return e.kind === "image" || e.kind === "video";
          });
          if (!hasAnyMedia) continue;

          setPendingLightboxEdge({
            targetPath: candidate.path,
            edge: dir === "next" ? "first" : "last",
            frozenItems: mediaItems,
          });
          try {
            await storeRef.current.navigateTo(candidate.path, parentPath);
          } catch (navErr) {
            setPendingLightboxEdge(null);
            throw navErr;
          }
          return { switched: true, folderName: candidate.name };
        } catch {
          // 跳过无权限或已失效的同级文件夹
        }
      }

      return {
        switched: false,
        reason:
          dir === "next"
            ? t("app.folderNav.last")
            : t("app.folderNav.first"),
      };
    },
    [mediaItems],
  );

  // 只要跨文件夹切换仍在过渡中，始终向灯箱提供冻结列表，防止新目录数量更少导致瞬间越界关闭
  const lightboxItems = pendingLightboxEdge
    ? pendingLightboxEdge.frozenItems
    : mediaItems;
  const effectiveLightboxIndex =
    lightboxIndex === null
      ? null
      : lightboxItems.length > 0
        ? Math.min(lightboxIndex, lightboxItems.length - 1)
        : null;

  const hasFolders = useMemo(
    () => visibleEntries.some((e) => e.kind === "folder"),
    [visibleEntries],
  );
  const hasMedia = useMemo(
    () => visibleEntries.some((e) => e.kind !== "folder"),
    [visibleEntries],
  );

  const selectedArray = useMemo(
    () => Array.from(store.selectedPaths),
    [store.selectedPaths],
  );

  const selectedTotalSize = useMemo(() => {
    if (!store.listing) return 0;
    let sum = 0;
    for (const item of store.listing.entries) {
      if (store.selectedPaths.has(item.path)) sum += item.size;
    }
    return sum;
  }, [store.listing, store.selectedPaths]);

  const clipboardCutPaths = useMemo(() => {
    if (!store.clipboard || store.clipboard.mode !== "cut") return new Set<string>();
    return new Set(store.clipboard.paths);
  }, [store.clipboard]);

  const normAmbientPath = useCallback(
    (p: string) => p.trim().replace(/[\\/]+$/, "").toLowerCase(),
    [],
  );

  // 清理已关闭标签页的氛围底图缓存
  useEffect(() => {
    const aliveIds = new Set(store.tabs.map((t) => t.id));
    setTabAmbients((prev) => {
      let changed = false;
      const next: typeof prev = {};
      for (const [id, entry] of Object.entries(prev)) {
        if (aliveIds.has(id)) {
          next[id] = entry;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [store.tabs]);

  // 同步当前目录的初始滚动状态；切回主页时清空氛围，目录间切换时保留上一目录氛围直到新目录采样到位（彻底消除空白闪屏）
  useEffect(() => {
    const tabId = store.activeTabId;
    if (!tabId || store.activePath === HOME_PATH) {
      setPaneScrolled(false);
      setAmbientLoaded(false);
      if (tabId) {
        setTabAmbients((prev) => {
          if (!(tabId in prev)) return prev;
          const next = { ...prev };
          delete next[tabId];
          return next;
        });
      }
      return;
    }
    const initTop = store.getPathScrollTop(tabId, store.activePath);
    setPaneScrolled(initTop > 12);
  }, [store.activeTabId, store.activePath, store.getPathScrollTop]);

  // 仅当 listing.path 与当前标签页 activePath 一致时才采样，防止多标签页切换瞬间串台
  useEffect(() => {
    if (store.activePath === HOME_PATH || !store.activeTabId) return;
    if (!store.listing) return;
    const activeNorm = normAmbientPath(store.activePath);
    if (normAmbientPath(store.listing.path) !== activeNorm) return;

    const existing = tabAmbients[store.activeTabId];
    if (
      existing &&
      normAmbientPath(existing.dirPath) === activeNorm &&
      existing.thumbPath
    ) {
      return;
    }

    if (mediaItems.length > 0) {
      // 按子文件夹（递归筛选时 relative_dir 不同）各取一张代表图，
      // 普通平铺目录只有一个分组，仍然保持单张铺满。
      const candidates = mediaItems.map((entry) => ({
        path: entry.path,
        groupKey: entry.relative_dir || getParentDir(entry.path) || "",
      }));
      const sampled = sampleAmbientThumbPaths(candidates);
      const idx = Math.floor(Math.random() * sampled.length);
      const primary = sampled[idx] ?? mediaItems[0].path;
      const thumbPaths = [
        primary,
        ...sampled.filter((p) => p !== primary),
      ].slice(0, 4);
      const tabId = store.activeTabId;
      const dirPath = store.activePath;
      setTabAmbients((prev) => ({
        ...prev,
        [tabId]: {
          dirPath,
          thumbPath: primary,
          thumbPaths,
          tintRgb: undefined,
          tintRgbs: [],
          avgRgb: prev[tabId]?.avgRgb ?? null,
        },
      }));
      return;
    }

    const folderCovers: Array<{ path: string; groupKey: string }> = [];
    for (const entry of visibleEntries) {
      if (entry.kind === "folder") {
        const previews = store.folderStats[entry.path]?.preview_images;
        if (previews && previews.length > 0) {
          folderCovers.push({ path: previews[0], groupKey: entry.path });
        }
      }
    }
    if (folderCovers.length > 0) {
      const sampled = sampleAmbientThumbPaths(folderCovers);
      const idx = Math.floor(Math.random() * sampled.length);
      const primary = sampled[idx] ?? folderCovers[0].path;
      const thumbPaths = [
        primary,
        ...sampled.filter((p) => p !== primary),
      ].slice(0, 4);
      const tabId = store.activeTabId;
      const dirPath = store.activePath;
      setTabAmbients((prev) => ({
        ...prev,
        [tabId]: {
          dirPath,
          thumbPath: primary,
          thumbPaths,
          tintRgb: undefined,
          tintRgbs: [],
          avgRgb: prev[tabId]?.avgRgb ?? null,
        },
      }));
      return;
    }

    // 如果新目录彻底没有媒体也没有子文件夹（或统计已结束仍无封面），才清理旧氛围
    if (!store.computingFolderStats && !hasFolders) {
      const tabId = store.activeTabId;
      setTabAmbients((prev) => {
        if (!(tabId in prev)) return prev;
        const next = { ...prev };
        delete next[tabId];
        return next;
      });
    }
  }, [
    hasFolders,
    mediaItems,
    normAmbientPath,
    store.activePath,
    store.activeTabId,
    store.computingFolderStats,
    store.folderStats,
    store.listing,
    tabAmbients,
    visibleEntries,
  ]);

  // 过渡期间保留上一目录的氛围，等新目录氛围采样就绪后再一次平滑溶色切换，消除顶栏 1~2 秒闪动
  const activeAmbient = useMemo(() => {
    if (!store.activeTabId || store.activePath === HOME_PATH) return null;
    return tabAmbients[store.activeTabId] ?? null;
  }, [store.activePath, store.activeTabId, tabAmbients]);

  const tabTints = useMemo(() => {
    const map: Record<string, string> = {};
    for (const [id, entry] of Object.entries(tabAmbients)) {
      if (entry.tintRgb) {
        map[id] = entry.tintRgb;
      }
    }
    return map;
  }, [tabAmbients]);

  const activeAmbientThumbUrl = useMemo(() => {
    if (!activeAmbient) return null;
    return api.getThumbUrl(activeAmbient.thumbPath, 240, store.listing?.generation);
  }, [activeAmbient, store.listing?.generation]);

  // 多色氛围：一次加载最多 4 张代表封面，分别取主色并记录首张氛围图亮度
  const activeAmbientThumbUrls = useMemo(() => {
    if (!activeAmbient) return [] as string[];
    const paths =
      activeAmbient.thumbPaths && activeAmbient.thumbPaths.length > 0
        ? activeAmbient.thumbPaths
        : [activeAmbient.thumbPath];
    return paths.map((path) =>
      api.getThumbUrl(path, 240, store.listing?.generation),
    );
  }, [
    activeAmbient?.thumbPath,
    activeAmbient?.thumbPaths,
    store.listing?.generation,
  ]);

  const activeAmbientRgb = activeAmbient?.avgRgb ?? null;

  const needsMultiAmbientExtract =
    store.settings.galleryBgMode !== "none" ||
    store.settings.chromeTextColorMode === "adaptive";

  useEffect(() => {
    const tabId = store.activeTabId;
    const dirPath = activeAmbient?.dirPath;
    if (
      !needsMultiAmbientExtract ||
      !tabId ||
      !activeAmbient ||
      !dirPath ||
      activeAmbientThumbUrls.length === 0
    ) {
      return;
    }
    let cancelled = false;
    const tints: Array<string | null> = new Array(
      activeAmbientThumbUrls.length,
    ).fill(null);
    let averageRgb: [number, number, number] | null = null;
    let remaining = activeAmbientThumbUrls.length;

    const finish = () => {
      if (cancelled) return;
      const tintRgbs: string[] = [];
      for (const tint of tints) {
        if (tint && !tintRgbs.includes(tint)) tintRgbs.push(tint);
      }
      setTabAmbients((prev) => {
        const cur = prev[tabId];
        if (!cur || cur.dirPath !== dirPath) return prev;
        const nextTint = tints[0] ?? cur.tintRgb;
        const nextTints = tintRgbs.slice(0, 4);
        const nextAvgRgb = averageRgb ?? cur.avgRgb ?? null;
        if (
          cur.tintRgb === nextTint &&
          (cur.tintRgbs ?? []).join("|") === nextTints.join("|") &&
          sameRgb(cur.avgRgb, nextAvgRgb)
        ) {
          return prev;
        }
        return {
          ...prev,
          [tabId]: {
            ...cur,
            tintRgb: nextTint,
            tintRgbs: nextTints,
            avgRgb: nextAvgRgb,
          },
        };
      });
    };

    // 让目录网格首帧先绘制，60ms 后再执行多图主色提取，避免与首屏缩略图解码抢主线程
    const startTimer = window.setTimeout(() => {
      if (cancelled) return;
      activeAmbientThumbUrls.forEach((url, index) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.decoding = "async";
        const settle = () => {
          if (cancelled) return;
          if (index === 0) {
            const value = extractImageAverageRgb(img);
            if (value !== null) averageRgb = value;
          }
          tints[index] = extractDominantTint(img);
          remaining -= 1;
          if (remaining <= 0) finish();
        };
        img.onload = settle;
        img.onerror = () => {
          if (cancelled) return;
          remaining -= 1;
          if (remaining <= 0) finish();
        };
        img.src = url;
      });
    }, 60);

    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
    };
  }, [
    activeAmbient?.dirPath,
    activeAmbient?.thumbPath,
    activeAmbientThumbUrls.join("|"),
    needsMultiAmbientExtract,
    store.activeTabId,
  ]);

  // 「动态对比」：氛围图平均色 / 主题 / 磨砂 Alpha 变化时立即重算顶底栏字色
  useEffect(() => {
    setAdaptiveAmbientRgb(activeAmbientRgb, store.settings);
  }, [activeAmbientRgb, store.settings, store.theme]);

  /** 顶栏氛围图加载完成（含缓存命中）时同步主色与平均色 */
  const applyAmbientImageSample = (img: HTMLImageElement) => {
    if (!img.complete || img.naturalWidth === 0) return;
    const tabId = store.activeTabId;
    if (!tabId) return;
    const tint = extractDominantTint(img);
    const averageRgb = extractImageAverageRgb(img);
    setTabAmbients((prev) => {
      const cur = prev[tabId];
      if (!cur) return prev;
      const nextTint = tint ?? cur.tintRgb;
      const nextAvgRgb = averageRgb ?? cur.avgRgb ?? null;
      const nextTints =
        cur.tintRgbs && cur.tintRgbs.length > 0
          ? cur.tintRgbs
          : tint
            ? [tint]
            : [];
      if (
        cur.tintRgb === nextTint &&
        sameRgb(cur.avgRgb, nextAvgRgb) &&
        (cur.tintRgbs ?? []).join("|") === nextTints.join("|")
      ) {
        return prev;
      }
      return {
        ...prev,
        [tabId]: {
          ...cur,
          tintRgb: nextTint,
          tintRgbs: nextTints,
          avgRgb: nextAvgRgb,
        },
      };
    });
  };

  // 前后端缓存上限实时一致：启动与设置变化时立即同步到 Rust 原子变量
  useEffect(() => {
    void api
      .setThumbnailCacheLimit(store.settings.thumbCacheMaxMb)
      .catch(() => undefined);
  }, [store.settings.thumbCacheMaxMb]);

  // 视频缩略图取帧时间：前端的 thumb:// URL 会带上 vt 参数，设置变化后重新取帧。
  useEffect(() => {
    api.setVideoThumbTimeSec(store.settings.videoThumbTimeSec);
  }, [store.settings.videoThumbTimeSec]);

  // 启动 8 秒后空闲整理磁盘缩略图缓存（按用户设定的上限 LRU 淘汰）
  useEffect(() => {
    const limitMb = store.settings.thumbCacheMaxMb;
    if (!limitMb || limitMb <= 0) return;
    const timer = window.setTimeout(() => {
      void api.pruneThumbnailCache(limitMb).catch(() => {});
    }, 8000);
    return () => window.clearTimeout(timer);
    // 仅在启动时触发一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 当前目录里与「广告标记」同名的文件（纯前端比对，进入目录即得出，无需扫描）
  const adHits = useMemo(() => {
    if (store.adMarkers.length === 0 || !store.listing) return [] as FileEntry[];
    const markers = store.adMarkers;
    return visibleEntries.filter((entry) => {
      const lower = entry.name.toLowerCase();
      return markers.some((m) =>
        m.contains ? lower.includes(m.pattern) : lower === m.pattern,
      );
    });
  }, [store.adMarkers, store.listing, visibleEntries]);

  const pendingAdHits = useMemo(
    () => adHits.filter((entry) => !dismissedAdPaths.has(entry.path)),
    [adHits, dismissedAdPaths],
  );

  const runAdScan = useCallback(
    async (scope: "current" | "drive") => {
      if (store.adMarkers.length === 0) {
        store.pushToast(t("app.toast.adMarkHint"), "info");
        return;
      }
      let roots: string[] = [];
      let depth = 8;
      if (scope === "current") {
        if (!store.activePath || store.activePath === HOME_PATH) {
          store.pushToast(t("app.toast.openFolderFirst"), "info");
          return;
        }
        roots = [store.activePath];
        depth = 8;
      } else {
        const picked = await api.pickFolderDialog(t("app.dialog.pickScanRoot"));
        if (!picked) return;
        roots = [picked];
        depth = 12;
      }
      setAdScanning(true);
      try {
        const report = await api.scanAdFiles(
          roots,
          store.adMarkers.map((m) => ({ pattern: m.pattern, contains: m.contains })),
          depth,
          2000,
        );
        setAdScanReport(report);
        if (report.hits.length === 0) {
          store.pushToast(
            t("app.toast.scanDone", {
            dirs: report.scanned_dirs,
            files: report.scanned_files,
          }),
            "info",
          );
        }
      } catch (err) {
        store.pushToast(
        t("app.toast.scanFailed", { error: String(err) }),
        "error",
      );
      } finally {
        setAdScanning(false);
      }
    },
    [store],
  );

  // 自动清理（默认关闭）：进入目录后命中标记就直接移入回收站，同一批路径只处理一次
  const autoCleanSigRef = useRef("");
  useEffect(() => {
    if (!store.settings.autoCleanAds) {
      autoCleanSigRef.current = "";
      return;
    }
    if (adHits.length === 0) {
      autoCleanSigRef.current = "";
      return;
    }
    const signature = adHits
      .map((entry) => entry.path)
      .sort()
      .join("|");
    if (signature === autoCleanSigRef.current) return;
    autoCleanSigRef.current = signature;
    void store.performDelete(
      adHits.map((entry) => entry.path),
      false,
      {
        silentQueue: true,
        customSuccessToast: (n) => t("app.toast.adDeleted", { count: n }),
      },
    );
  }, [adHits, store]);

  // 索引库 / 标签 / 去重
  const refreshLibraryMeta = useCallback(async () => {
    try {
      const [rootList, stats] = await Promise.all([api.listRoots(), api.indexStats()]);
      setRoots(rootList);
      setIndexStats(stats);
    } catch {
      // 忽略
    }
  }, []);

  useEffect(() => {
    void refreshLibraryMeta();
  }, [refreshLibraryMeta]);

  const handleAddRoot = useCallback(async () => {
    const picked = await api.pickFolderDialog(t("app.dialog.pickIndexRoot"));
    if (!picked) return;
    try {
      setRoots(await api.addRoot(picked));
      storeRef.current.pushToast(
        t("app.toast.indexAdded"),
        "success",
      );
    } catch (err) {
      storeRef.current.pushToast(String(err), "error");
    }
  }, []);

  const handleRemoveRoot = useCallback(async (path: string) => {
    try {
      setRoots(await api.removeRoot(path));
      setIndexStats(await api.indexStats());
    } catch (err) {
      storeRef.current.pushToast(String(err), "error");
    }
  }, []);

  const handleRebuildIndex = useCallback(async () => {
    try {
      await api.rebuildIndex();
      storeRef.current.pushToast(t("app.toast.indexRebuildStart"), "info");
      window.setTimeout(() => {
        void api.indexStats().then(setIndexStats).catch(() => undefined);
      }, 500);
    } catch (err) {
      storeRef.current.pushToast(String(err), "error");
    }
  }, []);

  const handleScanDupFiles = useCallback(async () => {
    if (roots.length === 0) {
      storeRef.current.pushToast(t("app.toast.indexNeedRoot"), "info");
      return;
    }
    setDupScanning(true);
    try {
      setDupFileReport(await api.scanDuplicateFiles(roots.map((root) => root.path)));
    } catch (err) {
      storeRef.current.pushToast(String(err), "error");
    } finally {
      setDupScanning(false);
    }
  }, [roots]);

  const handleScanDupFolders = useCallback(async () => {
    const path = storeRef.current.activePath;
    if (!path || path === HOME_PATH) {
      storeRef.current.pushToast(t("app.toast.openFolderFirst"), "info");
      return;
    }
    setDupScanning(true);
    try {
      setDupFolderReport(
        await api.scanDuplicateFolders(
          path,
          storeRef.current.settings.setFolderKeywords,
        ),
      );
    } catch (err) {
      storeRef.current.pushToast(String(err), "error");
    } finally {
      setDupScanning(false);
    }
  }, []);

  const handleOpenSearchHit = useCallback((hit: SearchHit) => {
    setSearchOpen(false);
    if (hit.kind === "folder") {
      void storeRef.current.navigateTo(hit.path, hit.path);
    } else {
      void api.openWithDefaultApp(hit.path).catch((err) => {
        storeRef.current.pushToast(String(err), "error");
      });
    }
  }, []);

  const handleOpenEntry = useCallback(
    (entry: FileEntry) => {
      if (entry.kind === "folder") {
        void store.openFolderSmart(entry.path);
        return;
      }
      if (entry.kind === "image" || entry.kind === "video") {
        const idx = mediaItems.findIndex((m) => m.path === entry.path);
        if (idx >= 0) {
          setLightboxIndex(idx);
          return;
        }
      }
      void api.openWithDefaultApp(entry.path).catch((err) => {
        store.pushToast(
        t("app.toast.openFileFailed", { error: String(err) }),
        "error",
      );
      });
    },
    [mediaItems, store],
  );

  const handlePasteToActive = useCallback(async () => {
    if (!store.activePath || store.activePath === HOME_PATH) return;

    // 优先用系统剪贴板：从资源管理器复制过来的文件也能直接粘进来
    let source: { paths: string[]; cut: boolean } | null = store.clipboard
      ? { paths: store.clipboard.paths, cut: store.clipboard.mode === "cut" }
      : null;
    try {
      const system = await api.getSystemClipboard();
      if (system && system.paths.length > 0) {
        source = { paths: system.paths, cut: system.cut };
      }
    } catch {
      // 读不到就退回 Folio 内部剪贴板
    }
    if (!source || source.paths.length === 0) return;

    if (source.cut) {
      await store.performMove(
        source.paths,
        store.activePath,
        store.settings.defaultConflictMode,
      );
      if (
        store.clipboard &&
        store.clipboard.paths.join("|") === source.paths.join("|")
      ) {
        store.setClipboard(null);
      }
    } else {
      await store.performCopy(
        source.paths,
        store.activePath,
        store.settings.defaultConflictMode,
      );
      // 复制粘贴完成后自动收起底栏剪贴板提示（系统剪贴板仍保留，可再次 Ctrl+V）
      if (
        store.clipboard &&
        store.clipboard.paths.join("|") === source.paths.join("|")
      ) {
        store.setClipboard(null);
      }
    }
  }, [store]);

  // 单实例唤起的路径：目录直接打开，文件定位到父目录
  const openLaunchPath = useCallback(async (raw: string, newTab: boolean) => {
    const path = raw.trim();
    if (!path) return;
    let target = path;
    try {
      if (!(await api.pathIsDirectory(path))) target = getParentDir(path);
    } catch {
      target = getParentDir(path);
    }
    if (!target) return;
    if (newTab) {
      await storeRef.current.openNewTab(target, target, true);
    } else {
      await storeRef.current.openFolderSmart(target);
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void (async () => {
      try {
        const fn = await listen<string>("folio-open-path", (event) => {
          if (event.payload) void openLaunchPath(event.payload, true);
        });
        if (disposed) fn();
        else unlisten = fn;
      } catch {
        // 事件不可用时忽略，冷启动路径仍会处理
      }
      try {
        const initial = await api.takeLaunchPath();
        if (initial) void openLaunchPath(initial, false);
      } catch {
        // 无命令行路径
      }
    })();
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [openLaunchPath]);

  // 目录实时监听 + 操作队列事件（只注册一次，避免重复监听）
  useEffect(() => {
    let disposed = false;
    let unlistenFs: (() => void) | null = null;
    let unlistenJobs: (() => void) | null = null;
    let unlistenIndex: (() => void) | null = null;
    let debounce: number | null = null;
    // 防抖窗口内累积所有变更路径，统一让相关文件夹统计失效
    let changedPaths: string[] = [];

    listen<{ dir: string; paths: string[] }>("folio-fs-change", (event) => {
      const cur = storeRef.current;
      if (!cur.listing || cur.activePath === HOME_PATH) return;
      if (event.payload.dir.toLowerCase() !== cur.activePath.toLowerCase()) return;
      // 自己刚做过文件操作，别被自己的改动触发刷新
      if (cur.isWatchSuppressed()) return;
      changedPaths.push(event.payload.dir, ...event.payload.paths);
      if (debounce) window.clearTimeout(debounce);
      debounce = window.setTimeout(() => {
        debounce = null;
        const batch = changedPaths;
        changedPaths = [];
        const latest = storeRef.current;
        if (latest.isWatchSuppressed()) return;
        latest.invalidateFolderStats(batch);
        void latest.refreshAll(true);
      }, 400);
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenFs = fn;
      })
      .catch(() => undefined);

    listen<OpJobProgress>("folio-op-progress", (event) => {
      storeRef.current.applyJobProgress(event.payload);
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenJobs = fn;
      })
      .catch(() => undefined);

    listen<{ done?: boolean; persisted?: boolean }>("folio-index-progress", (event) => {
      if (event.payload?.done && event.payload.persisted === false) {
        storeRef.current.pushToast(
          t("app.toast.indexPersistFailed"),
          "error",
        );
      }
      void api
        .indexStats()
        .then((stats) => setIndexStats(stats))
        .catch(() => undefined);
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenIndex = fn;
      })
      .catch(() => undefined);

    return () => {
      disposed = true;
      unlistenFs?.();
      unlistenJobs?.();
      unlistenIndex?.();
      if (debounce) window.clearTimeout(debounce);
    };
  }, []);

  // 只监听当前浏览的目录（变化由上面的 folio-fs-change 处理）
  useEffect(() => {
    const path = store.activePath;
    void api
      .setWatchedDirectory(path && path !== HOME_PATH ? path : null)
      .catch(() => undefined);
  }, [store.activePath]);

  const handleStartNativeDrag = useCallback(
    (
      paths: string[],
      mode: "copy" | "move",
      explicitMode: "copy" | "move" | null = null,
    ) => {
      if (dragInFlightRef.current || overlayOpenRef.current || paths.length === 0) {
        return;
      }
      dragInFlightRef.current = true;
      internalDragRef.current = { paths, mode, explicitMode };
      void api
        .startNativeDrag(paths, mode)
      .then((result) => {
        if (result === "moved") {
          void storeRef.current.refreshAll();
        }
      })
      .catch((err) => {
        storeRef.current.pushToast(
        t("app.toast.dragFailed", { error: String(err) }),
        "error",
      );
      })
      .finally(() => {
        lastInternalDragEndRef.current = Date.now();
        lastInternalDragExplicitModeRef.current = explicitMode;
        dragInFlightRef.current = false;
        internalDragRef.current = null;
        setNativeDropTargetPath(null);
        setNativeDropAction(null);
        setExternalDragActive(false);
      });
  }, []);

  const externalDragModeRef = useRef<DropAction>(store.settings.externalDragMode);
  externalDragModeRef.current = store.settings.externalDragMode;

  const executeDropToFolder = useCallback(
    (validPaths: string[], destDir: string, explicitMode: DropAction | null) => {
      const curStore = storeRef.current;
      const conflictMode = curStore.settings.defaultConflictMode;
      if (explicitMode === "move") {
        void curStore.performMove(validPaths, destDir, conflictMode);
        return;
      }
      if (explicitMode === "copy") {
        void curStore.performCopy(validPaths, destDir, conflictMode);
        return;
      }
      const sameDrive: string[] = [];
      const diffDrive: string[] = [];
      for (const p of validPaths) {
        if (isSameDrive(p, destDir)) sameDrive.push(p);
        else diffDrive.push(p);
      }
      if (sameDrive.length > 0) {
        void curStore.performMove(sameDrive, destDir, conflictMode);
      }
      if (diffDrive.length > 0) {
        void curStore.performCopy(diffDrive, destDir, conflictMode);
      }
    },
    [],
  );

  const hitTestFolderAtCss = useCallback(
    (
      clientX: number,
      clientY: number,
    ): { path: string; inAddressBar: boolean; label: string } | null => {
      const bar = document.querySelector<HTMLElement>(".address-bar");
      if (bar) {
        const barRect = bar.getBoundingClientRect();
        if (
          clientX >= barRect.left &&
          clientX <= barRect.right &&
          clientY >= barRect.top - 6 &&
          clientY <= barRect.bottom + 6
        ) {
          const nodes = bar.querySelectorAll<HTMLElement>("[data-folder-drop]");
          for (const node of nodes) {
            const rect = node.getBoundingClientRect();
            if (clientX >= rect.left - 3 && clientX <= rect.right + 3) {
              const p = node.dataset.folderDrop;
              if (p) {
                return {
                  path: p,
                  inAddressBar: true,
                  label: node.textContent?.trim() || getBaseName(p) || p,
                };
              }
            }
          }
          return null;
        }
      }
      const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
      const folderEl = el?.closest<HTMLElement>(
        "[data-left-folder], [data-folder-drop]",
      );
      const p = folderEl?.dataset.leftFolder ?? folderEl?.dataset.folderDrop ?? null;
      if (!p) return null;
      return {
        path: p,
        inAddressBar: false,
        label: getBaseName(p) || p,
      };
    },
    [],
  );

  const {
    inAppDropTargetPath,
    inAppDropAction,
    dragGhost,
    beginPointerDrag,
  } = useInAppFileDrag({
    disabledRef: overlayOpenRef,
    externalDragModeRef,
    hitTestFolder: hitTestFolderAtCss,
    onDropInside: executeDropToFolder,
    onHandoffNativeDrag: handleStartNativeDrag,
  });

  const effectiveDropTargetPath = inAppDropTargetPath ?? nativeDropTargetPath;
  const effectiveDropAction = inAppDropTargetPath
    ? inAppDropAction
    : nativeDropAction;

  // Listen to native OS drag-drop events once per app lifetime (prevent duplicate listener leaks)
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let disposed = false;

    const norm = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();
    const filterValidDropPaths = (paths: string[], dest: string) => {
      const targetNorm = norm(dest);
      return paths.filter((p) => {
        const pNorm = norm(p);
        if (pNorm === targetNorm) return false;
        if (
          targetNorm.startsWith(`${pNorm}\\`) ||
          targetNorm.startsWith(`${pNorm}/`)
        ) {
          return false;
        }
        if (norm(getParentDir(p)) === targetNorm) return false;
        return true;
      });
    };
    const executeExplorerDrop = (
      curStore: typeof store,
      validPaths: string[],
      destDir: string,
      explicitMode: "copy" | "move" | null,
    ) => {
      const conflictMode = curStore.settings.defaultConflictMode;
      if (explicitMode === "move") {
        void curStore.performMove(validPaths, destDir, conflictMode);
        return;
      }
      if (explicitMode === "copy") {
        void curStore.performCopy(validPaths, destDir, conflictMode);
        return;
      }
      const sameDrive: string[] = [];
      const diffDrive: string[] = [];
      for (const p of validPaths) {
        if (isSameDrive(p, destDir)) sameDrive.push(p);
        else diffDrive.push(p);
      }
      if (sameDrive.length > 0) {
        void curStore.performMove(sameDrive, destDir, conflictMode);
      }
      if (diffDrive.length > 0) {
        void curStore.performCopy(diffDrive, destDir, conflictMode);
      }
    };

    const findFolderTargetAt = (physX: number, physY: number): string | null => {
      const dpr = window.devicePixelRatio || 1;
      // 地址栏面包屑按整条地址栏包围盒 + 各级宽度区间优先命中，避免滑过箭头/内边距时丢高亮。
      const pickAddressCrumb = (x: number, y: number): string | null => {
        const bar = document.querySelector<HTMLElement>(".address-bar");
        if (!bar) return null;
        const barRect = bar.getBoundingClientRect();
        if (
          x < barRect.left ||
          x > barRect.right ||
          y < barRect.top - 6 ||
          y > barRect.bottom + 6
        ) {
          return null;
        }
        const nodes = bar.querySelectorAll<HTMLElement>("[data-folder-drop]");
        for (const node of nodes) {
          const rect = node.getBoundingClientRect();
          if (x >= rect.left - 3 && x <= rect.right + 3) {
            return node.dataset.folderDrop ?? null;
          }
        }
        return null;
      };
      const pick = (x: number, y: number): string | null => {
        const crumbHit = pickAddressCrumb(x, y);
        if (crumbHit) return crumbHit;
        const el = document.elementFromPoint(x, y) as HTMLElement | null;
        const folderEl = el?.closest<HTMLElement>(
          "[data-left-folder], [data-folder-drop]",
        );
        return folderEl?.dataset.leftFolder ?? folderEl?.dataset.folderDrop ?? null;
      };
      // Tauri 一般给物理像素；不同 DPI / 平台下也可能已是逻辑像素，两种都试。
      return pick(physX / dpr, physY / dpr) ?? pick(physX, physY);
    };

    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (disposed || overlayOpenRef.current) return;
        const payload = event.payload;
        const curStore = storeRef.current;

        if (payload.type === "over" || payload.type === "enter") {
          let targetFolder = findFolderTargetAt(
            payload.position.x,
            payload.position.y,
          );
          let dropAction: "move" | "copy" | null = null;
          if (targetFolder) {
            const dragPaths =
              internalDragRef.current?.paths ??
              ("paths" in payload && Array.isArray(payload.paths)
                ? payload.paths
                : null);
            if (internalDragRef.current) {
              const valid = filterValidDropPaths(
                internalDragRef.current.paths,
                targetFolder,
              );
              if (valid.length === 0) {
                targetFolder = null;
              } else {
                dropAction =
                  internalDragRef.current.explicitMode ??
                  (valid.every((p) => isSameDrive(p, targetFolder!))
                    ? "move"
                    : "copy");
              }
            } else if (dragPaths && dragPaths.length > 0) {
              dropAction = dragPaths.every((p) => isSameDrive(p, targetFolder!))
                ? "move"
                : "copy";
            } else {
              dropAction = "copy";
            }
          }
          setNativeDropTargetPath(targetFolder);
          setNativeDropAction(targetFolder ? dropAction : null);
          setExternalDragActive(!internalDragRef.current && !targetFolder);
        } else if (payload.type === "leave") {
          setNativeDropTargetPath(null);
          setNativeDropAction(null);
          setExternalDragActive(false);
        } else if (payload.type === "drop") {
          const targetFolder = findFolderTargetAt(
            payload.position.x,
            payload.position.y,
          );
          const isInternal =
            Boolean(internalDragRef.current) ||
            Date.now() - lastInternalDragEndRef.current < 350;
          const explicitMode =
            internalDragRef.current?.explicitMode ??
            (Date.now() - lastInternalDragEndRef.current < 350
              ? lastInternalDragExplicitModeRef.current
              : null);
          setNativeDropTargetPath(null);
          setNativeDropAction(null);
          setExternalDragActive(false);
          internalDragRef.current = null;
          lastInternalDragExplicitModeRef.current = null;

          const droppedPaths = payload.paths;
          if (!droppedPaths || droppedPaths.length === 0) return;

          if (targetFolder && targetFolder !== HOME_PATH) {
            const valid = filterValidDropPaths(droppedPaths, targetFolder);
            if (valid.length === 0) return;
            executeExplorerDrop(curStore, valid, targetFolder, isInternal ? explicitMode : null);
          } else if (
            !isInternal &&
            curStore.activePath &&
            curStore.activePath !== HOME_PATH
          ) {
            const valid = filterValidDropPaths(droppedPaths, curStore.activePath);
            if (valid.length === 0) return;
            executeExplorerDrop(curStore, valid, curStore.activePath, null);
          }
        }
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {
        // ignore if webview drag listener unavailable
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const triggerRename = useCallback(
    (paths = selectedArray) => {
      if (paths.length === 1) {
        const target = paths[0];
        setModal({
          type: "rename",
          path: target,
          currentName: getBaseName(target),
        });
      } else if (paths.length > 1) {
        setModal({ type: "batch-rename", paths });
      }
    },
    [selectedArray],
  );

  const triggerDelete = useCallback(
    (permanent: boolean, paths = selectedArray) => {
      if (paths.length === 0) return;
      if (permanent) {
        setModal({ type: "confirm-permanent-delete", paths });
      } else {
        void store.performDelete(paths, false);
      }
    },
    [selectedArray, store],
  );

  // Global keyboard shortcuts (when no modal/input is focused)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        lightboxIndex !== null ||
        modal !== null ||
        settingsOpen ||
        searchOpen ||
        shortcutsOpen ||
        tagTarget !== null ||
        adScanReport !== null ||
        dupFileReport !== null ||
        dupFolderReport !== null
      ) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }
      if (
        target?.closest("button, a, [role='button']") &&
        (e.key === "Enter" || e.key === " ")
      ) {
        return;
      }

      // 资源管理器输入映射：优先匹配用户配置，再兜底抑制已被改走的旧默认键。
      const explorerBindings = loadViewerKeyBindings("explorer");
      const explorerBinding = findKeyBindingForEvent(explorerBindings, e);
      if (explorerBinding) {
        e.preventDefault();
        if (explorerBinding.enabled) {
          const command = explorerBinding.command;
          const selectedEntry =
            selectedArray.length > 0
              ? visibleEntries.find((entry) => entry.path === selectedArray[0])
              : undefined;
          switch (command) {
            case "open":
              if (selectedEntry) handleOpenEntry(selectedEntry);
              break;
            case "select":
              if (selectedArray.length === 0 && visibleEntries[0]) {
                store.handleItemSelect(visibleEntries[0].path, visibleEntries);
              }
              break;
            case "rename":
              triggerRename();
              break;
            case "delete":
              triggerDelete(e.shiftKey);
              break;
            case "refresh":
              void store.refreshAll();
              break;
            case "up":
              if (store.activePath !== HOME_PATH) {
                if (store.listing?.parent_path) {
                  void store.navigateTo(
                    store.listing.parent_path,
                    store.listing.parent_path,
                  );
                } else {
                  store.goHome();
                }
              }
              break;
            case "back":
              store.goBack();
              break;
            case "forward":
              store.goForward();
              break;
            case "newTab":
              void store.openNewTab();
              break;
            case "closeTab":
              if (store.activeTabId) void store.closeTab(store.activeTabId);
              break;
            case "contextMenu":
            case "scroll":
            case "none":
              break;
          }
        }
        return;
      }
      if (e.shiftKey) {
        // Shift+Delete = 永久删除：沿用 Delete 的自定义键位（要求该键位本身不带 Shift）
        const shiftDelete = explorerBindings.find(
          (b) =>
            b.command === "delete" &&
            b.code === e.code &&
            Boolean(b.ctrl) === e.ctrlKey &&
            Boolean(b.alt) === e.altKey &&
            Boolean(b.meta) === e.metaKey &&
            !b.shift,
        );
        if (shiftDelete) {
          e.preventDefault();
          if (shiftDelete.enabled) triggerDelete(true);
          return;
        }
      }
      if (defaultBindingForEvent("explorer", e)) {
        // 默认键已被改绑/删除：不再触发旧的内置行为。
        e.preventDefault();
        return;
      }

      if (e.ctrlKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key === "?" && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      } else if (e.ctrlKey && e.key === "Tab") {
        e.preventDefault();
        store.cycleTab(e.shiftKey ? -1 : 1);
      } else if (e.ctrlKey && e.key >= "1" && e.key <= "9") {
        e.preventDefault();
        const num = Number(e.key);
        const targetTab =
          num === 9
            ? store.tabs[store.tabs.length - 1]
            : store.tabs[num - 1];
        if (targetTab) void store.switchTab(targetTab.id);
      } else if (e.ctrlKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        store.setSidebarCollapsed((v) => !v);
      } else if (e.ctrlKey && e.key.toLowerCase() === "h") {
        e.preventDefault();
        const next = !store.settings.showHiddenFiles;
        store.updateSettings({ showHiddenFiles: next });
        store.pushToast(next ? t("app.toast.hiddenShown") : t("app.toast.hiddenHidden"), "info");
      } else if (e.ctrlKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        store.selectAll(visibleEntries);
      } else if (e.ctrlKey && e.key.toLowerCase() === "c" && selectedArray.length > 0) {
        e.preventDefault();
        store.setClipboard({ mode: "copy", paths: selectedArray });
        store.pushToast(
      t("app.toast.copiedToClipboard", { count: selectedArray.length }),
      "info",
    );
      } else if (e.ctrlKey && e.key.toLowerCase() === "x" && selectedArray.length > 0) {
        e.preventDefault();
        store.setClipboard({ mode: "cut", paths: selectedArray });
        store.pushToast(
      t("app.toast.cutToClipboard", { count: selectedArray.length }),
      "info",
    );
      } else if (e.ctrlKey && e.key.toLowerCase() === "v" && store.activePath !== HOME_PATH) {
        e.preventDefault();
        void handlePasteToActive();
      } else if (e.ctrlKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        void store.performUndo();
      } else if (e.key === "Escape") {
        if (contextMenu !== null) {
          setContextMenu(null);
          return;
        }
        if (store.multiSelectMode) {
          store.setMultiSelectMode(false);
          store.clearSelection();
        } else if (store.selectedPaths.size > 1) {
          store.clearSelection();
        } else if (store.activePath !== HOME_PATH) {
          store.clearSelection();
          if (store.listing?.parent_path) {
            void store.navigateTo(
              store.listing.parent_path,
              store.listing.parent_path,
            );
          } else {
            store.goHome();
          }
        }
      } else if (e.altKey && e.key === "Home") {
        e.preventDefault();
        store.goHome();
      } else if (e.altKey && e.key === "ArrowUp" && store.activePath !== HOME_PATH) {
        e.preventDefault();
        if (store.listing?.parent_path) {
          void store.navigateTo(
            store.listing.parent_path,
            store.listing.parent_path,
          );
        } else {
          store.goHome();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    contextMenu,
    handlePasteToActive,
    handleOpenEntry,
    adScanReport,
    dupFileReport,
    dupFolderReport,
    lightboxIndex,
    modal,
    searchOpen,
    selectedArray,
    settingsOpen,
    shortcutsOpen,
    store,
    tagTarget,
    triggerDelete,
    triggerRename,
    visibleEntries,
  ]);

  // Resizable splitter between left & right pane
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!resizingRef.current) return;
      const next = Math.max(180, Math.min(520, e.clientX));
      store.setLeftPaneWidth(next);
    };
    const onUp = () => {
      resizingRef.current = false;
      document.body.style.cursor = "";
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [store]);

  const handleUpLeftParent = () => {
    if (!store.leftParentPath) return;
    const trimmed = store.leftParentPath.replace(/[\\/]+$/, "");
    if (/^[A-Za-z]:$/.test(trimmed)) return;
    const idx = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
    if (idx >= 0) {
      let parent = trimmed.slice(0, idx);
      if (/^[A-Za-z]:$/.test(parent)) parent += "\\";
      if (!parent) parent = "/";
      void store.navigateTo(parent, parent);
    }
  };

  /**
   * Windows 原生右键菜单：交给系统（含 7-Zip 解压、重命名、删除等 shell 扩展）。
   * 返回 true 说明用户确实执行了某个命令，此时刷新一次目录让结果立即出现。
   */
  const openWindowsContextMenu = async (paths: string[], extended = false) => {
    if (paths.length === 0) return;
    try {
      const acted = await api.showWindowsContextMenu(paths, extended);
      if (!acted) return;
      store.invalidateFolderStats(paths);
      // 解压 / 转换等命令在菜单返回后才真正落盘，延迟一次温和刷新兜底。
      window.setTimeout(() => void store.refreshAll(true), 400);
    } catch (err) {
      store.pushToast(
        t("menu.toast.windowsMenuFailed", { error: String(err) }),
        "error",
      );
    }
  };

  /**
   * 右键菜单运行时快照：只把 builder 需要的当前状态与动作传进去，
   * 菜单结构本身放在 `lib/contextMenuBuilders.ts`，App 只负责接线。
   */
  const contextMenuRuntime: ContextMenuRuntime = {
    activePath: store.activePath,
    settings: store.settings,
    pinnedFolders: store.pinnedFolders,
    pinnedDestinations: store.pinnedDestinations,
    recentDestinations: store.recentDestinations,
    recentFolders: store.recentFolders,
    clipboard: store.clipboard,
    adMarkers: store.adMarkers,
    selectedPaths: store.selectedPaths,
    selectedTotalSize,
    visibleEntries,
    tabs: store.tabs,
    performMove: (paths, destDir) => void store.performMove(paths, destDir),
    performCopy: (paths, destDir) => void store.performCopy(paths, destDir),
    performDelete: (paths, permanent) =>
      triggerDelete(permanent, paths),
    pickFolder: (title) => api.pickFolderDialog(title),
    setClipboard: store.setClipboard,
    pushToast: store.pushToast,
    openNewTab: (path, parent) => void store.openNewTab(path, parent),
    navigateTo: (path, root) => void store.navigateTo(path, root),
    togglePinFolder: store.togglePinFolder,
    togglePinDestination: store.togglePinDestination,
    removeRecentFolder: store.removeRecentFolder,
    openEntry: handleOpenEntry,
    addAdMarker: store.addAdMarker,
    removeAdMarker: store.removeAdMarker,
    updateSettings: store.updateSettings,
    refreshAll: () => void store.refreshAll(),
    refreshFolderCovers: (paths) => void store.refreshFolderCovers(paths),
    hidePaths: (paths) => void store.hidePaths(paths),
    unhidePaths: (paths) => void store.unhidePaths(paths),
    isPathAppHidden: (p) =>
      hiddenPathSet.has(p.replace(/[\\/]+$/, "").toLowerCase()),
    revealInExplorer: (path) => void api.revealInExplorer(path),
    showWindowsContextMenu: (paths, extended) =>
      void openWindowsContextMenu(paths, extended),
    openWithDefaultApp: (path) => void api.openWithDefaultApp(path),
    pasteToActive: () => void handlePasteToActive(),
    duplicateTab: (id) => void store.duplicateTab(id),
    closeTab: (id) => void store.closeTab(id),
    closeOtherTabs: (id) => void store.closeOtherTabs(id),
    closeTabsToRight: (id) => void store.closeTabsToRight(id),
    requestNewFolder: (parentDir, moveAfterPaths) =>
      setModal({ type: "new-folder", parentDir, moveAfterPaths }),
    requestRename: triggerRename,
    requestTag: (path, name) => setTagTarget({ path, name }),
  };

  const openEntryContextMenu = (e: React.MouseEvent, entry: FileEntry) => {
    e.preventDefault();
    // Shift + 右键：跳过 Folio 菜单，直接弹系统原生菜单（多选时作用全部选中项）。
    if (e.shiftKey) {
      setContextMenu(null);
      const paths =
        store.selectedPaths.has(entry.path) && store.selectedPaths.size > 0
          ? Array.from(store.selectedPaths)
          : [entry.path];
      void openWindowsContextMenu(paths, true);
      return;
    }
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      items: buildEntryContextMenu(contextMenuRuntime, entry),
    });
  };

  const openFolderContextMenu = (e: React.MouseEvent, folderPath: string) => {
    e.preventDefault();
    if (e.shiftKey) {
      setContextMenu(null);
      void openWindowsContextMenu([folderPath], true);
      return;
    }
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      items: buildFolderContextMenu(contextMenuRuntime, folderPath),
    });
  };

  const openBackgroundContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    if (e.shiftKey && store.activePath !== HOME_PATH) {
      setContextMenu(null);
      const selected = Array.from(store.selectedPaths);
      void openWindowsContextMenu(
        selected.length > 0 ? selected : [store.activePath],
        true,
      );
      return;
    }
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      items: buildBackgroundContextMenu(contextMenuRuntime),
    });
  };

  const openTabContextMenu = (e: React.MouseEvent, tab: ExplorerTab) => {
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      items: buildTabContextMenu(contextMenuRuntime, tab),
    });
  };

  return (
    <div className="app-shell">
      <div className="app-chrome-top">
        {outgoingChromeAmbient && (
          <div
            key={`out_${outgoingChromeAmbient}`}
            className={`app-chrome-ambient outgoing ${paneScrolled ? "scrolled" : ""}`}
            aria-hidden="true"
          >
            <img src={outgoingChromeAmbient} alt="" decoding="async" />
          </div>
        )}
        {activeAmbient && (
          <div
            className={`app-chrome-ambient ${ambientLoaded ? "ready" : ""} ${paneScrolled ? "scrolled" : ""}`}
            aria-hidden="true"
          >
            <img
              key={activeAmbient.thumbPath}
              ref={(img) => {
                // 缓存命中时 onLoad 可能早于/晚于挂载，这里同步补一次采样
                if (img) applyAmbientImageSample(img);
              }}
              src={api.getThumbUrl(
                activeAmbient.thumbPath,
                240,
                store.listing?.generation,
              )}
              crossOrigin="anonymous"
              alt=""
              decoding="async"
              onLoad={(e) => {
                setAmbientLoaded(true);
                applyAmbientImageSample(e.currentTarget);
                const nextUrl = e.currentTarget.src;
                if (
                  lastChromeAmbientRef.current &&
                  lastChromeAmbientRef.current !== nextUrl
                ) {
                  setOutgoingChromeAmbient(lastChromeAmbientRef.current);
                  if (chromeAmbientTimerRef.current !== null) {
                    window.clearTimeout(chromeAmbientTimerRef.current);
                  }
                  const rawScale = Number(
                    getComputedStyle(document.documentElement).getPropertyValue("--anim-scale") ||
                      "1",
                  );
                  const scale = Number.isFinite(rawScale) && rawScale > 0 ? rawScale : 0;
                  chromeAmbientTimerRef.current = window.setTimeout(
                    () => {
                      setOutgoingChromeAmbient(null);
                      chromeAmbientTimerRef.current = null;
                    },
                    scale <= 0 ? 40 : Math.round(560 * scale) + 80,
                  );
                }
                lastChromeAmbientRef.current = nextUrl;
              }}
              onError={() => setAmbientLoaded(false)}
            />
          </div>
        )}
      <TabBar
        tabs={store.tabs}
        activeTabId={store.activeTabId}
        tabTints={tabTints}
        externalDropTargetPath={effectiveDropTargetPath}
        onSelectTab={(id) => void store.switchTab(id)}
        onCloseTab={(id) => void store.closeTab(id)}
        onNewTab={() => void store.openNewTab()}
        onContextMenuTab={openTabContextMenu}
      />

      <TopBar
        activePath={store.activePath}
        parentPath={store.listing?.parent_path ?? null}
        canGoBack={store.canGoBack}
        canGoForward={store.canGoForward}
        sidebarCollapsed={store.sidebarCollapsed}
        onToggleSidebar={() => store.setSidebarCollapsed((v) => !v)}
        onBack={store.goBack}
        onForward={store.goForward}
        onUp={() => {
          if (store.activePath === HOME_PATH) return;
          if (store.listing?.parent_path) {
            void store.navigateTo(
              store.listing.parent_path,
              store.listing.parent_path,
            );
          } else {
            store.goHome();
          }
        }}
        onHome={store.goHome}
        onNavigate={(p) => void store.navigateTo(p, p)}
        onOpenInNewTab={(p) => void store.openNewTab(p, p)}
        onRefresh={() => void store.refreshAll()}
        searchQuery={store.searchQuery}
        onSearchChange={store.setSearchQuery}
        typeFilter={store.typeFilter}
        onTypeFilterChange={store.setTypeFilter}
        activeItemCount={visibleEntries.length}
        hasFolders={hasFolders}
        hasMedia={hasMedia}
        viewMode={store.viewMode}
        onViewModeChange={store.setViewMode}
        folderViewMode={store.folderViewMode}
        onFolderViewModeChange={store.setFolderViewMode}
        thumbSize={store.thumbSize}
        onThumbSizeChange={store.setThumbSize}
        uiScale={store.settings.uiScale}
        homeCardScale={store.settings.homeCardScale}
        folderRowHeight={store.settings.folderRowHeight}
        folderCardWidth={store.settings.folderCardWidth}
        folderCardGap={store.settings.folderCardGap}
        recursiveGroupMode={store.settings.recursiveGroupMode}
        onRecursiveGroupModeChange={(recursiveGroupMode) =>
          store.updateSettings({ recursiveGroupMode })
        }
        galleryBgMode={store.settings.galleryBgMode}
        onGalleryBgModeChange={(galleryBgMode) =>
          store.updateSettings({ galleryBgMode })
        }
        galleryBgIntensity={store.settings.galleryBgIntensity}
        onGalleryBgIntensityChange={(galleryBgIntensity) =>
          store.updateSettings({ galleryBgIntensity })
        }
        glassLevel={store.settings.glassLevel}
        onGlassLevelChange={(glassLevel) => store.updateSettings({ glassLevel })}
        onUpdateScale={(patch) => store.updateSettings(patch)}
        showFilenames={store.showFilenames}
        onToggleFilenames={() => store.setShowFilenames((v) => !v)}
        showHiddenFiles={store.settings.showHiddenFiles}
        onToggleHiddenFiles={() =>
          store.updateSettings({
            showHiddenFiles: !store.settings.showHiddenFiles,
          })
        }
        multiSelectMode={store.multiSelectMode}
        onToggleMultiSelect={() => store.setMultiSelectMode((v) => !v)}
        sortField={store.sortField}
        sortOrder={store.sortOrder}
        onSortChange={store.changeSort}
        folderSortScope={store.settings.folderSortScope}
        isFolderCustomSort={store.isFolderCustomSort}
        onFolderSortScopeChange={store.setFolderSortScope}
        theme={store.theme}
        onCycleTheme={() => {
          const order = ["light", "dark", "auto"] as const;
          const next = order[(order.indexOf(store.theme) + 1) % order.length];
          store.setTheme(next);
        }}
        imageFilter={store.settings.imageFilter}
        onUpdateImageFilter={store.updateImageFilter}
        onResetImageFilter={store.resetImageFilter}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenGlobalSearch={() => setSearchOpen(true)}
        onOpenSearch={() => setSearchOpen(true)}
        showAppHiddenItems={store.settings.showAppHiddenItems}
        hiddenItemCount={currentPageHiddenCount}
        onToggleAppHidden={() =>
          store.updateSettings({
            showAppHiddenItems: !store.settings.showAppHiddenItems,
          })
        }
        externalDropTargetPath={effectiveDropTargetPath}
        externalDropAction={effectiveDropAction}
        onDropFilesToFolder={(paths, targetFolder, copy) => {
          const targetNorm = targetFolder.replace(/[\\/]+$/, "").toLowerCase();
          const valid = paths.filter((p) => {
            const pNorm = p.replace(/[\\/]+$/, "").toLowerCase();
            if (pNorm === targetNorm) return false;
            if (targetNorm.startsWith(`${pNorm}\\`) || targetNorm.startsWith(`${pNorm}/`)) {
              return false;
            }
            if (getParentDir(p).replace(/[\\/]+$/, "").toLowerCase() === targetNorm) {
              return false;
            }
            return true;
          });
          if (valid.length === 0) return;
          if (copy) {
            void store.performCopy(valid, targetFolder, store.settings.defaultConflictMode);
          } else {
            const sameDrive: string[] = [];
            const diffDrive: string[] = [];
            for (const p of valid) {
              if (isSameDrive(p, targetFolder)) sameDrive.push(p);
              else diffDrive.push(p);
            }
            if (sameDrive.length > 0) {
              void store.performMove(sameDrive, targetFolder, store.settings.defaultConflictMode);
            }
            if (diffDrive.length > 0) {
              void store.performCopy(diffDrive, targetFolder, store.settings.defaultConflictMode);
            }
          }
        }}
      />
      </div>

      <div
        className={`workspace ${activeAmbient?.tintRgb ? "has-ambient-tint" : ""}`}
        style={
          activeAmbient?.tintRgb
            ? ({ "--sidebar-tint-rgb": activeAmbient.tintRgb } as React.CSSProperties)
            : undefined
        }
      >
        {!store.sidebarCollapsed && (
          <>
            <LeftSidebar
              width={store.leftPaneWidth}
              quickLocations={store.quickLocations}
              pinnedFolders={store.pinnedFolders}
              recentFolders={visibleRecentFolders}
              leftParentPath={store.leftParentPath}
              leftFolders={visibleLeftFolders}
              activePath={store.activePath}
              visitedFolders={store.visitedFolders}
              selectedPaths={store.selectedPaths}
              folderStats={store.folderStats}
              externalDropTargetPath={effectiveDropTargetPath}
              ambientThumbUrl={activeAmbientThumbUrl}
              onNavigateRoot={(p) => void store.navigateTo(p, p)}
              onPreviewFolder={(p) => void store.previewFolderFromLeft(p)}
              onEnterFolder={(p) => void store.navigateTo(p, p)}
              onOpenInNewTab={(p) => void store.openNewTab(p, p)}
              onUpLeftParent={handleUpLeftParent}
              onDropFilesToFolder={(paths, targetFolder, copy) => {
                const targetNorm = targetFolder.replace(/[\\/]+$/, "").toLowerCase();
                const valid = paths.filter((p) => {
                  const pNorm = p.replace(/[\\/]+$/, "").toLowerCase();
                  if (pNorm === targetNorm) return false;
                  if (
                    targetNorm.startsWith(`${pNorm}\\`) ||
                    targetNorm.startsWith(`${pNorm}/`)
                  ) {
                    return false;
                  }
                  const parentNorm = getParentDir(p)
                    .replace(/[\\/]+$/, "")
                    .toLowerCase();
                  return parentNorm !== targetNorm;
                });
                if (valid.length === 0) return;
                if (copy) {
                  void store.performCopy(valid, targetFolder);
                } else {
                  const sameDrive: string[] = [];
                  const diffDrive: string[] = [];
                  for (const p of valid) {
                    if (isSameDrive(p, targetFolder)) sameDrive.push(p);
                    else diffDrive.push(p);
                  }
                  if (sameDrive.length > 0) void store.performMove(sameDrive, targetFolder);
                  if (diffDrive.length > 0) void store.performCopy(diffDrive, targetFolder);
                }
              }}
              onContextMenuFolder={openFolderContextMenu}
            />

            <div
              className="pane-splitter"
              onPointerDown={() => {
                resizingRef.current = true;
                document.body.style.cursor = "col-resize";
              }}
              role="separator"
              aria-orientation="vertical"
              aria-label={t("app.aria.sidebarWidth")}
            />
          </>
        )}

        {store.activePath === HOME_PATH ? (
          <HomeView
            quickLocations={store.quickLocations}
            pinnedFolders={store.pinnedFolders}
            recentFolders={visibleRecentFolders}
            folderStats={store.folderStats}
            folderCoverCount={store.settings.folderCoverCount}
            folderCoverQuality={store.settings.folderCoverQuality}
            folderHoverZoom={store.settings.folderHoverZoom}
            folderShowSize={store.settings.folderShowSize}
            onRequestFolderCovers={store.requestFolderCoversInBackground}
            driveTags={store.settings.driveTags}
            homeCardScale={store.settings.homeCardScale}
            singleClickOpensFolder={store.settings.singleClickOpensFolder}
            onHomeCardScaleChange={(homeCardScale) =>
              store.updateSettings({ homeCardScale })
            }
            externalDropTargetPath={effectiveDropTargetPath}
            onboardingRevision={onboardingRevision}
            onOpenCacheSettings={() => {
              setSettingsInitialTab("cache");
              setSettingsOpen(true);
            }}
            onOpenShortcuts={() => setShortcutsOpen(true)}
            onOpenSearch={() => setSearchOpen(true)}
            onOpenLocation={(p) => void store.navigateTo(p, p)}
            onOpenInNewTab={(p) => void store.openNewTab(p, p)}
            onContextMenuFolder={openFolderContextMenu}
          />
        ) : (
          <RightPane
            activePath={store.activePath}
            activeTabId={store.activeTabId}
            generation={store.listing?.generation}
            recursive={store.listing?.recursive}
            groupByFolder={groupRecursiveByFolder}
            autoStatsSkipped={store.autoStatsSkipped}
            onRequestFolderCovers={store.requestFolderCovers}
            onRequestFolderSizes={store.requestFolderSizes}
            computeFolderSizes={store.settings.computeFolderSizes}
            typeFilter={store.typeFilter}
            searchQuery={store.searchQuery}
            entries={visibleEntries}
            loading={store.loadingRight}
            error={store.errorRight}
            listingStale={listingStale}
            onRetry={() => void store.refreshAll()}
            onGoHome={store.goHome}
            onGoUp={() => {
              const parent = getParentDir(store.activePath);
              if (parent && !isSamePath(parent, store.activePath)) {
                void store.navigateTo(parent, parent);
              } else {
                store.goHome();
              }
            }}
            viewMode={store.viewMode}
            folderViewMode={store.folderViewMode}
            onFolderViewModeChange={store.setFolderViewMode}
            folderStats={store.folderStats}
            thumbSize={store.thumbSize}
            videoThumbTimeSec={store.settings.videoThumbTimeSec}
            folderRowHeight={store.settings.folderRowHeight}
            folderCardWidth={store.settings.folderCardWidth}
            folderCardGap={store.settings.folderCardGap}
            folderCoverCount={store.settings.folderCoverCount}
            folderCoverAspect={store.settings.folderCoverAspect}
            folderCoverQuality={store.settings.folderCoverQuality}
            folderShowDate={store.settings.folderShowDate}
            folderShowSize={store.settings.folderShowSize}
            folderHoverZoom={store.settings.folderHoverZoom}
            hiddenPathSet={
              store.settings.showAppHiddenItems ? hiddenPathSet : undefined
            }
            galleryGap={store.settings.galleryGap}
            galleryBgMode={store.settings.galleryBgMode}
            ambientThumbUrl={activeAmbientThumbUrl}
            ambientThumbUrls={activeAmbientThumbUrls}
            ambientTintRgb={activeAmbient?.tintRgb ?? null}
            ambientTintRgbs={
              activeAmbient?.tintRgbs && activeAmbient.tintRgbs.length > 0
                ? activeAmbient.tintRgbs
                : activeAmbient?.tintRgb
                  ? [activeAmbient.tintRgb]
                  : []
            }
            hoverZoom={store.settings.hoverZoom}
            hoverCaption={store.settings.hoverCaption}
            thumbQuality={store.settings.thumbQuality}
            imageFilter={store.settings.imageFilter}
            singleClickOpensLightbox={store.settings.singleClickOpensLightbox}
            singleClickOpensFolder={store.settings.singleClickOpensFolder}
            multiSelectMode={store.multiSelectMode}
            externalDragMode={store.settings.externalDragMode}
            externalDropTargetPath={effectiveDropTargetPath}
            externalDragActive={externalDragActive}
            showFilenames={store.showFilenames}
            selectedPaths={store.selectedPaths}
            clipboardCutPaths={clipboardCutPaths}
            sortField={store.sortField}
            sortOrder={store.sortOrder}
            initialScrollTop={
              store.activeTabId
                ? store.getPathScrollTop(store.activeTabId, store.activePath)
                : 0
            }
            onScrollTopChange={(top) => {
              const scrolled = top > 12;
              setPaneScrolled((prev) => (prev === scrolled ? prev : scrolled));
              if (store.activeTabId) {
                store.setTabScrollTop(store.activeTabId, store.activePath, top);
              }
            }}
            onSortChange={store.changeSort}
            onThumbSizeChange={store.setThumbSize}
            onFolderRowHeightChange={(folderRowHeight) =>
              store.updateSettings({ folderRowHeight })
            }
            onFolderCardWidthChange={(folderCardWidth) =>
              store.updateSettings({ folderCardWidth })
            }
            onSelect={store.handleItemSelect}
            onSetSelection={store.setSelectedPaths}
            onClearSelection={store.clearSelection}
            onOpenEntry={handleOpenEntry}
            onNavigateFolder={(folderPath) => void store.openFolderSmart(folderPath)}
            onOpenInNewTab={(folderPath) =>
              void store.openNewTab(folderPath, folderPath)
            }
            onClearSearch={() => store.setSearchQuery("")}
            onResetTypeFilter={() => store.setTypeFilter("all")}
            onDeleteFolder={(folderPath, label) => {
              if (store.settings.confirmFolderDelete) {
                setModal({ type: "confirm-trash-folder", path: folderPath, label });
              } else {
                void store.performDelete([folderPath], false);
              }
            }}
            onMoveFolder={async (folderPath) => {
              const dest = await api.pickFolderDialog(t("app.dialog.moveFolderTo"));
              if (dest) {
                await store.performMove(
                  [folderPath],
                  dest,
                  store.settings.defaultConflictMode,
                );
              }
            }}
            onRevealFolder={(folderPath) => void api.revealInExplorer(folderPath)}
            onStartNativeDrag={handleStartNativeDrag}
            onBeginPointerDrag={beginPointerDrag}
            onContextMenuEntry={openEntryContextMenu}
            onContextMenuBackground={openBackgroundContextMenu}
            adBanner={
              pendingAdHits.length > 0 ? (
                <div className="ad-banner">
                  <div className="ad-banner-text">
                    <span className="ad-banner-dot" />
                    <span className="truncate">
                      {t("app.ad.found", {
                        count: pendingAdHits.length,
                      })}
                      {pendingAdHits
                        .slice(0, 3)
                        .map((entry) => entry.name)
                        .join("、")}
                      {pendingAdHits.length > 3 ? t("app.ad.andMore") : ""}
                    </span>
                  </div>
                  <div className="ad-banner-actions">
                    <button
                      type="button"
                      className="ad-banner-btn primary"
                      onClick={() =>
                        void store.performDelete(
                          pendingAdHits.map((entry) => entry.path),
                          false,
                        )
                      }
                    >
                      {t("app.ad.recycle")}</button>
                    <button
                      type="button"
                      className="ad-banner-btn"
                      title={t("app.ad.autoCleanTitle")}
                      onClick={() => {
                        store.updateSettings({ autoCleanAds: true });
                        store.pushToast(
                          t("app.toast.autoCleanOn"),
                          "info",
                        );
                        void store.performDelete(
                          pendingAdHits.map((entry) => entry.path),
                          false,
                        );
                      }}
                    >
                      {t("app.ad.autoCleanFuture")}</button>
                    <button
                      type="button"
                      className="ad-banner-btn"
                      onClick={() =>
                        setDismissedAdPaths(
                          (prev) =>
                            new Set([
                              ...prev,
                              ...pendingAdHits.map((entry) => entry.path),
                            ]),
                        )
                      }
                    >
                      {t("app.ad.ignoreThisTime")}</button>
                  </div>
                </div>
              ) : null
            }
          />
        )}
      </div>

      <footer className="statusbar">
        <div className="status-left">
          {selectedArray.length > 0 && (
            <>
              <span className="status-selected-pill">
                {t("app.status.selected", { count: selectedArray.length })}
                {selectedTotalSize > 0
                  ? ` (${formatBytes(selectedTotalSize)})`
                  : ""}
              </span>
              <span className="status-sep">|</span>
            </>
          )}
          <span className="truncate">
            {store.activePath === HOME_PATH
              ? t("app.status.homeDrives", {
                  count: store.quickLocations.filter(
                    (l) => l.kind === "drive",
                  ).length,
                })
              : t("app.status.folderStats", {
                  folders: store.listing?.total_folders ?? 0,
                  files: store.listing?.total_files ?? 0,
                  size: formatBytes(store.listing?.total_size ?? 0),
                })}
          </span>
          {store.activePath !== HOME_PATH &&
            visibleEntries.length !== (store.listing?.entries.length ?? 0) && (
              <>
                <span className="status-sep">|</span>
                <span>
                  {t("app.status.filtered", {
                    count: visibleEntries.length,
                  })}
                </span>
              </>
            )}
        </div>

        <div className="status-center">
          {store.loadingRight && (
            <span className="status-task">
              <Loader2 size={12} className="spin-icon" />
              <span>{t("app.status.scanning")}</span>
            </span>
          )}
          {!store.loadingRight && store.computingFolderStats && (
            <span className="status-task">
              <Loader2 size={12} className="spin-icon" />
              <span>{t("app.status.stats")}</span>
            </span>
          )}
          {store.listing?.is_remote && (
            <span className="status-badge">{t("app.status.cloud")}</span>
          )}
          {store.listing?.recursive && (
            <span className="status-badge">
              {t("app.status.recursive")}
              {store.listing.truncated ? t("app.status.truncated") : ""}
              {store.settings.recursiveGroupMode === "flat"
                ? t("app.status.flat")
                : ""}
            </span>
          )}
        </div>

        <div className="status-right">
          {store.clipboard && (
            <div className="status-chip-group">
              <button
                type="button"
                className="status-chip"
                onClick={() => void handlePasteToActive()}
                title={t("app.status.pasteTitle")}
              >
                {t("app.status.clipboard", {
                  mode:
                    store.clipboard.mode === "cut"
                      ? t("menu.cut")
                      : t("menu.copy"),
                  count: store.clipboard.paths.length,
                })}
              </button>
              <button
                type="button"
                className="status-chip-close"
                onClick={() => store.setClipboard(null)}
                title={t("app.status.clearClipboard")}
                aria-label={t("app.status.clearClipboard")}
              >
                <X size={11} />
              </button>
            </div>
          )}
          {(() => {
            if (store.activePath === HOME_PATH) {
              return (
                <div className="status-zoom" title={t("app.zoom.homeCardTitle")}>
                  <ZoomOut size={12} className="muted-text" />
                  <input
                    type="range"
                    className="zoom-range"
                    min={60}
                    max={220}
                    step={5}
                    value={store.settings.homeCardScale}
                    onChange={(e) =>
                      store.updateSettings({ homeCardScale: Number(e.target.value) })
                    }
                    aria-label={t("topbar.homeCardSizeAria")}
                  />
                  <ZoomIn size={12} className="muted-text" />
                  <span className="status-zoom-val">
                    {store.settings.homeCardScale}%
                  </span>
                </div>
              );
            }

            const hasFolders = visibleEntries.some((e) => e.kind === "folder");
            const isFolderOnly = mediaItems.length === 0 && hasFolders;
            if (
              store.viewMode === "list" ||
              (isFolderOnly && store.folderViewMode === "details")
            ) {
              return (
                <div className="status-zoom" title={t("app.zoom.rowHeightTitle")}>
                  <ZoomOut size={12} className="muted-text" />
                  <input
                    type="range"
                    className="zoom-range"
                    min={22}
                    max={80}
                    step={2}
                    value={store.settings.folderRowHeight}
                    onChange={(e) =>
                      store.updateSettings({
                        folderRowHeight: Number(e.target.value),
                      })
                    }
                    aria-label={t("app.zoom.rowHeightAria")}
                  />
                  <ZoomIn size={12} className="muted-text" />
                  <span className="status-zoom-val">
                    {store.settings.folderRowHeight}px
                  </span>
                </div>
              );
            }

            if (isFolderOnly && store.folderViewMode === "cards") {
              return (
                <div className="status-zoom" title={t("app.zoom.folderCardWidthTitle")}>
                  <ZoomOut size={12} className="muted-text" />
                  <input
                    type="range"
                    className="zoom-range"
                    min={120}
                    max={640}
                    step={10}
                    value={store.settings.folderCardWidth}
                    onChange={(e) =>
                      store.updateSettings({
                        folderCardWidth: Number(e.target.value),
                      })
                    }
                    aria-label={t("app.zoom.folderCardWidthAria")}
                  />
                  <ZoomIn size={12} className="muted-text" />
                  <span className="status-zoom-val">
                    {store.settings.folderCardWidth}px
                  </span>
                </div>
              );
            }

            return (
              <div className="status-zoom" title={t("app.zoom.thumbTitle")}>
                <ZoomOut size={12} className="muted-text" />
                <input
                  type="range"
                  className="zoom-range"
                  min={84}
                  max={560}
                  step={12}
                  value={store.thumbSize}
                  onChange={(e) => store.setThumbSize(Number(e.target.value))}
                  aria-label={t("topbar.thumbSizeAria")}
                />
                <ZoomIn size={12} className="muted-text" />
                <span className="status-zoom-val">{store.thumbSize}px</span>
              </div>
            );
          })()}
        </div>
      </footer>

      <Suspense fallback={null}>
        {effectiveLightboxIndex !== null && (
          <LightboxModal
            items={lightboxItems}
            currentIndex={effectiveLightboxIndex}
            selectedPaths={store.selectedPaths}
            zoomAnchor={store.settings.lightboxZoomAnchor}
            edgeAction={store.settings.lightboxEdgeAction}
            onStepSiblingFolder={handleStepSiblingFolder}
            videoSettings={store.settings.videoSettings}
            videoEngine={store.settings.videoEngine}
            onVideoEngineChange={(videoEngine) =>
              store.updateSettings({ videoEngine })
            }
            onUpdateVideoSettings={(patch) =>
              store.updateSettings({
                videoSettings: { ...store.settings.videoSettings, ...patch },
              })
            }
            onResetVideoSettings={() =>
              store.updateSettings({
                videoSettings: {
                  zoom: 100,
                  rotate: 0,
                  mirror: false,
                  brightness: 100,
                  contrast: 100,
                  saturation: 100,
                  seekStep: 5,
                  holdRate: 3,
                  endBehavior: "loop",
                },
              })
            }
            imageFilter={store.settings.imageFilter}
            lightboxBgMode={store.settings.lightboxBgMode}
            lightboxBgIntensity={store.settings.lightboxBgIntensity}
            lightboxBgOpacity={store.settings.lightboxBgOpacity}
            onUpdateLightboxBackground={(patch) =>
              store.updateSettings(patch)
            }
            onUpdateImageFilter={store.updateImageFilter}
            onResetImageFilter={store.resetImageFilter}
            onClose={() => {
              setPendingLightboxEdge(null);
              setLightboxIndex(null);
            }}
            onChangeIndex={setLightboxIndex}
            onToggleSelect={(path) =>
              store.handleItemSelect(path, visibleEntries, { forceToggle: true })
            }
            onCopyPath={async (path) => {
              try {
                await navigator.clipboard.writeText(path);
                store.pushToast(t("lightbox.osd.pathCopied"), "info");
              } catch {
                store.pushToast(path, "info");
              }
            }}
            onQuickMove={async (path) => {
              const dest = await api.pickFolderDialog(t("app.dialog.moveImageTo"));
              if (!dest) return;
              await store.performMove([path], dest, store.settings.defaultConflictMode);
              if (mediaItems.length <= 1) {
                setLightboxIndex(null);
              } else if (
                lightboxIndex !== null &&
                lightboxIndex >= mediaItems.length - 1
              ) {
                setLightboxIndex(Math.max(0, mediaItems.length - 2));
              }
            }}
            onDelete={async (path) => {
              await store.performDelete([path], false);
              if (mediaItems.length <= 1) {
                setLightboxIndex(null);
              } else if (
                lightboxIndex !== null &&
                lightboxIndex >= mediaItems.length - 1
              ) {
                setLightboxIndex(Math.max(0, mediaItems.length - 2));
              }
            }}
            onReveal={(path) => void api.revealInExplorer(path)}
            onOpenExternal={(path) => void api.openWithDefaultApp(path)}
            onOpenVideoSettings={() => {
              setSettingsInitialTab("behavior");
              setSettingsOpen(true);
            }}
          />
        )}
      </Suspense>

      <Modals
        modal={modal}
        onClose={() => setModal(null)}
        onCreateFolder={async (parentDir, name, moveAfterPaths) => {
          try {
            const createdPath = await api.createFolder(parentDir, name);
            if (moveAfterPaths && moveAfterPaths.length > 0) {
              await store.performMove(moveAfterPaths, createdPath);
            } else {
              store.pushToast(t("app.toast.folderCreated", { name }), "success");
              store.invalidateFolderStats([parentDir, createdPath]);
              await store.refreshAll(true);
            }
          } catch (err) {
            store.pushToast(String(err), "error");
            throw err;
          }
        }}
        onRename={async (path, newName) => {
          try {
            await api.renameItem(path, newName);
            store.pushToast(t("app.toast.renamed", { name: newName }), "success");
            store.invalidateFolderStats([path]);
            await store.refreshAll(true);
          } catch (err) {
            store.pushToast(String(err), "error");
            throw err;
          }
        }}
        onBatchRename={async (pairs) => {
          try {
            const res = await api.batchRename(pairs);
            store.pushToast(
        t("app.toast.renamedCount", { count: res.succeeded.length }),
        "success",
      );
            store.invalidateFolderStats(pairs.map(([p]) => p));
            await store.refreshAll(true);
          } catch (err) {
            store.pushToast(String(err), "error");
            throw err;
          }
        }}
        onPermanentDelete={async (paths) => {
          await store.performDelete(paths, true);
        }}
        onTrashFolder={async (folderPath) => {
          await store.performDelete([folderPath], false);
        }}
      />

      <Suspense fallback={null}>
        {settingsOpen && (
          <SettingsModal
            open={settingsOpen}
            initialTab={settingsInitialTab}
            onClose={() => {
              setSettingsOpen(false);
              setSettingsInitialTab(undefined);
            }}
            onRestoreOnboarding={() => setOnboardingRevision((v) => v + 1)}
            settings={store.settings}
            onUpdateSettings={store.updateSettings}
            onUpdateImageFilter={store.updateImageFilter}
            onResetImageFilter={store.resetImageFilter}
            onUpdateTypePreset={store.updateTypePreset}
            folderViewMode={store.folderViewMode}
            onChangeFolderViewMode={store.setFolderViewMode}
            theme={store.theme}
            onChangeTheme={store.setTheme}
            onClearVisited={store.clearVisitedFolders}
            onResetSettings={store.resetSettings}
            onToast={store.pushToast}
            adMarkers={store.adMarkers}
            onRemoveAdMarker={store.removeAdMarker}
            onRunAdScan={(scope) => void runAdScan(scope)}
            adScanning={adScanning}
            roots={roots}
            indexStats={indexStats}
            onAddRoot={() => void handleAddRoot()}
            onRemoveRoot={(path) => void handleRemoveRoot(path)}
            onRebuildIndex={() => void handleRebuildIndex()}
            onScanDupFiles={() => void handleScanDupFiles()}
            onScanDupFolders={() => void handleScanDupFolders()}
            dupScanning={dupScanning}
            onExportSettings={store.exportSettingsJson}
            onImportSettings={store.importSettingsJson}
            onThumbnailCacheCleared={() => void store.refreshAll(false, false)}
            onClearHiddenPaths={() => void store.clearHiddenPaths()}
            onChangeFolderSortScope={store.setFolderSortScope}
            onClearFolderSortPrefs={store.clearFolderSortPrefs}
            checkingUpdate={checkingUpdate}
            onCheckUpdates={() => void handleManualCheckUpdates()}
          />
        )}
      </Suspense>

      <Suspense fallback={null}>
        {adScanReport !== null && (
          <AdScanModal
            report={adScanReport}
            onClose={() => setAdScanReport(null)}
            onDelete={async (paths) => {
              await store.performDelete(paths, false);
              setAdScanReport(null);
            }}
          />
        )}
      </Suspense>

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={() => setContextMenu(null)}
        />
      )}

      <Suspense fallback={null}>
        {searchOpen && (
          <SearchOverlay
            open={searchOpen}
            onClose={() => setSearchOpen(false)}
            onOpenHit={handleOpenSearchHit}
            onReveal={(path) => void api.revealInExplorer(path)}
          />
        )}
      </Suspense>

      <TagDialog
        target={tagTarget}
        onClose={() => setTagTarget(null)}
        onSaved={(message) => store.pushToast(message, "success")}
      />

      <Suspense fallback={null}>
        {(dupFileReport !== null || dupFolderReport !== null) && (
          <DuplicateModal
            fileReport={dupFileReport}
            folderReport={dupFolderReport}
            onClose={() => {
              setDupFileReport(null);
              setDupFolderReport(null);
            }}
            onTrash={async (paths) => {
              await store.performDelete(paths, false);
              setDupFileReport(null);
              setDupFolderReport(null);
            }}
          />
        )}
      </Suspense>

      <Suspense fallback={null}>
        {shortcutsOpen && (
          <ShortcutsModal
            open={shortcutsOpen}
            onClose={() => setShortcutsOpen(false)}
          />
        )}
      </Suspense>

      <Suspense fallback={null}>
        {updateInfo !== null && (
          <UpdateModal
            update={updateInfo}
            onClose={() => setUpdateInfo(null)}
            onIgnoreVersion={(version) => {
              setIgnoredUpdateVersion(version);
              setUpdateInfo(null);
            }}
          />
        )}
      </Suspense>

      {dragGhost &&
        dragGhost.targetLabel &&
        !dragGhost.targetInAddressBar &&
        dragGhost.action && (
          <div
            className="folio-drag-ghost"
            style={{
              left: `${Math.min(window.innerWidth - 220, dragGhost.x + 14)}px`,
              top: `${Math.min(window.innerHeight - 44, dragGhost.y + 18)}px`,
            }}
            aria-hidden="true"
          >
            {dragGhost.action === "copy" ? (
              <Copy size={12} className="folio-drag-ghost-icon" />
            ) : (
              <CornerRightUp size={12} className="folio-drag-ghost-icon" />
            )}
            <span>
              {t(
                dragGhost.action === "copy"
                  ? "topbar.crumbCopyTip"
                  : "topbar.crumbMoveTip",
                { name: dragGhost.targetLabel },
              )}
            </span>
          </div>
        )}

      <OperationQueue
        jobs={store.jobs}
        onCancel={(id) => void store.cancelJob(id)}
        onDismiss={store.dismissJob}
      />

      <ToastStack
        toasts={store.toasts}
        onDismiss={store.dismissToast}
        onUndo={() => void store.performUndo()}
      />
    </div>
  );
}

export default App;
