# In-app updates (EXE + APK)

Both native builds are **thin WebView shells** that load the live web app from
Vercel, so web / UI / business-logic changes ship the moment Vercel deploys — no
reinstall, nothing to do here.

This flow only updates the **native shell**:

| Build                                   | What an update ships                                               | Mechanism                                                                                                                                             |
| --------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows `.exe` (`electron-app/`)        | `main.js` / `preload.js` — printing, tray, cache tuning            | [`electron-updater`](https://www.electron.build/auto-update) reads `latest.yml` from **GitHub Releases**                                              |
| Android `.apk` × 6 flavors (`android/`) | `MainActivity.java`, plugins, `AndroidManifest.xml`, native config | `UpdaterPlugin` reads `/android-latest.json` from **Vercel**, downloads the APK from the **`android-apps` GitHub release**, launches the OS installer |

The user triggers it from **Settings → Advanced → "App version & updates"**
(`src/app/(restaurant)/dashboard/settings/advanced/page.tsx`, backed by
`src/lib/appUpdate.ts`). Electron also does one silent check ~8 s after launch.

Hosting:

- **EXE** → GitHub Releases on **`miraann/clickgroup-releases`** — the `publish`
  block in `electron-app/package.json`, which electron-builder bakes into each
  build's `app-update.yml`. electron-updater reads `latest.yml` from that repo's
  **Latest** release, so the Latest release must always be an EXE release that
  contains `latest.yml`. Desktops still on 1.0.1 / 1.0.2 read the old
  `miraann/clickgroupsystem` releases until they install 1.0.3 — see
  [Moving desktop updates to clickgroup-releases](#moving-desktop-updates-to-clickgroup-releases-one-time).
- **APKs** → attached to the **`android-apps` release** of
  **`miraann/clickgroup-releases`** (public; download/update files only, no
  source code), under fixed names, so the download URLs never change:
  `https://github.com/miraann/clickgroup-releases/releases/download/android-apps/<Flavor>.apk`
  (`Cashier`, `Driver`, `Delivery`, `Seller`, `CFD`, `KDS`). The base URL is
  `APK_DOWNLOAD_BASE` in `src/lib/apkHosting.ts`. They are **not** in `public/`:
  Capacitor's `webDir` is `public/`, so anything there is copied into every APK.
  The old `https://clickgroupsystem.vercel.app/apps/<Flavor>.apk` links redirect
  to the release (`redirects()` in `next.config.ts`).
- **Update manifest** → `public/android-latest.json`, served by Vercel at
  `/android-latest.json`; a `git push` that Vercel deploys publishes it. The
  Settings → Apps page (`/dashboard/settings/apps`) lists the apps for manual install.
- `android-apps` was created with `--latest=false`, so it never takes "Latest"
  away from a desktop release (that is what `electron-updater` reads for the
  EXE). While it is the repo's only release, GitHub still reports it as Latest;
  the first desktop release, created with `--latest`, takes over.

---

## Cutting a release

Pick the next version, e.g. `1.2`. Do the version bumps **in the same commit** so
`git describe` / the release tag line up:

1. `electron-app/package.json` → `"version": "1.2.0"`
2. `android/app/build.gradle` → `versionCode 3`, `versionName "1.2"`
   (`versionCode` MUST increase — it's what the APK compares)
3. `public/android-latest.json` → bump `versionCode` / `versionName` for each
   flavor that changed. The `url` fields already point at the fixed
   `android-apps` release URLs — only touch them if the filenames change.
4. `src/lib/appUpdate.ts` → `APK_RELEASE_TAG` (the version label on the
   Settings → Apps page). APK URLs there come from `APK_DOWNLOAD_BASE`, so
   nothing else to change.

### Next desktop release, in short

1. Bump `"version"` in `electron-app/package.json` and its lockfile:
   `cd electron-app && npm version 1.0.4 --no-git-tag-version`.
2. Get it onto `main` (PR → merge).
3. GitHub → **Actions → Desktop release (Windows) → Run workflow**, branch
   `main`. Untick _publish_old_repo_ (the 1.0.3 bridge is done).
4. Test: download the run's artifact `clickgroup-pos-desktop-<version>` and
   install it on one PC (login stays, printing, links open in the browser).
5. Publish the drafts, **`clickgroup-releases` first**: _Edit_ → tick
   **Set as the latest release** → _Publish release_. If _publish_old_repo_ was
   left ticked, publish the `clickgroupsystem` draft after it the same way.

The details of each step are below.

### Build and publish the EXE: the Desktop release workflow

The EXE is built on a GitHub Windows machine by
`.github/workflows/desktop-release.yml`, so nothing has to be built on a PC
(on a PC with Smart App Control on, electron-builder's NSIS step fails).

`electron-app/package.json` → `build.electronFuses` turns on cookie
encryption. Never turn it off again: installed apps would lose their stored
logins.

**One-time setup:** the repo secret `RELEASES_TOKEN` (Settings → Secrets and
variables → Actions) — a fine-grained token that can write
`miraann/clickgroup-releases`: repository access _Only select repositories_ →
`clickgroup-releases`, permission _Contents: Read and write_. When it expires,
the run stops at the first job with a token error; make a new one and replace
the secret.

**Each release:**

1. Bump `electron-app/package.json`'s `version` (+ its lockfile:
   `cd electron-app && npm version 1.2.0 --no-git-tag-version`), commit, push.
2. **Actions → Desktop release (Windows) → Run workflow**, pick the branch, and
   leave _publish_old_repo_ unticked (it is only for the 1.0.3 bridge — see
   below). The button only appears once the workflow file is on the default
   branch (`main`); the run builds the branch you pick.
3. The run stops before building if `v<version>` already exists on
   `clickgroup-releases` (published **or draft**) — bump the version, or delete
   the draft to rebuild the same one. Otherwise it builds the installer and
   checks that `resources/app-update.yml` points at `clickgroup-releases`, that
   `latest.yml`'s version, sha512 and size match the installer, that the
   `.blockmap` is valid and that Electron is 44.x
   (`electron-app/scripts/stage-release.mjs`). Any failure stops the run before
   anything is uploaded.
4. **Test:** on the run's page → _Artifacts_ → download
   `clickgroup-pos-desktop-<version>` (kept 7 days), install the `.exe` on a
   test PC.
5. **Publish:** `clickgroup-releases` → _Releases_ → the draft "Desktop
   <version>" → _Edit_ → tick **Set as the latest release** → _Publish release_.
   Desktops get it on their next check.

The drafts carry the three files under the names `latest.yml` expects, so
nothing needs renaming. The workflow never touches the `android-apps` release.

### Build the EXE on a PC (fallback)

```bash
cd electron-app
npm ci
npm run build:win
# → electron-app/dist/ClickGroup POS Setup 1.2.0.exe
#   electron-app/dist/ClickGroup POS Setup 1.2.0.exe.blockmap
#   electron-app/dist/latest.yml
```

`npm run release:win` builds **and** uploads to the
`miraann/clickgroup-releases` releases in one step if `GH_TOKEN` is set to a token
that can write that repo (fine-grained PAT: repository `clickgroup-releases`,
_Contents: Read and write_), and it uploads the `.exe` under the exact name
`latest.yml` expects — but it skips the workflow's checks. Doing it by hand
(below) needs one rename first, because electron-builder writes `latest.yml`
pointing at a hyphenated name while the file on disk has spaces:

```bash
cd electron-app/dist
mv "ClickGroup POS Setup 1.2.0.exe"          "ClickGroup-POS-Setup-1.2.0.exe"
mv "ClickGroup POS Setup 1.2.0.exe.blockmap" "ClickGroup-POS-Setup-1.2.0.exe.blockmap"
cd ../..
```

### Build + ship the 6 APKs

```bash
npx cap sync android
cd android
./gradlew assembleCashierRelease  assembleDriverRelease assembleDeliveryRelease \
          assembleSellerRelease   assembleCfdRelease    assembleKdsRelease
cd ..
# stage the fresh builds under the fixed names the URLs use (dist-release/ is git-ignored)
mkdir -p dist-release/android-apps
cp android/app/build/outputs/apk/cashier/release/app-cashier-release.apk   dist-release/android-apps/Cashier.apk
cp android/app/build/outputs/apk/driver/release/app-driver-release.apk     dist-release/android-apps/Driver.apk
cp android/app/build/outputs/apk/delivery/release/app-delivery-release.apk dist-release/android-apps/Delivery.apk
cp android/app/build/outputs/apk/seller/release/app-seller-release.apk     dist-release/android-apps/Seller.apk
cp android/app/build/outputs/apk/cfd/release/app-cfd-release.apk           dist-release/android-apps/CFD.apk
cp android/app/build/outputs/apk/kds/release/app-kds-release.apk           dist-release/android-apps/KDS.apk
# 1) replace the files on the release (same URLs) — only the flavors you rebuilt
gh release upload android-apps dist-release/android-apps/*.apk --clobber -R miraann/clickgroup-releases
# 2) THEN publish the version bump, so no device sees "update available" before the file is there
git add public/android-latest.json android/app/build.gradle src/lib/appUpdate.ts
git commit && git push          # Vercel deploys the manifest → devices are offered the update
```

The `android-apps` release was created once with:

```bash
gh release create android-apps dist-release/android-apps/*.apk -R miraann/clickgroup-releases \
  --latest=false --title "Android apps" \
  --notes "Download links for the ClickGroup Android apps. Files are replaced in place on each release; see docs/APP_UPDATES.md."
```

Release signing needs `android/keystore.properties` + the keystore (git-ignored —
see `docs/ANDROID_APPS.md`). Without them the build falls back to the debug key
and the output is **not** an in-place update for real installs. (`apksigner verify
--print-certs dist-release/android-apps/Cashier.apk` should show
`CN=ClickGroup Technology`.)

The APKs are release assets, not files in git, so new builds don't add ~60 MB
to the repo history any more.

> **Keep `public/` small.** `capacitor.config.ts` sets `webDir: 'public'`, so
> `npx cap sync android` copies the _entire_ `public/` folder into each
> flavor's bundled assets. They are never read (every flavor boots straight
> to the remote `server.url`), but Gradle packages them anyway. When the APKs
> themselves lived in `public/apps/`, each build swallowed the previous ones
> (~10 MB → ~27 MB). That is why they moved to the `android-apps` release —
> don't put large files back in `public/`. Still sanity-check new APK sizes
> against the previous ones before uploading.

### Publish the EXE by hand (fallback)

Each desktop version is its own release on `miraann/clickgroup-releases`, and it
must be the **Latest** one:

```bash
gh release create v1.2.0 -R miraann/clickgroup-releases --latest \
  "electron-app/dist/latest.yml" \
  "electron-app/dist/ClickGroup-POS-Setup-1.2.0.exe" \
  "electron-app/dist/ClickGroup-POS-Setup-1.2.0.exe.blockmap" \
  --title "Desktop 1.2.0" --notes "What changed in the native shell…"
```

Never publish a release _without_ `latest.yml` as Latest on a repo that
desktops read: their update check then fails ("Cannot find latest.yml in the
latest release artifacts"). That is what happened on `miraann/clickgroupsystem`
when the APK-only releases v1.2 and v1.3 became Latest in September 2026.

- `electron-updater` finds `latest.yml` + the `.exe` automatically via the
  `publish` block in `electron-app/package.json`. Mark it **pre-release** while
  testing so `latest/download/` keeps pointing at the previous stable EXE.
- The APK's native `Updater` fetches `/android-latest.json` from the same Vercel
  origin (no CORS proxy needed), reads the entry for its own `applicationId`,
  compares `versionCode`, then downloads the `url` (the absolute `android-apps`
  release URL; GitHub answers with a redirect, which `HttpURLConnection`
  follows) with native Java.

### Moving desktop updates to clickgroup-releases (one time)

Steps 1–3 were done on 2026-12-06 (v1.0.3 is Latest on both repos); steps 4–7
remain.

Installed desktops have the update repo baked in (`app-update.yml`): 1.0.1 and
1.0.2 read `miraann/clickgroupsystem`. They will only switch by installing a
build made with the new `publish` block, so one last release goes on the old
repo:

1. Run the **Desktop release** workflow on the branch that has `electron-app`
   **1.0.3** (`publish` → `clickgroup-releases`) with **publish_old_repo ticked**.
   It makes two drafts with the same three files: one on `clickgroup-releases`,
   one on `clickgroupsystem`. (The first build with Electron 44: the workflow
   checks the version, and that `app-update.yml` points at the new repo.)
2. Test the artifact's installer on one PC.
3. Publish the drafts — **`clickgroup-releases` first, then `clickgroupsystem`**,
   both with **Set as the latest release**. New repo first, so a desktop that has
   just switched finds a valid Latest release there. On the old repo this also
   replaces v1.3 (APK-only) as Latest, which is what has been breaking desktop
   update checks since September. (Without the workflow: rename the files to
   the names in `latest.yml` and use `gh release create v1.0.3 … --latest` on
   each repo.)
4. On every desktop: **Settings → Advanced → App version & updates → Download →
   Install** (`autoDownload` is off, so nothing happens without that click).
5. Watch the old repo's download count until it matches your number of PCs:
   `gh release view v1.0.3 -R miraann/clickgroupsystem --json assets --jq '.assets[] | "\(.name) \(.downloadCount)"'`
6. Then make `miraann/clickgroupsystem` private. A desktop that missed the
   window can't update itself any more: install 1.0.3 by hand from
   `https://github.com/miraann/clickgroup-releases/releases/latest`, and it is
   on the new repo from then on.
7. Turn the bridge off: in `.github/workflows/desktop-release.yml` set
   `publish_old_repo`'s `default:` to `false` (or delete that input and the
   `publish-old` job). Until then, untick it on every run after 1.0.3.

---

## `public/android-latest.json` shape

```json
{
  "flavors": {
    "com.clickgroup.pos":          { "versionCode": 9, "versionName": "1.5.2",          "url": "https://github.com/miraann/clickgroup-releases/releases/download/android-apps/Cashier.apk",  "notes": "…" },
    "com.clickgroup.pos.driver":   { "versionCode": 9, "versionName": "1.5.2-driver",   "url": "https://github.com/miraann/clickgroup-releases/releases/download/android-apps/Driver.apk",   "notes": "…" },
    "com.clickgroup.pos.delivery": { "versionCode": 9, "versionName": "1.5.2-delivery", "url": "https://github.com/miraann/clickgroup-releases/releases/download/android-apps/Delivery.apk", "notes": "…" },
    "com.clickgroup.pos.seller":   { "versionCode": 10, "versionName": "1.5.3-seller",  "url": "https://github.com/miraann/clickgroup-releases/releases/download/android-apps/Seller.apk",   "notes": "…" },
    "com.clickgroup.pos.cfd":      { "versionCode": 10, "versionName": "1.5.3-cfd",     "url": "https://github.com/miraann/clickgroup-releases/releases/download/android-apps/CFD.apk",      "notes": "…" },
    "com.clickgroup.pos.kds":      { "versionCode": 10, "versionName": "1.5.3-kds",     "url": "https://github.com/miraann/clickgroup-releases/releases/download/android-apps/KDS.apk",      "notes": "…" }
  }
}
```

- The `url` **must be absolute** — native Java downloads it directly.
- Bump a flavor's `versionCode` only when its APK actually changed; leaving it
  put means no "update available" prompt for that app.
- `notes` is optional free text shown under "Version X is available".

---

## First-run Android permission

The APK needs **"Install unknown apps"** for its own package. On the first
"Download & install" tap `UpdaterPlugin` opens that system screen and the card
shows a hint to grant it and tap again. After that it's one tap.
`REQUEST_INSTALL_PACKAGES` is declared in `android/app/src/main/AndroidManifest.xml`.

## Legacy APKs (pre-`UpdaterPlugin`)

An APK built before the `Updater` plugin existed can't self-install, and its
bridge call for the missing plugin never returns. `checkForUpdate()` times that
call out (4 s), flags `pluginMissing`, and — because it can't read the installed
`versionCode` or `applicationId` — assumes the **cashier** flavor and offers the
update anyway. "Download & install" then just `window.open()`s the APK URL in the
system browser so the user can install v1.1+ by hand; from then on the plugin is
present and updates are one tap.

## Testing

- **APK**: bump a flavor's `versionCode` in `public/android-latest.json` above
  what's installed, `git push`, wait for the Vercel deploy, then open
  Settings → Advanced → "Check for updates" on that flavor.
- **EXE**: publish a GitHub release with a higher `latest.yml` version than
  what's installed; electron-updater picks it up on next launch (or via
  "Check for updates").
