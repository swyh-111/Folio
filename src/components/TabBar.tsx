import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";
import {
  Copy,
  Folder,
  FolderOpen,
  Minus,
  Monitor,
  Plus,
  Square,
  X,
} from "lucide-react";
import { getBaseName } from "../lib/layout";
import { useI18n, type MessageKey } from "../lib/i18n";
import { HOME_PATH, type ExplorerTab, type TypeFilter } from "../types/fs";

interface TabBarProps {
  tabs: ExplorerTab[];
  activeTabId: string;
  tabTints?: Record<string, string>;
  externalDropTargetPath?: string | null;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onNewTab: () => void;
  onContextMenuTab: (e: React.MouseEvent, tab: ExplorerTab) => void;
}

const FILTER_SHORT_LABEL: Partial<Record<TypeFilter, MessageKey>> = {
  image: "topbar.filterImage",
  video: "topbar.filterVideo",
  document: "topbar.filterDocument",
  archive: "topbar.filterArchive",
};

export function TabBar(props: TabBarProps) {
  const { t } = useI18n();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    const win = getCurrentWindow();
    let unlisten: (() => void) | null = null;
    let disposed = false;
    win
      .isMaximized()
      .then((m) => {
        if (!disposed) setMaximized(m);
      })
      .catch(() => {});
    win
      .onResized(() => {
        win
          .isMaximized()
          .then((m) => {
            if (!disposed) setMaximized(m);
          })
          .catch(() => {});
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const handleMinimize = () => {
    void getCurrentWindow().minimize();
  };

  const handleToggleMaximize = () => {
    void getCurrentWindow().toggleMaximize();
  };

  const handleClose = () => {
    void getCurrentWindow().close();
  };

  return (
    <div className="tabbar" role="tablist" aria-label={t("tabbar.aria")}>
      <div className="tabbar-brand" data-tauri-drag-region title="Folio">
        <img
          src="/folio-icon.svg"
          alt="Folio"
          className="brand-icon-img"
          draggable={false}
          data-tauri-drag-region
        />
      </div>

      <div className="tab-strip">
        {props.tabs.map((tab) => {
          const isActive = tab.id === props.activeTabId;
          const isHome = tab.activePath === HOME_PATH;
          const label = isHome
            ? t("tabbar.home")
            : getBaseName(tab.activePath) || t("common.folder");
          const filterTag = !isHome ? FILTER_SHORT_LABEL[tab.typeFilter] : undefined;
          const isDropTarget =
            !isHome && props.externalDropTargetPath === tab.activePath;
          const tintRgb = !isHome ? props.tabTints?.[tab.id] : undefined;

          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              tabIndex={0}
              data-folder-drop={isHome ? undefined : tab.activePath}
              className={`tab-item ${isActive ? "active" : ""} ${isDropTarget ? "drop-target" : ""} ${tintRgb ? "has-tint" : ""}`}
              style={
                tintRgb
                  ? ({ "--tab-tint-rgb": tintRgb } as React.CSSProperties)
                  : undefined
              }
              title={isHome ? t("tabbar.homeTitle") : tab.activePath}
              onClick={() => props.onSelectTab(tab.id)}
              onAuxClick={(e) => {
                if (e.button === 1 && props.tabs.length > 1) {
                  e.preventDefault();
                  props.onCloseTab(tab.id);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  props.onSelectTab(tab.id);
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                props.onContextMenuTab(e, tab);
              }}
            >
              {isHome ? (
                <Monitor size={14} className="icon-pin shrink-0" />
              ) : isActive ? (
                <FolderOpen size={14} className="icon-folder shrink-0" />
              ) : (
                <Folder size={14} className="icon-folder shrink-0" />
              )}
              <span className="tab-title truncate">{label}</span>
              {filterTag && (
                <span className="tab-filter-dot">{t(filterTag)}</span>
              )}
              {props.tabs.length > 1 && (
                <button
                  type="button"
                  className="tab-close-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onCloseTab(tab.id);
                  }}
                  title={t("tabbar.closeTitle")}
                  aria-label={t("tabbar.closeAria", { name: label })}
                >
                  <X size={12} />
                </button>
              )}
            </div>
          );
        })}
      </div>

      <button
        type="button"
        className="tab-add-btn"
        onClick={props.onNewTab}
        title={t("tabbar.newTitle")}
        aria-label={t("tabbar.newAria")}
      >
        <Plus size={15} />
      </button>

      <div
        className="tabbar-drag-spacer"
        data-tauri-drag-region
        onDoubleClick={handleToggleMaximize}
      />

      <div className="window-controls">
        <button
          type="button"
          className="win-ctrl-btn"
          onClick={handleMinimize}
          aria-label={t("window.minimize")}
          title={t("window.minimize")}
        >
          <Minus size={14} />
        </button>
        <button
          type="button"
          className="win-ctrl-btn"
          onClick={handleToggleMaximize}
          aria-label={maximized ? t("window.restore") : t("window.maximize")}
          title={maximized ? t("window.restore") : t("window.maximize")}
        >
          {maximized ? <Copy size={12} /> : <Square size={12} />}
        </button>
        <button
          type="button"
          className="win-ctrl-btn close"
          onClick={handleClose}
          aria-label={t("window.close")}
          title={t("window.close")}
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
