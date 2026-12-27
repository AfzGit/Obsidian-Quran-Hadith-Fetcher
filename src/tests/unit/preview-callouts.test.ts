import assert from 'node:assert/strict';
import test from 'node:test';
import { collectTopLevelCalloutBlocks, topLevelCalloutAt } from '../../core/preview-callouts';

test('top-level callout blocks ignore nested callouts and preserve source ranges', () => {
  const markdown = [
    'Intro',
    '',
    '> [!Quote] [Surah Al-Fatihah, 1:1](https://example.com)',
    '> {بِسْمِ ٱللَّهِ}',
    '>',
    '> > [!Abstract] Tafsir',
    '> > Explanation',
    '',
    '> [!Quote] [Surah Al-Fatihah, 1:2](https://example.com)',
    '> {ٱلْحَمْدُ لِلَّهِ}',
  ].join('\n');
  const blocks = collectTopLevelCalloutBlocks(markdown);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0]?.markdown.startsWith('> [!Quote]'), true);
  assert.equal(blocks[0]?.markdown.includes('> > [!Abstract] Tafsir'), true);
  assert.equal(blocks[0]?.markdown.endsWith('> > Explanation'), true);
  assert.equal(blocks[1]?.markdown.includes('1:2'), true);
  assert.equal(markdown.slice(blocks[0]!.start, blocks[0]!.end), blocks[0]!.markdown);
  assert.equal(topLevelCalloutAt(markdown, blocks[0]!.start + 10)?.markdown, blocks[0]!.markdown);
  assert.equal(topLevelCalloutAt(markdown, blocks[1]!.start + 2)?.markdown, blocks[1]!.markdown);
  assert.equal(topLevelCalloutAt(markdown, 0), undefined);
});

test('top-level callout parser handles CRLF and callouts without nested blocks', () => {
  const markdown = '> [!Note]\r\n> Line\r\n\r\n> [!Tip]\r\n> Two';
  const blocks = collectTopLevelCalloutBlocks(markdown);
  assert.deepEqual(blocks.map(block => block.markdown), ['> [!Note]\r\n> Line', '> [!Tip]\r\n> Two']);
  assert.equal(topLevelCalloutAt(markdown, 5)?.markdown, blocks[0]?.markdown);
});

test('top-level callout parser returns no blocks quickly for markdown without callout markers', () => {
  assert.deepEqual(collectTopLevelCalloutBlocks('Plain text without any markers'), []);
  assert.deepEqual(collectTopLevelCalloutBlocks('A > quote without a marker and [!text]'), []);
  assert.equal(topLevelCalloutAt('Plain text', 3), undefined);
});

test('top-level callout cache evicts old entries but still returns correct blocks', () => {
  const markdowns = Array.from({ length: 20 }, (_, index) => `> [!Note] Block ${index}\n> Body ${index}`);
  for (const [index, markdown] of markdowns.entries()) {
    assert.equal(collectTopLevelCalloutBlocks(markdown)[0]?.markdown, markdown, `first pass ${index}`);
  }
  for (const [index, markdown] of markdowns.entries()) {
    assert.equal(collectTopLevelCalloutBlocks(markdown)[0]?.markdown, markdown, `second pass ${index}`);
  }
});
