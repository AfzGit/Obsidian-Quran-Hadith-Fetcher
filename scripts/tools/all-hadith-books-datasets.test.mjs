import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import test from 'node:test';
import {
  ALL_HADITH_BOOKS_COLLECTIONS,
  buildMuslimCrosswalk,
  bundleAllHadithBooks,
  datasetKeyForCollection,
  datasetMetadataForCollection,
  gzipAllHadithBooks,
  normalizeMuslimCanonicalNumber,
} from './all-hadith-books-datasets.mjs';

const raw = [
  { id: 1, chapterId: 1, arabic: 'AR', english: { narrator: 'N', text: 'EN' } },
];
const crosswalk = { '204a': { chapterId: 1, localId: 2 } };

test('the staged collection list matches the provider list', async () => {
  const { ALL_HADITH_BOOKS_COLLECTIONS: provider } = await import('../../dist-test/providers/all-hadith-books/collections.js');
  assert.deepEqual(
    ALL_HADITH_BOOKS_COLLECTIONS.map(item => item.id),
    provider.map(item => item.id),
  );
  assert.deepEqual(
    ALL_HADITH_BOOKS_COLLECTIONS.map(item => item.name),
    provider.map(item => item.name),
  );
  assert.deepEqual(
    ALL_HADITH_BOOKS_COLLECTIONS.map(item => item.slug),
    provider.map(item => item.slug),
  );
  assert.deepEqual(
    ALL_HADITH_BOOKS_COLLECTIONS.map(item => item.totalHadiths),
    provider.map(item => item.totalHadiths),
  );
});

test('normalizes canonical Muslim references and builds the compact crosswalk', () => {
  assert.equal(normalizeMuslimCanonicalNumber('204.01'), '204a');
  assert.equal(normalizeMuslimCanonicalNumber('8'), '8');
  assert.equal(normalizeMuslimCanonicalNumber('204b'), '204b');
  assert.equal(normalizeMuslimCanonicalNumber('0'), undefined);
  const built = buildMuslimCrosswalk({
    hadiths: [
      { arabicnumber: '204.01', reference: { book: 1, hadith: 2 } },
      { arabicnumber: '204.01', reference: { book: 9, hadith: 9 } },
      { arabicnumber: '204.02', reference: { book: 1, hadith: 3 } },
    ],
  });
  assert.deepEqual(built, {
    '204a': { chapterId: 1, localId: 2 },
    '204b': { chapterId: 1, localId: 3 },
  });
  assert.throws(() => buildMuslimCrosswalk({}), /no hadiths array/u);
  assert.throws(() => buildMuslimCrosswalk({ hadiths: [] }), /empty crosswalk/u);
});

test('a book is wrapped in the offline bundle envelope with a crosswalk for Sahih Muslim', () => {
  const bundle = bundleAllHadithBooks('bukhari', raw);
  assert.equal(bundle.version, 1);
  assert.equal(bundle.id, 'all-hadith-books:bukhari');
  assert.deepEqual(bundle.parts.book, raw);
  assert.equal('crosswalk' in bundle.parts, false);
  const muslim = bundleAllHadithBooks('muslim', raw, crosswalk);
  assert.equal(muslim.id, 'all-hadith-books:muslim');
  assert.deepEqual(muslim.parts.crosswalk, crosswalk);
  assert.throws(() => bundleAllHadithBooks('muslim', raw), /needs a non-empty canonical crosswalk/u);
});

test('the gzipped dataset round-trips through the bundle parser', async () => {
  const gzip = gzipAllHadithBooks('muslim', raw, crosswalk);
  const parsed = JSON.parse(gunzipSync(gzip).toString('utf8'));
  const { parseOfflineBundle } = await import('../../dist-test/core/offline-bundle.js');
  const parts = parseOfflineBundle(parsed, 'all-hadith-books:muslim');
  assert.deepEqual(parts.book, raw);
  assert.deepEqual(parts.crosswalk, crosswalk);
});

test('a malformed download is rejected instead of publishing an empty book', () => {
  assert.throws(() => bundleAllHadithBooks('bukhari', null), /not a non-empty JSON array/u);
  assert.throws(() => bundleAllHadithBooks('bukhari', []), /not a non-empty JSON array/u);
  assert.throws(() => bundleAllHadithBooks('bukhari', [null]), /non-object entry/u);
});

test('dataset keys and metadata use the all-hadith-books namespace', () => {
  assert.equal(datasetKeyForCollection('bukhari'), 'all-hadith-books__bukhari');
  const metadata = datasetMetadataForCollection(ALL_HADITH_BOOKS_COLLECTIONS.find(item => item.id === 'bukhari'));
  assert.equal(metadata.providerId, 'all-hadith-books');
  assert.equal(metadata.kind, 'hadith');
  assert.equal(metadata.label, 'Sahih Al-Bukhari');
  assert.deepEqual(metadata.categories, ['hadith']);
  assert.deepEqual(metadata.languages, ['ar', 'en']);
});
