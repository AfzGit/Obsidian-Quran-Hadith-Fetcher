import assert from 'node:assert/strict';
import test from 'node:test';
import { QuranApiProvider } from '../../providers/quran-api/provider.js';
import { HadithUnlockedProvider } from '../../providers/hadith-unlocked/provider.js';
import { HadithApiProvider } from '../../providers/hadith-api/provider.js';
import { HadithJsonProvider } from '../../providers/hadith-json/provider.js';
import { AppError } from '../../core/errors.js';
import type { HttpClient } from '../../core/http.js';
import type { OfflineDatabaseStore, InstalledOfflineDatabase } from '../../domain/offline.js';
import { FakeOfflineStore, FakePersistentJsonStore } from './fakes.js';

function abortSignal():AbortSignal { return new AbortController().signal; }


test('Quran API fetches targeted verse responses',async()=>{
  const calls:string[]=[];
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string)=>{
      calls.push(url);
      if(url.endsWith('/ara-quranacademy/2/1.min.json')) return {status:200,json:{data:{sura:2,aya:1,text:'AR1'}},headers:{}} as {status:number;json:T;headers:Record<string,string>};
      if(url.endsWith('/eng-muhammadtaqiudd/2/1.min.json')) return {status:200,json:{data:{sura:2,aya:1,text:'EN1'}},headers:{}} as {status:number;json:T;headers:Record<string,string>};
      throw new Error(`unexpected URL: ${url}`);
    },
  };
  const provider=new QuranApiProvider(http,()=>false);
  const result=await provider.fetchQuran(
    {kind:'quran',surah:2,startAyah:1,endAyah:1},
    {id:'eng-muhammadtaqiudd',language:'en',name:'Hilali-Khan',providerId:'quran-api'},
    {signal:abortSignal()}
  );
  assert.equal(result.ayahs[0]?.arabic,'AR1');
  assert.equal(result.ayahs[0]?.translation?.text,'EN1');
  assert.equal(calls.length,2);
  assert.ok(calls.every(url=>url.includes('/2/1.min.json')));
});

test('Quran API reports a cached range without claiming uncached ayahs',async()=>{
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string)=>{
      const translation=url.includes('eng-muhammadtaqiudd');
      return {status:200,json:{data:{sura:2,aya:1,text:translation?'EN1':'AR1'}},headers:{}} as {status:number;json:T;headers:Record<string,string>};
    },
  };
  const provider=new QuranApiProvider(http,()=>true);
  const translation={id:'eng-muhammadtaqiudd',language:'en',name:'Hilali-Khan',providerId:'quran-api'};
  await provider.fetchQuran({kind:'quran',surah:2,startAyah:1,endAyah:1},translation,{signal:abortSignal()});
  assert.equal(await provider.isRangeCached({kind:'quran',surah:2,startAyah:1,endAyah:1},translation.id),true);
  assert.equal(await provider.isRangeCached({kind:'quran',surah:2,startAyah:1,endAyah:2},translation.id),false);
});

test('Quran API uses a chapter request for sufficiently large missing ranges',async()=>{
  const calls:string[]=[];
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string)=>{
      calls.push(url);
      const isArabic=url.includes('ara-quranacademy');
      return {status:200,json:{chapter:Array.from({length:9},(_,i)=>({chapter:104,verse:i+1,text:isArabic?`AR${i+1}`:`EN${i+1}`}))},headers:{}} as {status:number;json:T;headers:Record<string,string>};
    },
  };
  const provider=new QuranApiProvider(http,()=>true);
  const translation={id:'eng-muhammadtaqiudd',language:'en',name:'Hilali-Khan',providerId:'quran-api'};
  const result=await provider.fetchQuran({kind:'quran',surah:104,startAyah:1,endAyah:5},translation,{signal:abortSignal()});
  assert.equal(result.ayahs.length,5);
  assert.equal(calls.length,2);
  assert.ok(calls.every(url=>url.endsWith('/104.min.json')));
});

test('Quran API cache is stored per ayah and satisfies a later range',async()=>{
  let calls=0;
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string)=>{
      calls++;
      const ayah=Number(url.match(/\/2\/(\d+)\.min\.json$/u)?.[1] ?? 1);
      const isArabic=url.includes('ara-quranacademy');
      if(url.includes('/104/')) return {status:200,json:{data:{sura:104,aya:ayah,text:isArabic?`AR${ayah}`:`EN${ayah}`}},headers:{}} as {status:number;json:T;headers:Record<string,string>};
      return {status:200,json:{chapter:Array.from({length:4},(_,i)=>({chapter:2,verse:i+1,text:isArabic?`AR${i+1}`:`EN${i+1}`}))},headers:{}} as {status:number;json:T;headers:Record<string,string>};
    },
  };
  const provider=new QuranApiProvider(http,()=>true);
  const translation={id:'eng-muhammadtaqiudd',language:'en',name:'Hilali-Khan',providerId:'quran-api'};
  await provider.fetchQuran({kind:'quran',surah:2,startAyah:1,endAyah:2},translation,{signal:abortSignal()});
  assert.equal(calls,4);
  const before=calls;
  const result=await provider.fetchQuran({kind:'quran',surah:2,startAyah:1,endAyah:2},translation,{signal:abortSignal()});
  assert.equal(result.ayahs.length,2);
  assert.equal(calls,before);
});

test('Quran API uses installed offline Arabic and translation data without chapter requests',async()=>{
  const calls:string[]=[];
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string)=>{
      calls.push(url);
      return {status:200,json: url.endsWith('editions.min.json') ? {
        hilali:{name:'eng-muhammadtaqiudd',author:'Muhammad Taqi Ud Din Al Hilali And Muhammad Muhsin Khan',language:'English'}
      } : {},headers:{}} as {status:number;json:T;headers:Record<string,string>};
    },
  };
  const offline=new FakeOfflineStore(new Map([
    ['quran-api:arabic:arabic',[{sura:2,aya:1,text:'AR1'}]],
    ['quran-api:eng-muhammadtaqiudd:translation',[{sura:2,aya:1,text:'EN1'}]],
  ]));
  const provider=new QuranApiProvider(http,()=>false,offline);
  const translations=await provider.listTranslations({signal:abortSignal()});
  const result=await provider.fetchQuran({kind:'quran',surah:2,startAyah:1,endAyah:1},translations[0]!,{signal:abortSignal()});
  assert.equal(result.ayahs[0]?.arabic,'AR1');
  assert.equal(result.ayahs[0]?.translation?.text,'EN1');
  assert.equal(calls.length,1);
});


test('Quran API reconstructs installed translation metadata when metadata is unavailable',async()=>{
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async()=>{throw new Error('network unavailable');},
  };
  const offline=new FakeOfflineStore(new Map([
    ['quran-api:arabic:arabic',[{sura:2,aya:1,text:'AR1'}]],
    ['quran-api:eng-muhammadtaqiudd:translation',[{sura:2,aya:1,text:'EN1'}]],
  ]));
  (offline as unknown as {listInstalled:()=>Promise<InstalledOfflineDatabase[]>}).listInstalled=async()=>[{
    id:'quran-api:eng-muhammadtaqiudd',providerId:'quran-api',kind:'quran',label:'Muhammad Taqi Ud Din Al Hilali And Muhammad Muhsin Khan — EN',description:'',installedAt:0,sizeBytes:3,parts:['translation']
  }];
  const provider=new QuranApiProvider(http,()=>false,offline);
  const translations=await provider.listTranslations({signal:abortSignal()});
  assert.equal(translations[0]?.id,'eng-muhammadtaqiudd');
  const result=await provider.fetchQuran({kind:'quran',surah:2,startAyah:1,endAyah:1},translations[0]!,{signal:abortSignal()});
  assert.equal(result.ayahs[0]?.arabic,'AR1');
  assert.equal(result.ayahs[0]?.translation?.text,'EN1');
});

test('Hadith Unlocked uses installed book data without pinging the hadith endpoint',async()=>{
  const http:HttpClient={
    getText:async()=>{throw new Error('network should not be used');},
    getJson:async()=>{throw new Error('network should not be used');},
  };
  const offline=new FakeOfflineStore(new Map([
    ['hadith-unlocked:bukhari:book',[{ref:'bukhari:1',num:1,body:'AR',body_en:'EN'}]],
  ]));
  const provider=new HadithUnlockedProvider(http,()=>false,offline);
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},{id:'en',language:'en',name:'English',providerId:'hadith-unlocked'},{signal:abortSignal()});
  assert.equal(result.arabic,'AR');
  assert.equal(result.english,'EN');
});

test('Hadith Unlocked fetches online through the MCP detail endpoint',async()=>{
  const requests:Array<{url:string;body:unknown}>=[];
  const http:HttpClient={
    getText:async()=>{throw new Error('the legacy route should not be used');},
    getJson:async()=>{throw new Error('the legacy route should not be used');},
    postJson:async<T>(url:string,body:unknown)=>{
      requests.push({url,body});
      return {status:200,json:{
        jsonrpc:'2.0',id:1,
        result:{structuredContent:{records:[{
          reference:'bukhari:1',
          number:'1',
          arabic:{title:null,chain:'AR CHAIN',body:'AR BODY'},
          english:{title:null,chain:'EN CHAIN',body:'EN BODY'},
          grade:{english:'Sahih',grader_english:'Al-Bukhari'},
        }]}},
      } as T,headers:{}};
    },
  };
  const provider=new HadithUnlockedProvider(http,()=>false);
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},{id:'en',language:'en',name:'English',providerId:'hadith-unlocked'},{signal:abortSignal()});
  assert.equal(result.arabic,'AR BODY');
  assert.equal(result.english,'EN BODY');
  assert.equal(result.englishIsnad,'EN CHAIN');
  assert.equal(result.grades[0]?.author,'Al-Bukhari');
  assert.equal(requests.length,1);
  assert.equal(requests[0]?.url,'https://hadithunlocked.com/mcp');
  const body=requests[0]?.body as {params?:{name?:string;arguments?:unknown}};
  assert.equal(body.params?.name,'lookup_hadith_detail');
  assert.deepEqual(body.params?.arguments,{reference:'bukhari:1',response_profile:'compact'});
});

test('Hadith Unlocked resolves Muwatta Malik online chapter references through the MCP endpoint',async()=>{
  const references:string[]=[];
  const http:HttpClient={
    getText:async()=>{throw new Error('the legacy route should not be used');},
    getJson:async()=>{throw new Error('the legacy route should not be used');},
    postJson:async<T>(_url:string,body:unknown)=>{
      const reference=(body as {params?:{arguments?:{reference?:string}}}).params?.arguments?.reference ?? '';
      references.push(reference);
      if(reference==='malik:42-1') return {status:200,json:{
        jsonrpc:'2.0',id:1,result:{isError:true,structuredContent:{error:'Hadith malik:42-1 was not found.'}},
      } as T,headers:{}};
      return {status:200,json:{
        jsonrpc:'2.0',id:1,result:{structuredContent:{records:[{
          reference,
          number:reference.slice('malik:'.length),
          english:{body:`BODY ${reference}`},
        }]}},
      } as T,headers:{}};
    },
  };
  const provider=new HadithUnlockedProvider(http,()=>false);
  const translation={id:'en',language:'en',name:'English',providerId:'hadith-unlocked'};
  const first=await provider.fetchHadith({kind:'hadith',collectionId:'malik',hadithNumber:1},translation,{signal:abortSignal()});
  assert.equal(first.english,'BODY malik:1-1');
  assert.equal(first.reference.hadithNumber,1);
  const chapterFortyTwo=await provider.fetchHadith({kind:'hadith',collectionId:'malik',hadithNumber:42},translation,{signal:abortSignal()});
  assert.equal(chapterFortyTwo.english,'BODY malik:42-2');
  assert.equal(chapterFortyTwo.reference.hadithNumber,42);
  assert.deepEqual(references,['malik:1-1','malik:42-1','malik:42-2']);
});

test('Hadith Unlocked offline lookup does not invent missing numeric Hadith numbers',async()=>{
  const http:HttpClient={getText:async()=>{throw new Error('network should not be used');},getJson:async()=>{throw new Error('network should not be used');}};
  const offline=new FakeOfflineStore(new Map([['hadith-unlocked:bazzar:book',{
    book:{alias:'bazzar',name_en:'Musnad Al-Bazzar'},
    entries:[{num:'2',h1:'1.00',h2:'1.00',body:'AR',body_en:'EN'}],
  }]]));
  const provider=new HadithUnlockedProvider(http,()=>false,offline);
  await assert.rejects(
    () => provider.fetchHadith({kind:'hadith',collectionId:'bazzar',hadithNumber:1},{id:'en',language:'en',name:'English',providerId:'hadith-unlocked'},{signal:abortSignal()}),
    (error:unknown)=>error instanceof AppError && error.kind==='parse' && /Hadith 1 was not found/u.test(error.message),
  );
});

test('Hadith Unlocked resolves Muwatta Malik chapter references in installed books',async()=>{
  const http:HttpClient={getText:async()=>{throw new Error('network should not be used');},getJson:async()=>{throw new Error('network should not be used');}};
  const offline=new FakeOfflineStore(new Map([['hadith-unlocked:malik:book',{
    book:{alias:'malik',name_en:'Muwatta Malik'},
    entries:[
      {num:'1-1',h1:'1.00',h2:'1.00',body:'FIRST AR',body_en:'FIRST EN'},
      {num:'1-2',h1:'1.00',h2:'1.00',body:'SECOND AR',body_en:'SECOND EN'},
      {num:'2-1',h1:'2.00',h2:'1.00',body:'CHAPTER TWO AR',body_en:'CHAPTER TWO EN'},
      {num:'42-2',h1:'42.00',h2:'1.00',body:'FORTY TWO AR',body_en:'FORTY TWO EN'},
    ],
  }]]));
  const provider=new HadithUnlockedProvider(http,()=>false,offline);
  const translation={id:'en',language:'en',name:'English',providerId:'hadith-unlocked'};
  const first=await provider.fetchHadith({kind:'hadith',collectionId:'malik',hadithNumber:1},translation,{signal:abortSignal()});
  assert.equal(first.english,'FIRST EN');
  const chapterTwo=await provider.fetchHadith({kind:'hadith',collectionId:'malik',hadithNumber:2},translation,{signal:abortSignal()});
  assert.equal(chapterTwo.english,'CHAPTER TWO EN');
  const chapterFortyTwo=await provider.fetchHadith({kind:'hadith',collectionId:'malik',hadithNumber:42},translation,{signal:abortSignal()});
  assert.equal(chapterFortyTwo.english,'FORTY TWO EN');
});

test('Hadith Unlocked surfaces the MCP not-found message',async()=>{
  const http:HttpClient={
    getText:async()=>{throw new Error('the legacy route should not be used');},
    getJson:async()=>{throw new Error('the legacy route should not be used');},
    postJson:async<T>()=>({
      status:200,
      json:{jsonrpc:'2.0',id:1,result:{isError:true,structuredContent:{error:'Hadith bukhari:999999 was not found.'}}} as T,
      headers:{},
    }),
  };
  const provider=new HadithUnlockedProvider(http,()=>false);
  await assert.rejects(
    () => provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:999999},{id:'en',language:'en',name:'English',providerId:'hadith-unlocked'},{signal:abortSignal()}),
    (error:unknown)=>error instanceof Error && /Hadith bukhari:999999 was not found/u.test(error.message),
  );
});

function installedBook(): unknown {
  return {
    format:'book-v44',
    book:{alias:'adab',title:{en:'al-Adab al-Mufrad',ar:'الأدب المفرد'}},
    chapters:[{
      number:1,
      title:{en:'Chapter',ar:'باب'},
      sections:[
        {number:1,title:{en:'One',ar:'١'},items:[
          {id:11,ref:'adab:1',number:'1',title:{en:'First',ar:'الأول'},text:{en:'FIRST EN',ar:'FIRST AR'},chain:{en:'Chain one',ar:'سند واحد'},metadata:{grades:[{grade:'صحيح',grade_en:'Sound',grader:'الألباني',grader_en:'Al-Albani'}]}},
        ]},
        {number:2,title:{en:'Two',ar:'٢'},items:[
          {id:12,ref:'adab:2',number:'2',title:{en:'Second',ar:'الثاني'},text:{en:'SECOND EN',ar:'SECOND AR'},chain:{en:'Chain two',ar:'سند اثنان'},metadata:{grades:[{grade:'حسن',grade_en:'Good',grader:'الألباني',grader_en:'Al-Albani'}]}},
          {id:13,ref:'adab:3',number:'3',title:{en:'Third',ar:'الثالث'},text:{en:'THIRD EN',ar:'THIRD AR'},chain:{en:'Chain three',ar:'سند ثلاثة'},metadata:{grades:[]}},
        ]},
      ],
    }],
  };
}

test('Hadith Unlocked reads installed book-v44 data and selects the requested Hadith',async()=>{
  const http:HttpClient={getText:async()=>{throw new Error('network should not be used');},getJson:async()=>{throw new Error('network should not be used');}};
  const offline=new FakeOfflineStore(new Map([['hadith-unlocked:adab:book',installedBook()]]));
  const provider=new HadithUnlockedProvider(http,()=>false,offline);
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'adab',hadithNumber:2},{id:'en',language:'en',name:'English',providerId:'hadith-unlocked'},{signal:abortSignal()});
  assert.equal(result.arabic,'SECOND AR');
  assert.equal(result.english,'SECOND EN');
  assert.equal(result.arabicIsnad,'سند اثنان');
  assert.equal(result.englishIsnad,'Chain two');
  assert.equal(result.title,'Second');
  assert.deepEqual(result.grades,[{id:'grade:al-albani\u0000good',text:'Good',author:'Al-Albani'}]);
});

test('Hadith Unlocked offline lookup fails loudly instead of returning the first Hadith',async()=>{
  const http:HttpClient={getText:async()=>{throw new Error('network should not be used');},getJson:async()=>{throw new Error('network should not be used');}};
  const offline=new FakeOfflineStore(new Map([['hadith-unlocked:adab:book',installedBook()]]));
  const provider=new HadithUnlockedProvider(http,()=>false,offline);
  await assert.rejects(
    () => provider.fetchHadith({kind:'hadith',collectionId:'adab',hadithNumber:99},{id:'en',language:'en',name:'English',providerId:'hadith-unlocked'},{signal:abortSignal()}),
    (error: unknown) => error instanceof AppError && error.kind === 'parse' && /Hadith 99 was not found/u.test(error.message),
  );
});

test('Hadith Unlocked resolves commentary collections by section number',async()=>{
  const http:HttpClient={getText:async()=>{throw new Error('network should not be used');},getJson:async()=>{throw new Error('network should not be used');}};
  const offline=new FakeOfflineStore(new Map([['hadith-unlocked:ibnrajab50:book',{
    format:'book-v44',
    chapters:[{number:1,sections:[
      {number:1,items:[
        {id:1,number:'11',source:{ref:'bukhari:1',number:1},text:{en:'COMMENTARY ONE',ar:'الأول'}},
        {id:2,number:'1-2',source:{ref:'muslim:1907a',number:'1907a'},text:{en:'COMMENTARY TWO',ar:'الثاني'}},
      ]},
      {number:2,items:[{id:3,number:'2',source:{ref:'muslim:8a',number:'8a'},text:{en:'COMMENTARY THREE',ar:'الثالث'}}]},
    ]}],
  }]]));
  const provider=new HadithUnlockedProvider(http,()=>false,offline);
  const first=await provider.fetchHadith({kind:'hadith',collectionId:'ibnrajab50',hadithNumber:1},{id:'en',language:'en',name:'English',providerId:'hadith-unlocked'},{signal:abortSignal()});
  assert.equal(first.english,'COMMENTARY ONE');
  const second=await provider.fetchHadith({kind:'hadith',collectionId:'ibnrajab50',hadithNumber:2},{id:'en',language:'en',name:'English',providerId:'hadith-unlocked'},{signal:abortSignal()});
  assert.equal(second.english,'COMMENTARY THREE');
});

test('Hadith Unlocked reads the current download format and resolves commentary sections',async()=>{
  const http:HttpClient={getText:async()=>{throw new Error('network should not be used');},getJson:async()=>{throw new Error('network should not be used');}};
  const offline=new FakeOfflineStore(new Map([['hadith-unlocked:ibnrajab50:book',{
    book:{alias:'ibnrajab50',name_en:"Jami' Al-Ulum wal-Hikam"},
    entries:[
      {id:1,num:'11',h1:'1.00',h2:'1.00',chain:'حَدَّثَنَا',chain_en:'EN CHAIN',body:'COMMENTARY ONE AR',body_en:'COMMENTARY ONE'},
      {id:2,num:'1-2',h1:'1.00',h2:'1.00',body:'COMMENTARY TWO AR',body_en:'COMMENTARY TWO'},
      {id:3,num:'2',h1:'1.00',h2:'2.00',body:'COMMENTARY THREE AR',body_en:'COMMENTARY THREE'},
    ],
  }]]));
  const provider=new HadithUnlockedProvider(http,()=>false,offline);
  const translation={id:'en',language:'en',name:'English',providerId:'hadith-unlocked'};
  const first=await provider.fetchHadith({kind:'hadith',collectionId:'ibnrajab50',hadithNumber:1},translation,{signal:abortSignal()});
  assert.equal(first.english,'COMMENTARY ONE');
  assert.equal(first.arabicIsnad,'حَدَّثَنَا');
  assert.equal(first.englishIsnad,'EN CHAIN');
  const exact=await provider.fetchHadith({kind:'hadith',collectionId:'ibnrajab50',hadithNumber:'1-2'},translation,{signal:abortSignal()});
  assert.equal(exact.english,'COMMENTARY TWO');
  const second=await provider.fetchHadith({kind:'hadith',collectionId:'ibnrajab50',hadithNumber:2},translation,{signal:abortSignal()});
  assert.equal(second.english,'COMMENTARY THREE');
});

test('Hadith Unlocked offline range reads the installed book once',async()=>{
  let reads=0;
  const backing=new FakeOfflineStore(new Map([['hadith-unlocked:adab:book',installedBook()]]));
  const offline:OfflineDatabaseStore={
    listInstalled:()=>backing.listInstalled(),
    getJson:async<T>(databaseId:string,partId:string)=>{reads++;return backing.getJson<T>(databaseId,partId);},
    install:(definition,http,signal,onProgress)=>backing.install(definition,http,signal,onProgress),
    remove:databaseId=>backing.remove(databaseId),
  };
  const http:HttpClient={getText:async()=>{throw new Error('network should not be used');},getJson:async()=>{throw new Error('network should not be used');}};
  const provider=new HadithUnlockedProvider(http,()=>false,offline);
  const results=await provider.fetchHadithRange({kind:'hadith',collectionId:'adab',hadithNumber:1,endHadithNumber:3},{id:'en',language:'en',name:'English',providerId:'hadith-unlocked'},{signal:abortSignal()});
  assert.deepEqual(results.map(result=>result.english),['FIRST EN','SECOND EN','THIRD EN']);
  assert.equal(reads,1);
});

test('Hadith Unlocked caches the installed book across single fetches',async()=>{
  let reads=0;
  const backing=new FakeOfflineStore(new Map([['hadith-unlocked:adab:book',installedBook()]]));
  const offline:OfflineDatabaseStore={
    listInstalled:()=>backing.listInstalled(),
    getJson:async<T>(databaseId:string,partId:string)=>{reads++;return backing.getJson<T>(databaseId,partId);},
    install:(definition,http,signal,onProgress)=>backing.install(definition,http,signal,onProgress),
    remove:databaseId=>backing.remove(databaseId),
  };
  const http:HttpClient={getText:async()=>{throw new Error('network should not be used');},getJson:async()=>{throw new Error('network should not be used');}};
  const provider=new HadithUnlockedProvider(http,()=>true,offline);
  const translation={id:'en',language:'en',name:'English',providerId:'hadith-unlocked'};
  const first=await provider.fetchHadith({kind:'hadith',collectionId:'adab',hadithNumber:1},translation,{signal:abortSignal()});
  const second=await provider.fetchHadith({kind:'hadith',collectionId:'adab',hadithNumber:2},translation,{signal:abortSignal()});
  const third=await provider.fetchHadith({kind:'hadith',collectionId:'adab',hadithNumber:2},translation,{signal:abortSignal()});
  assert.equal(first.english,'FIRST EN');
  assert.equal(second.english,'SECOND EN');
  assert.equal(third.english,'SECOND EN');
  assert.equal(reads,1);
});

test('Hadith Unlocked reloads the installed book when its revision changes',async()=>{
  let reads=0;
  let revision='install-1';
  const backing=new FakeOfflineStore(new Map([['hadith-unlocked:adab:book',installedBook()]]));
  const offline:OfflineDatabaseStore={
    listInstalled:()=>backing.listInstalled(),
    getJson:async<T>(databaseId:string,partId:string)=>{reads++;return backing.getJson<T>(databaseId,partId);},
    revision:async()=>revision,
    install:(definition,http,signal,onProgress)=>backing.install(definition,http,signal,onProgress),
    remove:databaseId=>backing.remove(databaseId),
  };
  const http:HttpClient={getText:async()=>{throw new Error('network should not be used');},getJson:async()=>{throw new Error('network should not be used');}};
  const provider=new HadithUnlockedProvider(http,()=>true,offline);
  const translation={id:'en',language:'en',name:'English',providerId:'hadith-unlocked'};
  await provider.fetchHadith({kind:'hadith',collectionId:'adab',hadithNumber:1},translation,{signal:abortSignal()});
  await provider.fetchHadith({kind:'hadith',collectionId:'adab',hadithNumber:1},translation,{signal:abortSignal()});
  assert.equal(reads,1);
  revision='install-2';
  await provider.fetchHadith({kind:'hadith',collectionId:'adab',hadithNumber:1},translation,{signal:abortSignal()});
  assert.equal(reads,2);
});

test('Hadith Unlocked rebuilds its index when the installed revision changes',async()=>{
  const values=new Map<string,unknown>([['hadith-unlocked:adab:book',{
    book:{alias:'adab'},
    entries:[{num:'1',h1:'1.00',h2:'1.00',body:'OLD AR',body_en:'OLD EN'}],
  }]]);
  let revision='install-1';
  const backing=new FakeOfflineStore(values);
  const offline:OfflineDatabaseStore={
    listInstalled:()=>backing.listInstalled(),
    getJson:async<T>(databaseId:string,partId:string)=>backing.getJson<T>(databaseId,partId),
    revision:async()=>revision,
    install:(definition,http,signal,onProgress)=>backing.install(definition,http,signal,onProgress),
    remove:databaseId=>backing.remove(databaseId),
  };
  const http:HttpClient={getText:async()=>{throw new Error('network should not be used');},getJson:async()=>{throw new Error('network should not be used');}};
  const provider=new HadithUnlockedProvider(http,()=>true,offline);
  const translation={id:'en',language:'en',name:'English',providerId:'hadith-unlocked'};
  const first=await provider.fetchHadith({kind:'hadith',collectionId:'adab',hadithNumber:1},translation,{signal:abortSignal()});
  assert.equal(first.english,'OLD EN');
  values.set('hadith-unlocked:adab:book',{
    book:{alias:'adab'},
    entries:[{num:'1',h1:'1.00',h2:'1.00',body:'NEW AR',body_en:'NEW EN'}],
  });
  revision='install-2';
  const second=await provider.fetchHadith({kind:'hadith',collectionId:'adab',hadithNumber:1},translation,{signal:abortSignal()});
  assert.equal(second.english,'NEW EN');
});

test('Hadith Unlocked keeps list-order priority between number and reference matches',async()=>{
  const http:HttpClient={getText:async()=>{throw new Error('network should not be used');},getJson:async()=>{throw new Error('network should not be used');}};
  const offline=new FakeOfflineStore(new Map([['hadith-unlocked:adab:book',{
    book:{alias:'adab'},
    entries:[
      // Position 0 matches only by number; position 1 matches only by ref.
      {num:'7',h1:'1.00',h2:'1.00',body:'EARLIER AR',body_en:'EARLIER EN'},
      {ref:'adab:7',number:'99',h1:'1.00',h2:'2.00',body:'LATER AR',body_en:'LATER EN'},
      // Position 2 matches only by ref; position 3 matches only by number.
      {ref:'adab:9',number:'98',h1:'1.00',h2:'3.00',body:'REF AR',body_en:'REF EN'},
      {num:'9',h1:'1.00',h2:'4.00',body:'NUMBER AR',body_en:'NUMBER EN'},
    ],
  }]]));
  const provider=new HadithUnlockedProvider(http,()=>false,offline);
  const translation={id:'en',language:'en',name:'English',providerId:'hadith-unlocked'};
  const byNumberFirst=await provider.fetchHadith({kind:'hadith',collectionId:'adab',hadithNumber:7},translation,{signal:abortSignal()});
  assert.equal(byNumberFirst.english,'EARLIER EN');
  const byRefFirst=await provider.fetchHadith({kind:'hadith',collectionId:'adab',hadithNumber:9},translation,{signal:abortSignal()});
  assert.equal(byRefFirst.english,'REF EN');
});

test('Hadith Unlocked idle sweep drops book, index, and store part',async()=>{
  let reads=0;
  const released:string[]=[];
  const backing=new FakeOfflineStore(new Map([['hadith-unlocked:adab:book',{
    book:{alias:'adab'},
    entries:[{num:'1',h1:'1.00',h2:'1.00',body:'AR',body_en:'EN'}],
  }]]));
  const offline:OfflineDatabaseStore={
    listInstalled:()=>backing.listInstalled(),
    getJson:async<T>(databaseId:string,partId:string)=>{reads++;return backing.getJson<T>(databaseId,partId);},
    releaseCachedPart:(databaseId:string,partId:string)=>{released.push(`${databaseId}:${partId}`);},
    install:(definition,http,signal,onProgress)=>backing.install(definition,http,signal,onProgress),
    remove:databaseId=>backing.remove(databaseId),
  };
  let now=1_000_000;
  const provider=new HadithUnlockedProvider(
    {getText:async()=>{throw new Error('network should not be used');},getJson:async()=>{throw new Error('network should not be used');}},
    ()=>true,
    offline,
    undefined,
    {idleMinutes:()=>5,minEstimatedBytes:0,now:()=>now},
  );
  const translation={id:'en',language:'en',name:'English',providerId:'hadith-unlocked'};
  const reference={kind:'hadith',collectionId:'adab',hadithNumber:1} as const;
  const first=await provider.fetchHadith(reference,translation,{signal:abortSignal()});
  assert.equal(first.english,'EN');
  assert.equal(reads,1);
  // Touch at +4 minutes keeps the book.
  now+=4*60_000;
  await provider.fetchHadith(reference,translation,{signal:abortSignal()});
  assert.equal(reads,1);
  // Six minutes after the last touch it is swept.
  now+=6*60_000;
  assert.equal(provider.sweepIdleBooks(now),1);
  assert.deepEqual(released,['hadith-unlocked:adab:book']);
  const second=await provider.fetchHadith(reference,translation,{signal:abortSignal()});
  assert.equal(second.english,'EN');
  assert.equal(reads,2);
});

test('Hadith Unlocked idle unload is disabled by zero and expires lazily otherwise',async()=>{
  let reads=0;
  const backing=new FakeOfflineStore(new Map([['hadith-unlocked:adab:book',{
    book:{alias:'adab'},
    entries:[{num:'1',h1:'1.00',h2:'1.00',body:'AR',body_en:'EN'}],
  }]]));
  const offline:OfflineDatabaseStore={
    listInstalled:()=>backing.listInstalled(),
    getJson:async<T>(databaseId:string,partId:string)=>{reads++;return backing.getJson<T>(databaseId,partId);},
    install:(definition,http,signal,onProgress)=>backing.install(definition,http,signal,onProgress),
    remove:databaseId=>backing.remove(databaseId),
  };
  let now=1_000_000;
  const http:HttpClient={getText:async()=>{throw new Error('network should not be used');},getJson:async()=>{throw new Error('network should not be used');}};
  const translation={id:'en',language:'en',name:'English',providerId:'hadith-unlocked'};
  const reference={kind:'hadith',collectionId:'adab',hadithNumber:1} as const;
  const disabled=new HadithUnlockedProvider(http,()=>true,offline,undefined,{idleMinutes:()=>0,minEstimatedBytes:0,now:()=>now});
  await disabled.fetchHadith(reference,translation,{signal:abortSignal()});
  now+=24*60*60_000;
  assert.equal(disabled.sweepIdleBooks(now),0);
  await disabled.fetchHadith(reference,translation,{signal:abortSignal()});
  assert.equal(reads,1);

  const lazy=new HadithUnlockedProvider(http,()=>true,offline,undefined,{idleMinutes:()=>5,minEstimatedBytes:0,now:()=>now});
  await lazy.fetchHadith(reference,translation,{signal:abortSignal()});
  const before=reads;
  now+=6*60_000;
  await lazy.fetchHadith(reference,translation,{signal:abortSignal()});
  assert.equal(reads,before+1);
});

test('Hadith JSON idle sweep reloads the book from the network',async()=>{
  let calls=0;
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>()=>{
      calls++;
      return {status:200,json:[{id:1,idInBook:1,arabic:'AR',english:{narrator:'',text:'EN'}}] as unknown as T,headers:{}};
    },
  };
  let now=1_000_000;
  const provider=new HadithJsonProvider(http,()=>true,undefined,undefined,undefined,{idleMinutes:()=>5,minEstimatedBytes:0,now:()=>now});
  const translation={id:'en',language:'en',name:'English',providerId:'hadith-json'};
  const reference={kind:'hadith',collectionId:'ibnmajah',hadithNumber:1} as const;
  await provider.fetchHadith(reference,translation,{signal:abortSignal()});
  await provider.fetchHadith(reference,translation,{signal:abortSignal()});
  assert.equal(calls,1);
  now+=6*60_000;
  assert.equal(provider.sweepIdleBooks(now),1);
  await provider.fetchHadith(reference,translation,{signal:abortSignal()});
  assert.equal(calls,2);
});

test('Hadith API returns its bundled collection catalog without a network request',async()=>{
  const http:HttpClient={
    getText:async()=>{throw new Error('network should not be used');},
    getJson:async()=>{throw new Error('network should not be used');},
  };
  const provider=new HadithApiProvider(http,()=>false);
  const collections=await provider.listCollections({signal:abortSignal()});
  assert.equal(collections.length,10);
  assert.deepEqual(collections.find(c=>c.id==='bukhari'), {
    id:'bukhari',
    name:'Sahih Al-Bukhari',
    providerId:'hadith-api',
    author:'Imam Muhammad Ibn Ismail Al-Bukhari',
    arabicEdition:'ara-bukhari',
    englishEdition:'eng-bukhari',
  });
});

test('Hadith API uses installed English and Arabic editions without pinging edition URLs',async()=>{
  const calls:string[]=[];
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string)=>{ calls.push(url); return {status:200,json:url.endsWith('editions.min.json')?{}:{},headers:{}} as {status:number;json:T;headers:Record<string,string>}; },
  };
  const offline=new FakeOfflineStore(new Map([
    ['hadith-api:bukhari:eng:arabic',{hadiths:[{hadithnumber:1,text:'AR',grades:[]}]}],
    ['hadith-api:bukhari:eng:translation',{hadiths:[{hadithnumber:1,text:'EN',grades:[]}]}],
  ]));
  const provider=new HadithApiProvider(http,()=>false,offline);
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},{id:'eng',language:'en',name:'English',providerId:'hadith-api'},{signal:abortSignal()});
  assert.equal(result.arabic,'AR');
  assert.equal(result.english,'EN');
  assert.equal(calls.length,0);
});


test('Hadith API offline fetch does not require the editions catalog',async()=>{
  const calls:string[]=[];
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async(url:string)=>{ calls.push(url); throw new Error(`unexpected network request: ${url}`); },
  };
  const offline=new FakeOfflineStore(new Map([
    ['hadith-api:bukhari:eng:arabic',{hadiths:[{hadithnumber:1,text:'AR',grades:[]}]}],
    ['hadith-api:bukhari:eng:translation',{hadiths:[{hadithnumber:1,text:'EN',grades:[]}]}],
  ]));
  const provider=new HadithApiProvider(http,()=>false,offline);
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},{id:'eng',language:'en',name:'English',providerId:'hadith-api'},{signal:abortSignal()});
  assert.equal(result.arabic,'AR');
  assert.equal(result.english,'EN');
  assert.deepEqual(calls,[]);
});

test('Hadith API installed-book lookups use an index instead of rescanning the rows',async()=>{
  let finds=0;
  const counted=(rows:unknown[])=>new Proxy(rows,{get(target,property,receiver){if(property==='find')finds++;return Reflect.get(target,property,receiver);}});
  const http:HttpClient={getText:async()=>{throw new Error('network should not be used');},getJson:async()=>{throw new Error('network should not be used');}};
  const offline=new FakeOfflineStore(new Map([
    ['hadith-api:bukhari:eng:arabic',{hadiths:counted([{hadithnumber:1,text:'AR1'},{hadithnumber:2,text:'AR2'},{hadithnumber:3,text:'AR3'}])}],
    ['hadith-api:bukhari:eng:translation',{hadiths:counted([{hadithnumber:1,text:'EN1'},{hadithnumber:2,text:'EN2'},{hadithnumber:3,text:'EN3'}])}],
  ]));
  const provider=new HadithApiProvider(http,()=>false,offline);
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:2},{id:'eng',language:'en',name:'English',providerId:'hadith-api'},{signal:abortSignal()});
  assert.equal(result.arabic,'AR2');
  assert.equal(result.english,'EN2');
  assert.equal(finds,0);
});

test('Hadith API installed books keep the first duplicate number in each part',async()=>{
  const http:HttpClient={getText:async()=>{throw new Error('network should not be used');},getJson:async()=>{throw new Error('network should not be used');}};
  const offline=new FakeOfflineStore(new Map([
    ['hadith-api:bukhari:eng:arabic',{hadiths:[{hadithnumber:1,text:'FIRST AR'},{hadithnumber:1,text:'SECOND AR'}]}],
    ['hadith-api:bukhari:eng:translation',{hadiths:[{hadithnumber:1,text:'FIRST EN'},{hadithnumber:1,text:'SECOND EN'}]}],
  ]));
  const provider=new HadithApiProvider(http,()=>false,offline);
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},{id:'eng',language:'en',name:'English',providerId:'hadith-api'},{signal:abortSignal()});
  assert.equal(result.arabic,'FIRST AR');
  assert.equal(result.english,'FIRST EN');
});

test('Hadith API installed books still accept a single-object part',async()=>{
  const http:HttpClient={getText:async()=>{throw new Error('network should not be used');},getJson:async()=>{throw new Error('network should not be used');}};
  const offline=new FakeOfflineStore(new Map([
    ['hadith-api:bukhari:eng:arabic',{hadithnumber:1,text:'AR'}],
    ['hadith-api:bukhari:eng:translation',{hadithnumber:1,text:'EN'}],
  ]));
  const provider=new HadithApiProvider(http,()=>false,offline);
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},{id:'eng',language:'en',name:'English',providerId:'hadith-api'},{signal:abortSignal()});
  assert.equal(result.arabic,'AR');
  assert.equal(result.english,'EN');
});

test('Hadith API rebuilds its index when the installed parts are replaced',async()=>{
  const values=new Map<string,unknown>([
    ['hadith-api:bukhari:eng:arabic',{hadiths:[{hadithnumber:1,text:'OLD AR'}]}],
    ['hadith-api:bukhari:eng:translation',{hadiths:[{hadithnumber:1,text:'OLD EN'}]}],
  ]);
  const http:HttpClient={getText:async()=>{throw new Error('network should not be used');},getJson:async()=>{throw new Error('network should not be used');}};
  const offline=new FakeOfflineStore(values);
  const provider=new HadithApiProvider(http,()=>false,offline);
  const translation={id:'eng',language:'en',name:'English',providerId:'hadith-api'};
  const first=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},translation,{signal:abortSignal()});
  assert.equal(first.arabic,'OLD AR');
  values.set('hadith-api:bukhari:eng:arabic',{hadiths:[{hadithnumber:1,text:'NEW AR'}]});
  values.set('hadith-api:bukhari:eng:translation',{hadiths:[{hadithnumber:1,text:'NEW EN'}]});
  const second=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},translation,{signal:abortSignal()});
  assert.equal(second.arabic,'NEW AR');
  assert.equal(second.english,'NEW EN');
});

test('Hadith API installed books report a missing number with the existing parse error',async()=>{
  const http:HttpClient={getText:async()=>{throw new Error('network should not be used');},getJson:async()=>{throw new Error('network should not be used');}};
  const offline=new FakeOfflineStore(new Map([
    ['hadith-api:bukhari:eng:arabic',{hadiths:[{hadithnumber:1,text:'AR'}]}],
    ['hadith-api:bukhari:eng:translation',{hadiths:[{hadithnumber:1,text:'EN'}]}],
  ]));
  const provider=new HadithApiProvider(http,()=>false,offline);
  await assert.rejects(
    () => provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:99},{id:'eng',language:'en',name:'English',providerId:'hadith-api'},{signal:abortSignal()}),
    (error:unknown)=>error instanceof AppError&&error.kind==='parse'&&/Hadith 99 was not found in Sahih Al-Bukhari/u.test(error.message),
  );
});

test('Hadith API resolves a bare Sahih Muslim reference through the canonical crosswalk',async()=>{
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async()=>{throw new Error('network should not be used');},
  };
  const offline=new FakeOfflineStore(new Map([
    ['hadith-api:muslim:eng:arabic',{hadiths:[{hadithnumber:500,arabicnumber:'203',text:'CORRECT ARABIC',grades:[]}]}],
    ['hadith-api:muslim:eng:translation',{hadiths:[{hadithnumber:500,arabicnumber:'203',text:'CORRECT ENGLISH',grades:[]}]}],
  ]));
  const provider=new HadithApiProvider(http,()=>false,offline);
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'muslim',hadithNumber:203},{id:'eng',language:'en',name:'English',providerId:'hadith-api'},{signal:abortSignal()});
  assert.equal(result.arabic,'CORRECT ARABIC');
  assert.equal(result.english,'CORRECT ENGLISH');
});


test('Hadith API falls back to English translation metadata when edition metadata is unavailable',async()=>{
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async()=>{throw new Error('network unavailable');},
  };
  const offline=new FakeOfflineStore();
  (offline as unknown as {listInstalled:()=>Promise<InstalledOfflineDatabase[]>}).listInstalled=async()=>[{
    id:'hadith-api:bukhari:eng',providerId:'hadith-api',kind:'hadith',label:'Sahih Al-Bukhari — English',description:'',installedAt:0,sizeBytes:1,parts:['arabic','translation']
  }];
  const provider=new HadithApiProvider(http,()=>false,offline);
  const translations=await provider.listTranslations({signal:abortSignal()});
  assert.deepEqual(translations,[{id:'eng',language:'en',name:'English',providerId:'hadith-api'}]);
});

test('Hadith JSON uses idInBook before global id when selecting a book reference',async()=>{
  const http:HttpClient={getText:async()=>{throw new Error('network should not be used');},getJson:async()=>{throw new Error('network should not be used');}};
  const offline=new FakeOfflineStore(new Map([
    ['hadith-json:ibnmajah:book',[
      {id:9001,idInBook:1,arabic:'WRONG',english:{narrator:'',text:'WRONG'}},
      {id:1,idInBook:2,arabic:'RIGHT',english:{narrator:'Narrator',text:'RIGHT EN'}},
    ]],
  ]));
  const provider=new HadithJsonProvider(http,()=>false,offline);
  const result=await provider.fetchHadith(
    {kind:'hadith',collectionId:'ibnmajah',hadithNumber:2},
    {id:'en',language:'en',name:'English',providerId:'hadith-json'},
    {signal:abortSignal()}
  );
  assert.equal(result.arabic,'RIGHT');
  assert.equal(result.english,'RIGHT EN');
});

test('Hadith JSON resolves a bare Sahih Muslim reference through the canonical crosswalk',async()=>{
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string)=>{
      assert.match(url,/eng-muslim\.min\.json$/u);
      return {status:200,json:{hadiths:[{arabicnumber:'203',reference:{book:1,hadith:2}}]},headers:{}} as {status:number;json:T;headers:Record<string,string>};
    },
  };
  const offline=new FakeOfflineStore(new Map([
    ['hadith-json:muslim:book',[
      {id:9001,idInBook:203,chapterId:1,arabic:'WRONG ARABIC',english:{narrator:'',text:'WRONG ENGLISH'}},
      {id:203,idInBook:406,chapterId:1,arabic:'CORRECT ARABIC',english:{narrator:'',text:'CORRECT ENGLISH'}},
    ]],
  ]));
  const provider=new HadithJsonProvider(http,()=>false,offline);
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'muslim',hadithNumber:203},{id:'en',language:'en',name:'English',providerId:'hadith-json'},{signal:abortSignal()});
  assert.equal(result.arabic,'CORRECT ARABIC');
  assert.equal(result.english,'CORRECT ENGLISH');
});

test('Hadith JSON canonical crosswalk fixes Bukhari 3098 and Muslim 2858 chapter offsets',async()=>{
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string)=>{
      if(url.endsWith('/eng-bukhari.min.json')) return {status:200,json:{hadiths:[{arabicnumber:3098,reference:{book:57,hadith:2}}]},headers:{}} as {status:number;json:T;headers:Record<string,string>};
      if(url.endsWith('/eng-muslim.min.json')) return {status:200,json:{hadiths:[{arabicnumber:'2858',reference:{book:53,hadith:2}}]},headers:{}} as {status:number;json:T;headers:Record<string,string>};
      throw new Error(`unexpected URL: ${url}`);
    },
  };
  const offline=new FakeOfflineStore(new Map([
    ['hadith-json:bukhari:book',[
      {id:1,idInBook:1,chapterId:57,arabic:'WRONG BUKHARI',english:{text:'WRONG BUKHARI'}},
      {id:2,idInBook:3098,chapterId:57,arabic:'CORRECT BUKHARI',english:{text:'CORRECT BUKHARI'}},
    ]],
    ['hadith-json:muslim:book',[
      {id:3,idInBook:1,chapterId:53,arabic:'WRONG MUSLIM CHAPTER',english:{text:'WRONG MUSLIM CHAPTER'}},
      {id:4,idInBook:7018,chapterId:53,arabic:'CORRECT MUSLIM',english:{text:'CORRECT MUSLIM'}},
      {id:5,idInBook:2858,chapterId:15,arabic:'WRONG MUSLIM',english:{text:'WRONG MUSLIM'}},
    ]],
  ]));
  const provider=new HadithJsonProvider(http,()=>false,offline);
  const bukhari=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:3098},{id:'en',language:'en',name:'English',providerId:'hadith-json'},{signal:abortSignal()});
  const muslim=await provider.fetchHadith({kind:'hadith',collectionId:'muslim',hadithNumber:2858},{id:'en',language:'en',name:'English',providerId:'hadith-json'},{signal:abortSignal()});
  assert.equal(bukhari.arabic,'CORRECT BUKHARI');
  assert.equal(muslim.arabic,'CORRECT MUSLIM');
});

test('Hadith JSON exposes all 17 books from the pinned v1.2.0 dataset',async()=>{
  const provider=new HadithJsonProvider({getText:async()=>{throw new Error('not used');},getJson:async()=>{throw new Error('not used');}},()=>false);
  const books=await provider.listCollections({signal:new AbortController().signal});
  assert.equal(books.length,17);
  assert.deepEqual(books.map(book=>book.id),[
    'bukhari','muslim','abudawud','tirmidhi','nasai','ibnmajah','malik','ahmad','darimi',
    'nawawi40','qudsi40','shahwaliullah40','riyadussalihin','mishkat_almasabih','aladab_almufrad','shamail_muhammadiyah','bulugh_almaram',
  ]);
});

test('Hadith JSON uses installed combined Arabic and English book data',async()=>{
  const http:HttpClient={getText:async()=>{throw new Error('network should not be used');},getJson:async()=>{throw new Error('network should not be used');}};
  const offline=new FakeOfflineStore(new Map([
    ['hadith-json:bukhari:book',[{id:1,arabic:'AR',english:{narrator:'Narrator',text:'EN'}}]],
  ]));
  const provider=new HadithJsonProvider(http,()=>false,offline);
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},{id:'en',language:'en',name:'English',providerId:'hadith-json'},{signal:abortSignal()});
  assert.equal(result.arabic,'AR');
  assert.equal(result.english,'EN');
  assert.equal(result.englishIsnad,'Narrator');
});

test('Hadith JSON installs the published book before downloading it',async()=>{
  let networkCalls=0;
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async(url:string)=>{
      // The optional Bukhari canonical crosswalk may still probe the network and
      // fall back; only a whole-book download means Smart Download failed.
      if(url.includes('/db/by_book/')) networkCalls++;
      throw new Error(`network should not be used: ${url}`);
    },
  };
  const values=new Map<string,unknown>();
  const offline=new FakeOfflineStore(values);
  const requested:string[]=[];
  const provider=new HadithJsonProvider(http,()=>false,offline,undefined,async databaseId=>{
    requested.push(databaseId);
    values.set(`${databaseId}:book`,[{id:1,arabic:'AR',english:{narrator:'Narrator',text:'EN'}}]);
    return true;
  });
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},{id:'en',language:'en',name:'English',providerId:'hadith-json'},{signal:abortSignal()});
  assert.deepEqual(requested,['hadith-json:bukhari']);
  assert.equal(result.arabic,'AR');
  assert.equal(networkCalls,0);
});

test('Hadith JSON reuses the installed book for the next navigation without reinstalling',async()=>{
  let wholeBookCalls=0;
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async(url:string)=>{
      // The optional canonical crosswalk may still probe the network and fall back.
      if(url.includes('/db/by_book/')) wholeBookCalls++;
      throw new Error(`network should not be used: ${url}`);
    },
  };
  const values=new Map<string,unknown>();
  const offline=new FakeOfflineStore(values);
  const requested:string[]=[];
  const provider=new HadithJsonProvider(http,()=>true,offline,undefined,async databaseId=>{
    requested.push(databaseId);
    values.set(`${databaseId}:book`,[
      {id:1,idInBook:1,arabic:'AR1',english:{narrator:'N1',text:'EN1'}},
      {id:2,idInBook:2,arabic:'AR2',english:{narrator:'N2',text:'EN2'}},
    ]);
    return true;
  });
  const translation={id:'en',language:'en',name:'English',providerId:'hadith-json'};
  const first=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},translation,{signal:abortSignal()});
  const second=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:2},translation,{signal:abortSignal()});
  assert.deepEqual(requested,['hadith-json:bukhari']);
  assert.equal(first.english,'EN1');
  assert.equal(second.english,'EN2');
  assert.equal(wholeBookCalls,0);
  // The installed book is also remembered for the cache-aware fetch-limit check.
  assert.equal(await provider.isRangeCached([{kind:'hadith',collectionId:'bukhari',hadithNumber:2}],translation.id),true);
});

test('Hadith JSON keeps the network path when smart download declines',async()=>{
  let networkCalls=0;
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string)=>{
      if(url.endsWith('/eng-bukhari.min.json')) throw new Error('crosswalk unavailable');
      networkCalls++;
      assert.match(url,/\/db\/by_book\/the_9_books\/bukhari\.json$/u);
      return {status:200,json:[{id:1,arabic:'AR',english:{narrator:'',text:'EN'}}],headers:{}} as {status:number;json:T;headers:Record<string,string>};
    },
  };
  const provider=new HadithJsonProvider(http,()=>false,new FakeOfflineStore(),undefined,async()=>false);
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},{id:'en',language:'en',name:'English',providerId:'hadith-json'},{signal:abortSignal()});
  assert.equal(result.arabic,'AR');
  assert.equal(networkCalls,1);
});

test('Hadith JSON removes newline markers from fetched text',async()=>{
  const http:HttpClient={getText:async()=>{throw new Error('network should not be used');},getJson:async()=>{throw new Error('network should not be used');}};
  const offline=new FakeOfflineStore(new Map([
    ['hadith-json:bukhari:book',[{id:1,arabic:'AR\\nTEXT',english:{narrator:'Narra\\ntor',text:'EN\\nTEXT'}}]],
  ]));
  const provider=new HadithJsonProvider(http,()=>false,offline);
  const result=await provider.fetchHadith(
    {kind:'hadith',collectionId:'bukhari',hadithNumber:1},
    {id:'en',language:'en',name:'English',providerId:'hadith-json'},
    {signal:abortSignal()}
  );
  assert.equal(result.arabic,'AR TEXT');
  assert.equal(result.english,'EN TEXT');
  assert.equal(result.englishIsnad,'Narra tor');
});

test('Hadith JSON collapses repeated whitespace',async()=>{
  const http:HttpClient={getText:async()=>{throw new Error('network should not be used');},getJson:async()=>{throw new Error('network should not be used');}};
  const offline=new FakeOfflineStore(new Map([
    ['hadith-json:bukhari:book',[{id:1,arabic:'AR  TEXT',english:{narrator:'Narra  tor',text:'EN    TEXT'}}]],
  ]));
  const provider=new HadithJsonProvider(http,()=>false,offline);
  const result=await provider.fetchHadith(
    {kind:'hadith',collectionId:'bukhari',hadithNumber:1},
    {id:'en',language:'en',name:'English',providerId:'hadith-json'},
    {signal:abortSignal()}
  );
  assert.equal(result.arabic,'AR TEXT');
  assert.equal(result.english,'EN TEXT');
  assert.equal(result.englishIsnad,'Narra tor');
});

test('Quran Project uses installed complete surah data without network',async()=>{
  const http:HttpClient={getText:async()=>{throw new Error('network should not be used');},getJson:async()=>{throw new Error('network should not be used');}};
  const offline=new FakeOfflineStore(new Map([
    ['quran-project:complete:2',{surahName:'Al-Baqarah',arabic1:['AR1'],english:['EN1'],bengali:['BN1'],urdu:['UR1']}],
  ]));
  const { QuranProjectProvider } = await import('../../providers/quran-project/provider.js');
  const provider=new QuranProjectProvider(http,()=>false,offline);
  const translations=await provider.listTranslations({signal:abortSignal()});
  const result=await provider.fetchQuran({kind:'quran',surah:2,startAyah:1,endAyah:1},translations[0]!,{signal:abortSignal()});
  assert.equal(result.ayahs[0]?.arabic,'AR1');
  assert.equal(result.ayahs[0]?.translation?.text,'EN1');
});


test('Hadith JSON range fetch reuses one downloaded book',async()=>{
  let calls=0;
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>()=>{
      calls++;
      return {status:200,json:[
        {id:100,idInBook:1,arabic:'AR1',english:{narrator:'N1',text:'EN1'}},
        {id:101,idInBook:2,arabic:'AR2',english:{narrator:'N2',text:'EN2'}},
        {id:102,idInBook:3,arabic:'AR3',english:{narrator:'N3',text:'EN3'}},
      ],headers:{}} as {status:number;json:T;headers:Record<string,string>};
    },
  };
  const provider=new HadithJsonProvider(http,()=>true);
  const results=await provider.fetchHadithRange({kind:'hadith',collectionId:'bukhari',hadithNumber:1,endHadithNumber:3},{id:'en',language:'en',name:'English',providerId:'hadith-json'},{signal:abortSignal()});
  assert.deepEqual(results.map(r=>r.english),['EN1','EN2','EN3']);
  // One book download plus one canonical crosswalk download for the whole range.
  assert.equal(calls,2);
});


test('Hadith JSON installs a real database even when a persistent book cache exists',async()=>{
  let networkCalls=0;
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string):Promise<{status:number;json:T;headers:Record<string,string>}>=>{
      if(url.endsWith('/eng-bukhari.min.json')) throw new Error('crosswalk unavailable');
      networkCalls++;
      throw new Error(`network should not be used: ${url}`);
    },
  };
  const persistent=new FakePersistentJsonStore();
  await persistent.set('hadith-json:v1.2.0:bukhari:book',[{id:1,idInBook:1,arabic:'CACHED',english:{text:'CACHED'}}]);
  const values=new Map<string,unknown>();
  const offline=new FakeOfflineStore(values);
  const requested:string[]=[];
  const provider=new HadithJsonProvider(http,()=>true,offline,persistent,async databaseId=>{
    requested.push(databaseId);
    values.set(`${databaseId}:book`,[{id:1,idInBook:1,arabic:'INSTALLED',english:{text:'INSTALLED'}}]);
    return true;
  });
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},{id:'en',language:'en',name:'English',providerId:'hadith-json'},{signal:abortSignal()});
  // The legacy cache must not hide a whole-book fetch from Smart Download.
  assert.deepEqual(requested,['hadith-json:bukhari']);
  assert.equal(result.arabic,'INSTALLED');
  assert.equal(networkCalls,0);
});

test('Hadith JSON reports cache hits without touching the network',async()=>{
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>():Promise<{status:number;json:T;headers:Record<string,string>}>=>{throw new Error('network should not be used');},
  };
  const translation={id:'en',language:'en',name:'English',providerId:'hadith-json'};
  const reference={kind:'hadith' as const,collectionId:'bukhari',hadithNumber:1};
  const cold=new HadithJsonProvider(http,()=>true);
  assert.equal(await cold.isRangeCached([reference],translation.id),false);

  const persistent=new FakePersistentJsonStore();
  await persistent.set('hadith-json:v1.2.0:bukhari:book',[{id:1,idInBook:1,arabic:'CACHED',english:{text:'CACHED'}}]);
  const warm=new HadithJsonProvider(http,()=>true,undefined,persistent);
  assert.equal(await warm.isRangeCached([reference],translation.id),true);

  // A disabled cache must never claim a hit even when a store is present.
  const disabled=new HadithJsonProvider(http,()=>false,undefined,persistent);
  assert.equal(await disabled.isRangeCached([reference],translation.id),false);
});

test('Al Quran Cloud uses targeted ayah requests for short ranges',async()=>{
  const calls:string[]=[];
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string):Promise<{status:number;json:T;headers:Record<string,string>}>=>{
      calls.push(url);
          const match=url.match(/:(\d+)(?:\/|$)/u);
      const number=Number(match?.[1] ?? 1);
      const edition=url.includes('/quran-uthmani')?'quran-uthmani':'en.sahih';
      return {status:200,json:{data:{number,numberInSurah:number,text:edition==='quran-uthmani'?`AR${number}`:`EN${number}`,edition:{identifier:edition},surah:{englishName:'Al-Baqarah'}}} as unknown as T,headers:{}};
    },
  };
  const provider=new (await import('../../providers/alquran-cloud/provider.js')).AlQuranCloudProvider(http,()=>false);
  const result=await provider.fetchQuran({kind:'quran',surah:2,startAyah:1,endAyah:2},{id:'en.sahih',language:'en',name:'Saheeh International',providerId:'alquran-cloud'},{signal:abortSignal()});
  assert.equal(result.ayahs.length,2);
  assert.equal(calls.length,4);
  assert.ok(calls.every(url=>url.includes('/ayah/2:')));
});

test('Quran Project uses one-ayah endpoint for short ranges and chapter endpoint for larger misses',async()=>{  const calls:string[]=[];
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string):Promise<{status:number;json:T;headers:Record<string,string>}>=>{
      calls.push(url);
      if(/\/\d+\/\d+\.json$/u.test(url)){
        const match=url.match(/\/(\d+)\/(\d+)\.json$/u)!;
        return {status:200,json:{surahName:'Al-Baqarah',surahNo:Number(match[1]),ayahNo:Number(match[2]),arabic1:`AR${match[2]}`,english:`EN${match[2]}`,bengali:`BN${match[2]}`,urdu:`UR${match[2]}`} as unknown as T,headers:{}};
      }
      return {status:200,json:{surahName:'Al-Baqarah',arabic1:['AR1','AR2','AR3','AR4','AR5','AR6','AR7','AR8','AR9','AR10'],english:['EN1','EN2','EN3','EN4','EN5','EN6','EN7','EN8','EN9','EN10'],bengali:[],urdu:[]} as unknown as T,headers:{}};
    },
  };
  const { QuranProjectProvider }=await import('../../providers/quran-project/provider.js');
  const provider=new QuranProjectProvider(http,()=>false);
  const translation={id:'en',language:'en',name:'English',providerId:'quran-project'};
  await provider.fetchQuran({kind:'quran',surah:2,startAyah:1,endAyah:2},translation,{signal:abortSignal()});
  assert.equal(calls.length,2);
  assert.ok(calls.every(url=>/\/2\/\d+\.json$/u.test(url)));
  calls.length=0;
  await provider.fetchQuran({kind:'quran',surah:104,startAyah:1,endAyah:5},translation,{signal:abortSignal()});
  assert.equal(calls.length,1);
  assert.ok(calls[0]?.endsWith('/api/104.json'));
});

test('Hadith JSON cached and uncached fetches return identical data',async()=>{
  let calls=0;
  const rows=[{id:1,idInBook:1,arabic:'AR',english:{narrator:'Narrator',text:'EN'}}];
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>():Promise<{status:number;json:T;headers:Record<string,string>}>=>{
      calls++;
      return {status:200,json:rows as unknown as T,headers:{}};
    },
  };
  const translation={id:'en',language:'en',name:'English',providerId:'hadith-json'};
  const reference={kind:'hadith' as const,collectionId:'aladab_almufrad',hadithNumber:1};
  const cached=new HadithJsonProvider(http,()=>true);
  const first=await cached.fetchHadith(reference,translation,{signal:abortSignal()});
  const second=await cached.fetchHadith(reference,translation,{signal:abortSignal()});
  const uncached=new HadithJsonProvider(http,()=>false);
  const fresh=await uncached.fetchHadith(reference,translation,{signal:abortSignal()});
  const shape=(result:typeof first)=>({
    arabic:result.arabic,english:result.english,englishIsnad:result.englishIsnad,
    grades:result.grades,reference:result.reference,collectionName:result.collectionName,
  });
  assert.deepEqual(shape(first),shape(fresh));
  assert.deepEqual(shape(second),shape(fresh));
  // One downloaded book for the cached provider, one for the uncached provider.
  assert.equal(calls,2);
});

test('Quran API cached and uncached fetches return identical data',async()=>{
  let calls=0;
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string):Promise<{status:number;json:T;headers:Record<string,string>}>=>{
      calls++;
      const isArabic=url.includes('ara-quranacademy');
      return {status:200,json:{data:{sura:2,aya:1,text:isArabic?'AR1':'EN1'}} as unknown as T,headers:{}};
    },
  };
  const translation={id:'eng-muhammadtaqiudd',language:'en',name:'Hilali-Khan',providerId:'quran-api'};
  const reference={kind:'quran' as const,surah:2,startAyah:1,endAyah:1};
  const cached=new QuranApiProvider(http,()=>true);
  const first=await cached.fetchQuran(reference,translation,{signal:abortSignal()});
  const callsAfterFirst=calls;
  const second=await cached.fetchQuran(reference,translation,{signal:abortSignal()});
  assert.equal(calls,callsAfterFirst);
  const uncached=new QuranApiProvider(http,()=>false);
  const fresh=await uncached.fetchQuran(reference,translation,{signal:abortSignal()});
  const shape=(result:typeof first)=>({
    surahName:result.surahName,
    ayahs:result.ayahs.map(ayah=>({reference:ayah.reference,arabic:ayah.arabic,translation:ayah.translation?.text})),
  });
  assert.deepEqual(shape(first),shape(fresh));
  assert.deepEqual(shape(second),shape(fresh));
});
