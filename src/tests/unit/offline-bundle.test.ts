import assert from 'node:assert/strict';
import test from 'node:test';
import { parseOfflineBundle } from '../../core/offline-bundle.js';
import { AppError } from '../../core/errors.js';

test('offline bundles expose every part and enforce the database ID', () => {
  const parts = parseOfflineBundle({
    version: 1,
    id: 'hadith-api:bukhari:eng',
    parts: { arabic: [{ hadiths: [] }], translation: { hadiths: [] } },
  }, 'hadith-api:bukhari:eng');
  assert.deepEqual(Object.keys(parts).sort(), ['arabic', 'translation']);
});

test('offline bundles accept single-part databases', () => {
  const parts = parseOfflineBundle({ version: 1, id: 'sunnahcom:bukhari', parts: { book: [] } }, 'sunnahcom:bukhari');
  assert.ok('book' in parts);
});

test('offline bundles reject malformed data with an AppError', () => {
  assert.throws(
    () => parseOfflineBundle({ version: 1, id: 'a', parts: {} }, 'a'),
    (error: unknown) => error instanceof AppError && error.kind === 'parse',
  );
  assert.throws(
    () => parseOfflineBundle({ version: 1, id: 'a', parts: { book: [] } }, 'b'),
    /does not match/u,
  );
  assert.throws(() => parseOfflineBundle({ version: 2, id: 'a', parts: { book: [] } }), /unsupported format/u);
  assert.throws(() => parseOfflineBundle([], 'a'), /not a JSON object/u);
});

test('offline bundles reject unsafe part IDs and values', () => {
  const unsafeIds = ['constructor', 'prototype', 'toString', '__proto__', '../escape', 'sub/path', 'back\\slash', 'with space', '-leading', '.hidden'];
  for (const id of unsafeIds) {
    const parts = JSON.parse(`{"${id.replace(/\\/gu, '\\\\')}": []}`) as Record<string, unknown>;
    assert.throws(
      () => parseOfflineBundle({ version: 1, id: 'a', parts }),
      (error: unknown) => error instanceof AppError && error.kind === 'parse',
      id,
    );
  }
  assert.throws(
    () => parseOfflineBundle({ version: 1, id: 'a', parts: { book: undefined } }),
    (error: unknown) => error instanceof AppError && error.kind === 'parse',
  );
  assert.throws(
    () => parseOfflineBundle({ version: 1, id: 'a', parts: { book: () => [] } }),
    (error: unknown) => error instanceof AppError && error.kind === 'parse',
  );
  assert.throws(
    () => parseOfflineBundle({ version: 1, id: 'a', parts: { book: Number.NaN } }),
    (error: unknown) => error instanceof AppError && error.kind === 'parse',
  );
  const parsed = parseOfflineBundle({ version: 1, id: 'a', parts: { 'part_1.a-b': [] } });
  assert.deepEqual(Object.keys(parsed), ['part_1.a-b']);
});
