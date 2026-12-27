import assert from 'node:assert/strict';
import test from 'node:test';
import { TanzilProvider } from '../../providers/tanzil/provider.js';
import { TANZIL_TRANSLATIONS } from '../../providers/tanzil/catalog.js';
import { parseTanzilDataset, parseTanzilRaw } from '../../providers/tanzil/parser.js';
import { FakeOfflineStore } from './fakes.js';
import type { HttpClient } from '../../core/http.js';
import type { TranslationDefinition } from '../../domain/models.js';

const signal = () => new AbortController().signal;
const networkHttp: HttpClient = {
  getText: async () => { throw new Error('network should not be used'); },
  getJson: async () => { throw new Error('network should not be used'); },
};

function quranDataset(id: string, ayahs: string[]) {
  return { format: 'tanzil-quran-v1', id, edition: id, surahs: [ayahs] };
}

function translationDataset(id: string, ayahs: string[]) {
  return { format: 'tanzil-translation-v1', id, language: 'en', name: 'Hilali & Khan', translator: 'Hilali and Khan', surahs: [ayahs] };
}

const hilali: TranslationDefinition = { id: 'en.hilali', language: 'en', name: 'Hilali & Khan', author: 'Muhammad Taqi-ud-Din Al-Hilali and Muhammad Muhsin Khan', providerId: 'tanzil' };

test('Tanzil raw parser ignores comments and keeps pipes inside text', () => {
  const parsed = parseTanzilRaw(`
# metadata
1|1|In the Name | of Allah
1|2|
2|1|Second surah
# footer
`);
  assert.ok(parsed);
  assert.equal(parsed.surahs.get(1)?.get(1), 'In the Name | of Allah');
  assert.equal(parsed.surahs.get(1)?.get(2), '');
  assert.equal(parsed.surahs.get(2)?.get(1), 'Second surah');
  assert.equal(parseTanzilRaw('# no verses'), null);
});

test('Tanzil offline dataset parser validates format, id, and strings', () => {
  const dataset = quranDataset('quran-uthmani', ['Ayah one', '', 'Ayah three']);
  const parsed = parseTanzilDataset(dataset, 'quran-uthmani');
  assert.equal(parsed?.surahs.get(1)?.get(1), 'Ayah one');
  assert.equal(parsed?.surahs.get(1)?.get(2), '');
  assert.equal(parseTanzilDataset(dataset, 'quran-simple'), null);
  assert.equal(parseTanzilDataset({ ...dataset, format: 'bogus' }), null);
  assert.equal(parseTanzilDataset({ ...dataset, surahs: [[1]] }), null);
  assert.equal(parseTanzilDataset(null), null);
});

test('Tanzil provider reads the selected installed Arabic text and translation offline', async () => {
  const offline = new FakeOfflineStore(new Map<string, unknown>([
    ['tanzil:quran-uthmani:text', quranDataset('quran-uthmani', ['AR1', 'AR2'])],
    ['tanzil:quran-simple:text', quranDataset('quran-simple', ['SIMPLE1', 'SIMPLE2'])],
    ['tanzil:en.hilali:text', translationDataset('en.hilali', ['EN1', 'EN2'])],
  ]), { deriveInstalledIds: true });
  const provider = new TanzilProvider(networkHttp, () => true, offline, undefined, () => 'quran-uthmani');
  const events: Array<{ source: string; databaseId?: string }> = [];
  const result = await provider.fetchQuran(
    { kind: 'quran', surah: 1, startAyah: 1, endAyah: 2 },
    hilali,
    { signal: signal(), reportSource: event => events.push({ source: event.source, ...(event.databaseId ? { databaseId: event.databaseId } : {}) }) },
  );
  assert.deepEqual(result.ayahs.map(ayah => ayah.arabic), ['AR1', 'AR2']);
  assert.deepEqual(result.ayahs.map(ayah => ayah.translation?.text), ['EN1', 'EN2']);
  assert.equal(result.source.providerId, 'tanzil');
  assert.equal(result.source.translationId, 'en.hilali');
  assert.equal(result.surahName, 'Al-Fatihah');
  assert.ok(events.every(event => event.source === 'offline'));
  assert.ok(events.some(event => event.databaseId === 'tanzil:en.hilali'));
  assert.equal(await provider.isRangeCached({ kind: 'quran', surah: 1, startAyah: 1, endAyah: 1 }, 'en.hilali'), true);
});

test('Tanzil provider prefers the selected text when several are downloaded', async () => {
  const offline = new FakeOfflineStore(new Map<string, unknown>([
    ['tanzil:quran-uthmani:text', quranDataset('quran-uthmani', ['UTHMANI'])],
    ['tanzil:quran-simple-min:text', quranDataset('quran-simple-min', ['SIMPLE-MIN'])],
    ['tanzil:en.hilali:text', translationDataset('en.hilali', ['EN'])],
  ]), { deriveInstalledIds: true });
  const selected = new TanzilProvider(networkHttp, () => false, offline, undefined, () => 'quran-simple-min');
  const selectedResult = await selected.fetchQuran({ kind: 'quran', surah: 1, startAyah: 1, endAyah: 1 }, hilali, { signal: signal() });
  assert.equal(selectedResult.ayahs[0]?.arabic, 'SIMPLE-MIN');
});

test('Tanzil provider fetches the selected Arabic text online instead of using another downloaded text', async () => {
  const urls: string[] = [];
  const http: HttpClient = {
    getText: async (url: string) => {
      urls.push(url);
      if (url.includes('/pub/download/')) return { status: 200, text: '1|1|ONLINE SELECTED\n', headers: {} };
      throw new Error(`unexpected URL: ${url}`);
    },
    getJson: async () => { throw new Error('not used'); },
  };
  const offline = new FakeOfflineStore(new Map<string, unknown>([
    ['tanzil:quran-simple-min:text', quranDataset('quran-simple-min', ['SIMPLE-MIN'])],
    ['tanzil:quran-simple-clean:text', quranDataset('quran-simple-clean', ['CLEAN'])],
    ['tanzil:en.hilali:text', translationDataset('en.hilali', ['EN'])],
  ]), { deriveInstalledIds: true });
  const provider = new TanzilProvider(http, () => false, offline, undefined, () => 'quran-simple-plain');
  assert.equal(await provider.isRangeCached({ kind: 'quran', surah: 1, startAyah: 1, endAyah: 1 }, 'en.hilali'), false);
  const events: Array<{ source: string; databaseId?: string }> = [];
  const result = await provider.fetchQuran(
    { kind: 'quran', surah: 1, startAyah: 1, endAyah: 1 },
    hilali,
    {
      signal: signal(), reportSource: event => events.push({ source: event.source, ...(event.databaseId ? { databaseId: event.databaseId } : {}) }),
    },
  );
  assert.equal(result.ayahs[0]?.arabic, 'ONLINE SELECTED');
  assert.equal(result.ayahs[0]?.translation?.text, 'EN');
  assert.equal(urls.length, 1);
  assert.match(urls[0] ?? '', /quranType=simple-plain/u);
  assert.ok(events.every(event => event.source === 'online'));
});

test('Tanzil provider defaults to Uthmani and fetches it online instead of another downloaded text', async () => {
  const urls: string[] = [];
  const http: HttpClient = {
    getText: async (url: string) => {
      urls.push(url);
      if (url.includes('/pub/download/')) return { status: 200, text: '1|1|ONLINE UTHMANI\n', headers: {} };
      throw new Error(`unexpected URL: ${url}`);
    },
    getJson: async () => { throw new Error('not used'); },
  };
  const offline = new FakeOfflineStore(new Map<string, unknown>([
    ['tanzil:quran-simple-clean:text', quranDataset('quran-simple-clean', ['CLEAN'])],
    ['tanzil:en.hilali:text', translationDataset('en.hilali', ['EN'])],
  ]), { deriveInstalledIds: true });
  const provider = new TanzilProvider(http, () => false, offline, undefined, () => 'bogus');
  const result = await provider.fetchQuran({ kind: 'quran', surah: 1, startAyah: 1, endAyah: 1 }, hilali, { signal: signal() });
  assert.equal(result.ayahs[0]?.arabic, 'ONLINE UTHMANI');
  assert.equal(urls.length, 1);
  assert.match(urls[0] ?? '', /quranType=uthmani/u);
});

test('Tanzil provider tolerates empty translation entries and returns Arabic only', async () => {
  const offline = new FakeOfflineStore(new Map<string, unknown>([
    ['tanzil:quran-uthmani:text', quranDataset('quran-uthmani', ['AR1', 'AR2'])],
    ['tanzil:en.hilali:text', translationDataset('en.hilali', ['EN1', ''])],
  ]), { deriveInstalledIds: true });
  const provider = new TanzilProvider(networkHttp, () => false, offline, undefined, () => 'quran-uthmani');
  const result = await provider.fetchQuran({ kind: 'quran', surah: 1, startAyah: 1, endAyah: 2 }, hilali, { signal: signal() });
  assert.equal(result.ayahs[1]?.arabic, 'AR2');
  assert.equal(result.ayahs[1]?.translation, undefined);
});

test('Tanzil provider downloads a missing translation from tanzil.net and caches it', async () => {
  const calls: string[] = [];
  const http: HttpClient = {
    getText: async (url: string) => {
      calls.push(url);
      return { status: 200, text: '# Translation\n1|1|Online one\n1|2|Online two\n', headers: {} };
    },
    getJson: async () => { throw new Error('not used'); },
  };
  const offline = new FakeOfflineStore(new Map<string, unknown>([
    ['tanzil:quran-uthmani:text', quranDataset('quran-uthmani', ['AR1', 'AR2'])],
  ]), { deriveInstalledIds: true });
  const provider = new TanzilProvider(http, () => true, offline, undefined, () => 'quran-uthmani');
  const first = await provider.fetchQuran({ kind: 'quran', surah: 1, startAyah: 1, endAyah: 2 }, hilali, { signal: signal() });
  assert.equal(first.ayahs[0]?.translation?.text, 'Online one');
  assert.equal(calls.length, 1);
  assert.match(calls[0] ?? '', /^https:\/\/tanzil\.net\/trans\/en\.hilali$/u);
  const second = await provider.fetchQuran({ kind: 'quran', surah: 1, startAyah: 1, endAyah: 1 }, hilali, { signal: signal() });
  assert.equal(second.ayahs[0]?.translation?.text, 'Online one');
  assert.equal(calls.length, 1);
});

test('Tanzil provider downloads Arabic text for the selected type when none is installed', async () => {
  const urls: string[] = [];
  const http: HttpClient = {
    getText: async (url: string) => {
      urls.push(url);
      if (url.includes('/pub/download/')) return { status: 200, text: '1|1|Online simple\n', headers: {} };
      if (url.includes('/trans/')) return { status: 200, text: '1|1|Online translation\n', headers: {} };
      throw new Error(`unexpected URL: ${url}`);
    },
    getJson: async () => { throw new Error('not used'); },
  };
  const provider = new TanzilProvider(http, () => false, undefined, undefined, () => 'quran-simple');
  const result = await provider.fetchQuran({ kind: 'quran', surah: 1, startAyah: 1, endAyah: 1 }, hilali, { signal: signal() });
  assert.equal(result.ayahs[0]?.arabic, 'Online simple');
  assert.equal(result.ayahs[0]?.translation?.text, 'Online translation');
  assert.equal(urls.length, 2);
  const download = urls.find(url => url.includes('/pub/download/')) ?? '';
  assert.match(download, /quranType=simple/u);
  assert.match(download, /outType=txt-2/u);
  assert.match(download, /agree=true/u);
  assert.ok(urls.find(url => url.includes('/trans/'))?.endsWith('/trans/en.hilali'));

  const defaultedProvider = new TanzilProvider(http, () => false, undefined, undefined, () => 'invalid');
  await defaultedProvider.fetchQuran({ kind: 'quran', surah: 1, startAyah: 1, endAyah: 1 }, hilali, { signal: signal() });
  assert.match(urls.find(url => url.includes('/pub/download/') && url.includes('quranType=uthmani')) ?? '', /quranType=uthmani/u);
});

test('Tanzil translation catalog lists the website translations and merges installed ones', async () => {
  assert.equal(TANZIL_TRANSLATIONS.length, 115);
  const offline = new FakeOfflineStore(new Map<string, unknown>([
    ['tanzil:xx.custom:text', translationDataset('xx.custom', ['CUSTOM'])],
  ]), { deriveInstalledIds: true });
  const provider = new TanzilProvider(networkHttp, () => false, offline);
  const translations = await provider.listTranslations({ signal: signal() });
  const english = translations.find(item => item.id === 'en.hilali');
  assert.ok(english);
  assert.equal(translations.filter(item => item.language === 'en')[0]?.id, 'en.hilali');
  assert.equal(english.providerId, 'tanzil');
  assert.equal(english.author, 'Muhammad Taqi-ud-Din Al-Hilali and Muhammad Muhsin Khan');
  assert.ok(translations.some(item => item.id === 'en.sahih'));
  assert.ok(translations.some(item => item.id === 'ur.junagarhi'));
  assert.ok(translations.some(item => item.id === 'ar.jalalayn'));
  assert.ok(translations.some(item => item.id === 'xx.custom'));
  assert.equal(new Set(translations.map(item => item.id)).size, translations.length);
});

test('Tanzil provider rejects translations from another provider', async () => {
  const provider = new TanzilProvider(networkHttp, () => false);
  await assert.rejects(
    () => provider.fetchQuran(
      { kind: 'quran', surah: 1, startAyah: 1, endAyah: 1 },
      { id: 'en.sahih', language: 'en', name: 'Saheeh International', providerId: 'quran-api' },
      { signal: signal() },
    ),
    /different provider/u,
  );
});
