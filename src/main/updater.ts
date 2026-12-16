import {
  CHECK_INTERVAL_MS,
  CHECK_POLL_MS,
  compareVersions,
  FIRST_CHECK_DELAY_MS,
  parseFeed,
  type UpdateStatus,
} from "../shared/update";

/** The slice of Electron's `autoUpdater` (Squirrel.Mac) the updater uses. */
export type AutoUpdaterLike = {
  setFeedURL(options: { url: string; serverType: "json" }): void;
  checkForUpdates(): void;
  quitAndInstall(): void;
  on(event: "update-downloaded" | "update-not-available" | "error", listener: () => void): unknown;
};

/** Persisted update settings (part of state.json). */
export type UpdateSettings = { autoUpdate: boolean; updateCheckedAt: number; skippedVersion: string | null };

export type UpdaterDeps = {
  currentVersion: string;
  feedUrl: string;
  /** False in unpackaged builds without a test feed: never touch the network, never offer updates. */
  enabled: boolean;
  /** GET the feed and parse it as JSON; rejects on network or HTTP errors. */
  fetchJson: (url: string) => Promise<unknown>;
  /** Called lazily (on first download) so nothing touches Squirrel until the user asks. */
  autoUpdater: () => AutoUpdaterLike;
  settings: () => UpdateSettings;
  saveSettings: (patch: Partial<UpdateSettings>) => void;
  /** Pushes the new status to the renderer. */
  send: (status: UpdateStatus) => void;
  now?: () => number;
  firstCheckDelayMs?: number;
};

/**
 * Checks the GitHub Releases feed at most once a day (when enabled in Settings) and on demand
 * (Tiny Edit → Check for Updates…), and drives the update bar: available → downloading → ready.
 * Downloading and installing is Squirrel.Mac's job; it verifies the update is signed by the same
 * Developer ID as the running app. A downloaded update is installed on the next quit, or right away
 * with Restart Now.
 */
export class Updater {
  private current: UpdateStatus = { kind: "idle" };
  /** Set once Squirrel has the update; nothing more to check for this session. */
  private downloaded: string | null = null;
  private squirrel: AutoUpdaterLike | null = null;
  private firstTimer: ReturnType<typeof setTimeout> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly deps: UpdaterDeps) {}

  get status(): UpdateStatus {
    return this.current;
  }

  /** Schedules the first automatic check after a delay (never during startup), then hourly polls. */
  start(): void {
    if (!this.deps.enabled) return;
    this.firstTimer = setTimeout(() => {
      this.firstTimer = null;
      void this.checkIfDue();
    }, this.deps.firstCheckDelayMs ?? FIRST_CHECK_DELAY_MS);
    this.pollTimer = setInterval(() => void this.checkIfDue(), CHECK_POLL_MS);
  }

  stop(): void {
    if (this.firstTimer) clearTimeout(this.firstTimer);
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.firstTimer = this.pollTimer = null;
  }

  /** Automatic check: only when enabled, idle, and the last check is at least a day old. */
  async checkIfDue(): Promise<void> {
    const s = this.deps.settings();
    if (!this.deps.enabled || !s.autoUpdate || this.downloaded || this.current.kind !== "idle") return;
    if (this.now() - s.updateCheckedAt < CHECK_INTERVAL_MS) return;
    await this.check(false);
  }

  /**
   * Fetches the feed. Manual checks report "up to date" and failures and ignore a skipped version;
   * automatic ones stay silent unless there is something new that was not skipped.
   */
  async check(manual: boolean): Promise<void> {
    if (this.downloaded) {
      if (manual) this.set({ kind: "ready", version: this.downloaded });
      return;
    }
    if (this.current.kind === "downloading" || this.current.kind === "checking") return;
    if (!this.deps.enabled) {
      if (manual) this.set({ kind: "checkFailed" });
      return;
    }
    if (manual) this.set({ kind: "checking" });
    this.deps.saveSettings({ updateCheckedAt: this.now() });
    let release: ReturnType<typeof parseFeed>;
    try {
      release = parseFeed(await this.deps.fetchJson(this.deps.feedUrl));
    } catch {
      release = null;
    }
    if (!release) {
      this.set(manual ? { kind: "checkFailed" } : { kind: "idle" });
      return;
    }
    const newer = compareVersions(release.version, this.deps.currentVersion) > 0;
    if (newer && (manual || this.deps.settings().skippedVersion !== release.version))
      this.set({ kind: "available", version: release.version });
    else this.set(manual ? { kind: "upToDate", version: this.deps.currentVersion } : { kind: "idle" });
  }

  /** Download: hands the feed to Squirrel, which fetches, verifies and stages the zip. */
  download(): void {
    const c = this.current;
    if (c.kind !== "available" && c.kind !== "downloadFailed") return;
    const version = c.version;
    this.set({ kind: "downloading", version });
    try {
      const squirrel = this.squirrelUpdater();
      squirrel.setFeedURL({ url: this.deps.feedUrl, serverType: "json" });
      squirrel.checkForUpdates();
    } catch {
      this.set({ kind: "downloadFailed", version });
    }
  }

  /** Skip this version: never offered automatically again (a newer version still is). */
  skip(version: string): void {
    if (this.current.kind !== "available" || this.current.version !== version) return;
    this.deps.saveSettings({ skippedVersion: version });
    this.set({ kind: "idle" });
  }

  /** Later / OK: hides the bar. A downloaded update still installs on the next quit. */
  dismiss(): void {
    if (this.current.kind === "downloading" || this.current.kind === "checking") return;
    this.set({ kind: "idle" });
  }

  /** Restart Now: quits through the normal close path (saves flush first) and relaunches updated. */
  install(): void {
    if (this.current.kind !== "ready" || !this.squirrel) return;
    this.squirrel.quitAndInstall();
  }

  private squirrelUpdater(): AutoUpdaterLike {
    if (this.squirrel) return this.squirrel;
    const squirrel = this.deps.autoUpdater();
    squirrel.on("update-downloaded", () => {
      if (this.current.kind !== "downloading") return;
      this.downloaded = this.current.version;
      this.set({ kind: "ready", version: this.current.version });
    });
    const failed = (): void => {
      if (this.current.kind === "downloading")
        this.set({ kind: "downloadFailed", version: this.current.version });
    };
    squirrel.on("error", failed);
    squirrel.on("update-not-available", failed);
    this.squirrel = squirrel;
    return squirrel;
  }

  private set(status: UpdateStatus): void {
    this.current = status;
    this.deps.send(status);
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }
}
