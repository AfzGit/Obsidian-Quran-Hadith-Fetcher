export const TANZIL_QURAN_TEXT_IDS = [
  'quran-uthmani',
  'quran-uthmani-min',
  'quran-simple',
  'quran-simple-min',
  'quran-simple-clean',
  'quran-simple-plain',
] as const;

export type TanzilQuranTextId = (typeof TANZIL_QURAN_TEXT_IDS)[number];

export const DEFAULT_TANZIL_QURAN_TEXT: TanzilQuranTextId = 'quran-uthmani';

export interface TanzilQuranTextDefinition {
  readonly id: TanzilQuranTextId;
  readonly tanzilType: string;
  readonly name: string;
  readonly description: string;
  readonly recommended: boolean;
}

export const TANZIL_QURAN_TEXTS: readonly TanzilQuranTextDefinition[] = [
  { id: 'quran-uthmani', tanzilType: 'uthmani', name: 'Uthmani', description: 'Uthmani text as in Madina Mushaf', recommended: true },
  { id: 'quran-uthmani-min', tanzilType: 'uthmani-min', name: 'Uthmani Minimal', description: 'Uthmani text with a minimal number of diacritics and symbols', recommended: false },
  { id: 'quran-simple', tanzilType: 'simple', name: 'Simple', description: "Simple (Imla'ei) text", recommended: false },
  { id: 'quran-simple-min', tanzilType: 'simple-min', name: 'Simple Minimal', description: 'Simple text with a minimal number of diacritics and symbols', recommended: false },
  { id: 'quran-simple-clean', tanzilType: 'simple-clean', name: 'Simple Clean', description: 'Simple text without any diacritics or symbols', recommended: false },
  { id: 'quran-simple-plain', tanzilType: 'simple-plain', name: 'Simple Plain', description: 'Simple text without Ikhfa and Idgham demonstration', recommended: false },
];

export function isTanzilQuranTextId(value: unknown): value is TanzilQuranTextId {
  return typeof value === 'string' && (TANZIL_QURAN_TEXT_IDS as readonly string[]).includes(value);
}

export function tanzilQuranTextDefinition(id: TanzilQuranTextId): TanzilQuranTextDefinition {
  return TANZIL_QURAN_TEXTS.find(item => item.id === id) ?? TANZIL_QURAN_TEXTS[0]!;
}

export interface TanzilTranslationCatalogEntry {
  readonly id: string;
  readonly language: string;
  readonly name: string;
  readonly author: string;
}

/** Tanzil translations listed at https://tanzil.net/trans/. */
export const TANZIL_TRANSLATIONS: readonly TanzilTranslationCatalogEntry[] = [
  { id: "am.sadiq", language: "am", name: "ሳዲቅ & ሳኒ ሐቢብ", author: "Muhammed Sadiq and Muhammed Sani Habib" },
  { id: "ar.jalalayn", language: "ar", name: "تفسير الجلالين", author: "Jalal ad-Din al-Mahalli and Jalal ad-Din as-Suyuti" },
  { id: "ar.muyassar", language: "ar", name: "تفسير المیسر", author: "King Fahad Quran Complex" },
  { id: "az.mammadaliyev", language: "az", name: "Məmmədəliyev & Bünyadov", author: "Vasim Mammadaliyev and Ziya Bunyadov" },
  { id: "az.musayev", language: "az", name: "Musayev", author: "Alikhan Musayev" },
  { id: "ber.mensur", language: "ber", name: "At Mensur", author: "Ramdane At Mansour" },
  { id: "bg.theophanov", language: "bg", name: "Теофанов", author: "Tzvetan Theophanov" },
  { id: "bn.hoque", language: "bn", name: "জহুরুল হক", author: "Zohurul Hoque" },
  { id: "bn.bengali", language: "bn", name: "মুহিউদ্দীন খান", author: "Muhiuddin Khan" },
  { id: "bs.korkut", language: "bs", name: "Korkut", author: "Besim Korkut" },
  { id: "bs.mlivo", language: "bs", name: "Mlivo", author: "Mustafa Mlivo" },
  { id: "cs.hrbek", language: "cs", name: "Hrbek", author: "Preklad I. Hrbek" },
  { id: "cs.nykl", language: "cs", name: "Nykl", author: "A. R. Nykl" },
  { id: "de.aburida", language: "de", name: "Abu Rida", author: "Abu Rida Muhammad ibn Ahmad ibn Rassoul" },
  { id: "de.bubenheim", language: "de", name: "Bubenheim & Elyas", author: "A. S. F. Bubenheim and N. Elyas" },
  { id: "de.khoury", language: "de", name: "Khoury", author: "Adel Theodor Khoury" },
  { id: "de.zaidan", language: "de", name: "Zaidan", author: "Amir Zaidan" },
  { id: "dv.divehi", language: "dv", name: "ދިވެހި", author: "Office of the President of Maldives" },
  { id: "en.ahmedali", language: "en", name: "Ahmed Ali", author: "Ahmed Ali" },
  { id: "en.ahmedraza", language: "en", name: "Ahmed Raza Khan", author: "Ahmed Raza Khan" },
  { id: "en.arberry", language: "en", name: "Arberry", author: "A. J. Arberry" },
  { id: "en.daryabadi", language: "en", name: "Daryabadi", author: "Abdul Majid Daryabadi" },
  { id: "en.hilali", language: "en", name: "Hilali & Khan", author: "Muhammad Taqi-ud-Din al-Hilali and Muhammad Muhsin Khan" },
  { id: "en.itani", language: "en", name: "Itani", author: "Talal Itani" },
  { id: "en.maududi", language: "en", name: "Maududi", author: "Abul Ala Maududi" },
  { id: "en.mubarakpuri", language: "en", name: "Mubarakpuri", author: "Safi-ur-Rahman al-Mubarakpuri" },
  { id: "en.pickthall", language: "en", name: "Pickthall", author: "Mohammed Marmaduke William Pickthall" },
  { id: "en.qarai", language: "en", name: "Qarai", author: "Ali Quli Qarai" },
  { id: "en.qaribullah", language: "en", name: "Qaribullah & Darwish", author: "Hasan al-Fatih Qaribullah and Ahmad Darwish" },
  { id: "en.sahih", language: "en", name: "Saheeh International", author: "Saheeh International" },
  { id: "en.sarwar", language: "en", name: "Sarwar", author: "Muhammad Sarwar" },
  { id: "en.shakir", language: "en", name: "Shakir", author: "Mohammad Habib Shakir" },
  { id: "en.transliteration", language: "en", name: "Transliteration", author: "English Transliteration" },
  { id: "en.wahiduddin", language: "en", name: "Wahiduddin Khan", author: "Wahiduddin Khan" },
  { id: "en.yusufali", language: "en", name: "Yusuf Ali", author: "Abdullah Yusuf Ali" },
  { id: "es.bornez", language: "es", name: "Bornez", author: "Raúl González Bórnez" },
  { id: "es.cortes", language: "es", name: "Cortes", author: "Julio Cortes" },
  { id: "es.garcia", language: "es", name: "Garcia", author: "Muhammad Isa García" },
  { id: "fa.ayati", language: "fa", name: "آیتی", author: "AbdolMohammad Ayati" },
  { id: "fa.ghomshei", language: "fa", name: "الهی قمشه‌ای", author: "Mahdi Elahi Ghomshei" },
  { id: "fa.ansarian", language: "fa", name: "انصاریان", author: "Hussain Ansarian" },
  { id: "fa.bahrampour", language: "fa", name: "بهرام‌پور", author: "Abolfazl Bahrampour" },
  { id: "fa.khorramdel", language: "fa", name: "خرمدل", author: "Mostafa Khorramdel" },
  { id: "fa.khorramshahi", language: "fa", name: "خرمشاهی", author: "Baha'oddin Khorramshahi" },
  { id: "fa.sadeqi", language: "fa", name: "صادقی تهرانی", author: "Mohammad Sadeqi Tehrani" },
  { id: "fa.safavi", language: "fa", name: "صفوی", author: "Sayyed Mohammad Reza Safavi" },
  { id: "fa.fooladvand", language: "fa", name: "فولادوند", author: "Mohammad Mahdi Fooladvand" },
  { id: "fa.gharaati", language: "fa", name: "قرائتی", author: "Mohsen Gharaati" },
  { id: "fa.mojtabavi", language: "fa", name: "مجتبوی", author: "Sayyed Jalaloddin Mojtabavi" },
  { id: "fa.moezzi", language: "fa", name: "معزی", author: "Mohammad Kazem Moezzi" },
  { id: "fa.makarem", language: "fa", name: "مکارم شیرازی", author: "Naser Makarem Shirazi" },
  { id: "fr.hamidullah", language: "fr", name: "Hamidullah", author: "Muhammad Hamidullah" },
  { id: "ha.gumi", language: "ha", name: "Gumi", author: "Abubakar Mahmoud Gumi" },
  { id: "hi.farooq", language: "hi", name: "फ़ारूक़ ख़ान & अहमद", author: "Muhammad Farooq Khan and Muhammad Ahmed" },
  { id: "hi.hindi", language: "hi", name: "फ़ारूक़ ख़ान & नदवी", author: "Suhel Farooq Khan and Saifur Rahman Nadwi" },
  { id: "id.indonesian", language: "id", name: "Bahasa Indonesia", author: "Indonesian Ministry of Religious Affairs" },
  { id: "id.muntakhab", language: "id", name: "Quraish Shihab", author: "Muhammad Quraish Shihab et al." },
  { id: "id.jalalayn", language: "id", name: "Tafsir Jalalayn", author: "Jalal ad-Din al-Mahalli and Jalal ad-Din as-Suyuti" },
  { id: "it.piccardo", language: "it", name: "Piccardo", author: "Hamza Roberto Piccardo" },
  { id: "ja.japanese", language: "ja", name: "Japanese", author: "Unknown" },
  { id: "ko.korean", language: "ko", name: "Korean", author: "Unknown" },
  { id: "ku.asan", language: "ku", name: "ته‌فسیری ئاسان", author: "Burhan Muhammad-Amin" },
  { id: "ml.abdulhameed", language: "ml", name: "അബ്ദുല്‍ ഹമീദ് & പറപ്പൂര്‍", author: "Cheriyamundam Abdul Hameed and Kunhi Mohammed Parappoor" },
  { id: "ml.karakunnu", language: "ml", name: "കാരകുന്ന് & എളയാവൂര്", author: "Muhammad Karakunnu and Vanidas Elayavoor" },
  { id: "ms.basmeih", language: "ms", name: "Basmeih", author: "Abdullah Muhammad Basmeih" },
  { id: "nl.keyzer", language: "nl", name: "Keyzer", author: "Salomo Keyzer" },
  { id: "nl.leemhuis", language: "nl", name: "Leemhuis", author: "Fred Leemhuis" },
  { id: "nl.siregar", language: "nl", name: "Siregar", author: "Sofian S. Siregar" },
  { id: "no.berg", language: "no", name: "Einar Berg", author: "Einar Berg" },
  { id: "pl.bielawskiego", language: "pl", name: "Bielawskiego", author: "Józefa Bielawskiego" },
  { id: "ps.abdulwali", language: "ps", name: "عبدالولي", author: "Abdulwali Khan" },
  { id: "pt.elhayek", language: "pt", name: "El-Hayek", author: "Samir El-Hayek" },
  { id: "ro.grigore", language: "ro", name: "Grigore", author: "George Grigore" },
  { id: "ru.abuadel", language: "ru", name: "Абу Адель", author: "Abu Adel" },
  { id: "ru.muntahab", language: "ru", name: "Аль-Мунтахаб", author: "Ministry of Awqaf, Egypt" },
  { id: "ru.kalam", language: "ru", name: "Калям Шариф", author: "Muslim Religious Board of the Republiс of Tatarstan" },
  { id: "ru.krachkovsky", language: "ru", name: "Крачковский", author: "Ignaty Yulianovich Krachkovsky" },
  { id: "ru.kuliev", language: "ru", name: "Кулиев", author: "Elmir Kuliev" },
  { id: "ru.kuliev-alsaadi", language: "ru", name: "Кулиев + ас-Саади", author: "Elmir Kuliev (with Abd ar-Rahman as-Saadi's commentaries)" },
  { id: "ru.osmanov", language: "ru", name: "Османов", author: "Magomed-Nuri Osmanovich Osmanov" },
  { id: "ru.porokhova", language: "ru", name: "Порохова", author: "V. Porokhova" },
  { id: "ru.sablukov", language: "ru", name: "Саблуков", author: "Gordy Semyonovich Sablukov" },
  { id: "sd.amroti", language: "sd", name: "امروٽي", author: "Taj Mehmood Amroti" },
  { id: "so.abduh", language: "so", name: "Abduh", author: "Mahmud Muhammad Abduh" },
  { id: "sq.nahi", language: "sq", name: "Efendi Nahi", author: "Hasan Efendi Nahi" },
  { id: "sq.mehdiu", language: "sq", name: "Feti Mehdiu", author: "Feti Mehdiu" },
  { id: "sq.ahmeti", language: "sq", name: "Sherif Ahmeti", author: "Sherif Ahmeti" },
  { id: "sv.bernstrom", language: "sv", name: "Bernström", author: "Knut Bernström" },
  { id: "sw.barwani", language: "sw", name: "Al-Barwani", author: "Ali Muhsin Al-Barwani" },
  { id: "ta.tamil", language: "ta", name: "ஜான் டிரஸ்ட்", author: "Jan Turst Foundation" },
  { id: "tg.ayati", language: "tg", name: "Оятӣ", author: "AbdolMohammad Ayati" },
  { id: "th.thai", language: "th", name: "ภาษาไทย", author: "King Fahad Quran Complex" },
  { id: "tr.golpinarli", language: "tr", name: "Abdulbakî Gölpınarlı", author: "Abdulbaki Golpinarli" },
  { id: "tr.bulac", language: "tr", name: "Alİ Bulaç", author: "Alİ Bulaç" },
  { id: "tr.transliteration", language: "tr", name: "Çeviriyazı", author: "Muhammet Abay" },
  { id: "tr.diyanet", language: "tr", name: "Diyanet İşleri", author: "Diyanet Isleri" },
  { id: "tr.vakfi", language: "tr", name: "Diyanet Vakfı", author: "Diyanet Vakfi" },
  { id: "tr.yuksel", language: "tr", name: "Edip Yüksel", author: "Edip Yüksel" },
  { id: "tr.yazir", language: "tr", name: "Elmalılı Hamdi Yazır", author: "Elmalili Hamdi Yazir" },
  { id: "tr.ozturk", language: "tr", name: "Öztürk", author: "Yasar Nuri Ozturk" },
  { id: "tr.yildirim", language: "tr", name: "Suat Yıldırım", author: "Suat Yildirim" },
  { id: "tr.ates", language: "tr", name: "Süleyman Ateş", author: "Suleyman Ates" },
  { id: "tt.nugman", language: "tt", name: "Yakub Ibn Nugman", author: "Yakub Ibn Nugman" },
  { id: "ug.saleh", language: "ug", name: "محمد صالح", author: "Muhammad Saleh" },
  { id: "ur.maududi", language: "ur", name: "ابوالاعلی مودودی", author: "Abul A'ala Maududi" },
  { id: "ur.kanzuliman", language: "ur", name: "احمد رضا خان", author: "Ahmed Raza Khan" },
  { id: "ur.ahmedali", language: "ur", name: "احمد علی", author: "Ahmed Ali" },
  { id: "ur.jalandhry", language: "ur", name: "جالندہری", author: "Fateh Muhammad Jalandhry" },
  { id: "ur.qadri", language: "ur", name: "طاہر القادری", author: "Tahir ul Qadri" },
  { id: "ur.jawadi", language: "ur", name: "علامہ جوادی", author: "Syed Zeeshan Haider Jawadi" },
  { id: "ur.junagarhi", language: "ur", name: "محمد جوناگڑھی", author: "Muhammad Junagarhi" },
  { id: "ur.najafi", language: "ur", name: "محمد حسین نجفی", author: "Muhammad Hussain Najafi" },
  { id: "uz.sodik", language: "uz", name: "Мухаммад Содик", author: "Muhammad Sodik Muhammad Yusuf" },
  { id: "zh.jian", language: "zh", name: "Ma Jian", author: "Ma Jian" },
  { id: "zh.majian", language: "zh", name: "Ma Jian (Traditional)", author: "Ma Jian" },
];
