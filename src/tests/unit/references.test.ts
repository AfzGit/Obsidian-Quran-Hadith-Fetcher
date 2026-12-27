import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHadithReference, parseHadithReferences, parseQuranReference } from '../../parsing/references';
import { validateQuranReference, validateHadithReference } from '../../parsing/validation';


test('Quran references parse spaced ranges',()=>{
  assert.deepEqual(parseQuranReference('2:1 - 10'),{kind:'quran',surah:2,startAyah:1,endAyah:10});
  assert.deepEqual(parseQuranReference('2:1-10'),{kind:'quran',surah:2,startAyah:1,endAyah:10});
  assert.equal(parseQuranReference('2:hello'),null);
  assert.equal(parseQuranReference('hello'),null);
});

test('Quran references accept en and em dash range separators',()=>{
  assert.deepEqual(parseQuranReference('2:1–10'),{kind:'quran',surah:2,startAyah:1,endAyah:10});
  assert.deepEqual(parseQuranReference('2:1 — 10'),{kind:'quran',surah:2,startAyah:1,endAyah:10});
  assert.deepEqual(parseQuranReference('2:255—257'),{kind:'quran',surah:2,startAyah:255,endAyah:257});
});

test('Quran references parse',()=>{assert.deepEqual(parseQuranReference('114:1'),{kind:'quran',surah:114,startAyah:1,endAyah:1});assert.deepEqual(parseQuranReference('2:255'),{kind:'quran',surah:2,startAyah:255,endAyah:255});assert.deepEqual(parseQuranReference('2:255-257'),{kind:'quran',surah:2,startAyah:255,endAyah:257});});
test('Hadith references parse',()=>{assert.equal(parseHadithReference('Bukhari:1')?.collectionId,'bukhari');assert.equal(parseHadithReference('Bukhari:2856')?.hadithNumber,2856);assert.deepEqual(parseHadithReference('Sahih Al-Bukhari:2856'),{kind:'hadith',collectionId:'bukhari',hadithNumber:2856});assert.deepEqual(parseHadithReference('Bukhari:1-5'),{kind:'hadith',collectionId:'bukhari',hadithNumber:1,endHadithNumber:5});assert.deepEqual(parseHadithReference('Bukhari:1 - 5'),{kind:'hadith',collectionId:'bukhari',hadithNumber:1,endHadithNumber:5});assert.deepEqual(parseHadithReference('Muwatta Malik:1-2'),{kind:'hadith',collectionId:'malik',hadithNumber:1,endHadithNumber:2});assert.deepEqual(parseHadithReference('malik:1-2'),{kind:'hadith',collectionId:'malik',hadithNumber:1,endHadithNumber:2});});
test('Hadith JSON collection IDs parse as numeric references',()=>{
  const ids=['bukhari','muslim','abudawud','tirmidhi','nasai','ibnmajah','malik','ahmad','darimi','nawawi40','qudsi40','shahwaliullah40','riyadussalihin','mishkat_almasabih','aladab_almufrad','shamail_muhammadiyah','bulugh_almaram'];
  for(const id of ids)assert.deepEqual(parseHadithReference(`${id}:716`),{kind:'hadith',collectionId:id,hadithNumber:716});
});

test('Hadith references accept canonical provider collection IDs and Muslim suffixes',()=>{
  assert.deepEqual(parseHadithReference('adab:1'),{kind:'hadith',collectionId:'adab',hadithNumber:1});
  assert.deepEqual(parseHadithReference('shamail:1'),{kind:'hadith',collectionId:'shamail',hadithNumber:1});
  assert.deepEqual(parseHadithReference('muslim:202a'),{kind:'hadith',collectionId:'muslim',hadithNumber:'202a'});
  assert.deepEqual(parseHadithReference('muslim:202A'),{kind:'hadith',collectionId:'muslim',hadithNumber:'202a'});
  assert.deepEqual(parseHadithReference('muslim:introduction8'),{kind:'hadith',collectionId:'muslim',hadithNumber:'introduction8'});
});
test('Hadith alias lookup is prototype-safe',()=>{
  assert.deepEqual(parseHadithReference('constructor:1'),{kind:'hadith',collectionId:'constructor',hadithNumber:1});
  assert.deepEqual(parseHadithReference('__proto__:1'),{kind:'hadith',collectionId:'__proto__',hadithNumber:1});
  assert.deepEqual(parseHadithReference('toString:1'),{kind:'hadith',collectionId:'tostring',hadithNumber:1});
});
test('Hadith references parse comma-separated values and preserve duplicates',()=>{
  assert.deepEqual(parseHadithReferences('muslim:202 - 205, 204a, 204'),[
    {kind:'hadith',collectionId:'muslim',hadithNumber:202,endHadithNumber:205},
    {kind:'hadith',collectionId:'muslim',hadithNumber:'204a'},
    {kind:'hadith',collectionId:'muslim',hadithNumber:204},
  ]);
  assert.equal(parseHadithReferences('bukhari:202,,204'),null);
  assert.equal(parseHadithReferences('bukhari:202-'),null);
});
test('validation rejects bad Quran ranges',()=>{assert.ok(validateQuranReference({kind:'quran',surah:0,startAyah:1,endAyah:1}));assert.ok(validateQuranReference({kind:'quran',surah:2,startAyah:999,endAyah:999}));assert.ok(validateQuranReference({kind:'quran',surah:2,startAyah:255,endAyah:254}));assert.ok(validateQuranReference({kind:'quran',surah:2,startAyah:255,endAyah:287}));});
test('validation rejects unknown Hadith collection',()=>{assert.equal(validateHadithReference({kind:'hadith',collectionId:'nope',hadithNumber:1},[{id:'bukhari',name:'Bukhari',providerId:'x'}]),'Unknown collection.');});

test('Muslim and Hadith Unlocked validation accept alphabetic suffixes but reject them elsewhere',()=>{
  const collections=[
    {id:'muslim',name:'Muslim',providerId:'hadith-unlocked'},
    {id:'adab',name:'Al-Adab Al-Mufrad',providerId:'hadith-unlocked'},
    {id:'bukhari',name:'Bukhari',providerId:'hadith-api'},
  ];
  assert.equal(validateHadithReference({kind:'hadith',collectionId:'muslim',hadithNumber:'202a'},collections),null);
  assert.equal(validateHadithReference({kind:'hadith',collectionId:'adab',hadithNumber:'270a'},collections),null);
  assert.equal(validateHadithReference({kind:'hadith',collectionId:'adab',hadithNumber:'270b'},collections),null);
  assert.equal(validateHadithReference({kind:'hadith',collectionId:'adab',hadithNumber:'270ab'},collections),'Invalid Hadith reference.');
  assert.equal(validateHadithReference({kind:'hadith',collectionId:'bukhari',hadithNumber:'202a'},collections),'Invalid Hadith reference.');
  assert.match(validateHadithReference({kind:'hadith',collectionId:'muslim',hadithNumber:'202a',endHadithNumber:'203a'},collections) ?? '',/Alphabetic Hadith ranges are not supported/);
});


test('Hadith validation rejects zero-valued string references',()=>{
  const collections=[{id:'muslim',name:'Muslim',providerId:'hadith-unlocked'},{id:'bukhari',name:'Bukhari',providerId:'sunnahcom'}];
  assert.equal(validateHadithReference({kind:'hadith',collectionId:'muslim',hadithNumber:'0a'},collections),'Invalid Hadith reference.');
  assert.equal(validateHadithReference({kind:'hadith',collectionId:'muslim',hadithNumber:'00a'},collections),'Invalid Hadith reference.');
  assert.equal(validateHadithReference({kind:'hadith',collectionId:'bukhari',hadithNumber:'a0'},collections),'Invalid Hadith reference.');
  assert.equal(validateHadithReference({kind:'hadith',collectionId:'bukhari',hadithNumber:'0'},collections),'Invalid Hadith reference.');
  assert.equal(validateHadithReference({kind:'hadith',collectionId:'bukhari',hadithNumber:0},collections),'Invalid Hadith reference.');
  assert.equal(validateHadithReference({kind:'hadith',collectionId:'muslim',hadithNumber:'202a'},collections),null);
  assert.equal(validateHadithReference({kind:'hadith',collectionId:'bukhari',hadithNumber:'introduction8'},collections),null);
  assert.equal(validateHadithReference({kind:'hadith',collectionId:'muslim',hadithNumber:'202',endHadithNumber:'0a'},collections),'Invalid Hadith range.');
});

test('Hadith validation rejects impossible numbers before any provider request',()=>{
  const collections=[{id:'bukhari',name:'Bukhari',providerId:'hadith-api'}];
  assert.equal(validateHadithReference({kind:'hadith',collectionId:'bukhari',hadithNumber:10000000},collections),'Invalid Hadith reference.');
  assert.equal(validateHadithReference({kind:'hadith',collectionId:'bukhari',hadithNumber:999999},collections),null);
});

test('Hadith validation enforces range limits',()=>{
  const collections=[{id:'bukhari',name:'Bukhari',providerId:'hadith-api'}];
  assert.equal(validateHadithReference({kind:'hadith',collectionId:'bukhari',hadithNumber:1,endHadithNumber:5},collections,5),null);
  assert.match(validateHadithReference({kind:'hadith',collectionId:'bukhari',hadithNumber:1,endHadithNumber:6},collections,5) ?? '',/limit is 5/);
  assert.match(validateHadithReference({kind:'hadith',collectionId:'bukhari',hadithNumber:5,endHadithNumber:4},collections,5) ?? '',/start must be less than or equal/);
});

test('Quran validation enforces range limits',()=>{
  const ok={kind:'quran' as const,surah:2,startAyah:1,endAyah:30};
  const tooMany={kind:'quran' as const,surah:2,startAyah:1,endAyah:31};
  assert.equal(validateQuranReference(ok,30),null);
  assert.match(validateQuranReference(tooMany,30) ?? '',/limit is 30/);
});
