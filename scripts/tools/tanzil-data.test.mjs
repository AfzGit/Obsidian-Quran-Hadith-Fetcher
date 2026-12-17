import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import test from 'node:test';
import {
  CANONICAL_SURAH_AYAH_COUNTS,
  buildBundle,
  buildMetadataEntries,
  datasetKeyForId,
  gzipDataset,
  parseTanzilRaw,
  quranDatasetFromRaw,
  translationDatasetFromRaw,
} from '../build-tanzil-data.mjs';

const QURAN_HEADER = `#====================================================================
#
#  Tanzil Quran Text (Uthmani, Version 1.1)
#  License: Creative Commons Attribution 3.0
#
#====================================================================`;

function makeQuranRaw(textFor = (surah, ayah) => `verse ${surah}:${ayah}`) {
  const lines = [];
  for (let surah = 1; surah <= 114; surah++) {
    for (let ayah = 1; ayah <= CANONICAL_SURAH_AYAH_COUNTS[surah - 1]; ayah++) {
      lines.push(`${surah}|${ayah}|${textFor(surah, ayah)}`);
    }
  }
  return `${lines.join('\n')}\n${QURAN_HEADER}\n`;
}

function makeTranslationRaw(id, textFor = (surah, ayah) => `translation ${surah}:${ayah}`) {
  const lines = [];
  for (let surah = 1; surah <= 114; surah++) {
    for (let ayah = 1; ayah <= CANONICAL_SURAH_AYAH_COUNTS[surah - 1]; ayah++) {
      lines.push(`${surah}|${ayah}|${textFor(surah, ayah)}`);
    }
  }
  return `${lines.join('\n')}\n# --------------------------------------------------------------------
#
#  Quran Translation
#  Name: Sample Translator
#  Translator: Someone & Another
#  Language: English 
#  ID: ${id}
#  Last Update: December 13, 2010
#  Source: Tanzil.net
#
# --------------------------------------------------------------------
`;
}

test('parseTanzilRaw parses comments and metadata before and after entries and strips CR', () => {
  const raw = [
    '# Leading comment',
    '   ',
    '1|1|First',
    '#  Name: Sample',
    '#  Translator: Someone',
    '#  Language: English ',
    '#  ID: en.sample',
    '#  Last Update: December 13, 2010',
    '#  Source: Tanzil.net',
    '  ',
  ].join('\r\n');
  // Add an entry after the metadata block to prove trailing metadata does not stop parsing.
  const parsed = parseTanzilRaw(`${raw}\r\n1|2|Second\r\n`);
  assert.deepEqual(parsed.metadata, {
    Name: 'Sample',
    Translator: 'Someone',
    Language: 'English',
    ID: 'en.sample',
    'Last Update': 'December 13, 2010',
    Source: 'Tanzil.net',
  });
  assert.deepEqual(parsed.entries, [
    { surah: 1, ayah: 1, text: 'First' },
    { surah: 1, ayah: 2, text: 'Second' },
  ]);
});

test('parseTanzilRaw splits only the first two pipes and keeps text content verbatim', () => {
  const parsed = parseTanzilRaw('# comment\n1|1|A | B | C\n1|2|  spaced  \n1|3|\n');
  assert.deepEqual(parsed.entries, [
    { surah: 1, ayah: 1, text: 'A | B | C' },
    { surah: 1, ayah: 2, text: '  spaced  ' },
    { surah: 1, ayah: 3, text: '' },
  ]);
});

test('translation datasets preserve empty text entries and derive the language from the ID', () => {
  const raw = makeTranslationRaw('en.empty', (surah, ayah) => (surah === 1 && ayah === 1 ? '' : `text ${surah}:${ayah}`));
  const dataset = translationDatasetFromRaw(raw, 'en.empty');
  assert.equal(dataset.format, 'tanzil-translation-v1');
  assert.equal(dataset.id, 'en.empty');
  assert.equal(dataset.name, 'Sample Translator');
  assert.equal(dataset.translator, 'Someone & Another');
  assert.equal(dataset.language, 'en');
  assert.equal(dataset.languageName, 'English');
  assert.equal(dataset.updated, 'December 13, 2010');
  assert.equal(dataset.source, 'https://tanzil.net/trans/en.empty');
  assert.equal(dataset.license, 'Tanzil.net translation terms; https://tanzil.net/docs/Translations');
  assert.equal(dataset.surahs.length, 114);
  assert.equal(dataset.surahs[0][0], '');
  assert.equal(dataset.surahs[0][1], 'text 1:2');
  assert.equal(dataset.surahs.reduce((sum, surah) => sum + surah.length, 0), 6236);
});

test('sequential validation rejects a gap, duplicate, and missing surah', () => {
  const valid = makeQuranRaw();
  const gap = valid.replace('\n2|2|', '\n2|99|');
  assert.notEqual(gap, valid);
  assert.throws(() => quranDatasetFromRaw(gap, 'quran-uthmani'), /not sequential|duplicate/u);

  const duplicate = valid.replace('\n2|2|', '\n2|1|');
  assert.throws(() => quranDatasetFromRaw(duplicate, 'quran-uthmani'), /duplicate/u);

  const missingSurah = makeTranslationRaw('en.test').replace(/^113\|\d+\|.*\n/gmu, '');
  assert.throws(() => translationDatasetFromRaw(missingSurah, 'en.test'), /missing surah 113/u);
});

test('sequential validation rejects empty or non-sequential translation entries', () => {
  const raw = makeTranslationRaw('en.test').replace(/^1\|1\|.*\n/u, '');
  assert.throws(() => translationDatasetFromRaw(raw, 'en.test'), /not sequential/u);
});

test('quran dataset and bundle have the expected offline shape', () => {
  const raw = makeQuranRaw();
  const dataset = quranDatasetFromRaw(raw, 'quran-uthmani');
  assert.equal(dataset.format, 'tanzil-quran-v1');
  assert.equal(dataset.id, 'quran-uthmani');
  assert.equal(dataset.name, 'Tanzil Quran Text (Uthmani)');
  assert.equal(dataset.edition, 'quran-uthmani');
  assert.equal(dataset.version, '1.1');
  assert.equal(dataset.source, 'https://tanzil.net/download/');
  assert.equal(dataset.license, 'Tanzil Project — Creative Commons Attribution 3.0; https://tanzil.net/docs/Text_License');
  assert.equal(dataset.surahs.length, 114);
  assert.equal(dataset.surahs[0].length, 7);
  assert.equal(dataset.surahs[1].length, 286);
  assert.equal(dataset.surahs[113][5], 'verse 114:6');
  assert.equal(dataset.surahs.reduce((sum, surah) => sum + surah.length, 0), 6236);

  assert.deepEqual(quranDatasetFromRaw(raw, 'uthmani'), dataset);

  const bundle = buildBundle('tanzil:quran-uthmani', dataset);
  assert.deepEqual(bundle, {
    version: 1,
    id: 'tanzil:quran-uthmani',
    parts: { text: dataset },
  });
  assert.equal(datasetKeyForId('tanzil:quran-uthmani'), 'tanzil__quran-uthmani');
  assert.equal(datasetKeyForId('tanzil:en.hilali'), 'tanzil__en.hilali');

  const gzip = gzipDataset('tanzil:quran-uthmani', dataset);
  assert.deepEqual(JSON.parse(gunzipSync(gzip).toString('utf8')), bundle);
});

test('quran datasets reject wrong canonical ayah counts and missing surahs', () => {
  const missingLastAyah = makeQuranRaw().replace(/^114\|6\|.*\n/mu, '');
  assert.throws(() => quranDatasetFromRaw(missingLastAyah, 'quran-uthmani'), /surah 114|expected 6236/u);

  const truncated = makeQuranRaw().replace(/^2\|286\|.*\n/mu, '');
  assert.throws(() => quranDatasetFromRaw(truncated, 'quran-uthmani'), /surah 2/u);
});

test('metadata entries use unique labels and publish-manifest keys', () => {
  const quran = {
    id: 'quran-uthmani',
    name: 'Tanzil Quran Text (Uthmani)',
  };
  const translation = (id, name, languageName) => ({
    id,
    name,
    translator: 'Translator',
    language: id.slice(0, id.indexOf('.')),
    languageName,
  });
  const metadata = buildMetadataEntries(
    [quran],
    [
      translation('en.one', 'Same  Name', 'English '),
      translation('en.two', 'Same Name', 'English'),
      translation('ar.other', 'Different', 'Arabic'),
    ],
  );

  assert.deepEqual(Object.keys(metadata), ['tanzil__ar.other', 'tanzil__en.one', 'tanzil__en.two', 'tanzil__quran-uthmani']);
  assert.deepEqual(metadata['tanzil__quran-uthmani'], {
    providerId: 'tanzil',
    kind: 'quran',
    category: 'quran',
    categories: ['quran'],
    languages: ['ar'],
    label: 'Tanzil Quran Text — Uthmani (Recommended)',
    description: 'Tanzil Quran Text (Uthmani) for offline use. Source: tanzil.net. License: CC BY 3.0.',
  });

  const labels = Object.values(metadata).map(entry => entry.label);
  assert.equal(new Set(labels).size, labels.length);
  assert.equal(metadata['tanzil__en.one'].label, 'Same Name — English (en.one)');
  assert.equal(metadata['tanzil__en.two'].label, 'Same Name — English (en.two)');
  assert.equal(metadata['tanzil__ar.other'].label, 'Different — Arabic');
  assert.equal(metadata['tanzil__en.one'].category, 'quran-translation');
  assert.deepEqual(metadata['tanzil__en.one'].categories, ['quran-translation']);
  assert.deepEqual(metadata['tanzil__en.one'].languages, ['en']);
  assert.equal(metadata['tanzil__en.one'].description, 'Tanzil translation “Same  Name” by Translator (English) for offline use. Source: tanzil.net.');
});
