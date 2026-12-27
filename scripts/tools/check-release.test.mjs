import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const scriptUrl = new URL('../check-release.mjs', import.meta.url);
const version = '9.9.9';

async function fixture(bundle) {
  const root = await mkdtemp(join(tmpdir(), 'qhf-check-release-'));
  await mkdir(join(root, 'scripts'), { recursive: true });
  await cp(scriptUrl, join(root, 'scripts', 'check-release.mjs'));
  const write = (name, value) => writeFile(join(root, name), typeof value === 'string' ? value : JSON.stringify(value));
  await write('manifest.json', { id: 'quran-hadith-fetcher', version, minAppVersion: '1.0.0' });
  await write('package.json', { version });
  await write('package-lock.json', { version, packages: { '': { version } } });
  await write('versions.json', { [version]: '1.0.0' });
  if (bundle !== null) await write('main.js', bundle);
  return root;
}

function run(root, env = {}) {
  // Pin the tag variable so the test never inherits a release-run value such as
  // GITHUB_REF_NAME=2.0.5 from CI and compares it against the fixture version.
  return spawnSync(process.execPath, [join(root, 'scripts', 'check-release.mjs')], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_REF_NAME: version, ...env },
  });
}

test('release check passes for a consistent bundle', async (t) => {
  const root = await fixture('console.log("ok")');
  t.after(() => rm(root, { recursive: true, force: true }));
  const result = run(root);
  assert.equal(result.status, 0, result.stderr);
});

test('release check fails when main.js is missing', async (t) => {
  const root = await fixture(null);
  t.after(() => rm(root, { recursive: true, force: true }));
  const result = run(root);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /main\.js is missing/u);
});

test('release check rejects a tag that does not match the manifest version', async (t) => {
  const root = await fixture('console.log("ok")');
  t.after(() => rm(root, { recursive: true, force: true }));
  const result = run(root, { GITHUB_REF_NAME: '9.9.8', GITHUB_REF_TYPE: 'tag' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /must match manifest version/u);
  const prefixed = run(root, { GITHUB_REF_NAME: `v${version}`, GITHUB_REF_TYPE: 'tag' });
  assert.notEqual(prefixed.status, 0);
  assert.match(prefixed.stderr, /must match manifest version/u);
});

for (const [name, bundle] of [
  ['fs require', 'require("fs")'],
  ['fs/promises require', 'require("node:fs/promises")'],
  ['fs/promises dynamic import', 'import("fs/promises")'],
  ['fs side-effect import', 'import "fs";'],
  ['node:fs/promises side-effect import', "import 'node:fs/promises';"],
  ['template fs require', 'require(`fs`)'],
  ['template dynamic import', 'import(`node:fs/promises`)'],
  ['process.getBuiltinModule', 'process.getBuiltinModule("fs")'],
  ['process.getBuiltinModule node:fs', "process.getBuiltinModule('node:fs/promises')"],
]) {
  test(`release check rejects a ${name}`, async (t) => {
    const root = await fixture(bundle);
    t.after(() => rm(root, { recursive: true, force: true }));
    const result = run(root);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Node filesystem/u);
  });
}
