# Reference detection

## Main way: `1:1` for Qur'an and `H1:1` for Hadith

Use the short numbered form first—it is the easiest and always works:

- **Qur'an: `surah:ayah`** — `1:1` is Al-Fatihah, ayah 1. Use `2:255` for Al-Baqarah, ayah 255, or `2:2-4` for a range.
- **Hadith: `H1:1`** — `H` (or lowercase `h`, or Arabic `ح`) followed by the **Hadith index number** from the Hadith book list, then `:` and the Hadith number. `H1:1` and `h1:1` are both Sahih Al-Bukhari 1; `H01:1` is the same (leading zeros are fine). `H2:3` is Sahih Muslim 3, and `H1:1-3` is a range.

The Hadith index order starts with **1 = Sahih Al-Bukhari**, **2 = Sahih Muslim**, **3 = Sunan An-Nasa'i**, **4 = Sunan Abi Dawud**, **5 = Jami' At-Tirmidhi**, **6 = Sunan Ibn Majah**, and continues in the table below. The list is tied to your currently selected Hadith provider.

**Advanced named form:** once you know the book, you can write its name or a shortcut before `:`, such as `bukhari:1`, `Sahih Al-Bukhari:1`, `bkr:1`, `muslim:2`, `nsi:3`, `malik:1`, Arabic `بخاري:1`, or Arabic ramz `خ:1`. Single-letter and short exact shortcuts also work: `B:1`, `M:1`, `D:1`, `N:1`, `T:1`, `J:1`, `A:1`, `mm:1`, and Ibn Majah also accepts `Majah:1` and `mjh:1`. This is optional; `H1:1` is the simplest way to select a Hadith book by index.

With Quick Lens enabled, holding the chosen modifier while hovering a highlighted reference shows a floating preview popover, similar to Obsidian's internal-link page previews. **Hover preview** is on by default under **Settings → Quick Lens**; turning it off restores the simple hover tooltip.

### More examples

| What you want | Main way | Advanced named way |
|---|---|---|
| Al-Fatihah, ayah 1 | `1:1` | `Al-Fatihah:1`, `الفاتحة:1`, `fthh:1` |
| Al-Baqarah, ayah 255 | `2:255` | `Al-Baqarah:255`, `البقرة:255`, `bqr:255` |
| Al-Baqarah, ayahs 2–4 | `2:2-4` | `Al-Baqarah:2-4` |
| Sahih Al-Bukhari, Hadith 1 | `H1:1`, `h1:1`, `H01:1`, `ح1:1` | `bukhari:1`, `Sahih Al-Bukhari:1`, `bkr:1`, `بخاري:1`, `خ:1` |
| Sahih Muslim, Hadith 3 | `H2:3` | `muslim:3`, `مسلم:3` |
| Sunan An-Nasa'i, Hadith 3 | `H3:3` | `nasai:3`, `nsi:3` |
| Bukhari, Hadiths 1–3 | `H1:1-3` | `bukhari:1-3` |
| Arabic numerals | `٢:٢٥٥`, `H1:١` | `البقرة:٢٥٥`, `بخاري:١` |

For Hadith Unlocked, a bare Muwatta Malik number selects the first Hadith of that chapter, matching the website (for example, `malik:1` shows `malik:1-1` and `malik:42` shows `malik:42-2`).
For Sunan.io, printed wording is used by default and **Use Harf (original) numbering** switches to the Harf scheme; Muwatta Malik always uses Harf numbering. For All Hadith Books, canonical Sahih Muslim lettered references are resolved through its crosswalk.

Matching order is: exact normalized names and aliases, then regex aliases. Normalization ignores case, punctuation, apostrophes, Arabic diacritics, and definite articles. Regex aliases are case-insensitive, match the complete clean word before `:`, and reject spaces or symbols such as `Bk"r`. When multiple regexes match, priority is: Surah first, then the six major Hadith collections (Bukhari, Muslim, Abu Dawud, Tirmidhi, Nasa'i, Ibn Majah), then the first ten Hadith index books, then the remaining books. Aliases are clean single words without spaces or symbols, and each entry includes its main name without its leading article (for example `Nisa`, `Anfal`, `Tawbah`, `Yunus`, `bukhari`).

## Default Surah aliases and examples

| # | Surah | Aliases | Regex aliases | Examples |
|---:|---|---|---|---|
| 1 | Al-Fatihah | Fatihah | `(?:AlFatihah\|AlFatiha\|Fatihah\|Fatiha\|fthh)` | Al-Fatihah:1, الفاتحة:1, Fatihah:1 |
| 2 | Al-Baqarah | Baqarah, AlBaqara, AlBaqarah | `[aeiouy]*b[aeiouy]*q[aeiouy]*r[aeiouy]*h?` | Al-Baqarah:1, البقرة:1, Baqarah:1, AlBaqara:1 |
| 3 | Aal-E-Imran | Imran | `[aeiouy]*l[aeiouy]*m[aeiouy]*r[aeiouy]*n[aeiouy]*`, `[aeiouy]*m[aeiouy]*r[aeiouy]*n[aeiouy]*` | Aal-E-Imran:1, آل عمران:1, Imran:1 |
| 4 | An-Nisa | Nisa | `(?:AnNisa\|nisa\|nis)` | An-Nisa:1, النساء:1, Nisa:1 |
| 5 | Al-Ma’idah | Maidah, AlMaida, Maida, AlMaidah | `[aeiouy]*m[aeiouy]*d[aeiouy]*h[aeiouy]*` | Al-Ma’idah:1, المائدة:1, Maidah:1, AlMaida:1 |
| 6 | Al-An’am | Anam | `(?:AlAnam\|Anam)` | Al-An’am:1, الأنعام:1, Anam:1 |
| 7 | Al-A’raf | Araf | `(?:AlAraf\|Araf)` | Al-A’raf:1, الأعراف:1, Araf:1 |
| 8 | Al-Anfal | Anfal, AlAnfal | `[aeiouy]*n[aeiouy]*f[aeiouy]*l[aeiouy]*` | Al-Anfal:1, الأنفال:1, Anfal:1, AlAnfal:1 |
| 9 | At-Tawbah | Tawbah, AtTawba, AtTawbah | `[aeiouy]*t[aeiouy]*w[aeiouy]*b[aeiouy]*h?` | At-Tawbah:1, التوبة:1, Tawbah:1, AtTawba:1 |
| 10 | Yunus | Yunus, ywns | `[aeiouy]*y[aeiouy]*n[aeiouy]*s[aeiouy]*` | Yunus:1, يونس:1, ywns:1 |
| 11 | Hud | Hud | `(?:hwd)` | Hud:1, هود:1 |
| 12 | Yusuf | Yusuf, ywsf | `[aeiouy]*y[aeiouy]*s[aeiouy]*f[aeiouy]*` | Yusuf:1, يوسف:1, ywsf:1 |
| 13 | Ar-Ra’d | Rad | `(?:ArRad\|Rad\|rad)` | Ar-Ra’d:1, الرعد:1, Rad:1 |
| 14 | Ibrahim | Ibrahim | `[aeiouy]*b[aeiouy]*r[aeiouy]*h[aeiouy]*m[aeiouy]*` | Ibrahim:1, إبراهيم:1 |
| 15 | Al-Hijr | Hijr, AlHijr | `[aeiouy]*h[aeiouy]*j[aeiouy]*r[aeiouy]*` | Al-Hijr:1, الحجر:1, Hijr:1, AlHijr:1 |
| 16 | An-Nahl | Nahl, AnNahl | `[aeiouy]*n[aeiouy]*h[aeiouy]*l[aeiouy]*` | An-Nahl:1, النحل:1, Nahl:1, AnNahl:1 |
| 17 | Al-Isra | Isra | `(?:AlIsra\|Isra)` | Al-Isra:1, الإسراء:1, Isra:1 |
| 18 | Al-Kahf | Kahf, AlKahf | `[aeiouy]*k[aeiouy]*h[aeiouy]*f[aeiouy]*` | Al-Kahf:1, الكهف:1, Kahf:1, AlKahf:1 |
| 19 | Maryam | Maryam | `m[aeiouy]*r[aeiouy]*y[aeiouy]*m[aeiouy]*` | Maryam:1, مريم:1 |
| 20 | Ta-Ha | TaHa | `(?:TaHa)` | Ta-Ha:1, طه:1, TaHa:1 |
| 21 | Al-Anbiya | Anbiya, AlAnbiya, anbia | `[aeiouy]*n[aeiouy]*b[aeiouy]*y[aeiouy]*` | Al-Anbiya:1, الأنبياء:1, Anbiya:1, AlAnbiya:1 |
| 22 | Al-Hajj | Hajj, AlHajj | `[aeiouy]*h[aeiouy]*j[aeiouy]*j[aeiouy]*` | Al-Hajj:1, الحج:1, Hajj:1, AlHajj:1 |
| 23 | Al-Mu’minun | Muminun, AlMuminun, mwmnwn | `[aeiouy]*m[aeiouy]*m[aeiouy]*n[aeiouy]*n[aeiouy]*` | Al-Mu’minun:1, المؤمنون:1, Muminun:1, AlMuminun:1 |
| 24 | An-Nur | Nur | `(?:AnNur\|Nur\|nwr)` | An-Nur:1, النور:1, Nur:1 |
| 25 | Al-Furqan | Furqan, AlFurqan | `[aeiouy]*f[aeiouy]*r[aeiouy]*q[aeiouy]*n[aeiouy]*` | Al-Furqan:1, الفرقان:1, Furqan:1, AlFurqan:1 |
| 26 | Ash-Shu’ara | Shuara | `(?:AshShuara\|Shuara)` | Ash-Shu’ara:1, الشعراء:1, Shuara:1 |
| 27 | An-Naml | Naml, AnNaml | `[aeiouy]*n[aeiouy]*m[aeiouy]*l[aeiouy]*` | An-Naml:1, النمل:1, Naml:1, AnNaml:1 |
| 28 | Al-Qasas | Qasas, AlQasas | `[aeiouy]*q[aeiouy]*s[aeiouy]*s[aeiouy]*` | Al-Qasas:1, القصص:1, Qasas:1, AlQasas:1 |
| 29 | Al-Ankabut | Ankabut, AlAnkabut, nkbwt | `[aeiouy]*n[aeiouy]*k[aeiouy]*b[aeiouy]*t[aeiouy]*` | Al-Ankabut:1, العنكبوت:1, Ankabut:1, AlAnkabut:1 |
| 30 | Ar-Rum | Rum | `(?:ArRum\|Rum\|rwm)` | Ar-Rum:1, الروم:1, Rum:1 |
| 31 | Luqman | Luqman | `l[aeiouy]*q[aeiouy]*m[aeiouy]*n[aeiouy]*` | Luqman:1, لقمان:1 |
| 32 | As-Sajdah | Sajdah, AsSajda, AsSajdah | `[aeiouy]*s[aeiouy]*j[aeiouy]*d[aeiouy]*h?` | As-Sajdah:1, السجدة:1, Sajdah:1, AsSajda:1 |
| 33 | Al-Ahzab | Ahzab, AlAhzab | `[aeiouy]*h[aeiouy]*z[aeiouy]*b[aeiouy]*` | Al-Ahzab:1, الأحزاب:1, Ahzab:1, AlAhzab:1 |
| 34 | Saba | Saba | `(?:saba\|seba)` | Saba:1, سبأ:1 |
| 35 | Fatir | Fatir | `f[aeiouy]*t[aeiouy]*r[aeiouy]*` | Fatir:1, فاطر:1 |
| 36 | Ya-Sin | YaSin | `[aeiouy]*y[aeiouy]*s[aeiouy]*n[aeiouy]*` | Ya-Sin:1, يس:1, YaSin:1 |
| 37 | As-Saffat | Saffat, AsSaffat, sft | `[aeiouy]*s[aeiouy]*f[aeiouy]*f[aeiouy]*t[aeiouy]*` | As-Saffat:1, الصافات:1, Saffat:1, AsSaffat:1 |
| 38 | Sad | Sad | `(?:Sad)` | Sad:1, ص:1 |
| 39 | Az-Zumar | Zumar, AzZumar | `[aeiouy]*z[aeiouy]*m[aeiouy]*r[aeiouy]*` | Az-Zumar:1, الزمر:1, Zumar:1, AzZumar:1 |
| 40 | Ghafir | Ghafir | `gh?[aeiouy]*f[aeiouy]*r[aeiouy]*` | Ghafir:1, غافر:1 |
| 41 | Fussilat | Fussilat, fslt | `f[aeiouy]*s[aeiouy]*s[aeiouy]*l[aeiouy]*t[aeiouy]*` | Fussilat:1, فصلت:1, fslt:1 |
| 42 | Ash-Shura | Shura | `(?:AshShura\|Shura\|swry)` | Ash-Shura:1, الشورى:1, Shura:1 |
| 43 | Az-Zukhruf | Zukhruf, AzZukhruf | `[aeiouy]*z[aeiouy]*kh?[aeiouy]*r[aeiouy]*f[aeiouy]*` | Az-Zukhruf:1, الزخرف:1, Zukhruf:1, AzZukhruf:1 |
| 44 | Ad-Dukhan | Dukhan, AdDukhan | `[aeiouy]*d[aeiouy]*kh?[aeiouy]*n[aeiouy]*` | Ad-Dukhan:1, الدخان:1, Dukhan:1, AdDukhan:1 |
| 45 | Al-Jathiyah | Jathiyah, AlJathiya, AlJathiyah | `[aeiouy]*j[aeiouy]*th?[aeiouy]*y[aeiouy]*h?` | Al-Jathiyah:1, الجاثية:1, Jathiyah:1, AlJathiya:1 |
| 46 | Al-Ahqaf | Ahqaf, AlAhqaf | `[aeiouy]*h[aeiouy]*q[aeiouy]*f[aeiouy]*` | Al-Ahqaf:1, الأحقاف:1, Ahqaf:1, AlAhqaf:1 |
| 47 | Muhammad | Muhammad, mhmd | `m[aeiouy]*h[aeiouy]*m[aeiouy]*m[aeiouy]*d[aeiouy]*` | Muhammad:1, محمد:1, mhmd:1 |
| 48 | Al-Fath | Fath | `(?:AlFath\|AlFat\|Fath\|Fat)` | Al-Fath:1, الفتح:1, Fath:1 |
| 49 | Al-Hujurat | Hujurat, AlHujurat | `[aeiouy]*h[aeiouy]*j[aeiouy]*r[aeiouy]*t[aeiouy]*` | Al-Hujurat:1, الحجرات:1, Hujurat:1, AlHujurat:1 |
| 50 | Qaf | Qaf | `(?:Qaf)` | Qaf:1, ق:1 |
| 51 | Adh-Dhariyat | Dhariyat, AdhDhariyat | `[aeiouy]*dh?[aeiouy]*r[aeiouy]*y[aeiouy]*t[aeiouy]*` | Adh-Dhariyat:1, الذاريات:1, Dhariyat:1, AdhDhariyat:1 |
| 52 | At-Tur | Tur | `(?:AtTur\|Tur\|twr)` | At-Tur:1, الطور:1, Tur:1 |
| 53 | An-Najm | Najm, AnNajm | `[aeiouy]*n[aeiouy]*j[aeiouy]*m[aeiouy]*` | An-Najm:1, النجم:1, Najm:1, AnNajm:1 |
| 54 | Al-Qamar | Qamar, AlQamar | `[aeiouy]*q[aeiouy]*m[aeiouy]*r[aeiouy]*` | Al-Qamar:1, القمر:1, Qamar:1, AlQamar:1 |
| 55 | Ar-Rahman | Rahman, ArRahman | `[aeiouy]*r[aeiouy]*h[aeiouy]*m[aeiouy]*n[aeiouy]*` | Ar-Rahman:1, الرحمن:1, Rahman:1, ArRahman:1 |
| 56 | Al-Waqi’ah | Waqiah, AlWaqia, Waqia, AlWaqiah | `[aeiouy]*w[aeiouy]*q[aeiouy]*h[aeiouy]*` | Al-Waqi’ah:1, الواقعة:1, Waqiah:1, AlWaqia:1 |
| 57 | Al-Hadid | Hadid, AlHadid | `[aeiouy]*h[aeiouy]*d[aeiouy]*d[aeiouy]*` | Al-Hadid:1, الحديد:1, Hadid:1, AlHadid:1 |
| 58 | Al-Mujadilah | Mujadilah, AlMujadila, AlMujadilah | `[aeiouy]*m[aeiouy]*j[aeiouy]*d[aeiouy]*l[aeiouy]*h?` | Al-Mujadilah:1, المجادلة:1, Mujadilah:1, AlMujadila:1 |
| 59 | Al-Hashr | Hashr, AlHashr | `[aeiouy]*h[aeiouy]*sh?[aeiouy]*r[aeiouy]*` | Al-Hashr:1, الحشر:1, Hashr:1, AlHashr:1 |
| 60 | Al-Mumtahanah | Mumtahanah, AlMumtahana, AlMumtahanah | `[aeiouy]*m[aeiouy]*m[aeiouy]*t[aeiouy]*h[aeiouy]*n[aeiouy]*h?` | Al-Mumtahanah:1, الممتحنة:1, Mumtahanah:1, AlMumtahana:1 |
| 61 | As-Saff | Saff, AsSaff | `[aeiouy]*s[aeiouy]*f[aeiouy]*f[aeiouy]*` | As-Saff:1, الصف:1, Saff:1, AsSaff:1 |
| 62 | Al-Jumu’ah | Jumuah, AlJumua, Jumua, AlJumuah | `[aeiouy]*j[aeiouy]*m[aeiouy]*h[aeiouy]*` | Al-Jumu’ah:1, الجمعة:1, Jumuah:1, AlJumua:1 |
| 63 | Al-Munafiqun | Munafiqun, AlMunafiqun, mnfqwn | `[aeiouy]*m[aeiouy]*n[aeiouy]*f[aeiouy]*q[aeiouy]*n[aeiouy]*` | Al-Munafiqun:1, المنافقون:1, Munafiqun:1, AlMunafiqun:1 |
| 64 | At-Taghabun | Taghabun, AtTaghabun | `[aeiouy]*t[aeiouy]*gh?[aeiouy]*b[aeiouy]*n[aeiouy]*` | At-Taghabun:1, التغابن:1, Taghabun:1, AtTaghabun:1 |
| 65 | At-Talaq | Talaq, AtTalaq | `[aeiouy]*t[aeiouy]*l[aeiouy]*q[aeiouy]*` | At-Talaq:1, الطلاق:1, Talaq:1, AtTalaq:1 |
| 66 | At-Tahrim | Tahrim, AtTahrim | `[aeiouy]*t[aeiouy]*h[aeiouy]*r[aeiouy]*m[aeiouy]*` | At-Tahrim:1, التحريم:1, Tahrim:1, AtTahrim:1 |
| 67 | Al-Mulk | Mulk, AlMulk | `[eouy]*m[eouy]*l[eouy]*k[eouy]*` | Al-Mulk:1, الملك:1, Mulk:1, AlMulk:1 |
| 68 | Al-Qalam | Qalam, AlQalam | `[aeiouy]*q[aeiouy]*l[aeiouy]*m[aeiouy]*` | Al-Qalam:1, القلم:1, Qalam:1, AlQalam:1 |
| 69 | Al-Haqqah | Haqqah, AlHaqqa, AlHaqqah, hqh | `[aeiouy]*h[aeiouy]*q[aeiouy]*q[aeiouy]*h?` | Al-Haqqah:1, الحاقة:1, Haqqah:1, AlHaqqa:1 |
| 70 | Al-Ma’arij | Maarij, AlMaarij | `[aeiouy]*m[aeiouy]*r[aeiouy]*j[aeiouy]*` | Al-Ma’arij:1, المعارج:1, Maarij:1, AlMaarij:1 |
| 71 | Nuh | Nuh | `(?:nooh\|nuh\|nwh\|Nu)` | Nuh:1, نوح:1 |
| 72 | Al-Jinn | Jinn, AlJinn | `[aeiouy]*j[aeiouy]*n[aeiouy]*n[aeiouy]*` | Al-Jinn:1, الجن:1, Jinn:1, AlJinn:1 |
| 73 | Al-Muzzammil | Muzzammil, AlMuzzammil, mzml | `[aeiouy]*m[aeiouy]*z[aeiouy]*z[aeiouy]*m[aeiouy]*m[aeiouy]*l[aeiouy]*` | Al-Muzzammil:1, المزمل:1, Muzzammil:1, AlMuzzammil:1 |
| 74 | Al-Muddaththir | Muddaththir, AlMuddaththir, mdtr | `[aeiouy]*m[aeiouy]*d[aeiouy]*d[aeiouy]*th?[aeiouy]*th?[aeiouy]*r[aeiouy]*` | Al-Muddaththir:1, المدثر:1, Muddaththir:1, AlMuddaththir:1 |
| 75 | Al-Qiyamah | Qiyamah, AlQiyama, AlQiyamah | `[aeiouy]*q[aeiouy]*y[aeiouy]*m[aeiouy]*h?` | Al-Qiyamah:1, القيامة:1, Qiyamah:1, AlQiyama:1 |
| 76 | Al-Insan | Insan, AlInsan | `[aeiouy]*n[aeiouy]*s[aeiouy]*n[aeiouy]*` | Al-Insan:1, الإنسان:1, Insan:1, AlInsan:1 |
| 77 | Al-Mursalat | Mursalat, AlMursalat | `[aeiouy]*m[aeiouy]*r[aeiouy]*s[aeiouy]*l[aeiouy]*t[aeiouy]*` | Al-Mursalat:1, المرسلات:1, Mursalat:1, AlMursalat:1 |
| 78 | An-Naba | Naba | `(?:AnNaba\|Naba)` | An-Naba:1, النبأ:1, Naba:1 |
| 79 | An-Nazi’at | Naziat, AnNaziat | `[aeiouy]*n[aeiouy]*z[aeiouy]*t[aeiouy]*` | An-Nazi’at:1, النازعات:1, Naziat:1, AnNaziat:1 |
| 80 | Abasa | Abasa | `(?:Abasa)` | Abasa:1, عبس:1 |
| 81 | At-Takwir | Takwir, AtTakwir | `[aeiouy]*t[aeiouy]*k[aeiouy]*w[aeiouy]*r[aeiouy]*` | At-Takwir:1, التكوير:1, Takwir:1, AtTakwir:1 |
| 82 | Al-Infitar | Infitar, AlInfitar | `[aeiouy]*n[aeiouy]*f[aeiouy]*t[aeiouy]*r[aeiouy]*` | Al-Infitar:1, الانفطار:1, Infitar:1, AlInfitar:1 |
| 83 | Al-Mutaffifin | Mutaffifin, AlMutaffifin, mtffyn | `[aeiouy]*m[aeiouy]*t[aeiouy]*f[aeiouy]*f[aeiouy]*f[aeiouy]*n[aeiouy]*` | Al-Mutaffifin:1, المطففين:1, Mutaffifin:1, AlMutaffifin:1 |
| 84 | Al-Inshiqaq | Inshiqaq, AlInshiqaq | `[aeiouy]*n[aeiouy]*sh?[aeiouy]*q[aeiouy]*q[aeiouy]*` | Al-Inshiqaq:1, الانشقاق:1, Inshiqaq:1, AlInshiqaq:1 |
| 85 | Al-Buruj | Buruj, AlBuruj, brwj | `[aeiouy]*b[aeiouy]*r[aeiouy]*j[aeiouy]*` | Al-Buruj:1, البروج:1, Buruj:1, AlBuruj:1 |
| 86 | At-Tariq | Tariq, AtTariq | `[aeiouy]*t[aeiouy]*r[aeiouy]*q[aeiouy]*` | At-Tariq:1, الطارق:1, Tariq:1, AtTariq:1 |
| 87 | Al-A’la | Ala | `(?:AlAla\|Ala)` | Al-A’la:1, الأعلى:1, Ala:1 |
| 88 | Al-Ghashiyah | Ghashiyah, AlGhashiya, AlGhashiyah | `[aeiouy]*gh?[aeiouy]*sh?[aeiouy]*y[aeiouy]*h?` | Al-Ghashiyah:1, الغاشية:1, Ghashiyah:1, AlGhashiya:1 |
| 89 | Al-Fajr | Fajr, AlFajr | `[aeiouy]*f[aeiouy]*j[aeiouy]*r[aeiouy]*` | Al-Fajr:1, الفجر:1, Fajr:1, AlFajr:1 |
| 90 | Al-Balad | Balad, AlBalad | `[aeiouy]*b[aeiouy]*l[aeiouy]*d[aeiouy]*` | Al-Balad:1, البلد:1, Balad:1, AlBalad:1 |
| 91 | Ash-Shams | Shams, AshShams | `[aeiouy]*sh?[aeiouy]*m[aeiouy]*sh?[aeiouy]*` | Ash-Shams:1, الشمس:1, Shams:1, AshShams:1 |
| 92 | Al-Layl | Layl, AlLayl | `[aeiouy]*l[aeiouy]*y[aeiouy]*l[aeiouy]*` | Al-Layl:1, الليل:1, Layl:1, AlLayl:1 |
| 93 | Ad-Duha | Duha | `(?:adduha\|duhaa\|duha\|dha\|dhy)` | Ad-Duha:1, الضحى:1, Duha:1 |
| 94 | Ash-Sharh | Sharh, AshShar, Shar, AshSharh | `[aeiouy]*sh?[aeiouy]*rh?[aeiouy]*h[aeiouy]*` | Ash-Sharh:1, الشرح:1, Sharh:1, AshShar:1 |
| 95 | At-Tin | Tin | `(?:AtTin\|Tin\|tyn)` | At-Tin:1, التين:1, Tin:1 |
| 96 | Al-Alaq | Alaq | `(?:AlAlaq\|Alaq)` | Al-Alaq:1, العلق:1, Alaq:1 |
| 97 | Al-Qadr | Qadr, AlQadr | `[aeiouy]*q[aeiouy]*d[aeiouy]*r[aeiouy]*` | Al-Qadr:1, القدر:1, Qadr:1, AlQadr:1 |
| 98 | Al-Bayyinah | Bayyinah, AlBayyina, AlBayyinah, bynh | `[aeiouy]*b[aeiouy]*y[aeiouy]*y[aeiouy]*n[aeiouy]*h?` | Al-Bayyinah:1, البينة:1, Bayyinah:1, AlBayyina:1 |
| 99 | Az-Zalzalah | Zalzalah, AzZalzala, AzZalzalah | `[aeiouy]*z[aeiouy]*l[aeiouy]*z[aeiouy]*l[aeiouy]*h?` | Az-Zalzalah:1, الزلزلة:1, Zalzalah:1, AzZalzala:1 |
| 100 | Al-Adiyat | Adiyat, AlAdiyat | `[aeiouy]*d[aeiouy]*y[aeiouy]*t[aeiouy]*` | Al-Adiyat:1, العاديات:1, Adiyat:1, AlAdiyat:1 |
| 101 | Al-Qari’ah | Qariah, AlQaria, Qaria, AlQariah | `[aeiouy]*q[aeiouy]*r[aeiouy]*h[aeiouy]*` | Al-Qari’ah:1, القارعة:1, Qariah:1, AlQaria:1 |
| 102 | At-Takathur | Takathur, AtTakathur | `[aeiouy]*th?[aeiouy]*k[aeiouy]*th?[aeiouy]*r[aeiouy]*` | At-Takathur:1, التكاثر:1, Takathur:1, AtTakathur:1 |
| 103 | Al-Asr | Asr | `(?:AlAsr\|Asr)` | Al-Asr:1, العصر:1, Asr:1 |
| 104 | Al-Humazah | Humazah, AlHumaza, AlHumazah | `[aeiouy]*h[aeiouy]*m[aeiouy]*z[aeiouy]*h?` | Al-Humazah:1, الهمزة:1, Humazah:1, AlHumaza:1 |
| 105 | Al-Fil | Fil | `(?:AlFil\|Fil\|fyl)` | Al-Fil:1, الفيل:1, Fil:1 |
| 106 | Quraysh | Quraysh | `q[aeiouy]*r[aeiouy]*y[aeiouy]*sh?[aeiouy]*` | Quraysh:1, قريش:1 |
| 107 | Al-Ma’un | Maun | `(?:AlMaun\|Maun\|mwn)` | Al-Ma’un:1, الماعون:1, Maun:1 |
| 108 | Al-Kawthar | Kawthar, AlKawthar | `[aeiouy]*k[aeiouy]*w[aeiouy]*th?[aeiouy]*r[aeiouy]*` | Al-Kawthar:1, الكوثر:1, Kawthar:1, AlKawthar:1 |
| 109 | Al-Kafirun | Kafirun, AlKafirun, kfrwn | `[aeiouy]*k[aeiouy]*f[aeiouy]*r[aeiouy]*n[aeiouy]*` | Al-Kafirun:1, الكافرون:1, Kafirun:1, AlKafirun:1 |
| 110 | An-Nasr | Nasr, AnNasr | `[aeiouy]*n[aeiouy]*s[aeiouy]*r[aeiouy]*` | An-Nasr:1, النصر:1, Nasr:1, AnNasr:1 |
| 111 | Al-Masad | Masad, AlMasad | `[aeiouy]*m[aeiouy]*s[aeiouy]*d[aeiouy]*` | Al-Masad:1, المسد:1, Masad:1, AlMasad:1 |
| 112 | Al-Ikhlas | Ikhlas, AlIkhlas | `[aeiouy]*kh?[aeiouy]*l[aeiouy]*s[aeiouy]*` | Al-Ikhlas:1, الإخلاص:1, Ikhlas:1, AlIkhlas:1 |
| 113 | Al-Falaq | Falaq, AlFalaq | `[aeiouy]*f[aeiouy]*l[aeiouy]*q[aeiouy]*` | Al-Falaq:1, الفلق:1, Falaq:1, AlFalaq:1 |
| 114 | An-Nas | Nas | `(?:AnNas\|naas\|nas)` | An-Nas:1, الناس:1, Nas:1 |

## Default Hadith aliases and examples

Rows are sorted by **Hadith Index**—the same order used by `H1:1`, `h1:1`, `H01:1`, and the **Edit Hadith Aliases** settings table.

| Hadith Index | ID | Book | Aliases | Regex aliases | Examples |
|---:|---|---|---|---|---|
| 1 | `bukhari` | Sahih Al-Bukhari | bukhari, bohkari, صحيحالبخاري, بخاري, b | `b[aeiouy]*kh?[aeiouy]*r[aeiouy]*`, `s[aeiouy]*h[aeiouy]*h[aeiouy]*b[aeiouy]*kh?[aeiouy]*r[aeiouy]*` | H1:1, bukhari:1, Sahih Al-Bukhari:1, bohkari:1, bkr:1, B:1 |
| 2 | `muslim` | Sahih Muslim | muslim, SahihAlMuslim, صحيحمسلم, مسلم, m | `m[aeiouy]*s[aeiouy]*l[aeiouy]*m[aeiouy]*`, `s[aeiouy]*h[aeiouy]*h[aeiouy]*m[aeiouy]*s[aeiouy]*l[aeiouy]*m[aeiouy]*` | H2:1, muslim:1, Sahih Muslim:1, SahihAlMuslim:1, mslm:1, M:1 |
| 3 | `nasai` | Sunan An-Nasa'i | nasai, nsi, nasaee, nisaai, sunanannasai, سننالنسائي, النسائي, نسائي, n | `s[aeiouy]*n[aeiouy]*n[aeiouy]*n[aeiouy]*s[aeiouy]*` | H3:1, nasai:1, Sunan An-Nasa'i:1, nsi:1, N:1 |
| 4 | `abudawud` | Sunan Abi Dawud | abudawud, abudaud, abwd, dwod, dwd, sunanabidaud, سننأبيداود, سننابيداود, أبوداود, ابوداود, داود, d | `[aeiouy]*b[aeiouy]*d[aeiouy]*w[aeiouy]*d[aeiouy]*`, `[aeiouy]*s[aeiouy]*n[aeiouy]*n[aeiouy]*b[aeiouy]*d[aeiouy]*w[aeiouy]*d[aeiouy]*` | H4:1, abudawud:1, Sunan Abi Dawud:1, abudaud:1, dwd:1, D:1 |
| 5 | `tirmidhi` | Jami' At-Tirmidhi | tirmidhi, SunanAtTirmidhi, tirmizi, jamiattirmidhi, jamialtirmidhi, جامعالترمذي, سننالترمذي, الترمذي, ترمذي, snntrmd, t | `j[aeiouy]*m[aeiouy]*t[aeiouy]*r[aeiouy]*m[aeiouy]*dh?[aeiouy]*`, `t[aeiouy]*r[aeiouy]*m[aeiouy]*dh?[aeiouy]*` | H5:1, tirmidhi:1, Jami' At-Tirmidhi:1, SunanAtTirmidhi:1, snntrmd:1, T:1 |
| 6 | `ibnmajah` | Sunan Ibn Majah | ibnmajah, sunanibnemajah, سننابنماجه, سننابنماجة, ابنماجه, ابنماجة, j | `[aeiouy]*b[aeiouy]*n[aeiouy]*m[aeiouy]*j[aeiouy]*h[aeiouy]*`, `(?:majah|mjh)` | H6:1, ibnmajah:1, Sunan Ibn Majah:1, sunanibnemajah:1, J:1, Majah:1, mjh:1 |
| 7 | `malik` | Muwatta Malik | malik, muwatta, muwattaimammalik, موطأمالك, موطامالك, مالك, mm | `m[aeiouy]*w[aeiouy]*t[aeiouy]*t[aeiouy]*m[aeiouy]*l[aeiouy]*k[aeiouy]*` | H7:1, malik:1, Muwatta Malik:1, muwatta:1, mm:1 |
| 8 | `ahmad` | Musnad Ahmad Ibn Hanbal | ahmad, مسندأحمد, مسنداحمد, أحمد, احمد, a | `[aeiouy]*h[aeiouy]*m[aeiouy]*d[aeiouy]*`, `[aeiouy]*m[aeiouy]*s[aeiouy]*nh?[aeiouy]*d[aeiouy]*h[aeiouy]*m[aeiouy]*d[aeiouy]*` | H8:1, ahmad:1, Musnad Ahmad Ibn Hanbal:1, مسندأحمد:1, A:1 |
| 9 | `darimi` | Sunan Ad-Darimi | darimi, sunanaddarimi, سننالدارمي, الدارمي, دارمي | `s[aeiouy]*n[aeiouy]*n[aeiouy]*d[aeiouy]*r[aeiouy]*m[aeiouy]*`, `d[aeiouy]*r[aeiouy]*m[aeiouy]*` | H9:1, darimi:1, Sunan Ad-Darimi:1, sunanaddarimi:1 |
| 10 | `nawawi40` | The Forty Hadith of Imam Nawawi | nawawi40, FortyHadithofanNawawi, FortyHadithofalNawawi, fortyhadith, arbaeen, fortyhadithnawawi, thefortyhadithofimamnawawi, الأربعونالنووية, الاربعونالنووية, النووية, نووي | `[aeiouy]*n[aeiouy]*w[aeiouy]*w[aeiouy]*` | H10:1, nawawi40:1, The Forty Hadith of Imam Nawawi:1, FortyHadithofanNawawi:1 |
| 11 | `qudsi40` | The Forty Hadith Qudsi | qudsi40, FortyHadithQudsi, thefortyhadithqudsi, الأربعونالقدسية, الاربعونالقدسية, القدسية, قدسي | `q[aeiouy]*d[aeiouy]*s[aeiouy]*` | H11:1, qudsi40:1, The Forty Hadith Qudsi:1, FortyHadithQudsi:1 |
| 12 | `shahwaliullah40` | The Forty Hadith of Shah Waliullah | shahwaliullah40, dehlawi, FortyHadithofShahWaliullahDehlawi, الأربعونالوليالله, الدهلوية, دهلوي, dhlw | `sh?[aeiouy]*h[aeiouy]*w[aeiouy]*l[aeiouy]*l[aeiouy]*l[aeiouy]*h[aeiouy]*` | H12:1, shahwaliullah40:1, The Forty Hadith of Shah Waliullah:1, dehlawi:1 |
| 13 | `riyadussalihin` | Riyad As-Salihin | riyadussalihin, riyadassalihin, رياضالصالحين, رياض | `r[aeiouy]*y[aeiouy]*d[aeiouy]*s[aeiouy]*l[aeiouy]*h[aeiouy]*n[aeiouy]*`, `r[aeiouy]*y[aeiouy]*d[aeiouy]*` | H13:1, riyadussalihin:1, Riyad As-Salihin:1, riyadassalihin:1, riyad:1 |
| 14 | `mishkat_almasabih` | Mishkat Al-Masabih | mishkatalmasabih, مشكاةالمصابيح, المشكاة, مشكاة | `m[aeiouy]*sh?[aeiouy]*k[aeiouy]*t[aeiouy]*` | H14:1, mishkat_almasabih:1, Mishkat Al-Masabih:1, mishkatalmasabih:1, مشكاةالمصابيح:1 |
| 15 | `aladab_almufrad` | Al-Adab Al-Mufrad | aladabalmufrad, adab, adabalmufrad, الأدبالمفرد, الادبالمفرد, الأدب, ادب | `[aeiouy]*d[aeiouy]*b[aeiouy]*m[aeiouy]*f[aeiouy]*r[aeiouy]*d[aeiouy]*` | H15:1, aladab_almufrad:1, Al-Adab Al-Mufrad:1, aladabalmufrad:1, adab:1 |
| 16 | `shamail_muhammadiyah` | Shama'il Muhammadiyah | shamailmuhammadiyah, AshShamailAlMuhammadiyyah, الشمائلالمحمدية, الشمائل, شمائل | `[aeiouy]*sh?[aeiouy]*m[aeiouy]*l[aeiouy]*` | H16:1, shamail_muhammadiyah:1, Shama'il Muhammadiyah:1, shamailmuhammadiyah:1, AshShamailAlMuhammadiyyah:1 |
| 17 | `bulugh_almaram` | Bulugh Al-Maram | bulughalmaram, bam, bm, blgm, بلوغالمرام, المرام | `b[aeiouy]*l[aeiouy]*gh?[aeiouy]*m[aeiouy]*r[aeiouy]*m[aeiouy]*` | H17:1, bulugh_almaram:1, Bulugh Al-Maram:1, bulughalmaram:1, bam:1 |
| 18 | `ibnrajab50` | Jami' Al-Ulum wal-Hikam | ibnrajab50, جامعالعلوموالحكم, ابنرجب | `[aeiouy]*b[aeiouy]*n[aeiouy]*r[aeiouy]*j[aeiouy]*b[aeiouy]*` | H18:1, ibnrajab50:1, Jami' Al-Ulum wal-Hikam:1, جامعالعلوموالحكم:1 |
| 19 | `lulu-marjan` | Al-Lu'lu' wal-Marjan | lulumarjan, اللؤلؤوالمرجان, اللؤلؤوالمرجانفيمااتفقعليهالشيخان | `[aeiouy]*l[aeiouy]*l[aeiouy]*m[aeiouy]*r[aeiouy]*j[aeiouy]*n[aeiouy]*` | H19:1, lulu-marjan:1, Al-Lu'lu' wal-Marjan:1, lulumarjan:1, اللؤلؤوالمرجان:1 |
| 20 | `hakim` | Al-Mustadrak | hakim, almustadrak, المستدرك, الحاكم, حاكم | `[aeiouy]*m[aeiouy]*s[aeiouy]*t[aeiouy]*d[aeiouy]*r[aeiouy]*k[aeiouy]*`, `[aeiouy]*h[aeiouy]*k[aeiouy]*m[aeiouy]*` | H20:1, hakim:1, Al-Mustadrak:1, almustadrak:1 |
| 21 | `ibnhibban` | Sahih Ibn Hibban | ibnhibban, صحيحابنحبان, ابنحبان | `[aeiouy]*b[aeiouy]*nh?[aeiouy]*h[aeiouy]*b[aeiouy]*b[aeiouy]*nh?[aeiouy]*` | H21:1, ibnhibban:1, Sahih Ibn Hibban:1, صحيحابنحبان:1 |
| 22 | `ibnkhuzaymah` | Sahih Ibn Khuzaymah | ibnkhuzaymah, صحيحابنخزيمة, ابنخزيمة | `[aeiouy]*b[aeiouy]*n[aeiouy]*kh?[aeiouy]*z[aeiouy]*y[aeiouy]*m[aeiouy]*h[aeiouy]*` | H22:1, ibnkhuzaymah:1, Sahih Ibn Khuzaymah:1, صحيحابنخزيمة:1 |
| 23 | `bazzar` | Musnad Al-Bazzar | bazzar, مسندالبزار, البزار | `b[aeiouy]*z[aeiouy]*z[aeiouy]*r[aeiouy]*` | H23:1, bazzar:1, Musnad Al-Bazzar:1, مسندالبزار:1 |
| 24 | `daraqutni` | Sunan Ad-Daraqutni | daraqutni, سننالدارقطني, الدارقطني | `d[aeiouy]*r[aeiouy]*q[aeiouy]*t[aeiouy]*n[aeiouy]*` | H24:1, daraqutni:1, Sunan Ad-Daraqutni:1, سننالدارقطني:1 |
| 25 | `abdalrazzaq` | Musannaf Abd Ar-Razzaq | abdalrazzaq, مصنفعبدالرزاق, عبدالرزاق | `[aeiouy]*b[aeiouy]*d[aeiouy]*l[aeiouy]*r[aeiouy]*z[aeiouy]*z[aeiouy]*q[aeiouy]*` | H25:1, abdalrazzaq:1, Musannaf Abd Ar-Razzaq:1, مصنفعبدالرزاق:1 |
| 26 | `ibnabishaybah` | Musannaf Ibn Abi Shaybah | ibnabishaybah, مصنفابنأبيشيبة, ابنأبيشيبة, ابنابيشيبة | `[aeiouy]*b[aeiouy]*n[aeiouy]*b[aeiouy]*sh?[aeiouy]*y[aeiouy]*b[aeiouy]*h[aeiouy]*` | H26:1, ibnabishaybah:1, Musannaf Ibn Abi Shaybah:1, مصنفابنأبيشيبة:1 |
| 27 | `nasai-kubra` | As-Sunan Al-Kubra (An-Nasa'i) | nasaikubra, sunankubra, السننالكبرى, السننالكبرىللنسائي | `[aeiouy]*n[aeiouy]*s[aeiouy]*k[aeiouy]*b[aeiouy]*r[aeiouy]*` | H27:1, nasai-kubra:1, As-Sunan Al-Kubra (An-Nasa'i):1, nasaikubra:1, sunankubra:1 |
| 28 | `bayhaqi` | As-Sunan Al-Kubra (Al-Bayhaqi) | bayhaqi, sunankubrabayhaqi, السننالكبرىللبيهقي, البيهقي, بيهقي | `[aeiouy]*b[aeiouy]*yh?[aeiouy]*h[aeiouy]*q[aeiouy]*` | H28:1, bayhaqi:1, As-Sunan Al-Kubra (Al-Bayhaqi):1, sunankubrabayhaqi:1 |
| 29 | `tayalisi` | Musnad At-Tayalisi | tayalisi, مسندالطيالسي, الطيالسي | `t[aeiouy]*y[aeiouy]*l[aeiouy]*s[aeiouy]*` | H29:1, tayalisi:1, Musnad At-Tayalisi:1, مسندالطيالسي:1 |
| 30 | `abuyaala` | Musnad Abu Ya'la | abuyaala, مسندأبييعلى, أبويعلى, ابويعلى | `[aeiouy]*b[aeiouy]*y[aeiouy]*l[aeiouy]*`, `[aeiouy]*m[aeiouy]*s[aeiouy]*n[aeiouy]*d[aeiouy]*b[aeiouy]*y[aeiouy]*l[aeiouy]*` | H30:1, abuyaala:1, Musnad Abu Ya'la:1, مسندأبييعلى:1 |
| 31 | `matalib` | Al-Matalib Al-Aliya | matalib, المطالبالعالية, مطالب | `[aeiouy]*m[aeiouy]*t[aeiouy]*l[aeiouy]*b[aeiouy]*`, `[aeiouy]*m[aeiouy]*t[aeiouy]*l[aeiouy]*b[aeiouy]*y[aeiouy]*` | H31:1, matalib:1, Al-Matalib Al-Aliya:1, المطالبالعالية:1 |
| 32 | `tabarani-saghir` | Al-Mu'jam As-Saghir | tabaranisaghir, المعجمالصغير, الطبرانيالصغير | `[aeiouy]*t[aeiouy]*b[aeiouy]*r[aeiouy]*n[aeiouy]*s[aeiouy]*gh?[aeiouy]*r[aeiouy]*`, `[aeiouy]*m[aeiouy]*j[aeiouy]*m[aeiouy]*s[aeiouy]*gh?[aeiouy]*r[aeiouy]*` | H32:1, tabarani-saghir:1, Al-Mu'jam As-Saghir:1, tabaranisaghir:1, المعجمالصغير:1 |
| 33 | `tabarani-awsat` | Al-Mu'jam Al-Awsat | tabaraniawsat, المعجمالأوسط, المعجمالاوسط, الطبرانيالأوسط | `[aeiouy]*t[aeiouy]*b[aeiouy]*r[aeiouy]*n[aeiouy]*w[aeiouy]*s[aeiouy]*t[aeiouy]*`, `[aeiouy]*m[aeiouy]*j[aeiouy]*m[aeiouy]*w[aeiouy]*s[aeiouy]*t[aeiouy]*` | H33:1, tabarani-awsat:1, Al-Mu'jam Al-Awsat:1, tabaraniawsat:1, المعجمالأوسط:1 |
| 34 | `tabarani` | Al-Mu'jam Al-Kabir | tabarani, المعجمالكبير, الطبراني, طبراني | `[aeiouy]*t[aeiouy]*b[aeiouy]*r[aeiouy]*n[aeiouy]*`, `[aeiouy]*m[aeiouy]*j[aeiouy]*m[aeiouy]*k[aeiouy]*b[aeiouy]*r[aeiouy]*` | H34:1, tabarani:1, Al-Mu'jam Al-Kabir:1, المعجمالكبير:1 |
| 35 | `suyuti` | Suyuti | suyuti, السيوطي, سيوطي | `s[aeiouy]*y[aeiouy]*t[aeiouy]*` | H35:1, suyuti:1, Suyuti:1, السيوطي:1 |
| 36 | `hisn` | Hisn al-Muslim (Fortress of the Muslim) | hisn, hisnalmuslim, fortressofthemuslim, حصنالمسلم, حصن | `h[aeiouy]*s[aeiouy]*n[aeiouy]*` | H36:1, hisn:1, Hisn al-Muslim (Fortress of the Muslim):1, hisnalmuslim:1 |
| 37 | `virtues` | Special Virtues of the Qur'an's Chapters and Verses | virtues, فضائلالقرآن, فضائلالقران, virtuesofthequran | `v[aeiouy]*r[aeiouy]*th?[aeiouy]*s[aeiouy]*` | H37:1, virtues:1, Special Virtues of the Qur'an's Chapters and Verses:1, فضائلالقرآن:1 |
| 38 | `yawm-laylah` | Morning and Evening Routines by Nasai | yawmlaylah, عملاليوموالليلة, اليوموالليلة | `[aeiouy]*y[aeiouy]*w[aeiouy]*m[aeiouy]*l[aeiouy]*y[aeiouy]*l[aeiouy]*h[aeiouy]*` | H38:1, yawm-laylah:1, Morning and Evening Routines by Nasai:1, yawmlaylah:1, عملاليوموالليلة:1 |
| 39 | `adhkar` | Book of Adhkar by Nawawi | adhkar, الأذكار, الاذكار, اذكار | `[aeiouy]*dh?[aeiouy]*k[aeiouy]*r[aeiouy]*` | H39:1, adhkar:1, Book of Adhkar by Nawawi:1, الأذكار:1 |
| 40 | `mujtaba` | al-Mujtaba: Morning and Evening Daily Routines | mujtaba, المجتبى, مجتبى | `[aeiouy]*m[aeiouy]*j[aeiouy]*t[aeiouy]*b[aeiouy]*` | H40:1, mujtaba:1, al-Mujtaba: Morning and Evening Daily Routines:1, المجتبى:1 |
| 41 | `shuab` | Shuab al-Iman | shuab, shuabaliman, شعبالإيمان, شعبالايمان, شعب | `sh?[aeiouy]*b[aeiouy]*m[aeiouy]*n[aeiouy]*` | H41:1, shuab:1, Shuab al-Iman:1, shuabaliman:1 |
| 42 | `humaydi` | Musnad Al-Humaydi | humaydi, musnadalhumaydi, humayd, مسندالحميدي, الحميدي, حميدي | `[aeiouy]*h[aeiouy]*m[aeiouy]*y[aeiouy]*d[aeiouy]*` | H42:1, humaydi:1, Musnad Al-Humaydi:1, الحميدي:1 |
| 43 | `mukhtara` | Al-Ahadith Al-Mukhtarah | mukhtara, alahadithalmukhtarah, ahadithmukhtarah, الأحاديثالمختارة, المختارة, مختارة | `m[aeiouy]*kh?[aeiouy]*t[aeiouy]*r[aeiouy]*` | H43:1, mukhtara:1, Al-Ahadith Al-Mukhtarah:1, المختارة:1 |
| 44 | `muntaqa` | Al-Muntaqa | muntaqa, almuntaqa, المنتقى, منتقى | `m[aeiouy]*nt[aeiouy]*q[aeiouy]*` | H44:1, muntaqa:1, Al-Muntaqa:1, المنتقى:1 |
| 45 | `tahawi` | Sharh Ma'ani Al-Athar | tahawi, sharhmaanialathar, maanialathar, شرحمعانيالآثار, معانيالآثار, الطحاوي, طحاوي | `t[aeiouy]*h[aeiouy]*w[aeiouy]*` | H45:1, tahawi:1, Sharh Ma'ani Al-Athar:1, الطحاوي:1 |
| 46 | `abd-humayd` | Musnad Abd Ibn Humayd | abdhumayd, musnadabdibnhumayd, عبدبنحميد, مسندعبدبنحميد, ابنحميد | `[aeiouy]*b[aeiouy]*d[aeiouy]*h[aeiouy]*m[aeiouy]*y[aeiouy]*d[aeiouy]*` | H46:1, abd-humayd:1, Musnad Abd Ibn Humayd:1, عبدبنحميد:1 |
| 47 | `saeed-mansur` | Sunan Sa'id Ibn Mansur | saeedmansur, saidmansur, sunanisaidibnmansur, سننسعيدبنمنصور, سعيدبنمنصور | `s[aeiouy]*d[aeiouy]*m[aeiouy]*ns[aeiouy]*r[aeiouy]*` | H47:1, saeed-mansur:1, Sunan Sa'id Ibn Mansur:1, سعيدبنمنصور:1 |
| 48 | `sharh-mushkil` | Sharh Mushkil Al-Athar | sharhmushkil, sharhmushkilalathar, mushkilalathar, شرحمشكلالآثار, مشكلالآثار | `sh[aeiouy]*rh?[aeiouy]*m[aeiouy]*sh?[aeiouy]*k[aeiouy]*l[aeiouy]*` | H48:1, sharh-mushkil:1, Sharh Mushkil Al-Athar:1, شرحمشكلالآثار:1 |
| 49 | `marasil` | Al-Marasil (Abu Dawud) | marasil, almarasil, marasiliabidawud, المراسيل, مراسيل | `m[aeiouy]*r[aeiouy]*s[aeiouy]*l[aeiouy]*` | H49:1, marasil:1, Al-Marasil (Abu Dawud):1, المراسيل:1 |
