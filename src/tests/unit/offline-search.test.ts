import assert from 'node:assert/strict';
import test from 'node:test';
import {
  offlineKindLabel,
  offlineProviderText,
  offlineSearchMatches,
  offlineSearchText,
} from '../../core/offline-search.js';

test('offline search is order-independent', () => {
  const text = offlineSearchText({
    label: 'Hilali-Khan translation',
    providerId: 'quran-api',
    providerName: 'Quran API',
    kind: 'quran',
  });
  assert.equal(offlineSearchMatches(text, 'hilali quran'), true);
  assert.equal(offlineSearchMatches(text, 'quran hilali'), true);
  assert.equal(offlineSearchMatches(text, 'hilali missing'), false);
});

test('offline search accepts fuzzy subsequences', () => {
  const text = offlineSearchText({
    label: 'Sahih Al-Bukhari',
    providerId: 'sunnahcom',
    providerName: 'Sunnah.com (December dataset)',
    kind: 'hadith',
  });
  assert.equal(offlineSearchMatches(text, 'bkhari'), true);
  assert.equal(offlineSearchMatches(text, 'sunnah bukhari'), true);
  assert.equal(offlineSearchMatches(text, 'bukhari sunnah'), true);
});

test('offline search text excludes descriptions and includes provider kind', () => {
  const text = offlineSearchText({
    label: 'The Forty Hadith of Imam Nawawi',
    providerId: 'hadith-api',
    providerName: 'hadith-api',
    kind: 'hadith',
  });
  assert.ok(text.includes('hadith-api'));
  assert.ok(text.includes('hadith'));
  assert.equal(text.includes('description'), false);
  assert.equal(offlineProviderText('hadith-api', 'hadith'), 'hadith-api (Hadith)');
  assert.equal(offlineProviderText('quran-api', 'quran'), 'quran-api (Quran)');
  assert.equal(offlineKindLabel('tafsir'), 'Tafsir');
});
