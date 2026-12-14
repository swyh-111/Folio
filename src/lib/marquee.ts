/** 拖拽框选的纯计算逻辑（便于单测，不依赖 DOM） */

/** 拖拽超过这个位移才算真正开始框选，避免点击空白处时闪一下选框 */
export const MARQUEE_DRAG_THRESHOLD = 6;
/** 指针进入上下边缘这么宽的区域后开始自动滚动 */
export const MARQUEE_EDGE = 64;
/** 自动滚动的最慢 / 最快速度（像素每秒） */
export const MARQUEE_MIN_SPEED = 120;
export const MARQUEE_MAX_SPEED = 2000;

/** 条目在滚动内容坐标系里的矩形 */
export interface MarqueeItemRect {
  path: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * 指针离边缘越近滚动越快：
 * distance >= edge 时不滚动（返回 0），distance <= 0（已经越过边缘）时返回最快速度。
 */
export function marqueeAutoScrollSpeed(distance: number): number {
  const depth = Math.min(1, Math.max(0, (MARQUEE_EDGE - distance) / MARQUEE_EDGE));
  if (depth <= 0) return 0;
  return MARQUEE_MIN_SPEED + (MARQUEE_MAX_SPEED - MARQUEE_MIN_SPEED) * depth * depth;
}

/**
 * 把框选端点限制在内容范围内。
 * 指针被拖出窗口或拖到列表末尾之外时，选框不再无限延伸，最多贴到内容边缘。
 */
export function clampMarqueePoint(
  x: number,
  y: number,
  contentWidth: number,
  contentHeight: number,
): { x: number; y: number } {
  const maxX = Math.max(0, contentWidth);
  const maxY = Math.max(0, contentHeight);
  return {
    x: Math.min(maxX, Math.max(0, x)),
    y: Math.min(maxY, Math.max(0, y)),
  };
}

/** 两个点生成的内容坐标系选框范围（已做上下 / 左右归一化） */
export function marqueeBounds(
  startX: number,
  startY: number,
  curX: number,
  curY: number,
): { minX: number; minY: number; maxX: number; maxY: number } {
  return {
    minX: Math.min(startX, curX),
    minY: Math.min(startY, curY),
    maxX: Math.max(startX, curX),
    maxY: Math.max(startY, curY),
  };
}

/**
 * 计算选框命中的条目集合。
 * 只有真正发生面积重叠才算命中（仅贴边不算），并可选与加选基准合并。
 */
export function marqueeSelect(
  rects: Iterable<MarqueeItemRect>,
  startX: number,
  startY: number,
  curX: number,
  curY: number,
  base?: Iterable<string>,
): Set<string> {
  const { minX, minY, maxX, maxY } = marqueeBounds(startX, startY, curX, curY);
  const selected = new Set<string>(base ?? []);
  for (const rect of rects) {
    if (rect.x1 < maxX && rect.x2 > minX && rect.y1 < maxY && rect.y2 > minY) {
      selected.add(rect.path);
    }
  }
  return selected;
}
