import assert from 'node:assert/strict';
import test from 'node:test';
import { SunnahComProvider } from '../../providers/sunnahcom/provider.js';
import { parseHadithReference } from '../../parsing/references.js';
import { validateHadithReference } from '../../parsing/validation.js';
import { OfflineDatabaseRequiredError } from '../../domain/offline.js';
import type { HttpClient } from '../../core/http.js';
import type { OfflineDatabaseDefinition, OfflineDatabaseStore, InstalledOfflineDatabase, OfflineInstallProgress } from '../../domain/offline.js';

import { FakeOfflineStore } from './fakes.js';

const translation={id:'en',language:'en',name:'English',providerId:'sunnahcom'} as const;
function signal():AbortSignal{return new AbortController().signal;}

/**
 * Sunnah.com tests derive installed ids from the fake's stored parts, matching
 * the store contract this provider relies on.
 */
function fakeOffline(values=new Map<string,unknown>()):FakeOfflineStore{
  return new FakeOfflineStore(values,{deriveInstalledIds:true,revision:'install-1'});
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

const urduTranslation={id:'ur',language:'ur',name:'Urdu',providerId:'sunnahcom'} as const;

function multilingualRow(number:string){
  return {
    ...row(number),
    urduBabName:'باب: ایمان',
    urduText:'نقل کیا عمر نے: اعمال کا دارومدار نیتوں پر ہے۔',
    urdugrade1:'Sahih (Zubair `Aliza\'i)',
  };
}

test('Sunnah.com lists the complete offline snapshot and release assets',async()=>{
  const provider=new SunnahComProvider(fakeOffline());
  const collections=await provider.listCollections({signal:signal()});
  assert.equal(collections.length,17);
  assert.deepEqual(collections.slice(0,3).map(item=>item.id),['bukhari','muslim','nasai']);
});

test('Sunnah.com idle sweep drops the book, index, and store part',async()=>{
  const offline=fakeOffline(new Map([['sunnahcom:muslim:book',[row('8 a')]]]));
  let now=1_000_000;
  const provider=new SunnahComProvider(offline,undefined,undefined,{idleMinutes:()=>5,minEstimatedBytes:0,now:()=>now});
  const reference={kind:'hadith',collectionId:'muslim',hadithNumber:'8a'} as const;
  const first=await provider.fetchHadith(reference,translation,{signal:signal()});
  assert.equal(first.english,'Narrated Umar: Actions are judged by intentions & deeds.');
  assert.equal(offline.reads,1);
  await provider.fetchHadith(reference,translation,{signal:signal()});
  assert.equal(offline.reads,1);
  now+=6*60_000;
  assert.equal(provider.sweepIdleBooks(now),1);
  assert.deepEqual(offline.released,['sunnahcom:muslim:book']);
  const second=await provider.fetchHadith(reference,translation,{signal:signal()});
  assert.equal(second.english,first.english);
  assert.equal(offline.reads,2);
});

test('Sunnah.com idle unload is disabled by a zero-minute setting',async()=>{
  const offline=fakeOffline(new Map([['sunnahcom:muslim:book',[row('1')]]]));
  let now=1_000_000;
  const provider=new SunnahComProvider(offline,undefined,undefined,{idleMinutes:()=>0,minEstimatedBytes:0,now:()=>now});
  await provider.fetchHadith({kind:'hadith',collectionId:'muslim',hadithNumber:'1'},translation,{signal:signal()});
  now+=24*60*60_000;
  assert.equal(provider.sweepIdleBooks(now),0);
  await provider.fetchHadith({kind:'hadith',collectionId:'muslim',hadithNumber:'1'},translation,{signal:signal()});
  assert.equal(offline.reads,1);
});

test('Sunnah.com drops an idle book lazily on access without a sweep',async()=>{
  const offline=fakeOffline(new Map([['sunnahcom:muslim:book',[row('1')]]]));
  let now=1_000_000;
  const provider=new SunnahComProvider(offline,undefined,undefined,{idleMinutes:()=>5,minEstimatedBytes:0,now:()=>now});
  const reference={kind:'hadith',collectionId:'muslim',hadithNumber:'1'} as const;
  await provider.fetchHadith(reference,translation,{signal:signal()});
  now+=6*60_000;
  await provider.fetchHadith(reference,translation,{signal:signal()});
  assert.equal(offline.reads,2);
});

test('Sunnah.com parses tagged Arabic, paragraph English, grades, and a canonical link',async()=>{  const offline=fakeOffline(new Map([['sunnahcom:muslim:book',[row('8 a')]]]));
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

test('Sunnah.com falls back to Arabic grades when the English grade is empty',async()=>{
  const offline=fakeOffline(new Map([
    // Mishkat 1: Arabic-only JSON array, the English grade column is present but empty.
    ['sunnahcom:mishkat_almasabih:book',[{...row('1'),collection:'mishkat_almasabih',englishgrade1:'',arabicgrade1:'[{"graded_by":"الألباني","grade":"صحيح","priority":50}]'}]],
    // Al-Adab Al-Mufrad 2 and Abu Dawud 46: Arabic-only plain-text grades.
    ['sunnahcom:aladab_almufrad:book',[{...row('2'),collection:'aladab_almufrad',englishgrade1:'',arabicgrade1:'حسن موقوفا ، وصح مرفوعا'}]],
    ['sunnahcom:abudawud:book',[{...row('46'),collection:'abudawud',englishgrade1:'',arabicgrade1:'صحيح دون جملة العشاء'}]],
  ]));
  const provider=new SunnahComProvider(offline);
  const mishkat=await provider.fetchHadith({kind:'hadith',collectionId:'mishkat_almasabih',hadithNumber:1},translation,{signal:signal()});
  assert.deepEqual(mishkat.grades,[{id:'صحيح\u0000الألباني',text:'صحيح',author:'الألباني'}]);
  const adab=await provider.fetchHadith({kind:'hadith',collectionId:'aladab_almufrad',hadithNumber:2},translation,{signal:signal()});
  assert.deepEqual(adab.grades,[{id:'حسن موقوفا ، وصح مرفوعا',text:'حسن موقوفا ، وصح مرفوعا'}]);
  const abudawud=await provider.fetchHadith({kind:'hadith',collectionId:'abudawud',hadithNumber:46},translation,{signal:signal()});
  assert.deepEqual(abudawud.grades,[{id:'صحيح دون جملة العشاء',text:'صحيح دون جملة العشاء'}]);
});

test('Sunnah.com lists every translation column present in the installed data',async()=>{
  const offline=fakeOffline(new Map([['sunnahcom:muslim:book',[multilingualRow('1')]]]));
  const provider=new SunnahComProvider(offline);
  const translations=await provider.listTranslations({signal:signal()});
  assert.deepEqual(translations.map(item=>item.id),['en','ur']);
  assert.deepEqual(translations.map(item=>item.language),['en','ur']);
  assert.equal(translations[0]?.name,'English');
  assert.equal(translations[1]?.name,'Urdu');
});

test('Sunnah.com returns the selected non-English text, chapter, grades, and metadata',async()=>{
  const offline=fakeOffline(new Map([['sunnahcom:muslim:book',[multilingualRow('1')]]]));
  const provider=new SunnahComProvider(offline);
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'muslim',hadithNumber:1},urduTranslation,{signal:signal()});
  assert.equal(result.english,'نقل کیا عمر نے: اعمال کا دارومدار نیتوں پر ہے۔');
  assert.equal(result.title,'باب: ایمان');
  assert.deepEqual(result.grades,[{id:'sahih\u0000zubair `aliza\'i',text:'Sahih',author:"Zubair `Aliza'i"}]);
  assert.equal(result.arabic,'حَدَّثَنَا سُفْيَانُ إِنَّمَا الأَعْمَالُ بِالنِّيَّاتِ');
  assert.equal(result.source.translationId,'ur');
  assert.equal(result.source.translationName,'Urdu');
});

test('Sunnah.com falls back to English when a row has no selected-language text',async()=>{
  const offline=fakeOffline(new Map([['sunnahcom:muslim:book',[
    multilingualRow('1'),
    row('2'),
  ]]]));
  const provider=new SunnahComProvider(offline);
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'muslim',hadithNumber:2},urduTranslation,{signal:signal()});
  assert.equal(result.english,'Narrated Umar: Actions are judged by intentions & deeds.');
  assert.equal(result.title,'Chapter: Faith');
  assert.equal(result.source.translationId,'ur');
});

test('Sunnah.com rejects a translation the installed data does not contain',async()=>{
  const offline=fakeOffline(new Map([['sunnahcom:muslim:book',[row('1')]]]));
  const provider=new SunnahComProvider(offline);
  await assert.rejects(
    () => provider.fetchHadith({kind:'hadith',collectionId:'muslim',hadithNumber:1},urduTranslation,{signal:signal()}),
    error=>error instanceof Error && /translation is not supported/i.test(error.message),
  );
});

test('Sunnah.com reports a missing collection as a download request',async()=>{
  const provider=new SunnahComProvider(fakeOffline());
  await assert.rejects(
    () => provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},translation,{signal:signal()}),
    (error:unknown)=>error instanceof OfflineDatabaseRequiredError && error.databaseId==='sunnahcom:bukhari' && error.label==='Sahih Al-Bukhari',
  );
});

test('Sunnah.com exposes the December dataset display name',()=>{
  const provider=new SunnahComProvider(fakeOffline());
  assert.equal(provider.metadata.name,'Sunnah.com (December dataset)');
  assert.equal(provider.capabilities.wholeBookDownload,true);
  assert.equal(provider.capabilities.multipleTranslations,true);
});

test('Sunnah.com installs a missing book through Smart Download before prompting',async()=>{
  const values=new Map<string,unknown>();
  const offline=fakeOffline(values);
  const requested:string[]=[];
  const provider=new SunnahComProvider(offline,undefined,async databaseId=>{
    requested.push(databaseId);
    values.set(`${databaseId}:book`,[row('1')]);
    return true;
  });
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},translation,{signal:signal()});
  assert.deepEqual(requested,['sunnahcom:bukhari']);
  assert.equal(result.collectionName,'Sahih Al-Bukhari');
  assert.equal(result.english,'Narrated Umar: Actions are judged by intentions & deeds.');
});

test('Sunnah.com keeps the download prompt when Smart Download declines',async()=>{
  const provider=new SunnahComProvider(fakeOffline(),undefined,async()=>false);
  await assert.rejects(
    () => provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},translation,{signal:signal()}),
    (error:unknown)=>error instanceof OfflineDatabaseRequiredError && error.databaseId==='sunnahcom:bukhari',
  );
});

test('Sunnah.com resolves combined and lettered canonical numbers',async()=>{
  const offline=fakeOffline(new Map([['sunnahcom:bukhari:book',[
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

test('Sunnah.com resolves the newest release snapshot for downloads',async()=>{
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string)=>{
      assert.match(url,/\/releases\?per_page=30$/u);
      return {status:200,json:[
        {tag_name:'1.2.2',published_at:'2026-12-02T00:00:00Z'},
        {tag_name:'sunnahcom-2026-12-01',published_at:'2026-12-01T00:00:00Z'},
        {tag_name:'sunnahcom-2026-12-15',published_at:'2026-12-15T00:00:00Z'},
      ] as T,headers:{}};
    },
  };
  const provider=new SunnahComProvider(fakeOffline(),http);
  await assert.rejects(
    () => provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},translation,{signal:signal()}),
    (error:unknown)=>error instanceof OfflineDatabaseRequiredError && error.snapshotDate==='2026-12-15' && error.snapshotTag==='sunnahcom-2026-12-15',
  );
});

test('Sunnah.com expands numeric, lettered, slash, and prefixed canonical numbers',async()=>{
  const offline=fakeOffline(new Map([['sunnahcom:muslim:book',[
    {...row('5709-5712'),collection:'muslim',englishText:'NUMERIC RANGE'},
    {...row('546 b-d'),collection:'muslim',englishText:'LETTER RANGE'},
    {...row('1697/1698a'),collection:'muslim',englishText:'SLASH ALTERNATIVE'},
    {...row('introduction8'),collection:'muslim',englishText:'INTRODUCTION'},
    {...row('1211aa'),collection:'muslim',englishText:'TWO LETTERS'},
  ]]]));
  const provider=new SunnahComProvider(offline);
  for(const [number,expected,link] of [
    [5710,'NUMERIC RANGE','https://sunnah.com/muslim:5709'],
    ['546c','LETTER RANGE','https://sunnah.com/muslim:546b'],
    ['1698a','SLASH ALTERNATIVE','https://sunnah.com/muslim:1697'],
    ['introduction8','INTRODUCTION','https://sunnah.com/muslim:introduction8'],
    ['1211aa','TWO LETTERS','https://sunnah.com/muslim:1211aa'],
  ] as const){
    const result=await provider.fetchHadith({kind:'hadith',collectionId:'muslim',hadithNumber:number},translation,{signal:signal()});
    assert.equal(result.english,expected);
    assert.equal(result.source.sourceUrl,link);
  }
});

test('Sunnah.com accepts extended references only for its own collections',()=>{
  assert.deepEqual(
    parseHadithReference('muslim:introduction8'),
    {kind:'hadith',collectionId:'muslim',hadithNumber:'introduction8'},
  );
  assert.deepEqual(
    parseHadithReference('muslim:1211aa'),
    {kind:'hadith',collectionId:'muslim',hadithNumber:'1211aa'},
  );
  const sunnahCollection={id:'muslim',name:'Sahih Muslim',providerId:'sunnahcom'};
  const apiCollection={id:'muslim',name:'Sahih Muslim',providerId:'hadith-api'};
  assert.equal(validateHadithReference({kind:'hadith',collectionId:'muslim',hadithNumber:'introduction8'},[sunnahCollection]),null);
  assert.equal(validateHadithReference({kind:'hadith',collectionId:'muslim',hadithNumber:'introduction8'},[apiCollection]),'Invalid Hadith reference.');
});

test('Sunnah.com health check only requires its snapshot release page',async()=>{
  const http:HttpClient={
    getJson:async<T>()=>({status:200,json:[] as unknown as T,headers:{}}),
    getText:async(url:string)=>{
      assert.match(url,/\/releases\/tag\/sunnahcom-2026-12-01$/u);
      return {status:200,text:'',headers:{}};
    },
  };
  const provider=new SunnahComProvider(fakeOffline(),http);
  const health=await provider.healthCheck({signal:signal()});
  assert.equal(health.ok,true);
  assert.equal(health.status,200);
});

test('Sunnah.com caches a downloaded book and reloads it after reinstall',async()=>{
  const offline=fakeOffline(new Map([['sunnahcom:muslim:book',[row('1')]]]));
  const provider=new SunnahComProvider(offline);
  await provider.fetchHadith({kind:'hadith',collectionId:'muslim',hadithNumber:1},translation,{signal:signal()});
  await provider.fetchHadith({kind:'hadith',collectionId:'muslim',hadithNumber:1},translation,{signal:signal()});
  assert.equal(offline.reads,1);
  offline.revisionValue='install-2';
  await provider.fetchHadith({kind:'hadith',collectionId:'muslim',hadithNumber:1},translation,{signal:signal()});
  assert.equal(offline.reads,2);
});
