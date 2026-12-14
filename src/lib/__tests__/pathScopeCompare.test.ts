import { describe, expect, it } from "vitest";
import { isSamePath, normalizePathForCompare } from "../pathScope";

describe("normalizePathForCompare", () => {
  it("统一斜杠、去尾斜杠并转小写", () => {
    expect(normalizePathForCompare("C:/Users/Folio/Pics/")).toBe(
      "c:\\users\\folio\\pics",
    );
    expect(normalizePathForCompare("C:\\Users\\Folio\\Pics\\\\")).toBe(
      "c:\\users\\folio\\pics",
    );
  });

  it("保留盘符根，且 C:\\ 与 c: 归一为同一形式", () => {
    expect(normalizePathForCompare("C:\\")).toBe("c:\\");
    expect(normalizePathForCompare("c:")).toBe("c:\\");
    expect(normalizePathForCompare("C:/")).toBe("c:\\");
  });

  it("UNC 路径只去掉多余尾斜杠", () => {
    expect(normalizePathForCompare("\\\\Server\\Share\\Photos\\")).toBe(
      "\\\\server\\share\\photos",
    );
    expect(normalizePathForCompare("//Server/Share/Photos")).toBe(
      "\\\\server\\share\\photos",
    );
  });
});

describe("isSamePath", () => {
  it("忽略大小写、斜杠方向与尾斜杠", () => {
    expect(isSamePath("C:\\Users\\Folio", "c:/users/folio/")).toBe(true);
    expect(isSamePath("C:\\Users\\Folio\\", "C:\\Users\\Folio")).toBe(true);
  });

  it("盘符根与子目录不会被误判为相同", () => {
    expect(isSamePath("C:\\", "c:")).toBe(true);
    expect(isSamePath("C:\\", "C:\\Users")).toBe(false);
    expect(isSamePath("C:\\Users", "C:\\Users2")).toBe(false);
  });

  it("UNC 路径大小写与尾斜杠不影响比较", () => {
    expect(isSamePath("\\\\NAS\\Media\\2024\\", "//nas/media/2024")).toBe(true);
    expect(isSamePath("\\\\NAS\\Media", "\\\\NAS\\Media\\Sub")).toBe(false);
  });

  it("空路径一律返回 false", () => {
    expect(isSamePath("", "")).toBe(false);
    expect(isSamePath("C:\\", "")).toBe(false);
  });
});
