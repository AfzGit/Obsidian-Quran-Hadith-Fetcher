import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_FORMATTING, formatQuran, formatHadith, formatHadithRange } from '../../core/formatting';
import type { HadithResult, QuranResult } from '../../domain/models';

const q:QuranResult={kind:'quran',reference:{kind:'quran',surah:2,startAyah:255,endAyah:257},surahName:'al-Baqarah',ayahs:[1,2,3].map((n)=>({reference:{kind:'quran',surah:2,startAyah:254+n,endAyah:254+n},arabic:`AR${n}`,translation:{id:'hilali-khan',language:'en',name:'Hilali-Khan',text:`EN${n}`,providerId:'quran-unlocked'}})),source:{providerId:'quran-unlocked',providerName:'Quran Unlocked',sourceUrl:'https://example/2/255',retrievedAt:'now'}};
const h:HadithResult={kind:'hadith',reference:{kind:'hadith',collectionId:'bukhari',hadithNumber:1},collectionName:'Sahih Al-Bukhari',arabic:'AR',english:'EN',grades:[{id:'g',text:'Sahih',author:'Albani'}],source:{providerId:'hadith-unlocked',providerName:'Hadith Unlocked',sourceUrl:'https://example/bukhari:1',retrievedAt:'now'}};


test('Quran range preserves requested block order',()=>{const out=formatQuran(q,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'line-by-line'});assert.match(out,/AR1[\s\S]*AR2[\s\S]*AR3[\s\S]*EN1[\s\S]*EN2[\s\S]*EN3/);assert.match(out,/2:255-257/);});
test('Quran formatting appends Tafsir and configurable footnote callouts',()=>{
  const result:QuranResult={...q,tafsir:{kind:'tafsir',reference:q.reference,name:'Tafsir Ibn Kathir',language:'en',ayahs:[{reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},text:'Explanation one.'}],source:{providerId:'tafsir-spa5k',providerName:'Tafsir API',sourceUrl:'https://example/tafsir',retrievedAt:'now'}}};
  const out=formatQuran(result,{...DEFAULT_FORMATTING,tafsirCallout:'abstract'},{arabic:true,english:true,grading:false,quranRangeBase:'line-by-line',tafsir:true});
  assert.match(out,/\[!Abstract\] Tafsir Ibn Kathir, 2:255/);
  assert.match(out,/>> Explanation one\./);
  const custom=formatQuran(result,{...DEFAULT_FORMATTING,tafsirCallout:'custom',tafsirCustomCalloutType:'study'},{arabic:true,english:true,grading:false,quranRangeBase:'line-by-line',tafsir:true});
  assert.match(custom,/\[!Study\] Tafsir Ibn Kathir/);
});

test('Quran Tafsir ranges render sibling callouts per ayah',()=>{
  const result:QuranResult={...q,tafsir:{kind:'tafsir',reference:q.reference,name:'Tafsir Ibn Kathir',language:'en',ayahs:[
    {reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},text:'First explanation.'},
    {reference:{kind:'quran',surah:2,startAyah:256,endAyah:256},text:'Second explanation.'},
  ],source:{providerId:'tafsir-spa5k',providerName:'Tafsir API',sourceUrl:'https://example/tafsir',retrievedAt:'now'}}};
  const out=formatQuran(result,DEFAULT_FORMATTING,{arabic:false,english:true,grading:false,quranRangeBase:'line-by-line',tafsir:true});
  assert.match(out,/\[!Abstract\] Tafsir Ibn Kathir, 2:255\n>> First explanation\./);
  assert.match(out,/\[!Abstract\] Tafsir Ibn Kathir, 2:256\n>> Second explanation\./);
  assert.doesNotMatch(out,/Tafsir Ibn Kathir Ayah/u);
});

test('Quran Tafsir preserves paragraph breaks inside callouts',()=>{
  const result:QuranResult={...q,tafsir:{kind:'tafsir',reference:q.reference,name:'Tafsir Ibn Kathir',language:'en',ayahs:[
    {reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},text:'First paragraph.\nSecond paragraph.'},
  ],source:{providerId:'tafsir-spa5k',providerName:'Tafsir API',sourceUrl:'https://example/tafsir',retrievedAt:'now'}}};
  const out=formatQuran(result,DEFAULT_FORMATTING,{arabic:false,english:true,grading:false,quranRangeBase:'line-by-line',tafsir:true});
  assert.match(out,/>> First paragraph\.\n>>\n>> Second paragraph\./);
});

test('Quran Tafsir keeps every ayah when callouts are disabled',()=>{
  const result:QuranResult={...q,tafsir:{kind:'tafsir',reference:q.reference,name:'Tafsir Ibn Kathir',language:'en',ayahs:[
    {reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},text:'First explanation.'},
    {reference:{kind:'quran',surah:2,startAyah:256,endAyah:256},text:'Second explanation.'},
  ],source:{providerId:'tafsir-spa5k',providerName:'Tafsir API',sourceUrl:'https://example/tafsir',retrievedAt:'now'}}};
  const out=formatQuran(result,{...DEFAULT_FORMATTING,callout:'none'},{arabic:false,english:true,grading:false,quranRangeBase:'line-by-line',tafsir:true});
  assert.match(out,/Tafsir Ibn Kathir, 2:255\nFirst explanation\./);
  assert.match(out,/Tafsir Ibn Kathir, 2:256\nSecond explanation\./);
});

test('Quran Tafsir merges repeated text across consecutive ayahs into one range callout',()=>{
  const result:QuranResult={...q,tafsir:{kind:'tafsir',reference:q.reference,name:'Tafsir Ibn Kathir',language:'en',ayahs:[
    {reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},text:'Shared explanation.'},
    {reference:{kind:'quran',surah:2,startAyah:256,endAyah:256},text:'Shared explanation.'},
    {reference:{kind:'quran',surah:2,startAyah:257,endAyah:257},text:'Different explanation.'},
  ],source:{providerId:'tafsir-spa5k',providerName:'Tafsir API',sourceUrl:'https://example/tafsir',retrievedAt:'now'}}};
  const out=formatQuran(result,DEFAULT_FORMATTING,{arabic:false,english:true,grading:false,quranRangeBase:'line-by-line',tafsir:true});
  assert.match(out,/\[!Abstract\] Tafsir Ibn Kathir, 2:255-256\n>> Shared explanation\./);
  assert.match(out,/\[!Abstract\] Tafsir Ibn Kathir, 2:257\n>> Different explanation\./);
  assert.equal(out.match(/Shared explanation\./g)?.length,1);
  assert.doesNotMatch(out,/Tafsir Ibn Kathir, 2:256\n/u);
});

test('Quran Tafsir shows one range callout when every ayah shares the same text',()=>{
  const result:QuranResult={...q,tafsir:{kind:'tafsir',reference:q.reference,name:'Tafsir Ibn Kathir',language:'en',ayahs:[
    {reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},text:'Shared explanation.'},
    {reference:{kind:'quran',surah:2,startAyah:256,endAyah:256},text:'Shared explanation.'},
    {reference:{kind:'quran',surah:2,startAyah:257,endAyah:257},text:'Shared explanation.'},
  ],source:{providerId:'tafsir-spa5k',providerName:'Tafsir API',sourceUrl:'https://example/tafsir',retrievedAt:'now'}}};
  const out=formatQuran(result,DEFAULT_FORMATTING,{arabic:false,english:true,grading:false,quranRangeBase:'line-by-line',tafsir:true});
  assert.match(out,/\[!Abstract\] Tafsir Ibn Kathir, 2:255-257\n>> Shared explanation\./);
  assert.equal(out.match(/\[!Abstract\]/g)?.length,1);
  const plain=formatQuran(result,{...DEFAULT_FORMATTING,callout:'none'},{arabic:false,english:true,grading:false,quranRangeBase:'line-by-line',tafsir:true});
  assert.match(plain,/Tafsir Ibn Kathir, 2:255-257\nShared explanation\./);
  assert.equal(plain.match(/Shared explanation\./g)?.length,1);
});

test('Quran Tafsir groups repeated text into ranges when callouts are disabled',()=>{
  const result:QuranResult={...q,tafsir:{kind:'tafsir',reference:q.reference,name:'Tafsir Ibn Kathir',language:'en',ayahs:[
    {reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},text:'Shared explanation.'},
    {reference:{kind:'quran',surah:2,startAyah:256,endAyah:256},text:'Shared explanation.'},
  ],source:{providerId:'tafsir-spa5k',providerName:'Tafsir API',sourceUrl:'https://example/tafsir',retrievedAt:'now'}}};
  const out=formatQuran(result,{...DEFAULT_FORMATTING,callout:'none'},{arabic:false,english:true,grading:false,quranRangeBase:'line-by-line',tafsir:true});
  assert.match(out,/Tafsir Ibn Kathir, 2:255-256\nShared explanation\./);
  assert.equal(out.match(/Shared explanation\./g)?.length,1);
});

test('Quran footnotes use the configured callout style',()=>{
  const result:QuranResult={...q,reference:{...q.reference,startAyah:255,endAyah:255},ayahs:[{reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},arabic:'AR',translation:{id:'hilali-khan',language:'en',name:'Hilali-Khan',text:'Text[1]',providerId:'quran-unlocked'},footnotes:[{number:1,text:'Note.'}]}]};
  const out=formatQuran(result,{...DEFAULT_FORMATTING,footnoteCallout:'tip'},{arabic:true,english:true,grading:false,quranRangeBase:'line-by-line',quranFootnotes:true});
  assert.match(out,/>> \[!Tip\] Footnotes/);
});

test('Hadith formatting includes grading and link',()=>{const out=formatHadith(h,DEFAULT_FORMATTING,{arabic:true,english:true,grading:true});assert.match(out,/Sahih Al-Bukhari 1/);assert.match(out,/AR/);assert.match(out,/EN/);assert.match(out,/Sahih/);assert.match(out,/https:\/\/example\/bukhari:1/);});



test('Callout first line has exactly one space after the callout marker',()=>{
  const out=formatHadith(h,DEFAULT_FORMATTING,{arabic:false,english:true,grading:false});
  assert.match(out,/^> \[!Quote\] \[Sahih Al-Bukhari 1\]/);
  assert.doesNotMatch(out,/^> \[!Quote\]  /);
});

test('Callout can be disabled without leaving quote prefixes',()=>{
  const cfg={...DEFAULT_FORMATTING,callout:'none' as const};
  const out=formatQuran(q,cfg,{arabic:true,english:true,grading:false,quranRangeBase:'line-by-line'});
  assert.match(out,/^\[Surah Al-Baqarah/);
  assert.doesNotMatch(out,/^>/m);
});

test('Quran link prepends Surah when the provider name omits it',()=>{
  const out=formatQuran({...q,surahName:'Al-Baqarah'},DEFAULT_FORMATTING,{arabic:true,english:false,grading:false,quranRangeBase:'line-by-line'});
  assert.match(out,/\[Surah Al-Baqarah, 2:255-257\]/);
  const already=formatQuran({...q,surahName:'Surah Al-Baqarah'},DEFAULT_FORMATTING,{arabic:true,english:false,grading:false,quranRangeBase:'line-by-line'});
  assert.match(already,/\[Surah Al-Baqarah, 2:255-257\]/);
});

test('Hadith formatter uses Obsidian callout syntax and includes isnad before matn',()=>{
  const r:HadithResult={kind:'hadith',reference:{kind:'hadith',collectionId:'bukhari',hadithNumber:200},collectionName:'Sahih Al-Bukhari',arabicIsnad:'حَدَّثَنَا مُسَدَّدٌ قَالَ حَدَّثَنَا حَمَّادٌ عَنْ ثَابِتٍ عَنْ أَنَسٍ',arabic:'أَنَّ النَّبِيَّ ﷺ دَعَا بِإِنَاءٍ مِنْ مَاءٍ',grades:[],source:{providerId:'hadith-unlocked',providerName:'Hadith Unlocked',sourceUrl:'https://hadithunlocked.com/bukhari:200',retrievedAt:new Date(0).toISOString()}};
  const md=formatHadith(r,DEFAULT_FORMATTING,{arabic:true,english:false,grading:false});
  assert.match(md,/^> \[!Quote\]/);
  assert.match(md,/\n> حَدَّثَنَا مُسَدَّدٌ/);
  assert.match(md,/\n> أَنَّ النَّبِيَّ/);
});

test('Quran and Hadith separate Arabic and English with a blank quote line',()=>{
  const qout=formatQuran(q,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false});
  assert.match(qout, /> \{AR1\}\n> \{AR2\}\n> \{AR3\}\n>\n> \{EN1\}\n> \{EN2\}\n> \{EN3\}/);

  const hout=formatHadith(h,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false});
  assert.match(hout, /> AR\n>\n> EN/);
});



test('Quran ayah number formatting accepts custom closure symbols',()=>{
  const out=formatQuran(q,{...DEFAULT_FORMATTING,ayahNumberOpen:'❰',ayahNumberClose:'❱',arabicAyahNumbers:true},{arabic:true,english:false,grading:false,quranRangeBase:'merge-ayahs',quranMergeNumbering:'both'});
  assert.match(out,/❰٢٥٥❱/);
});

test('Quran ranged output supports merged ayahs with verse markers',()=>{
  const out=formatQuran(q,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'merge-ayahs',quranMergeNumbering:'both'});
  assert.match(out,/> \{⟪٢٥٥⟫ AR1 ⟪٢٥٦⟫ AR2 ⟪٢٥٧⟫ AR3\}\n>\n> \{⟪255⟫ EN1 ⟪256⟫ EN2 ⟪257⟫ EN3\}/);
});

test('Quran ranged output supports Mushaf-like merged ayahs with numbers after the text',()=>{
  const out=formatQuran(q,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'merge-ayahs',quranMergeMushafLike:true,quranMergeNumbering:'both'});
  assert.match(out,/> \{AR1 ⟪٢٥٥⟫ AR2 ⟪٢٥٦⟫ AR3 ⟪٢٥٧⟫\}\n>\n> \{EN1 ⟪255⟫ EN2 ⟪256⟫ EN3 ⟪257⟫\}/);
  const onlyArabic=formatQuran(q,{...DEFAULT_FORMATTING,arabicAyahNumbers:false},{arabic:true,english:false,grading:false,quranRangeBase:'merge-ayahs',quranMergeMushafLike:true,quranMergeNumbering:'english'});
  assert.match(onlyArabic,/> \{AR1 ⟪255⟫ AR2 ⟪256⟫ AR3 ⟪257⟫\}/);
});



test('Quran merge numbering uses Arabic digits by default and can be disabled',()=>{
  const arabic=formatQuran(q,DEFAULT_FORMATTING,{arabic:true,english:false,grading:false,quranRangeBase:'merge-ayahs',quranMergeNumbering:'both'});
  assert.match(arabic,/⟪٢٥٥⟫ AR1/);
  const englishDigits=formatQuran(q,{...DEFAULT_FORMATTING,arabicAyahNumbers:false},{arabic:true,english:false,grading:false,quranRangeBase:'merge-ayahs',quranMergeNumbering:'english'});
  assert.match(englishDigits,/⟪255⟫ AR1/);
});

test('Quran merge numbering digit styles are per-block and override the global Arabic-digit flag',()=>{
  // 'both' reproduces the former merged rendering with arabicAyahNumbers=true
  // (Arabic-Indic Arabic block, Western translation block) even when the
  // global flag is off: the per-fetch choice governs merge mode.
  const both=formatQuran(q,{...DEFAULT_FORMATTING,arabicAyahNumbers:false},{arabic:true,english:true,grading:false,quranRangeBase:'merge-ayahs',quranMergeNumbering:'both'});
  assert.match(both,/> \{⟪٢٥٥⟫ AR1 ⟪٢٥٦⟫ AR2 ⟪٢٥٧⟫ AR3\}\n>\n> \{⟪255⟫ EN1 ⟪256⟫ EN2 ⟪257⟫ EN3\}/);
  // 'english' reproduces the former merged rendering with the flag off
  // (Western digits in both blocks) even when the global flag is on.
  const english=formatQuran(q,{...DEFAULT_FORMATTING,arabicAyahNumbers:true},{arabic:true,english:true,grading:false,quranRangeBase:'merge-ayahs',quranMergeNumbering:'english'});
  assert.match(english,/> \{⟪255⟫ AR1 ⟪256⟫ AR2 ⟪257⟫ AR3\}\n>\n> \{⟪255⟫ EN1 ⟪256⟫ EN2 ⟪257⟫ EN3\}/);
  // 'arabic' uses Arabic-Indic digits in both blocks, opposite of 'both'.
  const arabicBoth=formatQuran(q,{...DEFAULT_FORMATTING,arabicAyahNumbers:false},{arabic:true,english:true,grading:false,quranRangeBase:'merge-ayahs',quranMergeNumbering:'arabic'});
  assert.match(arabicBoth,/> \{⟪٢٥٥⟫ AR1 ⟪٢٥٦⟫ AR2 ⟪٢٥٧⟫ AR3\}\n>\n> \{⟪٢٥٥⟫ EN1 ⟪٢٥٦⟫ EN2 ⟪٢٥٧⟫ EN3\}/);
  // Mushaf-like ordering keeps the same per-block digit styles.
  const mushafEnglish=formatQuran(q,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'merge-ayahs',quranMergeMushafLike:true,quranMergeNumbering:'english'});
  assert.match(mushafEnglish,/> \{AR1 ⟪255⟫ AR2 ⟪256⟫ AR3 ⟪257⟫\}\n>\n> \{EN1 ⟪255⟫ EN2 ⟪256⟫ EN3 ⟪257⟫\}/);
  // 'off' merges the text with no ayah numbers in either block.
  const off=formatQuran(q,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'merge-ayahs',quranMergeNumbering:'off'});
  assert.match(off,/> \{AR1 AR2 AR3\}\n>\n> \{EN1 EN2 EN3\}/);
  assert.doesNotMatch(off,/⟪/);
  const offMushaf=formatQuran(q,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'merge-ayahs',quranMergeMushafLike:true,quranMergeNumbering:'off'});
  assert.equal(offMushaf,off);
});

test('Quran line-by-line numbering follows the global Arabic-digit flag in both layouts',()=>{
  const cfg={...DEFAULT_FORMATTING,arabicAyahNumbers:false};
  const blocked=formatQuran(q,cfg,{arabic:true,english:true,grading:false,quranRangeBase:'line-by-line',quranLineByLineNumbering:true});
  assert.match(blocked,/> 255: \{AR1\}\n> 256: \{AR2\}\n> 257: \{AR3\}\n>\n> 255: \{EN1\}\n> 256: \{EN2\}\n> 257: \{EN3\}/);
  const alternating=formatQuran(q,cfg,{arabic:true,english:true,grading:false,quranRangeBase:'line-by-line',quranLineByLineAlternate:true,quranLineByLineNumbering:true});
  assert.match(alternating,/> 255: \{AR1\}\n>\n> 255: \{EN1\}\n>\n>\n> 256: \{AR2\}\n>\n> 256: \{EN2\}/);
});

test('Quran single-ayah output is unchanged by line-by-line and merge sub-settings',()=>{
  const single:QuranResult={...q,reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},ayahs:[q.ayahs[0]!]};
  const plain=formatQuran(single,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'line-by-line'});
  for(const extra of [
    {quranLineByLineNumbering:true},
    {quranLineByLineAlternate:true},
    {quranLineByLineAlternate:true,quranLineByLineNumbering:true},
    {quranRangeBase:'merge-ayahs' as const,quranMergeNumbering:'both' as const},
    {quranRangeBase:'merge-ayahs' as const,quranMergeMushafLike:true,quranMergeNumbering:'english' as const},
    {quranRangeBase:'merge-ayahs' as const,quranMergeNumbering:'arabic' as const},
    {quranRangeBase:'merge-ayahs' as const,quranMergeNumbering:'off' as const},
  ]){
    assert.equal(formatQuran(single,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,...extra}),plain);
  }
});

test('Quran merge numbering works for Arabic-only and translation-only ranges and keeps footnotes',()=>{
  const arabicOnlyBoth=formatQuran(q,DEFAULT_FORMATTING,{arabic:true,english:false,grading:false,quranRangeBase:'merge-ayahs',quranMergeNumbering:'both'});
  assert.match(arabicOnlyBoth,/> \{⟪٢٥٥⟫ AR1 ⟪٢٥٦⟫ AR2 ⟪٢٥٧⟫ AR3\}/);
  const arabicOnlyEnglish=formatQuran(q,DEFAULT_FORMATTING,{arabic:true,english:false,grading:false,quranRangeBase:'merge-ayahs',quranMergeNumbering:'english'});
  assert.match(arabicOnlyEnglish,/> \{⟪255⟫ AR1 ⟪256⟫ AR2 ⟪257⟫ AR3\}/);
  const translationOnlyArabic=formatQuran(q,DEFAULT_FORMATTING,{arabic:false,english:true,grading:false,quranRangeBase:'merge-ayahs',quranMergeNumbering:'arabic'});
  assert.match(translationOnlyArabic,/> \{⟪٢٥٥⟫ EN1 ⟪٢٥٦⟫ EN2 ⟪٢٥٧⟫ EN3\}/);
  const translationOnlyOff=formatQuran(q,DEFAULT_FORMATTING,{arabic:false,english:true,grading:false,quranRangeBase:'merge-ayahs',quranMergeNumbering:'off'});
  assert.match(translationOnlyOff,/> \{EN1 EN2 EN3\}/);

  const withFootnotes:QuranResult={...q,ayahs:[
    {reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},arabic:'AR255',translation:{id:'hilali-khan',language:'en',name:'Hilali-Khan',text:'The Rabb[1] of heaven.',providerId:'quran-unlocked'},footnotes:[{number:1,text:'Rabb note.'}]},
    {reference:{kind:'quran',surah:2,startAyah:256,endAyah:256},arabic:'AR256',translation:{id:'hilali-khan',language:'en',name:'Hilali-Khan',text:'No compulsion.[1]',providerId:'quran-unlocked'},footnotes:[{number:1,text:'Another note.'}]},
  ]};
  const offWithNotes=formatQuran(withFootnotes,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'merge-ayahs',quranMergeNumbering:'off',quranFootnotes:true});
  assert.match(offWithNotes,/> \{AR255 AR256\}\n>\n> \{The Rabb\[1\] of heaven\. No compulsion\.\[2\]\}/);
  assert.match(offWithNotes,/>> - \[1\]: Rabb note\.\n>> - \[2\]: Another note\./);
});

test('Quran table numbering reproduces the former table modes for a single ayah',()=>{
  const single:QuranResult={...q,reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},ayahs:[q.ayahs[0]!]};
  const arabic=formatQuran(single,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'side-by-side-table',quranTableNumbering:'arabic'});
  assert.match(arabic,/> \| :--- \| ---: \| ---: \|\n> \| EN1 \| AR1 \| ٢٥٥ \|/);
  const english=formatQuran(single,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'side-by-side-table',quranTableNumbering:'english'});
  assert.match(english,/> \| :--- \| :--- \| ---: \|\n> \| 255 \| EN1 \| AR1 \|/);
});

test('Quran ranged output supports alternating Arabic and English',()=>{
  const out=formatQuran(q,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'line-by-line',quranLineByLineAlternate:true});
  assert.match(out,/> \{AR1\}\n>\n> \{EN1\}\n>\n>\n> \{AR2\}\n>\n> \{EN2\}/);
});

test('Quran ranged output supports alternating Arabic and English with numbering',()=>{
  const out=formatQuran(q,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'line-by-line',quranLineByLineAlternate:true,quranLineByLineNumbering:true});
  assert.match(out,/> ٢٥٥: \{AR1\}\n>\n> 255: \{EN1\}\n>\n>\n> ٢٥٦: \{AR2\}\n>\n> 256: \{EN2\}/);
});

test('Quran ranged output supports numbered line-by-line blocks',()=>{
  const out=formatQuran(q,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'line-by-line',quranLineByLineNumbering:true});
  assert.match(out,/> ٢٥٥: \{AR1\}\n> ٢٥٦: \{AR2\}\n> ٢٥٧: \{AR3\}\n>\n> 255: \{EN1\}\n> 256: \{EN2\}\n> 257: \{EN3\}/);
});
test('Quran ranged output supports line-by-line Arabic then English blocks',()=>{
  const out=formatQuran(q,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'line-by-line'});
  assert.match(out,/> \{AR1\}\n> \{AR2\}\n> \{AR3\}\n>\n> \{EN1\}\n> \{EN2\}\n> \{EN3\}/);
});

test('Quran table-aligned modes render one row per ayah',()=>{
  const plain=formatQuran(q,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'side-by-side-table',quranTableNumbering:'off'});
  assert.match(plain,/> \[!Quote\]/);
  assert.match(plain,/>\n> \| Translation \| Arabic \|\n> \| :--- \| ---: \|\n> \| EN1 \| AR1 \|\n> \| EN2 \| AR2 \|\n> \| EN3 \| AR3 \|/);

  const numbered=formatQuran(q,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'side-by-side-table',quranTableNumbering:'arabic'});
  assert.match(numbered,/> \| Translation \| Arabic \| # \|\n> \| :--- \| ---: \| ---: \|\n> \| EN1 \| AR1 \| ٢٥٥ \|\n> \| EN2 \| AR2 \| ٢٥٦ \|\n> \| EN3 \| AR3 \| ٢٥٧ \|/);

  const alt=formatQuran(q,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'side-by-side-table',quranTableNumbering:'english'});
  assert.match(alt,/> \| # \| Translation \| Arabic \|\n> \| :--- \| :--- \| ---: \|\n> \| 255 \| EN1 \| AR1 \|\n> \| 256 \| EN2 \| AR2 \|\n> \| 257 \| EN3 \| AR3 \|/);
});

test('Quran side-by-side modes drop unselected columns',()=>{
  const noTranslation=formatQuran(q,DEFAULT_FORMATTING,{arabic:true,english:false,grading:false,quranRangeBase:'side-by-side-table',quranTableNumbering:'off'});
  assert.match(noTranslation,/> \| Arabic \|\n> \| ---: \|\n> \| AR1 \|/);
  assert.doesNotMatch(noTranslation,/\| Translation/);

  const noArabic=formatQuran(q,DEFAULT_FORMATTING,{arabic:false,english:true,grading:false,quranRangeBase:'side-by-side-table',quranTableNumbering:'off'});
  assert.match(noArabic,/> \| Translation \|\n> \| :--- \|\n> \| EN1 \|/);
  assert.doesNotMatch(noArabic,/\| Arabic/);

  const numberedNoTranslation=formatQuran(q,DEFAULT_FORMATTING,{arabic:true,english:false,grading:false,quranRangeBase:'side-by-side-table',quranTableNumbering:'arabic'});
  assert.match(numberedNoTranslation,/> \| Arabic \| # \|\n> \| ---: \| ---: \|\n> \| AR1 \| ٢٥٥ \|/);
  assert.doesNotMatch(numberedNoTranslation,/\| Translation/);

  const numberedNoArabic=formatQuran(q,DEFAULT_FORMATTING,{arabic:false,english:true,grading:false,quranRangeBase:'side-by-side-table',quranTableNumbering:'arabic'});
  assert.match(numberedNoArabic,/> \| Translation \| # \|\n> \| :--- \| ---: \|\n> \| EN1 \| ٢٥٥ \|/);
  assert.doesNotMatch(numberedNoArabic,/\| Arabic/);

  const altNoTranslation=formatQuran(q,DEFAULT_FORMATTING,{arabic:true,english:false,grading:false,quranRangeBase:'side-by-side-table',quranTableNumbering:'english'});
  assert.match(altNoTranslation,/> \| # \| Arabic \|\n> \| :--- \| ---: \|\n> \| 255 \| AR1 \|/);
  assert.doesNotMatch(altNoTranslation,/\| Translation/);

  const altNoArabic=formatQuran(q,DEFAULT_FORMATTING,{arabic:false,english:true,grading:false,quranRangeBase:'side-by-side-table',quranTableNumbering:'english'});
  assert.match(altNoArabic,/> \| # \| Translation \|\n> \| :--- \| :--- \|\n> \| 255 \| EN1 \|/);
  assert.doesNotMatch(altNoArabic,/\| Arabic/);
});

test('Quran table-aligned modes leave cells unwrapped',()=>{
  const cfg={...DEFAULT_FORMATTING,quranAyahOpen:'«',quranAyahClose:'»'};
  const out=formatQuran(q,cfg,{arabic:true,english:true,grading:false,quranRangeBase:'side-by-side-table',quranTableNumbering:'off'});
  assert.match(out,/> \| EN1 \| AR1 \|/);
  assert.doesNotMatch(out,/«EN1»/);
});

test('Quran table-aligned modes support a single ayah',()=>{
  const single:QuranResult={...q,reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},ayahs:[q.ayahs[0]!]};
  const plain=formatQuran(single,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'side-by-side-table',quranTableNumbering:'off'});
  assert.match(plain,/> \| :--- \| ---: \|\n> \| EN1 \| AR1 \|/);
  assert.match(plain,/2:255/);
  assert.doesNotMatch(plain,/2:255-257/);
});

test('Quran table cells escape pipes and replace line breaks',()=>{
  const result:QuranResult={...q,reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},ayahs:[{
    reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},
    arabic:'AR|X',
    translation:{id:'hilali-khan',language:'en',name:'Hilali-Khan',text:'Line one | pipe\nline two',providerId:'quran-unlocked'},
  }]};
  const out=formatQuran(result,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'side-by-side-table',quranTableNumbering:'off'});
  assert.ok(out.includes('| Line one \\| pipe<br>line two | AR\\|X |'));
});

test('Quran table cells do not double-escape an already escaped pipe',()=>{
  const result:QuranResult={...q,reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},ayahs:[{
    reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},
    arabic:'AR\\|X',
    translation:{id:'hilali-khan',language:'en',name:'Hilali-Khan',text:'a \\| b',providerId:'quran-unlocked'},
  }]};
  const out=formatQuran(result,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'side-by-side-table',quranTableNumbering:'off'});
  assert.ok(out.includes('| a \\| b | AR\\|X |'),out);
});

test('Quran table rows handle translation-only and Arabic-only ayahs',()=>{
  const result:QuranResult={...q,reference:{kind:'quran',surah:2,startAyah:255,endAyah:256},ayahs:[
    {reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},translation:{id:'hilali-khan',language:'en',name:'Hilali-Khan',text:'Only translation',providerId:'quran-unlocked'}},
    {reference:{kind:'quran',surah:2,startAyah:256,endAyah:256},arabic:'Only Arabic'},
  ]};
  const out=formatQuran(result,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'side-by-side-table',quranTableNumbering:'off'});
  assert.ok(out.includes('| Only translation |  |'));
  assert.ok(out.includes('|  | Only Arabic |'));
});

test('Quran table-aligned modes respect callout settings and keep footnotes',()=>{
  const none=formatQuran(q,{...DEFAULT_FORMATTING,callout:'none'},{arabic:true,english:true,grading:false,quranRangeBase:'side-by-side-table',quranTableNumbering:'off'});
  assert.doesNotMatch(none,/^>/m);
  assert.ok(none.includes('\n\n| Translation | Arabic |'));

  const tip=formatQuran(q,{...DEFAULT_FORMATTING,callout:'tip'},{arabic:true,english:true,grading:false,quranRangeBase:'side-by-side-table',quranTableNumbering:'off'});
  assert.match(tip,/^> \[!Tip\]/);
  assert.match(tip,/> \| EN1 \| AR1 \|/);

  const withNotes:QuranResult={...q,reference:{...q.reference,startAyah:255,endAyah:255},ayahs:[{
    reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},
    arabic:'AR',
    translation:{id:'hilali-khan',language:'en',name:'Hilali-Khan',text:'Text[1]',providerId:'quran-unlocked'},
    footnotes:[{number:1,text:'Note.'}],
  }]};
  const notes=formatQuran(withNotes,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'side-by-side-table',quranTableNumbering:'off',quranFootnotes:true});
  assert.match(notes,/> \| Text\[1\] \| AR \|\n>\n>> \[!Note\] Footnotes/);
});

test('Hadith isnad can be separated independently for Arabic and English',()=>{
  const r:HadithResult={kind:'hadith',reference:{kind:'hadith',collectionId:'tirmidhi',hadithNumber:123},collectionName:"Jami' at-Tirmidhi",arabicIsnad:'AR ISNAD',arabic:'AR MATN',englishIsnad:'EN ISNAD',english:'EN MATN',grades:[],source:{providerId:'hadith-unlocked',providerName:'Hadith Unlocked',sourceUrl:'https://example/tirmidhi:123',retrievedAt:'now'}};
  const separate=formatHadith(r,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,hadithSeparateIsnad:true});
  assert.match(separate,/AR ISNAD\n> AR MATN\n>\n> EN ISNAD\n> EN MATN/);
  const combined=formatHadith(r,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,hadithSeparateIsnad:false});
  assert.match(combined,/AR ISNAD AR MATN\n>\n> EN ISNAD EN MATN/);
});

test('Hadith formatting includes English isnad and English grading label',()=>{
  const r:HadithResult={kind:'hadith',reference:{kind:'hadith',collectionId:'tirmidhi',hadithNumber:123},collectionName:"Jami' at-Tirmidhi",englishIsnad:'Narrated Aishah',english:'Sometimes the Prophet would perform Ghusl.',grades:[{id:'g',text:'Weak',author:'ʿAli Zaʾī'}],source:{providerId:'hadith-unlocked',providerName:'Hadith Unlocked',sourceUrl:'https://hadithunlocked.com/tirmidhi:123',retrievedAt:'now'}};
  const out=formatHadith(r,DEFAULT_FORMATTING,{arabic:false,english:true,grading:true});
  assert.match(out,/Narrated Aishah/);
  assert.match(out,/Sometimes the Prophet/);
  assert.match(out,/>\n> Grading: Weak \(ʿAli Zaʾī\)/);
});

test('Hadith formatter keeps an English narrator label and matn on quoted lines',()=>{
  const r:HadithResult={...h,englishIsnad:'Narrated Abu Musa:',english:'A man came to the Prophet.'};
  const out=formatHadith(r,DEFAULT_FORMATTING,{arabic:false,english:true,grading:false});
  assert.match(out,/> Narrated Abu Musa:\n> A man came to the Prophet\./);
  assert.doesNotMatch(out,/Narrated Abu Musa:A man came/u);
});

test('Hadith formatter uses traditional grade terminology by default and can disable it',()=>{
  const result:HadithResult={kind:'hadith',reference:{kind:'hadith',collectionId:'tirmidhi',hadithNumber:1},collectionName:'Tirmidhi',english:'EN',grades:[{id:'sound',text:'Sound'},{id:'good',text:'Good'}],source:{providerId:'hadith-api',providerName:'hadith-api',sourceUrl:'https://example',retrievedAt:'now'}};
  const traditional=formatHadith(result,DEFAULT_FORMATTING,{arabic:false,english:false,grading:true});
  const standard=formatHadith(result,{...DEFAULT_FORMATTING,traditionalHadithTerms:false},{arabic:false,english:false,grading:true});
  assert.match(traditional,/Sahih/);
  assert.match(traditional,/Hasan/);
  assert.match(standard,/Sound/);
  assert.match(standard,/Good/);
});


test('Hadith formatter decodes HTML entities in collection names',()=>{
  const out=formatHadith({...h,collectionName:'Ibn Rajab&#39;s Fifty'},DEFAULT_FORMATTING,{arabic:true,english:false,grading:false});
  assert.match(out,/Ibn Rajab's Fifty 1/);
  assert.doesNotMatch(out,/&#39;/);
});

test('Hadith formatting omits the grading line when a provider has no grades',()=>{
  const empty={...h,grades:[]};
  const bukhari=formatHadith(empty,DEFAULT_FORMATTING,{arabic:false,english:true,grading:true});
  assert.doesNotMatch(bukhari,/Grading/);
  const defaultSahih={...empty,grades:[{id:'default-sahih',text:'Sahih'}]};
  const rendered=formatHadith(defaultSahih,DEFAULT_FORMATTING,{arabic:false,english:true,grading:true});
  assert.match(rendered,/Grading: Sahih/);
});

test('Hadith grading renders compact single or nested multiple grades',()=>{
  const base:HadithResult={kind:'hadith',reference:{kind:'hadith',collectionId:'tirmidhi',hadithNumber:123},collectionName:"Jami' at-Tirmidhi",english:'EN',grades:[],source:{providerId:'hadith-api',providerName:'hadith-api',sourceUrl:'https://example',retrievedAt:'now'}};
  const single=formatHadith({...base,grades:[{id:'1',text:'Sahih',author:'Albani'}]},DEFAULT_FORMATTING,{arabic:false,english:true,grading:true});
  assert.match(single,/> Grading: Sahih \(Albani\)/);
  const multiple=formatHadith({...base,grades:[{id:'1',text:'Sahih',author:'Albani'},{id:'2',text:'Sahih',author:'2nd person'}]},DEFAULT_FORMATTING,{arabic:false,english:true,grading:true});
  assert.match(multiple,/> - Grading:\n>   - Sahih \(Albani\)\n>   - Sahih \(2nd person\)/);
});


test('Quran formatting optionally appends footnotes and keeps translation markers',()=>{
  const r:QuranResult={...q,reference:{...q.reference,startAyah:255,endAyah:255},ayahs:[{reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},arabic:'AR',translation:{id:'hilali-khan',language:'en',name:'Hilali-Khan',text:'The Rabb[1] of the worlds.[2]',providerId:'quran-unlocked'},footnotes:[{number:1,text:'Rabb means Lord.'},{number:2,text:'A supporting narration.'}]}]};
  const withNotes=formatQuran(r,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'line-by-line',quranFootnotes:true});
  assert.match(withNotes,/> \{The Rabb\[1\] of the worlds\.\[2\]\}/);
  assert.match(withNotes,/\n>\n>> \[!Note\] Footnotes\n>> - \[1\]: Rabb means Lord\.\n>> - \[2\]: A supporting narration\./);
  const withoutNotes=formatQuran(r,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'line-by-line',quranFootnotes:false});
  assert.match(withoutNotes,/> \{The Rabb of the worlds\.\}/);
  assert.doesNotMatch(withoutNotes,/Footnotes:/);
});



test('Quran ranged footnotes stay outside translation in both modes',()=>{
  const r:QuranResult={...q,ayahs:[
    {reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},arabic:'AR255',translation:{id:'hilali-khan',language:'en',name:'Hilali-Khan',text:'The Rabb[1] of heaven.[2]',providerId:'quran-unlocked'},footnotes:[{number:1,text:'Rabb note.'},{number:2,text:'Second note.'}]},
    {reference:{kind:'quran',surah:2,startAyah:256,endAyah:256},arabic:'AR256',translation:{id:'hilali-khan',language:'en',name:'Hilali-Khan',text:'No compulsion.[1]',providerId:'quran-unlocked'},footnotes:[{number:1,text:'Another note.'}]},
  ]};
  const merged=formatQuran(r,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'merge-ayahs',quranMergeNumbering:'both',quranFootnotes:true});
  assert.match(merged,/> \{⟪255⟫ The Rabb\[1\] of heaven\.\[2\] ⟪256⟫ No compulsion\.\[3\]\}/);
  assert.match(merged,/>> \[!Note\] Footnotes/);
  assert.match(merged,/>> - \[1\]: Rabb note\.\n>> - \[2\]: Second note\.\n>> - \[3\]: Another note\./);
  assert.doesNotMatch(merged,/First note.*No compulsion/s);
  assert.match(merged,/>> \[!Note\] Footnotes/);

  const lines=formatQuran(r,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'line-by-line',quranFootnotes:true});
  assert.match(lines,/> \{The Rabb\[1\] of heaven\.\[2\]\}\n> \{No compulsion\.\[3\]\}/);
  const lineTranslation = lines.split('\n>> [!Note] Footnotes')[0];
  assert.ok(lineTranslation);
  assert.doesNotMatch(lineTranslation,/Rabb note/);
});


test('Merged Quran ranges keep each ayah number attached to its own translation',()=>{
  const r:QuranResult={...q,reference:{...q.reference,startAyah:255,endAyah:256},ayahs:[
    {reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},arabic:'AR255',translation:{id:'hilali-khan',language:'en',name:'Hilali-Khan',text:'EN255',providerId:'quran-unlocked'}},
    {reference:{kind:'quran',surah:2,startAyah:256,endAyah:256},arabic:'AR256',translation:{id:'hilali-khan',language:'en',name:'Hilali-Khan',text:'EN256',providerId:'quran-unlocked'}},
  ]};
  const out=formatQuran(r,DEFAULT_FORMATTING,{arabic:false,english:true,grading:false,quranRangeBase:'merge-ayahs',quranMergeNumbering:'both',quranFootnotes:false});
  assert.match(out,/> \{⟪255⟫ EN255 ⟪256⟫ EN256\}/);
});




test('Quran display name adds Surah and normalizes Al capitalization',()=>{
  const out=formatQuran({...q,surahName:'al-Baqarah'},DEFAULT_FORMATTING,{arabic:true,english:false,grading:false});
  assert.match(out,/\[Surah Al-Baqarah, 2:255-257\]/);
});

test('formatting supports disabled and custom callouts',()=>{
  const none=formatQuran(q,{...DEFAULT_FORMATTING,callout:'none'},{arabic:true,english:false,grading:false});
  assert.doesNotMatch(none,/\[!Quote\]/);
  const custom=formatQuran(q,{...DEFAULT_FORMATTING,callout:'custom',customCalloutType:'Study'},{arabic:true,english:false,grading:false});
  assert.match(custom,/\[!Study\]/);
});

test('Quran standard English display-name regression',()=>{
  const out=formatQuran({...q,surahName:'Al-Fatihah'},DEFAULT_FORMATTING,{arabic:false,english:true,grading:false});
  assert.match(out,/\[Surah Al-Fatihah, 2:255-257\]/);
});

test('Hadith paragraph breaks stay inside one quote callout',()=>{
  const result:HadithResult={...h,english:'Heraclius at Ilyāʾ (Jerusalem).\n\nHeraclius called them…',grades:[]};
  const out=formatHadith(result,DEFAULT_FORMATTING,{arabic:false,english:true,grading:false});
  const lines=out.split('\n');
  assert.equal(lines.every(line=>line.startsWith('>')),true);
  assert.equal(lines.includes(''),false);
  assert.match(out,/Heraclius at Ilyāʾ \(Jerusalem\)\.\n>\n> Heraclius called them…/);
});

test('Hadith range formatting renders each referenced hadith',()=>{
  const results=[1,2].map(number=>({kind:'hadith' as const,reference:{kind:'hadith' as const,collectionId:'bukhari',hadithNumber:number},collectionName:'Sahih Al-Bukhari',arabic:`AR${number}`,english:`EN${number}`,grades:[],source:{providerId:'hadith-api',providerName:'hadith-api',sourceUrl:`https://example/${number}`,retrievedAt:'now'}}));
  const output=formatHadithRange(results,DEFAULT_FORMATTING,{arabic:false,english:true,grading:false});
  assert.match(output,/Sahih Al-Bukhari 1/);
  assert.match(output,/Sahih Al-Bukhari 2/);
  assert.match(output,/EN1/);
  assert.match(output,/EN2/);
});

test('empty custom outer callout renders footnotes and tafsir without nested quote fragments',()=>{
  const result:QuranResult={...q,
    reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},
    ayahs:[{
      reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},
      arabic:'AR',
      translation:{id:'hilali-khan',language:'en',name:'Hilali-Khan',text:'Text[1]',providerId:'quran-unlocked'},
      footnotes:[{number:1,text:'Note.'}],
    }],
    tafsir:{kind:'tafsir',reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},name:'Tafsir Ibn Kathir',language:'en',ayahs:[
      {reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},text:'Explanation.'},
    ],source:{providerId:'tafsir-spa5k',providerName:'Tafsir API',sourceUrl:'https://example/tafsir',retrievedAt:'now'}},
  };
  const options={arabic:true,english:true,grading:false,quranRangeBase:'line-by-line' as const,quranFootnotes:true,tafsir:true};
  const out=formatQuran(result,{...DEFAULT_FORMATTING,callout:'custom',customCalloutType:''},options);
  assert.doesNotMatch(out,/^>/m);
  assert.equal(out.includes('>>'),false,out);
  assert.match(out,/\nFootnotes:\n- \[1\]: Note\./);
  assert.match(out,/\nTafsir Ibn Kathir, 2:255\nExplanation\./);
  const whitespace=formatQuran(result,{...DEFAULT_FORMATTING,callout:'custom',customCalloutType:'   '},options);
  assert.equal(whitespace,out);
});

test('alternate line-by-line separators appear only between rendered ayah chunks',()=>{
  const sparse:QuranResult={...q,reference:{kind:'quran',surah:2,startAyah:255,endAyah:258},ayahs:[
    {reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},arabic:'AR255'},
    {reference:{kind:'quran',surah:2,startAyah:256,endAyah:256},translation:{id:'t',language:'en',name:'T',text:'EN256',providerId:'p'}},
    {reference:{kind:'quran',surah:2,startAyah:257,endAyah:257}},
    {reference:{kind:'quran',surah:2,startAyah:258,endAyah:258}},
  ]};
  const both=formatQuran(sparse,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'line-by-line',quranLineByLineAlternate:true});
  assert.deepEqual(both.split('\n').slice(1),['> {AR255}','>','>','> {EN256}']);

  const gaps:QuranResult={...q,reference:{kind:'quran',surah:2,startAyah:255,endAyah:258},ayahs:[
    {reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},arabic:'AR255'},
    {reference:{kind:'quran',surah:2,startAyah:256,endAyah:256},translation:{id:'t',language:'en',name:'T',text:'EN256',providerId:'p'}},
    {reference:{kind:'quran',surah:2,startAyah:257,endAyah:257},arabic:'AR257'},
    {reference:{kind:'quran',surah:2,startAyah:258,endAyah:258},arabic:'AR258'},
  ]};
  const englishOnly=formatQuran(gaps,DEFAULT_FORMATTING,{arabic:false,english:true,grading:false,quranRangeBase:'line-by-line',quranLineByLineAlternate:true});
  assert.deepEqual(englishOnly.split('\n').slice(1),['> {EN256}']);

  const middleGap:QuranResult={...q,reference:{kind:'quran',surah:2,startAyah:255,endAyah:257},ayahs:[
    {reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},translation:{id:'t',language:'en',name:'T',text:'EN255',providerId:'p'}},
    {reference:{kind:'quran',surah:2,startAyah:256,endAyah:256},arabic:'AR256'},
    {reference:{kind:'quran',surah:2,startAyah:257,endAyah:257},translation:{id:'t',language:'en',name:'T',text:'EN257',providerId:'p'}},
  ]};
  const noDuplicates=formatQuran(middleGap,DEFAULT_FORMATTING,{arabic:false,english:true,grading:false,quranRangeBase:'line-by-line',quranLineByLineAlternate:true});
  assert.deepEqual(noDuplicates.split('\n').slice(1),['> {EN255}','>','>','> {EN257}']);
});

test('Quran multiline footnote and tafsir title text stay inside callouts',()=>{
  const result:QuranResult={...q,
    reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},
    ayahs:[{
      reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},
      arabic:'AR',
      translation:{id:'t',language:'en',name:'T',text:'Text[1]',providerId:'p'},
      footnotes:[{number:1,text:'First line\nSecond line\n\nFourth'}],
    }],
    tafsir:{kind:'tafsir',reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},name:'Tafsir Ibn\nKathir',language:'en',ayahs:[
      {reference:{kind:'quran',surah:2,startAyah:255,endAyah:255},text:'Line A\nLine B'},
    ],source:{providerId:'tafsir-spa5k',providerName:'Tafsir API',sourceUrl:'https://example/tafsir',retrievedAt:'now'}},
  };
  const out=formatQuran(result,DEFAULT_FORMATTING,{arabic:true,english:true,grading:false,quranRangeBase:'line-by-line',quranFootnotes:true,tafsir:true});
  for(const line of out.split('\n')) assert.ok(line.startsWith('>'),`Unquoted line ${JSON.stringify(line)} in ${JSON.stringify(out)}`);
  assert.match(out,/>> - \[1\]: First line\n>> Second line\n>>\n>> Fourth/);
  assert.match(out,/\[!Abstract\] Tafsir Ibn Kathir, 2:255\n>> Line A\n>>\n>> Line B/);
});

test('Hadith multiline grades stay inside callouts',()=>{
  const graded:HadithResult={...h,grades:[
    {id:'1',text:'Sahih\nline two',author:'Al\nBani'},
    {id:'2',text:'Hasan',author:'X'},
  ]};
  const out=formatHadith(graded,DEFAULT_FORMATTING,{arabic:false,english:true,grading:true});
  for(const line of out.split('\n')) assert.ok(line.startsWith('>'),`Unquoted line ${JSON.stringify(line)} in ${JSON.stringify(out)}`);
  assert.match(out,/>   - Sahih\n> line two \(Al\n> Bani\)\n>   - Hasan \(X\)/);
});

test('Quran tafsir merges only contiguous repeated text and sorts ayahs',()=>{
  const makeResult=(items:Array<{start:number;text:string}>):QuranResult=>({...q,tafsir:{
    kind:'tafsir',reference:{kind:'quran',surah:2,startAyah:255,endAyah:257},name:'Tafsir Ibn Kathir',language:'en',
    ayahs:items.map(item=>({reference:{kind:'quran',surah:2,startAyah:item.start,endAyah:item.start},text:item.text})),
    source:{providerId:'tafsir-spa5k',providerName:'Tafsir API',sourceUrl:'https://example/tafsir',retrievedAt:'now'},
  }});
  const sparse=makeResult([{start:255,text:'Shared.'},{start:257,text:'Shared.'}]);
  const sparseOut=formatQuran(sparse,DEFAULT_FORMATTING,{arabic:false,english:true,grading:false,quranRangeBase:'line-by-line',tafsir:true});
  assert.match(sparseOut,/\[!Abstract\] Tafsir Ibn Kathir, 2:255\n>> Shared\./);
  assert.match(sparseOut,/\[!Abstract\] Tafsir Ibn Kathir, 2:257\n>> Shared\./);
  assert.doesNotMatch(sparseOut,/Tafsir Ibn Kathir, 2:255-257/);
  assert.equal(sparseOut.match(/Shared\./g)?.length,2);

  const outOfOrder=makeResult([{start:257,text:'Shared.'},{start:255,text:'Shared.'},{start:256,text:'Different.'}]);
  const orderedOut=formatQuran(outOfOrder,DEFAULT_FORMATTING,{arabic:false,english:true,grading:false,quranRangeBase:'line-by-line',tafsir:true});
  assert.match(orderedOut,/\[!Abstract\] Tafsir Ibn Kathir, 2:255\n>> Shared\./);
  assert.match(orderedOut,/\[!Abstract\] Tafsir Ibn Kathir, 2:256\n>> Different\./);
  assert.match(orderedOut,/\[!Abstract\] Tafsir Ibn Kathir, 2:257\n>> Shared\./);
  assert.ok(orderedOut.indexOf('2:255')<orderedOut.indexOf('2:256'));
  assert.ok(orderedOut.indexOf('2:256')<orderedOut.indexOf('2:257'));

  const contiguous=makeResult([{start:257,text:'Shared.'},{start:255,text:'Shared.'},{start:256,text:'Shared.'}]);
  const merged=formatQuran(contiguous,DEFAULT_FORMATTING,{arabic:false,english:true,grading:false,quranRangeBase:'line-by-line',tafsir:true});
  assert.match(merged,/\[!Abstract\] Tafsir Ibn Kathir, 2:255-257\n>> Shared\./);
  assert.equal(merged.match(/Shared\./g)?.length,1);
});

test('Quran and Hadith link destinations encode unsafe URL characters',()=>{
  const url='https://example.com/a (b) c';
  const encoded='https://example.com/a%20%28b%29%20c';
  const qout=formatQuran({...q,source:{...q.source,sourceUrl:url}},DEFAULT_FORMATTING,{arabic:false,english:true,grading:false});
  assert.ok(qout.includes(`](${encoded})`),qout);
  const hout=formatHadith({...h,source:{...h.source,sourceUrl:url}},DEFAULT_FORMATTING,{arabic:false,english:true,grading:false});
  assert.ok(hout.includes(`](${encoded})`),hout);
});
