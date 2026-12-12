# Quran and Hadith Fetcher

بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ

Quran and Hadith Fetcher is an Obsidian plugin that fetches Quran Ayaat and Ahadith from selectable online sources or installed offline databases. It also has additional features useful to the seeker of Islamic knowledge, such as previewing Quran/Hadith before inserting, optional offline databases, and other useful text formatting options.

| **Quran** | **Hadith** |
|---|---|
| <img width="1252" alt="image" src="https://github.com/user-attachments/assets/f69fd345-0de0-40a0-83fd-703fb97847b6" /> | <img width="1252" alt="image" src="https://github.com/user-attachments/assets/dc473118-7736-4662-bd4f-de1507981609" /> |

It supports multiple languages, translations, and Ahadith books (depending on the provider).

> Disclaimer: Please double-check the Ahadith and their respective links, and do not blindly trust this plugin or the hadith providers. You are responsible for verifying the Ahadith you fetch. Although, I have tried my best to make sure that atleast the Ahadith from the six collections are properly linked and fetched, the plugin or the hadith providers may have errors. Please feel free to inform me on this project's GitHub for any issues you face regarding this plugin. 

> ➕ Check out my other Obsidian plugin for Salah time tracking: [Salah and Hijri Times](https://community.obsidian.md/plugins/salah-hijri-times).

## Usage

Run these commands in the command palette (`Ctrl-p`)

| Command      | Description                                    |
| ------------ | ---------------------------------------------- |
| Fetch Quran  | Get Quranic Ayaat. Supports ranges like 10-15. |
| Fetch Hadith | Get Ahadith. Supports numbers, ranges, and comma-separated references. |
| All-in-one fetcher | Open the combined Quran/Hadith fetcher dialog. Quran and Hadith providers can be changed directly above the reference controls. |
| Open All-in-one fetcher in a new tab | Open the combined fetcher as a workspace tab, with the book/reference controls and live preview shown together. |

> Fetching is limited to 30 Ayaat and 15 Ahadith to prevent accidental fetches and resource usage. These can easily be modified in the settings. The limit is an online allowance: requests served from installed offline databases or provider caches may exceed the configured value, up to the fixed **500 per-fetch ceiling**. Provider range caps also apply only to online requests. Unused installed books can be unloaded from memory automatically; see **Unload unused books after**.

## Gallery

### General

| Commands | Provider Settings |
|---|---|
| <img width="350" alt="image" src="https://github.com/user-attachments/assets/26721740-3e8c-429e-9da9-ea6504e1575e" />  | <img src="https://github.com/user-attachments/assets/171d7363-8480-4ef0-ba39-e6f44c3e1653" width="350" alt="Provider Settings"> |

| Offline Databases Support | Offline Database Downloader |
|---|---|
| <img src="https://github.com/user-attachments/assets/b0f31583-5dff-4560-9b1b-58451768c5ef" width="350" alt="Offline Databases Support"> | <img width="350" alt="image" src="https://github.com/user-attachments/assets/54bf117a-e514-43a9-b114-c1ce1238fa7c" />
 |

| Text Conversions | Auto-format
|---|---|
| <img src="https://github.com/user-attachments/assets/a4db00af-44d1-490e-b05d-74ffd498aa1a" width="350" alt="Text Conversions"> | <img src="https://github.com/user-attachments/assets/a9404fcf-f0a7-4f06-af31-2a1113ac15c6" width="350" alt="Auto-format"> |



### Quran and Hadith

| **Quran** | **Hadith** |
|---|---|
| **Final Output**<br><img src="https://github.com/user-attachments/assets/3c93b6f7-20b2-4a2f-9acc-c837288da5be" width="350" alt="Final Quran Output"><br><br>**Surah List**<br><img src="https://github.com/user-attachments/assets/36376528-0191-4fc7-a997-11afb9e74094" width="350" alt="Surah List"><br><br>**Ayah Selection**<br><img src="https://github.com/user-attachments/assets/1b39ee7e-2e35-47b7-a81a-3dd86fddcf54" width="350" alt="Ayah Selection"><br><br>**Format Options**<br><img src="https://github.com/user-attachments/assets/ffbe35a4-08c3-48ef-89b4-86a7a6fc5113" width="350" alt="Quran Format Options"><br><br>**Preview**<br><img src="https://github.com/user-attachments/assets/24f28174-360e-4f73-9bcf-c9ea9a42711d" width="350" alt="Quran Preview"> | **Final Output**<br><img src="https://github.com/user-attachments/assets/967453ac-edf3-468f-a57c-3ecfd2724ecb" width="350" alt="Final Hadith Output"><br><br>**Hadith Book List**<br><img src="https://github.com/user-attachments/assets/7e3f36dd-85db-4ade-b9c9-0f2fe560b6f3" width="350" alt="Hadith Book List"><br><br>**Reference Selection**<br><img src="https://github.com/user-attachments/assets/1460148e-4b76-4ad7-84fc-6aea9c00f2e6" width="350" alt="Hadith Reference Selection"><br><br>**Format Options**<br><img src="https://github.com/user-attachments/assets/87903649-9c03-4022-bbaf-dc6e21b36601" width="350" alt="Hadith Output Options"><br><br>**Preview**<br><img src="https://github.com/user-attachments/assets/bc1b48f2-8995-45cc-b519-76ca3bf2ba5f" width="350" alt="Hadith Preview"> |

## Command: Fetch Quran

- **Select a Surah**: Choose from a conveniently sorted list.
- **Fetch Specific Ayat**: Input a single Ayah (e.g., 10) or a custom range (e.g., 10-15).
- **Customize Content**: Toggle Arabic text, English translation, embedded links, and footnotes. The footnotes option is only shown for providers that supply footnote text.
- **Adjust Layout**: Choose an Ayah formatting base — **Line by line**, **Merge Ayahs**, or **Side-by-side using tables** — then adjust that base's own sub-settings (for example Alternate/Numbering for line by line, Mushaf-like and per-block numbering for merged ayahs, or the numbering column for tables). Each base remembers its sub-choices separately.

> Tip: Use root words to get your Surah/Hadith Book more easily, like `frq` to get `025 Al-Furqaan`

## Command: Fetch Ahadith

- **Select a Hadith Book**: Choose from a list of Ahadith books (according to the provider set in settings). The list uses stable two-digit prefixes—such as `01` Bukhari and `02` Muslim—so a collection keeps the same position across providers that offer it.
- **Enter references**: Use a number (`202`), range (`202-205`), or a comma-separated combination (`202-205,300`). For Sahih Muslim, `204a` selects exactly that narration while a bare `204` expands consecutive lettered narrations when the selected provider exposes them. With hadith-api or Hadith JSON, canonical Muslim references use Sunnah.com by default, or Hadith Hub when it is selected as the Hadith link destination. Those providers can also use their internal Muslim numbering through **Use in-book reference** in the reference modal.
- **Fetch specific Ahadith**: Input a single or multiple Ahadith (e.g., `5` or `5-10`)
- **Customize Content**: Toggle Arabic text, English translation, embedded links, and Grading. Arabic is hidden for providers such as Hadith API (pages.dev) that return English-only text.

## Preview Window

After choosing output options for both the above commands, the plugin opens an editable preview. **Rendered view** is enabled by default; switch it off above the text area to edit raw Markdown. Both the raw text area and the rendered view support normal text selection and show their own scrollbars. Toggling **Rendered view** preserves the scroll position, so the same narration stays visible in both views. The preview also provides Previous/Next navigation, Decrease/Increase Range, a **Go to** reference jump, Copy, and Insert. The **Go to** box is editable and always shows the reference currently displayed, such as `2:2-3` or `1000-1010`. Left-click **Next** opens the next range at its top, while left-click **Previous** opens the previous range at its bottom; **Go** jumps to the top. Right-click **Previous** or **Next** shifts the entire selected range by one step while preserving its length, then jumps to the top or bottom respectively. Right-click **Decrease Range** or **Increase Range** changes the range by five steps. Right-click **Copy** copies without closing the preview. In the rendered preview, right-click a link to copy that link, or right-click elsewhere to copy all links as a newline-separated list. In the raw Markdown view, right-click directly on a link to copy it. The **All-in-one fetcher** commands show these controls together with the Quran or Hadith book and reference inputs, either in a dialog or in a workspace tab. Both versions also include **Tafsir provider**, **Tafsir book**, and **Tafsir language** selectors below the Ayah input for choosing the source, work, and language used when the Tafsir option is enabled; the selectors are hidden while Tafsir is off.

Lists used to choose providers, translations, Surahs, or Hadith collections support the arrow keys plus **Ctrl+J/K** and **Alt+J/K** to move the selection down or up.

### Keyboard access keys

Plugin dialogs and the All-in-one workspace tab support access-key navigation. Hold **Alt** on Windows or Linux (or **Option** on macOS) to underline the shortcut letter on buttons, fields, selects, and toggles, then press that letter to focus or activate the control. Activating a list opens its drop-down immediately. Underlines disappear when the modifier is released. Clicking blank space inside a dialog keeps the keys working by returning focus to the dialog.

On macOS, hold Option briefly before pressing the letter so native Option+letter character input is not intercepted. Access keys are disabled on mobile, and **Alt+J/K** stays reserved for suggestion-list navigation. Every control also remains reachable with Tab/Shift+Tab and Enter/Space, and assigned shortcuts are exposed to assistive technology through `aria-keyshortcuts`.

Access keys can be turned off under **Settings → General → Keyboard access keys**; this single setting controls both plugin dialogs and the All-in-one view, and is on by default.

| Action | Shortcut |
|---|---|
| Show access-key underlines | Hold **Alt** (Windows/Linux) or **Option** (macOS) |
| Activate an underlined control | Modifier + underlined letter |
| Move through a suggestion list | ArrowUp/ArrowDown, **Ctrl+J/K**, or **Alt+J/K** |
| Move between controls | Tab / Shift+Tab |
| Activate the focused control | Enter / Space |
| Close the dialog | Escape |

## Other Commands

These commands can be enabled from the settings

| Command                                                                | Description                                                                                                                                     |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `Set Hadith content provider`                                          | Select the default API or database provider used to fetch Hadith data.                                                                          |
| `Set Quran translation`                                                | Choose the preferred Quran translator or translation edition (e.g., Sahih International).                                                       |
| `Set Quran content provider`                                           | Choose the source API or data engine used for retrieving Quranic text.                                                                          |
| `Normalize all salutations to ﷺ`                                       | Convert all Prophet honorifics/salutations in the selection to the Arabic symbol ﷺ.                                                             |
| `Convert Variants of RA used for the Sahaba to رَضِيَ ٱللَّٰهُ عَنْهُ` | Standardize text variations of "RA" for Companions into Arabic (رَضِيَ ٱللَّٰهُ عَنْهُ). Also works on "May Allah be pleased with him/her/them" |
| `Check provider health`                                                | Check all configured providers concurrently and report failures with their HTTP status or error code.                                            |
| `Toggle Text Conversions`                                              | Quickly enable or disable automatic text conversions                                                                                            |
| `Manage offline databases`                                             | Open the database management modal used for downloading and removing databases for offline use.                                                 |
| `Set Quran link website`                                               | Configure the website used when embedding website link in fetched Ayaat                                                                         |
| `Set Hadith translation`                                               | Set the default translation for Hadith text.                                                                                                    |
| `Set Hadith link website`                                              | Keep the original provider URL, or choose Sunnah.com or Hadith Hub for embedded Hadith links.                                                  |
| `Set Tafsir provider`                                                  | Choose the source used for Tafsir explanations.                                                                                                |
| `Set Tafsir book`                                                      | Choose the Tafsir work used by the selected provider.                                                                                          |
| `Set Tafsir language`                                                  | Choose the language edition of the selected Tafsir work.                                                                                       |
| `Set Quran translation language`                                       | Select the primary language for Quran translations.                                                                                             |

# Settings and commands

Settings include provider and translation selection, Quran and Hadith link destinations, formatting, text conversions, range limits, cache control, idle unloading, debug mode, access-key behavior, provider health checks, offline database management, and command-palette visibility. Fetch limits apply to online requests; installed or cached results may exceed the configured value up to the fixed 500-per-fetch ceiling. Settings are grouped into **Providers**, **Formatting**, **Text Conversions**, and **General** tabs with section icons; the active tab and scroll position are preserved while changing options.

The two fetch commands, both All-in-one fetcher commands, and provider health check are enabled by default, along with salutation normalization. Other provider-selection, offline-management, and conversion commands are available in the command palette and can be enabled or disabled in **Command palette commands**.

## Providers

Quran and Hadith providers are selected independently in **Settings → Provider Settings for Quran & Hadith**. The All-in-one fetcher also lets you change the Quran, Hadith, and Tafsir providers directly from its Quran or Hadith tab. Available translations and collections depend on the selected provider. **Set Quran content provider** marks providers with a **⬇️** when every published Quran dataset for that provider is installed, or **~⬇️** when only some of them are.

**Network use:** Fetching a passage sends its selected Quran/Hadith reference and translation choice to the selected provider. Loading catalogs and installing offline databases request the rolling **data** release assets; discovery uses the static `manifest.json` rather than the GitHub REST API. Offline installs never contact provider URLs. Health checks contact each configured provider. These requests retrieve passage content, metadata, or offline data. The plugin does not send the note body. When a request fails, the notification names the online resource and includes the HTTP status or error code.

| Type   | Provider                                                            | Available data                                                                                                    |
| ------ | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Quran  | [Al Quran Cloud](https://alquran.cloud)                             | Arabic Quran text and translations discovered from its edition catalog.                                           |
| Quran  | [Quran Unlocked](https://quran.islamunlocked.com/quran)             | Arabic text and English translations listed by the provider adapter, including translation footnotes.              |
| Quran  | [Quran API](https://github.com/fawazahmed0/quran-api)               | Arabic text and translations discovered from its edition catalog.                                                 |
| Quran  | [Quran Project API](https://github.com/The-Quran-Project/Quran-API) | Arabic text and English, Bengali, and Urdu translations by The Clear Quran (Dr. Mustafa Khattab), Rawai Al-bayan (Bayaan Foundation), and Fatah Muhammad Jalandhari. |
| Quran  | [UmmahAPI](https://ummahapi.com/api/docs)                           | Arabic text and translations listed by the provider adapter.                                                      |
| Quran  | [Quranpedia](https://api.quranpedia.net/)                           | Arabic text and translations from its translation catalogue, including translation footnotes.                     |
| Quran  | [QuranEnc](https://quranenc.com/en/home)                            | Arabic text and English translations, including translation footnotes.                                           |
| Hadith | [hadith-api](https://github.com/fawazahmed0/hadith-api)             | Collections and translations from its edition catalog, with Arabic and translation editions retrieved separately. If jsDelivr refuses an edition for exceeding its 150 MB package limit, the same edition path is retried through GitHub raw. |
| Hadith | [Hadith Unlocked](https://hadithunlocked.com)                       | All 36 supported books with Arabic and English text. Every book is also published as a downloadable offline dataset. |
| Hadith | [Hadith JSON](https://github.com/AhmedBaset/hadith-json)            | 17 books from the pinned `hadith-json` v1.2.0 dataset, with Arabic and English text. Uses [Sunnah.com](https://www.sunnah.com) data (e.g., using 204a for Sahih Muslim). |
| Hadith | [Hadith Datasets (Hugging Face)](https://huggingface.co/datasets/meeAtif/hadith_datasets) | Six major books from a pinned dataset snapshot with Arabic, English, grading, and a direct Sunnah.com reference link for each Hadith. |
| Hadith | [Sunnah.com (December dataset)](https://sunnah.com) | 17 books from the newest published Sunnah.com snapshot with Arabic text, every translation column present in the snapshot (English is the default), grading, and direct Sunnah.com links. Smart Download installs each book on demand from the plugin's GitHub releases, then reads it entirely offline. |
| Hadith | [Hadith API (pages.dev)](https://hadithapi.pages.dev)               | English-only Hadith text and narrator headers from its published API endpoints.                                   |

Providers may differ in the collections, translations, grading, source links, and offline data they expose. Each provider ships a fixed local collection catalog; the Fetch Hadith book picker uses that bundled list directly and never checks online availability. The installed-book index is warmed once at startup, so the picker shows downloaded badges immediately. The plugin does not guarantee that every number exists in every provider's version of a collection; the provider response is authoritative for an individual Hadith number. If a Hadith is unavailable, the preview stays open and shows an `[!Error]` callout for that reference while any other requested Hadiths are still rendered. The error identifies the collection and reference and includes the full resource URL that was requested. For Sahih Muslim, it also reminds you to check whether canonical or in-book numbering is appropriate. While a fetch is in progress, each expanded number shows its own `> [!info] Fetching {book} {number} From {full URL}…` callout, so a range lists the exact resource for every number. Hadith JSON's Ibn Majah numbering is corrupted; use hadith-api or Hadith Unlocked for Ibn Majah. Hadith Datasets uses each row's own Sunnah.com reference link by default; choosing Sunnah.com or Hadith Hub as the Hadith link destination overrides it. Sunnah.com (December dataset) accepts combined and lettered Sunnah.com references, including numbers covered by numeric or lettered ranges, slash-separated alternatives, introduction-prefixed numbers, and two-letter suffixes; offline downloads are served from the published data release. Its translation picker lists every language column present in the installed snapshot, and English remains the default and per-row fallback for a row without the selected language. When a row has no grade in the selected language, its Arabic grade is used. Hadith Unlocked omits the “No Grade” placeholder instead of showing it as a grading. A Hadith range is previewed and fetched one number at a time, so each number resolves on its own line while Previous/Next and range controls still move the original range.

New installs use Al Quran Cloud and hadith-api. English is the default translation language; Hilali-Khan is preferred for Quran where available. Fetch options start with Arabic, English, and links enabled; Hadith grading is enabled by default. Output uses an Obsidian Quote callout unless changed in formatting settings.

> Recommended providers: `Quran Unlocked` and `Al-Quran Cloud` for Quran, and `Hadith Unlocked` then `Hadith-API` for Hadith

## Offline databases and caching

Open **Settings → Offline databases → Manage** or run **Manage offline databases** from the command palette to install or remove available datasets. The manager opens instantly with your installed databases and the catalog saved on disk; opening it does not contact GitHub. The saved catalog is reused for 30 days. A **Refresh Catalog** button fetches the newest list on demand and shows step-by-step progress inside the manager. If that request fails, the saved catalog is kept, not cleared. A catalog older than 30 days is shown immediately and refreshed in the background. If no catalog has ever been saved, installed databases are listed on their own so they remain usable. Text/JSON requests time out instead of waiting forever when the connection is unavailable. Search is fuzzy and order-independent, matching only the book label and provider/website text; descriptions are ignored. Each row shows a type icon and a `provider (Kind)` label such as `hadith-api (Hadith)`. Labels use full language names, and distinct editions that share a label include an edition identifier. A **Language** dropdown below the type filters lists only languages that have a usable edition for the selected types, shows English and native names, defaults to **All**, persists across sessions, and combines with the type filters. Language matching is exact after normalizing provider codes and full names; an edition with a missing or invalid language is omitted when a specific language is selected, and an empty result is reported explicitly instead of falling back to other languages. Offline databases are stored in the vault's Obsidian plugin data directory. Discovery uses the static `manifest.json` in the rolling GitHub **data** release (`https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases/download/data`); the plugin does not call the GitHub REST API for discovery. The data release covers all published offline dataset types—Quran, Quran translation, Hadith, and Tafsir—rather than a Hadith-only catalog. The manifest records each dataset's version, SHA-256, size, update time, and removal state. The manager shows whether a dataset is not installed, installed and up to date, has an update available, differs from the installed copy, or was removed upstream. If no catalog is available, installed databases remain usable and removable; pressing Refresh Catalog retries the network without affecting them. Offline installs use only the data release; the plugin never falls back to a provider URL. Downloads and removals show live progress notices with the source domain; successful downloads report the size and part count, and removals report the freed size. **Smart Download Databases** (on by default in **Settings → General → Offline databases**) intercepts book-oriented providers such as Hadith JSON and Hadith Datasets when a single Hadith would otherwise download the entire book over the network. It runs before the provider's generic book cache, so the download becomes a real installed database rather than a hidden cache entry. If the saved catalog has a published dataset for that book, the plugin installs it with the standard progress notice and serves the request locally; when no catalog has ever been saved, one manifest request is made and stored so later fetches stay offline. With the setting off, or when no published dataset is available, the provider keeps its normal online behavior. When a Hadith fetch fails because the online provider is unavailable-rate limits, outages, timeouts, retryable HTTP statuses, CDN refusals such as a 403, or a provider that cannot be reached-the plugin shows the error and then offers to download that book for offline use when the manifest provides it. The prompt shows the published download size. Invalid references, missing Hadith numbers, numbers the selected provider does not carry (such as `muslim:1` on a provider that lacks it), malformed responses, and client validation errors do not offer a download. If the device cannot reach the internet at all, it shows an “Internet is not reachable. Check your connection.” notification and does not offer a download. This prompt can be turned off and re-enabled in **Settings → General → Offline databases**. The available downloads are:

- **Quran API:** a complete Arabic edition and separate downloadable translation editions.
- **Quranpedia:** published JSON mushaf and translation-book datasets from the data release.
- **QuranEnc:** published JSON translation mirrors with footnotes and the JSON Arabic mirror from the data release.
- **Quran Project API:** the complete Quran with Arabic plus English, Bengali, and Urdu translations, downloaded as 114 Surah files.
- **Hadith Unlocked:** a complete JSON database for each supported collection.
- **hadith-api:** paired Arabic and English editions for collections that provide both. These are complete edition JSON files, including book and chapter metadata, not individual Hadith records.
- **Hadith JSON:** a complete book JSON file for each of its 17 supported books. Scrapped from [Sunnah.com](https://www.sunnah.com).
- **Hadith Datasets (Hugging Face):** a complete book JSON file for each of its six supported collections from the pinned `meeAtif/hadith_datasets` snapshot.
- **Tafsir API (spa5k):** every available Tafsir edition, with one JSON file per Surah.
- **Sunnah.com (December dataset):** 17 books from the newest published Sunnah.com snapshot. Smart Download installs a book automatically when it is fetched for the first time; if Smart Download is off, unavailable, or fails, the older download prompt offers just that book or all books. Choosing **No** only postpones the decision until another missing book is requested.

Where a provider has a relevant installed database, it checks local data before its runtime cache or network source. Offline coverage depends on which datasets and translations you install. If a Quran or Tafsir range is above the fetch limit and any part of it would come from the network, the error names the missing database: the Arabic Quran, the selected translation, or the selected Tafsir, with the exact name to download under **Settings → General → Offline databases**. Providers without published datasets say that no offline download is available. The plugin validates downloaded parts as JSON data and installs a database as a unit; cancelled or failed replacement keeps the prior installed copy. Gzipped JSON bundles are decompressed once during install.

Most provider result caches are bounded, in-memory caches and can be disabled in settings. A single shared cache holds at most 512 results across providers, with a 64-entry share for each provider so one provider cannot evict the rest. Hadith JSON and Hadith Datasets are book-oriented: their first online lookup for a book downloads the complete book, then keeps a bounded set in memory and a persistent copy on disk when caching is enabled. Installing that book as an offline database avoids the online download.

Parsed offline data is budgeted by estimated heap size (64 MB on desktop, 24 MB on mobile), and **Unload unused books after** under **Settings → General** (default 5 minutes, decimals allowed, `0` disables) drops installed books that have not been used for that long. The next fetch reloads them from disk; nothing is deleted. Turning off **Cache fetched content** also frees parsed offline data immediately.

## Output and text conversions

Each fetch lets you choose Arabic text, the selected translation text (the toggle is labeled with the configured translation language, such as **French Text**), links, and Hadith grading where available. Bukhari and Muslim also show a grading toggle for the default "Sahih" grade used when a provider supplies no grade, so you can hide or include that fallback. Quran ranges offer three Ayah formatting bases, each with its own sub-settings that are remembered per base. **Line by line** shows all Arabic Ayahs first and then all translation Ayahs (or, with **Alternate** on, interleaves Arabic and translation per Ayah), with an optional **Numbering** toggle that prefixes each line with its Ayah number (Arabic lines follow the Arabic-digit formatting setting; translation lines use Western digits). **Merge Ayahs** joins each block into one paragraph, with a **Mushaf-like** toggle to place each number after its Ayah instead of before it, and a **Numbering** selector — Off, Arabic numbers (Arabic-Indic digits in both blocks), English numbers (Western digits in both blocks), or Both Arabic and English numbers (Arabic-Indic digits for the Arabic block with Western digits for the translation block); this per-fetch choice governs merged output and takes precedence over the global Arabic-digit setting. **Side-by-side using tables** shows one row per Ayah with labeled columns (`Translation | Arabic`, `Translation | Arabic | #` with Arabic numbers, or `# | Translation | Arabic` with English numbers) chosen by its **Numbering** selector (Off, Arabic, or English), and drops the translation or Arabic column when that output is disabled. Quran footnotes can be included for providers that expose them: Quran Unlocked, QuranEnc, and Quranpedia. The footnotes toggle is hidden when the selected provider has no footnote data. Hadith output can separate the chain of narration (Isnaad) from the text; hadith-api English text with a colon immediately followed by text is split onto its own quoted line. Formatting settings include a default-on traditional terminology option for Sahih, Hasan, and Isnaad.

**Debug mode** is off by default at the bottom of **Settings → General**. When enabled, fetched Quran and Hadith output options show a **Debug text** toggle. With Debug text on, the output starts with a top-level `> [!Bug] Debug` callout listing the provider, resource URL, each full request URL, and the offline database ID and vault path when local data supplied the result. Quran and Tafsir ranges list every ayah under **Sources** with its `surah:ayah` label, ✅/❌ status, and 🌐 online, 💾 offline, or ⚡ cache marker. Hadith ranges build that callout progressively as each item resolves; their **Sources** list identifies each entry by collection and Hadith reference.

Text conversions run on fetched text before formatting. Settings can normalize common ﷺ salutations, convert variants of the Sahaba honorific, simplify selected transliteration marks, and apply enabled English replacement rules in their configured order. The Quran Arabic text path only applies the Arabic salutation normalization; English replacement rules are not applied to Arabic text. Conversions can be disabled with the master **Toggle Text Conversions** setting or command.

The **Normalize all salutations to ﷺ** and **Convert Variants of RA…** commands operate on the current editor selection, or on the current line when there is no selection. They do not process the entire note automatically.

Quran links use a selectable destination (Quran Unlocked, Quran.com, QuranWBW, or a custom template). Quran Unlocked links always use the canonical `en-hilali-khan` route, regardless of which provider or translation supplied the fetched text. Custom templates accept `$surah`, `$ayah`, and `$ayahlast`; `$surah` is required. Hadith links retain their provider URL by default. Choosing Sunnah.com or Hadith Hub overrides the provider URL for any Hadith provider; Hadith Datasets starts from each row's own Sunnah.com reference link. When using a destination link, verify that it opens the intended Hadith before relying on it in notes or research.

> Multiple spaces are converted into a single space automatically

> Hadith-JSON has `\n` in its texts, this is also automatically replaced by a single space.

> Warning: Text conversions may behave unexpectedly. You can always toggle them OFF in the settings.

## Publishing offline datasets

The rolling GitHub release tagged **data** is the only catalog source. Dataset files and its `manifest.json` use this stable base URL:

```text
https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases/download/data
```

`workflow_dispatch` cannot upload local files, so commit the `.json.gz` datasets under a `data/` directory on the branch you select when running the workflow. A dedicated `data-files` branch keeps large files out of `main`; the tradeoff is that the repository still stores those bytes, and branch permissions must allow the workflow to read them. Alternatively, commit them to `main` and remove them after publishing.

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

Build the manifest and upload only changed files manually:

```bash
npm run manifest:build -- --files data --metadata data/metadata.json --previous data/manifest.json --out data/manifest.json
gh release upload data data/hadith-api__bukhari__eng.json.gz data/manifest.json --clobber
```

Use the **Publish offline data** workflow with these input examples:

- One new dataset: `files = data/hadith-api__bukhari__eng.json.gz`
- Several updated datasets: `files = data/a__book.json.gz,data/b__book.json.gz`
- A whole directory: `files = data`
- Removal: `remove = hadith-api__old__eng`
- Restore a removed dataset: choose its new or existing file in `files`; version history is preserved
- Preview without uploading: leave `dry_run` enabled

The workflow downloads the current manifest, validates every path and dataset ID, computes hashes, uploads only added or changed assets plus the manifest, and prints a summary of added, updated, unchanged, and removed datasets. Removed datasets stay in the manifest as tombstones so clients can see that the dataset was withdrawn; the historical asset is not deleted.

## Development

Requirements: Node.js 22 or newer and npm.

```bash
npm ci
npm run check
npm test
npm run build
```

`npm run build` creates the Obsidian plugin bundle, `main.js`. Unit tests use TypeScript compilation and Node's built-in test runner; they do not require live provider requests. `npm run release:prepare` runs the checks and build, verifies release metadata, and copies `main.js`, `manifest.json`, and `styles.css` into the ignored `release/` directory. See [docs/architecture.md](docs/architecture.md) for the codebase structure, [docs/offline-database-architecture.md](docs/offline-database-architecture.md) for the offline database system, and [docs/PUBLISHING.md](docs/PUBLISHING.md) for plugin releases, Sunnah.com snapshot releases, and Obsidian Community submission.

## Project layout

```text
src/
  core/       Formatting, transformations, URLs, caching, HTTP, and shared helpers
  domain/     Provider-independent models and interfaces
  parsing/    Reference parsing and validation
  providers/  Quran and Hadith provider adapters and parsers
  obsidian/   Obsidian UI, settings, and Vault storage adapters
  settings/   Defaults and persisted-settings migration
  tests/      Network-free unit tests
scripts/      Release metadata, packaging, publishing, and Sunnah.com snapshot staging
scripts/tools/ Publishing manifest builder and input validation
```

The plugin uses Obsidian's APIs for HTTP and vault storage.

# License

[MIT LICENSE](LICENSE)
