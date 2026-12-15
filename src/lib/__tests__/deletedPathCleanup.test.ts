import { describe, expect, it } from "vitest";
import {
  isPathDeletedOrInside,
  normalizeCleanupPath,
  pruneDeletedPathRecord,
  pruneDeletedPathSet,
  pruneDeletedPaths,
  pruneDirCacheMap,
} from "../deletedPathCleanup";

describe("deletedPathCleanup", () => {
  it("normalizes slashes, casing, trailing separators, and Windows extended prefixes", () => {
    expect(normalizeCleanupPath("C:\\Photos\\Sub\\")).toBe("c:/photos/sub");
    expect(normalizeCleanupPath("\\\\?\\D:\\Album\\")).toBe("d:/album");
    expect(normalizeCleanupPath("\\\\?\\UNC\\nas\\share\\pics\\")).toBe("//nas/share/pics");
    expect(normalizeCleanupPath("C:")).toBe("c:/");
    expect(normalizeCleanupPath("C:\\")).toBe("c:/");
  });

  it("matches exact files and folder subtrees without touching sibling prefixes", () => {
    const deleted = ["D:\\Photos\\Album", "D:\\Photos\\single.jpg"];
    expect(isPathDeletedOrInside("d:/photos/album", deleted)).toBe(true);
    expect(isPathDeletedOrInside("D:\\Photos\\Album\\Sub\\1.jpg", deleted)).toBe(true);
    expect(isPathDeletedOrInside("D:\\Photos\\SINGLE.JPG", deleted)).toBe(true);
    expect(isPathDeletedOrInside("D:\\Photos\\Album2\\1.jpg", deleted)).toBe(false);
    expect(isPathDeletedOrInside("D:\\Photos", deleted)).toBe(false);
  });

  it("prunes deleted arrays and preserves reference when nothing matches", () => {
    const list = [
      "D:\\Photos\\Album",
      "D:\\Photos\\Album\\Sub",
      "D:\\Photos\\Album2",
      "E:\\Work",
    ];
    expect(pruneDeletedPaths(list, ["Z:\\Missing"])).toBe(list);
    expect(pruneDeletedPaths(list, ["d:/photos/album/"])).toEqual([
      "D:\\Photos\\Album2",
      "E:\\Work",
    ]);
  });

  it("prunes deleted sets and records while keeping sibling entries intact", () => {
    const set = new Set(["D:\\A", "D:\\A\\Sub", "D:\\AB"]);
    expect(pruneDeletedPathSet(set, ["Z:\\None"])).toBe(set);
    const nextSet = pruneDeletedPathSet(set, ["D:\\A"]);
    expect(Array.from(nextSet)).toEqual(["D:\\AB"]);

    const prefs = {
      "d:\\a": { field: "name", order: "asc" },
      "d:\\a\\sub": { field: "mtime", order: "desc" },
      "d:\\ab": { field: "size", order: "desc" },
    };
    expect(pruneDeletedPathRecord(prefs, ["Z:\\None"])).toBe(prefs);
    expect(Object.keys(pruneDeletedPathRecord(prefs, ["D:/A"]))).toEqual(["d:\\ab"]);
  });

  it("evicts deleted dirs, their descendants, and their ancestors from dirCache maps", () => {
    const cache = new Map<string, string>([
      ["d:\\photos::all::0::", "parent"],
      ["d:\\photos\\album::all::0::", "target"],
      ["d:\\photos\\album\\sub::image::0::", "child"],
      ["d:\\photos\\album2::all::0::", "sibling"],
      ["e:\\other::all::0::", "unrelated"],
    ]);
    pruneDirCacheMap(cache, ["D:\\Photos\\Album"]);
    expect(Array.from(cache.keys()).sort()).toEqual([
      "d:\\photos\\album2::all::0::",
      "e:\\other::all::0::",
    ]);
  });
});
