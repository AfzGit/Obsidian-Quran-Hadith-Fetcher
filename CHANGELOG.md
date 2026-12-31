# Changelog

## 2.7.5

### Fix

- Fixed the Quran preview's Decrease Range button increasing the range instead of shrinking it, including right-click decrease by 5.

## 2.7.4

### Performance

- Significantly improved plugin startup speed by loading language data, list sorting, alias-table normalization, text-conversion patterns, and the gzip fallback only when first needed.
- Sped up saved-settings loading by restoring already-validated reference matcher data without running full normalization every time.

### Fix

- Includes all fixes from 2.7.3: preview button locking, Sunan.io search validation, shared Sahih Muslim loading and caching, Hadith Unlocked and Hadith Pages edge cases, metadata defaults, publish-tool input validation, and documentation corrections.

## 2.7.3

### Fix

- Fixed Preview Insert/Copy unlocking too early when a newer fetch replaces an older one.
- Fixed Sunan.io accepting malformed search-number results.
- Fixed shared Sahih Muslim reference loading so cancelling one fetch no longer cancels another active fetch in hadith-api or All Hadith Books.
- Fixed hadith-api reusing its Sahih Muslim lookup data for fetching when caching is disabled.
- Fixed Hadith Unlocked resolving suffixed MCP records when the record has no reference field.
- Fixed detailed HTTP 400 error messages from Hadith Pages being lost by the real HTTP client.
- Fixed missing metadata defaulting All Hadith Books and Sunan.io entries to Quran instead of Hadith.
- Fixed build-manifest and publish-data accepting empty inputs instead of requiring `--files` or `--remove`.
- Updated offline database, architecture, publishing, and agent documentation to match current behavior and remove broken references.

## 2.7.2

### Fix

- Improved Hadith book search ranking: book-name matches now come before aliases and authors, continuous matches rank higher, and collection order breaks ties. Searching “Jami” now puts Jami' At-Tirmidhi first instead of Sahih Muslim.
- Fixed garbled repeated text in Hadith book search results when multiple search terms were highlighted out of order.

## 2.7.1

### Fix

- Fixed Tanzil using another downloaded Arabic text style when the selected style was missing; it now fetches the selected style online instead.
- Protected note insertions from stale line positions if the note changes while content is loading, and prevented Preview Insert/Copy from copying “Fetching…” placeholders while a fetch is still running.
- Restored continuous preview edge-scrolling behavior.
- Fixed Hadith Unlocked and Sunan.io references when providers return letter-suffixed or combined-number matches, including `Riyad:44`, `ibnrajab50:44`, `Nasai:1`, and `Malik:1`.
- Fixed Hadith provider links, numbering, offline lookup, cancellation, cache handling, and response validation, including canonical Sahih Muslim source links and Hadith Unlocked Arabic-chain handling.
- Fixed Quran and Tafsir provider validation, concurrent range requests, caching, cancellation, and source reporting.
- Improved reference detection for punctuation, Arabic diacritics, names with parentheses or colons, URLs/autolinks, and selected-reference/Quick Lens matching.
- Improved salutation/RA normalization, custom callout formatting, table/footnote formatting, and clean-copy output.
- Hardened settings import/migration and offline database installation, removal, checksum verification, and cache handling.
- Fixed UI lifecycle issues across previews, modals, settings, Quick Lens, access keys, and All-in-One.
- Improved performance with cached offline parsing, parallel Quran Unlocked requests, incremental preview updates, and reduced duplicate work.

### Misc

- Added safer offline publishing and release tooling, a Sunnah.com snapshot bundle converter, stricter CLI validation, and updated documentation/workflows.
- Added regression tests for the fixes above.

## 2.7.0

### New

- Added **Sunan.io (AI Translated)**: 33 books with Arabic text, sanad, AI-generated English and French translations, printed or Harf (original) numbering, and in-session caching.
- Added **All Hadith Books**: 17 books with Arabic and English text, online page loading, and downloadable offline books including the Sahih Muslim canonical reference crosswalk.
- Added aliases and reference-table entries for 8 additional Sunan.io collections, for 49 Hadith collections total.

### Fix

- Fixed selection and Quick Lens scanning for collection IDs ending in digits, such as `nawawi40:1`.
- Fixed multiline Quran passages breaking out of quote callouts.
- Improved reference alias normalization consistency for article-prefixed words.
- Added “God” wording variants for salutation and RA honorific normalization, including “may God be pleased with him” and “may God bless him and grant him peace”.

### Misc

- Removed the retired HadithJSON and Hugging Face Hadith Datasets providers and other unused code; saved settings for them still migrate to hadith-api.
- Added a Quran and Hadith provider feature matrix to the documentation.
- Updated provider documentation, reference tables, offline dataset publishing instructions, and automated contract/property tests.

## 2.6.0

### New

- Quick Lens highlighting now works inside rendered callouts and embedded notes, including content that loads after the note opens, without duplicate highlights; highlights clear again when the modifier key is released or persistent highlighting is turned off.
- Directly inserting selected references now preserves repeated references on separate lines, giving each line its own callout while still avoiding duplicates on the same line.

### Fix

- Fixed Muwatta Malik references for Hadith Unlocked so bare chapter numbers such as `malik:1` resolve like the website online and offline; missing numeric references in offline books are no longer replaced with an unrelated entry.
- Quick Lens hover previews now keep expanded narrations such as Sahih Muslim `123a` and `123b` in separate spaced blocks with dividers so callouts no longer blend together.
- Retired HadithJSON and Hadith Datasets (Hugging Face) for now. Saved settings migrate to hadith-api, new offline downloads for them are hidden, and previously installed copies remain removable.

### Misc

- Updated reference, provider, and selected-reference documentation and tests.

## 2.5.3

### New

- Added quick Hadith book shortcuts: **B** for Bukhari, **M** for Muslim, **D** for Abu Dawud, **N** for Nasa'i, **T** for Tirmidhi, **J** for Ibn Majah, **A** for Musnad Ahmad, and **mm** for Muwatta Malik. Ibn Majah also accepts **Majah** and **mjh**.
- Shortcuts must match the whole book name before the colon, so extra letters are not treated as a shortcut.

### Misc

- Updated the reference documentation and tests.

## 2.5.2

### New

- The Offline databases manager now shows total downloaded storage, when the catalog was last checked, and an **Update all** button for available updates.
- Added search and filtering to the **Downloaded/Missing Files** window.
- Added **Backup and restore settings** and **Reset section to defaults** at the bottom of General settings, below Debug mode. Resetting does not remove downloaded offline databases.
- Added the **Repeat Last Fetch** command to repeat your latest Qur'an, Hadith, or selected-reference fetch with the same reference and options.
- Provider rate-limit and fallback errors now suggest trying again later, choosing an offline database, or switching provider.

### Fix

- **Repeat Last Fetch** now opens the preview for selected references, even when the previous command inserted them directly.

### Misc

- Updated docs and tests for the new offline controls, settings backup, provider guidance, and repeat fetch.

## 2.5.1

### Fix

- On phones, the **Go to** box now keeps focus and the keyboard open after moving to the top of the preview, so you can type immediately without tapping it again.

## 2.5.0

### New

- Added clear icon headings for Qur'an, Tafsir, Hadith, Formatting, and Text Conversions in Settings.
- Downloaded/Missing Files now has separate Download, Reinstall, and Delete buttons for each file.
- Added a hidden **Toggle Debug Mode** command that can be enabled in **Command palette commands**.
- Renamed the Quick Lens commands so they all start with **Quick Lens:**.
- On phones, the **Go to** box moves to the top of the preview while you type, so the keyboard does not hide it.
- The provider list now shows short, readable addresses like `hadith-api (github.com/fawazahmed0/hadith-api)`.

### Fix

- Download settings for Qur'an, Hadith, and Tafsir now show their text on its own line, with the buttons right-aligned underneath.
- Moved the Quick Lens explanation to the Quick Lens page heading.
- Qur'an provider addresses now show just the website name, like `tanzil.net`, without extra path text.

### Misc

- Made text cleanup faster after fetching, especially for English text containing ﷺ.
- Updated the docs and tests.

## 2.4.5

- Reorganized General settings into **Data**, **Shortcuts**, **Fetch Limits**, and **Other**.
- Improved phone buttons so they are easier to tap.
- Debug mode now shows the original provider text when you hover over or copy a callout.

## 2.4.4

- Made All-in-one preview navigation match the preview window: **Next** and **Go** jump to the top, while **Previous** jumps to the bottom. Switching between raw and rendered text now keeps your place.

## 2.4.3

- Improved touch and narrow-screen layouts, with wider settings tabs and larger icon buttons.

## 2.4.2

- Renamed **Translation book** to **Quran Translation** and shortened long translation names so they fit.

## 2.4.1

- Added a **Hadith translation** selector to the All-in-one fetcher.

## 2.4.0

- Added right-click actions to previews for copying links or callouts and for changing range and output options.
- Added optional scroll/swipe gestures at preview edges to load the previous or next Ayah or Hadith.
- Added translation selectors to the All-in-one fetcher.
- Added icons across settings and preview controls, and made narrow and mobile layouts easier to use.
- Kept All-in-one available from the command palette even when no note is open.
- Fixed settings controls losing their values after saving.
- Renamed the Sunnah.com provider to show its snapshot date.
- Made large previews load faster.

## 2.3.4

- Fixed Quick Lens highlighting in Reading view. Obsidian passes rendered Markdown elements detached from the page, so the plugin now waits until those elements are attached before registering them. Recognized references are highlighted again in Reading view, including ranges such as `Bqr:100-120` and text split across rendered inline segments.

## 2.3.3

- Fixed Quick Lens in Reading view so references split across rendered inline text segments, including ranges such as `Bqr:2-30`, are highlighted. Also recognizes additional Unicode range dashes and reference-like auto-linked anchors while continuing to skip ordinary Markdown links.
- Separated the **Toggle Quick Lens Lookup** command from the Quick Lens settings toggle. The status bar icon now appears only while the command's persistent highlighting is on, never merely while holding the modifier key, and clicking it turns off only persistent highlighting without changing the settings toggle or modifier behavior. The command also no longer changes the settings toggle.

## 2.3.2

- Made **Tanzil** the default Quran provider and placed it first in the provider lists, including **Settings → Providers**, the provider picker commands, and the All-in-one fetcher. New installs use Tanzil with **Hilali & Khan** (`en.hilali`) as the preferred English translation, now listed first among Tanzil English translations. Existing saved provider and translation choices are preserved.
- Fixed insertion from **Fetch and Preview Selected References**, **Quick Lens preview**, and **Quick Lens Insert** when the cursor sits inside or beside a reference. Reference-only lines, including ranges and wrapped or symbol-padded references such as `1:1-7`, are now replaced cleanly instead of leaving leftover reference fragments, while lines with surrounding text still insert the callout below.

## 2.3.1

- Added Quick Lens support in **Reading view**: recognized references are highlighted while Quick Lens is active and can be clicked to Preview or Insert with the same aliases, styles, settings, and loading cursor as editing views.
- Added **Hover preview** under Quick Lens, enabled by default: hold the modifier (or toggle Quick Lens on) and hover a highlighted reference to open a native-style preview popover, like Obsidian's internal-link page previews. It works in editing and Reading views, shows the loading cursor while fetching, keeps recently used previews cached, and can be turned off to restore the simple tooltip.
- Added **Reset** buttons beside **Edit Surah Aliases** and **Edit Hadith Aliases** to restore either alias table to its bundled defaults without affecting the other table.
- Sped up Quick Lens and the reference engine with cached detection results, precomputed alias and regex indexes, lazy Reading view decoration, event-driven hover triggering, and cached hover previews.
- Cleared the Obsidian Community review warning about DOM element creation by using Obsidian's `createDiv`, `createSpan`, and `createFragment` helpers.

## 2.3.0

- Added **Fetch and Preview the Selected References** and **Directly Fetch and Insert Selected References** for mixed Qur'an and Hadith references in a selection or the current line, with Arabic numerals, Arabic Surah and book names, Arabic ramz, Latin book-root variants, `H`/`ح` book indexes, duplicate suppression, failure notifications, and replacement/insert-below insertion rules. See [selected references](docs/selected-references.md).
- Added **Copy button Behavior** under Formatting with clean copy modes that strip callouts, quote markers, links, and Markdown formatting. The preview can be set to copy with the callout by default, copy without callouts, make right-click Copy strip formatting without closing, or add a separate **Copy (clean)** button.
- Grouped repeated Tafsir explanation text for consecutive Ayahs into one range callout instead of repeating the same text for every Ayah.
- Surah and Hadith book pickers now match Arabic names and aliases, and the reference parsers accept Arabic-Indic and Persian numerals.
- Added the **Tanzil** Quran provider with the six Arabic Quran text types and the translations listed on tanzil.net/trans. The Arabic text defaults to Uthmani (recommended); each Arabic text and translation can be installed from **Manage offline databases**, and multiple downloaded Arabic texts use the selected one with fallback to another downloaded text.
- Added a companion `data-tanzil` offline catalog release so the Tanzil datasets can be published without exceeding the main `data` release's asset limit.
- Each new plugin update now refreshes the saved offline database catalog automatically in the background, so newly published datasets appear without waiting for the 30-day cache or clicking Refresh Catalog.
- Replaced automatic root-skeleton matching with an editable JSON alias table for Surahs and Hadith collections. Quick Lens settings now include the alias table with alias editing, continuous add inputs, Previous/Next navigation, comma-separated alias normalization, conflict highlighting with hover details, and JSON import/export. The bundled table preserves the previously accepted defaults, including shorthand roots, while users control future aliases. Alias inputs also include a **Regex** checkbox for adding case-insensitive regular-expression aliases (stored as `regexAliases`), with conflict and invalid-pattern highlighting.
- Added **Quick Lens Lookup** with its own settings tab: enable or disable it, choose a modifier key, or use the new **Toggle Quick Lens Lookup** command to underline and highlight references in the editor, then click one to Preview or Insert it using the same reference scanner and insertion rules as the selected-reference commands. Added a clickable colored magnifying-glass status-bar icon with a disable confirmation prompt and rounded highlight styling.
- All preview/insert commands now add a blank line below inserted callouts when one is missing, so following note text is not pulled into the callout. Selected-reference insertion also replaces reference-only lines containing only symbols around the reference.
- Sped up reference detection for Quick Lens and the selected-reference commands with cached scan/span results, combined-regex fast rejection, precomputed alias and canonical-name tables, and ASCII fast paths for normalization and parsing. Also updated the production build target to ES2022 to trim bundle size.
- Fixed the Obsidian Community source-review fatal error caused by the Quick Lens settings heading pattern, and cleared the Quick Lens CSS lint warnings by using the supported underline shorthand and selector specificity instead of unsupported decoration features, duplicate properties, and `!important`.
- Added per-provider offline download rows under **Settings → Providers** for the selected Quran text and translation, the complete Hadith catalog in the selected language, and the selected Tafsir. Each row updates when provider settings change, shows Reinstall and Remove buttons once installed, and has a **View Downloaded/Missing files** button that lists downloaded and missing databases.

## 2.2.5

- Fixed the Community directory's automatic source review stopping with a fatal error, caused by a settings-heading code pattern from the 2.2.0 refactor that crashes older review tooling. Restored the official lint checks in a form that loads on every supported tooling version. No features or settings changed.

## 2.2.4

- Removed the built-in lint setup added in 2.2.0, which was stopping the Community directory's automatic source review with a fatal error. The plugin itself is unchanged.

## 2.2.3

- Made the plugin's lint setup load on every supported tooling version, so automated source review no longer stops before it can complete. No plugin features or settings changed.

## 2.2.2

- Fixed the Community plugin directory's automatic source review still stopping before it could complete. Local helper files and build scripts no longer confuse the review's TypeScript analysis. No plugin features or settings changed.

## 2.2.1

- Fixed the Community plugin directory's automatic source review failing to complete, so this update can pass review and reach users again. No features or settings changed.

## 2.2.0

- Reduced the plugin's source code by about half by sharing repeated provider and UI code. The built `main.js` is about 11% smaller, and every existing feature and setting remains available.
- Made repeated offline catalog searches much faster, and improved offline filtering, cache reads, Hadith formatting, and common text cleanup. Online fetches still depend mainly on provider response times.
- Added the official Obsidian ESLint plugin with its recommended rules, fixed every reported issue, and made linting part of CI and the release check.
- Updated the architecture and publishing docs for the shared helpers, current cache budgets, and the full test and lint commands.

## 2.1.2

- Ayah formatting now offers three layouts — Line by line, Merge Ayahs, and Side-by-side using tables — each showing only its own options (Alternate, Numbering, Mushaf-like, and Arabic/English/Both number styles, including a new Merge option that uses Arabic numbers for the Quran text and English numbers for the translation). Layouts saved before this release keep producing the same output.
- Search now matches Arabic roots across scripts and diacritics (for example, فرق or frq finds Al-Furqan in the surah picker), on top of the existing fuzzy search in the surah, collection, and offline database pickers.
- Fixed salutations not converting to ﷺ in downloaded QuranEnc text such as Al-Furqan 25:27: Quran Arabic text now goes through salutation normalization, and forms with a trailing footnote marker (…وسلم).[3]) and the Urdu-script صلی اللہ علیہ وسلم are recognized as well.

## 2.1.1

- Managed offline databases now show the compressed download size and the unpacked installed size separately, and download notices report both when they differ, so the numbers no longer appear to disagree.
- Cleared the community-review warnings without changing behavior: removed an unnecessary type assertion, used Obsidian's element helper for preview sections, handled a queued promise explicitly, and switched render timers to `window.setTimeout` for popout window compatibility.

## 2.1.0

- Published all 36 Hadith Unlocked books as downloadable offline databases, adding Morning and Evening Routines by Nasai, Forty Hadith of al-Nawawi, Book of Adhkar, al-Mujtaba, Mishkat al-Masabih, and Shuab al-Iman, with unique collection numbers.
- Made offline lookups in installed Hadith Unlocked and Hadith API books much faster by indexing each book once instead of rescanning it for every Hadith.
- Listed every recorded grading for Hadith Unlocked online lookups, instead of only the primary grader. For example, Nasai 30 now shows Zubayr ʿAlī Zaʾī, Badr al-Dīn al-ʿAynī, and al-Albānī.
- Reduced memory use: parsed offline data is budgeted by estimated heap size with smaller limits on mobile, installs release temporary copies earlier, and providers share one fairly capped result cache.
- Added **Unload unused books after (minutes)** under General (default 5, decimals allowed, 0 disables). Idle installed books are dropped from memory and reloaded from disk when needed.
- Turning off caching now immediately frees the parsed offline data kept in memory.
- Alt access-key shortcuts keep working after clicking blank space in a dialog.
- Quran provider lists show a download badge when every published dataset for that provider is installed.
- Widened the offline database search box and shortened the options descriptions to “Selected: …”; removed the redundant Ayah formatting description.
- Restored grading for 4,781 Sunnah.com Hadiths whose selected-language grade is empty by falling back to the Arabic grade.
- Stopped Hadith Unlocked from listing “No Grade” as if it were a real grading for 15,942 entries.
- Fetch-limit errors now name the exact offline database that is missing (Arabic Quran, the selected translation, or the selected Tafsir) and point to **Settings → General → Offline databases**, instead of showing only a bare limit message.
- Internal cleanup reduced duplicated tests, shared test fakes, and made the Obsidian persistent cache use the same tested implementation as the core cache. Existing cache files remain readable.

## 2.0.7

- Corrected an Arabic character class in salutation detection so the community-plugin review no longer reports "Unexpected combined character in character class". Salutation handling is unchanged.

## 2.0.6

- Fixed a crash on mobile devices that stopped the plugin from loading.
- Refused extremely large Hadith ranges up front instead of freezing Obsidian while expanding them. Local and offline hadith fetches now also count toward the fetch limit, and the limit is capped at 500.
- Showed every verse of a multi-verse tafsir entry instead of only the first, and kept the tafsir heading when callouts are turned off.
- Kept Arabic vowel marks and the ﷺ blessing intact in English text, including blessings written with vowel marks or tatweel.
- Recovered offline databases after an interrupted install or download: one damaged database no longer hides the others, and installing or removing a database no longer races with another operation.
- Stopped removed Sunnah.com books from still being shown from memory; they now report "not found".
- Kept translations when a Quranpedia verse has no Arabic, stripped leftover `_____` separators, and decoded `&amp;`-style entities in footnotes, grades and translations without turning escaped text into live HTML.
- Fixed Quran and Hadith ranges skipping or mis-numbering verses when a provider returned a blank entry, and kept provider numbering in Hadith JSON ranges.
- Fixed Quran Unlocked footnotes and JSON-RPC errors; hadith-api's Sahih Muslim reference index now rebuilds after a failed lookup instead of failing for the rest of the session.
- Reported cancellation as cancellation instead of a missing catalog, and stopped offline fallbacks from hiding it.
- Fixed preview windows writing into a closed view, mixed-up provider and tab switches, a reference-type toggle that did not reset, and Enter triggering Fetch from Back/Cancel.
- Made settings tabs reachable with the keyboard, kept the install dialog disabled while it works, and no longer reported a deliberately closed dialog as a failure.
- Left a clear error callout instead of "Fetching…" when a fetch fails, stopped a closed note from receiving inserted text, and kept Quran preview buttons working after another command.
- Fixed `İ` characters corrupting custom replacements, debug logs dropping entries after 500 requests, and en/em dash ranges not being recognised.
- Validated saved settings: an unknown Quran website, boolean flag, custom URL or code-syntax mode now falls back to its default instead of breaking the plugin. A custom Quran URL must now contain `$surah`.
- The release check now requires a built `main.js` and fails if the bundle tries to use the Node filesystem.

## 2.0.4

- Preserved Arabic diacritics in tafsir that is labelled in another language, such as Arabic quotations inside English Ibn Kathir. Embedded Arabic now passes through unchanged while English text keeps its existing accent handling.

## 2.0.2

- Minified the production bundle, shrinking `main.js` by roughly 41% for faster loading, especially on mobile.
- Stored plugin data under the manifest-provided plugin directory instead of rebuilding the config path.
- Routed diagnostic messages through Debug mode so routine use stays quiet.

## 2.0.1

- Added per-ayah source reporting for Quran and Tafsir debug output. Each ayah now shows 🌐 online, 💾 offline with its installed database ID, or ⚡ cache, with ✅/❌ status and the existing `surah:ayah` reference labels. Missing ayahs are marked ❌ with their error detail, while single-ayah and mixed-source ranges remain accurate.

## 2.0.0

- Retried hadith-api edition requests through GitHub raw when jsDelivr refuses the package for exceeding its 150 MB limit, preserving the edition and Hadith path. Normal 403 and rate-limit behavior is unchanged.
- Offered the existing offline Hadith book download prompt after a 403 or CDN/provider failure, so a blocked online fetch can continue from local data.
- Added preview right-click link copying: right-click a rendered link to copy it, or right-click elsewhere to copy every link in the preview. Plain-text previews use the same Markdown link discovery.
- Debug output now loads progressively in Hadith ranges: the callout appears once the first item settles and updates as each item resolves instead of appearing fully populated at preview open. Debug sources are listed per item with the actual collection and Hadith reference, ✅/❌ status, and 🌐/💾/⚡ online/offline/cache markers, while provider, resource, and request lines keep their existing content.
- Removed the legacy sql.js/SQLite, dated database-backup, and ZIP/CSV/binary offline-install paths. Current offline data uses the published gzipped JSON datasets, so `main.js` no longer carries the SQLite WASM engine or legacy archive/binary install code.

## 1.9.11

- Moved debug output to the top of the preview as a top-level `> [!Bug] Debug` callout instead of appending a nested callout at the end.
- Range changes now replace/update the existing debug block instead of adding another copy.

## 1.9.10

- Renamed the unnumbered side-by-side Quran range mode to **Side-by-side using tables**. The two numbered variants keep their existing labels.
- Reordered General settings so Offline databases, Command palette commands, provider health, Smart Download, and missing-book prompts come first; Debug mode now sits at the bottom after the fetch limits.
- Reordered Provider settings into Quran, Tafsir, and Hadith sections with separators, and moved Quran link website below Quran translation.
- Added a per-fetch **Debug text** output option that appears when global Debug mode is on. It can include or omit the debug callout for that fetch.
- Removed image height attributes from README gallery images and aligned multi-image cell widths.

## 1.9.9

- Side-by-side Quran tables now remove the translation or Arabic column when that output is disabled, instead of leaving an empty column.

## 1.9.8

- Renamed the three table-aligned Quran range modes to **Side-by-side**, **Side-by-side with n.o (AR)**, and **Side-by-side with n.o (EN)**.
- Added an off-by-default **Debug mode** setting under General. Fetched Quran, Hadith, and Tafsir output ends with a nested `> > [!Bug] Debug` callout that lists the provider, resource URL, exact request URLs, and the installed offline database ID and vault path when local data was used.

## 1.9.7

- Removed the Sanad / Chain of Narration output toggle from Hadith Unlocked, since it did not meaningfully change the inserted result.
- Fixed Quranpedia footnotes that omit a numeric `[n]` prefix. The footnote number now comes from the matching inline marker in the translation.
- Moved the Tafsir provider, book, and language selectors below the Ayah input in both All-in-one implementations.
- The All-in-one Tafsir selectors are hidden while the Tafsir toggle is off.

## 1.9.6

- Cleared the Obsidian community-plugin lint warnings for unsafe Quran Unlocked heading access and an unnecessary regex escape in the Quranpedia ayah-prefix parser.

## 1.9.5

- Fixed Quranpedia translation text keeping its leading ayah number (`255. …`, `(255) …`, or `[٢٥٥] …`). The prefix is stripped only when it matches the requested ayah, for both online and offline Quranpedia data.
- Reverted the table-mode cell bracket wrapping introduced in 1.9.4. Table translation and Arabic cells now render as plain text again.

## 1.9.4

- Updated the table-aligned Quran modes with descriptive headers: `Translation | Arabic`, `Translation | Arabic | #`, and `# | Translation | Arabic`.
- Removed trailing colons from ayah numbers in the numbering columns.
- Wrapped table translation and Arabic cells in the configured Quran closures, matching the other range modes.
- Kept ayah numbers out of translation cells so numbering appears only in its dedicated column.

## 1.9.3

- Translation toggles now use the configured translation language instead of a fixed "English text" label, for example **French Text** or **Arabic Text**, in both the fetch dialogs and the all-in-one view.
- Removed the two horizontal separators from the offline database manager; the filters and controls keep their spacing without the divider lines.
- Added three Quran range formats: **Table-Aligned (Translation | Arabic)**, **Table-Aligned (Translation | Arabic) with numbering**, and **Table-Aligned (Translation | Arabic) with numbering (alt)**. They render one row per Ayah, escape literal pipes, keep line breaks inside a cell, and use Arabic-Indic or Western numbering as documented.

## 1.9.2

- Restored Quran Unlocked online fetching. The legacy `?json` route now returns the reader HTML page, so the provider uses the supported MCP `lookup_quran_ayah` and `lookup_quran_translation` tools instead. Arabic text, the default Saheeh International translation, selected translations, and footnote blocks are mapped onto the existing result shape.
- Removed the `en-haleem` translation, which the current Quran Unlocked catalog no longer exposes.
- Added MCP regression tests for default and selected translations, tool errors, and non-JSON responses.

## 1.9.1

- Moved the four type filters directly below the catalog section in the offline database manager. The two separators now bracket the **Show only downloaded** toggle and language chooser, with search below them.
- Quran Unlocked now detects an HTML or otherwise non-JSON `?json` response and reports a clear provider message instead of the raw malformed JSON error. Valid JSON responses continue to parse normally, including a UTF-8 BOM.
- Removed unused type parameters from test HTTP mocks and updated the architecture and offline database documentation.

## 1.9.0

- All command palette commands are now enabled by default, including provider, translation, Tafsir, offline manager, and text conversion commands. Existing profiles receive a one-time schema migration that reveals the formerly hidden set; users can hide any command again through the command visibility dialog.
- The offline database manager now opens immediately on repeat visits: the parsed catalog and installed-database index are reused for the session, interrupted-install recovery runs once, stale `.removing-*` cleanup runs in the background, and foreground reads no longer apply retry sleeps.
- Manager rows are compact: the label and provider/type line stay visible while description, version, install state, and size live in a hover/focus tooltip with an `(i)` affordance. Large catalogs paginate with a Load more button, and rows sort Quran → Quran translation → Hadith → Tafsir.
- The manager layout now brackets the “Show only downloaded” toggle and language chooser between two separators, with search below. Selecting only the Quran type filter resets the language filter to All.
- Hadith preview placeholders now show `Fetching {Book} #{Number}…` followed by a linked `🔗 URL` line.
- Hadith body text with paragraph breaks stays inside a single quote callout; every line is quoted and blank lines become callout separator lines.
- Quranpedia keeps the installed translation even when a row is empty, filling only missing cells from the online response.
- Added regression tests for command migration, compact-row sorting/pagination, Hadith callout containment, placeholder formatting, and the offline database cache/cleanup path.

## 1.8.0

- Added offline database support for the published Quranpedia and QuranEnc JSON datasets. QuranEnc keeps SQLite and CSV as the primary sources and now falls back to `quranenc-rows-v1` translation mirrors and the `quranenc-csv-v1` Arabic mirror when those binaries are absent or are actually JSON.
- Fixed Quranpedia offline translation resolution. The Arabic mushaf and the selected translation are now read independently: an installed translation is used even without the Arabic database, a missing translation is completed online while installed Arabic is preserved, and installed translations remain selectable when the online catalog is unavailable. The fix applies to both the preview and the All-in-One view.
- Added regression tests for QuranEnc JSON fallback, Quranpedia offline translation selection, Arabic-only installs with and without a translation database, and translation-only installs.

## 1.7.2

- Hadith preview placeholders now render as `> [!info] Fetching {book} {number} From {full URL}…`, showing the exact resource path and filename instead of only the provider host. Each number in a range keeps its own placeholder and URL, and whole-book providers prefer the published dataset asset when Smart Download applies.
- Missing and failed Hadith callouts now add `> Resource: {full URL}` below the existing error title while preserving multi-line detail handling. The same behavior applies to the preview modal and the All-in-One view.
- Added provider resource-URL tests and updated the callout tests and documentation.

## 1.7.1

- Cleared source-review warnings by normalizing non-`Error` throws, removing redundant `unknown | undefined` unions, and deleting unnecessary type assertions in the Hadith providers and parser.

## 1.7.0

- Hadith previews now stream one line per individual Hadith number. A range such as `1-2` shows two `🔃 Fetching …` placeholders that resolve independently, so a missing or slow number no longer replaces or delays the others. Navigation, range resizing, and Go-to still operate on the original requested references, and the online fetch limit still counts every expanded number.
- Sunnah.com now discovers the translation columns actually present in the installed snapshot instead of assuming English only. Every discovered language is listed in the Hadith translation picker, the selected language supplies the text, chapter name, grades, and source metadata, and English remains the default and per-row fallback. Arabic continues to be returned separately, and the current December snapshot still exposes English because it contains no other language columns.
- Added streaming-expansion and multilingual Sunnah.com tests.

## 1.6.0

- Removed the explicit **Cancel** button from Output Options; the X button, Esc, and click-outside still dismiss it.
- Fetching from Output Options now shows a live status line and spinner with distinct phases: fetching, downloading a whole book, installing an offline database, and formatting the preview. The Fetch button is disabled while the request runs.
- Online fetch limits now ignore results served from a provider's runtime cache or persistent book cache, not only installed offline databases.
- Smart Download now runs before the generic book caches and loads the catalog once when no saved catalog exists. A first Hadith fetch through Hadith JSON or Hadith Datasets installs a recognized offline database, so the picker badge and manager entry appear immediately; skipped reasons are logged for diagnosis.
- Binary database downloads now have a five-minute timeout instead of hanging indefinitely, and cancellation takes effect immediately while a request is in flight.
- Unified the text and binary retry paths so timeout, backoff, and retry behavior cannot drift.
- Offline install recovery is retried after a transient failure, and a second concurrent install can cancel its own wait without cancelling the shared install.
- ZIP extraction now rejects truncated headers, too many entries, and oversized entries or archives before allocating unbounded memory.
- Whole-book caches keep two hot books instead of three; health checks run with bounded concurrency and a 10-second per-provider limit.
- Quranpedia falls back to known translations when its catalog request fails, and provider catalogs refresh after ten minutes.
- The offline database manager opens instantly from the catalog saved on disk and installed records instead of blocking on the network.
- Hadith previews now open immediately with one `🔃 Fetching <book> <reference> From <host>…` placeholder per requested reference. Each placeholder is replaced independently as its fetch succeeds or fails, so a slow Smart Download install never leaves a blank modal.
- Preview placeholders and preview navigation are generation-guarded: rapid Next/Previous, Go to, or a new fetch cannot show content from an older request.
- `Sunnah.com (offline use)` is now the display-only name `Sunnah.com (1st Dec 2026 snapshot)`. Its first missing-book fetch uses Smart Download like Hadith JSON, and the current-book/all-books prompt remains only as a fallback when Smart Download is off, unavailable, cancelled, or fails.
- Hadith JSON and Hadith Datasets remember an installed or just-installed book in their hot cache, so Next/Previous and range changes after the first Smart Download reuse the installed data instead of reloading or reinstalling it.
- Preview navigation recovers from a cancelled or superseded operation by starting a fresh one, so navigation keeps working after a first Smart Download without a manual re-fetch.
- Editing the non-rendered preview updates the Markdown source. Switching **Rendered view** on now renders the latest text, and Copy/Insert use the edited value in both the preview modal and the All-in-One view.
- The offline catalog is stored in `offline-catalog.json`, reused for 30 days, refreshed in the background when stale, and replaced only after a successful manual **Refresh Catalog** action with step-by-step progress. Failed refreshes keep the saved catalog.
- When no catalog has ever been saved, the manager derives minimal entries from installed databases so downloaded books remain usable.
- Hadith and Tafsir range caps now apply only to online requests; installed offline data can be fetched without the 200-Hadith or 300-Ayah provider caps.
- Fetch limits are clamped to a safe maximum during settings migration.
- Preview updates render immediately instead of waiting for a 100 ms debounce. A microtask render queue still coalesces bursts and prevents an older render from appending after a newer one; Markdown child components are rotated so long preview sessions do not accumulate handlers.
- The installed-database index is warmed once at vault layout-ready, and the Hadith collection picker seeds its downloaded badges from that cache before it opens. The picker no longer looks empty until the first fetch.
- Added the default-on **Smart Download Databases** setting. Hadith JSON and Hadith Datasets now install the published dataset instead of downloading a whole book from the provider when one Hadith is requested; cancelling or an unavailable dataset falls back to the existing online path.
- Hadith Unlocked now fetches through its supported MCP `lookup_hadith_detail` JSON-RPC endpoint. The legacy `collection:number?json` route returns the reader's HTML page, which caused every online fetch to fail.
- Added JSON POST support to the HTTP client for JSON-RPC providers.
- A missing Hadith, including a 404 or missing database entry, now renders an `[!Error]` callout inside the open preview instead of closing it. Found Hadiths in the same request are preserved, with one callout per missing reference.
- Removed the unused `createCatalogCache` helper and fixed the Windows test glob so `npm test` runs the full suite.
- The sql.js bundle patch now fails the build if sql.js changes, release tags accept an optional `v` prefix, and changelog extraction accepts bracketed headings.

## 1.5.5

- Replaced the remaining `document.createDocumentFragment()` calls with Obsidian’s `createFragment()` helper to clear the `obsidianmd/prefer-create-el` review warning.
- Loading notices and offline progress notices keep the same behavior and markup.

## 1.5.1

- Replaced GitHub release-API discovery with a static manifest and a rolling `data` release, so catalog requests do not consume the GitHub REST rate limit.
- Added manifest validation, dataset versions, SHA-256 and size verification, update/differs/removed states, and legacy-install migration.
- Added gzip asset installation with a bundled DEFLATE/gzip fallback for devices without `DecompressionStream`.
- Added interrupted-install recovery on startup: complete backups or temporary copies are restored, and stale leftovers are cleaned up.
- Added `scripts/build-manifest.mjs`, deterministic manifest versioning, workflow input validation, and a manual **Publish offline data** workflow.
- Updated offline documentation for manifest-driven publishing and known mobile limits.
## 1.5.4

- Removed Node.js `fs` and `crypto` references from the released bundle so Obsidian’s submission review no longer flags direct filesystem access.
- Upgraded `fflate` to `0.8.3` to clear the dependency advisory.
- Removed the unnecessary SQLite result assertion and fixed timeout/popout, `globalThis`, `createElement`, and unsafe catalog access warnings.
- Moved publishing-only manifest tools out of `src/` so Node built-in imports are not reviewed as plugin runtime code.

## 1.5.2

- Refactored offline distribution to be GitHub-only: removed provider-URL fallbacks, removed runtime provider `listOfflineDatabases()` discovery, rejected non-data-release install definitions, and made missing-book prompts manifest-only. Installed books remain readable when the manifest is unavailable, but new installs and updates are disabled.
- The missing-book prompt now appears only for provider-availability failures—network, timeout, 408/425/429, and 5xx responses. Invalid references, missing Hadith numbers, numbers the selected provider does not carry, malformed responses, and client validation errors no longer offer a download. The underlying error is shown first, an unreachable internet connection shows a connection notification instead of the download prompt, and the prompt displays the published download size.
- Opening the offline database manager now shows a loading notice describing manifest lookup, catalog preparation, and installed-metadata loading.
- Offline database removal now renames the folder out of the installed set immediately and deletes it in the background, avoiding UI hangs on slow OneDrive/Windows recursive deletes.
- Command execution now suppresses duplicate in-flight runs and keeps only one modal per command flow open, preventing repeated async actions from stacking overlapping modals.
- Hadith collection lists are bundled locally per provider and loaded without any online catalog check, so the book picker opens instantly and works offline. Installed-book badges are loaded in the background instead of blocking the picker.
- Text/JSON requests now time out instead of waiting forever on an unreachable connection, and the offline-manager loading notice has a progress bar with explicit steps. Offline-manager manifest checks use a longer timeout, and manifest errors are shown in a notification.

## 1.5.0

- Added real ZIP/SQLite database downloads for Quranpedia and QuranEnc.
- Quranpedia: core and complete dumps, individual manifest datasets, archive sections, and translation-book datasets with manifest SHA-256 verification.
- QuranEnc: official Hafs Arabic ZIP plus every downloadable SQLite translation from the official catalog.
- Added ZIP extraction, gzip decompression, binary storage, SQLite querying, and installed SQLite/CSV-based Quran retrieval.
- Preserved complete Hadith API edition downloads from the existing complete-edition dataset.
- Fixed offline language filtering: full language names (such as `thai` and `pashto`) now normalize to ISO codes, and the language dropdown only offers languages that have a usable edition for the selected types. Invalid or missing language codes are dropped, and a specific-language filter with no matches shows an explicit empty state instead of falling back to all languages.
- Removed unused offline-bundle and modal state, and documented the offline database architecture.

## 1.4.1

- Added live download/redownload progress notifications showing the book, source domain, percentage, part count, and completion details.
- Added removal progress and success/failure notifications with freed size.
- Added a missing Hadith book prompt with **Yes**, **No**, and **Don't ask me again**; downloads are backup-first with provider fallback, and the prompt can be re-enabled in settings.
- Offline labels now use full language names, remove exact duplicate files, and disambiguate distinct editions that share a label.
- Added a persistent language dropdown below the type filters; it defaults to All and lists English and native language names.
- Made offline database search fuzzy and order-independent, matching only book labels and provider text. Added type icons and `provider (Kind)` labels such as `hadith-api (Hadith)`.

## 1.4.0

- Prefer the newest published **Database Backup YYYY-MM-DD** GitHub release when listing and installing offline databases, falling back to the provider's own download URLs if GitHub is unavailable.
- Added flat bundled backup assets (`<database-id>.json`) plus `index.json`, generated by `scripts/backup-databases.cjs`.
- Mark 404 database sources as unavailable and keep transient 503 sources downloadable from their provider URL.
- Added validation for bundled offline database assets before installation.

## 1.3.7

- Added the **Alternate Arabic / English with Numbering** Quran range format. It alternates numbered Arabic and English lines per Ayah.
- The existing **Alternate Arabic / English** format is now unnumbered, matching its label.
- Replaced `text-decoration` styling with background/border underlines to clear the Obsidian 1.7.4 CSS lint warning.

## 1.3.6

- Removed unused replacement-rule CSS classes and the duplicate `test:unit` npm script.

## 1.3.5

- Reverted the custom drop-down navigation changes. Access-key activation opens the native select picker again, and drop-downs use the platform arrow-key behavior.

## 1.3.4

- Access-key activation now opens a floating listbox instead of the platform select picker, so Ctrl/Alt+J/K can navigate options such as the Surah list.
- The single **Keyboard access keys** setting now controls access keys in both plugin dialogs and the All-in-one view. The separate All-in-one toggle was removed.

## 1.3.3

- Added a Tafsir book selector alongside the Tafsir provider and language selectors in both All-in-one implementations.
- Enabled Ctrl/Alt+J/K navigation for native drop-downs opened through access keys, including the Surah list.

## 1.3.2

- Added a Tafsir language selector to both All-in-one implementations. Language options stay within the selected Tafsir work.
- Restored visible access-key underlines on buttons, settings, inputs, and selects using `text-decoration-line` while keeping the community-review-safe CSS.

## 1.3.1

- Added a Tafsir provider selector to both the All-in-one dialog and the All-in-one workspace tab.
- Fixed All-in-one access keys so Alt/Option chords are captured before Obsidian's keymap instead of triggering global keybindings.
- Quran Unlocked output links now always use the `en-hilali-khan` route, regardless of the selected text provider or translation.
- HTTP failures now name the online resource and include its URL alongside the HTTP status or error code.
- Addressed Obsidian community review warnings: cross-window `instanceOf` checks, `createSpan` usage, an ignored modal promise, and the access-key underline CSS.

## 1.3.0

- Added Alt/Option access keys to the All-in-one workspace tab. While underlines are visible, access-key chords no longer trigger other keybindings.
- Added **Keyboard access keys** and **Access keys in the All-in-one view** settings. Both default to enabled and apply immediately.
- Hid the Arabic text toggle for providers that return English-only Hadith text, including Hadith API (pages.dev).
- Removed the Quranpedia Tafsir provider. Quranpedia now returns 404 for the books the plugin preferred, including its Ibn Kathir edition.
- Migrated saved settings away from the removed Tafsir provider and cleaned up unused code and constructor parameters.

## 1.2.12

- Access keys on list controls now open the native drop-down immediately, including the All-in-one fetcher's Quran, provider, translation, and Hadith book lists.

## 1.2.11

- Added Alt/Option access keys to every plugin dialog: hold the modifier to underline shortcut letters on buttons, inputs, selects, and toggles, then press the letter to focus or activate the control.
- Access-key underlines hide on modifier release, avoid AltGr and macOS Option+letter character input, reserve Alt+J/K for list navigation, and expose shortcuts through `aria-keyshortcuts`.

## 1.2.10

- Show a scrollbar in the raw Markdown preview, matching the rendered view.
- Add Ctrl+J/K and Alt+J/K navigation to provider, translation, Surah, and Hadith collection pickers.

## 1.2.9

- Preview navigation now chooses the end of the new content: left-click Next and right-click Previous jump to the top; left-click Previous and right-click Next jump to the bottom; Go jumps to the top.
- Toggling Rendered view preserves the relative scroll position so the same narration stays visible in both raw and rendered views.

## 1.2.8

- Added `docs/architecture.md`, covering the plugin's layers, fetch pipelines, provider contract, offline storage, caching, UI, testing, and release architecture.

## 1.2.7

- Provider health checks now run concurrently and report one consolidated error list naming each failed provider with its HTTP status or error code.
- Sunnah.com health is considered successful when its snapshot release page is reachable.

## 1.2.6

- Updated the Sunnah.com reader for the refreshed export, handling rows that cover numeric or lettered ranges plus slash-separated alternatives, introduction-prefixed numbers, and two-letter suffixes.

## 1.2.5

- Refreshed README and publishing documentation for the current preview controls, offline fetch-limit behavior, and Sunnah.com snapshot releases.
- Updated the plugin description to mention installed offline databases.

## 1.2.4

- Constrained and centered the desktop All-in-one fetcher with wider left and right spacing so preview text stays readable on large windows.

## 1.2.3

- Sunnah.com download prompts now resolve and download the newest published `sunnahcom-*` snapshot from GitHub instead of using a hardcoded release tag.
- Included every file from the snapshot folder in the project’s published data assets, including `convert.py` and `HadithTable.sql`.

## 1.2.2

- Rendered preview text can now be selected normally, and the rendered view shows its scrollbar.
- Right-clicking **Copy** in the preview copies without closing the window.
- Right-clicking **Decrease Range** or **Increase Range** changes the range by five steps instead of one.

## 1.2.1

- The preview **Go to** field now updates automatically to show the currently displayed Quran or Hadith reference and remains editable.
- Regular Previous/Next now advances by the visible range step (`2:2-3` → `2:3-4`, `1000-1010` → `1010-1020`), while right-click still shifts one step.
- Removed Quran, Hadith, and Tafsir fetch limits for requests served from installed offline databases and Sunnah.com (offline use).

## 1.2.0

- Added **Sunnah.com (offline use)**, a Hadith provider backed by a dated Sunnah.com export with 17 books, Arabic and English text, grading, and direct Sunnah.com links. Missing books offer a download prompt with the requested book, all books, or **No**.
- Added right-click Previous/Next in the preview to shift the whole range by one step without changing its length.
- Allowed the All-in-one fetcher tab to scroll on mobile so its Copy, Insert, Previous, and Next buttons can be reached above the floating toolbar.
- Published the `docs/` folder to the repository.

## 1.1.3

- Increased desktop bottom spacing in the All-in-one fetcher so its action buttons sit comfortably clear of the status bar.

## 1.1.2

- Removed the redundant **Cancel** button from the preview modal; use the modal close button instead.
- Added bottom safe-area spacing to the All-in-one fetcher tab so the status bar no longer overlaps or blocks its action buttons on desktop and mobile.

## 1.1.1

- Fixed the All-in-one fetcher leaf being detached during plugin unload, which could reset a moved tab to its default location.
- Addressed community review warnings: cleaned up dropdown callbacks, replaced native element creation with Obsidian helpers, removed unnecessary type assertions, and tightened Tafsir row typing.
- Removed a CSS `!important` rule and a partially supported `text-decoration-line` declaration.

## 1.1.0

- Added SVG icons to settings tabs and headings, All-in-one tabs and form labels, preview controls, and action buttons for clearer navigation.
- Reorganized the settings page into **Providers**, **Formatting**, **Text Conversions**, and **General** tabs. The tab bar wraps on narrow screens, and changing a setting keeps both the active tab and the scroll position.
- Added a workspace-tab **All-in-one fetcher** with inline Quran/Hadith provider selectors, reference controls, live preview, range navigation, rendered Markdown, and insertion into the active note.
- Added Quran and Hadith provider selectors as the first controls in the All-in-one fetcher dialog and tab. Changing a provider updates its default translation and reloads the available Hadith books.
- Added a `Go to` reference jump to preview windows and placed it on the same row as the range controls.
- Added a rendered Markdown toggle to the preview window; rendered view is now enabled by default.
- Stopped printing `Grading: Not found` when a provider or collection has no grade data; the grading line is omitted instead.
- Added a **Hadith Datasets (Hugging Face)** provider backed by the pinned `meeAtif/hadith_datasets` snapshot. It provides Arabic, English, grading, the dataset's own Sunnah.com reference link, and downloadable offline databases for six major collections.
- Changed the Quran **Line by line with numbering** range format to show all numbered Arabic Ayahs first, followed by all numbered English translations, matching the line-by-line layout instead of alternating languages per Ayah.
- Quran Project API translations now show their translator or work name instead of the language code: **The Clear Quran** (Dr. Mustafa Khattab), **Rawai Al-bayan** (Bayaan Foundation), and **Fatah Muhammad Jalandhari**.
- Added Quran footnotes for QuranEnc and Quranpedia, in addition to Quran Unlocked. The footnotes option is hidden when the selected provider does not provide footnotes.
- Removed the Kafela and Sahih al-Bukhari providers. Saved settings for either provider migrate to hadith-api.
- Removed the obsolete `Use Standard English letters for Ayah` text conversion.
- Reduced settings refreshes to a single provider-switch implementation shared by settings and commands.

## 1.0.17

- Added a Mushaf-like merged Quran range format that places each Ayah number after its Ayah text.
- Applied the standard English text conversion settings to Hadith grading text and scholar names.

## 1.0.16

- Fixed canonical Sahih Muslim references from hadith-api and Hadith JSON to use Sunnah.com by default when provider links are selected; explicit in-book references retain their provider URL.

## 1.0.15

- Fixed canonical Sahih Muslim number-letter references from hadith-api and Hadith JSON to use Sunnah.com by default, or the configured Hadith Hub link, rather than an unresolved provider link.

## 1.0.14

- Clarified missing-Hadith errors when the selected provider may not carry the requested narration.

## 1.0.13

- Added clearer missing-Hadith errors, including Sahih Muslim reference-system guidance.
- Added the Sahih Muslim in-book reference toggle for hadith-api and Hadith JSON, preserving provider links for in-book references.
- Added a Hadith JSON Ibn Majah numbering warning and default-on traditional Hadith terminology.
- Improved Hadith API English narrator line splitting and reference-modal layout.

## 1.0.12

- Fixed Hadith API narrator labels that are immediately followed by text, preserving them as a separate quoted line.

## 1.0.11

- Fixed canonical Sahih Muslim references in hadith-api and Hadith JSON, including bare number references and Hadith JSON ranges.
- Preserved Hadith API's newline-separated English narrator so it is inserted on its own quoted line.

## 1.0.10

- Fixed Sahih Muslim range retrieval when hadith-api's CDN rejects the large reference metadata file.
- Preserved Hadith Unlocked's actual unsuffixed references after its suffix-route redirects.

## 1.0.9

- Numbered and sorted the Hadith collection picker with provider-independent two-digit prefixes, keeping shared collections in the same position across providers.

## 1.0.8

- Added comma-separated Hadith references and mixed range support while preserving the requested order and duplicates.
- Standardized Sahih Muslim number-letter resolution for hadith-api and Hadith JSON, and stopped Hadith Unlocked's redirect fallback from expanding indefinitely.
- Added configurable Hadith link destinations, retaining the original provider URL by default with optional Sunnah.com and Hadith Hub links.
- Added a reminder to verify destination links point to the intended Hadith.

## 1.0.7

- Added screenshots of the main workflows to the README, including command, provider, offline database and text conversion settings.
- Added a Quran and Hadith gallery covering final output, selection, formatting and preview screens.
- Clarified the disclaimer to cover scholarly and academic use.

## 1.0.6

- Added build provenance attestations for release assets so downloads can be verified against the source repository.
- Replaced deprecated clipboard fallback code with the standard `navigator.clipboard` API.
- Removed unnecessary type assertions and unsafe `any` handling across the cache, providers, parsers, and settings.
- Replaced bare `setTimeout`, `clearTimeout`, and `requestAnimationFrame` calls with their `window` equivalents for popout-window compatibility.
- Replaced `globalThis` with the popout-aware `activeWindow` for offline database hashing.
- Updated modal callbacks to accept async handlers explicitly, removing unhandled promise warnings.
- Replaced generic `createEl` calls with Obsidian's `createDiv`/`createSpan` helpers.
- Fixed deprecated `execCommand` usage and a non-Error throw in the Hadith API provider.
- Removed unused imports and constants, fixed an unnecessary regex escape, and removed `!important` declarations from the offline filter styles.
- Documented why the imperative settings renderer remains while the plugin supports Obsidian versions before 1.13.

## 1.0.5

- Fixed Hadith Unlocked offline databases not returning Hadith content: installed books use the `book-v44` layout (`chapters[].sections[].items[]`) and are now parsed correctly, including text, isnads, titles and grades.
- Fixed offline Hadith Unlocked lookups silently returning the first Hadith when the requested reference did not match; missing Hadiths now raise a clear error.
- Added offline support for commentary collections such as Ibn Rajab's Fifty, whose entries are numbered by section.
- Offline Hadith Unlocked ranges now read the installed book once, and a small LRU cache makes repeated single fetches instant. The cache is invalidated when the database is reinstalled or removed.
- Decoded HTML entities such as `&gt;` in isnads from downloaded Hadith Unlocked books.
- Salutation conversion now replaces only the salutation words: source parentheses, brackets and quotes are preserved and no parentheses are added.
- RA conversion now preserves source enclosures and surrounding whitespace/punctuation, fixes missing spaces after converted phrases (for example `with him said`), and leaves existing Arabic RA text untouched.
- Added `salutation-conversions.md` and `ra-conversions.md` reference documents listing every supported conversion.
- Removed the fixed Hadith Unlocked offline bug from the README known-bugs list.

## 1.0.4

- Fixed some books not getting detected
- Used text field input for compatibility with mobile
- Allowed letters for Sahih Muslim (like 202a)

## 1.0.3

- Add a back action to Quran and Hadith preview modals.
- Improve Hadith JSON book and collection handling, including number validation.
- Improve cache edge case handling and text normalization.
- Mark the active provider in provider selection commands.
- Change the project license to MIT.
- Prepare automated checks and release packaging for Obsidian releases.
