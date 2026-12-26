/**
 * Deterministic property-based regression tests.
 *
 * Every generator uses a fixed mulberry32 seed so failures are reproducible and
 * the suite stays fast with no external dependencies. Properties target
 * historical bug-fix classes and implicit contracts across references, parsing,
 * selection insertion, Quick Lens, caches, normalization, settings migration,
 * formatting, provider parsers, and offline bundles.
 *
 * Historical regressions and implicit invariants are encoded as properties.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  CacheEntry,
  CollectionDefinition,
  HadithReference,
  HadithResult,
  QuranReference,
  QuranResult,
} from '../../domain/models.js';
import { HADITH_ALIASES, parseHadithReference, parseHadithReferences, parseQuranReference } from '../../parsing/references.js';
import { validateHadithReference, validateQuranReference } from '../../parsing/validation.js';
import { QURAN_SURAH_AYAH_COUNTS } from '../../core/quran.js';
import {
  hadithNavigationStep,
  hadithReferenceLabel,
  quranNavigationStep,
  quranReferenceLabel,
} from '../../core/reference-navigation.js';
import {
  assertHadithFetchLimit,
  countHadithReferences,
  expandHadithReferenceNumbers,
  expandHadithReferences,
} from '../../core/hadith-references.js';
import {
  planSelectionInsertion,
  scanSelectedReferences,
  selectedReferenceIdentity,
  selectionLineInsertionAction,
  type ScannedReferenceToken,
  type SelectionEdit,
  type SelectionLineTarget,
} from '../../parsing/selection-references.js';
import { quickLensSegmentSpans, quickLensSpanAt, quickLensSpansForLine } from '../../core/quick-lens.js';
import {
  MemoryCacheStore,
  ProviderFairCacheStore,
  SingleFlight,
  makeCacheKey,
} from '../../core/cache.js';
import { OfflineDatabaseMemoryCache } from '../../core/offline-cache.js';
import { normalizeArabicDigits, normalizeArabicText } from '../../core/arabic.js';
import { decodeHtmlEntities } from '../../core/html-entities.js';
import { normalizeAliasKey } from '../../core/reference-normalization.js';
import { normalizeArabicBlessing, normalizeBlessing } from '../../core/normalization.js';
import { DEFAULT_SETTINGS, MAX_FETCH_LIMIT, migrateSettings } from '../../settings/model.js';
import { DEFAULT_FORMATTING, formatHadith, formatHadithRange, formatQuran } from '../../core/formatting.js';
import {
  formatHadithFailureCallout,
  formatHadithFetchPlaceholder,
  formatMissingHadithCallout,
  formatMissingHadithCallouts,
} from '../../core/hadith-errors.js';
import { formatReferenceErrorCallout } from '../../core/selection-errors.js';
import {
  decrementHadithEndReference,
  decrementHadithStartReference,
  decrementQuranEnd,
  decrementQuranStart,
  incrementHadithEndReference,
  incrementHadithStartReference,
  incrementQuranEnd,
  incrementQuranStart,
} from '../../core/preview-range.js';
import { parseOfflineBundle } from '../../core/offline-bundle.js';
import { AppError } from '../../core/errors.js';
import { getDefaultReferenceMatcherConfig } from '../../core/reference-matcher.js';
import { HADITH_API_COLLECTIONS } from '../../providers/hadith-api/collections.js';
import {
  parseSunanHadithDetail,
  parseSunanNumberSearch,
  parseSunanRequestedNumber,
  parseSunanTranslation,
} from '../../providers/sunan-io/parser.js';
import {
  buildAllHadithBooksBookIndex,
  buildMuslimCanonicalCrosswalk,
  normalizeAllHadithBooksCanonicalNumber,
  parseAllHadithBooksPage,
  parseAllHadithBooksRecord,
  parseStoredMuslimCrosswalk,
} from '../../providers/all-hadith-books/parser.js';

const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩';
const EXTENDED_ARABIC_INDIC = '۰۱۲۳۴۵۶۷۸۹';

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function createRng(seed: number) {
  const next = mulberry32(seed);
  const int = (maxExclusive: number): number => Math.floor(next() * maxExclusive);
  const range = (min: number, maxInclusive: number): number => min + int(maxInclusive - min + 1);
  const pick = <T>(values: readonly T[]): T => values[int(values.length)]!;
  const chance = (probability = 0.5): boolean => next() < probability;
  return { next, int, range, pick, chance };
}

function toArabicDigits(value: string | number, symbols: string): string {
  return String(value).replace(/[0-9]/gu, (digit) => symbols[Number(digit)]!);
}

function escapeHtmlText(value: string): string {
  return value.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;').replace(/"/gu, '&quot;');
}

// ---------------------------------------------------------------------------
// Quran references
// ---------------------------------------------------------------------------

test('property: Quran references round-trip parse, labels, dashes, and Arabic digits for every surah', () => {
  const rng = createRng(0x51a7);
  for (let surah = 1; surah <= 114; surah++) {
    const max = QURAN_SURAH_AYAH_COUNTS[surah - 1]!;
    const samples: Array<[number, number]> = [
      [1, 1],
      [max, max],
      [1, max],
    ];
    for (let index = 0; index < 2; index++) {
      const start = rng.range(1, max);
      samples.push([start, rng.range(start, max)]);
    }
    for (const [start, end] of samples) {
      const reference: QuranReference = { kind: 'quran', surah, startAyah: start, endAyah: end };
      const label = quranReferenceLabel(reference);
      assert.deepEqual(parseQuranReference(label), reference, label);
      for (const dash of ['-', '–', '—', ' - ', ' — ']) {
        const text = end === start ? `${surah}:${start}` : `${surah}:${start}${dash}${end}`;
        assert.deepEqual(parseQuranReference(text), reference, text);
      }
      for (const symbols of [ARABIC_INDIC, EXTENDED_ARABIC_INDIC]) {
        const text = toArabicDigits(label, symbols);
        assert.deepEqual(parseQuranReference(text), reference, text);
      }
      assert.equal(validateQuranReference(reference), null, label);
    }
  }
  for (const bad of ['', '2:hello', '2:1-', '2:1-2-3', '2::1', '2:1a', '2:1 2', '1234:1', '2:1234']) {
    assert.equal(parseQuranReference(bad), null, JSON.stringify(bad));
  }
});

test('property: Quran validation accepts exactly each surah ayah domain and bounds ranges', () => {
  const rng = createRng(0x51a8);
  for (let surah = 1; surah <= 114; surah++) {
    const max = QURAN_SURAH_AYAH_COUNTS[surah - 1]!;
    assert.equal(validateQuranReference({ kind: 'quran', surah, startAyah: 1, endAyah: max }), null, `Surah ${surah}`);
    assert.equal(validateQuranReference({ kind: 'quran', surah, startAyah: max, endAyah: max }), null, `Surah ${surah}`);
    assert.equal(validateQuranReference({ kind: 'quran', surah, startAyah: 0, endAyah: 1 }), 'Invalid Ayah.');
    assert.equal(validateQuranReference({ kind: 'quran', surah, startAyah: max + 1, endAyah: max + 1 }), 'Invalid Ayah.');
    if (max >= 2) {
      assert.equal(
        validateQuranReference({ kind: 'quran', surah, startAyah: 2, endAyah: 1 }),
        'Invalid range: start must be less than or equal to end.',
      );
    }
    for (let index = 0; index < 2; index++) {
      const first = rng.range(1, max);
      const second = rng.range(1, max);
      const start = Math.min(first, second);
      const end = Math.max(first, second);
      const reference: QuranReference = { kind: 'quran', surah, startAyah: start, endAyah: end };
      assert.equal(validateQuranReference(reference), null, quranReferenceLabel(reference));
      if (first > second) {
        assert.equal(
          validateQuranReference({ kind: 'quran', surah, startAyah: first, endAyah: second }),
          'Invalid range: start must be less than or equal to end.',
        );
      }
      const length = end - start + 1;
      assert.equal(validateQuranReference(reference, length), null);
      if (length > 1) assert.match(validateQuranReference(reference, length - 1) ?? '', /limit/u);
    }
  }
  for (const surah of [0, 115, -1, 1.5, Number.NaN]) {
    assert.equal(validateQuranReference({ kind: 'quran', surah, startAyah: 1, endAyah: 1 }), 'Invalid Surah.');
  }
  assert.equal(validateQuranReference({ kind: 'quran', surah: 1, startAyah: 1.5, endAyah: 2 }), 'Invalid Ayah.');
  const rng2 = createRng(0x51a9);
  for (let index = 0; index < 250; index++) {
    const surah = rng2.range(1, 114);
    const max = QURAN_SURAH_AYAH_COUNTS[surah - 1]!;
    const start = rng2.range(1, max);
    const end = rng2.range(start, max);
    const length = end - start + 1;
    const maxRange = rng2.range(1, 20);
    const error = validateQuranReference({ kind: 'quran', surah, startAyah: start, endAyah: end }, maxRange);
    if (length <= maxRange) assert.equal(error, null);
    else assert.match(error ?? '', new RegExp(`limit is ${maxRange}`, 'u'));
  }
});

// ---------------------------------------------------------------------------
// Hadith references
// ---------------------------------------------------------------------------

test('property: Hadith references round-trip parse and label across aliases and ranges', () => {
  const rng = createRng(0xbad17);
  const aliases = Object.entries(HADITH_ALIASES);
  for (let index = 0; index < 400; index++) {
    const [alias, collectionId] = rng.pick(aliases);
    const start = rng.range(1, 9999);
    const end = rng.chance(0.25) ? start : rng.range(start, Math.min(999_999, start + 50));
    let hadithNumber: number | string = start;
    let endHadithNumber: number | string | undefined = end !== start ? end : undefined;
    if (collectionId === 'muslim' && rng.chance(0.35)) {
      hadithNumber = `${start}${rng.pick([...'abcdefghijklmnopqrstuvwxyz'])}`;
      endHadithNumber = undefined;
    }
    const expected: HadithReference = {
      kind: 'hadith',
      collectionId,
      hadithNumber,
      ...(endHadithNumber !== undefined ? { endHadithNumber } : {}),
    };
    const dash = rng.pick(['-', '–', '—', ' - ', ' — ']);
    const text = `${alias}:${hadithNumber}${endHadithNumber !== undefined ? `${dash}${endHadithNumber}` : ''}`;
    assert.deepEqual(parseHadithReference(text), expected, text);
    assert.deepEqual(parseHadithReference(text.toLocaleUpperCase('en-US')), expected, text.toLocaleUpperCase('en-US'));
    const label = `${expected.collectionId}:${hadithReferenceLabel([expected])}`;
    assert.deepEqual(parseHadithReference(label), expected, label);
    const symbols = rng.chance(0.5) ? ARABIC_INDIC : EXTENDED_ARABIC_INDIC;
    const arabicText = toArabicDigits(text, symbols);
    assert.deepEqual(parseHadithReference(arabicText), expected, arabicText);
    assert.deepEqual(parseHadithReferences(text), [expected], text);
  }
});

test('property: Hadith expansion and counting match inclusive ranges and preserve referenceSystem', () => {
  const rng = createRng(0xbad18);
  const systems = [undefined, 'canonical', 'provider'] as const;
  for (let index = 0; index < 150; index++) {
    const references: HadithReference[] = [];
    const expected: HadithReference[] = [];
    for (let part = 0; part < rng.range(1, 5); part++) {
      const collectionId = rng.pick(['bukhari', 'muslim', 'malik', 'ibnrajab50']);
      const start = rng.range(1, 5000);
      const end = rng.range(start, start + rng.range(0, 12));
      const referenceSystem = rng.pick(systems);
      const reference: HadithReference = {
        kind: 'hadith',
        collectionId,
        hadithNumber: start,
        ...(end > start ? { endHadithNumber: end } : {}),
        ...(referenceSystem ? { referenceSystem } : {}),
      };
      references.push(reference);
      const numbers = expandHadithReferenceNumbers(reference);
      assert.equal(numbers.length, end - start + 1);
      assert.deepEqual(numbers, Array.from({ length: end - start + 1 }, (_, offset) => start + offset));
      assert.equal(countHadithReferences([reference]), end - start + 1);
      for (let number = start; number <= end; number++) {
        expected.push({
          kind: 'hadith',
          collectionId,
          hadithNumber: number,
          ...(referenceSystem ? { referenceSystem } : {}),
        });
      }
    }
    assert.equal(countHadithReferences(references), expected.length);
    assert.deepEqual(expandHadithReferences(references), expected);
  }
  for (const hadithNumber of ['204a', '204b', '1z'] as const) {
    const reference: HadithReference = {
      kind: 'hadith',
      collectionId: 'muslim',
      hadithNumber,
      referenceSystem: 'canonical',
    };
    assert.deepEqual(expandHadithReferenceNumbers(reference), [hadithNumber]);
    assert.equal(countHadithReferences([reference]), 1);
    assert.deepEqual(expandHadithReferences([reference]), [reference]);
  }
  const rng2 = createRng(0xbad181);
  for (let index = 0; index < 120; index++) {
    const start = rng2.range(1, 1000);
    const end = rng2.range(start, start + 20);
    const reference: HadithReference = {
      kind: 'hadith',
      collectionId: 'bukhari',
      hadithNumber: start,
      ...(end > start ? { endHadithNumber: end } : {}),
    };
    const length = end - start + 1;
    assert.doesNotThrow(() => assertHadithFetchLimit([reference], length));
    if (length > 1) {
      assert.throws(
        () => assertHadithFetchLimit([reference], length - 1),
        (error: unknown) =>
          error instanceof AppError && error.kind === 'validation' && new RegExp(`limit is ${length - 1}`, 'u').test(error.message),
      );
    }
  }
});

test('property: Hadith validation enforces collections, ordering, alphabetic forms, and limits', () => {
  const rng = createRng(0xbad19);
  const collections: CollectionDefinition[] = [
    { id: 'bukhari', name: 'Sahih Al-Bukhari', providerId: 'hadith-api' },
    { id: 'muslim', name: 'Sahih Muslim', providerId: 'hadith-api' },
    { id: 'extended', name: 'Extended Numbers', providerId: 'sunnahcom' },
  ];
  for (let index = 0; index < 400; index++) {
    const collection = rng.pick(collections);
    if (collection.id === 'extended' && rng.chance(0.25)) {
      const number = `${rng.pick(['', 'introduction', 'x'])}${rng.range(1, 9999)}${rng.pick(['', 'a', 'bc'])}`;
      assert.equal(
        validateHadithReference({ kind: 'hadith', collectionId: collection.id, hadithNumber: number }, collections),
        null,
        number,
      );
      continue;
    }
    const start = rng.range(1, 999_999);
    const end = rng.range(1, 999_999);
    const reference: HadithReference = {
      kind: 'hadith',
      collectionId: collection.id,
      hadithNumber: start,
      ...(end === start ? {} : { endHadithNumber: end }),
    };
    if (start <= end) {
      assert.equal(validateHadithReference(reference, collections), null, JSON.stringify(reference));
      const length = end - start + 1;
      const maxRange = rng.range(1, 20);
      const error = validateHadithReference(reference, collections, maxRange);
      if (length <= maxRange) assert.equal(error, null);
      else assert.match(error ?? '', new RegExp(`limit is ${maxRange}`, 'u'));
    } else {
      assert.equal(
        validateHadithReference(reference, collections),
        'Invalid range: start must be less than or equal to end.',
      );
    }
  }
  for (const bad of [0, -1, 1.5, 1_000_000, Number.NaN]) {
    assert.equal(
      validateHadithReference({ kind: 'hadith', collectionId: 'bukhari', hadithNumber: bad }, collections),
      'Invalid Hadith reference.',
      String(bad),
    );
  }
  assert.equal(
    validateHadithReference({ kind: 'hadith', collectionId: 'nope', hadithNumber: 1 }, collections),
    'Unknown collection.',
  );
  assert.equal(
    validateHadithReference({ kind: 'hadith', collectionId: 'muslim', hadithNumber: '204a' }, collections),
    null,
  );
  assert.equal(
    validateHadithReference({ kind: 'hadith', collectionId: 'bukhari', hadithNumber: '204a' }, collections),
    'Invalid Hadith reference.',
  );
  assert.match(
    validateHadithReference(
      { kind: 'hadith', collectionId: 'muslim', hadithNumber: '204a', endHadithNumber: '204b' },
      collections,
    ) ?? '',
    /Alphabetic Hadith ranges are not supported/u,
  );
});

test('property: parseHadithReferences preserves comma order and repeats and rejects malformed lists', () => {
  const rng = createRng(0xbad20);
  const collectionIds = ['bukhari', 'muslim', 'malik'];
  for (let index = 0; index < 300; index++) {
    const collectionId = rng.pick(collectionIds);
    const references: HadithReference[] = [];
    const parts: string[] = [];
    for (let partIndex = 0; partIndex < rng.range(1, 6); partIndex++) {
      const start = rng.range(1, 500);
      if (collectionId === 'muslim' && rng.chance(0.25)) {
        const number = `${start}${rng.pick(['a', 'b', 'c'])}`;
        references.push({ kind: 'hadith', collectionId, hadithNumber: number });
        parts.push(number);
      } else if (rng.chance(0.5)) {
        const end = rng.range(start, start + 5);
        references.push({
          kind: 'hadith',
          collectionId,
          hadithNumber: start,
          ...(end > start ? { endHadithNumber: end } : {}),
        });
        parts.push(end > start ? `${start}-${end}` : String(start));
      } else {
        references.push({ kind: 'hadith', collectionId, hadithNumber: start });
        parts.push(String(start));
      }
    }
    const text = `${collectionId}:${parts.join(rng.pick([',', ', ', ' , ']))}`;
    assert.deepEqual(parseHadithReferences(text), references, text);
    const duplicate = parseHadithReferences(`${collectionId}:${parts[0]},${parts[0]}`);
    assert.ok(duplicate);
    assert.equal(duplicate.length, 2);
    assert.deepEqual(duplicate[0], duplicate[1]);
  }
  for (const bad of ['', ':1', 'bukhari:', 'bukhari:1,', 'bukhari:,1', 'bukhari:1,,2', 'bukhari:1-', 'bukhari:abc', 'bukhari:1 2-3', 'bukhari:1-2-3']) {
    assert.equal(parseHadithReferences(bad), null, JSON.stringify(bad));
  }
});

// ---------------------------------------------------------------------------
// Selection scanner and insertion planning
// ---------------------------------------------------------------------------

test('property: selection scanner keeps tokens sorted, in bounds, non-overlapping, and raw-exact', () => {
  const rng = createRng(0x5ca11);
  const collections = HADITH_API_COLLECTIONS;
  const fragments = [
    '2:2', '2:2-4', 'bkr:2', 'البقرة:٢٥٥', 'بخاري:٣', '[1:1]', '(bkr:2)', '2:255—257',
    'text', 'see ', 'hello:', ':2', '12:', 'http://x/2:2', '[2:2](https://e/2:2)', 'bkr:204a',
    'H01:3', 'و', '—', '،', '😀', '\u064e',
  ];
  for (let index = 0; index < 800; index++) {
    const line = Array.from({ length: rng.range(1, 8) }, () => rng.pick(fragments)).join(rng.pick([' ', '  ', '', '-', ', ']));
    const tokens = scanSelectedReferences(line, collections);
    let previousEnd = 0;
    for (const token of tokens) {
      assert.ok(token.start >= previousEnd, line);
      assert.ok(token.start >= 0 && token.end <= line.length && token.start < token.end, line);
      assert.equal(line.slice(token.start, token.end), token.raw, line);
      assert.ok(token.references.length > 0, line);
      for (const reference of token.references) {
        if (reference.kind === 'quran') {
          assert.ok(reference.surah >= 1 && reference.startAyah >= 1 && reference.endAyah >= reference.startAyah);
        } else {
          assert.ok(reference.collectionId.length > 0);
        }
      }
      previousEnd = token.end;
    }
    assert.deepEqual(scanSelectedReferences(line, collections), tokens);
  }
  const linkLine = '[2:2](https://example.com/2:2)';
  assert.deepEqual(
    scanSelectedReferences(linkLine, collections).map((token) => token.raw),
    ['2:2', '2:2'],
  );
});

test('property: selection scanner finds every generated known Quran and Hadith reference', () => {
  const rng = createRng(0x5ca12);
  const collections = HADITH_API_COLLECTIONS;
  const collectionIds = collections.map((collection) => collection.id);
  for (let index = 0; index < 500; index++) {
    const surah = rng.range(1, 114);
    const max = QURAN_SURAH_AYAH_COUNTS[surah - 1]!;
    const start = rng.range(1, max);
    const end = rng.range(start, max);
    const quranText = `${surah}:${start}${end > start ? `-${end}` : ''}`;
    const collectionId = rng.pick(collectionIds);
    const count = rng.chance(0.3) ? rng.range(2, 4) : 1;
    const hadithStart = rng.range(1, 5000);
    const hadithEnd = hadithStart + count - 1;
    const hadithText = `${collectionId}:${hadithStart}${count > 1 ? `-${hadithEnd}` : ''}`;
    const line = `prefix ${quranText} between ${hadithText} suffix`;
    const references = scanSelectedReferences(line, collections).flatMap((token) => token.references);
    const expected: Array<QuranReference | HadithReference> = [
      { kind: 'quran', surah, startAyah: start, endAyah: end },
      ...Array.from({ length: count }, (_, offset) => ({
        kind: 'hadith' as const,
        collectionId,
        hadithNumber: hadithStart + offset,
      })),
    ];
    assert.deepEqual(references, expected, line);
  }
  const line = 'Read 1:1, bkr:2 and [2:255]; then malik:3-4.';
  assert.deepEqual(scanSelectedReferences(line, collections).flatMap((token) => token.references), [
    { kind: 'quran', surah: 1, startAyah: 1, endAyah: 1 },
    { kind: 'hadith', collectionId: 'bukhari', hadithNumber: 2 },
    { kind: 'quran', surah: 2, startAyah: 255, endAyah: 255 },
    { kind: 'hadith', collectionId: 'malik', hadithNumber: 3 },
    { kind: 'hadith', collectionId: 'malik', hadithNumber: 4 },
  ]);
});

test('property: selection scanner treats Arabic-Indic and Persian digits identically to ASCII', () => {
  const rng = createRng(0x5ca13);
  const collections = HADITH_API_COLLECTIONS;
  for (let index = 0; index < 300; index++) {
    const surah = rng.range(1, 114);
    const max = QURAN_SURAH_AYAH_COUNTS[surah - 1]!;
    const start = rng.range(1, max);
    const end = rng.range(start, max);
    const number = rng.range(1, 999);
    const indexNumber = rng.range(1, 9);
    const line = `Read ${surah}:${start}${end > start ? `-${end}` : ''} and bkr:${number} and H0${indexNumber}:${number} plus البقرة:${rng.range(1, 255)}`;
    const expected = scanSelectedReferences(line, collections).map((token) => ({
      start: token.start,
      end: token.end,
      references: token.references,
    }));
    for (const symbols of [ARABIC_INDIC, EXTENDED_ARABIC_INDIC]) {
      const converted = toArabicDigits(line, symbols);
      assert.equal(converted.length, line.length);
      const actual = scanSelectedReferences(converted, collections).map((token) => ({
        start: token.start,
        end: token.end,
        references: token.references,
      }));
      assert.deepEqual(actual, expected, converted);
    }
  }
});

test('property: planSelectionInsertion preserves repeated lines, dedupes same-line references, and matches expected edits', () => {
  const rng = createRng(0x91a4);
  const collections = HADITH_API_COLLECTIONS;
  const pieces = ['1:1', '2:2', '2:2-4', 'bkr:2', 'bkr:1-3', 'muslim:5', 'nisa:4-5'];
  const wrappers = ['', ' ', '  ', '[', ']', '(', ')', '-', '—', '،', 'متن ', 'text ', 'see '];
  for (let index = 0; index < 250; index++) {
    const rawLines = Array.from({ length: rng.range(1, 7) }, () => {
      if (rng.chance(0.3)) return '';
      let line = rng.pick(wrappers);
      for (let part = 0; part < rng.range(1, 4); part++) {
        line += rng.pick(pieces);
        line += rng.pick(['', ' ', ', ', ' / ']);
      }
      return line + rng.pick(wrappers);
    });
    const lines: SelectionLineTarget[] = rawLines.map((fullLine, lineIndex) => ({
      lineIndex,
      fullLine,
      selectedText: fullLine,
      selectionStartCh: 0,
    }));
    const tokensByLine = lines.map((line) => scanSelectedReferences(line.selectedText, collections));
    const identities = new Set<string>();
    for (const tokens of tokensByLine) {
      for (const token of tokens) for (const reference of token.references) identities.add(selectedReferenceIdentity(reference));
    }
    const blocks = new Map<string, string>();
    for (const identity of identities) {
      blocks.set(identity, rng.chance(0.15) ? '' : `[${identity}]`);
    }
    const edits = planSelectionInsertion(lines, tokensByLine, blocks);
    const expected: SelectionEdit[] = [];
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
      const line = lines[lineIndex]!;
      const tokens = tokensByLine[lineIndex] ?? [];
      if (!tokens.length) continue;
      const seen = new Set<string>();
      const markdown: string[] = [];
      for (const token of tokens) {
        for (const reference of token.references) {
          const identity = selectedReferenceIdentity(reference);
          if (seen.has(identity)) continue;
          seen.add(identity);
          const block = blocks.get(identity);
          if (block) markdown.push(block);
        }
      }
      if (!markdown.length) continue;
      const sorted = [...tokens].sort((a, b) => a.start - b.start);
      let cursor = 0;
      let remainder = '';
      for (const token of sorted) {
        const start = line.selectionStartCh + token.start;
        const end = line.selectionStartCh + token.end;
        if (start > cursor) remainder += line.fullLine.slice(cursor, start);
        cursor = Math.max(cursor, end);
      }
      remainder += line.fullLine.slice(cursor);
      const action = /[\p{L}\p{N}]/u.test(remainder) ? 'insert-below' : 'replace';
      expected.push({ lineIndex, action, markdown: markdown.join('\n\n') });
    }
    assert.deepEqual(edits, expected);
  }
  const repeated = ['2:2', '2:2 2:2', '', '2:2'].map((fullLine, lineIndex) => ({
    lineIndex,
    fullLine,
    selectedText: fullLine,
    selectionStartCh: 0,
  }));
  const repeatedTokens = repeated.map((line) => scanSelectedReferences(line.selectedText, collections));
  const repeatedBlocks = new Map([
    [selectedReferenceIdentity({ kind: 'quran', surah: 2, startAyah: 2, endAyah: 2 }), '<2:2>'],
  ]);
  assert.deepEqual(planSelectionInsertion(repeated, repeatedTokens, repeatedBlocks), [
    { lineIndex: 0, action: 'replace', markdown: '<2:2>' },
    { lineIndex: 1, action: 'replace', markdown: '<2:2>' },
    { lineIndex: 3, action: 'replace', markdown: '<2:2>' },
  ]);
});

test('property: selectionLineInsertionAction accounts for text outside a selected reference range', () => {
  const rng = createRng(0x91a5);
  const collections = HADITH_API_COLLECTIONS;
  const selectedTexts = ['1:1', '1:1-7', '[1:1]', '(2:2-4)', '- [1:1-7] -', '2:2 h01:2'];
  const affixes = ['', ' ', '  ', '[', ']', '(', ')', '-', '—', '،', 'see ', 'text', '123'];
  for (let index = 0; index < 350; index++) {
    const prefix = rng.pick(affixes);
    const suffix = rng.pick(affixes);
    const selectedText = rng.pick(selectedTexts);
    const fullLine = `${prefix}${selectedText}${suffix}`;
    const tokens = scanSelectedReferences(selectedText, collections);
    const line: SelectionLineTarget = {
      lineIndex: 0,
      fullLine,
      selectedText,
      selectionStartCh: prefix.length,
    };
    let cursor = 0;
    let remainder = '';
    for (const token of tokens) {
      const start = line.selectionStartCh + token.start;
      const end = line.selectionStartCh + token.end;
      if (start > cursor) remainder += fullLine.slice(cursor, start);
      cursor = Math.max(cursor, end);
    }
    remainder += fullLine.slice(cursor);
    const expected = /[\p{L}\p{N}]/u.test(remainder) ? 'insert-below' : 'replace';
    assert.equal(selectionLineInsertionAction(line, tokens), expected, fullLine);
  }
});

test('property: applying selection edits preserves untouched lines and yields expected line count and content', () => {
  const rng = createRng(0x91a6);
  const collections = HADITH_API_COLLECTIONS;
  for (let index = 0; index < 150; index++) {
    const rawLines = Array.from({ length: rng.range(1, 8) }, (_, lineIndex) => {
      if (rng.chance(0.3)) return `keep-${lineIndex}`;
      const count = rng.range(1, 3);
      const references = Array.from({ length: count }, () => rng.pick(['1:1', '2:2', 'bkr:2', 'muslim:5']));
      const withText = rng.chance(0.5);
      return `${withText ? `line${lineIndex} ` : ''}${references.join(rng.pick([' ', '  ', ' and ']))}${withText ? ' text' : ''}`;
    });
    const lines: SelectionLineTarget[] = rawLines.map((fullLine, lineIndex) => ({
      lineIndex,
      fullLine,
      selectedText: fullLine,
      selectionStartCh: 0,
    }));
    const tokensByLine = lines.map((line) => scanSelectedReferences(line.selectedText, collections));
    const blocks = new Map<string, string>();
    for (const tokens of tokensByLine) {
      for (const token of tokens) {
        for (const reference of token.references) {
          const identity = selectedReferenceIdentity(reference);
          if (!blocks.has(identity)) blocks.set(identity, `<${identity}>`);
        }
      }
    }
    const edits = planSelectionInsertion(lines, tokensByLine, blocks);
    const editByLine = new Map(edits.map((edit) => [edit.lineIndex, edit]));
    const expected: string[] = [];
    for (let lineIndex = 0; lineIndex < rawLines.length; lineIndex++) {
      const edit = editByLine.get(lineIndex);
      if (!edit) {
        expected.push(rawLines[lineIndex]!);
      } else if (edit.action === 'replace') {
        expected.push(...edit.markdown.split('\n'));
      } else {
        expected.push(rawLines[lineIndex]!, ...edit.markdown.split('\n'));
      }
    }
    const actual = [...rawLines];
    for (const edit of [...edits].sort((a, b) => b.lineIndex - a.lineIndex)) {
      const parts = edit.markdown.split('\n');
      if (edit.action === 'replace') actual.splice(edit.lineIndex, 1, ...parts);
      else actual.splice(edit.lineIndex + 1, 0, ...parts);
    }
    assert.deepEqual(actual, expected);
    const expectedLength = rawLines.length + edits.reduce((delta, edit) => {
      const parts = edit.markdown.split('\n').length;
      return delta + (edit.action === 'replace' ? parts - 1 : parts);
    }, 0);
    assert.equal(actual.length, expectedLength);
    for (let lineIndex = 0; lineIndex < rawLines.length; lineIndex++) {
      if (tokensByLine[lineIndex]?.length) continue;
      assert.ok(actual.includes(rawLines[lineIndex]!), `untouched line ${lineIndex} must survive`);
    }
  }
});

// ---------------------------------------------------------------------------
// Quick Lens
// ---------------------------------------------------------------------------

test('property: Quick Lens spans stay in bounds, never overlap, and cover scanned references', () => {
  const rng = createRng(0x9115);
  const collections = HADITH_API_COLLECTIONS;
  const fragments = [
    'hello', '[1:1]', '(2:2-4)', 'bkr:2', 'بخاري:٣', '٢:٢٥٥', '[3:3] text', '"4:4"',
    '`5:5`', '—', '😀', '  ', 'nisa:4-5', '(bkr:2)',
  ];
  for (let index = 0; index < 450; index++) {
    const line = Array.from({ length: rng.range(1, 7) }, () => rng.pick(fragments)).join(
      rng.pick([' ', '  ', ' — ', '، ', '. ']),
    );
    const tokens = scanSelectedReferences(line, collections);
    const spans = quickLensSpansForLine(line, collections);
    assert.equal(spans.length, tokens.length, line);
    for (let spanIndex = 0; spanIndex < spans.length; spanIndex++) {
      const span = spans[spanIndex]!;
      const token = tokens[spanIndex]!;
      assert.equal(span.token.start, token.start, line);
      assert.equal(span.token.end, token.end, line);
      assert.ok(span.start <= token.start && span.end >= token.end, line);
      assert.ok(span.start >= 0 && span.end <= line.length && span.start < span.end, line);
      if (spanIndex > 0) assert.ok(spans[spanIndex - 1]!.end <= span.start, line);
      for (const offset of [span.start, Math.floor((span.start + span.end) / 2), span.end - 1]) {
        assert.equal(quickLensSpanAt(spans, offset, line.length), span, line);
      }
    }
    assert.deepEqual(spans.map((span) => span.token), tokens);
    if (spans.length && spans[spans.length - 1]!.end === line.length) {
      assert.equal(quickLensSpanAt(spans, line.length, line.length), spans[spans.length - 1]);
    }
  }
});

test('property: Quick Lens excludes Markdown links while keeping spans outside them', () => {
  const rng = createRng(0x9116);
  const collections = HADITH_API_COLLECTIONS;
  const linkForms: Array<(reference: string) => string> = [
    (reference) => `[${reference}](https://example.com/${reference})`,
    (reference) => `![${reference}](image-${reference}.png)`,
    (reference) => `[${reference}][ref]`,
    (reference) => `[label][${reference}]`,
  ];
  for (let index = 0; index < 250; index++) {
    const inside = rng.pick(['1:1', '2:255', 'bkr:2', '2:2-4']);
    const outside = rng.pick(['3:3', 'malik:5', 'nisa:4-5']);
    const link = rng.pick(linkForms)(inside);
    const line = `before ${link} after ${outside} end`;
    const linkStart = line.indexOf(link);
    const linkEnd = linkStart + link.length;
    const tokens = scanSelectedReferences(line, collections);
    const expected = tokens.filter((token) => token.end <= linkStart || token.start >= linkEnd);
    const spans = quickLensSpansForLine(line, collections);
    assert.ok(spans.every((span) => span.token.end <= linkStart || span.token.start >= linkEnd), line);
    assert.deepEqual(spans.map((span) => span.token.start), expected.map((token) => token.start), line);
    assert.equal(spans.length, expected.length, line);
  }
  const line = 'see [2:2](https://x/2:2) or 3:3';
  const spans = quickLensSpansForLine(line, collections);
  assert.equal(spans.length, 1);
  assert.equal(spans[0]!.token.raw, '3:3');
  const trailing = 'a 1:1';
  const trailingSpans = quickLensSpansForLine(trailing, collections);
  assert.equal(trailingSpans.length, 1);
  assert.equal(quickLensSpanAt(trailingSpans, trailing.length, trailing.length), trailingSpans[0]);
  assert.equal(quickLensSpanAt(trailingSpans, 0, trailing.length), null);
});

test('property: Quick Lens segment spans preserve coverage over arbitrary segment splits', () => {
  const rng = createRng(0x9117);
  const collections = HADITH_API_COLLECTIONS;
  const fragments = [
    'hello ', '[1:1]', '(2:2-4)', 'bkr:2', 'نisa:4-5', 'بخاري:٣', '٢:٢٥٥',
    '[2:2](https://x/2:2)', 'text', ' — ', '، ', '😀', '`3:3`', '"4:4"',
  ];
  for (let index = 0; index < 300; index++) {
    let line = Array.from({ length: rng.range(1, 6) }, () => rng.pick(fragments)).join(rng.pick([' ', '  ', '']));
    if (!line) line = '1:1';
    const spans = quickLensSpansForLine(line, collections);
    const segments: string[] = [];
    for (let position = 0; position < line.length;) {
      const size = rng.range(1, 4);
      segments.push(line.slice(position, position + size));
      position += size;
    }
    if (rng.chance(0.5)) segments.unshift('');
    if (rng.chance(0.5)) segments.push('');
    const pieces = quickLensSegmentSpans(segments, collections);
    const offsets: number[] = [];
    let combined = 0;
    for (const segment of segments) {
      offsets.push(combined);
      combined += segment.length;
    }
    const expected = Array.from({ length: line.length }, () => false);
    for (const span of spans) for (let cursor = span.start; cursor < span.end; cursor++) expected[cursor] = true;
    const actual = Array.from({ length: line.length }, () => false);
    for (const piece of pieces) {
      const segment = segments[piece.segmentIndex] ?? '';
      assert.ok(piece.segmentIndex >= 0 && piece.segmentIndex < segments.length);
      assert.ok(piece.start >= 0 && piece.end <= segment.length && piece.start < piece.end);
      const globalStart = offsets[piece.segmentIndex]! + piece.start;
      const globalEnd = offsets[piece.segmentIndex]! + piece.end;
      const matched = spans.some(
        (span) =>
          span.token.start === piece.token.start &&
          span.token.end === piece.token.end &&
          globalStart >= span.start &&
          globalEnd <= span.end,
      );
      assert.ok(matched, `piece outside its span for ${JSON.stringify(line)}`);
      for (let cursor = globalStart; cursor < globalEnd; cursor++) actual[cursor] = true;
    }
    assert.deepEqual(actual, expected, line);
    for (let pieceIndex = 1; pieceIndex < pieces.length; pieceIndex++) {
      const previous = pieces[pieceIndex - 1]!;
      const current = pieces[pieceIndex]!;
      assert.ok(
        previous.segmentIndex < current.segmentIndex ||
          (previous.segmentIndex === current.segmentIndex && previous.end <= current.start),
        line,
      );
    }
  }
});

// ---------------------------------------------------------------------------
// Cache bounds and concurrency
// ---------------------------------------------------------------------------

test('property: MemoryCacheStore matches an LRU reference model with bounded entries', async () => {
  for (let trial = 0; trial < 35; trial++) {
    const rng = createRng(0xca001 + trial);
    const maxEntries = rng.range(1, 6);
    const cache = new MemoryCacheStore(maxEntries);
    const model = new Map<string, CacheEntry<number>>();
    for (let step = 0; step < 110; step++) {
      const key = `k${rng.int(9)}`;
      const operation = rng.int(4);
      if (operation === 0) {
        const entry: CacheEntry<number> = { version: 1, key, storedAt: step, value: rng.range(0, 999) };
        await cache.set(entry);
        model.delete(key);
        model.set(key, entry);
        while (model.size > maxEntries) {
          const oldest = model.keys().next().value;
          assert.notEqual(oldest, undefined);
          model.delete(oldest!);
        }
      } else if (operation === 1) {
        const actual = await cache.get<number>(key);
        const expected = model.get(key) ?? null;
        assert.deepEqual(actual, expected);
        if (expected) {
          model.delete(key);
          model.set(key, expected);
        }
      } else if (operation === 2) {
        await cache.delete(key);
        model.delete(key);
      } else if (rng.chance(0.15)) {
        await cache.clear();
        model.clear();
      }
      assert.equal(cache.size, model.size);
      assert.ok(cache.size <= maxEntries);
    }
    await cache.clear();
    assert.equal(cache.size, 0);
    assert.equal(await cache.get('k0'), null);
  }
});

test('property: ProviderFairCacheStore enforces global and per-provider bounds in access order', async () => {
  const providers = ['alpha', 'weird & provider', '', '中文'];
  for (let trial = 0; trial < 35; trial++) {
    const rng = createRng(0xca101 + trial);
    const maxEntries = rng.range(1, 7);
    const maxPerProvider = rng.range(1, 4);
    const cache = new ProviderFairCacheStore({ maxEntries, maxPerProvider });
    type Entry = CacheEntry<number>;
    const values = new Map<string, Entry>();
    const byProvider = new Map<string, Set<string>>();
    const providersByKey = new Map<string, string>();
    const providerOf = (key: string): string => {
      const match = /(?:^|&)provider=([^&]*)/u.exec(key);
      if (!match?.[1]) return '';
      try {
        return decodeURIComponent(match[1]);
      } catch {
        return match[1];
      }
    };
    const forget = (key: string): void => {
      values.delete(key);
      const provider = providersByKey.get(key) ?? providerOf(key);
      providersByKey.delete(key);
      const entries = byProvider.get(provider);
      if (!entries) return;
      entries.delete(key);
      if (!entries.size) byProvider.delete(provider);
    };
    const getModel = (key: string): Entry | null => {
      const entry = values.get(key);
      if (!entry) return null;
      values.delete(key);
      values.set(key, entry);
      const provider = providersByKey.get(key) ?? providerOf(key);
      let entries = byProvider.get(provider);
      if (!entries) {
        entries = new Set();
        byProvider.set(provider, entries);
      }
      entries.delete(key);
      entries.add(key);
      return entry;
    };
    const setModel = (entry: Entry): void => {
      forget(entry.key);
      values.set(entry.key, entry);
      const provider = providerOf(entry.key);
      providersByKey.set(entry.key, provider);
      let entries = byProvider.get(provider);
      if (!entries) {
        entries = new Set();
        byProvider.set(provider, entries);
      }
      entries.add(entry.key);
      while (entries.size > maxPerProvider) {
        const oldest = entries.values().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
        values.delete(oldest);
        providersByKey.delete(oldest);
      }
      while (values.size > maxEntries) {
        const oldest = values.keys().next().value;
        if (oldest === undefined) break;
        for (const [key, providerForEntry] of providersByKey) {
          if (key === oldest) {
            const providerSet = byProvider.get(providerForEntry);
            providerSet?.delete(oldest);
            if (providerSet && !providerSet.size) byProvider.delete(providerForEntry);
            break;
          }
        }
        values.delete(oldest);
        providersByKey.delete(oldest);
      }
    };
    for (let step = 0; step < 110; step++) {
      const provider = rng.pick(providers);
      const key = makeCacheKey({ provider, n: rng.int(4), extra: rng.chance(0.3) ? 'x' : undefined });
      const operation = rng.int(6);
      if (operation <= 2) {
        const entry: Entry = { version: 1, key, storedAt: step, value: rng.range(0, 999) };
        await cache.set(entry);
        setModel(entry);
      } else if (operation === 3) {
        const actual = await cache.get<number>(key);
        const expected = getModel(key);
        assert.deepEqual(actual, expected);
      } else if (operation === 4) {
        await cache.delete(key);
        forget(key);
      } else if (rng.chance(0.12)) {
        await cache.clear();
        values.clear();
        byProvider.clear();
        providersByKey.clear();
      }
      assert.equal(cache.size, values.size);
      assert.ok(cache.size <= maxEntries);
      for (const entries of byProvider.values()) assert.ok(entries.size <= maxPerProvider);
      for (const [entryKey, providerSet] of byProvider) {
        for (const member of providerSet) {
          assert.equal(providersByKey.get(member) ?? providerOf(member), entryKey);
        }
      }
    }
  }
  const cache = new ProviderFairCacheStore({ maxEntries: 10, maxPerProvider: 5 });
  const keyA = makeCacheKey({ provider: 'a', collection: 'bukhari', hadith: 1 });
  const keyB = makeCacheKey({ provider: 'b', collection: 'bukhari', hadith: 1 });
  const entryA: CacheEntry<string> = { version: 1, key: keyA, storedAt: 1, value: 'A' };
  const entryB: CacheEntry<string> = { version: 1, key: keyB, storedAt: 2, value: 'B' };
  await cache.set(entryA);
  await cache.set(entryB);
  assert.equal((await cache.get<string>(keyA))?.value, 'A');
  assert.equal((await cache.get<string>(keyB))?.value, 'B');
  await cache.delete(keyA);
  assert.equal(await cache.get<string>(keyA), null);
  assert.equal((await cache.get<string>(keyB))?.value, 'B');
  await cache.clear();
  assert.equal(cache.size, 0);
  assert.equal(await cache.get<string>(keyB), null);
});

test('property: OfflineDatabaseMemoryCache matches byte, part, manifest, LRU, and idle-invalidation budgets', () => {
  interface PartEntryModel {
    revision: string;
    value: unknown;
    bytes: number;
    lastUsed: number;
  }
  for (let trial = 0; trial < 30; trial++) {
    const rng = createRng(0x0ffc00 + trial);
    const maxBytes = rng.pick([0, 20, 100, 300]);
    const maxParts = rng.range(1, 5);
    const maxManifests = rng.range(1, 3);
    const heapFactor = rng.pick([1, 2, 3]);
    let now = 0;
    const cache = new OfflineDatabaseMemoryCache({ maxBytes, maxParts, maxManifests, heapFactor, now: () => now });
    const manifests = new Map<string, { manifest: unknown; revision: string }>();
    const parts = new Map<string, PartEntryModel>();
    let bytes = 0;
    const partKey = (databaseId: string, partId: string): string => `${databaseId}\u0000${partId}`;
    for (let step = 0; step < 120; step++) {
      now += rng.pick([0, 1, 5, 20, 100]);
      const databaseId = rng.pick(['a', 'b', 'c']);
      const partId = rng.pick(['x', 'y', 'z']);
      const revision = rng.pick(['r1', 'r2']);
      const rawBytes = rng.pick([0, 1, 5, 20, 80, 150, 500, Number.NaN]);
      const value = { step, databaseId, partId };
      const operation = rng.int(11);
      if (operation <= 2) {
        cache.setPart(databaseId, partId, revision, value, rawBytes);
        const cost = Number.isFinite(rawBytes) ? Math.max(0, Math.floor(rawBytes * heapFactor)) : 0;
        if (cost <= maxBytes) {
          const key = partKey(databaseId, partId);
          const existing = parts.get(key);
          if (existing) {
            parts.delete(key);
            bytes -= existing.bytes;
          }
          parts.set(key, { revision, value, bytes: cost, lastUsed: now });
          bytes += cost;
          while ((bytes > maxBytes || parts.size > maxParts) && parts.size > 1) {
            const oldest = parts.keys().next().value;
            if (oldest === undefined) break;
            const removed = parts.get(oldest)!;
            parts.delete(oldest);
            bytes -= removed.bytes;
          }
        }
      } else if (operation === 3) {
        const idle = rng.chance(0.5)
          ? undefined
          : { now, ttlMs: rng.pick([0, 50, 200]), minEstimatedBytes: rng.pick([0, 10, 100]) };
        const actual = cache.getPart(databaseId, partId, revision, idle);
        const key = partKey(databaseId, partId);
        const entry = parts.get(key);
        let expected: unknown;
        if (entry) {
          if (entry.revision !== revision) {
            parts.delete(key);
            bytes -= entry.bytes;
          } else {
            const readNow = idle?.now ?? now;
            if (
              idle &&
              idle.ttlMs > 0 &&
              readNow - entry.lastUsed > idle.ttlMs &&
              entry.bytes >= idle.minEstimatedBytes
            ) {
              parts.delete(key);
              bytes -= entry.bytes;
            } else {
              entry.lastUsed = readNow;
              parts.delete(key);
              parts.set(key, entry);
              expected = entry.value;
            }
          }
        }
        assert.equal(actual, expected);
      } else if (operation === 4) {
        cache.setManifest(databaseId, value, revision);
        manifests.delete(databaseId);
        manifests.set(databaseId, { manifest: value, revision });
        while (manifests.size > maxManifests) {
          const oldest = manifests.keys().next().value;
          if (oldest === undefined) break;
          manifests.delete(oldest);
        }
      } else if (operation === 5) {
        const actual = cache.getManifest(databaseId);
        const expected = manifests.get(databaseId);
        assert.deepEqual(actual, expected);
        if (expected) {
          manifests.delete(databaseId);
          manifests.set(databaseId, expected);
        }
      } else if (operation === 6) {
        cache.invalidatePart(databaseId, partId);
        const key = partKey(databaseId, partId);
        const entry = parts.get(key);
        if (entry) {
          parts.delete(key);
          bytes -= entry.bytes;
        }
      } else if (operation === 7) {
        const target = rng.chance(0.5) ? databaseId : undefined;
        cache.invalidate(target);
        if (target === undefined) {
          manifests.clear();
          parts.clear();
          bytes = 0;
        } else {
          manifests.delete(target);
          const prefix = `${target}\u0000`;
          for (const [key, entry] of [...parts]) {
            if (!key.startsWith(prefix)) continue;
            parts.delete(key);
            bytes -= entry.bytes;
          }
        }
      } else if (operation === 8) {
        const ttlMs = rng.pick([0, 50, 200]);
        const minEstimatedBytes = rng.pick([0, 10, 100]);
        const actual = cache.sweepIdle(now, ttlMs, minEstimatedBytes);
        let expected = 0;
        if (ttlMs > 0) {
          for (const [key, entry] of [...parts]) {
            if (now - entry.lastUsed <= ttlMs || entry.bytes < minEstimatedBytes) continue;
            parts.delete(key);
            bytes -= entry.bytes;
            expected++;
          }
        }
        assert.equal(actual, expected);
      } else if (operation === 9) {
        cache.invalidate();
        manifests.clear();
        parts.clear();
        bytes = 0;
      } else {
        cache.clear();
        manifests.clear();
        parts.clear();
        bytes = 0;
      }
      assert.equal(cache.bytes, bytes);
      assert.equal(cache.partCount, parts.size);
      assert.equal(cache.manifestCount, manifests.size);
      assert.ok(cache.bytes >= 0 && cache.bytes <= maxBytes);
      assert.ok(cache.partCount <= maxParts);
      assert.ok(cache.manifestCount <= maxManifests);
    }
  }
});

test('property: SingleFlight deduplicates concurrent work by key, clears entries, and supports retries', async () => {
  for (let trial = 0; trial < 20; trial++) {
    const rng = createRng(0xf119 + trial);
    const flight = new SingleFlight<number>();
    const keys = Array.from({ length: rng.range(1, 6) }, (_, index) => `key-${index}`);
    const calls = Array.from({ length: rng.range(5, 18) }, () => rng.pick(keys));
    const executions = new Map<string, number>();
    const promises = calls.map((key) =>
      flight.run(key, async () => {
        executions.set(key, (executions.get(key) ?? 0) + 1);
        await Promise.resolve();
        return key.length;
      }),
    );
    assert.equal(flight.size, new Set(calls).size);
    const results = await Promise.all(promises);
    assert.deepEqual(results, calls.map((key) => key.length));
    assert.equal(executions.size, new Set(calls).size);
    for (const [key, count] of executions) assert.equal(count, 1, key);
    assert.equal(flight.size, 0);
    for (let index = 0; index < calls.length; index++) {
      assert.equal(await flight.run(calls[index]!, async () => calls[index]!.length + 100), calls[index]!.length + 100);
    }
    assert.equal(flight.size, 0);
  }
  const gateFlight = new SingleFlight<number>();
  let release!: () => void;
  const gate = new Promise<void>((resolveGate) => {
    release = resolveGate;
  });
  const first = gateFlight.run('same', async () => {
    await gate;
    return 42;
  });
  const second = gateFlight.run('same', async () => 7);
  assert.equal(first, second);
  assert.equal(gateFlight.size, 1);
  release();
  assert.equal(await first, 42);
  assert.equal(gateFlight.size, 0);

  const retryFlight = new SingleFlight<number>();
  let attempts = 0;
  const failing = retryFlight.run('retry', async () => {
    attempts++;
    await Promise.resolve();
    throw new Error('first failure');
  });
  const sameFailing = retryFlight.run('retry', async () => {
    attempts++;
    return 99;
  });
  assert.equal(failing, sameFailing);
  await assert.rejects(failing, /first failure/u);
  assert.equal(retryFlight.size, 0);
  assert.equal(
    await retryFlight.run('retry', async () => {
      attempts++;
      return 7;
    }),
    7,
  );
  assert.equal(attempts, 2);
  assert.equal(retryFlight.size, 0);
});

// ---------------------------------------------------------------------------
// Normalization and entity decoding
// ---------------------------------------------------------------------------

test('property: decodeHtmlEntities performs exactly one decoding pass and never double-decodes', () => {
  const rng = createRng(0xdec0de);
  const pieces = [
    'a', '&', '<', '>', '"', "'", ' ', '\u00a0', '&#39;', '&#x27;', '&amp;', '&lt;', '&gt;', '&quot;',
    '&nbsp;', '&apos;', '&amp;lt;', '&#x1F600;', '&#128512;', '&#xD800;', '&#9999999999;', '&unknown;',
    '😀', 'عربي', '\n',
  ];
  for (let index = 0; index < 900; index++) {
    let raw = '';
    for (let part = 0; part < rng.range(0, 10); part++) raw += rng.pick(pieces);
    const escaped = escapeHtmlText(raw);
    assert.equal(decodeHtmlEntities(escaped), raw, `single-pass escape round-trip for ${JSON.stringify(raw)}`);
    const decoded = decodeHtmlEntities(raw);
    assert.equal(typeof decoded, 'string');
  }
  assert.equal(decodeHtmlEntities('&amp;lt;b&amp;gt;'), '&lt;b&gt;');
  assert.equal(decodeHtmlEntities('&#9999999999; &#x110000; &#xD800;'), '&#9999999999; &#x110000; &#xD800;');
});

test('property: normalizeArabicDigits maps both digit sets, preserves structure, and is idempotent', () => {
  const rng = createRng(0xd1617);
  const digitPieces = [...ARABIC_INDIC, ...EXTENDED_ARABIC_INDIC, ...'0123456789'];
  const otherPieces = ['a', 'Z', ' ', '-', '\u064e', 'ع', '😀', '\u200f', '.', ':'];
  for (let index = 0; index < 700; index++) {
    let raw = '';
    for (let part = 0; part < rng.range(0, 20); part++) {
      raw += rng.chance(0.6) ? rng.pick(digitPieces) : rng.pick(otherPieces);
    }
    const normalized = normalizeArabicDigits(raw);
    assert.equal(normalized.length, raw.length);
    assert.equal(normalizeArabicDigits(normalized), normalized);
    for (let position = 0; position < raw.length; position++) {
      const code = raw.charCodeAt(position);
      if ((code >= 0x0660 && code <= 0x0669) || (code >= 0x06f0 && code <= 0x06f9)) {
        const base = code >= 0x0660 && code <= 0x0669 ? 0x0660 : 0x06f0;
        assert.equal(normalized[position], String(code - base));
        assert.ok(normalized.charCodeAt(position) >= 48 && normalized.charCodeAt(position) <= 57);
      } else {
        assert.equal(normalized[position], raw[position]);
      }
    }
  }
  const rng2 = createRng(0xd1618);
  for (let index = 0; index < 250; index++) {
    let ascii = '';
    for (let part = 0; part < rng2.range(1, 10); part++) ascii += String(rng2.range(0, 9));
    const arabic = toArabicDigits(ascii, ARABIC_INDIC);
    const persian = toArabicDigits(ascii, EXTENDED_ARABIC_INDIC);
    assert.equal(normalizeArabicDigits(arabic), ascii);
    assert.equal(normalizeArabicDigits(persian), ascii);
    assert.equal(normalizeArabicDigits(arabic), normalizeArabicDigits(persian));
  }
});

test('property: normalizeArabicText is idempotent and removes Arabic marks, tatweel, and Arabic digits', () => {
  const rng = createRng(0xa4ab1c);
  const pieces = [
    'ا', 'أ', 'إ', 'آ', 'ٱ', 'ى', 'ي', 'ة', 'ه', 'ؤ', 'و', 'ئ', 'ـ', 'ب', 'ت', 'ث', 'ج', 'ح', 'خ',
    'د', 'ذ', 'ر', 'ز', 'س', 'ش', 'ص', 'ض', 'ط', 'ظ', 'ع', 'غ', 'ف', 'ق', 'ك', 'ل', 'م', 'ن',
    ...ARABIC_INDIC, ...EXTENDED_ARABIC_INDIC, '3', 'a', 'A', ' ', '-', '\u064e', '\u0651', '\u0670',
    '\u06d6', '\u08d4', '😀',
  ];
  for (let index = 0; index < 750; index++) {
    let raw = '';
    for (let part = 0; part < rng.range(0, 20); part++) raw += rng.pick(pieces);
    const once = normalizeArabicText(raw);
    assert.equal(normalizeArabicText(once), once, JSON.stringify(raw));
    assert.doesNotMatch(once, /\p{M}/u, JSON.stringify(raw));
    assert.equal(once.includes('ـ'), false);
    assert.doesNotMatch(once, /[٠-٩۰-۹]/u);
    assert.equal(normalizeArabicDigits(once), once);
  }
});

test('property: normalizeAliasKey is stable, lowercase, symbol-free, and article-insensitive for bundled aliases', () => {
  const rng = createRng(0xa11a5);
  const config = getDefaultReferenceMatcherConfig();
  const forms: string[] = [];
  for (const entry of config.surahs) {
    for (const value of [entry.name, entry.arabic, ...entry.aliases]) if (value) forms.push(value);
  }
  for (const entry of config.hadith) {
    for (const value of [entry.id, entry.name, ...entry.aliases]) if (value) forms.push(value);
  }
  for (let index = 0; index < 300; index++) {
    const alias = rng.pick(forms);
    const key = normalizeAliasKey(alias);
    assert.match(key, /^[\p{L}\p{N}]*$/u, `${alias} -> ${key}`);
    assert.equal(key, key.toLocaleLowerCase('en-US'), alias);
    assert.equal(normalizeAliasKey(key), key, `${alias} -> ${key}`);
    assert.equal(normalizeAliasKey(alias.toLocaleUpperCase('en-US')), key, alias);
    assert.equal(normalizeAliasKey(`(${alias})`), key, alias);
    if (alias.startsWith('ال')) assert.equal(normalizeAliasKey(alias.slice(2)), key, alias);
    if (/^al-/iu.test(alias)) assert.equal(normalizeAliasKey(alias.replace(/^al-/iu, '')), key, alias);
  }
});

test('property: normalizeBlessing and normalizeArabicBlessing are idempotent over seeded salutation text', () => {
  const rng = createRng(0xb1e55);
  const pieces = [
    'Muhammad ', 'SAW', 'S.A.W.', 'PBUH', 'P.B.U.H.', 'peace be upon him', '(peace be upon him)',
    'may peace and blessings be upon him', 'صلى الله عليه وسلم', 'صَلَّى اللَّهُ عَلَيْهِ وَسَلَّمَ',
    'ﷺ', '(ﷺ)', 'قال رسول الله ', 'text ', '.', ', ', '(', ')', '[', ']', '"', "'", 'peace ', 'bless ', 'صل',
  ];
  for (let index = 0; index < 300; index++) {
    let raw = '';
    for (let part = 0; part < rng.range(0, 5); part++) raw += rng.pick(pieces);
    const english = normalizeBlessing(raw);
    assert.equal(normalizeBlessing(english), english, JSON.stringify(raw));
    const arabic = normalizeArabicBlessing(raw);
    assert.equal(normalizeArabicBlessing(arabic), arabic, JSON.stringify(raw));
  }
});

test('property: normalizeAliasKey is idempotent for seeded multi-word aliases', () => {
    const rng = createRng(0xa11a6);
    assert.equal(
      normalizeAliasKey(normalizeAliasKey('Ali Imran')),
      normalizeAliasKey('Ali Imran'),
      'minimal counterexample: normalizeAliasKey("Ali Imran") -> "aliimran" -> "iimran"',
    );
    const prefixes = ['Ali', 'Alif', 'alaq', "Al-A’la"];
    const suffixes = ['Imran', 'Lam Mim', 'Baqarah', 'Al-Fatihah'];
    for (let index = 0; index < 30; index++) {
      const phrase = `${rng.pick(prefixes)}${rng.chance(0.5) ? ' ' : '-'}${rng.pick(suffixes)}`;
      const once = normalizeAliasKey(phrase);
      assert.equal(normalizeAliasKey(once), once, `${JSON.stringify(phrase)} -> ${JSON.stringify(once)} -> ${JSON.stringify(normalizeAliasKey(once))}`);
    }
});

// ---------------------------------------------------------------------------
// Settings migration
// ---------------------------------------------------------------------------

test('property: migrateSettings is idempotent over seeded legacy settings variants', () => {
  const weirdValues: unknown[] = [
    null, true, false, 0, 1, -1, 0.5, Number.NaN, ' ', '', 'hello', 'tanzil', 'hadith-api', 'hadith-json',
    'hadith-datasets', 'kafela', 'tafsir-quranpedia', 'quran-unlocked', 'merged-mushaf', 'old', [], {},
    [1, 2], { a: 1 },
  ];
  for (let iteration = 0; iteration < 80; iteration++) {
    const rng = createRng(0x5e771 + iteration);
    const raw: Record<string, unknown> = {};
    if (rng.chance(0.9)) {
      raw.schemaVersion = rng.pick([undefined, 0, 1, 2, 7, 8, 10, 11, 12, 13, 15, 18, 19, 20, 25, -1, 99, '20']);
    }
    if (rng.chance(0.5)) raw.hadithProvider = rng.pick(['hadith-api', 'hadith-json', 'hadith-datasets', 'kafela', 'sahih-al-bukhari', 'tanzil', '']);
    if (rng.chance(0.4)) raw.quranProvider = rng.pick(['tanzil', 'quran-unlocked', 'quran-api', '', '  ']);
    if (rng.chance(0.3)) raw.tafsirProvider = rng.pick(['tafsir-quranpedia', 'tafsir-spa5k', '']);
    if (rng.chance(0.4)) raw.hadithLanguage = rng.pick(['en', 'ar', 'bn', '  ', '']);
    if (rng.chance(0.4)) raw.hadithTranslation = rng.pick(['eng', 'ara', 'ben', '', 'x']);
    if (rng.chance(0.4)) raw.quranWebsite = rng.pick(['custom', 'quran-unlocked', 'bogus', null]);
    if (rng.chance(0.4)) raw.customQuranUrl = rng.pick(['https://x/$surah', '', '  ', null]);
    if (rng.chance(0.4)) raw.hadithLinkDestination = rng.pick(['provider', 'sunnah', 'hadithhub', 'bogus']);
    if (rng.chance(0.5)) {
      raw.replacementRules = rng.pick([
        undefined,
        null,
        'bad',
        {},
        [],
        Array.from({ length: rng.range(0, 4) }, () =>
          rng.pick([
            { id: 'lord-to-rabb', from: 'Lord', to: 'Rabb', enabled: rng.chance(0.5), title: 't', description: 'd' },
            { id: 'verses-to-ayat', from: 'Verses', to: rng.pick(['Ayah', 'Ayaat', 'Ayat']), enabled: true, title: 'v', description: '' },
            { id: 'custom-1', from: rng.pick(['foo', '', '  ', 'bar']), to: rng.pick(['baz', '', 'x']), enabled: true, title: 'c', description: '', caseSensitive: rng.chance(0.5) },
            { id: 'ayat-to-ayah', from: 'Ayat', to: 'Ayah', enabled: true, title: 'a', description: '' },
          ]),
        ),
      ]);
    }
    if (rng.chance(0.3)) raw.rabbConversion = rng.chance(0.5);
    if (rng.chance(0.4)) {
      const formatting: Record<string, unknown> = {};
      for (const key of ['entirePrefix', 'linePrefix', 'arabicOpen', 'callout', 'customCalloutType', 'footnoteCallout', 'tafsirCallout', 'codeSyntaxMode']) {
        if (rng.chance(0.5)) formatting[key] = rng.pick(weirdValues);
      }
      if (rng.chance(0.5)) formatting.arabicAyahNumbers = rng.chance(0.5);
      if (rng.chance(0.3)) formatting.traditionalHadithTerms = rng.chance(0.5);
      raw.formatting = rng.pick([undefined, null, 'x', {}, [], formatting]);
    }
    for (const optionKey of ['lastQuranOptions', 'lastHadithOptions']) {
      if (!rng.chance(0.5)) continue;
      const options: Record<string, unknown> = {};
      for (const key of ['arabic', 'english', 'grading', 'link', 'quranRangeBase', 'quranLineByLineAlternate', 'quranLineByLineNumbering', 'quranMergeMushafLike', 'quranMergeNumbering', 'quranTableNumbering', 'quranFootnotes', 'tafsir', 'hadithSeparateIsnad', 'debugText']) {
        if (rng.chance(0.35)) options[key] = rng.pick(weirdValues);
      }
      if (rng.chance(0.4)) options.quranRangeMode = rng.pick(['line-by-line', 'merged', 'merged-mushaf', 'alternate-numbered', 'table-aligned-numbered-alt', 'bogus', null]);
      if (rng.chance(0.3)) options.quranMergeAyahs = rng.chance(0.5);
      if (rng.chance(0.2)) options.hadithMarkSanad = rng.chance(0.5);
      raw[optionKey] = rng.pick([undefined, null, 'x', {}, [], options]);
    }
    if (rng.chance(0.3)) {
      raw.quickLensStyle = rng.pick([
        undefined,
        null,
        'x',
        {},
        [],
        {
          ...(rng.chance(0.5) ? { bold: rng.pick([true, false, 'yes']) } : {}),
          ...(rng.chance(0.5) ? { recognizedTextColor: rng.pick(['#112233', '#abc', '', '  bad  ', '#ABCDEF', null]) } : {}),
          ...(rng.chance(0.3) ? { textColor: '#123456', textColorEnabled: rng.chance(0.5) } : {}),
        },
      ]);
    }
    if (rng.chance(0.3)) raw.quickLensModifier = rng.pick(['ctrl', 'alt', 'alt+ctrl', 'ctrl+alt', 'toggled-command', 'bogus', null]);
    if (rng.chance(0.3)) raw.quickLensAction = rng.pick(['preview', 'insert', 'bogus', null]);
    if (rng.chance(0.3)) {
      raw.referenceMatcher = rng.pick([
        undefined,
        null,
        'x',
        {},
        [],
        { surahs: [], hadith: [] },
        structuredClone(DEFAULT_SETTINGS.referenceMatcher),
      ]);
    }
    if (rng.chance(0.3)) {
      raw.commandVisibility = rng.pick([undefined, null, 'x', [], {}, {
        ...(rng.chance(0.5) ? { 'insert-quran': rng.pick([true, false, 'x']) } : {}),
        ...(rng.chance(0.5) ? { 'fetch-quran': rng.pick([true, false]) } : {}),
        ...(rng.chance(0.5) ? { 'toggle-debug-mode': rng.pick([true, false]) } : {}),
        ...(rng.chance(0.3) ? { 'set-quran-provider': rng.pick([true, false]) } : {}),
        ...(rng.chance(0.2) ? { 'disable-all-text-conversions': true } : {}),
      }]);
    }
    if (rng.chance(0.3)) raw.romanEnglish = rng.pick([true, false, null, 'x']);
    if (rng.chance(0.2)) raw.romanEnglishAyat = rng.pick([true, false, 'x']);
    if (rng.chance(0.2)) raw.disableAllTextConversions = rng.pick([true, false, 'x']);
    if (rng.chance(0.2)) raw.textConversionsEnabled = rng.pick([true, false, null]);
    if (rng.chance(0.2)) raw.arabicEnabled = rng.pick([true, false, null]);
    if (rng.chance(0.2)) raw.englishEnabled = rng.pick([true, false, null]);
    if (rng.chance(0.2)) raw.hadithGradingEnabled = rng.pick([true, false, null]);
    if (rng.chance(0.2)) raw.linkInsertion = rng.pick([true, false, null]);
    if (rng.chance(0.2)) raw.accessKeysInAllInOneEnabled = rng.pick([true, false]);
    if (rng.chance(0.3)) raw.quranFetchLimit = rng.pick([...weirdValues, 10, 500, 501, 0, -5, 3.5]);
    if (rng.chance(0.3)) raw.hadithFetchLimit = rng.pick([...weirdValues, 10, 500, 501, 0, -5, 3.5]);
    if (rng.chance(0.3)) raw.tafsirFetchLimit = rng.pick([...weirdValues, 10, 500, 501]);
    if (rng.chance(0.3)) raw.idleUnloadMinutes = rng.pick([...weirdValues, 0, 0.5, 5, 1440, 1441]);
    if (rng.chance(0.3)) raw.tanzilQuranText = rng.pick(['quran-uthmani', 'quran-simple', 'bogus', null]);
    if (rng.chance(0.3)) raw.offlineLanguageFilter = rng.pick(['all', 'en', '  ', '', null]);
    if (rng.chance(0.3)) raw.lastAllInOneSurah = rng.pick([...weirdValues, 1, 114, 115, 57]);
    if (rng.chance(0.3)) raw.lastAllInOneReference = rng.pick(['1', '  ', '', null]);
    if (rng.chance(0.3)) raw.lastAllInOneBook = rng.pick(['bukhari', '', null, 123]);
    if (rng.chance(0.2)) raw.someUnknown = { keep: true };
    const once = migrateSettings(raw);
    const twice = migrateSettings(once);
    assert.deepEqual(twice, once, `legacy settings migration not idempotent for ${JSON.stringify(raw)}`);
    assert.equal(once.schemaVersion, 20);
    for (const limit of [once.quranFetchLimit, once.hadithFetchLimit, once.tafsirFetchLimit]) {
      assert.ok(Number.isInteger(limit) && limit >= 1 && limit <= MAX_FETCH_LIMIT);
    }
    assert.ok(Number.isFinite(once.idleUnloadMinutes) && once.idleUnloadMinutes >= 0 && once.idleUnloadMinutes <= 1440);
    assert.ok(['toggled-command', 'ctrl', 'alt', 'alt+ctrl'].includes(once.quickLensModifier));
    assert.ok(['preview', 'insert'].includes(once.quickLensAction));
    assert.ok(['provider', 'sunnah', 'hadithhub'].includes(once.hadithLinkDestination));
  }
});

test('property: migrateSettings is idempotent over seeded partial and malformed current settings', () => {
  for (let iteration = 0; iteration < 80; iteration++) {
    const rng = createRng(0x5e772 + iteration);
    const raw: Record<string, unknown> = {};
    if (rng.chance(0.7)) raw.schemaVersion = rng.pick([20, 19, 18, 13, 11, 8, 2, '20', null, -1]);
    if (rng.chance(0.5)) raw.quranProvider = rng.pick(['tanzil', 'quran-api', '', '  ', null]);
    if (rng.chance(0.5)) raw.hadithProvider = rng.pick(['hadith-api', 'hadith-unlocked', 'hadith-json', 'sunnahcom', '', null]);
    if (rng.chance(0.5)) raw.quranTranslation = rng.pick(['en.hilali', '', '  ', null]);
    if (rng.chance(0.5)) raw.hadithTranslation = rng.pick(['eng', 'ara', '', '  ', null]);
    if (rng.chance(0.4)) raw.formatting = rng.pick([null, 'x', [], {}, {
      callout: rng.pick(['quote', 'none', 'custom', 'bogus', null]),
      customCalloutType: rng.pick(['', 'study', 42, null]),
      codeSyntaxMode: rng.pick(['replace', 'remove', 'none', 'bogus', null]),
      footnoteCallout: rng.pick(['note', 'none', 'bogus', null]),
      tafsirCallout: rng.pick(['abstract', 'none', 'bogus', null]),
    }]);
    if (rng.chance(0.5)) raw.lastQuranOptions = rng.pick([null, 'x', [], {}, {
      arabic: rng.pick([true, false, 'yes']),
      english: rng.pick([true, false, 0]),
      quranRangeBase: rng.pick(['line-by-line', 'merge-ayahs', 'side-by-side-table', 'bogus', null]),
      quranMergeNumbering: rng.pick(['off', 'arabic', 'english', 'both', 'bogus']),
      quranTableNumbering: rng.pick(['off', 'arabic', 'english', 'bogus']),
      quranFootnotes: rng.chance(0.5),
      tafsir: rng.chance(0.5),
      debugText: rng.pick([true, false, 'no']),
    }]);
    if (rng.chance(0.5)) raw.lastHadithOptions = rng.pick([null, 'x', {}, {
      grading: rng.pick([true, false, 'yes']),
      hadithSeparateIsnad: rng.chance(0.5),
      quranRangeMode: rng.pick(['merged', 'numbered', 'table-aligned', 'bogus']),
      quranMergeAyahs: rng.chance(0.5),
      hadithMarkSanad: rng.chance(0.5),
    }]);
    if (rng.chance(0.5)) raw.quickLensStyle = rng.pick([null, 'x', {}, {
      recognizedTextColor: rng.pick(['#123456', '#ABCDEF', 'bad', '', null]),
      underlineEnabled: rng.pick([true, false, 'yes']),
      bold: rng.pick([true, false, null]),
      backgroundEnabled: rng.pick([true, false, 1]),
      backgroundColor: rng.pick(['#123456', 'bad', '', null]),
      textColorEnabled: rng.chance(0.5),
      textColor: rng.pick(['#ff0000', 'bad', null]),
    }]);
    if (rng.chance(0.4)) raw.replacementRules = rng.pick([null, 'x', [], {}, [{ id: 'custom-1', from: ' ', to: ' ' }, { id: 'lord-to-rabb', from: 'Lord', to: 'Rabb', enabled: rng.chance(0.5) }]]);
    if (rng.chance(0.5)) raw.commandVisibility = rng.pick([null, 'x', [], {}, { 'fetch-quran': rng.chance(0.5), 'toggle-debug-mode': rng.chance(0.5), 'insert-hadith': rng.chance(0.5) }]);
    if (rng.chance(0.3)) raw.referenceMatcher = rng.pick([null, {}, [], { surahs: [{ number: 1, name: 'X', aliases: 'a,b', regexAliases: 'x\ny' }], hadith: [] }, structuredClone(DEFAULT_SETTINGS.referenceMatcher)]);
    if (rng.chance(0.4)) raw.quranFetchLimit = rng.pick([0, -1, 1, 30, 500, 501, 3.5, null, '30']);
    if (rng.chance(0.4)) raw.hadithFetchLimit = rng.pick([0, -1, 1, 15, 500, 501, 2.5, null, '15']);
    if (rng.chance(0.4)) raw.idleUnloadMinutes = rng.pick([0, 0.5, 5, 1440, 1441, -1, null, '5']);
    if (rng.chance(0.3)) raw.lastAllInOneSurah = rng.pick([0, 1, 57, 114, 115, 1.5, null, '1']);
    if (rng.chance(0.3)) raw.lastAllInOneTab = rng.pick(['quran', 'hadith', 'other', null]);
    const once = migrateSettings(raw);
    assert.deepEqual(migrateSettings(once), once, `settings migration not idempotent for ${JSON.stringify(raw)}`);
  }
  const defaults = structuredClone(DEFAULT_SETTINGS);
  for (const raw of [undefined, null, 0, 'x', true, []]) {
    const migrated = migrateSettings(raw);
    assert.deepEqual(migrated, defaults);
    assert.deepEqual(migrateSettings(migrated), migrated);
  }
});

// ---------------------------------------------------------------------------
// Formatting, range, and error helpers
// ---------------------------------------------------------------------------

test('property: Hadith error helpers keep every line inside an Obsidian callout', () => {
  const rng = createRng(0xe771);
  for (let index = 0; index < 220; index++) {
    const collectionName = rng.pick(['Sahih Al-Bukhari', 'Sahih Muslim', "Sunan An-Nasa'i", 'كتاب']);
    const number = rng.pick([1, 204, '204a', '1-3'] as const);
    const reference: HadithReference = { kind: 'hadith', collectionId: 'bukhari', hadithNumber: number };
    const details = rng.pick(['', 'line', 'a\nb', 'a\r\nb\n', '  ', '&amp; <x>', 'عربي\nسطر']);
    const resourceUrl = rng.chance(0.5) ? rng.pick(['https://example.com/1', 'https://example.com/book']) : undefined;
    const input = {
      collectionName,
      reference,
      details,
      ...(resourceUrl !== undefined ? { resourceUrl } : {}),
    };
    const missing = formatMissingHadithCallout(input);
    assert.ok(missing.startsWith(`> [!Error] ERROR: ${collectionName} ${number} Not Found!`));
    assert.ok(missing.split('\n').every((line) => line.startsWith('> ')));
    if (resourceUrl !== undefined) assert.ok(missing.includes(`\n> Resource: ${resourceUrl}\n`));
    const failure = formatHadithFailureCallout({
      collectionName,
      referenceLabel: String(number),
      details,
      ...(resourceUrl !== undefined ? { resourceUrl } : {}),
    });
    assert.ok(failure.startsWith('> [!Error] ERROR: '));
    assert.ok(failure.includes('Fetch Failed!'));
    assert.ok(failure.split('\n').every((line) => line.startsWith('> ')));
    const referenceError = formatReferenceErrorCallout(`${collectionName} ${number}`, details);
    assert.ok(referenceError.startsWith(`> [!Error] ERROR: ${collectionName} ${number}`));
    assert.ok(referenceError.split('\n').every((line) => line.startsWith('> ')));
    assert.equal(
      formatMissingHadithCallouts([input, input]),
      `${formatMissingHadithCallout(input)}\n\n${formatMissingHadithCallout(input)}`,
    );
    const label = rng.pick(['1', '#7', '###10', ' 5 ']);
    const placeholder = formatHadithFetchPlaceholder({
      collectionName,
      referenceLabel: label,
      url: 'https://example.com/1',
    });
    assert.ok(placeholder.startsWith('> [!info] Fetching '));
    assert.ok(placeholder.split('\n').every((line) => line.startsWith('> ')));
    const normalizedNumber = label.trim().replace(/^#+/u, '');
    assert.ok(placeholder.includes(`#${normalizedNumber}…`));
  }
});

test('property: formatQuran and formatHadith preserve callout structure across seeded results and styles', () => {
  const rng = createRng(0xf0a7);
  const styles = ['none', 'quote', 'note', 'abstract', 'info', 'todo', 'tip', 'success', 'question', 'warning', 'failure', 'danger', 'bug', 'example', 'cite', 'custom'] as const;
  const qtexts = ['hello', 'line one', '  spaced  ', 'عربي ﷺ', 'emoji 🙂', '&amp; entities', '', 'multi word text'];
  const ttexts = ['Explanation', 'First paragraph.\nSecond paragraph.', 'عربي\nسطر', 'a\n\nb'];
  const htexts = ['hello', 'line one\nline two', '  spaced  ', 'عربي ﷺ', 'emoji 🙂', '&amp; entities', 'multi\n\nparagraph'];
  const quranUrl = 'https://example.com/quran';
  const hadithUrl = 'https://example.com/hadith';
  for (let index = 0; index < 450; index++) {
    const surah = rng.range(1, 114);
    const max = QURAN_SURAH_AYAH_COUNTS[surah - 1]!;
    const start = rng.range(1, max);
    const end = rng.range(start, Math.min(max, start + 4));
    const ayahs: QuranResult['ayahs'] = [];
    for (let number = start; number <= end; number++) {
      ayahs.push({
        reference: { kind: 'quran', surah, startAyah: number, endAyah: number },
        ...(rng.chance(0.8) ? { arabic: rng.pick(qtexts) } : {}),
        ...(rng.chance(0.8)
          ? { translation: { id: 't', language: 'en', name: 'T', text: `${rng.pick(qtexts)}[1]`, providerId: 'p' } }
          : {}),
        ...(rng.chance(0.25) ? { footnotes: [{ number: 1, text: rng.pick(['note', '  spaced note  ', '&amp;']) }] } : {}),
      });
    }
    const result: QuranResult = {
      kind: 'quran',
      reference: { kind: 'quran', surah, startAyah: start, endAyah: end },
      surahName: rng.pick(['Al-Baqarah', 'al-Fatihah', '  Maryam  ', 'Surah Ya-Sin']),
      ayahs,
      source: { providerId: 'p', providerName: 'P', sourceUrl: quranUrl, retrievedAt: '2026-01-01' },
      ...(rng.chance(0.3)
        ? {
            tafsir: {
              kind: 'tafsir' as const,
              reference: { kind: 'quran' as const, surah, startAyah: start, endAyah: end },
              name: 'Tafsir',
              language: 'en',
              ayahs: ayahs.map((ayah) => ({
                reference: { kind: 'quran' as const, surah, startAyah: ayah.reference.startAyah, endAyah: ayah.reference.startAyah },
                text: rng.pick(ttexts),
              })),
              source: { providerId: 'p', providerName: 'P', sourceUrl: 'https://example.com/tafsir', retrievedAt: 'now' },
            },
          }
        : {}),
    };
    const style = rng.pick(styles);
    const customType = style === 'custom' ? rng.pick(['valid', 'My Type', 'study']) : '';
    const cfg = {
      ...DEFAULT_FORMATTING,
      callout: style,
      customCalloutType: customType,
      showLink: rng.chance(0.5),
      arabicAyahNumbers: rng.chance(0.5),
      traditionalHadithTerms: rng.chance(0.5),
    };
    const effectiveType = style === 'none' ? '' : style === 'custom' ? customType.trim() : style;
    const calloutPrefix = effectiveType
      ? `> [!${effectiveType.charAt(0).toUpperCase()}${effectiveType.slice(1)}] `
      : '';
    const quranOptions = {
      arabic: true,
      english: true,
      grading: false,
      quranRangeBase: rng.pick(['line-by-line', 'merge-ayahs', 'side-by-side-table'] as const),
      quranLineByLineAlternate: rng.chance(0.5),
      quranLineByLineNumbering: rng.chance(0.5),
      quranMergeMushafLike: rng.chance(0.5),
      quranMergeNumbering: rng.pick(['off', 'arabic', 'english', 'both'] as const),
      quranTableNumbering: rng.pick(['off', 'arabic', 'english'] as const),
      quranFootnotes: rng.chance(0.3),
      tafsir: rng.chance(0.3),
    };
    const quranOutput = formatQuran(result, cfg, quranOptions);
    assert.ok(quranOutput.length > 0);
    if (calloutPrefix) {
      assert.ok(quranOutput.startsWith(calloutPrefix), quranOutput);
      for (const line of quranOutput.split('\n')) {
        assert.ok(line.startsWith('>'), `unquoted Quran line ${JSON.stringify(line)} in ${quranOutput}`);
      }
    } else {
      assert.equal(quranOutput.includes('[!'), false);
    }
    if (cfg.showLink) assert.ok(quranOutput.includes(`](${quranUrl})`));
    else assert.equal(quranOutput.includes(quranUrl), false);

    const hadithResult: HadithResult = {
      kind: 'hadith',
      reference: { kind: 'hadith', collectionId: 'bukhari', hadithNumber: rng.range(1, 999) },
      collectionName: rng.pick(['Sahih Al-Bukhari', 'A &amp; B']),
      ...(rng.chance(0.5) ? { arabic: rng.pick(htexts) } : {}),
      ...(rng.chance(0.5) ? { english: rng.pick(htexts) } : {}),
      ...(rng.chance(0.3) ? { arabicIsnad: rng.pick(htexts) } : {}),
      ...(rng.chance(0.3) ? { englishIsnad: rng.pick(htexts) } : {}),
      grades: Array.from({ length: rng.range(0, 3) }, () => ({
        id: 'g',
        text: rng.pick(['Sound', 'Good', 'Sahih']),
        ...(rng.chance(0.5) ? { author: 'al-Albani' } : {}),
      })),
      source: { providerId: 'p', providerName: 'P', sourceUrl: hadithUrl, retrievedAt: 'now' },
    };
    const hadithOptions = {
      arabic: rng.chance(0.8),
      english: rng.chance(0.8),
      grading: rng.chance(0.7),
      hadithSeparateIsnad: rng.chance(0.5),
    };
    const hadithOutput = formatHadith(hadithResult, cfg, hadithOptions);
    if (calloutPrefix) {
      assert.ok(hadithOutput.startsWith(calloutPrefix), hadithOutput);
      for (const line of hadithOutput.split('\n')) {
        assert.ok(line.startsWith('>'), `unquoted Hadith line ${JSON.stringify(line)} in ${hadithOutput}`);
      }
    } else {
      assert.equal(hadithOutput.includes('[!'), false);
    }
    if (cfg.showLink) assert.ok(hadithOutput.includes(`](${hadithUrl})`));
    else assert.equal(hadithOutput.includes(hadithUrl), false);
    assert.equal(formatHadithRange([hadithResult, hadithResult], cfg, hadithOptions), `${hadithOutput}\n\n${hadithOutput}`);
  }
});

test('property: preview range helpers keep references ordered and within surah bounds', () => {
  const rng = createRng(0x7a46e);
  for (let index = 0; index < 900; index++) {
    const surah = rng.range(1, 114);
    const max = QURAN_SURAH_AYAH_COUNTS[surah - 1]!;
    const start = rng.range(1, max);
    const end = rng.range(start, max);
    const reference: QuranReference = { kind: 'quran', surah, startAyah: start, endAyah: end };
    const quranVariants = [
      incrementQuranStart(reference),
      decrementQuranStart(reference),
      incrementQuranEnd(reference),
      decrementQuranEnd(reference),
    ];
    for (const next of quranVariants) {
      assert.equal(next.kind, 'quran');
      assert.equal(next.surah, surah);
      assert.ok(next.startAyah >= 1 && next.endAyah <= max && next.startAyah <= next.endAyah, JSON.stringify({ reference, next }));
    }
    assert.equal(quranNavigationStep(reference), Math.max(1, end - start));
    const hadithStart = rng.range(1, 5000);
    const hadithEnd = rng.range(hadithStart, Math.min(5000, hadithStart + 20));
    const hadithReference: HadithReference = {
      kind: 'hadith',
      collectionId: 'muslim',
      hadithNumber: hadithStart,
      ...(hadithEnd > hadithStart ? { endHadithNumber: hadithEnd } : {}),
    };
    const hadithVariants = [
      incrementHadithStartReference(hadithReference),
      decrementHadithStartReference(hadithReference),
      incrementHadithEndReference(hadithReference),
      decrementHadithEndReference(hadithReference),
    ];
    for (const next of hadithVariants) {
      const nextEnd = next.endHadithNumber ?? next.hadithNumber;
      assert.ok(
        typeof next.hadithNumber === 'number' &&
          typeof nextEnd === 'number' &&
          next.hadithNumber >= 1 &&
          nextEnd >= next.hadithNumber,
        JSON.stringify({ hadithReference, next }),
      );
      if (hadithReference.endHadithNumber === undefined) assert.deepEqual(next, hadithReference);
    }
    const expectedStep = hadithReference.endHadithNumber !== undefined && hadithEnd > hadithStart ? hadithEnd - hadithStart : 1;
    assert.equal(hadithNavigationStep([hadithReference]), expectedStep);
    if (rng.chance(0.3)) assert.equal(hadithNavigationStep([hadithReference, { ...hadithReference }]), 2);
  }
});

// ---------------------------------------------------------------------------
// Sunan.io and All Hadith Books parsers
// ---------------------------------------------------------------------------

test('property: parseSunanRequestedNumber parses seeded numbers, letters, and Arabic digits', () => {
  const rng = createRng(0x5a9a9);
  for (let index = 0; index < 500; index++) {
    const base = rng.range(1, 999_999);
    const hasLetter = rng.chance(0.5);
    const letterIndex = rng.int(26);
    const letter = hasLetter ? String.fromCharCode(97 + letterIndex) : '';
    const forms = [
      `${base}${letter}`,
      `${toArabicDigits(base, ARABIC_INDIC)}${letter.toUpperCase()}`,
      ` 00${base}${letter} `,
      `${toArabicDigits(base, EXTENDED_ARABIC_INDIC)}${letter}`,
    ];
    const form = rng.pick(forms);
    assert.deepEqual(
      parseSunanRequestedNumber(form),
      { base: String(base), letterIndex: hasLetter ? letterIndex : 0, ...(hasLetter ? { letter } : {}) },
      form,
    );
    assert.deepEqual(parseSunanRequestedNumber(base), { base: String(base), letterIndex: 0 }, String(base));
  }
  for (const bad of ['', ' ', '0', '0a', '-1', '+1', '1.5', '1ab', 'a1', '1 2', 'abc', '1-2', '١٢٣aa']) {
    assert.equal(parseSunanRequestedNumber(bad), undefined, JSON.stringify(bad));
  }
});

test('property: Sunan XML detail extraction strips every tag and normalizes whitespace', () => {
  const rng = createRng(0x5a9b0);
  const words = ['حَدَّثَنَا', 'قُتِيْبَةُ', 'قَالَ', 'النبي', 'صلى', 'الله', 'عليه', 'وسلم', 'كتاب', 'باب', 'متن', 'نص', 'عربي', '123', 'abc'];
  const tags = ['راوي', 'مصطلح_صيغ', 'صيغة_تحديث', 'حاشية', 'عنوان', 'b', 'i', 'span'];
  for (let index = 0; index < 350; index++) {
    const inner: string[] = [`<رقم_حديث نوع="مطبوع">${rng.range(0, 999)} </رقم_حديث>`];
    for (let part = 0; part < rng.range(1, 4); part++) {
      const tag = rng.pick(tags);
      const text = Array.from({ length: rng.range(1, 4) }, () => rng.pick(words)).join(' ');
      inner.push(`<${tag} class="x" data-y='1'>${escapeHtmlText(text)}</${tag}>`);
      if (rng.chance(0.5)) {
        inner.push(Array.from({ length: rng.range(1, 3) }, () => rng.pick(words)).join(' '));
      }
    }
    if (rng.chance(0.3)) inner.push('<br/>');
    const matnText = Array.from({ length: rng.range(1, 5) }, () => rng.pick(words)).join(' ');
    inner.push(
      rng.chance(0.5)
        ? `<متن>${escapeHtmlText(matnText)} <b>${escapeHtmlText(rng.pick(words))}</b></متن>`
        : `<متن نوع="x">${escapeHtmlText(matnText)}</متن>`,
    );
    const xml = `<مسألة><رقم_حديث>${rng.range(0, 999)}</رقم_حديث><حديث>${inner.join(' ')}</حديث></مسألة>`;
    const detail = parseSunanHadithDetail({ sourceXml: xml, text: 'fallback', entry: { chapter: 'باب' } });
    assert.equal(detail.title, 'باب');
    assert.ok(detail.arabic);
    for (const value of [detail.arabic, detail.arabicIsnad]) {
      if (value === undefined) continue;
      assert.doesNotMatch(value, /<[^>]*>/u, `${value} from ${xml}`);
      assert.equal(value, value.trim());
      assert.doesNotMatch(value, /\s{2,}/u);
      assert.equal(value.includes('<'), false);
      assert.equal(value.includes('>'), false);
    }
    assert.deepEqual(parseSunanHadithDetail({ text: '  a &amp; b \n c  ', entry: { chapter: '  ' } }), {
      arabic: 'a & b c',
    });
  }
});

test('property: Sunan number-search and translation parsers retain only valid non-empty values', () => {
  const rng = createRng(0x5a9b1);
  const isValidItem = (value: unknown): boolean => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const idValue = (value as { id?: unknown }).id;
    const scalar =
      typeof idValue === 'string'
        ? idValue.trim() || undefined
        : typeof idValue === 'number' && Number.isFinite(idValue)
          ? String(idValue)
          : undefined;
    if (scalar === undefined) return false;
    const parsed = Number(scalar);
    return Number.isSafeInteger(parsed) && parsed > 0;
  };
  for (let index = 0; index < 250; index++) {
    const raw: unknown = rng.chance(0.3)
      ? rng.pick([null, {}, [], { items: 'x' }, { items: null }])
      : {
          items: Array.from({ length: rng.range(0, 6) }, () => {
            if (rng.chance(0.2)) return rng.pick([null, {}, [], 1, 'x']);
            const id = rng.pick([
              1,
              rng.range(1, 1000),
              0,
              -1,
              1.5,
              String(rng.range(1, 1000)),
              '0',
              'x',
              null,
            ]);
            return {
              id,
              ...(rng.chance(0.7) ? { number: rng.pick(['1', '2', '', '  ', 3, null]) } : {}),
              ...(rng.chance(0.5) ? { harfNumber: rng.pick(['7', '', ' ', null]) } : {}),
              ...(rng.chance(0.6)
                ? {
                    printedNumbers: rng.chance(0.2)
                      ? null
                      : Array.from({ length: rng.range(0, 3) }, () => ({
                          number: rng.pick(['4', '', ' ', null]),
                        })),
                  }
                : {}),
            };
          }),
        };
    const items = parseSunanNumberSearch(raw);
    assert.ok(Array.isArray(items));
    const rawItems =
      raw && typeof raw === 'object' && !Array.isArray(raw) && Array.isArray((raw as { items?: unknown }).items)
        ? (raw as { items: unknown[] }).items
        : [];
    assert.equal(items.length, rawItems.filter(isValidItem).length);
    for (const item of items) {
      assert.ok(Number.isSafeInteger(item.id) && item.id > 0);
      for (const value of [item.number, item.harfNumber, item.printedNumber]) {
        if (value === undefined) continue;
        assert.equal(typeof value, 'string');
        assert.ok(value.trim().length > 0);
        assert.equal(value, value.trim());
      }
    }
  }
  for (let index = 0; index < 250; index++) {
    const raw = rng.chance(0.2)
      ? rng.pick([undefined, null, 'x', {}, []])
      : Array.from({ length: rng.range(0, 4) }, () =>
          rng.pick([null, {}, [], { text: rng.pick(['', '  ', null, 123, 'hello\r\nworld\r\n\r\n\r\nend ']) }]),
        );
    const translation = parseSunanTranslation(raw);
    if (translation === undefined) continue;
    assert.equal(typeof translation, 'string');
    assert.equal(translation, translation.trim());
    assert.equal(translation.includes('\r'), false);
    assert.doesNotMatch(translation, /\n{3,}/u);
  }
});

test('property: All Hadith Books page and record parsers clean text and reject non-arrays', () => {
  const rng = createRng(0xa4b1);
  const values: unknown[] = [
    null, undefined, true, false, 0, 1, [], {}, 'x', { text: '  a\n b  ' }, { text: 'line1\\nline2' },
    { text: '' }, { text: '  ' },
  ];
  for (let index = 0; index < 350; index++) {
    const raw = rng.chance(0.3)
      ? rng.pick(values)
      : {
          arabic: rng.pick(values),
          english: rng.chance(0.3) ? rng.pick(values) : { text: rng.pick(values), narrator: rng.pick(values) },
        };
    const record = parseAllHadithBooksRecord(raw);
    for (const value of Object.values(record)) {
      assert.equal(typeof value, 'string');
      assert.equal(value, value.trim());
      assert.ok(value.length > 0);
      assert.doesNotMatch(value, /\s{2,}/u);
      assert.equal(value.includes('\\n'), false);
    }
    const itemCandidate = rng.chance(0.5)
      ? Array.from({ length: rng.range(0, 3) }, () => rng.pick(values))
      : rng.pick(values);
    const rawPage: unknown = rng.chance(0.7) ? { items: itemCandidate } : rng.pick([null, undefined, 0, 'x', [], {}]);
    const expectedPage =
      rawPage &&
      typeof rawPage === 'object' &&
      !Array.isArray(rawPage) &&
      Array.isArray((rawPage as { items?: unknown }).items)
        ? (rawPage as { items: unknown[] }).items
        : undefined;
    assert.deepEqual(parseAllHadithBooksPage(rawPage), expectedPage);
  }
  for (let index = 0; index < 160; index++) {
    const raw: unknown = rng.chance(0.2)
      ? rng.pick([
          null,
          {},
          'x',
          [],
          [null, 1, { chapterId: -1, id: 1 }, { chapterId: 1, id: 0 }, { chapterId: 1.5, id: 2 }, { chapterId: '2', id: '3' }],
        ])
      : Array.from({ length: rng.range(0, 6) }, () => ({
          chapterId: rng.pick([0, 1, 2, -1, 1.5, '1', null]),
          id: rng.pick([1, 2, 0, -1, 1.5, '2', null]),
          marker: rng.range(0, 999),
        }));
    const bookIndex = buildAllHadithBooksBookIndex(raw);
    if (!Array.isArray(raw)) {
      assert.equal(bookIndex, undefined);
      continue;
    }
    assert.ok(bookIndex);
    const expected = new Map<string, unknown>();
    for (const value of raw) {
      const record = value && typeof value === 'object' ? (value as { chapterId?: unknown; id?: unknown }) : undefined;
      const chapterId = Number(record?.chapterId);
      const localId = Number(record?.id);
      if (!Number.isInteger(chapterId) || chapterId < 0 || !Number.isInteger(localId) || localId < 1) continue;
      const key = `${chapterId}:${localId}`;
      if (!expected.has(key)) expected.set(key, value);
    }
    assert.equal(bookIndex!.byChapterLocal.size, expected.size);
    for (const [key, value] of expected) assert.equal(bookIndex!.byChapterLocal.get(key), value, key);
  }
});

test('property: All Hadith Books canonical numbers normalize idempotently and crosswalks round-trip', () => {
  const rng = createRng(0xa4b2);
  for (let index = 0; index < 650; index++) {
    const base = rng.range(1, 999_999);
    const form = rng.pick([
      `${base}`,
      String(base),
      `000${base}`,
      `${base}.${String(rng.range(1, 26)).padStart(2, '0')}`,
      `${base}.${rng.range(1, 26)}`,
      `${base}${String.fromCharCode(97 + rng.int(26))}`,
      `${base}${String.fromCharCode(65 + rng.int(26))}`,
    ]);
    const once = normalizeAllHadithBooksCanonicalNumber(form);
    assert.ok(once, form);
    assert.equal(normalizeAllHadithBooksCanonicalNumber(once!), once, `${form} -> ${once}`);
    assert.match(once!, /^\d+[a-z]?$/u);
    const numericPart = Number(once!.replace(/[a-z]/u, ''));
    assert.ok(Number.isInteger(numericPart) && numericPart > 0);
  }
  for (const bad of [undefined, null, '', '  ', '0', '00', '-1', '1.00', '1.27', '1.1.2', '1.', '.01', '1aa', '1ab2', 'abc', 0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(normalizeAllHadithBooksCanonicalNumber(bad), undefined, String(bad));
  }
  for (let index = 0; index < 160; index++) {
    const hadiths = Array.from({ length: rng.range(0, 8) }, () => ({
      arabicnumber: rng.pick([
        `${rng.range(1, 300)}.${rng.range(1, 26)}`,
        `${rng.range(1, 300)}${rng.pick(['a', 'b', ''])}`,
        rng.pick(['bad', '0', '300.99', null, 123]),
      ]),
      reference: rng.pick([
        { book: rng.range(1, 10), hadith: rng.range(1, 50) },
        { book: 0, hadith: 1 },
        { book: 1, hadith: 0 },
        { book: 'x', hadith: 1 },
        null,
      ]),
    }));
    const map = buildMuslimCanonicalCrosswalk({ hadiths });
    const expected = new Map<string, { chapterId: number; localId: number }>();
    for (const item of hadiths) {
      const canonical = normalizeAllHadithBooksCanonicalNumber(item.arabicnumber);
      const reference = item.reference as { book?: unknown; hadith?: unknown } | null;
      const chapterId = Number(reference?.book);
      const localId = Number(reference?.hadith);
      if (!canonical || expected.has(canonical)) continue;
      if (!Number.isInteger(chapterId) || chapterId < 1 || !Number.isInteger(localId) || localId < 1) continue;
      expected.set(canonical, { chapterId, localId });
    }
    assert.deepEqual([...map.entries()], [...expected.entries()]);
    const stored = parseStoredMuslimCrosswalk(Object.fromEntries(map));
    if (map.size === 0) {
      assert.equal(stored, undefined);
    } else {
      assert.ok(stored);
      assert.equal(stored!.size, map.size);
      for (const [key, target] of map) {
        const copy = stored!.get(key);
        assert.deepEqual(copy, target, key);
        assert.equal(key, normalizeAllHadithBooksCanonicalNumber(key), key);
      }
    }
  }
});

test('property: parseOfflineBundle accepts valid part maps and rejects malformed bundles', () => {
  const rng = createRng(0x0ffb);
  const goodValues: unknown[] = [null, true, false, 0, 1, 'text', [], [1, 2], { x: 1 }, {}];
  for (let index = 0; index < 250; index++) {
    const id = rng.pick(['db:a', 'sunnahcom:b', 'hadith-api:bukhari:eng']);
    const parts: Record<string, unknown> = {};
    for (let part = 0; part < rng.range(1, 4); part++) {
      parts[`part${part}`] = structuredClone(rng.pick(goodValues));
    }
    const raw = { version: 1, id, parts };
    const expectedId = rng.chance(0.7) ? id : rng.pick([undefined, 'other']);
    if (expectedId === undefined || expectedId === id) {
      const output = parseOfflineBundle(raw, expectedId);
      assert.deepEqual(output, parts);
      assert.deepEqual(Object.keys(output).sort(), Object.keys(parts).sort());
    } else {
      assert.throws(
        () => parseOfflineBundle(raw, expectedId),
        (error: unknown) => error instanceof AppError && error.kind === 'parse',
      );
    }
    const mutations: Array<[unknown, string | undefined]> = [
      [{ ...raw, version: 2 }, id],
      [{ ...raw, version: '1' }, id],
      [{ ...raw, parts: null }, id],
      [{ ...raw, parts: [] }, id],
      [{ ...raw, parts: {} }, id],
      [{ ...raw, parts: { ...parts, '   ': 1 } }, id],
      [{ ...raw, id: `${id}x` }, id],
      [{ ...raw, parts: { ...parts, missing: undefined } }, id],
    ];
    const mutation = rng.pick(mutations);
    assert.throws(
      () => parseOfflineBundle(mutation[0], mutation[1]),
      (error: unknown) => error instanceof AppError && error.kind === 'parse',
    );
  }
  const fixedInvalid: Array<[unknown, string | undefined]> = [
    [null, undefined],
    [undefined, undefined],
    [1, undefined],
    ['x', undefined],
    [[], undefined],
    [{ version: 1, id: 'a' }, 'a'],
    [{ version: 1, id: 'a', parts: {} }, 'a'],
    [{ version: 1, id: 'a', parts: { ' ': 1 } }, 'a'],
  ];
  for (const [candidate, expectedId] of fixedInvalid) {
    assert.throws(
      () => parseOfflineBundle(candidate, expectedId),
      (error: unknown) => error instanceof AppError && error.kind === 'parse',
    );
  }
});

// ---------------------------------------------------------------------------
// Data manifest versioning (Node script)
// ---------------------------------------------------------------------------

interface ManifestDatasetEntry {
  version: number;
  updatedAt: string;
  removed: boolean;
  sha256: string;
  size: number;
  file: string;
  [key: string]: unknown;
}
interface ManifestShape {
  schemaVersion: number;
  updatedAt: string;
  datasets: Record<string, ManifestDatasetEntry>;
}
interface ManifestBuilderModule {
  buildDataManifest(options: {
    files: ReadonlyArray<{ key: string; data: Uint8Array; metadata?: Record<string, unknown>; file?: string }>;
    previous?: ManifestShape;
    removed?: readonly string[];
    now?: string;
  }): ManifestShape;
  formatDataManifest(manifest: unknown): string;
}

test('property: buildDataManifest preserves unchanged entries, bumps changed hashes, and keeps tombstones', async () => {
  const module = (await import(
    pathToFileURL(resolve(__dirname, '../../../scripts/tools/data-manifest-builder.mjs')).href
  )) as unknown as ManifestBuilderModule;
  const rng = createRng(0xda7a);
  const keys = ['hadith-api__bukhari__eng', 'hadith-api__muslim__eng', 'tanzil__quran'];
  let previous: ManifestShape | undefined;
  let now = Date.parse('2026-12-01T00:00:00.000Z');
  for (let round = 0; round < 12; round++) {
    now += 24 * 60 * 60 * 1000;
    const stamp = new Date(now).toISOString();
    const selected = keys.filter(() => rng.chance(0.55));
    const files = selected.map((key) => ({
      key,
      data: new TextEncoder().encode(rng.pick(['a', 'b', 'c', 'payload'])),
    }));
    const removed = keys.filter(
      (key) =>
        previous !== undefined &&
        previous.datasets[key] !== undefined &&
        !selected.includes(key) &&
        rng.chance(0.25),
    );
    const next = module.buildDataManifest({ files, previous, removed, now: stamp });
    assert.equal(next.schemaVersion, 1);
    assert.deepEqual(Object.keys(next.datasets), [...Object.keys(next.datasets)].sort());
    for (const file of files) {
      const entry = next.datasets[file.key]!;
      assert.ok(entry);
      assert.equal(entry.removed, false);
      const previousEntry = previous?.datasets[file.key];
      if (!previousEntry) {
        assert.equal(entry.version, 1);
        assert.equal(entry.updatedAt, stamp);
      } else {
        const unchanged = previousEntry.sha256 === entry.sha256;
        assert.equal(entry.version, unchanged ? previousEntry.version : previousEntry.version + 1);
        assert.equal(entry.updatedAt, unchanged ? previousEntry.updatedAt : stamp);
      }
      assert.match(entry.sha256, /^[0-9a-f]{64}$/u);
      assert.equal(entry.file, `${file.key}.json.gz`);
      assert.equal(entry.size, file.data.byteLength);
    }
    for (const key of removed) {
      const entry = next.datasets[key]!;
      const previousEntry = previous!.datasets[key]!;
      assert.equal(entry.removed, true);
      assert.equal(entry.version, previousEntry.version);
      assert.equal(entry.sha256, previousEntry.sha256);
    }
    if (previous) {
      for (const key of Object.keys(previous.datasets)) {
        if (selected.includes(key) || removed.includes(key)) continue;
        assert.deepEqual(next.datasets[key], previous.datasets[key], key);
      }
    }
    if (files.length === 0 && removed.length === 0 && previous) {
      assert.equal(next.updatedAt, previous.updatedAt);
    }
    const replay = module.buildDataManifest({ files, previous: next, now: '2030-01-01T00:00:00.000Z' });
    assert.equal(module.formatDataManifest(replay), module.formatDataManifest(next));
    previous = next;
  }
});

// ---------------------------------------------------------------------------
// Regression properties from counterexamples found during the invariant audit
// ---------------------------------------------------------------------------

test('property: selection scanner resolves every configured collection ID', () => {
    const config = getDefaultReferenceMatcherConfig();
    const collections: CollectionDefinition[] = config.hadith.map((entry) => ({
      id: entry.id,
      name: entry.name,
      providerId: 'test',
    }));
    assert.deepEqual(
      scanSelectedReferences('nawawi40:1', collections, config).flatMap((token) => token.references),
      [{ kind: 'hadith', collectionId: 'nawawi40', hadithNumber: 1 }],
      'minimal counterexample: nawawi40:1',
    );
    for (const entry of config.hadith) {
      const references = scanSelectedReferences(`${entry.id}:1`, collections, config).flatMap(
        (token) => token.references,
      );
      assert.deepEqual(
        references,
        [{ kind: 'hadith', collectionId: entry.id, hadithNumber: 1 }],
        `${entry.id}:1`,
      );
    }
});

test('property: formatQuran keeps multiline ayah text inside the quote callout', () => {
    const rng = createRng(0xf0a8);
    for (let index = 0; index < 20; index++) {
      const multiline = Array.from({ length: rng.range(2, 4) }, () => rng.pick(['first', 'second', 'عربي', 'text'])).join('\n');
      const result: QuranResult = {
        kind: 'quran',
        reference: { kind: 'quran', surah: 1, startAyah: 1, endAyah: 1 },
        surahName: 'Al-Fatihah',
        ayahs: [
          {
            reference: { kind: 'quran', surah: 1, startAyah: 1, endAyah: 1 },
            arabic: multiline,
            translation: { id: 't', language: 'en', name: 'T', text: multiline, providerId: 'p' },
          },
        ],
        source: { providerId: 'p', providerName: 'P', sourceUrl: 'https://example.com/1:1', retrievedAt: 'now' },
      };
      const output = formatQuran(result, DEFAULT_FORMATTING, {
        arabic: true,
        english: true,
        grading: false,
        quranRangeBase: 'line-by-line',
      });
      for (const line of output.split('\n')) {
        assert.ok(
          line.startsWith('>'),
          `minimal counterexample: line ${JSON.stringify(line)} is outside the callout in ${JSON.stringify(output)}`,
        );
      }
    }
});
