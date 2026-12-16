import { describe, expect, it } from "vitest";
import {
  CHANGELOG_URL,
  compareVersions,
  isUpdateStatus,
  isVersion,
  parseFeed,
  UPDATE_FEED_URL,
} from "../../../src/shared/update";

const feed = (version: string, url = `https://example.com/tiny-edit-${version}.zip`) => ({
  currentRelease: version,
  releases: [{ version, updateTo: { version, pub_date: "2026-12-16T00:00:00Z", name: version, url } }],
});

describe("update helpers", () => {
  it("points at the repository's latest release feed and changelog", () => {
    expect(UPDATE_FEED_URL).toBe(
      "https://github.com/oskarbruening/tiny-edit/releases/latest/download/update.json",
    );
    expect(CHANGELOG_URL).toBe("https://github.com/oskarbruening/tiny-edit/blob/main/CHANGELOG.md");
  });

  it("accepts only plain major.minor.patch versions", () => {
    expect(isVersion("1.4.0")).toBe(true);
    expect(isVersion("10.20.300")).toBe(true);
    for (const v of ["1.4", "1.4.0-beta.1", "v1.4.0", "", " 1.4.0", 140, null])
      expect(isVersion(v)).toBe(false);
  });

  it("compares versions numerically, not as strings", () => {
    expect(compareVersions("0.10.0", "0.9.9")).toBeGreaterThan(0);
    expect(compareVersions("1.4.0", "1.4.0")).toBe(0);
    expect(compareVersions("1.4.0", "1.4.1")).toBeLessThan(0);
    expect(compareVersions("2.0.0", "1.99.99")).toBeGreaterThan(0);
  });

  it("parses the newest release from a Squirrel JSON feed", () => {
    expect(parseFeed(feed("1.4.0"))).toEqual({
      version: "1.4.0",
      url: "https://example.com/tiny-edit-1.4.0.zip",
    });
    // The release matching currentRelease is the one used, wherever it sits in the list.
    const many = {
      currentRelease: "1.4.0",
      releases: [feed("1.3.0").releases[0], feed("1.4.0").releases[0]],
    };
    expect(parseFeed(many)?.version).toBe("1.4.0");
  });

  it("rejects malformed or unsafe feeds", () => {
    expect(parseFeed(null)).toBeNull();
    expect(parseFeed([])).toBeNull();
    expect(parseFeed({ currentRelease: "1.4.0" })).toBeNull();
    expect(parseFeed({ ...feed("1.4.0"), currentRelease: "1.4.0-beta" })).toBeNull();
    expect(parseFeed({ currentRelease: "1.4.0", releases: [feed("1.3.0").releases[0]] })).toBeNull();
    expect(parseFeed({ currentRelease: "1.4.0", releases: [null, { version: "1.4.0" }] })).toBeNull();
    expect(parseFeed(feed("1.4.0", "http://example.com/a.zip"))).toBeNull();
    expect(parseFeed(feed("1.4.0", "not a url"))).toBeNull();
    const noUrl = {
      currentRelease: "1.4.0",
      releases: [{ version: "1.4.0", updateTo: { version: "1.4.0" } }],
    };
    expect(parseFeed(noUrl)).toBeNull();
  });

  it("validates status payloads pushed from main", () => {
    for (const s of [
      { kind: "idle" },
      { kind: "checking" },
      { kind: "checkFailed" },
      { kind: "upToDate", version: "1.0.0" },
      { kind: "available", version: "1.4.0" },
      { kind: "downloading", version: "1.4.0" },
      { kind: "downloadFailed", version: "1.4.0" },
      { kind: "ready", version: "1.4.0" },
    ])
      expect(isUpdateStatus(s)).toBe(true);
    for (const s of [null, "ready", { kind: "ready" }, { kind: "available", version: "x" }, { kind: "boom" }])
      expect(isUpdateStatus(s)).toBe(false);
  });
});
