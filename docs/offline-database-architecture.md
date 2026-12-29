# Offline database architecture

This document describes the manifest-driven offline database system. The plugin discovers data from the rolling `data` release and, for datasets that would exceed its asset limit, companion manifests such as `data-tanzil`.

## 1. Discovery and catalog cache

Discovery is user-driven. Opening the manager never blocks on a network request:

- `QuranHadithFetcherPlugin.openOfflineDatabaseManager()` reads the saved catalog and installed database metadata, then opens `OfflineDatabaseModal` immediately.
- The catalog is saved in the plugin data folder as `offline-catalog.json`:
  `{ schemaVersion: 1, fetchedAt, pluginVersion, manifest }`.
- `parseCachedOfflineCatalog()` in `src/core/offline-catalog-cache.ts` validates the timestamp and reuses `parseDataManifest()`. A missing, unreadable, or invalid file is a cache miss.
- A saved catalog younger than 30 days (`OFFLINE_CATALOG_MAX_AGE_MS`) is used directly with no network request — unless it was saved by a different plugin version. When the plugin updates, a background refresh runs automatically at load and the manager marks a not-yet-refreshed plugin-version mismatch as stale. Legacy catalogs without `pluginVersion` refresh once. A successful refresh writes the current plugin version.
- A catalog older than 30 days is shown immediately while a background refresh runs. If that refresh fails, the saved catalog remains in use. Installed books are never affected by catalog staleness.
- The **Refresh Catalog** button in the manager forces a network request regardless of age. It shows step-by-step progress inside the modal and replaces the saved catalog only on success. A failed request keeps the previous catalog and shows a short notice.
- If no catalog exists at all (first run offline, cache cleared), `mergeOfflineCatalog()` derives minimal entries from the installed records so downloaded books remain visible and removable.

The network path is:

- `loadDataManifest()` in `src/core/data-manifest.ts` fetches `https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases/download/data/manifest.json` through `HttpClient` (`requestUrl`), then fetches the companion `https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases/download/data-tanzil/manifest.json` and merges its unique datasets. It never calls the GitHub REST API. A missing or failed companion manifest keeps the main catalog usable; the primary `data` manifest wins if a key collides.
- `loadDataManifest()` accepts `{ force, onProgress }`. `force` bypasses the short in-memory cache for a manual refresh and reports failures instead of silently reusing the in-memory copy. Non-forced loads still fall back to the in-memory/ETag copy when offline. Each release manifest has its own ETag.
- `parseDataManifest()` validates the schema version, update time, safe dataset IDs, safe `.json.gz` file names, safe release tags, integer versions, hex SHA-256 values, sizes, and removal flags. Dataset entries carry an internal `release` tag (`data` or `data-tanzil`) that survives the cached catalog so asset URLs resolve to the correct release.
- `dataManifestDefinitions()` converts entries into the existing `OfflineDatabaseDefinition` shape. Each definition has one gzipped bundle part:
  `{ encoding: 'gzip', bundle: true, sha256 }`.
- `prepareOfflineDefinitions()` in `src/core/offline-catalog.ts` normalizes labels, infers languages, removes exact duplicate files, and disambiguates duplicate labels.

Manifest keys use the existing database ID with `:` replaced by `__` (for example `hadith-api__bukhari__eng`), which is lossless because existing IDs never contain `__`. Optional display metadata (`providerId`, `kind`, `label`, `description`, categories, languages) keeps the catalog readable; the publisher fills defaults when it is absent.

The manager UI is `OfflineDatabaseModal` in `src/obsidian/modals.ts`. It receives catalog definitions, installed records, provider summaries, callbacks for refresh/install/remove, and the saved catalog's age. Its type/language filtering is shared in `src/core/offline-filter.ts`.

The manager places the four type filters directly below the catalog section, followed by the **Show only downloaded** toggle and language chooser, with search below. Rows keep only the label and provider/type line visible; description, version, size, and update state live in a hover/focus tooltip with an `(i)` affordance. Results sort Quran → Quran translation → Hadith → Tafsir, and long lists paginate with a **Load more** button.

## 2. Download

- `OfflineDatabaseModal.install()` creates an `AbortController`, a progress notice, and calls `onInstall(definition, signal, onProgress)`.
- `src/main.ts` `installOfflineDatabase()` first calls `isPublishedOfflineDataset()` and rejects definitions or URLs outside the published data release tags (`data` and `data-tanzil`). It then calls `ObsidianOfflineDatabaseStore.install()`. There is no provider-URL fallback and no provider-definition fallback.
- `src/obsidian/offline-store.ts` performs the downloads.
  - JSON text parts use `HttpClient.getText()`.
  - Gzipped bundle parts use `HttpClient.getBytes()`.
  - `src/core/http.ts` `ObsidianHttpClient` wraps Obsidian `requestUrl`, normalizes headers, retries retryable HTTP statuses, honors `Retry-After`, and handles cancellation through the supplied `AbortSignal`.
- Progress is reported after each definition part as `{databaseId, completed, total, partLabel, url}`. The UI derives percent and shows the source domain through `src/core/offline-feedback.ts`.

### Smart Download

`smartDownloadDatabases` (default `true`) prevents book-oriented providers from downloading a whole book over the network for one Hadith when a published dataset exists:

- `SunnahComProvider.loadBook()` calls the Smart Download handler after the installed check and before the memory cache. A successful install is served locally and the older current-book/all-books prompt is skipped.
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
  }>;
}
```

`readManifest()` validates the shape and checksum format. `listInstalled()` projects manifests into `InstalledOfflineDatabase` (`src/domain/offline.ts`), which the UI uses. Part checksums are verified on every disk read; only a cached parsed part avoids re-reading and re-verifying the file.

Installed manifests can also carry `datasetVersion`, `datasetSha256`, and `datasetUpdatedAt`. These are projected into `InstalledOfflineDatabase.version`, `.sha256`, and `.updatedAt` so the manager can compute update state. Legacy installs simply omit them and are shown as “version unknown”.

## 5. Installation and replacement

`ObsidianOfflineDatabaseStore.install()`:

1. Deduplicates concurrent installs per database ID through `installLocks`.
2. Validates that every part uses HTTP(S), has a unique part ID, and has a unique safe file name.
3. Creates a fresh `.installing-*` directory.
4. Downloads every part into the temporary directory and validates JSON, gzip payloads, and optional SHA-256 values.
5. Writes a complete `manifest.json` inside the temporary directory.
6. If a previous copy exists, renames it to `.backup-*` using `renameWithRetry()` (retries transient Windows/OneDrive locks).
7. Renames the temporary directory to the final directory.
8. On a failed final rename, restores the backup when the primary is missing.
9. Deletes the backup, or moves it to `.removing-*` if deletion is blocked.
10. Invalidates manifest, part, installed-list, and installed-ID caches.

On failures during download or writing, the temporary directory is removed best-effort and the installed primary copy is untouched. If the final rename fails, the backup is kept and immediately restored when the primary is missing; if that immediate restore also fails, `listInstalled()` ignores the leftover backup and recovery restores it on the next start.

`recoverInterruptedInstalls()` runs once at startup and before the first installed listing. It promotes a complete `.installing-*` copy when no primary exists, restores a complete `.backup-*` copy when the primary is missing or invalid, keeps a valid primary and removes stale backups. If no valid copy exists, the unreadable primary is removed so the catalog cannot get stuck on a corrupt manifest. Stale `.removing-*` folders are cleaned in the background after the first listing, so a large folder on OneDrive/Windows never delays opening the manager.

## 6. Lookup resolution

Providers decide between three sources in this order:

1. Installed offline data through `OfflineDatabaseStore.getJson()`.
2. The provider's bounded in-memory runtime result cache (`MemoryCacheStore` or the shared `ProviderFairCacheStore`).
3. The network.

Examples:

- `src/providers/quran-api/provider.ts` reads `quran-api:arabic` and `quran-api:<edition>` before cache/network.
- `src/providers/quran-project/provider.ts` reads the installed complete database first.
- `src/providers/quranenc/provider.ts` reads the installed JSON translation mirror and JSON Arabic mirror.
- `src/providers/tanzil/provider.ts` reads the selected installed `tanzil:quran-<selected style>` Arabic text and the selected installed `tanzil:<translationId>` translation, fetching missing files from tanzil.net without substituting another installed Tanzil Arabic text. The Provider settings choose the Arabic text; Uthmani is the default and recommended.
- `src/providers/quranpedia/provider.ts` reads the installed mushaf and the selected translation-book JSON independently. A complete installed translation is used even when the Arabic database is absent; when the translation is missing, the online translation completes the result and installed Arabic text is preserved. Installed translations are also merged into the translation catalog when the online catalog is unavailable.
- `src/providers/tafsir-spa5k/provider.ts` reads the installed per-Surah part first.
- `src/providers/hadith-api/provider.ts`, `hadith-unlocked`, `all-hadith-books`, and `sunnahcom` read installed edition/book data first.

`src/core/offline-cache.ts` `OfflineDatabaseMemoryCache` caches parsed manifests and parts in memory, keyed by a manifest revision (`installedAt:sizeBytes`). Part cost is `JSON bytes × 2` (estimated heap); desktop keeps 64 MB / 12 parts and mobile 24 MB / 6 parts. A part above the budget is served but not retained. Parts idle beyond the configured TTL and above a small size threshold are dropped lazily on access and by the 15-second sweep; providers can also release one part explicitly after building their own index. The published catalog is cached separately in `offline-catalog.json` for 30 days; `src/main.ts` never blocks on it when opening the manager.

Range caps protect upstream web resources only. Providers call `assertRangeSize()` only when the requested data is not already installed; `isOfflineDatabaseInstalled()` in `src/core/offline-access.ts` performs the cheap installed-ID check. Offline provider ranges above 200 and Quran/Tafsir ranges above 300 therefore remain usable, but the main fetch layer still applies a hard 500-per-request ceiling to every Hadith request so a preview cannot expand unboundedly.

When a Quran or Tafsir request would exceed the configured fetch limit because part of it is not installed, `src/core/offline-requirements.ts` maps the provider to the databases that request needs and `src/main.ts` names the missing ones from the saved catalog. The message points to **Settings → General → Offline databases** and distinguishes the Arabic Quran database, the selected translation, and the selected Tafsir. Providers without any published dataset say so instead of suggesting a download. Locality checks are unchanged: a provider whose installed data can cover the whole range still bypasses the limit.

## 7. Settings persistence

`src/settings/model.ts` stores only user preferences related to offline data:

- `offlineLanguageFilter` (default `all`)
- `promptHadithBookDownload` (default `true`)
- `idleUnloadMinutes` (default `5`; `0` disables idle unloading)
- `tanzilQuranText` (default `quran-uthmani`; invalid saved values migrate to Uthmani)

`DEFAULT_SETTINGS.schemaVersion` is `20`. `migrateSettings()` validates and fills every field; it never touches the filesystem or network. Installed databases and their metadata are not stored in plugin settings. The catalog is stored next to the plugin in `offline-catalog.json`. Offline database installation does not use the provider result cache.

## 8. Manifest implementation summary

The runtime now uses the existing storage, download, verification, caching, and transactional replacement primitives with these adaptations:

- Static `manifest.json` at the fixed `data` release tag plus the optional `data-tanzil` companion manifest; no REST discovery.
- `publish-data.mjs --tag data-tanzil` publishes the Tanzil Quran and translation datasets to the companion release; `scripts/build-tanzil-data.mjs` converts raw Tanzil `surah|ayah|text` files into plugin bundles (validated against canonical per-Surah ayah counts, with validated download caching and atomic output replacement).
- `scripts/fetch-all-hadith-books.mjs` stages the 17 All Hadith Books books (including the Sahih Muslim canonical crosswalk) for `scripts/publish-data.mjs`.
- `scripts/build-sunnahcom-data.mjs` converts a staged Sunnah.com snapshot into the 17 `sunnahcom__<collection>.json.gz` bundles and metadata published through the data manifest.
- Runtime manifest validation and update-state calculation in `src/core/data-manifest.ts`.
- Dataset-level version, hash, size, and update time stored in definitions and installed manifests.
- Gzipped JSON bundle assets installed through `encoding: 'gzip'` plus `bundle: true`.
- Startup recovery for interrupted replacement.
- Update, differs, removed, and legacy-unknown states. The manager opens without the manifest when needed and falls back to installed-only entries.
- Catalog persistence, 30-day reuse, stale-while-refresh, and the manual Refresh Catalog action in `src/core/offline-catalog-cache.ts`, `src/obsidian/offline-catalog-store.ts`, and `OfflineDatabaseModal`.
- `isPublishedOfflineDataset()` rejects definitions or URLs outside the data release before installation; missing-book prompts use the manifest-only lookup.
- `scripts/build-manifest.mjs`, `scripts/publish-data.mjs`, and the manual **Publish offline data** workflow.
- Installed-first lookup order and all per-provider parsers are unchanged.

## 9. Mobile considerations

- All storage continues to use `Vault.adapter` operations (`write`, `read`, `exists`, `remove`, `rename`, `mkdir`, `list`); no Node `fs` or `path` is used at runtime.
- The existing install path already avoids assuming atomic renames: it uses a backup directory, retries, and restores on failure.
- `DecompressionStream` is used when available; `src/core/zip.ts` falls back to the bundled MIT-licensed `fflate` gzip implementation on older WebViews.
- A full replacement temporarily needs space for both the old and new copy. Very large datasets such as the Quranpedia Complete dump can fail on low-storage mobile devices; failure must leave the old copy intact.

## 10. Optimization candidates and future risks

### Good candidates

- **Manifest discovery is implemented.** The plugin reads the static `data` manifest instead of the GitHub REST API and keeps the long-lived copy on disk.
- **Catalog refresh is user-driven.** The manager opens from disk, reuses a catalog for 30 days, refreshes stale copies in the background, and exposes a manual **Refresh Catalog** action with step-by-step progress. Provider translation catalogs still use their shorter in-memory TTLs.
- **Cache parsed installed data by revision more aggressively, or parse per Surah/book lazily.** `OfflineDatabaseMemoryCache` is capped at 64 MB / 12 parts on desktop and 24 MB / 6 parts on mobile. A part larger than the configured budget is re-read from disk and re-parsed on every fetch.
- **Keep the installed JSON bundle path lean.** Bundles are decoded once during install and reused from the vault.
- **Manifest ETag is implemented.** `HttpClient` can send request headers, and the manifest loader sends `If-None-Match` and reuses the cached copy on HTTP 304.
- **Bundle Quran Project’s 114 Surah files into one dataset** (Task 3) to reduce metadata and request overhead.
- **Add byte-level progress for single large assets.** The current progress model counts parts, so a one-asset dataset jumps from 0% to 100%; `requestUrl` does not expose download progress, so this may require splitting large datasets into multiple assets or parts.

### Known limits and future problems

- **Large assets are fully buffered.** `requestUrl` returns the whole response, `gunzip()` returns the whole decompressed array, and `parseOfflineBundle()` builds every part in memory. The Quranpedia Complete dump can exceed 1 GB compressed. Peak memory is a real mobile risk; a streaming or chunked download path would be needed for very large datasets.
- **No resumable downloads.** A failed multi-hundred-megabyte download restarts from zero.
- **Read-time checksums are skipped when `crypto.subtle` is unavailable.** Installation now refuses to continue when a manifest checksum is present but cannot be verified. Lazy re-verification of already installed parts is best-effort on such platforms.
- **Installed metadata is self-describing for updates.** It records per-part hashes plus dataset version, dataset hash, update time, and removal state, so the manager can distinguish "up to date" from "differs from installed".
- **The catalog exposes update and removal state.** Tombstones are shown for installed copies and hidden for new installs.
- **Downloaded Quranpedia Tafsir datasets are not consumed by a Tafsir provider.** Users can install them, but the Tafsir selector still uses spa5k. This is wasted storage and a confusing UI until a Tafsir provider is wired to them.
- **Hadith Unlocked still has transient 503/429 failures.** Those books may fail to install until upstream recovers; there is no automatic provider fallback.
- **Long database IDs become long encoded directory names.** `safeDatabaseName()` uses `encodeURIComponent`, and some provider IDs are already long. Windows path-length limits and OneDrive synchronization can become a problem for deeply nested vaults.
- **A single mutable `data` release needs publish discipline.** The publishing workflow serializes runs with a concurrency group (`cancel-in-progress: false`), and `publish-data.mjs` uploads dataset assets before replacing `manifest.json` last so clients never see a manifest before its assets exist.

