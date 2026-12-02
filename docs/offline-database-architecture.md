# Offline database architecture

This document describes the offline database system as it exists in 1.5.0, before the manifest-driven distribution change. It is the reference for adapting the existing system rather than adding a second one.

## 1. Discovery

The catalog is assembled in `src/main.ts`:

- `QuranHadithFetcherPlugin.listOfflineDatabases()` (around line 329) builds the list once per plugin session and caches the resulting promise in `offlineDatabaseDefinitionsCache`.
- It first calls `fetchDatabaseBackupCatalog()` from `src/core/database-backup.ts`.
  - `resolveLatestDatabaseBackup()` calls the GitHub REST API `releases?per_page=100` and picks the newest `database-backup-YYYY-MM-DD` tag.
  - `loadDatabaseBackupIndex()` downloads `index.json` from that release.
  - `parseDatabaseBackupIndex()` validates the index and separates `databases`, provider `fallbacks`, and `unavailable` (404) entries.
  - `databaseBackupDefinitions()` turns each index entry into a single `bundle: true` asset part.
- Providers not represented in the backup index are asked for their own `listOfflineDatabases()` definitions.
- If the backup API fails, every provider's `listOfflineDatabases()` is used as the fallback catalog.
- `prepareOfflineDefinitions()` in `src/core/offline-catalog.ts` normalizes labels, infers languages, removes exact duplicate files, and disambiguates duplicate labels.

Relevant provider implementations:

- `src/providers/quran-api/provider.ts`
- `src/providers/quran-project/provider.ts`
- `src/providers/quranpedia/offline.ts`
- `src/providers/quranenc/provider.ts`
- `src/providers/hadith-api/provider.ts`
- `src/providers/hadith-json/provider.ts`
- `src/providers/hadith-datasets/provider.ts`
- `src/providers/hadith-unlocked/provider.ts`
- `src/providers/sunnahcom/provider.ts` and `release.ts`
- `src/providers/tafsir-spa5k/provider.ts`

The manager UI is `OfflineDatabaseModal` in `src/obsidian/modals.ts`. It receives definitions, installed records, provider summaries, and callbacks for install/remove. Its type/language filtering moved to the shared `src/core/offline-filter.ts` in 1.5.0.

## 2. Download

- `OfflineDatabaseModal.install()` creates an `AbortController`, a progress notice, and calls `onInstall(definition, signal, onProgress)`.
- `src/main.ts` `installOfflineDatabase()` calls `ObsidianOfflineDatabaseStore.install()`. If the definition came from a backup asset and that fails, it retries once with `providerOfflineDefinition()`.
- `src/obsidian/offline-store.ts` performs the downloads.
  - JSON text parts use `HttpClient.getText()`.
  - ZIP, SQLite/binary, and gzip parts use `HttpClient.getBytes()`.
  - `src/core/http.ts` `ObsidianHttpClient` wraps Obsidian `requestUrl`, normalizes headers, retries retryable HTTP statuses, honors `Retry-After`, and handles cancellation through the supplied `AbortSignal`.
- Progress is reported after each definition part as `{databaseId, completed, total, partLabel, url}`. The UI derives percent and shows the source domain through `src/core/offline-feedback.ts`.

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

`listInstalled()` excludes all of these suffixes. `cleanupRemovingDirectories()` removes `.removing-*` folders on the next store operation.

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

There is currently no dataset-level version, dataset-level hash, update timestamp, or tombstone in the installed metadata.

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

There is currently no startup recovery that promotes a backup when the primary folder is missing or invalid. Leftover `.installing-*` folders are ignored but not removed.

## 6. Lookup resolution

Providers decide between three sources in this order:

1. Installed offline data through `OfflineDatabaseStore.getJson()` / `getBinary()`.
2. The provider's runtime cache (`MemoryCacheStore` or a persistent JSON store).
3. The network.

Examples:

- `src/providers/quran-api/provider.ts` reads `quran-api:arabic` and `quran-api:<edition>` before cache/network.
- `src/providers/quran-project/provider.ts` reads the installed complete database first.
- `src/providers/quranenc/provider.ts` reads the installed SQLite translation and Hafs CSV first.
- `src/providers/quranpedia/provider.ts` reads installed mushaf/translation JSON first.
- `src/providers/tafsir-spa5k/provider.ts` reads the installed per-Surah part first.
- `src/providers/hadith-api/provider.ts`, `hadith-json`, `hadith-datasets`, `hadith-unlocked`, and `sunnahcom` read installed edition/book data first.

`src/core/offline-cache.ts` `OfflineDatabaseMemoryCache` caches parsed manifests and parts in memory, keyed by a manifest revision (`installedAt:sizeBytes`). `src/main.ts` also caches the discovery catalog promise for the session.

## 7. Settings persistence

`src/settings/model.ts` stores only user preferences related to offline data:

- `offlineLanguageFilter` (default `all`)
- `promptHadithBookDownload` (default `true`)

`DEFAULT_SETTINGS.schemaVersion` is `18`. `migrateSettings()` validates and fills every field; it never touches the filesystem or network. Installed databases and their metadata are not stored in plugin settings. The provider cache uses `ObsidianPersistentJsonStore` in `src/obsidian/persistent-json-store.ts`, but offline database discovery and installation do not use it.

## 8. Gaps for manifest-driven distribution

The current system already has the right storage, download, verification, caching, and transactional replacement primitives. It needs these adaptations:

- Replace GitHub REST release discovery with one static `manifest.json` at the fixed `data` release tag.
- Add runtime manifest validation and update-state calculation.
- Add dataset-level version, hash, size, and update time to definitions and installed manifests.
- Support a gzipped JSON bundle asset (`encoding: 'gzip'` plus `bundle: true`).
- Add startup recovery for interrupted replacement.
- Add update/removed/differs states and the manifest-unavailable UI path.
- Add `scripts/build-manifest.mjs` and a manual publishing workflow.
- Keep the installed-first lookup order and all per-provider parsers unchanged.

## 9. Mobile considerations

- All storage continues to use `Vault.adapter` operations (`write`, `writeBinary`, `read`, `readBinary`, `exists`, `remove`, `rename`, `mkdir`, `list`); no Node `fs` or `path` is used at runtime.
- The existing install path already avoids assuming atomic renames: it uses a backup directory, retries, and restores on failure.
- `DecompressionStream` is currently required by `src/core/zip.ts` for gzip and ZIP deflate. The fallback for devices without it must be decided before implementation.
- A full replacement temporarily needs space for both the old and new copy. Very large datasets such as the Quranpedia Complete dump can fail on low-storage mobile devices; failure must leave the old copy intact.

## 10. Optimization candidates and future risks

### Good candidates

- **Replace GitHub REST discovery with the static manifest** (Task 2). Today `resolveLatestDatabaseBackup()` consumes the 60-request-per-hour unauthenticated GitHub API allowance, and the manager caches discovery for the whole session, so new or updated datasets are not visible until Obsidian restarts.
- **Add a bounded refresh for catalog metadata.** The session-level `offlineDatabaseDefinitionsCache` in `main.ts` and the provider translation caches have no expiry. A short in-memory TTL plus an explicit Refresh action in the manager would avoid stale lists without adding disk state.
- **Cache parsed installed data by revision more aggressively, or parse per Surah/book lazily.** `OfflineDatabaseMemoryCache` is capped at 32 MB and 12 parts. A part larger than that is re-read from disk and re-parsed on every fetch.
- **Avoid loading `sql.js` unless a SQLite database is actually used.** `sql.js` is bundled inline and is a large part of `main.js`; lazy loading would improve plugin startup, at the cost of a second distributable file.
- **Use the manifest ETag** (Task 3) once `HttpClient` can send request headers. `requestUrl` already exposes response headers.
- **Bundle Quran Project’s 114 Surah files into one dataset** (Task 3) to reduce metadata and request overhead.
- **Add byte-level progress for single large assets.** The current progress model counts parts, so a one-asset dataset jumps from 0% to 100%; `requestUrl` does not expose download progress, so this may require splitting large datasets into multiple assets or parts.

### Known limits and future problems

- **Large assets are fully buffered.** `requestUrl` returns the whole response, `gunzip()` returns the whole decompressed array, and `parseOfflineBundle()` builds every part in memory. The Quranpedia Complete dump can exceed 1 GB compressed. Peak memory is a real mobile risk; a streaming or chunked download path would be needed for very large datasets.
- **No resumable downloads.** A failed multi-hundred-megabyte download restarts from zero.
- **Checksums are skipped silently when `crypto.subtle` is unavailable.** `sha256()` and `sha256Bytes()` return `undefined`, and the install path only compares when a digest exists. On a platform without subtle crypto, integrity is not verified even though the manifest provides a hash.
- **`DecompressionStream` covers both gzip and ZIP deflate.** A gzip-only fallback would still leave ZIP extraction broken on older mobile WebViews. Any fallback must implement raw DEFLATE as well.
- **Bundle assets currently carry text JSON only.** `parseOfflineBundle()` returns values that the store writes with `writeTextPart()`. SQLite and ZIP datasets need either a binary encoding (for example base64) or separate raw assets before they can live in one manifest release asset.
- **Installed metadata is not self-describing enough for updates.** It records per-part hashes but not the dataset version, dataset hash, update time, or tombstone state. Task 2 adds those fields; until then the manager cannot distinguish “up to date” from “differs from installed”.
- **The catalog has no update/removal state.** A dataset that disappears upstream is simply absent, and a locally installed copy is never flagged.
- **Downloaded Quranpedia Tafsir datasets are not consumed by a Tafsir provider.** Users can install them, but the Tafsir selector still uses spa5k. This is wasted storage and a confusing UI until a Tafsir provider is wired to them.
- **Hadith Unlocked still has transient 503/429 failures.** Those books are provider fallbacks in the backup index and may fail to install until upstream recovers.
- **Collision handling can produce a misleading extension.** `uniqueFileName()` only strips a `.json` suffix; a colliding `foo.sqlite` becomes `foo.sqlite-2.json`. The manifest's `binary` flag keeps reads correct, but the name is misleading and may confuse manual inspection.
- **Long database IDs become long encoded directory names.** `safeDatabaseName()` uses `encodeURIComponent`, and some provider IDs are already long. Windows path-length limits and OneDrive synchronization can become a problem for deeply nested vaults.
- **A single mutable `data` release needs publish discipline.** Two concurrent workflow runs can overwrite each other. The publishing workflow should use a concurrency group and upload the manifest last.
- **Existing backup releases remain public.** After the manifest migration, old `database-backup-*` assets should stay available for installs that predate version metadata, but they should not remain an active discovery path.

