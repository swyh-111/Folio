import { describe, expect, it } from "vitest";
import { HOME_PATH } from "../../types/fs";
import {
  compactRecentFolders,
  isSameRecentPath,
  isStrictAncestorPath,
  recordRecentFolderPath,
  removeRecentFolderPath,
} from "../recentFolders";

describe("recentFolders", () => {
  it("逐层进入子目录时只保留最底层文件夹，自动替换父目录记录", () => {
    let list: string[] = [];
    list = recordRecentFolderPath(list, "X:\\");
    expect(list).toEqual([]);

    list = recordRecentFolderPath(list, "X:\\展示");
    expect(list).toEqual(["X:\\展示"]);

    list = recordRecentFolderPath(list, "X:\\展示\\绯英");
    expect(list).toEqual(["X:\\展示\\绯英"]);

    list = recordRecentFolderPath(list, "X:\\展示\\绯英\\高清");
    expect(list).toEqual(["X:\\展示\\绯英\\高清"]);
  });

  it("从底层返回中转父目录再进入兄弟目录时，保留两个底层分支且不留父目录", () => {
    let list = ["X:\\展示\\绯英"];
    // 返回父目录 X:\展示 准备切另一个子文件夹：不污染列表
    list = recordRecentFolderPath(list, "X:\\展示");
    expect(list).toEqual(["X:\\展示\\绯英"]);

    // 进入兄弟目录 X:\展示\织女：两个底层目录共存且最新的排前
    list = recordRecentFolderPath(list, "X:\\展示\\织女");
    expect(list).toEqual(["X:\\展示\\织女", "X:\\展示\\绯英"]);
  });

  it("相似前缀目录不会被误判为父子关系", () => {
    expect(isStrictAncestorPath("X:\\展示", "X:\\展示2")).toBe(false);
    const list = recordRecentFolderPath(["X:\\展示"], "X:\\展示2");
    expect(list).toEqual(["X:\\展示2", "X:\\展示"]);
  });

  it("支持大小写与尾部斜杠归一化的单条移除与去重", () => {
    expect(isSameRecentPath("X:\\展示\\绯英\\", "x:/展示/绯英")).toBe(true);
    const next = removeRecentFolderPath(
      ["X:\\展示\\绯英", "X:\\展示\\织女"],
      "x:\\展示\\绯英\\",
    );
    expect(next).toEqual(["X:\\展示\\织女"]);
  });

  it("compactRecentFolders 会清理历史残留的中间父目录与驱动器根", () => {
    const compacted = compactRecentFolders([
      HOME_PATH,
      "X:\\",
      "X:\\展示\\绯英",
      "X:\\展示",
      "X:\\展示\\织女",
      "x:\\展示\\绯英\\",
    ]);
    expect(compacted).toEqual(["X:\\展示\\绯英", "X:\\展示\\织女"]);
  });
});
