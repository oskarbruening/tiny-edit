import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Updater, type AutoUpdaterLike, type UpdateSettings } from "../../../src/main/updater";
import {
  CHECK_INTERVAL_MS,
  CHECK_POLL_MS,
  FIRST_CHECK_DELAY_MS,
  type UpdateStatus,
} from "../../../src/shared/update";

const FEED = "https://example.com/update.json";
const feed = (version: string) => ({
  currentRelease: version,
  releases: [{ version, updateTo: { version, url: `https://example.com/${version}.zip` } }],
});

class FakeSquirrel implements AutoUpdaterLike {
  listeners = new Map<string, () => void>();
  setFeedURL = vi.fn();
  checkForUpdates = vi.fn();
  quitAndInstall = vi.fn();
  on(event: string, listener: () => void) {
    this.listeners.set(event, listener);
    return this;
  }
  emit(event: string) {
    this.listeners.get(event)?.();
  }
}

let settings: UpdateSettings;
let sent: UpdateStatus[];
let now: number;
let squirrel: FakeSquirrel;
let fetchJson: ReturnType<typeof vi.fn<(url: string) => Promise<unknown>>>;

function make(over: Partial<ConstructorParameters<typeof Updater>[0]> = {}, realClock = false) {
  return new Updater({
    currentVersion: "1.3.0",
    feedUrl: FEED,
    enabled: true,
    fetchJson,
    autoUpdater: () => squirrel,
    settings: () => settings,
    saveSettings: (patch) => (settings = { ...settings, ...patch }),
    send: (s) => sent.push(s),
    ...(realClock ? {} : { now: () => now }),
    ...over,
  });
}

beforeEach(() => {
  settings = { autoUpdate: true, updateCheckedAt: 0, skippedVersion: null };
  sent = [];
  now = 10 * CHECK_INTERVAL_MS;
  squirrel = new FakeSquirrel();
  fetchJson = vi.fn<(url: string) => Promise<unknown>>(async () => feed("1.4.0"));
});
afterEach(() => vi.useRealTimers());

describe("Updater", () => {
  it("offers a newer version found by an automatic check and records the check time", async () => {
    const u = make();
    await u.checkIfDue();
    expect(fetchJson).toHaveBeenCalledWith(FEED);
    expect(u.status).toEqual({ kind: "available", version: "1.4.0" });
    expect(sent).toEqual([{ kind: "available", version: "1.4.0" }]);
    expect(settings.updateCheckedAt).toBe(now);
  });

  it("checks at most once a day, only when enabled and switched on", async () => {
    settings.updateCheckedAt = now - CHECK_INTERVAL_MS + 1;
    await make().checkIfDue();
    settings = { ...settings, updateCheckedAt: 0, autoUpdate: false };
    await make().checkIfDue();
    settings.autoUpdate = true;
    await make({ enabled: false }).checkIfDue();
    expect(fetchJson).not.toHaveBeenCalled();
  });

  it("does not re-check while something is already showing", async () => {
    const u = make();
    await u.checkIfDue();
    settings.updateCheckedAt = 0;
    await u.checkIfDue();
    expect(fetchJson).toHaveBeenCalledTimes(1);
  });

  it("automatic checks stay silent when up to date, skipped, or failing", async () => {
    fetchJson.mockResolvedValueOnce(feed("1.3.0"));
    const u = make();
    await u.checkIfDue();
    expect(sent).toEqual([{ kind: "idle" }]);
    settings = { ...settings, updateCheckedAt: 0, skippedVersion: "1.4.0" };
    await u.checkIfDue();
    expect(u.status).toEqual({ kind: "idle" });
    settings.updateCheckedAt = 0;
    fetchJson.mockRejectedValueOnce(new Error("offline"));
    await u.checkIfDue();
    settings.updateCheckedAt = 0;
    fetchJson.mockResolvedValueOnce({ junk: true });
    await u.checkIfDue();
    expect(sent.every((s) => s.kind === "idle")).toBe(true);
  });

  it("manual checks report up to date, failures, and ignore a skipped version", async () => {
    const u = make();
    fetchJson.mockResolvedValueOnce(feed("1.3.0"));
    await u.check(true);
    expect(sent).toEqual([{ kind: "checking" }, { kind: "upToDate", version: "1.3.0" }]);
    fetchJson.mockRejectedValueOnce(new Error("offline"));
    await u.check(true);
    expect(u.status).toEqual({ kind: "checkFailed" });
    settings.skippedVersion = "1.4.0";
    await u.check(true);
    expect(u.status).toEqual({ kind: "available", version: "1.4.0" });
  });

  it("a manual check in a build without updates reports a failure without touching the network", async () => {
    const u = make({ enabled: false });
    await u.check(true);
    await u.check(false);
    expect(fetchJson).not.toHaveBeenCalled();
    expect(sent).toEqual([{ kind: "checkFailed" }]);
  });

  it("downloads through Squirrel, then offers a restart that quits and installs", async () => {
    const u = make();
    u.install(); // nothing ready yet
    u.download(); // nothing available yet
    expect(squirrel.setFeedURL).not.toHaveBeenCalled();
    await u.check(false);
    u.download();
    expect(u.status).toEqual({ kind: "downloading", version: "1.4.0" });
    expect(squirrel.setFeedURL).toHaveBeenCalledWith({ url: FEED, serverType: "json" });
    expect(squirrel.checkForUpdates).toHaveBeenCalledOnce();
    await u.check(true); // busy: ignored
    u.dismiss(); // can't dismiss a running download
    expect(u.status.kind).toBe("downloading");
    squirrel.emit("update-downloaded");
    expect(u.status).toEqual({ kind: "ready", version: "1.4.0" });
    u.install();
    expect(squirrel.quitAndInstall).toHaveBeenCalledOnce();
  });

  it("Later hides the ready bar for good; only a manual check shows it again", async () => {
    const u = make();
    await u.check(false);
    u.download();
    squirrel.emit("update-downloaded");
    u.dismiss();
    expect(u.status).toEqual({ kind: "idle" });
    settings.updateCheckedAt = 0;
    await u.checkIfDue();
    expect(u.status).toEqual({ kind: "idle" });
    expect(fetchJson).toHaveBeenCalledTimes(1);
    await u.check(true);
    expect(u.status).toEqual({ kind: "ready", version: "1.4.0" });
  });

  it("reports a failed download (error, nothing found, or Squirrel throwing) and allows a retry", async () => {
    const u = make();
    await u.check(false);
    u.download();
    squirrel.emit("error");
    expect(u.status).toEqual({ kind: "downloadFailed", version: "1.4.0" });
    u.download();
    squirrel.emit("update-not-available");
    expect(u.status).toEqual({ kind: "downloadFailed", version: "1.4.0" });
    squirrel.setFeedURL.mockImplementationOnce(() => {
      throw new Error("Could not get code signature for running application");
    });
    u.download();
    expect(u.status).toEqual({ kind: "downloadFailed", version: "1.4.0" });
    // Late events outside a download change nothing.
    squirrel.emit("error");
    squirrel.emit("update-downloaded");
    expect(u.status).toEqual({ kind: "downloadFailed", version: "1.4.0" });
    u.dismiss();
    expect(u.status).toEqual({ kind: "idle" });
  });

  it("skip remembers only the version on offer", async () => {
    const u = make();
    await u.check(false);
    u.skip("9.9.9");
    expect(settings.skippedVersion).toBeNull();
    u.skip("1.4.0");
    expect(settings.skippedVersion).toBe("1.4.0");
    expect(u.status).toEqual({ kind: "idle" });
    u.skip("1.4.0");
    expect(sent.filter((s) => s.kind === "idle")).toHaveLength(1);
  });

  it("start() waits before the first check, polls hourly, and stop() cancels both", async () => {
    vi.useFakeTimers();
    const u = make();
    u.start();
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS - 1);
    expect(fetchJson).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchJson).toHaveBeenCalledTimes(1);
    u.skip("1.4.0");
    now += CHECK_INTERVAL_MS;
    await vi.advanceTimersByTimeAsync(CHECK_POLL_MS);
    expect(fetchJson).toHaveBeenCalledTimes(2);
    u.stop();
    now += CHECK_INTERVAL_MS;
    await vi.advanceTimersByTimeAsync(CHECK_POLL_MS * 2);
    expect(fetchJson).toHaveBeenCalledTimes(2);
    u.stop();
  });

  it("start() does nothing in a build without updates; default clock and delay are used when not injected", async () => {
    vi.useFakeTimers();
    make({ enabled: false }).start();
    await vi.advanceTimersByTimeAsync(CHECK_POLL_MS * 2);
    expect(fetchJson).not.toHaveBeenCalled();
    vi.setSystemTime(5 * CHECK_INTERVAL_MS);
    const u = make({ firstCheckDelayMs: 10 }, true);
    u.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(settings.updateCheckedAt).toBe(5 * CHECK_INTERVAL_MS + 10);
    u.stop();
  });
});
