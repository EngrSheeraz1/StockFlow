# In-App Updates: Implementation Report

Status: implemented and verified; not committed. No database migration, no new npm dependency, no installer rebuilt
(`build:win` not run).

## 1. What was asked, and what StockFlow now does

StockFlow checks the StockFlow update service (the Cloudflare Worker `https://stockflow-updates.waqasgul369.workers.dev/`),
compares the latest release with the running version, and shows a newer one without forcing anything:

1. A few seconds after StockFlow opens (installed app only) it checks once, quietly. **Settings → Updates → Check for
   Updates** checks at any time.
2. A newer version shows in the top bar (**Update 1.1.0 available**) and in Settings → Updates, with its title, size
   and release notes.
3. **Download Update** (the user's click) downloads the installer through the Worker's link, streaming it to disk and
   hashing it on the way. It is kept only if its size and **SHA-256** equal the Worker's `size` and `sha256`; otherwise
   it is deleted and the user is told.
4. Only then **Restart & Install** appears. It asks first, then StockFlow closes exactly as when the user closes it
   (unsaved-invoice question, shutdown backup, database closed), and only after that starts the installer with its
   normal **visible** wizard (`--updated`, never `/S`). Windows asks for administrator permission; the installer's last
   page can open StockFlow again.
5. The new version's startup runs any migrations through the existing, unchanged migration system.

Nothing is downloaded or installed without a click. A failed check or download never stops StockFlow.

## 2. Audit (done before implementing)

| Question | Finding |
| --- | --- |
| Version source | Only `"version"` in `package.json`, read by `app.getVersion()` in `src/main/index.ts` (log, `schema_migrations.app_version`, `app.info` → Settings → About). electron-builder uses the same value for the installer name. |
| Main process | `src/main/index.ts` wires: user-data path → single-instance lock → logger → `initializeDatabase` (migrations) → services → `registerIpc` → window → automatic backups; quitting = shutdown backup, then database close. |
| Renderer | React 19, hash router, TanStack Query (`lib/app-queries.ts`), one folder per feature; top bar with the backup indicator; Settings = cards. |
| IPC | `src/shared/ipc-contract.ts` (87 calls before this work), request/response only; the preload exposes only `window.api` (`ipcRenderer.invoke` per channel); each handler checks the sender, validates input with Zod and returns a `Result`. |
| Existing update libraries | None: no electron-updater, no `autoUpdater`, `publish: null`. The installed 1.0.0 contains no update code, so 1.0.0 users install the first updating version by hand once. |
| Security rules | `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, CSP `default-src 'self'` (the renderer cannot reach the network), trusted-sender check on every call. All kept. |
| Installer | NSIS, assisted (`oneClick: false`), per-machine (Program Files, admin). The installed app contains electron-builder's `resources\elevate.exe`. With `--updated` (not silent) the installer skips its folder page and shows progress and a Finish page. |
| Worker (live) | `GET /` returns `version` (`v1.0.0`), `name`, `notes`, `download` (the Worker's own `/download/v1.0.0/StockFlow-1.0.0-setup.exe`, which 302-redirects to GitHub's short-lived link), `sha256`, `size`. Checked: the link serves 95,275,566 bytes. |

Decision: **StockFlow's own small updater**, not electron-updater. electron-updater cannot read the Worker's JSON, and it
expects `latest.yml` and a SHA-512. Everything needed (a check, a verified download, starting the installer through the
already-shipped `elevate.exe`) is a few hundred lines on Electron's `net` and Node's `crypto`.

## 3. How it works

**Check** (`UpdateService.check`):
- GET the fixed feed URL with Electron `net` (own in-memory session `stockflow-updates`, no cache, no cookies; the Windows
  proxy and certificate store apply). The answer has a 64 KB limit and a 20 s time limit, and redirects are refused.
- The answer is checked strictly (`update-feed.ts`):
  - `version` `v<x>.<y>.<z>`; `sha256` 64 hex; `size` a positive integer ≤ 1 GiB; `name` ≤ 200 and `notes` ≤ 20,000 characters;
  - `download` must be `https://<the Worker>/download/<same tag>/<name>.exe`, with no query, no credentials and no other path.
  - Unknown fields are ignored, so the Worker can add some later.
- Only a **strictly newer** version is offered (the same or an older one = "up to date"; no downgrade).
- If the verified installer is already on disk (for example after a restart), the state goes straight to READY.

**Download** (`UpdateService.download`):
- Refused unless a newer version is on offer.
- Needs free disk space of size + 64 MB.
- It is streamed into `<data root>\updates\StockFlow-<version>-setup.exe.partial`. The local name is StockFlow's own,
  never the server's.
- Every byte is counted and hashed (SHA-256) on the way:
  - more bytes than announced stops it at once;
  - after the stream: byte count and SHA-256 must match;
  - only then is the file renamed to its final name.
- Redirects may go only to the Worker, `github.com` or `*.githubusercontent.com`, over HTTPS, at most 5.
- No data for 60 s stops the download. **Cancel Download** stops it; the unfinished file is always deleted.

**Restart & Install** (`UpdateService.install`, then the quit in `index.ts`):
1. Refused while a backup or restore runs ("A backup or restore is running…").
2. Refused if this copy has no `elevate.exe` (unpacked test builds).
3. The installer is hashed **again**. A file changed since the download is deleted, and the user is asked to download
   it again.
4. `app.quit()` → the existing quit: the unsaved-invoice question (**Stay** cancels the install), the shutdown backup,
   the database closed and its WAL checkpointed, "StockFlow stopped".
5. Only then `launchPendingInstaller()` starts `resources\elevate.exe "<installer>" --updated`, detached, and StockFlow
   exits. The installer asks for administrator rights (UAC) and shows its wizard. It installs into the existing folder,
   and its Finish page can open StockFlow (as the normal user, with `--updated`).

**Clean-up at startup:** unfinished `.partial` files and installers of the running version or older are deleted, so the
old installer disappears after a successful update. Only StockFlow's own installer file names are touched.

**Where the state appears:**
- **Settings → Updates** (new card, above About):
  - the current version, the last check time, the status in one sentence, and any failure in plain words;
  - the new version's title, size and release notes (**as text, never HTML**);
  - a progress bar while downloading;
  - the buttons Check for Updates / Download Update / Cancel Download / Restart & Install.
- **Top bar:** a small link to Settings while an update is on offer, downloading, ready or installing.

The renderer reads the state every second while something runs, and every 30 s otherwise. When updates are off (development and tests), the card says "Updates are checked only in the installed StockFlow."

## 4. A shutdown bug found and fixed

The first run of the packaged check found that **Restart & Install left StockFlow running, with no window and the
database still open**, whenever the shutdown backup was not due (within an hour of the last automatic backup, which is
the usual case).

**Cause:** the `will-quit` handler cancels the first quit, runs the shutdown backup, then calls `app.quit()` again. When
no backup is due, that call happened while Electron still counted the first quit as running, and Electron ignored it. A
trace proved it: the second `app.quit()` produced no `before-quit`. A quit started by closing the window never showed
this, because of how Electron nests that path, which is why it stayed hidden until now. It also explains the earlier
statements-check note that "app.quit() through the inspector stalls".

**Fix** (one line in `src/main/index.ts`): quit again on a later turn of the event loop (`setImmediate`). Verified:
- both a quit started by `app.quit()` and one started by closing the window now log "StockFlow stopped" and exit 0;
- the full check then passed 38/38.

Closing StockFlow the normal way behaves as before.

## 5. Security

- **Update service URL:** fixed in code (`UPDATE_FEED_URL`) and HTTPS only; a test pins it. No setting, environment
  variable or command-line switch can change it.
- **Renderer access:** it gets the state only. The five `updates` calls take **no input**, and a test sends paths and URLs
  to each and gets VALIDATION refusals. No URL, SHA-256, file path or command reaches the renderer; a test checks the
  state JSON.
- **The downloaded installer:**
  - the download link must be on the Worker for the same version;
  - redirects are allow-listed;
  - the file is kept only when its SHA-256 matches, and is re-checked just before starting;
  - its local name is chosen by StockFlow.
- **Starting the installer:** done by the main process only, after the database is closed. It is never silent and
  goes through Windows' UAC prompt.
- **Logs:** only the redirect host is logged, never GitHub's signed link. No GitHub token exists anywhere in the app;
  it stays in the Worker's Cloudflare secret.
- **Unchanged:** context isolation, sandbox, CSP, the preload's single `api` object, the trusted-sender check.

## 6. Files

**New**
- `src/shared/updates.ts`: the state types shown to the renderer.
- `src/main/services/updates/update-feed.ts` (+ test): the feed URL, answer checks, version comparison, allowed download hosts, local file name.
- `src/main/services/updates/update.service.ts` (+ test): check, download and verify, Restart & Install, clean-up, startup check.
- `src/main/update-network.ts`: Electron `net` requests (own session, redirect control, size and time limits).
- `src/renderer/src/features/updates/`: `UpdatesCard.tsx`, `UpdateIndicator.tsx`, `RestartInstallDialog.tsx`, `update-display.ts`, `update-actions.ts`, test data and tests.
- This report.

**Changed**
- `src/main/index.ts`:
  - creates the service (enabled only when packaged and not in development);
  - checks at startup; **Stay** cancels an install;
  - starts the installer after the database closes;
  - the `setImmediate` fix.
- `src/main/desktop.ts`: `createInstallerLauncher` (`elevate.exe <installer> --updated`).
- `src/main/unsaved-close.ts` (+ test): optional `onKeepOpen` callback for Stay. Behaviour otherwise unchanged.
- `src/main/ipc/index.ts` (+ test), `src/shared/ipc-contract.ts` (+ test), `src/preload/api.test.ts`: the `updates` calls (87 → 92).
- `src/renderer/src/lib/app-queries.ts` (+ test), `query-keys.ts`: the state query and its refresh rhythm.
- `src/renderer/src/features/settings/SettingsPage.tsx` (the card) and `src/renderer/src/app/layout/TopBar.tsx` (the link).
- `electron-builder.yml`: comment only. It explains why `publish` stays `null`, and removes a stray control character from that comment.
- `stockflow-v1-release-notes.md` ("Updating to a newer version") and a change note in `implementation-plan.md` (§4.2).

**Not changed:** migrations and the migration system, the database, backups (other than the shutdown ordering fix),
business logic, `package.json` / dependencies, the installer configuration.

## 7. Tests and gates (run once on the final code)

| Gate | Result |
| --- | --- |
| typecheck | 0 errors |
| lint | 0 errors (the warnings are the repository-wide CRLF "Delete ␍" kind, from Git's `autocrlf`; the new files have none) |
| test | 2,409 tests in 118 files passed (before this work: 2,299 in 113) |
| coverage | 98.97 % statements, 96.59 % branches, 99.00 % functions, 99.26 % lines (thresholds 95 %); `services/updates` 99.6 / 95.5 / 97.7 / 100 |
| build / build:unpack | OK (main 481.44 kB, preload 11.58 kB, renderer JS 2,553.67 kB, CSS 80.78 kB) |

New tests cover:
- the answer checks (bad JSON, every field, hostile download links);
- version comparison and allowed hosts;
- check (up to date, newer, failure, overlapping checks, an existing verified or corrupted file);
- download (progress; wrong SHA-256; too few or too many bytes; a broken stream; refused redirect; disk full; cancel; idle timeout);
- install (refused out of turn; busy; changed file; no elevation helper; single install; Stay; launch failure);
- clean-up, the startup check, IPC input refusals, and the screens in every state.

## 8. Packaged check (38/38)

Run on a `--dir` build of this code whose version was set to **0.9.9** inside the build only, so the live v1.0.0 is
"newer", on a **temporary appData**. `resources\elevate.exe` was replaced by a stand-in that only records its
arguments, so nothing was installed. It used the **live Worker and the real 95 MB download from GitHub**.

- **Offline first:** the startup check failed quietly (`ERR_PROXY_CONNECTION_FAILED`) with a plain message, no top-bar link, and StockFlow kept working.
- **Online, check:** Check for Updates showed "StockFlow 1.0.0 is available.", the release notes and 90.9 MB, with only Download Update and Check for Updates; the top bar showed "Update 1.0.0 available". Nothing was downloaded before the click.
- **Download:**
  - the progress bar rose to 100 %, and Cancel Download was the only button meanwhile;
  - the saved file's SHA-256 was `5171640a…8a30`, the same as the release (95,275,566 bytes), with no `.partial` left;
  - then Restart & Install and "Update ready to install" appeared.
- **Normal quit:** clean exit; the installer was never started.
- **Restart:**
  - the startup check found the verified file (`downloaded=true`) with no second download;
  - one changed byte was refused at Restart & Install: the file was deleted and Download Update offered again, while StockFlow kept running;
  - an intact file was ready again; Cancel changed nothing.
- **Restart & Install:**
  - StockFlow asked first, then closed by itself (exit 0);
  - the log shows request → shutdown backup → "StockFlow stopped: the database was closed" → installer started;
  - the stand-in received exactly `<verified installer> --updated` (no `/S`), 70 ms after the database closed;
  - no WAL was left.
- **Afterwards:** StockFlow opened normally on the same data (schema 4); no renderer errors or error boxes; the real `%APPDATA%\StockFlow` and `StockFlow-dev` were untouched.

## 9. Not verified here, and limitations

- **The real installer run was not tested on this PC:** UAC, the NSIS update wizard, and reopening after install. This
  PC holds the real `%APPDATA%\StockFlow`, and the installer reopens StockFlow without any test redirect. Test it once
  in a virtual machine or on a spare PC before the first release: install 1.1.0, then update it to a 1.1.1 test release.
- **StockFlow 1.0.0 cannot update itself.** Each shop installs the first version with this feature by hand, once.
- **Unsigned installer:** Windows' permission prompt says "Unknown publisher". The SHA-256 protects against a broken or
  altered download, but not against someone who controls the Worker or the GitHub releases. Code signing is what would
  cover that.
- **If the user answers No to the Windows prompt,** StockFlow has already closed and does not reopen; it shows "ready to
  install" again when opened.
- **When StockFlow checks:** once at startup and on request, not repeatedly while it stays open all day.
- **The Stay path is tested only in unit tests:** from Settings it is unreachable, because leaving an unsaved New Invoice
  already asks first.

## 10. Releasing a version so that installed copies find it

Releases are automated by `.github/workflows/stockflow-release.yml` (README, "In-app updates and releases"):

1. `npm version 1.1.0 --no-git-tag-version`, write `release-notes/v1.1.0.md`, commit both and push to `main`.
2. The workflow checks, builds and verifies the installer, creates the tag **`v1.1.0`** through the GitHub API and a
   release with **exactly one `.exe`** (`StockFlow-1.1.0-setup.exe`): a draft, or published at once with
   `RELEASE_MODE=publish`. Drafts and pre-releases are not offered to StockFlow.
3. After publishing, the workflow checks that `https://stockflow-updates.waqasgul369.workers.dev/` shows `v1.1.0` with
   the installer's `size` and `sha256`.
4. Never reuse a version number or replace a published installer.

## 11. Maintaining

- **Wording:** `update-display.ts` (renderer) and `MESSAGES` in `update.service.ts` (main).
- **Timing:** `UPDATE_CHECK_DELAY_MS`, `UPDATE_CHECK_TIMEOUT_MS`, `DOWNLOAD_IDLE_TIMEOUT_MS`, `DISK_SPACE_MARGIN_BYTES` in `update.service.ts`; the refresh rhythm in `updateStateRefetchInterval`.
- **The Worker's answer:** extend `UpdateFeedSchema` (new fields are ignored until then). A new download host goes in `isAllowedDownloadHost`.
- **Tests to run after a change:**
  - `src/main/services/updates`
  - `src/renderer/src/features/updates`
  - the `in-app updates` block of `src/main/ipc/index.test.ts`
  - `src/shared/ipc-contract.test.ts`
- **Keep** the order "database closed, then installer started" (`launchPendingInstaller` in `will-quit`), and the
  `setImmediate` before the second `app.quit()`.
