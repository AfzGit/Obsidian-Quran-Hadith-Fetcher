import assert from 'node:assert/strict';
import test from 'node:test';
import { COPY_BEHAVIOR_OPTIONS, isCopyBehavior, markdownToPlainText } from '../../core/copy';

test('clean copy removes callout wrappers while keeping text and blank lines', () => {
  const markdown = [
    '> [!Quote] Surah xyz, 23:1',
    '> {ayah}',
    '>',
    '> {eng}',
  ].join('\n');
  assert.equal(markdownToPlainText(markdown), 'Surah xyz, 23:1\n\n{ayah}\n\n{eng}');
});

test('clean copy removes nested callout wrappers without dropping text', () => {
  const markdown = [
    '> [!Quote] Title',
    '> Body',
    '>',
    '>> [!Abstract] Tafsir Ibn Kathir, 2:255-256',
    '>> Explanation.',
  ].join('\n');
  assert.equal(markdownToPlainText(markdown), 'Title\n\nBody\n\nTafsir Ibn Kathir, 2:255-256\n\nExplanation.');
});

test('clean copy strips nested callouts, links, emphasis, and table markup', () => {
  const markdown = [
    '> [!Quote] [Surah Al-Baqarah, 2:255](https://example/quran)',
    '> **{AR}**',
    '>',
    '> {EN}',
    '>',
    '>> [!Abstract] Tafsir Ibn Kathir, 2:255-256',
    '>> First paragraph.',
    '>>',
    '>> Second __paragraph__ with `code`.',
    '>',
    '>> [!Note] Footnotes',
    '>> - [1]: A *note*.',
    '>',
    '> | Translation | Arabic |',
    '> | :--- | ---: |',
    '> | EN | AR |',
  ].join('\n');
  assert.equal(markdownToPlainText(markdown), [
    'Surah Al-Baqarah, 2:255',
    '',
    '{AR}',
    '',
    '{EN}',
    '',
    'Tafsir Ibn Kathir, 2:255-256',
    '',
    'First paragraph.',
    '',
    'Second paragraph with code.',
    '',
    'Footnotes',
    '',
    '[1]: A note.',
    '',
    'Translation\tArabic',
    'EN\tAR',
  ].join('\n'));
});

test('clean copy handles wiki links, embeds, headings, and fenced code', () => {
  const markdown = [
    '# Heading',
    '> [!Info]',
    'A [[Target|label]] and ![[image.png|alt]] and <br> break.',
    '```ts',
    'const value = 1;',
    '```',
  ].join('\n');
  assert.equal(markdownToPlainText(markdown), 'Heading\nA label and alt and\nbreak.\nconst value = 1;');
});

test('copy behavior validation accepts only known modes', () => {
  for (const key of Object.keys(COPY_BEHAVIOR_OPTIONS)) assert.equal(isCopyBehavior(key), true);
  assert.equal(isCopyBehavior('bogus'), false);
  assert.equal(isCopyBehavior(undefined), false);
  assert.deepEqual(COPY_BEHAVIOR_OPTIONS, {
    default: 'Default (Copy with Callout)',
    'without-callout': 'Copy without callout',
    'right-click-clean': 'Right-click to copy without callout',
    'clean-button': 'Add new Copy (clean) button to copy without callout',
  });
});
