import assert from 'node:assert/strict';
import test from 'node:test';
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
