import { t } from "./i18n";
import type {
  FileEntry,
  FolderCoverAspect,
  FolderStat,
  FolderViewMode,
  SortField,
  SortOrder,
  TypeFilter,
} from "../types/fs";
import { FOLDER_COVER_ASPECT_RATIO } from "../types/fs";

export interface SquareRow {
  rowIndex: number;
  items: FileEntry[];
  tileSize: number;
  rowHeight: number;
}

export interface JustifiedTile {
  entry: FileEntry;
  width: number;
  height: number;
}

export interface JustifiedRow {
  rowIndex: number;
  items: JustifiedTile[];
  rowHeight: number;
}

const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

export function naturalCompare(a: string, b: string): number {
  return collator.compare(a, b);
}

export function sortAndFilterEntries(
  entries: FileEntry[],
  searchQuery: string,
  typeFilter: TypeFilter,
  sortField: SortField,
  sortOrder: SortOrder,
  groupByFolder = false,
  folderStats?: Record<string, FolderStat>,
): FileEntry[] {
  const q = searchQuery.trim().toLowerCase();

  const filtered = entries.filter((entry) => {
    if (typeFilter !== "all" && entry.kind !== typeFilter) {
      return false;
    }
    if (q) {
      const nameMatch = entry.name.toLowerCase().includes(q);
      const dirMatch = entry.relative_dir
        ? entry.relative_dir.toLowerCase().includes(q)
        : false;
      if (!nameMatch && !dirMatch) return false;
    }
    return true;
  });

  const dirMultiplier = sortOrder === "asc" ? 1 : -1;

  return filtered.sort((a, b) => {
    if (groupByFolder) {
      const dirCmp = naturalCompare(a.relative_dir ?? "", b.relative_dir ?? "");
      if (dirCmp !== 0) return dirCmp;
    }

    const aDir = a.kind === "folder";
    const bDir = b.kind === "folder";
    if (aDir !== bDir) {
      return aDir ? -1 : 1;
    }

    let cmp = 0;
    switch (sortField) {
      case "name":
        cmp = naturalCompare(a.name, b.name);
        break;
      case "created":
        cmp = a.created_ms - b.created_ms;
        break;
      case "modified":
        cmp = a.modified_ms - b.modified_ms;
        break;
      case "size": {
        const sizeA =
          a.kind === "folder" ? (folderStats?.[a.path]?.size ?? a.size) : a.size;
        const sizeB =
          b.kind === "folder" ? (folderStats?.[b.path]?.size ?? b.size) : b.size;
        cmp = sizeA - sizeB;
        break;
      }
      case "kind":
        cmp = a.kind.localeCompare(b.kind) || a.ext.localeCompare(b.ext);
        break;
    }

    if (cmp === 0) {
      cmp = naturalCompare(a.name, b.name);
    }
    return cmp * dirMultiplier;
  });
}

export function computeSquareRows(
  items: FileEntry[],
  containerWidth: number,
  targetSize: number,
  gap: number,
  extraFooterHeight = 0,
): SquareRow[] {
  if (items.length === 0 || containerWidth <= 0) return [];

  const cols = Math.max(1, Math.floor((containerWidth + gap) / (targetSize + gap)));
  const tileSize = Math.max(64, Math.floor((containerWidth - gap * (cols - 1)) / cols));
  const rowHeight = tileSize + extraFooterHeight;

  const rows: SquareRow[] = [];
  for (let i = 0; i < items.length; i += cols) {
    rows.push({
      rowIndex: rows.length,
      items: items.slice(i, i + cols),
      tileSize,
      rowHeight,
    });
  }
  return rows;
}

export function computeJustifiedRows(
  items: FileEntry[],
  containerWidth: number,
  targetRowHeight: number,
  gap: number,
  extraFooterHeight = 0,
  naturalDims?: Record<string, [number, number]>,
): JustifiedRow[] {
  if (items.length === 0 || containerWidth <= 0) return [];

  const rows: JustifiedRow[] = [];
  let current: Array<{ entry: FileEntry; aspect: number }> = [];
  let aspectSum = 0;

  for (const entry of items) {
    const override = naturalDims?.[entry.path];
    const w = override ? override[0] : entry.width;
    const h = override ? override[1] : entry.height;
    const rawAspect = w && h && h > 0 ? w / h : 4 / 3;
    const aspect = Math.max(0.35, Math.min(3.5, rawAspect));
    current.push({ entry, aspect });
    aspectSum += aspect;

    const totalGaps = gap * (current.length - 1);
    const naturalWidth = aspectSum * targetRowHeight + totalGaps;

    if (naturalWidth >= containerWidth) {
      const exactHeight = Math.max(
        72,
        Math.round((containerWidth - totalGaps) / aspectSum),
      );
      const tiles: JustifiedTile[] = current.map((c) => ({
        entry: c.entry,
        width: Math.max(40, Math.round(c.aspect * exactHeight)),
        height: exactHeight,
      }));

      // Absorb rounding delta on last tile so row aligns flush
      const usedWidth =
        tiles.reduce((acc, t) => acc + t.width, 0) + totalGaps;
      const delta = Math.floor(containerWidth) - usedWidth;
      if (tiles.length > 0 && Math.abs(delta) <= tiles.length * 2) {
        tiles[tiles.length - 1].width += delta;
      }

      rows.push({
        rowIndex: rows.length,
        items: tiles,
        rowHeight: exactHeight + extraFooterHeight,
      });
      current = [];
      aspectSum = 0;
    }
  }

  // Final incomplete row: keep targetRowHeight without over-stretching
  if (current.length > 0) {
    const tiles: JustifiedTile[] = current.map((c) => ({
      entry: c.entry,
      width: Math.max(40, Math.round(c.aspect * targetRowHeight)),
      height: targetRowHeight,
    }));
    rows.push({
      rowIndex: rows.length,
      items: tiles,
      rowHeight: targetRowHeight + extraFooterHeight,
    });
  }

  return rows;
}

export type GalleryVirtualItem =
  | {
      kind: "group-header";
      key: string;
      label: string;
      folderPath: string;
      count: number;
      totalSize: number;
      paths: string[];
      height: number;
    }
  | { kind: "square-row"; key: string; row: SquareRow; height: number }
  | { kind: "justified-row"; key: string; row: JustifiedRow; height: number };

export function getParentDir(filePath: string): string {
  const idx = Math.max(filePath.lastIndexOf("\\"), filePath.lastIndexOf("/"));
  if (idx < 0) return "";
  const dir = filePath.slice(0, idx);
  return /^[A-Za-z]:$/.test(dir) ? `${dir}\\` : dir;
}

export function buildGalleryVirtualItems(
  images: FileEntry[],
  mode: "square" | "justified",
  containerWidth: number,
  targetSize: number,
  gap: number,
  extraFooterHeight: number,
  groupByFolder: boolean,
  naturalDims?: Record<string, [number, number]>,
  keyPrefix = "",
): GalleryVirtualItem[] {
  if (images.length === 0 || containerWidth <= 0) return [];

  if (!groupByFolder) {
    if (mode === "square") {
      return computeSquareRows(
        images,
        containerWidth,
        targetSize,
        gap,
        extraFooterHeight,
      ).map((row) => ({
        kind: "square-row",
        key: `${keyPrefix}sq_${row.rowIndex}`,
        row,
        height: row.rowHeight,
      }));
    }
    return computeJustifiedRows(
      images,
      containerWidth,
      targetSize,
      gap,
      extraFooterHeight,
      naturalDims,
    ).map((row) => ({
      kind: "justified-row",
      key: `${keyPrefix}jf_${row.rowIndex}`,
      row,
      height: row.rowHeight,
    }));
  }

  // Group consecutive images by relative_dir
  const groups: Array<{ relDir: string; items: FileEntry[] }> = [];
  for (const img of images) {
    const rel = img.relative_dir ?? "";
    const last = groups[groups.length - 1];
    if (last && last.relDir === rel) {
      last.items.push(img);
    } else {
      groups.push({ relDir: rel, items: [img] });
    }
  }

  const out: GalleryVirtualItem[] = [];
  groups.forEach((group, gIdx) => {
    const folderPath = getParentDir(group.items[0].path);
    const label = group.relDir || t("common.currentFolder");
    const totalSize = group.items.reduce((acc, i) => acc + i.size, 0);
    out.push({
      kind: "group-header",
      key: `${keyPrefix}gh_${gIdx}_${label}`,
      label,
      folderPath,
      count: group.items.length,
      totalSize,
      paths: group.items.map((i) => i.path),
      height: 38,
    });

    if (mode === "square") {
      const rows = computeSquareRows(
        group.items,
        containerWidth,
        targetSize,
        gap,
        extraFooterHeight,
      );
      for (const row of rows) {
        out.push({
          kind: "square-row",
          key: `${keyPrefix}sq_${gIdx}_${row.rowIndex}`,
          row,
          height: row.rowHeight,
        });
      }
    } else {
      const rows = computeJustifiedRows(
        group.items,
        containerWidth,
        targetSize,
        gap,
        extraFooterHeight,
        naturalDims,
      );
      for (const row of rows) {
        out.push({
          kind: "justified-row",
          key: `${keyPrefix}jf_${gIdx}_${row.rowIndex}`,
          row,
          height: row.rowHeight,
        });
      }
    }
  });

  return out;
}

export type PaneVirtualItem =
  | {
      kind: "folder-section-header";
      key: string;
      count: number;
      collapsed: boolean;
      height: number;
    }
  | { kind: "folder-table-header"; key: string; height: number }
  | { kind: "folder-details-row"; key: string; entry: FileEntry; even: boolean; height: number }
  | { kind: "folder-cover-row"; key: string; items: FileEntry[]; cols: number; height: number }
  | { kind: "folder-compact-row"; key: string; items: FileEntry[]; cols: number; height: number }
  | {
      kind: "other-section-header";
      key: string;
      count: number;
      collapsed: boolean;
      height: number;
    }
  | {
      kind: "other-group-header";
      key: string;
      label: string;
      folderPath: string;
      count: number;
      totalSize: number;
      paths: string[];
      height: number;
    }
  | { kind: "other-file-row"; key: string; items: FileEntry[]; cols: number; height: number }
  | {
      kind: "video-section-header";
      key: string;
      count: number;
      collapsed: boolean;
      hasImageSectionBelow: boolean;
      height: number;
    }
  | {
      kind: "image-section-header";
      key: string;
      count: number;
      collapsed: boolean;
      hasSectionAbove: boolean;
      height: number;
    }
  | GalleryVirtualItem;

/** 文件夹封面卡片封面区高度：卡片宽 × 比例系数（缺省 standard，保持老行为） */
export function folderCollageHeight(
  cardWidth: number,
  aspect?: FolderCoverAspect,
): number {
  return Math.round(cardWidth * FOLDER_COVER_ASPECT_RATIO[aspect ?? "standard"]);
}

export function buildPaneVirtualItems(params: {
  folders: FileEntry[];
  otherFiles: FileEntry[];
  videos: FileEntry[];
  images: FileEntry[];
  viewMode: "square" | "justified";
  folderViewMode: FolderViewMode;
  foldersCollapsed: boolean;
  otherFilesCollapsed: boolean;
  videosCollapsed: boolean;
  imagesCollapsed: boolean;
  containerWidth: number;
  thumbSize: number;
  gap: number;
  extraFooterHeight: number;
  groupByFolder: boolean;
  folderRowHeight?: number;
  folderCardWidth?: number;
  folderCardGap?: number;
  folderCoverAspect?: FolderCoverAspect;
  naturalDims?: Record<string, [number, number]>;
}): PaneVirtualItem[] {
  const {
    folders,
    otherFiles,
    videos,
    images,
    viewMode,
    folderViewMode,
    foldersCollapsed,
    otherFilesCollapsed,
    videosCollapsed,
    imagesCollapsed,
    containerWidth,
    thumbSize,
    gap,
    extraFooterHeight,
    groupByFolder,
    folderRowHeight = 34,
    folderCardWidth = 190,
    folderCardGap = 12,
    folderCoverAspect,
    naturalDims,
  } = params;

  const out: PaneVirtualItem[] = [];
  const hasOtherContent =
    otherFiles.length > 0 || videos.length > 0 || images.length > 0;

  if (folders.length > 0) {
    if (hasOtherContent) {
      out.push({
        kind: "folder-section-header",
        key: "fsh",
        count: folders.length,
        collapsed: foldersCollapsed,
        height: 28,
      });
    }

    if (!hasOtherContent || !foldersCollapsed) {
      if (folderViewMode === "details") {
        out.push({ kind: "folder-table-header", key: "fth", height: 30 });
        folders.forEach((entry, idx) => {
          out.push({
            kind: "folder-details-row",
            key: `fdr_${entry.path}`,
            entry,
            even: idx % 2 === 1,
            height: folderRowHeight,
          });
        });
      } else if (folderViewMode === "cards") {
        const cols = Math.max(
          1,
          Math.floor(
            (containerWidth + folderCardGap) / (folderCardWidth + folderCardGap),
          ),
        );
        const collageH = folderCollageHeight(folderCardWidth, folderCoverAspect);
        const rowH = collageH + folderCardGap;
        for (let i = 0; i < folders.length; i += cols) {
          out.push({
            kind: "folder-cover-row",
            key: `fcr_${i}`,
            items: folders.slice(i, i + cols),
            cols,
            height: rowH,
          });
        }
      } else {
        const cols = Math.max(1, Math.floor((containerWidth + 6) / (194 + 6)));
        const compactRowH = Math.max(36, folderRowHeight + 4);
        for (let i = 0; i < folders.length; i += cols) {
          out.push({
            kind: "folder-compact-row",
            key: `fcmp_${i}`,
            items: folders.slice(i, i + cols),
            cols,
            height: compactRowH,
          });
        }
      }
    }
  }

  if (otherFiles.length > 0) {
    out.push({
      kind: "other-section-header",
      key: "osh",
      count: otherFiles.length,
      collapsed: otherFilesCollapsed,
      height: 34,
    });

    if (!otherFilesCollapsed) {
      const cols = Math.max(1, Math.floor((containerWidth + 7) / (200 + 7)));
      if (!groupByFolder) {
        for (let i = 0; i < otherFiles.length; i += cols) {
          out.push({
            kind: "other-file-row",
            key: `ofr_${i}`,
            items: otherFiles.slice(i, i + cols),
            cols,
            height: 54,
          });
        }
      } else {
        const groups: Array<{
          label: string;
          folderPath: string;
          items: FileEntry[];
          totalSize: number;
        }> = [];
        for (const item of otherFiles) {
          const rel = item.relative_dir ?? "";
          const last = groups[groups.length - 1];
          if (last && last.label === rel) {
            last.items.push(item);
            last.totalSize += item.size;
          } else {
            groups.push({
              label: rel || t("common.currentFolder"),
              folderPath: getParentDir(item.path),
              items: [item],
              totalSize: item.size,
            });
          }
        }
        groups.forEach((group, gIdx) => {
          out.push({
            kind: "other-group-header",
            key: `ogh_${gIdx}_${group.label}`,
            label: group.label,
            folderPath: group.folderPath,
            count: group.items.length,
            totalSize: group.totalSize,
            paths: group.items.map((i) => i.path),
            height: 40,
          });
          for (let i = 0; i < group.items.length; i += cols) {
            out.push({
              kind: "other-file-row",
              key: `ofr_${gIdx}_${i}`,
              items: group.items.slice(i, i + cols),
              cols,
              height: 54,
            });
          }
        });
      }
    }
  }

  if (videos.length > 0) {
    // 纯视频目录 / 视频筛选：没有其他区块时隐藏多余的分区条，让卡片顶格铺满。
    const hasOtherSections =
      folders.length > 0 || otherFiles.length > 0 || images.length > 0;
    if (hasOtherSections) {
      out.push({
        kind: "video-section-header",
        key: "vsh",
        count: videos.length,
        collapsed: videosCollapsed,
        hasImageSectionBelow: images.length > 0,
        height: 38,
      });
    }
    if (!hasOtherSections || !videosCollapsed) {
      const videoGallery = buildGalleryVirtualItems(
        videos,
        viewMode,
        containerWidth,
        thumbSize,
        gap,
        extraFooterHeight,
        groupByFolder,
        naturalDims,
        "vid_",
      );
      for (const item of videoGallery) {
        out.push(item);
      }
    }
  }

  if (images.length > 0) {
    const hasSectionAbove =
      videos.length > 0 || folders.length > 0 || otherFiles.length > 0;
    if (videos.length > 0) {
      out.push({
        kind: "image-section-header",
        key: "ish",
        count: images.length,
        collapsed: imagesCollapsed,
        hasSectionAbove,
        height: 44,
      });
    }
    if (videos.length === 0 || !imagesCollapsed) {
      const imageGallery = buildGalleryVirtualItems(
        images,
        viewMode,
        containerWidth,
        thumbSize,
        gap,
        extraFooterHeight,
        groupByFolder,
        naturalDims,
        "img_",
      );
      for (const item of imageGallery) {
        out.push(item);
      }
    }
  }

  return out;
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB", "PB", "EB"];
  const idx = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024)),
  );
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatDate(ms: number): string {
  if (!ms) return "";
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

export function getBaseName(path: string): string {
  const normalized = path.replace(/[\\/]+$/, "");
  if (/^[A-Za-z]:$/.test(normalized)) {
    return `${normalized}\\`;
  }
  const idx = Math.max(normalized.lastIndexOf("\\"), normalized.lastIndexOf("/"));
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

export function splitBreadcrumbs(path: string): Array<{ label: string; path: string }> {
  if (!path) return [];
  const trimmed = path.replace(/[\\/]+$/, "");
  if (/^[A-Za-z]:$/.test(trimmed)) {
    return [{ label: `${trimmed}\\`, path: `${trimmed}\\` }];
  }
  const sep = path.includes("\\") ? "\\" : "/";
  const parts = trimmed.split(/[\\/]+/).filter(Boolean);
  const crumbs: Array<{ label: string; path: string }> = [];

  parts.forEach((part, idx) => {
    if (idx === 0 && /^[A-Za-z]:$/.test(part)) {
      crumbs.push({ label: `${part}\\`, path: `${part}\\` });
    } else if (idx === 0 && path.startsWith("/")) {
      crumbs.push({ label: part, path: `/${part}` });
    } else {
      const prev = crumbs[crumbs.length - 1]?.path ?? "";
      const joined = prev.endsWith(sep) ? `${prev}${part}` : `${prev}${sep}${part}`;
      crumbs.push({ label: part, path: joined });
    }
  });

  return crumbs;
}

/**
 * 计算地址栏面包屑需要从左侧折叠的层级数（参考 Windows 文件资源管理器）：
 * - 所有段都放得下时返回 0（不显示折叠按钮）；
 * - 放不下时为「«」折叠按钮预留 overflowBtnWidth，从最右侧当前目录向左尽可能多保留可见段，
 *   始终至少保留最后 1 段（当前目录），避免地址栏溢出。
 */
export function computeCollapsedCrumbCount(
  crumbWidths: readonly number[],
  availableWidth: number,
  overflowBtnWidth = 34,
): number {
  const count = crumbWidths.length;
  if (count <= 1 || availableWidth <= 0) return 0;

  let total = 0;
  for (let i = 0; i < count; i++) {
    total += crumbWidths[i];
  }
  if (total <= availableWidth) return 0;

  const budget = Math.max(0, availableWidth - overflowBtnWidth);
  let used = crumbWidths[count - 1];
  let visibleCount = 1;
  for (let i = count - 2; i >= 0; i--) {
    if (used + crumbWidths[i] <= budget) {
      used += crumbWidths[i];
      visibleCount += 1;
    } else {
      break;
    }
  }
  return count - visibleCount;
}
