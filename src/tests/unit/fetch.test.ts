import assert from 'node:assert/strict';
import test from 'node:test';
import { AppError } from '../../core/errors.js';
import { assertRangeSize } from '../../core/fetch.js';

test('assertRangeSize accepts a range within the limit', () => {
  assert.doesNotThrow(() => assertRangeSize(1, 10, 10));
});

test('assertRangeSize rejects a reversed range', () => {
  assert.throws(
    () => assertRangeSize(10, 1, 10, 'Hadith range'),
    (error: unknown) => error instanceof AppError && error.kind === 'validation',
  );
});

test('assertRangeSize rejects a range above the limit', () => {
  assert.throws(
    () => assertRangeSize(1, 201, 200, 'Hadith range'),
    (error: unknown) => error instanceof AppError && error.kind === 'validation' && /limited to 200/.test(error.message),
  );
});

test('assertRangeSize rejects non-integer bounds', () => {
  assert.throws(() => assertRangeSize(1.5, 2, 10), (error: unknown) => error instanceof AppError && error.kind === 'validation');
  assert.throws(() => assertRangeSize(1, Number.NaN, 10), (error: unknown) => error instanceof AppError && error.kind === 'validation');
});
