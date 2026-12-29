import type { CollectionDefinition, TranslationDefinition } from '../domain/models';
import { isAsciiText, normalizeArabicDigits, normalizeArabicText } from './arabic';
import { normalizeAliasKey } from './reference-normalization';
import { combineRegexPatterns, compileAliasRegex, getSharedDefaultReferenceMatcherConfig, isRegexToken, type ReferenceMatcherConfig } from './reference-matcher';
export { normalizeAliasKey };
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
  humaydi: {name:'Musnad Al-Humaydi',author:'Imam Abu Bakr Abdullah Ibn Az-Zubayr Al-Humaydi'},
  mukhtara: {name:'Al-Ahadith Al-Mukhtarah',author:"Imam Diya' Ad-Din Al-Maqdisi"},
  muntaqa: {name:'Al-Muntaqa',author:'Imam Abu Muhammad Abdullah Ibn Ali Ibn Al-Jarud'},
  tahawi: {name:"Sharh Ma'ani Al-Athar",author:'Imam Abu Jaafar Ahmad Ibn Muhammad At-Tahawi'},
  'abd-humayd': {name:'Musnad Abd Ibn Humayd',author:'Imam Abu Muhammad Abd Ibn Humayd Ibn Nasr'},
  'saeed-mansur': {name:"Sunan Sa'id Ibn Mansur",author:"Imam Abu Uthman Sa'id Ibn Mansur Ibn Shu'bah"},
  'sharh-mushkil': {name:'Sharh Mushkil Al-Athar',author:'Imam Abu Jaafar Ahmad Ibn Muhammad At-Tahawi'},
  marasil: {name:'Al-Marasil (Abu Dawud)',author:'Imam Abu Dawud Sulayman Ibn Al-Ashath As-Sijistani'},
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
  mujtaba:40, shuab:41, humaydi:42, mukhtara:43, muntaqa:44, tahawi:45, 'abd-humayd':46,
  'saeed-mansur':47, 'sharh-mushkil':48, marasil:49,
};
const hasOwn = (record: object, key: string): boolean => Object.prototype.hasOwnProperty.call(record, key);
export function canonicalHadithCollectionId(id:string):string { return hasOwn(HADITH_ALIASES,id) ? HADITH_ALIASES[id]! : id; }
export function hadithCollectionOrder(id:string):number {
  const canonical = canonicalHadithCollectionId(id);
  return hasOwn(HADITH_COLLECTION_ORDER,canonical) ? HADITH_COLLECTION_ORDER[canonical]! : 99;
}
export function formatHadithCollectionLabel(collection:CollectionDefinition):string {
  return `${String(hadithCollectionOrder(collection.id)).padStart(2,'0')} ${normalizeHadithCollectionMetadata(collection).name}`;
}
export function normalizeHadithCollectionMetadata(collection: CollectionDefinition): CollectionDefinition {
  const canonicalId = canonicalHadithCollectionId(collection.id);
  const canonical = hasOwn(HADITH_CANONICAL,canonicalId) ? HADITH_CANONICAL[canonicalId] : undefined;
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
  abudawud: ['abu dawud', 'abu daud', 'abudaud', 'abdwd', 'abwd', 'dwod', 'dwd', 'sunan abi daud', 'سنن أبي داود', 'سنن ابي داود', 'أبو داود', 'ابو داود', 'داود'],
  tirmidhi: ['tirmizi', 'tirmidhee', 'jami tirmidhi', 'jami at tirmidhi', 'jami al tirmidhi', 'جامع الترمذي', 'سنن الترمذي', 'الترمذي', 'ترمذي'],
  nasai: ['nsi', 'nasaee', 'nisaai', 'sunan nasai', 'sunan an nasai', 'سنن النسائي', 'النسائي', 'نسائي'],
  ibnmajah: ['ibn majah', 'ibne majah', 'sunan ibne majah', 'سنن ابن ماجه', 'سنن ابن ماجة', 'ابن ماجه', 'ابن ماجة'],
  malik: ['muwatta', 'muwattamalik', 'muwatta malik', 'muwatta imam malik', 'موطأ مالك', 'موطا مالك', 'مالك'],
  ahmad: ['ahmed', 'musnad ahmad', 'musnad ahmed', 'مسند أحمد', 'مسند احمد', 'أحمد', 'احمد'],
  darimi: ['sunan darimi', 'sunan ad darimi', 'سنن الدارمي', 'الدارمي', 'دارمي'],
  nawawi40: ['nawawi', 'nawawi 40', 'fortyhadith', 'arbaeen', 'forty hadith nawawi', 'the forty hadith of imam nawawi', 'الأربعون النووية', 'الاربعون النووية', 'النووية', 'نووي'],
  qudsi40: ['qudsi', 'qudsi 40', 'forty hadith qudsi', 'the forty hadith qudsi', 'الأربعون القدسية', 'الاربعون القدسية', 'القدسية', 'قدسي'],
  shahwaliullah40: ['dehlawi', 'shah waliullah', 'shah waliullah 40', 'الأربعون الولي الله', 'الدهلوية', 'دهلوي'],
  riyadussalihin: ['riyad', 'riyadassalihin', 'rydslhn', 'riyad as salihin', 'رياض الصالحين', 'رياض'],
  mishkat_almasabih: ['mishkat', 'مشكاة المصابيح', 'المشكاة', 'مشكاة'],
  aladab_almufrad: ['adab', 'adab al mufrad', 'al adab al mufrad', 'الأدب المفرد', 'الادب المفرد', 'الأدب', 'ادب'],
  shamail_muhammadiyah: ['shamail', 'shamail muhammadiyah', 'الشمائل المحمدية', 'الشمائل', 'شمائل'],
  bulugh_almaram: ['bam', 'bm', 'blgm', 'blghmrm', 'bulughalmaram', 'بلوغ المرام', 'المرام'],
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
  shuab: ['shuab', 'shuabaliman', 'شعب الإيمان', 'شعب الايمان', 'شعب'],
  humaydi: ['humaydi', 'musnad al humaydi', 'الحميدي', 'مسند الحميدي'],
  mukhtara: ['mukhtara', 'al ahadith al mukhtarah', 'المختارة', 'الأحاديث المختارة'],
  muntaqa: ['muntaqa', 'al muntaqa', 'المنتقى'],
  tahawi: ['tahawi', 'sharh maani al athar', 'معاني الآثار', 'الطحاوي'],
  'abd-humayd': ['abd humayd', 'abd ibn humayd', 'مسند عبد بن حميد', 'عبد بن حميد'],
  'saeed-mansur': ['saeed mansur', 'said mansur', 'sunan said ibn mansur', 'سعيد بن منصور'],
  'sharh-mushkil': ['sharh mushkil', 'sharh mushkil al athar', 'مشكل الآثار'],
  marasil: ['marasil', 'al marasil', 'مراسيل', 'المراسيل'],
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

function collectionSkeletonNames(collection: CollectionDefinition): string[] {
  const canonical = canonicalHadithCollectionId(collection.id);
  const metadata = normalizeHadithCollectionMetadata(collection);
  const names = new Set<string>();
  const add = (value: string | undefined): void => { if (value) names.add(value); };
  add(collection.id); add(canonical); add(collection.name); add(metadata.name);
  return [...names];
}

function collectionAliasNames(collection: CollectionDefinition): string[] {
  const canonical = canonicalHadithCollectionId(collection.id);
  const aliases = new Set<string>();
  const add = (value: string | undefined): void => { if (value) aliases.add(value); };
  for (const [alias, target] of Object.entries(HADITH_ALIASES)) {
    if (target === canonical || target === collection.id) add(alias);
  }
  for (const alias of hasOwn(HADITH_COLLECTION_ALIASES,canonical) ? HADITH_COLLECTION_ALIASES[canonical]! : []) add(alias);
  for (const alias of hasOwn(HADITH_COLLECTION_ALIASES,collection.id) ? HADITH_COLLECTION_ALIASES[collection.id]! : []) add(alias);
  return [...aliases];
}

function collectionCandidateNames(collection: CollectionDefinition): string[] {
  return [...new Set([...collectionSkeletonNames(collection), ...collectionAliasNames(collection)])];
}

export interface HadithCollectionSearchParts {
  readonly names: readonly string[];
  readonly aliases: readonly string[];
  readonly authors: readonly string[];
}

/** Field-separated searchable names, aliases, and authors for Hadith-book suggestion lists. */
export function hadithCollectionSearchParts(collection: CollectionDefinition): HadithCollectionSearchParts {
  const metadata = normalizeHadithCollectionMetadata(collection);
  const names = collectionSkeletonNames(collection);
  const aliases = collectionAliasNames(collection);
  const authors = [...new Set([collection.author, metadata.author].filter((value): value is string => Boolean(value)))];
  return { names, aliases, authors };
}

/** Searchable names and Arabic aliases used by Hadith-book suggestion lists. */
export function hadithCollectionSearchText(collection: CollectionDefinition): string {
  return collectionCandidateNames(collection).join(' ');
}

export interface HadithCollectionMatcher {
  resolve(token: string): string[] | null;
  resolveExact(token: string): string[] | null;
  resolveRegex(token: string): string[] | null;
}

/** Resolve configured Hadith aliases, Arabic names, H indexes, and Arabic ramz for a provider's books. */
export function createHadithCollectionMatcher(
  collections: readonly CollectionDefinition[],
  config: ReferenceMatcherConfig = getSharedDefaultReferenceMatcherConfig(),
): HadithCollectionMatcher {
  const sorted = [...collections].sort((a, b) => hadithCollectionOrder(a.id) - hadithCollectionOrder(b.id) || a.name.localeCompare(b.name));
  const unique = (ids: readonly string[]): string[] => [...new Set(ids)];
  const targetIds = new Map<string, string[]>();
  const addTargetId = (target: string, id: string): void => {
    let ids = targetIds.get(target);
    if (!ids) { ids = []; targetIds.set(target, ids); }
    if (!ids.includes(id)) ids.push(id);
  };
  const orderIds = new Map<number, string[]>();
  for (const collection of sorted) {
    const canonical = canonicalHadithCollectionId(collection.id);
    addTargetId(collection.id, collection.id);
    addTargetId(canonical, collection.id);
    const order = hadithCollectionOrder(collection.id);
    const ids = orderIds.get(order);
    if (ids) ids.push(collection.id); else orderIds.set(order, [collection.id]);
  }
  const idsForTarget = (target: string): string[] => targetIds.get(target) ?? [];
  const entryIdsByKey = new Map<string, string[]>();
  const addAlias = (value: string | undefined, id: string): void => {
    if (!value) return;
    const key = normalizeAliasKey(value);
    if (!key) return;
    const existing = entryIdsByKey.get(key);
    if (!existing) entryIdsByKey.set(key, [id]);
    else if (!existing.includes(id)) existing.push(id);
  };
  const SIX_BOOKS = new Set(['bukhari', 'muslim', 'abudawud', 'tirmidhi', 'nasai', 'ibnmajah']);
  const entryPriority = (id: string): number => {
    const canonical = canonicalHadithCollectionId(id);
    if (SIX_BOOKS.has(canonical)) return 0;
    return hadithCollectionOrder(canonical) <= 10 ? 1 : 2;
  };
  const regexRules: Array<{ regex: RegExp; id: string; priority: number; ids: string[] }> = [];
  const regexPatterns: string[] = [];
  for (const entry of config.hadith) {
    addAlias(entry.id, entry.id);
    addAlias(entry.name, entry.id);
    for (const alias of entry.aliases) addAlias(alias, entry.id);
    const priority = entryPriority(entry.id);
    const ids = unique(idsForTarget(entry.id));
    for (const pattern of entry.regexAliases ?? []) {
      const regex = compileAliasRegex(pattern);
      if (regex) { regexRules.push({ regex, id: entry.id, priority, ids }); regexPatterns.push(pattern); }
    }
  }
  const combinedRegex = combineRegexPatterns(regexPatterns);
  const exactByKey = new Map<string, string[]>();
  for (const [key, entryIds] of entryIdsByKey) {
    if (entryIds.length !== 1) continue;
    const ids = unique(idsForTarget(entryIds[0]!));
    if (ids.length) exactByKey.set(key, ids);
  }
  const EXACT_CACHE_LIMIT = 2000;
  const exactCache = new Map<string, string[] | null>();
  const resolveExact = (rawToken: string): string[] | null => {
    const cachedExact = exactCache.get(rawToken);
    if (cachedExact !== undefined) return cachedExact;
    const token = normalizeArabicDigits(rawToken).trim();
    let result: string[] | null = null;
    if (token) {
      const first = token.charCodeAt(0);
      const restLength = token.length - 1;
      let hIndexMatched = false;
      if ((first === 72 || first === 104 || first === 0x062d) && restLength >= 1 && restLength <= 3) {
        let allDigits = true;
        for (let index = 1; index < token.length; index++) {
          const code = token.charCodeAt(index);
          if (code < 48 || code > 57) { allDigits = false; break; }
        }
        if (allDigits) {
          hIndexMatched = true;
          const matches = orderIds.get(Number(token.slice(1)));
          result = matches?.length === 1 ? [matches[0]!] : null;
        }
      }
      if (!hIndexMatched) {
        let ramz: string | readonly string[] | undefined;
        if (!isAsciiText(token)) {
          const ramzKey = normalizeArabicText(token).trim().replace(/\s+/gu, '');
          ramz = hasOwn(HADITH_ARABIC_RAMZ,ramzKey) ? HADITH_ARABIC_RAMZ[ramzKey] : undefined;
        }
        if (ramz !== undefined) {
          const targets = typeof ramz === 'string' ? [ramz] : ramz;
          const ids = unique(targets.flatMap(target => idsForTarget(target)));
          result = ids.length ? ids : null;
        } else {
          const key = normalizeAliasKey(token);
          const ids = key ? exactByKey.get(key) : undefined;
          result = ids ? [...ids] : null;
        }
      }
    }
    if (exactCache.size >= EXACT_CACHE_LIMIT) {
      const oldest = exactCache.keys().next().value;
      if (oldest !== undefined) exactCache.delete(oldest);
    }
    exactCache.set(rawToken, result);
    return result;
  };
  const REGEX_CACHE_LIMIT = 2000;
  const regexCache = new Map<string, string[] | null>();
  const resolveRegex = (rawToken: string): string[] | null => {
    const token = normalizeArabicDigits(rawToken).trim();
    if (!token) return null;
    const cachedRegex = regexCache.get(token);
    if (cachedRegex !== undefined) return cachedRegex;
    let result: string[] | null = null;
    if (isRegexToken(token) && (!combinedRegex || combinedRegex.test(token))) {
      let bestPriority = Number.POSITIVE_INFINITY;
      let best: string[][] = [];
      const seenIds = new Set<string>();
      for (const rule of regexRules) {
        if (rule.priority > bestPriority) continue;
        if (!rule.regex.test(token)) continue;
        if (seenIds.has(rule.id)) continue;
        seenIds.add(rule.id);
        if (!rule.ids.length) continue;
        if (rule.priority < bestPriority) { bestPriority = rule.priority; best = [rule.ids]; }
        else best.push(rule.ids);
      }
      result = best.length === 1 ? best[0]! : null;
    }
    if (regexCache.size >= REGEX_CACHE_LIMIT) {
      const oldest = regexCache.keys().next().value;
      if (oldest !== undefined) regexCache.delete(oldest);
    }
    regexCache.set(token, result);
    return result;
  };
  return { resolveExact, resolveRegex, resolve: rawToken => resolveExact(rawToken) ?? resolveRegex(rawToken) };
}

/** Resolve an Arabic-only book name/ramz for the standalone reference parser. */
export function resolveArabicHadithAlias(token: string): string | null {
  const normalized = normalizeArabicDigits(token).trim();
  if (!normalized) return null;
  const ramzKey = normalizeArabicText(normalized).trim().replace(/\s+/gu, '');
  const ramz = hasOwn(HADITH_ARABIC_RAMZ,ramzKey) ? HADITH_ARABIC_RAMZ[ramzKey] : undefined;
  if (typeof ramz === 'string') return ramz;
  if (Array.isArray(ramz)) return null;
  const key = normalizeAliasKey(normalized);
  if (!key) return null;
  const canonicalIds = new Set<string>([
    ...Object.keys(HADITH_CANONICAL), ...Object.keys(HADITH_COLLECTION_ORDER), ...Object.keys(HADITH_COLLECTION_ALIASES),
  ]);
  for (const id of canonicalIds) {
    const metadata = normalizeHadithCollectionMetadata({ id, name: id, providerId: '' });
    const canonicalId = canonicalHadithCollectionId(id);
    const names = [id, canonicalId, metadata.name,
      ...(hasOwn(HADITH_COLLECTION_ALIASES,canonicalId) ? HADITH_COLLECTION_ALIASES[canonicalId]! : []),
      ...(hasOwn(HADITH_COLLECTION_ALIASES,id) ? HADITH_COLLECTION_ALIASES[id]! : [])];
    if (names.some(name => normalizeAliasKey(name) === key)) return id;
  }
  return null;
}
