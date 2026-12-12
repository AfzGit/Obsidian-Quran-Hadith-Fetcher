import type { ProviderKind } from '../domain/models';

export function offlineKindLabel(kind: ProviderKind): string {
  if (kind === 'hadith') return 'Hadith';
  if (kind === 'tafsir') return 'Tafsir';
  return 'Quran';
}

export function offlineProviderText(providerId: string, kind: ProviderKind): string {
  return `${providerId} (${offlineKindLabel(kind)})`;
}

/** Search only the visible label and provider text, never the description. */
export function offlineSearchText(parts: {
  label: string;
  providerId: string;
  providerName?: string;
  kind: ProviderKind;
}): string {
  return [
    parts.label,
    parts.providerName,
    parts.providerId,
    offlineKindLabel(parts.kind),
  ].filter(Boolean).join(' ').toLocaleLowerCase('en-US');
}

function isSubsequence(needle: string, haystack: string): boolean {
  let index = -1;
  for (const character of needle) {
    index = haystack.indexOf(character, index + 1);
    if (index === -1) return false;
  }
  return true;
}

/**
 * Loose normalization for matching only (displayed text is untouched):
 * strip Latin and Arabic diacritics plus tatweel, and fold common Arabic
 * letter variants (أ إ آ -> ا, ى -> ي, ة -> ه, Persian ی/ک -> ي/ك) so a
 * plain query matches a vocalized or variant label and vice versa.
 * Curly apostrophes and dash variants are folded to ASCII so punctuation
 * typed one way still matches a label written the other way.
 */
function normalizeForOfflineSearch(value: string): string {
  return value
    .toLocaleLowerCase('en-US')
    .replace(/[آأإٱ]/g, 'ا')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ی/g, 'ي')
    .replace(/ک/g, 'ك')
    .replace(/[‘’ʼʾʿ]/g, "'")
    .replace(/[‐-―−]/g, '-')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/ـ/g, '');
}

/**
 * Arabic letters that occur in labels, mapped to the Latin consonant used
 * in common transliteration. ع and ء map to nothing: they are usually
 * written as an apostrophe (or dropped) in Latin, and vice versa.
 * Arabic-Indic digits are mapped so "٢٥" can match "25".
 */
const ARABIC_CONSONANTS: Readonly<Record<string, string>> = {
  'ء': '', 'ا': 'a', 'ب': 'b', 'پ': 'p', 'ت': 't', 'ث': 't', 'ج': 'j', 'چ': 'c',
  'ح': 'h', 'خ': 'x', 'د': 'd', 'ذ': 'd', 'ر': 'r', 'ز': 'z', 'ژ': 'z', 'س': 's',
  'ش': 's', 'ص': 's', 'ض': 'd', 'ط': 't', 'ظ': 'z', 'ع': '', 'غ': 'g', 'ف': 'f',
  'ڤ': 'v', 'ق': 'q', 'ك': 'k', 'گ': 'g', 'ل': 'l', 'م': 'm', 'ن': 'n', 'ه': 'h',
  'و': 'w', 'ي': 'y', 'ھ': 'h', 'ے': 'y', 'ٹ': 't', 'ڈ': 'd', 'ڑ': 'r',
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7',
  '٨': '8', '٩': '9', '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5',
  '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};

/** Latin letters that NFKD does not fold to plain ASCII letters. */
const LATIN_VARIANTS: Readonly<Record<string, string>> = {
  'æ': 'ae', 'œ': 'oe', 'ø': 'o', 'ł': 'l', 'đ': 'd', 'ð': 'd', 'þ': 't',
  'ß': 'ss', 'ŋ': 'n', 'ı': 'i',
};

/**
 * Consonant skeleton of already-normalized text, in a single alphabet:
 * Arabic letters are transliterated, Latin digraphs (sh, kh, th, ...) are
 * collapsed to the same single letter, separators are dropped, and vowels
 * plus the glides و/ي (written w/u/v and y/i inconsistently) are removed.
 * This lets a root query such as "فرق" or "frq" match "الفرقان"/"Al-Furqan"
 * whichever script the label is written in, without changing the looser
 * substring/subsequence matching above.
 */
function offlineConsonantSkeleton(normalized: string): string {
  let latin = '';
  for (const character of normalized) {
    if ((character >= 'a' && character <= 'z') || (character >= '0' && character <= '9')) {
      latin += character;
    } else if (ARABIC_CONSONANTS[character] !== undefined) {
      latin += ARABIC_CONSONANTS[character];
    } else if (LATIN_VARIANTS[character] !== undefined) {
      latin += LATIN_VARIANTS[character];
    }
  }
  return latin
    .replace(/kh/g, 'x')
    .replace(/sh/g, 's')
    .replace(/gh/g, 'g')
    .replace(/th/g, 't')
    .replace(/dh/g, 'd')
    .replace(/zh/g, 'z')
    .replace(/ph/g, 'f')
    .replace(/ch/g, 'c')
    .replace(/[aeiouwy]/g, '');
}

/**
 * Every whitespace-separated token must match somewhere in the text, in any
 * order. This lets "hilali quran" match "Hilali-Khan ... Quran" even though the
 * words appear in the opposite order. A token matches if it is a substring
 * or a subsequence of the normalized text, or (for root-style queries) if
 * its consonant skeleton is a subsequence of the text's skeleton. The
 * skeleton fallback needs at least two consonants so a token that is only
 * vowels/glides cannot match everything.
 */
export function offlineSearchMatches(text: string, query: string): boolean {
  const tokens = query.trim().split(/\s+/u).filter(Boolean);
  if (!tokens.length) return true;
  const haystack = normalizeForOfflineSearch(text);
  const haystackSkeleton = offlineConsonantSkeleton(haystack);
  return tokens.every(token => {
    const normalizedToken = normalizeForOfflineSearch(token);
    // A token of only diacritics/tatweel has nothing left to require.
    if (!normalizedToken) return true;
    if (haystack.includes(normalizedToken) || isSubsequence(normalizedToken, haystack)) return true;
    const skeleton = offlineConsonantSkeleton(normalizedToken);
    return skeleton.length >= 2 && isSubsequence(skeleton, haystackSkeleton);
  });
}
