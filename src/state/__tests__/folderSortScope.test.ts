import { describe, expect, it } from "vitest";
import {
  HOME_PATH,
  type DirectoryListing,
  type FolderSortPref,
} from "../../types/fs";
import {
  folderSortKey,
  resolveEffectiveSort,
  shouldReplaceOptimisticListing,
  updateFolderSortPrefsMap,
} from "../useExplorerStore";

describe("folderSortScope helpers", () => {
  it("normalizes path slashes, trailing slashes, and case consistently", () => {
    expect(folderSortKey("X:\\3.已处理\\5.存档\\")).toBe("x:\\3.已处理\\5.存档");
    expect(folderSortKey("x:/3.已处理/5.存档/")).toBe("x:\\3.已处理\\5.存档");
    expect(folderSortKey("X:\\")).toBe("x:");
  });

  it("uses global sort in global mode even when per-folder prefs exist", () => {
    const prefs = {
      "x:\\photos": { field: "modified" as const, order: "desc" as const },
    };
    const res = resolveEffectiveSort("global", prefs, "X:\\Photos\\", "name", "asc");
    expect(res).toEqual({ field: "name", order: "asc", isCustom: false });
  });

  it("uses per-folder override in per_folder mode and falls back to global for unconfigured folders or HOME", () => {
    const prefs = {
      "x:\\photos": { field: "size" as const, order: "desc" as const },
    };
    expect(
      resolveEffectiveSort("per_folder", prefs, "X:\\Photos\\", "name", "asc"),
    ).toEqual({ field: "size", order: "desc", isCustom: true });

    expect(
      resolveEffectiveSort("per_folder", prefs, "X:\\Other", "name", "asc"),
    ).toEqual({ field: "name", order: "asc", isCustom: false });

    expect(
      resolveEffectiveSort("per_folder", prefs, HOME_PATH, "created", "desc"),
    ).toEqual({ field: "created", order: "desc", isCustom: false });
  });

  it("updates per-folder map in-order and caps at 512 entries", () => {
    let prefs: Record<string, FolderSortPref> = {};
    for (let i = 0; i < 515; i += 1) {
      prefs = updateFolderSortPrefsMap(prefs, `X:\\Dir\\Folder_${i}`, "size", "desc");
    }
    const keys = Object.keys(prefs);
    expect(keys.length).toBe(512);
    expect(prefs["x:\\dir\\folder_0"]).toBeUndefined();
    expect(prefs["x:\\dir\\folder_2"]).toBeUndefined();
    expect(prefs["x:\\dir\\folder_3"]).toEqual({ field: "size", order: "desc" });
    expect(prefs["x:\\dir\\folder_514"]).toEqual({ field: "size", order: "desc" });
  });
});

describe("shouldReplaceOptimisticListing", () => {
  const makeListing = (generation: number): DirectoryListing => ({
    path: "X:\\展示\\年年nnian - 织女",
    parent_path: "X:\\展示",
    entries: [
      {
        name: "01.jpg",
        path: "X:\\展示\\年年nnian - 织女\\01.jpg",
        kind: "image",
        size: 1024,
        modified_ms: 1700000000000,
        created_ms: 1700000000000,
        ext: "jpg",
        width: 1000,
        height: 1000,
      },
    ],
    total_files: 1,
    total_folders: 0,
    total_size: 1024,
    generation,
    recursive: false,
    truncated: false,
    is_remote: false,
  });

  it("skips replacement only when entries AND generation both match optimistic render", () => {
    const cached = makeListing(10);
    const freshSameGen = makeListing(10);
    expect(shouldReplaceOptimisticListing(cached, freshSameGen, 10)).toBe(false);
  });

  it("forces replacement when backend generation advanced beyond optimistic generation", () => {
    const cached = makeListing(10);
    const freshNewGen = makeListing(11);
    expect(shouldReplaceOptimisticListing(cached, freshNewGen, 10)).toBe(true);
  });

  it("always replaces when there was no cached optimistic listing", () => {
    expect(shouldReplaceOptimisticListing(undefined, makeListing(10), null)).toBe(true);
  });
});
