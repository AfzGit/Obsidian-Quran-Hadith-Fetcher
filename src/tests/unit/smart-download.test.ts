import assert from 'node:assert/strict';
import test from 'node:test';
import type { OfflineDatabaseDefinition } from '../../domain/offline.js';
import { dataManifestAssetUrl } from '../../core/data-manifest.js';
import { findSmartDownloadDefinition, shouldSmartDownloadDatabases } from '../../core/smart-download.js';

const SHA='a'.repeat(64);
const DATABASE_ID='hadith-json:bukhari';

function published(overrides: Partial<OfflineDatabaseDefinition> = {}): OfflineDatabaseDefinition {
  const fileName='hadith-json__bukhari.json.gz';
  return {
    id:DATABASE_ID,
    providerId:'hadith-json',
    kind:'hadith',
    label:'Sahih Al-Bukhari',
    description:'',
    dataset:{key:'hadith-json__bukhari',version:1,sha256:SHA,size:1024,updatedAt:'2026-12-02T00:00:00Z',removed:false},
    parts:[{id:'dataset',label:'Book',url:dataManifestAssetUrl(fileName),fileName,format:'binary',encoding:'gzip',bundle:true,sha256:SHA}],
    ...overrides,
  };
}

function providerDefinition(): OfflineDatabaseDefinition {
  return {
    id:DATABASE_ID,
    providerId:'hadith-json',
    kind:'hadith',
    label:'Sahih Al-Bukhari',
    description:'',
    parts:[{id:'book',label:'Book',url:'https://provider.example/book.json',fileName:'book.json'}],
  };
}

test('smart download only runs when enabled, missing, and published', () => {
  const definition=published();
  assert.equal(shouldSmartDownloadDatabases({settingEnabled:true,installed:false,definition}),true);
  assert.equal(shouldSmartDownloadDatabases({settingEnabled:false,installed:false,definition}),false);
  assert.equal(shouldSmartDownloadDatabases({settingEnabled:true,installed:true,definition}),false);
  assert.equal(shouldSmartDownloadDatabases({settingEnabled:true,installed:false,definition:undefined}),false);
  assert.equal(shouldSmartDownloadDatabases({settingEnabled:true,installed:false,definition:providerDefinition()}),false);
  assert.equal(shouldSmartDownloadDatabases({
    settingEnabled:true,
    installed:false,
    definition:published({dataset:{...published().dataset!,removed:true}}),
  }),false);
  assert.equal(shouldSmartDownloadDatabases({
    settingEnabled:true,
    installed:false,
    definition:published({parts:[]}),
  }),false);
});

test('the saved catalog lookup skips removed and provider-only entries', () => {
  const definition=published();
  assert.equal(findSmartDownloadDefinition([definition],DATABASE_ID),definition);
  assert.equal(findSmartDownloadDefinition([
    published({dataset:{...definition.dataset!,removed:true}}),
  ],DATABASE_ID),undefined);
  assert.equal(findSmartDownloadDefinition([providerDefinition()],DATABASE_ID),undefined);
  assert.equal(findSmartDownloadDefinition([definition],'hadith-json:muslim'),undefined);
});
