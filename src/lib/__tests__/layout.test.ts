import { describe, expect, it } from "vitest";
import {
  buildPaneVirtualItems,
  computeCollapsedCrumbCount,
  folderCollageHeight,
  formatBytes,
  sortAndFilterEntries,
  splitBreadcrumbs,
} from "../layout";
import { isDriveRootPath, isPathWithinScope } from "../pathScope";
import type { FileEntry } from "../../types/fs";

function makeEntry(overrides: Partial<FileEntry>): FileEntry {
  return {
    name: "item",
    path: "X:\\demo\\item",
    size: 1024,
    modified_ms: 1700000000000,
    created_ms: 1700000000000,
    ext: "jpg",
    kind: "image",
    width: 800,
    height: 600,
    ...overrides,
  };
}

describe("pathScope helpers", () => {
  it("detects Windows drive roots", () => {
    expect(isDriveRootPath("C:\\")).toBe(true);
    expect(isDriveRootPath("X:")).toBe(true);
    expect(isDriveRootPath("x:/")).toBe(true);
    expect(isDriveRootPath("X:\\1.下载")).toBe(false);
    expect(isDriveRootPath("__HOME__")).toBe(false);
  });

  it("checks filter scope containment case-insensitively", () => {
    expect(isPathWithinScope("X:\\Set\\Sub", "x:\\set")).toBe(true);
    expect(isPathWithinScope("X:\\Set", "X:\\Set\\")).toBe(true);
    expect(isPathWithinScope("X:\\SetOther", "X:\\Set")).toBe(false);
    expect(isPathWithinScope("X:\\", "X:\\Set")).toBe(false);
    expect(isPathWithinScope("__HOME__", "X:\\Set", "__HOME__")).toBe(false);
  });
});

describe("layout helpers", () => {
  it("formats bytes across units", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
  });

  it("splits Windows breadcrumbs cleanly", () => {
    expect(splitBreadcrumbs("X:\\")).toEqual([{ label: "X:\\", path: "X:\\" }]);
    expect(splitBreadcrumbs("X:\\1.下载\\组图")).toEqual([
      { label: "X:\\", path: "X:\\" },
      { label: "1.下载", path: "X:\\1.下载" },
      { label: "组图", path: "X:\\1.下载\\组图" },
    ]);
  });

  it("computes collapsed breadcrumb count from left when overflowing", () => {
    expect(computeCollapsedCrumbCount([60, 80, 90], 260, 34)).toBe(0);
    expect(computeCollapsedCrumbCount([100, 100, 100, 100], 280, 36)).toBe(2);
    expect(computeCollapsedCrumbCount([80, 80, 320], 200, 36)).toBe(2);
    expect(computeCollapsedCrumbCount([320], 180, 36)).toBe(0);
  });

  it("places videos before images with distinct section headers", () => {
    const folders = [makeEntry({ name: "dir1", path: "X:\\a\\dir1", kind: "folder", ext: "" })];
    const videos = [makeEntry({ name: "v1.mp4", path: "X:\\a\\v1.mp4", kind: "video", ext: "mp4" })];
    const images = [makeEntry({ name: "p1.jpg", path: "X:\\a\\p1.jpg", kind: "image", ext: "jpg" })];

    const items = buildPaneVirtualItems({
      folders,
      otherFiles: [],
      videos,
      images,
      viewMode: "justified",
      folderViewMode: "details",
      foldersCollapsed: false,
      otherFilesCollapsed: false,
      videosCollapsed: false,
      imagesCollapsed: false,
      containerWidth: 1000,
      thumbSize: 200,
      gap: 4,
      extraFooterHeight: 0,
      groupByFolder: false,
    });

    const kinds = items.map((i) => i.kind);
    const vHeaderIdx = kinds.indexOf("video-section-header");
    const iHeaderIdx = kinds.indexOf("image-section-header");
    expect(vHeaderIdx).toBeGreaterThan(-1);
    expect(iHeaderIdx).toBeGreaterThan(vHeaderIdx);
  });

  it("纯视频列表隐藏分区条并让视频卡片顶格铺满", () => {
    const videos = [
      makeEntry({ name: "v1.mp4", path: "X:\\a\\v1.mp4", kind: "video", ext: "mp4" }),
      makeEntry({ name: "v2.mp4", path: "X:\\a\\v2.mp4", kind: "video", ext: "mp4" }),
    ];
    const base = {
      folders: [] as FileEntry[],
      otherFiles: [] as FileEntry[],
      videos,
      images: [] as FileEntry[],
      viewMode: "square" as const,
      folderViewMode: "details" as const,
      foldersCollapsed: false,
      otherFilesCollapsed: false,
      videosCollapsed: false,
      imagesCollapsed: false,
      containerWidth: 1000,
      thumbSize: 200,
      gap: 4,
      extraFooterHeight: 0,
      groupByFolder: false,
    };

    const items = buildPaneVirtualItems(base);
    expect(items.some((item) => item.kind === "video-section-header")).toBe(false);
    expect(items.some((item) => item.kind === "square-row")).toBe(true);

    // 分区条已隐藏时，旧的折叠状态不能把视频全部藏掉。
    const collapsed = buildPaneVirtualItems({ ...base, videosCollapsed: true });
    expect(collapsed.some((item) => item.kind === "video-section-header")).toBe(false);
    expect(collapsed.some((item) => item.kind === "square-row")).toBe(true);
  });

  it("merges recursive multi-folder videos into one continuous grid when not grouped", () => {
    const videos: FileEntry[] = [
      makeEntry({
        name: "a1.mp4",
        path: "X:\\root\\A\\a1.mp4",
        kind: "video",
        ext: "mp4",
        relative_dir: "A",
      }),
      makeEntry({
        name: "a2.mp4",
        path: "X:\\root\\A\\a2.mp4",
        kind: "video",
        ext: "mp4",
        relative_dir: "A",
      }),
      makeEntry({
        name: "b1.mp4",
        path: "X:\\root\\B\\b1.mp4",
        kind: "video",
        ext: "mp4",
        relative_dir: "B",
      }),
      makeEntry({
        name: "b2.mp4",
        path: "X:\\root\\B\\b2.mp4",
        kind: "video",
        ext: "mp4",
        relative_dir: "B",
      }),
    ];

    const base = {
      folders: [] as FileEntry[],
      otherFiles: [] as FileEntry[],
      videos,
      images: [] as FileEntry[],
      viewMode: "square" as const,
      folderViewMode: "details" as const,
      foldersCollapsed: false,
      otherFilesCollapsed: false,
      videosCollapsed: false,
      imagesCollapsed: false,
      containerWidth: 1000,
      thumbSize: 200,
      gap: 4,
      extraFooterHeight: 0,
    };

    // 聚合平铺：不插入任何子文件夹分组头，跨目录连续排成同一网格
    const flat = buildPaneVirtualItems({ ...base, groupByFolder: false });
    expect(flat.some((item) => item.kind === "group-header")).toBe(false);
    const flatRows = flat.filter((item) => item.kind === "square-row");
    expect(flatRows).toHaveLength(1);
    const flatNames = flatRows.flatMap((item) =>
      item.kind === "square-row" ? item.row.items.map((e) => e.name) : [],
    );
    expect(flatNames).toEqual(["a1.mp4", "a2.mp4", "b1.mp4", "b2.mp4"]);

    // 分组展示：A / B 各自一个分组头，条目顺序保持一致
    const grouped = buildPaneVirtualItems({ ...base, groupByFolder: true });
    const headers = grouped.filter((item) => item.kind === "group-header");
    expect(headers).toHaveLength(2);
    expect(
      headers.map((item) => (item.kind === "group-header" ? item.label : "")),
    ).toEqual(["A", "B"]);
    const groupedNames = grouped.flatMap((item) =>
      item.kind === "square-row" ? item.row.items.map((e) => e.name) : [],
    );
    expect(groupedNames).toEqual(["a1.mp4", "a2.mp4", "b1.mp4", "b2.mp4"]);
  });

  it("keeps same-folder videos adjacent when flat-rendering recursive results", () => {
    // 两个子文件夹存在同名 01.mp4：按名称裸排序会变成 dirA/01、dirB/01、dirA/02，
    // 这里必须验证排序阶段先按 relative_dir 聚集，聚合平铺只去掉分组标题。
    const entries: FileEntry[] = [
      makeEntry({
        name: "01.mp4",
        path: "X:\\root\\dirB\\01.mp4",
        kind: "video",
        ext: "mp4",
        relative_dir: "dirB",
      }),
      makeEntry({
        name: "02.mp4",
        path: "X:\\root\\dirA\\02.mp4",
        kind: "video",
        ext: "mp4",
        relative_dir: "dirA",
      }),
      makeEntry({
        name: "cover.jpg",
        path: "X:\\root\\dirA\\cover.jpg",
        kind: "image",
        ext: "jpg",
        relative_dir: "dirA",
      }),
      makeEntry({
        name: "01.mp4",
        path: "X:\\root\\dirA\\01.mp4",
        kind: "video",
        ext: "mp4",
        relative_dir: "dirA",
      }),
    ];

    // typeFilter="video" 严格剔除图片，同时按文件夹聚集排序。
    const sorted = sortAndFilterEntries(entries, "", "video", "name", "asc", true);
    expect(sorted.every((entry) => entry.kind === "video")).toBe(true);
    expect(sorted.map((entry) => entry.path)).toEqual([
      "X:\\root\\dirA\\01.mp4",
      "X:\\root\\dirA\\02.mp4",
      "X:\\root\\dirB\\01.mp4",
    ]);

    // 聚合平铺：不渲染 group-header，视频仍然按上面的顺序连续填满行。
    const items = buildPaneVirtualItems({
      folders: [],
      otherFiles: [],
      videos: sorted,
      images: [],
      viewMode: "square",
      folderViewMode: "details",
      foldersCollapsed: false,
      otherFilesCollapsed: false,
      videosCollapsed: false,
      imagesCollapsed: false,
      containerWidth: 1000,
      thumbSize: 200,
      gap: 4,
      extraFooterHeight: 0,
      groupByFolder: false,
    });

    expect(items.some((item) => item.kind === "group-header")).toBe(false);
    const rowPaths = items.flatMap((item) =>
      item.kind === "square-row" ? item.row.items.map((entry) => entry.path) : [],
    );
    expect(rowPaths).toEqual([
      "X:\\root\\dirA\\01.mp4",
      "X:\\root\\dirA\\02.mp4",
      "X:\\root\\dirB\\01.mp4",
    ]);
  });

  it("scales folder cover row height by cover aspect", () => {
    const folders = [makeEntry({ name: "dir1", path: "X:\\a\\dir1", kind: "folder", ext: "" })];
    const base = {
      folders,
      otherFiles: [] as FileEntry[],
      videos: [] as FileEntry[],
      images: [] as FileEntry[],
      viewMode: "square" as const,
      folderViewMode: "cards" as const,
      foldersCollapsed: false,
      otherFilesCollapsed: false,
      videosCollapsed: false,
      imagesCollapsed: false,
      containerWidth: 1000,
      thumbSize: 200,
      gap: 4,
      extraFooterHeight: 0,
      groupByFolder: false,
      folderCardWidth: 200,
      folderCardGap: 10,
    };
    const rowHeight = (items: ReturnType<typeof buildPaneVirtualItems>) => {
      const row = items.find((item) => item.kind === "folder-cover-row");
      return row?.height;
    };

    // 不传比例时保持老行为（0.78）
    expect(rowHeight(buildPaneVirtualItems(base))).toBe(Math.round(200 * 0.78) + 10);
    expect(
      rowHeight(
        buildPaneVirtualItems({ ...base, folderCoverAspect: "standard" }),
      ),
    ).toBe(Math.round(200 * 0.78) + 10);
    expect(
      rowHeight(buildPaneVirtualItems({ ...base, folderCoverAspect: "wide" })),
    ).toBe(Math.round(200 * 0.56) + 10);
    expect(
      rowHeight(
        buildPaneVirtualItems({ ...base, folderCoverAspect: "square" }),
      ),
    ).toBe(200 + 10);
    expect(
      rowHeight(buildPaneVirtualItems({ ...base, folderCoverAspect: "tall" })),
    ).toBe(Math.round(200 * 1.33) + 10);
    // 行高不随间距以外的图块数量变化：比例变化时行高与 CSS 变量口径一致
    expect(folderCollageHeight(190)).toBe(Math.round(190 * 0.78));
    expect(folderCollageHeight(190, "tall")).toBe(Math.round(190 * 1.33));
  });

  it("sorts folders first and filters by search query", () => {
    const entries: FileEntry[] = [
      makeEntry({ name: "b.jpg", path: "X:\\b.jpg", kind: "image" }),
      makeEntry({ name: "a_dir", path: "X:\\a_dir", kind: "folder" }),
      makeEntry({ name: "a.jpg", path: "X:\\a.jpg", kind: "image" }),
    ];
    const filtered = sortAndFilterEntries(entries, ".jpg", "all", "name", "asc");
    expect(filtered.map((e) => e.name)).toEqual(["a.jpg", "b.jpg"]);
  });
});
