import type { CollectionDefinition, HadithReference, QuranReference } from '../domain/models';
import { normalizeArabicDigits } from '../core/arabic';
import { createHadithCollectionMatcher } from '../core/catalog';
import { createSurahMatcher } from '../core/surah-matcher';
import { DEFAULT_REFERENCE_MATCHER_CONFIG, type ReferenceMatcherConfig } from '../core/reference-matcher';
import { parseHadithReference } from './references';

export type SelectedReference = QuranReference | HadithReference;

export interface ScannedReferenceToken {
  /** Offset in the scanned line text. */
  start: number;
  /** Offset immediately after the last recognized character. */
  end: number;
  raw: string;
  references: readonly SelectedReference[];
}

const LETTER = /\p{L}/u;
const SPACE = /\s/u;
const MARK = /\p{M}/u;
const isDigit = (value: string | undefined): boolean => value !== undefined && value >= '0' && value <= '9';
const isLatinLetter = (value: string | undefined): boolean => value !== undefined && ((value >= 'a' && value <= 'z') || (value >= 'A' && value <= 'Z'));
const isRangeDash = (value: string | undefined): boolean => value === '-' || value === '–' || value === '—';
const skipSpaces = (text: string, index: number, limit: number): number => {
  let cursor = index;
  while (cursor < limit && (text[cursor] === ' ' || text[cursor] === '\t')) cursor++;
  return cursor;
};
const hadithMatcherCache = new WeakMap<readonly CollectionDefinition[], WeakMap<ReferenceMatcherConfig, ReturnType<typeof createHadithCollectionMatcher>>>();
const scanCache = new WeakMap<readonly CollectionDefinition[], WeakMap<ReferenceMatcherConfig, Map<string, ScannedReferenceToken[]>>>();
const MAX_SCAN_CACHE_LINES = 2000;
function getScanCache(collections: readonly CollectionDefinition[], config: ReferenceMatcherConfig): Map<string, ScannedReferenceToken[]> {
  let byConfig = scanCache.get(collections);
  if (!byConfig) { byConfig = new WeakMap(); scanCache.set(collections, byConfig); }
  let byLine = byConfig.get(config);
  if (!byLine) { byLine = new Map(); byConfig.set(config, byLine); }
  return byLine;
}
function getHadithMatcher(collections: readonly CollectionDefinition[], config: ReferenceMatcherConfig): ReturnType<typeof createHadithCollectionMatcher> {
  let byConfig = hadithMatcherCache.get(collections);
  if (!byConfig) { byConfig = new WeakMap(); hadithMatcherCache.set(collections, byConfig); }
  let matcher = byConfig.get(config);
  if (!matcher) { matcher = createHadithCollectionMatcher(collections, config); byConfig.set(config, matcher); }
  return matcher;
}
const ARABIC_SURAH_WORD = 'سورة';
/** `سورة` is not part of selected-reference syntax; only the Surah name itself matches. */
function precededBySuratWord(text: string, start: number): boolean {
  let cursor = start;
  while (cursor > 0 && SPACE.test(text[cursor - 1]!)) cursor--;
  if (cursor < ARABIC_SURAH_WORD.length) return false;
  const wordStart = cursor - ARABIC_SURAH_WORD.length;
  if (text.slice(wordStart, cursor) !== ARABIC_SURAH_WORD) return false;
  const before = text[wordStart - 1];
  return before === undefined || !LETTER.test(before);
}

/** Stable identity used for duplicate suppression. */
export function selectedReferenceIdentity(reference: SelectedReference): string {
  if (reference.kind === 'quran') {
    return `quran:${reference.surah}:${reference.startAyah}-${reference.endAyah}`;
  }
  const end = reference.endHadithNumber !== undefined ? `-${reference.endHadithNumber}` : '';
  return `hadith:${reference.collectionId}:${reference.hadithNumber}${end}:${reference.referenceSystem ?? 'canonical'}`;
}

function parseQuranToken(digits: string, original: string, colon: number): ScannedReferenceToken | null {
  const next = digits[colon + 1];
  if (!isDigit(next)) return null;
  let left = colon;
  while (left > 0 && isDigit(digits[left - 1])) left--;
  const before = digits[left - 1];
  if (before !== undefined && (LETTER.test(before) || isDigit(before) || before === ':')) return null;
  const surahText = digits.slice(left, colon);
  if (surahText.length < 1 || surahText.length > 3) return null;
  let right = colon + 1;
  while (right < digits.length && isDigit(digits[right])) right++;
  const ayahText = digits.slice(colon + 1, right);
  if (ayahText.length < 1 || ayahText.length > 3) return null;
  let end = right;
  let endAyah = Number(ayahText);
  const dashStart = skipSpaces(digits, right, digits.length);
  if (isRangeDash(digits[dashStart])) {
    let cursor = skipSpaces(digits, dashStart + 1, digits.length);
    const endStart = cursor;
    while (cursor < digits.length && isDigit(digits[cursor])) cursor++;
    const endText = digits.slice(endStart, cursor);
    if (endText.length < 1 || endText.length > 3) return null;
    endAyah = Number(endText);
    end = cursor;
  }
  const after = digits[end];
  if (after !== undefined && (LETTER.test(after) || isDigit(after) || after === ':')) return null;
  const surah = Number(surahText);
  return {
    start: left,
    end,
    raw: original.slice(left, end),
    references: [{ kind: 'quran', surah, startAyah: Number(ayahText), endAyah }],
  };
}

interface NumberSpec { end: number; text: string; }

function parseNumberPart(digits: string, start: number): { end: number; text: string } | null {
  if (!isDigit(digits[start])) return null;
  let cursor = start;
  let digitsCount = 0;
  while (cursor < digits.length && isDigit(digits[cursor])) { cursor++; digitsCount++; }
  if (digitsCount < 1 || digitsCount > 6) return null;
  let suffixCount = 0;
  while (cursor < digits.length && isLatinLetter(digits[cursor])) {
    if (suffixCount >= 2) return null;
    cursor++; suffixCount++;
  }
  return { end: cursor, text: digits.slice(start, cursor) };
}

function parseHadithNumberSpec(digits: string, start: number): NumberSpec | null {
  const first = parseNumberPart(digits, start);
  if (!first) return null;
  let end = first.end;
  let text = first.text;
  const dashStart = skipSpaces(digits, end, digits.length);
  if (isRangeDash(digits[dashStart])) {
    const secondStart = skipSpaces(digits, dashStart + 1, digits.length);
    const second = parseNumberPart(digits, secondStart);
    if (!second) return null;
    end = second.end;
    text = `${first.text}-${second.text}`;
  }
  const after = digits[end];
  if (after !== undefined && (LETTER.test(after) || isDigit(after) || after === ':')) return null;
  return { end, text };
}

function parseQuranRangeSpec(text: string): { start: number; end: number } | null {
  const match = /^(\d{1,3})(?:-(\d{1,3}))?$/u.exec(text);
  if (!match) return null;
  const start = Number(match[1]);
  return { start, end: match[2] ? Number(match[2]) : start };
}

function expandNumericHadithRange(reference: HadithReference): HadithReference[] {
  const end = reference.endHadithNumber;
  if (end === undefined) return [reference];
  if (typeof reference.hadithNumber === 'number' && typeof end === 'number'
    && Number.isInteger(reference.hadithNumber) && Number.isInteger(end) && end >= reference.hadithNumber) {
    return Array.from({ length: end - reference.hadithNumber + 1 }, (_, offset) => ({
      kind: 'hadith' as const,
      collectionId: reference.collectionId,
      hadithNumber: reference.hadithNumber as number + offset,
      ...(reference.referenceSystem ? { referenceSystem: reference.referenceSystem } : {}),
    }));
  }
  return [reference];
}

function buildHadithReferences(collectionIds: readonly string[], numberOf: string): HadithReference[] {
  const references: HadithReference[] = [];
  for (const collectionId of collectionIds) {
    const parsed = parseHadithReference(`${collectionId}:${numberOf}`);
    if (parsed) references.push(...expandNumericHadithRange(parsed));
  }
  return references;
}

/** Scan one line for Qur'an and Hadith references, preserving order and offsets. */
export function scanSelectedReferences(text: string, collections: readonly CollectionDefinition[], matcherConfig: ReferenceMatcherConfig = DEFAULT_REFERENCE_MATCHER_CONFIG): ScannedReferenceToken[] {
  if (!text || !text.includes(':')) return [];
  const cache = getScanCache(collections, matcherConfig);
  const cached = cache.get(text);
  if (cached) {
    cache.delete(text); cache.set(text, cached);
    return cached;
  }
  const digits = normalizeArabicDigits(text);
  const matcher = getHadithMatcher(collections, matcherConfig);
  const surahMatcher = createSurahMatcher(matcherConfig);
  const tokens: ScannedReferenceToken[] = [];
  let index = 0;
  while (index < digits.length) {
    if (digits[index] !== ':') { index++; continue; }
    const colon = index;
    const previous = digits[colon - 1];
    const next = digits[colon + 1];
    if (previous === undefined || next === undefined || SPACE.test(previous) || SPACE.test(next)) { index++; continue; }
    if (!isDigit(next)) { index++; continue; }

    let token: ScannedReferenceToken | null = null;
    if (isDigit(previous)) {
      let runStart = colon;
      while (runStart > 0 && isDigit(digits[runStart - 1])) runStart--;
      const beforeRun = digits[runStart - 1];
      const startsHIndex = beforeRun === 'h' || beforeRun === 'H' || beforeRun === 'ح';
      if (!startsHIndex && !(beforeRun !== undefined && LETTER.test(beforeRun))) {
        token = parseQuranToken(digits, text, colon);
      }
      if (!token && startsHIndex) {
        const beforeH = digits[runStart - 2];
        if (beforeH === undefined || (!LETTER.test(beforeH) && !isDigit(beforeH))) {
          const numberSpec = parseHadithNumberSpec(digits, colon + 1);
          if (numberSpec) {
            const bookText = digits.slice(runStart - 1, colon);
            const collectionIds = matcher.resolve(bookText);
            if (collectionIds?.length) {
              const references = buildHadithReferences(collectionIds, numberSpec.text);
              if (references.length) token = { start: runStart - 1, end: numberSpec.end, raw: text.slice(runStart - 1, numberSpec.end), references };
            }
          }
        }
      }
    }

    const previousAfterMarks = (() => {
      if (previous === undefined) return undefined;
      if (LETTER.test(previous)) return previous;
      if (!MARK.test(previous)) return previous;
      let cursor = colon - 1;
      while (cursor >= 0 && MARK.test(digits[cursor]!)) cursor--;
      return cursor >= 0 ? digits[cursor] : undefined;
    })();
    if (!token && previousAfterMarks !== undefined && LETTER.test(previousAfterMarks)) {
      const numberSpec = parseHadithNumberSpec(digits, colon + 1);
      if (numberSpec) {
        const quranRange = parseQuranRangeSpec(numberSpec.text);
        const resolveBook = (bookText: string): { collectionIds: readonly string[] } | { surah: number } | null => {
          const collectionIds = matcher.resolveExact(bookText);
          if (collectionIds?.length) return { collectionIds };
          const surah = surahMatcher.resolveExact(bookText);
          if (surah !== null) return { surah };
          const regexSurahs = surahMatcher.resolveRegexMatches(bookText);
          if (regexSurahs.length > 1) return null;
          if (regexSurahs.length === 1) return { surah: regexSurahs[0]! };
          const regexCollections = matcher.resolveRegex(bookText);
          return regexCollections?.length ? { collectionIds: regexCollections } : null;
        };
        let candidateStart = colon;
        while (candidateStart > 0) {
          const character = digits[candidateStart - 1]!;
          if (LETTER.test(character) || MARK.test(character) || isDigit(character) || character === ' ' || character === '\t'
            || character === "'" || character === '’' || character === 'ʼ' || character === '-' || character === '_') candidateStart--;
          else break;
        }
        for (let position = candidateStart; position < colon; position++) {
          const previousCharacter = digits[position - 1];
          if (position !== candidateStart && previousCharacter !== undefined && !SPACE.test(previousCharacter)) continue;
          const start = skipSpaces(digits, position, colon);
          if (start >= colon) continue;
          const firstCharacter = digits[start];
          if (firstCharacter === undefined || SPACE.test(firstCharacter) || MARK.test(firstCharacter) || isDigit(firstCharacter)) continue;
          const bookText = digits.slice(start, colon);
          const resolution = resolveBook(bookText);
          if (!resolution) continue;
          if ('collectionIds' in resolution) {
            const references = buildHadithReferences(resolution.collectionIds, numberSpec.text);
            if (!references.length) continue;
            token = { start, end: numberSpec.end, raw: text.slice(start, numberSpec.end), references };
            break;
          }
          if (!quranRange) break;
          if (precededBySuratWord(digits, start)) continue;
          token = {
            start, end: numberSpec.end, raw: text.slice(start, numberSpec.end),
            references: [{ kind: 'quran', surah: resolution.surah, startAyah: quranRange.start, endAyah: quranRange.end }],
          };
          break;
        }
      }
    }

    if (token) {
      const last = tokens[tokens.length - 1];
      if (!last || token.start >= last.end) tokens.push(token);
      index = Math.max(colon + 1, token.end);
      continue;
    }
    index++;
  }
  if (cache.size >= MAX_SCAN_CACHE_LINES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(text, tokens);
  return tokens;
}

export interface SelectionLineTarget {
  /** Zero-based editor line number. */
  lineIndex: number;
  fullLine: string;
  selectedText: string;
  selectionStartCh: number;
}

export type SelectionEdit =
  | { lineIndex: number; action: 'replace'; markdown: string }
  | { lineIndex: number; action: 'insert-below'; markdown: string };

/**
 * Decide whether each line's callouts replace the line or go below it.
 * Referenced lines with any non-reference text are kept untouched (FAQ 9).
 */
export function planSelectionInsertion(
  lines: readonly SelectionLineTarget[],
  tokensByLine: readonly (readonly ScannedReferenceToken[])[],
  blocks: ReadonlyMap<string, string>,
): SelectionEdit[] {
  const seen = new Set<string>(), edits: SelectionEdit[] = [];
  for (let linePosition = 0; linePosition < lines.length; linePosition++) {
    const line = lines[linePosition]!, tokens = tokensByLine[linePosition] ?? [];
    if (!tokens.length) continue;
    let cursor = 0;
    let remainder = '';
    for (const token of tokens) {
      const start = line.selectionStartCh + token.start;
      const end = line.selectionStartCh + token.end;
      if (start > cursor) remainder += line.fullLine.slice(cursor, start);
      cursor = Math.max(cursor, end);
    }
    remainder += line.fullLine.slice(cursor);
    const blocksOnLine: string[] = [];
    for (const token of tokens) {
      for (const reference of token.references) {
        const identity = selectedReferenceIdentity(reference);
        if (seen.has(identity)) continue;
        seen.add(identity);
        const block = blocks.get(identity);
        if (block) blocksOnLine.push(block);
      }
    }
    if (!blocksOnLine.length) continue;
    edits.push({
      lineIndex: line.lineIndex,
      action: /[\p{L}\p{N}]/u.test(remainder) ? 'insert-below' : 'replace',
      markdown: blocksOnLine.join('\n\n'),
    });
  }
  return edits;
}
