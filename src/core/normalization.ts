const ARABIC_MARKS = /[\u064B-\u065F\u0670\u06D6-\u06ED\u08D4-\u08FF]/g;
const ARABIC_CANONICAL_MAP: Record<string, string> = { 'ٱ': 'ا', 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', '\u0649': '\u064A', '\u06CC': '\u064A', '\u06C1': '\u0647' };
// Tatweel and the marks that can split the Arabic salutation phrase. Keep the
// tatweel after every combining mark: a mark written directly after a base
// character combines with it and is flagged by the community-plugin review.
const SALUTATION_PROBE_MARKS = /[\u064B-\u065F\u0670\u0640]/g;

function normalizeArabicToken(token: string): string {
  // Callers pass tokens taken from an NFKC-normalized string, so normalizing each
  // token again would repeat the same (comparatively expensive) operation.
  return token
    .replace(ARABIC_MARKS, '')
    .replace(/[ـ]/g, '')
    .replace(/[\u0649\u06CC\u06C1ٱأإآ]/g, (character) => ARABIC_CANONICAL_MAP[character] ?? character)
    .replace(/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu, '');
}

// Arabic salutations currently recognized (tokens are stored in canonical
// form: ى U+0649 and Urdu ی U+06CC fold to ي, Urdu ھ U+06C1 folds to ه):
//   • صلى الله عليه وسلم       → ﷺ
//   • صلى الله عليه و سلم      → ﷺ
//   • صلی اللہ علیہ وسلم (Urdu script) → ﷺ
const ARABIC_PHRASES = [
  ['صلي', 'الله', 'عليه', 'وسلم'],
  ['صلي', 'الله', 'عليه', 'و', 'سلم'],
];

function protectExistingBlessings(text: string): { text: string; tokens: string[] } {
  const tokens: string[] = [];
  const protectedText = text.replace(/\(\s*ﷺ\s*\)|ﷺ/gu, (match) => {
    const token = `QHFBLESSINGTOKEN${tokens.length}X`;
    tokens.push(match);
    return token;
  });
  return { text: protectedText, tokens };
}

function restoreBlessings(text: string, tokens: readonly string[]): string {
  return text.replace(/QHFBLESSINGTOKEN(\d+)X/gu, (_, index: string) => tokens[Number(index)] ?? 'ﷺ');
}

function normalizeArabicBlessingCore(text: string, restoreExisting = true, protectExisting = true): string {
  // Nothing to normalize unless a salutation marker or a protected placeholder is
  // present. The probe ignores the marks and tatweel that can sit between the
  // letters of the same phrase, so a fully vowelled source still takes the slow
  // path. It also folds the Arabic/Urdu yeh and heh variants (see the canonical
  // map) so Urdu-script salutations take the slow path too. Returning the same
  // NFKC-normalized text skips tokenization, which is the expensive part of
  // this pipeline for ordinary Arabic prose.
  const probeText = text
    .replace(SALUTATION_PROBE_MARKS, '')
    .replace(/[\u0649\u06CC\u06C1]/g, (character) => ARABIC_CANONICAL_MAP[character] ?? character);
  if (!probeText.includes('صلي') && !text.includes('ﷺ') && !text.includes('QHFBLESSINGTOKEN')) {
    return text.normalize('NFKC');
  }
  // Existing ﷺ and (ﷺ) are protected before NFKC so source text is preserved.
  const protectedValue = protectExisting ? protectExistingBlessings(text) : { text, tokens: [] };
  const normalizedText = protectedValue.text.normalize('NFKC');
  const tokens = [...normalizedText.matchAll(/\S+/gu)].map((m) => {
    const raw = m[0];
    let leftTrim = 0;
    let rightTrim = raw.length;
    // The core is only used for phrase matching, so trim every edge character
    // that is not a letter or mark (e.g. the `).[3]` in `وسلم).[3]`); the
    // replacement span ends after the last letter, preserving that debris.
    while (leftTrim < rightTrim && !/[\p{L}\p{M}]/u.test(raw[leftTrim]!)) leftTrim++;
    while (rightTrim > leftTrim && !/[\p{L}\p{M}]/u.test(raw[rightTrim - 1]!)) rightTrim--;
    return {
      raw,
      start: (m.index ?? 0) + leftTrim,
      end: (m.index ?? 0) + rightTrim,
      core: raw.slice(leftTrim, rightTrim),
    };
  });
  const normalized = tokens.map((t) => normalizeArabicToken(t.core));
  const replacements: Array<{ start: number; end: number }> = [];

  for (let i = 0; i < normalized.length;) {
    let matched = false;
    for (const phrase of ARABIC_PHRASES) {
      if (i + phrase.length <= normalized.length && phrase.every((part, j) => normalized[i + j] === part)) {
        replacements.push({
          start: tokens[i]!.start,
          end: tokens[i + phrase.length - 1]!.end,
        });
        i += phrase.length;
        matched = true;
        break;
      }
    }
    if (!matched) i++;
  }

  // Replacements are discovered in ascending, non-overlapping token order, so a
  // single forward pass avoids repeatedly copying the whole string.
  let out = '';
  let cursor = 0;
  for (const replacement of replacements) {
    out += normalizedText.slice(cursor, replacement.start) + 'ﷺ';
    cursor = replacement.end;
  }
  out += normalizedText.slice(cursor);
  return restoreExisting ? restoreBlessings(out, protectedValue.tokens) : out;
}

export function normalizeArabicBlessing(text: string): string {
  return normalizeArabicBlessingCore(text);
}

// Public blessing entry point. The implementation protects already-normalized
// ﷺ tokens, normalizes supported Arabic/English variants, and restores protected
// tokens so running the function a second time is idempotent.
export function normalizeBlessing(text: string): string {
  // Keep existing blessings protected so they retain their original
  // parenthesis/spacing.
  const protectedValue = protectExistingBlessings(text);

  let out = protectedValue.text;

  // These English phrasings are compacted to ﷺ. The newer "may Allah bless..."
  // comma form deliberately keeps exactly one space before the glyph.
  for (const [pattern, replacement] of BARE_ENGLISH_PATTERNS) {
    out = out.replace(pattern, replacement === 'SPACE' ? ' ﷺ' : 'ﷺ');
  }

  // Normalize source Arabic. Arabic صلى الله عليه وسلم is itself an explicit
  // salutation marker, so it becomes ﷺ wherever it appears.
  out = normalizeArabicBlessingCore(out, false, false);

  // Phrasings that are only unambiguous next to a delimiter. Only the words are
  // matched, so the parentheses the source supplied are kept.
  for (const pattern of PARENTHESIZED_ENGLISH_PATTERNS) {
    out = out.replace(pattern, '(ﷺ)');
  }

  // Abbreviations and plain phrasings. These patterns deliberately match only the
  // salutation words themselves, so any enclosure the source provided -- (), [], "" --
  // is left in place: (SAW) -> (ﷺ), SAW -> ﷺ. Parentheses are never added, and the
  // replaced word itself is always the bare glyph. The comma-wrapped wordings above
  // are the only forms that consume their surrounding punctuation.
  for (const pattern of ENGLISH_PATTERNS) {
    out = out.replace(pattern, 'ﷺ');
  }

  // Tidy spacing only inside parentheses that were already there.
  out = out.replace(/\(\s*ﷺ\s*\)/gu, '(ﷺ)');
  return restoreBlessings(out, protectedValue.tokens);
}

// NORMALIZATION CONVERSION CATALOG — document each accepted source form and its
// output here so overlapping patterns and existing variants remain visible.
//
// Output policy: only the salutation words are replaced, with the bare ﷺ. Any
// enclosure the source supplied is preserved, and parentheses are never added:
//   SAW        → ﷺ
//   (SAW)      → (ﷺ)
//   [peace be upon him] → [ﷺ]
//   (peace and blessings of Allah upon him) → (ﷺ)
// Text that already contains ﷺ or (ﷺ) is left exactly as written.
//
// BARE_ENGLISH_PATTERNS (wordings that also consume their own wrapping commas):
//   1. May peace and blessings be upon him                            → ﷺ
//   2. , may peace and blessing be upon him[,]                        →  ﷺ
//   3. , peace and blessings of Allah upon him,                       →  ﷺ
//   4. , may peace and blessings of Allah upon him,                   →  ﷺ
//   5. , may Allah bless him and grant him peace [optional final comma] →  ﷺ
//      Example: Prophet, may Allah bless him and grant him peace used → Prophet ﷺ used
//
// PARENTHESIZED_ENGLISH_PATTERNS (wording only recognized inside parentheses):
//   • (peace and blessings of Allah upon him)                         → (ﷺ)
//   • (may peace and blessings of Allah upon him)                     → (ﷺ)
//   • (may Allah bless him and grant him peace)                       → (ﷺ)
//
const BARE_ENGLISH_PATTERNS: Array<[RegExp, 'BARE' | 'SPACE']> = [
  // May peace and blessings be upon him → bare ﷺ.
  [/\bmay\s+peace\s+and\s+blessings\s+be\s+upon\s+him\b/giu, 'BARE'],
  // May peace and blessing be upon him → bare ﷺ; the comma form also drops its introductory comma.
  [/[,]\s*may\s+peace\s+and\s+blessing\s+be\s+upon\s+him\s*,?/giu, 'SPACE'],
  [/\bmay\s+peace\s+and\s+blessing\s+be\s+upon\s+him\b/giu, 'BARE'],
  // , peace and blessings of Allah upon him, → one space + bare ﷺ.
  [/,\s*peace\s+and\s+blessings\s+of\s+Allah\s+upon\s+him\s*,/giu, 'SPACE'],
  // , may peace and blessings of Allah upon him, → one space + bare ﷺ.
  [/,\s*may\s+peace\s+and\s+blessings\s+of\s+Allah\s+upon\s+him\s*,/giu, 'SPACE'],
  // , may Allah bless him and grant him peace[, optional] → bare ﷺ. At the start of a string there is no preceding word, so no leading space is added. This conversion is intentionally independent of any preceding word (for example, Prophet, Messenger, or no word at all).
  [/^,\s*may\s+Allah\s+bless\s+him\s+and\s+grant\s+him\s+peace(?:\s*,)?/iu, 'BARE'],
  // [word] may Allah bless him and grant him peace[, optional] OR [word], may... → one space + bare ﷺ. This conversion is intentionally independent of the preceding word.
  [/(?:,\s+|\s+)may\s+Allah\s+bless\s+him\s+and\s+grant\s+him\s+peace(?:\s*,)?/giu, 'SPACE'],
];

const PARENTHESIZED_ENGLISH_PATTERNS: RegExp[] = [
  // (peace and blessings of Allah upon him) / (may ...)   → (ﷺ)
  /\(\s*(?:may\s+)?peace\s+and\s+blessings\s+of\s+Allah\s+upon\s+him\s*\)/giu,

  // (may Allah bless him and grant him peace)             → (ﷺ)
  /\(\s*may\s+Allah\s+bless\s+him\s+and\s+grant\s+him\s+peace\s*\)/giu,
];

const ENGLISH_PATTERNS: RegExp[] = [
  // Abbreviations, and phrasings that read fine on their own. Only the words are
  // matched, so source parentheses/enclosures survive: (SAW) → (ﷺ), SAW → ﷺ.
  /\bS\.\s*A\.\s*W\.\s*S\.?(?=$|[^\p{L}])/giu, // S.A.W.S → ﷺ

  /\bS\.\s*A\.\s*W\.?(?=$|[^\p{L}])/giu, // S.A.W → ﷺ

  /\bP\.\s*B\.\s*U\.\s*H\.?(?=$|[^\p{L}])/giu, // P.B.U.H → ﷺ

  /\bS\s+A\s+W(?:\s+S)?(?=$|[^\p{L}])/gu, // S A W / S A W S → ﷺ

  /\bSAWS(?=$|[^\p{L}])/gu, // SAWS → ﷺ

  /\bSAW(?=$|[^\p{L}])/gu, // SAW → ﷺ

  /\bP\s+B\s+U\s+H(?=$|[^\p{L}])/gu, // P B U H → ﷺ

  /\bPBUH(?=$|[^\p{L}])/gu, // PBUH → ﷺ

  /\bmay\s+peace\s+be\s+upon\s+him\b/giu, // May peace be upon him → ﷺ

  /\bpeace\s+and\s+blessings\s+be\s+upon\s+him\b/giu, // Peace and blessings be upon him → ﷺ

  /\bpeace\s+be\s+upon\s+him\b/giu, // Peace be upon him → ﷺ

];

export interface ReplacementRule {
  id: string;
  language: 'en';
  title: string;
  description: string;
  from: string;
  to: string;
  enabled: boolean;
  caseSensitive: boolean;
}

export const DEFAULT_REPLACEMENT_RULES: ReplacementRule[] = [
  { id: 'lord-to-rabb', language: 'en', title: 'Fix Inaccurate translation of Rabb', description: 'Lord is an inaccurate and restrictive translation of the word Rabb. The word Rabb is more detailed in meaning and has no alternative in the english language', from: 'Lord', to: 'Rabb', enabled: true, caseSensitive: false },
  { id: 'verse-to-ayat', language: 'en', title: 'Fix Mistranslation of Ayah', description: 'Verse means a part of a poem or Bible, and this is a grave mistranslation of the word Ayah.', from: 'Verse', to: 'Ayah', enabled: true, caseSensitive: false },
  { id: 'verses-to-ayat', language: 'en', title: 'Fix Mistranslation of Ayaat', description: '', from: 'Verses', to: 'Ayaat', enabled: true, caseSensitive: false },
  { id: 'quran-apostrophe', language: 'en', title: 'Use Standard English spelling for Quran', description: '', from: "Qur'an", to: 'Quran', enabled: false, caseSensitive: false },
  { id: 'ayesha-backtick', language: 'en', title: 'Use Standard English spelling for Ayesha', description: '', from: '`Ayesha', to: 'Ayesha', enabled: false, caseSensitive: false },
  { id: 'apostle-to-messenger', language: 'en', title: 'Apostle To more well known Messenger', description: '', from: 'Apostle', to: 'Messenger', enabled: true, caseSensitive: false },
  { id: 'apostles-to-messengers', language: 'en', title: 'Apostles To more well known Messengers', description: '', from: 'Apostles', to: 'Messengers', enabled: true, caseSensitive: false },
  { id: 'b-to-ibn', language: 'en', title: 'Expand abbreviated Ibn', description: '', from: 'b.', to: 'Ibn', enabled: true, caseSensitive: false },
];

/** JSON backup format for user-created text conversions. */
export interface ReplacementRuleExport {
  version: 1;
  type: 'quran-hadith-fetcher-conversions';
  conversions: ReplacementRule[];
}

/** Export only user-created conversions; built-in rules travel with the plugin. */
export function serializeCustomReplacementRules(rules: readonly ReplacementRule[]): string {
  const conversions = rules
    .filter(rule => rule.id.startsWith('custom-'))
    .map(rule => ({
      id: rule.id,
      language: 'en' as const,
      title: rule.title,
      description: rule.description,
      from: rule.from,
      to: rule.to,
      enabled: rule.enabled,
      caseSensitive: false,
    }));
  const payload: ReplacementRuleExport = { version: 1, type: 'quran-hadith-fetcher-conversions', conversions };
  return JSON.stringify(payload, null, 2);
}

/**
 * Parse an exported conversion file. Both the versioned backup shape and a bare
 * array are accepted so users can hand-edit or share a simple list. Invalid rows
 * are skipped rather than partially importing broken settings.
 */
export function parseCustomReplacementRulesJson(raw: string): ReplacementRule[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('The selected file is not valid JSON.');
  }
  const candidates = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { conversions?: unknown }).conversions)
      ? (parsed as { conversions: unknown[] }).conversions
      : null;
  if (!candidates) throw new Error('The JSON file does not contain a conversions list.');

  const rules: ReplacementRule[] = [];
  candidates.forEach((value, index) => {
    if (!value || typeof value !== 'object') return;
    const rule = value as Partial<ReplacementRule>;
    const from = typeof rule.from === 'string' ? rule.from.trim() : '';
    const to = typeof rule.to === 'string' ? rule.to.trim() : '';
    if (!from || !to) return;
    const id = typeof rule.id === 'string' && rule.id.trim() ? rule.id.trim() : `custom-import-${index + 1}`;
    rules.push({
      id: id.startsWith('custom-') ? id : `custom-${id}`,
      language: 'en',
      title: typeof rule.title === 'string' && rule.title.trim() ? rule.title.trim() : 'Custom conversion',
      description: typeof rule.description === 'string' ? rule.description : '',
      from,
      to,
      enabled: rule.enabled !== false,
      caseSensitive: false,
    });
  });
  if (!rules.length) throw new Error('No valid custom conversions were found in the JSON file.');
  return rules;
}

function isWordCharacter(value: string | undefined): boolean {
  return value !== undefined && /[\p{L}\p{N}_]/u.test(value);
}

/**
 * Build the search haystack plus a map from each haystack code unit back to the
 * original text range that produced it. Lowercasing is not length-preserving
 * (`İ` becomes `i` + combining dot, for example), so slicing the original text at
 * haystack offsets would corrupt replacements after such characters.
 */
function buildSearchHaystack(text: string, lower: boolean): {
  haystack: string;
  starts: number[];
  ends: number[];
} {
  let haystack = '';
  const starts: number[] = [];
  const ends: number[] = [];
  let position = 0;
  for (const character of text) {
    const segment = lower ? character.toLocaleLowerCase('en-US') : character;
    haystack += segment;
    for (let index = 0; index < segment.length; index++) {
      starts.push(position);
      ends.push(position + character.length);
    }
    position += character.length;
  }
  return { haystack, starts, ends };
}

function replaceCustomLiteral(text: string, source: string, replacement: string, caseSensitive: boolean): string {
  if (!source) return text;

  const { haystack, starts, ends } = buildSearchHaystack(text, !caseSensitive);
  const needle = caseSensitive ? source : source.toLocaleLowerCase('en-US');
  let output = '';
  let cursor = 0;
  let searchFrom = 0;

  while (searchFrom <= haystack.length - needle.length) {
    const index = haystack.indexOf(needle, searchFrom);
    if (index < 0) break;

    const start = starts[index]!;
    const end = ends[index + needle.length - 1]!;
    const before = text[start - 1];
    const after = text[end];

    // The configured source must be present literally. Only the surrounding
    // word boundary is flexible, so `'Ubaid` matches exactly `'Ubaid`.
    if (!isWordCharacter(before) && !isWordCharacter(after)) {
      output += text.slice(cursor, start) + replacement;
    } else {
      output += text.slice(cursor, end);
    }
    cursor = end;
    searchFrom = index + needle.length;
  }

  return output + text.slice(cursor);
}

// Arabic combining marks inherit their script, so include them after the base letter.
const ARABIC_RUN = /(\p{Script=Arabic}[\p{Script=Arabic}\p{M}]*)/u;

/** Convert English/transliterated text to plain ASCII-style Roman English.
 * Arabic runs pass through unchanged so embedded Arabic keeps its marks.
 */
export function convertToRomanEnglish(text: string): string {
  // ﷺ is a compatibility ligature whose NFKD decomposition expands into
  // Arabic words. Protect existing source blessings so Roman conversion only
  // affects the surrounding Latin/typographic English text.
  const protectedValue = protectExistingBlessings(text);
  const converted = protectedValue.text
    .split(ARABIC_RUN)
    .map((segment) => ARABIC_RUN.test(segment) ? segment : romanizeLatinSegment(segment))
    .join('');
  return restoreBlessings(converted, protectedValue.tokens);
}

function romanizeLatinSegment(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[‘’‚‛ʻʼ]/gu, "'")
    .replace(/[“”„‟]/gu, '"')
    .replace(/[‐‑‒–—―]/gu, '-')
    .replace(/…/gu, '...')
    .replace(/\u00A0/gu, ' ')
    .replace(/[ʿʾ]/gu, '')
    .replace(/[Ææ]/gu, (c) => c === 'Æ' ? 'AE' : 'ae')
    .replace(/[Œœ]/gu, (c) => c === 'Œ' ? 'OE' : 'oe')
    .replace(/[Ðð]/gu, (c) => c === 'Ð' ? 'D' : 'd')
    .replace(/[Þþ]/gu, (c) => c === 'Þ' ? 'TH' : 'th')
    .replace(/[Łł]/gu, (c) => c === 'Ł' ? 'L' : 'l')
    .replace(/[Øø]/gu, (c) => c === 'Ø' ? 'O' : 'o')
    .replace(/[Đđ]/gu, (c) => c === 'Đ' ? 'D' : 'd')
    .replace(/[Ħħ]/gu, (c) => c === 'Ħ' ? 'H' : 'h')
    .replace(/ı/gu, 'i')
    .replace(/[Ŧŧ]/gu, (c) => c === 'Ŧ' ? 'T' : 't')
    .replace(/[Əə]/gu, (c) => c === 'Ə' ? 'E' : 'e')
    .replace(/ß/gu, 'ss');
}

// RA CONVERSION CATALOG — document each accepted source form and its output so
// overlapping patterns and existing variants remain visible.
//
// Output policy: only the RA words are replaced, with the bare Arabic. Any
// enclosure the source supplied is preserved, and parentheses are never added:
//   RA / R.A / R.A.                            → رَضِيَ ٱللَّٰهُ عَنْهُ
//   (RA) / (R.A.)                              → (رَضِيَ ٱللَّٰهُ عَنْهُ)
//   May Allah be pleased with him              → رضي اللّه عنه
//   (May Allah be pleased with Him)            → (رضي اللّه عنه)
//   [May Allah be pleased with her]            → [رضي اللّه عنها]
//   "May Allah be pleased with them"           → "رضي اللّه عنهم"
// Existing Arabic RA text is left untouched.
//
// Comma-wrapped forms are the only exception (the same documented exception as
// the salutation policy); they collapse their wrapping commas to one space:
//   , may Allah be pleased with Him/Her/them[,] → رضي اللّه عنه/عنها/عنهم
//
// Bare forms match only the words, so surrounding whitespace and punctuation stay
// exactly where the source put them. Keep this expression free of lookbehind.
// Obsidian runs plugins in mobile webviews, and iOS versions below 16.4 do not
// support JavaScript regex lookbehind. The leading capture preserves the same
// left-boundary behavior without requiring it.
const STANDALONE_RA_PATTERN = /(^|[^A-Za-z0-9])R\.?A\.?(?![.\p{L}\p{N}])/giu;

const RA_ENGLISH_PATTERNS: readonly [RegExp,string][] = [
  [/,\s*May\s+Allah\s+be\s+pleased\s+with\s+Him(?:\s*,)?/giu, ' رضي اللّه عنه'], // , may Allah be pleased with Him[,] → رضي اللّه عنه

  [/,\s*May\s+Allah\s+be\s+pleased\s+with\s+Her(?:\s*,)?/giu, ' رضي اللّه عنها'], // , may Allah be pleased with Her[,] → رضي اللّه عنها

  [/,\s*May\s+Allah\s+be\s+pleased\s+with\s+them(?:\s*,)?/giu, ' رضي اللّه عنهم'], // , may Allah be pleased with them[,] → رضي اللّه عنهم

  [/\bMay\s+Allah\s+be\s+pleased\s+with\s+Him\b/giu, 'رضي اللّه عنه'], // May Allah be pleased with Him → رضي اللّه عنه

  [/\bMay\s+Allah\s+be\s+pleased\s+with\s+Her\b/giu, 'رضي اللّه عنها'], // May Allah be pleased with Her → رضي اللّه عنها

  [/\bMay\s+Allah\s+be\s+pleased\s+with\s+them\b/giu, 'رضي اللّه عنهم'], // May Allah be pleased with them → رضي اللّه عنهم

];

// Public RA entry point. English honorific phrases are normalized to the Arabic
// form while existing Arabic RA text remains stable. Source parentheses, brackets
// and quotes are preserved because the patterns match only the words/phrase.
function protectExistingRa(text: string): { text: string; tokens: string[] } {
  const tokens: string[] = [];
  const protectedText = text.replace(/\(\s*(?:رَضِيَ ٱللَّٰهُ عَنْهُ|رضي اللّه (?:عنه|عنها|عنهم))\s*\)|رَضِيَ ٱللَّٰهُ عَنْهُ|رضي اللّه (?:عنه|عنها|عنهم)/gu, (match) => {
    const token = `QHFRATOKEN${tokens.length}X`;
    tokens.push(match);
    return token;
  });
  return { text: protectedText, tokens };
}

function restoreRa(text: string, tokens: readonly string[]): string {
  return text.replace(/QHFRATOKEN(\d+)X/gu, (_, index: string) => tokens[Number(index)] ?? '');
}

export function normalizeStandaloneRa(text: string): string {
  // Existing Arabic RA wording keeps its original spacing, matching the
  // salutation policy for already-normalized text.
  const protectedValue = protectExistingRa(text);
  let out=protectedValue.text;
  for(const [pattern,replacement] of RA_ENGLISH_PATTERNS) out=out.replace(pattern,replacement);
  out=out.replace(STANDALONE_RA_PATTERN, (_match, prefix: string) => `${prefix}رَضِيَ ٱللَّٰهُ عَنْهُ`);
  // Tidy spacing only inside parentheses that were already there.
  out=out.replace(/\(\s*(رَضِيَ ٱللَّٰهُ عَنْهُ|رضي اللّه (?:عنه|عنها|عنهم))\s*\)/gu, '($1)');
  return restoreRa(out, protectedValue.tokens);
}

export type CodeSyntaxMode = 'replace'|'remove'|'none';

/**
 * Change Markdown code-span syntax only when explicitly requested.
 *
 * Normalization is often run on text copied from providers, so this helper keeps
 * code fragments from being accidentally treated as ordinary prose. `none` is a
 * true no-op and is kept for settings where the caller wants normalization without
 * altering Markdown syntax.
 */
export function modifyCodeSyntax(text: string, mode: CodeSyntaxMode): string {
  if (mode === 'replace') return text.replace(/`/gu, 'ʿ');
  if (mode === 'remove') return text.replace(/`/gu, '');
  return text;
}

/**
 * Apply user-configured English substitutions without touching Arabic text.
 *
 * Rules are applied in their configured order. This is significant when one
 * replacement creates text that another rule could match, so this function should
 * not be rewritten as an unordered object lookup or a single alternation regex
 * without preserving that ordering contract.
 */
export function applyEnglishReplacements(text: string, rules: readonly ReplacementRule[]): string {
  return rules
    .filter((rule) => rule.enabled && rule.language === 'en' && rule.from.trim().length > 0)
    .reduce((current, rule) => {
      if (rule.id !== 'ayat-to-ayah') {
        return replaceCustomLiteral(current, rule.from, rule.to, rule.caseSensitive);
      }

      // Ayât can arrive as Ayat after Roman-English/Unicode normalization.
      // Keep the canonical rule label as Ayât, but match both spellings.
      const pattern = /(^|[^\p{L}\p{N}_])Ay(?:a|â)t(?=$|[^\p{L}\p{N}_])/giu;
      return current.replace(pattern, (_match, prefix: string) => `${prefix}${rule.to}`);
    }, text);
}

export interface FetchedTextTransformOptions {
  textConversionsEnabled: boolean;
  blessingNormalization: boolean;
  raNormalization: boolean;
  romanEnglish: boolean;
  codeSyntaxMode: CodeSyntaxMode;
  replacementRules: readonly ReplacementRule[];
}

/**
 * Canonical transformation pipeline for fetched English/text output. Keeping the
 * ordering in one function prevents the main insertion path from drifting away
 * from the normalization module as new conversion stages are added.
 *
 * The stage order is part of the output contract; add regression coverage when
 * changing it because replacements can affect later normalization stages.
 */
export function transformFetchedEnglishText(text: string, options: FetchedTextTransformOptions): string {
  if (!options.textConversionsEnabled) return text;
  let out = options.blessingNormalization ? normalizeBlessing(text) : text;
  out = applyEnglishReplacements(out, options.replacementRules);
  out = options.romanEnglish ? convertToRomanEnglish(out) : out;
  out = options.raNormalization ? normalizeStandaloneRa(out) : out;
  return modifyCodeSyntax(out, options.codeSyntaxMode);
}

export interface NormalizableHadithGrade {
  text: string;
  author?: string;
}

/**
 * Apply the same English conversion settings to Hadith grading text and its
 * attributing scholar. Grading metadata comes from providers in the same
 * transliterated form as the rest of the English text, so it must travel through
 * the fetched-text pipeline rather than bypassing the user's conversion settings.
 */
export function transformFetchedHadithGrade<T extends NormalizableHadithGrade>(grade: T, options: FetchedTextTransformOptions): T {
  return {
    ...grade,
    text: transformFetchedEnglishText(grade.text, options),
    ...(grade.author === undefined ? {} : { author: transformFetchedEnglishText(grade.author, options) }),
  };
}

export function transformFetchedHadithGrades<T extends NormalizableHadithGrade>(grades: readonly T[], options: FetchedTextTransformOptions): T[] {
  return grades.map(grade => transformFetchedHadithGrade(grade, options));
}

/** Canonical transformation entry point for fetched Arabic Quran text. */
export function transformFetchedArabicText(text: string, options: Pick<FetchedTextTransformOptions, 'textConversionsEnabled' | 'blessingNormalization'>): string {
  if (!options.textConversionsEnabled || !options.blessingNormalization) return text;
  return normalizeArabicBlessing(text);
}

export interface NormalizableQuranFootnote {
  text: string;
}

export interface NormalizableQuranTranslation {
  text: string;
}

export interface NormalizableQuranAyah {
  arabic?: string;
  translation?: NormalizableQuranTranslation;
  footnotes?: NormalizableQuranFootnote[];
}

/**
 * Apply the fetched-text transformations to one Quran ayah: Arabic salutation
 * normalization to the Arabic text, and the English pipeline to its translation
 * and footnotes. Returns a copy so provider-owned objects stay untouched.
 */
export function transformFetchedQuranAyah<T extends NormalizableQuranAyah>(ayah: T, options: FetchedTextTransformOptions): T {
  return {
    ...ayah,
    ...(ayah.arabic !== undefined ? { arabic: transformFetchedArabicText(ayah.arabic, options) } : {}),
    ...(ayah.translation ? { translation: { ...ayah.translation, text: transformFetchedEnglishText(ayah.translation.text, options) } } : {}),
    ...(ayah.footnotes ? { footnotes: ayah.footnotes.map(footnote => ({ ...footnote, text: transformFetchedEnglishText(footnote.text, options) })) } : {}),
  };
}
