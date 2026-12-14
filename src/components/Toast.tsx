import { useEffect, useRef } from "react";
import { Undo2, X } from "lucide-react";
import { useI18n } from "../lib/i18n";
import type { ToastMessage } from "../types/fs";

interface ToastStackProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
  onUndo: () => void;
}

/**
 * 浏览器 Popover API 的最小结构类型。
 * 旧版 WebView / 不支持 popover 的引擎上这两个方法不存在，此时退回普通 fixed 渲染。
 */
type PopoverCapableElement = HTMLDivElement & {
  showPopover?: () => void;
  hidePopover?: () => void;
};

export function ToastStack({ toasts, onDismiss, onUndo }: ToastStackProps) {
  const { t: tr } = useI18n();
  const stackRef = useRef<HTMLDivElement>(null);
  const hasToasts = toasts.length > 0;

  useEffect(() => {
    const el = stackRef.current as PopoverCapableElement | null;
    if (!el) return;
    try {
      if (
        typeof el.showPopover !== "function" ||
        typeof el.hidePopover !== "function"
      ) {
        // 特性缺失：保持 .toast-stack 的 fixed 定位即可正常显示
        return;
      }
      const isOpen = el.matches(":popover-open");
      if (hasToasts) {
        // 已在 top-layer 中时不重复调用，避免重置弹出层与动画
        if (!isOpen) el.showPopover();
      } else if (isOpen) {
        el.hidePopover();
      }
    } catch {
      // 元素尚未连接、Popover 被策略禁用等情况下静默回退
    }
  }, [hasToasts, toasts.length]);

  return (
    <div
      ref={stackRef}
      className="toast-stack"
      popover="manual"
      aria-live="polite"
      aria-atomic="false"
    >
      {hasToasts &&
        toasts.map((t) => (
          <div key={t.id} className={`toast-item ${t.tone ?? "info"}`}>
            <span>{t.text}</span>
            {t.undoable && (
              <button
                type="button"
                className="toast-undo"
                onClick={() => {
                  onUndo();
                  onDismiss(t.id);
                }}
              >
                <Undo2 size={13} />
                <span>{tr("common.undo")}</span>
              </button>
            )}
            <button
              type="button"
              className="toast-close"
              onClick={() => onDismiss(t.id)}
              aria-label={tr("common.closeToast")}
            >
              <X size={13} />
            </button>
          </div>
        ))}
    </div>
  );
}
