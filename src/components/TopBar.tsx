import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowDownUp,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsLeft,
  CornerRightUp,
  Copy,
  Eye,
  EyeOff,
  Folder,
  Home,
  LayoutGrid,
  List,
  ListFilter,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Rows3,
  Search,
  Settings,
  SlidersHorizontal,
  Sun,
  SunMoon,
  X,
} from "lucide-react";
import { useI18n, type MessageKey } from "../lib/i18n";
import { computeCollapsedCrumbCount, splitBreadcrumbs } from "../lib/layout";
import {
  HOME_PATH,
  type FolderSortScope,
  type FolderViewMode,
  type GalleryBgIntensity,
  type GalleryBgMode,
  type ImageFilterSettings,
  type RecursiveGroupMode,
  type SortField,
  type SortOrder,
  type ThemePreference,
  type TypeFilter,
  type ViewMode,
} from "../types/fs";
import { ImageFilterPanel } from "./ImageFilterPanel";

interface TopBarProps {
  activePath: string;
  parentPath: string | null;
  canGoBack: boolean;
  canGoForward: boolean;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  onBack: () => void;
  onForward: () => void;
  onUp: () => void;
  onHome: () => void;
  onNavigate: (path: string) => void;
  onOpenInNewTab: (path: string) => void;
  onRefresh: () => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  typeFilter: TypeFilter;
  onTypeFilterChange: (f: TypeFilter) => void;
  activeItemCount?: number;
  hasFolders: boolean;
  hasMedia: boolean;
  viewMode: ViewMode;
  onViewModeChange: (v: ViewMode) => void;
  folderViewMode: FolderViewMode;
  onFolderViewModeChange: (m: FolderViewMode) => void;
  thumbSize: number;
  onThumbSizeChange: (n: number) => void;
  uiScale: number;
  homeCardScale: number;
  folderRowHeight: number;
  folderCardWidth: number;
  folderCardGap: number;
  /** 递归筛选结果展示方式：folder=按文件夹分组，flat=聚合平铺（与设置面板共享） */
  recursiveGroupMode: RecursiveGroupMode;
  onRecursiveGroupModeChange: (mode: RecursiveGroupMode) => void;
  galleryBgMode: GalleryBgMode;
  onGalleryBgModeChange: (m: GalleryBgMode) => void;
  galleryBgIntensity: GalleryBgIntensity;
  onGalleryBgIntensityChange: (v: GalleryBgIntensity) => void;
  glassLevel: number;
  onGlassLevelChange: (g: number) => void;
  onUpdateScale: (patch: {
    uiScale?: number;
    homeCardScale?: number;
    folderRowHeight?: number;
    folderCardWidth?: number;
    folderCardGap?: number;
  }) => void;
  showFilenames: boolean;
  onToggleFilenames: () => void;
  showHiddenFiles: boolean;
  onToggleHiddenFiles: () => void;
  multiSelectMode: boolean;
  onToggleMultiSelect: () => void;
  sortField: SortField;
  sortOrder: SortOrder;
  onSortChange: (field: SortField, order: SortOrder) => void;
  folderSortScope?: FolderSortScope;
  isFolderCustomSort?: boolean;
  onFolderSortScopeChange?: (scope: FolderSortScope) => void;
  theme: ThemePreference;
  onCycleTheme: () => void;
  imageFilter: ImageFilterSettings;
  onUpdateImageFilter: (patch: Partial<ImageFilterSettings>) => void;
  onResetImageFilter: () => void;
  onOpenSettings: () => void;
  onOpenGlobalSearch?: () => void;
  /** 与 onOpenGlobalSearch 等价的通用命名，二者传入其一即可显示搜索入口 */
  onOpenSearch?: () => void;
  /** 原生拖放悬停命中的目标路径（含地址栏面包屑），用于高亮与提示 */
  externalDropTargetPath?: string | null;
  /** HTML5 内部拖拽兜底回调 */
  onDropFilesToFolder?: (paths: string[], targetFolder: string, copy: boolean) => void;
  /** 原生拖放当前动作，决定面包屑提示显示「移动到」还是「复制到」 */
  externalDropAction?: "move" | "copy" | null;
  /** 是否在主内容区显示软件内隐藏的文件/文件夹 */
  showAppHiddenItems?: boolean;
  hiddenItemCount?: number;
  onToggleAppHidden?: () => void;
}

const FILTER_OPTIONS: Array<{ id: TypeFilter; labelKey: MessageKey; tipKey: MessageKey }> = [
  { id: "all", labelKey: "topbar.filterAll", tipKey: "topbar.filterTipAll" },
  { id: "image", labelKey: "topbar.filterImage", tipKey: "topbar.filterTipImage" },
  { id: "video", labelKey: "topbar.filterVideo", tipKey: "topbar.filterTipVideo" },
  { id: "document", labelKey: "topbar.filterDocument", tipKey: "topbar.filterTipDocument" },
  { id: "archive", labelKey: "topbar.filterArchive", tipKey: "topbar.filterTipArchive" },
];

const SORT_OPTIONS: Array<{ field: SortField; order: SortOrder; labelKey: MessageKey }> = [
  { field: "name", order: "asc", labelKey: "topbar.sortNameAsc" },
  { field: "name", order: "desc", labelKey: "topbar.sortNameDesc" },
  { field: "created", order: "desc", labelKey: "topbar.sortCreatedDesc" },
  { field: "created", order: "asc", labelKey: "topbar.sortCreatedAsc" },
  { field: "modified", order: "desc", labelKey: "topbar.sortModifiedDesc" },
  { field: "modified", order: "asc", labelKey: "topbar.sortModifiedAsc" },
  { field: "size", order: "desc", labelKey: "topbar.sortSizeDesc" },
  { field: "size", order: "asc", labelKey: "topbar.sortSizeAsc" },
  { field: "kind", order: "asc", labelKey: "topbar.sortKindAsc" },
];

export function TopBar(props: TopBarProps) {
  const { t } = useI18n();
  const [editingAddress, setEditingAddress] = useState(false);
  const [addressDraft, setAddressDraft] = useState(props.activePath);
  const [dragOverCrumbPath, setDragOverCrumbPath] = useState<string | null>(null);
  const [dragOverAction, setDragOverAction] = useState<"move" | "copy">("move");
  const [pillLeftPx, setPillLeftPx] = useState<number | null>(null);
  const [collapsedCrumbCount, setCollapsedCrumbCount] = useState(0);
  const addressBarRef = useRef<HTMLDivElement>(null);
  const breadcrumbsRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [openPopover, setOpenPopover] = useState<
    "view" | "sort" | "filter" | "typeFilter" | "crumbOverflow" | null
  >(null);
  const addressInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  // 输入法合成（拼音）期间只更新本地草稿，上屏后才真正触发搜索
  const [draftSearch, setDraftSearch] = useState(props.searchQuery);
  const isComposingRef = useRef(false);
  const actionsRef = useRef<HTMLDivElement>(null);
  const filterMenuRef = useRef<HTMLDivElement>(null);

  const isHome = props.activePath === HOME_PATH;
  const openSearch = props.onOpenGlobalSearch ?? props.onOpenSearch;

  const canGalleryView = !isHome && props.hasMedia;
  const canThumbSize = canGalleryView && props.viewMode !== "list";
  const canFolderView = !isHome && props.hasFolders;
  const canFolderCards = canFolderView && props.folderViewMode === "cards";
  const canRowHeight =
    !isHome &&
    ((props.hasMedia && props.viewMode === "list") ||
      (props.hasFolders && props.folderViewMode !== "cards"));
  const canShowFilenames = canThumbSize;

  // 搜索框聚焦后，点击页面任何其他区域（含标签栏、顶栏拖动区）都主动失焦。
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest(".search-box")) {
        const input = searchInputRef.current;
        if (input && document.activeElement === input) input.blur();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true);
  }, []);

  useEffect(() => {
    if (isHome) {
      setOpenPopover(null);
    }
  }, [isHome]);

  useEffect(() => {
    setDraftSearch(props.searchQuery);
  }, [props.searchQuery]);

  useEffect(() => {
    if (!editingAddress) {
      setAddressDraft(isHome ? "" : props.activePath);
    }
  }, [props.activePath, editingAddress, isHome]);

  useEffect(() => {
    if (!openPopover) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (actionsRef.current?.contains(target)) return;
      if (filterMenuRef.current?.contains(target)) return;
      if (addressBarRef.current?.contains(target)) return;
      setOpenPopover(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpenPopover(null);
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [openPopover]);

  const startAddressEdit = () => {
    setAddressDraft(isHome ? "" : props.activePath);
    setEditingAddress(true);
    requestAnimationFrame(() => {
      addressInputRef.current?.select();
    });
  };

  const commitAddressEdit = () => {
    setEditingAddress(false);
    const trimmed = addressDraft.trim();
    if (trimmed && trimmed !== props.activePath) {
      props.onNavigate(trimmed);
    }
  };

  const breadcrumbs = isHome ? [] : splitBreadcrumbs(props.activePath);
  const clampedCollapsedCount = Math.max(
    0,
    Math.min(collapsedCrumbCount, Math.max(0, breadcrumbs.length - 1)),
  );
  const collapsedCrumbs = breadcrumbs.slice(0, clampedCollapsedCount);
  const visibleCrumbs = breadcrumbs.slice(clampedCollapsedCount);

  useEffect(() => {
    if (openPopover === "crumbOverflow" && collapsedCrumbs.length === 0) {
      setOpenPopover(null);
    }
  }, [collapsedCrumbs.length, openPopover]);

  useEffect(() => {
    setOpenPopover((prev) => (prev === "crumbOverflow" ? null : prev));
  }, [props.activePath]);

  // 地址栏宽度变化或路径变化时，用隐藏镜像精确测量各段宽度，按 Windows 资源管理器规则从左侧自动折叠
  useLayoutEffect(() => {
    if (isHome || editingAddress || breadcrumbs.length <= 1) {
      setCollapsedCrumbCount(0);
      return;
    }
    const bar = addressBarRef.current;
    const measure = measureRef.current;
    if (!bar || !measure) return;

    const recalc = () => {
      const barWidth = bar.clientWidth;
      if (barWidth <= 0) return;
      const homeEl = measure.querySelector<HTMLElement>("[data-measure-home]");
      const homeWidth = homeEl ? homeEl.getBoundingClientRect().width : 64;
      const crumbEls = measure.querySelectorAll<HTMLElement>("[data-measure-crumb]");
      const widths: number[] = [];
      crumbEls.forEach((el) => widths.push(el.getBoundingClientRect().width));
      // 扣除地址栏左右内边距（16px）、此电脑按钮宽度与右侧双击编辑触发留白（24px）
      const available = Math.max(0, barWidth - 16 - homeWidth - 24);
      const next = computeCollapsedCrumbCount(widths, available, 34);
      setCollapsedCrumbCount((prev) => (prev === next ? prev : next));
    };

    recalc();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(recalc);
    ro.observe(bar);
    return () => ro.disconnect();
  }, [breadcrumbs.length, editingAddress, isHome, props.activePath, props.uiScale]);

  const normDropKey = (p: string | null | undefined) =>
    p ? p.replace(/[\\/]+$/, "").toLowerCase() : "";
  const activeDropKey = normDropKey(
    dragOverCrumbPath ?? props.externalDropTargetPath,
  );
  const activeDropCrumb = activeDropKey
    ? breadcrumbs.find((c) => normDropKey(c.path) === activeDropKey) ?? null
    : null;
  const activeDropAction: "move" | "copy" =
    dragOverCrumbPath !== null
      ? dragOverAction
      : props.externalDropAction === "copy"
        ? "copy"
        : "move";

  // 提示卡跟随命中的面包屑：取其在地址栏内的水平中心（随横向滚动一起换算）
  useLayoutEffect(() => {
    if (!activeDropCrumb) {
      setPillLeftPx(null);
      return;
    }
    const bar = addressBarRef.current;
    const el = breadcrumbsRef.current?.querySelector<HTMLElement>(
      `[data-crumb-path="${CSS.escape(activeDropCrumb.path)}"]`,
    );
    if (!bar || !el) {
      setPillLeftPx(null);
      return;
    }
    const barRect = bar.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    const center = rect.left + rect.width / 2 - barRect.left;
    const clamped = Math.max(60, Math.min(barRect.width - 60, center));
    setPillLeftPx((prev) => (prev === clamped ? prev : clamped));
  }, [activeDropCrumb]);

  const handleCrumbDragOver = (
    e: React.DragEvent<HTMLElement>,
    crumbPath: string,
  ) => {
    if (!e.dataTransfer.types.includes("application/x-folio-paths")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = e.ctrlKey ? "copy" : "move";
    setDragOverAction(e.ctrlKey ? "copy" : "move");
    if (dragOverCrumbPath !== crumbPath) {
      setDragOverCrumbPath(crumbPath);
    }
  };

  const handleCrumbDragLeave = (
    e: React.DragEvent<HTMLElement>,
    crumbPath: string,
  ) => {
    // 在同一级面包屑的 wrap 与按钮之间移动不算离开
    const next = e.relatedTarget as Node | null;
    if (next && e.currentTarget.closest(`[data-crumb-path="${CSS.escape(crumbPath)}"]`)?.contains(next)) {
      return;
    }
    if (dragOverCrumbPath === crumbPath) {
      setDragOverCrumbPath(null);
    }
  };

  const handleCrumbDrop = (
    e: React.DragEvent<HTMLElement>,
    crumbPath: string,
  ) => {
    if (!e.dataTransfer.types.includes("application/x-folio-paths")) return;
    e.preventDefault();
    e.stopPropagation();
    setDragOverCrumbPath(null);
    const raw = e.dataTransfer.getData("application/x-folio-paths");
    if (!raw || !props.onDropFilesToFolder) return;
    try {
      const paths = JSON.parse(raw) as string[];
      if (Array.isArray(paths) && paths.length > 0) {
        props.onDropFilesToFolder(paths, crumbPath, e.ctrlKey);
      }
    } catch {
      // ignore invalid drag payload
    }
  };

  const hiddenDotVisible = (props.hiddenItemCount ?? 0) > 0 && !props.showAppHiddenItems;

  const ThemeIcon =
    props.theme === "light" ? Sun : props.theme === "dark" ? Moon : SunMoon;

  const CurrentViewIcon =
    props.viewMode === "square"
      ? LayoutGrid
      : props.viewMode === "justified"
        ? Rows3
        : List;

  const currentViewLabel =
    props.viewMode === "square"
      ? t("topbar.view.square")
      : props.viewMode === "justified"
        ? t("topbar.view.justified")
        : t("topbar.view.list");

  const currentFilterOpt = FILTER_OPTIONS.find((opt) => opt.id === props.typeFilter);
  const currentFilterLabel = currentFilterOpt
    ? t(currentFilterOpt.labelKey)
    : t("topbar.filterAll");

  return (
    <header className={`topbar ${isHome ? "is-home" : ""}`}>
      <div className="nav-buttons">
        <button
          type="button"
          className={`icon-btn`}
          onClick={props.onToggleSidebar}
          title={props.sidebarCollapsed ? t("topbar.sidebarShow") : t("topbar.sidebarHide")}
          aria-label={props.sidebarCollapsed ? t("topbar.sidebarShow") : t("topbar.sidebarHide")}
        >
          {props.sidebarCollapsed ? (
            <PanelLeftOpen size={15} />
          ) : (
            <PanelLeftClose size={15} />
          )}
        </button>

        <div className="topbar-sep" />

        <button
          type="button"
          className="icon-btn"
          onClick={props.onBack}
          disabled={!props.canGoBack}
          title={t("topbar.back")}
          aria-label={t("topbar.back")}
        >
          <ArrowLeft size={15} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={props.onForward}
          disabled={!props.canGoForward}
          title={t("topbar.forward")}
          aria-label={t("topbar.forward")}
        >
          <ArrowRight size={15} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={props.onUp}
          disabled={isHome}
          title={t("topbar.up")}
          aria-label={t("topbar.up")}
        >
          <ArrowUp size={15} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={props.onRefresh}
          title={t("topbar.refresh")}
          aria-label={t("topbar.refresh")}
        >
          <RefreshCw size={14} />
        </button>
        <button
          type="button"
          className={`icon-btn ${isHome ? "active-tint" : ""}`}
          onClick={props.onHome}
          title={t("topbar.home")}
          aria-label={t("topbar.home")}
        >
          <Home size={15} />
        </button>
      </div>

      <div
        className="address-bar"
        ref={addressBarRef}
        onClick={(e) => {
          if (e.target === e.currentTarget) startAddressEdit();
        }}
      >
        {editingAddress ? (
          <input
            ref={addressInputRef}
            className="address-input"
            value={addressDraft}
            onChange={(e) => setAddressDraft(e.target.value)}
            onBlur={() => setEditingAddress(false)}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitAddressEdit();
              if (e.key === "Escape") {
                e.stopPropagation();
                setEditingAddress(false);
              }
            }}
            placeholder={t("topbar.pathPlaceholder")}
            aria-label={t("topbar.pathAria")}
          />
        ) : (
          <>
            <div className="breadcrumbs" ref={breadcrumbsRef} onDoubleClick={startAddressEdit}>
              <span className="crumb-wrap">
                <button
                  type="button"
                  className="crumb-btn home-crumb"
                  onClick={props.onHome}
                  title={t("topbar.home")}
                >
                  <Monitor size={13} />
                  <span>{t("home.title")}</span>
                </button>
              </span>
              {collapsedCrumbs.length > 0 && (
                <span className="crumb-wrap crumb-overflow-wrap">
                  <ChevronRight size={12} className="crumb-sep" />
                  <button
                    type="button"
                    className={`crumb-btn crumb-overflow-btn ${
                      openPopover === "crumbOverflow" ? "active" : ""
                    }`}
                    onClick={() =>
                      setOpenPopover((p) => (p === "crumbOverflow" ? null : "crumbOverflow"))
                    }
                    title={t("topbar.crumbOverflowTitle", {
                      count: collapsedCrumbs.length,
                    })}
                    aria-label={t("topbar.crumbOverflowAria")}
                    aria-haspopup="menu"
                    aria-expanded={openPopover === "crumbOverflow"}
                  >
                    <ChevronsLeft size={13} />
                  </button>
                </span>
              )}
              {visibleCrumbs.map((crumb, idx) => {
                const isLast = idx === visibleCrumbs.length - 1;
                const isDropTarget =
                  Boolean(activeDropKey) && normDropKey(crumb.path) === activeDropKey;
                const crumbHandlers = {
                  "data-folder-drop": crumb.path,
                  onDragOver: (e: React.DragEvent<HTMLElement>) =>
                    handleCrumbDragOver(e, crumb.path),
                  onDragLeave: (e: React.DragEvent<HTMLElement>) =>
                    handleCrumbDragLeave(e, crumb.path),
                  onDrop: (e: React.DragEvent<HTMLElement>) =>
                    handleCrumbDrop(e, crumb.path),
                };
                return (
                  <span
                    key={crumb.path}
                    className={`crumb-wrap ${isLast ? "is-last" : ""}`}
                    data-crumb-path={crumb.path}
                    {...crumbHandlers}
                  >
                    <ChevronRight size={12} className="crumb-sep" />
                    <button
                      type="button"
                      {...crumbHandlers}
                      className={`crumb-btn ${isLast ? "is-last" : ""} ${
                        isDropTarget ? "drop-target" : ""
                      }`}
                      onClick={() => props.onNavigate(crumb.path)}
                      onAuxClick={(e) => {
                        if (e.button === 1) {
                          e.preventDefault();
                          props.onOpenInNewTab(crumb.path);
                        }
                      }}
                      title={t("topbar.crumbTitle", { path: crumb.path })}
                    >
                      {crumb.label}
                    </button>
                  </span>
                );
              })}
              <button
                type="button"
                className="crumb-edit-trigger"
                onClick={startAddressEdit}
                title={t("topbar.pathEditTitle")}
                aria-label={t("topbar.pathEditAria")}
              />
            </div>

            {/* 不可见宽度测量镜像，避免折叠计算引起界面闪烁 */}
            {breadcrumbs.length > 1 && (
              <div className="breadcrumbs-measure" ref={measureRef} aria-hidden="true">
                <span className="crumb-wrap" data-measure-home="1">
                  <span className="crumb-btn home-crumb">
                    <Monitor size={13} />
                    <span>{t("home.title")}</span>
                  </span>
                </span>
                {breadcrumbs.map((crumb, idx) => (
                  <span
                    key={`m_${crumb.path}`}
                    className="crumb-wrap"
                    data-measure-crumb={idx}
                  >
                    <ChevronRight size={12} className="crumb-sep" />
                    <span className="crumb-btn">{crumb.label}</span>
                  </span>
                ))}
              </div>
            )}

            {openPopover === "crumbOverflow" && collapsedCrumbs.length > 0 && (
              <div
                className="fluent-popover crumb-overflow-popover compact"
                role="menu"
                aria-label={t("topbar.crumbOverflowAria")}
              >
                {collapsedCrumbs.map((crumb) => (
                  <button
                    key={`ov_${crumb.path}`}
                    type="button"
                    role="menuitem"
                    className="popover-menu-item crumb-overflow-item"
                    data-folder-drop={crumb.path}
                    title={crumb.path}
                    onClick={() => {
                      setOpenPopover(null);
                      props.onNavigate(crumb.path);
                    }}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        setOpenPopover(null);
                        props.onOpenInNewTab(crumb.path);
                      }
                    }}
                  >
                    <Folder size={13} className="crumb-overflow-icon" />
                    <span className="truncate">{crumb.label}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        {activeDropCrumb && !editingAddress && (
          <div
            className="crumb-drop-pill"
            role="status"
            aria-live="polite"
            style={pillLeftPx === null ? undefined : { left: pillLeftPx }}
          >
            {activeDropAction === "copy" ? (
              <Copy size={12} className="crumb-drop-pill-icon" />
            ) : (
              <CornerRightUp size={12} className="crumb-drop-pill-icon" />
            )}
            {activeDropAction === "copy"
              ? t("topbar.crumbCopyTip", { name: activeDropCrumb.label })
              : t("topbar.crumbMoveTip", { name: activeDropCrumb.label })}
          </div>
        )}
      </div>

      {!isHome && (
        <>
          <div className="filter-pill-anchor" ref={filterMenuRef}>
            <button
              type="button"
              className={`filter-pill-trigger ${
                props.typeFilter !== "all" ? "active" : ""
              } ${openPopover === "typeFilter" ? "open" : ""}`}
              title={t("topbar.filterCapsuleTip")}
              aria-haspopup="menu"
              aria-expanded={openPopover === "typeFilter"}
              onClick={() =>
                setOpenPopover((prev) =>
                  prev === "typeFilter" ? null : "typeFilter",
                )
              }
              onDoubleClick={() => {
                setOpenPopover(null);
                if (props.typeFilter !== "all") props.onTypeFilterChange("all");
              }}
            >
              <ListFilter size={13} className="filter-pill-icon" />
              <span className="filter-pill-label">{currentFilterLabel}</span>
              {props.typeFilter !== "all" &&
                props.activeItemCount !== undefined && (
                  <span className="filter-count">
                    {props.activeItemCount.toLocaleString()}
                  </span>
                )}
              <ChevronDown size={12} className="filter-pill-caret" />
            </button>

            {openPopover === "typeFilter" && (
              <div
                className="fluent-popover type-filter-popover compact"
                role="menu"
                aria-label={t("topbar.typeFilterAria")}
              >
                {FILTER_OPTIONS.map((opt) => {
                  const active = props.typeFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      className={`popover-menu-item ${active ? "active" : ""}`}
                      title={t(opt.tipKey)}
                      onClick={() => {
                        props.onTypeFilterChange(opt.id);
                        setOpenPopover(null);
                      }}
                    >
                      <span>{t(opt.labelKey)}</span>
                      {active &&
                        opt.id !== "all" &&
                        props.activeItemCount !== undefined && (
                          <span className="filter-count">
                            {props.activeItemCount.toLocaleString()}
                          </span>
                        )}
                      {active && <Check size={13} />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="search-box">
            <Search size={13} className="search-icon" />
            <input
              ref={searchInputRef}
              type="search"
              className="search-input"
              placeholder={t("topbar.searchPlaceholder")}
              title={t("topbar.searchTip")}
              value={draftSearch}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onChange={(e) => {
                setDraftSearch(e.target.value);
                if (!isComposingRef.current) props.onSearchChange(e.target.value);
              }}
              onCompositionEnd={(e) => {
                isComposingRef.current = false;
                const val = (e.target as HTMLInputElement).value;
                setDraftSearch(val);
                props.onSearchChange(val);
              }}
              aria-label={t("topbar.searchTip")}
            />
            {draftSearch && (
              <button
                type="button"
                className="search-clear"
                onClick={() => {
                  setDraftSearch("");
                  props.onSearchChange("");
                }}
                aria-label={t("topbar.clearSearch")}
              >
                <X size={12} />
              </button>
            )}
          </div>
        </>
      )}

      <div className="topbar-actions" ref={actionsRef}>
        {!isHome && (
          <>
            <div className="popover-anchor">
          <button
            type="button"
            className={`popover-trigger ${openPopover === "view" ? "active" : ""}`}
            onClick={() =>
              setOpenPopover((p) => (p === "view" ? null : "view"))
            }
            title={t("topbar.viewOptions")}
          >
            <CurrentViewIcon size={14} />
            <span>{currentViewLabel}</span>
            <ChevronDown size={12} />
          </button>

          {openPopover === "view" && (
            <div className="fluent-popover" role="dialog" aria-label={t("topbar.viewOptionsAria")}>
              <details className="popover-fold" open>
                <summary>{t("topbar.section.layout")}</summary>
                <div className="popover-fold-body">
                  <div className={`popover-field ${!canGalleryView ? "is-disabled" : ""}`}>
                    <div className="popover-section-label">{t("topbar.section.fileView")}</div>
                    <div className="popover-segmented">
                      <button
                        type="button"
                        disabled={!canGalleryView}
                        className={props.viewMode === "square" ? "active" : ""}
                        onClick={() => props.onViewModeChange("square")}
                      >
                        <LayoutGrid size={13} />
                        <span>{t("topbar.view.square")}</span>
                      </button>
                      <button
                        type="button"
                        disabled={!canGalleryView}
                        className={props.viewMode === "justified" ? "active" : ""}
                        onClick={() => props.onViewModeChange("justified")}
                      >
                        <Rows3 size={13} />
                        <span>{t("topbar.view.justified")}</span>
                      </button>
                      <button
                        type="button"
                        disabled={!canGalleryView}
                        className={props.viewMode === "list" ? "active" : ""}
                        onClick={() => props.onViewModeChange("list")}
                      >
                        <List size={13} />
                        <span>{t("topbar.view.list")}</span>
                      </button>
                    </div>
                  </div>

                  <div className={`popover-field ${!canFolderView ? "is-disabled" : ""}`}>
                    <div className="popover-section-label">{t("topbar.section.folderLook")}</div>
                    <div className="popover-segmented">
                      <button
                        type="button"
                        disabled={!canFolderView}
                        className={props.folderViewMode === "details" ? "active" : ""}
                        onClick={() => props.onFolderViewModeChange("details")}
                      >
                        {t("topbar.folder.details")}</button>
                      <button
                        type="button"
                        disabled={!canFolderView}
                        className={props.folderViewMode === "cards" ? "active" : ""}
                        onClick={() => props.onFolderViewModeChange("cards")}
                      >
                        {t("topbar.folder.cards")}</button>
                      <button
                        type="button"
                        disabled={!canFolderView}
                        className={props.folderViewMode === "compact" ? "active" : ""}
                        onClick={() => props.onFolderViewModeChange("compact")}
                      >
                        {t("topbar.folder.compact")}</button>
                    </div>
                  </div>

                  <div className={`popover-field ${!canThumbSize ? "is-disabled" : ""}`}>
                    <div className="popover-section-label">
                      {t("topbar.thumbSize", { size: props.thumbSize })}
                    </div>
                    <div className="popover-slider-row">
                      <input
                        type="range"
                        className="zoom-range"
                        disabled={!canThumbSize}
                        min={84}
                        max={560}
                        step={12}
                        value={props.thumbSize}
                        onChange={(e) =>
                          props.onThumbSizeChange(Number(e.target.value))
                        }
                        aria-label={t("topbar.thumbSizeAria")}
                      />
                    </div>
                  </div>

                  <div className="popover-field">
                    <div className="popover-section-label">{t("topbar.section.filterDisplay")}</div>
                    <div className="popover-segmented cols-2">
                      <button
                        type="button"
                        className={
                          props.recursiveGroupMode === "folder" ? "active" : ""
                        }
                        onClick={() => props.onRecursiveGroupModeChange("folder")}
                      >
                        <Rows3 size={13} />
                        <span>{t("topbar.filterGrouped")}</span>
                      </button>
                      <button
                        type="button"
                        className={props.recursiveGroupMode === "flat" ? "active" : ""}
                        onClick={() => props.onRecursiveGroupModeChange("flat")}
                      >
                        <LayoutGrid size={13} />
                        <span>{t("topbar.filterFlat")}</span>
                      </button>
                    </div>
                    <div className="popover-hint">
                      {t("topbar.filterFlatHint")}</div>
                  </div>

                  {isHome && (
                    <div>
                      <div className="popover-section-label">
                        {t("topbar.homeCardSize", {
                          value: props.homeCardScale,
                        })}
                      </div>
                      <div className="popover-slider-row">
                        <input
                          type="range"
                          className="zoom-range"
                          min={60}
                          max={220}
                          step={5}
                          value={props.homeCardScale}
                          onChange={(e) =>
                            props.onUpdateScale({ homeCardScale: Number(e.target.value) })
                          }
                          aria-label={t("topbar.homeCardSizeAria")}
                        />
                      </div>
                    </div>
                  )}

                  <div className={`popover-field ${!canRowHeight ? "is-disabled" : ""}`}>
                    <div className="popover-section-label">
                      {t("topbar.folderRowHeight", {
                        value: props.folderRowHeight,
                      })}
                    </div>
                    <div className="popover-slider-row">
                      <input
                        type="range"
                        className="zoom-range"
                        disabled={!canRowHeight}
                        min={22}
                        max={80}
                        step={2}
                        value={props.folderRowHeight}
                        onChange={(e) =>
                          props.onUpdateScale({ folderRowHeight: Number(e.target.value) })
                        }
                        aria-label={t("topbar.folderRowHeightAria")}
                      />
                    </div>
                  </div>

                  <div className={`popover-field ${!canFolderCards ? "is-disabled" : ""}`}>
                    <div className="popover-section-label">
                      {t("topbar.folderCardWidth", {
                        value: props.folderCardWidth,
                      })}
                    </div>
                    <div className="popover-slider-row">
                      <input
                        type="range"
                        className="zoom-range"
                        disabled={!canFolderCards}
                        min={120}
                        max={640}
                        step={10}
                        value={props.folderCardWidth}
                        onChange={(e) =>
                          props.onUpdateScale({ folderCardWidth: Number(e.target.value) })
                        }
                        aria-label={t("topbar.folderCardWidthAria")}
                      />
                    </div>
                  </div>

                  <div className={`popover-field ${!canFolderCards ? "is-disabled" : ""}`}>
                    <div className="popover-section-label">
                      {t("topbar.folderCardGap", {
                        value: props.folderCardGap,
                      })}
                    </div>
                    <div className="popover-slider-row">
                      <input
                        type="range"
                        className="zoom-range"
                        disabled={!canFolderCards}
                        min={0}
                        max={48}
                        step={2}
                        value={props.folderCardGap}
                        onChange={(e) =>
                          props.onUpdateScale({ folderCardGap: Number(e.target.value) })
                        }
                        aria-label={t("topbar.folderCardGapAria")}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="popover-section-label">
                      {t("topbar.uiScale", { value: props.uiScale })}
                    </div>
                    <div className="popover-slider-row">
                      <input
                        type="range"
                        className="zoom-range"
                        min={70}
                        max={180}
                        step={5}
                        value={props.uiScale}
                        onChange={(e) =>
                          props.onUpdateScale({ uiScale: Number(e.target.value) })
                        }
                        aria-label={t("topbar.uiScaleAria")}
                      />
                    </div>
                  </div>
                </div>
              </details>

              <details className="popover-fold" open>
                <summary>{t("topbar.section.ambient")}</summary>
                <div className="popover-fold-body">
                  {!isHome && (
                    <div>
                      <div className="popover-section-label">{t("settings.appearance.galleryBgLabel")}</div>
                      <div className="mini-segmented full">
                        {(
                          [
                            { id: "none", label: t("settings.appearance.galleryBgNone") },
                            { id: "glow", label: t("settings.appearance.galleryBgGlow") },
                            { id: "blur", label: t("settings.appearance.galleryBgBlur") },
                            { id: "vignette", label: t("settings.appearance.galleryBgVignette") },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            className={props.galleryBgMode === opt.id ? "active" : ""}
                            onClick={() => props.onGalleryBgModeChange(opt.id)}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {!isHome && (
                    <div
                      className={`popover-field ${
                        props.galleryBgMode === "none" ? "is-disabled" : ""
                      }`}
                    >
                      <div className="popover-section-label popover-value-label">
                        <span>{t("topbar.bgIntensity")}</span>
                        <span className="popover-value">{props.galleryBgIntensity}%</span>
                      </div>
                      <div className="glass-slider-wrap compact">
                        <input
                          type="range"
                          className="zoom-range"
                          min={0}
                          max={100}
                          step={1}
                          disabled={props.galleryBgMode === "none"}
                          value={props.galleryBgIntensity}
                          onChange={(e) =>
                            props.onGalleryBgIntensityChange(Number(e.target.value))
                          }
                          aria-label={t("topbar.bgIntensity")}
                        />
                      </div>
                      {props.galleryBgMode === "none" && (
                        <div className="popover-hint">
                          {t("settings.appearance.galleryBgIntensityOff")}</div>
                      )}
                    </div>
                  )}

                  <div>
                    <div className="popover-section-label popover-value-label">
                      <span>{t("settings.appearance.glassLabel")}</span>
                      <span className="popover-value">{props.glassLevel}%</span>
                    </div>
                    <div className="glass-slider-wrap compact">
                      <input
                        type="range"
                        className="zoom-range"
                        min={0}
                        max={100}
                        step={1}
                        value={props.glassLevel}
                        onChange={(e) =>
                          props.onGlassLevelChange(Number(e.target.value))
                        }
                        aria-label={t("settings.appearance.glassLabel")}
                      />
                    </div>
                    <div className="popover-hint">{t("topbar.glassHint")}</div>
                  </div>

                  <div>
                    <label
                      className={`popover-toggle popover-field ${!canShowFilenames ? "is-disabled" : ""}`}
                    >
                      <span>{t("topbar.showFilenames")}</span>
                      <input
                        type="checkbox"
                        disabled={!canShowFilenames}
                        checked={props.showFilenames}
                        onChange={props.onToggleFilenames}
                      />
                    </label>
                    <label className="popover-toggle">
                      <span>{t("topbar.multiSelectOnly")}</span>
                      <input
                        type="checkbox"
                        checked={props.multiSelectMode}
                        onChange={props.onToggleMultiSelect}
                      />
                    </label>
                    <label className="popover-toggle">
                      <span>{t("topbar.showHidden")}</span>
                      <input
                        type="checkbox"
                        checked={props.showHiddenFiles}
                        onChange={props.onToggleHiddenFiles}
                      />
                    </label>
                  </div>
                </div>
              </details>
            </div>
          )}
        </div>

        <div className="popover-anchor">
          <button
            type="button"
            className={`popover-trigger ${openPopover === "sort" ? "active" : ""}`}
            onClick={() =>
              setOpenPopover((p) => (p === "sort" ? null : "sort"))
            }
            title={t("topbar.sortAria")}
          >
            <ArrowDownUp size={14} />
            <span>{t("topbar.sort")}</span>
            <ChevronDown size={12} />
          </button>

          {openPopover === "sort" && (
            <div className="fluent-popover compact sort-popover" role="menu" aria-label={t("topbar.sort")}>
              {SORT_OPTIONS.map((opt) => {
                const active =
                  props.sortField === opt.field && props.sortOrder === opt.order;
                return (
                  <button
                    key={`${opt.field}:${opt.order}`}
                    type="button"
                    className={`popover-menu-item ${active ? "active" : ""}`}
                    onClick={() => {
                      props.onSortChange(opt.field, opt.order);
                      setOpenPopover(null);
                    }}
                  >
                    <span>{t(opt.labelKey)}</span>
                    {active && <Check size={13} />}
                  </button>
                );
              })}
              {props.onFolderSortScopeChange && (
                <div className="sort-scope-footer">
                  <div className="popover-section-label">
                    {t("topbar.sortScopeLabel")}
                  </div>
                  <div className="mini-segmented sort-scope-segmented">
                    <button
                      type="button"
                      className={
                        (props.folderSortScope ?? "global") === "global"
                          ? "active"
                          : ""
                      }
                      onClick={() => props.onFolderSortScopeChange?.("global")}
                    >
                      {t("topbar.sortScopeGlobalShort")}
                    </button>
                    <button
                      type="button"
                      className={
                        props.folderSortScope === "per_folder" ? "active" : ""
                      }
                      onClick={() =>
                        props.onFolderSortScopeChange?.("per_folder")
                      }
                    >
                      {t("topbar.sortScopePerFolderShort")}
                    </button>
                  </div>
                  <div className="popover-hint sort-scope-hint">
                    {props.folderSortScope === "per_folder"
                      ? props.isFolderCustomSort
                        ? t("topbar.sortScopeCustomHint")
                        : t("topbar.sortScopeInheritHint")
                      : t("topbar.sortScopeGlobalHint")}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="popover-anchor">
          <button
            type="button"
            className={`popover-trigger ${openPopover === "filter" ? "active" : ""}`}
            onClick={() =>
              setOpenPopover((p) => (p === "filter" ? null : "filter"))
            }
            title={t("topbar.imageFilter")}
          >
            <SlidersHorizontal size={14} />
            <span>{t("topbar.imageFilter")}</span>
          </button>

          {openPopover === "filter" && (
            <div
              className="fluent-popover filter-popover scroller"
              role="dialog"
              aria-label={t("topbar.imageFilter")}
            >
              <ImageFilterPanel
                filter={props.imageFilter}
                onChange={props.onUpdateImageFilter}
                onReset={props.onResetImageFilter}
                showGalleryToggle
              />
            </div>
          )}
        </div>

            <div className="topbar-sep" />
          </>
        )}

        {openSearch && (
          <button
            type="button"
            className="icon-btn topbar-quick-action"
            onClick={openSearch}
            title={t("topbar.searchGlobal")}
            aria-label={t("topbar.searchGlobal")}
          >
            <Search size={15} />
          </button>
        )}

        {props.onToggleAppHidden && (
          <button
            type="button"
            className={`icon-btn topbar-quick-action ${
              props.showAppHiddenItems ? "active-tint" : ""
            }`}
            onClick={props.onToggleAppHidden}
            title={
              props.showAppHiddenItems
                ? t("topbar.toggleAppHiddenHide")
                : t("topbar.toggleAppHiddenShow")
            }
            aria-pressed={Boolean(props.showAppHiddenItems)}
            aria-label={
              props.showAppHiddenItems
                ? t("topbar.toggleAppHiddenHide")
                : t("topbar.toggleAppHiddenShow")
            }
          >
            {props.showAppHiddenItems ? <Eye size={15} /> : <EyeOff size={15} />}
            {hiddenDotVisible && <span className="icon-btn-dot" />}
          </button>
        )}

        <button
          type="button"
          className="icon-btn"
          onClick={props.onCycleTheme}
          title={
            props.theme === "auto"
              ? t("topbar.themeAuto")
              : props.theme === "light"
                ? t("topbar.themeLight")
                : t("topbar.themeDark")
          }
          aria-label={t("topbar.themeAuto")}
        >
          <ThemeIcon size={15} />
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={props.onOpenSettings}
          title={t("topbar.settings")}
          aria-label={t("topbar.settings")}
        >
          <Settings size={15} />
        </button>
      </div>
    </header>
  );
}
