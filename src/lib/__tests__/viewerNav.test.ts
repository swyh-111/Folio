import { describe, expect, it } from "vitest";
import { findNextVideoIndex } from "../viewerNav";
import type { FileEntry } from "../../types/fs";

function entry(name: string, kind: FileEntry["kind"]): FileEntry {
  return {
    path: `X:\\demo\\${name}`,
    name,
    kind,
    size: 1,
    created_ms: 0,
    modified_ms: 0,
    ext: name.split(".").pop() ?? "",
    width: 0,
    height: 0,
    relative_dir: "",
  } as FileEntry;
}

const list: FileEntry[] = [
  entry("a.mp4", "video"),
  entry("b.jpg", "image"),
  entry("c.mp4", "video"),
  entry("d", "folder"),
];

describe("findNextVideoIndex", () => {
  it("跳过图片 / 文件夹，找到下一个视频", () => {
    expect(findNextVideoIndex(list, 0)).toBe(2);
  });

  it("末尾没有视频时返回 -1（保持最后一帧暂停）", () => {
    expect(findNextVideoIndex(list, 2)).toBe(-1);
    expect(findNextVideoIndex(list, 3)).toBe(-1);
  });

  it("只有一个视频的文件夹返回 -1", () => {
    const single = [entry("only.mp4", "video"), entry("x.jpg", "image")];
    expect(findNextVideoIndex(single, 0)).toBe(-1);
  });

  it("从列表中间向后查找最近的一个视频", () => {
    const many = [
      entry("1.mp4", "video"),
      entry("2.mp4", "video"),
      entry("3.mp4", "video"),
    ];
    expect(findNextVideoIndex(many, 0)).toBe(1);
    expect(findNextVideoIndex(many, 1)).toBe(2);
  });
});
