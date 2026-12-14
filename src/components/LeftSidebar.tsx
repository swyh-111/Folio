import { useEffect, useState } from "react";
import {
  ArrowUp,
  Check,
  ChevronRight,
  Clock,
  Cloud,
  Disc,
  Folder,
  FolderOpen,
  HardDrive,
  Pin,
  Search,
  Star,
  Usb,
  X,
} from "lucide-react";
import * as api from "../lib/api";
import { useI18n } from "../lib/i18n";
import { formatBytes, formatDate, getBaseName } from "../lib/layout";
import {
  HOME_PATH,
  type FolderEntry,
  type FolderStat,
  type QuickLocation,
} from "../types/fs";
import {
  loadSidebarSectionPrefs,
  saveSidebarSectionPrefs,
  type SidebarSectionPrefs,
} from "../state/uiPrefs";

interface LeftSidebarProps {
  width: number;
  quickLocations: QuickLocation[];
  pinnedFolders: string[];
  recentFolders: string[];
  leftParentPath: string;
  leftFolders: FolderEntry[];
  activePath: string;
  visitedFolders: Set<string>;
  selectedPaths: Set<string>;
  folderStats?: Record<string, FolderStat>;
  externalDropTargetPath?: string | null;
  ambientThumbUrl?: string | null;
  onNavigateRoot: (path: string) => void;
  onPreviewFolder: (path: string) => void;
  onEnterFolder: (path: string) => void;
  onOpenInNewTab: (path: string) => void;
  onUpLeftParent: () => void;
  onDropFilesToFolder: (paths: string[], targetFolder: string, copy: boolean) => void;
  onContextMenuFolder: (e: React.MouseEvent, folderPath: string) => void;
}

export function LeftSidebar(props: LeftSidebarProps) {
  const { t } = useI18n();
  const [sections, setSections] = useState<SidebarSectionPrefs>(loadSidebarSectionPrefs);
  const [expandedTrees, setExpandedTrees] = useState<Record<string, FolderEntry[]>>({});
  const [dragOverPath, setDragOverPath] = useState<string | null>(null);
  const [folderQuery, setFolderQuery] = useState("");

  useEffect(() => {
    setFolderQuery("");
  }, [props.leftParentPath]);

  const userLocations = props.quickLocations.filter((l) => l.kind === "user");
  const driveLocations = props.quickLocations.filter((l) => l.kind === "drive");
  const atHome = props.leftParentPath === HOME_PATH;

  const toggleSection = (key: keyof SidebarSectionPrefs) => {
    const next = { ...sections, [key]: !sections[key] };
    setSections(next);
    saveSidebarSectionPrefs(next);
  };

  const toggleExpand = async (e: React.MouseEvent, folder: FolderEntry) => {
    e.stopPropagation();
    if (expandedTrees[folder.path]) {
      setExpandedTrees((prev) => {
        const next = { ...prev };
        delete next[folder.path];
        return next;
      });
      return;
    }
    try {
      const subs = await api.listSubfolders(folder.path);
      setExpandedTrees((prev) => ({ ...prev, [folder.path]: subs }));
    } catch {
      setExpandedTrees((prev) => ({ ...prev, [folder.path]: [] }));
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (props.leftFolders.length === 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      let idx = props.leftFolders.findIndex((f) => f.path === props.activePath);
      if (idx === -1 && props.activePath) {
        const lowerActive = props.activePath.toLowerCase();
        idx = props.leftFolders.findIndex((f) => {
          const base = f.path.toLowerCase().replace(/\\+$/, "");
          return lowerActive === base || lowerActive.startsWith(`${base}\\`);
        });
      }
      const nextIdx =
        idx === -1
          ? e.key === "ArrowDown"
            ? 0
            : props.leftFolders.length - 1
          : e.key === "ArrowDown"
            ? Math.min(props.leftFolders.length - 1, idx + 1)
            : Math.max(0, idx - 1);
      const target = props.leftFolders[nextIdx];
      if (target) {
        props.onPreviewFolder(target.path);
        const el = document.querySelector(
          `[data-left-folder="${CSS.escape(target.path)}"]`,
        );
        el?.scrollIntoView({ block: "nearest" });
      }
    } else if (e.key === "Enter" && props.activePath) {
      props.onEnterFolder(props.activePath);
    }
  };

  const handleDragOver = (e: React.DragEvent, targetPath: string) => {
    if (e.dataTransfer.types.includes("application/x-folio-paths")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = e.ctrlKey ? "copy" : "move";
      if (dragOverPath !== targetPath) {
        setDragOverPath(targetPath);
      }
    }
  };

  const handleDrop = (e: React.DragEvent, targetPath: string) => {
    e.preventDefault();
    setDragOverPath(null);
    const raw = e.dataTransfer.getData("application/x-folio-paths");
    if (!raw) return;
    try {
      const paths = JSON.parse(raw) as string[];
      if (Array.isArray(paths) && paths.length > 0) {
        props.onDropFilesToFolder(paths, targetPath, e.ctrlKey);
      }
    } catch {
      // ignore invalid drag payload
    }
  };

  const renderSectionHeader = (
    key: keyof SidebarSectionPrefs,
    label: string,
    count: number,
    icon?: React.ReactNode,
  ) => {
    const collapsed = sections[key];
    return (
      <button
        type="button"
        className="section-header"
        aria-expanded={!collapsed}
        onClick={() => toggleSection(key)}
      >
        <ChevronRight size={13} className={`section-chevron ${collapsed ? "" : "open"}`} />
        {icon}
        <span className="section-label">{label}</span>
        <span className="section-count">{count}</span>
      </button>
    );
  };

  const renderDriveIcon = (loc: QuickLocation) => {
    const tone =
      loc.is_remote || loc.drive_type === "network"
        ? "remote"
        : loc.drive_type === "removable"
          ? "removable"
          : "local";
    const cls = `drive-icon drive-icon-${tone} shrink-0`;
    if (tone === "remote") return <Cloud size={14} className={cls} />;
    switch (loc.drive_type) {
      case "removable":
        return <Usb size={14} className={cls} />;
      case "optical":
        return <Disc size={14} className={cls} />;
      default:
        return <HardDrive size={14} className={cls} />;
    }
  };

  const renderFolderNode = (folder: FolderEntry, depth = 0) => {
    const isActive = folder.path === props.activePath;
    const isVisited = props.visitedFolders.has(folder.path);
    const isExpanded = Boolean(expandedTrees[folder.path]);
    const isDropTarget =
      dragOverPath === folder.path ||
      props.externalDropTargetPath === folder.path;
    const stat = props.folderStats?.[folder.path];
    const sizeText =
      stat && !stat.covers_only
        ? t("sidebar.sizeLine", {
            size: `${stat.approximate ? "≥ " : ""}${formatBytes(stat.size)}`,
            count: stat.file_count,
          })
        : "";
    const createdText = folder.created_ms
      ? t("sidebar.createdLine", { date: formatDate(folder.created_ms) })
      : "";

    return (
      <div key={folder.path}>
        <div
          data-left-folder={folder.path}
          className={`folder-row ${isActive ? "active" : ""} ${isDropTarget ? "drop-target" : ""}`}
          style={{ paddingLeft: `${8 + depth * 14}px` }}
          onClick={() => props.onPreviewFolder(folder.path)}
          onDoubleClick={() => props.onEnterFolder(folder.path)}
          onAuxClick={(e) => {
            if (e.button === 1) {
              e.preventDefault();
              props.onOpenInNewTab(folder.path);
            }
          }}
          onContextMenu={(e) => props.onContextMenuFolder(e, folder.path)}
          onDragOver={(e) => handleDragOver(e, folder.path)}
          onDragLeave={() => {
            if (dragOverPath === folder.path) setDragOverPath(null);
          }}
          onDrop={(e) => handleDrop(e, folder.path)}
          title={t("sidebar.folderTitle", {
            path: folder.path,
            size: sizeText,
            created: createdText,
          })}
        >
          <button
            type="button"
            className={`chevron-btn ${folder.has_children ? "" : "invisible"}`}
            onClick={(e) => toggleExpand(e, folder)}
            tabIndex={-1}
            aria-label={isExpanded ? t("sidebar.collapse") : t("sidebar.expand")}
          >
            {isExpanded ? (
              <ChevronRight size={13} className="chevron-open" />
            ) : (
              <ChevronRight size={13} />
            )}
          </button>
          {isActive ? (
            <FolderOpen size={15} className="icon-folder shrink-0" />
          ) : (
            <Folder size={15} className="icon-folder shrink-0" />
          )}
          <span className="folder-name">{folder.name}</span>
          {isVisited && !isActive && (
            <Check
              size={12}
              className="visited-badge"
              aria-label={t("sidebar.visited")}
            />
          )}
        </div>
        {isExpanded &&
          expandedTrees[folder.path]?.map((child) =>
            renderFolderNode(child, depth + 1),
          )}
      </div>
    );
  };

  return (
    <aside
      className={`left-sidebar ${props.ambientThumbUrl ? "has-ambient" : ""}`}
      style={{ width: `${props.width}px` }}
      tabIndex={0}
      onKeyDown={handleKeyDown}
    >
      {props.ambientThumbUrl && (
        <div className="sidebar-ambient" aria-hidden="true">
          <img src={props.ambientThumbUrl} alt="" decoding="async" />
        </div>
      )}
      <div className="sidebar-top-scroll scroller">
        <div className="sidebar-section">
          {renderSectionHeader(
            "quick",
            t("sidebar.quickAccess"),
            props.pinnedFolders.length + userLocations.length,
          )}

          {!sections.quick && (
            <div className="quick-grid">
              {props.pinnedFolders.map((p) => (
                <button
                  key={`pin_${p}`}
                  type="button"
                  data-left-folder={p}
                  className={`quick-item ${props.leftParentPath === p ? "active" : ""} ${dragOverPath === p || props.externalDropTargetPath === p ? "drop-target" : ""}`}
                  onClick={() => props.onNavigateRoot(p)}
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      props.onOpenInNewTab(p);
                    }
                  }}
                  onContextMenu={(e) => props.onContextMenuFolder(e, p)}
                  onDragOver={(e) => handleDragOver(e, p)}
                  onDragLeave={() => {
                    if (dragOverPath === p) setDragOverPath(null);
                  }}
                  onDrop={(e) => handleDrop(e, p)}
                  title={t("sidebar.openNewTab", { path: p })}
                >
                  <Pin size={13} className="icon-pin shrink-0" />
                  <span className="truncate">{getBaseName(p)}</span>
                </button>
              ))}

              {userLocations.map((loc) => (
                <button
                  key={loc.path}
                  type="button"
                  data-left-folder={loc.path}
                  className={`quick-item ${props.leftParentPath === loc.path ? "active" : ""} ${dragOverPath === loc.path || props.externalDropTargetPath === loc.path ? "drop-target" : ""}`}
                  onClick={() => props.onNavigateRoot(loc.path)}
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      props.onOpenInNewTab(loc.path);
                    }
                  }}
                  onDragOver={(e) => handleDragOver(e, loc.path)}
                  onDragLeave={() => {
                    if (dragOverPath === loc.path) setDragOverPath(null);
                  }}
                  onDrop={(e) => handleDrop(e, loc.path)}
                  title={t("sidebar.openNewTab", { path: loc.path })}
                >
                  <Star size={13} className="icon-star shrink-0" />
                  <span className="truncate quick-label">{loc.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="sidebar-section">
          {renderSectionHeader("drives", t("home.title"), driveLocations.length)}

          {!sections.drives && (
            <div className="quick-list">
              {driveLocations.map((loc) => {
                const total = loc.total_bytes ?? 0;
                const free = loc.free_bytes ?? 0;
                const hasCap = total > 0;
                const used = hasCap ? Math.max(0, total - free) : 0;
                const ratio = hasCap ? Math.min(100, Math.round((used / total) * 100)) : 0;
                const barTone = ratio >= 90 ? "danger" : ratio >= 80 ? "warn" : "";
                const letter = /^[a-z]:/i.exec(loc.path)?.[0];
                const letterText = letter ? letter.toUpperCase() : (loc.badge ?? "");

                return (
                  <button
                    key={loc.path}
                    type="button"
                    data-left-folder={loc.path}
                    className={`drive-item ${props.leftParentPath === loc.path ? "active" : ""} ${dragOverPath === loc.path || props.externalDropTargetPath === loc.path ? "drop-target" : ""}`}
                    onClick={() => props.onNavigateRoot(loc.path)}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        props.onOpenInNewTab(loc.path);
                      }
                    }}
                    onDragOver={(e) => handleDragOver(e, loc.path)}
                    onDragLeave={() => {
                      if (dragOverPath === loc.path) setDragOverPath(null);
                    }}
                    onDrop={(e) => handleDrop(e, loc.path)}
                    title={
                      hasCap
                        ? t("sidebar.driveTitle", {
                            name: loc.name,
                            path: loc.path,
                            free: formatBytes(free),
                            total: formatBytes(total),
                          })
                        : `${loc.name} (${loc.path})`
                    }
                  >
                    <div className="drive-item-top">
                      {renderDriveIcon(loc)}
                      <span className="drive-name truncate">{loc.name}</span>
                      {letterText && <span className="drive-letter">{letterText}</span>}
                    </div>
                    {hasCap && (
                      <div className="drive-bar-wrap">
                        <div className="drive-bar-track">
                          <div
                            className={`drive-bar-fill ${barTone}`}
                            style={{ width: `${ratio}%` }}
                          />
                        </div>
                        <span className="drive-cap-text">{formatBytes(free)}</span>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="sidebar-folders-header">
        <div className="sidebar-parent-title" title={props.leftParentPath}>
          {atHome ? (
            <HardDrive size={13} className="sidebar-parent-icon shrink-0" />
          ) : (
            <FolderOpen size={13} className="sidebar-parent-icon shrink-0" />
          )}
          <span className="truncate">
            {atHome
              ? t("home.title")
              : getBaseName(props.leftParentPath) || t("settings.tab.folders")}
          </span>
          <span className="count-pill">{props.leftFolders.length}</span>
        </div>
        <button
          type="button"
          className="icon-btn small"
          disabled={atHome}
          onClick={props.onUpLeftParent}
          title={t("sidebar.upParent")}
          aria-label={t("sidebar.upParent")}
        >
          <ArrowUp size={14} />
        </button>
      </div>

      {props.leftFolders.length > 6 && (
        <div className="sidebar-filter-box">
          <Search size={12} className="muted-text shrink-0" />
          <input
            type="text"
            className="sidebar-filter-input"
            placeholder={t("sidebar.filterPlaceholder")}
            value={folderQuery}
            onChange={(e) => setFolderQuery(e.target.value)}
            aria-label={t("sidebar.filterPlaceholder")}
          />
          {folderQuery && (
            <button
              type="button"
              className="search-clear"
              onClick={() => setFolderQuery("")}
              aria-label={t("sidebar.clear")}
            >
              <X size={11} />
            </button>
          )}
        </div>
      )}

      <div className="folder-tree scroller">
        {atHome ? (
          <div className="empty-sidebar-hint">{t("sidebar.emptyHint")}</div>
        ) : props.leftFolders.length === 0 ? (
          <div className="empty-sidebar-hint">{t("sidebar.emptyFolders")}</div>
        ) : (
          props.leftFolders
            .filter(
              (f) =>
                !folderQuery.trim() ||
                f.name.toLowerCase().includes(folderQuery.trim().toLowerCase()),
            )
            .map((f) => renderFolderNode(f, 0))
        )}
      </div>

      {props.recentFolders.length > 0 && (
        <div className="recent-section scroller">
          {renderSectionHeader(
            "recent",
            t("sidebar.recent"),
            props.recentFolders.length,
            <Clock size={11} />,
          )}
          {!sections.recent && (
            <div className="quick-list">
              {props.recentFolders.map((p) => (
                <button
                  key={`rec_${p}`}
                  type="button"
                  className={`quick-item ${props.activePath === p ? "active" : ""}`}
                  onClick={() => props.onNavigateRoot(p)}
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      props.onOpenInNewTab(p);
                    }
                  }}
                  onContextMenu={(e) => props.onContextMenuFolder(e, p)}
                  title={t("sidebar.openNewTab", { path: p })}
                >
                  <Folder size={13} className="icon-folder shrink-0" />
                  <span className="truncate quick-label">{getBaseName(p)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
