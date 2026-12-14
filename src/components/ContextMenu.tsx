import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ChevronRight } from "lucide-react";

export interface ContextMenuItem {
  label: string;
  /** 原生 title 提示（如目标文件夹的完整路径） */
  title?: string;
  /** 右侧灰字快捷键提示，如 Ctrl+C / F2 / Del */
  hint?: string;
  /** 多选时的只读摘要行（不参与点击，也不进入子菜单） */
  header?: boolean;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  onClick?: () => void;
  /** 二级菜单：hover 后向右展开 */
  submenu?: ContextMenuItem[];
}

interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
  className?: string;
  /** 点击菜单外部关闭时，是否吞掉本次左键点击（避免灯箱/视频播放器外部单击误暂停或关闭查看器） */
  swallowOutsideClick?: boolean;
}

interface AnchorRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface SubmenuState {
  index: number;
  anchor: AnchorRect;
  left: number;
  top: number;
}

/** 主菜单 → 子菜单的容错关闭延迟：斜向移动不闪烁 */
const SUBMENU_CLOSE_DELAY = 140;
const VIEWPORT_MARGIN = 10;
/** 底部额外留白：防止菜单贴底被窗口边框或系统任务栏遮挡 */
const VIEWPORT_BOTTOM_MARGIN = 18;

/** 只把可聚焦、可点击的菜单项纳入键盘导航（跳过标题行、分隔线、禁用项） */
function focusableItems(container: HTMLElement | null): HTMLButtonElement[] {
  if (!container) return [];
  return Array.from(
    container.querySelectorAll<HTMLButtonElement>(".context-item:not(:disabled)"),
  );
}

/**
 * 右键菜单。
 *
 * 重要：主菜单与二级子菜单是「平级兄弟节点」，都直接相对视口 position: fixed。
 * 绝不把子菜单嵌进拥有 backdrop-filter / overflow 的主菜单内部 —— 那会创建新的
 * fixed 包含块，导致坐标错乱、撑出空白区与横竖滚动条。
 */
export function ContextMenu({
  x,
  y,
  items,
  onClose,
  className,
  swallowOutsideClick = false,
}: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const submenuRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const restoreFocusRef = useRef(true);
  const submenuFocusPendingRef = useRef(false);
  const [pos, setPos] = useState({ left: x, top: y });
  const [submenu, setSubmenu] = useState<SubmenuState | null>(null);

  const clearSubmenuTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const scheduleSubmenuClose = useCallback(() => {
    clearSubmenuTimer();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setSubmenu(null);
    }, SUBMENU_CLOSE_DELAY);
  }, [clearSubmenuTimer]);

  useEffect(
    () => () => {
      clearSubmenuTimer();
    },
    [clearSubmenuTimer],
  );

  // 打开时记住原来的焦点，关闭后归还；初始焦点落在第一项，键盘可直接操作。
  useEffect(() => {
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const raf = requestAnimationFrame(() => {
      focusableItems(menuRef.current)[0]?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(raf);
      if (!restoreFocusRef.current) return;
      const previous = previousFocusRef.current;
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  // 键盘（或回车）打开子菜单后，把焦点送进第一项；鼠标悬停打开时不抢焦点。
  useEffect(() => {
    if (!submenu || !submenuFocusPendingRef.current) return;
    submenuFocusPendingRef.current = false;
    const raf = requestAnimationFrame(() => {
      focusableItems(submenuRef.current)[0]?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [submenu]);

  useEffect(() => {
    const focusMenuIndex = (index: number) => {
      menuRef.current
        ?.querySelector<HTMLElement>(`[data-index="${index}"]`)
        ?.focus({ preventScroll: true });
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target) {
        if (menuRef.current?.contains(target) || submenuRef.current?.contains(target)) {
          return;
        }
      }
      if (swallowOutsideClick && e.button === 0) {
        e.preventDefault();
        e.stopPropagation();
        // 同步吞掉紧随其后的一次 click，防止点击外部收起菜单时误触发视频暂停或关闭灯箱
        const swallowClick = (ev: MouseEvent) => {
          ev.preventDefault();
          ev.stopPropagation();
        };
        window.addEventListener("click", swallowClick, { capture: true, once: true });
        window.setTimeout(() => {
          window.removeEventListener("click", swallowClick, true);
        }, 400);
      }
      // 点击外部时焦点已经由用户交给新目标，不要再抢回旧元素。
      restoreFocusRef.current = false;
      onClose();
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (submenu) {
          const parentIndex = submenu.index;
          setSubmenu(null);
          requestAnimationFrame(() => focusMenuIndex(parentIndex));
        } else {
          onClose();
        }
        return;
      }
      if (e.key === "Tab") {
        // 菜单不参与 Tab 序列：关闭后让焦点自然离开（不在 cleanup 里抢回旧元素）。
        restoreFocusRef.current = false;
        onClose();
        return;
      }

      const active = document.activeElement as HTMLElement | null;
      const inSubmenu = Boolean(
        submenu && submenuRef.current && active && submenuRef.current.contains(active),
      );
      const container = inSubmenu ? submenuRef.current : menuRef.current;
      const items = focusableItems(container);
      if (!items.length) return;
      const currentIndex = active ? items.indexOf(active as HTMLButtonElement) : -1;
      const focusAt = (index: number) => {
        const next = items[(index + items.length) % items.length];
        next?.focus({ preventScroll: true });
      };

      switch (e.key) {
        case "ArrowDown":
          e.preventDefault();
          e.stopPropagation();
          focusAt(currentIndex + 1);
          if (!inSubmenu && submenu) setSubmenu(null);
          break;
        case "ArrowUp":
          e.preventDefault();
          e.stopPropagation();
          focusAt(currentIndex - 1);
          if (!inSubmenu && submenu) setSubmenu(null);
          break;
        case "Home":
          e.preventDefault();
          e.stopPropagation();
          focusAt(0);
          break;
        case "End":
          e.preventDefault();
          e.stopPropagation();
          focusAt(items.length - 1);
          break;
        case "ArrowRight": {
          if (inSubmenu) return;
          const button = currentIndex >= 0 ? items[currentIndex] : null;
          if (!button?.dataset.submenu) return;
          e.preventDefault();
          e.stopPropagation();
          openSubmenu(Number(button.dataset.index), button);
          submenuFocusPendingRef.current = true;
          break;
        }
        case "ArrowLeft": {
          if (!inSubmenu) return;
          e.preventDefault();
          e.stopPropagation();
          const parentIndex = submenu?.index ?? 0;
          setSubmenu(null);
          requestAnimationFrame(() => focusMenuIndex(parentIndex));
          break;
        }
        default:
          break;
      }
    };

    const onResize = () => onClose();
    // 必须使用捕获阶段：视频表面 / 顶栏 / 抽屉等局部节点会 stopPropagation，
    // 冒泡阶段收不到 pointerdown 会导致右键菜单永远关不掉。
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onResize);
    // 注意：不要监听 window blur —— WebView2 在滚动/焦点切换时会误触发，导致菜单被"滚掉"
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onResize);
    };
  }, [onClose, submenu, swallowOutsideClick]);

  // 主菜单用「未受入场 scale(0.94) 动画影响的布局尺寸」贴边，
  // 避免 folio-pop-in 0% 帧的 getBoundingClientRect() 少测 6% 导致动画结束后底部被窗口/任务栏截断。
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const width = el.offsetWidth || el.getBoundingClientRect().width;
    const height = el.offsetHeight || el.getBoundingClientRect().height;
    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(x, window.innerWidth - width - VIEWPORT_MARGIN),
    );
    const maxTop = Math.max(
      VIEWPORT_MARGIN,
      window.innerHeight - height - VIEWPORT_BOTTOM_MARGIN,
    );
    const top = Math.max(VIEWPORT_MARGIN, Math.min(y, maxTop));
    setPos((prev) => (prev.left === left && prev.top === top ? prev : { left, top }));
  }, [x, y, items]);

  // 子菜单同样用未缩放的布局尺寸贴边：右侧放不下就翻到左侧，上下绝不越界
  useLayoutEffect(() => {
    if (!submenu) return;
    const el = submenuRef.current;
    if (!el) return;
    const width = el.offsetWidth || el.getBoundingClientRect().width;
    const height = el.offsetHeight || el.getBoundingClientRect().height;
    const anchor = submenu.anchor;
    let left = anchor.right + 4;
    if (left + width > window.innerWidth - VIEWPORT_MARGIN) {
      left = anchor.left - width - 4;
    }
    left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(left, window.innerWidth - width - VIEWPORT_MARGIN),
    );
    const maxTop = Math.max(
      VIEWPORT_MARGIN,
      window.innerHeight - height - VIEWPORT_BOTTOM_MARGIN,
    );
    const top = Math.max(VIEWPORT_MARGIN, Math.min(anchor.top, maxTop));
    setSubmenu((prev) =>
      prev && (prev.left !== left || prev.top !== top)
        ? { ...prev, left, top }
        : prev,
    );
  }, [submenu]);

  // 菜单打开时，滚轮只允许在菜单内部滚动，不再穿透到下面的画廊列表
  useEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.stopPropagation();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // 子菜单同样阻止滚轮穿透（子菜单自身仍可滚动）
  useEffect(() => {
    const el = submenuRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.stopPropagation();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [submenu]);

  const openSubmenu = (index: number, anchorEl: HTMLElement) => {
    clearSubmenuTimer();
    const rect = anchorEl.getBoundingClientRect();
    setSubmenu({
      index,
      anchor: {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
      },
      left: rect.right + 4,
      top: rect.top,
    });
  };

  const activeSubmenu =
    submenu && items[submenu.index]?.submenu ? items[submenu.index].submenu! : null;

  const renderSubmenuItem = (item: ContextMenuItem, idx: number) => (
    <Fragment key={`${item.label}_${idx}`}>
      {item.dividerBefore && <div className="context-divider" role="separator" />}
      {item.header ? (
        <div className="context-header" title={item.title} role="presentation">
          {item.label}
        </div>
      ) : (
        <button
          type="button"
          role="menuitem"
          className={`context-item ${item.danger ? "danger" : ""}`}
          disabled={item.disabled}
          title={item.title}
          onClick={() => {
            item.onClick?.();
            onClose();
          }}
        >
          <span className="context-item-label">{item.label}</span>
          {item.hint && <span className="context-item-hint">{item.hint}</span>}
        </button>
      )}
    </Fragment>
  );

  return (
    <>
      <div
        ref={menuRef}
        role="menu"
        aria-orientation="vertical"
        className={className ? `context-menu ${className}` : "context-menu"}
        style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
        onPointerDown={(e) => e.stopPropagation()}
        onScroll={() => setSubmenu(null)}
        onMouseLeave={() => {
          if (submenu) scheduleSubmenuClose();
        }}
      >
        {items.map((item, idx) => (
          <Fragment key={`${item.label}_${idx}`}>
            {item.dividerBefore && <div className="context-divider" role="separator" />}
            {item.header ? (
              <div className="context-header" title={item.title} role="presentation">
                {item.label}
              </div>
            ) : (
              <button
                type="button"
                role="menuitem"
                aria-haspopup={item.submenu ? "menu" : undefined}
                aria-expanded={item.submenu ? submenu?.index === idx : undefined}
                data-index={idx}
                data-submenu={item.submenu ? "1" : undefined}
                className={`context-item ${item.danger ? "danger" : ""} ${
                  item.submenu ? "has-submenu" : ""
                }`}
                disabled={item.disabled}
                title={item.title}
                onMouseEnter={(e) => {
                  clearSubmenuTimer();
                  if (item.submenu && !item.disabled) {
                    openSubmenu(idx, e.currentTarget);
                  } else if (submenu) {
                    scheduleSubmenuClose();
                  }
                }}
                onClick={(e) => {
                  if (item.submenu) {
                    // 鼠标点击 / 键盘 Enter 都能展开子菜单，并把焦点送进第一项。
                    openSubmenu(idx, e.currentTarget);
                    submenuFocusPendingRef.current = true;
                    return;
                  }
                  item.onClick?.();
                  onClose();
                }}
              >
                <span className="context-item-label">{item.label}</span>
                {item.hint && <span className="context-item-hint">{item.hint}</span>}
                {item.submenu && (
                  <ChevronRight size={12} className="context-subarrow" />
                )}
              </button>
            )}
          </Fragment>
        ))}
      </div>

      {activeSubmenu && submenu && (
        <div
          ref={submenuRef}
          role="menu"
          aria-orientation="vertical"
          className={className ? `context-submenu ${className}` : "context-submenu"}
          style={{ left: `${submenu.left}px`, top: `${submenu.top}px` }}
          onMouseEnter={clearSubmenuTimer}
          onMouseLeave={scheduleSubmenuClose}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {activeSubmenu.map((sub, idx) => renderSubmenuItem(sub, idx))}
        </div>
      )}
    </>
  );
}
