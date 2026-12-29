import assert from 'node:assert/strict';
import test from 'node:test';
import { rankHadithCollections } from '../../core/collection-search.js';
import { HADITH_API_COLLECTIONS } from '../../providers/hadith-api/collections.js';
import { HADITH_UNLOCKED_COLLECTIONS } from '../../providers/hadith-unlocked/collections.js';

test('Jami ranks Tirmidhi first and does not match Muslim through loose cross-field matches', () => {
  const results = rankHadithCollections(HADITH_UNLOCKED_COLLECTIONS, 'Jami').map(item => item.id);
  assert.equal(results[0], 'tirmidhi');
  assert.equal(results[1], 'ibnrajab50');
  assert.equal(results.includes('muslim'), false);
  assert.equal(results.includes('ibnmajah'), false);
  assert.equal(results.includes('tabarani'), false);
  assert.equal(results.includes('mujtaba'), false);
});

test('collection search prioritizes book names, then aliases and authors, with full continuous matches first', () => {
  assert.equal(rankHadithCollections(HADITH_UNLOCKED_COLLECTIONS, 'Muslim')[0]?.id, 'muslim');
  assert.equal(rankHadithCollections(HADITH_API_COLLECTIONS, "Jami' At-Tirmidhi")[0]?.id, 'tirmidhi');
  assert.equal(rankHadithCollections(HADITH_UNLOCKED_COLLECTIONS, 'Abu Dawud')[0]?.id, 'abudawud');
  assert.equal(rankHadithCollections(HADITH_UNLOCKED_COLLECTIONS, 'Ibn Rajab')[0]?.id, 'ibnrajab50');
  assert.equal(rankHadithCollections(HADITH_UNLOCKED_COLLECTIONS, 'Sahih Al-Bukhari')[0]?.id, 'bukhari');
});

test('collection search still matches Arabic aliases and ranks by collection order for ties', () => {
  const arabic = rankHadithCollections(HADITH_UNLOCKED_COLLECTIONS, 'صحيح مسلم');
  assert.equal(arabic[0]?.id, 'muslim');
  const arabicRiyad = rankHadithCollections(HADITH_UNLOCKED_COLLECTIONS, 'رياض');
  assert.equal(arabicRiyad[0]?.id, 'riyad');
  const emptyQuery = rankHadithCollections(HADITH_UNLOCKED_COLLECTIONS, '').map(item => item.id);
  assert.equal(emptyQuery[0], 'bukhari');
  assert.equal(emptyQuery[1], 'muslim');
});
