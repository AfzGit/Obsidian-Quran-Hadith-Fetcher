import { isAsciiText } from './arabic';
const ARABIC_CANONICAL_MAP: Record<string, string> = { 'ٱ':'ا', 'أ':'ا', 'إ':'ا', 'آ':'ا', '\u0649':'\u064A', '\u06CC':'\u064A', '\u06C1':'\u0647' };
let salutationTrigger: RegExp | null = null;
function salutationTriggerRegex(): RegExp {
  // Regex literals compile lazily in V8; keep text-normalization patterns out
  // of module evaluation so they are built only when a fetch is processed.
  return salutationTrigger ??= /s\.?\s*a\.?\s*w|p\.?\s*b\.?\s*u\.?\s*h|peace|bless|صل|ﷺ|QHFBLESSINGTOKEN/iu;
}
let asciiExceptBlessing: RegExp | null = null;
const isAsciiExceptBlessing = (text: string): boolean => (asciiExceptBlessing ??= /^[^\u0080-\ufdf9\ufdfb-\uFFFF]*$/).test(text);
let arabicTokenFold: Record<string, string> | null = null;
function getArabicTokenFold(): Record<string, string> {
  if (!arabicTokenFold) {
    const fold: Record<string, string> = { ...ARABIC_CANONICAL_MAP, 'ـ': '' };
    for (const [from, to] of [[0x064b, 0x065f], [0x0670, 0x0670], [0x06d6, 0x06ed], [0x08d4, 0x08ff]]) {
      for (let code = from!; code <= to!; code++) fold[String.fromCharCode(code)] = '';
    }
    arabicTokenFold = fold;
  }
  return arabicTokenFold;
}
let arabicTokenStrip: RegExp | null = null;
function arabicTokenStripRegex(): RegExp {
  return arabicTokenStrip ??= /[\u064B-\u065F\u0670\u06D6-\u06ED\u08D4-\u08FFـ\u0649\u06CC\u06C1ٱأإآ]/gu;
}
function probeSalutationText(text: string): string {
  const fold = getArabicTokenFold();
  return text.replace(arabicTokenStripRegex(), character => fold[character] ?? '');
}
let arabicTokenEdgeTrim: RegExp | null = null;
const arabicTokenCache = new Map<string, string>();
const ARABIC_TOKEN_CACHE_LIMIT = 4096;
function normalizeArabicToken(token: string): string {
  const cached = arabicTokenCache.get(token);
  if (cached !== undefined) return cached;
  const fold = getArabicTokenFold();
  const normalized = token.replace(arabicTokenStripRegex(), character => fold[character] ?? '').replace(arabicTokenEdgeTrim ??= /^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu, '');
  if (token.length <= 64) {
    if (arabicTokenCache.size >= ARABIC_TOKEN_CACHE_LIMIT) {
      const oldest = arabicTokenCache.keys().next().value;
      if (oldest !== undefined) arabicTokenCache.delete(oldest);
    }
    arabicTokenCache.set(token, normalized);
  }
  return normalized;
}
const ARABIC_PHRASES = [['صلي', 'الله', 'عليه', 'وسلم'], ['صلي', 'الله', 'عليه', 'و', 'سلم']];
function protectExistingBlessings(text: string): { text: string; tokens: string[] } {
  if (!text.includes('ﷺ')) return { text, tokens: [] };
  const tokens: string[] = [];
  const protectedText = text.replace(/\(\s*ﷺ\s*\)|ﷺ/gu, match => {
    const token = `QHFBLESSINGTOKEN${tokens.length}X`; tokens.push(match);
    return token;
  }); return { text: protectedText, tokens };
} function restoreBlessings(text: string, tokens: readonly string[]): string {
  if (!tokens.length) return text;
  return text.replace(/QHFBLESSINGTOKEN(\d+)X/gu, (_, index: string) => tokens[Number(index)] ?? 'ﷺ');
}
function normalizeArabicBlessingCore(text: string, restoreExisting = true, protectExisting = true): string {
  if (isAsciiText(text)) return text;
  if (!text.includes('ص') && !text.includes('ﷺ') && !text.includes('QHFBLESSINGTOKEN')) return text.normalize('NFKC');
  const probeText = probeSalutationText(text);
  if (!probeText.includes('صلي') && !text.includes('ﷺ') && !text.includes('QHFBLESSINGTOKEN')) return text.normalize('NFKC');
  const protectedValue = protectExisting ? protectExistingBlessings(text) : { text, tokens: [] };
  const normalizedText = protectedValue.text.normalize('NFKC');
  const tokens = [...normalizedText.matchAll(/\S+/gu)].map(m => {
    const raw = m[0]; let leftTrim = 0; let rightTrim = raw.length;
    while (leftTrim < rightTrim && !/[\p{L}\p{M}]/u.test(raw[leftTrim]!)) leftTrim++;
    while (rightTrim > leftTrim && !/[\p{L}\p{M}]/u.test(raw[rightTrim - 1]!)) rightTrim--;
    return { raw, start: (m.index ?? 0) + leftTrim, end: (m.index ?? 0) + rightTrim, core: raw.slice(leftTrim, rightTrim) };
  }); const normalized = tokens.map(t => normalizeArabicToken(t.core));
  const replacements: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < normalized.length;) { let matched = false;
    for (const phrase of ARABIC_PHRASES) {
      if (i + phrase.length <= normalized.length && phrase.every((part, j) => normalized[i + j] === part)) {
        replacements.push({ start: tokens[i]!.start, end: tokens[i + phrase.length - 1]!.end });
        i += phrase.length; matched = true; break;
      }
    } if (!matched) i++;
  } let out = ''; let cursor = 0; for (const replacement of replacements) {
    out += normalizedText.slice(cursor, replacement.start) + 'ﷺ';
    cursor = replacement.end;
  } out += normalizedText.slice(cursor);
  return restoreExisting ? restoreBlessings(out, protectedValue.tokens) : out;
}
export function normalizeArabicBlessing(text: string): string { return normalizeArabicBlessingCore(text); }
let blessingEnglishPatterns: {
  bare: Array<[RegExp, 'BARE' | 'SPACE']>;
  parenthesized: RegExp[];
  english: RegExp[];
} | null = null;
function getBlessingEnglishPatterns(): NonNullable<typeof blessingEnglishPatterns> {
  return blessingEnglishPatterns ??= {
    bare: [
      [/\bmay\s+peace\s+and\s+blessings\s+be\s+upon\s+him(?=$|[^\p{L}\p{M}\p{N}_])/giu, 'BARE'], [/[,]\s*may\s+peace\s+and\s+blessing\s+be\s+upon\s+him\s*,?/giu, 'SPACE'],
      [/\bmay\s+peace\s+and\s+blessing\s+be\s+upon\s+him(?=$|[^\p{L}\p{M}\p{N}_])/giu, 'BARE'],
      [/^may\s+peace\s+and\s+blessings\s+of\s+(?:Allah|God)\s+upon\s+him(?=$|[^\p{L}\p{M}\p{N}_])/iu, 'BARE'],
      [/^peace\s+and\s+blessings\s+of\s+(?:Allah|God)\s+upon\s+him(?=$|[^\p{L}\p{M}\p{N}_])/iu, 'BARE'],
      [/,\s*peace\s+and\s+blessings\s+of\s+(?:Allah|God)\s+upon\s+him(?:\s*,)?(?=$|[^\p{L}\p{M}\p{N}_])/giu, 'SPACE'],
      [/,\s*may\s+peace\s+and\s+blessings\s+of\s+(?:Allah|God)\s+upon\s+him(?:\s*,)?(?=$|[^\p{L}\p{M}\p{N}_])/giu, 'SPACE'],
      [/^,\s*may\s+(?:Allah|God)\s+bless\s+him\s+and\s+(?:grant|give)\s+him\s+peace(?:\s*,)?/iu, 'BARE'],
      [/^may\s+(?:Allah|God)\s+bless\s+him\s+and\s+(?:grant|give)\s+him\s+peace(?:\s*,)?(?=$|[^\p{L}\p{M}\p{N}_])/iu, 'BARE'],
      [/(?:,\s+|\s+)may\s+(?:Allah|God)\s+bless\s+him\s+and\s+(?:grant|give)\s+him\s+peace(?:\s*,)?(?=$|[^\p{L}\p{M}\p{N}_])/giu, 'SPACE'],
    ],
    parenthesized: [
      /\(\s*(?:may\s+)?peace\s+and\s+blessings\s+of\s+(?:Allah|God)\s+upon\s+him\s*\)/giu, /\(\s*(?:may\s+)?(?:Allah|God)\s+bless\s+him\s+and\s+(?:grant|give)\s+him\s+peace\s*\)/giu,
    ],
    english: [
      /\b(?:S\.\s*A\.\s*W\.\s*S\.?|S\.\s*A\.\s*W\.?|P\.\s*B\.\s*U\.\s*H\.?|may\s+peace\s+be\s+upon\s+him|peace\s+and\s+blessings\s+be\s+upon\s+him|peace\s+be\s+upon\s+him)(?=$|[^\p{L}\p{M}])/giu,
      /\b(?:S\s+A\s+W(?:\s+S)?|SAWS|SAW|P\s+B\s+U\s+H|PBUH)(?=$|[^\p{L}\p{M}])/gu,
    ],
  };
}
export function normalizeBlessing(text: string): string {
  if (!text.includes('ﷺ')) {
    if (!salutationTriggerRegex().test(text)) return isAsciiText(text) ? text : text.normalize('NFKC');
  } else if (!salutationTriggerRegex().test(text) && isAsciiExceptBlessing(text)) return text;
  const protectedValue = protectExistingBlessings(text);
  let out = protectedValue.text;
  const patterns = getBlessingEnglishPatterns();
  for (const [pattern, replacement] of patterns.bare) out = out.replace(pattern, replacement === 'SPACE' ? ' ﷺ' : 'ﷺ');
  out = normalizeArabicBlessingCore(out, false, false);
  for (const pattern of patterns.parenthesized) out = out.replace(pattern, '(ﷺ)');
  for (const pattern of patterns.english) out = out.replace(pattern, 'ﷺ');
  out = out.replace(/\(\s*ﷺ\s*\)/gu, '(ﷺ)');
  return restoreBlessings(out, protectedValue.tokens);
}
export interface ReplacementRule { id: string; language: 'en'; title: string; description: string; from: string; to: string; enabled: boolean; caseSensitive: boolean; }
export const DEFAULT_REPLACEMENT_RULES: ReplacementRule[] = [
  { id:'lord-to-rabb', language:'en', title:'Fix Inaccurate translation of Rabb', description:'Lord is an inaccurate and restrictive translation of the word Rabb. The word Rabb is more detailed in meaning and has no alternative in the english language', from:'Lord', to:'Rabb', enabled:true, caseSensitive:false },
  { id:'verse-to-ayat', language:'en', title:'Fix Mistranslation of Ayah', description:'Verse means a part of a poem or Bible, and this is a grave mistranslation of the word Ayah.', from:'Verse', to:'Ayah', enabled:true, caseSensitive:false },
  { id:'verses-to-ayat', language:'en', title:'Fix Mistranslation of Ayaat', description:'', from:'Verses', to:'Ayaat', enabled:true, caseSensitive:false },
  { id:'quran-apostrophe', language:'en', title:'Use Standard English spelling for Quran', description:'', from:"Qur'an", to:'Quran', enabled:false, caseSensitive:false },
  { id:'ayesha-backtick', language:'en', title:'Use Standard English spelling for Ayesha', description:'', from:'`Ayesha', to:'Ayesha', enabled:false, caseSensitive:false },
  { id:'apostle-to-messenger', language:'en', title:'Apostle To more well known Messenger', description:'', from:'Apostle', to:'Messenger', enabled:true, caseSensitive:false },
  { id:'apostles-to-messengers', language:'en', title:'Apostles To more well known Messengers', description:'', from:'Apostles', to:'Messengers', enabled:true, caseSensitive:false },
  { id:'b-to-ibn', language:'en', title:'Expand abbreviated Ibn', description:'', from:'b.', to:'Ibn', enabled:true, caseSensitive:false },
];
export interface ReplacementRuleExport { version: 1; type: 'quran-hadith-fetcher-conversions'; conversions: ReplacementRule[]; }
export function serializeCustomReplacementRules(rules: readonly ReplacementRule[]): string {
  const conversions = rules.filter(rule => rule.id.startsWith('custom-')).map(rule => ({
    id: rule.id, language: 'en' as const, title: rule.title, description: rule.description,
    from: rule.from, to: rule.to, enabled: rule.enabled, caseSensitive: false,
  }));
  const payload: ReplacementRuleExport = { version: 1, type: 'quran-hadith-fetcher-conversions', conversions };
  return JSON.stringify(payload, null, 2);
}
export function parseCustomReplacementRulesJson(raw: string): ReplacementRule[] {
  let parsed: unknown; try { parsed = JSON.parse(raw); }
  catch { throw new Error('The selected file is not valid JSON.'); }
  const candidates = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { conversions?: unknown }).conversions)
      ? (parsed as { conversions: unknown[] }).conversions
      : null;
  if (!candidates) throw new Error('The JSON file does not contain a conversions list.');
  const rules: ReplacementRule[] = []; candidates.forEach((value, index) => {
    if (!value || typeof value !== 'object') return;
    const rule = value as Partial<ReplacementRule>;
    const from = typeof rule.from === 'string' ? rule.from.trim() : '';
    const to = typeof rule.to === 'string' ? rule.to.trim() : '';
    if (!from || !to) return;
    const id = typeof rule.id === 'string' && rule.id.trim() ? rule.id.trim() : `custom-import-${index + 1}`;
    rules.push({
      id: id.startsWith('custom-') ? id : `custom-${id}`, language: 'en',
      title: typeof rule.title === 'string' && rule.title.trim() ? rule.title.trim() : 'Custom conversion',
      description: typeof rule.description === 'string' ? rule.description : '',
      from, to, enabled: rule.enabled !== false, caseSensitive: false,
    });
  });
  if (!rules.length) throw new Error('No valid custom conversions were found in the JSON file.');
  return rules;
} function isWordCharacter(value: string | undefined): boolean {
  return value !== undefined && /[\p{L}\p{M}\p{N}_]/u.test(value);
}
function lowercaseSearchCharacter(character: string): string {
  const simple = character.toLowerCase();
  return simple === character ? character : character.toLocaleLowerCase('en-US');
}
function buildSearchHaystack(text: string, lower: boolean): { haystack: string; starts: number[]; ends: number[] } {
  if (!lower) {
    const starts = new Array<number>(text.length);
    const ends = new Array<number>(text.length);
    for (let index = 0; index < text.length; index++) { starts[index] = index; ends[index] = index + 1; }
    return { haystack: text, starts, ends };
  }
  const starts: number[] = []; const ends: number[] = [];
  const segments: string[] = [];
  for (let position = 0; position < text.length;) {
    const code = text.charCodeAt(position);
    if (code < 128) {
      let end = position + 1;
      while (end < text.length && text.charCodeAt(end) < 128) end++;
      segments.push(text.slice(position, end).toLowerCase());
      for (let index = position; index < end; index++) { starts.push(index); ends.push(index + 1); }
      position = end;
      continue;
    }
    const character = String.fromCodePoint(text.codePointAt(position)!);
    const segment = lowercaseSearchCharacter(character);
    segments.push(segment);
    for (let index = 0; index < segment.length; index++) { starts.push(position); ends.push(position + character.length); }
    position += character.length;
  }
  return { haystack: segments.join(''), starts, ends };
}
function isAsciiWordCharacter(value: string | undefined): boolean {
  if (value === undefined || value.length !== 1) return false;
  const code = value.charCodeAt(0);
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
}
function replaceCustomLiteralAscii(text: string, probe: string, needle: string, replacement: string): string {
  let output = '', cursor = 0, searchFrom = 0;
  while (searchFrom <= probe.length - needle.length) {
    const index = probe.indexOf(needle, searchFrom); if (index < 0) break;
    const end = index + needle.length;
    if (!isAsciiWordCharacter(text[index - 1]) && !isAsciiWordCharacter(text[end])) output += text.slice(cursor, index) + replacement;
    else output += text.slice(cursor, end);
    cursor = end; searchFrom = end;
  }
  return output + text.slice(cursor);
}
function replaceCustomLiteral(text: string, source: string, replacement: string, caseSensitive: boolean): string {
  if (!source) return text;
  const needle = caseSensitive ? source : source.toLocaleLowerCase('en-US');
  if (isAsciiText(text) && isAsciiText(source)) {
    const probe = caseSensitive ? text : text.toLowerCase();
    if (!probe.includes(needle)) return text;
    return replaceCustomLiteralAscii(text, probe, needle, replacement);
  }
  const { haystack, starts, ends } = buildSearchHaystack(text, !caseSensitive);
  let output = ''; let cursor = 0; let searchFrom = 0;
  while (searchFrom <= haystack.length - needle.length) {
    const index = haystack.indexOf(needle, searchFrom); if (index < 0) break;
    const start = starts[index]!; const end = ends[index + needle.length - 1]!;
    if (!isWordCharacter(text[start - 1]) && !isWordCharacter(text[end])) {
      output += text.slice(cursor, start) + replacement;
    } else { output += text.slice(cursor, end);
    } cursor = end; searchFrom = index + needle.length;
  } return output + text.slice(cursor);
} let arabicRunPattern: RegExp | null = null;
const arabicRunRegex = (): RegExp => arabicRunPattern ??= /(\p{Script=Arabic}[\p{Script=Arabic}\p{M}]*)/u;
const ROMAN_REPLACEMENTS: Readonly<Record<string, string>> = {
  '‘': "'", '’': "'", '‚': "'", '‛': "'", 'ʻ': "'", 'ʼ': "'",
  '“': '"', '”': '"', '„': '"', '‟': '"',
  '‐': '-', '‑': '-', '‒': '-', '–': '-', '—': '-', '―': '-', '…': '...', '\u00a0': ' ',
  'ʿ': '', 'ʾ': '', 'Æ': 'AE', 'æ': 'ae', 'Œ': 'OE', 'œ': 'oe', 'Ð': 'D', 'ð': 'd',
  'Þ': 'TH', 'þ': 'th', 'Ł': 'L', 'ł': 'l', 'Ø': 'O', 'ø': 'o', 'Đ': 'D', 'đ': 'd',
  'Ħ': 'H', 'ħ': 'h', 'ı': 'i', 'Ŧ': 'T', 'ŧ': 't', 'Ə': 'E', 'ə': 'e', 'ß': 'ss',
};
let combiningMarkChar: RegExp | null = null;
export function convertToRomanEnglish(text: string): string {
  if (isAsciiExceptBlessing(text)) return text;
  const protectedValue = protectExistingBlessings(text);
  if (isAsciiText(protectedValue.text)) return text;
  const arabicRun = arabicRunRegex();
  const converted = arabicRun.test(protectedValue.text)
    ? protectedValue.text.split(arabicRun)
      .map(segment => arabicRunRegex().test(segment) ? segment : romanizeLatinSegment(segment)).join('')
    : romanizeLatinSegment(protectedValue.text);
  return restoreBlessings(converted, protectedValue.tokens);
} function romanizeLatinSegment(text: string): string {
  if (isAsciiText(text)) return text;
  const normalized = text.normalize('NFKD');
  let output = '', runStart = 0;
  for (let index = 0; index < normalized.length;) {
    if (normalized.charCodeAt(index) < 128) { index++; continue; }
    output += normalized.slice(runStart, index);
    const codePoint = normalized.codePointAt(index)!;
    const character = String.fromCodePoint(codePoint);
    const replacement = ROMAN_REPLACEMENTS[character];
    if (replacement !== undefined) output += replacement;
    else if ((combiningMarkChar ??= /\p{M}/u).test(character)) { /* drop the mark */ }
    else output += character;
    index += character.length;
    runStart = index;
  }
  return output + normalized.slice(runStart);
} let standaloneRaPattern: RegExp | null = null;
const standaloneRaRegex = (): RegExp => standaloneRaPattern ??= /(^|[^\p{L}\p{M}\p{N}])R\.?A\.?(?![.\p{L}\p{M}\p{N}])/giu;
let raEnglishPatterns: readonly [RegExp,string][] | null = null;
function getRaEnglishPatterns(): readonly [RegExp,string][] {
  return raEnglishPatterns ??= [
    [/,\s*May\s+(?:Allah|God)\s+be\s+pleased\s+with\s+Him(?:\s*,)?/giu, ' رضي اللّه عنه'],
    [/,\s*May\s+(?:Allah|God)\s+be\s+pleased\s+with\s+Her(?:\s*,)?/giu, ' رضي اللّه عنها'],
    [/,\s*May\s+(?:Allah|God)\s+be\s+pleased\s+with\s+them(?:\s*,)?/giu, ' رضي اللّه عنهم'],
    [/\bMay\s+(?:Allah|God)\s+be\s+pleased\s+with\s+Him\b/giu, 'رضي اللّه عنه'],
    [/\bMay\s+(?:Allah|God)\s+be\s+pleased\s+with\s+Her\b/giu, 'رضي اللّه عنها'],
    [/\bMay\s+(?:Allah|God)\s+be\s+pleased\s+with\s+them\b/giu, 'رضي اللّه عنهم'],
  ];
}
function protectExistingRa(text: string): { text: string; tokens: string[] } {
  if (!text.includes('رضي') && !text.includes('رَضِيَ')) return { text, tokens: [] };
  const tokens: string[] = [];
  const protectedText = text.replace(/\(\s*(?:رَضِيَ ٱللَّٰهُ عَنْهُ|رضي اللّه (?:عنه|عنها|عنهم))\s*\)|رَضِيَ ٱللَّٰهُ عَنْهُ|رضي اللّه (?:عنه|عنها|عنهم)/gu, match => {
    const token = `QHFRATOKEN${tokens.length}X`; tokens.push(match);
    return token;
  }); return { text: protectedText, tokens };
} function restoreRa(text: string, tokens: readonly string[]): string {
  if (!tokens.length) return text;
  return text.replace(/QHFRATOKEN(\d+)X/gu, (_, index: string) => tokens[Number(index)] ?? '');
} let raTrigger: RegExp | null = null;
export function normalizeStandaloneRa(text: string): string {
  if (!(raTrigger ??= /R\.?A|may\s+(?:Allah|God)\s+be\s+pleased|رضي|رَضِيَ/iu).test(text)) return text;
  const protectedValue = protectExistingRa(text); let out = protectedValue.text;
  for (const [pattern, replacement] of getRaEnglishPatterns()) out = out.replace(pattern, replacement);
  out = out.replace(standaloneRaRegex(), (_match, prefix: string) => `${prefix}رَضِيَ ٱللَّٰهُ عَنْهُ`);
  out = out.replace(/\(\s*(رَضِيَ ٱللَّٰهُ عَنْهُ|رضي اللّه (?:عنه|عنها|عنهم))\s*\)/gu, '($1)');
  return restoreRa(out, protectedValue.tokens);
} export type CodeSyntaxMode = 'replace'|'remove'|'none';
export function modifyCodeSyntax(text: string, mode: CodeSyntaxMode): string {
  if (!text.includes('`')) return text;
  if (mode === 'replace') return text.replace(/`/gu, 'ʿ');
  if (mode === 'remove') return text.replace(/`/gu, ''); return text;
}
interface CompiledReplacementRule {
  rule: ReplacementRule;
  special: boolean;
  ascii: boolean;
  caseInsensitive: boolean;
  needle: string;
  probe: RegExp | null;
}
interface ReplacementRuleSnapshot {
  rule: ReplacementRule;
  id: string;
  language: string;
  enabled: boolean;
  caseSensitive: boolean;
  from: string;
}
interface ReplacementRulePlan {
  snapshots: readonly ReplacementRuleSnapshot[];
  entries: readonly CompiledReplacementRule[];
  quick: RegExp | null;
  allQuick: boolean;
}
const regexEscapePattern = /[.*+?^${}()|[\]\\]/gu;
const rulePlanCache = new WeakMap<readonly ReplacementRule[], ReplacementRulePlan>();
function asciiProbePattern(from: string): string {
  let pattern = '';
  for (const character of from) {
    if (character === 'i' || character === 'I') pattern += '[iİ]';
    else pattern += character.replace(regexEscapePattern, '\\$&');
  }
  return pattern;
}
function compiledReplacementRule(rule: ReplacementRule): CompiledReplacementRule | null {
  if (!rule.enabled || rule.language !== 'en' || rule.from.trim().length === 0) return null;
  const special = rule.id === 'ayat-to-ayah';
  const ascii = isAsciiText(rule.from);
  const caseInsensitive = !rule.caseSensitive;
  let probe: RegExp | null = null;
  if (!special) {
    try {
      const pattern = ascii && caseInsensitive ? asciiProbePattern(rule.from) : rule.from.replace(regexEscapePattern, '\\$&');
      probe = new RegExp(pattern, caseInsensitive ? 'iu' : 'u');
    } catch { probe = null; }
  }
  return { rule, special, ascii, caseInsensitive, needle: ascii && caseInsensitive ? rule.from.toLowerCase() : rule.from, probe };
}
function planIsCurrent(plan: ReplacementRulePlan, rules: readonly ReplacementRule[]): boolean {
  if (plan.snapshots.length !== rules.length) return false;
  for (let index = 0; index < rules.length; index++) {
    const rule = rules[index]!, snapshot = plan.snapshots[index]!;
    if (snapshot.rule !== rule || snapshot.id !== rule.id || snapshot.language !== rule.language
      || snapshot.enabled !== rule.enabled || snapshot.caseSensitive !== rule.caseSensitive || snapshot.from !== rule.from) return false;
  }
  return true;
}
function getReplacementRulePlan(rules: readonly ReplacementRule[]): ReplacementRulePlan {
  const cached = rulePlanCache.get(rules);
  if (cached && planIsCurrent(cached, rules)) return cached;
  const entries: CompiledReplacementRule[] = [];
  const snapshots: ReplacementRuleSnapshot[] = [];
  for (const rule of rules) {
    snapshots.push({ rule, id: rule.id, language: rule.language, enabled: rule.enabled, caseSensitive: rule.caseSensitive, from: rule.from });
    const entry = compiledReplacementRule(rule);
    if (entry) entries.push(entry);
  }
  const quickEntries = entries.filter(entry => !entry.special && entry.ascii && entry.caseInsensitive && entry.probe);
  const quick = quickEntries.length
    ? new RegExp(quickEntries.map(entry => `(?:${asciiProbePattern(entry.rule.from)})`).join('|'), 'iu')
    : null;
  const plan: ReplacementRulePlan = { snapshots, entries, quick, allQuick: entries.length > 0 && quickEntries.length === entries.length };
  rulePlanCache.set(rules, plan);
  return plan;
}
export function applyEnglishReplacements(text: string, rules: readonly ReplacementRule[]): string {
  const plan = getReplacementRulePlan(rules);
  if (!plan.entries.length) return text;
  if (plan.allQuick && plan.quick && !plan.quick.test(text)) return text;
  let out = text;
  let asciiLower: string | undefined;
  const resetLower = (): void => { asciiLower = undefined; };
  for (const entry of plan.entries) {
    const { rule } = entry;
    if (entry.special) {
      const next = out.replace(/(^|[^\p{L}\p{M}\p{N}_])Ay(?:a|â)t(?=$|[^\p{L}\p{M}\p{N}_])/giu, (_match, prefix: string) => `${prefix}${rule.to}`);
      if (next !== out) { out = next; resetLower(); }
      continue;
    }
    if (entry.probe && !entry.probe.test(out)) continue;
    if (entry.caseInsensitive && entry.ascii) {
      if (isAsciiText(out)) {
        asciiLower ??= out.toLowerCase();
        if (!asciiLower.includes(entry.needle)) continue;
        const next = replaceCustomLiteralAscii(out, asciiLower, entry.needle, rule.to);
        if (next !== out) { out = next; resetLower(); }
      } else {
        const next = replaceCustomLiteral(out, rule.from, rule.to, false);
        if (next !== out) { out = next; resetLower(); }
      }
      continue;
    }
    const next = replaceCustomLiteral(out, rule.from, rule.to, rule.caseSensitive);
    if (next !== out) { out = next; resetLower(); }
  }
  return out;
}
export interface FetchedTextTransformOptions { textConversionsEnabled: boolean; blessingNormalization: boolean; raNormalization: boolean; romanEnglish: boolean; codeSyntaxMode: CodeSyntaxMode; replacementRules: readonly ReplacementRule[]; }
export function transformFetchedEnglishText(text: string, options: FetchedTextTransformOptions): string {
  if (!options.textConversionsEnabled) return text;
  let out = options.blessingNormalization ? normalizeBlessing(text) : text;
  out = applyEnglishReplacements(out, options.replacementRules);
  out = options.romanEnglish ? convertToRomanEnglish(out) : out;
  out = options.raNormalization ? normalizeStandaloneRa(out) : out;
  return modifyCodeSyntax(out, options.codeSyntaxMode);
} export interface NormalizableHadithGrade { text: string; author?: string; }
export function transformFetchedHadithGrade<T extends NormalizableHadithGrade>(grade: T, options: FetchedTextTransformOptions): T {
  return { ...grade, text: transformFetchedEnglishText(grade.text, options),
    ...(grade.author === undefined ? {} : { author: transformFetchedEnglishText(grade.author, options) }) };
}
export function transformFetchedHadithGrades<T extends NormalizableHadithGrade>(grades: readonly T[], options: FetchedTextTransformOptions): T[] {
  return grades.map(grade => transformFetchedHadithGrade(grade, options));
}
export function transformFetchedArabicText(text: string, options: Pick<FetchedTextTransformOptions, 'textConversionsEnabled' | 'blessingNormalization'>): string {
  if (!options.textConversionsEnabled || !options.blessingNormalization) return text;
  return normalizeArabicBlessing(text);
} export interface NormalizableQuranFootnote { text: string; }
export interface NormalizableQuranTranslation { text: string; }
export interface NormalizableQuranAyah { arabic?: string; translation?: NormalizableQuranTranslation; footnotes?: NormalizableQuranFootnote[]; }
export function transformFetchedQuranAyah<T extends NormalizableQuranAyah>(ayah: T, options: FetchedTextTransformOptions): T {
  return { ...ayah,
    ...(ayah.arabic !== undefined ? { arabic: transformFetchedArabicText(ayah.arabic, options) } : {}),
    ...(ayah.translation ? { translation: { ...ayah.translation, text: transformFetchedEnglishText(ayah.translation.text, options) } } : {}),
    ...(ayah.footnotes ? { footnotes: ayah.footnotes.map(footnote => ({ ...footnote, text: transformFetchedEnglishText(footnote.text, options) })) } : {}),
  };
}
