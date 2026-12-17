import type { CollectionDefinition, TranslationDefinition } from '../domain/models';
import { normalizeArabicDigits, normalizeArabicText } from './arabic';
const HADITH_CANONICAL: Record<string, Pick<CollectionDefinition,'name'|'author'>> = {
  bukhari: {name:'Sahih Al-Bukhari',author:'Imam Muhammad Ibn Ismail Al-Bukhari'},
  muslim: {name:'Sahih Muslim',author:'Imam Muslim Ibn Al-Hajjaj Al-Naysaburi'},
  abudawud: {name:'Sunan Abi Dawud',author:'Imam Sulayman Ibn Al-Ashath Abu Dawud Al-Sijistani'},
  tirmidhi: {name:"Jami' At-Tirmidhi",author:'Imam Abu Isa Muhammad Ibn Isa At-Tirmidhi'},
  nasai: {name:"Sunan An-Nasa'i",author:"Imam Ahmad Ibn Shu'ayb An-Nasa'i"},
  ibnmajah: {name:'Sunan Ibn Majah',author:'Imam Muhammad Ibn Yazid Ibn Majah Al-Qazwini'},
  malik: {name:'Muwatta Malik',author:'Imam Malik Ibn Anas'},
  ahmad: {name:'Musnad Ahmad Ibn Hanbal',author:'Imam Ahmad Ibn Hanbal'},
  darimi: {name:'Sunan Ad-Darimi',author:'Imam Abu Muhammad Abd Al-Rahman Ibn Abd Allah Al-Darimi'},
  nawawi40: {name:'The Forty Hadith of Imam Nawawi',author:'Imam Yahya Ibn Sharaf Al-Nawawi'},
  qudsi40: {name:'The Forty Hadith Qudsi'},
  shahwaliullah40: {name:'The Forty Hadith of Shah Waliullah',author:'Shah Waliullah Dahlawi'},
  riyadussalihin: {name:'Riyad As-Salihin',author:'Imam Yahya Ibn Sharaf Al-Nawawi'},
  mishkat_almasabih: {name:'Mishkat Al-Masabih',author:'Al-Khatib Al-Tabrizi'},
  aladab_almufrad: {name:'Al-Adab Al-Mufrad',author:'Imam Muhammad Ibn Ismail Al-Bukhari'},
  shamail_muhammadiyah: {name:"Shama'il Muhammadiyah",author:'Imam Tirmidhi'},
  bulugh_almaram: {name:'Bulugh Al-Maram',author:'Ibn Hajar Al-Asqalani'},
  hisn: {name:'Hisn al-Muslim (Fortress of the Muslim)',author:"Sa'id Ibn Ali Ibn Wahf Al-Qahtani"},
  virtues: {name:"Special Virtues of the Qur'an's Chapters and Verses",author:'Shaykh Suleiman Hani'},
}; const HADITH_ALIASES: Record<string,string> = {
  riyad:'riyadussalihin', adab:'aladab_almufrad', shamail:'shamail_muhammadiyah', nawawi:'nawawi40',
  qudsi:'qudsi40', dehlawi:'shahwaliullah40', mishkat:'mishkat_almasabih',
}; const HADITH_COLLECTION_ORDER: Readonly<Record<string,number>> = {
  bukhari:1, muslim:2, nasai:3, abudawud:4, tirmidhi:5, ibnmajah:6, malik:7, ahmad:8, darimi:9,
  nawawi40:10, qudsi40:11, shahwaliullah40:12, riyadussalihin:13, mishkat_almasabih:14,
  aladab_almufrad:15, shamail_muhammadiyah:16, bulugh_almaram:17, ibnrajab50:18, 'lulu-marjan':19,
  hakim:20, ibnhibban:21, ibnkhuzaymah:22, bazzar:23, daraqutni:24, abdalrazzaq:25, ibnabishaybah:26,
  'nasai-kubra':27, bayhaqi:28, tayalisi:29, abuyaala:30, matalib:31, 'tabarani-saghir':32,
  'tabarani-awsat':33, tabarani:34, suyuti:35, hisn:36, virtues:37, 'yawm-laylah':38, adhkar:39,
  mujtaba:40, shuab:41,
};
export function canonicalHadithCollectionId(id:string):string { return HADITH_ALIASES[id] ?? id; }
export function hadithCollectionOrder(id:string):number { return HADITH_COLLECTION_ORDER[canonicalHadithCollectionId(id)] ?? 99; }
export function formatHadithCollectionLabel(collection:CollectionDefinition):string {
  return `${String(hadithCollectionOrder(collection.id)).padStart(2,'0')} ${normalizeHadithCollectionMetadata(collection).name}`;
}
export function normalizeHadithCollectionMetadata(collection: CollectionDefinition): CollectionDefinition {
  const canonical = HADITH_CANONICAL[canonicalHadithCollectionId(collection.id)];
  return canonical ? { ...collection, name: canonical.name, author: canonical.author } : { ...collection };
}
const QURAN_TRANSLATION_PATTERNS: readonly {match:RegExp;name:string;author:string}[] = [
  {match:/hilali|muhammadtaqiudd|taqi[- ]?ud[- ]?din.*hilali.*muhsin.*khan|muhammad.*hilali.*muhsin.*khan/iu,name:"Interpretation of the Meanings of the Noble Quran",author:'Muhammad Taqi-ud-Din Al-Hilali and Muhammad Muhsin Khan'},
  {match:/abdel.?haleem|haleem/iu,name:"The Quran: A New Translation",author:'M. A. S. Abdel Haleem'},
  {match:/khattab/iu,name:'The Clear Quran',author:'Mustafa Khattab'},
  {match:/saheeh|sahih.*international|sahihinternational/iu,name:"The Quran",author:'Saheeh International'},
  {match:/bridges/iu,name:"Bridges' Translation of the Ten Qira'at of the Noble Quran",author:'Bridges Translation Center'},
  {match:/taqi[- ]?usmani|mufti.*usmani/iu,name:"The Meanings of the Noble Quran with Explanatory Notes",author:'Mufti Taqi Usmani'},
  {match:/talal.*itani|itani/iu,name:'Quran in English: Clear and Easy to Read',author:'Talal Itani'},
  {match:/bewley/iu,name:"The Noble Quran: A New Rendering of Its Meaning in English",author:'Aisha Bewley'},
  {match:/study.*quran|thestudyquran/iu,name:'The Study Quran: A New Translation and Commentary',author:'Seyyed Hossein Nasr et al.'},
  {match:/ghali|muhammadmahmoud/iu,name:"Towards Understanding the Ever-glorious Quran",author:'Muhammad Mahmud Ghali'},
  {match:/ahmedraza|raza.*khan/iu,name:'The Holy Quran',author:'Ahmed Raza Khan'},
  {match:/wahiduddin/iu,name:'The Quran: Translation and Commentary with Parallel Arabic Text',author:'Wahiduddin Khan'},
  {match:/qaribullah/iu,name:"The Holy Quran",author:'Hasan Al-Fatih Qaribullah and Ahmad Darwish'},
  {match:/busool/iu,name:"The Wise Quran: These Are the Verses of the Wise Book",author:'Busool'},
  {match:/tahir[- ]?ul[- ]?qadri|qadri/iu,name:'Irfan-ul-Quran',author:'Tahir-ul-Qadri'},
  {match:/rowwad/iu,name:'Explanation of the Meanings of the Noble Quran',author:'Rowwad Translation Center'},
  {match:/asad|muhammadasad/iu,name:"The Message of the Quran",author:'Muhammad Asad'},
  {match:/sarwar|muhammadsarwar/iu,name:"The Holy Quran: The Arabic Text and English Translation",author:'Muhammad Sarwar'},
  {match:/daryabadi/iu,name:'Tafseer-e-Majidi',author:'Abdul Majid Daryabadi'},
  {match:/shakir|mohammadhabibsh/iu,name:"The Quran",author:'Mohammad Habib Shakir'},
  {match:/pickthall|marmadu/iu,name:'The Meaning of the Glorious Koran',author:'Mohammed Marmaduke William Pickthall'},
  {match:/qarai|aliquliqarai/iu,name:"The Quran with an English Paraphrase",author:'Ali Quli Qarai'},
  {match:/yusuf.?ali|yusufaliorig/iu,name:"The Meaning of the Holy Quran",author:'Abdullah Yusuf Ali'},
];
export function normalizeQuranTranslationMetadata(translation: TranslationDefinition): TranslationDefinition {
  const haystack = `${translation.id} ${translation.name} ${translation.author ?? ''}`;
  const canonical = QURAN_TRANSLATION_PATTERNS.find(item => item.match.test(haystack));
  return canonical ? { ...translation, name: canonical.name, author: canonical.author } : { ...translation };
}

/** Extra English/Arabic names and common spellings used by reference parsing and list search. */
const HADITH_COLLECTION_ALIASES: Readonly<Record<string, readonly string[]>> = {
  bukhari: ['bokhari', 'bookhari', 'bohkari', 'bukharee', 'sahih bukhari', 'صحيح البخاري', 'بخاري'],
  muslim: ['moslem', 'moslim', 'sahih muslim', 'صحيح مسلم', 'مسلم'],
  abudawud: ['abu dawud', 'abu daud', 'abudaud', 'sunan abi daud', 'سنن أبي داود', 'سنن ابي داود', 'أبو داود', 'ابو داود', 'داود'],
  tirmidhi: ['tirmizi', 'tirmidhee', 'jami tirmidhi', 'jami at tirmidhi', 'jami al tirmidhi', 'جامع الترمذي', 'سنن الترمذي', 'الترمذي', 'ترمذي'],
  nasai: ['nasaee', 'nisaai', 'sunan nasai', 'sunan an nasai', 'سنن النسائي', 'النسائي', 'نسائي'],
  ibnmajah: ['ibn majah', 'ibne majah', 'sunan ibne majah', 'سنن ابن ماجه', 'سنن ابن ماجة', 'ابن ماجه', 'ابن ماجة'],
  malik: ['muwatta', 'muwatta malik', 'muwatta imam malik', 'موطأ مالك', 'موطا مالك', 'مالك'],
  ahmad: ['ahmed', 'musnad ahmad', 'musnad ahmed', 'مسند أحمد', 'مسند احمد', 'أحمد', 'احمد'],
  darimi: ['sunan darimi', 'sunan ad darimi', 'سنن الدارمي', 'الدارمي', 'دارمي'],
  nawawi40: ['nawawi', 'nawawi 40', 'forty hadith nawawi', 'the forty hadith of imam nawawi', 'الأربعون النووية', 'الاربعون النووية', 'النووية', 'نووي'],
  qudsi40: ['qudsi', 'qudsi 40', 'forty hadith qudsi', 'the forty hadith qudsi', 'الأربعون القدسية', 'الاربعون القدسية', 'القدسية', 'قدسي'],
  shahwaliullah40: ['dehlawi', 'shah waliullah', 'shah waliullah 40', 'الأربعون الولي الله', 'الدهلوية', 'دهلوي'],
  riyadussalihin: ['riyad', 'riyad as salihin', 'رياض الصالحين', 'رياض'],
  mishkat_almasabih: ['mishkat', 'مشكاة المصابيح', 'المشكاة', 'مشكاة'],
  aladab_almufrad: ['adab', 'adab al mufrad', 'al adab al mufrad', 'الأدب المفرد', 'الادب المفرد', 'الأدب', 'ادب'],
  shamail_muhammadiyah: ['shamail', 'shamail muhammadiyah', 'الشمائل المحمدية', 'الشمائل', 'شمائل'],
  bulugh_almaram: ['بلوغ المرام', 'المرام'],
  hisn: ['hisn al muslim', 'fortress of the muslim', 'حصن المسلم', 'حصن'],
  virtues: ['فضائل القرآن', 'فضائل القران', 'virtues of the quran'],
  ibnrajab50: ['ibn rajab', 'ibn rajab 50', 'جامع العلوم والحكم', 'ابن رجب'],
  'lulu-marjan': ['lulu marjan', 'اللؤلؤ والمرجان', 'اللؤلؤ والمرجان فيما اتفق عليه الشيخان'],
  hakim: ['mustadrak', 'al mustadrak', 'المستدرك', 'الحاكم', 'حاكم'],
  ibnhibban: ['صحيح ابن حبان', 'ابن حبان'],
  ibnkhuzaymah: ['صحيح ابن خزيمة', 'ابن خزيمة'],
  bazzar: ['مسند البزار', 'البزار'],
  daraqutni: ['سنن الدارقطني', 'الدارقطني'],
  abdalrazzaq: ['مصنف عبد الرزاق', 'عبد الرزاق'],
  ibnabishaybah: ['مصنف ابن أبي شيبة', 'ابن أبي شيبة', 'ابن ابي شيبة'],
  'nasai-kubra': ['sunan kubra', 'السنن الكبرى', 'السنن الكبرى للنسائي'],
  bayhaqi: ['sunan kubra bayhaqi', 'السنن الكبرى للبيهقي', 'البيهقي', 'بيهقي'],
  tayalisi: ['مسند الطيالسي', 'الطيالسي'],
  abuyaala: ['مسند أبي يعلى', 'أبو يعلى', 'ابو يعلى'],
  matalib: ['المطالب العالية', 'مطالب'],
  'tabarani-saghir': ['المعجم الصغير', 'الطبراني الصغير'],
  'tabarani-awsat': ['المعجم الأوسط', 'المعجم الاوسط', 'الطبراني الأوسط'],
  tabarani: ['المعجم الكبير', 'الطبراني', 'طبراني'],
  suyuti: ['السيوطي', 'سيوطي'],
  'yawm-laylah': ['عمل اليوم والليلة', 'اليوم والليلة'],
  adhkar: ['الأذكار', 'الاذكار', 'اذكار'],
  mujtaba: ['المجتبى', 'مجتبى'],
  shuab: ['شعب الإيمان', 'شعب الايمان', 'شعب'],
};

/** Normalized Arabic hadith-book abbreviations (ramz). `ح` is reserved for H-index references. */
const HADITH_ARABIC_RAMZ: Readonly<Record<string, string | readonly string[]>> = {
  'خ': 'bukhari', 'م': 'muslim', 'ق': ['bukhari', 'muslim'], 'د': 'abudawud', 'ت': 'tirmidhi', 'ن': 'nasai',
  'ه': 'ibnmajah', 'جه': 'ibnmajah', 'خد': 'aladab_almufrad', 'اد': 'aladab_almufrad',
  'ط': 'malik', 'حم': 'ahmad', 'ك': 'hakim', 'هق': 'bayhaqi', 'هب': 'shuab', 'ش': 'ibnabishaybah',
  'عب': 'abdalrazzaq', 'ع': 'abuyaala', 'مي': 'darimi', 'قط': 'daraqutni', 'طب': 'tabarani',
  'طس': 'tabarani-awsat', 'طص': 'tabarani-saghir', 'حب': 'ibnhibban', 'خز': 'ibnkhuzaymah',
  'عم': 'shafii', 'ر': 'rabi',
};

const ARABIC_SKELETON: Readonly<Record<string, string>> = {
  'ب': 'b', 'پ': 'p', 'ت': 't', 'ث': 't', 'ج': 'j', 'چ': 'c', 'ح': 'h', 'خ': 'k', 'د': 'd', 'ذ': 'd',
  'ر': 'r', 'ز': 'z', 'ژ': 'z', 'س': 's', 'ش': 's', 'ص': 's', 'ض': 'd', 'ط': 't', 'ظ': 'z', 'ع': '',
  'غ': 'g', 'ف': 'f', 'ق': 'q', 'ك': 'k', 'گ': 'g', 'ل': 'l', 'م': 'm', 'ن': 'n', 'ه': 'h', 'ھ': 'h',
};

function stripAliasArticles(value: string): string {
  return normalizeArabicText(value).toLocaleLowerCase('en-US')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(/\s+/u).filter(Boolean)
    .filter(word => word !== 'al' && word !== 'ال')
    .map(word => word.startsWith('ال') && word.length > 2 ? word.slice(2)
      : word.startsWith('al') && word.length > 3 ? word.slice(2) : word)
    .join(' ');
}

export function normalizeAliasKey(value: string): string {
  return stripAliasArticles(value).replace(/\s+/gu, '');
}

export function aliasSkeleton(value: string): string {
  const text = stripAliasArticles(value);
  let out = '';
  for (let index = 0; index < text.length; index++) {
    const character = text[index]!;
    const arabic = ARABIC_SKELETON[character];
    if (arabic !== undefined) { out += arabic; continue; }
    if (character < 'a' || character > 'z') continue;
    const pair = text.slice(index, index + 2);
    if (pair === 'kh') { out += 'k'; index++; continue; }
    if (pair === 'gh') { out += 'g'; index++; continue; }
    if (pair === 'sh') { out += 's'; index++; continue; }
    if (pair === 'th') { out += 't'; index++; continue; }
    if (pair === 'dh') { out += 'd'; index++; continue; }
    if (pair === 'ch') { out += 'c'; index++; continue; }
    if (pair === 'ph') { out += 'f'; index++; continue; }
    if (pair === 'ck') { out += 'k'; index++; continue; }
    if ('aeiou'.includes(character)) continue;
    out += character;
  }
  return out;
}

function collectionCandidateNames(collection: CollectionDefinition): string[] {
  const canonical = canonicalHadithCollectionId(collection.id);
  const metadata = normalizeHadithCollectionMetadata(collection);
  const names = new Set<string>();
  const add = (value: string | undefined): void => { if (value) names.add(value); };
  add(collection.id); add(canonical); add(collection.name); add(metadata.name);
  for (const [alias, target] of Object.entries(HADITH_ALIASES)) {
    if (target === canonical || target === collection.id) add(alias);
  }
  for (const alias of HADITH_COLLECTION_ALIASES[canonical] ?? []) add(alias);
  for (const alias of HADITH_COLLECTION_ALIASES[collection.id] ?? []) add(alias);
  return [...names];
}

/** Searchable names and Arabic aliases used by Hadith-book suggestion lists. */
export function hadithCollectionSearchText(collection: CollectionDefinition): string {
  return collectionCandidateNames(collection).join(' ');
}

/** Resolve Latin root spellings, English aliases, Arabic names, and Arabic ramz for a provider's books. */
export function createHadithCollectionMatcher(collections: readonly CollectionDefinition[]): { resolve(token: string): string[] | null; resolveExact(token: string): string[] | null } {
  const sorted = [...collections].sort((a, b) => hadithCollectionOrder(a.id) - hadithCollectionOrder(b.id) || a.name.localeCompare(b.name));
  const exact = new Map<string, string[]>(), skeletons = new Map<string, string[]>();
  const add = (map: Map<string, string[]>, key: string, id: string): void => {
    if (!key) return; const existing = map.get(key);
    if (!existing) map.set(key, [id]); else if (!existing.includes(id)) existing.push(id);
  };
  for (const collection of sorted) {
    for (const name of collectionCandidateNames(collection)) {
      add(exact, normalizeAliasKey(name), collection.id);
      const skeleton = aliasSkeleton(name);
      if (skeleton.length >= 2) add(skeletons, skeleton, collection.id);
    }
  }
  const idsForTarget = (target: string): string[] => sorted
    .filter(collection => collection.id === target || canonicalHadithCollectionId(collection.id) === target)
    .map(collection => collection.id);
  const unique = (ids: readonly string[]): string[] => [...new Set(ids)];
  const resolveExact = (rawToken: string): string[] | null => {
    const token = normalizeArabicDigits(rawToken).trim();
    if (!token) return null;
    const indexMatch = /^(?:h|ح)(\d{1,3})$/iu.exec(token);
    if (indexMatch) {
      const index = Number(indexMatch[1]);
      const matches = sorted.filter(collection => hadithCollectionOrder(collection.id) === index).map(collection => collection.id);
      return matches.length ? [matches[0]!] : null;
    }
    const ramzKey = normalizeArabicText(token).trim().replace(/\s+/gu, '');
    const ramz = HADITH_ARABIC_RAMZ[ramzKey];
    if (ramz !== undefined) {
      const targets = typeof ramz === 'string' ? [ramz] : ramz;
      const ids = unique(targets.flatMap(target => idsForTarget(target)));
      return ids.length ? ids : null;
    }
    const key = normalizeAliasKey(token);
    if (!key) return null;
    const exactMatches = exact.get(key);
    return exactMatches?.length ? [exactMatches[0]!] : null;
  };
  return {
    resolveExact,
    resolve(rawToken: string): string[] | null {
      const exactResult = resolveExact(rawToken);
      if (exactResult) return exactResult;
      const token = normalizeArabicDigits(rawToken).trim();
      if (!token) return null;
      const key = normalizeAliasKey(token);
      if (!key || /[0-9]/u.test(key)) return null;
      const skeleton = aliasSkeleton(token);
      if (skeleton.length < 2) return null;
      const matches = unique(skeletons.get(skeleton) ?? []);
      return matches.length === 1 ? matches : null;
    },
  };
}

/** Resolve an Arabic-only book name/ramz for the standalone reference parser. */
export function resolveArabicHadithAlias(token: string): string | null {
  const normalized = normalizeArabicDigits(token).trim();
  if (!normalized) return null;
  const ramzKey = normalizeArabicText(normalized).trim().replace(/\s+/gu, '');
  const ramz = HADITH_ARABIC_RAMZ[ramzKey];
  if (typeof ramz === 'string') return ramz;
  if (Array.isArray(ramz)) return null;
  const key = normalizeAliasKey(normalized);
  if (!key) return null;
  const canonicalIds = new Set<string>([
    ...Object.keys(HADITH_CANONICAL), ...Object.keys(HADITH_COLLECTION_ORDER), ...Object.keys(HADITH_COLLECTION_ALIASES),
  ]);
  for (const id of canonicalIds) {
    const metadata = normalizeHadithCollectionMetadata({ id, name: id, providerId: '' });
    const names = [id, canonicalHadithCollectionId(id), metadata.name, ...(HADITH_COLLECTION_ALIASES[canonicalHadithCollectionId(id)] ?? []), ...(HADITH_COLLECTION_ALIASES[id] ?? [])];
    if (names.some(name => normalizeAliasKey(name) === key)) return id;
  }
  return null;
}
