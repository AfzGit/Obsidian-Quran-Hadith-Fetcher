import assert from 'node:assert/strict';
import test from 'node:test';
import { QuranpediaProvider } from '../../providers/quranpedia/provider.js';
import { parseQuranUnlockedMcpAyah, parseQuranUnlockedMcpTranslation } from '../../providers/quran-unlocked/parser.js';
import { hadithUnlockedMcpErrorMessage, parseHadithUnlockedMcpResponse, parseHadithUnlockedResponse } from '../../providers/hadith-unlocked/parser.js';
import { SunnahComProvider } from '../../providers/sunnahcom/provider.js';
import { AppError } from '../../core/errors.js';
import type { HttpClient } from '../../core/http.js';
import type { CollectionDefinition } from '../../domain/models.js';
import type { OfflineDatabaseDefinition, OfflineDatabaseStore, InstalledOfflineDatabase, OfflineInstallProgress } from '../../domain/offline.js';

const quranpediaTranslation={id:'1947',language:'en',name:'Saheeh International',providerId:'quranpedia'} as const;
const english={id:'en',language:'en',name:'English',providerId:'sunnahcom'} as const;

function signal():AbortSignal{return new AbortController().signal;}

function quranpediaHttp(arabic:unknown,translations:unknown):HttpClient{
  return {
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string)=>({status:200,json:(url.includes('/translation/')?translations:arabic) as T,headers:{}}),
  };
}

test('Quranpedia decodes entities in translation text and footnotes',async()=>{
  const provider=new QuranpediaProvider(quranpediaHttp(
    [{number:1,text:'AR1'}],
    [{ayah_number:1,translation_text:' 1. Fish &amp; chips [1]<br />\n<div class="foot-notes">[1] A &amp; B.</div>'}],
  ),()=>false);
  const result=await provider.fetchQuran({kind:'quran',surah:1,startAyah:1,endAyah:1},quranpediaTranslation,{signal:signal()});
  assert.equal(result.ayahs[0]?.translation?.text,'Fish & chips [1]');
  assert.deepEqual(result.ayahs[0]?.footnotes?.map(note=>note.text),['A & B.']);
});

test('Quranpedia strips underscore separators from footnote text',async()=>{
  const provider=new QuranpediaProvider(quranpediaHttp(
    [{number:1,text:'AR1'},{number:2,text:'AR2'}],
    [
      {ayah_number:1,translation_text:' 1. Body one [1]\n_____\n[1] First note._____'},
      {ayah_number:2,translation_text:' 2. Body two [2]\n_____\n_____ Second note._____'},
    ],
  ),()=>false);
  const result=await provider.fetchQuran({kind:'quran',surah:1,startAyah:1,endAyah:2},quranpediaTranslation,{signal:signal()});
  assert.deepEqual(result.ayahs.map(ayah=>ayah.footnotes?.map(note=>note.text)),[
    ['First note.'],
    ['Second note.'],
  ]);
});

test('Quranpedia keeps translations when the Arabic array is missing',async()=>{
  const provider=new QuranpediaProvider(quranpediaHttp(
    [],
    [{ayah_number:1,translation_text:'1. Translation only.'}],
  ),()=>false);
  const result=await provider.fetchQuran({kind:'quran',surah:1,startAyah:1,endAyah:1},quranpediaTranslation,{signal:signal()});
  assert.equal(result.ayahs.length,1);
  assert.equal(result.ayahs[0]?.arabic,undefined);
  assert.equal(result.ayahs[0]?.translation?.text,'Translation only.');
});

test('Quranpedia keeps a translation for an Ayah the Arabic response omits',async()=>{
  const provider=new QuranpediaProvider(quranpediaHttp(
    [{number:1,text:'AR1'}],
    [
      {ayah_number:1,translation_text:'1. One'},
      {ayah_number:2,translation_text:'2. Two'},
    ],
  ),()=>false);
  const result=await provider.fetchQuran({kind:'quran',surah:1,startAyah:1,endAyah:2},quranpediaTranslation,{signal:signal()});
  assert.deepEqual(result.ayahs.map(ayah=>ayah.reference.startAyah),[1,2]);
  assert.equal(result.ayahs[0]?.arabic,'AR1');
  assert.equal(result.ayahs[1]?.arabic,undefined);
  assert.equal(result.ayahs[1]?.translation?.text,'Two');
});

test('Quranpedia rethrows cancellation instead of serving an Arabic-only fallback',async()=>{
  const abort=new AbortController();
  abort.abort();
  const mushaf={
    data:{surahs:[{id:1,ayahs:[{number:1,text:'Arabic one'}]}]},
  };
  const store:OfflineDatabaseStore={
    listInstalled:async()=>[],
    getJson:async <T>(databaseId:string,partId:string)=>{
      if(databaseId==='quranpedia:core'&&partId==='mushafs-1') return mushaf as T;
      return null;
    },
    install:async()=>{throw new Error('not used');},
    remove:async()=>{},
  };
  const http:HttpClient={
    getText:async()=>{throw new Error('not used');},
    getJson:async()=>{throw new AppError('Operation cancelled.','cancelled');},
  };
  const provider=new QuranpediaProvider(http,()=>false,store);
  await assert.rejects(
    ()=>provider.fetchQuran({kind:'quran',surah:1,startAyah:1,endAyah:1},quranpediaTranslation,{signal:abort.signal}),
    error=>error instanceof AppError&&error.kind==='cancelled',
  );
});

test('Quran Unlocked decodes entity-escaped markdown footnotes',()=>{
  const raw={
    jsonrpc:'2.0',
    id:1,
    result:{structuredContent:{ayah:{
      arabic:{body:'AR'},
      english:{body:'Body text',footnote:'[^1]: A &amp; B.\n[^2]: C &lt;tag&gt;.'},
    }}},
  };
  const record=parseQuranUnlockedMcpAyah(raw,1);
  assert.ok(record);
  assert.deepEqual(record.footnotes.map(note=>note.text),['A & B.','C <tag>.']);
});

test('Quran Unlocked splits a footnote block that uses the bare return glyph',()=>{
  const raw={
    jsonrpc:'2.0',
    id:1,
    result:{structuredContent:{text_english:'Body text\n\n- First &amp; note ↩\n- Second <i>note</i> ↩'}},
  };
  const parsed=parseQuranUnlockedMcpTranslation(raw,1,1);
  assert.ok(parsed);
  assert.equal(parsed.text,'Body text');
  assert.deepEqual(parsed.footnotes.map(note=>note.text),['First & note','Second note']);
});

test('Hadith Unlocked decodes entities but keeps escaped markup escaped',()=>{
  const collection:CollectionDefinition={id:'bukhari',name:'Sahih &amp; Bukhari',providerId:'hadith-unlocked'};
  const raw=[{ref:'bukhari:1',num:1,body:'AR',body_en:'A &amp;lt;b&amp;gt; &amp; B&#39;s&nbsp;text'}];
  const result=parseHadithUnlockedResponse(raw,{kind:'hadith',collectionId:'bukhari',hadithNumber:1},collection,'https://hadithunlocked.com/bukhari:1');
  assert.equal(result.collectionName,'Sahih & Bukhari');
  assert.equal(result.english,"A &lt;b&gt; & B's text");
});

test('Hadith Unlocked surfaces a top-level JSON-RPC error message',()=>{
  const raw={jsonrpc:'2.0',id:1,error:{code:-32602,message:'Invalid hadith reference.'}};
  assert.equal(hadithUnlockedMcpErrorMessage(raw),'Invalid hadith reference.');
  const result=parseHadithUnlockedMcpResponse(
    raw,
    {kind:'hadith',collectionId:'bukhari',hadithNumber:1},
    {id:'bukhari',name:'Sahih Al-Bukhari',providerId:'hadith-unlocked'},
    'https://hadithunlocked.com/bukhari:1',
  );
  assert.equal(result.english,undefined);
  assert.deepEqual(result.grades,[]);
});

class FakeOfflineStore implements OfflineDatabaseStore {
  revisionValue:string|null='install-1';
  constructor(private readonly values=new Map<string,unknown>()){}
  async listInstalled():Promise<InstalledOfflineDatabase[]>{return [];}
  async getJson<T>(databaseId:string,partId:string):Promise<T|null>{
    const value=this.values.get(`${databaseId}:${partId}`);
    return value===undefined?null:value as T;
  }
  async revision():Promise<string|null>{return this.revisionValue;}
  async install(_definition:OfflineDatabaseDefinition,_http:HttpClient,_signal:AbortSignal,_onProgress?:(progress:OfflineInstallProgress)=>void):Promise<InstalledOfflineDatabase>{throw new Error('not used');}
  async remove(_databaseId:string):Promise<void>{}
}

function sunnahRow(number:string,englishText:string){
  return {
    collection:'muslim',
    hadithNumber:number,
    englishBabName:'Chapter',
    arabicText:'[matn]Arabic &amp; more[/matn]',
    englishText,
    englishgrade1:'[{"graded_by":"A &amp; B","grade":"Sahih &amp; sound"}]',
  };
}

test('Sunnah.com strips real tags before decoding escaped tags and grades',async()=>{
  const offline=new FakeOfflineStore(new Map([['sunnahcom:muslim:book',[
    sunnahRow('1','Real <p>&lt;p&gt;escaped&lt;/p&gt;</p> markup &amp; text'),
  ]]]));
  const provider=new SunnahComProvider(offline);
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'muslim',hadithNumber:1},english,{signal:signal()});
  assert.equal(result.english,'Real <p>escaped</p> markup & text');
  assert.equal(result.arabic,'Arabic & more');
  assert.deepEqual(result.grades,[{id:'sahih & sound\u0000a & b',text:'Sahih & sound',author:'A & B'}]);
});

test('Sunnah.com drops the cached book when the installed revision is removed',async()=>{
  const offline=new FakeOfflineStore(new Map([['sunnahcom:muslim:book',[sunnahRow('1','Cached text')]]]));
  const provider=new SunnahComProvider(offline);
  const first=await provider.fetchHadith({kind:'hadith',collectionId:'muslim',hadithNumber:1},english,{signal:signal()});
  assert.equal(first.english,'Cached text');
  offline.revisionValue=null;
  await assert.rejects(
    ()=>provider.fetchHadith({kind:'hadith',collectionId:'muslim',hadithNumber:1},english,{signal:signal()}),
  );
});
