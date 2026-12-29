import assert from 'node:assert/strict';
import test from 'node:test';
import type { HttpClient } from '../../core/http.js';
import type { HadithProvider } from '../../domain/provider.js';
import { AppError } from '../../core/errors.js';
import type { CacheStore } from '../../core/cache.js';
import { HadithApiProvider } from '../../providers/hadith-api/provider.js';
import { HadithUnlockedProvider } from '../../providers/hadith-unlocked/provider.js';
import { HadithPagesProvider } from '../../providers/hadith-pages/provider.js';
import { SunanIoProvider } from '../../providers/sunan-io/provider.js';
import { AllHadithBooksProvider } from '../../providers/all-hadith-books/provider.js';
import { SunnahComProvider } from '../../providers/sunnahcom/provider.js';
import { resolveLatestSunnahSnapshot } from '../../providers/sunnahcom/release.js';
import { parseHadithUnlockedMcpResponse, parseHadithUnlockedResponse } from '../../providers/hadith-unlocked/parser.js';
import { BookCache } from '../../providers/books.js';
import { numericHadithRange, fetchHadithRangeBatches } from '../../providers/shared.js';
import { OfflineDatabaseRequiredError } from '../../domain/offline.js';
import { FakeOfflineStore } from './fakes.js';

const signal = (): AbortSignal => new AbortController().signal;
const jsonResponse = <T>(json: T): { status: number; json: T; headers: Record<string, string> } => ({ status: 200, json, headers: {} });
const textResponse = (): { status: number; text: string; headers: Record<string, string> } => ({ status: 200, text: '', headers: {} });
const unusedHttp = (): HttpClient => ({
  getText: async () => { throw new Error('getText should not be used'); },
  getJson: async () => { throw new Error('getJson should not be used'); },
});

/* ------------------------------ hadith-api ------------------------------ */

const hadithApiTranslation = { id: 'eng', language: 'en', name: 'English', providerId: 'hadith-api' };

test('hadith-api canonical Muslim source and resource URLs use the resolved provider number', async () => {
  const calls: string[] = [];
  const http: HttpClient = {
    getText: async () => textResponse(),
    getJson: async <T>(url: string) => {
      calls.push(url);
      if (url.endsWith('/editions/eng-muslim.min.json')) return jsonResponse({ hadiths: [{ hadithnumber: 500, arabicnumber: 203 }] } as T);
      if (url.includes('/ara-muslim/500.min.json')) return jsonResponse({ hadiths: [{ hadithnumber: 500, text: 'AR' }] } as T);
      if (url.includes('/eng-muslim/500.min.json')) return jsonResponse({ hadiths: [{ hadithnumber: 500, text: 'EN' }] } as T);
      throw new Error(`unexpected URL: ${url}`);
    },
  };
  const provider = new HadithApiProvider(http, () => false);
  const reference = { kind: 'hadith' as const, collectionId: 'muslim', hadithNumber: 203 };
  // Without a cached crosswalk the canonical number must not be offered as a 404 URL.
  assert.equal(provider.hadithResourceUrl(reference, 'eng'), undefined);
  const result = await provider.fetchHadith(reference, hadithApiTranslation, { signal: signal() });
  const expected = 'https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/eng-muslim/500.min.json';
  assert.equal(result.reference.hadithNumber, 203);
  assert.equal(result.source.sourceUrl, expected);
  assert.equal(provider.hadithResourceUrl(reference, 'eng'), expected);
  assert.equal(
    provider.hadithResourceUrl({ kind: 'hadith', collectionId: 'muslim', hadithNumber: 500, referenceSystem: 'provider' }, 'eng'),
    expected,
  );
  assert.ok(calls.some(url => url.includes('/ara-muslim/500.min.json')));
});

test('hadith-api rebuilds an empty Sahih Muslim crosswalk on a later fetch', async () => {
  let indexCalls = 0;
  let empty = true;
  const http: HttpClient = {
    getText: async () => textResponse(),
    getJson: async <T>(url: string) => {
      if (url.endsWith('/editions/eng-muslim.min.json')) {
        indexCalls++;
        return jsonResponse({ hadiths: empty ? [] : [{ hadithnumber: 500, arabicnumber: '203' }] } as T);
      }
      if (url.includes('/ara-muslim/500.min.json')) return jsonResponse({ hadiths: [{ hadithnumber: 500, text: 'AR' }] } as T);
      if (url.includes('/eng-muslim/500.min.json')) return jsonResponse({ hadiths: [{ hadithnumber: 500, text: 'EN' }] } as T);
      throw new Error(`unexpected URL: ${url}`);
    },
  };
  const provider = new HadithApiProvider(http, () => false);
  const reference = { kind: 'hadith' as const, collectionId: 'muslim', hadithNumber: 203 };
  await assert.rejects(
    () => provider.fetchHadith(reference, hadithApiTranslation, { signal: signal() }),
    (error: unknown) => error instanceof AppError && error.kind === 'parse',
  );
  assert.equal(indexCalls, 1);
  empty = false;
  const result = await provider.fetchHadith(reference, hadithApiTranslation, { signal: signal() });
  assert.equal(result.english, 'EN');
  assert.equal(indexCalls, 2);
});

test('hadith-api reads installed non-English editions and allows long offline ranges', async () => {
  const count = 201;
  const arabic = { hadiths: Array.from({ length: count }, (_, index) => ({ hadithnumber: index + 1, text: `AR${index + 1}`, grades: [] })) };
  const bengali = { hadiths: Array.from({ length: count }, (_, index) => ({ hadithnumber: index + 1, text: `BN${index + 1}`, grades: [] })) };
  const offline = new FakeOfflineStore(new Map([
    ['hadith-api:bukhari:ben:arabic', arabic],
    ['hadith-api:bukhari:ben:translation', bengali],
  ]));
  const provider = new HadithApiProvider(unusedHttp(), () => false, offline);
  const translation = { id: 'ben', language: 'bn', name: 'Bengali', providerId: 'hadith-api' };
  const single = await provider.fetchHadith({ kind: 'hadith', collectionId: 'bukhari', hadithNumber: 1 }, translation, { signal: signal() });
  assert.equal(single.arabic, 'AR1');
  assert.equal(single.english, 'BN1');
  assert.equal(single.reference.hadithNumber, 1);
  assert.equal(single.source.sourceUrl, 'https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/ben-bukhari/1.min.json');
  const range = await provider.fetchHadithRange(
    { kind: 'hadith', collectionId: 'bukhari', hadithNumber: 1, endHadithNumber: count },
    translation,
    { signal: signal() },
  );
  assert.equal(range.length, count);
  assert.equal(range[count - 1]?.arabic, `AR${count}`);
  const installed = new FakeOfflineStore(new Map([
    ['hadith-api:bukhari:ben:arabic', arabic],
    ['hadith-api:bukhari:ben:translation', bengali],
  ]), { deriveInstalledIds: true });
  const fallback = new HadithApiProvider({
    getText: async () => { throw new Error('network unavailable'); },
    getJson: async () => { throw new Error('network unavailable'); },
  }, () => false, installed);
  const translations = await fallback.listTranslations({ signal: signal() });
  assert.ok(translations.some(item => item.id === 'ben' && item.language === 'bn' && item.name === 'Bengali'));
});

test('hadith-api maps Tamil language names and edition codes', async () => {
  const http: HttpClient = {
    getText: async () => textResponse(),
    getJson: async <T>() => jsonResponse({
      bukhari: { collection: [
        { name: 'tam-bukhari', language: 'Tamil' },
        { name: 'ara-bukhari', language: 'Arabic' },
      ] },
    } as T),
  };
  const provider = new HadithApiProvider(http, () => false);
  const translations = await provider.listTranslations({ signal: signal() });
  assert.ok(translations.some(item => item.id === 'tam' && item.language === 'ta' && item.name === 'Tamil'));
  assert.ok(!translations.some(item => item.id === 'ara'));
});

test('hadith-api idle sweep releases indexed offline parts and reversed ranges are rejected', async () => {
  const offline = new FakeOfflineStore(new Map([
    ['hadith-api:bukhari:eng:arabic', { hadiths: [{ hadithnumber: 1, text: 'AR' }] }],
    ['hadith-api:bukhari:eng:translation', { hadiths: [{ hadithnumber: 1, text: 'EN' }] }],
  ]));
  let now = 1_000_000;
  const provider = new HadithApiProvider(unusedHttp(), () => true, offline, undefined, { idleMinutes: () => 5, minEstimatedBytes: 0, now: () => now });
  const reference = { kind: 'hadith' as const, collectionId: 'bukhari', hadithNumber: 1 };
  const result = await provider.fetchHadith(reference, hadithApiTranslation, { signal: signal() });
  assert.equal(result.english, 'EN');
  now += 6 * 60_000;
  assert.equal(provider.sweepIdleBooks(now), 1);
  assert.ok(offline.released.includes('hadith-api:bukhari:eng:arabic'));
  assert.ok(offline.released.includes('hadith-api:bukhari:eng:translation'));
  await assert.rejects(
    () => provider.fetchHadithRange({ ...reference, endHadithNumber: 0 }, hadithApiTranslation, { signal: signal() }),
    (error: unknown) => error instanceof AppError && error.kind === 'validation',
  );
});

test('hadith-api keeps live Muslim callers when another caller cancels the shared crosswalk', async () => {
  let releaseBulk!: () => void; const bulkGate = new Promise<void>(resolve => { releaseBulk = resolve; });
  let markBulkStarted!: () => void; const bulkStarted = new Promise<void>(resolve => { markBulkStarted = resolve; });
  let bulkCalls = 0;
  const http: HttpClient = {
    getText: async () => textResponse(),
    getJson: async <T>(url: string) => {
      if (url.endsWith('/editions/eng-muslim.min.json')) {
        bulkCalls++;
        markBulkStarted();
        await bulkGate;
        return jsonResponse({ hadiths: [
          { hadithnumber: 501, arabicnumber: '204.1' },
          { hadithnumber: 502, arabicnumber: '204.2' },
        ] } as T);
      }
      const number = url.includes('/501') ? 501 : 502;
      if (url.includes('/ara-muslim/') || url.includes('/eng-muslim/')) {
        return jsonResponse({ hadiths: [{ hadithnumber: number, text: `EN${number}` }] } as T);
      }
      throw new Error(`unexpected URL: ${url}`);
    },
  };
  const provider = new HadithApiProvider(http, () => true);
  const firstAbort = new AbortController(), secondAbort = new AbortController();
  const first = provider.fetchHadith({ kind: 'hadith', collectionId: 'muslim', hadithNumber: '204a' }, hadithApiTranslation, { signal: firstAbort.signal });
  const second = provider.fetchHadith({ kind: 'hadith', collectionId: 'muslim', hadithNumber: '204b' }, hadithApiTranslation, { signal: secondAbort.signal });
  await bulkStarted;
  await new Promise(resolve => setImmediate(resolve));
  firstAbort.abort();
  await assert.rejects(first, (error: unknown) => error instanceof AppError && error.kind === 'cancelled');
  releaseBulk();
  const result = await second;
  assert.equal(result.english, 'EN502');
  assert.equal(secondAbort.signal.aborted, false);
  assert.equal(bulkCalls, 1);
});

test('hadith-api does not retain the Muslim crosswalk when caching is disabled', async () => {
  let bulkCalls = 0;
  const http: HttpClient = {
    getText: async () => textResponse(),
    getJson: async <T>(url: string) => {
      if (url.endsWith('/editions/eng-muslim.min.json')) {
        bulkCalls++;
        return jsonResponse({ hadiths: [
          { hadithnumber: 501, arabicnumber: '204.1' },
          { hadithnumber: 502, arabicnumber: '204.2' },
        ] } as T);
      }
      const number = url.includes('/501') ? 501 : 502;
      return jsonResponse({ hadiths: [{ hadithnumber: number, text: `EN${number}` }] } as T);
    },
  };
  const provider = new HadithApiProvider(http, () => false);
  const first = await provider.fetchHadith({ kind: 'hadith', collectionId: 'muslim', hadithNumber: '204a' }, hadithApiTranslation, { signal: signal() });
  const second = await provider.fetchHadith({ kind: 'hadith', collectionId: 'muslim', hadithNumber: '204b' }, hadithApiTranslation, { signal: signal() });
  assert.equal(first.english, 'EN501');
  assert.equal(second.english, 'EN502');
  assert.equal(bulkCalls, 2);
});

/* --------------------------- hadith-unlocked --------------------------- */

const unlockedCollection = { id: 'bukhari', name: 'Sahih Al-Bukhari', providerId: 'hadith-unlocked' };
const unlockedTranslation = { id: 'en', language: 'en', name: 'English', providerId: 'hadith-unlocked' };

test('Hadith Unlocked rejects an Arabic-only chain as an English isnad', () => {
  const result = parseHadithUnlockedResponse(
    [{ ref: 'adab:1', num: '1', body: 'AR', body_en: 'EN', chain: 'حَدَّثَنَا سُفْيَانُ' }],
    { kind: 'hadith', collectionId: 'adab', hadithNumber: 1 },
    { id: 'adab', name: 'Al-Adab Al-Mufrad', providerId: 'hadith-unlocked' },
    'https://hadithunlocked.com/adab:1',
  );
  assert.equal(result.englishIsnad, undefined);
  assert.equal(result.arabicIsnad, 'حَدَّثَنَا سُفْيَانُ');
});

test('Hadith Unlocked never returns an arbitrary first record or a record from another collection', () => {
  const collection = { id: 'bukhari', name: 'Sahih Al-Bukhari', providerId: 'hadith-unlocked' };
  const wrongNumber = parseHadithUnlockedResponse(
    [{ ref: 'bukhari:2', num: '2', body: 'WRONG AR', body_en: 'WRONG EN' }],
    { kind: 'hadith', collectionId: 'bukhari', hadithNumber: 1 },
    collection,
    'https://hadithunlocked.com/bukhari:1',
  );
  assert.equal(wrongNumber.arabic, undefined);
  assert.equal(wrongNumber.english, undefined);
  const wrongCollection = parseHadithUnlockedResponse(
    [{ ref: 'muslim:1', num: '1', body: 'WRONG AR', body_en: 'WRONG EN' }],
    { kind: 'hadith', collectionId: 'bukhari', hadithNumber: 1 },
    collection,
    'https://hadithunlocked.com/bukhari:1',
  );
  assert.equal(wrongCollection.english, undefined);
});

test('Hadith Unlocked validates MCP requested and record references', () => {
  const reference = { kind: 'hadith' as const, collectionId: 'bukhari', hadithNumber: 1 };
  const make = (requested: string | undefined, recordReference: string, body: string) => ({
    jsonrpc: '2.0', id: 1,
    result: { structuredContent: {
      ...(requested !== undefined ? { requested_reference: requested } : {}),
      records: [{ reference: recordReference, number: '1', english: { body } }],
    } },
  });
  const wrongRequested = parseHadithUnlockedMcpResponse(make('muslim:1', 'bukhari:1', 'BODY'), reference, unlockedCollection, 'url');
  assert.equal(wrongRequested.english, undefined);
  const wrongRecord = parseHadithUnlockedMcpResponse(make(undefined, 'muslim:1', 'BODY'), reference, unlockedCollection, 'url');
  assert.equal(wrongRecord.english, undefined);
  const right = parseHadithUnlockedMcpResponse(make('bukhari:1', 'bukhari:1', 'BODY'), reference, unlockedCollection, 'url');
  assert.equal(right.english, 'BODY');
});

test('Hadith Unlocked accepts a lettered redirect record for a requested numeric reference', () => {
  const make = (collectionId: string, requested: string, recordReference: string) => ({
    jsonrpc: '2.0', id: 1,
    result: { structuredContent: {
      requested_reference: requested,
      records: [{ reference: recordReference, number: recordReference.split(':')[1], english: { body: 'BODY' } }],
    } },
  });
  for (const [collectionId, name] of [['riyad', 'Riyad As-Salihin'], ['ibnrajab50', "Jami' Al-Ulum wal-Hikam"]] as const) {
    const reference = { kind: 'hadith' as const, collectionId, hadithNumber: 44 };
    const collection = { id: collectionId, name, providerId: 'hadith-unlocked' };
    const result = parseHadithUnlockedMcpResponse(make(collectionId, `${collectionId}:44`, `${collectionId}:44a`), reference, collection, 'url');
    assert.equal(result.english, 'BODY');
    assert.equal(result.reference.hadithNumber, '44a');
    const wrongBase = parseHadithUnlockedMcpResponse(make(collectionId, `${collectionId}:44`, `${collectionId}:45a`), reference, collection, 'url');
    assert.equal(wrongBase.english, undefined);
  }
});

test('Hadith Unlocked accepts a suffixed MCP record when the record reference is absent', () => {
  const raw = {
    jsonrpc: '2.0', id: 1,
    result: { structuredContent: {
      requested_reference: 'riyad:44',
      records: [{ number: '44a', english: { body: 'BODY' } }],
    } },
  };
  const reference = { kind: 'hadith' as const, collectionId: 'riyad', hadithNumber: 44 };
  const collection = { id: 'riyad', name: 'Riyad As-Salihin', providerId: 'hadith-unlocked' };
  const result = parseHadithUnlockedMcpResponse(raw, reference, collection, 'url');
  assert.equal(result.english, 'BODY');
  assert.equal(result.reference.hadithNumber, '44a');
});

test('Hadith Unlocked offline bare numbers fall back to the first suffixed entry', async () => {
  const book = {
    book: { alias: 'adab' },
    entries: [
      { ref: 'adab:270b', num: '270b', body: 'B AR', body_en: 'B EN' },
      { ref: 'adab:270a', num: '270a', body: 'A AR', body_en: 'A EN' },
    ],
  };
  const offline = new FakeOfflineStore(new Map([['hadith-unlocked:adab:book', book]]));
  const provider = new HadithUnlockedProvider(unusedHttp(), () => false, offline);
  const result = await provider.fetchHadith({ kind: 'hadith', collectionId: 'adab', hadithNumber: 270 }, unlockedTranslation, { signal: signal() });
  assert.equal(result.english, 'A EN');
  assert.equal(result.reference.hadithNumber, '270a');
});

test('Hadith Unlocked scopes section fallback to avoid book-wide collisions', () => {
  const raw = {
    book: { alias: 'adab' },
    entries: [
      { num: '1', h1: '1.00', h2: '1.00', body: 'ONE AR', body_en: 'ONE EN' },
      { num: '3', h1: '1.00', h2: '2.00', body: 'THREE AR', body_en: 'THREE EN' },
      { num: '1-2', h1: '1.00', h2: '2.00', body: 'HYPHEN AR', body_en: 'HYPHEN EN' },
    ],
  };
  const result = parseHadithUnlockedResponse(
    raw,
    { kind: 'hadith', collectionId: 'adab', hadithNumber: 2 },
    { id: 'adab', name: 'Al-Adab Al-Mufrad', providerId: 'hadith-unlocked' },
    'https://hadithunlocked.com/adab:2',
  );
  assert.equal(result.english, undefined);
});

test('Hadith Unlocked rejects reversed ranges', async () => {
  const provider = new HadithUnlockedProvider(unusedHttp(), () => false);
  await assert.rejects(
    () => provider.fetchHadithRange({ kind: 'hadith', collectionId: 'adab', hadithNumber: 3, endHadithNumber: 2 }, unlockedTranslation, { signal: signal() }),
    (error: unknown) => error instanceof AppError && error.kind === 'validation',
  );
});

/* ----------------------------- hadith-pages ----------------------------- */

const pagesTranslation = { id: 'en', language: 'en', name: 'English', providerId: 'hadith-pages' };

test('hadith-pages rejects lettered references before using the network', async () => {
  let calls = 0;
  const http: HttpClient = {
    getText: async () => textResponse(),
    getJson: async <T>() => { calls++; return jsonResponse({} as T); },
  };
  const provider = new HadithPagesProvider(http, () => false);
  await assert.rejects(
    () => provider.fetchHadith({ kind: 'hadith', collectionId: 'muslim', hadithNumber: '204a' }, pagesTranslation, { signal: signal() }),
    (error: unknown) => error instanceof AppError && error.kind === 'parse' && /numeric/iu.test(error.message),
  );
  assert.equal(calls, 0);
});

test('hadith-pages rejects mismatched ids, maps HTTP 400 to parse misses, and keeps numeric Muslim results', async () => {
  let calls = 0;
  const http: HttpClient = {
    getText: async () => textResponse(),
    getJson: async <T>(url: string) => {
      calls++;
      if (url.endsWith('/bukhari/204')) return jsonResponse({ id: 205, hadith_english: 'WRONG' } as T);
      if (url.endsWith('/bukhari/205')) return jsonResponse({ id: 205, header: 'Narrated X:', hadith_english: 'RIGHT' } as T);
      if (url.endsWith('/muslim/204')) return jsonResponse({ id: 204, hadith_english: 'MUSLIM' } as T);
      if (url.endsWith('/bukhari/300') || url.endsWith('/bukhari/301')) {
        const error = new AppError('HTTP Code 400', 'http', 400);
        error.responseBody = 'Requested number is out of range.';
        throw error;
      }
      throw new Error(`unexpected URL: ${url}`);
    },
  };
  const provider = new HadithPagesProvider(http, () => false);
  await assert.rejects(
    () => provider.fetchHadith({ kind: 'hadith', collectionId: 'bukhari', hadithNumber: 204 }, pagesTranslation, { signal: signal() }),
    (error: unknown) => error instanceof AppError && error.kind === 'parse',
  );
  const matching = await provider.fetchHadith({ kind: 'hadith', collectionId: 'bukhari', hadithNumber: 205 }, pagesTranslation, { signal: signal() });
  assert.equal(matching.reference.hadithNumber, 205);
  assert.equal(matching.english, 'RIGHT');
  const muslim = await provider.fetchHadith({ kind: 'hadith', collectionId: 'muslim', hadithNumber: 204 }, pagesTranslation, { signal: signal() });
  assert.equal(muslim.reference.hadithNumber, 204);
  assert.equal(muslim.english, 'MUSLIM');
  await assert.rejects(
    () => provider.fetchHadith({ kind: 'hadith', collectionId: 'bukhari', hadithNumber: 300 }, pagesTranslation, { signal: signal() }),
    (error: unknown) => error instanceof AppError && error.kind === 'parse' && error.status === 400
      && error.responseBody === 'Requested number is out of range.' && /out of range/iu.test(error.userMessage),
  );
  await assert.rejects(
    () => provider.fetchHadithRange({ kind: 'hadith', collectionId: 'bukhari', hadithNumber: 300, endHadithNumber: 301 }, pagesTranslation, { signal: signal() }),
    (error: unknown) => error instanceof AppError && error.kind === 'parse',
  );
  assert.ok(calls >= 5);
});

/* ------------------------------ Sunnah.com ------------------------------ */

const sunnahTranslation = { id: 'en', language: 'en', name: 'English', providerId: 'sunnahcom' };
function sunnahOffline(values = new Map<string, unknown>()): FakeOfflineStore {
  return new FakeOfflineStore(values, { deriveInstalledIds: true, revision: 'install-1' });
}
function sunnahRow(number: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    collection: 'muslim', bookNumber: '1', hadithNumber: number,
    englishBabName: 'Chapter: Faith', arabicBabName: 'باب',
    arabicText: '[matn]Arabic text[/matn]',
    englishText: 'English text',
    englishgrade1: '',
    ...overrides,
  };
}

test('Sunnah.com rethrows snapshot and provider cancellation', async () => {
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(
    () => resolveLatestSunnahSnapshot(undefined, abort.signal),
    (error: unknown) => error instanceof AppError && error.kind === 'cancelled',
  );
  const cancelledHttp: HttpClient = {
    getText: async () => textResponse(),
    getJson: async () => { throw new AppError('Operation cancelled.', 'cancelled'); },
  };
  await assert.rejects(
    () => resolveLatestSunnahSnapshot(cancelledHttp, signal()),
    (error: unknown) => error instanceof AppError && error.kind === 'cancelled',
  );
  const provider = new SunnahComProvider(sunnahOffline());
  await assert.rejects(
    () => provider.fetchHadith({ kind: 'hadith', collectionId: 'bukhari', hadithNumber: 1 }, sunnahTranslation, { signal: abort.signal }),
    (error: unknown) => error instanceof AppError && error.kind === 'cancelled',
  );
  const smartCancelled = new SunnahComProvider(sunnahOffline(), undefined, async () => {
    throw new AppError('Operation cancelled.', 'cancelled');
  });
  await assert.rejects(
    () => smartCancelled.fetchHadith({ kind: 'hadith', collectionId: 'bukhari', hadithNumber: 1 }, sunnahTranslation, { signal: signal() }),
    (error: unknown) => error instanceof AppError && error.kind === 'cancelled',
  );
});

test('Sunnah.com drops a removed cached book, releases its part, and asks for download', async () => {
  const offline = sunnahOffline(new Map([['sunnahcom:muslim:book', [sunnahRow('1')]]]));
  const provider = new SunnahComProvider(offline);
  const reference = { kind: 'hadith' as const, collectionId: 'muslim', hadithNumber: 1 };
  await provider.fetchHadith(reference, sunnahTranslation, { signal: signal() });
  offline.revisionValue = null;
  await assert.rejects(
    () => provider.fetchHadith(reference, sunnahTranslation, { signal: signal() }),
    (error: unknown) => error instanceof OfflineDatabaseRequiredError,
  );
  assert.ok(offline.released.includes('sunnahcom:muslim:book'));
});

test('Sunnah.com rejects blank rows as parse misses', async () => {
  const offline = sunnahOffline(new Map([['sunnahcom:muslim:book', [sunnahRow('1', { arabicText: '', englishText: '' })]]]));
  const provider = new SunnahComProvider(offline);
  await assert.rejects(
    () => provider.fetchHadith({ kind: 'hadith', collectionId: 'muslim', hadithNumber: 1 }, sunnahTranslation, { signal: signal() }),
    (error: unknown) => error instanceof AppError && error.kind === 'parse',
  );
});

test('Sunnah.com scans all rows, merges installed books, and forgets removed languages', async () => {
  const rows = Array.from({ length: 30 }, (_, index) => sunnahRow(String(index + 1), index === 29
    ? { urduBabName: 'باب', urduText: 'اردو', urdugrade1: '' }
    : {}));
  const values = new Map<string, unknown>([
    ['sunnahcom:bukhari:book', rows],
    ['sunnahcom:muslim:book', [sunnahRow('1', { urduBabName: 'باب', urduText: 'اردو', urdugrade1: '' })]],
  ]);
  const offline = sunnahOffline(values);
  const provider = new SunnahComProvider(offline);
  assert.deepEqual((await provider.listTranslations({ signal: signal() })).map(item => item.id), ['en', 'ur']);
  values.delete('sunnahcom:muslim:book');
  assert.deepEqual((await provider.listTranslations({ signal: signal() })).map(item => item.id), ['en', 'ur']);
  values.delete('sunnahcom:bukhari:book');
  assert.deepEqual((await provider.listTranslations({ signal: signal() })).map(item => item.id), ['en']);
});

test('Sunnah.com honors cacheEnabled false', async () => {
  const offline = sunnahOffline(new Map([['sunnahcom:muslim:book', [sunnahRow('1')]]]));
  const provider = new SunnahComProvider(offline, undefined, undefined, undefined, () => false);
  const reference = { kind: 'hadith' as const, collectionId: 'muslim', hadithNumber: 1 };
  await provider.fetchHadith(reference, sunnahTranslation, { signal: signal() });
  await provider.fetchHadith(reference, sunnahTranslation, { signal: signal() });
  assert.equal(offline.reads, 2);
});

/* ------------------------------- Sunan.io ------------------------------- */

function sunanHttp(handler: (body: Record<string, unknown>) => unknown, calls: Array<Record<string, unknown>> = []): HttpClient {
  return {
    getText: async () => textResponse(),
    getJson: async <T>() => { throw new Error('getJson should not be used'); },
    postJson: async <T>(_url: string, body: unknown) => {
      const record = body as Record<string, unknown>;
      calls.push(record);
      return jsonResponse(handler(record) as T);
    },
  };
}
const sunanTranslation = { id: 'en', language: 'en', name: 'English', providerId: 'sunan-io' };

test('Sunan.io rejects a search result whose number does not match the requested reference', async () => {
  let detailCalls = 0;
  const provider = new SunanIoProvider(sunanHttp(body => {
    if (body.op === 'number_search') return { items: [{ id: 111, number: '1', printedNumbers: [{ number: '1' }] }] };
    detailCalls++;
    return {};
  }), () => false);
  await assert.rejects(
    () => provider.fetchHadith({ kind: 'hadith', collectionId: 'bukhari', hadithNumber: 2 }, sunanTranslation, { signal: signal() }),
    (error: unknown) => error instanceof AppError && error.kind === 'parse',
  );
  assert.equal(detailCalls, 0);
});

test('Sunan.io validates live-shaped printed and harf search positions', async () => {
  const calls: Array<Record<string, unknown>> = [];
  const provider = new SunanIoProvider(sunanHttp(body => {
    if (body.op === 'number_search') {
      if (body.numbering === 'harf') return { items: [{ id: 5, number: '204', harfNumber: '204' }] };
      return { items: [
        { id: 1, number: '204a', printedNumbers: [{ number: '204a' }] },
        { id: 2, number: '204b', printedNumbers: [{ number: '204b' }] },
      ] };
    }
    if (body.op === 'hadith') return { text: 'AR', entry: {} };
    if (body.op === 'content_translations') return [{ text: 'EN' }];
    throw new Error(`unexpected body: ${JSON.stringify(body)}`);
  }, calls), () => false);
  const lettered = await provider.fetchHadith({ kind: 'hadith', collectionId: 'muslim', hadithNumber: '204b' }, sunanTranslation, { signal: signal() });
  assert.equal(lettered.source.sourceUrl, 'https://sunan.io/en/book/sahih-muslim/text/2');
  const harf = await provider.fetchHadith(
    { kind: 'hadith', collectionId: 'muslim', hadithNumber: '204', referenceSystem: 'provider' },
    sunanTranslation,
    { signal: signal() },
  );
  assert.match(harf.source.sourceUrl, /\/text\/5$/u);
  assert.ok(calls.some(body => body.op === 'number_search' && body.numbering === 'harf'));
  const wrongLetter = new SunanIoProvider(sunanHttp(body => {
    if (body.op === 'number_search') return { items: [
      { id: 1, printedNumbers: [{ number: '204a' }] },
      { id: 2, printedNumbers: [{ number: '204c' }] },
    ] };
    throw new Error('detail should not be called');
  }), () => false);
  await assert.rejects(
    () => wrongLetter.fetchHadith({ kind: 'hadith', collectionId: 'muslim', hadithNumber: '204b' }, sunanTranslation, { signal: signal() }),
    (error: unknown) => error instanceof AppError && error.kind === 'parse',
  );
});

test('Sunan.io accepts live combined printed numbers and harf numbering with a different printed number', async () => {
  const provider = new SunanIoProvider(sunanHttp(body => {
    if (body.op === 'number_search') {
      if (body.bookId === 7) return { items: [{ id: 20614, number: '5 / 2', harfNumber: '1', printedNumbers: [{ number: '5 / 2' }] }] };
      return { items: [{ id: 63739, number: '1 / 1', harfNumber: '1', printedNumbers: [{ number: '1 / 1' }] }] };
    }
    if (body.op === 'hadith') return { text: 'AR', entry: {} };
    if (body.op === 'content_translations') return [{ text: 'EN' }];
    throw new Error(`unexpected body: ${JSON.stringify(body)}`);
  }), () => false);
  const nasai = await provider.fetchHadith({ kind: 'hadith', collectionId: 'nasai', hadithNumber: 1 }, sunanTranslation, { signal: signal() });
  assert.match(nasai.source.sourceUrl, /\/text\/63739$/u);
  const malik = await provider.fetchHadith({ kind: 'hadith', collectionId: 'malik', hadithNumber: 1 }, sunanTranslation, { signal: signal() });
  assert.match(malik.source.sourceUrl, /\/text\/20614$/u);
});

test('Sunan.io rejects a search result whose only number fields are malformed', async () => {
  let detailCalls = 0;
  const provider = new SunanIoProvider(sunanHttp(body => {
    if (body.op === 'number_search') return { items: [{ id: 999, number: '999', printedNumbers: [{ number: 'garbage' }] }] };
    detailCalls++;
    return {};
  }), () => false);
  await assert.rejects(
    () => provider.fetchHadith({ kind: 'hadith', collectionId: 'bukhari', hadithNumber: 1 }, sunanTranslation, { signal: signal() }),
    (error: unknown) => error instanceof AppError && error.kind === 'parse',
  );
  assert.equal(detailCalls, 0);
});

test('Sunan.io caches number searches in a bounded session cache only when caching is enabled', async () => {
  const missCache: CacheStore = {
    get: async () => null,
    set: async () => {},
    delete: async () => {},
    clear: async () => {},
  };
  let searches = 0;
  const handler = (body: Record<string, unknown>): unknown => {
    if (body.op === 'number_search') { searches++; return { items: [{ id: 55, number: '1', printedNumbers: [{ number: '1' }] }] }; }
    if (body.op === 'hadith') return { text: 'AR' };
    if (body.op === 'content_translations') return [{ text: 'EN' }];
    throw new Error('unexpected body');
  };
  const cached = new SunanIoProvider(sunanHttp(handler), () => true, missCache);
  const reference = { kind: 'hadith' as const, collectionId: 'bukhari', hadithNumber: 1 };
  await cached.fetchHadith(reference, sunanTranslation, { signal: signal() });
  await cached.fetchHadith(reference, sunanTranslation, { signal: signal() });
  assert.equal(searches, 1);
  searches = 0;
  const uncached = new SunanIoProvider(sunanHttp(handler), () => false, missCache);
  await uncached.fetchHadith(reference, sunanTranslation, { signal: signal() });
  await uncached.fetchHadith(reference, sunanTranslation, { signal: signal() });
  assert.equal(searches, 2);
});

/* ------------------------ All Hadith Books / helpers ------------------------ */

test('All Hadith Books idle sweep releases a cached offline book', async () => {
  const offline = new FakeOfflineStore(new Map([
    ['all-hadith-books:bukhari:book', [
      { id: 1, chapterId: 1, arabic: 'AR1', english: { narrator: 'N1', text: 'EN1' } },
    ]],
  ]));
  let now = 1_000_000;
  const provider = new AllHadithBooksProvider(unusedHttp(), () => true, offline, undefined, { idleMinutes: () => 5, minEstimatedBytes: 0, now: () => now });
  const result = await provider.fetchHadith(
    { kind: 'hadith', collectionId: 'bukhari', hadithNumber: 1 },
    { id: 'en', language: 'en', name: 'English', providerId: 'all-hadith-books' },
    { signal: signal() },
  );
  assert.equal(result.english, 'EN1');
  now += 6 * 60_000;
  assert.equal(provider.sweepIdleBooks(now), 1);
  assert.deepEqual(offline.released, ['all-hadith-books:bukhari:book']);
});

test('All Hadith Books keeps live Muslim callers when another caller cancels the shared crosswalk', async () => {
  let releaseBulk!: () => void; const bulkGate = new Promise<void>(resolve => { releaseBulk = resolve; });
  let markBulkStarted!: () => void; const bulkStarted = new Promise<void>(resolve => { markBulkStarted = resolve; });
  const http: HttpClient = {
    getText: async () => textResponse(),
    getJson: async <T>() => {
      markBulkStarted();
      await bulkGate;
      return jsonResponse({ hadiths: [
        { arabicnumber: '204.1', reference: { book: 1, hadith: 1 } },
        { arabicnumber: '204.2', reference: { book: 1, hadith: 2 } },
      ] } as T);
    },
  };
  const offline = new FakeOfflineStore(new Map([
    ['all-hadith-books:muslim:book', [
      { id: 1, chapterId: 1, arabic: 'AR1', english: { narrator: 'N1', text: 'EN1' } },
      { id: 2, chapterId: 1, arabic: 'AR2', english: { narrator: 'N2', text: 'EN2' } },
    ]],
  ]));
  const provider = new AllHadithBooksProvider(http, () => true, offline);
  const translation = { id: 'en', language: 'en', name: 'English', providerId: 'all-hadith-books' };
  const firstAbort = new AbortController(), secondAbort = new AbortController();
  const first = provider.fetchHadith({ kind: 'hadith', collectionId: 'muslim', hadithNumber: '204a' }, translation, { signal: firstAbort.signal });
  const second = provider.fetchHadith({ kind: 'hadith', collectionId: 'muslim', hadithNumber: '204b' }, translation, { signal: secondAbort.signal });
  await bulkStarted;
  await new Promise(resolve => setImmediate(resolve));
  firstAbort.abort();
  await assert.rejects(first, (error: unknown) => error instanceof AppError && error.kind === 'cancelled');
  releaseBulk();
  const result = await second;
  assert.equal(result.english, 'EN2');
  assert.equal(secondAbort.signal.aborted, false);
});

test('BookCache evict/clear release parts and clean accounting', () => {
  const released: string[] = [];
  const cache = new BookCache<number>(id => released.push(id), 1);
  cache.remember('a', { value: 1 });
  cache.rememberIndex('a', { source: 'a' }, 1, 10);
  cache.remember('b', { value: 2 });
  assert.deepEqual(released, ['a']);
  assert.equal(cache.get('a'), undefined);
  assert.equal(cache.indexes.has('a'), false);
  cache.rememberIndex('b', { source: 'b' }, 2, 10);
  cache.drop('b');
  assert.equal(cache.books.has('b'), false);
  assert.equal(cache.indexes.has('b'), false);
  cache.drop('b');
  assert.deepEqual(released, ['a']);
  const clearing = new BookCache<number>(id => released.push(id), 2);
  clearing.remember('x', {});
  clearing.rememberIndex('x', {}, 1, 1);
  clearing.remember('y', {});
  clearing.rememberIndex('y', {}, 2, 1);
  clearing.clear();
  assert.deepEqual(released.sort(), ['a', 'x', 'y']);
  assert.equal(clearing.books.size, 0);
  assert.equal(clearing.indexes.size, 0);
});

test('shared numericHadithRange rejects reversed ranges and batching validates order', async () => {
  assert.throws(
    () => numericHadithRange({ kind: 'hadith', collectionId: 'bukhari', hadithNumber: 2, endHadithNumber: 1 }, true),
    (error: unknown) => error instanceof AppError && error.kind === 'validation',
  );
  let calls = 0;
  const provider: HadithProvider = {
    metadata: { id: 'fake', name: 'Fake', kind: 'hadith', baseUrl: 'https://example.invalid', projectUrl: 'https://example.invalid' },
    capabilities: { arabicText: true, englishTranslation: true, multipleTranslations: false, collectionListing: true, rangeRetrieval: true, grading: false, metadata: false, directSourceUrls: false, search: false },
    listCollections: async () => [],
    listTranslations: async () => [],
    fetchHadith: async () => { calls++; throw new Error('should not be called'); },
    fetchHadithRange: async () => [],
    healthCheck: async () => ({ providerId: 'fake', ok: true, latencyMs: 0 }),
  };
  await assert.rejects(
    () => fetchHadithRangeBatches(
      provider,
      { kind: 'hadith', collectionId: 'bukhari', hadithNumber: 2, endHadithNumber: 1 },
      { id: 'en', language: 'en', name: 'English', providerId: 'fake' },
      { signal: signal() },
    ),
    (error: unknown) => error instanceof AppError && error.kind === 'validation',
  );
  assert.equal(calls, 0);
});