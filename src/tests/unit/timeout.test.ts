import assert from 'node:assert/strict';
import test from 'node:test';
import { TimeoutError, withTimeout } from '../../core/timeout.js';

(globalThis as unknown as { window: typeof globalThis }).window = globalThis;

test('withTimeout resolves when the operation settles first', async () => {
  assert.equal(await withTimeout(Promise.resolve('ok'), 100), 'ok');
});

test('withTimeout rejects with a typed timeout error', async () => {
  let resolve!: (value: string) => void;
  const pending = new Promise<string>(r => { resolve = r; });
  await assert.rejects(() => withTimeout(pending, 5, 'Timed out.'), (error: unknown) => error instanceof TimeoutError && error.message === 'Timed out.');
  resolve('late');
});
