# Quran and Hadith Fetcher

بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ

This small plugin brings Quran Ayahs, Tafsir, and Hadith into your notes. You pick what you want, look at it first, and only then does it land in your note. It can fetch from the internet, or from books you have downloaded onto your device, so it also works with no connection.

| **Quran**                                                                                                              | **Hadith**                                                                                                             |
|------------------------------------------------------------------------------------------------------------------------|------------------------------------------------------------------------------------------------------------------------|
| <img width="1252" alt="image" src="https://github.com/user-attachments/assets/f69fd345-0de0-40a0-83fd-703fb97847b6" /> | <img width="1252" alt="image" src="https://github.com/user-attachments/assets/dc473118-7736-4662-bd4f-de1507981609" /> |

It works in many languages, with many translations and hadith books, depending on the source you choose.

📺 Video Showcase: 

https://github.com/user-attachments/assets/dffd3c0a-b3ad-467b-9e7b-d2fd69dc65e3

> Video sped up and compressed to fit GitHub's 10mb limit. You can see the full video here: [HD Version Download](https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases/download/%23showcase/Sequence.01.mp4)

> Please double-check every hadith and its link before relying on it. This plugin and the sources it talks to can make mistakes, and checking is up to you. If something looks wrong, please report it on this project's GitHub page.

> ➕ I also made a plugin for prayer times: [Salah and Hijri Times](https://community.obsidian.md/plugins/salah-hijri-times).

## Start here

Press `Ctrl+P` (or `Cmd+P` on a Mac) and run one of these:

| Command                         | Description                                                                                              |
|---------------------------------|----------------------------------------------------------------------------------------------------------|
| Fetch Quran                     | Bring in Quran Ayahs. Ranges like `10-15` work too.                                                      |
| Fetch Hadith                    | Bring in hadith. Single numbers, ranges, and lists like `202-205,300` work.                              |
| Repeat Last Fetch               | Repeat your most recent fetch with the same reference and options.                                       |
| Quick Lens: Fetch and Preview the Selected References | Find references in your selection (or current line) and preview all of them together. [Syntax and insertion rules](docs/selected-references.md). |
| Quick Lens: Directly Fetch and Insert Selected References | Find references in your selection (or current line) and insert their callouts directly using the [insertion rules](docs/selected-references.md). |
| All-in-one fetcher              | Quran and Hadith together in one window. You can switch sources right there, above the Ayah/book fields. |
| All-in-one fetcher in a new tab | The same thing, but it stays open as a tab beside your notes, with the preview visible while you work.   |

To stop accidents, one online fetch brings in at most 30 Ayahs or 15 hadith by default. You can change that in settings. Ayahs and hadith that are already saved on your device don't count the same way — they can go up to 500 in one fetch.

## How a Fetch Works

1. **Pick a surah or a hadith book.** Typing part of the name is enough, and root letters work too — type `frq` and you get `025 Al-Furqaan`.
2. **Type what you want:** one Ayah or hadith (`10`), a range (`10-15`), or a list (`202-205,300`).
3. **Choose what to show:** Arabic text, translation, links, and — when the source has them — footnotes for Quran and grading for hadith.
4. **Choose how Ayahs are laid out** (see below).
5. **Look at the preview, then Copy or Insert** into your note.

## Gallery

### General

| Commands                                                                                                              | Provider Settings                                                                                                               |
|-----------------------------------------------------------------------------------------------------------------------|---------------------------------------------------------------------------------------------------------------------------------|
| <img width="350" alt="image" src="https://github.com/user-attachments/assets/26721740-3e8c-429e-9da9-ea6504e1575e" /> | <img src="https://github.com/user-attachments/assets/171d7363-8480-4ef0-ba39-e6f44c3e1653" width="350" alt="Provider Settings"> |

| Offline Databases Support                                                                                                               | Offline Database Downloader                                                                                           |
|-----------------------------------------------------------------------------------------------------------------------------------------|-----------------------------------------------------------------------------------------------------------------------|
| <img src="https://github.com/user-attachments/assets/b0f31583-5dff-4560-9b1b-58451768c5ef" width="350" alt="Offline Databases Support"> | <img width="350" alt="image" src="https://github.com/user-attachments/assets/54bf117a-e514-43a9-b114-c1ce1238fa7c" /> |
|                                                                                                                                         |                                                                                                                       |

| Text Conversions                                                                                                               | Auto-format                                                                                                               |
|--------------------------------------------------------------------------------------------------------------------------------|---------------------------------------------------------------------------------------------------------------------------|
| <img src="https://github.com/user-attachments/assets/a4db00af-44d1-490e-b05d-74ffd498aa1a" width="350" alt="Text Conversions"> | <img src="https://github.com/user-attachments/assets/a9404fcf-f0a7-4f06-af31-2a1113ac15c6" width="350" alt="Auto-format"> |

### Quran and Hadith

| **Quran**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | **Hadith**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
|------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| **Final Output**<br><img src="https://github.com/user-attachments/assets/3c93b6f7-20b2-4a2f-9acc-c837288da5be" width="350" alt="Final Quran Output"><br><br>**Surah List**<br><img src="https://github.com/user-attachments/assets/36376528-0191-4fc7-a997-11afb9e74094" width="350" alt="Surah List"><br><br>**Ayah Selection**<br><img src="https://github.com/user-attachments/assets/1b39ee7e-2e35-47b7-a81a-3dd86fddcf54" width="350" alt="Ayah Selection"><br><br>**Format Options**<br><img src="https://github.com/user-attachments/assets/ffbe35a4-08c3-48ef-89b4-86a7a6fc5113" width="350" alt="Quran Format Options"><br><br>**Preview**<br><img src="https://github.com/user-attachments/assets/24f28174-360e-4f73-9bcf-c9ea9a42711d" width="350" alt="Quran Preview"> | **Final Output**<br><img src="https://github.com/user-attachments/assets/967453ac-edf3-468f-a57c-3ecfd2724ecb" width="350" alt="Final Hadith Output"><br><br>**Hadith Book List**<br><img src="https://github.com/user-attachments/assets/7e3f36dd-85db-4ade-b9c9-0f2fe560b6f3" width="350" alt="Hadith Book List"><br><br>**Reference Selection**<br><img src="https://github.com/user-attachments/assets/1460148e-4b76-4ad7-84fc-6aea9c00f2e6" width="350" alt="Hadith Reference Selection"><br><br>**Format Options**<br><img src="https://github.com/user-attachments/assets/87903649-9c03-4022-bbaf-dc6e21b36601" width="350" alt="Hadith Output Options"><br><br>**Preview**<br><img src="https://github.com/user-attachments/assets/bc1b48f2-8995-45cc-b519-76ca3bf2ba5f" width="350" alt="Hadith Preview"> |

## Where the Text Comes from

In settings you choose where Ayahs come from, where hadith come from, and where explanations (tafsir) come from. Each source offers its own translations and books, so the lists you see depend on your choice. A fresh install starts with Tanzil for Quran and hadith-api for hadith, in English, with Hilali & Khan as the preferred Quran translation.

| Type   | Source                                     | What you get                                                                        |
|--------|--------------------------------------------|-------------------------------------------------------------------------------------|
| Quran  | [Tanzil](https://tanzil.net/trans/) | Six Arabic Quran text types and translations from tanzil.net; Uthmani is recommended, English defaults to Hilali & Khan, and offline copies can be installed |
| Quran  | [Al Quran Cloud](https://alquran.cloud) | Arabic text and translations                                                        |
| Quran  | [Quran Unlocked](https://quran.islamunlocked.com/quran) | Arabic text and English translations, including footnotes                           |
| Quran  | [Quran API](https://github.com/fawazahmed0/quran-api) | Arabic text and translations                                                        |
| Quran  | [Quran Project API](https://github.com/The-Quran-Project/Quran-API) | Arabic plus English, Bengali, and Urdu translations                                 |
| Quran  | [UmmahAPI](https://ummahapi.com/api/docs) | Arabic text and translations                                                        |
| Quran  | [Quranpedia](https://api.quranpedia.net/) | Arabic text and translations, including footnotes                                   |
| Quran  | [QuranEnc](https://quranenc.com/en/home) | Arabic text and English translations, including footnotes                           |
| Hadith | [hadith-api](https://github.com/fawazahmed0/hadith-api) | Many books and languages, with Arabic and English text                              |
| Hadith | [Hadith Unlocked](https://hadithunlocked.com) | 36 books with Arabic and English; every book can also be downloaded for offline use |
| Hadith | [Sunnah.com (1st Dec 2026 snapshot)](https://sunnah.com) | 17 books with Arabic and English, grading, and direct links                         |
| Hadith | [Hadith API (pages.dev)](https://hadithapi.pages.dev) | English text only                                                                   |
| Hadith | [Sunan.io (AI Translated)](https://sunan.io) | 33 books with Arabic text, sanad, and English or French AI translations; printed or Harf (original) numbering |
| Hadith | [All Hadith Books](https://github.com/uthumany/all-hadith-books) | 17 books with Arabic and English text from a static JSON API; every book can be downloaded for offline use |
| Tafsir | [Tafsir API (spa5k)](https://github.com/spa5k/tafsir_api) | Many explanation books in many languages; every book can also be downloaded for offline use |
| Tafsir | [UmmahAPI Tafsir](https://ummahapi.com/api/docs) | Explanation books listed by the provider, online                                      |

- **Good Starting Points**: 
	- **Quran**: Tanzil or Al Quran Cloud
	- **Hadith**: Hadith Unlocked first, then hadith-api 
	- **Tafsir**: spa5k's Tafsir API

HadithJSON and Hadith Datasets (Hugging Face) were removed. Saved provider choices for them still migrate to hadith-api, and their old catalog entries remain hidden from new offline downloads.

Your notes themselves are never sent anywhere. A fetch only sends the reference and translation you asked for to the source you picked. See the [provider feature matrix](docs/provider-matrix.md) for a side-by-side comparison, and the [details](docs/details.md#providers-in-detail) for quirks, numbering differences, and what happens when something is missing.

## Books on Your Device (Offline)

You can download books once and then use them with no internet at all. Open **Manage offline databases** (in settings, or from the command palette) to install or remove them. When a book you need is already on your device, the plugin uses it first.

[Everything about offline books](docs/details.md#offline-books-and-caching): what refreshing the list does, when you get offered a download, memory use, and which books are available for each source.

## How Ayahs Look in Your Note

For ranges of Ayahs you pick one of three layouts, and each layout shows only its own options:

- **Line by line** — all the Arabic first, then all the translation; or switch on **Alternate** to take turns Ayah by Ayah. **Numbering** adds the Ayah number to each line.
- **Merge Ayahs** — each block becomes one paragraph. **Mushaf-like** puts the number after the Ayah instead of before it. Numbering can be Off, Arabic, English, or **Both** (Arabic numbers for the Quran text, English numbers for the translation).
- **Side-by-side tables** — one row per Ayah, translation on one side and Arabic on the other, with an optional number column.

Each layout remembers your choices separately. Single Ayahs always come out the same simple way, whatever you picked.

Before anything lands in your note, you see a preview. It normally looks like the finished result; switch off **Rendered view** to edit the raw text instead. From there you can copy, insert, and step through a range with Previous/Next or the **Go to** box. **Copy button Behavior** under **Settings → Formatting** controls how the preview copy button acts: copy with the callout, copy clean without callouts and Markdown, right-click to copy clean, or add a separate **Copy (clean)** button. [All the preview tricks](docs/details.md#preview-window-and-keyboard-details), including right-click shortcuts, are in the details.

Fetched text also gets tidied up a little on the way in: salutations can become ﷺ, honorifics for the Companions become their standard Arabic form, and extra spaces are cleaned up. You can turn all of that off in **Settings → Text Conversions** if you prefer the text exactly as the source gives it. [What exactly gets converted, and the debug view](docs/details.md#output-formatting-and-text-conversions) are covered in the details.

## Other Commands

These can be switched on or off in settings (**Command palette commands**):

| Command                                                                | What it does                                                        |
|------------------------------------------------------------------------|---------------------------------------------------------------------|
| `Set Hadith content provider`                                          | Choose where hadith come from                                       |
| `Set Quran translation`                                                | Choose your preferred Quran translation                             |
| `Set Quran content provider`                                           | Choose where Ayahs come from                                        |
| `Normalize all salutations to ﷺ`                                       | Turn salutations in your selection (or the current line) into ﷺ     |
| `Convert Variants of RA used for the Sahaba to رَضِيَ ٱللَّٰهُ عَنْهُ` | Standardize "RA" and similar phrases for the Companions into Arabic |
| `Check provider health`                                                | Ask every source if it's reachable and report any problems          |
| `Toggle Text Conversions`                                              | Switch the text tidying above on or off, quickly                    |
| `Quick Lens: Toggle Quick Lens Lookup`                                | Turn persistent Quick Lens highlighting on or off                   |
| `Toggle Debug Mode`                                                    | Switch debug mode on or off (hidden by default; enable it in Command palette commands) |
| `Manage offline databases`                                             | Install or remove downloaded books                                  |
| `Set Quran link website`                                               | Choose the website used for Ayah links                              |
| `Set Hadith translation`                                               | Choose your preferred hadith translation                            |
| `Set Hadith link website`                                              | Keep each source's own links, or always use Sunnah.com / Hadith Hub |
| `Set Tafsir provider`                                                  | Choose where explanations come from                                 |
| `Set Tafsir book`                                                      | Choose which explanation to use                                     |
| `Set Tafsir language`                                                  | Choose its language                                                 |
| `Set Quran translation language`                                       | Choose the language for Quran translations                          |

## Settings and Shortcuts

Settings sit in five tabs — **Providers**, **Formatting**, **Text Conversions**, **Quick Lens**, and **General** — covering sources and translations, links, layout, copy behavior, Quick Lens Lookup, the text tidying, fetch limits, and offline books. At the bottom of **General**, you can back up or import all settings as a JSON file and reset any settings section to its defaults without touching your notes or downloaded offline databases. The two main fetch commands, the selected-reference commands, and the all-in-one fetcher are on by default, as is salutation tidying; the commands above mostly start off and can be enabled in **Command palette commands**.

In plugin windows you can move around entirely from the keyboard:

| Action                    | Shortcut                                         |
|---------------------------|--------------------------------------------------|
| Show shortcut letters     | Hold **Alt** (Windows/Linux) or **Option** (Mac) |
| Jump to a control         | Alt/Option + the underlined letter               |
| Move in a suggestion list | Arrow keys, **Ctrl+J/K**, or **Alt+J/K**         |
| Move between controls     | Tab / Shift+Tab                                  |
| Use the focused control   | Enter / Space                                    |
| Close the window          | Escape                                           |

## For the Curious

- [Details and reference](docs/details.md) — how each source behaves, offline books in full, every formatting choice, preview and keyboard fine print, and how offline datasets are published.
- [Selected reference commands](docs/selected-references.md) — mixed Qur'an/Hadith syntax, Arabic names and abbreviations, book roots and indexes, and insertion rules.
- [Reference detection](docs/reference-detection.md) — the main syntax (`1:1` for Qur'an, `H1:1` for Hadith), the full alias tables, regex rules, priority, and examples.
- [How the plugin is put together](docs/architecture.md)
- [How offline books work inside](docs/offline-database-architecture.md)
- [Releasing the plugin](docs/PUBLISHING.md)

## Development

You need Node.js 22 or newer and npm:

```bash
npm ci
npm run lint
npm run check
npm test
npm run build
```

`npm run build` produces `main.js`, the file Obsidian actually runs. The tests run offline — they never call the real sources. `npm run release:prepare` runs all the checks and packages `main.js`, `manifest.json`, and `styles.css` into the `release/` folder.

# License

[MIT LICENSE](LICENSE)
