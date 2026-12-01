import assert from 'node:assert/strict';
import test from 'node:test';
import { QURAN_SURAH_AYAH_COUNTS } from '../../core/quran.js';
import { AYAH_COUNTS, validateQuranReference } from '../../parsing/validation.js';
import { shouldFetchWholeQuranSurah } from '../../core/fetch.js';

test('the Quran ayah-count table has exactly 114 strictly positive integers',()=>{
  assert.equal(QURAN_SURAH_AYAH_COUNTS.length,114);
  assert.ok(QURAN_SURAH_AYAH_COUNTS.every(count=>Number.isInteger(count)&&count>0));
  assert.equal(AYAH_COUNTS,QURAN_SURAH_AYAH_COUNTS);
});

test('the Quran ayah-count table matches the canonical 6236-ayah total',()=>{
  assert.equal(QURAN_SURAH_AYAH_COUNTS.reduce((sum,count)=>sum+count,0),6236);
});

test('surah 82 through 114 use their standard ayah counts',()=>{
  const expected=[
    19,36,25,22,17,19,26,30,20,15,21,11,8,8,19,5,8,8,11,11,8,3,9,5,4,7,3,6,3,5,4,5,6,
  ];
  assert.deepEqual(QURAN_SURAH_AYAH_COUNTS.slice(81),expected);
});

test('representative surahs use standard ayah counts',()=>{
  const expected:Record<number,number>={1:7,2:286,3:200,18:110,36:83,55:78,67:30,78:40,82:19,83:36,93:11,96:19,103:3,108:3,112:4,114:6};
  for(const [surah,count] of Object.entries(expected)){
    assert.equal(QURAN_SURAH_AYAH_COUNTS[Number(surah)-1],count,`Surah ${surah}`);
  }
});

test('validation rejects ayahs beyond the last surah counts that were previously wrong',()=>{
  assert.equal(validateQuranReference({kind:'quran',surah:82,startAyah:19,endAyah:19}),null);
  assert.equal(validateQuranReference({kind:'quran',surah:82,startAyah:20,endAyah:20}),'Invalid Ayah.');
  assert.equal(validateQuranReference({kind:'quran',surah:93,startAyah:11,endAyah:11}),null);
  assert.equal(validateQuranReference({kind:'quran',surah:93,startAyah:12,endAyah:12}),'Invalid Ayah.');
  assert.equal(validateQuranReference({kind:'quran',surah:96,startAyah:19,endAyah:19}),null);
  assert.equal(validateQuranReference({kind:'quran',surah:96,startAyah:20,endAyah:20}),'Invalid Ayah.');
  assert.equal(validateQuranReference({kind:'quran',surah:114,startAyah:1,endAyah:6}),null);
  assert.equal(validateQuranReference({kind:'quran',surah:114,startAyah:1,endAyah:7}),'Invalid Ayah.');
});

test('valid references in every surah are still accepted',()=>{
  for(let surah=1;surah<=114;surah++){
    const last=QURAN_SURAH_AYAH_COUNTS[surah-1]!;
    assert.equal(validateQuranReference({kind:'quran',surah,startAyah:1,endAyah:last}),null,`Surah ${surah}`);
    assert.equal(validateQuranReference({kind:'quran',surah,startAyah:last,endAyah:last}),null,`Surah ${surah} last ayah`);
  }
});

test('the whole-surah heuristic uses the corrected surah totals',()=>{
  // Surah 96 has 19 ayahs. Two missing ayahs are 10.5% coverage, so this should
  // not trigger a whole-surah download; six missing ayahs (31.6%) should.
  assert.equal(shouldFetchWholeQuranSurah({surah:96,startAyah:1,endAyah:19},2,1,1,2),false);
  assert.equal(shouldFetchWholeQuranSurah({surah:96,startAyah:1,endAyah:19},6,1,1,2),true);
});
