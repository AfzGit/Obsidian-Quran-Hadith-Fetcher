import { normalizeArabicText } from './arabic';

const LATIN_ARTICLE_WORDS: ReadonlySet<string> = new Set([
  'ad', 'adh', 'al', 'an', 'ar', 'as', 'ash', 'ass', 'at', 'ath', 'az',
]);

const APOSTROPHES = /[‘’ʼʹʿʾ']/gu;

/** Normalize case, Arabic variants, apostrophes, punctuation, and definite articles into words. */
function stripReferenceArticles(value: string): string {
  const normalized = normalizeArabicText(value).toLocaleLowerCase('en-US')
    .replace(APOSTROPHES, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (!normalized) return '';
  const words = normalized.split(/\s+/u).filter(Boolean);
  const stripped: string[] = [];
  for (const word of words) {
    if (word === 'ال' || LATIN_ARTICLE_WORDS.has(word)) continue;
    if (word.startsWith('ال') && word.length > 2) { stripped.push(word.slice(2)); continue; }
    // Keep genuine words such as `alaq` intact; only strip the attached Latin
    // article when a useful stem remains.
    if (word.startsWith('al') && word.length > 4) { stripped.push(word.slice(2)); continue; }
    stripped.push(word);
  }
  return stripped.join(' ');
}

/** Case-, punctuation-, diacritic-, and article-insensitive alias key. */
export function normalizeAliasKey(value: string): string {
  return stripReferenceArticles(value).replace(/\s+/gu, '');
}
