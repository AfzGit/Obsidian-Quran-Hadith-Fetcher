# Offline databases

Download, install, update, and remove offline Quran/Hadith/Tafsir datasets so fetches work without a network, plus the cache that serves previously fetched text.

## Sub-features

- Manage offline databases modal: per-provider/per-book install, remove, progress, and size.
- Catalog fetched from the published data manifest, with a cached copy for offline starts.
- Smart download prompt when a fetch needs a database that is not installed.
- Cache-only reads bypass the online fetch limit.
- Installed database labels show language and provider; removed databases keep a tombstone in the manifest.

## How to get to it (user POV)

1. Run **Manage offline databases** from the command palette.
2. Pick a provider and a database/book, then Download.
3. Watch the progress notice; installed entries become available to fetches.
4. Remove an installed database from the same modal.

## Driving it with the Node fetch probe

Not drivable end to end. Installation talks to Obsidian's vault adapter and plugin data store; the modal is UI. The probe has no offline store and always goes online.

Modules that can be exercised from Node today (unit tests):

```bash
npm run clean:test && npx tsc -p tsconfig.test.json && node --test "dist-test/tests/**/offline-*.test.js" "dist-test/tests/**/data-manifest.test.js" "dist-test/tests/**/smart-download.test.js"
```

To extend the probe, pass a fake `OfflineDatabaseStore` (the constructor's third argument on `QuranApiProvider`) that returns installed definitions and records reads; that proves provider fallback ordering, not the download pipeline.

## Gotchas

- The manifest builder is a separate Node tool (`scripts/build-manifest.mjs`); installing a dataset is not the same code path as building the manifest.
- `getBytes` has a five-minute timeout; a stalled download fails rather than hanging, so a failed install is not always a bad URL.
- Installed offline data is not limited by the online fetch limit; changing that rule would be a behavior change, not a bug fix.
- `.verify-artifacts/` must never hold downloaded datasets; evidence only.
