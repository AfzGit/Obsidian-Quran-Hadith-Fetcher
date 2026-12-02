import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'fflate';
import { gunzip, unzip } from '../../core/zip.js';

const ZIP_BASE64 = 'UEsDBBQAAAAIAHpcgl3RQQnYEwAAABEAAAAKAAAAaGVsbG8uanNvbqtWykjNyclXslIqzy/KSVGqBQBQSwMEFAAAAAgAelyCXWOn+tUgAAAAIAAAAAwAAABkYXRhLmpzb24uZ3qT7+ZgAAGm/6vDtLzPaPqGbjIyXMXKYC647ikPAwMDAFBLAQIUABQAAAAIAHpcgl3RQQnYEwAAABEAAAAKAAAAAAAAAAAAAACAAQAAAABoZWxsby5qc29uUEsBAhQAFAAAAAgAelyCXWOn+tUgAAAAIAAAAAwAAAAAAAAAAAAAAIABOwAAAGRhdGEuanNvbi5nelBLBQYAAAAAAgACAHIAAACFAAAAAAA=';

test('ZIP archives expose stored JSON and gzip entries', async () => {
  const bytes = new Uint8Array(Buffer.from(ZIP_BASE64, 'base64'));
  const entries = await unzip(bytes);
  assert.deepEqual(entries.map(entry => entry.name), ['hello.json', 'data.json.gz']);
  assert.equal(new TextDecoder().decode(entries[0]!.bytes), '{"hello":"world"}');
  const inflated = new TextDecoder().decode(await gunzip(entries[1]!.bytes));
  assert.equal(inflated, '{"value":42}');
});

test('ZIP and gzip fallback paths work without DecompressionStream', async () => {
  const bytes = new Uint8Array(Buffer.from(ZIP_BASE64, 'base64'));
  const entries = await unzip(bytes, { native: false });
  assert.deepEqual(entries.map(entry => entry.name), ['hello.json', 'data.json.gz']);
  assert.equal(new TextDecoder().decode(entries[0]!.bytes), '{"hello":"world"}');
  assert.equal(new TextDecoder().decode(await gunzip(entries[1]!.bytes, { native: false })), '{"value":42}');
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
