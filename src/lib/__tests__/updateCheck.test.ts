import { describe, expect, it, beforeEach } from "vitest";
import type { UpdateCheckResult } from "../../types/fs";
import {
  formatReleaseDate,
  getIgnoredUpdateVersion,
  normalizeVersion,
  setIgnoredUpdateVersion,
  shouldShowStartupUpdateModal,
} from "../updateCheck";

function makeResult(patch: Partial<UpdateCheckResult> = {}): UpdateCheckResult {
  return {
    current_version: "1.0.0",
    latest_version: "1.1.0",
    has_update: true,
    release_name: "Folio v1.1.0",
    release_notes: "Bug fixes",
    release_url: "https://github.com/swyh-111/Folio/releases/tag/v1.1.0",
    download_url: null,
    asset_name: null,
    asset_size: null,
    published_at: "2026-12-20T08:00:00Z",
    ...patch,
  };
}

describe("updateCheck helpers", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, "window", {
      value: {
        localStorage: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => store.set(k, v),
          removeItem: (k: string) => store.delete(k),
        },
      },
      configurable: true,
    });
  });

  it("normalizes version prefixes cleanly", () => {
    expect(normalizeVersion("v1.0.0")).toBe("1.0.0");
    expect(normalizeVersion(" V1.2.3 ")).toBe("1.2.3");
    expect(normalizeVersion(null)).toBe("");
  });

  it("decides startup modal visibility based on has_update and ignored version", () => {
    expect(shouldShowStartupUpdateModal(makeResult({ has_update: false }), null)).toBe(false);
    expect(shouldShowStartupUpdateModal(makeResult({ latest_version: null }), null)).toBe(false);
    expect(shouldShowStartupUpdateModal(makeResult(), null)).toBe(true);
    expect(shouldShowStartupUpdateModal(makeResult(), "1.1.0")).toBe(false);
    expect(shouldShowStartupUpdateModal(makeResult(), "v1.1.0")).toBe(false);
    expect(shouldShowStartupUpdateModal(makeResult({ latest_version: "1.2.0" }), "1.1.0")).toBe(
      true,
    );
  });

  it("persists and clears ignored version in localStorage", () => {
    expect(getIgnoredUpdateVersion()).toBeNull();
    setIgnoredUpdateVersion("v1.1.0");
    expect(getIgnoredUpdateVersion()).toBe("1.1.0");
    setIgnoredUpdateVersion(null);
    expect(getIgnoredUpdateVersion()).toBeNull();
  });

  it("formats valid ISO release dates and rejects invalid values", () => {
    expect(formatReleaseDate("2026-12-20T08:00:00Z", "zh-CN")).toBeTruthy();
    expect(formatReleaseDate("2026-12-20T08:00:00Z", "en-US")).toBeTruthy();
    expect(formatReleaseDate("not-a-date", "zh-CN")).toBeNull();
    expect(formatReleaseDate(null, "en-US")).toBeNull();
  });
});
