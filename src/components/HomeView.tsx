import { useEffect, useMemo, useRef, useState } from "react";
import {
  Clock,
  Cloud,
  Database,
  Disc,
  Download,
  FileText,
  Folder,
  HardDrive,
  Image,
  Keyboard,
  Layers,
  LayoutGrid,
  Monitor,
  Pin,
  Search,
  Sparkles,
  Star,
  Usb,
  User,
  X,
} from "lucide-react";
import { getThumbUrl } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { formatBytes, getBaseName } from "../lib/layout";
import {
  DRIVE_TAG_LABELS,
  resolveFolderCoverThumbParams,
  type DriveTag,
  type FolderCoverCount,
  type FolderCoverQuality,
  type FolderStat,
  type QuickLocation,
} from "../types/fs";
import {
  UI_PREF_KEYS,
  loadHomeGroupByTag,
  loadOnboardingDismissed,
  saveHomeGroupByTag,
  saveOnboardingDismissed,
} from "../state/uiPrefs";

interface HomeViewProps {
  quickLocations: QuickLocation[];
  pinnedFolders: string[];
  recentFolders: string[];
  folderStats?: Record<string, FolderStat>;
  /** 最近访问卡片每张显示的封面张数（1 / 2 / 4），与目录里的文件夹卡片设置一致 */
  folderCoverCount?: FolderCoverCount;
  /** 文件夹封面缩略图清晰度档位 */
  folderCoverQuality?: FolderCoverQuality;
  /** 悬停封面卡片时是否轻微放大（与目录文件夹设置同步） */
  folderHoverZoom?: boolean;
  /** 是否在封面卡片底部展示体积与条目数（与目录文件夹设置同步） */
  folderShowSize?: boolean;
  /** 主页空闲时为最近访问的文件夹预热封面；不传则只显示已有的统计 */
  onRequestFolderCovers?: (paths: string[]) => void;
  homeCardScale?: number;
  singleClickOpensFolder?: boolean;
  onHomeCardScaleChange?: (scale: number) => void;
  externalDropTargetPath?: string | null;
  driveTags?: Record<string, DriveTag>;
  onboardingRevision?: number;
  onOpenCacheSettings?: () => void;
  onOpenShortcuts?: () => void;
  onOpenSearch?: () => void;
  onOpenLocation: (path: string) => void;
  onOpenInNewTab: (path: string) => void;
  onContextMenuFolder: (e: React.MouseEvent, path: string) => void;
}

export const ONBOARDING_DISMISSED_KEY = UI_PREF_KEYS.onboardingDismissed;

export function HomeView(props: HomeViewProps) {
  const { t } = useI18n();
  const singleClickOpen = Boolean(props.singleClickOpensFolder);
  const openActionHint = singleClickOpen
    ? t("home.openHint.single")
    : t("home.openHint.double");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const drives = props.quickLocations.filter((l) => l.kind === "drive");
  const userDirs = props.quickLocations.filter((l) => l.kind === "user");

  const handleCardClick = (e: React.MouseEvent, path: string) => {
    e.stopPropagation();
    if (singleClickOpen) {
      props.onOpenLocation(path);
    } else {
      setSelectedPath(path);
    }
  };

  const handleCardDoubleClick = (e: React.MouseEvent, path: string) => {
    e.stopPropagation();
    if (!singleClickOpen) {
      props.onOpenLocation(path);
    }
  };

  const handleCardKeyDown = (e: React.KeyboardEvent, path: string) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      props.onOpenLocation(path);
    }
  };

  const [onboardingHidden, setOnboardingHidden] = useState<boolean>(() =>
    loadOnboardingDismissed(),
  );

  useEffect(() => {
    if (!props.onboardingRevision) return;
    setOnboardingHidden(loadOnboardingDismissed());
  }, [props.onboardingRevision]);

  // 主页没有「当前目录」，封面统计不会自动计算：挂载后空闲时
  // 为最近访问的文件夹批量预热封面，已删除的路径保留占位图标。
  // 每次最近访问列表变化只请求一轮，避免对不可用的路径反复重试。
  const recentFoldersRef = useRef(props.recentFolders);
  recentFoldersRef.current = props.recentFolders;
  const requestFolderCovers = props.onRequestFolderCovers;
  useEffect(() => {
    if (!requestFolderCovers || props.recentFolders.length === 0) return;
    let cancelled = false;
    const run = () => {
      if (!cancelled) requestFolderCovers(recentFoldersRef.current);
    };
    const idle =
      typeof window.requestIdleCallback === "function"
        ? window.requestIdleCallback(run, { timeout: 1500 })
        : window.setTimeout(run, 60);
    return () => {
      cancelled = true;
      if (typeof idle === "number") window.clearTimeout(idle);
      else window.cancelIdleCallback(idle);
    };
  }, [props.recentFolders, requestFolderCovers]);

  const dismissOnboarding = () => {
    setOnboardingHidden(true);
    saveOnboardingDismissed(true);
  };

  const hasAnyTag = useMemo(
    () =>
      drives.some((loc) => {
        const key = (loc.badge ?? loc.path.slice(0, 2)).toUpperCase();
        return Boolean(props.driveTags?.[key]) || loc.is_remote || loc.drive_type === "network";
      }),
    [drives, props.driveTags],
  );

  const [groupByTag, setGroupByTag] = useState<boolean>(() =>
    loadHomeGroupByTag(),
  );

  const toggleGroupByTag = () => {
    setGroupByTag((prev) => {
      const next = !prev;
      saveHomeGroupByTag(next);
      return next;
    });
  };

  const localCapacity = useMemo(() => {
    const PB_CAP_LIMIT = 100 * 1024 ** 4;
    let total = 0;
    let free = 0;
    for (const loc of drives) {
      if (loc.is_remote || loc.drive_type === "network") continue;
      const t = loc.total_bytes ?? 0;
      const f = loc.free_bytes ?? 0;
      if (t > 0 && t < PB_CAP_LIMIT) {
        total += t;
        free += Math.max(0, Math.min(t, f));
      }
    }
    return { total, free };
  }, [drives]);

  const driveGroups = useMemo(() => {
    if (!groupByTag || !hasAnyTag) {
      return [{ id: "all", label: "", items: drives }];
    }
    const media: QuickLocation[] = [];
    const workspace: QuickLocation[] = [];
    const cloud: QuickLocation[] = [];
    const other: QuickLocation[] = [];

    for (const loc of drives) {
      const key = (loc.badge ?? loc.path.slice(0, 2)).toUpperCase();
      const tag = props.driveTags?.[key];
      if (tag === "media") {
        media.push(loc);
      } else if (tag === "system" || tag === "apps" || tag === "documents") {
        workspace.push(loc);
      } else if (tag === "cloud" || loc.is_remote || loc.drive_type === "network") {
        cloud.push(loc);
      } else {
        other.push(loc);
      }
    }

    return [
      { id: "media", label: t("home.groupMedia"), items: media },
      { id: "workspace", label: t("home.groupWorkspace"), items: workspace },
      { id: "cloud", label: t("home.groupCloud"), items: cloud },
      { id: "other", label: t("home.groupOther"), items: other },
    ].filter((g) => g.items.length > 0);
  }, [drives, groupByTag, hasAnyTag, props.driveTags, t]);

  const renderDriveIcon = (loc: QuickLocation, isCloud: boolean) => {
    if (isCloud || loc.is_remote || loc.drive_type === "network") {
      return <Cloud size={22} className="home-drive-icon remote" />;
    }
    if (loc.drive_type === "removable") {
      return <Usb size={22} className="home-drive-icon removable" />;
    }
    if (loc.drive_type === "optical") {
      return <Disc size={22} className="home-drive-icon" />;
    }
    return <HardDrive size={22} className="home-drive-icon" />;
  };

  const renderQuickBadge = (name: string) => {
    if (name === "下载") {
      return (
        <span className="home-quick-icon-badge tone-blue">
          <Download size={15} />
        </span>
      );
    }
    if (name === "图片") {
      return (
        <span className="home-quick-icon-badge tone-rose">
          <Image size={15} />
        </span>
      );
    }
    if (name === "桌面") {
      return (
        <span className="home-quick-icon-badge tone-indigo">
          <Monitor size={15} />
        </span>
      );
    }
    if (name === "文档") {
      return (
        <span className="home-quick-icon-badge tone-emerald">
          <FileText size={15} />
        </span>
      );
    }
    if (name === "用户目录") {
      return (
        <span className="home-quick-icon-badge tone-amber">
          <User size={15} />
        </span>
      );
    }
    return (
      <span className="home-quick-icon-badge tone-indigo">
        <Star size={15} />
      </span>
    );
  };

  const renderDriveCard = (loc: QuickLocation) => {
    const total = loc.total_bytes ?? 0;
    const free = loc.free_bytes ?? 0;
    const hasCap = total > 0;
    const used = hasCap ? Math.max(0, total - free) : 0;
    const ratio = hasCap ? Math.min(100, Math.round((used / total) * 100)) : 0;
    const barTone = ratio >= 90 ? "danger" : ratio >= 80 ? "warn" : "";
    const isSystem = loc.badge?.toUpperCase() === "C:";
    const isDrop = props.externalDropTargetPath === loc.path;
    const driveKey = (loc.badge ?? loc.path.slice(0, 2)).toUpperCase();
    const driveTag = props.driveTags?.[driveKey];
    const iconTone =
      driveTag ?? (loc.is_remote || loc.drive_type === "network" ? "cloud" : "default");

    return (
      <button
        key={loc.path}
        type="button"
        data-folder-drop={loc.path}
        className={`home-drive-card ${selectedPath === loc.path ? "selected" : ""} ${isDrop ? "drop-target" : ""}`}
        onClick={(e) => handleCardClick(e, loc.path)}
        onDoubleClick={(e) => handleCardDoubleClick(e, loc.path)}
        onKeyDown={(e) => handleCardKeyDown(e, loc.path)}
        onAuxClick={(e) => {
          if (e.button === 1) {
            e.preventDefault();
            props.onOpenInNewTab(loc.path);
          }
        }}
        onContextMenu={(e) => {
          setSelectedPath(loc.path);
          props.onContextMenuFolder(e, loc.path);
        }}
        title={t("home.title.folder", {
          name: loc.name,
          path: loc.path,
          hint: openActionHint,
        })}
      >
        <div className={`home-drive-icon-wrap tone-${iconTone}`}>
          {renderDriveIcon(loc, driveTag === "cloud")}
          {isSystem && <span className="home-win-dot" title={t("home.systemDrive")} />}
        </div>

        <div className="home-drive-info">
          <div className="home-drive-title-row">
            <span className="home-drive-name truncate">
              {loc.name} ({loc.badge ?? loc.path})
            </span>
            {loc.is_remote && !driveTag && (
              <span className="home-remote-tag">{t("home.cloudBadge")}</span>
            )}
            {driveTag && (
              <span className={`home-drive-tag tag-${driveTag}`}>
                {t(DRIVE_TAG_LABELS[driveTag])}
              </span>
            )}
          </div>

          {hasCap ? (
            <>
              <div className="home-drive-bar-track">
                <div
                  className={`home-drive-bar-fill ${barTone}`}
                  style={{ width: `${ratio}%` }}
                />
              </div>
              <div className="home-drive-cap-row">
                <span className="home-drive-cap">
                  {t("home.freeOfTotal", {
                    free: formatBytes(free),
                    total: formatBytes(total),
                  })}
                </span>
                <span className="home-drive-pct">{ratio}%</span>
              </div>
            </>
          ) : (
            <div className="home-drive-cap">{t("home.clickToBrowse")}</div>
          )}
        </div>
      </button>
    );
  };

  const mainRef = useRef<HTMLElement>(null);
  const scaleRef = useRef(props.homeCardScale ?? 100);
  scaleRef.current = props.homeCardScale ?? 100;
  const onScaleChangeRef = useRef(props.onHomeCardScaleChange);
  onScaleChangeRef.current = props.onHomeCardScaleChange;

  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey && onScaleChangeRef.current) {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 5 : -5;
        onScaleChangeRef.current(
          Math.max(60, Math.min(220, scaleRef.current + delta)),
        );
      }
    };
    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => el.removeEventListener("wheel", handleWheel);
  }, []);

  return (
    <main
      ref={mainRef}
      className="home-view scroller"
      onClick={() => {
        if (selectedPath !== null) setSelectedPath(null);
      }}
    >
      <div className="home-container">
        <div className="home-hero">
          <div className="home-hero-text">
            <h1 className="home-hero-title">{t("home.title")}</h1>
            <p className="home-hero-sub">
              {t("home.drivesCount", { count: drives.length })}
              {localCapacity.total > 0 && (
                <>
                  {" · "}
                  {t("home.localCapacity", {
                    free: formatBytes(localCapacity.free),
                    total: formatBytes(localCapacity.total),
                  })}
                </>
              )}
            </p>
          </div>
          {hasAnyTag && (
            <button
              type="button"
              className={`home-group-toggle ${groupByTag ? "active" : ""}`}
              onClick={toggleGroupByTag}
              title={
                groupByTag
                  ? t("home.groupByTagOn")
                  : t("home.groupByTagOff")
              }
            >
              {groupByTag ? <Layers size={13} /> : <LayoutGrid size={13} />}
              <span>{groupByTag ? t("home.groupByTag") : t("home.flatDisplay")}</span>
            </button>
          )}
        </div>

        {!onboardingHidden && (
          <section className="home-onboarding" aria-label={t("home.onboardingTitle")}>
            <div className="home-onboarding-head">
              <div className="home-onboarding-title-wrap">
                <span className="home-onboarding-badge">
                  <Sparkles size={14} />
                </span>
                <div>
                  <h2 className="home-onboarding-title">{t("home.onboardingTitle")}</h2>
                  <p className="home-onboarding-sub">{t("home.onboardingSubtitle")}</p>
                </div>
              </div>
              <button
                type="button"
                className="home-onboarding-dismiss"
                onClick={dismissOnboarding}
              >
                <X size={13} />
                <span>{t("home.onboardingDismiss")}</span>
              </button>
            </div>
            <div className="home-onboarding-grid">
              <div className="home-onboarding-tip">
                <div className="home-onboarding-tip-title">{t("home.tip1Title")}</div>
                <p className="home-onboarding-tip-desc">{t("home.tip1Desc")}</p>
              </div>
              <div className="home-onboarding-tip">
                <div className="home-onboarding-tip-title">{t("home.tip2Title")}</div>
                <p className="home-onboarding-tip-desc">{t("home.tip2Desc")}</p>
              </div>
              <div className="home-onboarding-tip">
                <div className="home-onboarding-tip-title">{t("home.tip3Title")}</div>
                <p className="home-onboarding-tip-desc">{t("home.tip3Desc")}</p>
              </div>
              <div className="home-onboarding-tip">
                <div className="home-onboarding-tip-title">{t("home.tip4Title")}</div>
                <p className="home-onboarding-tip-desc">{t("home.tip4Desc")}</p>
              </div>
            </div>
            <div className="home-onboarding-actions">
              {props.onOpenCacheSettings && (
                <button
                  type="button"
                  className="btn-ghost tiny"
                  onClick={props.onOpenCacheSettings}
                >
                  <Database size={12} />
                  <span>{t("home.tipActionCache")}</span>
                </button>
              )}
              {props.onOpenSearch && (
                <button
                  type="button"
                  className="btn-ghost tiny"
                  onClick={props.onOpenSearch}
                >
                  <Search size={12} />
                  <span>{t("home.tipActionSearch")}</span>
                </button>
              )}
              {props.onOpenShortcuts && (
                <button
                  type="button"
                  className="btn-ghost tiny"
                  onClick={props.onOpenShortcuts}
                >
                  <Keyboard size={12} />
                  <span>{t("home.tipActionShortcuts")}</span>
                </button>
              )}
            </div>
          </section>
        )}

        <section className="home-section">
          {driveGroups.length === 1 && !driveGroups[0].label ? (
            <div className="home-drive-grid">{drives.map(renderDriveCard)}</div>
          ) : (
            <div className="home-drive-groups">
              {driveGroups.map((group) => (
                <div key={group.id} className="home-drive-group">
                  <div className="home-section-header">
                    <span>{group.label}</span>
                    <span className="home-section-count">{group.items.length}</span>
                  </div>
                  <div className="home-drive-grid">
                    {group.items.map(renderDriveCard)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="home-section">
          <div className="home-section-header">
            <span>{t("home.quickAccess")}</span>
            <span className="home-section-count">
              {props.pinnedFolders.length + userDirs.length}
            </span>
          </div>

          <div className="home-quick-grid">
            {props.pinnedFolders.map((p) => (
              <button
                key={`hpin_${p}`}
                type="button"
                data-folder-drop={p}
                className={`home-quick-card ${selectedPath === p ? "selected" : ""} ${props.externalDropTargetPath === p ? "drop-target" : ""}`}
                onClick={(e) => handleCardClick(e, p)}
                onDoubleClick={(e) => handleCardDoubleClick(e, p)}
                onKeyDown={(e) => handleCardKeyDown(e, p)}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    props.onOpenInNewTab(p);
                  }
                }}
                onContextMenu={(e) => {
                  setSelectedPath(p);
                  props.onContextMenuFolder(e, p);
                }}
                title={t("home.title.path", {
                  path: p,
                  hint: openActionHint,
                })}
              >
                <span className="home-quick-icon-badge tone-indigo">
                  <Pin size={14} />
                </span>
                <div className="home-quick-meta">
                  <div className="home-quick-name truncate">{getBaseName(p)}</div>
                  <div className="home-quick-path truncate">{p}</div>
                </div>
              </button>
            ))}

            {userDirs.map((loc) => (
              <button
                key={`huser_${loc.path}`}
                type="button"
                data-folder-drop={loc.path}
                className={`home-quick-card ${selectedPath === loc.path ? "selected" : ""} ${props.externalDropTargetPath === loc.path ? "drop-target" : ""}`}
                onClick={(e) => handleCardClick(e, loc.path)}
                onDoubleClick={(e) => handleCardDoubleClick(e, loc.path)}
                onKeyDown={(e) => handleCardKeyDown(e, loc.path)}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    props.onOpenInNewTab(loc.path);
                  }
                }}
                onContextMenu={(e) => {
                  setSelectedPath(loc.path);
                  props.onContextMenuFolder(e, loc.path);
                }}
                title={t("home.title.path", {
                  path: loc.path,
                  hint: openActionHint,
                })}
              >
                {renderQuickBadge(loc.name)}
                <div className="home-quick-meta">
                  <div className="home-quick-name truncate">{loc.name}</div>
                  <div className="home-quick-path truncate">{loc.path}</div>
                </div>
              </button>
            ))}
          </div>
        </section>

        {props.recentFolders.length > 0 && (
          <section className="home-section">
            <div className="home-section-header">
              <Clock size={13} />
              <span>{t("home.recent")}</span>
              <span className="home-section-count">{props.recentFolders.length}</span>
            </div>

            <div className="home-recent-grid">
              {props.recentFolders.map((p) => {
                const stat = props.folderStats?.[p];
                const maxCovers = props.folderCoverCount ?? 4;
                const previews = (stat?.preview_images ?? []).slice(0, maxCovers);
                return (
                  <button
                    key={`hrec_${p}`}
                    type="button"
                    className={`home-recent-card ${selectedPath === p ? "selected" : ""} ${previews.length > 0 ? "has-cover" : "no-cover"} ${props.folderHoverZoom === false ? "no-hover-zoom" : ""}`}
                    onClick={(e) => handleCardClick(e, p)}
                    onDoubleClick={(e) => handleCardDoubleClick(e, p)}
                    onKeyDown={(e) => handleCardKeyDown(e, p)}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        props.onOpenInNewTab(p);
                      }
                    }}
                    onContextMenu={(e) => {
                      setSelectedPath(p);
                      props.onContextMenuFolder(e, p);
                    }}
                    title={t("home.title.path", {
                  path: p,
                  hint: openActionHint,
                })}
                  >
                    <div className="home-recent-cover">
                      {previews.length >= 2 ? (
                        <div
                          className={`home-recent-collage count-${Math.min(4, previews.length)}`}
                        >
                          {previews.map((img) => {
                            const tp = resolveFolderCoverThumbParams(
                              props.folderCoverQuality ?? "auto",
                              previews.length,
                              220,
                            );
                            return (
                              <img
                                key={img}
                                src={getThumbUrl(img, tp.size, undefined, tp.highQuality)}
                                alt=""
                                loading="eager"
                                decoding="async"
                              />
                            );
                          })}
                        </div>
                      ) : previews.length === 1 ? (
                        (() => {
                          const tp = resolveFolderCoverThumbParams(
                            props.folderCoverQuality ?? "auto",
                            1,
                            260,
                          );
                          return (
                            <img
                              className="home-recent-single"
                              src={getThumbUrl(
                                previews[0],
                                tp.size,
                                undefined,
                                tp.highQuality,
                              )}
                              alt=""
                              loading="eager"
                              decoding="async"
                            />
                          );
                        })()
                      ) : (
                        <div className="home-recent-placeholder">
                          <Folder size={22} className="icon-folder" />
                        </div>
                      )}
                    </div>
                    <div className="home-recent-meta">
                      <div className="home-recent-name truncate">
                        {getBaseName(p)}
                      </div>
                      {props.folderShowSize !== false && (
                        <div className="home-recent-sub truncate">
                          {stat && !stat.covers_only
                            ? t("home.itemCount", {
                                size: formatBytes(stat.size),
                                count: stat.file_count,
                              })
                            : p}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
