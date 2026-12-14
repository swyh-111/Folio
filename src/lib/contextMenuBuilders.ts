import type { ContextMenuItem } from "../components/ContextMenu";
import {
  DRIVE_TAG_LABELS,
  type AdMarker,
  type AppSettings,
  type ClipboardState,
  type DriveTag,
  type ExplorerTab,
  type FileEntry,
  type ToastMessage,
} from "../types/fs";
import { formatBytes, getBaseName, getParentDir } from "./layout";
import { isDriveRootPath } from "./pathScope";
import { isSameRecentPath } from "./recentFolders";
import { t } from "./i18n";

type ToastTone = ToastMessage["tone"];

/**
 * 右键菜单构建所需的只读快照与动作集合。
 * App 每次右键时传入当前渲染的快照，构建器本身不持有 React 状态。
 */
export interface ContextMenuRuntime {
  activePath: string;
  settings: AppSettings;
  pinnedFolders: string[];
  pinnedDestinations: string[];
  recentDestinations: string[];
  recentFolders: string[];
  clipboard: ClipboardState | null;
  adMarkers: AdMarker[];
  selectedPaths: Set<string>;
  selectedTotalSize: number;
  visibleEntries: FileEntry[];
  tabs: ExplorerTab[];

  performMove: (paths: string[], destDir: string) => void;
  performCopy: (paths: string[], destDir: string) => void;
  performDelete: (paths: string[], permanent: boolean) => void;
  pickFolder: (title: string) => Promise<string | null>;
  setClipboard: (state: ClipboardState) => void;
  pushToast: (text: string, tone?: ToastTone) => void;
  openNewTab: (path: string, parent?: string) => void;
  navigateTo: (path: string, root: string) => void;
  togglePinFolder: (path: string) => void;
  togglePinDestination: (path: string) => void;
  removeRecentFolder: (path: string) => void;
  openEntry: (entry: FileEntry) => void;
  addAdMarker: (name: string) => void;
  removeAdMarker: (pattern: string) => void;
  updateSettings: (patch: Partial<AppSettings>) => void;
  refreshAll: () => void;
  revealInExplorer: (path: string) => void;
  /** 弹出 Windows 原生右键菜单（含 7-Zip 等第三方扩展项） */
  showWindowsContextMenu?: (paths: string[], extended?: boolean) => void;
  openWithDefaultApp: (path: string) => void;
  pasteToActive: () => void;
  duplicateTab: (id: string) => void;
  closeTab: (id: string) => void;
  closeOtherTabs: (id: string) => void;
  closeTabsToRight: (id: string) => void;
  requestNewFolder: (parentDir: string, moveAfterPaths?: string[]) => void;
  requestRename: (paths: string[]) => void;
  requestTag: (path: string, name: string) => void;
  /** 重新随机抽取这些文件夹的封面 */
  refreshFolderCovers?: (paths: string[]) => void;
  /** 在 Folio 内隐藏这些路径 */
  hidePaths?: (paths: string[]) => void;
  /** 取消在 Folio 内隐藏这些路径 */
  unhidePaths?: (paths: string[]) => void;
  isPathAppHidden?: (path: string) => boolean;
}

/** 「隐藏 / 取消隐藏」：全部已隐藏时提供取消，否则统一隐藏（已隐藏的由执行方跳过）。 */
function buildHideItem(
  ctx: ContextMenuRuntime,
  paths: string[],
  anchorName: string,
): ContextMenuItem {
  const multi = paths.length > 1;
  const allHidden = paths.every((path) => ctx.isPathAppHidden?.(path) === true);
  if (allHidden) {
    return {
      label: multi ? t("menu.unhideCount", { count: paths.length }) : t("menu.unhide"),
      onClick: () => {
        ctx.unhidePaths?.(paths);
        ctx.pushToast(
          multi
            ? t("menu.toast.unhiddenCount", { count: paths.length })
            : t("menu.toast.unhiddenOne", { name: anchorName }),
          "success",
        );
      },
    };
  }
  return {
    label: multi ? t("menu.hideCount", { count: paths.length }) : t("menu.hide"),
    title: t("menu.hideTitle"),
    onClick: () => {
      ctx.hidePaths?.(paths);
      ctx.pushToast(
        multi
          ? t("menu.toast.hiddenCount", { count: paths.length })
          : t("menu.toast.hiddenOne", { name: anchorName }),
        "info",
      );
    },
  };
}

function buildRefreshCoverItem(paths: string[], refresh: (paths: string[]) => void): ContextMenuItem {
  return {
    label:
      paths.length > 1
        ? t("menu.refreshCoverCount", { count: paths.length })
        : t("menu.refreshCover"),
    onClick: () => refresh(paths),
  };
}

function selectionHeader(
  selected: string[],
  selectedTotalSize: number,
): ContextMenuItem | null {
  if (selected.length <= 1) return null;
  return {
    header: true,
    label: t("menu.selectionHeader", {
      count: selected.length,
      size: selectedTotalSize > 0 ? ` · ${formatBytes(selectedTotalSize)}` : "",
    }),
    title: t("menu.selectionHeaderTitle"),
  };
}

/** 「移动到 / 复制到」二级菜单：固定目标（★）+ 最近目标（去重、最多 6 个）+ 选择文件夹 */
export function buildDestinationSubmenu(
  ctx: ContextMenuRuntime,
  paths: string[],
  kind: "move" | "copy",
): ContextMenuItem[] {
  const items: ContextMenuItem[] = [];
  const seen = new Set<string>();
  const runTo = (destDir: string) => {
    if (kind === "move") ctx.performMove(paths, destDir);
    else ctx.performCopy(paths, destDir);
  };

  for (const dest of ctx.pinnedDestinations) {
    if (!dest || seen.has(dest)) continue;
    seen.add(dest);
    items.push({
      label: `★ ${getBaseName(dest) || dest}`,
      title: t("menu.fixedTarget", { path: dest }),
      onClick: () => runTo(dest),
    });
  }
  let recentAdded = 0;
  for (const dest of ctx.recentDestinations) {
    if (!dest || seen.has(dest)) continue;
    if (recentAdded >= 6) break;
    seen.add(dest);
    recentAdded += 1;
    items.push({
      label: getBaseName(dest) || dest,
      title: dest,
      onClick: () => runTo(dest),
    });
  }
  items.push({
    label: t("menu.pickDest"),
    dividerBefore: items.length > 0,
    onClick: async () => {
      const dest = await ctx.pickFolder(
        kind === "move" ? t("menu.pickMoveDest") : t("menu.pickCopyDest"),
      );
      if (dest) runTo(dest);
    },
  });
  return items;
}

function lowerAdName(name: string): string {
  return name.trim().toLowerCase();
}

function adMarkerMatchesName(marker: AdMarker, lowerName: string): boolean {
  return marker.contains
    ? lowerName.includes(marker.pattern)
    : lowerName === marker.pattern;
}

/** 找到命中该名称的第一条标记（与广告识别结果使用同一套匹配规则）。 */
function findAdMarker(
  markers: AdMarker[],
  name: string,
): AdMarker | undefined {
  const lower = lowerAdName(name);
  if (!lower) return undefined;
  return markers.find((marker) => adMarkerMatchesName(marker, lower));
}

/**
 * 找到命中该名称的全部标记。取消时必须逐条移除，否则可能删掉一条后
 * 仍被另一条（例如同时存在精确标记与包含标记）命中。
 */
function findAdMarkers(markers: AdMarker[], name: string): AdMarker[] {
  const lower = lowerAdName(name);
  if (!lower) return [];
  return markers.filter((marker) => adMarkerMatchesName(marker, lower));
}

/**
 * 广告标记开关：单选 / 非选中目标沿用原来的单项语义；多选时只保留这一个
 * 入口：只要有未标记项就补齐；仅在全部已标记时才提供批量取消。
 */
function buildAdToggleItemForNames(
  ctx: ContextMenuRuntime,
  names: string[],
  anchorName: string,
): ContextMenuItem {
  const multi = names.length > 1;
  const remove = names.every((name) => findAdMarker(ctx.adMarkers, name) !== undefined);

  if (remove) {
    const patterns = new Set<string>();
    let affected = 0;
    for (const name of names) {
      const matched = findAdMarkers(ctx.adMarkers, name);
      if (matched.length > 0) affected += 1;
      for (const marker of matched) patterns.add(marker.pattern);
    }
    return {
      label: multi
        ? t("menu.ad.unmarkSelected", { count: names.length })
        : t("menu.ad.unmark"),
      title: multi
        ? t("menu.ad.unmarkSelectedTitle")
        : t("menu.ad.unmarkTitle"),
      onClick: () => {
        for (const pattern of patterns) ctx.removeAdMarker(pattern);
        if (multi) {
          ctx.pushToast(
            t("menu.toast.adUnmarkedSelected", { count: affected }),
            "info",
          );
        } else {
          ctx.pushToast(
            t("menu.toast.adUnmarkedOne", { name: anchorName }),
            "info",
          );
        }
      },
    };
  }

  // 同一文件名可能出现在多个目录：只登记一次，避免重复写入标记。
  const pending = new Map<string, string>();
  for (const name of names) {
    const key = lowerAdName(name);
    if (key && !findAdMarker(ctx.adMarkers, name) && !pending.has(key)) {
      pending.set(key, name);
    }
  }
  return {
    label: multi
      ? t("menu.ad.markSelected", { count: names.length })
      : t("menu.ad.mark"),
    title: multi ? t("menu.ad.markSelectedTitle") : t("menu.ad.markTitle"),
    onClick: () => {
      for (const name of pending.values()) ctx.addAdMarker(name);
      if (multi) {
        ctx.pushToast(
          t("menu.toast.adMarkedSelected", { count: pending.size }),
          "success",
        );
      } else {
        ctx.pushToast(
          t("menu.toast.adMarkedOne", { name: anchorName }),
          "success",
        );
      }
    },
  };
}

/** 文件与文件夹统一支持：单个名称的广告标记开关。 */
function buildAdToggleItem(
  ctx: ContextMenuRuntime,
  name: string,
): ContextMenuItem {
  return buildAdToggleItemForNames(ctx, [name], name);
}

/**
 * 复制 / 剪切 / 移动到：条目与空白处右键共用，
 * 避免两套菜单在批量操作上产生行为差异。
 */
function buildTransferItems(
  ctx: ContextMenuRuntime,
  paths: string[],
  leadingDivider: boolean,
): ContextMenuItem[] {
  const multi = paths.length > 1;
  return [
    {
      label: multi
        ? t("menu.copyCount", { count: paths.length })
        : t("menu.copy"),
      hint: "Ctrl+C",
      dividerBefore: leadingDivider,
      onClick: () => {
        ctx.setClipboard({ mode: "copy", paths });
        ctx.pushToast(t("menu.toast.copied", { count: paths.length }), "info");
      },
    },
    {
      label: multi ? t("menu.cutCount", { count: paths.length }) : t("menu.cut"),
      hint: "Ctrl+X",
      onClick: () => {
        ctx.setClipboard({ mode: "cut", paths });
        ctx.pushToast(t("menu.toast.cut", { count: paths.length }), "info");
      },
    },
    {
      label: t("menu.copyTo"),
      submenu: buildDestinationSubmenu(ctx, paths, "copy"),
    },
    {
      label: t("menu.moveTo"),
      submenu: buildDestinationSubmenu(ctx, paths, "move"),
    },
  ];
}

function buildRenameItem(
  ctx: ContextMenuRuntime,
  paths: string[],
): ContextMenuItem {
  return {
    label:
      paths.length > 1
        ? t("menu.renameBatch", { count: paths.length })
        : t("menu.rename"),
    hint: "F2",
    dividerBefore: true,
    onClick: () => ctx.requestRename(paths),
  };
}

function buildDeleteItems(
  ctx: ContextMenuRuntime,
  paths: string[],
): ContextMenuItem[] {
  return [
    {
      label: t("menu.recycle"),
      hint: "Del",
      danger: true,
      dividerBefore: true,
      onClick: () => ctx.performDelete(paths, false),
    },
  ];
}

/** 复制文件 / 文件夹名称（多选时每行一个），不修改系统文件剪贴板。 */
function buildCopyNameItem(
  ctx: ContextMenuRuntime,
  names: string[],
): ContextMenuItem {
  return {
    label: t("menu.copyName"),
    onClick: () => {
      const text = names.join("\n");
      void navigator.clipboard
        .writeText(text)
        .then(() => {
          ctx.pushToast(
            t("menu.toast.nameCopied", { count: names.length }),
            "info",
          );
        })
        .catch(() => undefined);
    },
  };
}

/** 普通文件 / 文件夹条目右键菜单（含多选批量操作）。 */
export function buildEntryContextMenu(
  ctx: ContextMenuRuntime,
  entry: FileEntry,
): ContextMenuItem[] {
  const selected = Array.from(ctx.selectedPaths);
  const paths = ctx.selectedPaths.has(entry.path) ? selected : [entry.path];
  const items: ContextMenuItem[] = [];

  const header = selectionHeader(paths, ctx.selectedTotalSize);
  if (header) items.push(header);

  // 1) 文件夹仍保留「在新标签页中打开」；打开 / 预览与系统默认程序入口已移除。
  if (entry.kind === "folder") {
    items.push({
      label: t("menu.openNewTab"),
      onClick: () => ctx.openNewTab(entry.path, entry.path),
    });
  }

  // 递归 / 筛选结果可能来自子目录：提供直接进入其所在文件夹的入口。
  const containingDir = getParentDir(entry.path);
  const sameDir =
    containingDir.replace(/[\\/]+$/, "").toLowerCase() ===
    ctx.activePath.replace(/[\\/]+$/, "").toLowerCase();
  if (containingDir && !sameDir) {
    items.push({
      label: t("menu.openContainingFolder"),
      onClick: () => ctx.navigateTo(containingDir, containingDir),
    });
  }

  // 2) 复制 / 剪切 / 移动
  items.push(...buildTransferItems(ctx, paths, true));

  // 3) 名称 / 重命名 / 标签 / 广告标记
  items.push(
    buildCopyNameItem(
      ctx,
      paths.map((path) =>
        path === entry.path
          ? entry.name
          : (ctx.visibleEntries.find((item) => item.path === path)?.name ??
            getBaseName(path)),
      ),
    ),
  );
  items.push(buildRenameItem(ctx, paths));
  items.push({
    label: t("menu.editTags"),
    onClick: () => ctx.requestTag(entry.path, entry.name),
  });
  // 多选时同一个入口批量作用于全部选中项；非选中目标仍只作用于自身。
  const adTargetNames = paths.map((path) => {
    if (path === entry.path) return entry.name;
    return (
      ctx.visibleEntries.find((item) => item.path === path)?.name ??
      getBaseName(path)
    );
  });
  items.push(buildAdToggleItemForNames(ctx, adTargetNames, entry.name));

  if (entry.kind === "folder") {
    items.push({
      label: ctx.pinnedFolders.includes(entry.path)
        ? t("menu.unpinSidebar")
        : t("menu.pinSidebar"),
      onClick: () => ctx.togglePinFolder(entry.path),
    });
  }
  items.push({
    label: t("menu.reveal"),
    onClick: () => ctx.revealInExplorer(entry.path),
  });
  // 系统原生菜单：复用资源管理器的全部第三方扩展项（解压 / 上传网盘等）
  items.push({
    label: t("menu.windowsContextMenu"),
    hint: t("menu.windowsContextMenuHint"),
    onClick: () => ctx.showWindowsContextMenu?.(paths, false),
  });

  // 刷新封面：只作用于选中项里的文件夹（驱动器根目录没有封面）
  if (ctx.refreshFolderCovers) {
    const folderTargets = paths.filter((path) => {
      const isFolder =
        path === entry.path
          ? entry.kind === "folder"
          : ctx.visibleEntries.some((item) => item.path === path && item.kind === "folder");
      return isFolder && !isDriveRootPath(path);
    });
    if (folderTargets.length > 0) {
      items.push(buildRefreshCoverItem(folderTargets, ctx.refreshFolderCovers));
    }
  }

  if (ctx.hidePaths) {
    const hideTargets = paths.filter((path) => !isDriveRootPath(path));
    if (hideTargets.length > 0) {
      items.push(buildHideItem(ctx, hideTargets, entry.name));
    }
  }

  // 4) 删除
  items.push(...buildDeleteItems(ctx, paths));

  return items;
}

/** 侧边栏 / 主页的文件夹（含驱动器根目录）右键菜单。 */
export function buildFolderContextMenu(
  ctx: ContextMenuRuntime,
  folderPath: string,
): ContextMenuItem[] {
  const isPinned = ctx.pinnedFolders.includes(folderPath);
  const isDestPinned = ctx.pinnedDestinations.includes(folderPath);
  const isRecent = ctx.recentFolders.some((p) => isSameRecentPath(p, folderPath));
  const isDrive = isDriveRootPath(folderPath);
  const items: ContextMenuItem[] = [
    {
      label: t("menu.openNewTab"),
      onClick: () => ctx.openNewTab(folderPath, folderPath),
    },
    {
      label: t("menu.enterAsRoot"),
      onClick: () => ctx.navigateTo(folderPath, folderPath),
    },
    {
      label: isPinned ? t("menu.unpinFavorite") : t("menu.pinFavorite"),
      onClick: () => ctx.togglePinFolder(folderPath),
    },
    {
      label: isDestPinned ? t("menu.unpinDest") : t("menu.pinDest"),
      onClick: () => ctx.togglePinDestination(folderPath),
    },
    ...(isRecent
      ? [
          {
            label: t("menu.removeRecent"),
            onClick: () => ctx.removeRecentFolder(folderPath),
          },
        ]
      : []),
    {
      label: t("menu.editTags"),
      onClick: () => ctx.requestTag(folderPath, getBaseName(folderPath)),
    },
    buildCopyNameItem(ctx, [getBaseName(folderPath)]),
    // 驱动器根目录绝不参与广告标记，避免误删整盘
    ...(isDrive ? [] : [buildAdToggleItem(ctx, getBaseName(folderPath))]),
    {
      label: t("menu.reveal"),
      dividerBefore: true,
      onClick: () => ctx.revealInExplorer(folderPath),
    },
    {
      label: t("menu.windowsContextMenu"),
      hint: t("menu.windowsContextMenuHint"),
      onClick: () => ctx.showWindowsContextMenu?.([folderPath], false),
    },
    {
      label: t("menu.newSubfolder"),
      onClick: () => ctx.requestNewFolder(folderPath),
    },
    ...(isDrive || !ctx.refreshFolderCovers
      ? []
      : [buildRefreshCoverItem([folderPath], ctx.refreshFolderCovers)]),
    ...(isDrive || !ctx.hidePaths
      ? []
      : [buildHideItem(ctx, [folderPath], getBaseName(folderPath))]),
    ...(isDrive
      ? []
      : [
          {
            label: t("menu.renameDots"),
            onClick: () =>
              ctx.requestRename([folderPath]),
          },
          {
            label: t("menu.recycle"),
            danger: true,
            dividerBefore: true,
            onClick: () => ctx.performDelete([folderPath], false),
          },
        ]),
  ];

  // 驱动器根目录：给这一块盘分类，之后进入它会自动套用对应默认设置
  const driveMatch = /^([A-Za-z]):\\?$/.exec(folderPath.trim());
  if (driveMatch) {
    const key = `${driveMatch[1].toUpperCase()}:`;
    const current = ctx.settings.driveTags[key];
    const tagItems: ContextMenuItem[] = (
      Object.keys(DRIVE_TAG_LABELS) as DriveTag[]
    ).map((tag) => ({
      label: `${current === tag ? "✓ " : ""}${t(DRIVE_TAG_LABELS[tag])}`,
      onClick: () => {
        ctx.updateSettings({
          driveTags: { ...ctx.settings.driveTags, [key]: tag },
        });
        ctx.pushToast(
          t("menu.toast.driveTagged", {
            key,
            tag: t(DRIVE_TAG_LABELS[tag]),
          }),
          "success",
        );
      },
    }));
    if (current) {
      tagItems.push({
        dividerBefore: true,
        label: t("menu.clearDriveTag"),
        onClick: () => {
          const next = { ...ctx.settings.driveTags };
          delete next[key];
          ctx.updateSettings({ driveTags: next });
          ctx.pushToast(t("menu.toast.driveTagCleared", { key }), "info");
        },
      });
    }
    items.push({
      label: current
        ? t("menu.driveTagWith", { tag: t(DRIVE_TAG_LABELS[current]) })
        : t("menu.driveTag"),
      dividerBefore: true,
      submenu: tagItems,
    });
  }

  return items;
}

/** 空白处右键菜单：有选中项时提供完整批量操作，否则只给目录级操作。 */
export function buildBackgroundContextMenu(
  ctx: ContextMenuRuntime,
): ContextMenuItem[] {
  const selected = Array.from(ctx.selectedPaths);
  const items: ContextMenuItem[] = [];

  if (selected.length > 0) {
    const header = selectionHeader(selected, ctx.selectedTotalSize);
    if (header) items.push(header);
    items.push(
      ...buildTransferItems(ctx, selected, false),
      buildRenameItem(ctx, selected),
      ...buildDeleteItems(ctx, selected),
    );
  }

  items.push(
    {
      label: t("menu.pasteHere"),
      title: t("menu.pasteTitle"),
      hint: "Ctrl+V",
      dividerBefore: selected.length > 0,
      disabled: !ctx.clipboard,
      onClick: ctx.pasteToActive,
    },
    {
      label: t("menu.newFolder"),
      onClick: () => ctx.requestNewFolder(ctx.activePath),
    },
    {
      label: t("menu.refresh"),
      title: t("menu.refreshTitle"),
      hint: "F5",
      dividerBefore: true,
      onClick: ctx.refreshAll,
    },
    {
      label: t("menu.revealCurrent"),
      onClick: () => ctx.revealInExplorer(ctx.activePath),
    },
    {
      label: t("menu.windowsContextMenu"),
      hint: t("menu.windowsContextMenuHint"),
      onClick: () =>
        ctx.showWindowsContextMenu?.(
          selected.length > 0 ? selected : [ctx.activePath],
          false,
        ),
    },
  );

  return items;
}

/** 标签页右键菜单。 */
export function buildTabContextMenu(
  ctx: ContextMenuRuntime,
  tab: ExplorerTab,
): ContextMenuItem[] {
  const idx = ctx.tabs.findIndex((item) => item.id === tab.id);
  return [
    {
      label: t("menu.duplicateTab"),
      onClick: () => ctx.duplicateTab(tab.id),
    },
    {
      label: t("menu.closeTab"),
      disabled: ctx.tabs.length <= 1,
      onClick: () => ctx.closeTab(tab.id),
    },
    {
      label: t("menu.closeOtherTabs"),
      disabled: ctx.tabs.length <= 1,
      onClick: () => ctx.closeOtherTabs(tab.id),
    },
    {
      label: t("menu.closeRightTabs"),
      disabled: idx < 0 || idx >= ctx.tabs.length - 1,
      onClick: () => ctx.closeTabsToRight(tab.id),
    },
    {
      label: t("menu.reveal"),
      dividerBefore: true,
      onClick: () => ctx.revealInExplorer(tab.activePath),
    },
  ];
}
