import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'fflate';
import { gunzip } from '../../core/zip.js';

test('gzip decompression uses the native stream path', async () => {
  const compressed = gzipSync(new TextEncoder().encode('{"value":42}'));
  assert.equal(new TextDecoder().decode(await gunzip(compressed, { native: true })), '{"value":42}');
});

test('gzip fallback works without DecompressionStream', async () => {
  const compressed = gzipSync(new TextEncoder().encode('{"value":7}'));
  assert.equal(new TextDecoder().decode(await gunzip(compressed, { native: false })), '{"value":7}');
});

test('corrupted gzip data produces a clean parse error', async () => {
  await assert.rejects(
    () => gunzip(new Uint8Array([1, 2, 3, 4]), { native: false }),
    (error: unknown) => error instanceof Error && /compressed data is corrupted/i.test(error.message),
  );
  await assert.rejects(
    () => gunzip(new Uint8Array([1, 2, 3, 4]), { native: true }),
    (error: unknown) => error instanceof Error && /compressed data is corrupted/i.test(error.message),
  );
});

test('native decompression failures fall back to the fflate decoder', async () => {
  const globals = globalThis as unknown as { DecompressionStream?: unknown };
  const original = globals.DecompressionStream;
  try {
    globals.DecompressionStream = class {
      constructor() { throw new Error('native gzip is unsupported'); }
    };
    const compressed = gzipSync(new TextEncoder().encode('{"value":9}'));
    assert.equal(new TextDecoder().decode(await gunzip(compressed, { native: true })), '{"value":9}');
  } finally {
    globals.DecompressionStream = original;
  }
});
