import { describe, expect, it } from "vitest";
import { HOME_PATH, type DirectoryListing } from "../../types/fs";
import { resolveSearchFetchAction } from "../searchScope";

const TAB = "C:\\Users\\Folio\\Pics";

type ListingStub = Pick<
  DirectoryListing,
  "path" | "recursive" | "truncated" | "query"
>;

function listing(overrides: Partial<ListingStub> = {}): ListingStub {
  return {
    path: TAB,
    recursive: false,
    truncated: false,
    query: undefined,
    ...overrides,
  };
}

function decide(params: {
  tabPath?: string;
  typeFilter?: "all" | "image";
  searchQuery: string;
  listing: ListingStub | null;
  wasSearching?: boolean;
}) {
  return resolveSearchFetchAction({
    tabPath: params.tabPath ?? TAB,
    typeFilter: params.typeFilter ?? "all",
    searchQuery: params.searchQuery,
    listing: params.listing,
    wasSearching: params.wasSearching ?? false,
  });
}

describe("resolveSearchFetchAction / 通用守卫", () => {
  it("主页与空路径一律不请求", () => {
    expect(
      decide({ tabPath: HOME_PATH, searchQuery: "note", listing: null }),
    ).toEqual({ action: "none" });
    expect(decide({ tabPath: "", searchQuery: "note", listing: null })).toEqual({
      action: "none",
    });
    expect(
      decide({ tabPath: HOME_PATH, searchQuery: "", listing: null }),
    ).toEqual({ action: "none" });
  });
});

describe("resolveSearchFetchAction / 开始搜索", () => {
  it("普通目录列表上输入关键字 → 递归请求并带上关键字", () => {
    expect(
      decide({ searchQuery: "note", listing: listing({ recursive: false }) }),
    ).toEqual({ action: "fetch-recursive", query: "note" });
  });

  it("没有列表（首次进入）时输入关键字 → 递归请求", () => {
    expect(decide({ searchQuery: "note", listing: null })).toEqual({
      action: "fetch-recursive",
      query: "note",
    });
  });

  it("递归列表属于别的目录 → 递归请求", () => {
    expect(
      decide({
        searchQuery: "note",
        listing: listing({ path: "C:\\Users\\Folio\\Other", recursive: true }),
      }),
    ).toEqual({ action: "fetch-recursive", query: "note" });
  });

  it("关键字两端的空格在请求前被裁掉", () => {
    expect(
      decide({ searchQuery: "  note  ", listing: listing({ recursive: false }) }),
    ).toEqual({ action: "fetch-recursive", query: "note" });
  });
});

describe("resolveSearchFetchAction / 前端 0ms 细化", () => {
  it("非截断递归结果上把关键字写细（\"\" → \"note\"）→ 不请求", () => {
    expect(
      decide({
        searchQuery: "note",
        listing: listing({ recursive: true, query: undefined }),
      }),
    ).toEqual({ action: "none" });
  });

  it("非截断递归结果上继续细化（\"no\" → \"note\"）→ 不请求", () => {
    expect(
      decide({
        searchQuery: "note",
        listing: listing({ recursive: true, truncated: false, query: "no" }),
      }),
    ).toEqual({ action: "none" });
  });

  it("大小写不同的同一关键字 → 不请求", () => {
    expect(
      decide({
        searchQuery: "NOTE",
        listing: listing({ recursive: true, query: "note" }),
      }),
    ).toEqual({ action: "none" });
  });
});

describe("resolveSearchFetchAction / 截断结果", () => {
  it("截断递归结果上细化关键字（\"n\" → \"note\"）→ 需要更大范围，重新请求", () => {
    expect(
      decide({
        searchQuery: "note",
        listing: listing({ recursive: true, truncated: true, query: "n" }),
      }),
    ).toEqual({ action: "fetch-recursive", query: "note" });
  });

  it("截断递归结果上关键字没变 → 不请求（绝不无限循环）", () => {
    expect(
      decide({
        searchQuery: "n",
        listing: listing({ recursive: true, truncated: true, query: "n" }),
      }),
    ).toEqual({ action: "none" });
    expect(
      decide({
        searchQuery: " N ",
        listing: listing({ recursive: true, truncated: true, query: "n" }),
      }),
    ).toEqual({ action: "none" });
  });
});

describe("resolveSearchFetchAction / 回删与改写", () => {
  it("回删关键字（\"note\" → \"no\"）→ 已丢弃的条目拿不回来，重新请求", () => {
    expect(
      decide({
        searchQuery: "no",
        listing: listing({ recursive: true, truncated: false, query: "note" }),
      }),
    ).toEqual({ action: "fetch-recursive", query: "no" });
  });

  it("完全改写关键字（\"abc\" → \"xyz\"）→ 重新请求", () => {
    expect(
      decide({
        searchQuery: "xyz",
        listing: listing({ recursive: true, truncated: false, query: "abc" }),
      }),
    ).toEqual({ action: "fetch-recursive", query: "xyz" });
  });
});

describe("resolveSearchFetchAction / 清空搜索", () => {
  it("「全部」筛选下清空关键字，且之前处于搜索态 → 换回普通列表", () => {
    expect(
      decide({
        searchQuery: "",
        listing: listing({ recursive: true, query: "note" }),
        wasSearching: true,
      }),
    ).toEqual({ action: "fetch-normal" });
  });

  it("「全部」筛选下普通列表且从未搜索 → 不请求", () => {
    expect(
      decide({
        searchQuery: "",
        listing: listing({ recursive: false }),
        wasSearching: false,
      }),
    ).toEqual({ action: "none" });
  });

  it("切标签页：列表路径不匹配且关键字为空 → 不请求", () => {
    expect(
      decide({
        searchQuery: "",
        tabPath: "C:\\Users\\Folio\\Other",
        listing: listing({ path: TAB, recursive: true, query: "note" }),
        wasSearching: true,
      }),
    ).toEqual({ action: "none" });
  });

  it("类型筛选下清空关键字，之前被后端关键字过滤过 → 重拉该类型全量", () => {
    expect(
      decide({
        typeFilter: "image",
        searchQuery: "",
        listing: listing({ recursive: true, query: "note" }),
        wasSearching: true,
      }),
    ).toEqual({ action: "fetch-recursive", query: undefined });
  });

  it("类型筛选下清空关键字，之前没有被过滤过 → 不请求", () => {
    expect(
      decide({
        typeFilter: "image",
        searchQuery: "",
        listing: listing({ recursive: true, query: undefined }),
        wasSearching: true,
      }),
    ).toEqual({ action: "none" });
  });

  it("类型筛选下输入关键字（递归列表已含全部条目）→ 前端过滤，不请求", () => {
    expect(
      decide({
        typeFilter: "image",
        searchQuery: "note",
        listing: listing({ recursive: true, truncated: false, query: undefined }),
      }),
    ).toEqual({ action: "none" });
  });

  it("类型筛选下输入关键字（结果被截断）→ 交给后端过滤", () => {
    expect(
      decide({
        typeFilter: "image",
        searchQuery: "note",
        listing: listing({ recursive: true, truncated: true, query: undefined }),
      }),
    ).toEqual({ action: "fetch-recursive", query: "note" });
  });
});

describe("resolveSearchFetchAction / Windows 路径归一", () => {
  it("大小写与斜杠方向、尾斜杠都不影响同目录判定", () => {
    expect(
      decide({
        tabPath: "c:/users/folio/pics/",
        searchQuery: "note",
        listing: listing({
          path: "C:\\Users\\Folio\\Pics",
          recursive: true,
          truncated: false,
          query: "no",
        }),
      }),
    ).toEqual({ action: "none" });
  });

  it("列表路径带尾斜杠、标签路径不带时仍视为同一目录", () => {
    expect(
      decide({
        tabPath: "C:\\Users\\Folio\\Pics",
        searchQuery: "",
        listing: listing({
          path: "c:\\users\\folio\\pics\\",
          recursive: true,
          query: "note",
        }),
        wasSearching: true,
      }),
    ).toEqual({ action: "fetch-normal" });
  });
});
