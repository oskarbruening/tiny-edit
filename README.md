# Tiny Edit

A small, fast Markdown and plain-text editor for macOS. It highlights Markdown and fenced code but never hides syntax, never autocorrects, and never reformats your text.

## Download

Download the latest version from **[oskarbruening.github.io/tiny-edit](https://oskarbruening.github.io/tiny-edit/)** (or grab `tiny-edit-<version>-arm64.dmg` from [Releases](https://github.com/oskarbruening/tiny-edit/releases/latest)), open it and drag Tiny Edit to Applications. Apple Silicon Macs only. The app is signed and notarised by Apple, so it opens without warnings, and it updates itself (Settings → Updates).

## Development

- `npm install` · `npm run dev` · `npm run check`
- `npm run package` builds `dist/mac-arm64/Tiny Edit.app` and `dist/Tiny Edit-<version>-arm64.dmg` (open it and drag the app to Applications); `npm run install:app` also copies the `.app` to `/Applications` for all users (asks for your admin password; quit the running app first); `npm run install:app:user` installs to `~/Applications` without admin rights. These local builds are ad-hoc signed; signed, notarised releases come from CI when a `v<version>` tag is pushed (`docs/release.md`).
- Design: `docs/architecture.md` · Decisions: `docs/plan.md` · Working rules: `CLAUDE.md`
