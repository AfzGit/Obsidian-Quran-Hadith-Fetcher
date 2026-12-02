import assert from 'node:assert/strict';
import test from 'node:test';
import { AppError } from '../../core/errors.js';
import { TimeoutError, withAbort, withTimeout } from '../../core/timeout.js';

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

test('withAbort resolves when the operation settles first', async () => {
  const controller = new AbortController();
  assert.equal(await withAbort(Promise.resolve('ok'), controller.signal), 'ok');
});

test('withAbort rejects immediately when the signal aborts', async () => {
  const controller = new AbortController();
  let resolve!: (value: string) => void;
  const pending = new Promise<string>(r => { resolve = r; });
  const raced = withAbort(pending, controller.signal);
  controller.abort();
  await assert.rejects(() => raced, (error: unknown) => error instanceof AppError && error.kind === 'cancelled');
  resolve('late');
  await new Promise(resolve => setTimeout(resolve, 0));
});

test('withAbort rejects when the signal is already aborted', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => withAbort(Promise.resolve('ok'), controller.signal), (error: unknown) => error instanceof AppError && error.kind === 'cancelled');
});

test('withAbort ignores a late rejection after abort', async () => {
  const controller = new AbortController();
  let reject!: (error: Error) => void;
  const pending = new Promise<string>((_resolve, r) => { reject = r; });
  const raced = withAbort(pending, controller.signal);
  controller.abort();
  await assert.rejects(() => raced, (error: unknown) => error instanceof AppError && error.kind === 'cancelled');
  reject(new Error('late failure'));
  await new Promise(resolve => setTimeout(resolve, 0));
});
