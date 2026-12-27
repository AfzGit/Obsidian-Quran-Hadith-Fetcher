import assert from 'node:assert/strict';
import test from 'node:test';
import { HADITH_API_COLLECTIONS } from '../../providers/hadith-api/collections';
import { HADITH_UNLOCKED_COLLECTIONS } from '../../providers/hadith-unlocked/collections';
import { offlineSearchMatches } from '../../core/offline-search';
import { surahSearchText } from '../../core/quran';
import { hadithCollectionSearchText } from '../../core/catalog';
import { parseHadithReference, parseQuranReference } from '../../parsing/references';
import { planSelectionInsertion, scanSelectedReferences, selectedReferenceIdentity, selectionLineInsertionAction, type SelectionLineTarget } from '../../parsing/selection-references';
import type { HadithReference, QuranReference } from '../../domain/models';

const refsOf=(text:string,collections=HADITH_API_COLLECTIONS)=>scanSelectedReferences(text,collections).flatMap(token=>token.references);
const q=(surah:number,startAyah:number,endAyah=startAyah):QuranReference=>({kind:'quran',surah,startAyah,endAyah});
const h=(collectionId:string,hadithNumber:number|string):HadithReference=>({kind:'hadith',collectionId,hadithNumber});

test('selection scanner reads mixed Quran references with brackets, parentheses, and ranges',()=>{
  const refs=refsOf('[3:12], 4:2, 2:2-4, (3:4-7)');
  assert.deepEqual(refs,[q(3,12),q(4,2),q(2,2,4),q(3,4,7)]);
});

test('selection scanner resolves Arabic and English Surah names to Quran references',()=>{
  assert.deepEqual(refsOf('البقرة:255'),[q(2,255)]);
  assert.deepEqual(refsOf('بقرة:255'),[q(2,255)]);
  assert.deepEqual(refsOf('البقرة:٢-٤'),[q(2,2,4)]);
  assert.deepEqual(refsOf('سورة البقرة:1'),[]);
  assert.deepEqual(refsOf('سُورَةُ البقرة:1'),[]);
  assert.deepEqual(refsOf('في سُورَةِ البقرة:1'),[]);
  assert.deepEqual(refsOf('في سورة البقرة:1'),[]);
  assert.deepEqual(refsOf('آل عمران:1'),[q(3,1)]);
  assert.deepEqual(refsOf('Al-Baqarah:255'),[q(2,255)]);
  assert.deepEqual(refsOf('al-baqara:255'),[q(2,255)]);
  assert.deepEqual(refsOf('baqara:255'),[q(2,255)]);
  assert.deepEqual(refsOf('al-nisa:4'),[q(4,4)]);
  assert.deepEqual(refsOf('nisa:4'),[q(4,4)]);
  assert.deepEqual(refsOf('fatiha:1'),[q(1,1)]);
  assert.deepEqual(refsOf('al-imran:1'),[q(3,1)]);
  assert.deepEqual(refsOf('Ali Imran:1'),[q(3,1)]);
  assert.deepEqual(refsOf('النساء:4'),[q(4,4)]);
  assert.deepEqual(refsOf('ص:1'),[q(38,1)]);
  assert.deepEqual(refsOf('يس:1'),[q(36,1)]);
  assert.deepEqual(refsOf('ق:1'),[h('bukhari',1),h('muslim',1)]);
  assert.deepEqual(refsOf('bqr:1'),[q(2,1)]);
  assert.deepEqual(refsOf('bqrh:1'),[q(2,1)]);
  assert.deepEqual(refsOf('bkr:255'),[h('bukhari',255)]);
  assert.deepEqual(refsOf('bukhar:255'),[h('bukhari',255)]);
});

test('selection scanner accepts all common Unicode range dashes',()=>{
  for(const dash of ['-','\u2010','\u2011','\u2012','\u2013','\u2014','\u2212','\uFE63','\uFF0D']){
    assert.deepEqual(refsOf(`Bqr:2${dash}30`),[q(2,2,30)],`U+${dash.charCodeAt(0).toString(16)}`);
  }
});

test('selection scanner reads mixed Quran and Hadith references in order',()=>{
  assert.deepEqual(refsOf('2:2 bkr:2 H02:3 h1:1'),[q(2,2),h('bukhari',2),h('muslim',3),h('bukhari',1)]);
  assert.deepEqual(refsOf('H01:1 H1:2 bkr:3 Bukhari:4 mslm:2-3'),[
    h('bukhari',1),h('bukhari',2),h('bukhari',3),h('bukhari',4),h('muslim',2),h('muslim',3),
  ]);
});

test('selection scanner keeps base references when a dash is not followed by a valid number',()=>{
  assert.deepEqual(refsOf('2:2 - explanation'),[q(2,2)]);
  assert.deepEqual(refsOf('2:2-'),[q(2,2)]);
  assert.deepEqual(refsOf('bkr:1 — commentary'),[h('bukhari',1)]);
  assert.deepEqual(refsOf('bkr:1-'),[h('bukhari',1)]);
  assert.deepEqual(refsOf('2:2 - 4'),[q(2,2,4)]);
});

test('selection scanner handles named canonical Hadith collections with parentheses and colons',()=>{
  const collections=[...HADITH_UNLOCKED_COLLECTIONS,
    {id:'hisn',name:'Hisn al-Muslim (Fortress of the Muslim)',providerId:'sunnahcom'},
    {id:'marasil',name:'Al-Marasil (Abu Dawud)',providerId:'sunan-io'}];
  assert.deepEqual(refsOf('Hisn al-Muslim (Fortress of the Muslim):1',collections),[h('hisn',1)]);
  assert.deepEqual(refsOf('Al-Marasil (Abu Dawud):1',collections),[h('marasil',1)]);
  assert.deepEqual(refsOf("As-Sunan Al-Kubra (An-Nasa'i):1",collections),[h('nasai-kubra',1)]);
  assert.deepEqual(refsOf('al-Mujtaba: Morning and Evening Daily Routines:1',collections),[h('mujtaba',1)]);
});

test('selection scanner accepts extended Sunnah.com number prefixes',()=>{
  assert.deepEqual(refsOf('muslim:introduction8',HADITH_API_COLLECTIONS),[h('muslim','introduction8')]);
  assert.deepEqual(refsOf('muslim:1211aa',HADITH_API_COLLECTIONS),[h('muslim','1211aa')]);
});

test('selection scanner keeps huge Hadith ranges compact instead of expanding them',()=>{
  assert.deepEqual(refsOf('bkr:1-999999'),[{kind:'hadith',collectionId:'bukhari',hadithNumber:1,endHadithNumber:999999}]);
  assert.equal(refsOf('bkr:1-3').length,3);
  const custom=[{id:"a'b",name:'Custom Apostrophe',providerId:'test'}];
  const config={version:1,surahs:[],hadith:[{id:"a'b",name:'Custom Apostrophe',aliases:[],regexAliases:[]}]};
  const refs=scanSelectedReferences("a'b:1-999999",custom,config).flatMap(token=>token.references);
  assert.deepEqual(refs,[{kind:'hadith',collectionId:"a'b",hadithNumber:1,endHadithNumber:999999}]);
});

test('selection scanner matches Latin book roots and spelling variants',()=>{
  assert.deepEqual(refsOf('bokhari:1 bookhari:2 bukhar:3 bkr:4 moslem:5 mslm:6 MSLM:7'),[
    h('bukhari',1),h('bukhari',2),h('bukhari',3),h('bukhari',4),h('muslim',5),h('muslim',6),h('muslim',7),
  ]);
  assert.deepEqual(refsOf('Sahih Al-Bukhari:1 Sahih Muslim:2 sunan abi daud:3'),[
    h('bukhari',1),h('muslim',2),h('abudawud',3),
  ]);
});

test('selection scanner supports Arabic numerals, names, and ramz',()=>{
  assert.deepEqual(refsOf('بخاري:١ البخاري:٢ خ:٣ مسلم:٢-٣ صحيح البخاري:٤'),[
    h('bukhari',1),h('bukhari',2),h('bukhari',3),h('muslim',2),h('muslim',3),h('bukhari',4),
  ]);
  assert.deepEqual(refsOf('qudsi:1 qds:2'),[h('qudsi',1),h('qudsi',2)]);
  assert.deepEqual(refsOf('٢:٢٥٥'),[q(2,255)]);
  assert.deepEqual(refsOf('مسلم:٢٥٥'),[h('muslim',255)]);
  assert.deepEqual(refsOf('ح٠١:١ ح1:٢'),[h('bukhari',1),h('bukhari',2)]);
  assert.deepEqual(refsOf('ق:١'),[h('bukhari',1),h('muslim',1)]);
});

test('Arabic ramz map to the matching provider books',()=>{
  const cases:[string,string][]=[
    ['خ','bukhari'],['م','muslim'],['د','abudawud'],['ت','tirmidhi'],['ن','nasai'],['ه','ibnmajah'],['جة','ibnmajah'],
    ['خد','adab'],['أد','adab'],['ط','malik'],['حم','ahmad'],['ك','hakim'],['هق','bayhaqi'],['هب','shuab'],
    ['ش','ibnabishaybah'],['عب','abdalrazzaq'],['ع','abuyaala'],['مي','darimi'],['قط','daraqutni'],['طب','tabarani'],
    ['طس','tabarani-awsat'],['طص','tabarani-saghir'],['حب','ibnhibban'],['خز','ibnkhuzaymah'],
  ];
  for(const [ramz,collectionId] of cases){
    assert.deepEqual(refsOf(`${ramz}:1`,HADITH_UNLOCKED_COLLECTIONS),[h(collectionId,1)],ramz);
  }
  assert.equal(refsOf('عم:1',HADITH_UNLOCKED_COLLECTIONS).length,0);
  assert.equal(refsOf('ر:1',HADITH_UNLOCKED_COLLECTIONS).length,0);
});

test('single-letter and short Hadith shortcuts match exactly',()=>{
  const cases:[string,string][]=[
    ['B','bukhari'],['b','bukhari'],['M','muslim'],['D','abudawud'],['N','nasai'],['T','tirmidhi'],
    ['J','ibnmajah'],['j','ibnmajah'],['A','ahmad'],['mm','malik'],['Majah','ibnmajah'],['mjh','ibnmajah'],
  ];
  for(const [alias,collectionId] of cases){
    assert.deepEqual(refsOf(`${alias}:1`,HADITH_UNLOCKED_COLLECTIONS),[h(collectionId,1)],alias);
  }
  assert.deepEqual(refsOf('M:1',HADITH_UNLOCKED_COLLECTIONS),[h('muslim',1)]);
  for(const alias of ['Bb','Jj','majahh','mj','Mjj','Bbb']){
    assert.equal(refsOf(`${alias}:1`,HADITH_UNLOCKED_COLLECTIONS).length,0,alias);
  }
  assert.deepEqual(parseHadithReference('B:1'),h('bukhari',1));
  assert.deepEqual(parseHadithReference('J:1'),h('ibnmajah',1));
  assert.deepEqual(parseHadithReference('Majah:1'),h('ibnmajah',1));
  assert.deepEqual(parseHadithReference('mjh:1'),h('ibnmajah',1));
  assert.deepEqual(parseHadithReference('mm:1'),h('malik',1));
});

test('selection scanner parses lettered Hadith numbers and expands numeric ranges',()=>{
  assert.deepEqual(refsOf('bkr:204A'),[h('bukhari','204a')]);
  assert.deepEqual(refsOf('bkr:1-3'),[h('bukhari',1),h('bukhari',2),h('bukhari',3)]);
  assert.deepEqual(refsOf('bkr:204a-204c'),[{kind:'hadith',collectionId:'bukhari',hadithNumber:'204a',endHadithNumber:'204c'}]);
});

test('selection scanner requires a colon joined to both sides',()=>{
  assert.deepEqual(refsOf('bukhar: 2'),[]);
  assert.deepEqual(refsOf(' 1 :1 '),[]);
  assert.deepEqual(refsOf('بخاري :1'),[]);
  assert.deepEqual(refsOf('2 :2'),[]);
});

test('selection scanner recognizes references in punctuation, links, and code',()=>{
  assert.deepEqual(refsOf('"[3:12]" (4:2) `bkr:1` [2:2](https://example.com/2:2)'),[
    q(3,12),q(4,2),h('bukhari',1),q(2,2),q(2,2),
  ]);
});

test('standalone reference parsers accept Arabic numerals and Arabic book names',()=>{
  assert.deepEqual(parseQuranReference('٢:٢٥٥'),q(2,255));
  assert.deepEqual(parseQuranReference('٢:٢-٤'),q(2,2,4));
  assert.deepEqual(parseHadithReference('بخاري:١'),h('bukhari',1));
  assert.deepEqual(parseHadithReference('البخاري:١'),h('bukhari',1));
  assert.deepEqual(parseHadithReference('خ:1'),h('bukhari',1));
  assert.deepEqual(parseHadithReference('مسلم:٢٥٥'),h('muslim',255));
});

test('Arabic search matches Surah and Hadith book lists',()=>{
  assert.equal(offlineSearchMatches(surahSearchText(2),'البقرة'),true);
  assert.equal(offlineSearchMatches(surahSearchText(2),'بقره'),true);
  assert.equal(offlineSearchMatches(surahSearchText(25),'الفرقان'),true);
  assert.equal(offlineSearchMatches(surahSearchText(25),'فرق'),true);
  assert.equal(offlineSearchMatches(surahSearchText(36),'يس'),true);
  const bukhari=hadithCollectionSearchText(HADITH_API_COLLECTIONS.find(collection=>collection.id==='bukhari')!);
  assert.equal(offlineSearchMatches(bukhari,'بخاري'),true);
  assert.equal(offlineSearchMatches(bukhari,'صحيح البخاري'),true);
  const muslim=hadithCollectionSearchText(HADITH_API_COLLECTIONS.find(collection=>collection.id==='muslim')!);
  assert.equal(offlineSearchMatches(muslim,'مسلم'),true);
});

function plan(rawLines:string[],collections=HADITH_API_COLLECTIONS){
  const lines:SelectionLineTarget[]=rawLines.map((fullLine,index)=>({lineIndex:index,fullLine,selectedText:fullLine,selectionStartCh:0}));
  const tokensByLine=lines.map(line=>scanSelectedReferences(line.selectedText,collections));
  const blocks=new Map<string,string>();
  for(const tokens of tokensByLine) for(const token of tokens) for(const reference of token.references){
    const identity=selectedReferenceIdentity(reference);
    if(!blocks.has(identity)) blocks.set(identity,`[${identity}]`);
  }
  return planSelectionInsertion(lines,tokensByLine,blocks);
}

test('insertion replaces reference-only lines and inserts below lines with text',()=>{
  assert.deepEqual(plan(['  2:2   ']),[{lineIndex:0,action:'replace',markdown:'[quran:2:2-2]'}]);
  assert.deepEqual(plan(['this is an Ayah  2:2']),[{lineIndex:0,action:'insert-below',markdown:'[quran:2:2-2]'}]);
  assert.deepEqual(plan(['[2:2]']),[{lineIndex:0,action:'replace',markdown:'[quran:2:2-2]'}]);
  assert.deepEqual(plan(['(2:2)']),[{lineIndex:0,action:'replace',markdown:'[quran:2:2-2]'}]);
  assert.deepEqual(plan(['[البقرة:255]']),[{lineIndex:0,action:'replace',markdown:'[quran:2:255-255]'}]);
  assert.deepEqual(plan(['- [2:2] -']),[{lineIndex:0,action:'replace',markdown:'[quran:2:2-2]'}]);
  assert.deepEqual(plan(['2:2 h01:2']),[{lineIndex:0,action:'replace',markdown:'[quran:2:2-2]\n\n[hadith:bukhari:2:canonical]'}]);
  assert.deepEqual(plan(['i like these references 2:2 h01:2']),[{lineIndex:0,action:'insert-below',markdown:'[quran:2:2-2]\n\n[hadith:bukhari:2:canonical]'}]);
});

test('insertion action treats reference-only lines with symbols and ranges as replaceable',()=>{
  const action=(fullLine:string)=>{
    const tokens=scanSelectedReferences(fullLine,HADITH_API_COLLECTIONS);
    return selectionLineInsertionAction({lineIndex:0,fullLine,selectedText:fullLine,selectionStartCh:0},tokens);
  };
  for(const line of ['1:1','1:1-7','[1:1]','(2:2-4)','- [1:1-7] -','2:2 h01:2']) assert.equal(action(line),'replace',line);
  for(const line of ['see 1:1','1:1-7 text','text 1:1-7 trailing','before [1:1] after']) assert.equal(action(line),'insert-below',line);
});

test('insertion handles multiple selected lines and groups callouts per line',()=>{
  assert.deepEqual(plan(['2:2 ',' 2:3']),[
    {lineIndex:0,action:'replace',markdown:'[quran:2:2-2]'},
    {lineIndex:1,action:'replace',markdown:'[quran:2:3-3]'},
  ]);
  assert.deepEqual(plan(['2:2 2:3','2:4 2:5']),[
    {lineIndex:0,action:'replace',markdown:'[quran:2:2-2]\n\n[quran:2:3-3]'},
    {lineIndex:1,action:'replace',markdown:'[quran:2:4-4]\n\n[quran:2:5-5]'},
  ]);
  assert.deepEqual(plan(['i like 2:2 2:3','and 2:4 2:5','1:1']),[
    {lineIndex:0,action:'insert-below',markdown:'[quran:2:2-2]\n\n[quran:2:3-3]'},
    {lineIndex:1,action:'insert-below',markdown:'[quran:2:4-4]\n\n[quran:2:5-5]'},
    {lineIndex:2,action:'replace',markdown:'[quran:1:1-1]'},
  ]);
});

test('insertion ignores duplicate callouts and keeps text outside the selection on the line',()=>{
  assert.deepEqual(plan(['2:2 2:2']),[{lineIndex:0,action:'replace',markdown:'[quran:2:2-2]'}]);
  const lines:SelectionLineTarget[]=[{lineIndex:0,fullLine:'prefix 2:2 suffix',selectedText:'2:2',selectionStartCh:7}];
  const tokensByLine=[scanSelectedReferences('2:2',HADITH_API_COLLECTIONS)];
  const blocks=new Map([[selectedReferenceIdentity(q(2,2)),'[quran:2:2-2]']]);
  assert.deepEqual(planSelectionInsertion(lines,tokensByLine,blocks),[{lineIndex:0,action:'insert-below',markdown:'[quran:2:2-2]'}]);
});

test('insertion preserves repeated references on separate lines',()=>{
  assert.deepEqual(plan(['2:2','','2:2']),[
    {lineIndex:0,action:'replace',markdown:'[quran:2:2-2]'},
    {lineIndex:2,action:'replace',markdown:'[quran:2:2-2]'},
  ]);
  assert.deepEqual(plan(['2:2','2:3','2:2']),[
    {lineIndex:0,action:'replace',markdown:'[quran:2:2-2]'},
    {lineIndex:1,action:'replace',markdown:'[quran:2:3-3]'},
    {lineIndex:2,action:'replace',markdown:'[quran:2:2-2]'},
  ]);
});
