import { HOME_PATH, type DirectoryListing, type TypeFilter } from "../types/fs";

export type SearchFetchAction =
  | { action: "none" }
  | { action: "fetch-normal" }
  | { action: "fetch-recursive"; query?: string };

/** Windows 路径不区分大小写：统一斜杠方向 + 去尾斜杠 + 转小写后再比对 */
function normalizePathForCompare(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();
}

/**
 * 决定「搜索框变化 / 列表变化」时是否需要重新请求后端。
 *
 * 目标是把能由前端 0ms 完成的过滤留在本地：
 * - 非截断的递归结果里已经包含全部匹配项，缩小关键字只是前端过滤；
 * - 同一个关键字（即使结果被截断）绝不重复请求，避免无限循环；
 * - 只有「首次搜索」「扩大或改变关键字」「截断后需要更大范围」才真正打后端。
 */
export function resolveSearchFetchAction(params: {
  tabPath: string;
  typeFilter: TypeFilter;
  searchQuery: string;
  listing: Pick<
    DirectoryListing,
    "path" | "recursive" | "truncated" | "query"
  > | null;
  wasSearching: boolean;
}): SearchFetchAction {
  const { tabPath, typeFilter, searchQuery, listing, wasSearching } = params;

  if (!tabPath || tabPath === HOME_PATH) return { action: "none" };

  const q = searchQuery.trim().toLowerCase();
  const loadedQ = (listing?.query ?? "").trim().toLowerCase();
  const samePath =
    listing !== null &&
    normalizePathForCompare(listing.path) === normalizePathForCompare(tabPath);

  if (q === "") {
    if (typeFilter === "all") {
      // 搜索结束：只有「当前目录的递归结果」才需要换回普通列表
      if (samePath && listing?.recursive && (wasSearching || loadedQ !== "")) {
        return { action: "fetch-normal" };
      }
      return { action: "none" };
    }
    // 类型筛选本身就是递归的；只有之前被关键字过滤过才需要重拉全量
    if (samePath && listing?.recursive && loadedQ !== "") {
      return { action: "fetch-recursive", query: undefined };
    }
    return { action: "none" };
  }

  if (!listing || !samePath || !listing.recursive) {
    return { action: "fetch-recursive", query: searchQuery.trim() };
  }

  // 已经是这个关键字的结果：即使 truncated 也不再请求（否则会无限循环）
  if (q === loadedQ) return { action: "none" };

  // 结果未被截断，且新关键字是旧关键字的「细化」：本地过滤即可
  if (!listing.truncated && (loadedQ === "" || q.includes(loadedQ))) {
    return { action: "none" };
  }

  return { action: "fetch-recursive", query: searchQuery.trim() };
}
