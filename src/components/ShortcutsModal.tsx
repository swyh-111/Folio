import { useEffect, useRef } from "react";
import { Keyboard, X } from "lucide-react";
import { useI18n, type MessageKey } from "../lib/i18n";

export const KEYCAP_LABELS: Record<string, MessageKey> = {
  "@wheel": "shortcut.key.wheel",
  "@space": "shortcut.key.space",
  "@dblclick": "shortcut.key.dblclick",
  "@rightclick": "shortcut.key.rightclick",
};

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

export const SHORTCUT_GROUPS: Array<{
  title: MessageKey;
  items: Array<{ keys: string[]; desc: MessageKey }>;
}> = [
  {
    title: "shortcut.group.nav",
    items: [
      { keys: ["Ctrl", "T"], desc: "shortcut.newTab" },
      { keys: ["Ctrl", "W"], desc: "shortcut.closeTab" },
      { keys: ["Ctrl", "Tab"], desc: "shortcut.nextTab" },
      { keys: ["Ctrl", "1–9"], desc: "shortcut.nthTab" },
      { keys: ["Alt", "← / →"], desc: "shortcut.backForward" },
      { keys: ["Alt", "↑"], desc: "shortcut.upDir" },
      { keys: ["Alt", "Home"], desc: "shortcut.home" },
      { keys: ["Backspace"], desc: "shortcut.backspaceUp" },
      { keys: ["Esc"], desc: "shortcut.escClear" },
    ],
  },
  {
    title: "shortcut.group.browse",
    items: [
      { keys: ["Ctrl", "K / F"], desc: "shortcut.globalSearch" },
      { keys: ["F5"], desc: "shortcut.refresh" },
      { keys: ["Ctrl", "B"], desc: "shortcut.toggleSidebar" },
      { keys: ["Ctrl", "H"], desc: "shortcut.toggleHidden" },
      { keys: ["Ctrl", "@wheel"], desc: "shortcut.ctrlWheel" },
      { keys: ["?"], desc: "shortcut.openHelp" },
    ],
  },
  {
    title: "shortcut.group.files",
    items: [
      { keys: ["Ctrl", "A"], desc: "shortcut.selectAll" },
      { keys: ["Ctrl", "C / X / V"], desc: "shortcut.clipboard" },
      { keys: ["Ctrl", "Z"], desc: "shortcut.undo" },
      { keys: ["F2"], desc: "shortcut.rename" },
      { keys: ["Delete"], desc: "shortcut.recycle" },
      { keys: ["Shift", "Delete"], desc: "shortcut.deleteForever" },
      { keys: ["Shift", "@rightclick"], desc: "shortcut.winContextMenu" },
    ],
  },
  {
    title: "shortcut.group.lightbox",
    items: [
      { keys: ["← / →"], desc: "shortcut.prevNext" },
      { keys: ["@space"], desc: "shortcut.toggleSelect" },
      { keys: ["0 / 1"], desc: "shortcut.fitActual" },
      { keys: ["↑ / ↓"], desc: "shortcut.zoomInOut" },
      { keys: ["@wheel"], desc: "shortcut.wheelZoom" },
      { keys: ["@dblclick"], desc: "shortcut.dblClickReset" },
      { keys: ["R"], desc: "shortcut.rotate" },
      { keys: ["Tab / I"], desc: "shortcut.info" },
      { keys: ["@rightclick"], desc: "shortcut.contextMenu" },
      { keys: ["M"], desc: "shortcut.quickMove" },
      { keys: ["Ctrl", "I / G"], desc: "shortcut.negativeGamma" },
      { keys: ["Delete"], desc: "shortcut.deleteNext" },
    ],
  },
];

export function ShortcutsModal(props: ShortcutsModalProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDialogElement>(null);

  const closeDialog = () => {
    const dialog = dialogRef.current;
    if (dialog?.open) {
      try {
        // 先关闭原生 dialog：移出 top-layer，并把焦点还给触发按钮
        dialog.close();
      } catch {
        /* 忽略 */
      }
    }
    props.onClose();
  };

  // open → showModal()：进入 top-layer，自动获得 ::backdrop、焦点圈定与 Esc 语义
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (props.open) {
      if (!dialog.open) {
        try {
          dialog.showModal();
        } catch {
          dialog.setAttribute("open", "");
        }
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [props.open]);

  useEffect(() => {
    if (!props.open) return;
    const onKey = (e: KeyboardEvent) => {
      // Esc 由 dialog 的 cancel 事件处理，这里只保留「?」快捷关闭
      if (e.key === "?") {
        e.preventDefault();
        closeDialog();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props.open, props.onClose]);

  if (!props.open) return null;

  return (
    <dialog
      ref={dialogRef}
      className="shortcuts-dialog"
      aria-labelledby="shortcuts-title"
      onCancel={(e) => {
        // 交给 React 状态统一关闭，避免原生 close 与卸载竞态
        e.preventDefault();
        closeDialog();
      }}
      onPointerDown={(e) => {
        // 仅左键直接点在 ::backdrop 或 dialog 自身留白区域时关闭（防止拖选文本误关）
        if (e.button === 0 && e.target === e.currentTarget) closeDialog();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") e.stopPropagation();
      }}
    >
      <div className="shortcuts-head">
        <div className="shortcuts-head-title">
          <Keyboard size={16} />
          <h2 id="shortcuts-title">{t("shortcuts.title")}</h2>
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={closeDialog}
          aria-label={t("shortcuts.closeAria")}
        >
          <X size={15} />
        </button>
      </div>

      <div className="shortcuts-body scroller">
        <div className="shortcuts-grid">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="shortcuts-group">
              <div className="shortcuts-group-title">{t(group.title)}</div>
              <div className="shortcuts-list">
                {group.items.map((item) => (
                  <div key={item.desc} className="shortcuts-row">
                    <span className="shortcuts-desc">{t(item.desc)}</span>
                    <span className="shortcuts-keys">
                      {item.keys.map((k, idx) => (
                        <span key={`${k}_${idx}`}>
                          <kbd>
                            {KEYCAP_LABELS[k] ? t(KEYCAP_LABELS[k]) : k}
                          </kbd>
                          {idx < item.keys.length - 1 && (
                            <span className="shortcuts-plus">+</span>
                          )}
                        </span>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </dialog>
  );
}
