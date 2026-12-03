import assert from 'node:assert/strict';
import test from 'node:test';
import initSqlJs from 'sql.js/dist/sql-wasm-inline.js';
import { QuranEncProvider } from '../../providers/quranenc/provider.js';
import { QuranpediaProvider } from '../../providers/quranpedia/provider.js';
import type { HttpClient } from '../../core/http.js';
import type { OfflineDatabaseStore } from '../../domain/offline.js';

const networkHttp: HttpClient = {
  getText: async () => { throw new Error('network should not be used'); },
  getJson: async () => { throw new Error('network should not be used'); },
};

test('QuranEnc reads an installed SQLite translation and Hafs CSV offline', async () => {
  const SQL = await initSqlJs();
  const database = new SQL.Database();
  database.run('create table translations (id integer, sura integer, aya integer, translation text, footnotes text)');
  database.run("insert into translations values (1, 1, 1, 'Spanish one', '[1] Note'), (2, 1, 2, 'Spanish two', null)");
  const sqlite = database.export();
  database.close();
  const csv = new TextEncoder().encode('"id","sura","aya","uthmani"\n"1","1","1","Arabic one"\n"2","1","2","Arabic two"');
  const store: OfflineDatabaseStore = {
    listInstalled: async () => [],
    // SQLite/CSV must win even when a JSON mirror is also present.
    getJson: async <T>() => ({ format: 'quranenc-rows-v1', rows: [{ sura: 1, aya: 1, translation: 'JSON should not win' }] }) as T,
    getBinary: async (id, part) => {
      if (id === 'quranenc:spanish_garcia' && part === 'database') return sqlite;
      if (id === 'quranenc:arabic' && part === 'Quran_text.csv') return csv;
      return null;
    },
    install: async () => { throw new Error('not used'); },
    remove: async () => {},
  };
  const provider = new QuranEncProvider(networkHttp, () => false, store);
  const result = await provider.fetchQuran(
    { kind: 'quran', surah: 1, startAyah: 1, endAyah: 2 },
    { id: 'spanish_garcia', language: 'es', name: 'Spanish', providerId: 'quranenc' },
    { signal: new AbortController().signal },
  );
  assert.deepEqual(result.ayahs.map(ayah => ayah.arabic), ['Arabic one', 'Arabic two']);
  assert.deepEqual(result.ayahs.map(ayah => ayah.translation?.text), ['Spanish one', 'Spanish two']);
  assert.deepEqual(result.ayahs[0]?.footnotes?.map(note => note.text), ['Note']);
});

test('QuranEnc reads installed JSON mirrors when SQLite and CSV are absent', async () => {
  const translation = {
    format: 'quranenc-rows-v1',
    rows: [
      { sura: 1, aya: 1, translation: 'Spanish one', footnotes: '[1] Nota' },
      { sura: 1, aya: 2, translation: 'Spanish two', footnotes: null },
    ],
  };
  const arabic = {
    format: 'quranenc-csv-v1',
    header: ['id', 'sura', 'aya', 'uthmani'],
    rows: [
      { id: 1, sura: 1, aya: 1, uthmani: 'Arabic one' },
      { id: 2, sura: 1, aya: 2, uthmani: 'Arabic two' },
    ],
  };
  const store: OfflineDatabaseStore = {
    listInstalled: async () => [],
    getJson: async <T>(id: string, part: string) => {
      if (id === 'quranenc:spanish_garcia' && part === 'database') return translation as T;
      if (id === 'quranenc:arabic' && part === 'Quran_text.csv') return arabic as T;
      return null;
    },
    // JSON parts are stored as text, so getBinary returns JSON bytes rather than SQLite or CSV.
    getBinary: async () => new TextEncoder().encode('{"format":"quranenc-rows-v1","rows":[]}'),
    install: async () => { throw new Error('not used'); },
    remove: async () => {},
  };
  const provider = new QuranEncProvider(networkHttp, () => false, store);
  const result = await provider.fetchQuran(
    { kind: 'quran', surah: 1, startAyah: 1, endAyah: 2 },
    { id: 'spanish_garcia', language: 'es', name: 'Spanish', providerId: 'quranenc' },
    { signal: new AbortController().signal },
  );
  assert.deepEqual(result.ayahs.map(ayah => ayah.arabic), ['Arabic one', 'Arabic two']);
  assert.deepEqual(result.ayahs.map(ayah => ayah.translation?.text), ['Spanish one', 'Spanish two']);
  assert.deepEqual(result.ayahs[0]?.footnotes?.map(note => note.text), ['Nota']);
});

test('QuranEnc JSON fallback still returns translation-only results without Arabic', async () => {
  const store: OfflineDatabaseStore = {
    listInstalled: async () => [],
    getJson: async <T>(id: string, part: string) => {
      if (id === 'quranenc:spanish_garcia' && part === 'database') {
        return { format: 'quranenc-rows-v1', rows: [{ sura: 1, aya: 1, translation: 'Spanish one' }] } as T;
      }
      return null;
    },
    getBinary: async () => null,
    install: async () => { throw new Error('not used'); },
    remove: async () => {},
  };
  const provider = new QuranEncProvider(networkHttp, () => false, store);
  const result = await provider.fetchQuran(
    { kind: 'quran', surah: 1, startAyah: 1, endAyah: 1 },
    { id: 'spanish_garcia', language: 'es', name: 'Spanish', providerId: 'quranenc' },
    { signal: new AbortController().signal },
  );
  assert.equal(result.ayahs[0]?.arabic, undefined);
  assert.equal(result.ayahs[0]?.translation?.text, 'Spanish one');
});

test('QuranEnc corrupt JSON mirrors fall through to the network instead of throwing', async () => {
  let networkUsed = false;
  const http: HttpClient = {
    getText: async () => { throw new Error('not used'); },
    getJson: async <T>() => {
      networkUsed = true;
      return {
        status: 200,
        headers: {},
        json: { result: [{ aya: 1, arabic_text: 'Network Arabic', translation: 'Network translation' }] } as T,
      };
    },
  };
  const store: OfflineDatabaseStore = {
    listInstalled: async () => [],
    getJson: async () => { throw new Error('corrupt JSON'); },
    getBinary: async () => new TextEncoder().encode('not sqlite or csv'),
    install: async () => { throw new Error('not used'); },
    remove: async () => {},
  };
  const provider = new QuranEncProvider(http, () => false, store);
  const result = await provider.fetchQuran(
    { kind: 'quran', surah: 1, startAyah: 1, endAyah: 1 },
    { id: 'spanish_garcia', language: 'es', name: 'Spanish', providerId: 'quranenc' },
    { signal: new AbortController().signal },
  );
  assert.equal(networkUsed, true);
  assert.equal(result.ayahs[0]?.translation?.text, 'Network translation');
});

test('Quranpedia reads installed mushaf and translation-book JSON offline', async () => {
  const mushaf = {
    data: {
      surahs: [{
        id: 1,
        ayahs: [
          { number: 1, text: 'Arabic one' },
          { number: 2, text: 'Arabic two' },
        ],
      }],
    },
  };
  const translation = {
    ayahs: [
      { surah_number: 1, ayah_number: 1, translated_text: 'English one' },
      { surah_number: 1, ayah_number: 2, translated_text: 'English two' },
    ],
  };
  const store: OfflineDatabaseStore = {
    listInstalled: async () => [],
    getJson: async <T>(id: string, part: string) => {
      if (id === 'quranpedia:core' && part === 'mushafs-1') return mushaf as T;
      if (id === 'quranpedia:translation-1947' && part === 'file') return translation as T;
      return null;
    },
    install: async () => { throw new Error('not used'); },
    remove: async () => {},
  };
  const provider = new QuranpediaProvider(networkHttp, () => false, store);
  const result = await provider.fetchQuran(
    { kind: 'quran', surah: 1, startAyah: 1, endAyah: 2 },
    { id: '1947', language: 'en', name: 'Saheeh International', providerId: 'quranpedia' },
    { signal: new AbortController().signal },
  );
  assert.deepEqual(result.ayahs.map(ayah => ayah.arabic), ['Arabic one', 'Arabic two']);
  assert.deepEqual(result.ayahs.map(ayah => ayah.translation?.text), ['English one', 'English two']);
});

function quranpediaMushaf(){
  return {
    data: {
      surahs: [{
        id: 1,
        ayahs: [
          { number: 1, text: 'Arabic one' },
          { number: 2, text: 'Arabic two' },
        ],
      }],
    },
  };
}

function quranpediaTranslation(texts = ['English one', 'English two']){
  return {
    ayahs: texts.map((text, index) => ({
      surah_number: 1,
      ayah_number: index + 1,
      translated_text: text,
    })),
  };
}

function quranpediaInstalled(id:string,label:string,category:'quran'|'quran-translation'='quran'){
  return {
    id,
    providerId: 'quranpedia',
    kind: 'quran' as const,
    category,
    categories: [category],
    label,
    description: '',
    installedAt: 1,
    sizeBytes: 1,
    parts: category === 'quran' ? ['mushafs-1'] : ['file'],
  };
}

test('Quranpedia fetches the selected translation online when only Arabic is installed', async () => {
  const calls: string[] = [];
  const http: HttpClient = {
    getText: async () => { throw new Error('not used'); },
    getJson: async <T>(url: string) => {
      calls.push(url);
      if (url.includes('/mushafs/1/1')) {
        return { status: 200, headers: {}, json: [{ number: 1, text: 'Network Arabic' }] as T };
      }
      if (url.includes('/translation/1947/1')) {
        return { status: 200, headers: {}, json: [{ ayah_number: 1, translation_text: 'Online English' }] as T };
      }
      throw new Error(`unexpected URL: ${url}`);
    },
  };
  const store: OfflineDatabaseStore = {
    listInstalled: async () => [quranpediaInstalled('quranpedia:core', 'Quranpedia - Core Database')],
    getJson: async <T>(id: string, part: string) => {
      if (id === 'quranpedia:core' && part === 'mushafs-1') return quranpediaMushaf() as T;
      return null;
    },
    install: async () => { throw new Error('not used'); },
    remove: async () => {},
  };
  const provider = new QuranpediaProvider(http, () => false, store);
  const result = await provider.fetchQuran(
    { kind: 'quran', surah: 1, startAyah: 1, endAyah: 1 },
    { id: '1947', language: 'en', name: 'Saheeh International', providerId: 'quranpedia' },
    { signal: new AbortController().signal },
  );
  assert.equal(result.ayahs[0]?.arabic, 'Arabic one');
  assert.equal(result.ayahs[0]?.translation?.text, 'Online English');
  assert.ok(calls.some(url => url.includes('/translation/1947/1')));
});

test('Quranpedia keeps online text for an installed translation row with an empty cell', async () => {
  const http: HttpClient = {
    getText: async () => { throw new Error('not used'); },
    getJson: async <T>(url: string) => {
      if (url.includes('/mushafs/1/1')) {
        return { status: 200, headers: {}, json: [
          { number: 1, text: 'Network Arabic one' },
          { number: 2, text: 'Network Arabic two' },
        ] as T };
      }
      if (url.includes('/translation/1947/1')) {
        return { status: 200, headers: {}, json: [
          { ayah_number: 1, translation_text: 'Online English one' },
          { ayah_number: 2, translation_text: 'Online English two' },
        ] as T };
      }
      throw new Error(`unexpected URL: ${url}`);
    },
  };
  const store: OfflineDatabaseStore = {
    listInstalled: async () => [
      quranpediaInstalled('quranpedia:core', 'Quranpedia - Core Database'),
      quranpediaInstalled('quranpedia:translation-1947', 'Saheeh International — English', 'quran-translation'),
    ],
    getJson: async <T>(id: string, part: string) => {
      if (id === 'quranpedia:core' && part === 'mushafs-1') return quranpediaMushaf() as T;
      if (id === 'quranpedia:translation-1947' && part === 'file') {
        return quranpediaTranslation(['Installed English one', '']) as T;
      }
      return null;
    },
    install: async () => { throw new Error('not used'); },
    remove: async () => {},
  };
  const provider = new QuranpediaProvider(http, () => false, store);
  const result = await provider.fetchQuran(
    { kind: 'quran', surah: 1, startAyah: 1, endAyah: 2 },
    { id: '1947', language: 'en', name: 'Saheeh International', providerId: 'quranpedia' },
    { signal: new AbortController().signal },
  );
  assert.deepEqual(result.ayahs.map(ayah => ayah.translation?.text), ['Installed English one', 'Online English two']);
});

test('Quranpedia lists and reads an installed translation when the online catalog is unavailable', async () => {
  const store: OfflineDatabaseStore = {
    listInstalled: async () => [
      quranpediaInstalled('quranpedia:core', 'Quranpedia - Core Database'),
      quranpediaInstalled('quranpedia:translation-13603', 'Muhsin Khan - English translation — English', 'quran-translation'),
    ],
    getJson: async <T>(id: string, part: string) => {
      if (id === 'quranpedia:core' && part === 'mushafs-1') return quranpediaMushaf() as T;
      if (id === 'quranpedia:translation-13603' && part === 'file') return quranpediaTranslation() as T;
      return null;
    },
    install: async () => { throw new Error('not used'); },
    remove: async () => {},
  };
  const provider = new QuranpediaProvider(networkHttp, () => false, store);
  const translations = await provider.listTranslations({ signal: new AbortController().signal });
  const installed = translations.find(item => item.id === '13603');
  assert.ok(installed);
  assert.equal(installed.language, 'en');
  const result = await provider.fetchQuran(
    { kind: 'quran', surah: 1, startAyah: 1, endAyah: 2 },
    installed,
    { signal: new AbortController().signal },
  );
  assert.deepEqual(result.ayahs.map(ayah => ayah.arabic), ['Arabic one', 'Arabic two']);
  assert.deepEqual(result.ayahs.map(ayah => ayah.translation?.text), ['English one', 'English two']);
});

test('Quranpedia reads an installed translation without the Arabic database', async () => {
  const store: OfflineDatabaseStore = {
    listInstalled: async () => [quranpediaInstalled('quranpedia:translation-1947', 'Saheeh International — English', 'quran-translation')],
    getJson: async <T>(id: string, part: string) => {
      if (id === 'quranpedia:translation-1947' && part === 'file') return quranpediaTranslation() as T;
      return null;
    },
    install: async () => { throw new Error('not used'); },
    remove: async () => {},
  };
  const provider = new QuranpediaProvider(networkHttp, () => false, store);
  const result = await provider.fetchQuran(
    { kind: 'quran', surah: 1, startAyah: 1, endAyah: 2 },
    { id: '1947', language: 'en', name: 'Saheeh International', providerId: 'quranpedia' },
    { signal: new AbortController().signal },
  );
  assert.deepEqual(result.ayahs.map(ayah => ayah.arabic), [undefined, undefined]);
  assert.deepEqual(result.ayahs.map(ayah => ayah.translation?.text), ['English one', 'English two']);
});
