/**
 * 删除文件 / 文件夹后的前端路径清理工具：
 * 统一采用大小写不敏感、正斜杠归一化且严格校验目录边界的前缀匹配，
 * 避免 `C:\Album` 误伤 `C:\Album2`。
 */

export function normalizeCleanupPath(raw: string): string {
  let s = raw.trim().replace(/\\/g, "/").toLowerCase();
  if (s.startsWith("//?/unc/")) {
    s = `//${s.slice(8)}`;
  } else if (s.startsWith("//?/")) {
    s = s.slice(4);
  }
  while (s.length > 1 && s.endsWith("/") && !(s.length === 3 && s[1] === ":")) {
    s = s.slice(0, -1);
  }
  if (s.length === 2 && /^[a-z]:$/.test(s)) {
    s = `${s}/`;
  }
  return s;
}

function matchesDeletedNorm(candidateNorm: string, deletedNorm: string): boolean {
  if (!candidateNorm || !deletedNorm) return false;
  if (candidateNorm === deletedNorm) return true;
  if (deletedNorm.endsWith("/")) {
    return candidateNorm.startsWith(deletedNorm);
  }
  return (
    candidateNorm.startsWith(deletedNorm) &&
    candidateNorm.charCodeAt(deletedNorm.length) === 47 // '/'
  );
}

/** 判断 candidate 是否等于被删路径，或位于被删文件夹内部。 */
export function isPathDeletedOrInside(
  candidate: string,
  deletedPaths: readonly string[],
): boolean {
  if (!candidate || deletedPaths.length === 0) return false;
  const candNorm = normalizeCleanupPath(candidate);
  if (!candNorm) return false;
  for (const raw of deletedPaths) {
    const delNorm = normalizeCleanupPath(raw);
    if (matchesDeletedNorm(candNorm, delNorm)) return true;
  }
  return false;
}

/** 从路径数组中剔除已删路径及其子树；无变化时返回原数组引用。 */
export function pruneDeletedPaths(
  list: string[],
  deletedPaths: readonly string[],
): string[] {
  if (list.length === 0 || deletedPaths.length === 0) return list;
  const targets = deletedPaths.map(normalizeCleanupPath).filter(Boolean);
  if (targets.length === 0) return list;
  const next = list.filter((item) => {
    const norm = normalizeCleanupPath(item);
    return !targets.some((t) => matchesDeletedNorm(norm, t));
  });
  return next.length === list.length ? list : next;
}

/** 从路径集合中剔除已删路径及其子树；无变化时返回原集合引用。 */
export function pruneDeletedPathSet(
  set: Set<string>,
  deletedPaths: readonly string[],
): Set<string> {
  if (set.size === 0 || deletedPaths.length === 0) return set;
  const targets = deletedPaths.map(normalizeCleanupPath).filter(Boolean);
  if (targets.length === 0) return set;
  let next: Set<string> | null = null;
  for (const item of set) {
    const norm = normalizeCleanupPath(item);
    if (!targets.some((t) => matchesDeletedNorm(norm, t))) continue;
    if (!next) next = new Set(set);
    next.delete(item);
  }
  return next ?? set;
}

/** 从以路径为键的对象（如 folderSortPrefs）中剔除已删路径及其子树；无变化时返回原引用。 */
export function pruneDeletedPathRecord<T>(
  record: Record<string, T>,
  deletedPaths: readonly string[],
): Record<string, T> {
  const keys = Object.keys(record);
  if (keys.length === 0 || deletedPaths.length === 0) return record;
  const targets = deletedPaths.map(normalizeCleanupPath).filter(Boolean);
  if (targets.length === 0) return record;
  let next: Record<string, T> | null = null;
  for (const key of keys) {
    const norm = normalizeCleanupPath(key);
    if (!targets.some((t) => matchesDeletedNorm(norm, t))) continue;
    if (!next) next = { ...record };
    delete next[key];
  }
  return next ?? record;
}

/**
 * 清理乐观目录列表 / 左侧子目录树 LRU 缓存：
 * 被删目录本身、其子目录、以及包含被删条目的父级目录均失效，防止后退/切换时闪现已删内容。
 */
export function pruneDirCacheMap<V>(
  cache: Map<string, V>,
  deletedPaths: readonly string[],
): void {
  if (cache.size === 0 || deletedPaths.length === 0) return;
  const targets = deletedPaths.map(normalizeCleanupPath).filter(Boolean);
  if (targets.length === 0) return;
  for (const cacheKey of Array.from(cache.keys())) {
    const sep = cacheKey.indexOf("::");
    const rawDir = sep >= 0 ? cacheKey.slice(0, sep) : cacheKey;
    const dirNorm = normalizeCleanupPath(rawDir);
    if (!dirNorm) continue;
    const affected = targets.some(
      (target) =>
        // 缓存目录是被删路径或其子目录，或是被删路径的上级目录
        matchesDeletedNorm(dirNorm, target) || matchesDeletedNorm(target, dirNorm),
    );
    if (affected) {
      cache.delete(cacheKey);
    }
  }
}
