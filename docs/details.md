# Details and reference

This page keeps the parts of the README that most people don't need day to day:
how each source behaves, the finer points of offline books, every formatting
choice, preview shortcuts, and how offline datasets are published. The
[README](../README.md) covers the basics.

## Providers in detail

See the [provider feature matrix](provider-matrix.md) for a side-by-side
comparison of Quran and Hadith providers.

Quran and Hadith providers are selected independently in
**Settings → Provider Settings for Quran & Hadith**. The All-in-one fetcher
also lets you change the Quran, Hadith, and Tafsir providers directly from its
Quran or Hadith tab, the Quran tab includes **Translation language** and
**Quran Translation** selectors, and the Hadith tab includes a **Hadith
translation** selector. Long translation names are trimmed in these selectors
so they do not break the layout. These update the saved translation choices for
the selected provider and apply to future fetches. Available translations and
collections depend on the selected provider. **Set Quran content provider** marks providers with a **⬇️**
when every published Quran dataset for that provider is installed, or **~⬇️**
when only some of them are.

**Network use:** Fetching a passage sends its selected Quran/Hadith reference
and translation choice to the selected provider. Loading catalogs and
installing offline databases request the rolling **data** release assets
(Tanzil datasets use the companion **data-tanzil** release) and discovery uses
the static `manifest.json` files rather than the GitHub REST API.
Offline installs never contact provider URLs. Health checks contact each
configured provider. These requests retrieve passage content, metadata, or
offline data. The plugin does not send the note body. When a request fails,
the notification names the online resource and includes the HTTP status or
error code.

Providers may differ in the collections, translations, grading, source links,
and offline data they expose. Each provider ships a fixed local collection
catalog; the Fetch Hadith book picker uses that bundled list directly and
never checks online availability. The installed-book index is warmed once at
startup, so the picker shows downloaded badges immediately. The plugin does
not guarantee that every number exists in every provider's version of a
collection; the provider response is authoritative for an individual Hadith
number. Provider-specific behavior worth knowing:

- If a Hadith is unavailable, the preview stays open and shows an `[!Error]`
  callout for that reference while any other requested Hadiths are still
  rendered. The error identifies the collection and reference and includes
  the full resource URL that was requested. For Sahih Muslim, it also
  reminds you to check whether canonical or in-book numbering is appropriate.
- While a fetch is in progress, each expanded number shows its own
  `> [!info] Fetching {book} {number} From {full URL}…` callout, so a range
  lists the exact resource for every number.
- The old HadithJSON and Hadith Datasets (Hugging Face) providers were
  removed. Saved selections for them still migrate to hadith-api, and their
  old catalog entries remain hidden from new offline downloads; previously
  installed copies can still be removed from the offline manager.
- Sunan.io (AI Translated) offers 33 books with Arabic text, AI-generated
  English and French translations (when available), and separate sanad display
  when its source XML provides one. Its **Use Harf (original) numbering** toggle switches from printed
  numbering to Harf numbering for every book; Muwatta Malik always uses Harf
  numbering because printed numbers cannot be searched on Sunan.io. Bare
  Sahih Muslim numbers expand lettered narrations from printed results
  (`204a`, `204b`, …), while Harf search returns the matching Harf entry.
  Fetched hadiths are kept only in the bounded in-memory result cache and are
  cleared when Obsidian reloads.
- All Hadith Books reads 17 books from its static JSON API one page at a time,
  or from a downloaded offline book first. Regular books use their sequential
  in-book number. Canonical Sahih Muslim references such as `204a` are mapped
  through a crosswalk before the page is fetched; the downloaded Sahih Muslim
  book includes that crosswalk for offline use.
- Sunnah.com (1st Dec 2026 snapshot) accepts combined and lettered Sunnah.com
  references, including numbers covered by numeric or lettered ranges,
  slash-separated alternatives, introduction-prefixed numbers, and
  two-letter suffixes; offline downloads are served from the published data
  release. Its translation picker lists every language column present in the
  installed snapshot, and English remains the default and per-row fallback
  for a row without the selected language. When a row has no grade in the
  selected language, its Arabic grade is used.
- Hadith Unlocked omits the “No Grade” placeholder instead of showing it as a
  grading. As of this writing, its offline database may not contain all grades
  because the online provider has grades that the offline database does not, so
  fetching from an installed offline book can return fewer grades or omit
  grading where the online fetch shows it. For Muwatta Malik, a bare number
  such as `malik:1` resolves to the first Hadith of that chapter (`malik:1-1`),
  matching the Hadith Unlocked website.
- Quick Lens hover previews keep every narration from an expanded reference,
  such as a bare Sahih Muslim number, in separate visually spaced blocks with a
  divider so consecutive callouts never blend together.
- A Hadith range is previewed and fetched one number at a time, so each
  number resolves on its own line while Previous/Next and range controls
  still move the original range.
- For Sahih Muslim, `204a` selects exactly that narration while a bare `204`
  expands consecutive lettered narrations when the selected provider exposes
  them. With hadith-api, canonical Muslim references use Sunnah.com by
  default, or Hadith Hub when it is selected as the Hadith link destination.
  It can also use its internal Muslim numbering through **Use in-book
  reference** in the reference modal. With Sunan.io, **Use Harf (original)
  numbering** selects Harf numbering instead of printed numbering.
- The Fetch Hadith book list uses stable two-digit prefixes — such as `01`
  Bukhari and `02` Muslim — so a collection keeps the same position across
  providers that offer it.
- Arabic text is hidden for providers such as Hadith API (pages.dev) that
  return English-only text.
- If jsDelivr refuses a hadith-api edition for exceeding its 150 MB package
  limit, the same edition path is retried through GitHub raw.
- **Tanzil** provides the six Arabic Quran text types from
  [tanzil.net](https://tanzil.net/download/) — Uthmani (the default and
  recommended choice), Uthmani Minimal, Simple, Simple Minimal, Simple Clean,
  and Simple Plain — together with the translations listed at
  [tanzil.net/trans](https://tanzil.net/trans/). Choose the Arabic text under
  **Settings → Providers → Quran Style**. Each Arabic text and each
  translation can be installed from **Manage offline databases**. The selected
  Arabic text is used from its offline copy when downloaded; if the selected
  Arabic text is not downloaded, it is fetched from tanzil.net instead of
  substituting another downloaded Tanzil Arabic text. A missing selected
  translation is also fetched from tanzil.net.

Each provider section under **Settings → Providers** also has a download row
for the current selection: download the selected Quran provider's Arabic text
and translation, the complete Hadith catalog of the selected provider in the
selected language, or the selected Tafsir. The row updates when provider settings change, shows Reinstall and Remove
buttons once installed, and has a **View Downloaded/Missing files** button
listing what is downloaded and what is missing.

New installs use Tanzil and hadith-api. English is the default
translation language; Hilali & Khan (`en.hilali`) is preferred for Quran where available.
Fetch options start with Arabic, English, and links enabled; Hadith grading
is enabled by default. Output uses an Obsidian Quote callout unless changed
in formatting settings.

## Offline books and caching

Open **Settings → Offline databases → Manage** or run **Manage offline
databases** from the command palette to install or remove available datasets.
The manager opens instantly with your installed databases and the catalog
saved on disk; opening it does not contact GitHub. The saved catalog is
reused for 30 days, but after each plugin update it refreshes automatically in
the background so new offline datasets appear without manual action. The
manager shows when the catalog was last checked, the total storage used by
downloaded databases, an **Update all** button for datasets with available
updates, and a **Refresh Catalog** button that fetches the newest list on
demand with step-by-step progress. If a refresh request fails, the saved
catalog is kept, not cleared. A catalog older than 30 days
is shown immediately and refreshed in the background. If no catalog has ever
been saved, installed databases are listed on their own so they remain
usable. Text/JSON requests time out instead of waiting forever when the
connection is unavailable. Search is fuzzy and order-independent, matching
only the book label and provider/website text (Arabic roots match across
scripts — for example, فرق or frq finds Al-Furqan); descriptions are ignored.
Each row shows a type icon and a `provider (Kind)` label such as
`hadith-api (Hadith)`. Labels use full language names, and distinct editions
that share a label include an edition identifier. A **Language** dropdown
below the type filters lists only languages that have a usable edition for
the selected types, shows English and native names, defaults to **All**,
persists across sessions, and combines with the type filters. Language
matching is exact after normalizing provider codes and full names; an
edition with a missing or invalid language is omitted when a specific
language is selected, and an empty result is reported explicitly instead of
falling back to other languages.

Offline databases are stored in the vault's Obsidian plugin data directory.
Discovery uses the static `manifest.json` in the rolling GitHub **data**
release (`https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases/download/data`);
the plugin does not call the GitHub REST API for discovery. The data release
covers all published offline dataset types — Quran, Quran translation,
Hadith, and Tafsir — rather than a Hadith-only catalog. The manifest records
each dataset's version, SHA-256, size, update time, and removal state. The
manager shows whether a dataset is not installed, installed and up to date,
has an update available, differs from the installed copy, or was removed
upstream. The **View Downloaded/Missing files** window lets you search the list
and download, reinstall, or delete individual files without changing all of
them. If no catalog is available, installed databases remain usable and
removable; pressing Refresh Catalog retries the network without affecting
them. Offline installs use only the data release; the plugin never falls
back to a provider URL. Downloads and removals show live progress notices
with the source domain; successful downloads report the size and part count,
and removals report the freed size.

**Smart Download Databases** (on by default in **Settings → General →
Offline databases**) intercepts book-oriented providers such as Sunnah.com
when a single Hadith would otherwise need a manual book download. It runs
before the provider's generic book cache, so the download becomes a real
installed database rather than a hidden cache entry. If the saved catalog has
a published dataset for that book, the plugin installs it with the standard
progress notice and serves the request locally; when no catalog has ever been
saved, one manifest request is made and stored so later fetches stay offline.
With the setting off, or when no published dataset is available, the provider
keeps its normal online behavior.

When a Hadith fetch fails because the online provider is unavailable — rate
limits, outages, timeouts, retryable HTTP statuses, CDN refusals such as a
403, or a provider that cannot be reached — the plugin shows the error, which
now also suggests trying again later, choosing an offline database, or
switching provider, and then offers to download that book for offline use when
the manifest provides it. Provider fallback failures such as the hadith-api
package-size mirror error and Tafsir API fallback include the same guidance. The prompt shows the published download size. Invalid references,
missing Hadith numbers, numbers the selected provider does not carry (such
as `muslim:1` on a provider that lacks it), malformed responses, and client
validation errors do not offer a download. If the device cannot reach the
internet at all, it shows an “Internet is not reachable. Check your
connection.” notification and does not offer a download. This prompt can be
turned off and re-enabled in **Settings → General → Offline databases**.

The available downloads are:

- **Quran API:** a complete Arabic edition and separate downloadable
  translation editions.
- **Quranpedia:** published JSON mushaf and translation-book datasets from
  the data release.
- **QuranEnc:** published JSON translation mirrors with footnotes and the
  JSON Arabic mirror from the data release.
- **Quran Project API:** the complete Quran with Arabic plus English,
  Bengali, and Urdu translations, downloaded as 114 Surah files.
- **Tanzil:** the six Arabic Quran text types (Uthmani recommended) and the
  translations listed on tanzil.net/trans, each as its own offline dataset.
- **Hadith Unlocked:** a complete JSON database for each supported
  collection.
- **hadith-api:** paired Arabic and English editions for collections that
  provide both. These are complete edition JSON files, including book and
  chapter metadata, not individual Hadith records.
- **Tafsir API (spa5k):** every available Tafsir edition, with one JSON file
  per Surah.
- **Sunnah.com (1st Dec 2026 snapshot):** 17 books converted from a published
  Sunnah.com snapshot as prebuilt offline datasets distributed through the
  data release manifest. Smart Download installs a book automatically when it
  is fetched for the first time; if Smart Download is off, unavailable, or
  fails, the older download prompt offers just that book or all books.
  Choosing **No** only postpones the decision until another missing book is
  requested. The newest `sunnahcom-*` snapshot release supplies snapshot
  metadata for health checks and prompts; it is not the offline install source.
- **All Hadith Books:** all 17 collections with Arabic and English text; the
  Sahih Muslim dataset also includes the canonical reference crosswalk.
  Downloaded books are used before the network. Sunan.io has no offline
  downloads and no disk cache.

Where a provider has a relevant installed database, it checks local data
before its runtime cache or network source. Offline coverage depends on
which datasets and translations you install. If a Quran or Tafsir range is
above the fetch limit and any part of it would come from the network, the
error names the missing database: the Arabic Quran, the selected
translation, or the selected Tafsir, with the exact name to download under
**Settings → General → Offline databases**. Providers without published
datasets say that no offline download is available. The plugin validates
downloaded parts as JSON data and installs a database as a unit; cancelled
or failed replacement keeps the prior installed copy. Gzipped JSON bundles
are decompressed once during install.

Fetch limits are an online allowance: requests served from installed offline
databases or provider caches may exceed the configured value, up to the fixed
**500 per-fetch ceiling**, and provider range caps likewise apply only to
online requests.

Most provider result caches are bounded, in-memory caches and can be
disabled in settings. A single shared cache holds at most 512 results across
providers, with a 64-entry share for each provider so one provider cannot
evict the rest. Sunan.io uses this same in-memory cache and writes no fetched
results to disk. Sunnah.com is book-oriented: its first lookup for a book uses
Smart Download, keeps a bounded set in memory, and serves the installed book
locally. Installing that book as an offline database avoids the online
download.

Parsed offline data is budgeted by estimated heap size (64 MB on desktop,
24 MB on mobile), and **Unload unused books after** under **Settings →
General** (default 5 minutes, decimals allowed, `0` disables) drops
installed books that have not been used for that long. The next fetch reloads
them from disk; nothing is deleted. Turning off **Cache fetched content**
also frees parsed offline data immediately.

## Output, formatting, and text conversions

Each fetch lets you choose Arabic text, the selected translation text (the
toggle is labeled with the configured translation language, such as **French
Text**), links, and Hadith grading where available. Bukhari and Muslim also
show a grading toggle for the default "Sahih" grade used when a provider
supplies no grade, so you can hide or include that fallback. Quran ranges
offer three Ayah formatting bases, each with its own sub-settings that are
remembered per base. **Line by line** shows all Arabic Ayahs first and then
all translation Ayahs (or, with **Alternate** on, interleaves Arabic and
translation per Ayah), with an optional **Numbering** toggle that prefixes
each line with its Ayah number (Arabic lines follow the Arabic-digit
formatting setting; translation lines use Western digits). **Merge Ayahs**
joins each block into one paragraph, with a **Mushaf-like** toggle to place
each number after its Ayah instead of before it, and a **Numbering**
selector — Off, Arabic numbers (Arabic-Indic digits in both blocks), English
numbers (Western digits in both blocks), or Both Arabic and English numbers
(Arabic-Indic digits for the Arabic block with Western digits for the
translation block); this per-fetch choice governs merged output and takes
precedence over the global Arabic-digit setting. **Side-by-side using
tables** shows one row per Ayah with labeled columns (`Translation | Arabic`,
`Translation | Arabic | #` with Arabic numbers, or `# | Translation |
Arabic` with English numbers) chosen by its **Numbering** selector (Off,
Arabic, or English), and drops the translation or Arabic column when that
output is disabled. Quran footnotes can be included for providers that
expose them: Quran Unlocked, QuranEnc, and Quranpedia. The footnotes toggle
is hidden when the selected provider has no footnote data. Hadith output can
separate the chain of narration (Isnaad) from the text; hadith-api English
text with a colon immediately followed by text is split onto its own quoted
line. Formatting settings include a default-on traditional terminology
option for Sahih, Hasan, and Isnaad. When consecutive Ayahs share the same
Tafsir explanation, it is shown once under a range label such as
`2:255-256` instead of repeating the same text for every Ayah; an
explanation that changes between Ayahs gets its own heading.

**Debug mode** is off by default at the bottom of **Settings → General**.
The **Toggle Debug Mode** command can switch it on or off once enabled under
**Command palette commands**; it is hidden by default. When enabled, fetched Quran and Hadith output options show a **Debug text**
toggle. With Debug text on, the output starts with a top-level
`> [!Bug] Debug` callout listing the provider, resource URL, each full
request URL, and the offline database ID and vault path when local data
supplied the result. Quran and Tafsir ranges list every ayah under
**Sources** with its `surah:ayah` label, ✅/❌ status, and 🌐 online, 💾
offline, or ⚡ cache marker. Hadith ranges build that callout progressively
as each item resolves; their **Sources** list identifies each entry by
collection and Hadith reference. While Debug mode is enabled, hovering over a
rendered callout shows its raw, unconverted, unformatted provider text in a
tooltip, and the preview right-click menu adds **Copy raw callout** for copying
that raw text. At the bottom of **Settings → General → Other**, **Backup and
restore settings** exports every plugin setting to a JSON file or imports a
previous backup, and **Reset section to defaults** resets chosen settings
sections (or everything) to their original defaults. Downloaded offline
databases are not removed by a reset.

Text conversions run on fetched text before formatting. Settings can
normalize common ﷺ salutations, convert variants of the Sahaba honorific,
simplify selected transliteration marks, and apply enabled English
replacement rules in their configured order. The Quran Arabic text path only
applies the Arabic salutation normalization; English replacement rules are
not applied to Arabic text. Conversions can be disabled with the master
**Toggle Text Conversions** setting or command.

The **Normalize all salutations to ﷺ** and **Convert Variants of RA…**
commands operate on the current editor selection, or on the current line
when there is no selection. They do not process the entire note
automatically.

Quran links use a selectable destination (Quran Unlocked, Quran.com,
QuranWBW, or a custom template). Quran Unlocked links always use the
canonical `en-hilali-khan` route, regardless of which provider or
translation supplied the fetched text. Custom templates accept `$surah`,
`$ayah`, and `$ayahlast`; `$surah` is required. Hadith links retain their
provider URL by default. Choosing Sunnah.com or Hadith Hub overrides the
provider URL for any Hadith provider. When using a destination link, verify
that it opens the intended Hadith before relying on it in notes or research.

> Multiple spaces are converted into a single space automatically

> Warning: Text conversions may behave unexpectedly. You can always toggle
> them OFF in the settings.

## Preview window and keyboard details

After choosing output options for both the above commands, the plugin opens
an editable preview. **Rendered view** is enabled by default; switch it off
above the text area to edit raw Markdown. Both the raw text area and the
rendered view support normal text selection and show their own scrollbars.
Toggling **Rendered view** preserves the scroll position, so the same
narration stays visible in both views. The preview also provides
Previous/Next navigation, Decrease/Increase Range, a **Go to** reference
jump, Copy, and Insert. The **Go to** box is editable and always shows the
reference currently displayed, such as `2:2-3` or `1000-1010`. Left-click
**Next** opens the next range at its top, while left-click **Previous**
opens the previous range at its bottom; **Go** jumps to the top. Right-click
**Previous** or **Next** shifts the entire selected range by one step while
preserving its length, then jumps to the top or bottom respectively.
Right-click **Decrease Range** or **Increase Range** changes the range by
five steps. **Copy button Behavior** under **Settings → Formatting** controls
how the copy button in the preview modal acts: **Default (Copy with Callout)**
copies the Markdown as-is, **Copy without callout** strips callouts, quote
markers, links, and other Markdown so the text pastes cleanly into plain-text
apps, **Right-click to copy without callout** makes right-clicking Copy strip
the formatting without closing the preview, and **Add new Copy (clean) button
to copy without callout** keeps normal Copy and adds a separate clean-copy
button. Clean copies keep text content while removing markup, turning
tables into tab-separated text. Right-clicking the regular Copy button copies
without closing the preview. The preview context menu's first **Copy** item
copies a link when opened over one, otherwise a level 1 callout, or the full
preview; see the context-menu details below. The **Repeat Last Fetch** command
repeats the most recent Quran, Hadith, or selected-reference fetch with the
same reference and options in the preview, even when the previous command
inserted selected references directly; it asks you to open a note when none is
active.
The **All-in-one fetcher** commands show these controls
together with the Quran or Hadith book and reference inputs, either in a
dialog or in a workspace tab. Both versions include **Translation language**
and **Quran Translation** selectors in the Quran tab and a **Hadith
translation** selector in the Hadith tab, plus **Tafsir provider**,
**Tafsir book**, and **Tafsir language** selectors below the Ayah input for
choosing the source, work, and language used when the Tafsir option is enabled;
the Tafsir selectors are hidden while Tafsir is off. Each output option and its
dropdown settings show a leading SVG icon, as do the settings rows across all
settings tabs. The **All-in-one fetcher** command stays in the command palette
when no note is open, like **Fetch Quran** and **Fetch Hadith**, and asks you
to open a note when run.

On narrow windows and touch devices, preview buttons collapse to icon-only
controls with wider tap targets and larger icons so the Copy, Insert, Back,
range, and navigation buttons remain easy to tap. Each icon keeps an accessible
label and title. Settings tabs fill the available horizontal space on mobile.

Right-clicking inside the preview modal or the All-in-one workspace preview opens a context menu. **Copy** comes first;
on a callout it copies that whole top-level (level 1) callout, on a link it
copies the link, and elsewhere it copies the preview. After a separator,
range fetches show **Decrement Start**, **Increment Start**, **Decrement End**,
and **Increment End**, each refetching the adjusted range; single-callout
fetches show **Previous** and **Next** instead. A second separator precedes
checkboxes for the available output options (such as Arabic text, English
text, Grading, Insert link, Footnotes, Tafsir, and Debug text); toggling any
option refetches the current reference with the new choice.

Under **Settings → General**, **Preview scroll/swipe gestures** is off by
default. When enabled, extra options appear: **Top scroll/swipe fetch** is on
by default, **Bottom scroll/swipe fetch** is off by default because it can
cause annoyances if the user doesn’t know how this feature works, and
**Maintain range length** is off by default. The same gestures work in the
preview modal and in the preview panel of the All-in-one workspace tab.

With the top option on, scrolling up after reaching the top of a preview—or
releasing a downward swipe there—fetches the previous Ayah or Hadith, or
decrements the start of a range. Enabling **Maintain range length** instead
shifts both the range start and end by one step when scrolling or swiping at
either edge, keeping the range the same length. With the bottom option on, scrolling down
after reaching the bottom—or releasing an upward swipe there—fetches the next
Ayah or Hadith, or increments the end of a range. After either gesture fetches,
the preview jumps to the top for a top-edge fetch or the bottom for a
bottom-edge fetch. Swipe actions run only when the finger is released, never
mid-swipe. Wheel scrolling runs immediately for each discrete physical scroll event and
fetches once per physical scroll, so an OS setting such as 10 lines per scroll
notch changes how far that scroll moves without turning it into ten fetches.
A continuous scroll that merely reaches the edge does not fetch there: let the
scroll pause briefly, then scroll again at the edge. Swipes likewise start at
the edge before pulling past it; a swipe that only reaches the edge does not
trigger on release.

**Quick Lens: Fetch and Preview the Selected References** uses the same preview for every
reference found in the selection or current line. When a selection mixes
Qur'an and Hadith, navigation controls such as Go to, Previous/Next, range
controls, and Back are disabled while Copy and Insert remain available.
**Quick Lens: Directly Fetch and Insert Selected References** skips the preview and
applies the insertion rules described in [selected references](selected-references.md).

**Quick Lens Lookup** has its own **Quick Lens** settings tab with separate
controls: enable or disable it, choose the modifier key (`Only by command`,
`Ctrl`, `Alt`, or `Alt + Ctrl`), choose the action (`Preview` or `Insert`),
and toggle **Hover preview** (on by default). `Only by command` and
`Alt + Ctrl` always use Preview and hide the Action setting. While Quick Lens
is enabled, holding the chosen modifier underlines and highlights recognized
references in the editor and Reading view. The **Quick Lens: Toggle Quick Lens Lookup**
command separately turns persistent highlighting on or off; it does not change
the settings toggle. The main
reference forms are `1:1` for Qur'an and `H1:1` for Hadith by book index;
named forms such as `bukhari:1` are optional advanced aliases. Clicking a
highlighted reference previews or inserts it using the same preview,
formatting, and replace-line/insert-below behavior as the selected-reference
commands, while the cursor shows a loading indicator until the fetch finishes.
Only clicks on the highlighted span trigger Quick Lens; the highlight extends
around the reference over up to two surrounding spaces without underlining
nearby text, and references inside Markdown links are not highlighted. In
Reading view, references split across rendered inline text segments—including
ranges such as `Bqr:2-30`—are still recognized. Highlighting also works inside
rendered callouts and embedded notes, including content loaded after the note
opens, and clears again when the modifier key is released or persistent
highlighting is turned off.
With **Hover preview** on, holding the chosen modifier (or toggling Quick Lens
on) and resting the pointer on a highlight shows a floating preview popover,
like Obsidian's internal-link page previews. Move into the popover to read or
scroll it, or move away to close it. Turning **Hover preview** off disables the
popover and restores a simple hover tooltip such as **Click to preview Sahih
Al-Bukhari:1** or **Click to insert Surah Al-Baqarah, 2:255**.

Quick Lens **Appearances** settings sit below a divider in the Quick Lens tab
and let you customize **Recognized text color** (unset by default, inheriting
the Obsidian theme), **Underline** (on by default), **Bold** (off), and
**Background** (on by default). Colors can be reset with a reset icon;
underline inherits the text color and there is no separate underline color.
When the **Quick Lens: Toggle Quick Lens Lookup** command is on, a colored magnifying-glass
icon appears in the status bar; holding the modifier alone never shows it.
Clicking the icon asks whether to turn off persistent highlighting, which
leaves the Quick Lens Lookup settings toggle and modifier behavior unchanged.


The separate **Edit Surah Aliases** and **Edit Hadith Aliases** rows open the
editable alias tables, and **Reference aliases JSON** below them imports or
exports both tables together. Each row has the name, assigned aliases, and an
**Edit** button. **Reset** beside **Edit Surah Aliases** or **Edit Hadith
Aliases** restores that table's aliases to the bundled defaults without
changing the other table. Hadith rows are sorted by **Hadith Index**, starting with
Sahih Al-Bukhari, Sahih Muslim, Sunan An-Nasa'i, and continuing in the same
order used by `H1:1`, `H2:1`, and the Hadith book list. Conflicts are
highlighted red with a hover explanation. The edit modal lets you add aliases
as a list with **Add alias**, pressing Enter creates the next input for
continuous entry, and comma-separated input is normalized to clean
`alias, alias` form. Tick **Regex** beside an input to add it as a
regular-expression alias instead of a literal alias; regex aliases are shown
as `/pattern/`, exported under `regexAliases`, and must match the complete
clean word before `:`—spaces, quotes, and other symbols break the match.
Regex rows include a comma-separated test-word box that turns green or red
without saving the test words. Previous/Next moves between entries without
leaving the editor. See [Reference detection](reference-detection.md) for the
full alias table, priority rules, and examples.

Lists used to choose providers, translations, Surahs, or Hadith collections
support the arrow keys plus **Ctrl+J/K** and **Alt+J/K** to move the
selection down or up.

Plugin dialogs and the All-in-one workspace tab support access-key
navigation. Hold **Alt** on Windows or Linux (or **Option** on macOS) to
underline the shortcut letter on buttons, fields, selects, and toggles, then
press that letter to focus or activate the control. Activating a list opens
its drop-down immediately. Underlines disappear when the modifier is
released. Clicking blank space inside a dialog keeps the keys working by
returning focus to the dialog.

On macOS, hold Option briefly before pressing the letter so native
Option+letter character input is not intercepted. Access keys are disabled
on mobile, and **Alt+J/K** stays reserved for suggestion-list navigation.
Every control also remains reachable with Tab/Shift+Tab and Enter/Space, and
assigned shortcuts are exposed to assistive technology through
`aria-keyshortcuts`.

Access keys can be turned off under **Settings → General → Keyboard access
keys**; this single setting controls both plugin dialogs and the All-in-one
view, and is on by default.

## Publishing offline datasets

The rolling GitHub release tagged **data** is the only catalog source.
Dataset files and its `manifest.json` use this stable base URL:

```text
https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases/download/data
```

`workflow_dispatch` cannot upload local files, so commit the `.json.gz`
datasets under a `data/` directory on the branch you select when running the
workflow. A dedicated `data-files` branch keeps large files out of `main`;
the tradeoff is that the repository still stores those bytes, and branch
permissions must allow the workflow to read them. Alternatively, commit them
to `main` and remove them after publishing.

The optional `data/metadata.json` maps dataset IDs to display metadata:

```json
{
  "hadith-api__bukhari__eng": {
    "providerId": "hadith-api",
    "kind": "hadith",
    "label": "Sahih Al-Bukhari — English",
    "description": "Arabic and English full edition for offline use.",
    "categories": ["hadith"],
    "languages": ["ar", "en"]
  }
}
```

Build the manifest and upload only changed files manually. The npm script
compiles `dist-test/` first; running the underlying script directly requires
that compiled output and prints a reminder if it is missing. Omit `--previous`
on the first publish and omit `--metadata` if you do not have a metadata file;
any optional path that is supplied must exist:

```bash
# First publish
npm run manifest:build -- --files data --out data/manifest.json

# Later update (include only optional paths that exist)
npm run manifest:build -- --files data --metadata data/metadata.json --previous data/manifest.json --out data/manifest.json

# Upload dataset assets first, then manifest.json last
gh release upload data data/hadith-api__bukhari__eng.json.gz --clobber
gh release upload data data/manifest.json --clobber
```

Large catalogs can spill into companion release tags such as `data-tanzil`
when the rolling `data` release approaches GitHub's 1000-asset limit. The
plugin reads the extra release manifest automatically for new datasets while
older plugin versions keep seeing only the main `data` catalog. To publish
there with the CLI, add `--tag data-tanzil` (`scripts/publish-data.mjs` accepts
only `data` and `data-tanzil`), or choose `data-tanzil` in the workflow's
`tag` input.

Tanzil raw `surah|ayah|text` files can be converted into plugin offline
bundles and their metadata with:

```bash
node scripts/build-tanzil-data.mjs --quran-dir <folder> --translations-dir <folder> --out tmp/tanzil-data
npm run data:publish -- --tag data-tanzil --files tmp/tanzil-data --metadata tmp/tanzil-data/metadata.json --dry-run
```

The Sunnah.com snapshot export can be converted into installable offline
bundles after staging it under stable asset names:

```bash
node scripts/stage-sunnahcom.mjs SunnahCom-2026-12-01
node scripts/build-sunnahcom-data.mjs --source release-sunnahcom --out tmp/sunnahcom-data
npm run data:publish -- --files tmp/sunnahcom-data --metadata tmp/sunnahcom-data/metadata.json --dry-run
```

Use the **Publish offline data** workflow with these input examples:

- Tag: `data` (default), or `data-tanzil` for Tanzil companion datasets
- One new dataset: `files = data/hadith-api__bukhari__eng.json.gz`
- Several updated datasets: `files = data/a__book.json.gz,data/b__book.json.gz`
- A whole directory: `files = data`
- Removal: `remove = hadith-api__old__eng`
- Restore a removed dataset: choose its new or existing file in `files`;
  version history is preserved
- Preview without uploading: leave `dry_run` enabled

The workflow downloads the current manifest, validates every path and
dataset ID, computes hashes, uploads only added or changed assets plus the
manifest (dataset assets first, manifest last), and prints a summary of added,
updated, unchanged, and removed datasets. Removed datasets stay in the manifest
as tombstones so clients can see that the dataset was withdrawn; the historical
asset is not deleted. `publish-data.mjs` refuses to replace a missing manifest
in an existing release unless `--allow-new-manifest` is passed.

## Project layout

```text
src/
  core/       Formatting, transformations, URLs, caching, HTTP, and shared helpers
  domain/     Provider-independent models and interfaces
  parsing/    Reference parsing and validation
  providers/  Quran and Hadith provider adapters and parsers; shared helpers in shared.ts and books.ts
  obsidian/   Obsidian UI, settings, and Vault storage adapters; shared UI builders in ui.ts,
              all-in-one-shared.ts, and preview-ui.ts
  settings/   Defaults and persisted-settings migration
  tests/      Network-free unit tests
scripts/      Release metadata, packaging, publishing, Tanzil conversion, and Sunnah.com snapshot staging/conversion
scripts/tools/ Publishing manifest builder, input validation, CLI helpers, and atomic output helpers
```

The plugin uses Obsidian's APIs for HTTP and vault storage.
