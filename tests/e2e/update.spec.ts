import { expect, test } from "@playwright/test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchApp } from "./helpers";

/**
 * Auto-update against a local test feed (TINY_EDIT_UPDATE_FEED is honoured only in unpackaged
 * builds). Downloading and installing is Squirrel.Mac's job and needs a signed release, so it is
 * smoke-tested by hand on a real release (docs/release.md); here the download only has to fail
 * cleanly.
 */
let server: Server;
let feedVersion = "99.0.0";
let feedUrl = "";

test.beforeAll(async () => {
  server = createServer((_req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        currentRelease: feedVersion,
        releases: [
          {
            version: feedVersion,
            // Nothing listens on port 1: Squirrel's download fails fast.
            updateTo: { version: feedVersion, name: feedVersion, url: "https://127.0.0.1:1/none.zip" },
          },
        ],
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  feedUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/update.json`;
});
test.afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

test("update bar: offers a new version, links the changelog, Skip persists; manual checks; settings switch", async () => {
  test.setTimeout(90_000);
  const userData = await mkdtemp(join(tmpdir(), "tiny-edit-update-ud-"));
  try {
    feedVersion = "99.0.0";
    const { app, close } = await launchApp(userData, [], { TINY_EDIT_UPDATE_FEED: feedUrl });
    await app.evaluate(({ shell }) => {
      (globalThis as unknown as { __opened: string[] }).__opened = [];
      shell.openExternal = async (u: string) => {
        (globalThis as unknown as { __opened: string[] }).__opened.push(u);
        return undefined as unknown as void;
      };
    });
    const opened = () => app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened);
    const clickMenu = (id: string) =>
      app.evaluate(({ Menu }, id) => Menu.getApplicationMenu()!.getMenuItemById(id)!.click(), id);
    const page = await app.firstWindow();
    const bar = page.locator(".update-bar");

    // The first automatic check runs shortly after launch (the test feed shortens the delay).
    await expect(bar).toBeVisible({ timeout: 10_000 });
    await expect(bar.locator(".update-bar__text")).toHaveText("New version 99.0.0 available.");
    const link = bar.locator(".update-bar__link");
    await expect(link).toHaveText("99.0.0");
    await expect(link).toHaveCSS("text-decoration-line", "underline");
    await link.click();
    await expect.poll(opened).toEqual(["https://github.com/oskarbruening/tiny-edit/blob/main/CHANGELOG.md"]);
    await expect(bar.locator("button")).toHaveText(["Download", "Skip this version"]);

    // Skip this version hides the bar and is remembered.
    await bar.getByRole("button", { name: "Skip this version" }).click();
    await expect(bar).toBeHidden();
    // state.json is written 250 ms after a change; until then it may not exist yet.
    const state = async (): Promise<Record<string, unknown>> =>
      JSON.parse(await readFile(join(userData, "state.json"), "utf8").catch(() => "{}"));
    await expect.poll(async () => (await state())["skippedVersion"]).toBe("99.0.0");
    expect((await state())["updateCheckedAt"]).toBeGreaterThan(0);

    // A manual check still offers the skipped version; Download fails cleanly here and offers a retry.
    await clickMenu("check-updates");
    await expect(bar.locator(".update-bar__text")).toHaveText("New version 99.0.0 available.");
    await bar.getByRole("button", { name: "Download" }).click();
    await expect(bar.locator(".update-bar__text")).toHaveText("Couldn't download version 99.0.0.", {
      timeout: 30_000,
    });
    await expect(bar.locator("button")).toHaveText(["Try again", "Later"]);
    await bar.getByRole("button", { name: "Later" }).click();
    await expect(bar).toBeHidden();

    // Up to date: the manual check says so, OK closes the bar.
    feedVersion = "0.0.1";
    await clickMenu("check-updates");
    await expect(bar.locator(".update-bar__text")).toHaveText(
      /^Tiny Edit \d+\.\d+\.\d+ is the latest version\.$/,
    );
    await bar.getByRole("button", { name: "OK" }).click();
    await expect(bar).toBeHidden();

    // Help → Tiny Edit on GitHub opens the repository.
    await clickMenu("github");
    await expect.poll(async () => (await opened()).at(-1)).toBe("https://github.com/oskarbruening/tiny-edit");

    // Settings → Updates switch persists.
    await clickMenu("settings");
    const auto = page.locator("#settings-auto-update");
    await expect(auto).toBeChecked();
    await auto.uncheck();
    await expect.poll(async () => (await state())["autoUpdate"]).toBe(false);
    await page.keyboard.press("Escape");
    await close();
  } finally {
    await rm(userData, { recursive: true, force: true });
  }
});

test("update bar: automatic checks stay off when disabled in Settings", async () => {
  feedVersion = "99.0.0";
  const userData = await mkdtemp(join(tmpdir(), "tiny-edit-update-off-"));
  try {
    const first = await launchApp(userData);
    const page = await first.app.firstWindow();
    await page.waitForSelector(".sidebar__empty");
    await page.evaluate(() => window.api.patchState({ autoUpdate: false }));
    await first.close();

    const { app, close } = await launchApp(userData, [], { TINY_EDIT_UPDATE_FEED: feedUrl });
    const again = await app.firstWindow();
    await again.waitForSelector(".sidebar__empty");
    await again.waitForTimeout(2_000);
    await expect(again.locator(".update-bar")).toBeHidden();
    await close();
  } finally {
    await rm(userData, { recursive: true, force: true });
  }
});
