const LANGUAGE_CODE_PATTERN = /^[a-z]{2,3}(?:-[a-z0-9]+)?$/iu;
const LANGUAGE_ALIASES: Record<string, string> = {
  afar: 'aa', achinese: 'ace', afrikaans: 'af', akan: 'ak', albanian: 'sq', amharic: 'am',
  arabic: 'ar', assamese: 'as', azerbaijani: 'az', azeri: 'az', bambara: 'bm', bengali: 'bn',
  berber: 'ber', bosnian: 'bs', bulgarian: 'bg', burmese: 'my', catalan: 'ca', cebuano: 'ceb',
  'central khmer': 'km', chichewa: 'ny', chinese: 'zh', 'chinese(traditional)': 'zh-hant',
  'chinese (traditional)': 'zh-hant', 'chinese(simplified)': 'zh-hans',
  'chinese (simplified)': 'zh-hans', croatian: 'hr', czech: 'cs', dagbani: 'dag', danish: 'da',
  dari: 'fa', divehi: 'dv', dhivehi: 'dv', dutch: 'nl', english: 'en', esperanto: 'eo',
  estonian: 'et', filipino: 'tl', finnish: 'fi', french: 'fr', fulah: 'ff', fulani: 'ff',
  ganda: 'lg', georgian: 'ka', german: 'de', greek: 'el', gujarati: 'gu', hausa: 'ha',
  hebrew: 'he', hindi: 'hi', hungarian: 'hu', indonesian: 'id', iranun: 'ill', italian: 'it',
  japanese: 'ja', javanese: 'jv', kannada: 'kn', kazakh: 'kk', kendayan: 'knx', khmer: 'km',
  kinyarwanda: 'rw', kirghiz: 'ky', korean: 'ko', kurdish: 'ku', kurmanji: 'ku', kyrgyz: 'ky',
  latin: 'la', lingala: 'ln', lithuanian: 'lt', luyia: 'luy', macedonian: 'mk', malay: 'ms',
  malayalam: 'ml', maltese: 'mt', maranao: 'mrw', marathi: 'mr', nepali: 'ne', norwegian: 'no',
  oromo: 'om', panjabi: 'pa', pashto: 'ps', persian: 'fa', polish: 'pl', portuguese: 'pt',
  punjabi: 'pa', pushto: 'ps', romanian: 'ro', rundi: 'rn', russian: 'ru', serbian: 'sr',
  shona: 'sn', sindhi: 'sd', sinhala: 'si', sinhalese: 'si', slovak: 'sk', slovenian: 'sl',
  somali: 'so', sotho: 'st', spanish: 'es', swahili: 'sw', swedish: 'sv', tagalog: 'tl',
  tajik: 'tg', tamil: 'ta', tatar: 'tt', telugu: 'te', thai: 'th', turkish: 'tr', twi: 'tw',
  uighur: 'ug', ukrainian: 'uk', urdu: 'ur', uyghur: 'ug', uzbek: 'uz', vietnamese: 'vi',
  xhosa: 'xh', yau: 'yau', yoruba: 'yo', zulu: 'zu',
  'français': 'fr', 'español': 'es', 'português': 'pt', deutsch: 'de', italiano: 'it', 'türkçe': 'tr',
  'bahasa indonesia': 'id', 'فارسی': 'fa', 'اردو': 'ur', 'বাংলা': 'bn', 'kurdî / كوردی': 'ku', 'پښتو': 'ps',
  bosanski: 'bs', shqip: 'sq', 'українська': 'uk', '中文': 'zh', 'uyƣurqə / ئۇيغۇرچە': 'ug', '日本語': 'ja',
  '한국어': 'ko', 'vèneto': 'vec', 'қазақша': 'kk', 'ўзбек': 'uz', 'azərbaycanca / آذربايجان': 'az', 'тоҷикӣ': 'tg',
  'हिन्दी': 'hi', 'മലയാളം': 'ml', 'ગુજરાતી': 'gu', 'मराठी': 'mr', 'తెలుగు': 'te', 'தமிழ்': 'ta', 'සිංහල': 'si',
  'অসমীয়া': 'as', 'ភាសាខ្មែរ': 'km', 'नेपाली': 'ne', 'ไทย / phasa thai': 'th', soomaaliga: 'so', 'هَوُسَ': 'ha',
  'አማርኛ': 'am', 'yorùbá': 'yo', oromoo: 'om', suomi: 'fi', nederlands: 'nl',
  'norsk (bokmål / riksmål)': 'no', polski: 'pl', 'română': 'ro', 'русский': 'ru', 'tatarça': 'tt',
  kiswahili: 'sw', 'bahasa melayu': 'ms', 'česky': 'cs', 'ދިވެހިބަސް': 'dv', svenska: 'sv',
  'ქართული': 'ka', 'српски': 'sr', oluganda: 'lg', 'ߒߞߏ – ߞߊ߲ߡߊߛߙߋ': 'nqo', 'עברית': 'he',
}; const FALLBACK_LANGUAGE_NAMES: Record<string, string> = {
  aa: 'Afar', af: 'Afrikaans', ak: 'Akan', am: 'Amharic', ar: 'Arabic', as: 'Assamese',
  az: 'Azerbaijani', ber: 'Berber', bg: 'Bulgarian', bn: 'Bengali', bs: 'Bosnian', ca: 'Catalan',
  cs: 'Czech', da: 'Danish', de: 'German', dv: 'Divehi', en: 'English', eo: 'Esperanto',
  es: 'Spanish', et: 'Estonian', fa: 'Persian', ff: 'Fulah', fi: 'Finnish', fr: 'French',
  gu: 'Gujarati', ha: 'Hausa', he: 'Hebrew', hi: 'Hindi', hr: 'Croatian', hu: 'Hungarian',
  id: 'Indonesian', it: 'Italian', ja: 'Japanese', ka: 'Georgian', kk: 'Kazakh', km: 'Khmer',
  kn: 'Kannada', ko: 'Korean', ku: 'Kurdish', ky: 'Kyrgyz', la: 'Latin', lg: 'Ganda',
  ln: 'Lingala', lt: 'Lithuanian', luy: 'Luyia', mk: 'Macedonian', ml: 'Malayalam', mr: 'Marathi',
  mrw: 'Maranao', ms: 'Malay', mt: 'Maltese', my: 'Burmese', ne: 'Nepali', nl: 'Dutch',
  no: 'Norwegian', ny: 'Chichewa', om: 'Oromo', pa: 'Punjabi', pl: 'Polish', ps: 'Pashto',
  pt: 'Portuguese', ro: 'Romanian', ru: 'Russian', rw: 'Kinyarwanda', sd: 'Sindhi', si: 'Sinhala',
  sk: 'Slovak', sn: 'Shona', so: 'Somali', sq: 'Albanian', sr: 'Serbian', st: 'Sotho',
  sv: 'Swedish', sw: 'Swahili', ta: 'Tamil', te: 'Telugu', tg: 'Tajik', th: 'Thai', tr: 'Turkish',
  tt: 'Tatar', tw: 'Twi', ug: 'Uyghur', uk: 'Ukrainian', ur: 'Urdu', uz: 'Uzbek', vi: 'Vietnamese',
  xh: 'Xhosa', yau: 'Yau', yo: 'Yoruba', zh: 'Chinese', 'zh-hans': 'Chinese (Simplified)',
  'zh-hant': 'Chinese (Traditional)', zu: 'Zulu',
};
function ownAlias(map: Readonly<Record<string, string>>, key: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
}
let displayNames: Intl.DisplayNames | null | undefined;
function getDisplayNames(): Intl.DisplayNames | null {
  // Constructing Intl.DisplayNames initializes locale data and is noticeably
  // expensive, so only pay for it when a language label is actually needed.
  if (displayNames === undefined) {
    displayNames = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['en'], { type: 'language' }) : null;
  }
  return displayNames;
}
const normalizeCache = new Map<string, string>();
export function normalizeLanguageCode(value: string): string {
  const trimmed = value.trim(); if (!trimmed) return '';
  const normalized = trimmed.toLowerCase().replace(/\\\//gu, '/').replace(/\s+/gu, ' ');
  const cached = normalizeCache.get(normalized);
  if (cached !== undefined) return cached;
  const alias = ownAlias(LANGUAGE_ALIASES, normalized);
  const result = alias ?? normalized;
  if (normalizeCache.size >= 512) {
    const oldest = normalizeCache.keys().next().value;
    if (oldest !== undefined) normalizeCache.delete(oldest);
  } normalizeCache.set(normalized, result); return result;
} export function sanitizeLanguageCode(value: string): string | undefined {
  const code = normalizeLanguageCode(value).toLowerCase();
  return code && LANGUAGE_CODE_PATTERN.test(code) ? code : undefined;
}
export function isValidLanguageCode(value: string): boolean { return sanitizeLanguageCode(value) !== undefined; }
const languageNameCache = new Map<string, string>();
export function languageName(value: string): string {
  const code = normalizeLanguageCode(value);
  const cacheKey = `${value}\u0000${code}`;
  const cached = languageNameCache.get(cacheKey);
  if (cached !== undefined) return cached; const key = code.toLowerCase();
  let result = ownAlias(FALLBACK_LANGUAGE_NAMES, key) || (value.trim() || code); try {
    const display = getDisplayNames()?.of(code);
    if (display && display.toLowerCase() !== key) result = display;
  } catch { /* Unknown/non-BCP-47 labels are already human-readable. */ }
  if (languageNameCache.size >= 512) {
    const oldest = languageNameCache.keys().next().value;
    if (oldest !== undefined) languageNameCache.delete(oldest);
  } languageNameCache.set(cacheKey, result); return result;
}
export function languageTextLabel(value: string): string { return `${languageName(value)} Text`; }
