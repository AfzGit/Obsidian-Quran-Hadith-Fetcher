import assert from 'node:assert/strict';
import test from 'node:test';
import { hadithNavigationStep, hadithReferenceLabel, quranNavigationStep, quranReferenceLabel } from '../../core/reference-navigation.js';

test('Quran Previous/Next uses the displayed range step',()=>{
  assert.equal(quranNavigationStep({kind:'quran',surah:2,startAyah:2,endAyah:3}),1);
  assert.equal(quranReferenceLabel({kind:'quran',surah:2,startAyah:3,endAyah:4}),'2:3-4');
  assert.equal(quranNavigationStep({kind:'quran',surah:2,startAyah:2,endAyah:2}),1);
  assert.equal(quranReferenceLabel({kind:'quran',surah:2,startAyah:2,endAyah:2}),'2:2');
});

test('Hadith Previous/Next and Go to labels match the shown range',()=>{
  assert.equal(hadithNavigationStep([{kind:'hadith',collectionId:'bukhari',hadithNumber:1000,endHadithNumber:1010}]),10);
  assert.equal(hadithReferenceLabel([{kind:'hadith',collectionId:'bukhari',hadithNumber:1010,endHadithNumber:1020}]),'1010-1020');
  assert.equal(hadithReferenceLabel([
    {kind:'hadith',collectionId:'bukhari',hadithNumber:1},
    {kind:'hadith',collectionId:'bukhari',hadithNumber:3,endHadithNumber:5},
  ]),'1,3-5');
});
