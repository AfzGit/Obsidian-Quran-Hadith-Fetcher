import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import test from 'node:test';
import {
  HADITH_UNLOCKED_COLLECTIONS,
  bundleHadithUnlockedBook,
  datasetKeyForCollection,
  datasetMetadataForCollection,
  gzipHadithUnlockedBook,
} from './hadith-unlocked-datasets.mjs';

const raw = {
  book: { alias: 'adab', name_en: 'al-Adab al-Mufrad' },
  entries: [{ num: '1', h1: '1.00', h2: '1.00', body: 'AR', body_en: 'EN' }],
};

test('the staged collection list matches the provider list', async () => {
  const { HADITH_UNLOCKED_COLLECTIONS: provider } = await import('../../dist-test/providers/hadith-unlocked/collections.js');
  assert.deepEqual(
    HADITH_UNLOCKED_COLLECTIONS.map(item => item.id),
    provider.map(item => item.id),
  );
  assert.deepEqual(
    HADITH_UNLOCKED_COLLECTIONS.map(item => item.name),
    provider.map(item => item.name),
  );
});

test('a book is wrapped in the offline bundle envelope', () => {
  const bundle = bundleHadithUnlockedBook('adab', raw);
  assert.equal(bundle.version, 1);
  assert.equal(bundle.id, 'hadith-unlocked:adab');
  assert.deepEqual(bundle.parts.book, raw);
});

test('the gzipped dataset round-trips through the bundle parser', async () => {
  const gzip = gzipHadithUnlockedBook('adab', raw);
  const parsed = JSON.parse(gunzipSync(gzip).toString('utf8'));
  const { parseOfflineBundle } = await import('../../dist-test/core/offline-bundle.js');
  const parts = parseOfflineBundle(parsed, 'hadith-unlocked:adab');
  assert.deepEqual(parts.book, raw);
});

test('a malformed download is rejected instead of publishing an empty book', () => {
  assert.throws(() => bundleHadithUnlockedBook('adab', null), /not a JSON object/u);
  assert.throws(() => bundleHadithUnlockedBook('adab', { entries: [] }), /no book metadata/u);
  assert.throws(() => bundleHadithUnlockedBook('adab', { book: {} }), /no entries/u);
  assert.throws(() => bundleHadithUnlockedBook('adab', { book: {}, entries: [] }), /no entries/u);
});

test('dataset keys and metadata use the hadith-unlocked namespace', () => {
  assert.equal(datasetKeyForCollection('lulu-marjan'), 'hadith-unlocked__lulu-marjan');
  const metadata = datasetMetadataForCollection(HADITH_UNLOCKED_COLLECTIONS.find(item => item.id === 'adab'));
  assert.equal(metadata.providerId, 'hadith-unlocked');
  assert.equal(metadata.kind, 'hadith');
  assert.equal(metadata.label, 'Al-Adab Al-Mufrad');
  assert.deepEqual(metadata.categories, ['hadith']);
  assert.deepEqual(metadata.languages, ['ar', 'en']);
});
