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
