import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import * as api from "../lib/api";
import {
  type DirectoryListing,
  type FolderStat,
} from "../types/fs";
import { mergeFolderStats } from "./tabNavigation";

export { mergeFolderStats };

/**
 * 删除 / 移动 / 复制后，让受影响的文件夹统计（体积、条目数、抽样封面）失效：
 * 外层文件夹卡片的封面是递归抽样出来的，子目录深处的文件变了也必须重算，
 * 否则卡片会继续显示已被删除文件的破图。
 *
 * 纯函数：命中任意缓存键时返回剔除后的新对象，否则原样返回 `prev`。
 */
function normalizeStatPathKey(raw: string): string {
  return raw.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

export function dropStaleFolderStats(
  prev: Record<string, FolderStat>,
  paths: string[],
  includeDescendants = false,
): Record<string, FolderStat> {
  if (paths.length === 0) return prev;
  // Windows 路径不区分大小写与斜杠方向：统一成小写正斜杠再比对
  const stale = new Set<string>();
  const deletedRoots: string[] = [];
  for (const raw of paths) {
    let p = normalizeStatPathKey(raw);
    if (!p) continue;
    if (includeDescendants) deletedRoots.push(p);
    for (let depth = 0; depth < 64 && p; depth += 1) {
      stale.add(p);
      const idx = p.lastIndexOf("/");
      if (idx <= 0) break;
      const parent = p.slice(0, idx);
      if (parent === p) break;
      p = parent;
    }
  }
  if (stale.size === 0) return prev;
  let next: Record<string, FolderStat> | null = null;
  for (const key of Object.keys(prev)) {
    const normKey = normalizeStatPathKey(key);
    const isStale =
      stale.has(normKey) ||
      (includeDescendants &&
        deletedRoots.some(
          (root) =>
            normKey.startsWith(root) && normKey.charCodeAt(root.length) === 47,
        ));
    if (!isStale) continue;
    if (!next) next = { ...prev };
    delete next[key];
  }
  return next ?? prev;
}

/**
 * 把 `items` 按 `size` 分批，最多 `limit` 批同时在途，靠前的批次先发出。
 * 一次滚动里前面批次的封面先回来，后端的扫描也能被下一批的 IPC 往返盖住。
 * `shouldStop` 返回 true 后不再发出新批次；返回实际发出的批数。
 */
export async function forEachBatch<T>(
  items: T[],
  size: number,
  limit: number,
  run: (chunk: T[]) => Promise<void>,
  shouldStop: () => boolean = () => false,
): Promise<number> {
  const total = Math.ceil(items.length / size);
  let next = 0;
  let launched = 0;
  const worker = async () => {
    while (next < total && !shouldStop()) {
      const index = next;
      next += 1;
      launched += 1;
      await run(items.slice(index * size, (index + 1) * size));
    }
  };
  const workers: Promise<void>[] = [];
  for (let i = 0; i < Math.min(limit, total); i += 1) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return launched;
}

/** 仅封面的结果不能把完整统计降级，按这条规则合并新结果。 */
function mergeCoverStats(
  prev: Record<string, FolderStat>,
  stats: FolderStat[],
): Record<string, FolderStat> {
  const upgrades = stats.filter((stat) => {
    const existing = prev[stat.path];
    if (!existing) return true;
    return !stat.covers_only || Boolean(existing.covers_only);
  });
  return upgrades.length > 0 ? mergeFolderStats(prev, upgrades) : prev;
}

/**
 * 手动刷新封面用的随机种子盐：每次调用得到一个 0 ~ 2^32-1 的非 0 整数。
 * `Date.now() ^ random` 在 JS 里按 int32 运算可能得到负数，后端的 u64 无法反序列化，
 * 所以统一成无符号；0 在后端等同「未传」，这里也排除掉。
 */
export function makeCoverSeedSalt(): number {
  const salt = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
  return salt === 0 ? 1 : salt;
}

/**
 * 合并「刷新封面」的结果：封面一律换成新抽的；仅封面的结果不会把已有的
 * 完整统计降级成占位 0（体积 / 项数沿用旧值）。未命中的键保持原对象引用。
 */
export function mergeRefreshedCovers(
  prev: Record<string, FolderStat>,
  stats: FolderStat[],
): Record<string, FolderStat> {
  if (stats.length === 0) return prev;
  let next: Record<string, FolderStat> | null = null;
  for (const stat of stats) {
    const existing = prev[stat.path];
    const keepSize = Boolean(stat.covers_only) && Boolean(existing) && !existing.covers_only;
    if (!next) next = { ...prev };
    delete next[stat.path];
    next[stat.path] = keepSize
      ? { ...existing, preview_images: stat.preview_images }
      : stat;
  }
  return next ?? prev;
}

export function useFolderStats({
  listing,
  listingRef,
  computeFolderSizes,
  refreshFolderCoversOnEnter,
  coverRefreshToken,
}: {
  listing: DirectoryListing | null;
  listingRef: RefObject<DirectoryListing | null>;
  computeFolderSizes: boolean;
  /** 每次进入目录都重新随机抽取封面（设置项） */
  refreshFolderCoversOnEnter: boolean;
  /** 每次顶栏刷新 +1：通知这里对当前目录的文件夹强制换一批封面 */
  coverRefreshToken: number;
}) {
  const [folderStats, setFolderStats] = useState<Record<string, FolderStat>>({});
  const [computingFolderStats, setComputingFolderStats] = useState<boolean>(false);
  /** 正在按可视区域补拉封面的文件夹路径，避免同屏重复请求 */
  const inFlightCoverPathsRef = useRef<Set<string>>(new Set());
  /** 正在按可视区域补算体积 / 条目数的文件夹路径 */
  const inFlightSizePathsRef = useRef<Set<string>>(new Set());
  const folderStatsRef = useRef<Record<string, FolderStat>>(folderStats);
  // 用 ref 读取开关，保证 requestFolderSizes 的回调身份稳定
  const computeFolderSizesRef = useRef<boolean>(computeFolderSizes);
  folderStatsRef.current = folderStats;
  computeFolderSizesRef.current = computeFolderSizes;

  // Progressive background folder size + cover computation in batches of 8 (skip remote & huge folder lists)
  useEffect(() => {
    if (!computeFolderSizes) {
      setComputingFolderStats(false);
      return;
    }
    if (!listing || listing.recursive || listing.is_remote) {
      setComputingFolderStats(false);
      return;
    }
    const folderPaths = listing.entries
      .filter((e) => e.kind === "folder")
      .map((e) => e.path);
    if (folderPaths.length === 0 || folderPaths.length > 150) {
      setComputingFolderStats(false);
      return;
    }

    let cancelled = false;
    const gen = listing.generation;
    setComputingFolderStats(true);

    (async () => {
      try {
        for (let i = 0; i < folderPaths.length; i += 8) {
          if (cancelled) return;
          const chunk = folderPaths.slice(i, i + 8);
          try {
            const stats = await api.computeFolderStats(chunk, gen);
            if (cancelled) return;
            if (stats.length > 0) {
              setFolderStats((prev) => mergeFolderStats(prev, stats));
            }
          } catch {
            // ignore cancelled or unreadable folder stats
          }
        }
      } finally {
        if (!cancelled) {
          setComputingFolderStats(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [listing, computeFolderSizes]);

  // 切目录 / 刷新后旧目录的在途封面请求结果已不可用，
  // 清空在途集合，避免新目录的同名路径被误判为「已在请求」。
  useEffect(() => {
    inFlightCoverPathsRef.current.clear();
    inFlightSizePathsRef.current.clear();
  }, [listing]);

  // 手动刷新（顶栏刷新）只登记一个待办：refreshAll 先递增 token、随后才拿到新目录列表，
  // 立刻对旧列表发请求会被新代际取消。等下一个 listing 到来再执行。
  const lastCoverRefreshTokenRef = useRef(coverRefreshToken);
  const pendingManualCoverRefreshRef = useRef(false);
  useEffect(() => {
    if (coverRefreshToken === lastCoverRefreshTokenRef.current) return;
    lastCoverRefreshTokenRef.current = coverRefreshToken;
    pendingManualCoverRefreshRef.current = true;
  }, [coverRefreshToken]);

  /**
   * 换封面：进入目录时自动换（设置项）或顶栏手动刷新。
   * 对当前目录的文件夹走 forceRefresh + 随机 seedSalt 重新抽样，只动封面不算体积；
   * 目录切走后剩余批次不再发出，已发出的结果也会被丢弃。
   */
  useEffect(() => {
    const manual = pendingManualCoverRefreshRef.current;
    pendingManualCoverRefreshRef.current = false;
    if (!manual && !refreshFolderCoversOnEnter) return;
    if (!listing || listing.recursive || listing.is_remote) return;
    const folderPaths = listing.entries
      .filter((e) => e.kind === "folder")
      .map((e) => e.path);
    if (folderPaths.length === 0 || folderPaths.length > 150) return;

    let cancelled = false;
    const generation = listing.generation;
    const isCurrent = () =>
      !cancelled && listingRef.current?.generation === generation;
    void forEachBatch(
      folderPaths,
      12,
      2,
      async (chunk) => {
        try {
          const stats = await api.computeFolderStats(
            chunk,
            generation,
            true,
            true,
            makeCoverSeedSalt(),
          );
          if (isCurrent()) {
            setFolderStats((prev) => mergeRefreshedCovers(prev, stats));
          }
        } catch {
          // ignore cancelled or unreadable folders
        }
      },
      isCurrent,
    );
    return () => {
      cancelled = true;
    };
  }, [listing, refreshFolderCoversOnEnter]);

  /**
   * 大目录（> 150 个文件夹或关闭体积统计）按可视区域补拉封面：
   * 只请求前端缓存里还没有、且当前没有在途请求的路径，每批最多 12 个，
   * 走 Rust 的 covers_only 极速抽样，不计算体积。
   * 最多 2 批同时在途，靠前的路径先请求。
   */
  const requestFolderCovers = useCallback(async (paths: string[]) => {
    const cur = listingRef.current;
    if (!cur || (cur.recursive && !cur.query) || cur.is_remote) return;
    const generation = cur.generation;
    const isCurrent = () => listingRef.current?.generation === generation;
    const inFlight = inFlightCoverPathsRef.current;
    const pending = paths.filter(
      (p) => !folderStatsRef.current[p] && !inFlight.has(p),
    );
    if (pending.length === 0) return;

    await forEachBatch(
      pending,
      12,
      2,
      async (chunk) => {
        for (const p of chunk) inFlight.add(p);
        try {
          const stats = await api.computeFolderStats(chunk, generation, true);
          if (isCurrent() && stats.length > 0) {
            setFolderStats((prev) => mergeCoverStats(prev, stats));
          }
        } catch {
          // ignore cancelled or unreadable folder covers
        } finally {
          for (const p of chunk) inFlight.delete(p);
        }
      },
      isCurrent,
    );
  }, []);

  /**
   * 主页「最近访问」的封面预热：主页没有当前目录，所以不依赖 listing，
   * 也不带目录代际（切换目录不会取消它）。
   * 每次调用对每个路径最多请求一次；路径已删除时后端不返回结果，保留占位图标。
   */
  const requestFolderCoversInBackground = useCallback(async (paths: string[]) => {
    const inFlight = inFlightCoverPathsRef.current;
    const pending = Array.from(new Set(paths)).filter(
      (p) => p && !folderStatsRef.current[p] && !inFlight.has(p),
    );
    if (pending.length === 0) return;

    await forEachBatch(
      pending,
      8,
      2,
      async (chunk) => {
        for (const p of chunk) inFlight.add(p);
        try {
          const stats = await api.computeFolderCoversInBackground(chunk);
          if (stats.length > 0) {
            setFolderStats((prev) => mergeCoverStats(prev, stats));
          }
        } catch {
          // ignore unreadable folder covers
        } finally {
          for (const p of chunk) inFlight.delete(p);
        }
      },
    );
  }, []);

  /**
   * 大目录按可视区域补算文件夹体积 / 条目数：
   * 覆盖「只拿过封面缓存」的文件夹，按可见顺序小批量计算，结果逐批填进卡片。
   */
  const requestFolderSizes = useCallback(async (paths: string[]) => {
    if (!computeFolderSizesRef.current) return;
    const cur = listingRef.current;
    if (!cur || (cur.recursive && !cur.query) || cur.is_remote) return;
    const generation = cur.generation;
    const inFlight = inFlightSizePathsRef.current;
    const pending = paths.filter((p) => {
      const stat = folderStatsRef.current[p];
      return (!stat || stat.covers_only) && !inFlight.has(p);
    });
    if (pending.length === 0) return;

    for (let i = 0; i < pending.length; i += 8) {
      if (listingRef.current?.generation !== generation) break;
      const chunk = pending.slice(i, i + 8);
      for (const p of chunk) inFlight.add(p);
      try {
        const stats = await api.computeFolderStats(chunk, generation, false);
        if (listingRef.current?.generation !== generation) break;
        if (stats.length > 0) {
          setFolderStats((prev) => mergeFolderStats(prev, stats));
        }
      } catch {
        // ignore cancelled or unreadable folder stats
      } finally {
        for (const p of chunk) inFlight.delete(p);
      }
    }
  }, []);

  /**
   * 「刷新封面」（右键菜单）：立刻对指定的一个或多个文件夹强制重新抽样封面，
   * 支持单选与多选。新封面合并进 folderStats，不会把已有的体积降级成占位 0。
   * 开启了「计算文件夹大小」时顺带重算体积（coversOnly = false），否则只换封面。
   */
  const refreshFolderCovers = useCallback(async (paths: string[]) => {
    const unique = Array.from(new Set(paths.filter(Boolean)));
    if (unique.length === 0) return;
    // 不绑定目录代际时传 0：主页等没有当前列表的场景下不会被切目录取消
    const generation = listingRef.current?.generation ?? 0;
    const coversOnly = !computeFolderSizesRef.current;
    await forEachBatch(
      unique,
      8,
      2,
      async (chunk) => {
        try {
          const stats = await api.computeFolderStats(
            chunk,
            generation,
            coversOnly,
            true,
            makeCoverSeedSalt(),
          );
          if (stats.length > 0) {
            setFolderStats((prev) => mergeRefreshedCovers(prev, stats));
          }
        } catch {
          // ignore cancelled or unreadable folders
        }
      },
    );
  }, []);

  const invalidateFolderStats = useCallback(
    (paths: string[], opts?: { includeDescendants?: boolean }) => {
      setFolderStats((prev) =>
        dropStaleFolderStats(prev, paths, Boolean(opts?.includeDescendants)),
      );
    },
    [],
  );

  const autoStatsSkipped = Boolean(
    listing &&
      !listing.recursive &&
      (listing.is_remote ||
        listing.total_folders > 150 ||
        !computeFolderSizes),
  );

  return {
    folderStats,
    computingFolderStats,
    requestFolderCovers,
    requestFolderCoversInBackground,
    requestFolderSizes,
    refreshFolderCovers,
    invalidateFolderStats,
    autoStatsSkipped,
  };
}
