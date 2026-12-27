import assert from 'node:assert/strict';
import test from 'node:test';
import { calloutMarkdownForLineInsertion, ensureBlankLineAfterCallouts } from '../../core/callout-spacing.js';

test('callout spacing adds a blank line after a callout when missing', () => {
  assert.equal(ensureBlankLineAfterCallouts('> [!Quote]\n> Ayah'), '> [!Quote]\n> Ayah\n');
  assert.equal(ensureBlankLineAfterCallouts('> [!Quote]\n> Ayah\nNext line'), '> [!Quote]\n> Ayah\n\nNext line');
  assert.equal(ensureBlankLineAfterCallouts('> [!Quote]\n> Ayah\n\nNext line'), '> [!Quote]\n> Ayah\n\nNext line');
});

test('callout spacing separates adjacent callout blocks without duplicating blank lines', () => {
  assert.equal(ensureBlankLineAfterCallouts('> [!Quote]\n> One\n> [!Note]\n> Two'), '> [!Quote]\n> One\n\n> [!Note]\n> Two\n');
  assert.equal(ensureBlankLineAfterCallouts('> [!Quote]\n> One\n\n> [!Note]\n> Two'), '> [!Quote]\n> One\n\n> [!Note]\n> Two\n');
});

test('line insertion spacing keeps an existing blank line below the replaced line', () => {
  assert.equal(calloutMarkdownForLineInsertion('> [!Quote]\n> Ayah', false), '> [!Quote]\n> Ayah\n');
  assert.equal(calloutMarkdownForLineInsertion('> [!Quote]\n> Ayah', true), '> [!Quote]\n> Ayah');
});

test('callout spacing preserves non-callout text and handles blocks followed by text', () => {
  assert.equal(ensureBlankLineAfterCallouts('Plain text'), 'Plain text');
  assert.equal(ensureBlankLineAfterCallouts('> [!Note]\n> One\nAfter'), '> [!Note]\n> One\n\nAfter');
});

test('callout spacing recognizes custom types with spaces and non-ASCII characters', () => {
  assert.equal(
    ensureBlankLineAfterCallouts('> [!My Type]\n> Ayah\nNext line'),
    '> [!My Type]\n> Ayah\n\nNext line',
  );
  assert.equal(
    ensureBlankLineAfterCallouts('> [!ملاحظة]\n> آية\nNext line'),
    '> [!ملاحظة]\n> آية\n\nNext line',
  );
  assert.equal(
    ensureBlankLineAfterCallouts('> [!My Type]\n> One\n> [!Another Type]\n> Two'),
    '> [!My Type]\n> One\n\n> [!Another Type]\n> Two\n',
  );
  assert.equal(
    calloutMarkdownForLineInsertion('> [!My Type]\n> Ayah', true),
    '> [!My Type]\n> Ayah',
  );
});
