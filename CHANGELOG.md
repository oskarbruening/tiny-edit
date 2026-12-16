# Changelog

## 0.5.0 — 2026-12-16

- 2026-12-16 — Updates: Tiny Edit checks GitHub for a new version at most once a day (Settings → Updates, on by default) and shows a bar above the editor: "New version 1.4.0 available" with Download / Skip this version; the version links to the changelog. Once downloaded: "Restart to open new version" with Restart now / Later (Later installs it on the next quit). Tiny Edit → Check for Updates… checks right away.

- 2026-12-16 — About and Help: the About panel says "Open Source project on GitHub"; Help → Tiny Edit on GitHub opens the repository.

- 2026-12-02 — Download: Tiny Edit is now published as a signed, Apple-notarised DMG on the GitHub Releases page, so it installs on any Apple Silicon Mac without building it yourself and without Gatekeeper warnings.

## 0.4.0 — 2026-12-16

- 2026-12-16 — Sidebar: a small grey "FILE SHORTCUTS" caption now sits above the file list.

- 2026-12-16 — New File (⌘N) now opens the macOS Save dialog to choose the folder and name, instead of a name field in the sidebar. It starts in the active file's folder with the name "Untitled.md". Picking a file that already exists opens it unchanged; it is never emptied.

## 0.3.2 — 2026-10-30

- 2026-10-30 — Editor: typing three backticks on a line of its own adds the closing fence on the line below; the caret stays after the opening fence so a language can be typed, and Enter lands inside the block. Typing three backticks inside a block that is still open just closes it, as before. Undo removes both fences.

- 2026-10-30 — Fix: selecting text inside a fenced code block now shows the selection highlight; the block's panel background was painted over it.

## 0.3.1 — 2026-10-09

- 2026-10-09 — Fix: switching from deep in a long file to a shorter one (or a file that shrank on disk) no longer leaves the editor scrolled into blank space below the text; the saved scroll position is clamped to the file's range, landing at the bottom of the shorter content. Each outline section now remembers its own scroll position for the session, so moving between sections returns you to where you last were in each instead of its start.

- 2026-10-09 — Open from the command line and Finder: `tiny-edit file.md` (install the `tiny-edit` command with `npm run install:cli`) opens files in the running app, adding each to the sidebar and selecting the first. Finder's right-click "Open With" and "Get Info → Open with" now list Tiny Edit for every format it reads (Markdown, text, JSON/YAML/TOML, CSV, XML, HTML/CSS and common source code), not just Markdown and plain text.

## 0.3.0 — 2026-10-08

- 2026-10-08 — File menu: a "Recently Closed" submenu lists the last 50 files removed from the sidebar, most recent first. Pick one to reopen it (it then leaves the list). Same-named files from different folders show their folder so they're easy to tell apart. The list is remembered across restarts.

- 2026-10-08 — Editor: JSON, HTML, XML, YAML and TOML files are now highlighted with their own syntax (not as Markdown); SVG counts as XML.

- 2026-10-08 — Edit → Pretty Format (⇧⌥F) reformats the current Markdown, JSON, HTML, XML or YAML file with two-space indentation using standard formatting, and writes the change to the file. Undo (⌘Z) reverts it. If the file can't be parsed, a dialog says it has problems formatting and nothing is changed. (TOML is highlighted but not reformatted.)

## 0.2.1 — 2026-10-08

- 2026-10-08 — Fix: files that are not valid UTF-8 (Latin-1, UTF-16) are no longer rewritten with replacement characters on the first autosave; they open read-only with a notice. Classic-Mac (CR) line endings are kept, and a stray CR inside a file is shown and preserved instead of being turned into a line break.

- 2026-10-08 — Fix: quitting with an unresolved "Changed on disk" bar or a failed save now asks "Quit Anyway / Cancel" instead of silently discarding the edits; a failed save stays visible when you return to the file.

- 2026-10-08 — Fix: dropping a file onto the editor area opens it in the sidebar; its contents are no longer pasted into the current document as well.

- 2026-10-08 — Files: many more formats open directly (JSON, YAML, TOML, INI, CSV, XML, HTML, CSS, common source code, and extensionless text). Files that can't be opened now show a dialog saying which file and why, instead of nothing happening.

- 2026-10-08 — Sidebar: "Close File" and "Remove from List" are both "Remove from Sidebar" (⌘W); removing a file offers Undo for a few seconds. Returning to an open file restores its own scroll position.

- 2026-10-08 — Editor: a file touched by a sync tool or git without changing its bytes no longer triggers a reload or a conflict bar; a real change on a clean file keeps the undo history, caret and section focus. Undocumented shortcuts from CodeMirror's default keymap (⌘/ comment, ⌥↑↓ move line, ⌘] indent, ⌘I, …) are gone; Backspace always deletes exactly one character.

- 2026-10-08 — Outline: setext headings (text underlined with `===` or `---`) are listed too. Settings: Tab stays inside the dialog.

- 2026-10-08 — Internal: atomic writes keep the file's permission bits and fsync; highlight decorations only scan the visible part of large files; a state write can no longer lose a race with the quit-time flush.

## 0.2.0 — 2026-10-08

- 2026-10-08 — Welcome page: with no file selected the editor shows a short read-only guide to autosave, highlighting and shortcuts. Help → What's New shows a read-only list of recent changes by version.

- 2026-10-08 — Settings: the font-size slider moves in 1 px steps (10–18 px).

- 2026-10-08 — Themes: a new install defaults to Automatic with macOS Light and macOS Dark (Fixed: macOS Light).

- 2026-10-08 — Themes: added "macOS Light", a built-in light theme matching Apple's system light appearance (white text background, systemBlue accent, SF Mono) with Xcode Default (Light) syntax accents; the counterpart of macOS Dark.

- 2026-10-08 — Settings: a "Syntax highlighting" checkbox under Editor turns all highlighting off, so every character renders in the plain text colour (no bold or italic either). Markdown markers stay visible, fenced code blocks keep their panel, and the copy and open-link buttons still appear on hover.

- 2026-10-07 — Editor: fenced code blocks (```) now sit in a subtle inset panel — a slightly recessed background with a bordered, rounded box that runs nearly edge to edge (small side margin). Highlighting and the visible fence markers are unchanged.

- 2026-10-07 — Editor: Markdown links (`[text](url)`) and autolinks (`<url>`) pointing at an http(s)/mailto address show an open-link button on hover and open in the default browser on ⌘-click anywhere on the link. Relative and fragment links are left inert; bare URLs in plain text are not detected.

- 2026-10-07 — Editor: hovering inline code (`…`) or a fenced code block (```) shows a copy button that copies the content (inner text only, no backticks or fences) to the clipboard.

- 2026-10-07 — Outline: a file with two or more `#` or `## ` headings shows a chevron in the sidebar; expand it for a flattened table of contents (H2s indented) and click a heading to focus the editor on just that section (an H1 includes its H2s). Editing the focused section still saves the whole file; click the file name to see all of it again.

- 2026-10-07 — Themes: added "macOS Dark", a built-in dark theme matching Apple's system dark appearance (textBackground surface, systemBlue accent, SF Mono) with Xcode Default (Dark) syntax accents.

- 2026-10-07 — Settings: App menu → Settings… (Cmd+,) opens an in-window panel to choose the theme (Automatic with a light/dark pair, or Fixed) and the editor font size with a five-step slider (10–18 px, 14 px in the middle).

- 2026-10-07 — Fix: the app icon showed a grey tile around the logo and a garbled small icon in Finder lists; it is now a solid dark full-bleed icon with a correctly built `.icns`. `npm run icon` regenerates both from `logo.png`.

## 0.1.0 — 2026-10-07

- 2026-10-07 — Fix: long documents did not scroll (the editor grew past the window); the editor now scrolls inside its pane and keeps the caret in view.

- 2026-10-07 — Fix: the packaged app showed an empty window (renderer never loaded under the production fuses); the renderer is now served from a private `app://` scheme instead of `file://`.

- 2026-10-07 — Packaging: `npm run package` builds an ad-hoc signed `Tiny Edit.app` (arm64) with the logo icon, `.md`/`.txt` file associations and production Electron fuses; bundled JS only, no runtime node_modules.

- 2026-10-07 — Themes: Meadow, Tokyo Night and the four Catppuccin flavours; Automatic mode follows macOS light/dark with a configurable pair; custom themes as JSON in the themes folder (View → Theme → Open Themes Folder), hot-reloaded; window background follows the theme.

- 2026-10-07 — Highlighting: fenced code blocks get JS/TS, JSON, HTML, CSS, Python, Shell, SQL, YAML, Go and Rust grammars (loaded on first use), a generic string/comment/number colouring for everything else, and three-colour nested brackets; headings are colour only.

- 2026-10-07 — Files in and out: drop files anywhere in the window, Finder/Dock open, File → Open…, Cmd+N inline new-file, Cmd+W / context-menu Remove from List (disk untouched), Reveal in Finder, Copy Path; application menu with Find, Toggle Sidebar (Cmd+\\) and Zoom; window title and proxy icon follow the active file; drag files in the sidebar to reorder; drag the divider to resize the sidebar.

- 2026-10-07 — External changes: files edited by other programs reload in place (caret kept) when unmodified here, show the Reload / Keep mine bar when modified here; deleted files dim in the sidebar; everything is re-checked when the window regains focus.

- 2026-10-07 — Autosave: 300 ms after the last edit, flush on file switch / window blur / hide / close (close waits for the renderer, max 2 s); external change with unsaved edits shows a Reload / Keep mine bar; failed writes show Retry.

- 2026-10-07 — Editor: CodeMirror 6 with Markdown highlighting (colour, bold, italic only), no autocorrect/spellcheck, Tab = two spaces, Enter keeps indentation, find/replace, soft wrap, bracket match; sidebar lists files (extensions stripped) with click-to-switch, missing-file notice, per-file caret/scroll persistence, in-memory per-file undo.

- 2026-10-07 — Files: read/write with BOM + CRLF preservation, atomic writes with an mtime/size conflict guard, new-file creation, drop acceptance (extension or UTF-8 sniff, folders one level deep), reveal-in-Finder and copy-path, IPC sender validation.

- 2026-10-07 — Persistence: versioned `state.json` in userData (atomic, debounced, flushed on quit, corrupt file moved aside), window size/position remembered and validated against connected displays, `state:get`/`state:patch` IPC with argument validation.

- 2026-10-07 — Project scaffold: Electron 44 + electron-vite + TypeScript, sandboxed window at 950×500 with inset title bar, security hardening, Vitest + Playwright test suites.
