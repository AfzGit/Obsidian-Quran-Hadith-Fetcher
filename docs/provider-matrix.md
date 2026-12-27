# Provider feature matrix

Side-by-side comparison of the available Quran and Hadith providers. Features
marked **Offline** can be downloaded from **Manage offline databases**; online
providers still use the shared in-memory result cache. All providers support
Quran/Hadith ranges and direct source links.

## Quran providers

| Provider | Arabic text | Translations | Footnotes | Offline downloads | Notes |
| --- | --- | --- | --- | --- | --- |
| **Tanzil** (default) | Six Arabic text types (Uthmani default) | Provider catalog from tanzil.net/trans | — | Yes — Arabic text types and translations | Choose the Arabic text under **Quran Style**; if it is not downloaded, it is fetched from tanzil.net instead of using another downloaded text. |
| **Al Quran Cloud** | Yes | Provider catalog (many languages and editions) | — | — | Individual ayah or whole-surah requests, with per-ayah caching. |
| **Quran Unlocked** | Yes | English translation catalog | Yes | — | Uses the Quran Unlocked JSON-RPC lookup service. |
| **Quran API** | Yes | Provider catalog | — | Yes — Arabic edition and published translation editions | Editions are cached per ayah. |
| **Quran Project API** | Yes | English, Bengali, and Urdu | — | Yes — complete Quran (114 Surah datasets) | Fixed translation set. |
| **UmmahAPI** | Yes | Provider catalog | — | — | Surah-level requests with in-memory caching. |
| **Quranpedia** | Yes | Provider catalog | Yes | Yes — mushaf and translation books | Installed Arabic or translation can be used independently. |
| **QuranEnc** | Yes | Provider catalog | Yes | Yes — translation mirrors and Arabic mirror | Footnote support in translation mirrors. |

## Hadith providers

| Provider | Books | Arabic | Translations | Grading | Offline downloads | Notes |
| --- | ---: | --- | --- | --- | --- | --- |
| **hadith-api** | 10 | Yes | Many languages | Yes | Yes — published Arabic/English edition pairs | **Use in-book reference** for its internal Sahih Muslim numbering; retries GitHub raw when jsDelivr blocks a large edition. |
| **Hadith Unlocked** | 36 | Yes | English | Yes | Yes — all 36 books | Muwatta Malik bare chapter numbers resolve to the first hadith of that chapter; offline grades may be sparser than online. |
| **Sunnah.com (1st Dec 2026 snapshot)** | 17 | Yes | Languages present in the installed snapshot | Yes | Yes — 17 books, with Smart Download | Fixed snapshot, not live Sunnah.com; English is the default and per-row fallback. |
| **Hadith API (pages.dev)** | 6 | — | English only | — | — | English-only provider; Nasa'i uses the hadith-api raw edition as a fallback. |
| **Sunan.io (AI Translated)** | 33 | Yes | AI-generated English and French | — | — | Sanad when provided by source XML; printed or **Harf (original)** numbering; in-memory cache only. |
| **All Hadith Books** | 17 | Yes | English | — | Yes — all 17 books | Sequential in-book numbering; the Sahih Muslim offline book includes the canonical reference crosswalk. |

## Retired providers

HadithJSON and Hadith Datasets (Hugging Face) were removed. Saved provider
selections migrate to **hadith-api**, and their old catalog entries stay hidden
from new downloads while installed copies remain removable.

## Notes

- **Books** counts are the bundled collection catalogs for each provider; not
  every provider carries every hadith number.
- **Offline downloads** depend on published datasets in the rolling `data`
  release. Availability can be checked in **Manage offline databases**.
- **Grading** means the provider supplies grade metadata; default Sahih grading
  may still be applied for Bukhari and Muslim.
- **Arabic** means the provider returns Arabic hadith text; providers without
  it hide the Arabic text option.
