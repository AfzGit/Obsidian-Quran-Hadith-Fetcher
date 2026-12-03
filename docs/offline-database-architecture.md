# Offline database architecture

This document describes the offline database system after the manifest-driven distribution change. The old dated `database-backup-*` release tooling remains in the repository as legacy publishing code, but the plugin runtime discovers data only from the rolling `data` release.

## 1. Discovery and catalog cache

Discovery is user-driven. Opening the manager never blocks on a network request:

- `QuranHadithFetcherPlugin.openOfflineDatabaseManager()` reads the saved catalog and installed database metadata, then opens `OfflineDatabaseModal` immediately.
- The catalog is saved in the plugin data folder as `offline-catalog.json`:
  `{ schemaVersion: 1, fetchedAt, manifest }`.
- `parseCachedOfflineCatalog()` in `src/core/offline-catalog-cache.ts` validates the timestamp and reuses `parseDataManifest()`. A missing, unreadable, or invalid file is a cache miss.
- A saved catalog younger than 30 days (`OFFLINE_CATALOG_MAX_AGE_MS`) is used directly with no network request.
- A catalog older than 30 days is shown immediately while a background refresh runs. If that refresh fails, the saved catalog remains in use. Installed books are never affected by catalog staleness.
- The **Refresh Catalog** button in the manager forces a network request regardless of age. It shows step-by-step progress inside the modal and replaces the saved catalog only on success. A failed request keeps the previous catalog and shows a short notice.
- If no catalog exists at all (first run offline, cache cleared), `mergeOfflineCatalog()` derives minimal entries from the installed records so downloaded books remain visible and removable.

The network path is:

- `loadDataManifest()` in `src/core/data-manifest.ts` fetches `https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases/download/data/manifest.json` through `HttpClient` (`requestUrl`). It never calls the GitHub REST API.
- `loadDataManifest()` accepts `{ force, onProgress }`. `force` bypasses the short in-memory cache for a manual refresh and reports failures instead of silently reusing the in-memory copy. Non-forced loads still fall back to the in-memory/ETag copy when offline.
- `parseDataManifest()` validates the schema version, update time, safe dataset IDs, safe `.json.gz` file names, integer versions, hex SHA-256 values, sizes, and removal flags.
- `dataManifestDefinitions()` converts entries into the existing `OfflineDatabaseDefinition` shape. Each definition has one gzipped bundle part:
  `{ format: 'binary', encoding: 'gzip', bundle: true, sha256 }`.
- `prepareOfflineDefinitions()` in `src/core/offline-catalog.ts` normalizes labels, infers languages, removes exact duplicate files, and disambiguates duplicate labels.

Manifest keys use the existing database ID with `:` replaced by `__` (for example `hadith-api__bukhari__eng`), which is lossless because existing IDs never contain `__`. Optional display metadata (`providerId`, `kind`, `label`, `description`, categories, languages) keeps the catalog readable; the publisher fills defaults when it is absent.

The manager UI is `OfflineDatabaseModal` in `src/obsidian/modals.ts`. It receives catalog definitions, installed records, provider summaries, callbacks for refresh/install/remove, and the saved catalog's age. Its type/language filtering is shared in `src/core/offline-filter.ts`. Provider `listOfflineDatabases()` methods remain only for the legacy backup publisher; no runtime discovery path calls them.

The manager places the four type filters directly below the catalog section, then the two separators bracket the **Show only downloaded** toggle and language chooser, with search below. Rows keep only the label and provider/type line visible; description, version, size, and update state live in a hover/focus tooltip with an `(i)` affordance. Results sort Quran → Quran translation → Hadith → Tafsir, and long lists paginate with a **Load more** button.

## 2. Download

- `OfflineDatabaseModal.install()` creates an `AbortController`, a progress notice, and calls `onInstall(definition, signal, onProgress)`.
- `src/main.ts` `installOfflineDatabase()` first calls `isPublishedOfflineDataset()` and rejects provider definitions, legacy backup definitions, and any URL outside the data release. It then calls `ObsidianOfflineDatabaseStore.install()`. There is no provider-URL fallback and no provider-definition fallback.
- `src/obsidian/offline-store.ts` performs the downloads.
  - JSON text parts use `HttpClient.getText()`.
  - ZIP, SQLite/binary, and gzip parts use `HttpClient.getBytes()`.
  - `src/core/http.ts` `ObsidianHttpClient` wraps Obsidian `requestUrl`, normalizes headers, retries retryable HTTP statuses, honors `Retry-After`, and handles cancellation through the supplied `AbortSignal`.
- Progress is reported after each definition part as `{databaseId, completed, total, partLabel, url}`. The UI derives percent and shows the source domain through `src/core/offline-feedback.ts`.

### Smart Download

`smartDownloadDatabases` (default `true`) prevents book-oriented providers from downloading a whole book over the network for one Hadith when a published dataset exists:

- `HadithJsonProvider.loadBook()`, `HadithDatasetsProvider.loadBook()`, and `SunnahComProvider.loadBook()` call the Smart Download handler after the installed check and before the memory/persistent caches. A whole-book cache from an earlier session therefore cannot hide the download from the manager; it becomes a real installed database instead of an invisible cache entry. For Sunnah.com (December dataset), a successful install is served locally and the older current-book/all-books prompt is skipped.
- `QuranHadithFetcherPlugin.smartDownloadDatabase()` reads the saved `offline-catalog.json` through `loadOfflineCatalog()` and uses `shouldSmartDownloadDatabases()` from `src/core/smart-download.ts`. The decision requires the setting to be on, the database to be absent from `InstalledOfflineDatabase`, and the catalog entry to pass `isPublishedOfflineDataset()`.
- If no catalog has ever been saved, the handler makes one manifest request, saves it, and retries the lookup. A failed manifest request is retried at most every five minutes so offline fetches stay fast; the provider's online path still runs.
- A qualifying entry is installed through `installOfflineDatabase()` with the normal progress notice and cancellation signal. The provider then re-reads the installed part and serves the request locally. The installed index is warmed again after installation so a picker opened later shows the badge synchronously.
- If the setting is off, the catalog has no published entry, installation fails, or the user cancels, the provider continues with its existing online download or missing-book prompt. Each skip logs a reason (`setting-off`, `already-installed`, `recent-failure`, `catalog-missing`, or `no-published-definition`) at debug level, and a failed install is retried after five minutes.
- The installed-index warm-up (`offlineStore.installedIds()` at layout-ready) is independent of Smart Download; it only makes badges and limit checks fast and never parses a book.

## 3. Storage layout

`ObsidianOfflineDatabaseStore` writes under:

```
<vault>/.obsidian/plugins/<plugin-id>/offline/<encodeURIComponent(databaseId)>/
```

Each database folder contains:

- `manifest.json`
- one file per stored part, named by `safePartFileName()` and disambiguated by `uniqueFileName()`

Temporary and recovery folders use suffixes on the same base path:

- `<id>.installing-<timestamp>-<random>` while downloading
- `<id>.backup-<timestamp>-<random>` while replacing an existing copy
- `<id>.removing-<timestamp>` while a locked folder is being deleted
- `<id>.backup-<timestamp>.removing-<timestamp>` when a stale backup is retired

`listInstalled()` excludes all of these suffixes. `cleanupRemovingDirectories()` removes `.removing-*` folders on the next store operation. Removal renames the installed folder to `.removing-*` first and then deletes it in the background, so the UI does not wait for a slow recursive OneDrive/Windows delete.

## 4. Metadata

There is no global installed-database metadata file. Metadata lives in each database's `manifest.json`:

```ts
interface OfflineManifest {
  version: 1;
  id: string;
  providerId: string;
  kind: 'quran' | 'hadith' | 'tafsir';
  category?: OfflineDatabaseCategory;
  categories?: readonly OfflineDatabaseCategory[];
  label: string;
  description: string;
  installedAt: number;
  sizeBytes: number;
  parts: Record<string, {
    fileName: string;
    bytes: number;
    sha256?: string;
    binary?: boolean;
  }>;
}
```

`readManifest()` validates the shape and checksum format. `listInstalled()` projects manifests into `InstalledOfflineDatabase` (`src/domain/offline.ts`), which the UI uses. Part checksums are verified lazily on first read and remembered in `verifiedParts` for the process.

Installed manifests can also carry `datasetVersion`, `datasetSha256`, and `datasetUpdatedAt`. These are projected into `InstalledOfflineDatabase.version`, `.sha256`, and `.updatedAt` so the manager can compute update state. Legacy installs simply omit them and are shown as “version unknown”.

## 5. Installation and replacement

`ObsidianOfflineDatabaseStore.install()`:

1. Deduplicates concurrent installs per database ID through `installLocks`.
2. Validates that every part uses HTTP(S), has a unique part ID, and has a unique safe file name.
3. Creates a fresh `.installing-*` directory.
4. Downloads every part into the temporary directory and validates JSON, ZIP entries, gzip payloads, and optional SHA-256 values.
5. Writes a complete `manifest.json` inside the temporary directory.
6. If a previous copy exists, renames it to `.backup-*` using `renameWithRetry()` (retries transient Windows/OneDrive locks).
7. Renames the temporary directory to the final directory.
8. On a failed final rename, restores the backup when the primary is missing.
9. Deletes the backup, or moves it to `.removing-*` if deletion is blocked.
10. Invalidates manifest, part, installed-list, and installed-ID caches.

On any failure, the temporary directory is removed best-effort and the backup is deliberately kept. `listInstalled()` ignores the leftover backup, so the old copy is not usable until recovery restores it.

`recoverInterruptedInstalls()` runs once at startup and before the first installed listing. It promotes a complete `.installing-*` copy when no primary exists, restores a complete `.backup-*` copy when the primary is missing or invalid, keeps a valid primary and removes stale backups. If no valid copy exists, the unreadable primary is removed so the catalog cannot get stuck on a corrupt manifest. Stale `.removing-*` folders are cleaned in the background after the first listing, so a large folder on OneDrive/Windows never delays opening the manager.

## 6. Lookup resolution

Providers decide between three sources in this order:

1. Installed offline data through `OfflineDatabaseStore.getJson()` / `getBinary()`.
2. The provider's runtime cache (`MemoryCacheStore` or a persistent JSON store).
3. The network.

Examples:

- `src/providers/quran-api/provider.ts` reads `quran-api:arabic` and `quran-api:<edition>` before cache/network.
- `src/providers/quran-project/provider.ts` reads the installed complete database first.
- `src/providers/quranenc/provider.ts` reads the installed SQLite translation and Hafs CSV first, then falls back to the generated JSON mirrors (`quranenc-rows-v1` and `quranenc-csv-v1`) when the binary parts are absent or are not SQLite/CSV. JSON bytes are detected before `querySqlite()` is called, so a mirror can never be passed to `sql.js`.
- `src/providers/quranpedia/provider.ts` reads the installed mushaf and the selected translation-book JSON independently. A complete installed translation is used even when the Arabic database is absent; when the translation is missing, the online translation completes the result and installed Arabic text is preserved. Installed translations are also merged into the translation catalog when the online catalog is unavailable.
- `src/providers/tafsir-spa5k/provider.ts` reads the installed per-Surah part first.
- `src/providers/hadith-api/provider.ts`, `hadith-json`, `hadith-datasets`, `hadith-unlocked`, and `sunnahcom` read installed edition/book data first.

`src/core/offline-cache.ts` `OfflineDatabaseMemoryCache` caches parsed manifests and parts in memory, keyed by a manifest revision (`installedAt:sizeBytes`). The published catalog is cached separately in `offline-catalog.json` for 30 days; `src/main.ts` never blocks on it when opening the manager.

Range caps protect upstream web resources only. Providers call `assertRangeSize()` only when the requested data is not already installed; `isOfflineDatabaseInstalled()` in `src/core/offline-access.ts` performs the cheap installed-ID check. Offline Hadith ranges above 200 and Quran/Tafsir ranges above 300 therefore remain usable.

## 7. Settings persistence

`src/settings/model.ts` stores only user preferences related to offline data:

- `offlineLanguageFilter` (default `all`)
- `promptHadithBookDownload` (default `true`)

`DEFAULT_SETTINGS.schemaVersion` is `18`. `migrateSettings()` validates and fills every field; it never touches the filesystem or network. Installed databases and their metadata are not stored in plugin settings. The catalog is stored next to the plugin in `offline-catalog.json`; provider result caches use `ObsidianPersistentJsonStore` in `src/obsidian/persistent-json-store.ts`. Offline database installation does not use either provider cache.

## 8. Manifest implementation summary

The runtime now uses the existing storage, download, verification, caching, and transactional replacement primitives with these adaptations:

- Static `manifest.json` at the fixed `data` release tag; no REST discovery.
- Runtime manifest validation and update-state calculation in `src/core/data-manifest.ts`.
- Dataset-level version, hash, size, and update time stored in definitions and installed manifests.
- Gzipped JSON bundle assets installed through `encoding: 'gzip'` plus `bundle: true`.
- Startup recovery for interrupted replacement.
- Update, differs, removed, and legacy-unknown states. The manager opens without the manifest when needed and falls back to installed-only entries.
- Catalog persistence, 30-day reuse, stale-while-refresh, and the manual Refresh Catalog action in `src/core/offline-catalog-cache.ts`, `src/obsidian/offline-catalog-store.ts`, and `OfflineDatabaseModal`.
- `isPublishedOfflineDataset()` rejects provider, legacy backup, and non-data-release definitions before installation; missing-book prompts use the manifest-only lookup helper and never call a provider's `listOfflineDatabases()`.
- `scripts/build-manifest.mjs`, `scripts/publish-data.mjs`, and the manual **Publish offline data** workflow.
- Installed-first lookup order and all per-provider parsers are unchanged.
- The old `database-backup-*` tooling remains as a legacy publisher for the historical dated release; the plugin runtime no longer reads it.

## 9. Mobile considerations

- All storage continues to use `Vault.adapter` operations (`write`, `writeBinary`, `read`, `readBinary`, `exists`, `remove`, `rename`, `mkdir`, `list`); no Node `fs` or `path` is used at runtime.
- The existing install path already avoids assuming atomic renames: it uses a backup directory, retries, and restores on failure.
- `DecompressionStream` is used when available; `src/core/zip.ts` falls back to the bundled MIT-licensed `fflate` implementation for gzip and raw DEFLATE (ZIP) on older WebViews.
- A full replacement temporarily needs space for both the old and new copy. Very large datasets such as the Quranpedia Complete dump can fail on low-storage mobile devices; failure must leave the old copy intact.

## 10. Optimization candidates and future risks

### Good candidates

- **Manifest discovery is implemented.** The plugin reads the static `data` manifest instead of the GitHub REST API and keeps the long-lived copy on disk.
- **Catalog refresh is user-driven.** The manager opens from disk, reuses a catalog for 30 days, refreshes stale copies in the background, and exposes a manual **Refresh Catalog** action with step-by-step progress. Provider translation catalogs still use their shorter in-memory TTLs.
- **Cache parsed installed data by revision more aggressively, or parse per Surah/book lazily.** `OfflineDatabaseMemoryCache` is capped at 32 MB and 12 parts. A part larger than that is re-read from disk and re-parsed on every fetch.
- **Avoid loading `sql.js` unless a SQLite database is actually used.** `sql.js` is bundled inline and is a large part of `main.js`; lazy loading would improve plugin startup, at the cost of a second distributable file.
- **Manifest ETag is implemented.** `HttpClient` can send request headers, and the manifest loader sends `If-None-Match` and reuses the cached copy on HTTP 304.
- **Bundle Quran Project’s 114 Surah files into one dataset** (Task 3) to reduce metadata and request overhead.
- **Add byte-level progress for single large assets.** The current progress model counts parts, so a one-asset dataset jumps from 0% to 100%; `requestUrl` does not expose download progress, so this may require splitting large datasets into multiple assets or parts.

### Known limits and future problems

- **Large assets are fully buffered.** `requestUrl` returns the whole response, `gunzip()` returns the whole decompressed array, and `parseOfflineBundle()` builds every part in memory. The Quranpedia Complete dump can exceed 1 GB compressed. Peak memory is a real mobile risk; a streaming or chunked download path would be needed for very large datasets.
- **No resumable downloads.** A failed multi-hundred-megabyte download restarts from zero.
- **Read-time checksums are skipped when `crypto.subtle` is unavailable.** Installation now refuses to continue when a manifest checksum is present but cannot be verified. Lazy re-verification of already installed parts is best-effort on such platforms.
- **`DecompressionStream` covers both gzip and ZIP deflate.** A gzip-only fallback would still leave ZIP extraction broken on older mobile WebViews. Any fallback must implement raw DEFLATE as well.
- **Bundle assets currently carry text JSON only.** `parseOfflineBundle()` returns values that the store writes with `writeTextPart()`. SQLite and ZIP datasets need either a binary encoding (for example base64) or separate raw assets before they can live in one manifest release asset.
- **Installed metadata is self-describing for updates.** It records per-part hashes plus dataset version, dataset hash, update time, and removal state, so the manager can distinguish “up to date” from “differs from installed”.
- **The catalog exposes update and removal state.** Tombstones are shown for installed copies and hidden for new installs.
- **Downloaded Quranpedia Tafsir datasets are not consumed by a Tafsir provider.** Users can install them, but the Tafsir selector still uses spa5k. This is wasted storage and a confusing UI until a Tafsir provider is wired to them.
- **Hadith Unlocked still has transient 503/429 failures.** Those books may fail to install until upstream recovers; there is no automatic provider fallback.
- **Collision handling can produce a misleading extension.** `uniqueFileName()` only strips a `.json` suffix; a colliding `foo.sqlite` becomes `foo.sqlite-2.json`. The manifest's `binary` flag keeps reads correct, but the name is misleading and may confuse manual inspection.
- **Long database IDs become long encoded directory names.** `safeDatabaseName()` uses `encodeURIComponent`, and some provider IDs are already long. Windows path-length limits and OneDrive synchronization can become a problem for deeply nested vaults.
- **A single mutable `data` release needs publish discipline.** Two concurrent workflow runs can overwrite each other. The publishing workflow should use a concurrency group and upload the manifest last.
- **Existing backup releases remain public.** Old `database-backup-*` assets stay available for historical reference and legacy publishers, but they are not an install or discovery path in the plugin runtime.

