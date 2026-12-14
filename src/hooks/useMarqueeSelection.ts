import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  clampMarqueePoint,
  marqueeAutoScrollSpeed,
  marqueeSelect,
  MARQUEE_DRAG_THRESHOLD,
  MARQUEE_EDGE,
  type MarqueeItemRect,
} from "../lib/marquee";

interface MarqueeState {
  startX: number;
  startY: number;
  curX: number;
  curY: number;
  active: boolean;
  /** 按下时是否按住 Ctrl / Shift（加选），按下后就不再变化，避免拖拽过程中基准集合被污染 */
  additive: boolean;
  /** 按下瞬间的选中集合快照，作为加选基准 */
  baseSelection: Set<string>;
  /** 发起拖拽的指针，避免多指同时按下时互相抢状态 */
  pointerId: number;
}

interface MarqueePoint {
  clientX: number;
  clientY: number;
  ctrlKey: boolean;
  shiftKey: boolean;
}

/** 拖拽自动滚动时，隔多久重新测量一次新挂载的条目（虚拟列表滚动后才会有新节点） */
const MARQUEE_REMEASURE_MS = 160;

function samePathSet(a: Set<string>, b: Set<string>): boolean {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const path of a) {
    if (!b.has(path)) return false;
  }
  return true;
}

/** 框选需要宿主提供的选中状态与回调（通过 ref 读取，避免回调引用变化） */
export interface MarqueeSelectionSource {
  selectedPaths: Set<string>;
  onSetSelection: (paths: Set<string>) => void;
  onClearSelection: () => void;
}

export interface UseMarqueeSelectionOptions {
  /** 滚动容器 */
  scrollRef: RefObject<HTMLElement | null>;
  /** 选框元素，拖拽期间直接写 style，不经过 React 渲染 */
  boxRef: RefObject<HTMLDivElement | null>;
  /** 宿主 props 的最新值 */
  propsRef: RefObject<MarqueeSelectionSource>;
  /** 布局相关依赖，变化时在拖拽过程中重新测量已缓存的条目矩形 */
  remeasureDeps: unknown[];
}

/**
 * 网格视图的拖拽框选：指针事件、rAF 常驻循环、边缘自动滚动与选中集合写回。
 * 返回值直接铺到滚动容器的 onPointer* 上。
 */
export function useMarqueeSelection(options: UseMarqueeSelectionOptions) {
  const { scrollRef, boxRef: marqueeBoxRef, propsRef, remeasureDeps } = options;
  const [marqueeActive, setMarqueeActive] = useState(false);
  const marqueeStateRef = useRef<MarqueeState | null>(null);
  /** 已测量过的条目矩形（内容坐标系），滚动后新挂载的条目会持续合并进来 */
  const marqueeRectsRef = useRef<Map<string, MarqueeItemRect>>(new Map());
  const marqueeLatestRef = useRef<MarqueePoint | null>(null);
  const marqueeFrameRef = useRef<number | null>(null);
  const marqueeLastTsRef = useRef(0);
  const marqueeVelocityRef = useRef(0);
  const marqueeLastCollectRef = useRef(0);

  /** 把当前挂载的条目位置换算成内容坐标并合并进缓存（虚拟列表滚动后才会有新节点） */
  const collectMarqueeRects = useCallback((refresh = false) => {
    const container = scrollRef.current;
    if (!container) return false;
    const box = container.getBoundingClientRect();
    const offsetLeft = container.scrollLeft - box.left;
    const offsetTop = container.scrollTop - box.top;
    const rects = marqueeRectsRef.current;
    let added = false;
    container.querySelectorAll<HTMLElement>("[data-item-path]").forEach((node) => {
      const itemPath = node.dataset.itemPath;
      if (!itemPath || (!refresh && rects.has(itemPath))) return;
      const nr = node.getBoundingClientRect();
      if (nr.width <= 0 || nr.height <= 0) return;
      rects.set(itemPath, {
        path: itemPath,
        x1: nr.left + offsetLeft,
        y1: nr.top + offsetTop,
        x2: nr.right + offsetLeft,
        y2: nr.bottom + offsetTop,
      });
      added = true;
    });
    return added;
  }, [scrollRef]);

  const paintMarqueeBox = useCallback(() => {
    const boxEl = marqueeBoxRef.current;
    if (!boxEl) return;
    const state = marqueeStateRef.current;
    if (!state || !state.active) {
      boxEl.style.display = "none";
      return;
    }
    boxEl.style.display = "block";
    boxEl.style.left = `${Math.min(state.startX, state.curX)}px`;
    boxEl.style.top = `${Math.min(state.startY, state.curY)}px`;
    boxEl.style.width = `${Math.abs(state.curX - state.startX)}px`;
    boxEl.style.height = `${Math.abs(state.curY - state.startY)}px`;
  }, [marqueeBoxRef]);

  const applyMarqueeMove = useCallback(
    (point: MarqueePoint) => {
      const state = marqueeStateRef.current;
      const container = scrollRef.current;
      if (!state || !container) return;
      // 滚动位置每次都实时读取：自动滚动、滚轮滚动都会改变内容坐标
      const box = container.getBoundingClientRect();
      // 指针拖出窗口或拖过列表末尾后，把端点收敛到内容范围内，选框不再无限变长
      const clamped = clampMarqueePoint(
        point.clientX - box.left + container.scrollLeft,
        point.clientY - box.top + container.scrollTop,
        Math.max(container.clientWidth, container.scrollWidth),
        Math.max(container.clientHeight, container.scrollHeight),
      );
      const curX = clamped.x;
      const curY = clamped.y;
      const moved =
        Math.abs(curX - state.startX) > MARQUEE_DRAG_THRESHOLD ||
        Math.abs(curY - state.startY) > MARQUEE_DRAG_THRESHOLD;
      state.curX = curX;
      state.curY = curY;
      if (!state.active && moved) {
        state.active = true;
        setMarqueeActive(true);
      }
      if (!state.active) return;
      paintMarqueeBox();

      const p = propsRef.current;
      // 加选基准固定为按下瞬间的快照，不能用实时 selectedPaths，否则选框缩小时无法取消选中
      const additive = state.additive || point.ctrlKey || point.shiftKey;
      const nextSelected = marqueeSelect(
        marqueeRectsRef.current.values(),
        state.startX,
        state.startY,
        curX,
        curY,
        additive ? state.baseSelection : undefined,
      );
      // 选中集合没变就不写回 store，避免每帧触发整页重渲染
      if (!samePathSet(p.selectedPaths, nextSelected)) {
        p.onSetSelection(nextSelected);
      }
    },
    [paintMarqueeBox, propsRef, scrollRef],
  );

  /**
   * 拖拽期间保持常驻 rAF 循环：
   * 1. 指针停在边缘不动时持续滚动；
   * 2. 滚动后重新测量刚挂载的条目；
   * 3. 用最新滚动位置重算选框与选中集合。
   */
  const runMarqueeFrame = useCallback(() => {
    marqueeFrameRef.current = null;
    const state = marqueeStateRef.current;
    const container = scrollRef.current;
    if (!state || !container) return;

    const now = performance.now();
    const dt =
      marqueeLastTsRef.current > 0
        ? Math.min(64, now - marqueeLastTsRef.current)
        : 16;
    marqueeLastTsRef.current = now;

    const point = marqueeLatestRef.current;
    const beforeScroll = container.scrollTop;
    if (state.active && point) {
      const box = container.getBoundingClientRect();
      const distanceTop = point.clientY - box.top;
      const distanceBottom = box.bottom - point.clientY;
      let speed = 0;
      if (distanceTop < MARQUEE_EDGE) speed = -marqueeAutoScrollSpeed(distanceTop);
      else if (distanceBottom < MARQUEE_EDGE) speed = marqueeAutoScrollSpeed(distanceBottom);
      if (speed === 0) {
        marqueeVelocityRef.current = 0;
      } else {
        const prev = marqueeVelocityRef.current;
        marqueeVelocityRef.current = prev === 0 ? speed : prev + (speed - prev) * 0.3;
        const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
        const next = Math.min(
          maxTop,
          Math.max(0, container.scrollTop + (marqueeVelocityRef.current * dt) / 1000),
        );
        if (Math.abs(next - container.scrollTop) >= 0.5) {
          container.scrollTop = next;
        }
      }
    }

    if (point) {
      const scrolled = container.scrollTop !== beforeScroll;
      if (scrolled || now - marqueeLastCollectRef.current >= MARQUEE_REMEASURE_MS) {
        collectMarqueeRects();
        marqueeLastCollectRef.current = now;
      }
      applyMarqueeMove(point);
    }

    if (marqueeStateRef.current) {
      marqueeFrameRef.current = requestAnimationFrame(runMarqueeFrame);
    }
  }, [applyMarqueeMove, collectMarqueeRects, scrollRef]);

  const startMarqueeLoop = useCallback(() => {
    if (marqueeFrameRef.current !== null) return;
    marqueeLastTsRef.current = 0;
    marqueeVelocityRef.current = 0;
    marqueeFrameRef.current = requestAnimationFrame(runMarqueeFrame);
  }, [runMarqueeFrame]);

  const resetMarquee = useCallback(() => {
    if (marqueeFrameRef.current !== null) {
      cancelAnimationFrame(marqueeFrameRef.current);
      marqueeFrameRef.current = null;
    }
    marqueeStateRef.current = null;
    marqueeRectsRef.current.clear();
    marqueeLatestRef.current = null;
    marqueeLastTsRef.current = 0;
    marqueeVelocityRef.current = 0;
    if (marqueeBoxRef.current) {
      marqueeBoxRef.current.style.display = "none";
    }
    setMarqueeActive(false);
  }, [marqueeBoxRef]);

  useEffect(() => {
    return () => {
      if (marqueeFrameRef.current !== null) {
        cancelAnimationFrame(marqueeFrameRef.current);
      }
    };
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0) {
        // 拖拽过程中右键 / 中键：直接取消，避免选框卡住
        if (marqueeStateRef.current) resetMarquee();
        return;
      }
      if (marqueeStateRef.current) {
        if (marqueeStateRef.current.pointerId !== e.pointerId) return;
        resetMarquee();
      }
      const target = e.target as HTMLElement;
      if (
        target.closest("[data-item-path]") ||
        target.closest("button") ||
        target.closest("input") ||
        target.closest("textarea") ||
        target.closest("select") ||
        target.closest("a") ||
        target.closest("[data-no-marquee]")
      ) {
        return;
      }
      const container = scrollRef.current;
      if (!container) return;
      const box = container.getBoundingClientRect();
      // 点在滚动条上时 clientWidth / clientHeight 不含滚动条，交给浏览器拖动滚动条
      if (
        e.clientX - box.left > container.clientWidth ||
        e.clientY - box.top > container.clientHeight
      ) {
        return;
      }
      const p = propsRef.current;
      const startX = e.clientX - box.left + container.scrollLeft;
      const startY = e.clientY - box.top + container.scrollTop;
      marqueeStateRef.current = {
        startX,
        startY,
        curX: startX,
        curY: startY,
        active: false,
        additive: e.ctrlKey || e.metaKey || e.shiftKey,
        baseSelection: new Set(p.selectedPaths),
        pointerId: e.pointerId,
      };
      marqueeRectsRef.current.clear();
      collectMarqueeRects();
      marqueeLastCollectRef.current = performance.now();
      marqueeLatestRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        ctrlKey: e.ctrlKey,
        shiftKey: e.shiftKey,
      };
      startMarqueeLoop();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore unsupported pointer capture
      }
    },
    [collectMarqueeRects, propsRef, resetMarquee, scrollRef, startMarqueeLoop],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (!marqueeStateRef.current) return;
      if (marqueeStateRef.current.pointerId !== e.pointerId) return;
      marqueeLatestRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        ctrlKey: e.ctrlKey,
        shiftKey: e.shiftKey,
      };
      startMarqueeLoop();
    },
    [startMarqueeLoop],
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const state = marqueeStateRef.current;
      if (!state) return;
      if (state.pointerId !== e.pointerId) return;
      marqueeLatestRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        ctrlKey: e.ctrlKey,
        shiftKey: e.shiftKey,
      };
      applyMarqueeMove(marqueeLatestRef.current);
      const wasActive = state.active;
      resetMarquee();
      if (!wasActive) {
        propsRef.current.onClearSelection();
      }
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
    },
    [applyMarqueeMove, propsRef, resetMarquee],
  );

  const handlePointerCancel = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const state = marqueeStateRef.current;
      if (!state || state.pointerId !== e.pointerId) return;
      resetMarquee();
    },
    [resetMarquee],
  );

  // 拖拽过程中如果布局变化（缩略图尺寸、图片宽高校正、条目增删），已缓存的矩形需要重新测量
  useEffect(() => {
    if (!marqueeStateRef.current) return;
    collectMarqueeRects(true);
    marqueeLastCollectRef.current = performance.now();
    // remeasureDeps 由调用方决定哪些布局变化需要重测
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collectMarqueeRects, ...remeasureDeps]);

  useEffect(() => {
    const cancel = () => {
      if (marqueeStateRef.current) resetMarquee();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancel();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", cancel);
    };
  }, [resetMarquee]);

  return {
    marqueeActive,
    marqueeBoxRef,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
  };
}
