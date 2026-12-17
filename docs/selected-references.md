# Selected references: fetch, preview, and insert

Two commands read the current selection (or the current line when nothing is
selected), find every Qur'an and Hadith reference in it, and fetch them using
your saved output options:

- **Fetch and Preview the Selected References** — opens one preview containing
  every fetched reference in its original order. Previous/Next, range
  controls, Go to, and Back are available when every recognised reference is
  of one kind. If both Qur'an and Hadith are involved, those navigation
  controls are disabled while Copy and Insert remain available.
- **Directly Fetch and Insert Selected References** — performs the same fetch
  and inserts the callouts into the note immediately, following the insertion
  rules below. No preview is shown.

## Reference syntax

You can mix Qur'an and Hadith references in the same selection, and line
wraps or multiple lines are fine:

```text
2:2 bkr:2 H02:3 h1:1
```

This fetches Qur'an 2:2, Bukhari 2, Muslim 3, and Bukhari 1.

- Quran: `surah:ayah` or `surah:start-end`, for example `3:12`, `4:2`,
  `2:2-4`, `(3:4-7)`. Arabic-Indic and Persian numerals also work, such as
  `٢:٢٥٥` and `٢:٢-٤`. Surah names also work in Arabic or English, with or
  without the definite article or a final `h`, such as
  `البقرة:255`, `بقرة:255`, `Al-Baqarah:255`,
  `al-baqara:255`, `baqara:255`, or `bqr:255`; ranges like
  `البقرة:2-4` work too.
  References inside brackets, parentheses, quotes, punctuation, links, code
  blocks, and inline code are recognised.
- Hadith: `book:number` or `book:start-end`, for example `bkr:3`,
  `Bukhari:4`, `mslm:2-3`. The `:` must touch both sides: `bkr:3` works,
  `bukhar: 2` and ` 1 :1 ` do not.
- Duplicate references produce only one callout. Invalid syntax is ignored;
  a valid-looking reference that does not exist produces an error
  notification explaining why while the remaining references are still
  fetched.

### Book roots, variants, and indexes

Book names are matched by their root consonants, so spelling and
pronunciation variations resolve to the same book when the roots match:
`bkr`, `bukhari`, `bokhari`, `bookhari`, and `bukhar` all select Sahih
Al-Bukhari; `mslm`, `muslim`, and `moslem` select Sahih Muslim. `bqr`
selects Surah Al-Baqarah, so `bqr:255` is Qur'an 2:255 and `bkr:255`
stays Bukhari 255.

`H{index}` selects a Hadith book by the display number shown in the Hadith
book list. For example, `H01:1` or `h1:1` is Bukhari 1, and `H02:3` is Muslim
3. The Arabic letter `ح` replaces `H`: `ح٠١:١` is also Bukhari 1.
`H`/`ح` indexes refer to the books offered by your currently selected Hadith
provider.

### Arabic names and ramz

Arabic numerals work everywhere a number is accepted. Arabic book names and
common abbreviation symbols work too:

`بخاري:١`, `البخاري:١`, `مسلم:٢`, and `خ:1` all resolve to the expected book.

| Arabic ramz | Hadith book | Arabic ramz | Hadith book |
|---|---|---|---|
| خ | Bukhari | م | Muslim |
| ق | Bukhari & Muslim | د | Abu Dawud |
| ت | Tirmidhi | ن | Nasa'i |
| ه or جة | Ibn Majah | خد or أد | Al-Adab Al-Mufrad |
| ط | Muwatta Malik | حم | Musnad Ahmad |
| ك | Al-Mustadrak (Hakim) | هق | Sunan al-Kubra (Bayhaqi) |
| هب | Shu'ab al-Iman | ش | Musannaf Ibn Abi Shaybah |
| عب | Musannaf Abd al-Razzaq | ع | Musnad Abu Ya'la |
| مي | Sunan al-Darimi | قط | Sunan al-Daraqutni |
| طب | al-Mu'jam al-Kabir | طس | al-Mu'jam al-Awsat |
| طص | al-Mu'jam al-Saghir | حب | Sahih Ibn Hibban |
| خز | Sahih Ibn Khuzaymah | عم | Musnad al-Shafi'i (when available) |
| ر | Musnad al-Rabi ibn Habib (when available) | | |

`ق:1` resolves to both Bukhari 1 and Muslim 1. `ح` is reserved for the book
index syntax above.

## Insertion rules

When a reference appears alone on a line (ignoring surrounding whitespace
and symbols such as brackets, parentheses, quotes, or punctuation), the whole
line is replaced with its callout(s). When a line also has text, the line is
kept untouched and all callouts for that line are inserted together
immediately below it and above the next line. Inserted callouts are followed
by a blank line when one is not already present.

Examples:

| Input (each row is separate unless shown as multiple lines) | Result |
|---|---|
| `  2:2` | Line replaced with the 2:2 callout |
| `this is an Ayah 2:2` | Line kept; 2:2 callout inserted below it |
| `2:2 h01:2` | Line replaced with the 2:2 and Bukhari 2 callouts |
| `i like these references 2:2 h01:2` | Line kept; both callouts inserted below it |
| `2:2` then `2:3` on two lines | Each line replaced with its own callout |
| `2:2 2:3` then `2:4 2:5` on two lines | Each line replaced with both of its callouts |
| `i like 2:2 2:3` then `and 2:4 2:5` then `1:1` | First two lines kept with their callouts inserted below; `1:1` line replaced |

With no text selected, both commands operate on the current line.

## Common questions

- **Invalid references** are ignored. Valid-looking references that fail
  validation or provider lookup show an error notification with the reason.
- **One failed reference never stops the others** from being fetched.
- **Duplicate references** produce no duplicate callouts.
- **Mixed selections** keep the original reference order in the preview.
- **No references found** shows a notification pointing here:
  `docs/selected-references.md`.
- **Failed references** are rendered as error callouts in their position in the
  preview and in direct insertion, while successful references render normally.
