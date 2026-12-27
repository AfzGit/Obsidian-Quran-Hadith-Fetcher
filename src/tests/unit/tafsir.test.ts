import assert from 'node:assert/strict';
import test from 'node:test';
import type { HttpClient } from '../../core/http.js';
import { groupTafsirDefinitions, preferredTafsirDefinition, tafsirGroupKey } from '../../core/tafsir.js';
import { AppError } from '../../core/errors.js';
import { Spa5kTafsirProvider } from '../../providers/tafsir-spa5k/provider.js';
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

test('tafsir aliases recognize hyphenated Ibn-e and Saadi name variants',()=>{
  for (const name of ['Tafsir Ibn-e-Kaseer', 'Tafsir Ibn e Kaseer', 'ibn-e-kathir', 'ur-tafseer-ibn-e-kaseer', 'tafseer-ibn-e-kaseer-urdu']) {
    assert.equal(tafsirGroupKey({name,author:''}),'ibn kathir',name);
  }
  for (const name of ["Tafsir Sa'di", 'Tafsir Sa-di', 'Tafsir As-Saadi', 'ar-tafseer-al-saddi', 'Sa’di']) {
    assert.equal(tafsirGroupKey({name,author:''}),'saadi',name);
  }
});

test('default tafsir recognizes Ibn-e-Kaseer variants in names and slugs',()=>{
  const variants:TafsirDefinition[]=[
    {id:'other',name:'Other',language:'en',providerId:'x',groupId:'other',groupName:'Other'},
    {id:'ibn-ur',name:'Tafsir Ibn-e-Kaseer',language:'ur',providerId:'x',groupId:'ibn',groupName:'Tafsir Ibn-e-Kaseer'},
    {id:'ibn-en',name:'Ibn e Kaseer',language:'en',providerId:'x',groupId:'ibn',groupName:'Ibn e Kaseer'},
  ];
  assert.equal(preferredTafsirDefinition(variants)?.id,'ibn-en');
  const slugVariants:TafsirDefinition[]=[
    {id:'other',name:'Other',language:'en',providerId:'x',groupId:'other',groupName:'Other'},
    {id:'ibn-ur',name:'ur-tafseer-ibn-e-kaseer',language:'ur',providerId:'x',groupId:'ibn',groupName:'Tafsir Ibn-e-Kaseer'},
  ];
  assert.equal(preferredTafsirDefinition(slugVariants)?.id,'ibn-ur');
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

test('spa5k tafsir reports per-ayah online and cache sources',async()=>{
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string)=>{
      if(url.endsWith('/editions.json')) return {status:200,json:editions as unknown as T,headers:{}};
      if(url.endsWith('/en-tafisr-ibn-kathir/1.json')) return {status:200,json:[{text:'Ayah one'},{text:'Ayah two'},{text:'Ayah three'}] as unknown as T,headers:{}};
      throw new Error(`unexpected URL: ${url}`);
    },
  };
  const provider=new Spa5kTafsirProvider(http,()=>true);
  const tafsir=(await provider.listTafsirs({signal:signal()})).find(item=>item.id==='en-tafisr-ibn-kathir')!;
  const first:Array<{source:string;ayah:number}>=[];
  await provider.fetchTafsir({kind:'quran',surah:1,startAyah:2,endAyah:3},tafsir,{signal:signal(),reportSource:event=>first.push({source:event.source,ayah:event.ayah})});
  assert.deepEqual(first,[{source:'online',ayah:2},{source:'online',ayah:3}]);
  const second:Array<{source:string;ayah:number}>=[];
  await provider.fetchTafsir({kind:'quran',surah:1,startAyah:2,endAyah:3},tafsir,{signal:signal(),reportSource:event=>second.push({source:event.source,ayah:event.ayah})});
  assert.deepEqual(second,[{source:'cache',ayah:2},{source:'cache',ayah:3}]);
});

test('spa5k tafsir fallback failures suggest next steps',async()=>{
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async()=>{ throw new AppError('HTTP Code 503 from GitHub.','http',503); },
  };
  const provider=new Spa5kTafsirProvider(http,()=>false);
  await assert.rejects(
    () => provider.listTafsirs({signal:signal()}),
    (error:unknown)=>{
      assert.ok(error instanceof AppError);
      assert.equal(error.kind,'http');
      assert.equal(error.status,503);
      assert.match(error.userMessage,/choose an offline database/iu);
      assert.match(error.userMessage,/switch provider/iu);
      return true;
    },
  );
});

test('spa5k tafsir provider reads editions that wrap rows in an ayahs object',async()=>{
  const wrapped=[
    {id:86,slug:'en-asbab-al-nuzul-by-al-wahidi',name:'Asbab Al-Nuzul by Al-Wahidi',author_name:'Al-Wahidi',language_name:'english'},
  ];
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string)=>{
      if(url.endsWith('/editions.json')) return {status:200,json:wrapped as unknown as T,headers:{}};
      if(url.endsWith('/en-asbab-al-nuzul-by-al-wahidi/1.json')) return {status:200,json:{ayahs:[{surah:1,ayah:1,text:'First'},{surah:1,ayah:2,text:'Second'}]} as unknown as T,headers:{}};
      throw new Error(`unexpected URL: ${url}`);
    },
  };
  const provider=new Spa5kTafsirProvider(http,()=>false);
  const tafsir=(await provider.listTafsirs({signal:signal()}))[0]!;
  const result=await provider.fetchTafsir({kind:'quran',surah:1,startAyah:1,endAyah:2},tafsir,{signal:signal()});
  assert.deepEqual(result.ayahs.map(item=>item.text),['First','Second']);
});
