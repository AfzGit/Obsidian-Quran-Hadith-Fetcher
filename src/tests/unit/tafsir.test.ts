import assert from 'node:assert/strict';
import test from 'node:test';
import type { HttpClient } from '../../core/http.js';
import { groupTafsirDefinitions, preferredTafsirDefinition, tafsirGroupKey } from '../../core/tafsir.js';
import { Spa5kTafsirProvider } from '../../providers/tafsir-spa5k/provider.js';
import { QuranpediaTafsirProvider } from '../../providers/tafsir-quranpedia/provider.js';
import type { TafsirDefinition } from '../../domain/models.js';

function signal():AbortSignal{return new AbortController().signal;}

const editions=[
  {id:308,slug:'ar-tafsir-as-saadi',name:'Tafsir As-Saadi',author_name:'Saddi',language_name:'arabic'},
  {id:309,slug:'ar-tafseer-al-saddi',name:'Tafseer Al Saadi - Arabic',author_name:'Saddi',language_name:'arabic'},
  {id:283,slug:'sq-saadi',name:'Tafsir As-Saadi',author_name:'Tafsir As-Saadi',language_name:'albanian'},
  {id:35,slug:'en-tafisr-ibn-kathir',name:'Tafsir Ibn Kathir',author_name:'Hafiz Ibn Kathir',language_name:'english'},
  {id:160,slug:'ur-tafseer-ibn-e-kaseer',name:'Tafsir Ibn Kathir',author_name:'Hafiz Ibn Kathir',language_name:'urdu'},
  {id:161,slug:'tafseer-ibn-e-kaseer-urdu',name:'Tafsir Ibn Kathir',author_name:'Hafiz Ibn Kathir',language_name:'urdu'},
];

test('tafsir editions group the same work across languages',()=>{
  const definitions:TafsirDefinition[]=editions.map(item=>({
    id:item.slug,name:item.name,author:item.author_name,language:item.language_name,
    providerId:'tafsir-spa5k',groupId:'',groupName:item.name,
  })).map(item=>({...item,groupId:tafsirGroupKey(item)}));
  const groups=groupTafsirDefinitions(definitions);
  const saadi=groups.find(group=>group.name.includes('Saadi'));
  assert.ok(saadi);
  assert.deepEqual(saadi.definitions.map(item=>item.language),['albanian','arabic']);
  assert.equal(saadi.definitions.filter(item=>item.language==='arabic').length,1);
  const kathir=groups.find(group=>group.name.includes('Kathir'));
  assert.ok(kathir);
  assert.deepEqual(kathir.definitions.map(item=>item.language),['english','urdu']);
  assert.equal(kathir.definitions.filter(item=>item.language==='urdu').length,1);
});

test('default tafsir prefers Ibn Kathir in English',()=>{
  const definitions:TafsirDefinition[]=[
    {id:'other',name:'Other',language:'en',providerId:'x',groupId:'other',groupName:'Other'},
    {id:'ibn-ar',name:'Tafsir Ibn Kathir',language:'ar',providerId:'x',groupId:'ibn',groupName:'Tafsir Ibn Kathir'},
    {id:'ibn-en',name:'Tafsir Ibn Kathir',language:'en',providerId:'x',groupId:'ibn',groupName:'Tafsir Ibn Kathir'},
  ];
  assert.equal(preferredTafsirDefinition(definitions)?.id,'ibn-en');
});

test('spa5k tafsir provider lists editions and returns the requested ayah range',async()=>{
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string)=>{
      if(url.endsWith('/editions.json')) return {status:200,json:editions as unknown as T,headers:{}};
      if(url.endsWith('/en-tafisr-ibn-kathir/1.json')) return {status:200,json:[{text:'Ayah one'},{text:'Ayah two'},{text:'Ayah three'}] as unknown as T,headers:{}};
      throw new Error(`unexpected URL: ${url}`);
    },
  };
  const provider=new Spa5kTafsirProvider(http,()=>false);
  const tafsirs=await provider.listTafsirs({signal:signal()});
  const kathir=tafsirs.find(item=>item.id==='en-tafisr-ibn-kathir')!;
  const result=await provider.fetchTafsir({kind:'quran',surah:1,startAyah:2,endAyah:3},kathir,{signal:signal()});
  assert.equal(result.name,'Tafsir Ibn Kathir');
  assert.deepEqual(result.ayahs.map(item=>item.text),['Ayah two','Ayah three']);
});

test('Quranpedia tafsir batches, orders, and caches per-ayah requests',async()=>{
  const calls:string[]=[];
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string):Promise<{status:number;json:T;headers:Record<string,string>}>=>{
      calls.push(url);
      const ayah=Number(/\/ayah\/1\/(\d+)\/book\//u.exec(url)?.[1]);
      const text=ayah===2?'Two':ayah===3?'Three':undefined;
      return {status:200,json:{content:text?[{text}]:[]} as unknown as T,headers:{}};
    },
  };
  const provider=new QuranpediaTafsirProvider(http,()=>true);
  const tafsir=(await provider.listTafsirs({signal:signal()})).find(item=>item.id==='521')!;
  const reference={kind:'quran' as const,surah:1,startAyah:2,endAyah:3};
  const result=await provider.fetchTafsir(reference,tafsir,{signal:signal()});
  assert.deepEqual(result.ayahs.map(item=>[item.reference.startAyah,item.text]),[[2,'Two'],[3,'Three']]);
  assert.equal(calls.length,2);
  await provider.fetchTafsir(reference,tafsir,{signal:signal()});
  assert.equal(calls.length,2);
});

test('Quranpedia tafsir skips ayahs without text',async()=>{
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string):Promise<{status:number;json:T;headers:Record<string,string>}>=>{
      const ayah=Number(/\/ayah\/1\/(\d+)\/book\//u.exec(url)?.[1]);
      return {status:200,json:{content:ayah===1?[{text:'Only one'}]:[]} as unknown as T,headers:{}};
    },
  };
  const provider=new QuranpediaTafsirProvider(http,()=>true);
  const tafsir=(await provider.listTafsirs({signal:signal()})).find(item=>item.id==='521')!;
  const result=await provider.fetchTafsir({kind:'quran',surah:1,startAyah:1,endAyah:3},tafsir,{signal:signal()});
  assert.deepEqual(result.ayahs.map(item=>item.text),['Only one']);
});
