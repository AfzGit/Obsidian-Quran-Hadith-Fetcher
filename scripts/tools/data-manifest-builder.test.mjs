import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildDataManifest, formatDataManifest, assertNoOverlappingDatasets, isPlainObject, readJsonObjectFile } from './data-manifest-builder.mjs';
import { keyForDatasetFile, splitInputList, validatePublishInputs } from './publish-inputs.mjs';

const NOW = '2026-12-02T10:00:00.000Z';
const LATER = '2026-12-03T10:00:00.000Z';

function file(key, content, metadata) {
  return { key, data: new TextEncoder().encode(content), ...(metadata ? { metadata } : {}) };
}

test('new datasets start at version 1 and unchanged hashes preserve metadata', () => {
  const first = buildDataManifest({ files: [file('hadith-api__bukhari__eng', 'a')], now: NOW });
  const entry = first.datasets['hadith-api__bukhari__eng'];
  assert.equal(entry.version, 1);
  assert.equal(entry.updatedAt, NOW);
  assert.equal(entry.removed, false);

  const second = buildDataManifest({ files: [file('hadith-api__bukhari__eng', 'a')], previous: first, now: LATER });
  assert.equal(second.datasets['hadith-api__bukhari__eng']?.version, 1);
  assert.equal(second.datasets['hadith-api__bukhari__eng']?.updatedAt, NOW);
  assert.equal(second.updatedAt, first.updatedAt);
});

test('changed hashes increment exactly one version and update the timestamp', () => {
  const first = buildDataManifest({ files: [file('hadith-api__bukhari__eng', 'a')], now: NOW });
  const second = buildDataManifest({ files: [file('hadith-api__bukhari__eng', 'b')], previous: first, now: LATER });
  const entry = second.datasets['hadith-api__bukhari__eng'];
  assert.equal(entry.version, 2);
  assert.equal(entry.updatedAt, LATER);
  assert.equal(second.updatedAt, LATER);
});

test('removal keeps a tombstone and restoration preserves version history', () => {
  const first = buildDataManifest({ files: [file('hadith-api__bukhari__eng', 'a')], now: NOW });
  const removed = buildDataManifest({ files: [], previous: first, removed: ['hadith-api__bukhari__eng'], now: LATER });
  const tombstone = removed.datasets['hadith-api__bukhari__eng'];
  assert.equal(tombstone.removed, true);
  assert.equal(tombstone.version, 1);
  assert.equal(tombstone.sha256, first.datasets['hadith-api__bukhari__eng']?.sha256);

  const restoredSame = buildDataManifest({ files: [file('hadith-api__bukhari__eng', 'a')], previous: removed, now: LATER });
  assert.equal(restoredSame.datasets['hadith-api__bukhari__eng']?.removed, false);
  assert.equal(restoredSame.datasets['hadith-api__bukhari__eng']?.version, 1);

  const restoredChanged = buildDataManifest({ files: [file('hadith-api__bukhari__eng', 'b')], previous: removed, now: LATER });
  assert.equal(restoredChanged.datasets['hadith-api__bukhari__eng']?.removed, false);
  assert.equal(restoredChanged.datasets['hadith-api__bukhari__eng']?.version, 2);
});

test('unchanged entries not supplied in this run are preserved exactly', () => {
  const first = buildDataManifest({ files: [file('hadith-api__bukhari__eng', 'a'), file('hadith-api__muslim__eng', 'b')], now: NOW });
  const second = buildDataManifest({ files: [file('hadith-api__muslim__eng', 'b')], previous: first, now: LATER });
  assert.deepEqual(second.datasets['hadith-api__bukhari__eng'], first.datasets['hadith-api__bukhari__eng']);
});

test('manifest building is deterministic across identical runs', () => {
  const options = { files: [file('b__x', 'b'), file('a__x', 'a')], now: NOW };
  assert.equal(formatDataManifest(buildDataManifest(options)), formatDataManifest(buildDataManifest(options)));
  const first = buildDataManifest(options);
  const second = buildDataManifest({ ...options, previous: first, now: LATER });
  assert.equal(formatDataManifest(first), formatDataManifest(second));
});

test('invalid keys, files, duplicate inputs, and unknown removals fail loudly', () => {
  assert.throws(() => buildDataManifest({ files: [file('bad key', 'a')], now: NOW }), /Invalid dataset ID/u);
  assert.throws(() => buildDataManifest({ files: [{ ...file('a__x', 'a'), file: '../a.json.gz' }], now: NOW }), /Invalid dataset file name/u);
  assert.throws(() => buildDataManifest({ files: [file('a__x', 'a'), file('a__x', 'b')], now: NOW }), /Duplicate dataset ID/u);
  assert.throws(() => buildDataManifest({ files: [], previous: undefined, removed: ['a__x'], now: NOW }), /not in the previous manifest/u);
});

test('a dataset uploaded and removed in one run keeps its freshly computed entry', () => {
  const first = buildDataManifest({ files: [file('a__x', 'a')], now: NOW });
  const overlap = buildDataManifest({ files: [file('a__x', 'b')], previous: first, removed: ['a__x'], now: LATER });
  const entry = overlap.datasets['a__x'];
  assert.equal(entry.removed, true);
  assert.equal(entry.version, 2);
  assert.equal(entry.size, 1);
  assert.equal(entry.updatedAt, LATER);
  assert.notEqual(entry.sha256, first.datasets['a__x']?.sha256);

  const fresh = buildDataManifest({ files: [file('new__x', 'c')], removed: ['new__x'], now: NOW });
  assert.equal(fresh.datasets['new__x']?.removed, true);
  assert.equal(fresh.datasets['new__x']?.version, 1);
});

test('publish input validation rejects a dataset that is both uploaded and removed', () => {
  assert.doesNotThrow(() => assertNoOverlappingDatasets(['a__x'], ['b__x']));
  assert.doesNotThrow(() => assertNoOverlappingDatasets(['a__x'], undefined));
  assert.throws(() => assertNoOverlappingDatasets(['a__x'], ['a__x']), /both uploaded/u);
});

test('metadata files must exist and contain a plain JSON object', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'qhf-metadata-'));
  const write = (name, text) => {
    const target = path.join(root, name);
    writeFileSync(target, text);
    return target;
  };

  assert.throws(() => readJsonObjectFile(path.join(root, 'missing.json'), 'metadata'), /does not exist/u);
  assert.throws(() => readJsonObjectFile(write('array.json', '[]'), 'metadata'), /JSON object/u);
  assert.throws(() => readJsonObjectFile(write('null.json', 'null'), 'metadata'), /JSON object/u);
  assert.throws(() => readJsonObjectFile(write('broken.json', '{'), 'metadata'), /not valid JSON/u);
  assert.deepEqual(readJsonObjectFile(write('ok.json', '{"a__x":{"label":"A"}}'), 'metadata'), { a__x: { label: 'A' } });
  assert.equal(isPlainObject({}), true);
  assert.equal(isPlainObject([]), false);
  assert.equal(isPlainObject(null), false);
});

test('publish input validation rejects unsafe, missing, and duplicate paths', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'qhf-publish-'));
  mkdirSync(path.join(root, 'data', 'valid'), { recursive: true });
  writeFileSync(path.join(root, 'data', 'valid', 'a__x.json.gz'), 'a');
  writeFileSync(path.join(root, 'data', 'bad name.json.gz'), 'b');
  assert.deepEqual(keyForDatasetFile(path.join(root, 'data', 'valid', 'a__x.json.gz')), 'a__x');
  assert.throws(() => validatePublishInputs(root, '../outside.json.gz', undefined), /must not contain/u);
  assert.throws(() => validatePublishInputs(root, path.join(root, 'data', 'valid', 'a__x.json.gz'), undefined), /must be relative/u);
  assert.throws(() => validatePublishInputs(root, 'data/missing.json.gz', undefined), /does not exist/u);
  assert.throws(() => validatePublishInputs(root, 'data/valid/a__x.json.gz,data/valid/a__x.json.gz', undefined), /Duplicate dataset file/u);
  assert.throws(() => validatePublishInputs(root, 'data/bad name.json.gz', undefined), /invalid dataset ID/u);
  assert.throws(() => validatePublishInputs(root, undefined, '../bad'), /Invalid dataset ID to remove/u);
  // `data/valid` contains a__x.json.gz, so removing a__x would overlap with the upload;
  // the publish CLIs reject that combination before building the manifest.
  assert.deepEqual(validatePublishInputs(root, 'data/valid', 'old__x').removed, ['old__x']);
  assert.deepEqual(splitInputList(' a , b\nc '), ['a', 'b', 'c']);
});
