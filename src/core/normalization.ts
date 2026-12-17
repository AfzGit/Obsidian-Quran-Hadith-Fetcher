const ASCII_ONLY = /^\p{ASCII}*$/u;
const ARABIC_MARKS = /[\u064B-\u065F\u0670\u06D6-\u06ED\u08D4-\u08FF]/g;
const ARABIC_CANONICAL_MAP: Record<string, string> = { 'ٱ':'ا', 'أ':'ا', 'إ':'ا', 'آ':'ا', '\u0649':'\u064A', '\u06CC':'\u064A', '\u06C1':'\u0647' };
const SALUTATION_PROBE_MARKS = /[\u064B-\u065F\u0670\u0640]/g;
const SALUTATION_PROBE_FOLDS = /[\u0649\u06CC\u06C1]/g;
const SALUTATION_TRIGGER = /s\.?\s*a\.?\s*w|p\.?\s*b\.?\s*u\.?\s*h|peace|bless|صل|ﷺ|QHFBLESSINGTOKEN/iu;
function probeSalutationText(text: string): string {
  return text.replace(SALUTATION_PROBE_MARKS, '').replace(SALUTATION_PROBE_FOLDS, character => ARABIC_CANONICAL_MAP[character] ?? character);
} function normalizeArabicToken(token: string): string {
  return token.replace(ARABIC_MARKS, '').replace(/[ـ]/g, '')
    .replace(/[\u0649\u06CC\u06C1ٱأإآ]/g, character => ARABIC_CANONICAL_MAP[character] ?? character)
    .replace(/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu, '');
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
  if (ASCII_ONLY.test(text)) return text;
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
export function normalizeBlessing(text: string): string {
  if (!SALUTATION_TRIGGER.test(text)) return ASCII_ONLY.test(text) ? text : text.normalize('NFKC');
  const protectedValue = protectExistingBlessings(text);
  let out = protectedValue.text;
  for (const [pattern, replacement] of BARE_ENGLISH_PATTERNS) out = out.replace(pattern, replacement === 'SPACE' ? ' ﷺ' : 'ﷺ');
  out = normalizeArabicBlessingCore(out, false, false);
  for (const pattern of PARENTHESIZED_ENGLISH_PATTERNS) out = out.replace(pattern, '(ﷺ)');
  for (const pattern of ENGLISH_PATTERNS) out = out.replace(pattern, 'ﷺ');
  out = out.replace(/\(\s*ﷺ\s*\)/gu, '(ﷺ)');
  return restoreBlessings(out, protectedValue.tokens);
} const BARE_ENGLISH_PATTERNS: Array<[RegExp, 'BARE' | 'SPACE']> = [
  [/\bmay\s+peace\s+and\s+blessings\s+be\s+upon\s+him\b/giu, 'BARE'], [/[,]\s*may\s+peace\s+and\s+blessing\s+be\s+upon\s+him\s*,?/giu, 'SPACE'],
  [/\bmay\s+peace\s+and\s+blessing\s+be\s+upon\s+him\b/giu, 'BARE'], [/,\s*peace\s+and\s+blessings\s+of\s+Allah\s+upon\s+him\s*,/giu, 'SPACE'],
  [/,\s*may\s+peace\s+and\s+blessings\s+of\s+Allah\s+upon\s+him\s*,/giu, 'SPACE'], [/^,\s*may\s+Allah\s+bless\s+him\s+and\s+grant\s+him\s+peace(?:\s*,)?/iu, 'BARE'],
  [/(?:,\s+|\s+)may\s+Allah\s+bless\s+him\s+and\s+grant\s+him\s+peace(?:\s*,)?/giu, 'SPACE'],
]; const PARENTHESIZED_ENGLISH_PATTERNS: RegExp[] = [
  /\(\s*(?:may\s+)?peace\s+and\s+blessings\s+of\s+Allah\s+upon\s+him\s*\)/giu, /\(\s*may\s+Allah\s+bless\s+him\s+and\s+grant\s+him\s+peace\s*\)/giu,
]; const ENGLISH_PATTERNS: RegExp[] = [
  /\b(?:S\.\s*A\.\s*W\.\s*S\.?|S\.\s*A\.\s*W\.?|P\.\s*B\.\s*U\.\s*H\.?|may\s+peace\s+be\s+upon\s+him|peace\s+and\s+blessings\s+be\s+upon\s+him|peace\s+be\s+upon\s+him)(?=$|[^\p{L}])/giu,
  /\b(?:S\s+A\s+W(?:\s+S)?|SAWS|SAW|P\s+B\s+U\s+H|PBUH)(?=$|[^\p{L}])/gu,
];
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
  return value !== undefined && /[\p{L}\p{N}_]/u.test(value);
}
function buildSearchHaystack(text: string, lower: boolean): { haystack: string; starts: number[]; ends: number[] } {
  let haystack = ''; const starts: number[] = []; const ends: number[] = [];
  let position = 0; for (const character of text) {
    const segment = lower ? character.toLocaleLowerCase('en-US') : character;
    haystack += segment; for (let index = 0; index < segment.length; index++) {
      starts.push(position); ends.push(position + character.length);
    } position += character.length;
  } return { haystack, starts, ends };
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
  if (ASCII_ONLY.test(text) && ASCII_ONLY.test(source)) {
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
} const ARABIC_RUN = /(\p{Script=Arabic}[\p{Script=Arabic}\p{M}]*)/u;
export function convertToRomanEnglish(text: string): string {
  if (ASCII_ONLY.test(text)) return text;
  const protectedValue = protectExistingBlessings(text);
  const converted = protectedValue.text.split(ARABIC_RUN)
    .map(segment => ARABIC_RUN.test(segment) ? segment : romanizeLatinSegment(segment)).join('');
  return restoreBlessings(converted, protectedValue.tokens);
} function romanizeLatinSegment(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}+/gu, '')
    .replace(/[‘’‚‛ʻʼ]/gu, "'").replace(/[“”„‟]/gu, '"')
    .replace(/[‐‑‒–—―]/gu, '-').replace(/…/gu, '...').replace(/\u00A0/gu, ' ')
    .replace(/[ʿʾ]/gu, '').replace(/[Ææ]/gu, c => c === 'Æ' ? 'AE' : 'ae')
    .replace(/[Œœ]/gu, c => c === 'Œ' ? 'OE' : 'oe').replace(/[Ðð]/gu, c => c === 'Ð' ? 'D' : 'd')
    .replace(/[Þþ]/gu, c => c === 'Þ' ? 'TH' : 'th').replace(/[Łł]/gu, c => c === 'Ł' ? 'L' : 'l')
    .replace(/[Øø]/gu, c => c === 'Ø' ? 'O' : 'o').replace(/[Đđ]/gu, c => c === 'Đ' ? 'D' : 'd')
    .replace(/[Ħħ]/gu, c => c === 'Ħ' ? 'H' : 'h').replace(/ı/gu, 'i')
    .replace(/[Ŧŧ]/gu, c => c === 'Ŧ' ? 'T' : 't').replace(/[Əə]/gu, c => c === 'Ə' ? 'E' : 'e')
    .replace(/ß/gu, 'ss');
} const STANDALONE_RA_PATTERN = /(^|[^A-Za-z0-9])R\.?A\.?(?![.\p{L}\p{N}])/giu;
const RA_ENGLISH_PATTERNS: readonly [RegExp,string][] = [
  [/,\s*May\s+Allah\s+be\s+pleased\s+with\s+Him(?:\s*,)?/giu, ' رضي اللّه عنه'],
  [/,\s*May\s+Allah\s+be\s+pleased\s+with\s+Her(?:\s*,)?/giu, ' رضي اللّه عنها'],
  [/,\s*May\s+Allah\s+be\s+pleased\s+with\s+them(?:\s*,)?/giu, ' رضي اللّه عنهم'],
  [/\bMay\s+Allah\s+be\s+pleased\s+with\s+Him\b/giu, 'رضي اللّه عنه'],
  [/\bMay\s+Allah\s+be\s+pleased\s+with\s+Her\b/giu, 'رضي اللّه عنها'],
  [/\bMay\s+Allah\s+be\s+pleased\s+with\s+them\b/giu, 'رضي اللّه عنهم'],
];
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
} const RA_TRIGGER = /R\.?A|may\s+Allah\s+be\s+pleased|رضي|رَضِيَ/iu;
export function normalizeStandaloneRa(text: string): string {
  if (!RA_TRIGGER.test(text)) return text;
  const protectedValue = protectExistingRa(text); let out = protectedValue.text;
  for (const [pattern, replacement] of RA_ENGLISH_PATTERNS) out = out.replace(pattern, replacement);
  out = out.replace(STANDALONE_RA_PATTERN, (_match, prefix: string) => `${prefix}رَضِيَ ٱللَّٰهُ عَنْهُ`);
  out = out.replace(/\(\s*(رَضِيَ ٱللَّٰهُ عَنْهُ|رضي اللّه (?:عنه|عنها|عنهم))\s*\)/gu, '($1)');
  return restoreRa(out, protectedValue.tokens);
} export type CodeSyntaxMode = 'replace'|'remove'|'none';
export function modifyCodeSyntax(text: string, mode: CodeSyntaxMode): string {
  if (!text.includes('`')) return text;
  if (mode === 'replace') return text.replace(/`/gu, 'ʿ');
  if (mode === 'remove') return text.replace(/`/gu, ''); return text;
}
export function applyEnglishReplacements(text: string, rules: readonly ReplacementRule[]): string {
  let out = text, asciiLower: string | undefined = ASCII_ONLY.test(out) ? out.toLowerCase() : undefined;
  for (const rule of rules) {
    if (!rule.enabled || rule.language !== 'en' || rule.from.trim().length === 0) continue;
    if (rule.id === 'ayat-to-ayah') {
      out = out.replace(/(^|[^\p{L}\p{N}_])Ay(?:a|â)t(?=$|[^\p{L}\p{N}_])/giu, (_match, prefix: string) => `${prefix}${rule.to}`);
      asciiLower = ASCII_ONLY.test(out) ? out.toLowerCase() : undefined;
      continue;
    }
    if (!rule.caseSensitive && asciiLower !== undefined && ASCII_ONLY.test(rule.from)) {
      const needle = rule.from.toLowerCase();
      if (!asciiLower.includes(needle)) continue;
      const next = replaceCustomLiteralAscii(out, asciiLower, needle, rule.to);
      if (next !== out) { out = next; asciiLower = ASCII_ONLY.test(out) ? out.toLowerCase() : undefined; }
      continue;
    }
    out = replaceCustomLiteral(out, rule.from, rule.to, rule.caseSensitive);
    asciiLower = ASCII_ONLY.test(out) ? out.toLowerCase() : undefined;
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
