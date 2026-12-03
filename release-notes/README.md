# Release notes

Every StockFlow release needs a notes file in this folder named after its version: `v1.1.0.md` for version `1.1.0` in
`package.json`. The release workflow (`.github/workflows/stockflow-release.yml`) refuses to release a version without
one, so the notes file is also what makes a version change a deliberate release.

Shop owners read these notes in StockFlow (Settings → Updates) before they download the update, and anyone with the
update service's address can read them. So:

- Write for the shop owner: what changes for them, in plain sentences. No commit messages, internal details or links to
  the repository.
- Write plain text. StockFlow shows the notes exactly as typed, so use `- ` for lists; Markdown headings and bold (`#`,
  `**`) would appear as typed.
- Keep them below 20,000 characters. StockFlow refuses longer notes, so no shop would be offered the update.

Example (`v1.1.0.md`):

```text
StockFlow 1.1.0 can update itself.

- Settings → Updates shows when a newer version is available. Nothing is downloaded or installed until you choose to.
- Restart & Install closes StockFlow the normal way (with its backup), then opens the installer.
```

Commit the notes together with the version change (`npm version 1.1.0 --no-git-tag-version`). This folder is not
packed into the app (see `electron-builder.yml`).
