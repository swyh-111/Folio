import { useVirtualizer } from "@tanstack/react-virtual";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Film,
  Folder,
  FolderInput,
  FolderOpen,
  Image as ImageIcon,
  Play,
  RefreshCw,
  SearchX,
  Trash2,
} from "lucide-react";
import { getThumbUrl } from "../lib/api";
import { useI18n } from "../lib/i18n";
import {
  loadViewerMouseBindings,
  VIEWER_INPUT_CHANGED_EVENT,
  type ViewerMouseBinding,
  type ViewerMouseControl,
} from "../lib/viewerInput";
import {
  buildPaneVirtualItems,
  formatBytes,
  formatDate,
} from "../lib/layout";
import { resolveFolderCoverThumbParams } from "../types/fs";
import type {
  FileEntry,
  FolderStat,
  FolderCoverAspect,
  FolderCoverCount,
  FolderCoverQuality,
  FolderViewMode,
  GalleryBgMode,
  ImageFilterSettings,
  InterpolationMode,
  SortField,
  SortOrder,
  TypeFilter,
  ViewMode,
} from "../types/fs";
import { FileIcon } from "./FileIcon";
import { getImageFilterStyle, ImageFilterSvgDefs } from "./ImageFilterPanel";
import { MediaTile } from "./MediaTile";
import { useMarqueeSelection } from "../hooks/useMarqueeSelection";
import type { BeginPointerDragParams } from "../hooks/useInAppFileDrag";

interface RightPaneProps {
  activePath: string;
  activeTabId?: string;
  generation?: number;
  recursive?: boolean;
  /** 递归筛选结果是否按子文件夹分组渲染；false = 跨目录聚合平铺 */
  groupByFolder?: boolean;
  autoStatsSkipped?: boolean;
  /** 大目录按可视区域补拉文件夹封面（仅封面抽样，不计算体积） */
  onRequestFolderCovers?: (paths: string[]) => void;
  /** 可见文件夹缺少完整统计时，按批补算体积 / 条目数 */
  onRequestFolderSizes?: (paths: string[]) => void;
  computeFolderSizes?: boolean;
  typeFilter: TypeFilter;
  searchQuery: string;
  entries: FileEntry[];
  loading: boolean;
  error: string | null;
  /** 当前 listing 与 activePath 不一致（目录切换中），一律按加载态处理 */
  listingStale?: boolean;
  onRetry?: () => void;
  onGoHome?: () => void;
  onGoUp?: () => void;
  viewMode: ViewMode;
  folderViewMode: FolderViewMode;
  onFolderViewModeChange: (m: FolderViewMode) => void;
  folderStats: Record<string, FolderStat>;
  thumbSize: number;
  videoThumbTimeSec: number;
  folderRowHeight: number;
  folderCardWidth: number;
  folderCardGap: number;
  /** 文件夹封面卡片：封面张数 / 比例 / 信息行 / 悬停放大 */
  folderCoverCount: FolderCoverCount;
  folderCoverAspect: FolderCoverAspect;
  folderShowDate: boolean;
  folderShowSize: boolean;
  folderHoverZoom: boolean;
  galleryGap: number;
  galleryBgMode: GalleryBgMode;
  ambientThumbUrl?: string | null;
  /** 最多 4 张来自不同子文件夹 / 媒体的代表封面（多色融合用） */
  ambientThumbUrls?: string[];
  ambientTintRgb?: string | null;
  /** 与 ambientThumbUrls 对应的主色，最多 4 个 */
  ambientTintRgbs?: string[];
  hoverZoom: boolean;
  hoverCaption: boolean;
  thumbQuality: "standard" | "high";
  imageFilter?: ImageFilterSettings;
  singleClickOpensLightbox: boolean;
  singleClickOpensFolder: boolean;
  multiSelectMode: boolean;
  externalDragMode: "copy" | "move";
  externalDropTargetPath?: string | null;
  externalDragActive?: boolean;
  /** 文件夹封面缩略图清晰度档位（auto 按单格宽度自动提升单张封面） */
  folderCoverQuality?: FolderCoverQuality;
  /** 软件内隐藏项（规范化小写、去尾斜杠）；「显示已隐藏项」模式下用于弱化标识 */
  hiddenPathSet?: Set<string>;
  showFilenames: boolean;
  selectedPaths: Set<string>;
  clipboardCutPaths: Set<string>;
  sortField: SortField;
  sortOrder: SortOrder;
  initialScrollTop?: number;
  onScrollTopChange?: (scrollTop: number) => void;
  onSortChange: (f: SortField, o: SortOrder) => void;
  onThumbSizeChange: (n: number) => void;
  onFolderRowHeightChange?: (h: number) => void;
  onFolderCardWidthChange?: (w: number) => void;
  onSelect: (
    path: string,
    orderedVisible: FileEntry[],
    opts?: { ctrl?: boolean; shift?: boolean; forceToggle?: boolean },
  ) => void;
  onSetSelection: (paths: Set<string>) => void;
  onClearSelection: () => void;
  onOpenEntry: (entry: FileEntry) => void;
  onNavigateFolder?: (folderPath: string) => void;
  onOpenInNewTab?: (folderPath: string) => void;
  onDeleteFolder?: (folderPath: string, label: string) => void;
  onMoveFolder?: (folderPath: string) => void;
  onRevealFolder?: (folderPath: string) => void;
  onClearSearch?: () => void;
  onResetTypeFilter?: () => void;
  onStartNativeDrag: (
    paths: string[],
    mode: "copy" | "move",
    explicitMode: "copy" | "move" | null,
  ) => void;
  /** 窗口内 60fps 指针拖拽入口（拖出窗口时自动移交原生 OLE 拖拽） */
  onBeginPointerDrag?: (params: BeginPointerDragParams) => void;
  onContextMenuEntry: (e: React.MouseEvent, entry: FileEntry) => void;
  onContextMenuBackground: (e: React.MouseEvent) => void;
  /** 顶部提示条（如「发现疑似广告文件」），由外层决定渲染内容 */
  adBanner?: React.ReactNode;
}

const DIM_CORRECTION_DEBOUNCE_MS = 80;
const isAppHiddenPath = (set: Set<string> | undefined, path: string) =>
  Boolean(set?.has(path.replace(/[\\/]+$/, "").toLowerCase()));
const appHiddenClass = (set: Set<string> | undefined, path: string) =>
  isAppHiddenPath(set, path) ? " is-app-hidden" : "";
export function RightPane(props: RightPaneProps) {
  const { t } = useI18n();
  const GAP = props.galleryGap;
  const propsRef = useRef(props);
  propsRef.current = props;
  const scrollRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(900);
  const [foldersCollapsed, setFoldersCollapsed] = useState(false);
  const [otherFilesCollapsed, setOtherFilesCollapsed] = useState(false);
  const [videosCollapsed, setVideosCollapsed] = useState(false);
  const [imagesCollapsed, setImagesCollapsed] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [stickyGroupKey, setStickyGroupKey] = useState<string | null>(null);
  const [naturalDims, setNaturalDims] = useState<Record<string, [number, number]>>({});
  const naturalDimsRef = useRef(naturalDims);
  naturalDimsRef.current = naturalDims;
  const pendingDimsRef = useRef<Record<string, [number, number]>>({});
  const dimsTimerRef = useRef<number | null>(null);
  const pendingScrollRef = useRef<number | null>(null);

  const marqueeBoxRef = useRef<HTMLDivElement | null>(null);

  // 背景氛围双缓冲柔和溶色过渡（切换目录时旧色彩平滑淡出、新色彩平滑溶入，绝不因延迟取色重复闪烁）
  interface AmbientBgSnapshot {
    key: string;
    mode: GalleryBgMode;
    tintRgbs: string[];
    blurUrls: string[];
  }
  const currentBgSnapshot = useMemo<AmbientBgSnapshot | null>(() => {
    if (props.galleryBgMode === "none") return null;
    const tintRgbs =
      props.ambientTintRgbs && props.ambientTintRgbs.length > 0
        ? props.ambientTintRgbs
        : props.ambientTintRgb
          ? [props.ambientTintRgb]
          : [];
    const blurUrls = (
      props.ambientThumbUrls && props.ambientThumbUrls.length > 0
        ? props.ambientThumbUrls
        : props.ambientThumbUrl
          ? [props.ambientThumbUrl]
          : []
    ).slice(0, 4);
    if (blurUrls.length === 3) blurUrls.push(blurUrls[0]);

    // 关键：blur 模式只依赖 blurUrls，不把异步到达的 tintRgbs 放进 key，
    // 彻底避免进入目录 1~2 秒后取色完毕又重播一次动画导致闪烁。
    if (props.galleryBgMode === "blur") {
      if (blurUrls.length === 0) return null;
      return {
        key: `blur|${blurUrls.join(";")}`,
        mode: "blur",
        tintRgbs,
        blurUrls,
      };
    }
    if (tintRgbs.length === 0) return null;
    return {
      key: `${props.galleryBgMode}|${tintRgbs.join(";")}`,
      mode: props.galleryBgMode,
      tintRgbs,
      blurUrls,
    };
  }, [
    props.ambientThumbUrl,
    props.ambientThumbUrls,
    props.ambientTintRgb,
    props.ambientTintRgbs,
    props.galleryBgMode,
  ]);
  const lastBgSnapshotRef = useRef<AmbientBgSnapshot | null>(currentBgSnapshot);
  const [outgoingBg, setOutgoingBg] = useState<AmbientBgSnapshot | null>(null);
  const bgFadeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const prev = lastBgSnapshotRef.current;
    if (prev && prev.key !== currentBgSnapshot?.key) {
      setOutgoingBg(prev);
      if (bgFadeTimerRef.current !== null) {
        window.clearTimeout(bgFadeTimerRef.current);
      }
      const rawScale = Number(
        getComputedStyle(document.documentElement).getPropertyValue("--anim-scale") || "1",
      );
      const scale = Number.isFinite(rawScale) && rawScale > 0 ? rawScale : 0;
      const durationMs = scale <= 0 ? 40 : Math.round(720 * scale) + 80;
      bgFadeTimerRef.current = window.setTimeout(() => {
        setOutgoingBg(null);
        bgFadeTimerRef.current = null;
      }, durationMs);
    }
    lastBgSnapshotRef.current = currentBgSnapshot;
  }, [currentBgSnapshot]);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const updateWidth = () => {
      const w = el.clientWidth;
      if (w > 0) {
        setContainerWidth(Math.max(240, Math.floor(w - 20)));
      }
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    setNaturalDims({});
    naturalDimsRef.current = {};
    pendingDimsRef.current = {};
    if (dimsTimerRef.current !== null) {
      window.clearTimeout(dimsTimerRef.current);
      dimsTimerRef.current = null;
    }
    setStickyGroupKey(null);
    pendingScrollRef.current = props.initialScrollTop ?? 0;
    if (scrollRef.current) {
      scrollRef.current.scrollTop = props.initialScrollTop ?? 0;
    }
  }, [props.activePath, props.activeTabId, props.generation]);

  useEffect(() => {
    return () => {
      if (dimsTimerRef.current !== null) {
        window.clearTimeout(dimsTimerRef.current);
      }
      if (bgFadeTimerRef.current !== null) {
        window.clearTimeout(bgFadeTimerRef.current);
      }
    };
  }, []);

  // 目录内容还没加载完时，滚动位置会被清空；等条目到齐后再补一次
  useEffect(() => {
    if (pendingScrollRef.current === null) return;
    if (props.entries.length === 0) return;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = pendingScrollRef.current;
    pendingScrollRef.current = null;
  }, [props.entries]);

  // 尺寸校正只影响等高布局；滚动加载时按 80ms 合并，避免每张图都重建 paneItems。
  const queueDimCorrection = useCallback(
    (entry: FileEntry, nw: number, nh: number) => {
      if (nw <= 0 || nh <= 0) return;
      const actualRatio = nw / nh;
      const known = naturalDimsRef.current[entry.path];
      const ew = known ? known[0] : entry.width;
      const eh = known ? known[1] : entry.height;
      const expectedRatio = ew && eh && eh > 0 ? ew / eh : 4 / 3;
      if (Math.abs(actualRatio - expectedRatio) <= 0.08) return;

      pendingDimsRef.current[entry.path] = [nw, nh];
      if (dimsTimerRef.current !== null) return;
      dimsTimerRef.current = window.setTimeout(() => {
        dimsTimerRef.current = null;
        const batch = pendingDimsRef.current;
        pendingDimsRef.current = {};
        if (Object.keys(batch).length === 0) return;
        setNaturalDims((prev) => {
          const next = { ...prev, ...batch };
          naturalDimsRef.current = next;
          return next;
        });
      }, DIM_CORRECTION_DEBOUNCE_MS);
    },
    [],
  );

  const { folders, otherFiles, videos, images } = useMemo(() => {
    const f: FileEntry[] = [];
    const o: FileEntry[] = [];
    const vid: FileEntry[] = [];
    const im: FileEntry[] = [];
    for (const e of props.entries) {
      if (e.kind === "folder") f.push(e);
      else if (e.kind === "video") vid.push(e);
      else if (e.kind === "image") im.push(e);
      else o.push(e);
    }
    return { folders: f, otherFiles: o, videos: vid, images: im };
  }, [props.entries]);

  const orderedVisible = useMemo(() => {
    if (props.viewMode === "list") return props.entries;
    return [...folders, ...otherFiles, ...videos, ...images];
  }, [folders, images, otherFiles, props.entries, props.viewMode, videos]);
  const orderedVisibleRef = useRef(orderedVisible);
  orderedVisibleRef.current = orderedVisible;

  const footerHeight = props.showFilenames ? 22 : 0;
  // 分组渲染与吸顶文件夹条只由 groupByFolder 控制；recursive 仅保留给状态栏/空态文案。
  const groupByFolder = Boolean(props.groupByFolder);

  // 切到「聚合平铺」或列表视图时立即清空吸顶分组条，
  // 避免上一分组标题残留在无缝平铺的画面上。
  useEffect(() => {
    if (!groupByFolder || props.viewMode === "list") {
      setStickyGroupKey(null);
    }
  }, [groupByFolder, props.viewMode]);

  const paneItems = useMemo(() => {
    if (props.viewMode === "list") return [];
    return buildPaneVirtualItems({
      folders,
      otherFiles,
      videos,
      images,
      viewMode: props.viewMode,
      folderViewMode: props.folderViewMode,
      foldersCollapsed,
      otherFilesCollapsed,
      videosCollapsed,
      imagesCollapsed,
      containerWidth,
      thumbSize: props.thumbSize,
      gap: GAP,
      extraFooterHeight: footerHeight,
      groupByFolder,
      folderRowHeight: props.folderRowHeight,
      folderCardWidth: props.folderCardWidth,
      folderCardGap: props.folderCardGap,
      folderCoverAspect: props.folderCoverAspect,
      naturalDims,
    });
  }, [
    containerWidth,
    folders,
    foldersCollapsed,
    footerHeight,
    GAP,
    groupByFolder,
    images,
    imagesCollapsed,
    naturalDims,
    otherFiles,
    otherFilesCollapsed,
    props.folderCardGap,
    props.folderCoverAspect,
    props.folderCardWidth,
    props.folderRowHeight,
    props.folderViewMode,
    props.thumbSize,
    props.viewMode,
    videos,
    videosCollapsed,
  ]);

  const getItemRowHeight = (item: (typeof paneItems)[number]): number => {
    if (item.kind === "square-row" || item.kind === "justified-row") {
      return item.height + GAP;
    }
    return item.height;
  };

  const groupHeaderOffsets = useMemo(() => {
    if (!groupByFolder || props.viewMode === "list") return [];
    const list: Array<{
      key: string;
      label: string;
      folderPath: string;
      count: number;
      totalSize: number;
      paths: string[];
      offset: number;
    }> = [];
    let y = 0;
    for (const item of paneItems) {
      if (item.kind === "group-header") {
        list.push({
          key: item.key,
          label: item.label,
          folderPath: item.folderPath,
          count: item.count,
          totalSize: item.totalSize,
          paths: item.paths,
          offset: y,
        });
      }
      y += getItemRowHeight(item);
    }
    return list;
  }, [GAP, groupByFolder, paneItems, props.viewMode]);

  const activeStickyGroup = useMemo(() => {
    if (!stickyGroupKey) return null;
    return groupHeaderOffsets.find((g) => g.key === stickyGroupKey) ?? null;
  }, [groupHeaderOffsets, stickyGroupKey]);

  const rowCount =
    props.viewMode === "list" ? props.entries.length : paneItems.length;

  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => {
      if (props.viewMode === "list") return props.folderRowHeight;
      const item = paneItems[index];
      if (!item) return props.thumbSize + GAP;
      return getItemRowHeight(item);
    },
    overscan: 3,
  });

  useEffect(() => {
    virtualizer.measure();
  }, [
    virtualizer,
    props.viewMode,
    props.folderViewMode,
    props.folderRowHeight,
    props.folderCardWidth,
    props.folderCardGap,
    props.thumbSize,
    containerWidth,
    props.showFilenames,
    props.entries,
    paneItems,
  ]);

  // 封面 / 体积统计只为虚拟列表当前可见（含 overscan 缓冲）的文件夹补拉。
  // 依赖 visibleRangeKey 精确到「可见行区间」，而不是每次渲染都跑；
  // 配合 lastFolderStatKeyRef 对缺口路径去重，点选等重渲染不会反复重置防抖计时器。
  const virtualItems = virtualizer.getVirtualItems();
  const virtualItemsRef = useRef(virtualItems);
  virtualItemsRef.current = virtualItems;
  const visibleRangeKey =
    virtualItems.length > 0
      ? `${virtualItems[0].index}:${virtualItems[virtualItems.length - 1].index}:${virtualItems.length}`
      : "";

  const lastFolderStatKeyRef = useRef<string>("");
  const folderStatTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const onCovers = props.onRequestFolderCovers;
    const onSizes = props.onRequestFolderSizes;
    const cardsMode =
      props.viewMode !== "list" && props.folderViewMode === "cards";
    // 完整统计（computeFolderStats）单次扫描同时产出封面、体积与条目数，
    // 所以开启 computeFolderSizes 时只走 sizes 一条路，绝不并发再发一遍 covers 请求。
    const useFullStats = Boolean(cardsMode && props.computeFolderSizes && onSizes);
    const request = cardsMode ? (useFullStats ? onSizes : onCovers) : undefined;

    if (!request) {
      lastFolderStatKeyRef.current = "";
      if (folderStatTimerRef.current !== null) {
        window.clearTimeout(folderStatTimerRef.current);
        folderStatTimerRef.current = null;
      }
      return;
    }

    const missing: string[] = [];
    const seen = new Set<string>();
    for (const vRow of virtualItemsRef.current) {
      const item = paneItems[vRow.index];
      if (!item || item.kind !== "folder-cover-row") continue;
      for (const entry of item.items) {
        if (seen.has(entry.path)) continue;
        const stat = props.folderStats[entry.path];
        const satisfied = useFullStats ? Boolean(stat && !stat.covers_only) : Boolean(stat);
        if (satisfied) continue;
        seen.add(entry.path);
        missing.push(entry.path);
      }
    }

    if (missing.length === 0) {
      lastFolderStatKeyRef.current = "";
      if (folderStatTimerRef.current !== null) {
        window.clearTimeout(folderStatTimerRef.current);
        folderStatTimerRef.current = null;
      }
      return;
    }

    const missingKey = `${useFullStats ? "size" : "cover"}\0${missing.join("\0")}`;
    if (missingKey === lastFolderStatKeyRef.current) return;
    lastFolderStatKeyRef.current = missingKey;

    if (folderStatTimerRef.current !== null) {
      window.clearTimeout(folderStatTimerRef.current);
    }
    folderStatTimerRef.current = window.setTimeout(
      () => {
        folderStatTimerRef.current = null;
        request(missing);
      },
      useFullStats ? 60 : 40,
    );
  }, [
    visibleRangeKey,
    paneItems,
    props.folderStats,
    props.viewMode,
    props.folderViewMode,
    props.computeFolderSizes,
    props.onRequestFolderCovers,
    props.onRequestFolderSizes,
  ]);

  useEffect(() => {
    return () => {
      if (folderStatTimerRef.current !== null) {
        window.clearTimeout(folderStatTimerRef.current);
        folderStatTimerRef.current = null;
      }
    };
  }, []);

  const handleWheel = (e: React.WheelEvent) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const isFolderOnlyView =
      videos.length === 0 && images.length === 0 && folders.length > 0;
    if (
      props.viewMode === "list" ||
      (isFolderOnlyView && props.folderViewMode === "details")
    ) {
      if (props.onFolderRowHeightChange) {
        const delta = e.deltaY < 0 ? 2 : -2;
        props.onFolderRowHeightChange(
          Math.max(22, Math.min(80, props.folderRowHeight + delta)),
        );
      }
      return;
    }
    if (isFolderOnlyView && props.folderViewMode === "cards") {
      if (props.onFolderCardWidthChange) {
        const step = Math.max(8, Math.round(props.folderCardWidth * 0.06));
        props.onFolderCardWidthChange(
          Math.max(120, Math.min(640, props.folderCardWidth + (e.deltaY < 0 ? step : -step))),
        );
      }
      return;
    }
    const delta = e.deltaY < 0 ? 24 : -24;
    props.onThumbSizeChange(
      Math.max(84, Math.min(560, props.thumbSize + delta)),
    );
  };

  const entriesByPath = useMemo(() => {
    const map = new Map<string, FileEntry>();
    for (const e of props.entries) {
      map.set(e.path, e);
    }
    return map;
  }, [props.entries]);

  const handleDragStart = useCallback((e: React.DragEvent, entry: FileEntry) => {
    e.preventDefault();
    const p = propsRef.current;
    const pathsToDrag = p.selectedPaths.has(entry.path)
      ? Array.from(p.selectedPaths)
      : [entry.path];
    const explicitMode: "copy" | "move" | null = e.shiftKey
      ? "move"
      : e.ctrlKey
        ? "copy"
        : null;
    const mode = explicitMode ?? p.externalDragMode;
    p.onStartNativeDrag(pathsToDrag, mode, explicitMode);
  }, []);

  const {
    marqueeActive,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
  } = useMarqueeSelection({
    scrollRef,
    boxRef: marqueeBoxRef,
    propsRef,
    remeasureDeps: [
      containerWidth,
      paneItems,
      props.entries,
      props.folderCardWidth,
      props.folderRowHeight,
      props.folderViewMode,
      props.thumbSize,
      props.viewMode,
    ],
  });

  const toggleHeaderSort = (field: SortField) => {
    if (props.sortField === field) {
      props.onSortChange(field, props.sortOrder === "asc" ? "desc" : "asc");
    } else {
      props.onSortChange(field, "asc");
    }
  };

  const isError = Boolean(props.error);
  const isStale = Boolean(props.listingStale);
  const isLoadingEmpty =
    !isError && (props.loading || isStale) && props.entries.length === 0;
  const isEmpty = !isError && !props.loading && !isStale && props.entries.length === 0;

  const dpr = typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1) : 1;
  // 只按「显示尺寸 × 像素比」取图，额外的 1.45 超采样会让 480px 的格子去请求 1024px 的图，
  // 解码与缓存白白多吃 40%+；留 1.1 只用于轻微抗锯齿。
  const thumbPixelSize = Math.max(
    320,
    Math.min(1280, Math.round(props.thumbSize * dpr * 1.1)),
  );
  const galleryInterp: InterpolationMode =
    props.imageFilter?.interpolation ?? "bicubic";

  const galleryImageStyle = useMemo(() => {
    if (!props.imageFilter?.applyToGallery) return undefined;
    return getImageFilterStyle(props.imageFilter, "folio-gallery-filter");
  }, [props.imageFilter]);

  // 鼠标绑定只需从 localStorage 读一次并缓存在 ref 里，
  // 改键后由 VIEWER_INPUT_CHANGED_EVENT 同步，避免每次点击都做存储解析。
  const explorerMouseBindingsRef = useRef<ViewerMouseBinding[] | null>(null);
  if (explorerMouseBindingsRef.current === null) {
    explorerMouseBindingsRef.current = loadViewerMouseBindings("explorer");
  }
  const mouseBinding = useCallback(
    (control: ViewerMouseControl): ViewerMouseBinding | undefined =>
      explorerMouseBindingsRef.current?.find((row) => row.control === control),
    [],
  );

  useEffect(() => {
    const sync = () => {
      explorerMouseBindingsRef.current = loadViewerMouseBindings("explorer");
    };
    window.addEventListener(VIEWER_INPUT_CHANGED_EVENT, sync);
    sync();
    return () => window.removeEventListener(VIEWER_INPUT_CHANGED_EVENT, sync);
  }, []);

  /** 单击：Ctrl/Shift 永远优先走多选，改键不会破坏多选。 */
  const applyEntryLeftClick = useCallback(
    (
      e: React.MouseEvent,
      entry: FileEntry,
      fallback: "lightbox" | "folder" | "select",
    ) => {
      e.stopPropagation();
      const p = propsRef.current;
      if (e.ctrlKey || e.shiftKey) {
        p.onSelect(entry.path, orderedVisibleRef.current, {
          ctrl: e.ctrlKey,
          shift: e.shiftKey,
        });
        return;
      }
      const mapper = mouseBinding("left");
      if (mapper?.enabled) {
        if (mapper.command === "open") {
          p.onOpenEntry(entry);
        } else if (mapper.command === "select") {
          p.onSelect(entry.path, orderedVisibleRef.current);
        }
        return;
      }
      if (fallback === "select") {
        p.onSelect(entry.path, orderedVisibleRef.current);
        return;
      }
      if (fallback === "folder") {
        // 开启「单击打开文件夹」时，仅在显式多选模式下才改为选中；
        // 避免右键菜单或历史操作留下单个已选项后，单击文件夹卡死在选中态只能双击打开。
        if (p.multiSelectMode || !p.singleClickOpensFolder) {
          p.onSelect(entry.path, orderedVisibleRef.current);
        } else {
          p.onOpenEntry(entry);
        }
        return;
      }
      if (
        p.selectedPaths.size > 1 ||
        p.multiSelectMode ||
        !p.singleClickOpensLightbox
      ) {
        p.onSelect(entry.path, orderedVisibleRef.current);
      } else {
        p.onOpenEntry(entry);
      }
    },
    [mouseBinding],
  );

  /** 双击：guardSingleClickNav 只用于文件夹，避免「单击即打开」时重复导航。 */
  const applyEntryDoubleClick = useCallback(
    (e: React.MouseEvent, entry: FileEntry, guardSingleClickNav = false) => {
      e.stopPropagation();
      const p = propsRef.current;
      const shouldSkipDuplicateFolderOpen = () => {
        if (!guardSingleClickNav) return false;
        const left = mouseBinding("left");
        const singleClickNavigates =
          left && left.enabled
            ? left.command === "open"
            : p.singleClickOpensFolder;
        return Boolean(
          singleClickNavigates &&
            !e.ctrlKey &&
            !e.shiftKey &&
            !p.multiSelectMode,
        );
      };
      const mapper = mouseBinding("double");
      if (mapper?.enabled) {
        if (mapper.command === "open") {
          if (!shouldSkipDuplicateFolderOpen()) {
            p.onOpenEntry(entry);
          }
        } else if (mapper.command === "select") {
          p.onSelect(entry.path, orderedVisibleRef.current, {
            ctrl: e.ctrlKey,
            shift: e.shiftKey,
          });
        }
        return;
      }
      if (shouldSkipDuplicateFolderOpen()) return;
      p.onOpenEntry(entry);
    },
    [mouseBinding],
  );

  const handleEntryContextMenu = useCallback(
    (e: React.MouseEvent, entry: FileEntry) => {
      e.preventDefault();
      e.stopPropagation();
      const p = propsRef.current;
      const mapper = mouseBinding("right");
      // Shift + 右键是「Windows 原生菜单」的固定手势，任何自定义右键映射都不能吞掉它。
      if (mapper?.enabled && !e.shiftKey) {
        if (mapper.command === "open") {
          p.onOpenEntry(entry);
          return;
        }
        if (mapper.command === "select") {
          p.onSelect(entry.path, orderedVisibleRef.current);
          return;
        }
        if (mapper.command === "none") return;
        if (mapper.command === "newTab" && entry.kind === "folder") {
          // 新标签页只对文件夹有意义，文件路径绝不能传给 onOpenInNewTab。
          p.onOpenInNewTab?.(entry.path);
          return;
        }
        // "contextMenu"，以及在文件上无效的 newTab，都回落到默认右键菜单。
      }
      if (!p.selectedPaths.has(entry.path)) {
        p.onSelect(entry.path, orderedVisibleRef.current);
      }
      p.onContextMenuEntry(e, entry);
    },
    [mouseBinding],
  );

  const handleEntryAuxClick = useCallback(
    (e: React.MouseEvent, entry: FileEntry) => {
      if (e.button !== 1) return;
      const mapper = mouseBinding("middle");
      if (!mapper?.enabled) return;
      e.preventDefault();
      e.stopPropagation();
      const p = propsRef.current;
      if (mapper.command === "newTab") {
        // 同上：中键新标签页也只接受文件夹。
        if (entry.kind === "folder") p.onOpenInNewTab?.(entry.path);
      } else if (mapper.command === "open") {
        p.onOpenEntry(entry);
      } else if (mapper.command === "select") {
        p.onSelect(entry.path, orderedVisibleRef.current);
      }
    },
    [mouseBinding],
  );

  // MediaTile 是 React.memo 的，下面两个包装必须保持引用稳定。
  const handleTileClick = useCallback(
    (e: React.MouseEvent, entry: FileEntry) => {
      applyEntryLeftClick(
        e,
        entry,
        entry.kind === "folder" ? "folder" : "lightbox",
      );
    },
    [applyEntryLeftClick],
  );

  const handleTileDoubleClick = useCallback(
    (e: React.MouseEvent, entry: FileEntry) => {
      applyEntryDoubleClick(e, entry, entry.kind === "folder");
    },
    [applyEntryDoubleClick],
  );

  const handleTileToggleCheck = useCallback(
    (e: React.MouseEvent, entry: FileEntry) => {
      e.stopPropagation();
      propsRef.current.onSelect(entry.path, orderedVisibleRef.current, {
        forceToggle: true,
      });
    },
    [],
  );

  const renderGroupActions = (
    label: string,
    folderPath: string,
    paths: string[],
  ) => {
    const canOperateFolder = Boolean(folderPath && folderPath !== props.activePath);
    return (
      <div className="group-actions">
        <button
          type="button"
          className="group-select-btn"
          onClick={() => {
            const next = new Set(props.selectedPaths);
            paths.forEach((p) => next.add(p));
            props.onSetSelection(next);
          }}
        >
          {t("rightPane.selectAllGroup")}</button>
        {canOperateFolder && (
          <>
            <button
              type="button"
              className="group-icon-btn"
              onClick={() => props.onMoveFolder?.(folderPath)}
              title={t("rightPane.moveFolder")}
              aria-label={t("rightPane.moveFolderAria", { name: label })}
            >
              <FolderInput size={13} />
            </button>
            <button
              type="button"
              className="group-icon-btn"
              onClick={() => props.onRevealFolder?.(folderPath)}
              title={t("rightPane.revealFolder")}
              aria-label={t("rightPane.revealFolderAria", { name: label })}
            >
              <FolderOpen size={13} />
            </button>
            <button
              type="button"
              className="group-icon-btn danger"
              onClick={() => props.onDeleteFolder?.(folderPath, label)}
              title={t("rightPane.deleteFolderTitle")}
              aria-label={t("rightPane.deleteFolderAria", { name: label })}
            >
              <Trash2 size={13} />
            </button>
          </>
        )}
      </div>
    );
  };

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const top = e.currentTarget.scrollTop;
    setShowBackToTop(top > 600);
    props.onScrollTopChange?.(top);

    if (groupHeaderOffsets.length > 0) {
      let lo = 0;
      let hi = groupHeaderOffsets.length - 1;
      let found: string | null = null;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (groupHeaderOffsets[mid].offset <= top - 12) {
          found = groupHeaderOffsets[mid].key;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      if (found !== stickyGroupKey) {
        setStickyGroupKey(found);
      }
    } else if (stickyGroupKey !== null) {
      setStickyGroupKey(null);
    }
  };

  const renderAmbientLayer = (
    snap: AmbientBgSnapshot,
    role: "incoming" | "outgoing",
  ) => {
    const primaryTint = snap.tintRgbs[0] ?? null;
    const tintStyle: React.CSSProperties | undefined = primaryTint
      ? ({
          "--pane-tint-rgb": primaryTint,
          "--pane-tint-rgb-2": snap.tintRgbs[1] ?? primaryTint,
          "--pane-tint-rgb-3": snap.tintRgbs[2] ?? snap.tintRgbs[1] ?? primaryTint,
          "--pane-tint-rgb-4":
            snap.tintRgbs[3] ?? snap.tintRgbs[2] ?? snap.tintRgbs[1] ?? primaryTint,
        } as React.CSSProperties)
      : undefined;
    return (
      <div
        key={`${role}_${snap.key}`}
        className={`pane-bg-layer pane-bg-${role} mode-${snap.mode} ${primaryTint ? "has-tint" : ""}`}
        style={tintStyle}
        aria-hidden="true"
      >
        {snap.mode === "blur" &&
          (snap.blurUrls.length >= 2 ? (
            <div className={`pane-bg-blur-grid count-${snap.blurUrls.length}`}>
              {snap.blurUrls.map((url, index) => (
                <img
                  key={`${url}_${index}`}
                  className="pane-bg-blur-tile"
                  src={url}
                  alt=""
                  decoding="async"
                />
              ))}
            </div>
          ) : (
            snap.blurUrls[0] && (
              <img
                key={snap.blurUrls[0]}
                className="pane-bg-blur-img ready"
                src={snap.blurUrls[0]}
                alt=""
                decoding="async"
              />
            )
          ))}
        <div className="pane-bg-scrim" />
      </div>
    );
  };

  return (
    <div className="right-pane-wrap">
      {outgoingBg && renderAmbientLayer(outgoingBg, "outgoing")}
      {currentBgSnapshot && renderAmbientLayer(currentBgSnapshot, "incoming")}
      {activeStickyGroup && (
        <div className="sticky-group-overlay">
          <div className="sticky-group-bar">
            <button
              type="button"
              className="group-title-btn"
              onClick={() => props.onNavigateFolder?.(activeStickyGroup.folderPath)}
              title={t("rightPane.openFolderTitle", {
                path: activeStickyGroup.folderPath,
              })}
            >
              <Folder size={14} className="icon-folder shrink-0" />
              <span className="truncate">{activeStickyGroup.label}</span>
              <span className="group-meta-text">
                {t("rightPane.groupMeta", {
                  count: activeStickyGroup.count,
                  size: formatBytes(activeStickyGroup.totalSize),
                })}
              </span>
            </button>
            {renderGroupActions(
              activeStickyGroup.label,
              activeStickyGroup.folderPath,
              activeStickyGroup.paths,
            )}
          </div>
        </div>
      )}
      {!isError && !isLoadingEmpty && !isEmpty && props.viewMode === "list" && (
        <div className="list-header">
          <div className="col-check" />
          <button type="button" className="col-name" onClick={() => toggleHeaderSort("name")}>
            {t("common.name")}{" "}
            {props.sortField === "name"
              ? props.sortOrder === "asc"
                ? "↑"
                : "↓"
              : ""}
          </button>
          <button type="button" className="col-date" onClick={() => toggleHeaderSort("created")}>
            {t("common.created")}{" "}
            {props.sortField === "created"
              ? props.sortOrder === "asc"
                ? "↑"
                : "↓"
              : ""}
          </button>
          <button type="button" className="col-date" onClick={() => toggleHeaderSort("modified")}>
            {t("common.modified")}{" "}
            {props.sortField === "modified"
              ? props.sortOrder === "asc"
                ? "↑"
                : "↓"
              : ""}
          </button>
          <button type="button" className="col-kind" onClick={() => toggleHeaderSort("kind")}>
            {t("common.type")}{" "}
            {props.sortField === "kind"
              ? props.sortOrder === "asc"
                ? "↑"
                : "↓"
              : ""}
          </button>
          <button type="button" className="col-size" onClick={() => toggleHeaderSort("size")}>
            {t("common.size")}{" "}
            {props.sortField === "size"
              ? props.sortOrder === "asc"
                ? "↑"
                : "↓"
              : ""}
          </button>
        </div>
      )}
      <main
        ref={scrollRef}
        className={`right-pane scroller ${props.viewMode === "list" && !isError && !isLoadingEmpty && !isEmpty ? "is-list-mode" : ""} ${props.galleryBgMode !== "none" ? "has-ambient-bg" : ""} ${isError || isLoadingEmpty || isEmpty ? "center-state" : ""} ${marqueeActive ? "marquee-active" : ""}`}
        onScroll={handleScroll}
        onWheel={handleWheel}
        onPointerDown={(e) => {
          if (e.button === 0 && props.onBeginPointerDrag) {
            const target = e.target as HTMLElement | null;
            if (
              target &&
              !target.closest(
                "button, input, textarea, select, a, .tile-check, .list-check",
              )
            ) {
              const itemEl = target.closest<HTMLElement>("[data-item-path]");
              const itemPath = itemEl?.dataset.itemPath;
              const entry = itemPath ? entriesByPath.get(itemPath) : undefined;
              if (entry) {
                const pathsToDrag = props.selectedPaths.has(entry.path)
                  ? Array.from(props.selectedPaths)
                  : [entry.path];
                props.onBeginPointerDrag({
                  clientX: e.clientX,
                  clientY: e.clientY,
                  pointerId: e.pointerId,
                  ctrlKey: e.ctrlKey,
                  shiftKey: e.shiftKey,
                  paths: pathsToDrag,
                  label: entry.name,
                  isFolder: entry.kind === "folder",
                });
                return;
              }
            }
          }
          handlePointerDown(e);
        }}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onLostPointerCapture={handlePointerCancel}
        onContextMenu={props.onContextMenuBackground}
      >
        {props.imageFilter?.applyToGallery && (
          <ImageFilterSvgDefs id="folio-gallery-filter" filter={props.imageFilter} />
        )}
        {props.adBanner && <div className="ad-banner-slot">{props.adBanner}</div>}

      {isError && (
        <div className="empty-state-box">
          <p className="error-text" style={{ margin: 0 }}>
            {props.error}
          </p>
          <div className="empty-state-recovery">
            {props.onRetry && (
              <button
                type="button"
                className="btn-ghost"
                onClick={props.onRetry}
              >
                <RefreshCw size={14} />
                <span>{t("common.retry")}</span>
              </button>
            )}
            {props.onGoUp && (
              <button
                type="button"
                className="btn-ghost"
                onClick={props.onGoUp}
              >
                {t("rightPane.goUp")}</button>
            )}
            {props.onGoHome && (
              <button
                type="button"
                className="btn-ghost"
                onClick={props.onGoHome}
              >
                {t("rightPane.goHome")}</button>
            )}
          </div>
        </div>
      )}

      {isLoadingEmpty && (
        <p className="muted-text">
          {isStale ? t("rightPane.switching") : t("rightPane.reading")}
        </p>
      )}

      {isEmpty && (
        <div className="empty-state-box">
          {props.searchQuery.trim() ? (
            <>
              <SearchX size={34} className="muted-text" />
              <div className="empty-state-title">{t("rightPane.noMatch")}</div>
              <div className="empty-state-sub">
                {t("rightPane.noMatchQuery", {
                  query: props.searchQuery.trim(),
                })}
              </div>
              {props.onClearSearch && (
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={props.onClearSearch}
                >
                  {t("rightPane.clearFilter")}</button>
              )}
            </>
          ) : props.typeFilter !== "all" ? (
            <>
              <FolderOpen size={34} className="muted-text" />
              <div className="empty-state-title">{t("rightPane.noType")}</div>
              <div className="empty-state-sub">
                {t("rightPane.noTypeDesc")}</div>
              {props.onResetTypeFilter && (
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={props.onResetTypeFilter}
                >
                  {t("rightPane.switchAll")}</button>
              )}
            </>
          ) : (
            <>
              <FolderOpen size={34} className="muted-text" />
              <div className="empty-state-title">{t("rightPane.empty")}</div>
              <div className="empty-state-sub">
                {t("rightPane.emptyDesc")}</div>
            </>
          )}
        </div>
      )}

      {!isError && !isLoadingEmpty && !isEmpty && (
        <div
          className="virtual-container"
          style={{ height: `${virtualizer.getTotalSize()}px` }}
        >
          {virtualItems.map((vRow) => {
            if (props.viewMode === "list") {
              const entry = props.entries[vRow.index];
              if (!entry) return null;
              const selected = props.selectedPaths.has(entry.path);
              const isCut = props.clipboardCutPaths.has(entry.path);
              const stat = props.folderStats[entry.path];
              return (
                <div
                  key={entry.path}
                  data-item-path={entry.path}
                  data-folder-drop={entry.kind === "folder" ? entry.path : undefined}
                  className={`list-row ${selected ? "selected" : ""} ${isCut ? "cut" : ""}${appHiddenClass(props.hiddenPathSet, entry.path)}`}
                  style={{
                    transform: `translateY(${vRow.start}px)`,
                    height: `${vRow.size}px`,
                  }}
                  onClick={(e) =>
                    applyEntryLeftClick(
                      e,
                      entry,
                      entry.kind === "folder" ? "folder" : "select",
                    )
                  }
                  onDoubleClick={(e) =>
                    applyEntryDoubleClick(e, entry, entry.kind === "folder")
                  }
                  onAuxClick={(e) => handleEntryAuxClick(e, entry)}
                  onContextMenu={(e) => handleEntryContextMenu(e, entry)}
                >
                  <div className="col-check">
                    <button
                      type="button"
                      className={`list-check ${selected ? "checked" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onSelect(entry.path, orderedVisible, {
                          forceToggle: true,
                        });
                      }}
                      aria-label={t("rightPane.checkAria")}
                    >
                      {selected && <Check size={11} strokeWidth={3} />}
                    </button>
                  </div>
                  <div className="col-name">
                    {entry.kind === "image" || entry.kind === "video" ? (
                      <img
                        className="list-mini-thumb"
                        src={getThumbUrl(
                          entry.path,
                          128,
                          props.generation,
                          false,
                          galleryInterp,
                        )}
                        alt=""
                        loading="eager"
                        decoding="async"
                      />
                    ) : (
                      <FileIcon kind={entry.kind} size={17} />
                    )}
                    <span className="truncate">{entry.name}</span>
                    {entry.relative_dir && (
                      <span className="list-reldir truncate">{entry.relative_dir}</span>
                    )}
                  </div>
                  <div className="col-date">{formatDate(entry.created_ms) || "—"}</div>
                  <div className="col-date">{formatDate(entry.modified_ms) || "—"}</div>
                  <div className="col-kind">
                    {entry.kind === "folder"
                      ? t("common.folder")
                      : entry.ext
                        ? entry.ext.toUpperCase()
                        : t("common.file")}
                  </div>
                  <div className="col-size">
                    {entry.kind === "folder"
                      ? stat && !stat.covers_only
                        ? `${stat.approximate ? "≥ " : ""}${formatBytes(stat.size)}`
                        : props.autoStatsSkipped
                          ? "—"
                          : t("common.calculating")
                      : formatBytes(entry.size)}
                  </div>
                </div>
              );
            }

            const item = paneItems[vRow.index];
            if (!item) return null;

            if (item.kind === "folder-section-header") {
              return (
                <div
                  key={item.key}
                  className="vrow section-toolbar"
                  style={{
                    transform: `translateY(${vRow.start}px)`,
                    height: `${item.height}px`,
                  }}
                >
                  <button
                    type="button"
                    className="non-image-header"
                    onClick={() => setFoldersCollapsed((c) => !c)}
                  >
                    {item.collapsed ? (
                      <ChevronRight size={14} />
                    ) : (
                      <ChevronDown size={14} />
                    )}
                    <span>{t("rightPane.folderGroup", { count: item.count })}</span>
                  </button>
                </div>
              );
            }

            if (item.kind === "folder-table-header") {
              return (
                <div
                  key={item.key}
                  className="vrow folder-details-header-v"
                  style={{
                    transform: `translateY(${vRow.start}px)`,
                    height: `${item.height}px`,
                  }}
                >
                  <div className="col-check" />
                  <button type="button" onClick={() => toggleHeaderSort("name")}>
                    {t("common.name")}{" "}
                    {props.sortField === "name"
                      ? props.sortOrder === "asc"
                        ? "↑"
                        : "↓"
                      : ""}
                  </button>
                  <button
                    type="button"
                    className="align-right"
                    onClick={() => toggleHeaderSort("size")}
                  >
                    {t("common.size")}{" "}
                    {props.sortField === "size"
                      ? props.sortOrder === "asc"
                        ? "↑"
                        : "↓"
                      : ""}
                  </button>
                  <div className="align-right">{t("common.count")}</div>
                  <button type="button" onClick={() => toggleHeaderSort("created")}>
                    {t("common.created")}{" "}
                    {props.sortField === "created"
                      ? props.sortOrder === "asc"
                        ? "↑"
                        : "↓"
                      : ""}
                  </button>
                  <button type="button" onClick={() => toggleHeaderSort("modified")}>
                    {t("common.modified")}{" "}
                    {props.sortField === "modified"
                      ? props.sortOrder === "asc"
                        ? "↑"
                        : "↓"
                      : ""}
                  </button>
                </div>
              );
            }

            if (item.kind === "folder-details-row") {
              const entry = item.entry;
              const selected = props.selectedPaths.has(entry.path);
              const isCut = props.clipboardCutPaths.has(entry.path);
              const stat = props.folderStats[entry.path];
              return (
                <div
                  key={item.key}
                  data-item-path={entry.path}
                  data-folder-drop={entry.path}
                  className={`vrow folder-details-row-v ${item.even ? "even" : ""} ${selected ? "selected" : ""} ${isCut ? "cut" : ""} ${props.externalDropTargetPath === entry.path ? "drop-target" : ""}${appHiddenClass(props.hiddenPathSet, entry.path)}`}
                  style={{
                    transform: `translateY(${vRow.start}px)`,
                    height: `${item.height}px`,
                  }}
                  onClick={(e) => applyEntryLeftClick(e, entry, "folder")}
                  onDoubleClick={(e) => applyEntryDoubleClick(e, entry, true)}
                  onAuxClick={(e) => handleEntryAuxClick(e, entry)}
                  onContextMenu={(e) => handleEntryContextMenu(e, entry)}
                >
                  <div className="col-check">
                    <button
                      type="button"
                      className={`list-check ${selected ? "checked" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onSelect(entry.path, orderedVisible, {
                          forceToggle: true,
                        });
                      }}
                      aria-label={t("rightPane.checkAria")}
                    >
                      {selected && <Check size={11} strokeWidth={3} />}
                    </button>
                  </div>
                  <div className="fd-name">
                    <Folder size={15} className="icon-folder shrink-0" />
                    <span className="truncate">{entry.name}</span>
                  </div>
                  <div className="fd-size">
                    {stat && !stat.covers_only ? (
                      `${stat.approximate ? "≥ " : ""}${formatBytes(stat.size)}`
                    ) : props.autoStatsSkipped ? (
                      "—"
                    ) : (
                      <span className="size-computing">{t("common.calculating")}</span>
                    )}
                  </div>
                  <div className="fd-count">
                    {stat && !stat.covers_only
                      ? t("rightPane.fileCount", {
                          count: stat.file_count,
                        })
                      : "—"}
                  </div>
                  <div className="fd-date">
                    {formatDate(entry.created_ms) || "—"}
                  </div>
                  <div className="fd-date">
                    {formatDate(entry.modified_ms) || "—"}
                  </div>
                </div>
              );
            }

            if (item.kind === "folder-cover-row") {
              return (
                <div
                  key={item.key}
                  className="vrow folder-grid-row"
                  style={{
                    transform: `translateY(${vRow.start}px)`,
                    height: `${item.height}px`,
                    gridTemplateColumns: `repeat(${item.cols}, minmax(0, 1fr))`,
                    gap: `${props.folderCardGap}px`,
                  }}
                >
                  {item.items.map((entry) => {
                    const selected = props.selectedPaths.has(entry.path);
                    const isCut = props.clipboardCutPaths.has(entry.path);
                    const stat = props.folderStats[entry.path];
                    const covers = stat?.preview_images ?? [];
                    // 只为实际显示的封面请求缩略图；按每格实际像素取图宽度
                    const shownCovers = covers.slice(0, props.folderCoverCount);
                    const cellWidth =
                      (containerWidth - props.folderCardGap * (item.cols - 1)) / item.cols;
                    const coverThumb = resolveFolderCoverThumbParams(
                      props.folderCoverQuality ?? "auto",
                      shownCovers.length,
                      cellWidth,
                    );
                    return (
                      <div
                        key={entry.path}
                        data-item-path={entry.path}
                        data-folder-drop={entry.path}
                        className={`folder-cover-card ${covers.length > 0 ? "has-cover" : "no-cover"} ${selected ? "selected" : ""} ${isCut ? "cut" : ""} ${props.externalDropTargetPath === entry.path ? "drop-target" : ""} ${props.folderHoverZoom ? "" : "no-hover-zoom"}${appHiddenClass(props.hiddenPathSet, entry.path)}`}
                        onClick={(e) => applyEntryLeftClick(e, entry, "folder")}
                        onDoubleClick={(e) =>
                          applyEntryDoubleClick(e, entry, true)
                        }
                        onAuxClick={(e) => handleEntryAuxClick(e, entry)}
                        onContextMenu={(e) => handleEntryContextMenu(e, entry)}
                        title={t("rightPane.fileTitleCreatedNewTab", {
                          name: entry.name,
                          date: formatDate(entry.created_ms),
                        })}
                      >
                        {covers.length > 0 ? (
                          <div className={`folder-collage count-${Math.min(4, shownCovers.length)}`}>
                            {shownCovers.map((imgPath) => (
                              <div key={imgPath} className="folder-collage-cell">
                                <img
                                  src={getThumbUrl(
                                    imgPath,
                                    coverThumb.size,
                                    props.generation,
                                    coverThumb.highQuality,
                                    galleryInterp,
                                  )}
                                  style={galleryImageStyle}
                                  alt=""
                                  loading="eager"
                                  decoding="async"
                                  draggable={false}
                                  onError={(e) => {
                                    // 封面可能来自已删除文件的缓存统计：隐藏这一格，避免破图标
                                    const cell = e.currentTarget.parentElement;
                                    if (cell) cell.style.display = "none";
                                  }}
                                />
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="folder-collage-empty">
                            <Folder size={30} className="icon-folder" />
                          </div>
                        )}
                        <div className="folder-cover-meta">
                          <div className="compact-name">{entry.name}</div>
                          {(props.folderShowDate || props.folderShowSize) && (
                          <div className="compact-sub">
                            {props.folderShowDate && (
                            <span className="compact-date">
                              {formatDate(entry.modified_ms) || t("common.folder")}
                            </span>
                            )}
                            {props.folderShowSize && (
                            <span className="compact-size">
                              {stat && !stat.covers_only
                                ? t("rightPane.sizeCount", {
                                    size: `${stat.approximate ? "≥ " : ""}${formatBytes(stat.size)}`,
                                    // 显示该文件夹本身的条目数（文件 + 子文件夹），与进入后状态栏一致
                                    count: stat.entry_count ?? stat.file_count,
                                  })
                                : props.autoStatsSkipped
                                  ? "—"
                                  : t("rightPane.computingSize")}
                            </span>
                            )}
                          </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            }

            if (item.kind === "folder-compact-row") {
              return (
                <div
                  key={item.key}
                  className="vrow folder-grid-row compact"
                  style={{
                    transform: `translateY(${vRow.start}px)`,
                    height: `${item.height}px`,
                    gridTemplateColumns: `repeat(${item.cols}, minmax(0, 1fr))`,
                    gap: `${props.folderCardGap}px`,
                  }}
                >
                  {item.items.map((entry) => {
                    const selected = props.selectedPaths.has(entry.path);
                    const isCut = props.clipboardCutPaths.has(entry.path);
                    const stat = props.folderStats[entry.path];
                    return (
                      <div
                        key={entry.path}
                        data-item-path={entry.path}
                        data-folder-drop={entry.path}
                        className={`folder-compact-chip ${selected ? "selected" : ""} ${isCut ? "cut" : ""} ${props.externalDropTargetPath === entry.path ? "drop-target" : ""}${appHiddenClass(props.hiddenPathSet, entry.path)}`}
                        onClick={(e) => applyEntryLeftClick(e, entry, "folder")}
                        onDoubleClick={(e) =>
                          applyEntryDoubleClick(e, entry, true)
                        }
                        onAuxClick={(e) => handleEntryAuxClick(e, entry)}
                        onContextMenu={(e) => handleEntryContextMenu(e, entry)}
                        title={t("rightPane.fileTitleCreated", {
                          name: entry.name,
                          date: formatDate(entry.created_ms),
                        })}
                      >
                        <Folder size={15} className="icon-folder shrink-0" />
                        <span className="truncate" style={{ flex: 1 }}>
                          {entry.name}
                        </span>
                        {stat && !stat.covers_only && (
                          <span className="folder-compact-size">
                            {formatBytes(stat.size)}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            }

            if (item.kind === "other-section-header") {
              return (
                <div
                  key={item.key}
                  className="vrow section-toolbar"
                  style={{
                    transform: `translateY(${vRow.start}px)`,
                    height: `${item.height}px`,
                  }}
                >
                  <button
                    type="button"
                    className="non-image-header"
                    onClick={() => setOtherFilesCollapsed((c) => !c)}
                  >
                    {item.collapsed ? (
                      <ChevronRight size={14} />
                    ) : (
                      <ChevronDown size={14} />
                    )}
                    <span>{t("rightPane.otherGroup", { count: item.count })}</span>
                  </button>
                </div>
              );
            }

            if (item.kind === "video-section-header") {
              return (
                <div
                  key={item.key}
                  className="vrow section-toolbar"
                  style={{
                    transform: `translateY(${vRow.start}px)`,
                    height: `${item.height}px`,
                  }}
                >
                  <button
                    type="button"
                    className="non-image-header"
                    onClick={() => setVideosCollapsed((c) => !c)}
                  >
                    {item.collapsed ? (
                      <ChevronRight size={14} />
                    ) : (
                      <ChevronDown size={14} />
                    )}
                    <Film size={14} />
                    <span>{t("rightPane.videoGroup", { count: item.count })}</span>
                  </button>
                </div>
              );
            }

            if (item.kind === "image-section-header") {
              return (
                <div
                  key={item.key}
                  className={`vrow section-toolbar ${item.hasSectionAbove ? "media-section-divider" : ""}`}
                  style={{
                    transform: `translateY(${vRow.start}px)`,
                    height: `${item.height}px`,
                  }}
                >
                  <button
                    type="button"
                    className="non-image-header"
                    onClick={() => setImagesCollapsed((c) => !c)}
                  >
                    {item.collapsed ? (
                      <ChevronRight size={14} />
                    ) : (
                      <ChevronDown size={14} />
                    )}
                    <ImageIcon size={14} />
                    <span>{t("rightPane.imageGroup", { count: item.count })}</span>
                  </button>
                </div>
              );
            }

            if (item.kind === "other-group-header") {
              return (
                <div
                  key={item.key}
                  className="vrow group-header-row"
                  style={{
                    transform: `translateY(${vRow.start}px)`,
                    height: `34px`,
                  }}
                >
                  <button
                    type="button"
                    className="group-title-btn"
                    onClick={() => props.onNavigateFolder?.(item.folderPath)}
                    title={t("rightPane.openFolderTitle", {
                      path: item.folderPath,
                    })}
                  >
                    <Folder size={14} className="icon-folder shrink-0" />
                    <span className="truncate">{item.label}</span>
                    <span className="group-meta-text">
                      {t("rightPane.groupMeta", {
                        count: item.count,
                        size: formatBytes(item.totalSize),
                      })}
                    </span>
                  </button>
                  {renderGroupActions(item.label, item.folderPath, item.paths)}
                </div>
              );
            }

            if (item.kind === "other-file-row") {
              return (
                <div
                  key={item.key}
                  className="vrow folder-grid-row"
                  style={{
                    transform: `translateY(${vRow.start}px)`,
                    height: `${item.height}px`,
                    gridTemplateColumns: `repeat(${item.cols}, minmax(0, 1fr))`,
                    gap: `${props.folderCardGap}px`,
                  }}
                >
                  {item.items.map((entry) => {
                    const selected = props.selectedPaths.has(entry.path);
                    const isCut = props.clipboardCutPaths.has(entry.path);
                    return (
                      <div
                        key={entry.path}
                        data-item-path={entry.path}
                        className={`compact-file-card ${selected ? "selected" : ""} ${isCut ? "cut" : ""}${appHiddenClass(props.hiddenPathSet, entry.path)}`}
                        onClick={(e) => applyEntryLeftClick(e, entry, "select")}
                        onDoubleClick={(e) => applyEntryDoubleClick(e, entry)}
                        onAuxClick={(e) => handleEntryAuxClick(e, entry)}
                        onContextMenu={(e) => handleEntryContextMenu(e, entry)}
                        title={`${entry.name}\n${formatBytes(entry.size)}`}
                      >
                        <div className="compact-icon">
                          {entry.kind === "video" ? (
                            <div className="video-badge-icon">
                              <Film size={16} />
                              <Play size={8} className="play-overlay" />
                            </div>
                          ) : (
                            <FileIcon kind={entry.kind} size={17} />
                          )}
                        </div>
                        <div className="compact-meta">
                          <div className="compact-name">{entry.name}</div>
                          <div className="compact-sub">
                            {`${entry.ext ? entry.ext.toUpperCase() + " · " : ""}${formatBytes(entry.size)}`}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            }

            if (item.kind === "group-header") {
              return (
                <div
                  key={item.key}
                  className="gallery-row group-header-row"
                  style={{
                    transform: `translateY(${vRow.start}px)`,
                    height: `${item.height}px`,
                  }}
                >
                  <button
                    type="button"
                    className="group-title-btn"
                    onClick={() => props.onNavigateFolder?.(item.folderPath)}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        props.onOpenInNewTab?.(item.folderPath);
                      }
                    }}
                    title={t("rightPane.openFolderNewTab", {
                      path: item.folderPath,
                    })}
                  >
                    <Folder size={14} className="icon-folder shrink-0" />
                    <span className="truncate">{item.label}</span>
                    <span className="group-meta-text">
                      {t("rightPane.groupMeta", {
                        count: item.count,
                        size: formatBytes(item.totalSize),
                      })}
                    </span>
                  </button>
                  {renderGroupActions(item.label, item.folderPath, item.paths)}
                </div>
              );
            }

            if (item.kind === "square-row") {
              const row = item.row;
              return (
                <div
                  key={item.key}
                  className="gallery-row"
                  style={{
                    transform: `translateY(${vRow.start}px)`,
                    height: `${row.rowHeight}px`,
                    gap: `${GAP}px`,
                  }}
                >
                  {row.items.map((entry) => {
                    const tile = (
                    <MediaTile
                      key={entry.path}
                      entry={entry}
                      width={row.tileSize}
                      height={row.tileSize}
                      footerHeight={footerHeight}
                      thumbPixelSize={thumbPixelSize}
                      videoThumbTimeSec={props.videoThumbTimeSec}
                      generation={props.generation}
                      thumbQuality={props.thumbQuality}
                      interpolation={galleryInterp}
                      hoverZoom={props.hoverZoom}
                      hoverCaption={props.hoverCaption}
                      showFilenames={props.showFilenames}
                      multiSelectMode={props.multiSelectMode}
                      selected={props.selectedPaths.has(entry.path)}
                      isCut={props.clipboardCutPaths.has(entry.path)}
                      viewMode={props.viewMode}
                      imageStyle={galleryImageStyle}
                      onDragStart={handleDragStart}
                      onClick={handleTileClick}
                      onDoubleClick={handleTileDoubleClick}
                      onContextMenu={handleEntryContextMenu}
                      onAuxClick={handleEntryAuxClick}
                      onToggleCheck={handleTileToggleCheck}
                      onImageLoadDimCheck={queueDimCorrection}
                    />
                    );
                    return isAppHiddenPath(props.hiddenPathSet, entry.path) ? (
                      <div key={entry.path} className="is-app-hidden app-hidden-tile">
                        {tile}
                      </div>
                    ) : (
                      tile
                    );
                  })}
                </div>
              );
            }

            const row = item.row;
            return (
              <div
                key={item.key}
                className="gallery-row"
                style={{
                  transform: `translateY(${vRow.start}px)`,
                  height: `${row.rowHeight}px`,
                  gap: `${GAP}px`,
                }}
              >
                {row.items.map((tile) => {
                  const node = (
                  <MediaTile
                    key={tile.entry.path}
                    entry={tile.entry}
                    width={tile.width}
                    height={tile.height}
                    footerHeight={footerHeight}
                    thumbPixelSize={thumbPixelSize}
                    videoThumbTimeSec={props.videoThumbTimeSec}
                    generation={props.generation}
                    thumbQuality={props.thumbQuality}
                    interpolation={galleryInterp}
                    hoverZoom={props.hoverZoom}
                    hoverCaption={props.hoverCaption}
                    showFilenames={props.showFilenames}
                    multiSelectMode={props.multiSelectMode}
                    selected={props.selectedPaths.has(tile.entry.path)}
                    isCut={props.clipboardCutPaths.has(tile.entry.path)}
                    viewMode={props.viewMode}
                    imageStyle={galleryImageStyle}
                    onDragStart={handleDragStart}
                    onClick={handleTileClick}
                    onDoubleClick={handleTileDoubleClick}
                    onContextMenu={handleEntryContextMenu}
                    onAuxClick={handleEntryAuxClick}
                    onToggleCheck={handleTileToggleCheck}
                    onImageLoadDimCheck={queueDimCorrection}
                  />
                  );
                  return isAppHiddenPath(props.hiddenPathSet, tile.entry.path) ? (
                    <div key={tile.entry.path} className="is-app-hidden app-hidden-tile">
                      {node}
                    </div>
                  ) : (
                    node
                  );
                })}
              </div>
            );
          })}
        </div>
      )}

      <div ref={marqueeBoxRef} className="marquee-box" aria-hidden="true" />

      {props.externalDragActive && (
        <div className="external-drop-banner">
          {t("rightPane.copyHint")}</div>
      )}

      {showBackToTop && (
        <button
          type="button"
          className="back-to-top-btn"
          onClick={() => scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" })}
          title={t("rightPane.backToTop")}
          aria-label={t("rightPane.backToTop")}
        >
          <ArrowUp size={16} />
        </button>
      )}
      </main>
    </div>
  );
}
