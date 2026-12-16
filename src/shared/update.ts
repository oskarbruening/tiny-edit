/**
 * Auto-update: feed format, version comparison and the status the update bar renders.
 * Releases are GitHub Releases built by .github/workflows/release.yml, which uploads `update.json`
 * (Squirrel.Mac's "json" feed format) next to the signed, notarised zip. See docs/release.md.
 */

import { REPO_URL } from "./constants";

/** Always the newest published (non-draft, non-prerelease) release's feed. */
export const UPDATE_FEED_URL = `${REPO_URL}/releases/latest/download/update.json`;
/** Where the version link in the update bar points. */
export const CHANGELOG_URL = `${REPO_URL}/blob/main/CHANGELOG.md`;
/** Automatic checks run at most this often. */
export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** How often the running app asks "is a daily check due?" (cheap, no network unless due). */
export const CHECK_POLL_MS = 60 * 60 * 1000;
/** Delay after launch before the first automatic check, so startup never touches the network. */
export const FIRST_CHECK_DELAY_MS = 30 * 1000;
/** Env var that points the updater at a test feed; honoured only in unpackaged (dev/E2E) builds. */
export const UPDATE_FEED_ENV = "TINY_EDIT_UPDATE_FEED";

/**
 * What the update bar shows. `upToDate` and `checkFailed` only follow a manual check
 * (Tiny Edit → Check for Updates…); automatic checks fail silently.
 */
export type UpdateStatus =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "upToDate"; version: string }
  | { kind: "checkFailed" }
  | { kind: "available"; version: string }
  | { kind: "downloading"; version: string }
  | { kind: "downloadFailed"; version: string }
  | { kind: "ready"; version: string };

export type FeedRelease = { version: string; url: string };

const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)$/;

/** Plain `major.minor.patch` only; anything else (prereleases, junk) is not a version we offer. */
export function isVersion(v: unknown): v is string {
  return typeof v === "string" && VERSION_RE.test(v);
}

/** Negative when a < b, 0 when equal, positive when a > b. Both must pass isVersion. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Reads the newest release from a Squirrel.Mac JSON feed:
 * `{ currentRelease, releases: [{ version, updateTo: { version, url, … } }] }`.
 * Untrusted input: returns null unless the version is plain semver and the zip URL is https.
 */
export function parseFeed(raw: unknown): FeedRelease | null {
  if (!isRecord(raw) || !isVersion(raw["currentRelease"]) || !Array.isArray(raw["releases"])) return null;
  const current = raw["currentRelease"];
  for (const r of raw["releases"]) {
    if (!isRecord(r) || r["version"] !== current || !isRecord(r["updateTo"])) continue;
    const url = r["updateTo"]["url"];
    if (typeof url !== "string") return null;
    try {
      if (new URL(url).protocol !== "https:") return null;
    } catch {
      return null;
    }
    return { version: current, url };
  }
  return null;
}

/** True when a valid status payload (pushed from main) – the renderer never trusts shapes blindly. */
export function isUpdateStatus(v: unknown): v is UpdateStatus {
  if (!isRecord(v)) return false;
  switch (v["kind"]) {
    case "idle":
    case "checking":
    case "checkFailed":
      return true;
    case "upToDate":
    case "available":
    case "downloading":
    case "downloadFailed":
    case "ready":
      return isVersion(v["version"]);
    default:
      return false;
  }
}
