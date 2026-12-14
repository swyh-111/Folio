import { describe, expect, it } from "vitest";
import {
  clampMarqueePoint,
  marqueeAutoScrollSpeed,
  marqueeBounds,
  marqueeSelect,
  MARQUEE_EDGE,
  MARQUEE_MAX_SPEED,
  MARQUEE_MIN_SPEED,
  type MarqueeItemRect,
} from "../marquee";

const rect = (
  path: string,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): MarqueeItemRect => ({ path, x1, y1, x2, y2 });

const items: MarqueeItemRect[] = [
  rect("a", 0, 0, 100, 100),
  rect("b", 120, 0, 220, 100),
  rect("c", 0, 120, 100, 220),
];

describe("marqueeBounds", () => {
  it("向上向左拖拽也能得到归一化范围", () => {
    expect(marqueeBounds(200, 180, 50, 20)).toEqual({
      minX: 50,
      minY: 20,
      maxX: 200,
      maxY: 180,
    });
  });
});

describe("marqueeSelect", () => {
  it("只选中与选框面积重叠的条目", () => {
    expect(Array.from(marqueeSelect(items, 10, 10, 60, 60))).toEqual(["a"]);
  });

  it("仅贴边不算命中", () => {
    // 选框右边缘刚好停在 a 的左边缘 x=100
    expect(Array.from(marqueeSelect(items, 100, 0, 119, 50))).toEqual([]);
  });

  it("跨越多个条目时全部命中", () => {
    const selected = marqueeSelect(items, -10, -10, 230, 230);
    expect(Array.from(selected).sort()).toEqual(["a", "b", "c"]);
  });

  it("加选基准会保留原有选中项", () => {
    const selected = marqueeSelect(items, 10, 10, 60, 60, ["c"]);
    expect(Array.from(selected).sort()).toEqual(["a", "c"]);
  });

  it("不加选时不会保留原选中项", () => {
    expect(Array.from(marqueeSelect(items, 10, 10, 60, 60))).toEqual(["a"]);
  });

  it("卷动后的内容坐标同样适用", () => {
    // 条目位于第 2000px 处，选框也在同一区域时命中
    expect(
      Array.from(marqueeSelect([rect("far", 0, 2000, 100, 2100)], 10, 1990, 60, 2050)),
    ).toEqual(["far"]);
  });
});

describe("clampMarqueePoint", () => {
  it("拖过列表末尾时停在内容底边", () => {
    expect(clampMarqueePoint(400, 9999, 1600, 8952)).toEqual({ x: 400, y: 8952 });
  });

  it("拖出窗口上/左侧时停在 0", () => {
    expect(clampMarqueePoint(-300, -80, 1600, 8952)).toEqual({ x: 0, y: 0 });
  });

  it("拖出右侧时停在内容宽度", () => {
    expect(clampMarqueePoint(5000, 500, 1600, 8952)).toEqual({ x: 1600, y: 500 });
  });

  it("内容比视口短时也不会超出内容高度", () => {
    expect(clampMarqueePoint(10, 3000, 1200, 700)).toEqual({ x: 10, y: 700 });
  });
});

describe("marqueeAutoScrollSpeed", () => {
  it("离边缘还远时不滚动", () => {
    expect(marqueeAutoScrollSpeed(MARQUEE_EDGE)).toBe(0);
    expect(marqueeAutoScrollSpeed(MARQUEE_EDGE + 200)).toBe(0);
  });

  it("越靠近边缘越快，越过边缘后封顶", () => {
    const near = marqueeAutoScrollSpeed(MARQUEE_EDGE - 8);
    const closer = marqueeAutoScrollSpeed(10);
    expect(near).toBeGreaterThan(0);
    expect(closer).toBeGreaterThan(near);
    expect(marqueeAutoScrollSpeed(-40)).toBe(MARQUEE_MAX_SPEED);
    expect(marqueeAutoScrollSpeed(0)).toBe(MARQUEE_MAX_SPEED);
    expect(marqueeAutoScrollSpeed(MARQUEE_EDGE - 1)).toBeLessThanOrEqual(MARQUEE_MAX_SPEED);
    expect(MARQUEE_MIN_SPEED).toBeLessThan(MARQUEE_MAX_SPEED);
  });

  it("速度随距离单调递增", () => {
    let prev = -1;
    for (let distance = MARQUEE_EDGE; distance >= -20; distance -= 4) {
      const speed = marqueeAutoScrollSpeed(distance);
      expect(speed).toBeGreaterThanOrEqual(prev);
      prev = speed;
    }
  });
});
