import { beforeEach, describe, expect, it, vi } from "vitest";
import { installUpdateBar, UpdateBar } from "../../../src/renderer/updateBar";
import { CHANGELOG_URL, type UpdateStatus } from "../../../src/shared/update";

function make() {
  const host = document.createElement("div");
  document.body.append(host);
  const hooks = {
    download: vi.fn(),
    skip: vi.fn(),
    install: vi.fn(),
    dismiss: vi.fn(),
    openChangelog: vi.fn(),
  };
  const bar = new UpdateBar(host, hooks);
  const buttons = () => [...host.querySelectorAll<HTMLButtonElement>("button")];
  const labels = () => buttons().map((b) => b.textContent);
  return { host, hooks, bar, buttons, labels };
}

beforeEach(() => document.body.replaceChildren());

describe("UpdateBar", () => {
  it("starts hidden, with its own classes so it never matches the file notice bar", () => {
    const { host, bar } = make();
    expect(host.hidden).toBe(true);
    expect(bar.visible).toBe(false);
    expect(host.classList.contains("update-bar")).toBe(true);
    expect(host.classList.contains("notice")).toBe(false);
    expect(host.getAttribute("role")).toBe("status");
  });

  it("offers a new version with a changelog link, Download and Skip this version", () => {
    const { host, hooks, bar, buttons, labels } = make();
    bar.render({ kind: "available", version: "1.4.0" });
    expect(bar.visible).toBe(true);
    expect(bar.message).toBe("New version 1.4.0 available.");
    const link = host.querySelector<HTMLAnchorElement>(".update-bar__link")!;
    expect(link.textContent).toBe("1.4.0");
    expect(link.getAttribute("href")).toBe(CHANGELOG_URL);
    const click = new MouseEvent("click", { cancelable: true });
    link.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(hooks.openChangelog).toHaveBeenCalledOnce();
    expect(labels()).toEqual(["Download", "Skip this version"]);
    buttons()[0]!.click();
    expect(hooks.download).toHaveBeenCalledOnce();
    buttons()[1]!.click();
    expect(hooks.skip).toHaveBeenCalledWith("1.4.0");
  });

  it("shows progress, then Restart now / Later once downloaded", () => {
    const { hooks, bar, buttons, labels } = make();
    bar.render({ kind: "downloading", version: "1.4.0" });
    expect(bar.message).toBe("Downloading version 1.4.0…");
    expect(labels()).toEqual([]);
    bar.render({ kind: "ready", version: "1.4.0" });
    expect(bar.message).toBe("Restart to open new version");
    expect(labels()).toEqual(["Restart now", "Later"]);
    buttons()[0]!.click();
    expect(hooks.install).toHaveBeenCalledOnce();
    buttons()[1]!.click();
    expect(hooks.dismiss).toHaveBeenCalledOnce();
  });

  it("a failed download offers Try again / Later", () => {
    const { hooks, bar, buttons, labels } = make();
    bar.render({ kind: "downloadFailed", version: "1.4.0" });
    expect(bar.message).toBe("Couldn't download version 1.4.0.");
    expect(labels()).toEqual(["Try again", "Later"]);
    buttons()[0]!.click();
    expect(hooks.download).toHaveBeenCalledOnce();
    buttons()[1]!.click();
    expect(hooks.dismiss).toHaveBeenCalledOnce();
  });

  it("reports manual check results with an OK button", () => {
    const { hooks, bar, buttons, labels } = make();
    bar.render({ kind: "checking" });
    expect(bar.message).toBe("Checking for updates…");
    bar.render({ kind: "upToDate", version: "1.3.0" });
    expect(bar.message).toBe("Tiny Edit 1.3.0 is the latest version.");
    expect(labels()).toEqual(["OK"]);
    buttons()[0]!.click();
    expect(hooks.dismiss).toHaveBeenCalledOnce();
    bar.render({ kind: "checkFailed" });
    expect(bar.message).toBe("Couldn't check for updates. Check your connection and try again.");
  });

  it("idle hides and clears the bar", () => {
    const { host, bar, labels } = make();
    bar.render({ kind: "ready", version: "1.4.0" });
    bar.render({ kind: "idle" });
    expect(host.hidden).toBe(true);
    expect(bar.message).toBe("");
    expect(labels()).toEqual([]);
  });
});

describe("installUpdateBar", () => {
  function fakeApi(initial: UpdateStatus) {
    let push: ((s: UpdateStatus) => void) | null = null;
    const api = {
      getUpdateStatus: vi.fn(async () => initial),
      onUpdateStatus: vi.fn((cb: (s: UpdateStatus) => void) => {
        push = cb;
        return () => (push = null);
      }),
      downloadUpdate: vi.fn(async () => undefined),
      skipUpdate: vi.fn(async () => undefined),
      installUpdate: vi.fn(async () => undefined),
      dismissUpdate: vi.fn(async () => undefined),
      openExternal: vi.fn(async () => undefined),
    };
    return { api, push: (s: unknown) => push?.(s as UpdateStatus) };
  }

  it("renders main's current status, then pushed changes, ignoring malformed payloads", async () => {
    const f = fakeApi({ kind: "ready", version: "1.4.0" });
    const host = document.createElement("div");
    const { bar, dispose } = installUpdateBar(host, f.api);
    await Promise.resolve();
    expect(bar.message).toBe("Restart to open new version");
    f.push({ kind: "available", version: "1.5.0" });
    expect(bar.message).toBe("New version 1.5.0 available.");
    f.push({ kind: "available", version: "<img>" });
    expect(bar.message).toBe("New version 1.5.0 available.");
    host.querySelector<HTMLAnchorElement>("a")!.click();
    expect(f.api.openExternal).toHaveBeenCalledWith(CHANGELOG_URL);
    const [download, skip] = [...host.querySelectorAll("button")];
    download!.click();
    skip!.click();
    expect(f.api.downloadUpdate).toHaveBeenCalled();
    expect(f.api.skipUpdate).toHaveBeenCalledWith("1.5.0");
    f.push({ kind: "ready", version: "1.5.0" });
    const [restart, later] = [...host.querySelectorAll("button")];
    restart!.click();
    later!.click();
    expect(f.api.installUpdate).toHaveBeenCalled();
    expect(f.api.dismissUpdate).toHaveBeenCalled();
    dispose();
    f.push({ kind: "idle" });
    expect(bar.visible).toBe(true);
  });

  it("ignores a status reply that arrives after dispose", async () => {
    const f = fakeApi({ kind: "available", version: "1.4.0" });
    const { bar, dispose } = installUpdateBar(document.createElement("div"), f.api);
    dispose();
    await Promise.resolve();
    expect(bar.visible).toBe(false);
  });
});
