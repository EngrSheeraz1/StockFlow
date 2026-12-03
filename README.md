# StockFlow

Offline shop and stock management desktop application for Windows (Electron, React and TypeScript).

Planning and phase reports live in `development-docs-workthorgh/shop-management-v1-plan/`.

## Recommended IDE Setup

- [VSCode](https://code.visualstudio.com/) + [ESLint](https://marketplace.visualstudio.com/items?itemName=dbaeumer.vscode-eslint) + [Prettier](https://marketplace.visualstudio.com/items?itemName=esbenp.prettier-vscode)

## Project Setup

### Install

```bash
$ npm install
```

No C++ build tools are needed. `better-sqlite3` (pinned to 12.11.1) installs a prebuilt binary, and
`postinstall` (`electron-builder install-app-deps`) replaces it with the prebuilt binary for Electron's ABI.
Both are downloaded from GitHub, so the developer or build machine needs internet access whenever it installs
or rebuilds the native dependencies. The packaged StockFlow installer and app already contain the native
binary: installing and running StockFlow needs no internet. If the driver is ever rebuilt for plain Node.js
(for example by `npm rebuild`), run `npm run postinstall` again.

### Development

```bash
$ npm run dev
```

Development runs store their data in `%APPDATA%\StockFlow-dev`; installed builds use `%APPDATA%\StockFlow`.
The database is `data\shop.db` inside that folder. On first start the app creates it and applies the schema
migrations in `src/main/db/migrations` (currently schema version 4: `0001_initial` to
`0004_invoice_business_salesman_snapshot`).

The same folder holds the technical log, `logs\app.log` (rotated at about 5 MB, with three older copies), and
the verified backups in `backups\auto`, `backups\pre-migration` and `backups\pre-restore`. Before a migration
changes a database that holds data, a verified backup is written to `backups\pre-migration`; if it fails, the
migration does not run.

Settings → Backup & Restore makes backups at any time ("Backup Now", saved wherever the user chooses, for example a
USB drive) and restores a backup after a typed confirmation, then restarts StockFlow. Automatic backups are made on
the first use of each day and at a normal quit (at most one an hour) in `backups\auto`. `backups\backup-status.json`
records the last manual backup, the last failed automatic backup and the last restore; it holds no business data.
`updates\` holds a downloaded update installer while it waits to be installed (see "In-app updates and releases").

When a backup is restored over a damaged database (one that fails its checks, so it cannot have a verified backup),
the damaged database is moved unchanged to `recovery\damaged-live-db_<date>_<time>.db`, with its `-wal` and `-shm`
files. These files are not backups: they are kept only in case a specialist needs them. StockFlow also refuses to
start with a database whose recorded migration checksums differ from its own, and changes nothing in it.

When normal startup refuses the database because it is damaged or cannot be verified (corruption, a failed integrity
or foreign key check, a checksum mismatch, a file that is not StockFlow's), a native dialog offers **Restore Backup**
or **Exit** before any window opens. The chosen backup is validated and summarized, the restore needs a ticked
confirmation, and StockFlow relaunches afterwards; it uses the same restore engine as Settings. At startup, temporary
files that an interrupted backup left in `backups\auto`, `pre-migration` or `pre-restore` (StockFlow backup names
ending in `.db.tmp` or `.json.tmp`, older than an hour) are removed. The currency's decimal places (minor digits) can
no longer change once any amount has been entered: amounts are stored as whole minor units.

### Tests

```bash
$ npm test
$ npm run test:coverage
```

The tests run Vitest inside Electron's own Node.js (`scripts/vitest-electron.mjs`), because the database
driver is built for Electron. A plain `npx vitest` (or an editor's test runner) cannot load it.

### Build

```bash
# Windows installer (NSIS)
$ npm run build:win

# Unpacked build for local testing
$ npm run build:unpack
```

### In-app updates and releases

The installed StockFlow checks the StockFlow update service (`UPDATE_FEED_URL` in
`src/main/services/updates/update-feed.ts`, a Cloudflare Worker in front of the private GitHub releases) shortly after it
starts and on **Settings → Updates → Check for Updates**. The user chooses **Download Update**. The installer is kept in
`updates\` only if its size and SHA-256 match the service's answer. **Restart & Install** then closes StockFlow the
normal way (shutdown backup, database closed) and opens the installer's visible wizard. Nothing is downloaded or
installed without the user, and development runs (`npm run dev`) and tests never check.

Releases are made by GitHub Actions (`.github/workflows/stockflow-release.yml`, helper `.github/scripts/release.mjs`).
Every push to `main` and every pull request runs the checks (typecheck, lint, tests); a release happens only when
`package.json` holds a version higher than every published GitHub release. To release a version:

1. `npm version 1.1.0 --no-git-tag-version` (sets `package.json` and `package-lock.json`; the workflow makes the tag).
2. Write `release-notes/v1.1.0.md` for shop owners (see `release-notes/README.md`).
3. Commit both and push to `main`.

The workflow then checks the version, the lockfile and the notes, runs the checks again, builds the installer with
Node 22.20.0, verifies it (only `StockFlow-1.1.0-setup.exe`, `elevate.exe` present, matching versions, no token
strings), creates the tag `v1.1.0` on that commit through the GitHub API and creates the release with only the
installer. The repository variable `RELEASE_MODE` (Settings → Secrets and variables → Actions → Variables) decides the
rest:

- `draft` (also when the variable is missing): the release stays a draft. Test its installer, then publish it in
  GitHub with "Set as the latest release"; publishing runs a check of the update service.
- `publish`: the release is published as the latest at once, and the workflow checks that the update service offers
  it with the same size and SHA-256.

A failed release job removes its unpublished draft and the tag it created; fix the cause, then re-run the job or push
again. Never push `v*` tags or create releases by hand, never reuse a version and never replace a published installer.
To withdraw a published release, mark it as a pre-release (the update service then offers the previous version again)
and release the fix as a higher version.

StockFlow 1.0.0 has no update code: shops on 1.0.0 install the first newer version by hand, once. Details:
`development-docs-workthorgh/shop-management-v1-plan/in-app-updates-implementation-report.md`.
