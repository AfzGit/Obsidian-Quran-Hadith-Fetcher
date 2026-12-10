import assert from 'node:assert/strict';
import test from 'node:test';
import type { HttpClient } from '../../core/http.js';
import type { OfflineDatabaseDefinition, OfflineDatabaseStore, InstalledOfflineDatabase, OfflineInstallProgress } from '../../domain/offline.js';
import { AppError } from '../../core/errors.js';
import { HadithApiProvider } from '../../providers/hadith-api/provider.js';
import { QuranEncProvider } from '../../providers/quranenc/provider.js';
import { QuranApiProvider } from '../../providers/quran-api/provider.js';
import { UmmahApiQuranProvider } from '../../providers/ummahapi/provider.js';
import { UmmahApiTafsirProvider } from '../../providers/tafsir-ummahapi/provider.js';
import { HadithPagesProvider } from '../../providers/hadith-pages/provider.js';

const signal=():AbortSignal=>new AbortController().signal;

class FakeOffline implements OfflineDatabaseStore {
  constructor(private readonly values=new Map<string,unknown>(), private readonly installed:InstalledOfflineDatabase[]=[]){}
  async listInstalled():Promise<InstalledOfflineDatabase[]>{return this.installed;}
  async getJson<T>(databaseId:string,partId:string):Promise<T|null>{const value=this.values.get(`${databaseId}:${partId}`);return value===undefined?null:value as T;}
  async install(_definition:OfflineDatabaseDefinition,_http:HttpClient,_signal:AbortSignal,_onProgress?:(progress:OfflineInstallProgress)=>void):Promise<InstalledOfflineDatabase>{throw new Error('not used');}
  async remove(_databaseId:string):Promise<void>{}
}

function offlineResponse<T>(json:unknown):{status:number;json:T;headers:Record<string,string>} {
  return {status:200,json:json as T,headers:{}};
}

function isParseError(error:unknown):boolean {
  return error instanceof AppError && error.kind==='parse';
}

test('hadith-api rebuilds a failed Sahih Muslim reference index on the next fetch',async()=>{
  let indexCalls=0;
  let failIndex=true;
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string)=>{
      // The crosswalk edition has no per-Hadith number in its path.
      if(/\/editions\/eng-muslim(?:\.min)?\.json$/u.test(url)){
        indexCalls++;
        if(failIndex) throw new AppError('Could not reach the reference edition.','network');
        return offlineResponse<T>({hadiths:[{hadithnumber:500,arabicnumber:'203'}]});
      }
      if(url.includes('/ara-muslim/500.min.json')) return offlineResponse<T>({hadiths:[{hadithnumber:500,text:'AR'}]});
      if(url.includes('/eng-muslim/500.min.json')) return offlineResponse<T>({hadiths:[{hadithnumber:500,text:'EN'}]});
      throw new Error(`unexpected URL: ${url}`);
    },
  };
  const provider=new HadithApiProvider(http,()=>false);
  const translation={id:'eng',language:'en',name:'English',providerId:'hadith-api'};
  const reference={kind:'hadith' as const,collectionId:'muslim',hadithNumber:203};

  await assert.rejects(
    () => provider.fetchHadith(reference,translation,{signal:signal()}),
    (error:unknown)=>error instanceof AppError,
  );
  // Both the CDN and the raw mirror failed, so the index was never cached.
  assert.equal(indexCalls,2);

  failIndex=false;
  const result=await provider.fetchHadith(reference,translation,{signal:signal()});
  assert.equal(result.english,'EN');
  assert.equal(result.arabic,'AR');
  // A third request proves the rejected promise was cleared, not reused.
  assert.equal(indexCalls,3);
});

test('quranenc falls back to the online edition when only Arabic is installed',async()=>{
  let networkUsed=false;
  const http:HttpClient={
    getText:async()=>{throw new Error('not used');},
    getJson:async<T>(url:string)=>{
      networkUsed=true;
      assert.ok(url.includes('/translation/sura/spanish_garcia/1'));
      return offlineResponse<T>({result:[{aya:1,arabic_text:'Network Arabic',translation:'Network translation'}]});
    },
  };
  const offline=new FakeOffline(new Map([
    ['quranenc:arabic:Quran_text.csv',{format:'quranenc-csv-v1',rows:[{id:1,sura:1,aya:1,uthmani:'Arabic one'}]}],
  ]));
  const provider=new QuranEncProvider(http,()=>false,offline);
  const result=await provider.fetchQuran(
    {kind:'quran',surah:1,startAyah:1,endAyah:1},
    {id:'spanish_garcia',language:'es',name:'Spanish',providerId:'quranenc'},
    {signal:signal()},
  );
  assert.equal(networkUsed,true);
  assert.equal(result.ayahs[0]?.translation?.text,'Network translation');
});

test('quranenc falls back to the online edition when installed rows miss a requested ayah',async()=>{
  let networkUsed=false;
  const http:HttpClient={
    getText:async()=>{throw new Error('not used');},
    getJson:async<T>()=>{
      networkUsed=true;
      return offlineResponse<T>({result:[
        {aya:1,translation:'Online one'},
        {aya:2,translation:'Online two'},
      ]});
    },
  };
  const offline=new FakeOffline(new Map([
    ['quranenc:spanish_garcia:database',{format:'quranenc-rows-v1',rows:[{sura:1,aya:1,translation:'Offline one'}]}],
  ]));
  const provider=new QuranEncProvider(http,()=>false,offline);
  const result=await provider.fetchQuran(
    {kind:'quran',surah:1,startAyah:1,endAyah:2},
    {id:'spanish_garcia',language:'es',name:'Spanish',providerId:'quranenc'},
    {signal:signal()},
  );
  assert.equal(networkUsed,true);
  assert.deepEqual(result.ayahs.map(ayah=>ayah.translation?.text),['Online one','Online two']);
});

test('quran-api reuses installed Arabic during whole-surah retrieval and keeps offline sources',async()=>{
  const calls:string[]=[];
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string)=>{
      calls.push(url);
      if(url.includes('ara-quranacademy')) throw new Error('offline Arabic must not be downloaded again');
      if(url.endsWith('/eng-muhammadtaqiudd/104.min.json')){
        return offlineResponse<T>({chapter:Array.from({length:9},(_,i)=>({chapter:104,verse:i+1,text:`EN${i+1}`}))});
      }
      throw new Error(`unexpected URL: ${url}`);
    },
  };
  const offline=new FakeOffline(new Map([
    ['quran-api:arabic:arabic',Array.from({length:9},(_,i)=>({sura:104,aya:i+1,text:`AR${i+1}`}))],
    ['quran-api:eng-muhammadtaqiudd:translation',Array.from({length:3},(_,i)=>({sura:104,aya:i+1,text:`OFF${i+1}`}))],
  ]));
  const provider=new QuranApiProvider(http,()=>false,offline);
  const sources:Array<{ayah:number;source:string}>=[];
  const result=await provider.fetchQuran(
    {kind:'quran',surah:104,startAyah:1,endAyah:9},
    {id:'eng-muhammadtaqiudd',language:'en',name:'Hilali-Khan',providerId:'quran-api'},
    {signal:signal(),reportSource:event=>sources.push({ayah:event.ayah,source:event.source})},
  );
  // Only the missing translation half is requested; Arabic stays offline.
  assert.deepEqual(calls,['https://cdn.jsdelivr.net/gh/fawazahmed0/quran-api@1/editions/eng-muhammadtaqiudd/104.min.json']);
  assert.deepEqual(sources.filter(entry=>entry.ayah<=3).map(entry=>entry.source),['offline','offline','offline']);
  assert.deepEqual(sources.filter(entry=>entry.ayah>3).map(entry=>entry.source),['online','online','online','online','online','online']);
  assert.deepEqual(result.ayahs.map(ayah=>ayah.arabic),Array.from({length:9},(_,i)=>`AR${i+1}`));
  assert.deepEqual(result.ayahs.map(ayah=>ayah.translation?.text),[...Array.from({length:3},(_,i)=>`OFF${i+1}`),...Array.from({length:6},(_,i)=>`EN${i+4}`)]);
});

test('hadith-api rethrows cancellation instead of hiding it behind an installed edition',async()=>{
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async()=>{throw new AppError('Operation cancelled.','cancelled');},
  };
  const offline=new FakeOffline(new Map(),[{
    id:'hadith-api:bukhari:eng',providerId:'hadith-api',kind:'hadith',label:'Sahih Al-Bukhari',
    description:'',installedAt:0,sizeBytes:0,parts:[],
  }]);
  await assert.rejects(
    () => new HadithApiProvider(http,()=>false,offline).listTranslations({signal:signal()}),
    (error:unknown)=>error instanceof AppError&&error.kind==='cancelled',
  );
});

test('quran-api rethrows cancellation instead of hiding it behind installed translations',async()=>{
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async()=>{throw new AppError('Operation cancelled.','cancelled');},
  };
  const offline=new FakeOffline(new Map(),[{
    id:'quran-api:eng-x',providerId:'quran-api',kind:'quran',label:'X — English',
    description:'',installedAt:0,sizeBytes:0,parts:[],
  }]);
  await assert.rejects(
    () => new QuranApiProvider(http,()=>false,offline).listTranslations({signal:signal()}),
    (error:unknown)=>error instanceof AppError&&error.kind==='cancelled',
  );
});

test('providers report a parse error instead of a TypeError for a null JSON root',async()=>{
  const nullRoot:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>()=>offlineResponse<T>(null),
  };

  const quranReference={kind:'quran' as const,surah:1,startAyah:1,endAyah:1};

  await assert.rejects(
    () => new QuranEncProvider(nullRoot,()=>false).fetchQuran(
      quranReference,
      {id:'spanish_garcia',language:'es',name:'Spanish',providerId:'quranenc'},
      {signal:signal()},
    ),
    isParseError,
  );

  await assert.rejects(
    () => new UmmahApiQuranProvider(nullRoot,()=>false).fetchQuran(
      quranReference,
      {id:'sahih_international',language:'en',name:'Saheeh International',providerId:'ummahapi'},
      {signal:signal()},
    ),
    isParseError,
  );

  const tafsir={id:'ibn-kathir',name:'Ibn Kathir',language:'en',providerId:'tafsir-ummahapi',groupId:'ibn-kathir',groupName:'Ibn Kathir'};
  await assert.rejects(
    () => new UmmahApiTafsirProvider(nullRoot,()=>false).listTafsirs({signal:signal()}),
    isParseError,
  );
  await assert.rejects(
    () => new UmmahApiTafsirProvider(nullRoot,()=>false).fetchTafsir(quranReference,tafsir,{signal:signal()}),
    isParseError,
  );

  await assert.rejects(
    () => new HadithPagesProvider(nullRoot,()=>false).fetchHadith(
      {kind:'hadith',collectionId:'nasai',hadithNumber:1},
      {id:'en',language:'en',name:'English',providerId:'hadith-pages'},
      {signal:signal()},
    ),
    isParseError,
  );
});
