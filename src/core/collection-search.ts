import type { CollectionDefinition } from '../domain/models';
import { hadithCollectionOrder, hadithCollectionSearchParts } from './catalog';

interface NormalizedField { text: string; words: string[]; }
interface SearchGroup { tier: number; fields: NormalizedField[]; }

function normalizeSearchText(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('en-US')
    .replace(/ی/gu, 'ي').replace(/ک/gu, 'ك').replace(/ة/gu, 'ه')
    .replace(/[‘’ʼʾʿ]/gu, "'")
    .replace(/[‐-―−]/gu, '-')
    .normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/ـ/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim().replace(/\s+/gu, ' ');
}

function normalizeField(value: string): NormalizedField | null {
  const text = normalizeSearchText(value);
  return text ? { text, words: text.split(' ') } : null;
}

function isSubsequence(needle: string, haystack: string): boolean {
  let index = -1;
  for (const character of needle) {
    index = haystack.indexOf(character, index + 1);
    if (index === -1) return false;
  }
  return true;
}

function tokenMatchQuality(token: string, field: NormalizedField): number {
  let best = 0;
  for (const word of field.words) {
    if (word === token) best = Math.max(best, 40);
    else if (word.startsWith(token)) best = Math.max(best, 30);
    else if (token.length >= 3 && word.includes(token)) best = Math.max(best, 20);
    else if (token.length >= 3 && isSubsequence(token, word)) best = Math.max(best, 5);
  }
  return best;
}

function fullQueryQuality(query: string, field: NormalizedField): number {
  if (field.text === query) return 60;
  if (field.text.startsWith(`${query} `)) return 50;
  if (field.text.endsWith(` ${query}`)) return 45;
  if (field.text.includes(` ${query} `)) return 40;
  if (field.text.includes(query)) return 20;
  return 0;
}

function buildGroups(collection: CollectionDefinition): SearchGroup[] {
  const parts = hadithCollectionSearchParts(collection);
  const makeFields = (values: readonly string[]): NormalizedField[] =>
    values.flatMap(value => {
      const field = normalizeField(value);
      return field ? [field] : [];
    });
  return [
    { tier: 3, fields: makeFields(parts.names) },
    { tier: 2, fields: makeFields(parts.aliases) },
    { tier: 1, fields: makeFields(parts.authors) },
  ];
}

function scoreCollection(collection: CollectionDefinition, tokens: readonly string[], fullQuery: string): number | null {
  const groups = buildGroups(collection);
  let total = 0;
  for (const token of tokens) {
    let bestScore = 0;
    for (const group of groups) {
      let groupQuality = 0;
      for (const field of group.fields) groupQuality = Math.max(groupQuality, tokenMatchQuality(token, field));
      if (groupQuality > 0) bestScore = Math.max(bestScore, group.tier * 1000 + groupQuality);
    }
    if (!bestScore) return null;
    total += bestScore;
  }
  if (fullQuery) {
    let fullBonus = 0;
    for (const group of groups) {
      for (const field of group.fields) {
        const quality = fullQueryQuality(fullQuery, field);
        if (quality > 0) fullBonus = Math.max(fullBonus, group.tier * 1000 + quality);
      }
    }
    total += fullBonus;
  }
  return total;
}

/**
 * Rank Hadith collections by field priority (book name, alias, author) and
 * match quality (whole/continuous matches first), using collection order for ties.
 */
export function rankHadithCollections(collections: readonly CollectionDefinition[], query: string): CollectionDefinition[] {
  const fullQuery = normalizeSearchText(query);
  if (!fullQuery) {
    return [...collections].sort((a, b) => hadithCollectionOrder(a.id) - hadithCollectionOrder(b.id)
      || a.name.localeCompare(b.name));
  }
  const tokens = fullQuery.split(' ').filter(Boolean);
  const ranked = collections.flatMap((collection, index) => {
    const score = scoreCollection(collection, tokens, fullQuery);
    return score === null ? [] : [{ collection, index, score }];
  });
  ranked.sort((a, b) => b.score - a.score
    || hadithCollectionOrder(a.collection.id) - hadithCollectionOrder(b.collection.id)
    || a.collection.name.localeCompare(b.collection.name)
    || a.index - b.index);
  return ranked.map(item => item.collection);
}
