import assert from 'node:assert/strict';
import test from 'node:test';
import type { HttpClient } from '../../core/http.js';
import { AppError } from '../../core/errors.js';
import { MemoryCacheStore, makeCacheKey } from '../../core/cache.js';
import type { Ayah, QuranReference, QuranResult, TafsirDefinition, TranslationDefinition } from '../../domain/models.js';
import type { OfflineDatabaseStore } from '../../domain/offline.js';
import { FakeOfflineStore } from './fakes.js';
import { TanzilProvider } from '../../providers/tanzil/provider.js';
import { parseTanzilRaw } from '../../providers/tanzil/parser.js';
import { QuranpediaProvider } from '../../providers/quranpedia/provider.js';
import { QuranEncProvider } from '../../providers/quranenc/provider.js';
import { UmmahApiQuranProvider } from '../../providers/ummahapi/provider.js';
import { AlQuranCloudProvider } from '../../providers/alquran-cloud/provider.js';
import { QuranApiProvider } from '../../providers/quran-api/provider.js';
import { QuranProjectProvider } from '../../providers/quran-project/provider.js';
import { QuranUnlockedProvider } from '../../providers/quran-unlocked/provider.js';
import { Spa5kTafsirProvider } from '../../providers/tafsir-spa5k/provider.js';
import { UmmahApiTafsirProvider } from '../../providers/tafsir-ummahapi/provider.js';

const signal = (): AbortSignal => new AbortController().signal;
const ref = (surah: number, startAyah: number, endAyah: number): QuranReference => ({ kind: 'quran', surah, startAyah, endAyah });
const translation = (providerId: string, id = 'en', language = 'en', name = 'English'): TranslationDefinition => ({ id, language, name, providerId });
const json = <T>(value: T, status = 200): { status: number; json: T; headers: Record<string, string> } => ({ status, json: value, headers: {} });
const noText = async (): Promise<never> => { throw new Error('getText should not be used'); };
const flush = async (count = 12): Promise<void> => { for (let index = 0; index < count; index++) await Promise.resolve(); };
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

test('Quranpedia shares a whole-surah request across concurrent ranges and reports each caller separately', async () => {
  const gate = deferred();
  let calls = 0;
  const http: HttpClient = {
    getText: noText,
    getJson: async <T>(url: string) => {
      calls++;
      await gate.promise;
      const value = url.includes('/translation/')
        ? [{ ayah_number: 1, translation_text: 'EN1' }, { ayah_number: 2, translation_text: 'EN2' }]
        : [{ number: 1, text: 'AR1' }, { number: 2, text: 'AR2' }];
      return json(value as T);
    },
  };
  const provider = new QuranpediaProvider(http, () => false);
  const events1: Array<{ ayah: number; source: string }> = [];
  const events2: Array<{ ayah: number; source: string }> = [];
  const p1 = provider.fetchQuran(ref(1, 1, 1), translation('quranpedia', '1947'), { signal: signal(), reportSource: event => events1.push({ ayah: event.ayah, source: event.source }) });
  const p2 = provider.fetchQuran(ref(1, 2, 2), translation('quranpedia', '1947'), { signal: signal(), reportSource: event => events2.push({ ayah: event.ayah, source: event.source }) });
  await flush();
  assert.equal(calls, 2);
  gate.resolve();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(calls, 2);
  assert.deepEqual(r1.ayahs.map(ayah => [ayah.reference.startAyah, ayah.translation?.text]), [[1, 'EN1']]);
  assert.deepEqual(r2.ayahs.map(ayah => [ayah.reference.startAyah, ayah.translation?.text]), [[2, 'EN2']]);
  assert.deepEqual(events1, [{ ayah: 1, source: 'online' }]);
  assert.deepEqual(events2, [{ ayah: 2, source: 'online' }]);
});

test('Quranpedia catalog cancellation is not cached or shared as a rejected promise', async () => {
  const gate = deferred();
  let calls = 0;
  const http: HttpClient = {
    getText: noText,
    getJson: async <T>(_url: string, signal: AbortSignal) => {
      calls++;
      await new Promise<void>((resolve, reject) => {
        const onAbort = (): void => { reject(new AppError('Operation cancelled.', 'cancelled')); };
        if (signal.aborted) { onAbort(); return; }
        signal.addEventListener('abort', onAbort, { once: true });
        void gate.promise.then(() => { signal.removeEventListener('abort', onAbort); resolve(); });
      });
      return json([{ id: 1947, name: 'Saheeh International', language: { code: 'en', en_name: 'English' } }] as T);
    },
  };
  const provider = new QuranpediaProvider(http, () => false);
  const controller = new AbortController();
  const aborted = provider.listTranslations({ signal: controller.signal });
  await flush();
  assert.equal(calls, 1);
  controller.abort();
  await assert.rejects(aborted, error => error instanceof AppError && error.kind === 'cancelled');
  const retry = provider.listTranslations({ signal: signal() });
  await flush();
  assert.equal(calls, 2);
  gate.resolve();
  const catalog = await retry;
  assert.ok(catalog.some(item => item.id === '1947'));
});

test('Quranpedia rejects malformed and empty responses instead of caching blank success', async () => {
  let mode = 0;
  let calls = 0;
  const http: HttpClient = {
    getText: noText,
    getJson: async <T>(url: string) => {
      calls++;
      if (mode === 0) return json((url.includes('/translation/') ? [] : {}) as T);
      if (mode === 1) return json([] as T);
      const value = url.includes('/translation/')
        ? [{ ayah_number: 1, translation_text: 'EN1' }]
        : [{ number: 1, text: 'AR1' }];
      return json(value as T);
    },
  };
  const provider = new QuranpediaProvider(http, () => true);
  const trans = translation('quranpedia', '1947');
  await assert.rejects(() => provider.fetchQuran(ref(1, 1, 1), trans, { signal: signal() }), error => error instanceof AppError && error.kind === 'parse');
  mode = 1;
  await assert.rejects(() => provider.fetchQuran(ref(1, 1, 1), trans, { signal: signal() }), error => error instanceof AppError && error.kind === 'parse');
  mode = 2;
  const result = await provider.fetchQuran(ref(1, 1, 1), trans, { signal: signal() });
  assert.equal(result.ayahs[0]?.arabic, 'AR1');
  assert.equal(result.ayahs[0]?.translation?.text, 'EN1');
  assert.equal(calls, 6);
  const before = calls;
  const cached = await provider.fetchQuran(ref(1, 1, 1), trans, { signal: signal() });
  assert.equal(cached.ayahs[0]?.translation?.text, 'EN1');
  assert.equal(calls, before);
});

test('Quranpedia validates cached coverage and refetches a partial cached surah', async () => {
  let phase = 0;
  let calls = 0;
  const http: HttpClient = {
    getText: noText,
    getJson: async <T>(url: string) => {
      calls++;
      const value = url.includes('/translation/')
        ? phase === 0 ? [{ ayah_number: 1, translation_text: 'EN1' }] : [{ ayah_number: 1, translation_text: 'EN1' }, { ayah_number: 2, translation_text: 'EN2' }]
        : phase === 0 ? [{ number: 1, text: 'AR1' }] : [{ number: 1, text: 'AR1' }, { number: 2, text: 'AR2' }];
      return json(value as T);
    },
  };
  const provider = new QuranpediaProvider(http, () => true);
  const trans = translation('quranpedia', '1947');
  await provider.fetchQuran(ref(1, 1, 1), trans, { signal: signal() });
  assert.equal(await provider.isRangeCached(ref(1, 1, 2), '1947'), false);
  phase = 1;
  const result = await provider.fetchQuran(ref(1, 1, 2), trans, { signal: signal() });
  assert.deepEqual(result.ayahs.map(ayah => ayah.translation?.text), ['EN1', 'EN2']);
  assert.equal(calls, 4);
});

test('Quranpedia offline fallback requires complete coverage and preserves complete Arabic-only results', async () => {
  const networkHttp: HttpClient = {
    getText: noText,
    getJson: async () => { throw new AppError('Network down.', 'network'); },
  };
  const partial = new FakeOfflineStore(new Map([
    ['quranpedia:core:mushafs-1', { data: { surahs: [{ id: 1, ayahs: [{ number: 1, text: 'AR1' }] }] } }],
  ]));
  const partialProvider = new QuranpediaProvider(networkHttp, () => false, partial);
  await assert.rejects(() => partialProvider.fetchQuran(ref(1, 1, 2), translation('quranpedia', '1947'), { signal: signal() }), /Network down/u);
  const complete = new FakeOfflineStore(new Map([
    ['quranpedia:core:mushafs-1', { data: { surahs: [{ id: 1, ayahs: [{ number: 1, text: 'AR1' }, { number: 2, text: 'AR2' }] }] } }],
  ]));
  const completeProvider = new QuranpediaProvider(networkHttp, () => false, complete);
  const result = await completeProvider.fetchQuran(ref(1, 1, 2), translation('quranpedia', '1947'), { signal: signal() });
  assert.deepEqual(result.ayahs.map(ayah => ayah.arabic), ['AR1', 'AR2']);
  assert.equal(result.ayahs[0]?.translation, undefined);
});

test('Quranpedia keeps decimal text and does not leak out-of-range ayahs when merging offline data', async () => {
  const decimalHttp: HttpClient = {
    getText: noText,
    getJson: async <T>(url: string) => json((url.includes('/translation/')
      ? [{ ayah_number: 1, translation_text: '1.5 million people' }]
      : [{ number: 1, text: 'AR1' }]) as T),
  };
  const decimalProvider = new QuranpediaProvider(decimalHttp, () => false);
  const decimalResult = await decimalProvider.fetchQuran(ref(1, 1, 1), translation('quranpedia', '1947'), { signal: signal() });
  assert.equal(decimalResult.ayahs[0]?.translation?.text, '1.5 million people');

  const http: HttpClient = {
    getText: noText,
    getJson: async <T>(url: string) => json((url.includes('/translation/')
      ? [{ ayah_number: 1, translation_text: 'EN1' }, { ayah_number: 2, translation_text: 'EN2' }, { ayah_number: 3, translation_text: 'EN3' }]
      : [{ number: 1, text: 'AR1' }, { number: 2, text: 'AR2' }, { number: 3, text: 'AR3' }]) as T),
  };
  const offline = new FakeOfflineStore(new Map([
    ['quranpedia:core:mushafs-1', { data: { surahs: [{ id: 1, ayahs: [{ number: 1, text: 'OFF AR1' }, { number: 2, text: 'OFF AR2' }, { number: 3, text: 'OFF AR3' }] }] } }],
  ]));
  const provider = new QuranpediaProvider(http, () => false, offline);
  const result = await provider.fetchQuran(ref(1, 1, 2), translation('quranpedia', '1947'), { signal: signal() });
  assert.equal(result.reference.endAyah, 2);
  assert.deepEqual(result.ayahs.map(ayah => ayah.reference.startAyah), [1, 2]);
});

test('UmmahAPI shares one whole-surah request across concurrent ranges and ignores invalid ayah numbers', async () => {
  const gate = deferred();
  let calls = 0;
  const http: HttpClient = {
    getText: noText,
    getJson: async <T>() => {
      calls++;
      await gate.promise;
      return json({ data: { surah: { name_english: 'Al-Fatihah' }, verses: [
        { ayah: null, arabic: 'BAD', translation: 'BAD' },
        { ayah: '', arabic: 'BAD2', translation: 'BAD2' },
        { ayah: 1, arabic: 'AR1', translation: 'EN1' },
        { ayah: 2, arabic: 'AR2', translation: 'EN2' },
      ] } } as T);
    },
  };
  const provider = new UmmahApiQuranProvider(http, () => false);
  const trans = translation('ummahapi', 'sahih_international', 'en', 'Saheeh International');
  const p1 = provider.fetchQuran(ref(1, 1, 1), trans, { signal: signal() });
  const p2 = provider.fetchQuran(ref(1, 2, 2), trans, { signal: signal() });
  await flush();
  assert.equal(calls, 1);
  gate.resolve();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(calls, 1);
  assert.deepEqual(r1.ayahs.map(ayah => [ayah.reference.startAyah, ayah.arabic]), [[1, 'AR1']]);
  assert.deepEqual(r2.ayahs.map(ayah => [ayah.reference.startAyah, ayah.arabic]), [[2, 'AR2']]);
});

test('UmmahAPI validates cached and fresh range coverage and records the actual maximum ayah', async () => {
  let phase = 0;
  let calls = 0;
  const http: HttpClient = {
    getText: noText,
    getJson: async <T>() => {
      calls++;
      const verses = phase === 0
        ? [{ ayah: 2, arabic: 'AR2', translation: 'EN2' }]
        : [{ ayah: 1, arabic: 'AR1', translation: 'EN1' }, { ayah: 2, arabic: 'AR2', translation: 'EN2' }];
      return json({ data: { surah: { name_english: 'Al-Fatihah' }, verses } } as T);
    },
  };
  const cache = new MemoryCacheStore();
  const provider = new UmmahApiQuranProvider(http, () => true, cache);
  const trans = translation('ummahapi', 'sahih_international', 'en', 'Saheeh International');
  await provider.fetchQuran(ref(1, 2, 2), trans, { signal: signal() });
  const entry = await cache.get<QuranResult>(makeCacheKey({ provider: 'ummahapi', surah: 1, translation: 'sahih_international' }));
  assert.equal(entry?.value.reference.endAyah, 2);
  assert.equal(entry?.value.ayahs.length, 1);
  assert.equal(await provider.isRangeCached(ref(1, 1, 2), 'sahih_international'), false);
  phase = 1;
  const result = await provider.fetchQuran(ref(1, 1, 2), trans, { signal: signal() });
  assert.deepEqual(result.ayahs.map(ayah => ayah.arabic), ['AR1', 'AR2']);
  assert.equal(calls, 2);

  const partialProvider = new UmmahApiQuranProvider({
    getText: noText,
    getJson: async <T>() => json({ data: { surah: {}, verses: [{ ayah: 1, arabic: 'AR1', translation: 'EN1' }] } } as T),
  }, () => true);
  await assert.rejects(() => partialProvider.fetchQuran(ref(1, 1, 2), trans, { signal: signal() }), error => error instanceof AppError && error.kind === 'parse');
  assert.equal(await partialProvider.isRangeCached(ref(1, 1, 1), 'sahih_international'), false);
});

test('QuranEnc shares one whole-surah request across concurrent ranges and ignores invalid ayah numbers', async () => {
  const gate = deferred();
  let calls = 0;
  const http: HttpClient = {
    getText: noText,
    getJson: async <T>() => {
      calls++;
      await gate.promise;
      return json({ result: [
        { aya: null, arabic_text: 'BAD', translation: 'BAD' },
        { aya: '', arabic_text: 'BAD2', translation: 'BAD2' },
        { aya: 1, arabic_text: 'AR1', translation: 'EN1' },
        { aya: 2, arabic_text: 'AR2', translation: 'EN2' },
      ] } as T);
    },
  };
  const provider = new QuranEncProvider(http, () => false);
  const trans = translation('quranenc', 'spanish_garcia', 'es', 'Spanish');
  const p1 = provider.fetchQuran(ref(1, 1, 1), trans, { signal: signal() });
  const p2 = provider.fetchQuran(ref(1, 2, 2), trans, { signal: signal() });
  await flush();
  assert.equal(calls, 1);
  gate.resolve();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(calls, 1);
  assert.deepEqual(r1.ayahs.map(ayah => [ayah.reference.startAyah, ayah.translation?.text]), [[1, 'EN1']]);
  assert.deepEqual(r2.ayahs.map(ayah => [ayah.reference.startAyah, ayah.translation?.text]), [[2, 'EN2']]);
});

test('QuranEnc validates cached and fresh coverage and refetches a partial cached surah', async () => {
  let phase = 0;
  let calls = 0;
  const http: HttpClient = {
    getText: noText,
    getJson: async <T>() => {
      calls++;
      const result = phase === 0
        ? [{ aya: 2, arabic_text: 'AR2', translation: 'EN2' }]
        : [{ aya: 1, arabic_text: 'AR1', translation: 'EN1' }, { aya: 2, arabic_text: 'AR2', translation: 'EN2' }];
      return json({ result } as T);
    },
  };
  const cache = new MemoryCacheStore();
  const provider = new QuranEncProvider(http, () => true, undefined, cache);
  const trans = translation('quranenc', 'spanish_garcia', 'es', 'Spanish');
  await provider.fetchQuran(ref(1, 2, 2), trans, { signal: signal() });
  const entry = await cache.get<QuranResult>(makeCacheKey({ provider: 'quranenc', surah: 1, translation: 'spanish_garcia' }));
  assert.equal(entry?.value.reference.endAyah, 2);
  assert.equal(entry?.value.ayahs.length, 1);
  assert.equal(await provider.isRangeCached(ref(1, 1, 2), 'spanish_garcia'), false);
  phase = 1;
  const result = await provider.fetchQuran(ref(1, 1, 2), trans, { signal: signal() });
  assert.deepEqual(result.ayahs.map(ayah => ayah.translation?.text), ['EN1', 'EN2']);
  assert.equal(calls, 2);

  const partialProvider = new QuranEncProvider({
    getText: noText,
    getJson: async <T>() => json({ result: [{ aya: 1, arabic_text: 'AR1', translation: 'EN1' }] } as T),
  }, () => true);
  await assert.rejects(() => partialProvider.fetchQuran(ref(1, 1, 2), trans, { signal: signal() }), error => error instanceof AppError && error.kind === 'parse');
  assert.equal(await partialProvider.isRangeCached(ref(1, 1, 1), 'spanish_garcia'), false);
});

test('QuranEnc reuses installed Arabic and fills missing online ayahs from partial offline translation', async () => {
  const offline = new FakeOfflineStore(new Map([
    ['quranenc:arabic:Quran_text.csv', { format: 'quranenc-csv-v1', rows: [
      { sura: 1, aya: 1, uthmani: 'OFF AR1' }, { sura: 1, aya: 2, uthmani: 'OFF AR2' },
    ] }],
    ['quranenc:spanish_garcia:database', { format: 'quranenc-rows-v1', rows: [
      { sura: 1, aya: 1, translation: 'OFFLINE ONE' },
    ] }],
  ]));
  const http: HttpClient = {
    getText: noText,
    getJson: async <T>() => json({ result: [{ aya: 2, arabic_text: 'NET AR2', translation: 'ONLINE TWO' }] } as T),
  };
  const provider = new QuranEncProvider(http, () => false, offline);
  const events: Array<{ ayah: number; source: string }> = [];
  const result = await provider.fetchQuran(ref(1, 1, 2), translation('quranenc', 'spanish_garcia', 'es', 'Spanish'), {
    signal: signal(), reportSource: event => events.push({ ayah: event.ayah, source: event.source }),
  });
  assert.deepEqual(result.ayahs.map(ayah => ayah.arabic), ['OFF AR1', 'OFF AR2']);
  assert.deepEqual(result.ayahs.map(ayah => ayah.translation?.text), ['OFFLINE ONE', 'ONLINE TWO']);
  assert.deepEqual(events, [{ ayah: 1, source: 'offline' }, { ayah: 2, source: 'online' }]);
});

test('Tafsir UmmahAPI caches a whole surah once for concurrent ranges and validates coverage', async () => {
  const gate = deferred();
  let calls = 0;
  let mode = 0;
  const http: HttpClient = {
    getText: noText,
    getJson: async <T>() => {
      calls++;
      await gate.promise;
      const verses = mode === 0
        ? [{ ayah: 1, text: 'ONE' }, { ayah: 2, text: 'TWO' }]
        : [{ ayah: 1, text: 'ONE' }];
      return json({ data: { verses } } as T);
    },
  };
  const cache = new MemoryCacheStore();
  const provider = new UmmahApiTafsirProvider(http, () => true, cache);
  const tafsir: TafsirDefinition = { id: 'ibn-kathir', name: 'Ibn Kathir', language: 'en', providerId: 'tafsir-ummahapi', groupId: 'ibn-kathir', groupName: 'Ibn Kathir' };
  const p1 = provider.fetchTafsir(ref(1, 1, 1), tafsir, { signal: signal() });
  const p2 = provider.fetchTafsir(ref(1, 2, 2), tafsir, { signal: signal() });
  await flush();
  assert.equal(calls, 1);
  gate.resolve();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(calls, 1);
  assert.deepEqual(r1.ayahs.map(ayah => ayah.text), ['ONE']);
  assert.deepEqual(r2.ayahs.map(ayah => ayah.text), ['TWO']);
  const key = makeCacheKey({ provider: 'tafsir-ummahapi', tafsir: 'ibn-kathir', surah: 1 });
  assert.ok(await cache.get(key));
  assert.equal(await provider.isRangeCached(ref(1, 1, 2), 'ibn-kathir'), true);
  assert.equal(await provider.isRangeCached(ref(1, 1, 3), 'ibn-kathir'), false);

  await cache.clear();
  mode = 1;
  await assert.rejects(() => provider.fetchTafsir(ref(1, 1, 2), tafsir, { signal: signal() }), error => error instanceof AppError && error.kind === 'parse');
  assert.equal(await cache.get(key), null);
  await assert.rejects(() => provider.fetchTafsir(ref(1, 1, 301), tafsir, { signal: signal() }), error => error instanceof AppError && error.kind === 'validation');
});

test('Spa5k uses the loadJson fallback for health checks and falls back from corrupt offline data', async () => {
  const healthCalls: string[] = [];
  const healthProvider = new Spa5kTafsirProvider({
    getText: noText,
    getJson: async <T>(url: string) => {
      healthCalls.push(url);
      if (url.includes('raw.githubusercontent.com')) throw new AppError('HTTP Code 503 from GitHub.', 'http', 503);
      return json([{ slug: 'en-tafsir-ibn-kathir', name: 'Tafsir Ibn Kathir', language_name: 'english' }] as T);
    },
  }, () => false);
  const health = await healthProvider.healthCheck({ signal: signal() });
  assert.equal(health.ok, true);
  assert.equal(healthCalls.length, 2);
  assert.ok(healthCalls[1]?.includes('cdn.jsdelivr.net'));

  const corruptStore: OfflineDatabaseStore = {
    listInstalled: async () => [],
    getJson: async () => { throw new Error('corrupt offline part'); },
    install: async () => { throw new Error('not used'); },
    remove: async () => {},
  };
  const http: HttpClient = {
    getText: noText,
    getJson: async <T>(url: string) => json((url.endsWith('/en-tafsir-ibn-kathir/1.json')
      ? [{ text: 'One' }, { text: 'Two' }]
      : []) as T),
  };
  const provider = new Spa5kTafsirProvider(http, () => true, corruptStore);
  const tafsir: TafsirDefinition = { id: 'en-tafsir-ibn-kathir', name: 'Tafsir Ibn Kathir', language: 'en', providerId: 'tafsir-spa5k', groupId: 'ibn-kathir', groupName: 'Tafsir Ibn Kathir' };
  const result = await provider.fetchTafsir(ref(1, 1, 2), tafsir, { signal: signal() });
  assert.deepEqual(result.ayahs.map(ayah => ayah.text), ['One', 'Two']);
  assert.equal(await provider.isRangeCached(ref(1, 1, 2), 'en-tafsir-ibn-kathir'), true);
  assert.equal(await provider.isRangeCached(ref(1, 1, 3), 'en-tafsir-ibn-kathir'), false);
});

test('Spa5k rejects invalid and partial tafsir responses without poisoning cache', async () => {
  let mode = 0;
  let calls = 0;
  const http: HttpClient = {
    getText: noText,
    getJson: async <T>(url: string) => {
      calls++;
      if (!url.endsWith('/en-tafsir-ibn-kathir/1.json')) throw new Error(`unexpected URL: ${url}`);
      if (mode === 0) return json({ unexpected: true } as T);
      if (mode === 1) return json({ ayahs: [{ ayah: 1, text: 'Only one' }] } as T);
      return json({ ayahs: [{ ayah: 1, text: 'One' }, { ayah: 2, text: 'Two' }] } as T);
    },
  };
  const cache = new MemoryCacheStore();
  const provider = new Spa5kTafsirProvider(http, () => true, undefined, cache);
  const tafsir: TafsirDefinition = { id: 'en-tafsir-ibn-kathir', name: 'Tafsir Ibn Kathir', language: 'en', providerId: 'tafsir-spa5k', groupId: 'ibn-kathir', groupName: 'Tafsir Ibn Kathir' };
  const key = makeCacheKey({ provider: 'tafsir-spa5k', tafsir: 'en-tafsir-ibn-kathir', surah: 1 });
  await assert.rejects(() => provider.fetchTafsir(ref(1, 1, 2), tafsir, { signal: signal() }), error => error instanceof AppError && error.kind === 'parse');
  assert.equal(await cache.get(key), null);
  mode = 1;
  await assert.rejects(() => provider.fetchTafsir(ref(1, 1, 2), tafsir, { signal: signal() }), error => error instanceof AppError && error.kind === 'parse');
  assert.equal(await cache.get(key), null);
  mode = 2;
  const result = await provider.fetchTafsir(ref(1, 1, 2), tafsir, { signal: signal() });
  assert.deepEqual(result.ayahs.map(ayah => ayah.text), ['One', 'Two']);
  assert.equal(calls, 3);
  assert.ok(await cache.get(key));
});

test('Tanzil rejects malformed raw lines and refetches a cached translation that misses requested ayahs', async () => {
  assert.equal(parseTanzilRaw('1|1|ok\nnot a valid line'), null);
  const cache = new MemoryCacheStore();
  const cacheKey = makeCacheKey({ provider: 'tanzil', kind: 'translation-text', id: 'en.hilali' });
  await cache.set({
    version: 1, key: cacheKey, storedAt: Date.now(),
    value: { surahs: new Map([[1, new Map([[1, 'Cached one']])]]) },
  });
  const urls: string[] = [];
  const http: HttpClient = {
    getText: async (url: string) => {
      urls.push(url);
      return { status: 200, text: '# Translation\n1|1|Online one\n1|2|Online two\n', headers: {} };
    },
    getJson: async () => { throw new Error('not used'); },
  };
  const offline = new FakeOfflineStore(new Map([
    ['tanzil:quran-uthmani:text', { format: 'tanzil-quran-v1', id: 'quran-uthmani', surahs: [['AR1', 'AR2']] }],
  ]), { deriveInstalledIds: true });
  const provider = new TanzilProvider(http, () => true, offline, cache, () => 'quran-uthmani');
  const result = await provider.fetchQuran(ref(1, 1, 2), translation('tanzil', 'en.hilali', 'en', 'Hilali & Khan'), { signal: signal() });
  assert.deepEqual(result.ayahs.map(ayah => ayah.translation?.text), ['Online one', 'Online two']);
  assert.equal(urls.length, 1);
  assert.ok(urls[0]?.endsWith('/trans/en.hilali'));
});

test('Quran API does not cache an empty translation catalog and merges installed translations on success', async () => {
  let mode = 0;
  let calls = 0;
  const http: HttpClient = {
    getText: noText,
    getJson: async <T>() => {
      calls++;
      if (mode === 0) return json({} as T);
      return json({ saheeh: { name: 'en.sahih', language: 'English', author: 'Saheeh International' } } as T);
    },
  };
  const installed = [{
    id: 'quran-api:local', providerId: 'quran-api', kind: 'quran' as const, label: 'Local Author — French',
    description: '', installedAt: 0, sizeBytes: 1, parts: ['translation'],
  }];
  const offline = new FakeOfflineStore(new Map(), installed);
  const provider = new QuranApiProvider(http, () => false, offline);
  const fallback = await provider.listTranslations({ signal: signal() });
  assert.deepEqual(fallback.map(item => item.id), ['local']);
  assert.equal(calls, 1);
  mode = 1;
  const list = await provider.listTranslations({ signal: signal() });
  assert.ok(list.some(item => item.id === 'en.sahih'));
  assert.ok(list.some(item => item.id === 'local'));
  assert.equal(calls, 2);
  await provider.listTranslations({ signal: signal() });
  assert.equal(calls, 2);
});

test('Quran API reports mixed offline and cached ayahs accurately and falls back from corrupt offline data', async () => {
  const offline = new FakeOfflineStore(new Map([
    ['quran-api:arabic:arabic', [{ sura: 2, aya: 1, text: 'OFF AR' }]],
  ]));
  const cache = new MemoryCacheStore();
  const cacheKey = makeCacheKey({ provider: 'quran-api', surah: 2, ayah: 1, translation: 'eng-muhammadtaqiudd' });
  const cachedAyah: Ayah = {
    reference: { kind: 'quran', surah: 2, startAyah: 1, endAyah: 1 }, arabic: 'CACHE AR',
    translation: { id: 'eng-muhammadtaqiudd', language: 'en', name: 'Hilali-Khan', text: 'CACHE EN', providerId: 'quran-api' },
  };
  await cache.set({ version: 1, key: cacheKey, storedAt: Date.now(), value: { surahName: 'Al-Baqarah', ayah: cachedAyah } });
  let networkCalls = 0;
  const http: HttpClient = {
    getText: noText,
    getJson: async () => { networkCalls++; throw new Error('network should not be used'); },
  };
  const provider = new QuranApiProvider(http, () => true, offline, cache);
  const events: Array<{ ayah: number; source: string }> = [];
  const trans = translation('quran-api', 'eng-muhammadtaqiudd', 'en', 'Hilali-Khan');
  const result = await provider.fetchQuran(ref(2, 1, 1), trans, { signal: signal(), reportSource: event => events.push({ ayah: event.ayah, source: event.source }) });
  assert.equal(networkCalls, 0);
  assert.equal(result.ayahs[0]?.arabic, 'OFF AR');
  assert.equal(result.ayahs[0]?.translation?.text, 'CACHE EN');
  assert.deepEqual(events, [{ ayah: 1, source: 'cache' }]);

  const corruptStore: OfflineDatabaseStore = {
    listInstalled: async () => [],
    getJson: async () => { throw new Error('corrupt offline part'); },
    install: async () => { throw new Error('not used'); },
    remove: async () => {},
  };
  let fallbackCalls = 0;
  const fallbackHttp: HttpClient = {
    getText: noText,
    getJson: async <T>(url: string) => {
      fallbackCalls++;
      return json((url.includes('ara-quranacademy') ? { data: { sura: 2, aya: 1, text: 'AR1' } } : { data: { sura: 2, aya: 1, text: 'EN1' } }) as T);
    },
  };
  const fallback = await new QuranApiProvider(fallbackHttp, () => false, corruptStore).fetchQuran(ref(2, 1, 1), trans, { signal: signal() });
  assert.equal(fallback.ayahs[0]?.arabic, 'AR1');
  assert.equal(fallback.ayahs[0]?.translation?.text, 'EN1');
  assert.equal(fallbackCalls, 2);

  const wrongSurah = new QuranApiProvider({
    getText: noText,
    getJson: async <T>() => json({ data: { sura: 3, aya: 1, text: 'WRONG' } } as T),
  }, () => false);
  await assert.rejects(() => wrongSurah.fetchQuran(ref(2, 1, 1), trans, { signal: signal() }), error => error instanceof AppError && error.kind === 'parse');
});

test('Al Quran Cloud catalog deduplicates concurrent calls, survives one caller cancelling, and validates response identity', async () => {
  const gate = deferred();
  let calls = 0;
  let flightSignal: AbortSignal | undefined;
  const http: HttpClient = {
    getText: noText,
    getJson: async <T>(_url: string, passedSignal: AbortSignal) => {
      calls++;
      flightSignal = passedSignal;
      await gate.promise;
      return json({ data: [
        { identifier: 'en.sahih', language: 'en', englishName: 'Saheeh International', format: 'text', type: 'translation' },
        { identifier: 'en.hilali', language: 'en', englishName: 'Hilali & Khan', name: 'Hilali & Khan', format: 'text', type: 'translation' },
      ] } as T);
    },
  };
  const provider = new AlQuranCloudProvider(http, () => false);
  const controller = new AbortController();
  const cancelled = provider.listTranslations({ signal: controller.signal });
  const shared = provider.listTranslations({ signal: signal() });
  await flush();
  assert.equal(calls, 1);
  controller.abort();
  await assert.rejects(cancelled, error => error instanceof AppError && error.kind === 'cancelled');
  assert.equal(flightSignal?.aborted, false);
  gate.resolve();
  const translations = await shared;
  assert.equal(translations[0]?.id, 'en.hilali');
  assert.equal(calls, 1);
  await provider.listTranslations({ signal: signal() });
  assert.equal(calls, 1);

  const wrongSurah = new AlQuranCloudProvider({
    getText: noText,
    getJson: async <T>(url: string) => json({
      data: {
        numberInSurah: 1, text: 'TEXT', edition: { identifier: url.includes('quran-uthmani') ? 'quran-uthmani' : 'en.sahih' },
        surah: { number: url.includes('quran-uthmani') ? 3 : 2, englishName: 'Surah' },
      },
    } as T),
  }, () => false);
  await assert.rejects(() => wrongSurah.fetchQuran(ref(2, 1, 1), translation('alquran-cloud', 'en.sahih'), { signal: signal() }),
    error => error instanceof AppError && error.kind === 'parse');
});

test('Al Quran Cloud reports cached ayahs as cached during a whole-surah fetch and seeds the ayah cache', async () => {
  const cache = new MemoryCacheStore();
  const cachedAyah: Ayah = {
    reference: { kind: 'quran', surah: 104, startAyah: 1, endAyah: 1 }, arabic: 'CACHED AR',
    translation: { id: 'en.sahih', language: 'en', name: 'English', text: 'CACHED EN', providerId: 'alquran-cloud' },
  };
  await cache.set({
    version: 1, key: makeCacheKey({ provider: 'alquran-cloud', surah: 104, ayah: 1, translation: 'en.sahih' }),
    storedAt: Date.now(), value: { surahName: 'Al-Humazah', ayah: cachedAyah },
  });
  const calls: string[] = [];
  const http: HttpClient = {
    getText: noText,
    getJson: async <T>(url: string) => {
      calls.push(url);
      if (url.includes('/surah/104/quran-uthmani')) return json({ data: { number: 104, englishName: 'Al-Humazah', ayahs: Array.from({ length: 5 }, (_, index) => ({ numberInSurah: index + 1, text: `AR${index + 1}` })) } } as T);
      if (url.includes('/surah/104/en.sahih')) return json({ data: { number: 104, englishName: 'Al-Humazah', ayahs: Array.from({ length: 5 }, (_, index) => ({ numberInSurah: index + 1, text: `EN${index + 1}` })) } } as T);
      throw new Error(`unexpected URL: ${url}`);
    },
  };
  const provider = new AlQuranCloudProvider(http, () => true, cache);
  const events: Array<{ ayah: number; source: string }> = [];
  const result = await provider.fetchQuran(ref(104, 1, 5), translation('alquran-cloud', 'en.sahih'), {
    signal: signal(), reportSource: event => events.push({ ayah: event.ayah, source: event.source }),
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(result.ayahs.map(ayah => ayah.arabic), ['CACHED AR', 'AR2', 'AR3', 'AR4', 'AR5']);
  assert.deepEqual(events, [
    { ayah: 1, source: 'cache' }, { ayah: 2, source: 'online' }, { ayah: 3, source: 'online' }, { ayah: 4, source: 'online' }, { ayah: 5, source: 'online' },
  ]);
  calls.length = 0;
  await provider.fetchQuran(ref(104, 3, 5), translation('alquran-cloud', 'en.sahih'), { signal: signal() });
  assert.equal(calls.length, 0);
});

test('Quran Project falls back from partial offline data and does not seed runtime cache on offline fetches', async () => {
  const offline = new FakeOfflineStore(new Map([
    ['quran-project:complete:2', {
      surahName: 'Al-Baqarah', surahNo: 2,
      arabic1: ['OFF AR1', 'OFF AR2'], english: ['OFF EN1'], bengali: [], urdu: [],
    }],
  ]));
  const http: HttpClient = {
    getText: noText,
    getJson: async <T>(url: string) => {
      if (url.endsWith('/api/2/2.json')) return json({ surahName: 'Al-Baqarah', surahNo: 2, ayahNo: 2, arabic1: 'NET AR2', english: 'NET EN2' } as T);
      throw new Error(`unexpected URL: ${url}`);
    },
  };
  const cache = new MemoryCacheStore();
  const provider = new QuranProjectProvider(http, () => true, offline, cache);
  const trans = translation('quran-project', 'en');
  const result = await provider.fetchQuran(ref(2, 1, 2), trans, { signal: signal() });
  assert.deepEqual(result.ayahs.map(ayah => ayah.arabic), ['OFF AR1', 'OFF AR2']);
  assert.deepEqual(result.ayahs.map(ayah => ayah.translation?.text), ['OFF EN1', 'NET EN2']);

  const completeOffline = new FakeOfflineStore(new Map([
    ['quran-project:complete:2', {
      surahName: 'Al-Baqarah', surahNo: 2,
      arabic1: ['AR1', 'AR2'], english: ['EN1', 'EN2'], bengali: [], urdu: [],
    }],
  ]));
  const freshCache = new MemoryCacheStore();
  const offlineOnly = new QuranProjectProvider({ getText: noText, getJson: async () => { throw new Error('network should not be used'); } }, () => true, completeOffline, freshCache);
  const offlineResult = await offlineOnly.fetchQuran(ref(2, 1, 2), trans, { signal: signal() });
  assert.deepEqual(offlineResult.ayahs.map(ayah => ayah.translation?.text), ['EN1', 'EN2']);
  assert.equal(freshCache.size, 0);

  const corruptStore: OfflineDatabaseStore = {
    listInstalled: async () => [],
    getJson: async () => { throw new Error('corrupt offline part'); },
    install: async () => { throw new Error('not used'); },
    remove: async () => {},
  };
  const identityHttp: HttpClient = {
    getText: noText,
    getJson: async <T>() => json({ surahName: 'Wrong', surahNo: 3, ayahNo: 1, arabic1: 'AR1', english: 'EN1' } as T),
  };
  await assert.rejects(() => new QuranProjectProvider(identityHttp, () => false, corruptStore).fetchQuran(ref(2, 1, 1), trans, { signal: signal() }),
    error => error instanceof AppError && error.kind === 'parse');
});

test('Quran Unlocked runs Arabic and translation RPCs in parallel and dedupes per-ayah requests with a bounded RPC pool', async () => {
  const gate = deferred();
  const started: string[] = [];
  const parallelHttp = {
    getText: noText,
    getJson: async () => { throw new Error('not used'); },
    postJson: async (_url: string, body: unknown) => {
      const params = (body as { params?: { name?: string } }).params;
      const name = params?.name ?? '';
      started.push(name);
      await gate.promise;
      const structured = name === 'lookup_quran_ayah'
        ? { ayah: { arabic: { body: 'AR' }, english: { body: 'DEFAULT' }, headings: [{ number: 1, english: 'Al-Fatihah' }] } }
        : { text_english: 'SELECTED' };
      return json({ result: { structuredContent: structured } });
    },
  } as unknown as HttpClient;
  const parallelProvider = new QuranUnlockedProvider(parallelHttp, () => false);
  const parallelPromise = parallelProvider.fetchQuran(ref(1, 1, 1), translation('quran-unlocked', 'hilali-khan', 'en', 'Hilali-Khan'), { signal: signal() });
  await flush();
  assert.deepEqual([...started].sort(), ['lookup_quran_ayah', 'lookup_quran_translation']);
  gate.resolve();
  const parallelResult = await parallelPromise;
  assert.equal(parallelResult.ayahs[0]?.translation?.text, 'SELECTED');
  assert.equal(started.length, 2);

  let active = 0, maxActive = 0;
  const calls = new Map<string, number>();
  const poolHttp = {
    getText: noText,
    getJson: async () => { throw new Error('not used'); },
    postJson: async (_url: string, body: unknown) => {
      const params = (body as { params?: { name?: string; arguments?: { surah?: number; ayah?: number } } }).params;
      const surah = params?.arguments?.surah ?? 0, ayah = params?.arguments?.ayah ?? 0;
      const key = `${surah}:${ayah}`;
      calls.set(key, (calls.get(key) ?? 0) + 1);
      active++; maxActive = Math.max(maxActive, active);
      await Promise.resolve(); await Promise.resolve();
      active--;
      const structured = params?.name === 'lookup_quran_ayah'
        ? { ayah: { arabic: { body: `AR${ayah}` }, english: { body: `EN${ayah}` }, headings: [{ number: surah, english: 'Al-Fatihah' }] } }
        : { text_english: `T${ayah}` };
      return json({ result: { structuredContent: structured } });
    },
  } as unknown as HttpClient;
  const provider = new QuranUnlockedProvider(poolHttp, () => false);
  const trans = translation('quran-unlocked', 'hilali-khan', 'en', 'Hilali-Khan');
  const [first, second] = await Promise.all([
    provider.fetchQuran(ref(1, 1, 2), trans, { signal: signal() }),
    provider.fetchQuran(ref(1, 2, 3), trans, { signal: signal() }),
  ]);
  assert.deepEqual(first.ayahs.map(ayah => ayah.reference.startAyah), [1, 2]);
  assert.deepEqual(second.ayahs.map(ayah => ayah.reference.startAyah), [2, 3]);
  assert.deepEqual([...calls.keys()].sort(), ['1:1', '1:2', '1:3']);
  assert.deepEqual([...calls.values()], [2, 2, 2]);
  assert.ok(maxActive <= 4);
  assert.ok(maxActive >= 2);
});
