import assert from 'node:assert/strict';
import test from 'node:test';
import {
  describeOfflineRequirement,
  missingOfflineRequirements,
  offlineFetchLimitMessage,
  quranOfflineRequirements,
  tafsirOfflineRequirement,
} from '../../core/offline-requirements.js';
import type { TafsirDefinition, TranslationDefinition } from '../../domain/models.js';

const hilaliKhan:TranslationDefinition={id:'1948',language:'en',name:'Hilali-Khan',providerId:'quranpedia'};
const clearQuran:TranslationDefinition={id:'13661',language:'en',name:'The Clear Quran',author:'Dr. Mustafa Khattab',providerId:'quranpedia'};
const ibnKathir:TafsirDefinition={id:'en-tafsir-ibn-kathir',name:'Tafsir Ibn Kathir',author:'Hafiz Ibn Kathir',language:'en',providerId:'tafsir-spa5k',groupId:'ibn-kathir',groupName:'Tafsir Ibn Kathir'};

function labels(entries:ReadonlyArray<readonly [string,string]>):Map<string,string>{
  return new Map(entries);
}

test('Quran offline requirements match each provider database layout',()=>{
  assert.deepEqual(quranOfflineRequirements('quran-api',hilaliKhan)?.map(item=>item.ids),[
    ['quran-api:arabic'],
    ['quran-api:1948'],
  ]);
  assert.deepEqual(quranOfflineRequirements('quran-project',hilaliKhan)?.map(item=>item.ids),[
    ['quran-project:complete'],
  ]);
  assert.deepEqual(quranOfflineRequirements('quranenc',hilaliKhan)?.map(item=>item.ids),[
    ['quranenc:1948'],
    ['quranenc:arabic'],
  ]);
  assert.deepEqual(quranOfflineRequirements('quranpedia',hilaliKhan)?.map(item=>item.ids),[
    ['quranpedia:translation-1948'],
    ['quranpedia:core','quranpedia:complete'],
  ]);
  assert.deepEqual(quranOfflineRequirements('tanzil',{...hilaliKhan,id:'en.hilali',providerId:'tanzil'},'quran-simple')?.map(item=>item.ids),[
    ['tanzil:quran-simple'],
    ['tanzil:en.hilali'],
  ]);
  assert.equal(quranOfflineRequirements('alquran-cloud',hilaliKhan),undefined);
});

test('missing requirements accept any installed alternative',()=>{
  const requirements=quranOfflineRequirements('quranpedia',hilaliKhan) ?? [];
  assert.deepEqual(
    missingOfflineRequirements(requirements,new Set(['quranpedia:complete'])).map(item=>item.label),
    ['the selected Quran translation'],
  );
  assert.deepEqual(missingOfflineRequirements(requirements,new Set(['quranpedia:core','quranpedia:translation-1948'])),[]);
});

test('Quranpedia limit message names the missing selected translation and its download',()=>{
  const message=offlineFetchLimitMessage({
    kind:'Quran',
    limit:30,
    providerName:'Quranpedia',
    requirements:quranOfflineRequirements('quranpedia',hilaliKhan),
    installed:new Set(['quranpedia:core']),
    catalogLabels:labels([
      ['quranpedia:core','Quranpedia - Core Database'],
      ['quranpedia:translation-1948','Hilali-Khan — English'],
    ]),
  });
  assert.equal(message,'Quran fetch limit is 30 ayahs. Not downloaded: the selected Quran translation (“Hilali-Khan — English”). Download it from Settings → General → Offline databases, or raise the Quran fetch limit.');
});

test('Quranpedia limit message names both missing databases when neither is downloaded',()=>{
  const message=offlineFetchLimitMessage({
    kind:'Quran',
    limit:12,
    providerName:'Quranpedia',
    requirements:quranOfflineRequirements('quranpedia',clearQuran),
    installed:new Set(),
    catalogLabels:labels([
      ['quranpedia:core','Quranpedia - Core Database'],
      ['quranpedia:translation-13661','The Clear Quran — English'],
    ]),
  });
  assert.equal(message,'Quran fetch limit is 12 ayahs. Not downloaded: the selected Quran translation (“The Clear Quran — English”) and the Arabic Quran database (“Quranpedia - Core Database”). Download them from Settings → General → Offline databases, or raise the Quran fetch limit.');
});

test('Quran API limit message names only the Arabic database when the translation is installed',()=>{
  const message=offlineFetchLimitMessage({
    kind:'Quran',
    limit:30,
    providerName:'Quran API',
    requirements:quranOfflineRequirements('quran-api',hilaliKhan),
    installed:new Set(['quran-api:1948']),
    catalogLabels:labels([['quran-api:arabic','Quran API - Arabic']]),
  });
  assert.equal(message,'Quran fetch limit is 30 ayahs. Not downloaded: the Arabic Quran database (“Quran API - Arabic”). Download it from Settings → General → Offline databases, or raise the Quran fetch limit.');
});

test('providers without offline databases explain that there is nothing to download',()=>{
  const message=offlineFetchLimitMessage({
    kind:'Quran',
    limit:30,
    providerName:'Al Quran Cloud',
    requirements:quranOfflineRequirements('alquran-cloud',hilaliKhan),
    installed:new Set(),
    catalogLabels:new Map(),
  });
  assert.equal(message,'Quran fetch limit is 30 ayahs. Al Quran Cloud has no offline databases to download; raise the Quran fetch limit to insert longer ranges.');
});

test('an installed translation reports the plain limit without a download hint',()=>{
  const message=offlineFetchLimitMessage({
    kind:'Quran',
    limit:30,
    providerName:'Quranpedia',
    requirements:quranOfflineRequirements('quranpedia',hilaliKhan),
    installed:new Set(['quranpedia:core','quranpedia:translation-1948']),
    catalogLabels:new Map(),
  });
  assert.equal(message,'Quran fetch limit is 30 ayahs.');
});

test('limit messages fall back to provider names when the catalog has no label',()=>{
  const message=offlineFetchLimitMessage({
    kind:'Quran',
    limit:30,
    providerName:'Quranpedia',
    requirements:quranOfflineRequirements('quranpedia',clearQuran),
    installed:new Set(['quranpedia:core']),
    catalogLabels:new Map(),
  });
  assert.equal(message,'Quran fetch limit is 30 ayahs. Not downloaded: the selected Quran translation (“The Clear Quran — Dr. Mustafa Khattab”). Download it from Settings → General → Offline databases, or raise the Quran fetch limit.');
});

test('Tanzil limit message requires the selected Arabic text and names the selected translation',()=>{
  const translation:TranslationDefinition={id:'en.hilali',language:'en',name:'Hilali & Khan',author:'Muhammad Taqi-ud-Din Al-Hilali and Muhammad Muhsin Khan',providerId:'tanzil'};
  const requirements=quranOfflineRequirements('tanzil',translation,'quran-simple') ?? [];
  assert.deepEqual(missingOfflineRequirements(requirements,new Set(['tanzil:quran-simple-min'])).map(item=>item.label),['the selected Quran Arabic text','the selected Quran translation']);
  assert.deepEqual(missingOfflineRequirements(requirements,new Set(['tanzil:quran-simple','tanzil:en.hilali'])),[]);
  assert.equal(offlineFetchLimitMessage({
    kind:'Quran',limit:30,providerName:'Tanzil',requirements,
    installed:new Set(['tanzil:quran-simple','tanzil:en.hilali']),catalogLabels:new Map(),
  }),'Quran fetch limit is 30 ayahs.');
  assert.equal(offlineFetchLimitMessage({
    kind:'Quran',limit:30,providerName:'Tanzil',requirements,
    installed:new Set(['tanzil:quran-simple-min','tanzil:en.hilali']),
    catalogLabels:labels([['tanzil:en.hilali','Hilali & Khan — English']]),
  }),'Quran fetch limit is 30 ayahs. Not downloaded: the selected Quran Arabic text (“Tanzil Quran Text — Simple”). Download it from Settings → General → Offline databases, or raise the Quran fetch limit.');
});

test('Tafsir limit message names the selected Tafsir database',()=>{
  const requirement=tafsirOfflineRequirement('tafsir-spa5k',ibnKathir);
  assert.ok(requirement);
  assert.equal(describeOfflineRequirement(requirement,labels([['tafsir-spa5k:en-tafsir-ibn-kathir','Tafsir Ibn Kathir — English']])),'the selected Tafsir (“Tafsir Ibn Kathir — English”)');
  const message=offlineFetchLimitMessage({
    kind:'Tafsir',
    limit:30,
    providerName:'Spa5k Tafsir',
    requirements:requirement ? [requirement] : undefined,
    installed:new Set(),
    catalogLabels:labels([['tafsir-spa5k:en-tafsir-ibn-kathir','Tafsir Ibn Kathir — English']]),
  });
  assert.equal(message,'Tafsir fetch limit is 30 ayahs. Not downloaded: the selected Tafsir (“Tafsir Ibn Kathir — English”). Download it from Settings → General → Offline databases, or raise the Tafsir fetch limit.');
});

test('Tafsir providers without offline databases explain that there is nothing to download',()=>{
  assert.equal(tafsirOfflineRequirement('tafsir-ummahapi',ibnKathir),undefined);
  const message=offlineFetchLimitMessage({
    kind:'Tafsir',
    limit:30,
    providerName:'UmmahAPI Tafsir',
    requirements:undefined,
    installed:new Set(),
    catalogLabels:new Map(),
  });
  assert.equal(message,'Tafsir fetch limit is 30 ayahs. UmmahAPI Tafsir has no offline databases to download; raise the Tafsir fetch limit to insert longer ranges.');
});
