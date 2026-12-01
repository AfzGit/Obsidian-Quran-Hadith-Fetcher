import assert from 'node:assert/strict';
import test from 'node:test';
import { SunnahComProvider, SUNNAHCOM_DATASET_DATE } from '../../providers/sunnahcom/provider.js';
import { OfflineDatabaseRequiredError } from '../../domain/offline.js';
import type { HttpClient } from '../../core/http.js';
import type { OfflineDatabaseDefinition, OfflineDatabaseStore, InstalledOfflineDatabase, OfflineInstallProgress } from '../../domain/offline.js';

const translation={id:'en',language:'en',name:'English',providerId:'sunnahcom'} as const;
function signal():AbortSignal{return new AbortController().signal;}

class FakeOfflineStore implements OfflineDatabaseStore {
  reads=0;
  revisionValue:string|null='install-1';
  constructor(private readonly values=new Map<string,unknown>()){}
  async listInstalled():Promise<InstalledOfflineDatabase[]>{return [];}
  async getJson<T>(databaseId:string,partId:string):Promise<T|null>{
    this.reads++;
    const value=this.values.get(`${databaseId}:${partId}`);
    return value===undefined?null:value as T;
  }
  async revision():Promise<string|null>{return this.revisionValue;}
  async install(_definition:OfflineDatabaseDefinition,_http:HttpClient,_signal:AbortSignal,_onProgress?:(progress:OfflineInstallProgress)=>void):Promise<InstalledOfflineDatabase>{throw new Error('not used');}
  async remove(_databaseId:string):Promise<void>{}
}

function row(number:string){
  return {
    collection:'muslim',
    bookNumber:'1',
    hadithNumber:number,
    englishBabName:'Chapter: Faith',
    arabicBabName:'باب',
    arabicText:'[prematn]حَدَّثَنَا [narrator id="1" role="chain"]سُفْيَانُ[/narrator][/prematn][matn]إِنَّمَا الأَعْمَالُ بِالنِّيَّاتِ[/matn]',
    englishText:'Narrated Umar:<p>Actions are judged by intentions &amp; deeds.<p>',
    englishgrade1:'[{"graded_by":"Zubair `Aliza\'i","grade":"Sahih","priority":40},{"graded_by":"Test","grade":"Hasan","priority":10}]',
  };
}

test('Sunnah.com lists the complete offline snapshot and release assets',async()=>{
  const provider=new SunnahComProvider(new FakeOfflineStore());
  const collections=await provider.listCollections({signal:signal()});
  assert.equal(collections.length,17);
  assert.deepEqual(collections.slice(0,3).map(item=>item.id),['bukhari','muslim','nasai']);
  const definitions=await provider.listOfflineDatabases({signal:signal()});
  assert.equal(definitions.length,17);
  const muslim=definitions.find(definition=>definition.id==='sunnahcom:muslim');
  assert.ok(muslim);
  assert.ok(muslim.parts[0]?.url.includes(`/download/sunnahcom-${SUNNAHCOM_DATASET_DATE}/`));
  assert.ok(muslim.parts[0]?.url.endsWith('/muslim.json'));
  assert.equal(muslim.parts[0]?.fileName,'book.json');
});

test('Sunnah.com parses tagged Arabic, paragraph English, grades, and a canonical link',async()=>{
  const offline=new FakeOfflineStore(new Map([['sunnahcom:muslim:book',[row('8 a')]]]));
  const provider=new SunnahComProvider(offline);
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'muslim',hadithNumber:'8a'},translation,{signal:signal()});
  assert.equal(result.collectionName,'Sahih Muslim');
  assert.equal(result.arabic,'حَدَّثَنَا سُفْيَانُ إِنَّمَا الأَعْمَالُ بِالنِّيَّاتِ');
  assert.equal(result.english,'Narrated Umar: Actions are judged by intentions & deeds.');
  assert.deepEqual(result.grades,[
    {id:'sahih\u0000zubair `aliza\'i',text:'Sahih',author:"Zubair `Aliza'i"},
    {id:'hasan\u0000test',text:'Hasan',author:'Test'},
  ]);
  assert.equal(result.source.sourceUrl,'https://sunnah.com/muslim:8a');
});

test('Sunnah.com reports a missing collection as a download request',async()=>{
  const provider=new SunnahComProvider(new FakeOfflineStore());
  await assert.rejects(
    () => provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},translation,{signal:signal()}),
    (error:unknown)=>error instanceof OfflineDatabaseRequiredError && error.databaseId==='sunnahcom:bukhari' && error.definition.label==='Sahih Al-Bukhari',
  );
});

test('Sunnah.com resolves combined and lettered canonical numbers',async()=>{
  const offline=new FakeOfflineStore(new Map([['sunnahcom:bukhari:book',[
    {...row('272, 273'),collection:'bukhari',englishText:'COMBINED'},
    {...row('402b'),collection:'bukhari',englishText:'LETTERED'},
  ]]]));
  const provider=new SunnahComProvider(offline);
  const combined=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:273},translation,{signal:signal()});
  assert.equal(combined.english,'COMBINED');
  assert.equal(combined.source.sourceUrl,'https://sunnah.com/bukhari:272');
  const lettered=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:'402b'},translation,{signal:signal()});
  assert.equal(lettered.english,'LETTERED');
  assert.equal(lettered.source.sourceUrl,'https://sunnah.com/bukhari:402b');
});

test('Sunnah.com caches a downloaded book and reloads it after reinstall',async()=>{
  const offline=new FakeOfflineStore(new Map([['sunnahcom:muslim:book',[row('1')]]]));
  const provider=new SunnahComProvider(offline);
  await provider.fetchHadith({kind:'hadith',collectionId:'muslim',hadithNumber:1},translation,{signal:signal()});
  await provider.fetchHadith({kind:'hadith',collectionId:'muslim',hadithNumber:1},translation,{signal:signal()});
  assert.equal(offline.reads,1);
  offline.revisionValue='install-2';
  await provider.fetchHadith({kind:'hadith',collectionId:'muslim',hadithNumber:1},translation,{signal:signal()});
  assert.equal(offline.reads,2);
});
