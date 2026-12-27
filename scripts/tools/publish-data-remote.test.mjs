import assert from 'node:assert/strict';
import test from 'node:test';
import { loadPreviousDataManifest } from './publish-data-remote.mjs';

const parseManifest = raw => ({ raw });

test('a missing manifest on an absent release starts a new manifest history', async () => {
  const result = await loadPreviousDataManifest({
    repo: 'owner/repo',
    tag: 'data',
    parseManifest,
    fetchImpl: async () => ({ status: 404, ok: false }),
    releaseExists: async () => false,
  });
  assert.equal(result, undefined);
});

test('a missing manifest on an existing release fails unless explicitly allowed', async () => {
  await assert.rejects(
    loadPreviousDataManifest({
      repo: 'owner/repo',
      tag: 'data',
      parseManifest,
      fetchImpl: async () => ({ status: 404, ok: false }),
      releaseExists: async () => true,
    }),
    /already exists but its manifest\.json is missing.*--allow-new-manifest/u,
  );
  const allowed = await loadPreviousDataManifest({
    repo: 'owner/repo',
    tag: 'data',
    allowNewManifest: true,
    parseManifest,
    fetchImpl: async () => ({ status: 404, ok: false }),
    releaseExists: async () => true,
  });
  assert.equal(allowed, undefined);
});

test('a downloaded manifest is parsed and other HTTP failures surface', async () => {
  const parsed = await loadPreviousDataManifest({
    repo: 'owner/repo',
    tag: 'data-tanzil',
    parseManifest,
    fetchImpl: async url => {
      assert.match(url, /\/releases\/download\/data-tanzil\/manifest\.json$/u);
      return { status: 200, ok: true, json: async () => ({ hello: 'world' }) };
    },
    releaseExists: async () => {
      throw new Error('release check should not run');
    },
  });
  assert.deepEqual(parsed, { raw: { hello: 'world' } });
  await assert.rejects(
    loadPreviousDataManifest({
      repo: 'owner/repo',
      tag: 'data',
      parseManifest,
      fetchImpl: async () => ({ status: 500, ok: false }),
      releaseExists: async () => false,
    }),
    /HTTP 500/u,
  );
});
