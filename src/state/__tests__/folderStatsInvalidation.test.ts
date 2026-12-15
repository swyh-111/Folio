import { describe, expect, it } from "vitest";
import { dropStaleFolderStats, mergeFolderStats } from "../useFolderStats";
import type { FolderStat } from "../../types/fs";

function stat(path: string, coversOnly = false): FolderStat {
  return { path, size: 0, file_count: 0, approximate: true, covers_only: coversOnly };
}

function cache(paths: string[]): Record<string, FolderStat> {
  const out: Record<string, FolderStat> = {};
  for (const p of paths) out[p] = stat(p);
  return out;
}

describe("dropStaleFolderStats", () => {
  it("removes the exact path and every ancestor up to the drive root", () => {
    const prev = cache([
      "C:\\Users\\me\\Documents",
      "C:\\Users\\me",
      "C:\\Users",
      "C:",
      "D:\\Other",
    ]);
    const next = dropStaleFolderStats(prev, ["C:\\Users\\me\\Documents\\a.txt"]);
    expect(Object.keys(next).sort()).toEqual(["D:\\Other"]);
    expect(prev["C:\\Users\\me\\Documents"]).toBeDefined();
  });

  it("removes ancestors more than 6 levels deep", () => {
    const chain = ["C:"];
    for (const seg of ["a", "b", "c", "d", "e", "f", "g", "h"]) {
      chain.push(`${chain[chain.length - 1]}\\${seg}`);
    }
    const prev = cache(chain);
    const next = dropStaleFolderStats(prev, [`${chain[chain.length - 1]}\\deep.txt`]);
    expect(Object.keys(next)).toEqual([]);
  });

  it("matches case-insensitively and ignores trailing slashes", () => {
    const prev = cache(["c:\\users\\ME\\docs\\", "C:\\USERS\\", "C:\\Users\\me\\docs\\sub"]);
    const next = dropStaleFolderStats(prev, ["C:\\Users\\me\\DOCS"]);
    expect(Object.keys(next)).toEqual(["C:\\Users\\me\\docs\\sub"]);
    expect(dropStaleFolderStats(prev, ["C:\\Users\\me\\docs\\"])).toEqual(next);
    // 混用正反斜杠与大小写也能正确失效
    const slashPrev = cache(["C:\\Users\\me\\docs", "C:/Users/me", "D:/x"]);
    expect(dropStaleFolderStats(slashPrev, ["c:/USERS/me/docs/"])).toEqual(
      cache(["D:/x"]),
    );
  });

  it("does not remove children of the invalidated folder", () => {
    const prev = cache(["C:\\a\\b", "C:\\a\\b\\child", "C:\\a\\sibling"]);
    const next = dropStaleFolderStats(prev, ["C:\\a\\b\\file.txt"]);
    expect(Object.keys(next).sort()).toEqual(["C:\\a\\b\\child", "C:\\a\\sibling"]);
  });

  it("returns the identical prev reference when nothing is affected", () => {
    const prev = cache(["D:\\Other", "C:\\Users\\you"]);
    expect(dropStaleFolderStats(prev, ["C:\\Users\\me\\Documents"])).toBe(prev);
    expect(dropStaleFolderStats(prev, [])).toBe(prev);
    expect(dropStaleFolderStats(prev, [""])).toBe(prev);
    expect(dropStaleFolderStats({}, ["C:\\a"])).toEqual({});
  });

  it("leaves sibling and unrelated folders untouched", () => {
    const prev = cache(["C:\\a\\sibling", "C:\\ab", "C:\\a", "E:\\x\\y"]);
    const next = dropStaleFolderStats(prev, ["C:\\a\\b"]);
    expect(Object.keys(next).sort()).toEqual(["C:\\a\\sibling", "C:\\ab", "E:\\x\\y"]);
    expect(next["C:\\ab"]).toBe(prev["C:\\ab"]);
  });

  it("also drops descendants when includeDescendants is enabled for deletion", () => {
    const prev = cache([
      "C:\\a",
      "C:\\a\\b",
      "C:\\a\\b\\child",
      "C:\\a\\b2",
      "C:\\a\\sibling",
    ]);
    const next = dropStaleFolderStats(prev, ["C:\\a\\b"], true);
    expect(Object.keys(next).sort()).toEqual(["C:\\a\\b2", "C:\\a\\sibling"]);
  });
});

describe("mergeFolderStats", () => {
  it("adds new stats and replaces existing ones by path", () => {
    const prev = cache(["C:\\a", "C:\\b"]);
    const fresh = { ...stat("C:\\a"), size: 42, approximate: false };
    const next = mergeFolderStats(prev, [fresh, stat("C:\\c")]);
    expect(Object.keys(next).sort()).toEqual(["C:\\a", "C:\\b", "C:\\c"]);
    expect(next["C:\\a"]).toBe(fresh);
    expect(prev["C:\\a"].size).toBe(0);
  });
});
