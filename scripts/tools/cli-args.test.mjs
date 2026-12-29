import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { assertKnownOnlyIds, parseCliOptions, parseIdList, parsePositiveInteger } from './cli-args.mjs';
import { parseBuildManifestArgs } from '../build-manifest.mjs';
import { parsePublishDataArgs } from '../publish-data.mjs';
import { parseFetchAllHadithBooksArgs } from '../fetch-all-hadith-books.mjs';
import { parseFetchHadithUnlockedArgs } from '../fetch-hadith-unlocked.mjs';

test('parseCliOptions rejects unknown flags, missing values, positionals, and boolean values', () => {
  const spec = {
    usage: 'usage text',
    options: {
      files: { type: 'string', allowEmpty: true },
      value: { type: 'string' },
      repeat: { type: 'repeatable' },
      flag: { type: 'boolean' },
      help: { type: 'boolean', alias: 'h' },
    },
  };
  assert.deepEqual(parseCliOptions(['--files', '', '--value', 'x', '--repeat', 'a', '--repeat=b', '--flag', '-h'], spec), {
    files: '',
    value: 'x',
    repeat: ['a', 'b'],
    flag: true,
    help: true,
  });
  assert.throws(() => parseCliOptions(['--unknown'], spec), /Unknown option: --unknown/u);
  assert.throws(() => parseCliOptions(['--value'], spec), /requires a value/u);
  assert.throws(() => parseCliOptions(['--value', '--flag'], spec), /requires a value/u);
  assert.throws(() => parseCliOptions(['--value', ''], spec), /non-empty value/u);
  assert.throws(() => parseCliOptions(['stray'], spec), /Unexpected argument/u);
  assert.throws(() => parseCliOptions(['--flag=false'], spec), /does not take a value/u);
});

test('numeric and ID helper validation rejects invalid values', () => {
  assert.equal(parsePositiveInteger('5', 'attempts'), 5);
  assert.equal(parsePositiveInteger('8', 'concurrency', { max: 8 }), 8);
  for (const value of ['0', '-1', '1.5', 'abc', '1e2', '']) {
    assert.throws(() => parsePositiveInteger(value, 'attempts'), /positive integer/u);
  }
  assert.throws(() => parsePositiveInteger('9', 'concurrency', { max: 8 }), /between 1 and 8/u);
  assert.deepEqual(parseIdList(' bukhari, muslim\nadab '), ['bukhari', 'muslim', 'adab']);
  assert.doesNotThrow(() => assertKnownOnlyIds(['bukhari'], ['bukhari', 'muslim'], 'collection'));
  assert.throws(() => assertKnownOnlyIds(['bukhari', 'typo'], ['bukhari', 'muslim'], 'collection'), /Unknown --only collection ID\(s\): typo/u);
});

test('build-manifest and publish-data parsers are strict', () => {
  assert.equal(parseBuildManifestArgs(['--files', 'data', '--dry-run']).dryRun, true);
  assert.throws(() => parseBuildManifestArgs(['--files', 'data', '--dryrun']), /Unknown option/u);
  assert.throws(() => parseBuildManifestArgs(['--files']), /requires a value/u);
  assert.throws(() => parseBuildManifestArgs(['--previous', '']), /non-empty value/u);
  assert.throws(() => parseBuildManifestArgs([]), /Provide --files, --remove, or both/u);
  assert.throws(() => parseBuildManifestArgs(['--dry-run']), /Provide --files, --remove, or both/u);
  assert.doesNotThrow(() => parseBuildManifestArgs(['--help']));
  assert.doesNotThrow(() => parseBuildManifestArgs(['--remove', 'hadith-api__old__eng']));

  assert.deepEqual(parsePublishDataArgs(['--tag', 'data-tanzil', '--files', 'tmp/tanzil-data']), {
    repo: 'AfzGit/Obsidian-Quran-Hadith-Fetcher',
    tag: 'data-tanzil',
    files: 'tmp/tanzil-data',
    remove: '',
    metadata: undefined,
    out: undefined,
    now: undefined,
    allowNewManifest: false,
    dryRun: false,
    help: false,
  });
  assert.throws(() => parsePublishDataArgs(['--tag', 'other']), /must be one of: data, data-tanzil/u);
  assert.throws(() => parsePublishDataArgs(['--repo', 'bad']), /OWNER\/REPO/u);
  assert.throws(() => parsePublishDataArgs(['--files', 'data', '--dryrun']), /Unknown option/u);
  assert.throws(() => parsePublishDataArgs(['--files']), /requires a value/u);
  assert.throws(() => parsePublishDataArgs([]), /Provide --files, --remove, or both/u);
  assert.throws(() => parsePublishDataArgs(['--dry-run']), /Provide --files, --remove, or both/u);
  assert.doesNotThrow(() => parsePublishDataArgs(['--help']));
  assert.doesNotThrow(() => parsePublishDataArgs(['--remove', 'hadith-api__old__eng']));
});

test('fetch script parsers reject unknown flags, bad numbers, and unknown --only IDs', () => {
  const allValid = parseFetchAllHadithBooksArgs([
    '--only', 'bukhari,muslim', '--attempts', '2', '--timeout', '10', '--concurrency', '6', '--dry-run',
  ]);
  assert.equal(allValid.attempts, 2);
  assert.equal(allValid.timeoutMs, 10);
  assert.equal(allValid.concurrency, 6);
  assert.equal(allValid.dryRun, true);
  assert.deepEqual([...allValid.only], ['bukhari', 'muslim']);
  assert.throws(() => parseFetchAllHadithBooksArgs(['--only', 'bukhari,nope']), /Unknown --only collection ID/u);
  assert.throws(() => parseFetchAllHadithBooksArgs(['--attempts', '0']), /positive integer/u);
  assert.throws(() => parseFetchAllHadithBooksArgs(['--attempts', 'many']), /positive integer/u);
  assert.throws(() => parseFetchAllHadithBooksArgs(['--timeout', '-1']), /positive integer/u);
  assert.throws(() => parseFetchAllHadithBooksArgs(['--concurrency', '7']), /between 1 and 6/u);
  assert.throws(() => parseFetchAllHadithBooksArgs(['--dryrun']), /Unknown option/u);
  assert.throws(() => parseFetchAllHadithBooksArgs(['--out']), /requires a value/u);

  const unlockedValid = parseFetchHadithUnlockedArgs(['--only', 'adab', '--concurrency', '8']);
  assert.equal(unlockedValid.concurrency, 8);
  assert.deepEqual([...unlockedValid.only], ['adab']);
  assert.throws(() => parseFetchHadithUnlockedArgs(['--only', 'adab,fake']), /Unknown --only collection ID/u);
  assert.throws(() => parseFetchHadithUnlockedArgs(['--concurrency', '9']), /between 1 and 8/u);
  assert.throws(() => parseFetchHadithUnlockedArgs(['--timeout', '0']), /positive integer/u);
  assert.throws(() => parseFetchHadithUnlockedArgs(['--dryrun']), /Unknown option/u);
});

for (const [name, script] of [
  ['build-manifest', '../build-manifest.mjs'],
  ['publish-data', '../publish-data.mjs'],
  ['fetch-all-hadith-books', '../fetch-all-hadith-books.mjs'],
  ['fetch-hadith-unlocked', '../fetch-hadith-unlocked.mjs'],
]) {
  test(`${name} rejects a dry-run typo before writing or fetching`, t => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'qhf-cli-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const out = path.join(root, 'out');
    const result = spawnSync(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), '--dryrun', '--out', out], {
      cwd: root,
      encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Unknown option: --dryrun/u);
    assert.equal(existsSync(out), false);
  });
}

test('build-manifest and publish-data explain missing compiled sources', t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'qhf-cli-compile-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const script of ['../build-manifest.mjs', '../publish-data.mjs']) {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), '--files', 'data'], {
      cwd: root,
      encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Compiled test sources are missing/u);
    assert.match(result.stderr, /(?:manifest:build|data:publish)/u);
  }
});
