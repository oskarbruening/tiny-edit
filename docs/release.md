# Releasing Tiny Edit

Pushing a tag `v<version>` runs `.github/workflows/release.yml` on a GitHub-hosted Apple Silicon
runner. It builds the app, signs it with the Developer ID certificate, notarises and staples the app
and the DMG, checks the result with `codesign`, `stapler` and `spctl`, and publishes a GitHub Release
with three assets: `tiny-edit-<version>-arm64.dmg` (manual download), `tiny-edit-<version>-arm64.zip`
and `update.json` (the in-app updater's feed; installed copies find the release within a day). Anyone can then download it from
<https://github.com/oskarbruening/tiny-edit/releases/latest> and open it without Gatekeeper warnings.

Local `npm run package` is unaffected: it stays ad-hoc signed and needs no certificate.

## One-time setup: secrets

The workflow reads five repository secrets (GitHub → repo **Settings → Secrets and variables →
Actions → New repository secret**, or `gh secret set` from a Mac terminal). It stops with a named
error if one is missing.

| Secret                | What it is                                                           |
| --------------------- | -------------------------------------------------------------------- |
| `MAC_CERT_P12_BASE64` | Developer ID Application certificate and private key, `.p12`, base64 |
| `MAC_CERT_PASSWORD`   | Password chosen when exporting the `.p12`                            |
| `APPLE_API_KEY_P8`    | Contents of the App Store Connect API key file `AuthKey_<id>.p8`     |
| `APPLE_API_KEY_ID`    | That key's Key ID (10 characters)                                    |
| `APPLE_API_ISSUER`    | The Issuer ID shown above the keys list (a UUID)                     |

### 1. Developer ID Application certificate

1. Create it if you don't have one: Xcode → Settings → Accounts → select the team → Manage
   Certificates → **+** → **Developer ID Application**. Only the Account Holder can create this type.
   (Alternatively developer.apple.com → Certificates → **+** → Developer ID Application, with a CSR
   from Keychain Access.)
2. Keychain Access → login keychain → **My Certificates** → right-click
   `Developer ID Application: <Name> (<TEAM ID>)` → **Export** → `.p12`, set a password. It must be
   under _My Certificates_ so the private key is included.
3. Store it:

   ```bash
   gh secret set MAC_CERT_P12_BASE64 --repo oskarbruening/tiny-edit --body "$(base64 -i DeveloperID.p12)"
   gh secret set MAC_CERT_PASSWORD --repo oskarbruening/tiny-edit
   ```

4. Delete the exported `.p12` file afterwards.

### 2. App Store Connect API key (for notarisation)

1. App Store Connect → **Users and Access → Integrations → App Store Connect API → Team Keys** →
   **+**. Name it e.g. "Tiny Edit notarisation", access **Developer**.
2. Download `AuthKey_<KEYID>.p8`. Apple lets you download it only once.
3. Store it:

   ```bash
   gh secret set APPLE_API_KEY_P8 --repo oskarbruening/tiny-edit < AuthKey_XXXXXXXXXX.p8
   gh secret set APPLE_API_KEY_ID --repo oskarbruening/tiny-edit --body XXXXXXXXXX
   gh secret set APPLE_API_ISSUER --repo oskarbruening/tiny-edit --body 00000000-0000-0000-0000-000000000000
   ```

4. Keep the `.p8` somewhere safe (a password manager) or delete it; a lost key is revoked and
   replaced, not recovered.

The certificate is valid for five years; the API key doesn't expire but can be revoked at any time
from the same page.

## Cutting a release

1. Bump `version` in `package.json` and rename the `## Unreleased` blocks in `CHANGELOG.md` and
   `src/renderer/pages/whats-new.md` to `## <version> — YYYY-MM-DD` (see CLAUDE.md "Versioning").
   Merge to `main`.
2. Tag the merge commit on `main` and push the tag:

   ```bash
   git checkout main && git pull
   git tag v0.5.1
   git push origin v0.5.1
   ```

   The tag must equal `v` + `package.json` `version`, or the workflow stops at its first step.

3. Watch **Actions → Release**. Notarisation usually takes a few minutes; the whole run is roughly
   10 to 20 minutes.
4. The release is published as soon as the run succeeds; its notes are that version's `CHANGELOG.md`
   block plus install instructions. Download the DMG from the release page, install it and smoke-test
   it: the packaged build has the fuses flipped and runs under the hardened runtime.
5. Nothing to do for the download page: it asks GitHub for the newest release each time it loads.

### When the run fails

- **Tag/version mismatch or missing secret:** fix it, then delete and re-push the tag
  (`git push --delete origin v0.5.1`, `git tag -d v0.5.1`, tag again).
- **Notarisation rejected:** the log prints a submission id. Inspect it on a Mac:
  `xcrun notarytool log <id> --key AuthKey_XXXXXXXXXX.p8 --key-id XXXXXXXXXX --issuer <issuer id>`.
- **App crashes on launch only in the release build:** most likely a missing hardened-runtime
  entitlement. `build/entitlements.mac.plist` grants only `com.apple.security.cs.allow-jit`; add the
  narrowest entitlement that fixes it, never a blanket set.

## Download page

`site/` is a one-page download site published to GitHub Pages at
<https://oskarbruening.github.io/tiny-edit/> by `.github/workflows/pages.yml`. A release page always
lists every asset (DMG, updater zip, `update.json`, GitHub's two source archives), so this page offers
the DMG alone. When it loads it asks `api.github.com/repos/oskarbruening/tiny-edit/releases/latest`
for the `-arm64.dmg` asset and points the button at it, showing the version and size. If the API is
unreachable or rate-limited (60 requests an hour per visitor IP), the button falls back to the latest
release page. The workflow runs only when `site/` changes, never on a release.

One-time setup: **Settings → Pages → Build and deployment → Source: GitHub Actions**, then run
**Actions → Download page → Run workflow** once (or merge a change to `site/`).

## Signed build on your own Mac (optional)

With the Developer ID certificate in your login keychain:

```bash
APPLE_API_KEY=~/keys/AuthKey_XXXXXXXXXX.p8 APPLE_API_KEY_ID=XXXXXXXXXX APPLE_API_ISSUER=<issuer id> npm run package:release
```

This signs and notarises the `.app` and signs the DMG. The DMG itself is notarised and stapled only
in CI (`xcrun notarytool submit … --wait` and `xcrun stapler staple` in the workflow).

## The in-app updater

- Installed copies read `update.json` from the latest release (at most once a day, Settings →
  Updates) and offer the new version in a bar above the editor. Download and install are done by
  macOS's Squirrel framework, which only accepts an update signed by the same Developer ID.
- **Never edit, replace or delete `update.json` or the zip on a published release.** To fix a bad
  release, publish a newer version.
- **Testing an update end to end** needs two signed releases: install version N from its DMG, publish
  N+1, then run Tiny Edit → Check for Updates… in the installed copy, click Download, then Restart
  now. The app should relaunch as N+1 with your files and unsaved-text protection intact.
- An app copied with `npm run install:app` (which uses `sudo`) is owned by root, so the updater cannot
  replace it. Install from the DMG (drag to Applications) to get updates, or reinstall by hand.
