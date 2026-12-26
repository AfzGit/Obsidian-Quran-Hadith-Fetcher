import assert from 'node:assert/strict';
import test from 'node:test';
import type { HttpClient } from '../../core/http.js';
import { AppError } from '../../core/errors.js';
import { AllHadithBooksProvider } from '../../providers/all-hadith-books/provider.js';
import { normalizeAllHadithBooksCanonicalNumber } from '../../providers/all-hadith-books/parser.js';
import { FakeOfflineStore } from './fakes.js';

const BASE = 'https://uthumany.github.io/all-hadith-books/api';
const signal = (): AbortSignal => new AbortController().signal;
const translation = { id: 'en', language: 'en', name: 'English', providerId: 'all-hadith-books' };

function page(offset: number, count = 50): { items: unknown[] } {
  return {
    items: Array.from({ length: count }, (_, index) => {
      const position = offset + index + 1;
      return {
        id: index + 1,
        chapterId: 1,
        arabic: `AR${position}`,
        english: { narrator: `N${position}`, text: `EN${position}` },
      };
    }),
  };
}

function fakeHttp(handler: (url: string) => unknown, calls: string[] = []): HttpClient {
  return {
    getText: async () => { throw new Error('getText should not be used'); },
    getJson: async <T>(url: string) => {
      calls.push(url);
      return { status: 200, json: handler(url) as T, headers: {} };
    },
  };
}

test('All Hadith Books exposes all 17 canonical collections without network', async () => {
  const provider = new AllHadithBooksProvider(fakeHttp(() => { throw new Error('network should not be used'); }), () => false);
  const collections = await provider.listCollections({ signal: signal() });
  assert.equal(collections.length, 17);
  assert.deepEqual(collections.map(item => item.id), [
    'bukhari', 'muslim', 'abudawud', 'tirmidhi', 'nasai', 'ibnmajah', 'malik', 'ahmad', 'darimi',
    'riyadussalihin', 'shamail_muhammadiyah', 'bulugh_almaram', 'aladab_almufrad',
    'mishkat_almasabih', 'nawawi40', 'qudsi40', 'shahwaliullah40',
  ]);
});

test('All Hadith Books defaults to sequential in-book numbering for regular collections', async () => {
  const calls: string[] = [];
  const provider = new AllHadithBooksProvider(fakeHttp(url => {
    assert.equal(url, `${BASE}/bukhari/page/1.json`);
    return page(0);
  }, calls), () => true);
  const result = await provider.fetchHadith(
    { kind: 'hadith', collectionId: 'bukhari', hadithNumber: 8 },
    translation,
    { signal: signal() },
  );
  assert.equal(result.arabic, 'AR8');
  assert.equal(result.english, 'EN8');
  assert.equal(result.englishIsnad, 'N8');
  assert.equal(result.source.sourceUrl, `${BASE}/bukhari.json`);
  assert.deepEqual(calls, [`${BASE}/bukhari/page/1.json`]);
});

test('All Hadith Books rejects out-of-range references and malformed pages as parse misses', async () => {
  const provider = new AllHadithBooksProvider(fakeHttp(url => {
    if (url.endsWith('/page/1.json')) return { items: [] };
    throw new Error(`unexpected URL: ${url}`);
  }));
  await assert.rejects(
    () => provider.fetchHadith({ kind: 'hadith', collectionId: 'bukhari', hadithNumber: 7278 }, translation, { signal: signal() }),
    (error: unknown) => error instanceof AppError && error.kind === 'parse',
  );
  await assert.rejects(
    () => provider.fetchHadith({ kind: 'hadith', collectionId: 'bukhari', hadithNumber: 1 }, translation, { signal: signal() }),
    (error: unknown) => error instanceof AppError && error.kind === 'parse',
  );
  await assert.rejects(
    () => provider.fetchHadith({ kind: 'hadith', collectionId: 'bukhari', hadithNumber: 1 }, { ...translation, providerId: 'other' }, { signal: signal() }),
    (error: unknown) => error instanceof AppError && error.kind === 'validation',
  );
});

test('All Hadith Books resolves canonical Sahih Muslim lettered references through the crosswalk', async () => {
  const calls: string[] = [];
  const provider = new AllHadithBooksProvider(fakeHttp(url => {
    if (url.includes('/eng-muslim.min.json')) {
      return {
        hadiths: [
          { arabicnumber: '204.01', reference: { book: 1, hadith: 2 } },
          { arabicnumber: '204.02', reference: { book: 1, hadith: 3 } },
        ],
      };
    }
    if (url.endsWith('/books/muslim/chapters.json')) {
      return [
        { id: 1, hadithsCount: 50 },
        { id: 2, hadithsCount: 50 },
      ];
    }
    if (url.endsWith('/muslim/page/1.json')) {
      return {
        items: [
          { id: 1, chapterId: 1, arabic: 'AR1', english: { narrator: 'N1', text: 'EN1' } },
          { id: 2, chapterId: 1, arabic: 'AR2', english: { narrator: 'N2', text: 'EN2' } },
          { id: 3, chapterId: 1, arabic: 'AR3', english: { narrator: 'N3', text: 'EN3' } },
        ],
      };
    }
    throw new Error(`unexpected URL: ${url}`);
  }, calls), () => true);

  const first = await provider.fetchHadith({ kind: 'hadith', collectionId: 'muslim', hadithNumber: '204a' }, translation, { signal: signal() });
  assert.equal(first.arabic, 'AR2');
  assert.equal(first.english, 'EN2');
  const second = await provider.fetchHadith({ kind: 'hadith', collectionId: 'muslim', hadithNumber: '204b' }, translation, { signal: signal() });
  assert.equal(second.arabic, 'AR3');
  const bare = await provider.fetchHadith({ kind: 'hadith', collectionId: 'muslim', hadithNumber: '204' }, translation, { signal: signal() });
  assert.equal(bare.arabic, 'AR2');
  await assert.rejects(
    () => provider.fetchHadith({ kind: 'hadith', collectionId: 'muslim', hadithNumber: '204c' }, translation, { signal: signal() }),
    (error: unknown) => error instanceof AppError && error.kind === 'parse',
  );
  assert.equal(calls.filter(url => url.includes('/eng-muslim.min.json')).length, 1);
});

test('All Hadith Books provider numbering skips the Sahih Muslim crosswalk', async () => {
  const calls: string[] = [];
  const provider = new AllHadithBooksProvider(fakeHttp(url => {
    assert.ok(url.endsWith('/muslim/page/1.json'));
    return page(0, 5);
  }, calls), () => false);
  const result = await provider.fetchHadith(
    { kind: 'hadith', collectionId: 'muslim', hadithNumber: 2, referenceSystem: 'provider' },
    translation,
    { signal: signal() },
  );
  assert.equal(result.arabic, 'AR2');
  assert.equal(calls.length, 1);
});

test('All Hadith Books range fetches reuse cached pages and skip the network when cached', async () => {
  let calls = 0;
  const provider = new AllHadithBooksProvider(fakeHttp(url => {
    calls++;
    assert.equal(url, `${BASE}/bukhari/page/1.json`);
    return page(0);
  }), () => true);
  const reference = { kind: 'hadith' as const, collectionId: 'bukhari', hadithNumber: 1, endHadithNumber: 3 };
  const results = await provider.fetchHadithRange(reference, translation, { signal: signal() });
  assert.deepEqual(results.map(item => item.arabic), ['AR1', 'AR2', 'AR3']);
  assert.equal(calls, 1);
  assert.equal(await provider.isRangeCached([reference], 'en'), true);
  await provider.fetchHadithRange(reference, translation, { signal: signal() });
  assert.equal(calls, 1);
});

test('All Hadith Books normalizes canonical numbers and builds resource URLs', async () => {
  assert.equal(normalizeAllHadithBooksCanonicalNumber('204.01'), '204a');
  assert.equal(normalizeAllHadithBooksCanonicalNumber(3098), '3098');
  assert.equal(normalizeAllHadithBooksCanonicalNumber('204b'), '204b');
  assert.equal(normalizeAllHadithBooksCanonicalNumber('0'), undefined);
  const provider = new AllHadithBooksProvider(fakeHttp(() => ({})), () => false);
  assert.equal(
    provider.hadithResourceUrl({ kind: 'hadith', collectionId: 'bukhari', hadithNumber: 1 }),
    `${BASE}/bukhari.json`,
  );
  assert.equal(provider.hadithResourceUrl({ kind: 'hadith', collectionId: 'unknown', hadithNumber: 1 }), undefined);
});

test('All Hadith Books health check uses the books index', async () => {
  const provider = new AllHadithBooksProvider(fakeHttp(url => {
    assert.equal(url, `${BASE}/books.json`);
    return [];
  }), () => false);
  assert.equal((await provider.healthCheck({ signal: signal() })).ok, true);
});

test('All Hadith Books reads installed offline books before the network', async () => {
  const offline = new FakeOfflineStore(new Map([
    ['all-hadith-books:bukhari:book', [
      { id: 1, chapterId: 1, arabic: 'OFF AR1', english: { narrator: 'N1', text: 'OFF EN1' } },
      { id: 2, chapterId: 2, arabic: 'OFF AR2', english: { narrator: 'N2', text: 'OFF EN2' } },
      { id: 3, chapterId: 2, arabic: 'OFF AR3', english: { narrator: 'N3', text: 'OFF EN3' } },
    ]],
  ]));
  const provider = new AllHadithBooksProvider(fakeHttp(() => { throw new Error('network should not be used'); }), () => true, offline);
  const result = await provider.fetchHadith({ kind: 'hadith', collectionId: 'bukhari', hadithNumber: 2 }, translation, { signal: signal() });
  assert.equal(result.arabic, 'OFF AR2');
  assert.equal(result.english, 'OFF EN2');
});

test('All Hadith Books resolves offline Sahih Muslim references through the bundled crosswalk', async () => {
  const offline = new FakeOfflineStore(new Map([
    ['all-hadith-books:muslim:book', [
      { id: 1, chapterId: 1, arabic: 'AR1', english: { narrator: 'N1', text: 'EN1' } },
      { id: 2, chapterId: 1, arabic: 'AR2', english: { narrator: 'N2', text: 'EN2' } },
      { id: 3, chapterId: 2, arabic: 'AR3', english: { narrator: 'N3', text: 'EN3' } },
    ]],
    ['all-hadith-books:muslim:crosswalk', { '204a': { chapterId: 1, localId: 2 }, '204b': { chapterId: 2, localId: 3 } }],
  ]));
  const provider = new AllHadithBooksProvider(fakeHttp(() => { throw new Error('network should not be used'); }), () => false, offline);
  const first = await provider.fetchHadith({ kind: 'hadith', collectionId: 'muslim', hadithNumber: '204a' }, translation, { signal: signal() });
  const second = await provider.fetchHadith({ kind: 'hadith', collectionId: 'muslim', hadithNumber: '204b' }, translation, { signal: signal() });
  assert.equal(first.arabic, 'AR2');
  assert.equal(second.arabic, 'AR3');
  await assert.rejects(
    () => provider.fetchHadith({ kind: 'hadith', collectionId: 'muslim', hadithNumber: '204c' }, translation, { signal: signal() }),
    (error: unknown) => error instanceof AppError && error.kind === 'parse',
  );
});

test('All Hadith Books offline ranges do not require online cache or page loads', async () => {
  const book = Array.from({ length: 205 }, (_, index) => ({
    id: index + 1, chapterId: 1, arabic: `AR${index + 1}`, english: { narrator: '', text: `EN${index + 1}` },
  }));
  const offline = new FakeOfflineStore(new Map([['all-hadith-books:bukhari:book', book]]));
  const provider = new AllHadithBooksProvider(fakeHttp(() => { throw new Error('network should not be used'); }), () => false, offline);
  const results = await provider.fetchHadithRange(
    { kind: 'hadith', collectionId: 'bukhari', hadithNumber: 1, endHadithNumber: 205 },
    translation,
    { signal: signal() },
  );
  assert.equal(results.length, 205);
  assert.equal(results[204]?.arabic, 'AR205');
});
