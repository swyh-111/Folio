import type { FileEntry } from "../types/fs";

/**
 * 「播放结束后 → 播放下一个」的目标：只在当前列表（当前文件夹 / 筛选结果）里向后找视频。
 * 找不到时返回 -1，调用方保持最后一帧暂停，不循环、不跳回第一个、也不跨文件夹。
 */
export function findNextVideoIndex(
  items: readonly FileEntry[],
  from: number,
): number {
  for (let i = Math.max(0, from) + 1; i < items.length; i += 1) {
    if (items[i]?.kind === "video") return i;
  }
  return -1;
}
