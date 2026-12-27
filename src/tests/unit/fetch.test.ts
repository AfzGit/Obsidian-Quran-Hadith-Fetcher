import assert from 'node:assert/strict';
import test from 'node:test';
import { AppError } from '../../core/errors.js';
import { assertRangeSize, mapWithConcurrency } from '../../core/fetch.js';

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

test('mapWithConcurrency falls back for non-finite concurrency and keeps results dense', async () => {
  const items = [1, 2, 3, 4, 5, 6];
  const results = await mapWithConcurrency(items, Number.NaN, async item => item * 2);
  assert.deepEqual(results, [2, 4, 6, 8, 10, 12]);
  assert.equal(Object.keys(results).length, items.length);
  assert.deepEqual(await mapWithConcurrency([], Number.NaN, async () => 1), []);
});

test('mapWithConcurrency caps very large concurrency', async () => {
  const items = Array.from({ length: 100 }, (_, index) => index);
  let active = 0;
  let peak = 0;
  const results = await mapWithConcurrency(items, 1_000_000, async item => {
    active++;
    peak = Math.max(peak, active);
    await Promise.resolve();
    active--;
    return item;
  });
  assert.deepEqual(results, items);
  assert.ok(peak >= 1);
  assert.ok(peak <= 64);
});
