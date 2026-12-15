import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Clapperboard,
  Database,
  ExternalLink,
  Folder,
  FolderCog,
  FolderOpen,
  HardDrive,
  Info,
  Keyboard,
  LayoutGrid,
  Megaphone,
  Mouse,
  MousePointerClick,
  Palette,
  RefreshCw,
  RotateCw,
  Search,
  SlidersHorizontal,
  Tags,
  X,
} from "lucide-react";
import * as api from "../lib/api";
import { useI18n } from "../lib/i18n";
import { formatBytes } from "../lib/layout";
import {
  searchSettingsItems,
  type SettingsSearchMatch,
} from "../lib/settingsSearch";
import {
  loadViewerMouseBindings,
  VIEWER_INPUT_CHANGED_EVENT,
} from "../lib/viewerInput";
import { resetOnboardingDismissed } from "../state/uiPrefs";
import { DRIVE_TAG_LABELS } from "../types/fs";
import type {
  AdMarker,
  AppDiagnostics,
  AppSettings,
  CacheStorageInfo,
  ConflictMode,
  DriveTag,
  FolderCoverAspect,
  FolderCoverCount,
  FolderCoverQuality,
  FolderViewMode,
  ImageFilterSettings,
  IndexStats,
  LightboxEdgeAction,
  MpvStatus,
  RecursiveGroupMode,
  RootEntry,
  ThemePreference,
  TypeViewPresets,
  ViewMode,
} from "../types/fs";
import { AboutPanel } from "./AboutPanel";
import { ImageFilterPanel } from "./ImageFilterPanel";
import { ViewerKeyboardSettings, ViewerMouseSettings } from "./ViewerInputSettings";
import { AppearanceSettingsTab } from "./settings/AppearanceSettingsTab";
import { CacheSettingsTab } from "./settings/CacheSettingsTab";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onUpdateImageFilter: (patch: Partial<ImageFilterSettings>) => void;
  onResetImageFilter: () => void;
  onUpdateTypePreset: (key: keyof TypeViewPresets, mode: ViewMode) => void;
  folderViewMode: FolderViewMode;
  onChangeFolderViewMode: (mode: FolderViewMode) => void;
  theme: ThemePreference;
  onChangeTheme: (theme: ThemePreference) => void;
  onClearVisited: () => void;
  onResetSettings: () => void;
  onToast: (msg: string, tone?: "info" | "success" | "error") => void;
  adMarkers: AdMarker[];
  onRemoveAdMarker: (pattern: string) => void;
  onRunAdScan: (scope: "current" | "drive") => void;
  adScanning: boolean;
  roots: RootEntry[];
  indexStats: IndexStats | null;
  onAddRoot: () => void;
  onRemoveRoot: (path: string) => void;
  onRebuildIndex: () => void;
  onScanDupFiles: () => void;
  onScanDupFolders: () => void;
  dupScanning: boolean;
  /** 返回当前全部设置的 JSON 备份文本 */
  onExportSettings: () => string;
  /** 导入备份；成功后状态与落盘由 store 负责 */
  onImportSettings: (raw: string) => { ok: true } | { ok: false; error: string };
  /** 打开时定位到指定标签页 */
  initialTab?: SettingsTab;
  /** 重新显示首页上手引导回调 */
  onRestoreOnboarding?: () => void;
  /** 缩略图缓存已清空，调用方据此刷新当前视图 */
  onThumbnailCacheCleared?: () => void;
  /** 清空全部软件内隐藏路径（同时恢复可选的系统隐藏属性） */
  onClearHiddenPaths?: () => void;
  /** 切换文件夹排序作用域（统一 / 独立） */
  onChangeFolderSortScope?: (scope: AppSettings["folderSortScope"]) => void;
  /** 清除全部已记住的文件夹独立排序 */
  onClearFolderSortPrefs?: () => void;
  /** 手动检查 GitHub 更新 */
  checkingUpdate?: boolean;
  onCheckUpdates?: () => void;
}

export type SettingsTab =
  | "appearance"
  | "gallery"
  | "folders"
  | "filters"
  | "types"
  | "ads"
  | "index"
  | "drives"
  | "behavior"
  | "keyboard"
  | "mouse"
  | "cache"
  | "about";

const LIBMPV_DOWNLOAD_URL =
  "https://sourceforge.net/projects/mpv-player-windows/files/libmpv/";

export function SettingsModal(props: SettingsModalProps) {
  const { t, lang } = useI18n();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<SettingsTab>(props.initialTab ?? "appearance");
  const [explorerLeftOverride, setExplorerLeftOverride] = useState(false);
  const [storageInfo, setStorageInfo] = useState<CacheStorageInfo | null>(null);
  const [diagnostics, setDiagnostics] = useState<AppDiagnostics | null>(null);
  const [keywordDraft, setKeywordDraft] = useState("");
  const [adFilter, setAdFilter] = useState("");
  const [mpvStatus, setMpvStatus] = useState<MpvStatus | null>(null);
  const [mpvChecking, setMpvChecking] = useState(false);
  const [coverCacheClearing, setCoverCacheClearing] = useState(false);
  const hiddenPathCount = props.settings.hiddenPaths.length;

  const handleClearCoverCache = async () => {
    if (coverCacheClearing) return;
    setCoverCacheClearing(true);
    try {
      await api.clearThumbnailCache();
      props.onThumbnailCacheCleared?.();
      props.onToast(t("settings.toast.coverCacheCleared"), "success");
    } catch (err) {
      props.onToast(
        t("settings.toast.coverCacheClearFailed", { error: String(err) }),
        "error",
      );
    } finally {
      setCoverCacheClearing(false);
    }
  };

  const handleUnhideAll = () => {
    if (props.onClearHiddenPaths) {
      props.onClearHiddenPaths();
    } else {
      props.onUpdateSettings({ hiddenPaths: [] });
    }
    props.onToast(t("settings.toast.unhideAllDone"), "success");
  };
  const adFilterQuery = adFilter.trim().toLowerCase();
  const visibleAdMarkers =
    adFilterQuery === ""
      ? props.adMarkers
      : props.adMarkers.filter((marker) => marker.pattern.includes(adFilterQuery));

  const refreshMpvStatus = useCallback(async () => {
    setMpvChecking(true);
    try {
      // 先确保后端拿到输入框里的最新路径/调试开关，再检测 DLL
      await api
        .mpvSetConfig(
          (props.settings.mpvDllPath ?? "").trim() || null,
          Boolean(props.settings.mpvDebugLog),
        )
        .catch(() => undefined);
      const status = await api.mpvGetStatus();
      setMpvStatus(status);
    } catch {
      setMpvStatus({ available: false, dll_path: null });
    } finally {
      setMpvChecking(false);
    }
  }, [props.settings.mpvDebugLog, props.settings.mpvDllPath]);

  useEffect(() => {
    if (props.open && props.initialTab) {
      setTab(props.initialTab);
    }
  }, [props.initialTab, props.open]);

  // 「鼠标 → 资源管理器 → 鼠标左键」一旦启用，就会统一覆盖「操作与拖拽」里的单击设置。
  useEffect(() => {
    const sync = () =>
      setExplorerLeftOverride(
        loadViewerMouseBindings("explorer").some(
          (row) => row.control === "left" && row.enabled,
        ),
      );
    sync();
    window.addEventListener(VIEWER_INPUT_CHANGED_EVENT, sync);
    return () => window.removeEventListener(VIEWER_INPUT_CHANGED_EVENT, sync);
  }, [props.open]);

  useEffect(() => {
    if (!props.open || (tab !== "behavior" && tab !== "cache")) return;
    void refreshMpvStatus();
  }, [props.open, refreshMpvStatus, tab]);

  useEffect(() => {
    if (props.open) {
      setKeywordDraft(props.settings.setFolderKeywords.join("、"));
    }
    // 只在打开设置时同步一次，避免输入过程被外部状态覆盖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (props.open && !dialog.open) {
      dialog.showModal();
    } else if (!props.open && dialog.open) {
      dialog.close();
    }
  }, [props.open]);

  const refreshStorageInfo = useCallback(async () => {
    try {
      const [storage, diag] = await Promise.all([
        api.getCacheStorageInfo(),
        api.getAppDiagnostics(),
      ]);
      setStorageInfo(storage);
      setDiagnostics(diag);
    } catch {
      setStorageInfo(null);
      setDiagnostics(null);
    }
  }, []);

  useEffect(() => {
    if (!props.open || tab !== "about") return;
    void refreshStorageInfo();
  }, [props.open, refreshStorageInfo, tab]);

  const handleOpenLogsDir = async () => {
    const path = diagnostics?.logs_dir;
    if (!path) return;
    try {
      await api.openDirectoryInExplorer(path);
    } catch (err) {
      props.onToast(
        t("settings.toast.openLogsFailed", { error: String(err) }),
        "error",
      );
    }
  };

  const handleOpenDirectory = async (path: string | null | undefined, label: string) => {
    if (!path) return;
    try {
      await api.openDirectoryInExplorer(path);
    } catch (err) {
      props.onToast(
        t("settings.toast.openDirFailed", { label, error: String(err) }),
        "error",
      );
    }
  };

  const handleCopyDiagnostics = async () => {
    const lines = [
      `Folio ${diagnostics?.version ?? "unknown"} (${diagnostics?.identifier ?? ""})`,
      `Language: ${props.settings.language} (resolved: ${lang})`,
      `Theme: ${props.theme} | VideoEngine: ${props.settings.videoEngine} | SkipCloud: ${props.settings.skipCloudPlaceholders}`,
      `ExeDir: ${diagnostics?.exe_dir ?? "—"}`,
      `CacheRoot: ${storageInfo?.cache_root ?? diagnostics?.cache_root ?? "—"} (${storageInfo ? formatBytes(storageInfo.total_bytes) : "—"})`,
      `ConfigDir: ${diagnostics?.config_dir ?? "—"} | SettingsMirror: ${diagnostics?.has_settings_mirror ? "yes" : "no"}`,
      `LogsDir: ${diagnostics?.logs_dir ?? "—"} | CrashLog: ${diagnostics?.has_crash_log ? "yes" : "no"}`,
      `libmpv: ${mpvStatus?.available ? mpvStatus.dll_path ?? "available" : "not found"}`,
      `UserAgent: ${navigator.userAgent}`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(lines);
      props.onToast(t("settings.aboutDiagCopied"), "success");
    } catch {
      props.onToast(lines, "info");
    }
  };

  const handleRestoreOnboarding = () => {
    resetOnboardingDismissed();
    props.onRestoreOnboarding?.();
    props.onToast(t("settings.aboutOnboardingRestored"), "success");
  };

  const handlePickMpvDll = async () => {
    try {
      const picked = await api.pickMpvDllDialog();
      if (picked) {
        props.onUpdateSettings({ mpvDllPath: picked });
        props.onToast(t("settings.toast.mpvPicked"), "success");
      }
    } catch (err) {
      props.onToast(
        t("settings.toast.dllPickFailed", { error: String(err) }),
        "error",
      );
    }
  };

  const [settingsQuery, setSettingsQuery] = useState("");
  const [searchActiveIdx, setSearchActiveIdx] = useState(0);
  const [pendingHighlightLabel, setPendingHighlightLabel] = useState<string | null>(null);
  const settingsSearchInputRef = useRef<HTMLInputElement>(null);
  const settingsContentRef = useRef<HTMLDivElement>(null);

  const searchMatches = useMemo(
    () => searchSettingsItems(settingsQuery, t),
    [settingsQuery, t],
  );
  const isSearchingSettings = settingsQuery.trim().length > 0;

  useEffect(() => {
    setSearchActiveIdx(0);
  }, [settingsQuery]);

  useEffect(() => {
    if (!props.open) {
      setSettingsQuery("");
      setPendingHighlightLabel(null);
    }
  }, [props.open]);

  // 选中搜索结果跳转后，把对应设置行滚入视野并轻闪高亮，方便眼睛直接落点
  useEffect(() => {
    if (!pendingHighlightLabel || isSearchingSettings) return;
    const container = settingsContentRef.current;
    if (!container) return;
    let clearTimer: number | null = null;
    const rafId = window.requestAnimationFrame(() => {
      const needle = pendingHighlightLabel.trim().toLowerCase();
      const candidates = container.querySelectorAll<HTMLElement>(
        ".setting-label, .about-diag-title, h3",
      );
      let target: HTMLElement | null = null;
      for (const el of candidates) {
        const text = (el.textContent ?? "").trim().toLowerCase();
        if (text && (text === needle || text.includes(needle))) {
          target =
            el.closest<HTMLElement>(".setting-row, .setting-block, .about-diag") ?? el;
          break;
        }
      }
      if (target) {
        target.scrollIntoView({ block: "center", behavior: "smooth" });
        target.classList.remove("is-search-hit");
        void target.offsetWidth;
        target.classList.add("is-search-hit");
        clearTimer = window.setTimeout(() => {
          target?.classList.remove("is-search-hit");
        }, 1700);
      }
      setPendingHighlightLabel(null);
    });
    return () => {
      window.cancelAnimationFrame(rafId);
      if (clearTimer !== null) window.clearTimeout(clearTimer);
    };
  }, [pendingHighlightLabel, tab, isSearchingSettings]);

  const handleSelectSearchMatch = useCallback((match: SettingsSearchMatch) => {
    setTab(match.entry.tab);
    setSettingsQuery("");
    setPendingHighlightLabel(match.label);
  }, []);

  const handleSelectTab = useCallback((nextTab: SettingsTab) => {
    setTab(nextTab);
    setSettingsQuery("");
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="settings-dialog"
      aria-labelledby="settings-title"
      onCancel={(e) => {
        if (settingsQuery.trim()) {
          e.preventDefault();
          setSettingsQuery("");
        }
      }}
      onClose={props.onClose}
      onPointerDown={(e) => {
        if (e.button === 0 && e.target === e.currentTarget) props.onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          if (settingsQuery.trim()) {
            e.preventDefault();
            setSettingsQuery("");
          }
          return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
          e.preventDefault();
          e.stopPropagation();
          settingsSearchInputRef.current?.focus();
          settingsSearchInputRef.current?.select();
        }
      }}
    >
      {props.open && (
        <div className="settings-shell">
          <div className="settings-header">
            <h2 id="settings-title">{t("settings.title")}</h2>
            <div className="settings-header-right">
              <div className="settings-search-box">
                <Search size={13} className="settings-search-icon" aria-hidden="true" />
                <input
                  ref={settingsSearchInputRef}
                  type="text"
                  className="settings-search-input"
                  value={settingsQuery}
                  onChange={(e) => setSettingsQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (!isSearchingSettings) return;
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setSearchActiveIdx((i) =>
                        searchMatches.length === 0 ? 0 : (i + 1) % searchMatches.length,
                      );
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setSearchActiveIdx((i) =>
                        searchMatches.length === 0
                          ? 0
                          : (i - 1 + searchMatches.length) % searchMatches.length,
                      );
                    } else if (e.key === "Enter" && searchMatches[searchActiveIdx]) {
                      e.preventDefault();
                      handleSelectSearchMatch(searchMatches[searchActiveIdx]);
                    }
                  }}
                  placeholder={t("settings.searchPlaceholder")}
                  aria-label={t("settings.searchAria")}
                />
                {settingsQuery && (
                  <button
                    type="button"
                    className="settings-search-clear"
                    onClick={() => {
                      setSettingsQuery("");
                      settingsSearchInputRef.current?.focus();
                    }}
                    aria-label={t("settings.searchClear")}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={props.onClose}
                aria-label={t("common.close")}
              >
                <X size={16} />
              </button>
            </div>
          </div>

          <div className="settings-body">
            <nav className="settings-nav" aria-label={t("settings.title")}>
              <button
                type="button"
                className={!isSearchingSettings && tab === "appearance" ? "active" : ""}
                onClick={() => handleSelectTab("appearance")}
              >
                <Palette size={15} />
                <span>{t("settings.tab.appearance")}</span>
              </button>
              <button
                type="button"
                className={!isSearchingSettings && tab === "gallery" ? "active" : ""}
                onClick={() => handleSelectTab("gallery")}
              >
                <LayoutGrid size={15} />
                <span>{t("settings.tab.gallery")}</span>
              </button>
              <button
                type="button"
                className={!isSearchingSettings && tab === "folders" ? "active" : ""}
                onClick={() => handleSelectTab("folders")}
              >
                <Folder size={15} />
                <span>{t("settings.tab.folders")}</span>
              </button>
              <button
                type="button"
                className={!isSearchingSettings && tab === "filters" ? "active" : ""}
                onClick={() => handleSelectTab("filters")}
              >
                <SlidersHorizontal size={15} />
                <span>{t("settings.tab.filters")}</span>
              </button>
              <button
                type="button"
                className={!isSearchingSettings && tab === "types" ? "active" : ""}
                onClick={() => handleSelectTab("types")}
              >
                <FolderCog size={15} />
                <span>{t("settings.tab.types")}</span>
              </button>
              <button
                type="button"
                className={!isSearchingSettings && tab === "ads" ? "active" : ""}
                onClick={() => handleSelectTab("ads")}
              >
                <Megaphone size={15} />
                <span>{t("settings.tab.ads")}</span>
              </button>
              <button
                type="button"
                className={!isSearchingSettings && tab === "index" ? "active" : ""}
                onClick={() => handleSelectTab("index")}
              >
                <Tags size={15} />
                <span>{t("settings.tab.index")}</span>
              </button>
              <button
                type="button"
                className={!isSearchingSettings && tab === "drives" ? "active" : ""}
                onClick={() => handleSelectTab("drives")}
              >
                <HardDrive size={15} />
                <span>{t("settings.tab.drives")}</span>
              </button>
              <button
                type="button"
                className={!isSearchingSettings && tab === "behavior" ? "active" : ""}
                onClick={() => handleSelectTab("behavior")}
              >
                <MousePointerClick size={15} />
                <span>{t("settings.tab.behavior")}</span>
              </button>
              <button
                type="button"
                className={!isSearchingSettings && tab === "keyboard" ? "active" : ""}
                onClick={() => handleSelectTab("keyboard")}
              >
                <Keyboard size={15} />
                <span>{t("settings.tab.keyboard")}</span>
              </button>
              <button
                type="button"
                className={!isSearchingSettings && tab === "mouse" ? "active" : ""}
                onClick={() => handleSelectTab("mouse")}
              >
                <Mouse size={15} />
                <span>{t("settings.tab.mouse")}</span>
              </button>
              <button
                type="button"
                className={!isSearchingSettings && tab === "cache" ? "active" : ""}
                onClick={() => handleSelectTab("cache")}
              >
                <Database size={15} />
                <span>{t("settings.tab.cache")}</span>
              </button>
              <button
                type="button"
                className={!isSearchingSettings && tab === "about" ? "active" : ""}
                onClick={() => handleSelectTab("about")}
              >
                <Info size={15} />
                <span>{t("settings.tab.about")}</span>
              </button>
            </nav>

            <div
              ref={settingsContentRef}
              className={`settings-content scroller${
                !isSearchingSettings && tab === "ads" ? " settings-content-fill" : ""
              }`}
            >
              {isSearchingSettings ? (
                <div className="settings-search-results">
                  <div className="settings-search-summary">
                    {t("settings.searchCount", { count: searchMatches.length })}
                  </div>
                  {searchMatches.length === 0 ? (
                    <div className="settings-search-empty">
                      {t("settings.searchEmpty")}
                    </div>
                  ) : (
                    <div className="settings-search-list">
                      {searchMatches.map((match, idx) => (
                        <button
                          key={match.entry.id}
                          type="button"
                          className={`settings-search-item${
                            idx === searchActiveIdx ? " is-active" : ""
                          }`}
                          onMouseEnter={() => setSearchActiveIdx(idx)}
                          onClick={() => handleSelectSearchMatch(match)}
                        >
                          <div className="settings-search-item-main">
                            <div className="settings-search-item-label">{match.label}</div>
                            {match.desc && (
                              <div className="settings-search-item-desc">{match.desc}</div>
                            )}
                          </div>
                          <span className="settings-search-tab-pill">{match.tabLabel}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <>
              {tab === "appearance" && (
                <AppearanceSettingsTab
                  theme={props.theme}
                  onChangeTheme={props.onChangeTheme}
                  settings={props.settings}
                  onUpdateSettings={props.onUpdateSettings}
                  onToast={props.onToast}
                />
              )}

              {tab === "gallery" && (
                <div className="settings-group">
                  <div className="setting-row">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.gallery.gapLabel")}</div>
                      <div className="setting-desc">{t("settings.gallery.gapDesc")}</div>
                    </div>
                    <select
                      className="setting-select"
                      value={props.settings.galleryGap}
                      onChange={(e) =>
                        props.onUpdateSettings({
                          galleryGap: Number(e.target.value) as 2 | 3 | 6 | 10,
                        })
                      }
                    >
                      <option value={2}>{t("settings.gallery.gapTight")}</option>
                      <option value={3}>{t("settings.gallery.gapCompact")}</option>
                      <option value={6}>{t("settings.gallery.gapMedium")}</option>
                      <option value={10}>{t("settings.gallery.gapWide")}</option>
                    </select>
                  </div>

                  <div className="setting-row">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.gallery.radiusLabel")}</div>
                      <div className="setting-desc">{t("settings.gallery.radiusDesc")}</div>
                    </div>
                    <select
                      className="setting-select"
                      value={props.settings.tileRadius}
                      onChange={(e) =>
                        props.onUpdateSettings({
                          tileRadius: Number(e.target.value) as 0 | 4 | 8,
                        })
                      }
                    >
                      <option value={0}>{t("settings.gallery.radiusNone")}</option>
                      <option value={4}>{t("settings.gallery.radiusSmall")}</option>
                      <option value={8}>{t("settings.gallery.radiusSoft")}</option>
                    </select>
                  </div>

                  <div className="setting-row">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.gallery.qualityLabel")}</div>
                      <div className="setting-desc">{t("settings.gallery.qualityDesc")}</div>
                    </div>
                    <select
                      className="setting-select"
                      value={props.settings.thumbQuality}
                      onChange={(e) =>
                        props.onUpdateSettings({
                          thumbQuality: e.target.value as "standard" | "high",
                        })
                      }
                    >
                      <option value="standard">{t("settings.gallery.qualityStandard")}</option>
                      <option value="high">{t("settings.gallery.qualityHigh")}</option>
                    </select>
                  </div>

                  <label className="setting-row clickable">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.gallery.hoverZoomLabel")}</div>
                      <div className="setting-desc">{t("settings.gallery.hoverZoomDesc")}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={props.settings.hoverZoom}
                      onChange={(e) =>
                        props.onUpdateSettings({ hoverZoom: e.target.checked })
                      }
                    />
                  </label>

                  <label className="setting-row clickable">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.gallery.hoverNameLabel")}</div>
                      <div className="setting-desc">{t("settings.gallery.hoverNameDesc")}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={props.settings.hoverCaption}
                      onChange={(e) =>
                        props.onUpdateSettings({ hoverCaption: e.target.checked })
                      }
                    />
                  </label>

                  <div className="setting-row">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.gallery.filterViewLabel")}</div>
                      <div className="setting-desc">
                        {t("settings.gallery.filterViewDesc")}</div>
                    </div>
                    <div className="mini-segmented">
                      {(
                        [
                          { mode: "folder", label: t("settings.gallery.filterViewGrouped") },
                          { mode: "flat", label: t("settings.gallery.filterViewFlat") },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.mode}
                          type="button"
                          className={
                            props.settings.recursiveGroupMode === opt.mode
                              ? "active"
                              : ""
                          }
                          onClick={() =>
                            props.onUpdateSettings({
                              recursiveGroupMode: opt.mode as RecursiveGroupMode,
                            })
                          }
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="setting-row">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.folders.videoCropLabel")}</div>
                      <div className="setting-desc">
                        {t("settings.folders.videoCropDesc")}</div>
                    </div>
                    <div className="mini-segmented">
                      {(
                        [
                          { zoom: 100, label: t("settings.folders.videoCropFull") },
                          { zoom: 122, label: t("settings.folders.videoCropSlight") },
                          { zoom: 140, label: t("settings.folders.videoCropClose") },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.zoom}
                          type="button"
                          className={
                            props.settings.videoSettings.zoom === opt.zoom
                              ? "active"
                              : ""
                          }
                          onClick={() =>
                            props.onUpdateSettings({
                              videoSettings: {
                                ...props.settings.videoSettings,
                                zoom: opt.zoom,
                              },
                            })
                          }
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {tab === "folders" && (
                <div className="settings-group">
                  <div className="setting-section-title">
                    {t("settings.folders.sectionCover")}
                  </div>

                  <div className="setting-row setting-row-stacked">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.folders.coverCountLabel")}</div>
                      <div className="setting-desc">{t("settings.folders.coverCountDesc")}</div>
                    </div>
                    <div className="mini-segmented">
                      {(
                        [
                          { value: 1, label: t("settings.folders.coverCountOne") },
                          { value: 2, label: t("settings.folders.coverCountTwo") },
                          { value: 4, label: t("settings.folders.coverCountFour") },
                        ] as Array<{ value: FolderCoverCount; label: string }>
                      ).map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={props.settings.folderCoverCount === opt.value ? "active" : ""}
                          onClick={() => props.onUpdateSettings({ folderCoverCount: opt.value })}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="setting-row setting-row-stacked">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.folders.coverQualityLabel")}</div>
                      <div className="setting-desc">{t("settings.folders.coverQualityDesc")}</div>
                    </div>
                    <div className="mini-segmented">
                      {(
                        [
                          { value: "auto", label: t("settings.folders.coverQuality.auto") },
                          { value: "fast", label: t("settings.folders.coverQuality.fast") },
                          { value: "standard", label: t("settings.folders.coverQuality.standard") },
                          { value: "high", label: t("settings.folders.coverQuality.high") },
                          { value: "ultra", label: t("settings.folders.coverQuality.ultra") },
                        ] as Array<{ value: FolderCoverQuality; label: string }>
                      ).map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={props.settings.folderCoverQuality === opt.value ? "active" : ""}
                          onClick={() => props.onUpdateSettings({ folderCoverQuality: opt.value })}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    <div className="setting-cover-quality-bar">
                      <span className="setting-hint-inline">
                        {t(
                          props.settings.folderCoverCount === 1
                            ? "settings.folders.coverQualityHint1"
                            : props.settings.folderCoverCount === 2
                              ? "settings.folders.coverQualityHint2"
                              : "settings.folders.coverQualityHint4",
                        )}
                      </span>
                      <button
                        type="button"
                        className="btn-ghost tiny"
                        disabled={coverCacheClearing}
                        onClick={() => void handleClearCoverCache()}
                      >
                        <RotateCw size={13} className={coverCacheClearing ? "spin-icon" : ""} />
                        <span>
                          {coverCacheClearing
                            ? t("settings.folders.coverQualityRebuilding")
                            : t("settings.folders.coverQualityRebuild")}
                        </span>
                      </button>
                    </div>
                  </div>

                  <label className="setting-row clickable">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.folders.refreshOnEnterLabel")}</div>
                      <div className="setting-desc">{t("settings.folders.refreshOnEnterDesc")}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={props.settings.refreshFolderCoversOnEnter}
                      onChange={(e) =>
                        props.onUpdateSettings({ refreshFolderCoversOnEnter: e.target.checked })
                      }
                    />
                  </label>

                  <div className="setting-row setting-row-stacked">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.folders.coverAspectLabel")}</div>
                      <div className="setting-desc">{t("settings.folders.coverAspectDesc")}</div>
                    </div>
                    <div className="mini-segmented">
                      {(
                        [
                          { value: "wide", label: t("settings.folders.coverAspectWide") },
                          { value: "standard", label: t("settings.folders.coverAspectStandard") },
                          { value: "square", label: t("settings.folders.coverAspectSquare") },
                          { value: "tall", label: t("settings.folders.coverAspectTall") },
                        ] as Array<{ value: FolderCoverAspect; label: string }>
                      ).map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={props.settings.folderCoverAspect === opt.value ? "active" : ""}
                          onClick={() => props.onUpdateSettings({ folderCoverAspect: opt.value })}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="setting-row">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.folders.cardWidthLabel")}</div>
                      <div className="setting-desc">{t("settings.folders.cardWidthDesc")}</div>
                    </div>
                    <div className="setting-slider-wrap">
                      <input
                        type="range"
                        className="zoom-range"
                        min={120}
                        max={640}
                        step={10}
                        value={props.settings.folderCardWidth}
                        onChange={(e) =>
                          props.onUpdateSettings({
                            folderCardWidth: Number(e.target.value),
                          })
                        }
                        aria-label={t("settings.folders.cardWidthLabel")}
                      />
                      <span className="setting-slider-val">
                        {props.settings.folderCardWidth}px
                      </span>
                    </div>
                  </div>

                  <div className="setting-row">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.folders.cardGapLabel")}</div>
                      <div className="setting-desc">{t("settings.folders.cardGapDesc")}</div>
                    </div>
                    <div className="setting-slider-wrap">
                      <input
                        type="range"
                        className="zoom-range"
                        min={0}
                        max={48}
                        step={2}
                        value={props.settings.folderCardGap}
                        onChange={(e) =>
                          props.onUpdateSettings({
                            folderCardGap: Number(e.target.value),
                          })
                        }
                        aria-label={t("settings.folders.cardGapLabel")}
                      />
                      <span className="setting-slider-val">
                        {props.settings.folderCardGap}px
                      </span>
                    </div>
                  </div>

                  <div className="setting-row">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.folders.cardRadiusLabel")}</div>
                      <div className="setting-desc">{t("settings.folders.cardRadiusDesc")}</div>
                    </div>
                    <div className="setting-slider-wrap">
                      <input
                        type="range"
                        className="zoom-range"
                        min={0}
                        max={24}
                        step={2}
                        value={props.settings.folderCardRadius}
                        onChange={(e) =>
                          props.onUpdateSettings({
                            folderCardRadius: Number(e.target.value),
                          })
                        }
                        aria-label={t("settings.folders.cardRadiusLabel")}
                      />
                      <span className="setting-slider-val">
                        {props.settings.folderCardRadius}px
                      </span>
                    </div>
                  </div>

                  <div className="setting-row">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.folders.coverGapLabel")}</div>
                      <div className="setting-desc">{t("settings.folders.coverGapDesc")}</div>
                    </div>
                    <div className="setting-slider-wrap">
                      <input
                        type="range"
                        className="zoom-range"
                        min={0}
                        max={8}
                        step={1}
                        value={props.settings.folderCoverGap}
                        onChange={(e) =>
                          props.onUpdateSettings({
                            folderCoverGap: Number(e.target.value),
                          })
                        }
                        aria-label={t("settings.folders.coverGapLabel")}
                      />
                      <span className="setting-slider-val">
                        {props.settings.folderCoverGap}px
                      </span>
                    </div>
                  </div>

                  <label className="setting-row clickable">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.folders.showDateLabel")}</div>
                      <div className="setting-desc">{t("settings.folders.showDateDesc")}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={props.settings.folderShowDate}
                      onChange={(e) =>
                        props.onUpdateSettings({ folderShowDate: e.target.checked })
                      }
                    />
                  </label>

                  <label className="setting-row clickable">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.folders.showSizeLabel")}</div>
                      <div className="setting-desc">{t("settings.folders.showSizeDesc")}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={props.settings.folderShowSize}
                      onChange={(e) =>
                        props.onUpdateSettings({ folderShowSize: e.target.checked })
                      }
                    />
                  </label>

                  <label className="setting-row clickable">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.folders.hoverZoomLabel")}</div>
                      <div className="setting-desc">{t("settings.folders.hoverZoomDesc")}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={props.settings.folderHoverZoom}
                      onChange={(e) =>
                        props.onUpdateSettings({ folderHoverZoom: e.target.checked })
                      }
                    />
                  </label>

                  <div className="setting-section-title">
                    {t("settings.folders.sectionListHome")}
                  </div>

                  <div className="setting-row">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.folders.homeCardLabel")}</div>
                      <div className="setting-desc">{t("settings.folders.homeCardDesc")}</div>
                    </div>
                    <div className="setting-slider-wrap">
                      <input
                        type="range"
                        className="zoom-range"
                        min={60}
                        max={220}
                        step={5}
                        value={props.settings.homeCardScale}
                        onChange={(e) =>
                          props.onUpdateSettings({
                            homeCardScale: Number(e.target.value),
                          })
                        }
                        aria-label={t("settings.folders.homeCardLabel")}
                      />
                      <span className="setting-slider-val">
                        {props.settings.homeCardScale}%
                      </span>
                    </div>
                  </div>

                  <div className="setting-row">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.folders.rowHeightLabel")}</div>
                      <div className="setting-desc">{t("settings.folders.rowHeightDesc")}</div>
                    </div>
                    <div className="setting-slider-wrap">
                      <input
                        type="range"
                        className="zoom-range"
                        min={22}
                        max={80}
                        step={2}
                        value={props.settings.folderRowHeight}
                        onChange={(e) =>
                          props.onUpdateSettings({
                            folderRowHeight: Number(e.target.value),
                          })
                        }
                        aria-label={t("settings.folders.rowHeightLabel")}
                      />
                      <span className="setting-slider-val">
                        {props.settings.folderRowHeight}px
                      </span>
                    </div>
                  </div>

                  <div className="setting-row">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.folders.sortScopeLabel")}</div>
                      <div className="setting-desc">
                        {t("settings.folders.sortScopeDesc")}
                        {props.settings.folderSortScope === "per_folder" &&
                          Object.keys(props.settings.folderSortPrefs).length > 0 && (
                            <>
                              {" · "}
                              {t("settings.folders.sortPrefsCount", {
                                count: Object.keys(props.settings.folderSortPrefs).length,
                              })}
                            </>
                          )}
                      </div>
                    </div>
                    <div className="setting-row-actions">
                      <div className="mini-segmented">
                        <button
                          type="button"
                          className={
                            props.settings.folderSortScope === "global" ? "active" : ""
                          }
                          onClick={() => {
                            if (props.onChangeFolderSortScope) {
                              props.onChangeFolderSortScope("global");
                            } else {
                              props.onUpdateSettings({ folderSortScope: "global" });
                            }
                          }}
                        >
                          {t("settings.folders.sortScopeGlobal")}
                        </button>
                        <button
                          type="button"
                          className={
                            props.settings.folderSortScope === "per_folder"
                              ? "active"
                              : ""
                          }
                          onClick={() => {
                            if (props.onChangeFolderSortScope) {
                              props.onChangeFolderSortScope("per_folder");
                            } else {
                              props.onUpdateSettings({ folderSortScope: "per_folder" });
                            }
                          }}
                        >
                          {t("settings.folders.sortScopePerFolder")}
                        </button>
                      </div>
                      {props.settings.folderSortScope === "per_folder" &&
                        Object.keys(props.settings.folderSortPrefs).length > 0 && (
                          <button
                            type="button"
                            className="btn-ghost tiny"
                            onClick={() => {
                              if (props.onClearFolderSortPrefs) {
                                props.onClearFolderSortPrefs();
                              } else {
                                props.onUpdateSettings({ folderSortPrefs: {} });
                              }
                              props.onToast(
                                t("settings.folders.sortPrefsResetDone"),
                                "info",
                              );
                            }}
                          >
                            {t("settings.folders.sortPrefsReset")}
                          </button>
                        )}
                    </div>
                  </div>

                  <div className="setting-section-title">
                    {t("settings.folders.sectionOther")}
                  </div>

                  <div className="setting-row">
                    <div className="setting-info">
                      <div className="setting-label">
                        {t("settings.folders.videoThumbLabel")}
                      </div>
                      <div className="setting-desc">
                        {t("settings.folders.videoThumbDesc")}
                      </div>
                    </div>
                    <select
                      className="setting-select"
                      value={props.settings.videoThumbTimeSec}
                      onChange={(e) =>
                        props.onUpdateSettings({
                          videoThumbTimeSec: Number(e.target.value),
                        })
                      }
                    >
                      <option value={-1}>
                        {t("settings.folders.videoThumbAuto")}
                      </option>
                      {[0, 1, 3, 5, 10, 30].map((sec) => (
                        <option key={sec} value={sec}>
                          {t("settings.folders.videoThumbSec", { count: sec })}
                        </option>
                      ))}
                      {[1, 5].map((min) => (
                        <option key={`m${min}`} value={min * 60}>
                          {t("settings.folders.videoThumbMin", { count: min })}
                        </option>
                      ))}
                    </select>
                  </div>

                  <label className="setting-row clickable">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.folders.showHiddenLabel")}</div>
                      <div className="setting-desc">{t("settings.folders.showHiddenDesc")}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={props.settings.showHiddenFiles}
                      onChange={(e) =>
                        props.onUpdateSettings({ showHiddenFiles: e.target.checked })
                      }
                    />
                  </label>

                  <label className="setting-row clickable">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.folders.hideApplySystemLabel")}</div>
                      <div className="setting-desc">{t("settings.folders.hideApplySystemDesc")}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={props.settings.hideApplySystemAttr}
                      onChange={(e) =>
                        props.onUpdateSettings({ hideApplySystemAttr: e.target.checked })
                      }
                    />
                  </label>

                  <div className="setting-row">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.folders.hiddenListLabel")}</div>
                      <div className="setting-desc">
                        {t("settings.folders.hiddenListCount", { count: hiddenPathCount })}
                      </div>
                    </div>
                    {hiddenPathCount > 0 && (
                      <button
                        type="button"
                        className="btn-ghost tiny"
                        onClick={handleUnhideAll}
                      >
                        {t("settings.folders.unhideAll")}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {tab === "filters" && (
                <div className="settings-group">
                  <div className="setting-hint">
                    {t("settings.filters.intro")}</div>
                  <ImageFilterPanel
                    filter={props.settings.imageFilter}
                    onChange={props.onUpdateImageFilter}
                    onReset={props.onResetImageFilter}
                    showGalleryToggle
                  />
                </div>
              )}

              {tab === "types" && (
                <div className="settings-group">
                  <div className="setting-hint">
                    {t("settings.types.intro")}</div>

                  <div className="setting-row">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.types.folderViewLabel")}</div>
                      <div className="setting-desc">{t("settings.types.folderViewDesc")}</div>
                    </div>
                    <select
                      className="setting-select"
                      value={props.folderViewMode}
                      onChange={(e) =>
                        props.onChangeFolderViewMode(e.target.value as FolderViewMode)
                      }
                    >
                      <option value="details">{t("settings.types.folderViewDetail")}</option>
                      <option value="cards">{t("settings.types.folderViewCover")}</option>
                      <option value="compact">{t("settings.types.folderViewCompact")}</option>
                    </select>
                  </div>

                  {(
                    [
                      ["all", t("settings.types.label.all"), t("settings.types.desc.all")],
                      ["image", t("settings.types.label.image"), t("settings.types.desc.image")],
                      ["video", t("settings.types.label.video"), t("settings.types.desc.video")],
                      ["document", t("settings.types.label.document"), t("settings.types.desc.document")],
                      ["archive", t("settings.types.label.archive"), t("settings.types.desc.archive")],
                    ] as Array<[keyof TypeViewPresets, string, string]>
                  ).map(([key, label, desc]) => (
                    <div key={key} className="setting-row">
                      <div className="setting-info">
                        <div className="setting-label">{label}</div>
                        <div className="setting-desc">{desc}</div>
                      </div>
                      <select
                        className="setting-select"
                        value={props.settings.typeViewPresets[key]}
                        onChange={(e) =>
                          props.onUpdateTypePreset(key, e.target.value as ViewMode)
                        }
                      >
                        <option value="square">{t("settings.types.layoutGrid")}</option>
                        <option value="justified">{t("settings.types.layoutJustified")}</option>
                        <option value="list">{t("settings.types.layoutDetails")}</option>
                      </select>
                    </div>
                  ))}
                </div>
              )}

              {tab === "ads" && (
                <div className="settings-group settings-group-fill">
                  <div className="setting-note ads-intro-note">
                    <Megaphone size={16} />
                    <span>
                      {t("settings.ads.intro")}</span>
                  </div>

                  <label className="setting-row clickable ads-toggle-card">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.ads.autoCleanLabel")}</div>
                      <div className="setting-desc">
                        {t("settings.ads.autoCleanDesc")}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={props.settings.autoCleanAds}
                      onChange={(e) =>
                        props.onUpdateSettings({ autoCleanAds: e.target.checked })
                      }
                    />
                  </label>

                  <div className={`setting-block ads-marker-card${props.adMarkers.length > 0 ? " has-items" : ""}`}>
                    <div className="setting-block-head ads-marker-head">
                      <span className="setting-label">
                        {t("settings.ads.markedNames", {
                          count: props.adMarkers.length,
                        })}
                      </span>
                      {props.adMarkers.length > 6 && (
                        <label className="ads-marker-filter">
                          <Search size={13} />
                          <input
                            type="text"
                            value={adFilter}
                            onChange={(e) => setAdFilter(e.target.value)}
                            placeholder={t("settings.ads.filterPlaceholder")}
                            aria-label={t("settings.ads.filterAria")}
                            spellCheck={false}
                          />
                        </label>
                      )}
                    </div>
                    {props.adMarkers.length === 0 ? (
                      <div className="ads-marker-empty">
                        <Megaphone size={26} />
                        <span>{t("settings.ads.empty")}</span>
                      </div>
                    ) : visibleAdMarkers.length === 0 ? (
                      <div className="ads-marker-empty ads-marker-empty-compact">
                        <span>{t("settings.ads.filterEmpty")}</span>
                      </div>
                    ) : (
                      <div className="ad-marker-list settings-list">
                        {visibleAdMarkers.map((marker) => (
                          <div key={marker.pattern} className="ad-marker-row">
                            <span className="ad-marker-name truncate" title={marker.pattern}>
                              {marker.pattern}
                            </span>
                            <span className="ad-marker-tag">
                              {marker.contains ? t("settings.ads.markerContains") : t("settings.ads.markerExact")}
                            </span>
                            <button
                              type="button"
                              className="btn-ghost btn-mini ads-marker-remove"
                              aria-label={t("common.remove")}
                              title={t("common.remove")}
                              onClick={() => {
                                props.onRemoveAdMarker(marker.pattern);
                                props.onToast(t("settings.toast.adMarkerRemoved"), "info");
                              }}
                            >
                              <X size={13} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="setting-row ads-scan-card">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.ads.scanLabel")}</div>
                      <div className="setting-desc">
                        {t("settings.ads.scanDesc")}</div>
                    </div>
                    <div className="setting-actions">
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={props.adScanning}
                        onClick={() => props.onRunAdScan("current")}
                      >
                        {props.adScanning ? t("settings.common.scanning") : t("settings.ads.scanCurrent")}
                      </button>
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={props.adScanning}
                        onClick={() => props.onRunAdScan("drive")}
                      >
                        {t("settings.ads.fullScan")}</button>
                    </div>
                  </div>
                </div>
              )}

              {tab === "index" && (
                <div className="settings-group">
                  <div className="setting-note">
                    <Tags size={16} />
                    <span>
                      {t("settings.index.introBefore")}
                      <code> .folio/meta.json</code>
                      {t("settings.index.introAfter")}
                    </span>
                  </div>

                  <div className="setting-block">
                    <div className="setting-block-head">
                      <span className="setting-label">
                        {t("settings.index.roots", { count: props.roots.length })}
                      </span>
                    </div>
                    {props.roots.length === 0 ? (
                      <div className="setting-empty">{t("settings.index.empty")}</div>
                    ) : (
                      <div className="ad-marker-list settings-list">
                        {props.roots.map((root) => (
                          <div key={root.path} className="ad-marker-row">
                            <span className="ad-marker-name truncate" title={root.path}>
                              {root.path}
                            </span>
                            <button
                              type="button"
                              className="btn-ghost btn-mini"
                              onClick={() => props.onRemoveRoot(root.path)}
                            >
                              {t("common.remove")}</button>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="setting-actions" style={{ marginTop: 8 }}>
                      <button type="button" className="btn-ghost" onClick={props.onAddRoot}>
                        {t("settings.index.addRoot")}</button>
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={props.indexStats?.scanning}
                        onClick={props.onRebuildIndex}
                      >
                        {props.indexStats?.scanning ? t("settings.index.indexing") : t("settings.index.rebuild")}
                      </button>
                    </div>
                    <div className="setting-desc" style={{ marginTop: 6 }}>
                      {props.indexStats
                        ? `${t("settings.index.indexedCount", {
                            count: props.indexStats.entries.toLocaleString(),
                          })}${
                            props.indexStats.truncated
                              ? t("settings.index.truncated")
                              : ""
                          }`
                        : t("settings.index.notIndexed")}
                    </div>
                  </div>

                  <div className="setting-block">
                    <div className="setting-block-head">
                      <span className="setting-label">{t("settings.index.keywordsLabel")}</span>
                    </div>
                    <textarea
                      className="setting-textarea"
                      rows={3}
                      value={keywordDraft}
                      onChange={(e) => setKeywordDraft(e.target.value)}
                      onBlur={() =>
                        props.onUpdateSettings({
                          setFolderKeywords: keywordDraft
                            .split(/[、,，\s]+/)
                            .map((word) => word.trim())
                            .filter(Boolean),
                        })
                      }
                      placeholder={t("settings.index.keywordsPlaceholder")}
                    />
                    <div className="setting-desc">
                      {t("settings.index.keywordsDesc")}</div>
                  </div>

                  <div className="setting-row">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.index.dupLabel")}</div>
                      <div className="setting-desc">
                        {t("settings.index.dupDesc")}</div>
                    </div>
                    <div className="setting-actions">
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={props.dupScanning}
                        onClick={props.onScanDupFiles}
                      >
                        {props.dupScanning ? t("settings.common.scanning") : t("settings.index.dupFiles")}
                      </button>
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={props.dupScanning}
                        onClick={props.onScanDupFolders}
                      >
                        {props.dupScanning ? t("settings.common.scanning") : t("settings.index.dupSets")}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {tab === "drives" && (
                <div className="settings-group">
                  <div className="setting-note">
                    <HardDrive size={16} />
                    <span>
                      {t("settings.drives.intro")}</span>
                  </div>
                  {(Object.keys(DRIVE_TAG_LABELS) as DriveTag[]).map((tag) => {
                    const rule = props.settings.driveTagRules[tag];
                    const assigned = Object.entries(props.settings.driveTags)
                      .filter(([, value]) => value === tag)
                      .map(([key]) => key)
                      .join("、");
                    return (
                      <div className="setting-row" key={tag}>
                        <div className="setting-info">
                          <div className="setting-label">
                            {t(DRIVE_TAG_LABELS[tag])}
                          </div>
                          <div className="setting-desc">{assigned || t("settings.drives.unassigned")}</div>
                        </div>
                        <div className="setting-actions">
                          <select
                            className="setting-select"
                            value={rule.viewMode}
                            onChange={(e) =>
                              props.onUpdateSettings({
                                driveTagRules: {
                                  ...props.settings.driveTagRules,
                                  [tag]: {
                                    ...rule,
                                    viewMode: e.target.value as ViewMode,
                                  },
                                },
                              })
                            }
                          >
                            <option value="square">{t("settings.drives.viewGrid")}</option>
                            <option value="justified">{t("settings.drives.viewJustified")}</option>
                            <option value="list">{t("settings.types.layoutDetails")}</option>
                          </select>
                          <label className="drive-tag-check">
                            <input
                              type="checkbox"
                              checked={rule.computeFolderSizes}
                              onChange={(e) =>
                                props.onUpdateSettings({
                                  driveTagRules: {
                                    ...props.settings.driveTagRules,
                                    [tag]: {
                                      ...rule,
                                      computeFolderSizes: e.target.checked,
                                    },
                                  },
                                })
                              }
                            />
                            <span>{t("settings.drives.calcSize")}</span>
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {tab === "behavior" && (
                <div className="settings-group">
                  <label className="setting-row clickable">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.behavior.openImageSingleLabel")}</div>
                      <div className="setting-desc">{t("settings.behavior.openImageSingleDesc")}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={props.settings.singleClickOpensLightbox}
                      onChange={(e) =>
                        props.onUpdateSettings({
                          singleClickOpensLightbox: e.target.checked,
                        })
                      }
                    />
                  </label>

                  <div className="setting-row">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.behavior.openFolderModeLabel")}</div>
                      <div className="setting-desc">
                        {t("settings.behavior.openFolderModeDesc")}</div>
                    </div>
                    <div className="mini-segmented">
                      <button
                        type="button"
                        className={!props.settings.singleClickOpensFolder ? "active" : ""}
                        onClick={() =>
                          props.onUpdateSettings({ singleClickOpensFolder: false })
                        }
                      >
                        {t("settings.behavior.openFolderDouble")}</button>
                      <button
                        type="button"
                        className={props.settings.singleClickOpensFolder ? "active" : ""}
                        onClick={() =>
                          props.onUpdateSettings({ singleClickOpensFolder: true })
                        }
                      >
                        {t("settings.behavior.openFolderSingle")}</button>
                    </div>
                  </div>

                  {explorerLeftOverride && (
                    <div className="setting-row">
                      <div className="setting-info">
                        <div className="setting-desc">
                          {t("settings.behavior.leftClickOverridden")}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn-ghost tiny"
                        onClick={() => setTab("mouse")}
                      >
                        {t("settings.behavior.goToMouseSettings")}
                      </button>
                    </div>
                  )}

                  <label className="setting-row clickable">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.behavior.confirmDeleteLabel")}</div>
                      <div className="setting-desc">{t("settings.behavior.confirmDeleteDesc")}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={props.settings.confirmFolderDelete}
                      onChange={(e) =>
                        props.onUpdateSettings({
                          confirmFolderDelete: e.target.checked,
                        })
                      }
                    />
                  </label>

                  <div className="setting-row">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.behavior.dragOutLabel")}</div>
                      <div className="setting-desc">{t("settings.behavior.dragOutDesc")}</div>
                    </div>
                    <select
                      className="setting-select"
                      value={props.settings.externalDragMode}
                      onChange={(e) =>
                        props.onUpdateSettings({
                          externalDragMode: e.target.value as "copy" | "move",
                        })
                      }
                    >
                      <option value="copy">{t("settings.behavior.dragOutCopy")}</option>
                      <option value="move">{t("settings.behavior.dragOutMove")}</option>
                    </select>
                  </div>

                  <div className="setting-row">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.behavior.edgeActionLabel")}</div>
                      <div className="setting-desc">
                        {t("settings.behavior.edgeActionDesc")}</div>
                    </div>
                    <select
                      className="setting-select"
                      value={props.settings.lightboxEdgeAction ?? "next_folder"}
                      onChange={(e) =>
                        props.onUpdateSettings({
                          lightboxEdgeAction: e.target.value as LightboxEdgeAction,
                        })
                      }
                    >
                      <option value="none">{t("settings.behavior.edgeNone")}</option>
                      <option value="ask">{t("settings.behavior.edgeAsk")}</option>
                      <option value="loop">{t("settings.behavior.edgeLoop")}</option>
                      <option value="next_folder">{t("settings.behavior.edgeNextFolder")}</option>
                    </select>
                  </div>

                  <div className="setting-row">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.behavior.zoomAnchorLabel")}</div>
                      <div className="setting-desc">
                        {t("settings.behavior.zoomAnchorDesc")}</div>
                    </div>
                    <select
                      className="setting-select"
                      value={props.settings.lightboxZoomAnchor}
                      onChange={(e) =>
                        props.onUpdateSettings({
                          lightboxZoomAnchor: e.target.value as "cursor" | "center",
                        })
                      }
                    >
                      <option value="cursor">{t("settings.behavior.zoomAnchorCursor")}</option>
                      <option value="center">{t("settings.behavior.zoomAnchorCenter")}</option>
                    </select>
                  </div>

                  <div className="setting-row">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.behavior.conflictLabel")}</div>
                      <div className="setting-desc">{t("settings.behavior.conflictDesc")}</div>
                    </div>
                    <select
                      className="setting-select"
                      value={props.settings.defaultConflictMode}
                      onChange={(e) =>
                        props.onUpdateSettings({
                          defaultConflictMode: e.target.value as ConflictMode,
                        })
                      }
                    >
                      <option value="rename">{t("settings.behavior.conflictRename")}</option>
                      <option value="skip">{t("settings.behavior.conflictSkip")}</option>
                      <option value="overwrite">{t("settings.behavior.conflictOverwrite")}</option>
                    </select>
                  </div>

                  <div className="setting-row">
                    <div className="setting-info">
                      <div className="setting-label">{t("settings.behavior.recursiveLimitLabel")}</div>
                      <div className="setting-desc">{t("settings.behavior.recursiveLimitDesc")}</div>
                    </div>
                    <select
                      className="setting-select"
                      value={props.settings.recursiveMaxResults}
                      onChange={(e) =>
                        props.onUpdateSettings({
                          recursiveMaxResults: Number(e.target.value) as 5000 | 20000 | 50000,
                        })
                      }
                    >
                      <option value={5000}>{t("settings.behavior.limit5k")}</option>
                      <option value={20000}>{t("settings.behavior.limit20k")}</option>
                      <option value={50000}>{t("settings.behavior.limit50k")}</option>
                    </select>
                  </div>

                  <label className="setting-row clickable">
                    <div className="setting-info">
                      <div className="setting-label">
                        {t("settings.cloudPlaceholderLabel")}
                      </div>
                      <div className="setting-desc">
                        {t("settings.cloudPlaceholderDesc")}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(props.settings.skipCloudPlaceholders)}
                      onChange={(e) =>
                        props.onUpdateSettings({
                          skipCloudPlaceholders: e.target.checked,
                        })
                      }
                    />
                  </label>

                  <div className="setting-block mpv-config-block">
                    <div className="setting-block-head">
                      <span className="setting-label">
                        <Clapperboard size={14} /> {t("settings.mpv.section")}</span>
                    </div>
                    <div className="setting-row">
                      <div className="setting-info">
                        <div className="setting-label">{t("settings.mpv.strategyLabel")}</div>
                        <div className="setting-desc">
                          {t("settings.mpv.strategyDesc")}</div>
                      </div>
                      <div className="mini-segmented">
                        {(
                          [
                            { value: "smart", label: t("settings.mpv.smart") },
                            { value: "mpv", label: t("settings.mpv.prefer") },
                            { value: "webview", label: t("settings.mpv.webview") },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            className={
                              props.settings.videoEngine === opt.value ? "active" : ""
                            }
                            onClick={() =>
                              props.onUpdateSettings({ videoEngine: opt.value })
                            }
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="setting-row">
                      <div className="setting-info">
                        <div className="setting-label">{t("settings.mpv.statusLabel")}</div>
                        <div className="setting-desc">
                          {props.settings.videoEngine === "webview"
                            ? t("settings.mpv.statusWebview")
                            : mpvStatus
                              ? mpvStatus.available
                                ? `${props.settings.videoEngine === "smart" ? t("settings.mpv.statusSmart") : t("settings.mpv.statusPrefer")}${mpvStatus.dll_path ? ` · ${mpvStatus.dll_path}` : ""}`
                                : t("settings.mpv.statusMissing")
                              : mpvChecking
                                ? t("settings.mpv.statusChecking")
                                : t("settings.mpv.statusUnknown")}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={mpvChecking}
                        onClick={() => void refreshMpvStatus()}
                      >
                        <RefreshCw size={14} className={mpvChecking ? "spin-icon" : ""} />
                        <span>{mpvChecking ? t("settings.mpv.detectChecking") : t("settings.mpv.detect")}</span>
                      </button>
                    </div>

                    <div className="setting-block">
                      <div className="setting-label">{t("settings.mpv.dllLabel")}</div>
                      <div className="setting-path-row">
                        <input
                          type="text"
                          className="setting-input"
                          value={props.settings.mpvDllPath ?? ""}
                          placeholder={t("settings.mpv.dllPlaceholder")}
                          onChange={(e) =>
                            props.onUpdateSettings({ mpvDllPath: e.target.value })
                          }
                          aria-label={t("settings.mpv.dllAria")}
                          spellCheck={false}
                        />
                        <button
                          type="button"
                          className="btn-ghost"
                          onClick={() => void handlePickMpvDll()}
                        >
                          {t("common.browse")}</button>
                        <button
                          type="button"
                          className="btn-ghost"
                          disabled={!props.settings.mpvDllPath}
                          onClick={() => {
                            props.onUpdateSettings({ mpvDllPath: "" });
                            props.onToast(t("settings.toast.dllPathCleared"), "info");
                          }}
                        >
                          {t("common.clear")}</button>
                      </div>
                      <div className="setting-desc">
                        {t("settings.mpv.dllDesc")}</div>
                    </div>

                    {mpvStatus && !mpvStatus.available && (
                      <div className="mpv-guide-card">
                        <div className="mpv-guide-title">
                          {t("settings.mpvGuideTitle")}
                        </div>
                        <p className="mpv-guide-step">{t("settings.mpvGuideStep1")}</p>
                        <p className="mpv-guide-step">{t("settings.mpvGuideStep2")}</p>
                        {mpvStatus.exe_dir && (
                          <code className="cache-path-value" title={mpvStatus.exe_dir}>
                            {mpvStatus.exe_dir}
                          </code>
                        )}
                        <div className="setting-actions">
                          {mpvStatus.exe_dir && (
                            <button
                              type="button"
                              className="btn-ghost tiny"
                              onClick={() =>
                                void handleOpenDirectory(mpvStatus.exe_dir, t("settings.mpv.exeDir"))
                              }
                            >
                              <FolderOpen size={13} />
                              <span>{t("common.openExeDir")}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn-ghost tiny"
                            onClick={() =>
                              void api
                                .openWithDefaultApp(LIBMPV_DOWNLOAD_URL)
                                .catch((err) => props.onToast(String(err), "error"))
                            }
                          >
                            <ExternalLink size={13} />
                            <span>{t("settings.mpvDownloadGuide")}</span>
                          </button>
                        </div>
                      </div>
                    )}

                    <label className="setting-row clickable">
                      <div className="setting-info">
                        <div className="setting-label">{t("settings.mpv.debugLabel")}</div>
                        <div className="setting-desc">
                          {t("settings.mpv.debugDesc")}</div>
                      </div>
                      <input
                        type="checkbox"
                        checked={props.settings.mpvDebugLog}
                        onChange={(e) =>
                          props.onUpdateSettings({ mpvDebugLog: e.target.checked })
                        }
                      />
                    </label>
                  </div>
                </div>
              )}

              {tab === "keyboard" && <ViewerKeyboardSettings />}

              {tab === "mouse" && <ViewerMouseSettings />}

              {tab === "cache" && (
                <CacheSettingsTab
                  settings={props.settings}
                  onUpdateSettings={props.onUpdateSettings}
                  onClearVisited={props.onClearVisited}
                  onResetSettings={props.onResetSettings}
                  onExportSettings={props.onExportSettings}
                  onImportSettings={props.onImportSettings}
                  onToast={props.onToast}
                />
              )}

              {tab === "about" && (
                <AboutPanel
                  diagnostics={diagnostics}
                  indexStats={props.indexStats}
                  rootCount={props.roots.length}
                  onOpenLogsDir={() => void handleOpenLogsDir()}
                  onOpenDirectory={(path, label) => void handleOpenDirectory(path, label)}
                  onCopyDiagnostics={() => void handleCopyDiagnostics()}
                  onRestoreOnboarding={handleRestoreOnboarding}
                  checkingUpdate={props.checkingUpdate}
                  onCheckUpdates={props.onCheckUpdates}
                />
              )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </dialog>
  );
}
