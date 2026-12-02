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
    getJson: async () => null,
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
