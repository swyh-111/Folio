import { describe, expect, it, vi } from "vitest";
import {
  forEachBatch,
  makeCoverSeedSalt,
  mergeRefreshedCovers,
} from "../useFolderStats";
import {
  addHiddenPaths,
  hiddenPathKey,
  removeHiddenPaths,
} from "../useExplorerStore";
import type { FolderStat } from "../../types/fs";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe("forEachBatch", () => {
  it("does nothing for an empty input", async () => {
    const run = vi.fn();
    expect(await forEachBatch([], 8, 2, run)).toBe(0);
    expect(run).not.toHaveBeenCalled();
  });

  it("keeps batch order and at most `limit` batches in flight", async () => {
    const items = Array.from({ length: 10 }, (_, i) => i);
    const gates = Array.from({ length: 4 }, () => deferred<void>());
    const started: number[][] = [];
    const seen: number[] = [];

    const done = forEachBatch(
      items,
      3,
      2,
      async (chunk) => {
        started.push(chunk);
        seen.push(chunk[0]);
        await gates[started.length - 1].promise;
      },
    );
    await Promise.resolve();

    // 并发上限 2：前两批先发出，后面的批次等待
    expect(started).toEqual([[0, 1, 2], [3, 4, 5]]);

    gates[0].resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(started.map((c) => c[0])).toEqual([0, 3, 6]);

    gates[1].resolve();
    gates[2].resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(started.map((c) => c[0])).toEqual([0, 3, 6, 9]);
    gates[3].resolve();

    expect(await done).toBe(4);
    expect(seen).toEqual([0, 3, 6, 9]);
  });

  it("stops launching new batches once told to", async () => {
    let stale = false;
    const launched: number[][] = [];
    const count = await forEachBatch(
      [1, 2, 3, 4, 5, 6],
      1,
      1,
      async (chunk) => {
        launched.push(chunk);
        stale = true;
      },
      () => stale,
    );
    expect(count).toBe(1);
    expect(launched).toEqual([[1]]);
  });

  it("propagates a failing batch to the caller", async () => {
    const launched: number[][] = [];
    const run = async (chunk: number[]) => {
      launched.push(chunk);
      if (chunk[0] === 2) throw new Error("boom");
    };
    // 单个 worker 串行：失败的那一批由调用方自己捕获，调度器只负责顺序
    await expect(forEachBatch([1, 2, 3], 1, 1, run)).rejects.toThrow("boom");
    expect(launched).toEqual([[1], [2]]);
  });
});

function stat(path: string, coversOnly: boolean, previews: string[]): FolderStat {
  return {
    path,
    size: coversOnly ? 0 : 4096,
    file_count: coversOnly ? 0 : 7,
    entry_count: coversOnly ? 0 : 3,
    approximate: coversOnly,
    preview_images: previews,
    covers_only: coversOnly,
  };
}

describe("makeCoverSeedSalt", () => {
  it("returns a non-zero integer the backend u64 can deserialize", () => {
    vi.spyOn(Date, "now").mockReturnValue(0xf0000000);
    const salts = new Set<number>();
    try {
      for (let i = 0; i < 2000; i += 1) {
        const salt = makeCoverSeedSalt();
        // Date.now() ^ random 按 int32 运算本会得到负数，这里必须是安全的正整数
        expect(Number.isInteger(salt)).toBe(true);
        expect(salt).toBeGreaterThan(0);
        expect(salt).toBeLessThanOrEqual(0xffffffff);
        salts.add(salt);
      }
      expect(salts.size).toBeGreaterThan(1000);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('never yields 0, which the backend treats as "no salt"', () => {
    vi.spyOn(Date, "now").mockReturnValue(0);
    vi.spyOn(Math, "random").mockReturnValue(0);
    try {
      expect(makeCoverSeedSalt()).toBe(1);
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe("mergeRefreshedCovers", () => {
  it("swaps covers but keeps the size of an existing complete stat", () => {
    const complete = stat("C:/A", false, ["C:/A/old.jpg"]);
    const prev = {
      "C:/A": complete,
      "C:/B": stat("C:/B", false, ["C:/B/b.jpg"]),
    };
    const next = mergeRefreshedCovers(prev, [
      stat("C:/A", true, ["C:/A/new1.jpg", "C:/A/new2.jpg"]),
    ]);
    expect(next["C:/A"].covers_only).toBe(false);
    expect(next["C:/A"].approximate).toBe(false);
    expect(next["C:/A"].size).toBe(4096);
    expect(next["C:/A"].file_count).toBe(7);
    expect(next["C:/A"].entry_count).toBe(3);
    expect(next["C:/A"].preview_images).toEqual([
      "C:/A/new1.jpg",
      "C:/A/new2.jpg",
    ]);
    // 未命中的条目保持同一个对象，已有的完整统计不被改写
    expect(next["C:/B"]).toBe(prev["C:/B"]);
    expect(prev["C:/A"].preview_images).toEqual(["C:/A/old.jpg"]);
  });

  it("stores covers-only results directly when no complete stat exists", () => {
    const coversOnly = stat("C:/A", true, ["C:/A/x.jpg"]);
    const next = mergeRefreshedCovers(
      { "C:/A": stat("C:/A", true, ["C:/A/old.jpg"]) },
      [coversOnly],
    );
    expect(next["C:/A"]).toBe(coversOnly);
    const added = mergeRefreshedCovers({}, [coversOnly]);
    expect(added["C:/A"]).toBe(coversOnly);
  });

  it("returns the previous object untouched for an empty result", () => {
    const prev = { "C:/A": stat("C:/A", true, ["C:/A/a.jpg"]) };
    expect(mergeRefreshedCovers(prev, [])).toBe(prev);
  });
});

describe("hidden path helpers", () => {
  it("compares paths case-insensitively and ignores trailing separators", () => {
    expect(hiddenPathKey("C:/Photos/A/")).toBe(hiddenPathKey("c:/photos/a"));
    expect(hiddenPathKey("D:/Mix//")).toBe(hiddenPathKey("D:/mix"));
    expect(hiddenPathKey("C:/Photos/A")).not.toBe(hiddenPathKey("C:/Photos/A2"));
  });

  it("adds paths once, preserving the original spelling and order", () => {
    const next = addHiddenPaths(
      ["C:/A", "D:/Keep"],
      ["c:/a/", "E:/New", "e:/new", "", "F:/Two"],
    );
    expect(next).toEqual(["C:/A", "D:/Keep", "E:/New", "F:/Two"]);
  });

  it("removes matching entries and returns the same array when nothing matches", () => {
    const list = ["C:/A", "D:/Keep"];
    expect(removeHiddenPaths(list, ["c:/a/"])).toEqual(["D:/Keep"]);
    expect(removeHiddenPaths(list, ["D:/KEEP"])).toEqual(["C:/A"]);
    expect(removeHiddenPaths(list, ["c:/a", "D:/KEEP"])).toEqual([]);
    expect(removeHiddenPaths(list, ["Z:/Nope", ""])).toBe(list);
  });
});
