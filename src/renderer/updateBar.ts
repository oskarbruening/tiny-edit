import type { Api } from "../shared/ipc";
import { CHANGELOG_URL, isUpdateStatus, type UpdateStatus } from "../shared/update";

export type UpdateBarHooks = {
  download: () => void;
  skip: (version: string) => void;
  install: () => void;
  dismiss: () => void;
  openChangelog: () => void;
};

type Action = { label: string; onClick: () => void };

/**
 * The bar at the top of the editor that offers a new version: "New version 1.4.0 available"
 * (Download / Skip this version), then "Restart to open new version" (Restart now / Later).
 * Separate from the file notice bar so an update never hides a conflict or save error.
 */
export class UpdateBar {
  private readonly text: HTMLElement;
  private readonly actions: HTMLElement;

  constructor(
    private readonly host: HTMLElement,
    private readonly hooks: UpdateBarHooks,
  ) {
    host.classList.add("update-bar");
    host.hidden = true;
    host.setAttribute("role", "status");
    this.text = document.createElement("span");
    this.text.className = "update-bar__text";
    this.actions = document.createElement("span");
    this.actions.className = "update-bar__actions";
    host.append(this.text, this.actions);
  }

  render(status: UpdateStatus): void {
    const h = this.hooks;
    switch (status.kind) {
      case "idle":
        this.host.hidden = true;
        this.text.replaceChildren();
        this.actions.replaceChildren();
        return;
      case "checking":
        return this.show(["Checking for updates…"], []);
      case "upToDate":
        return this.show([`Tiny Edit ${status.version} is the latest version.`], [ok(h)]);
      case "checkFailed":
        return this.show(["Couldn't check for updates. Check your connection and try again."], [ok(h)]);
      case "available":
        return this.show(
          ["New version ", this.versionLink(status.version), " available."],
          [
            { label: "Download", onClick: h.download },
            { label: "Skip this version", onClick: () => h.skip(status.version) },
          ],
        );
      case "downloading":
        return this.show([`Downloading version ${status.version}…`], []);
      case "downloadFailed":
        return this.show(
          [`Couldn't download version ${status.version}.`],
          [
            { label: "Try again", onClick: h.download },
            { label: "Later", onClick: h.dismiss },
          ],
        );
      case "ready":
        return this.show(
          ["Restart to open new version"],
          [
            { label: "Restart now", onClick: h.install },
            { label: "Later", onClick: h.dismiss },
          ],
        );
    }
  }

  get visible(): boolean {
    return !this.host.hidden;
  }

  get message(): string {
    return this.text.textContent;
  }

  private versionLink(version: string): HTMLAnchorElement {
    const a = document.createElement("a");
    a.className = "update-bar__link";
    a.href = CHANGELOG_URL;
    a.textContent = version;
    a.title = "Open the changelog on GitHub";
    a.addEventListener("click", (e) => {
      e.preventDefault();
      this.hooks.openChangelog();
    });
    return a;
  }

  private show(parts: readonly (string | Node)[], actions: readonly Action[]): void {
    this.text.replaceChildren(...parts);
    this.actions.replaceChildren(
      ...actions.map((a) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "update-bar__button";
        b.textContent = a.label;
        b.addEventListener("click", a.onClick);
        return b;
      }),
    );
    this.host.hidden = false;
  }
}

const ok = (h: UpdateBarHooks): Action => ({ label: "OK", onClick: h.dismiss });

/** Wires the bar to main: renders the current status, then every pushed change. Returns an unsubscribe. */
export function installUpdateBar(
  host: HTMLElement,
  api: Pick<
    Api,
    | "getUpdateStatus"
    | "onUpdateStatus"
    | "downloadUpdate"
    | "skipUpdate"
    | "installUpdate"
    | "dismissUpdate"
    | "openExternal"
  >,
): { bar: UpdateBar; dispose: () => void } {
  const bar = new UpdateBar(host, {
    download: () => void api.downloadUpdate(),
    skip: (version) => void api.skipUpdate(version),
    install: () => void api.installUpdate(),
    dismiss: () => void api.dismissUpdate(),
    openChangelog: () => void api.openExternal(CHANGELOG_URL),
  });
  const apply = (status: unknown): void => {
    if (isUpdateStatus(status)) bar.render(status);
  };
  let disposed = false;
  const unsubscribe = api.onUpdateStatus(apply);
  void api.getUpdateStatus().then((status) => {
    if (!disposed) apply(status);
  });
  return {
    bar,
    dispose: () => {
      disposed = true;
      unsubscribe();
    },
  };
}
