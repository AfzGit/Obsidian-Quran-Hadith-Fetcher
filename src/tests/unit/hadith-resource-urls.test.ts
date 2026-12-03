import assert from 'node:assert/strict';
import test from 'node:test';
import type { HttpClient } from '../../core/http.js';
import type { OfflineDatabaseDefinition, OfflineDatabaseStore, InstalledOfflineDatabase, OfflineInstallProgress } from '../../domain/offline.js';
import { HadithApiProvider } from '../../providers/hadith-api/provider.js';
import { HadithDatasetsProvider } from '../../providers/hadith-datasets/provider.js';
import { HadithJsonProvider } from '../../providers/hadith-json/provider.js';
import { HadithPagesProvider } from '../../providers/hadith-pages/provider.js';
import { HadithUnlockedProvider } from '../../providers/hadith-unlocked/provider.js';
import { SunnahComProvider } from '../../providers/sunnahcom/provider.js';

const http = {
  getJson: async () => ({status:200,json:{},headers:{}}),
  getText: async () => ({status:200,text:'',headers:{}}),
} as unknown as HttpClient;

class EmptyOfflineStore implements OfflineDatabaseStore {
  async listInstalled():Promise<InstalledOfflineDatabase[]>{return [];}
  async has():Promise<boolean>{return false;}
  async getJson<T>():Promise<T|null>{return null;}
  async install(_definition:OfflineDatabaseDefinition,_http:HttpClient,_signal:AbortSignal,_onProgress?:(progress:OfflineInstallProgress)=>void):Promise<InstalledOfflineDatabase>{throw new Error('not used');}
  async remove():Promise<void>{}
}

test('hadith-api points at the selected translation edition', () => {
  const provider = new HadithApiProvider(http, () => false);
  assert.equal(
    provider.hadithResourceUrl({kind:'hadith',collectionId:'bukhari',hadithNumber:1}, 'eng'),
    'https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/eng-bukhari/1.min.json',
  );
});

test('hadith-json points at the pinned whole-book JSON file', () => {
  const provider = new HadithJsonProvider(http, () => false);
  assert.equal(
    provider.hadithResourceUrl({kind:'hadith',collectionId:'bukhari',hadithNumber:1}),
    'https://raw.githubusercontent.com/AhmedBaset/hadith-json/v1.2.0/db/by_book/the_9_books/bukhari.json',
  );
});

test('hadith-datasets points at the pinned dataset file', () => {
  const provider = new HadithDatasetsProvider(http, () => false);
  assert.equal(
    provider.hadithResourceUrl({kind:'hadith',collectionId:'bukhari',hadithNumber:1}),
    'https://huggingface.co/datasets/meeAtif/hadith_datasets/resolve/cd62605e4fef3c46968a5f9fdcccbbbffdf631b5/Sahih%20al-Bukhari.json',
  );
});

test('hadith-pages points at the per-Hadith page and Nasa\'i fallback', () => {
  const provider = new HadithPagesProvider(http, () => false);
  assert.equal(
    provider.hadithResourceUrl({kind:'hadith',collectionId:'bukhari',hadithNumber:1}),
    'https://hadithapi.pages.dev/api/bukhari/1',
  );
  assert.equal(
    provider.hadithResourceUrl({kind:'hadith',collectionId:'nasai',hadithNumber:1}),
    'https://raw.githubusercontent.com/fawazahmed0/hadith-api/1/editions/eng-nasai/1.min.json',
  );
});

test('hadith-unlocked points at the canonical Hadith page', () => {
  const provider = new HadithUnlockedProvider(http, () => false);
  assert.equal(
    provider.hadithResourceUrl({kind:'hadith',collectionId:'bukhari',hadithNumber:1}),
    'https://hadithunlocked.com/bukhari:1',
  );
});

test('sunnahcom points at the published snapshot asset', () => {
  const provider = new SunnahComProvider(new EmptyOfflineStore());
  assert.equal(
    provider.hadithResourceUrl({kind:'hadith',collectionId:'bukhari',hadithNumber:1}),
    'https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases/download/sunnahcom-2026-12-01/bukhari.json',
  );
});
