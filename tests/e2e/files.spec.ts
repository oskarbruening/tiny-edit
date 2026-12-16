import { expect, test } from "@playwright/test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchApp } from "./helpers";

test("files flow through window.api: add, read, write with guard, conflict, create", async () => {
  const work = await mkdtemp(join(tmpdir(), "tiny-edit-files-e2e-"));
  const { app, close } = await launchApp();
  try {
    const md = join(work, "notes.md");
    const bin = join(work, "image.png");
    await writeFile(md, "\uFEFF# Title\r\nline\r\n");
    await writeFile(bin, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0]));

    const page = await app.firstWindow();
    await page.waitForSelector("#app");
    // Stub the native Save dialog: it would block the test (Playwright cannot drive it).
    await app.evaluate(
      ({ dialog }, p) => {
        dialog.showSaveDialog = (async () => ({
          canceled: false,
          filePath: p,
        })) as typeof dialog.showSaveDialog;
      },
      join(work, "fresh"),
    );

    const r1 = await page.evaluate(
      async ({ md, bin, work }) => {
        const api = window.api;
        const before = await api.readFile(md).then(
          () => "readable",
          (e: Error) => e.message,
        );
        const add = await api.addFiles([md, bin]);
        const read = await api.readFile(md);
        const w1 = await api.writeFile({
          path: md,
          text: "# Title\nedited\n",
          eol: read.eol,
          bom: read.bom,
          expected: read.stamp,
        });
        const created = await api.createFile(work);
        const state = await api.getState();
        return { before, add, read, w1, created, files: state.files.map((f) => f.path) };
      },
      { md, bin, work },
    );
    expect(r1.before).toContain("not in the file list");
    expect(r1.add.added).toEqual([md]);
    expect(r1.add.rejected).toEqual([{ path: bin, reason: "extension" }]); // main also shows a "couldn't open" sheet
    expect(r1.read).toMatchObject({
      text: "# Title\nline\n",
      eol: "\r\n",
      bom: true,
      large: false,
      readOnly: false,
    });
    expect(r1.w1.ok).toBe(true);
    expect(await readFile(md, "utf8")).toBe("\uFEFF# Title\r\nedited\r\n");
    expect(r1.created).toEqual({ ok: true, path: join(work, "fresh.md") });
    expect(r1.files).toEqual([md, join(work, "fresh.md")]);

    // External change → guarded write conflicts; force wins.
    await new Promise((r) => setTimeout(r, 20));
    await writeFile(md, "changed elsewhere");
    const r2 = await page.evaluate(
      async ({ md, stamp }) => {
        const api = window.api;
        const conflict = await api.writeFile({
          path: md,
          text: "mine",
          eol: "\n",
          bom: false,
          expected: stamp,
        });
        const forced = await api.writeFile({
          path: md,
          text: "mine",
          eol: "\n",
          bom: false,
          expected: stamp,
          force: true,
        });
        return { conflict, forced };
      },
      { md, stamp: r1.w1.ok ? r1.w1.stamp : null },
    );
    expect(r2.conflict.ok).toBe(false);
    expect(r2.forced.ok).toBe(true);
    expect(await readFile(md, "utf8")).toBe("mine");

    await close();
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test("a file named on the command line opens in the sidebar and becomes active", async () => {
  const work = await mkdtemp(join(tmpdir(), "tiny-edit-cli-e2e-"));
  try {
    const md = join(work, "from-cli.md");
    await writeFile(md, "# From the command line\n");

    const { app, close } = await launchApp(undefined, [md]);
    try {
      const page = await app.firstWindow();
      await page.waitForSelector("#app");
      // The argv path is queued before ready and drained once the renderer attaches.
      await page.waitForSelector(`.sidebar__item[data-path="${md}"]`);
      const files = await page.evaluate(async () => (await window.api.getState()).files.map((f) => f.path));
      expect(files).toEqual([md]);
      await expect(page.locator(`.sidebar__item.is-active[data-path="${md}"]`)).toHaveCount(1);
    } finally {
      await close();
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test("the file list survives a relaunch", async () => {
  const work = await mkdtemp(join(tmpdir(), "tiny-edit-files-e2e-"));
  const userData = await mkdtemp(join(tmpdir(), "tiny-edit-files-ud-"));
  try {
    const md = join(work, "a.md");
    await writeFile(md, "a");
    const first = await launchApp(userData);
    const page = await first.app.firstWindow();
    await page.waitForSelector("#app");
    await page.evaluate((md) => window.api.addFiles([md]), md);
    await first.app.close();

    const second = await launchApp(userData);
    const page2 = await second.app.firstWindow();
    await page2.waitForSelector("#app");
    const files = await page2.evaluate(async () => (await window.api.getState()).files.map((f) => f.path));
    expect(files).toEqual([md]);
    await second.app.close();
  } finally {
    await rm(work, { recursive: true, force: true });
    await rm(userData, { recursive: true, force: true });
  }
});
