import type { CollectionDefinition, HadithReference, QuranReference } from '../domain/models';
import { normalizeArabicDigits, normalizeArabicText } from '../core/arabic';
import { createHadithCollectionMatcher } from '../core/catalog';
import { createSurahMatcher } from '../core/surah-matcher';
import { getSharedDefaultReferenceMatcherConfig, type ReferenceMatcherConfig } from '../core/reference-matcher';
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
const isDigitChar = (value: string | undefined): boolean => {
  if (value === undefined) return false;
  const code = value.charCodeAt(0);
  return code >= 48 && code <= 57;
};
const isLatinLetterChar = (value: string | undefined): boolean => {
  if (value === undefined) return false;
  const code = value.charCodeAt(0);
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
};
const isLetterChar = (value: string | undefined): boolean => {
  if (value === undefined) return false;
  const code = value.charCodeAt(0);
  if (code < 128) return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
  return LETTER.test(value);
};
const isMarkChar = (value: string | undefined): boolean => {
  if (value === undefined) return false;
  return value.charCodeAt(0) >= 128 && MARK.test(value);
};
const isSpaceChar = (value: string | undefined): boolean => {
  if (value === undefined) return false;
  const code = value.charCodeAt(0);
  if (code === 32 || (code >= 9 && code <= 13)) return true;
  return code >= 128 && SPACE.test(value);
};
const RANGE_DASHES = new Set(['-', '\u2010', '\u2011', '\u2012', '\u2013', '\u2014', '\u2212', '\uFE63', '\uFF0D']);
const isRangeDash = (value: string | undefined): boolean => value !== undefined && RANGE_DASHES.has(value);
const skipSpaces = (text: string, index: number, limit: number): number => {
  let cursor = index;
  while (cursor < limit) {
    const code = text.charCodeAt(cursor);
    if (code !== 32 && code !== 9) break;
    cursor++;
  }
  return cursor;
};
interface DetectionEngine {
  matcher: ReturnType<typeof createHadithCollectionMatcher>;
  surahMatcher: ReturnType<typeof createSurahMatcher>;
  scanCache: Map<string, ScannedReferenceToken[]>;
  maxBookLength: number;
}
const MAX_SCAN_CACHE_LINES = 2000;
/** Ranges larger than this stay compact instead of allocating one reference per number. */
const MAX_SELECTED_HADITH_RANGE_EXPANSION = 500;
function maxBookTokenLength(config: ReferenceMatcherConfig): number {
  let max = 0;
  for (const entry of config.surahs) {
    for (const value of [entry.name, entry.arabic, ...entry.aliases]) if (value) max = Math.max(max, value.length);
  }
  for (const entry of config.hadith) {
    for (const value of [entry.id, entry.name, ...entry.aliases]) if (value) max = Math.max(max, value.length);
  }
  return Math.max(64, max * 2 + 32);
}
const engineCache = new WeakMap<ReferenceMatcherConfig, Map<string, DetectionEngine>>();
const collectionsKeyCache = new WeakMap<readonly CollectionDefinition[], string>();

/** Stable key for a provider's collection list so repeated lookups reuse caches. */
export function referenceCollectionsKey(collections: readonly CollectionDefinition[]): string {
  const cached = collectionsKeyCache.get(collections);
  if (cached !== undefined) return cached;
  let key = '';
  for (const collection of collections) key += `${collection.id}\u0001${collection.name}\u0000`;
  collectionsKeyCache.set(collections, key);
  return key;
}

function getEngine(collections: readonly CollectionDefinition[], config: ReferenceMatcherConfig): DetectionEngine {
  let byCollections = engineCache.get(config);
  if (!byCollections) { byCollections = new Map(); engineCache.set(config, byCollections); }
  const key = referenceCollectionsKey(collections);
  let engine = byCollections.get(key);
  if (!engine) {
    if (byCollections.size >= 16) byCollections.clear();
    engine = { matcher: createHadithCollectionMatcher(collections, config), surahMatcher: createSurahMatcher(config), scanCache: new Map(), maxBookLength: maxBookTokenLength(config) };
    byCollections.set(key, engine);
  }
  return engine;
}
let arabicSurahWord: string | null = null;
/** `سورة` is not part of selected-reference syntax; only the Surah name itself matches. */
function precededBySuratWord(text: string, start: number): boolean {
  arabicSurahWord ??= normalizeArabicText('سورة');
  let cursor = start;
  while (cursor > 0 && isSpaceChar(text[cursor - 1])) cursor--;
  if (cursor === 0) return false;
  let wordStart = cursor;
  while (wordStart > 0 && !isSpaceChar(text[wordStart - 1])) wordStart--;
  const word = normalizeArabicText(text.slice(wordStart, cursor)).replace(/[^\p{L}]/gu, '');
  if (word !== arabicSurahWord) return false;
  const before = text[wordStart - 1];
  return before === undefined || !isLetterChar(before);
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
  if (!isDigitChar(next)) return null;
  let left = colon;
  while (left > 0 && isDigitChar(digits[left - 1])) left--;
  const before = digits[left - 1];
  if (before !== undefined && (isLetterChar(before) || isDigitChar(before) || before === ':')) return null;
  const surahText = digits.slice(left, colon);
  if (surahText.length < 1 || surahText.length > 3) return null;
  let right = colon + 1;
  while (right < digits.length && isDigitChar(digits[right])) right++;
  const ayahText = digits.slice(colon + 1, right);
  if (ayahText.length < 1 || ayahText.length > 3) return null;
  let end = right;
  let endAyah = Number(ayahText);
  const dashStart = skipSpaces(digits, right, digits.length);
  if (isRangeDash(digits[dashStart])) {
    let cursor = skipSpaces(digits, dashStart + 1, digits.length);
    const endStart = cursor;
    while (cursor < digits.length && isDigitChar(digits[cursor])) cursor++;
    const endText = digits.slice(endStart, cursor);
    // A dash followed by commentary or nothing is text, not part of the reference.
    if (endText.length >= 1 && endText.length <= 3) {
      endAyah = Number(endText);
      end = cursor;
    }
  }
  const after = digits[end];
  if (after !== undefined && (isLetterChar(after) || isDigitChar(after) || after === ':')) return null;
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
  let cursor = start;
  if (!isDigitChar(digits[cursor])) {
    while (cursor < digits.length && isLatinLetterChar(digits[cursor])) cursor++;
    if (cursor === start || !isDigitChar(digits[cursor])) return null;
  }
  let digitsCount = 0;
  while (cursor < digits.length && isDigitChar(digits[cursor])) { cursor++; digitsCount++; }
  if (digitsCount < 1 || digitsCount > 6) return null;
  let suffixCount = 0;
  while (cursor < digits.length && isLatinLetterChar(digits[cursor])) {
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
    if (second) {
      end = second.end;
      text = `${first.text}-${second.text}`;
    }
  }
  const after = digits[end];
  if (after !== undefined && (isLetterChar(after) || isDigitChar(after) || after === ':')) return null;
  return { end, text };
}

function parseQuranRangeSpec(text: string): { start: number; end: number } | null {
  let index = 0;
  let start = 0;
  let digits = 0;
  while (index < text.length) {
    const code = text.charCodeAt(index);
    if (code < 48 || code > 57) break;
    start = start * 10 + (code - 48);
    digits++;
    if (digits > 3) return null;
    index++;
  }
  if (digits === 0) return null;
  let end = start;
  if (index < text.length) {
    if (text.charCodeAt(index) !== 45) return null;
    index++;
    let endDigits = 0;
    end = 0;
    while (index < text.length) {
      const code = text.charCodeAt(index);
      if (code < 48 || code > 57) return null;
      end = end * 10 + (code - 48);
      endDigits++;
      if (endDigits > 3) return null;
      index++;
    }
    if (endDigits === 0) return null;
  }
  return { start, end };
}

function expandNumericHadithRange(reference: HadithReference): HadithReference[] {
  const end = reference.endHadithNumber;
  if (end === undefined) return [reference];
  if (typeof reference.hadithNumber === 'number' && typeof end === 'number'
    && Number.isInteger(reference.hadithNumber) && Number.isInteger(end) && end >= reference.hadithNumber
    && end - reference.hadithNumber + 1 <= MAX_SELECTED_HADITH_RANGE_EXPANSION) {
    return Array.from({ length: end - reference.hadithNumber + 1 }, (_, offset) => ({
      kind: 'hadith' as const,
      collectionId: reference.collectionId,
      hadithNumber: reference.hadithNumber as number + offset,
      ...(reference.referenceSystem ? { referenceSystem: reference.referenceSystem } : {}),
    }));
  }
  return [reference];
}

function parseHadithNumberSpecPart(raw: string): number | string {
  let allDigits = true;
  for (let index = 0; index < raw.length; index++) {
    const code = raw.charCodeAt(index);
    if (code < 48 || code > 57) { allDigits = false; break; }
  }
  return allDigits ? Number(raw) : raw.toLowerCase();
}

function isSimpleCollectionId(collectionId: string): boolean {
  if (!collectionId.length) return false;
  for (let index = 0; index < collectionId.length; index++) {
    const code = collectionId.charCodeAt(index);
    if ((code >= 97 && code <= 122) || (code >= 48 && code <= 57) || code === 45 || code === 95) continue;
    return false;
  }
  return true;
}

function buildHadithReferences(collectionIds: readonly string[], numberOf: string): HadithReference[] {
  const dash = numberOf.indexOf('-');
  const startText = dash === -1 ? numberOf : numberOf.slice(0, dash);
  const endText = dash === -1 ? undefined : numberOf.slice(dash + 1);
  const startNumber = parseHadithNumberSpecPart(startText);
  const endNumber = endText === undefined ? startNumber : parseHadithNumberSpecPart(endText);
  const numericRange = typeof startNumber === 'number' && typeof endNumber === 'number'
    && Number.isInteger(startNumber) && Number.isInteger(endNumber) && endNumber >= startNumber;
  const references: HadithReference[] = [];
  for (const collectionId of collectionIds) {
    if (!isSimpleCollectionId(collectionId)) {
      const parsed = parseHadithReference(`${collectionId}:${numberOf}`);
      if (parsed) references.push(...expandNumericHadithRange(parsed));
      continue;
    }
    if (numericRange) {
      if (endNumber - startNumber + 1 <= MAX_SELECTED_HADITH_RANGE_EXPANSION) {
        for (let number = startNumber; number <= endNumber; number++) {
          references.push({ kind: 'hadith', collectionId, hadithNumber: number });
        }
      } else {
        references.push({ kind: 'hadith', collectionId, hadithNumber: startNumber, endHadithNumber: endNumber });
      }
      continue;
    }
    references.push({
      kind: 'hadith', collectionId, hadithNumber: startNumber,
      ...(endNumber !== startNumber ? { endHadithNumber: endNumber } : {}),
    });
  }
  return references;
}

type BookResolution = { collectionIds: readonly string[] } | { surah: number } | null;

function resolveBookToken(
  bookText: string,
  matcher: ReturnType<typeof createHadithCollectionMatcher>,
  surahMatcher: ReturnType<typeof createSurahMatcher>,
): BookResolution {
  const collectionIds = matcher.resolveExact(bookText);
  if (collectionIds?.length) return { collectionIds };
  const surah = surahMatcher.resolveExact(bookText);
  if (surah !== null) return { surah };
  const regexSurahs = surahMatcher.resolveRegexMatches(bookText);
  if (regexSurahs.length > 1) return null;
  if (regexSurahs.length === 1) return { surah: regexSurahs[0]! };
  const regexCollections = matcher.resolveRegex(bookText);
  return regexCollections?.length ? { collectionIds: regexCollections } : null;
}

/** Scan one line for Qur'an and Hadith references, preserving order and offsets. */
export function scanSelectedReferences(text: string, collections: readonly CollectionDefinition[], matcherConfig: ReferenceMatcherConfig = getSharedDefaultReferenceMatcherConfig()): ScannedReferenceToken[] {
  if (!text || !text.includes(':')) return [];
  const engine = getEngine(collections, matcherConfig);
  const cache = engine.scanCache;
  const cached = cache.get(text);
  if (cached) return cached;
  const digits = normalizeArabicDigits(text);
  const { matcher, surahMatcher, maxBookLength } = engine;
  const tokens: ScannedReferenceToken[] = [];
  let index = 0;
  while (index < digits.length) {
    if (digits[index] !== ':') { index++; continue; }
    const colon = index;
    const previous = digits[colon - 1];
    const next = digits[colon + 1];
    if (previous === undefined || next === undefined || isSpaceChar(previous) || isSpaceChar(next)) { index++; continue; }
    if (!isDigitChar(next) && !isLatinLetterChar(next)) { index++; continue; }

    let token: ScannedReferenceToken | null = null;
    if (isDigitChar(previous)) {
      let runStart = colon;
      while (runStart > 0 && isDigitChar(digits[runStart - 1])) runStart--;
      const beforeRun = digits[runStart - 1];
      const startsHIndex = beforeRun === 'h' || beforeRun === 'H' || beforeRun === 'ح';
      if (!startsHIndex && !(beforeRun !== undefined && isLetterChar(beforeRun))) {
        token = parseQuranToken(digits, text, colon);
      }
      if (!token && startsHIndex) {
        const beforeH = digits[runStart - 2];
        if (beforeH === undefined || (!isLetterChar(beforeH) && !isDigitChar(beforeH))) {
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

    if (!token) {
      let previousAfterMarks: string | undefined = previous;
      if (previousAfterMarks !== undefined && isDigitChar(previousAfterMarks)) {
        let cursor = colon - 1;
        while (cursor >= 0 && isDigitChar(digits[cursor])) cursor--;
        while (cursor >= 0 && isMarkChar(digits[cursor])) cursor--;
        const beforeDigits = cursor >= 0 ? digits[cursor] : undefined;
        if (beforeDigits !== undefined && isLetterChar(beforeDigits)) previousAfterMarks = beforeDigits;
      } else if (previousAfterMarks !== undefined && !isLetterChar(previousAfterMarks) && isMarkChar(previousAfterMarks)) {
        let cursor = colon - 1;
        while (cursor >= 0 && isMarkChar(digits[cursor])) cursor--;
        previousAfterMarks = cursor >= 0 ? digits[cursor] : undefined;
      }
      if (previousAfterMarks !== undefined && (isLetterChar(previousAfterMarks) || previousAfterMarks === ')')) {
        const numberSpec = parseHadithNumberSpec(digits, colon + 1);
        if (numberSpec) {
          const quranRange = parseQuranRangeSpec(numberSpec.text);
          let candidateStart = colon;
          const minCandidateStart = Math.max(0, colon - maxBookLength);
          while (candidateStart > minCandidateStart) {
            const character = digits[candidateStart - 1]!;
            if (isLetterChar(character) || isMarkChar(character) || isDigitChar(character) || character === ' ' || character === '\t'
              || character === "'" || character === '’' || character === 'ʼ' || character === '-' || character === '_'
              || character === '(' || character === ')' || character === ':') candidateStart--;
            else break;
          }
          let wordStart = colon;
          while (wordStart > 0) {
            const character = digits[wordStart - 1]!;
            if (isLetterChar(character) || isMarkChar(character) || isDigitChar(character)
              || character === "'" || character === '’' || character === 'ʼ' || character === '-' || character === '_'
              || character === '(' || character === ')' || character === ':') wordStart--;
            else break;
          }
          const startFrom = Math.max(candidateStart, colon - maxBookLength);
          const positions: number[] = [];
          for (let position = startFrom; position < colon; position++) {
            const previousCharacter = digits[position - 1];
            if (position !== candidateStart && previousCharacter !== undefined && !isSpaceChar(previousCharacter)) continue;
            positions.push(position);
          }
          if (wordStart < startFrom && (wordStart === candidateStart || isSpaceChar(digits[wordStart - 1]) || wordStart === 0)) {
            positions.unshift(wordStart);
          }
          for (const position of positions) {
            const start = skipSpaces(digits, position, colon);
            if (start >= colon) continue;
            const firstCharacter = digits[start];
            if (firstCharacter === undefined || isSpaceChar(firstCharacter) || isMarkChar(firstCharacter) || isDigitChar(firstCharacter)) continue;
            const bookText = digits.slice(start, colon);
            const resolution = resolveBookToken(bookText, matcher, surahMatcher);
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

/** Choose whether references on a line replace it or insert below its text. */
export function selectionLineInsertionAction(
  line: SelectionLineTarget,
  tokens: readonly ScannedReferenceToken[],
): 'replace' | 'insert-below' {
  let cursor = 0;
  let remainder = '';
  for (const token of tokens) {
    const start = line.selectionStartCh + token.start;
    const end = line.selectionStartCh + token.end;
    if (start > cursor) remainder += line.fullLine.slice(cursor, start);
    cursor = Math.max(cursor, end);
  }
  remainder += line.fullLine.slice(cursor);
  return /[\p{L}\p{N}]/u.test(remainder) ? 'insert-below' : 'replace';
}

/**
 * Decide whether each line's callouts replace the line or go below it.
 * Referenced lines with any non-reference text are kept untouched (FAQ 9).
 */
export function planSelectionInsertion(
  lines: readonly SelectionLineTarget[],
  tokensByLine: readonly (readonly ScannedReferenceToken[])[],
  blocks: ReadonlyMap<string, string>,
): SelectionEdit[] {
  const edits: SelectionEdit[] = [];
  for (let linePosition = 0; linePosition < lines.length; linePosition++) {
    const line = lines[linePosition]!, tokens = tokensByLine[linePosition] ?? [];
    if (!tokens.length) continue;
    const seen = new Set<string>(), blocksOnLine: string[] = [];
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
      action: selectionLineInsertionAction(line, tokens),
      markdown: blocksOnLine.join('\n\n'),
    });
  }
  return edits;
}
