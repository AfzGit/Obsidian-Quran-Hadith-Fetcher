import { normalizeArabicText } from './arabic';

const LATIN_ARTICLE_WORDS: ReadonlySet<string> = new Set([
  'ad', 'adh', 'al', 'ali', 'an', 'ar', 'as', 'ash', 'ass', 'at', 'ath', 'az',
]);

const APOSTROPHES = /[‘’ʼʹʿʾ']/gu;
const ALIAS_KEY_CACHE_LIMIT = 4096;
const ALIAS_KEY_CACHE_MAX_LENGTH = 96;
const aliasKeyCache = new Map<string, string>();

function stripReferenceArticleWord(word: string): string {
  if (word === 'ال' || LATIN_ARTICLE_WORDS.has(word)) return '';
  if (word.startsWith('ال') && word.length > 2) return word.slice(2);
  // Keep genuine words such as `alaq` intact; only strip the attached Latin
  // article when a useful stem remains.
  if (word.startsWith('al') && word.length > 4) return word.slice(2);
  return word;
}

/** Normalize case, Arabic variants, apostrophes, punctuation, and definite articles into words. */
function stripReferenceArticles(value: string): string {
  const normalized = normalizeArabicText(value).toLocaleLowerCase('en-US')
    .replace(APOSTROPHES, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (!normalized) return '';
  const words = normalized.split(/\s+/u).filter(Boolean);
  const stripped: string[] = [];
  for (const word of words) {
    const strippedWord = stripReferenceArticleWord(word);
    if (strippedWord) stripped.push(strippedWord);
  }
  return stripped.join(' ');
}

function simpleAsciiWordKey(value: string): string | null {
  if (!value.length) return null;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if ((code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122)) continue;
    return null;
  }
  return stripReferenceArticleWord(value.toLowerCase());
}

/** ASCII aliases skip Unicode normalization and property-regex passes. */
function asciiAliasKey(value: string): string | null {
  let hasNonAlphanumeric = false;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code >= 128) return null;
    if (!((code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122))) {
      hasNonAlphanumeric = true;
    }
  }
  const lower = value.toLowerCase();
  if (!hasNonAlphanumeric) return stripReferenceArticleWord(lower);
  const withoutApostrophes = lower.includes("'") ? lower.replace(/'/g, '') : lower;
  let result = '';
  for (const part of withoutApostrophes.split(/[^a-z0-9]+/g)) {
    if (part) result += stripReferenceArticleWord(part);
  }
  return result;
}

function normalizeAliasKeyOnce(value: string): string {
  const ascii = asciiAliasKey(value);
  return ascii !== null ? ascii : stripReferenceArticles(value).replace(/\s+/gu, '');
}

function stableAliasKey(value: string): string {
  let key = normalizeAliasKeyOnce(value);
  for (let pass = 0; pass < 4 && key.length > 1; pass++) {
    const next = simpleAsciiWordKey(key);
    if (next === null || next === key) break;
    key = next;
  }
  return key;
}

/** Case-, punctuation-, diacritic-, and article-insensitive alias key. */
export function normalizeAliasKey(value: string): string {
  if (value.length > ALIAS_KEY_CACHE_MAX_LENGTH) return stableAliasKey(value);
  const cached = aliasKeyCache.get(value);
  if (cached !== undefined) return cached;
  const key = stableAliasKey(value);
  if (aliasKeyCache.size >= ALIAS_KEY_CACHE_LIMIT) {
    const oldest = aliasKeyCache.keys().next().value;
    if (oldest !== undefined) aliasKeyCache.delete(oldest);
  }
  aliasKeyCache.set(value, key);
  return key;
}
