import { HOME_PATH } from "../types/fs";
import { isDriveRootPath } from "./pathScope";

export const MAX_RECENT_FOLDERS = 8;

/** 归一化 Windows/POSIX 目录路径用于去重与祖先关系比较。 */
export function normalizeRecentPath(path: string): string {
  return path.trim().replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
}

/** 判断 ancestor 是否为 descendant 的严格上层目录（带分隔符边界，避免前缀误判）。 */
export function isStrictAncestorPath(ancestor: string, descendant: string): boolean {
  const anc = normalizeRecentPath(ancestor);
  const desc = normalizeRecentPath(descendant);
  if (!anc || !desc || anc === desc) return false;
  return desc.startsWith(`${anc}\\`);
}

export function isSameRecentPath(a: string, b: string): boolean {
  const na = normalizeRecentPath(a);
  const nb = normalizeRecentPath(b);
  return Boolean(na) && na === nb;
}

/**
 * 写入一条最近访问目录（仅保留最深层的实际访问目录，避免逐层点击留下每一级父目录）：
 * - 忽略空路径、主页与驱动器根目录；
 * - 若列表里已存在 incoming 的更深子目录（例如从底层目录返回上级目录以切换其它分支），
 *   保留底层记录、不把中转父目录插回列表；
 * - 否则移除同名项及其所有严格父目录（用更深层目录替换掉途径的父目录），置顶并截断至 max。
 */
export function recordRecentFolderPath(
  prev: readonly string[],
  incoming: string,
  max = MAX_RECENT_FOLDERS,
): string[] {
  const cleaned = incoming.trim();
  if (!cleaned || cleaned === HOME_PATH || isDriveRootPath(cleaned)) {
    return [...prev];
  }
  if (prev.some((existing) => isStrictAncestorPath(cleaned, existing))) {
    return [...prev];
  }
  const filtered = prev.filter(
    (existing) =>
      !isSameRecentPath(existing, cleaned) && !isStrictAncestorPath(existing, cleaned),
  );
  return [cleaned, ...filtered].slice(0, max);
}

/** 从最近访问中按归一化路径删除单条记录。 */
export function removeRecentFolderPath(
  prev: readonly string[],
  target: string,
): string[] {
  return prev.filter((existing) => !isSameRecentPath(existing, target));
}

/**
 * 启动读取历史数据时压缩清洗：过滤驱动器根与无效项、大小写去重、
 * 并移除已有更深子目录存在的上层父目录。
 */
export function compactRecentFolders(
  list: readonly string[],
  max = MAX_RECENT_FOLDERS,
): string[] {
  const deduped: string[] = [];
  for (const raw of list) {
    const cleaned = typeof raw === "string" ? raw.trim() : "";
    if (!cleaned || cleaned === HOME_PATH || isDriveRootPath(cleaned)) continue;
    if (deduped.some((existing) => isSameRecentPath(existing, cleaned))) continue;
    deduped.push(cleaned);
  }
  return deduped
    .filter(
      (candidate) =>
        !deduped.some((other) => isStrictAncestorPath(candidate, other)),
    )
    .slice(0, max);
}
