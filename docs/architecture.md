# Architecture

This document describes how the Quran & Hadith Fetcher plugin is structured, how a fetch moves from the Obsidian UI to a provider and back, and where to add or change behavior.

## Goals

- Keep provider APIs isolated from formatting, settings, and Obsidian UI code.
- Produce one consistent domain model for Quran, Hadith, and Tafsir results.
- Support online providers and installed offline databases with the same fetch pipeline.
- Keep network, caching, cancellation, and failure behavior centralized.
- Remain mobile-compatible and safe for Obsidian's plugin environment.

## High-level flow

```text
Obsidian command / All-in-one view / Settings
                  |
                  v
            src/main.ts
      orchestration, commands, settings
          /       |        \
         v        v         v
   parsing     providers    Obsidian UI
 validation    registry     modals / views
                  |
        +---------+----------+
        |                    |
        v                    v
    HttpClient          OfflineDatabaseStore
  requestUrl, retry      manifests + JSON parts
  abort, throttling      transactional installs
        |
        v
 provider-specific parsers
        |
        v
 domain models (QuranResult, HadithResult, TafsirResult)
        |
        v
 normalization -> formatting -> preview / editor insertion
```

## Runtime composition

`src/main.ts` is the composition root and orchestration layer.

On load it:

1. Migrates persisted settings with `migrateSettings()`.
2. Creates the HTTP client, offline database store, and shared runtime result cache.
3. Registers Quran, Hadith, and Tafsir providers in `ProviderRegistry`.
4. Registers the All-in-one workspace view.
5. Tracks the last active Markdown editor for tab-based insertion.
6. Registers commands and the settings tab.

The plugin deliberately avoids auto-discovery. Every supported provider is registered explicitly so the available source set is auditable.

## Layers

### Domain

`src/domain/` contains provider-independent contracts and models.

- `models.ts`: Quran, Hadith, Tafsir, translation, collection, grading, output-option, and source-metadata shapes.
- `provider.ts`: `QuranProvider`, `HadithProvider`, `TafsirProvider`, `FetchContext`, and `ProviderHealth`.
- `offline.ts`: offline database definitions, installed-database metadata, progress, the offline store interface, and `OfflineDatabaseRequiredError`.

Providers must return these models. Formatting and UI code must not depend on provider response shapes.

### Core services

`src/core/` contains provider-neutral services.

| Module | Responsibility |
|---|---|
| `http.ts` | Obsidian `requestUrl` adapter, retries/backoff, `Retry-After`, cancellation, provider throttling, JSON parsing, and bounded 403 response bodies for provider-specific fallbacks |
| `timeout.ts` | `withAbort`/`withTimeout` promise helpers used by the HTTP layer |
| `operation.ts` | Cancels the previous user operation when a new one starts; prevents stale results from updating the editor |
| `cache.ts` | Shared provider-fair LRU cache, single-flight network de-duplication, and cache-key generation |
| `idle.ts` | Shared idle-unload policy: TTL reading, size threshold, and book-size estimate |
| `fetch.ts` | Range compaction, bounded-concurrency workers, whole-surah fetch heuristic |
| `zip.ts` | Gzip decompression through `DecompressionStream` with the bundled `fflate` fallback |
| `formatting.ts` | Converts domain results into Obsidian Markdown callouts and blocks |
| `copy.ts` | Plain-text clean-copy conversion (strips callouts, quote markers, links, and Markdown syntax) and copy-behavior option validation |
| `normalization.ts` | Salutations, transliteration, RA wording, configurable replacement rules, and plain-ASCII fast paths |
| `hadith-references.ts` | Expands ranges, probes Sahih Muslim lettered narrations, normalizes missing-reference errors |
| `hadith-errors.ts` | Missing, failed, and in-progress Hadith callout formatting |
| `selection-errors.ts` | Error callouts for selected references that fail validation or fetching |
| `arabic.ts` | Arabic-Indic/Persian digit normalization and Arabic letter folding for references and search |
| `reference-navigation.ts` | Preview Previous/Next steps and Go-to labels for Quran/Hadith ranges |
| `preview-scroll.ts` | Normalized scroll-position helpers used when toggling raw and rendered preview views |
| `preview-links.ts` | Extracts copyable Markdown, autolink, and bare-URL links from preview text |
| `access-keys.ts` | Alt/Option access-key chord parsing and label-letter selection |
| `data-manifest.ts` | Rolling `data` release manifest validation, definitions, asset URLs, caching, and update-state calculation |
| `offline-bundle.ts` | Validation for bundled one-file database parts before the store splits them |
| `offline-catalog.ts` | Offline label normalization, ISO language inference, duplicate removal, and edition disambiguation |
| `offline-catalog-cache.ts` | Cached catalog parsing/serialization, freshness checks, and installed-only merge helpers |
| `offline-filter.ts` | Shared type/language/downloaded filters for every offline edition type; memoizes per-definition categories and language codes |
| `offline-search.ts` | Fuzzy, order-independent offline catalog search and `provider (Kind)` labels; caches normalized text and compiled queries |
| `offline-feedback.ts` | Download/install/remove notice text and source-domain helpers |
| `offline-cache.ts` | Installed manifest and parsed-part cache with estimated-heap accounting, platform budgets, idle sweep, and per-part invalidation |
| `offline-access.ts` | Installed-database availability check used by providers |
| `offline-requirements.ts` | Required offline databases and fetch-limit guidance messages |
| `smart-download.ts` | Smart Download decision and published-dataset lookup |
| `list-navigation.ts` | Ctrl/Alt+J/K detection for suggestion-list navigation |
| `health.ts` | Consolidated provider-health reporting with HTTP/error codes |
| `catalog.ts` | Canonical Hadith collection names, IDs, aliases, and display order; cached Hadith exact/regex matchers with priority tiers and Arabic ramz |
| `reference-matcher.ts` | Bundled/editable Surah and Hadith alias configuration, regex compilation, combined-regex fast rejection, conflict checks, and canonical-name indexes |
| `reference-normalization.ts` | Case-, punctuation-, Arabic-diacritic-, and article-insensitive alias keys with an ASCII fast path |
| `surah-matcher.ts` | Cached Surah exact/regex matcher built from the alias configuration |
| `quick-lens.ts` | Quick Lens modifier/action/style rules, cached line spans and tooltips, and highlight appearance helpers |
| `url.ts` | Quran and Hadith source-link templates and destination overrides |
| `quran.ts`, `languages.ts`, `names.ts`, `tafsir.ts`, `commands.ts` | Shared metadata, labels, and command definitions; language code and display-name lookups are cached |
| `errors.ts` | `AppError` with user-facing messages and error kinds |
| `html-entities.ts` | Single-pass provider HTML entity decoding |
| `debug.ts` | Debug callout formatting and diagnostic logging |

### Parsing and validation

`src/parsing/` handles user input without performing I/O.

- `references.ts` parses `surah:ayah`, Ayah ranges, Hadith numbers, letter suffixes, collection aliases, comma-separated references, and extended Sunnah.com-style numbers.
- `selection-references.ts` scans selected text (or the current line) for mixed Qur'an/Hadith references, including Arabic numerals, Arabic book names/ramz, root-spelled book names, and `H`/`ح` book indexes; it reuses cached per-config/provider detection engines and scan results, and also plans replacement-vs-insert-below edits for direct insertion.
- `src/data/reference-matcher.json` is the bundled default alias table for all 114 Surahs and 49 Hadith collections; edits replace the in-memory configuration, which invalidates matcher caches naturally.
- `validation.ts` checks Quran bounds, Hadith collection membership, reference syntax, alphabetic-range limits, and configured fetch limits.

Parsing and validation are separate so modals can validate input and providers remain focused on retrieval.

## Provider architecture

`src/providers/registry.ts` stores providers by kind and ID. `src/main.ts` registers:

### Quran

- Tanzil (default; listed first)
- Al Quran Cloud
- Quran Unlocked
- Quran API
- Quran Project API
- UmmahAPI
- Quranpedia
- QuranEnc

Tanzil serves the six Arabic Quran text types from tanzil.net (Uthmani is the
default and recommended) and the translations listed on tanzil.net/trans,
with Hilali & Khan (`en.hilali`) first among the English translations.
Installed `tanzil:quran-<selected style>` datasets supply the selected Arabic
text, and installed `tanzil:<translationId>` datasets supply translations.
Another installed Tanzil Arabic text is never substituted when the selected
one is missing; missing files are downloaded from tanzil.net. Tanzil datasets
are published in the companion `data-tanzil` release and merged into the
offline catalog by `loadDataManifest()`.

### Hadith

- hadith-api
- Hadith Unlocked
- Sunnah.com (1st Dec 2026 snapshot)
- Hadith API (pages.dev)
- Sunan.io (AI Translated)
- All Hadith Books

The old HadithJSON and Hadith Datasets (Hugging Face) providers were removed. Saved settings for their legacy IDs still migrate to hadith-api, and their old catalog entries are filtered from new offline downloads while previously installed copies remain removable.

Sunan.io queries `${baseUrl}/api/query` with `number_search` (printed or Harf numbering), `hadith`, and `content_translations` requests. It exposes 33 collections with AI-generated English and French translations; Arabic text is split into sanad and matn from the entry's source XML when available. Muwatta Malik uses Harf numbering because its printed numbers are not searchable. Fetched results use the shared bounded in-memory result cache only.

All Hadith Books reads 17 collections from the static GitHub Pages API using 50-item page endpoints and a bounded page cache. Regular references use sequential in-book numbering; canonical Sahih Muslim lettered references are mapped through a cached hadith-api crosswalk before locating the page entry. Published `all-hadith-books__<collection>` datasets install a complete book and are read before the network; the Sahih Muslim bundle includes its canonical crosswalk. `scripts/fetch-all-hadith-books.mjs` stages those datasets for publishing.

Hadith Unlocked's online lookups use its MCP JSON-RPC `lookup_hadith_detail` tool through `HttpClient.postJson()`; the site's legacy `collection:number?json` route now returns the reader HTML page. Installed Hadith Unlocked books still use the local `book-v44` parser.

hadith-api normally reads per-Hadith editions from jsDelivr. A 403 whose body reports the 150 MB package-size limit is distinguishable from a real authorization failure, so the same `edition/number` path is retried through `github.com/.../raw/1/` and `raw.githubusercontent.com`. Other 401/403/429 responses keep the original fail-fast behavior.

Quran Unlocked's legacy `?json` route has the same failure mode: it returns the reader HTML page. `QuranUnlockedProvider` uses the supported MCP `lookup_quran_ayah` and `lookup_quran_translation` tools instead. Arabic and default English come from one call, a non-default translation adds one call, and nearby ayahs are fetched concurrently and cached per ayah.

### Tafsir

- spa5k Tafsir
- UmmahAPI Tafsir

### Provider contract

Each provider exposes:

```ts
metadata: ProviderMetadata;
capabilities: ProviderCapabilities;
listTranslations(ctx);
healthCheck(ctx);
```

Quran providers additionally implement `fetchQuran`; Hadith providers implement `fetchHadith` and `fetchHadithRange`; Tafsir providers implement `listTafsirs` and `fetchTafsir`.

Provider capabilities drive UI behavior: Arabic/English availability, grading, range retrieval, direct source URLs, Quran footnotes, and collection listing. The Hadith Arabic toggle is hidden when the selected provider has no Arabic text. Translation toggles are labeled from the configured language (`French Text`, `Arabic Text`, …) rather than a fixed English label.

Provider implementations own:

- API endpoint selection.
- Response parsing and text cleanup.
- In-memory book caches and single-flight guards; whole-book providers also keep a per-book lookup index.
- Collection/translation metadata.
- Offline database definitions.
- Health-check endpoint choice.

Shared helpers keep common adapter behavior out of individual providers. `src/providers/shared.ts` holds object/string guards, health and result/source builders, cache checks, MCP envelope parsing, grade parsing, and Hadith range helpers. `src/providers/books.ts` holds the bounded whole-book cache with idle unloading.

`main.ts` creates one `ProviderFairCacheStore` for every provider that caches results: 512 entries total with a 64-entry per-provider share. Single-flight guards stay per provider. Whole-book providers keep at most two books plus their indexes and accept an optional idle policy; `main.ts` runs a 15-second sweep that drops books unused past the setting and releases the matching parsed store part. `cacheEnabled=false` bypasses retention and clears the store’s parsed parts immediately.

Providers do not format Markdown, mutate settings, or access the editor.

### Offline-first providers

Several Hadith providers can read a complete book from `OfflineDatabaseStore` before consulting memory or the network.

- Hadith Unlocked, hadith-api, and All Hadith Books use the generic offline store.
- Sunnah.com (1st Dec 2026 snapshot) is always offline. Its first missing-book fetch first tries Smart Download; if no published dataset is installed, the provider raises `OfflineDatabaseRequiredError`, which the main orchestration turns into the older download prompt.
- Sunnah.com resolves the newest published `sunnahcom-*` GitHub release for health checks and snapshot metadata in missing-book prompts, with a pinned fallback tag. Installable books come from the published offline data manifest, not directly from the snapshot release.
- Sunnah.com discovers translation columns (`englishText`, `urduText`, …) from the installed books and exposes only the languages whose columns are actually present. English is always listed first and is the per-row fallback; Arabic remains the separate `arabic` field. Grading follows the same fallback chain: the selected language's grade, then English, then `arabicgrade1`, so a row with an empty translation grade still shows the Arabic grading.
- Hadith Unlocked omits the literal “No Grade” placeholder rather than returning it as a `HadithGrade`; narrations without a real grade show no grading line.
- Offline database IDs generally follow `<providerId>:<collectionId>`; hadith-api includes the translation suffix.

## Fetch pipelines

### Quran

1. User selects a Surah/Ayah or range and output options.
2. The selected text is parsed when possible; otherwise a modal collects a reference.
3. `fetchAndInsertQuran` clamps the range to the Surah and resolves the configured translation.
4. If installed Quran data or the selected provider's runtime cache covers the request, the configured Quran fetch limit is skipped. Otherwise a request above the limit fails with a message naming the missing Arabic database, selected translation, or selected Tafsir from `src/core/offline-requirements.ts`, and points to **Settings → General → Offline databases**.
5. The provider returns a `QuranResult`.
6. English text, Arabic text, and footnotes are normalized.
7. If requested, Tafsir is fetched through the selected Tafsir provider and attached.
8. The source URL is built from the selected Quran website/custom template.
9. `formatQuran` renders the Markdown.
10. The result is opened in the preview or inserted at the editor cursor.

### Hadith

1. User selects a collection and one or more references.
2. `parseHadithReferences` expands comma-separated values; `expandHadithReferences` then turns numeric ranges into one single-number reference per preview line.
3. The preview opens immediately with one `> [!info] Fetching {book} {number} From {full URL}…` callout per individual Hadith number, while navigation keeps the original requested references. The URL is the provider's exact resource, preferring the published dataset asset when Smart Download applies. While streamed results settle in the rendered view, only the changed section is re-rendered; raw-text edits, debug output, navigation, and view toggles fall back to a full render. Full renders are serialized and throttled to 150 ms so arrivals cannot stack or redraw the whole preview per result.
4. Sahih Muslim bare numbers probe lettered narrations (`204` → `204a`, `204b`, …) when the provider supports them.
5. `fetchHadithReferencesWithMisses` fetches each expanded number independently with bounded concurrency. The configured limit applies to the total expanded online request unless the selected collection is served offline.
6. Each placeholder is replaced in input order as its number settles. Results are normalized, default Sahih grades may be applied for Bukhari/Muslim, and destination links are resolved.
7. `formatHadith` or `formatHadithRange` renders the found narrations for that line; missing or failed numbers become their own `[!Error]` callout without closing the preview or disturbing other lines. Each error callout keeps its existing title and detail lines and adds `> Resource: {full URL}` immediately below the title.
8. The preview supports navigation, range resizing, Go-to updates, copy, and insertion. A newer navigation or fetch supersedes older results through a render generation guard, and navigation starts a fresh operation if the current one was cancelled.

### Selected references

`Quick Lens: Fetch and Preview the Selected References` and `Quick Lens: Directly Fetch and Insert Selected References` read the editor selection (or the current line when nothing is selected), scan each line with `parsing/selection-references.ts`, deduplicate references, validate them, and fetch Qur'an and Hadith entries with the saved last output options. Results keep the original reference order. The preview command combines every callout and disables navigation controls when both kinds are present; the direct command plans replace-line or insert-below edits for reference-only and text-containing lines respectively. Invalid or failed references produce error callouts and notifications without stopping other references. See `docs/selected-references.md` for user-facing syntax and insertion rules.

### All-in-one fetcher

The All-in-one modal and workspace view reuse the same orchestration methods as the standalone commands. The view holds local copies of the output options, persists its last tab/reference state through the host, and delegates actual fetching to `main.ts`. Both share the Quran/Hadith pane builders, including the **Translation language** and **Quran Translation** selectors and the **Hadith translation** selector backed by the saved translation settings. Long translation labels are trimmed with an ellipsis and constrained by the layout. The preview modal and the workspace view share the edge wheel/touch gesture controller and jump-to-edge behavior. This keeps provider, formatting, validation, and navigation behavior identical between the modal and workspace tab.

## Offline database architecture

Discovery is manifest-driven. `src/core/data-manifest.ts` fetches the static `manifest.json` from the rolling `data` release through `HttpClient` (`requestUrl`), validates it, caches it in memory for ten minutes, and converts entries into the existing `OfflineDatabaseDefinition` shape. The GitHub REST API is not used for discovery. `src/main.ts listOfflineDatabases()` applies the shared catalog preparation and returns the definitions; when no manifest is available, the manager lists installed databases from local metadata and disables install/update actions. `isPublishedOfflineDataset()` guards `installOfflineDatabase()` so any definition or URL outside the data release is rejected before the store is called. The missing-book prompts use the same manifest-only path.

Installed manifests now also record `datasetVersion`, `datasetSha256`, and `datasetUpdatedAt`. The manager uses them to show not installed, up to date, update available, differs from installed, removed upstream, or legacy version unknown. A lower published version is never treated as an update; a changed hash is shown as “Differs from installed”.

`ObsidianOfflineDatabaseStore` uses a staged transactional install:

1. Validate the definition and part URLs.
2. Download the gzipped dataset bundle into a temporary directory.
3. Verify the compressed SHA-256, decompress, parse the bundle, and validate every part. Compressed, decoded, and parsed copies are released per part before the next part is written.
4. Write a manifest with sizes, optional SHA-256 hashes, and dataset metadata.
5. Atomically rename the temporary directory into place, keeping the previous copy as a backup until success.
6. Retry Windows/OneDrive filesystem operations and clean stale temporary/backup directories later.

On startup and before the first listing, `recoverInterruptedInstalls()` promotes a complete temporary copy when needed, restores a complete backup when the primary is missing or invalid, keeps a valid primary, and removes stale leftovers.

Reads verify checksums on every disk read; a cached parsed part avoids re-reading the file. Corrupt or unreadable files raise an installation/repair error instead of silently returning invalid text.

Parsed parts are budgeted by estimated heap (`JSON bytes × 2`): 64 MB / 12 parts on desktop and 24 MB / 6 parts on mobile, with 1 MB / 512 KB idle thresholds. A part larger than the budget is returned for the current request but never retained. Idle parts are removed by a lazy check on access and by the 15-second sweep; `releaseCachedPart(databaseId, partId)` lets a provider drop one parsed part without removing the installed copy.

Installed databases are authoritative over runtime caches.

Provider databases are delivered as one gzipped JSON bundle from the rolling `data` release:

- `.json.gz` parts are verified, decompressed, and stored as JSON parts.
- The bundle's parts object is split into text JSON files; no non-JSON payloads are installed.
- Hadith API continues to install complete edition JSON files, not individual records.

The entry generator and providers therefore never reconstruct a database by fetching individual verses or Hadith records.

### Manifest publishing

`scripts/tools/data-manifest-builder.mjs` implements the versioning rules: new datasets start at version 1, unchanged hashes preserve version and per-dataset update time, changed hashes increment by one, removals stay as tombstones, and restorations preserve history. Its metadata allowlist validates known display fields and rejects fields such as `release`, `file`, and `removed`. `scripts/tools/publish-inputs.mjs` validates paths and dataset IDs, rejects symlink escapes, and rejects empty directory expansions. `scripts/build-manifest.mjs` builds a deterministic manifest locally; `scripts/publish-data.mjs` downloads the current manifest (distinguishing a new release from an existing release whose manifest is missing and requiring `--allow-new-manifest` for the latter), builds the next one, uploads only changed assets followed by the manifest last, and supports a dry run. The manual **Publish offline data** workflow calls the same script with a `data` or `data-tanzil` tag input.

Before display, `core/offline-catalog.ts` normalizes language labels to full names and infers ISO codes from declared values or the trailing label, dropping unknown values. `core/offline-filter.ts` is the single type/language filter used by the manager: language matching is exact after normalization, a specific language never falls back to all languages, and `core/offline-filter.ts` derives the dropdown's options from the editions that survive the selected type filters. The manager's Language dropdown stores one selection in `offlineLanguageFilter` (`all` by default); a definition is visible when the selection is `all` or one of its languages matches. When an online Hadith fetch fails because of provider availability (network, timeout, retryable HTTP statuses, 403/CDN refusals), `main.ts` shows the underlying error and offers to download that collection from the data manifest. If `isInternetUnavailable()` reports a network-level failure, it shows a connection notification and skips the download prompt. Invalid references, missing Hadith numbers, numbers the selected provider does not carry, malformed responses, and validation errors do not offer a download. The prompt stores its enabled state in `promptHadithBookDownload`.

## Caching

There are several deliberately separate cache layers:

1. **Offline databases** — user-installed complete datasets; durable and authoritative.
2. **Provider memory caches** — bounded, process-local, often per-book or per-page, e.g. Sunnah.com and All Hadith Books.
3. **Runtime result caches** — bounded in-memory caches keyed by normalized request dimensions.
4. **Single-flight guards** — prevent concurrent identical downloads.

Hadith collection catalogs are bundled in each provider and never fetched online. Text/JSON HTTP requests use a bounded 20-second default timeout; gzipped dataset downloads use a bounded 5-minute default timeout so large assets may take longer without hanging indefinitely.

Cache write failures are best-effort and must not turn a successful fetch into a failure. Cache reads treat corruption as a miss.

Bounded process-local caches also back the catalog, text, and detection helpers: `offline-search.ts` caches normalized haystacks and compiled query tokens, `offline-filter.ts` memoizes per-definition categories and language codes, `languages.ts` caches normalized codes and display names, and the Quick Lens/reference-detection path caches exact and regex matches, canonical name indexes, line scans, Quick Lens spans, and hover tooltips. These caches only speed repeated lookups and never change matching or display results.

## Cancellation and error handling

- Every command begins an `OperationManager` operation. Starting another cancels the previous operation.
- `AbortSignal` is passed through HTTP providers and offline downloads.
- `AppError` carries a user-facing message, kind (`network`, `http`, `timeout`, `parse`, `validation`, `cancelled`, `unknown`), and optional HTTP status.
- HTTP retries cover transient statuses and network failures with bounded exponential backoff.
- HTTP errors identify the failing online resource and include its URL, HTTP status, or retry/rate-limit context.
- Provider health checks run concurrently; one provider throwing does not abort the others. Failures are reported together with the provider name/ID and HTTP or error code.

## UI architecture

`src/obsidian/` contains all Obsidian-specific presentation and storage adapters.

- `modals.ts` — input, provider selection, options, preview, offline download prompt, and health-related dialogs.
- `all-in-one-view.ts` — workspace-tab fetcher with controls and live preview side by side.
- `all-in-one-shared.ts` — shared Quran/Hadith pane builders, provider-reference state, and translation/Tafsir selector population for the modal and view.
- `preview-ui.ts` — shared preview section controls, rendered-view toggle, and navigation sync.
- `preview-gestures.ts` — shared edge wheel/touch gesture controller for the preview modal and All-in-one view, with jump-to-top/bottom routing.
- `preview-menu.ts` — shared right-click preview context menu for the preview modal and All-in-one view.
- `render-queue.ts` — serializes preview renders and coalesces/throttles them.
- `settings-tab.ts` — tabbed settings for Providers, Formatting, Text Conversions, Quick Lens, and General, with leading SVG icons on settings rows.
- `preview-ui.ts`, `preview-gestures.ts`, `preview-menu.ts`, and the preview modal in `modals.ts` — shared preview controls, context menu (callout copy, range/previous/next commands, output-option toggles), and optional wheel/touch edge scroll gestures.
- `quick-lens-extension.ts` — CodeMirror extension that highlights recognizable references, handles Quick Lens clicks/tooltips, and shows the loading cursor.
- `quick-lens-hover.ts` — floating hover-preview popover for highlighted references, with delayed open, loading cursor, cached preview fetch, and native-style positioning.
- `reference-alias-modals.ts` — Surah/Hadith alias tables and the alias editor; Hadith rows follow the Hadith index order and regex rows include test-word validation.
- `ui.ts` — shared settings/button/modal/progress helpers, `PluginModal`, and Ayah formatting controls.
- `offline-store.ts` — vault adapter implementation of the offline database store.
- `offline-catalog-store.ts` — vault-backed `offline-catalog.json` persistence.
- `access-keys.ts` — Alt/Option access-key controller for modals and the All-in-one view.
- `icons.ts` — shared Obsidian icon helpers and output-option icon map.

The preview is editable Markdown with a rendered mode. Both views show their own scrollbar, and toggling between raw and rendered views preserves the relative scroll position. In the rendered view, right-clicking a link copies that link and right-clicking elsewhere copies all links from the preview; the raw view intercepts only a right-click that lands on a link, leaving its normal text context menu elsewhere. Raw Markdown discovery handles inline links, autolinks, and bare URLs with `core/preview-links.ts`. Provider, translation, Surah, and Hadith collection suggestion lists accept the arrow keys plus Ctrl/Alt+J/K.

Command dispatch suppresses duplicate in-flight executions of the same command, and command-owned modals are tracked by flow key so a new Quran, Hadith, All-in-one, settings, or offline-manager modal closes the previous modal in that flow instead of stacking.

Previous/Next navigate by the visible range step; right-click shifts the range by one. New pages open at the top or bottom depending on direction, and shifting jumps to the newly included narration. **Go** jumps to the top. Right-click range buttons change by five. The persisted `copyBehavior` setting (`default`, `without-callout`, `clean-button`, or `right-click-clean`) controls whether Copy uses `core/copy.ts` clean conversion, whether the preview shows a separate **Copy (clean)** button, and whether right-click Copy strips markup without closing; the modal and All-in-one view share the same controls. The Go-to field is editable and tracks the currently displayed reference.

Plugin modals and the All-in-one view install Alt/Option access keys. Pressing Alt (Option on macOS, after a short hold to preserve native character input) underlines the first unused letter of each visible button, input, select, and toggle; pressing the letter focuses or activates that control. Activating a select opens its native drop-down. The controller in `src/obsidian/access-keys.ts` removes its decorations on key release, reserves Alt+J/K, and exposes shortcuts through `aria-keyshortcuts`.

The All-in-one view reuses the same controller with `suppressOtherKeybinds` and window-capture key handling. The single **Keyboard access keys** setting controls access keys everywhere, including the All-in-one view, and is checked on every key event. Hadith text options follow provider capabilities, so the Arabic toggle is omitted for English-only providers such as Hadith API (pages.dev). Both All-in-one implementations place the Tafsir provider, book, and language selectors below the Ayah input and hide them while the Tafsir toggle is off. On mobile, the workspace view stacks vertically with a larger fixed-height preview area and extra scroll space below the Insert/Copy actions so Obsidian's bottom bar does not cover them.

## Settings and migration

`src/settings/model.ts` defines persisted settings, defaults, output defaults, and `migrateSettings()`.

Migration is a pure transform: no network or filesystem access. Every persisted field needs a default, validation, and a migration path when its name or meaning changes. `schemaVersion` records the current schema. `copyBehavior` defaults to `default`; unknown saved values are dropped during migration. `previewScrollNavigation` defaults to off, with `previewScrollTop` on, `previewScrollBottom` off, and `previewScrollMaintainRange` off when enabled; all four accept only booleans.

Settings are written through a serialized queue in `main.ts` so rapid UI changes cannot race `saveData()`.

## Formatting and normalization

Provider results are normalized before formatting:

1. Provider returns domain data.
2. Text conversions and salutation/transliteration rules are applied.
3. Default grading and link destination rules are applied.
4. `formatQuran`, `formatHadith`, or `formatHadithRange` builds Markdown.
5. The preview target displays or inserts the Markdown.

Formatting owns callout structure, quote prefixes, Ayah numbering, range modes, footnotes, Tafsir callouts, grading lines, and link labels. Providers must never return preformatted Markdown. Consecutive Tafsir Ayahs with identical explanation text are grouped into one range callout; distinct explanations keep their own headings. The side-by-side range modes use labeled columns (`Translation | Arabic`, `Translation | Arabic | #`, or `# | Translation | Arabic`), omit trailing colons from ayah numbers, escape literal pipes, turn internal line breaks into `<br>`, keep each Ayah on one row, and remove the translation or Arabic column when that output is disabled.

Normalization uses a quick plain-ASCII path and combined English salutation patterns so ordinary passages avoid unnecessary regex and Unicode work; accepted inputs and outputs are unchanged.

Debug mode starts the formatted result with a top-level `> [!Bug]` callout. Repeated preview fetches replace that block rather than leaving stale or nested copies. Quran and Tafsir providers report each ayah's source through the optional `FetchContext.reportSource` hook, so ranges can mix 🌐 online, 💾 offline, and ⚡ cache entries with accurate per-ayah labels. Hadith ranges insert the block only after the first item settles and then update it as each item resolves, so the preview opens without a fully populated callout. Per-item source lines use ✅/❌ success markers and 🌐/💾/⚡ online/offline/cache markers; the provider, resource, request, and offline-database details remain in the same callout. The global setting exposes a per-fetch **Debug text** option, and debug output appears only when both are enabled. The HTTP client keeps a bounded request log so diagnostics can name the exact URLs used for the fetch; offline results add the installed database ID and vault-relative database folder instead of pretending a network URL was used.

## Testing

Unit tests live in `src/tests/unit/` and run with Node's built-in test runner after TypeScript compilation.

Tests are network-free:

- Provider HTTP clients are replaced with fakes.
- Offline stores use in-memory fixtures.
- Formatters, parsers, migrations, navigation, normalization, and health reporting are tested directly.
- Deterministic seeded property tests in `src/tests/unit/property-invariants.test.ts` cover round-trips, bounds, cache invariants, and historical regressions.
- `src/tests/unit/agent-contracts.test.ts` enforces documented commands and paths, provider registration parity, reference alias tables, CI/release order, and architecture count/budget claims. `scripts/tools/agent-context-audit.mjs` estimates context cost and contract coverage; `npm run benchmark` measures hot-path microbenchmarks.
- Mobile guardrails reject Node/Electron imports and regex lookbehind in runtime code.

`npm test` compiles the test project, runs every unit `*.test.js` file, and runs the `scripts/tools/*.test.mjs` suites. CI runs the official Obsidian ESLint rules, type-checking, tests, build, and release metadata validation.

## Build and release

- `build.mjs` bundles `src/main.ts` with esbuild into CommonJS `main.js`, targeting ES2022 with UTF-8 string output and externalizing `obsidian` and CodeMirror packages.
- `scripts/check-release.mjs` validates version metadata across `manifest.json`, `package.json`, `package-lock.json`, and `versions.json`, requires an exact `x.y.z` release tag, and rejects a missing `main.js` or one that accesses the Node filesystem through require, side-effect imports, dynamic imports, template literals, or `process.getBuiltinModule`.
- `scripts/package-release.mjs` copies the three Obsidian release files into `release/`.
- `.github/workflows/release.yml` runs on `x.y.z` tags, packages the plugin, attests assets, extracts notes from `CHANGELOG.md`, and publishes the GitHub release.
- Sunnah.com snapshots are staged as `sunnahcom-YYYY-MM-DD` source releases by `scripts/stage-sunnahcom.mjs` (which validates all source files before atomically replacing a safe output directory and includes extra snapshot files). `scripts/build-sunnahcom-data.mjs` converts the staged snapshot into installable `sunnahcom__<collection>.json.gz` offline bundles and metadata for publication through the data release manifest.

## Adding a provider

1. Add a provider class under `src/providers/<id>/`.
2. Implement the appropriate domain interface and capabilities.
3. Reuse `HttpClient`; do not import `requestUrl` directly in provider code.
4. Return domain models only.
5. Add offline definitions if the provider supports complete local datasets.
6. Register the provider in `src/main.ts`.
7. Add it to the settings provider list where applicable.
8. Add parser/fetch/offline tests using fixtures.
9. Document user-visible behavior and limitations.

## Extension points and constraints

- Quran ranges are constrained to one Surah; cross-Surah fetching is not modeled.
- Hadith ranges are expanded by number; providers with discontinuous numbering need their own lookup mapping or metadata.
- Provider data quality varies. The plugin preserves upstream text unless a provider parser explicitly normalizes it.
- Offline database replacement must remain transactional; do not write directly over an installed database.
- Mobile compatibility depends on avoiding desktop-only imports and unsupported regex features.
- The All-in-one workspace tab is constrained to a readable desktop width; mobile keeps vertical scrolling and safe-area spacing.
