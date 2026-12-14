/**
 * 路径作用域与盘符根目录判断工具（供 store 与单测复用）
 */
export function isDriveRootPath(p: string): boolean {
  return /^[A-Za-z]:[\\/]?$/i.test(p.trim());
}

export function normalizeWinPath(p: string): string {
  const slashNorm = p.replace(/\//g, "\\").replace(/\\+$/, "");
  if (/^[A-Za-z]:$/.test(slashNorm)) return slashNorm.toLowerCase();
  return slashNorm.toLowerCase();
}

/**
 * 统一路径比较口径：斜杠转反斜杠、去掉多余尾斜杠、盘符根保留为 `c:\`、
 * 全部转小写。仅用于「是不是同一个目录」的比较，不能用于真实文件访问。
 */
export function normalizePathForCompare(p: string): string {
  let normalized = (p ?? "").trim().replace(/\//g, "\\");
  normalized = normalized.replace(/\\+$/, "");
  // 盘符根：`C:` / `C:\` 都归一成 `c:\`，避免与子目录前缀判断混淆
  if (/^[a-zA-Z]:$/.test(normalized)) {
    normalized += "\\";
  }
  return normalized.toLowerCase();
}

/** 两个路径是否指向同一个位置（忽略斜杠、尾斜杠与大小写） */
export function isSamePath(a: string, b: string): boolean {
  if (!a || !b) return false;
  return normalizePathForCompare(a) === normalizePathForCompare(b);
}

export function isPathWithinScope(
  targetPath: string,
  scopePath: string,
  homePath = "__HOME__",
): boolean {
  if (!targetPath || targetPath === homePath || !scopePath) return false;
  const normTarget = normalizeWinPath(targetPath);
  const normScope = normalizeWinPath(scopePath);
  return normTarget === normScope || normTarget.startsWith(`${normScope}\\`);
}
