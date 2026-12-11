import assert from 'node:assert/strict';
import test from 'node:test';
import { formatScholarName } from '../../core/names';
import { formatHadithCollectionLabel, hadithCollectionOrder } from '../../core/catalog';
import { HADITH_UNLOCKED_COLLECTIONS } from '../../providers/hadith-unlocked/collections';


test('scholar names use Ibn and capitalized article prefixes',()=>{
  assert.equal(formatScholarName('Muhammad b. Ismail al-Bukhari'),'Muhammad Ibn Ismail Al-Bukhari');
  assert.equal(formatScholarName('Yahya b. Sharaf as-Nawawi'),'Yahya Ibn Sharaf As-Nawawi');
});

test('Hadith collection labels use a stable provider-independent order',()=>{
  assert.equal(formatHadithCollectionLabel({id:'bukhari',name:'Bukhari',providerId:'x'}),'01 Sahih Al-Bukhari');
  assert.equal(formatHadithCollectionLabel({id:'riyad',name:'Riyad',providerId:'x'}),'13 Riyad As-Salihin');
  assert.equal(hadithCollectionOrder('nasai'),3);
  assert.equal(hadithCollectionOrder('future-book'),99);
});

test('every Hadith Unlocked collection has a unique, assigned display number',()=>{
  const numbers=HADITH_UNLOCKED_COLLECTIONS.map(collection=>hadithCollectionOrder(collection.id));
  assert.equal(numbers.includes(99),false,HADITH_UNLOCKED_COLLECTIONS.filter(collection=>hadithCollectionOrder(collection.id)===99).map(collection=>collection.id).join(', '));
  assert.equal(new Set(numbers).size,numbers.length);
  // Shared works keep the number used by the other providers.
  assert.equal(hadithCollectionOrder('mishkat'),14);
  assert.equal(hadithCollectionOrder('nawawi40'),10);
  assert.equal(hadithCollectionOrder('yawm-laylah'),38);
  assert.equal(hadithCollectionOrder('shuab'),41);
});
