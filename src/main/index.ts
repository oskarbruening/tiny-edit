// Wiring only. Logic lives in the sibling modules so it can be unit-tested without Electron.
import {
  app,
  autoUpdater,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  net,
  protocol,
  screen,
  shell,
  type SaveDialogOptions,
} from "electron";
import * as fs from "node:fs";
import { join } from "node:path";
import { createMainWindow } from "./window";
import { APP_SCHEME, createAppProtocolHandler, RENDERER_ORIGIN, RENDERER_URL } from "./appProtocol";
import { hardenWebContents } from "./security";
import { StateStore } from "./state";
import { openPaths, registerIpc, trustedSenderFor } from "./ipc";
import { fileContextTemplate, menuTemplate } from "./menu";
import { OpenQueue } from "./openQueue";
import { fileArgsFrom } from "./cliArgs";
import { UserThemes } from "./themes";
import { BUILTIN_THEMES, resolveTheme, type Appearance } from "../shared/themes";
import { displayName, formatOf } from "../shared/text";
import { recentItems } from "./recent";
import { APP_NAME } from "../shared/constants";
import { describeRejections, Files, type Rejection } from "./files";
import { FlushGate, guardClose } from "./flushGate";
import { Watcher } from "./watcher";
import { CHANNELS } from "../shared/ipc";
import { trackWindowState, validateBounds } from "./windowState";
import { REPO_URL, USER_DATA_ENV } from "../shared/constants";
import { UPDATE_FEED_ENV, UPDATE_FEED_URL } from "../shared/update";
import { Updater } from "./updater";

const userData = process.env[USER_DATA_ENV];
if (userData) app.setPath("userData", userData);

// Held keys repeat instead of opening the accent popover (Neo does the same).
if (process.platform === "darwin") app.commandLine.appendSwitch("disable-features", "ApplePressAndHold");

// The renderer's own scheme must be registered before `ready` (see appProtocol.ts).
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: false },
  },
]);

// Finder double-clicks and Dock drops can arrive before `ready`; register first, drain later.
const openQueue = new OpenQueue();
app.on("open-file", (event, path) => {
  event.preventDefault();
  openQueue.push(path);
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  const store = new StateStore({ filePath: join(app.getPath("userData"), "state.json"), fs });

  // Files named on our own command line (`tiny-edit file`, `open --args`, the bundle binary run
  // directly). Finder/Dock opens arrive via the `open-file` handler above. Queued either way until
  // the window is ready.
  for (const path of fileArgsFrom(process.argv, process.cwd(), app.isPackaged)) openQueue.push(path);

  app.on("second-instance", (_event, argv, workingDirectory) => {
    // A second `tiny-edit file` relays its argv here; route the files through the same queue.
    for (const path of fileArgsFrom(argv, workingDirectory, app.isPackaged)) openQueue.push(path);
    const [win] = BrowserWindow.getAllWindows();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.on("web-contents-created", (_event, contents) => hardenWebContents(contents));

  app.whenReady().then(async () => {
    const state = store.load();
    protocol.handle(
      APP_SCHEME,
      createAppProtocolHandler({
        root: join(__dirname, "../renderer"),
        readFile: (p) => fs.promises.readFile(p),
      }),
    );
    const appearance = (): Appearance => (nativeTheme.shouldUseDarkColors ? "dark" : "light");
    const userThemes = new UserThemes({
      dir: join(app.getPath("userData"), "themes"),
      fs: { promises: fs.promises, watch: (dir, listener) => fs.watch(dir, listener) },
      onChange: (list) => {
        send(CHANNELS.themesChanged, allThemes());
        rebuildMenu();
        applyBackground();
        void list;
      },
    });
    await userThemes.start();
    const allThemes = () => [...BUILTIN_THEMES, ...userThemes.current];
    const currentTheme = () => resolveTheme(store.get().theme, allThemes(), appearance());
    const devUrl = process.env["ELECTRON_RENDERER_URL"];
    const rendererUrl = devUrl ?? RENDERER_URL;
    const flushGate = new FlushGate();
    const files = new Files(fs);
    const send = (channel: string, payload: unknown): void => {
      for (const w of BrowserWindow.getAllWindows()) w.webContents.send(channel, payload);
    };
    const watcher = new Watcher({
      watch: (dir, listener) => fs.watch(dir, listener),
      stat: (path) => files.stat(path),
      onChanged: (path, stamp) => send(CHANNELS.watchChanged, { path, stamp }),
      onMissing: (path) => send(CHANNELS.watchMissing, { path }),
    });
    watcher.setPaths(state.files.map((f) => f.path));
    store.subscribe((s) => watcher.setPaths(s.files.map((f) => f.path)));
    const pickFiles = async (): Promise<string[]> => {
      const [win] = BrowserWindow.getAllWindows();
      const result = win
        ? await dialog.showOpenDialog(win, { properties: ["openFile", "multiSelections"] })
        : await dialog.showOpenDialog({ properties: ["openFile", "multiSelections"] });
      return result.canceled ? [] : result.filePaths;
    };
    /** Cmd+N: the native Save dialog picks the new file's folder and name. */
    const pickSavePath = async (defaultPath: string): Promise<string | null> => {
      const [win] = BrowserWindow.getAllWindows();
      const options: SaveDialogOptions = {
        title: "New File",
        defaultPath,
        buttonLabel: "Create",
        properties: ["createDirectory", "showOverwriteConfirmation"],
      };
      const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
      return result.canceled || !result.filePath ? null : result.filePath;
    };
    /** Cmd+N could not create the chosen file: say why instead of failing silently. */
    const reportCreateFailed = (error: string): void => {
      const [win] = BrowserWindow.getAllWindows();
      const options = {
        type: "warning" as const,
        message: "Tiny Edit could not create the file.",
        detail: error,
        buttons: ["OK"],
      };
      void (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
    };
    const sendMenuAction = (action: unknown): void => send(CHANNELS.menuAction, action);
    /** Dropped / opened paths the app refused: say so instead of silently ignoring them. */
    const reportRejected = (rejected: Rejection[]): void => {
      const { message, detail } = describeRejections(rejected);
      const [win] = BrowserWindow.getAllWindows();
      const options = { type: "warning" as const, message, detail, buttons: ["OK"] };
      void (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
    };
    /** Pretty Format could not parse the active file: tell the user instead of touching the text. */
    const reportFormatFailed = (): void => {
      const [win] = BrowserWindow.getAllWindows();
      const options = {
        type: "warning" as const,
        message: "This file has problems formatting.",
        detail: "Tiny Edit left the file unchanged. Fix the syntax and try Pretty Format again.",
        buttons: ["OK"],
      };
      void (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
    };
    const openDeps = { files, store, send, onRejected: reportRejected };
    // Updates: packaged builds use the GitHub Releases feed; dev/E2E builds only with a test feed.
    const testFeed = app.isPackaged ? undefined : process.env[UPDATE_FEED_ENV];
    const updater = new Updater({
      currentVersion: app.getVersion(),
      feedUrl: testFeed ?? UPDATE_FEED_URL,
      enabled: app.isPackaged || Boolean(testFeed),
      fetchJson: async (url) => {
        const res = await net.fetch(url, { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      },
      // Squirrel.Mac only; elsewhere Electron's autoUpdater silently does nothing, so fail visibly.
      autoUpdater: () => {
        if (process.platform !== "darwin") throw new Error("Updates are only supported on macOS");
        return autoUpdater;
      },
      settings: () => store.get(),
      saveSettings: (patch) => store.patch(patch),
      send: (status) => send(CHANNELS.updateStatus, status),
      ...(testFeed ? { firstCheckDelayMs: 500 } : {}),
    });
    let lastAutoUpdate = state.autoUpdate;
    store.subscribe((s) => {
      if (s.autoUpdate === lastAutoUpdate) return;
      lastAutoUpdate = s.autoUpdate;
      if (s.autoUpdate) void updater.checkIfDue();
    });
    const openGitHub = (): void => void shell.openExternal(REPO_URL);
    app.setAboutPanelOptions({
      applicationName: APP_NAME,
      applicationVersion: app.getVersion(),
      credits: `Open Source project on GitHub\n${REPO_URL.replace("https://", "")}`,
    });
    registerIpc({
      ipcMain,
      store,
      files,
      shell,
      clipboard,
      isTrustedSender: trustedSenderFor(devUrl ? [RENDERER_ORIGIN, devUrl] : [RENDERER_ORIGIN]),
      onRendererFlushed: (id, pending) => flushGate.notify(id, pending),
      onRejected: reportRejected,
      onFormatFailed: reportFormatFailed,
      onFileStamp: (path, stamp) => watcher.recordStamp(path, stamp),
      showContextMenu: (path, relay) => {
        const template = fileContextTemplate(path, {
          send: relay,
          reveal: (p) => shell.showItemInFolder(p),
          copyPath: (p) => clipboard.writeText(p),
        });
        Menu.buildFromTemplate(template).popup();
      },
      pickFiles,
      pickSavePath,
      onCreateFailed: reportCreateFailed,
      defaultDir: () => app.getPath("documents"),
      themes: () => ({ themes: allThemes(), appearance: appearance() }),
      updater,
    });
    const openThemesFolder = (): void => void shell.openPath(join(app.getPath("userData"), "themes"));
    const rebuildMenu = (): void =>
      Menu.setApplicationMenu(
        Menu.buildFromTemplate(
          menuTemplate({
            send: sendMenuAction,
            openDialog: () => void pickFiles().then((paths) => openPaths(paths, openDeps)),
            isDev: !app.isPackaged,
            themes: allThemes(),
            themeState: store.get().theme,
            openThemesFolder,
            canFormat: formatOf(store.get().activePath ?? "") !== null,
            recentItems: recentItems(store.get().recentlyClosed, app.getPath("home")),
            openRecent: (path) => void openPaths([path], openDeps),
            checkForUpdates: () => void updater.check(true),
            openGitHub,
          }),
        ),
      );
    rebuildMenu();
    const win = createMainWindow(
      { BrowserWindow, rendererUrl },
      {
        preloadPath: join(__dirname, "../preload/index.js"),
        bounds: validateBounds(state.window, screen.getAllDisplays()),
        backgroundColor: currentTheme().tokens.colors.surface,
      },
    );
    /** The window paints this behind the page, so theme switches and launches never flash. */
    const applyBackground = (): void => win.setBackgroundColor(currentTheme().tokens.colors.surface);
    let lastThemeState = JSON.stringify(store.get().theme);
    store.subscribe((s) => {
      const now = JSON.stringify(s.theme);
      if (now === lastThemeState) return;
      lastThemeState = now;
      rebuildMenu();
      applyBackground();
    });
    // The File/Edit menus depend on the active file's type (Pretty Format) and the Recently Closed
    // list, so the menu is rebuilt whenever either changes.
    let lastActivePath = store.get().activePath;
    let lastRecent = store.get().recentlyClosed;
    store.subscribe((s) => {
      if (s.activePath === lastActivePath && s.recentlyClosed === lastRecent) return;
      lastActivePath = s.activePath;
      lastRecent = s.recentlyClosed;
      rebuildMenu();
    });
    nativeTheme.on("updated", () => {
      send(CHANNELS.appearanceChanged, appearance());
      applyBackground();
    });
    trackWindowState(win, { onChange: (bounds) => store.patch({ window: bounds }) });
    /** Quit with unsaved edits (a conflict bar still open, a failed save, a frozen renderer): ask first. */
    const confirmDiscard = async (unsaved: string[] | null): Promise<boolean> => {
      const names = unsaved?.map((p) => displayName(p)).join(", ");
      const { response } = await dialog.showMessageBox(win, {
        type: "warning",
        buttons: ["Cancel", "Quit Anyway"],
        defaultId: 0,
        cancelId: 0,
        message: unsaved ? `Changes to ${names} could not be saved` : "The editor is not responding",
        detail: unsaved
          ? "Quitting now discards those changes. Cancel to resolve the notice above the editor (Reload / Keep mine, or Retry) and quit again."
          : "Unsaved changes may be lost if you quit now.",
      });
      return response === 1;
    };
    guardClose(win, flushGate, () => store.flush(), confirmDiscard);
    win.on("focus", () => void watcher.checkAll());
    updater.start();
    win.on("closed", () => {
      updater.stop();
      watcher.close();
      userThemes.close();
    });

    // Window title and proxy icon follow the active file.
    const reflectTitle = (path: string | null): void => {
      win.setTitle(path ? displayName(path) : APP_NAME);
      win.setRepresentedFilename(path ?? "");
    };
    reflectTitle(state.activePath);
    store.subscribe((s) => reflectTitle(s.activePath));

    openQueue.attach((paths) => void openPaths(paths, openDeps));
  });

  app.on("before-quit", () => store.flush());

  // Single-window, document-less app: closing the window quits, macOS included.
  app.on("window-all-closed", () => app.quit());
}
