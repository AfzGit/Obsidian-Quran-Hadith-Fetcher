import assert from 'node:assert/strict';
import test from 'node:test';
import { HadithDatasetsProvider } from '../../providers/hadith-datasets/provider.js';
import type { HttpClient } from '../../core/http.js';
import type { OfflineDatabaseDefinition, OfflineDatabaseStore, InstalledOfflineDatabase, OfflineInstallProgress } from '../../domain/offline.js';
import type { PersistentJsonStore } from '../../core/cache.js';

const translation={id:'en',language:'en',name:'English',providerId:'hadith-datasets'} as const;
function signal():AbortSignal{return new AbortController().signal;}

class FakeOfflineStore implements OfflineDatabaseStore {
  constructor(private readonly values=new Map<string,unknown>()){}
  async listInstalled():Promise<InstalledOfflineDatabase[]>{return [];}
  async has(databaseId:string):Promise<boolean>{
    for(const key of this.values.keys()) if(key.startsWith(`${databaseId}:`)) return true;
    return false;
  }
  async getJson<T>(databaseId:string,partId:string):Promise<T|null>{
    const value=this.values.get(`${databaseId}:${partId}`);
    return value===undefined?null:value as T;
  }
  async install(_definition:OfflineDatabaseDefinition,_http:HttpClient,_signal:AbortSignal,_onProgress?:(progress:OfflineInstallProgress)=>void):Promise<InstalledOfflineDatabase>{throw new Error('not used');}
  async remove(_databaseId:string):Promise<void>{}
}

function makeHttp(rows:unknown[], calls:string[]=[]):HttpClient{
  return {
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string)=>{
      calls.push(url);
      if(url.includes('Sahih%20al-Bukhari.json')) return {status:200,json:rows as T,headers:{}};
      throw new Error(`unexpected URL: ${url}`);
    },
  };
}

function row(number:number,grade='Sahih (Darussalam)'){
  return {
    'Book':'Sahih al-Bukhari',
    'Chapter_Number':1,
    'Chapter_Title_Arabic':'باب',
    'Chapter_Title_English':'Chapter: Revelation',
    'Arabic_Text':`AR${number}`,
    'English_Text':`EN${number}`,
    'Grade':grade,
    'Reference':`https://sunnah.com/bukhari:${number}`,
    'In-book reference':`Book 1, Hadith ${number}`,
  };
}

test('Hadith Datasets reads Arabic, English, grading, and the dataset reference link',async()=>{
  const provider=new HadithDatasetsProvider(makeHttp([row(1)]),()=>false);
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},translation,{signal:signal()});
  assert.equal(result.collectionName,'Sahih Al-Bukhari');
  assert.equal(result.arabic,'AR1');
  assert.equal(result.english,'EN1');
  assert.deepEqual(result.grades,[{id:'sahih\u0000darussalam',text:'Sahih',author:'Darussalam'}]);
  assert.equal(result.source.sourceUrl,'https://sunnah.com/bukhari:1');
});

test('Hadith Datasets indexes canonical lettered references and ranges',async()=>{
  const provider=new HadithDatasetsProvider(makeHttp([row(1),row(2,''),row(3,'Hasan (Al-Albani)')]),()=>false);
  const results=await provider.fetchHadithRange({kind:'hadith',collectionId:'bukhari',hadithNumber:1,endHadithNumber:3},translation,{signal:signal()});
  assert.deepEqual(results.map(result=>result.english),['EN1','EN2','EN3']);
  assert.deepEqual(results[1]?.grades,[]);
  assert.equal(results[2]?.grades[0]?.author,'Al-Albani');
  const letteredProvider=new HadithDatasetsProvider(makeHttp([{...row(1),Reference:'https://sunnah.com/bukhari:1a'}]),()=>false);
  const lettered=await letteredProvider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:'1a'},translation,{signal:signal()});
  assert.equal(lettered.english,'EN1');
});

test('Hadith Datasets loads an installed offline database before the network',async()=>{
  const calls:string[]=[];
  const offline=new FakeOfflineStore(new Map([['hadith-datasets:bukhari:book',[row(1,'')]]]));
  const provider=new HadithDatasetsProvider(makeHttp([],calls),()=>true,offline);
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},translation,{signal:signal()});
  assert.equal(result.english,'EN1');
  assert.equal(calls.length,0);
});

test('Hadith Datasets installs the published book before downloading it',async()=>{
  const calls:string[]=[];
  const values=new Map<string,unknown>();
  const offline=new FakeOfflineStore(values);
  const requested:string[]=[];
  const provider=new HadithDatasetsProvider(makeHttp([],calls),()=>false,offline,undefined,async databaseId=>{
    requested.push(databaseId);
    values.set(`${databaseId}:book`,[row(1)]);
    return true;
  });
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},translation,{signal:signal()});
  assert.deepEqual(requested,['hadith-datasets:bukhari']);
  assert.equal(result.english,'EN1');
  assert.equal(calls.length,0);
});

test('Hadith Datasets keeps the network path when smart download declines',async()=>{
  const calls:string[]=[];
  const provider=new HadithDatasetsProvider(makeHttp([row(1)],calls),()=>false,new FakeOfflineStore(),undefined,async()=>false);
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},translation,{signal:signal()});
  assert.equal(result.english,'EN1');
  assert.equal(calls.length,1);
});

class FakePersistentJsonStore implements PersistentJsonStore {
  private readonly values=new Map<string,unknown>();
  async get<T>(key:string):Promise<T|null>{return this.values.has(key)?this.values.get(key) as T:null;}
  async set<T>(key:string,value:T):Promise<void>{this.values.set(key,value);}
  async delete(key:string):Promise<void>{this.values.delete(key);}
  async clear():Promise<void>{this.values.clear();}
}

test('Hadith Datasets installs a real database even when a persistent book cache exists',async()=>{
  let networkCalls=0;
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string)=>{
      networkCalls++;
      throw new Error(`network should not be used: ${url}`);
    },
  };
  const persistent=new FakePersistentJsonStore();
  await persistent.set('hadith-datasets:2026-02-09:bukhari:book',[row(1)]);
  const values=new Map<string,unknown>();
  const offline=new FakeOfflineStore(values);
  const requested:string[]=[];
  const provider=new HadithDatasetsProvider(http,()=>true,offline,persistent,async databaseId=>{
    requested.push(databaseId);
    values.set(`${databaseId}:book`,[{...row(1),English_Text:'INSTALLED'}]);
    return true;
  });
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},translation,{signal:signal()});
  assert.deepEqual(requested,['hadith-datasets:bukhari']);
  assert.equal(result.english,'INSTALLED');
  assert.equal(networkCalls,0);
});

test('Hadith Datasets reports persistent and memory cache hits',async()=>{
  const translationRef={id:'en',language:'en',name:'English',providerId:'hadith-datasets'} as const;
  const reference={kind:'hadith' as const,collectionId:'bukhari',hadithNumber:1};
  const persistent=new FakePersistentJsonStore();
  await persistent.set('hadith-datasets:2026-02-09:bukhari:book',[row(1)]);
  const provider=new HadithDatasetsProvider(makeHttp([]),()=>true,undefined,persistent);
  assert.equal(await provider.isRangeCached([reference],translationRef.id),true);
  assert.equal(await new HadithDatasetsProvider(makeHttp([]),()=>false,undefined,persistent).isRangeCached([reference],translationRef.id),false);
});

test('Hadith Datasets does not apply the online range cap to an installed book',async()=>{
  const calls:string[]=[];
  const rows=Array.from({length:201},(_,index)=>row(index+1,''));
  const offline=new FakeOfflineStore(new Map([['hadith-datasets:bukhari:book',rows]]));
  const provider=new HadithDatasetsProvider(makeHttp([],calls),()=>true,offline);
  const results=await provider.fetchHadithRange({kind:'hadith',collectionId:'bukhari',hadithNumber:1,endHadithNumber:201},translation,{signal:signal()});
  assert.equal(results.length,201);
  assert.equal(calls.length,0);
});

test('Hadith Datasets keeps the online range cap without an installed book',async()=>{
  const provider=new HadithDatasetsProvider(makeHttp([row(1)]),()=>false);
  await assert.rejects(
    () => provider.fetchHadithRange({kind:'hadith',collectionId:'bukhari',hadithNumber:1,endHadithNumber:201},translation,{signal:signal()}),
    (error:unknown)=>error instanceof Error && /limited to 200/u.test(error.message),
  );
});

test('Hadith Datasets exposes an offline database for every collection',async()=>{
  const provider=new HadithDatasetsProvider(makeHttp([]),()=>false);
  const definitions=await provider.listOfflineDatabases({signal:signal()});
  assert.equal(definitions.length,6);
  const bukhari=definitions.find(definition=>definition.id==='hadith-datasets:bukhari');
  assert.ok(bukhari);
  assert.equal(bukhari.parts.length,1);
  assert.ok(bukhari.parts[0]?.url.includes('Sahih%20al-Bukhari.json'));
  assert.equal(bukhari.parts[0]?.fileName,'book.json');
});

test('Hadith Datasets reports a missing reference clearly',async()=>{
  const provider=new HadithDatasetsProvider(makeHttp([row(1)]),()=>false);
  await assert.rejects(
    () => provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:9},translation,{signal:signal()}),
    /Hadith 9 was not found in Sahih Al-Bukhari/,
  );
});
