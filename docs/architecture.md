# tiny-edit — Architecture

Last updated 2026-10-08 (matches the code after build step 10, the welcome / What's New pages and the 2026-10-08 review fixes).

## Purpose

A macOS Electron app for editing Markdown and plain-text files quickly. One window: a resizable sidebar listing the files you have opened (extension stripped) and a monospace CodeMirror 6 editor that colours Markdown and fenced code without ever hiding or reformatting it. Autosaves, remembers everything, reloads when another program changes the file.

## Fundamental guidelines

1. **The text is sacred.** The app never inserts, removes, or substitutes characters on its own. Reads and writes are byte-faithful apart from the user's edits; a file that is not valid UTF-8 opens read-only rather than being rewritten lossily. Only three keyboard conveniences exist: Tab → two spaces, Enter → copies previous line's leading whitespace, three backticks typed on a line of their own → the closing fence is added below (not when the caret is already inside a fenced block).
2. **Highlight, don't format.** Colour, bold for strong, italic for emphasis. Same monospace size everywhere; markers visible.
3. **Never lose words.** Atomic writes, flush before quit, conflicts surface a choice instead of picking a side.
4. **Instant.** Hidden window + `ready-to-show`; one state read at startup; viewport-rendered editor; async IPC; nothing on the keystroke path but the editor.
5. **Plain files, one state file, offline first.** No DB, no font downloads, no telemetry. The only network access is the update check (see **Updates**): at most once a day, never during startup, switchable off in Settings, plus Check for Updates… on demand.
6. **Secure by default.** Sandboxed renderer, isolated preload, CSP, denied navigation and popups, validated IPC arguments, allow-listed external URLs.
7. **Testable by construction.** Pure modules with injected `fs`/`electron`; wiring files are thin; coverage gate 95 % lines.
8. **Tokens, not colours.** Every colour in CSS or the editor highlight style is a `--te-*` variable set from a theme.

## Process model

```
┌─ main (Node, CJS bundle) ────────────────────────────────────────────┐
│ index.ts        wiring: app lifecycle, single-instance, open-file│
│ window.ts       BrowserWindow factory (hiddenInset, bg colour)   │
│ windowState.ts  bounds save/restore, display validation, debounce│
│ state.ts        state.json load/parse/save (versioned, atomic)   │
│ files.ts        read/write (atomic), stat, accept check, new file│
│ format.ts       Pretty Format via Prettier (md/json/html/xml/yaml)│
│ watcher.ts      per-dir fs.watch, debounce, self-write suppress  │
│ themes.ts       built-ins + userData/themes/*.json loader/watcher│
│ menu.ts         app menu (roles + relayed custom items)          │
│ ipc.ts          registerIpc(): every channel + arg validation    │
└──────────────┬──────────── webContents.send / ipcMain.handle ────┘
               │
┌─ preload (CJS, sandboxed) ─────────────────────────────────────┐
│ index.ts  contextBridge.exposeInMainWorld('api', Api)           │
│           getPathForFile(File) via webUtils                     │
└──────────────┬─────────────────────────────────────────────────┘
               │ window.api (typed by src/shared/ipc.ts)
┌─ renderer (browser, vanilla TS) ───────────────────────────────┐
│ main.ts         bootstrap: state -> theme -> sidebar -> editor  │
│ store.ts        in-memory view state, patches -> state:patch    │
│ sidebar/        list, selection, drag reorder, drop, context,  │
│                 per-file outline chevron + flattened H1/H2 TOC  │
│ editor/         CM6 setup, markdown + fenced langs, highlight   │
│                 style -> CSS vars, autosave scheduler, undo map,│
│                 scope.ts (narrow to a section, hide the rest)   │
│ app.ts          wiring + the notice bar's status priority       │
│ theme/          tokens -> --te-* on <html>, Auto (light/dark)   │
└────────────────────────────────────────────────────────────────┘
shared/  ipc.ts (channels + Api type) · types.ts · themes.ts (tokens, parser, built-ins) · text.ts (line-ending detect, UTF-8 sniff) · toc.ts (H1/H2 outline parse)
```

## Data flow

**Launch.** `protocol.registerSchemesAsPrivileged` for `app://` (before ready) → `app.ready` → `protocol.handle("app", …)` serves `out/renderer/**` at `app://renderer/<path>` (traversal-safe, mime by extension) → `state.load()` (sync, once) → `createWindow()` hidden, `backgroundColor` = resolved theme surface, bounds from validated state or centred 950×500 → `registerIpc()` → renderer boots → `state:get` → applies theme, renders sidebar, reads active file (`file:read`), restores cursor/selection/scroll → `ready-to-show` → `win.show()`. `open-file` events (Finder double-click, Dock drop, `open -a`) are queued in `OpenQueue` from before `ready` and drained through `openPaths` once the window exists. Files named on the app's own command line (`tiny-edit file`, `open --args`, the bundle binary run directly) take a different route — macOS never puts them in `open-file` — so `cliArgs.ts` (`fileArgsFrom`, pure) extracts them from `process.argv` at startup and from the `second-instance` argv when a second launch is relayed to the primary; both push onto the same `OpenQueue`. It drops switches (anything starting with `-`, including `-psn_…`), resolves relative paths against the working directory, and slices the leading `exec`/app-path arg per `app.isPackaged`. The window title and proxy icon (`setRepresentedFilename`) follow `activePath`.

**Typing.** CM6 update → mark buffer dirty, record `docChanged` → 300 ms idle timer → `file:write { path, text, eol }` → main writes `.<name>.tmp-<pid>-<n>` in the same directory (same permission bits as the target, fsync) then `rename` → records `{ mtimeMs, size }` as our own write → returns → renderer marks clean. Immediate flush on: switching files, `window.blur`, `visibilitychange: hidden`, and window close (`guardClose` intercepts the first `close`, sends `renderer:flush`, waits ≤ 2 s for `renderer:flushed { pending }`, flushes `state.json`, then destroys the window; Cmd+Q and the red button both go through this). If `pending` is not empty (a parked conflict, a failed save) or the renderer did not answer, main shows a native "Quit Anyway / Cancel" dialog first — unsaved words are never dropped silently; Cancel keeps the window and cancels the quit. Renderer `Autosave` keeps one write in flight per file, re-queues edits made meanwhile, and parks a file after a conflict until Reload / Keep mine (`force`). A failed write keeps the buffer dirty; the file is remembered in `saveErrors` and shows a Retry notice whenever it is active.

**The notice bar** (`Notice`, one slot above the editor) always reflects the active file's status, by priority: conflict (Reload / Keep mine) → missing → failed save (Retry) → read-only (not UTF-8) → large file; nothing active → hidden. `refreshNotice()` recomputes it after every event, so switching files never hides a status that still applies. A transient "Removed … · Undo" message holds the bar for 8 s after a removal.

**External change.** `Watcher` sees an event for a listed path → 150 ms debounce → `stat` → differs from the stamp the renderer holds → `watch:changed { path, stamp }` → renderer: not loaded yet → ignore (the next open reads fresh); otherwise it reads the file first and compares the text with the last text it read or wrote (`FileMeta.disk`): identical bytes (a sync tool or git touched only the mtime) → adopt the new stamp, nothing else happens; clean (active or background) → `editor.replaceText` applies the disk text as one minimal change, so caret, scroll, section scope and undo history all survive and autosave is not triggered; dirty → `autosave.park` + conflict bar (immediately if active, otherwise when it becomes active). Window `focus` → `checkAll()` re-stats every listed file → same path. File gone → `watch:missing` → entry dimmed, notice when active, buffer kept, next autosave recreates the file.

**Adding files.** Sidebar `drop` → preload `getPathForFile` per `File` → `files:add [paths]` → main: absolute, exists, regular file (folders → direct children), accepted → appended to `state.files`, duplicates ignored → renderer selects the first new file. Accepted means: an extension from `ACCEPTED_EXTENSIONS` (`shared/text.ts`: Markdown and text, JSON/YAML/TOML/INI/CSV/XML and other data or config files, HTML/CSS, common source-code extensions) or no extension at all, **and** the first 8 KB decode as UTF-8 with no NUL. Anything refused (unknown type, not UTF-8, missing, symlink) is reported with one native dialog (`describeRejections`) naming each file and its reason; a folder drop skips its unusable children quietly. Same path for `open-file` (Finder double-click / Dock drop) and File → Open… (`dialog.showOpenDialog`). `Cmd+N` → renderer sends `file:create dir` (the active file's folder, or null) → main shows the native Save dialog (`dialog.showSaveDialog`, starting at `dir/Untitled.md`, Documents when null) → `Files.create` makes an empty file exclusively at the chosen path (`.md` appended when there is no extension) → added and selected. A chosen path that already exists (macOS asked "Replace?") is opened unchanged through the normal accept check, never emptied; other failures show a native warning. Cancel does nothing. The renderer allows one dialog at a time. Dropping a file onto the editor pane opens it too: a `fileDropGuard` extension claims CodeMirror's own file-drop handling so the file's contents are never pasted into the document.

**Sidebar actions.** Click → switch (flush current, load next, restore per-file view state; a file that is already open comes back with its own last scroll offset). Drag → reorder (`state:patch { files }`). Right-click → native context menu: Remove from Sidebar (also File → Remove from Sidebar, `Cmd+W`, for the active file), Reveal in Finder, Copy path. A removal shows "Removed <name> from the sidebar · Undo" in the notice bar for 8 s; Undo re-adds the file through `files:add` and puts it back at its old position.

**Recently Closed** (`src/main/recent.ts`, pure). `File → Recently Closed` is a submenu of the files removed from the sidebar, most-recently-closed first (greyed out when empty). The invariant — a path currently in the sidebar is never on the list — is kept in the IPC layer: removing a file (`files:remove`) prepends it (`rememberClosed`: unique, capped at 50); any open (`appendFiles` for `files:add`/`file:create`, `openPaths` for Open…/Finder/Dock/the submenu) strips the opened paths (`forgetOpened`), so re-opening a file takes it off the list and re-closing moves it to the top with no duplicate. Clicking an entry re-opens it via `openPaths`; if the file is gone it shows the standard "couldn't open" dialog and the dead entry is dropped (`openPaths` also forgets rejected paths). The menu is rebuilt when `recentlyClosed` changes. Labels (`recentItems`) show the file name alone, adding the home-abbreviated parent folder only when two entries share a name, so same-named files from different folders are told apart. `Cmd+N` → native Save dialog (see **Adding files**). Drops are accepted anywhere in the window (`installDropzone`): the sidebar highlights, paths go through `files:add`, the text is never touched. Reordering is HTML5 drag with the private MIME `application/x-tiny-edit-path` so it can never be confused with a Finder drop (`reorder()` is pure). The divider (`installDivider`) previews the width live and commits once on release (120–600 px); `Cmd+\` toggles `sidebarVisible`; `Cmd+=`/`-`/`0` zoom `fontSize` 8–48.

**Outline (table of contents).** `shared/toc.ts` `parseToc(text)` returns the `# `/`## ` headings (exactly one or two `#` then a space; `###`+ ignored; `#` inside fenced code ignored) and setext headings (a paragraph line underlined with `===` → H1 or `---` → H2; a `---` after a blank line, list item, quote or heading is a thematic break, not a heading) in document order with each heading's section range `[from, to)` — an H1 runs to the next H1 (so it includes its H2s), an H2 to the next heading of either level. `hasOutline` is true when a file has ≥2 H1s or ≥2 H2s; only then does the sidebar show a right-aligned chevron next to the file name. Clicking the chevron expands a flattened list (H2s indented under their H1) below the name. The outline is computed from the in-memory buffer of loaded files — opening a file (and a 200 ms-debounced recompute while typing) refreshes it; a never-opened file has no chevron until first opened. Clicking a heading opens the file if needed and **narrows** the editor to that section; clicking an H1 shows the whole H1 section (with its H2s), clicking an H2 shows only that subsection; clicking the file name shows the whole file again. Moving between sections remembers each one's scroll position (session only), so returning to a section lands where you last were rather than at its start. Narrowing is renderer-only — no IPC, no change to the file on disk.

Narrowing is `editor/scope.ts`: a `StateField<{from,to}|null>` set by a `setScope` effect and mapped through edits (`from` biases left, `to` right, so text typed at a boundary stays inside; the scope clears if the section is deleted). It hides `[0,from)` and `[to,len)` with replace decorations, marks them atomic so the caret can't enter, and a `changeFilter` protects them so edits can only touch the visible section. The full document always stays in the buffer, so autosave still writes the whole file atomically. A disk reload is a transaction annotated `externalReload`: the change filter lets it touch hidden text and the scope maps through it, so narrowing survives a reload.

**Links.** Markdown links (`[text](url)`) and autolinks (`<url>`) whose destination is an `http(s)`/`mailto` URL get a hover-revealed open-link button (`links.ts`, a `ViewPlugin` that mirrors the copy buttons: a floating icon on a zero-size anchor after the construct, revealed on line hover) and are openable with `Cmd+click` anywhere on the construct. Either path calls `api.openExternal` → `shell:openExternal` → main parses with `new URL` and allows only `https:`, `http:`, `mailto:` (anything else rejects). Bare `http(s)://` URLs in plain text are recognised too: `markdownLanguage` includes the GFM autolink extension, which parses them as `URL` nodes. Relative/fragment destinations get no button and no Cmd+click. SVG icon helpers are shared by both plugins in `editor/svg.ts`.

## State file — `~/Library/Application Support/tiny-edit/state.json`

```json
{
  "version": 1,
  "window": { "x": 120, "y": 80, "width": 950, "height": 500 },
  "sidebarWidth": 200,
  "sidebarVisible": true,
  "fontSize": 14,
  "highlight": true,
  "theme": { "mode": "auto", "light": "macos-light", "dark": "macos-dark", "fixed": "macos-light" },
  "activePath": "/Users/muse/notes/todo.md",
  "files": [{ "path": "/Users/muse/notes/todo.md", "anchor": 1234, "head": 1234, "scrollTop": 480 }],
  "recentlyClosed": ["/Users/muse/notes/old.md"],
  "autoUpdate": true,
  "updateCheckedAt": 1765900000000,
  "skippedVersion": null
}
```

- Written atomically (`.state.json.tmp-<pid>-<n>` + rename), debounced 250 ms, flushed synchronously on quit; an async write still in flight at that moment re-asserts the flushed text afterwards, so the last rename can never leave stale state behind.
- Parsed field by field with defaults; unknown fields dropped; on JSON parse failure the file is renamed `state.json.corrupt-<iso>` and defaults apply.
- `window` is validated against `screen.getAllDisplays()` work areas before use; min size 400×300.
- Per-file state is capped to the files in the list; removing a file removes its state.
- `recentlyClosed` is the File → Recently Closed list: absolute paths, most-recently-closed first, unique, capped at `MAX_RECENTLY_CLOSED` (50). Main-owned (not in `StatePatch`); the renderer never sets it.
- `autoUpdate` (default `true`, Settings → Updates, patchable) turns the daily update check on or off. `updateCheckedAt` (epoch ms of the last check, `0` = never) and `skippedVersion` (plain `x.y.z` or `null`, set by Skip this version) are main-owned.

## IPC channels (`src/shared/ipc.ts`)

| Channel                               | Direction | Payload → Result                                                                                                                                                                  |
| ------------------------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `state:get`                           | R→M       | → full `State`                                                                                                                                                                    |
| `state:patch`                         | R→M       | `Partial<State>` → void (debounced write)                                                                                                                                         |
| `file:read`                           | R→M       | `{ path }` → `{ text, eol, mtimeMs, size }`                                                                                                                                       |
| `file:write`                          | R→M       | `{ path, text, eol }` → `{ mtimeMs, size }`                                                                                                                                       |
| `file:create`                         | R→M       | `dir: string \| null` → main shows the Save dialog → `{ ok: true, path }` \| `{ ok: false, canceled: true }` \| `{ ok: false, error }`                                            |
| `files:add`                           | R→M       | `{ paths }` → `{ added: string[], rejected: {path, reason}[] }`                                                                                                                   |
| `files:reveal` / `files:copyPath`     | R→M       | `{ path }` → void                                                                                                                                                                 |
| `clipboard:write`                     | R→M       | `text` → void (editor copy buttons; any string)                                                                                                                                   |
| `shell:openExternal`                  | R→M       | `url` (string) → void (allow-listed: `https`/`http`/`mailto`)                                                                                                                     |
| `format:run`                          | R→M       | `{ path, text }` → `{ ok: true, text }` \| `{ ok: false, error }` (Pretty Format; Markdown/JSON/HTML/XML/YAML only)                                                               |
| `themes:list`                         | R→M       | → `Theme[]` (built-ins + user)                                                                                                                                                    |
| `themes:openFolder`                   | R→M       | → void                                                                                                                                                                            |
| `renderer:ready` / `renderer:flushed` | R→M       | signals                                                                                                                                                                           |
| `watch:changed` / `watch:missing`     | M→R       | `{ path, mtimeMs?, size? }`                                                                                                                                                       |
| `files:opened`                        | M→R       | `{ paths }` (from `open-file`, dialog, Dock, command-line argv)                                                                                                                   |
| `menu:action`                         | M→R       | `{ type: 'find' \| 'replace' \| 'toggleSidebar' \| 'openSettings' \| 'showWhatsNew' \| 'zoomIn' \| 'zoomOut' \| 'zoomReset' \| 'closeFile' \| 'newFile' \| 'prettyFormat' \| … }` |
| `themes:changed`                      | M→R       | `Theme[]` (user theme folder hot reload)                                                                                                                                          |
| `appearance:changed`                  | M→R       | `'light' \| 'dark'` (nativeTheme)                                                                                                                                                 |
| `renderer:flush`                      | M→R       | request flush before quit                                                                                                                                                         |
| `update:get`                          | R→M       | → `UpdateStatus` (the bar re-reads it after a reload)                                                                                                                             |
| `update:download` / `update:install`  | R→M       | → void (Download; Restart now). Ignored unless the status allows it                                                                                                               |
| `update:skip`                         | R→M       | `version: string` → void (only the version on offer is remembered)                                                                                                                |
| `update:dismiss`                      | R→M       | → void (Later / OK hides the bar)                                                                                                                                                 |
| `update:status`                       | M→R       | `UpdateStatus` (`idle` \| `checking` \| `upToDate` \| `checkFailed` \| `available` \| `downloading` \| `downloadFailed` \| `ready`, with `version` where relevant)                |

Every R→M handler validates types and paths; path-bearing calls other than `files:add`/`file:create` require the path to be in `state.files`. Every handler also checks `event.senderFrame.url` against our renderer origins (`app://renderer` build, or the dev server URL) via `trustedSenderFor`. Text acceptance: an accepted extension (see **Adding files**) or none, and the first 8 KB has no NUL and decodes as UTF-8. `file:read` decodes strictly; invalid UTF-8 returns `readOnly: true` with a lossy rendering that the renderer never writes back. `renderer:flushed` carries `{ pending: string[] }`, the files whose edits are still unsaved. The preload's `pathForFile` wraps `webUtils.getPathForFile` and returns `""` for anything that is not a disk file.

## Editor (`src/renderer/editor/`)

- `Editor` owns one `EditorView` and a `Map<path, EditorState>` plus a `Map<path, scrollTop>`; switching files swaps states so undo history, unsaved edits and scroll position survive, reopening reuses them. Every scroll restore (file switch in `open`, external reload in `replaceText`, section re-entry) goes through `clampTop`, which pins the saved offset to `[0, scrollHeight − clientHeight]` once the new layout is measured — so an offset saved deep in a long file, or a file that shrank on disk, lands at the bottom of the shorter content instead of in blank space (it passes the value through when there is no layout, i.e. in unit tests). A second session-only `Map<path+range, scrollTop>` (`sectionScrolls`) remembers the scroll offset of each scoped outline section: entering a section the first time jumps to its start, re-entering it restores where you last were; the entries are dropped when the file is closed. `replaceText` (external reload) dispatches the smallest single change between buffer and disk text (`minimalChange`), annotated `externalReload` and kept out of the history, so caret, scope and undo map through it and `onDocChange` is not fired. A file whose bytes are not valid UTF-8 opens with `readOnly` + `editable: false`. Caret/scroll changes are debounced 300 ms (only real selection/doc changes count, not CodeMirror's focus transactions) and persisted via `Store.setFileView` → `state:patch`.
- `Store` (renderer) applies patches locally first, then forwards to main; `Notice` is the single bar above the editor (missing file, large file, conflicts); `Sidebar` renders from state (`displayName` strips accepted extensions, `is-active`, `is-missing`).

- CodeMirror 6: `EditorState` + `EditorView`, `markdown({ base: markdownLanguage, codeLanguages })` with a bundled language set (JavaScript/TypeScript, JSON, HTML, CSS, Python, Shell, SQL, YAML, TOML, Markdown, Go, Rust, XML); unknown fences get generic string/comment/bracket colouring via a tiny fallback grammar.
- **Top-level grammar by file type.** `editor/languages.ts` `topLanguage(path)` gives `.json` the JSON grammar, `.html`/`.htm` HTML, `.xml`/`.svg` XML, `.yaml`/`.yml` YAML, and `.toml` the legacy-mode TOML grammar (`@codemirror/legacy-modes`); everything else (Markdown, plain text, source) stays on Markdown. The JSON/HTML/XML/YAML cases come from `formatOf`; TOML is matched on extension since it is highlight-only (not in the Pretty Format set). `editorExtensions(extra, language?)` takes that grammar per file state (Markdown by default; the read-only welcome / What's New pages are always Markdown). The Markdown-only decoration plugins (code-block panel, rainbow brackets, copy and link buttons) are left on for every grammar — they walk Markdown node types those documents do not contain, so they are harmless there. The shared `HighlightStyle` already maps the generic programming tags (string, number, property, tag, …) that those grammars emit, so no new colours are needed. Highlighting only — opening a file never reformats it.
- **Pretty Format** (Edit → Pretty Format, Shift+Alt+F; enabled only for Markdown/JSON/HTML/XML/YAML — the menu is rebuilt on active-file change so the item greys out otherwise; TOML and plain text are never formattable). The renderer sends the active buffer's text to main (`format:run`); main lazily loads Prettier `standalone` + the matching plugin (markdown / babel+estree for JSON / html / `@prettier/plugin-xml` / yaml) and formats at `tabWidth: 2` (`proseWrap: "preserve"` for Markdown so prose line breaks are kept; `xmlWhitespaceSensitivity: "ignore"` so XML re-indents). Success → `editor.formatDocument` applies the result as **one undoable user edit** (minimal change, so the caret maps through it; any section scope is cleared first) which autosave then writes atomically — so Pretty Format obeys "never lose words" and Cmd+Z reverts it. If Prettier cannot parse the file (broken JSON/XML/YAML/…), main shows a native "This file has problems formatting." dialog and the text is left untouched (`src/main/format.ts`). TOML has no comment-preserving standalone Prettier formatter small enough to bundle, so it is deliberately highlight-only (Q86).
- Extensions: `history` (one per file, kept in a `Map<path, EditorState>` while the app runs), `drawSelection`, `highlightSpecialChars` (a stray control character such as `\r` is shown as a placeholder, never dropped), `search` (Cmd+F / Cmd+Alt+F), `EditorView.lineWrapping`, `indentUnit` = two spaces, `lineSeparator` = `\n` (lines split on LF only), `insertNewlineAndIndent` replaced by a copy-leading-whitespace command, `rainbowBrackets` (three colours, only inside fenced code nodes), `fileDropGuard`, `autoCloseFence` (`fence.ts`: an `EditorView.inputHandler` — so it works for dead-key layouts and IMEs too — that turns the third backtick typed on a line holding only whitespace and two backticks into the opening fence plus a newline and a closing fence with the same leading whitespace; the caret stays after the opening fence for the info string, and it is one undo step. It does nothing when the caret's line is already inside a `FencedCode` node per the syntax tree, when text follows the caret, when text is selected, or with several cursors; tilde fences are not completed), and the keymap below — no auto-close brackets, no list continuation.
- Keys (`editingKeymap`): CodeMirror's `standardKeymap` only — caret movement and selection (arrows, Home/End, PageUp/Down, Cmd/Alt variants, the macOS Ctrl-A/E/K/… text-system keys), Backspace/Delete (`deleteCharBackwardStrict`: always exactly one character, never an indent unit), word deletion, select-all — plus Escape (collapse to one selection), undo/redo, search, Tab (two spaces; multi-line selection → indent) and Shift-Tab (outdent). `defaultKeymap` is not used: its line move/copy, indent, comment-toggle, blank-line and syntax-selection shortcuts would change text without being documented conveniences.
- Content attributes: `spellcheck=false autocorrect=off autocapitalize=off` (CM default), plus `webPreferences.spellcheck: false`.
- `HighlightStyle` maps Lezer tags to `te-*` classes (`SYNTAX_CLASSES`); `styles.css` colours those classes from `--te-syntax-*` tokens, so a theme switch is a variable swap and tests assert classes. Headings are colour only; strong is bold, emphasis italic; nothing changes size.
- Fenced code: `languages.ts` lists `LanguageDescription`s (JS/TS, JSON, HTML, XML, CSS, Python, Shell, SQL, YAML, TOML, Go, Rust) loaded lazily on first use; unknown or missing info strings fall back to `genericLanguage`, a stream tokenizer for strings, comments and numbers. `rainbow.ts` decorates `()[]{}` inside `FencedCode` bodies with `te-bracket-1..3` by nesting depth (prose untouched).
- Decoration plugins (`codeblock.ts`, `copy.ts`, `links.ts`, `rainbow.ts`) walk the syntax tree for the view's `visibleRanges` only (deduplicated by node start), never the whole document, so a keystroke in a 10 MB file costs the viewport, not the file. Their `build*` helpers take an optional range list (whole document by default, for tests).
- Copy buttons (`copy.ts`): a `ViewPlugin` decorates each `InlineCode` span with a floating copy button (a zero-size anchor after the span, so no reflow) and each `FencedCode` block with a button pinned to the top-right of its opening fence line. Buttons are hover-revealed (inline: the containing `.cm-line`; block: any line of the block, via `posAtDOM` on `mouseover`). Clicking copies the inner text only — between the backticks for inline, the body excluding the fence lines and info string for blocks — through `api.copyText` → `clipboard:write`. Buttons are decoration widgets, never document text, so the file is untouched.
- Code-block background (`codeblock.ts`): a `ViewPlugin` adds a `te-codeblock-line` line decoration to every line of each `FencedCode` block (fence lines included), tagging the first/last with corner classes. The editor theme paints them as a subtle inset panel — `--te-surface-container` fill, `--te-line` border, a small horizontal margin (edge to edge bar the margin) with reduced padding so the text keeps its x position, rounded top/bottom and no vertical margin so the lines read as one continuous box. The fill and border live on a `::before` pseudo-element at a negative z-index, not on the line itself: `drawSelection` draws the selection in a layer _behind_ the content (z-index −1−n in the `.cm-scroller` stacking context), so an opaque line background would hide the selection inside code blocks; the pseudo-element sits below that layer and the text above both. Decorations only, so the text is untouched.
- Line endings: on read, the first line break decides the file's EOL — `\r\n`, `\n`, or a bare `\r` (classic Mac) — and the text is normalised to LF for the editor; on write, that EOL is re-applied to every line break, so a file with mixed endings is unified to its first one (Q52). A stray `\r` inside an LF file is not a line break for the editor (`lineSeparator` = `\n`) and survives untouched. No final newline added or removed. Encoding: strict UTF-8; a BOM is stripped on read and restored on write; invalid bytes make the file read-only (notice shown) instead of being replaced.
- Files > 10 MB open with a one-line warning in the conflict-bar slot.

## Themes (`src/shared/themes.ts`)

- Default for a new install: Automatic with macOS Light / macOS Dark (Fixed: macOS Light); `DEFAULT_LIGHT_ID` / `DEFAULT_DARK_ID` are also the fallbacks when a chosen theme is missing.
- Eight built-ins: Meadow (light), Tokyo Night, Catppuccin Latte (light), Frappé, Macchiato, Mocha (dark), macOS Light (light), macOS Dark (dark). UI roles are the hub's; syntax palettes are the canonical Tokyo Night / Catppuccin colours, and Apple's system / Xcode Default (Light / Dark) accents for the two macOS themes. `resolveTheme(setting, themes, appearance)` never fails (falls back to the defaults, then Meadow).
- Main: `UserThemes` loads `userData/themes/*.json` (defensive `parseUserTheme`: id from the file name, appearance from surface luminance, tokens filled from the matching built-in), watches the folder (200 ms debounce) and pushes `themes:changed`; `nativeTheme.updated` pushes `appearance:changed`; both plus theme-state changes rebuild the View → Theme menu (Automatic / fixed radios, Light/Dark-for-Automatic submenus, Open Themes Folder) and re-set the window's `backgroundColor` to the theme surface so nothing flashes.
- Renderer: `applyTheme` writes every `--te-*` variable (`themeCssVars`), `data-appearance`, `data-theme` and `color-scheme` on `<html>`; re-painted on theme-state, theme-list and appearance changes. A unit test checks that every `var(--te-*)` used in `styles.css` is produced by `themeCssVars` (layout vars excepted) and that the CSS defaults equal Meadow.

```ts
type Theme = {
  id: string;
  name: string;
  builtin: boolean;
  appearance: "light" | "dark";
  tokens: ThemeTokens;
};
type ThemeTokens = {
  colors: {
    surface;
    surfaceContainer;
    surfaceContainerHigh;
    card;
    line;
    ink;
    muted;
    primary;
    onPrimary;
    primaryContainer;
    onPrimaryContainer;
    secondaryContainer;
    sel;
    danger;
    dangerContainer;
    inverseSurface;
    inverseOnSurface;
    inversePrimary;
  }; // hub roles, #rrggbb
  syntax: {
    heading;
    strong;
    emphasis;
    link;
    url;
    inlineCode;
    codeBlock;
    codeFence;
    quote;
    listMarker;
    hr;
    keyword;
    string;
    number;
    comment;
    operator;
    typeName;
    functionName;
    property;
    bracket1;
    bracket2;
    bracket3;
  }; // #rrggbb
  radius: number; // 0–24, scale derived ×0.5 / ×1 / ×1.5 / ×2.5
  fontFamily: string; // installed/system fonts only; no downloads
};
```

- Built-ins: Meadow (light), Tokyo Night (dark), Catppuccin Latte (light), Frappé, Macchiato, Mocha (dark), macOS Light (light), macOS Dark (dark); the first six ported from the hub with syntax palettes added, macOS Light / Dark from Apple's system light / dark colours + Xcode Default (Light / Dark) syntax accents.
- `parseThemeTokens(raw)` falls back field by field to Meadow; colours must match `^#[0-9a-fA-F]{6}$`, radius clamps to 0–24.
- `themeCssVars(tokens)` → `--te-<kebab-role>` and `--te-syntax-<kebab-role>`, set on `<html>`; the main window's `backgroundColor` is updated to the new surface on switch.
- Mode `auto` picks `theme.light` / `theme.dark` from `nativeTheme.shouldUseDarkColors`; mode `fixed` uses `theme.fixed`.
- User themes: `userData/themes/*.json` matching `Theme` minus `builtin`; folder watched, invalid files skipped with a console warning; View → Theme → Open Themes Folder.

## Read-only pages (`src/renderer/pages/`)

- `welcome.md` and `whats-new.md` are bundled with Vite `?raw` imports (`pages.ts`); never written to disk, never in the sidebar.
- `Editor.showPage(text)` shows Markdown in a read-only `EditorState` with the normal highlighting, copy and link extensions but no save/view hooks; the active file's state is kept, so reopening it restores text, undo history and caret.
- **Welcome:** the editor's `placeholder`; shown at launch with no `activePath` and whenever the active file is closed.
- **What's New:** Help → What's New relays `menu:action { type: 'showWhatsNew' }` → the renderer flushes the active file, sets `activePath` to null (window title becomes "Tiny Edit") and shows the page. Clicking a file returns to it. Sections are per version (`## 0.2.0 — YYYY-MM-DD`), newest first, with an "Unreleased" block on top until a version is cut.

## Settings (`src/renderer/settings/`)

- App menu → Settings… (Cmd+,) relays `menu:action { type: 'openSettings' }`; the renderer toggles an in-window overlay panel (`role="dialog"`, `aria-modal`, Tab/Shift-Tab cycle inside it, Esc / backdrop / Done close it, focus returns to the editor). No second window, no extra IPC: the panel reads the store and the theme list and persists through the existing `state:patch`.
- **Theme:** Automatic (with the Light / Dark pair) or Fixed (one theme); the same `ThemeState` the View → Theme menu edits, so both stay in sync (menu rebuild on state change, panel `update()` on store/theme-list change).
- **Font size:** a slider over `FONT_SLIDER_RANGE` (10–18 px in 1 px steps; default 14 px). It writes `fontSize` exactly like Cmd+/− zoom; a zoomed size outside the range pins the thumb to the nearest end while the label shows the real size.
- **Updates:** "Check for updates automatically (at most once a day)", bound to `autoUpdate` (default on). Main watches the store and runs a due check as soon as it is switched back on.
- **Syntax highlighting:** a checkbox bound to `highlight` (default on). Off puts `highlight-off` on `<html>` (`applyViewState`) and a rule in `styles.css` makes every `te-*` syntax class inherit colour, weight, slant and decoration, so all text is the body colour. Purely CSS: the Markdown parser, the fenced-code grammars, the code-block panel, bracket-match and search backgrounds, copy and open-link buttons all keep working.
- Styles live in `settings/settings.css` (linked from `index.html`), tokens only; the CSS-variable coverage test scans it too.

## Updates (`src/main/updater.ts`, `src/shared/update.ts`, `src/renderer/updateBar.ts`)

- **Feed.** Each GitHub Release carries `update.json` in Squirrel.Mac's JSON format (`{ currentRelease, releases: [{ version, updateTo: { version, url } }] }`), written by the release workflow next to `tiny-edit-<version>-arm64.zip` (the notarised app archived with `ditto`). The app reads `https://github.com/oskarbruening/tiny-edit/releases/latest/download/update.json` (always the newest published release). `parseFeed` accepts only plain `x.y.z` versions and an `https:` zip URL.
- **When.** `Updater.start()` waits 30 s after launch (startup never touches the network), then polls hourly whether a check is due: `autoUpdate` on, nothing showing, last check ≥ 24 h ago. Checks use `net.fetch` in main. Automatic checks are silent unless a newer, non-skipped version exists. Tiny Edit → Check for Updates… always checks, ignores the skip, and reports "latest version" or a failure in the bar.
- **Download and install.** Download hands the same feed to Electron's `autoUpdater` (Squirrel.Mac), which downloads the zip and verifies it is signed by the same Developer ID as the running app before staging it. Restart now calls `quitAndInstall()`, which closes the window through the normal `guardClose` path, so pending saves flush (and the unsaved-changes dialog still guards) before the app relaunches updated. Later hides the bar for the session; Squirrel installs the staged update on the next quit anyway.
- **Bar.** A separate bar above the file notice bar (`.update-bar`, own classes so it never collides with conflict / missing / save-error notices; styles shared in CSS). States: "New version 1.4.0 available." with the version as a link (`--te-syntax-link`, underlined) to `CHANGELOG.md` on GitHub via `shell:openExternal`, Download / Skip this version → "Downloading version 1.4.0…" → "Restart to open new version" with Restart now / Later; "Couldn't download …" offers Try again / Later.
- **Builds without updates.** Unpackaged builds never check unless `TINY_EDIT_UPDATE_FEED` names a test feed (E2E); on anything but macOS the download fails visibly instead of hanging. An app copied into `/Applications` with `sudo` is root-owned and Squirrel cannot replace it; the DMG install (drag to Applications) is user-owned and updates fine.
- **About and Help.** The About panel (native, plain text) shows "Open Source project on GitHub" with the repository address in its credits (`app.setAboutPanelOptions`); Help → Tiny Edit on GitHub opens the repository.

## Window

- `titleBarStyle: 'hiddenInset'`, `trafficLightPosition` tuned so the lights sit in the sidebar header; a 38 px drag region across the top with `-webkit-app-region: no-drag` on controls.
- `setRepresentedFilename(activePath)` and `setTitle(basename)` on switch; `setDocumentEdited` is not used (autosave).
- Single window; `window-all-closed` quits (macOS included, since the app is document-less without its window).
- Default 950×500 (750 editor + 200 sidebar), min 400×300; `ApplePressAndHoldEnabled=false` for key repeat.

## Build & packaging

- electron-vite bundles `src/main` → `out/main/index.js` and `src/preload` → `out/preload/index.js` as CommonJS (sandboxed preloads must be CJS; ESM preloads require `sandbox: false`). The renderer is a normal Vite build in `out/renderer/`. Dev mode loads `ELECTRON_RENDERER_URL` from the Vite dev server; production loads `app://renderer/index.html` through `protocol.handle` (`src/main/appProtocol.ts`). The CSP meta tag works in both because Vite's HMR client is same-origin and `app://renderer` is a standard, secure scheme.

- `npm run package` → electron-vite build → electron-builder `mac` targets `dir` and `dmg` (arm64) → `dist/mac-arm64/Tiny Edit.app` and `dist/Tiny Edit-<version>-arm64.dmg` (default layout: app plus an Applications link, image unsigned). Local builds are ad-hoc signed (`identity: "-"`), `hardenedRuntime: false`, not notarised. Distributed builds (DMG, plus the zip and `update.json` for **Updates**) come from `npm run package:release` in CI (`.github/workflows/release.yml`, triggered by a `v<version>` tag): `electron-builder.release.yml` extends the base config with the Developer ID identity (auto-discovered from the `CSC_LINK` certificate, `forceCodeSigning` so a missing certificate fails the build), `hardenedRuntime: true`, `build/entitlements.mac.plist` (only `com.apple.security.cs.allow-jit`, which V8 needs), `notarize: true` (App Store Connect API key) and a signed DMG; the workflow then notarises and staples the DMG, checks `codesign`/`stapler`/`spctl`, and publishes a GitHub Release with the DMG. The download page in `site/` (GitHub Pages, `.github/workflows/pages.yml`) links straight to the newest release's DMG through the GitHub API. Setup and procedure: `docs/release.md`. Every PR description carries the steps for the user to build and smoke-test the DMG (CLAUDE.md "DMG on every PR"), since only a normal macOS terminal can run `hdiutil`. `fileAssociations` register every extension in `ACCEPTED_EXTENSIONS` (grouped as Markdown, Plain Text, Data or Config, Web, Source Code; keep the two lists in sync), each `role: Editor` so Tiny Edit joins Finder's "Open With" list without displacing any existing default handler. A `tiny-edit` shell shim (`bin/tiny-edit`) hands files to the app via `open -b <bundle id>`; `npm run install:cli` (`scripts/install-cli.mjs`) symlinks it onto the first writable PATH dir (preferring `/usr/local/bin`). Fuses flipped in the packaged app only (`electronFuses` in `electron-builder.yml`): RunAsNode off, NodeOptions env off, Node CLI inspect off, cookie encryption on, embedded ASAR integrity on, only-load-from-ASAR on, file-protocol extra privileges off. All runtime JS is bundled by Vite, so `package.json` has no `dependencies` and the ASAR carries only `out/`. `npm run install:app` packages and copies the bundle to `/Applications/Tiny Edit.app` with `sudo ditto` (writing to `/Applications` from a shell needs admin rights; signature preserved; first launch registers the file associations); `install:app:user` targets `~/Applications` instead. Icon: `logo.png` (1254×1254 RGBA) is the artwork; `npm run icon` (`scripts/make-icon.mjs`, Node + macOS `sips`/`iconutil`) renders `build/icon.png` (1024×1024, fully opaque: the logo's dominant brown edge to edge, artwork centred at 1200 px) and packs `build/icon.icns` from it. electron-builder ships that `.icns` untouched. Full bleed because macOS masks legacy icons to its squircle and shrinks any icon with transparent margins onto a grey tile; the original artwork is also only ~90 % opaque. electron-builder's own PNG→icns conversion is bypassed because it wrote noise into the 16 px size. Re-run `npm run icon` whenever `logo.png` changes.

## Testing map

| Area                                      | Unit (Vitest)                                                                                                         | E2E (Playwright `_electron`)                                                  |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| state, windowState                        | parse/defaults/corrupt file, debounce, display validation                                                             | size on first launch, restore after relaunch                                  |
| files, text                               | atomic write (mode kept, fsync), EOL detection incl. CR, strict UTF-8 / read-only, accept rules + dialog text, create | open, switch, autosave visible on disk                                        |
| watcher                                   | self-write suppression, debounce, missing file                                                                        | external edit → reload keeps caret; dirty → conflict bar                      |
| ipc                                       | every handler's validation, rejects foreign paths                                                                     | —                                                                             |
| preload                                   | API shape, unsubscribe, getPathForFile wrapper                                                                        | —                                                                             |
| renderer: sidebar, store, conflict, theme | DOM behaviour in happy-dom                                                                                            | drop via `files:add`, reorder, remove, Cmd+W, Cmd+\                           |
| editor                                    | commands (Tab, Enter), highlight tags → vars, no auto-insert                                                          | type `"`/`(`/`"` and assert bytes unchanged; theme switch                     |
| outline (toc, scope)                      | parseToc levels/ranges/fences, hasOutline, scope field mapping + changeFilter, sidebar chevron/TOC, applyScope        | chevron scopes to a section, editing writes the whole file, name clears scope |
