import { describe, expect, it } from "vitest";
import {
  DEFAULT_FONT_SIZE,
  defaultState,
  FONT_SLIDER_RANGE,
  MAX_RECENTLY_CLOSED,
  parseFiles,
  parsePatch,
  parseRecentlyClosed,
  parseState,
  parseTheme,
  parseWindowBounds,
  STATE_VERSION,
} from "../../../src/shared/state";

describe("defaultState", () => {
  it("matches the brief: 950×500, 200 px sidebar, 14 px, auto theme, no files", () => {
    const d = defaultState();
    expect(d.version).toBe(STATE_VERSION);
    expect(d.window).toEqual({ width: 950, height: 500 });
    expect(d.sidebarWidth).toBe(200);
    expect(d.sidebarVisible).toBe(true);
    expect(d.fontSize).toBe(14);
    expect(d.highlight).toBe(true);
    expect(d.theme.mode).toBe("auto");
    expect(d.activePath).toBeNull();
    expect(d.files).toEqual([]);
    expect(d.recentlyClosed).toEqual([]);
  });
});

describe("parseRecentlyClosed", () => {
  it("keeps order, de-duplicates (first wins), drops non-strings, and caps the length", () => {
    expect(parseRecentlyClosed(["/a", "/b", "/a", 7, "", "/c"])).toEqual(["/a", "/b", "/c"]);
    expect(parseRecentlyClosed("nope")).toEqual([]);
    const many = Array.from({ length: MAX_RECENTLY_CLOSED + 5 }, (_, i) => `/f${i}`);
    expect(parseRecentlyClosed(many)).toHaveLength(MAX_RECENTLY_CLOSED);
  });
});

describe("parseState", () => {
  it("returns defaults for non-objects", () => {
    for (const raw of [null, undefined, 42, "x", [], true]) expect(parseState(raw)).toEqual(defaultState());
  });

  it("round-trips a valid state and drops unknown keys", () => {
    const d = defaultState();
    const full = {
      ...d,
      window: { x: 10, y: 20, width: 800, height: 600 },
      sidebarWidth: 240,
      sidebarVisible: false,
      fontSize: 16,
      highlight: false,
      theme: { mode: "fixed", light: "a", dark: "b", fixed: "c" },
      files: [{ path: "/a.md", anchor: 3, head: 7, scrollTop: 100 }],
      activePath: "/a.md",
      recentlyClosed: ["/old1.md", "/old2.md"],
      autoUpdate: false,
      updateCheckedAt: 1_700_000_000_000,
      skippedVersion: "1.4.0",
      junk: 1,
    };
    const parsed = parseState(full);
    expect(parsed).not.toHaveProperty("junk");
    expect(parsed).toEqual({ ...full, junk: undefined, version: STATE_VERSION });
  });

  it("falls back field by field", () => {
    const parsed = parseState({
      version: 99,
      window: "nope",
      sidebarWidth: "wide",
      sidebarVisible: "yes",
      fontSize: null,
      highlight: "yes",
      theme: 7,
      files: "none",
      activePath: "/missing.md",
    });
    expect(parsed).toEqual(defaultState());
  });

  it("clamps numeric ranges", () => {
    const parsed = parseState({ sidebarWidth: 5, fontSize: 500 });
    expect(parsed.sidebarWidth).toBe(120);
    expect(parsed.fontSize).toBe(48);
    expect(parseState({ sidebarWidth: 9999, fontSize: 1 })).toMatchObject({ sidebarWidth: 600, fontSize: 8 });
  });

  it("nulls activePath when it is not in files", () => {
    expect(parseState({ files: [{ path: "/a.md" }], activePath: "/b.md" }).activePath).toBeNull();
    expect(parseState({ files: [{ path: "/a.md" }], activePath: "/a.md" }).activePath).toBe("/a.md");
  });
});

describe("parseWindowBounds", () => {
  const fb = { width: 950, height: 500 };
  it("enforces the minimum size and rounds", () => {
    expect(parseWindowBounds({ width: 10.4, height: 10 }, fb)).toEqual({ width: 400, height: 300 });
    expect(parseWindowBounds({ width: 800.6, height: 600.2 }, fb)).toEqual({ width: 801, height: 600 });
  });
  it("keeps position only when both x and y are numbers", () => {
    expect(parseWindowBounds({ x: 1, width: 800, height: 600 }, fb)).toEqual({ width: 800, height: 600 });
    expect(parseWindowBounds({ x: 1.2, y: -3.7, width: 800, height: 600 }, fb)).toEqual({
      x: 1,
      y: -4,
      width: 800,
      height: 600,
    });
  });
  it("uses the fallback for missing fields and non-objects", () => {
    expect(parseWindowBounds({}, fb)).toEqual(fb);
    expect(parseWindowBounds(null, fb)).toEqual(fb);
    expect(parseWindowBounds({ width: NaN, height: Infinity }, fb)).toEqual(fb);
  });
});

describe("font-size slider range", () => {
  it("spans 10-18 px with the default inside it", () => {
    expect(FONT_SLIDER_RANGE).toEqual({ min: 10, max: 18 });
    expect(DEFAULT_FONT_SIZE).toBe(14);
    expect(defaultState().fontSize).toBe(DEFAULT_FONT_SIZE);
  });
});

describe("default theme", () => {
  it("is Automatic with macOS Light / macOS Dark, Fixed on macOS Light", () => {
    expect(defaultState().theme).toEqual({
      mode: "auto",
      light: "macos-light",
      dark: "macos-dark",
      fixed: "macos-light",
    });
  });
});

describe("parseTheme", () => {
  const fb = { mode: "auto" as const, light: "l", dark: "d", fixed: "f" };
  it("accepts only known modes and non-empty ids", () => {
    expect(parseTheme({ mode: "fixed", light: "", dark: 3, fixed: "x" }, fb)).toEqual({
      mode: "fixed",
      light: "l",
      dark: "d",
      fixed: "x",
    });
    expect(parseTheme({ mode: "weird" }, fb)).toEqual(fb);
    expect(parseTheme({ mode: "auto" }, { ...fb, mode: "fixed" }).mode).toBe("auto");
    expect(parseTheme("x", fb)).toEqual(fb);
  });
});

describe("parseFiles", () => {
  it("drops invalid entries, de-duplicates, defaults head to anchor", () => {
    const files = parseFiles([
      { path: "/a.md", anchor: 5 },
      { path: "/a.md", anchor: 9 },
      { path: "", anchor: 1 },
      "junk",
      { path: "/b.md", anchor: -4, head: 2.6, scrollTop: "x" },
    ]);
    expect(files).toEqual([
      { path: "/a.md", anchor: 5, head: 5, scrollTop: 0 },
      { path: "/b.md", anchor: 0, head: 3, scrollTop: 0 },
    ]);
  });
  it("returns [] for non-arrays", () => {
    expect(parseFiles({})).toEqual([]);
  });
});

describe("update settings", () => {
  it("default to automatic checks, never checked, nothing skipped", () => {
    const d = defaultState();
    expect([d.autoUpdate, d.updateCheckedAt, d.skippedVersion]).toEqual([true, 0, null]);
  });

  it("fall back field by field when invalid", () => {
    const parsed = parseState({ autoUpdate: "yes", updateCheckedAt: -5, skippedVersion: "1.4" });
    expect([parsed.autoUpdate, parsed.updateCheckedAt, parsed.skippedVersion]).toEqual([true, 0, null]);
    expect(parseState({ updateCheckedAt: "x" }).updateCheckedAt).toBe(0);
  });

  it("only autoUpdate is patchable by the renderer", () => {
    const current = defaultState();
    expect(parsePatch({ autoUpdate: false }, current)).toEqual({ autoUpdate: false });
    expect(parsePatch({ autoUpdate: "no", updateCheckedAt: 5, skippedVersion: "9.9.9" }, current)).toEqual(
      {},
    );
  });
});

describe("parsePatch", () => {
  const current = { ...defaultState(), files: [{ path: "/a.md", anchor: 0, head: 0, scrollTop: 0 }] };

  it("ignores unknown and invalid keys", () => {
    expect(
      parsePatch(
        { version: 2, window: { width: 1 }, sidebarWidth: "x", fontSize: null, highlight: "off", nope: 1 },
        current,
      ),
    ).toEqual({});
    expect(parsePatch(null, current)).toEqual({});
  });

  it("validates each present key", () => {
    expect(
      parsePatch(
        { sidebarWidth: 1, sidebarVisible: false, fontSize: 20, highlight: false, theme: { mode: "fixed" } },
        current,
      ),
    ).toEqual({
      sidebarWidth: 120,
      sidebarVisible: false,
      fontSize: 20,
      highlight: false,
      theme: { ...current.theme, mode: "fixed" },
    });
  });

  it("checks activePath against the patched files first, then the current ones", () => {
    expect(parsePatch({ activePath: "/a.md" }, current)).toEqual({ activePath: "/a.md" });
    expect(parsePatch({ activePath: "/zzz.md" }, current)).toEqual({ activePath: null });
    expect(parsePatch({ activePath: null }, current)).toEqual({ activePath: null });
    expect(parsePatch({ files: [{ path: "/n.md" }], activePath: "/n.md" }, current)).toEqual({
      files: [{ path: "/n.md", anchor: 0, head: 0, scrollTop: 0 }],
      activePath: "/n.md",
    });
    expect(parsePatch({ files: [{ path: "/n.md" }], activePath: "/a.md" }, current).activePath).toBeNull();
  });
});
