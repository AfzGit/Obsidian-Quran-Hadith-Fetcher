import assert from 'node:assert/strict';
import test from 'node:test';
import { formatHadithFailureCallout, formatHadithFetchPlaceholder, formatMissingHadithCallout, formatMissingHadithCallouts } from '../../core/hadith-errors.js';

test('a missing Hadith renders the exact preview callout with its resource URL', () => {
  const markdown = formatMissingHadithCallout({
    collectionName: 'Sahih Al-Bukhari',
    reference: { kind:'hadith', collectionId:'bukhari', hadithNumber:9999 },
    details: 'Hadith bukhari 9999 was not found. Check the selected collection, provider, and reference number.',
    resourceUrl: 'https://example.com/v1/bukhari/9999.json',
  });
  assert.equal(markdown,
    '> [!Error] ERROR: Sahih Al-Bukhari 9999 Not Found!\n'
    + '> Resource: https://example.com/v1/bukhari/9999.json\n'
    + '> Hadith bukhari 9999 was not found. Check the selected collection, provider, and reference number.');
});

test('multi-line details stay inside the callout', () => {
  const markdown = formatMissingHadithCallout({
    collectionName: 'Sahih Muslim',
    reference: { kind:'hadith', collectionId:'muslim', hadithNumber:'204a' },
    details: 'First line.\nSecond line.',
  });
  assert.equal(markdown,
    '> [!Error] ERROR: Sahih Muslim 204a Not Found!\n> First line.\n> Second line.');
});

test('one callout is emitted per missing reference', () => {
  const markdown = formatMissingHadithCallouts([
    { collectionName:'Sahih Al-Bukhari', reference:{kind:'hadith',collectionId:'bukhari',hadithNumber:1}, details:'one', resourceUrl:'https://example.com/bukhari/1.json' },
    { collectionName:'Sahih Al-Bukhari', reference:{kind:'hadith',collectionId:'bukhari',hadithNumber:2}, details:'two', resourceUrl:'https://example.com/bukhari/2.json' },
  ]);
  assert.equal(markdown,
    '> [!Error] ERROR: Sahih Al-Bukhari 1 Not Found!\n> Resource: https://example.com/bukhari/1.json\n> one\n\n'
    + '> [!Error] ERROR: Sahih Al-Bukhari 2 Not Found!\n> Resource: https://example.com/bukhari/2.json\n> two');
});

test('the fetch placeholder names the book, number, and linked resource URL', () => {
  assert.equal(
    formatHadithFetchPlaceholder({
      collectionName: 'Sahih Al-Bukhari',
      referenceLabel: '1000',
      url: 'https://example.com/v1/bukhari/1000.json',
    }),
    '> [!info] Fetching Sahih Al-Bukhari #1000…\n'
    + '> - 🔗 URL: [https://example.com/v1/bukhari/1000.json](https://example.com/v1/bukhari/1000.json)',
  );
});

test('the fetch placeholder does not duplicate a leading hash', () => {
  assert.equal(
    formatHadithFetchPlaceholder({
      collectionName: 'Sahih Al-Bukhari',
      referenceLabel: '#7',
      url: 'https://example.com/bukhari/7',
    }),
    '> [!info] Fetching Sahih Al-Bukhari #7…\n'
    + '> - 🔗 URL: [https://example.com/bukhari/7](https://example.com/bukhari/7)',
  );
});

test('a non-missing failure stays inside the preview as an error callout with its resource URL', () => {
  assert.equal(
    formatHadithFailureCallout({
      collectionName: 'Sahih Muslim',
      referenceLabel: '204a',
      details: 'The provider timed out.\nTry again later.',
      resourceUrl: 'https://example.com/v1/muslim/204a.json',
    }),
    '> [!Error] ERROR: Sahih Muslim 204a Fetch Failed!\n'
    + '> Resource: https://example.com/v1/muslim/204a.json\n'
    + '> The provider timed out.\n> Try again later.',
  );
});
