import assert from 'node:assert/strict';
import test from 'node:test';
import { formatHadithFailureCallout, formatHadithFetchPlaceholder, formatMissingHadithCallout, formatMissingHadithCallouts } from '../../core/hadith-errors.js';

test('a missing Hadith renders the exact preview callout', () => {
  const markdown = formatMissingHadithCallout({
    collectionName: 'Sahih Al-Bukhari',
    reference: { kind:'hadith', collectionId:'bukhari', hadithNumber:9999 },
    details: 'Hadith bukhari 9999 was not found. Check the selected collection, provider, and reference number.',
  });
  assert.equal(markdown,
    '> [!Error] ERROR: Sahih Al-Bukhari 9999 Not Found!\n'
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
    { collectionName:'Sahih Al-Bukhari', reference:{kind:'hadith',collectionId:'bukhari',hadithNumber:1}, details:'one' },
    { collectionName:'Sahih Al-Bukhari', reference:{kind:'hadith',collectionId:'bukhari',hadithNumber:2}, details:'two' },
  ]);
  assert.equal(markdown,
    '> [!Error] ERROR: Sahih Al-Bukhari 1 Not Found!\n> one\n\n'
    + '> [!Error] ERROR: Sahih Al-Bukhari 2 Not Found!\n> two');
});

test('the fetch placeholder names the book, reference, and source host', () => {
  assert.equal(
    formatHadithFetchPlaceholder({
      collectionName: 'Sahih Al-Bukhari',
      referenceLabel: '1000-1010',
      domain: 'raw.githubusercontent.com',
    }),
    '🔃 Fetching Sahih Al-Bukhari 1000-1010 From raw.githubusercontent.com…',
  );
});

test('a non-missing failure stays inside the preview as an error callout', () => {
  assert.equal(
    formatHadithFailureCallout({
      collectionName: 'Sahih Muslim',
      referenceLabel: '204a',
      details: 'The provider timed out.\nTry again later.',
    }),
    '> [!Error] ERROR: Sahih Muslim 204a Fetch Failed!\n'
    + '> The provider timed out.\n> Try again later.',
  );
});
