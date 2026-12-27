import type { ProviderKind } from '../domain/models';
export function offlineKindLabel(kind: ProviderKind): string {
  return kind === 'hadith' ? 'Hadith' : kind === 'tafsir' ? 'Tafsir' : 'Quran';
}
export function offlineProviderText(providerId: string, kind: ProviderKind): string {
  return `${providerId} (${offlineKindLabel(kind)})`;
}
/** Search only the visible label and provider text, never the description. */
export function offlineSearchText(parts: { label: string; providerId: string; providerName?: string; kind: ProviderKind }): string {
  return [parts.label, parts.providerName, parts.providerId, offlineKindLabel(parts.kind)]
    .filter(Boolean).join(' ').toLocaleLowerCase('en-US');
} function isSubsequence(needle: string, haystack: string): boolean {
  let index = -1; for (const character of needle) {
    index = haystack.indexOf(character, index + 1);
    if (index === -1) return false;
  } return true;
} const ASCII_ONLY = /^\p{ASCII}*$/u;
function normalizeForOfflineSearch(value: string): string {
  const lower = value.toLocaleLowerCase('en-US');
  if (ASCII_ONLY.test(lower)) return lower;
  return lower
    .replace(/[آأإٱ]/g, 'ا').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه').replace(/ی/g, 'ي').replace(/ک/g, 'ك')
    .replace(/[‘’ʼʾʿ]/g, "'").replace(/[‐-―−]/g, '-')
    .normalize('NFKD').replace(/\p{M}/gu, '').replace(/ـ/g, '');
} const ARABIC_CONSONANTS: Readonly<Record<string, string>> = {
  'ء': '', 'ا': 'a', 'ب': 'b', 'پ': 'p', 'ت': 't', 'ث': 't', 'ج': 'j', 'چ': 'c',
  'ح': 'h', 'خ': 'x', 'د': 'd', 'ذ': 'd', 'ر': 'r', 'ز': 'z', 'ژ': 'z', 'س': 's',
  'ش': 's', 'ص': 's', 'ض': 'd', 'ط': 't', 'ظ': 'z', 'ع': '', 'غ': 'g', 'ف': 'f',
  'ڤ': 'v', 'ق': 'q', 'ك': 'k', 'گ': 'g', 'ل': 'l', 'م': 'm', 'ن': 'n', 'ه': 'h',
  'و': 'w', 'ي': 'y', 'ھ': 'h', 'ے': 'y', 'ٹ': 't', 'ڈ': 'd', 'ڑ': 'r',
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7',
  '٨': '8', '٩': '9', '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5',
  '۶': '6', '۷': '7', '۸': '8', '۹': '9',
}; const LATIN_VARIANTS: Readonly<Record<string, string>> = {
  'æ': 'ae', 'œ': 'oe', 'ø': 'o', 'ł': 'l', 'đ': 'd', 'ð': 'd', 'þ': 't', 'ß': 'ss', 'ŋ': 'n', 'ı': 'i',
}; function offlineConsonantSkeleton(normalized: string): string {
  let latin = ''; for (const character of normalized) {
    if ((character >= 'a' && character <= 'z') || (character >= '0' && character <= '9')) latin += character;
    else if (ARABIC_CONSONANTS[character] !== undefined) latin += ARABIC_CONSONANTS[character];
    else if (LATIN_VARIANTS[character] !== undefined) latin += LATIN_VARIANTS[character];
  } return latin
    .replace(/kh/g, 'x').replace(/sh/g, 's').replace(/gh/g, 'g').replace(/th/g, 't')
    .replace(/dh/g, 'd').replace(/zh/g, 'z').replace(/ph/g, 'f').replace(/ch/g, 'c')
    .replace(/[aeiouwy]/g, '');
} interface SearchHaystack { normalized: string; skeleton?: string; }
interface SearchQuery { tokens: readonly { text: string; skeleton: string }[]; }
const HAYSTACK_CACHE = new Map<string, SearchHaystack>();
const QUERY_CACHE = new Map<string, SearchQuery>(); const MAX_HAYSTACKS = 512;
const MAX_QUERIES = 128;
function cachedValue<T>(cache: Map<string, T>, key: string, limit: number, create: () => T): T {
  const existing = cache.get(key);
  if (existing !== undefined) {
    cache.delete(key); cache.set(key, existing);
    return existing;
  }
  if (cache.size >= limit) { const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  } const value = create(); cache.set(key, value); return value;
} function compileQuery(query: string): SearchQuery { return {
    tokens: query.trim().split(/\s+/u).filter(Boolean).map(raw => {
      const text = normalizeForOfflineSearch(raw);
      return { text, skeleton: text ? offlineConsonantSkeleton(text) : '' };
    }),
  };
}
/** Every token matches in any order via substring, subsequence, or consonant root skeleton. */
export function offlineSearchMatches(text: string, query: string): boolean {
  const { tokens } = cachedValue(QUERY_CACHE, query, MAX_QUERIES, () => compileQuery(query));
  if (!tokens.length) return true;
  const haystack = cachedValue<SearchHaystack>(HAYSTACK_CACHE, text, MAX_HAYSTACKS, () => ({ normalized: normalizeForOfflineSearch(text) }));
  let skeleton: string | undefined; for (const token of tokens) {
    if (!token.text) continue;
    if (haystack.normalized.includes(token.text) || isSubsequence(token.text, haystack.normalized)) continue;
    if (token.skeleton.length < 2) return false; if (skeleton === undefined) {
      if (haystack.skeleton === undefined) haystack.skeleton = offlineConsonantSkeleton(haystack.normalized);
      skeleton = haystack.skeleton;
    } if (!isSubsequence(token.skeleton, skeleton)) return false;
  } return true;
}
