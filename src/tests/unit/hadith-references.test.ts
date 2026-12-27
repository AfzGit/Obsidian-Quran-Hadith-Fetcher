import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchHadithReferences, fetchHadithReferencesWithMisses, countHadithReferences, expandHadithReferenceNumbers, expandHadithReferences, assertHadithFetchLimit } from '../../core/hadith-references.js';
import { AppError } from '../../core/errors.js';
import type { FetchContext, HadithProvider } from '../../domain/provider.js';
import type { HadithReference, HadithResult, TranslationDefinition } from '../../domain/models.js';

const translation:TranslationDefinition={id:'en',language:'en',name:'English',providerId:'test'};

function ctx():FetchContext{return {signal:new AbortController().signal};}

function result(reference:HadithReference,text:string):HadithResult{
  return {
    kind:'hadith',
    reference,
    collectionName:'Test Collection',
    arabic:text,
    grades:[],
    source:{providerId:'test',providerName:'Test',sourceUrl:'https://example.test',retrievedAt:'2020-01-01T00:00:00.000Z'},
  };
}

interface FakeOptions {
  fetchHadith?:(reference:HadithReference)=>Promise<HadithResult>;
  fetchHadithRange?:(reference:HadithReference)=>Promise<HadithResult[]>;
}

function fakeProvider(options:FakeOptions={}):HadithProvider&{singleCalls:HadithReference[];rangeCalls:HadithReference[]}{
  const singleCalls:HadithReference[]=[];
  const rangeCalls:HadithReference[]=[];
  return {
    metadata:{id:'test',name:'Test',kind:'hadith',baseUrl:'https://example.test',projectUrl:'https://example.test'},
    capabilities:{arabicText:true,englishTranslation:true,multipleTranslations:false,collectionListing:false,rangeRetrieval:true,grading:false,metadata:true,directSourceUrls:false,search:false},
    listCollections:async()=>[],
    listTranslations:async()=>[translation],
    healthCheck:async()=>({providerId:'test',ok:true}),
    fetchHadith:async(reference)=>{
      singleCalls.push(reference);
      return options.fetchHadith ? options.fetchHadith(reference) : result(reference,`text-${reference.hadithNumber}`);
    },
    fetchHadithRange:async(reference)=>{
      rangeCalls.push(reference);
      if(options.fetchHadithRange) return options.fetchHadithRange(reference);
      const start=reference.hadithNumber as number;
      const end=reference.endHadithNumber as number;
      return Array.from({length:end-start+1},(_,index)=>result({...reference,hadithNumber:start+index,endHadithNumber:undefined},`text-${start+index}`));
    },
    singleCalls,
    rangeCalls,
  };
}

test('numeric ranges use the provider range endpoint once',async()=>{
  const provider=fakeProvider();
  const results=await fetchHadithReferences(provider,[{kind:'hadith',collectionId:'bukhari',hadithNumber:2,endHadithNumber:4}],translation,ctx(),100);
  assert.equal(provider.rangeCalls.length,1);
  assert.equal(provider.rangeCalls[0]?.hadithNumber,2);
  assert.equal(provider.rangeCalls[0]?.endHadithNumber,4);
  assert.equal(provider.singleCalls.length,0);
  assert.deepEqual(results.map(item=>item.reference.hadithNumber),[2,3,4]);
});

test('mixed references preserve input order across batched and single jobs',async()=>{
  const provider=fakeProvider({
    fetchHadith:async(reference)=>{
      // Resolve the first reference last so ordering cannot be mistaken for timing.
      const delay=reference.hadithNumber===1?20:0;
      await new Promise(resolve=>setTimeout(resolve,delay));
      return result(reference,`text-${reference.hadithNumber}`);
    },
  });
  const results=await fetchHadithReferences(provider,[
    {kind:'hadith',collectionId:'bukhari',hadithNumber:1},
    {kind:'hadith',collectionId:'bukhari',hadithNumber:3,endHadithNumber:5},
    {kind:'hadith',collectionId:'bukhari',hadithNumber:9},
  ],translation,ctx(),100);
  assert.deepEqual(results.map(item=>item.reference.hadithNumber),[1,3,4,5,9]);
  assert.equal(provider.rangeCalls.length,1);
  assert.deepEqual(provider.singleCalls.map(item=>item.hadithNumber),[1,9]);
});

test('Sahih Muslim bare numbers keep lettered-suffix probing instead of range batching',async()=>{
  const provider=fakeProvider({
    fetchHadith:async(reference)=>{
      const number=String(reference.hadithNumber);
      if(number==='204a'||number==='204b') return result(reference,number);
      throw new AppError('missing','parse');
    },
  });
  const results=await fetchHadithReferences(provider,[{kind:'hadith',collectionId:'muslim',hadithNumber:204}],translation,ctx(),100);
  assert.equal(provider.rangeCalls.length,0);
  assert.deepEqual(provider.singleCalls.map(item=>item.hadithNumber),['204a','204b','204c']);
  assert.deepEqual(results.map(item=>item.reference.hadithNumber),['204a','204b']);
});

test('Sahih Muslim ranges probe each number and stop at repeated content',async()=>{
  const provider=fakeProvider({
    fetchHadith:async(reference)=>{
      const number=String(reference.hadithNumber);
      if(number==='204a') return result(reference,'same');
      if(number==='204b') return result(reference,'same');
      if(number==='205a') return result(reference,'next');
      throw new AppError('missing','parse');
    },
  });
  const results=await fetchHadithReferences(provider,[{kind:'hadith',collectionId:'muslim',hadithNumber:204,endHadithNumber:205}],translation,ctx(),100);
  assert.equal(provider.rangeCalls.length,0);
  assert.deepEqual(results.map(item=>item.arabic),['same','next']);
  // Probing within one number stays sequential; independent numbers run concurrently.
  assert.deepEqual(provider.singleCalls.map(item=>item.hadithNumber).sort(),['204a','204b','205a','205b']);
});

test('provider-local numbering ranges stay on the per-reference path',async()=>{
  const provider=fakeProvider();
  const results=await fetchHadithReferences(provider,[{kind:'hadith',collectionId:'muslim',hadithNumber:1,endHadithNumber:3,referenceSystem:'provider'}],translation,ctx(),100);
  assert.equal(provider.rangeCalls.length,0);
  assert.deepEqual(provider.singleCalls.map(item=>item.hadithNumber),[1,2,3]);
  assert.ok(provider.singleCalls.every(item=>item.referenceSystem==='provider'));
  assert.deepEqual(results.map(item=>item.reference.hadithNumber),[1,2,3]);
});

test('the fetch limit is enforced before any provider call',async()=>{
  const provider=fakeProvider();
  await assert.rejects(
    () => fetchHadithReferences(provider,[{kind:'hadith',collectionId:'bukhari',hadithNumber:1,endHadithNumber:4}],translation,ctx(),3),
    error=>error instanceof AppError && error.kind==='validation' && /Hadith fetch limit is 3/u.test(error.message),
  );
  assert.equal(provider.rangeCalls.length,0);
  assert.equal(provider.singleCalls.length,0);
});

test('the fetch limit guard rejects an oversized range without expanding it',()=>{
  assert.doesNotThrow(()=>assertHadithFetchLimit([{kind:'hadith',collectionId:'bukhari',hadithNumber:1,endHadithNumber:3}],3));
  assert.throws(
    () => assertHadithFetchLimit([{kind:'hadith',collectionId:'bukhari',hadithNumber:1,endHadithNumber:999_999}],500),
    error=>error instanceof AppError && error.kind==='validation' && /Hadith fetch limit is 500/u.test(error.message),
  );
});

test('descending and non-numeric Hadith ranges are rejected consistently',async()=>{
  const descending:HadithReference={kind:'hadith',collectionId:'bukhari',hadithNumber:5,endHadithNumber:4};
  const lettered:HadithReference={kind:'hadith',collectionId:'muslim',hadithNumber:'204a',endHadithNumber:'204c'};
  for(const reference of [descending,lettered]){
    assert.throws(()=>countHadithReferences([reference]),error=>error instanceof AppError && error.kind==='validation');
    assert.throws(()=>expandHadithReferenceNumbers(reference),error=>error instanceof AppError && error.kind==='validation');
    assert.throws(()=>expandHadithReferences([reference]),error=>error instanceof AppError && error.kind==='validation');
    assert.throws(()=>assertHadithFetchLimit([reference],100),error=>error instanceof AppError && error.kind==='validation');
  }
  assert.throws(()=>countHadithReferences([descending]),/end must not be before its start/u);
  assert.throws(()=>expandHadithReferenceNumbers(lettered),/Alphabetic Hadith ranges are not supported/u);
  const provider=fakeProvider();
  await assert.rejects(
    () => fetchHadithReferences(provider,[descending],translation,ctx(),100),
    error=>error instanceof AppError && error.kind==='validation' && /end must not be before its start/u.test(error.message),
  );
  assert.equal(provider.rangeCalls.length,0);
  assert.equal(provider.singleCalls.length,0);
});

test('reference numbers expand for cache checks',()=>{
  assert.deepEqual(expandHadithReferenceNumbers({kind:'hadith',collectionId:'bukhari',hadithNumber:3}),[3]);
  assert.deepEqual(expandHadithReferenceNumbers({kind:'hadith',collectionId:'bukhari',hadithNumber:3,endHadithNumber:5}),[3,4,5]);
  assert.deepEqual(expandHadithReferenceNumbers({kind:'hadith',collectionId:'muslim',hadithNumber:'204a'}),['204a']);
});

test('reference counts match the expanded ranges used by online limits',()=>{
  assert.equal(countHadithReferences([{kind:'hadith',collectionId:'bukhari',hadithNumber:3}]),1);
  assert.equal(countHadithReferences([{kind:'hadith',collectionId:'bukhari',hadithNumber:3,endHadithNumber:5}]),3);
  assert.equal(countHadithReferences([
    {kind:'hadith',collectionId:'bukhari',hadithNumber:1},
    {kind:'hadith',collectionId:'bukhari',hadithNumber:10,endHadithNumber:12},
    {kind:'hadith',collectionId:'muslim',hadithNumber:'204a'},
  ]),5);
});

test('streaming expansion produces one single-number reference per line in input order',()=>{
  assert.deepEqual(expandHadithReferences([
    {kind:'hadith',collectionId:'bukhari',hadithNumber:1,endHadithNumber:2},
    {kind:'hadith',collectionId:'bukhari',hadithNumber:5},
    {kind:'hadith',collectionId:'muslim',hadithNumber:'204a'},
  ]),[
    {kind:'hadith',collectionId:'bukhari',hadithNumber:1},
    {kind:'hadith',collectionId:'bukhari',hadithNumber:2},
    {kind:'hadith',collectionId:'bukhari',hadithNumber:5},
    {kind:'hadith',collectionId:'muslim',hadithNumber:'204a'},
  ]);
});

test('streaming expansion preserves provider-local numbering without a range end',()=>{
  assert.deepEqual(expandHadithReferences([
    {kind:'hadith',collectionId:'muslim',hadithNumber:1,endHadithNumber:3,referenceSystem:'provider'},
  ]),[
    {kind:'hadith',collectionId:'muslim',hadithNumber:1,referenceSystem:'provider'},
    {kind:'hadith',collectionId:'muslim',hadithNumber:2,referenceSystem:'provider'},
    {kind:'hadith',collectionId:'muslim',hadithNumber:3,referenceSystem:'provider'},
  ]);
});

test('missing references keep the descriptive not-found message',async()=>{
  const provider=fakeProvider({fetchHadith:async()=>{throw new AppError('missing','parse');}});
  await assert.rejects(
    () => fetchHadithReferences(provider,[{kind:'hadith',collectionId:'bukhari',hadithNumber:5}],translation,ctx(),100),
    error=>error instanceof AppError && error.kind==='parse' && /Hadith bukhari 5 was not found/u.test(error.message),
  );
});

test('partial misses keep found references and report one miss each',async()=>{
  const provider=fakeProvider({
    fetchHadith:async(reference)=>{
      if(reference.hadithNumber===2) throw new AppError('missing','parse');
      return result(reference,`ok-${reference.hadithNumber}`);
    },
  });
  const outcome=await fetchHadithReferencesWithMisses(provider,[
    {kind:'hadith',collectionId:'bukhari',hadithNumber:1},
    {kind:'hadith',collectionId:'bukhari',hadithNumber:2},
    {kind:'hadith',collectionId:'bukhari',hadithNumber:3},
  ],translation,ctx(),100);
  assert.deepEqual(outcome.results.map(item=>item.reference.hadithNumber),[1,3]);
  assert.equal(outcome.missing.length,1);
  assert.equal(outcome.missing[0]?.reference.hadithNumber,2);
  assert.match(outcome.missing[0]?.error instanceof Error ? outcome.missing[0].error.message : '',/Hadith bukhari 2 was not found/u);
});

test('a missed range retries individually so found Hadith survive',async()=>{
  const provider=fakeProvider({
    fetchHadithRange:async()=>{throw new AppError('missing','parse');},
    fetchHadith:async(reference)=>{
      if(reference.hadithNumber===3) throw new AppError('missing','parse');
      return result(reference,`ok-${reference.hadithNumber}`);
    },
  });
  const outcome=await fetchHadithReferencesWithMisses(provider,[
    {kind:'hadith',collectionId:'bukhari',hadithNumber:1,endHadithNumber:4},
  ],translation,ctx(),100);
  assert.deepEqual(outcome.results.map(item=>item.reference.hadithNumber),[1,2,4]);
  assert.equal(outcome.missing.length,1);
  assert.equal(outcome.missing[0]?.reference.hadithNumber,3);
});

test('concurrent failures report the earliest reference by input order',async()=>{
  const provider=fakeProvider({
    fetchHadith:async(reference)=>{
      if(reference.hadithNumber===1){
        await new Promise(resolve=>setTimeout(resolve,20));
        throw new AppError('first','network');
      }
      if(reference.hadithNumber===2) throw new AppError('second','network');
      return result(reference,'ok');
    },
  });
  await assert.rejects(
    () => fetchHadithReferences(provider,[
      {kind:'hadith',collectionId:'bukhari',hadithNumber:1},
      {kind:'hadith',collectionId:'bukhari',hadithNumber:2},
    ],translation,ctx(),100),
    error=>error instanceof AppError && error.message==='first',
  );
});
