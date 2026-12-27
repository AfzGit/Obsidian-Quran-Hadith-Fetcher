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
    providerName: 'Sunnah.com (1st Dec 2026 snapshot)',
    kind: 'hadith',
  });
  assert.equal(offlineSearchMatches(text, 'bkhari'), true);
  assert.equal(offlineSearchMatches(text, 'sunnah bukhari'), true);
  assert.equal(offlineSearchMatches(text, 'bukhari sunnah'), true);
});

test('offline search matches Latin root queries against Arabic labels', () => {
  const text = offlineSearchText({
    label: 'الفرقان',
    providerId: 'quran-api',
    providerName: 'Quran API',
    kind: 'quran',
  });
  assert.equal(offlineSearchMatches(text, 'frq'), true);
  assert.equal(offlineSearchMatches(text, 'الفرقان'), true);
  assert.equal(offlineSearchMatches(text, 'frq quran'), true);
});

test('offline search matches Arabic root queries against Latin labels', () => {
  const text = offlineSearchText({
    label: 'Al-Furqan',
    providerId: 'quran-api',
    providerName: 'Quran API',
    kind: 'tafsir',
  });
  assert.equal(offlineSearchMatches(text, 'فرق'), true);
  assert.equal(offlineSearchMatches(text, 'فرق tafsir'), true);
  assert.equal(offlineSearchMatches(text, 'tafsir فرق'), true);
});

test('offline search ignores Arabic diacritics and tatweel on either side', () => {
  const plain = offlineSearchText({
    label: 'الفرقان',
    providerId: 'tafsir-api',
    providerName: 'Tafsir API',
    kind: 'tafsir',
  });
  assert.equal(offlineSearchMatches(plain, 'فُرْقَان'), true);
  assert.equal(offlineSearchMatches(plain, 'فرقـان'), true);
  const vocalized = offlineSearchText({
    label: 'الْفُرْقَانِ',
    providerId: 'tafsir-api',
    providerName: 'Tafsir API',
    kind: 'tafsir',
  });
  assert.equal(offlineSearchMatches(vocalized, 'فرقان'), true);
  assert.equal(offlineSearchMatches(vocalized, 'frq'), true);
});

test('offline search folds Arabic letter variants', () => {
  const quran = offlineSearchText({
    label: 'القرآن',
    providerId: 'quran-api',
    providerName: 'Quran API',
    kind: 'quran',
  });
  assert.equal(offlineSearchMatches(quran, 'القران'), true);
  const madrasa = offlineSearchText({
    label: 'المدرسة',
    providerId: 'tafsir-api',
    providerName: 'Tafsir API',
    kind: 'tafsir',
  });
  assert.equal(offlineSearchMatches(madrasa, 'مدرسه'), true);
  const huda = offlineSearchText({
    label: 'الهدى',
    providerId: 'tafsir-api',
    providerName: 'Tafsir API',
    kind: 'tafsir',
  });
  assert.equal(offlineSearchMatches(huda, 'هدي'), true);
});

test('offline search folds Latin diacritics', () => {
  const macron = offlineSearchText({
    label: 'Al-Furqān',
    providerId: 'tafsir-api',
    providerName: 'Tafsir API',
    kind: 'tafsir',
  });
  assert.equal(offlineSearchMatches(macron, 'furqan'), true);
  assert.equal(offlineSearchMatches(macron, 'فرق'), true);
  const plain = offlineSearchText({
    label: 'Al-Furqan',
    providerId: 'tafsir-api',
    providerName: 'Tafsir API',
    kind: 'tafsir',
  });
  assert.equal(offlineSearchMatches(plain, 'furqān'), true);
});

test('offline root-word search still rejects tokens with no match', () => {
  const bukhari = offlineSearchText({
    label: 'Sahih Al-Bukhari',
    providerId: 'sunnahcom',
    providerName: 'Sunnah.com (1st Dec 2026 snapshot)',
    kind: 'hadith',
  });
  assert.equal(offlineSearchMatches(bukhari, 'frq'), false);
  const arabicBukhari = offlineSearchText({
    label: 'صحيح البخاري',
    providerId: 'sunnahcom',
    providerName: 'Sunnah.com',
    kind: 'hadith',
  });
  assert.equal(offlineSearchMatches(arabicBukhari, 'فرق'), false);
  const furqan = offlineSearchText({
    label: 'Al-Furqan',
    providerId: 'quran-api',
    providerName: 'Quran API',
    kind: 'tafsir',
  });
  assert.equal(offlineSearchMatches(furqan, 'xyz'), false);
  assert.equal(offlineSearchMatches(furqan, 'فرق missing'), false);
});

test('surah picker search matches Arabic roots against surah names', () => {
  // Item text as built by QuranSurahModal.getItemText: zero-padded number + name.
  const furqan = '025 Al-Furqan';
  assert.equal(offlineSearchMatches(furqan, 'frq'), true);
  assert.equal(offlineSearchMatches(furqan, 'فرق'), true);
  assert.equal(offlineSearchMatches(furqan, 'furqan'), true);
  assert.equal(offlineSearchMatches(furqan, '25 frq'), true);
  assert.equal(offlineSearchMatches(furqan, 'frq 25'), true);
  assert.equal(offlineSearchMatches('002 Al-Baqarah', 'bqr'), true);
  assert.equal(offlineSearchMatches(furqan, 'xyz'), false);
  assert.equal(offlineSearchMatches('036 Ya-Sin', 'frq'), false);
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

test('offline search caches remain correct after heavy churn', () => {
  const hot = offlineSearchText({ label: 'Sahih Al-Bukhari', providerId: 'sunnahcom', kind: 'hadith' });
  assert.equal(offlineSearchMatches(hot, 'bukhari'), true);
  for (let index = 0; index < 700; index++) {
    const text = offlineSearchText({ label: `Catalog Volume ${index}`, providerId: `p${index}`, kind: 'hadith' });
    assert.equal(offlineSearchMatches(text, `volume ${index}`), true);
  }
  assert.equal(offlineSearchMatches(hot, 'bukhri'), true);
  assert.equal(offlineSearchMatches(hot, 'missing'), false);
});
