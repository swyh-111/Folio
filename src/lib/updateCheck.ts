import type { UpdateCheckResult } from "../types/fs";

export const IGNORED_UPDATE_VERSION_KEY = "folio.ignoredUpdateVersion";

export function normalizeVersion(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw.trim().replace(/^[vV]/, "").trim();
}

export function getIgnoredUpdateVersion(): string | null {
  try {
    const raw = window.localStorage.getItem(IGNORED_UPDATE_VERSION_KEY);
    const norm = normalizeVersion(raw);
    return norm || null;
  } catch {
    return null;
  }
}

export function setIgnoredUpdateVersion(version: string | null): void {
  try {
    const norm = normalizeVersion(version);
    if (!norm) {
      window.localStorage.removeItem(IGNORED_UPDATE_VERSION_KEY);
    } else {
      window.localStorage.setItem(IGNORED_UPDATE_VERSION_KEY, norm);
    }
  } catch {
    // localStorage 不可用时保持静默
  }
}

/**
 * 启动自动检测判定：只有确实存在新版本，且未被用户显式「忽略此版本」时才自动弹窗。
 */
export function shouldShowStartupUpdateModal(
  result: UpdateCheckResult | null | undefined,
  ignoredVersion: string | null | undefined,
): boolean {
  if (!result || !result.has_update || !result.latest_version) return false;
  const latest = normalizeVersion(result.latest_version);
  if (!latest) return false;
  const ignored = normalizeVersion(ignoredVersion);
  return !ignored || ignored !== latest;
}

export function formatReleaseDate(
  iso: string | null | undefined,
  lang: string,
): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  try {
    const locale = lang === "zh-CN" ? "zh-CN" : "en-US";
    return new Intl.DateTimeFormat(locale, {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(parsed);
  } catch {
    return iso.slice(0, 10);
  }
}
