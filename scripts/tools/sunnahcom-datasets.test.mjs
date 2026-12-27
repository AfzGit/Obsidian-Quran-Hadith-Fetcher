import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import {
  SUNNAHCOM_COLLECTIONS,
  buildSunnahComMetadataEntries,
  bundleSunnahComBook,
  datasetKeyForCollection,
  datasetMetadataForCollection,
  extractSunnahComRows,
  gzipSunnahComBook,
} from './sunnahcom-datasets.mjs';
import { parseStageSunnahComArgs, stageSunnahCom, validateStagePaths } from '../stage-sunnahcom.mjs';
import { buildSunnahComData, parseBuildSunnahComDataArgs } from '../build-sunnahcom-data.mjs';

function writeSnapshotSource(dir, files = SUNNAHCOM_COLLECTIONS) {
  mkdirSync(dir, { recursive: true });
  for (const collection of files) {
    writeFileSync(path.join(dir, collection.sourceFile), `${JSON.stringify([{ hadithNumber: '1', arabicText: 'AR', englishText: 'EN' }])}\n`);
  }
}

function writeStagedSnapshot(dir, files = SUNNAHCOM_COLLECTIONS) {
  mkdirSync(dir, { recursive: true });
  for (const collection of files) {
    writeFileSync(path.join(dir, collection.file), `${JSON.stringify([{ hadithNumber: '1', arabicText: 'AR', englishText: 'EN' }])}\n`);
  }
}

test('the staged collection list matches the Sunnah.com provider BOOKS catalog', () => {
  const providerPath = fileURLToPath(new URL('../../src/providers/sunnahcom/provider.ts', import.meta.url));
  const source = readFileSync(providerPath, 'utf8');
  const block = source.match(/const BOOKS: readonly SunnahBook\[\] = \[([\s\S]*?)\];/u);
  assert.ok(block, 'could not parse provider BOOKS catalog');
  const entries = [...block[1].matchAll(
    /book\(\s*'([^']+)'\s*,\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')\s*,\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|undefined)\s*,\s*'([^']+)'/gu,
  )].map(match => ({
    id: match[1],
    name: match[2].startsWith('"') ? JSON.parse(match[2]) : match[2].slice(1, -1),
    file: match[3],
  }));
  assert.equal(entries.length, 17);
  assert.deepEqual(
    SUNNAHCOM_COLLECTIONS.map(item => ({ id: item.id, name: item.name, file: item.file })),
    entries,
  );
});

test('Sunnah.com bundles wrap accepted upstream shapes and reject malformed books', () => {
  const rows = [{ hadithNumber: '1', arabicText: 'AR', englishText: 'EN' }];
  assert.deepEqual(extractSunnahComRows('bukhari', rows), rows);
  assert.deepEqual(extractSunnahComRows('bukhari', { rows }), rows);
  assert.deepEqual(extractSunnahComRows('bukhari', { hadiths: rows }), rows);
  const bundle = bundleSunnahComBook('bukhari', rows);
  assert.deepEqual(bundle, { version: 1, id: 'sunnahcom:bukhari', parts: { book: rows } });
  assert.deepEqual(JSON.parse(gunzipSync(gzipSunnahComBook('bukhari', rows)).toString('utf8')), bundle);
  assert.throws(() => bundleSunnahComBook('bukhari', null), /not an array or an object/u);
  assert.throws(() => bundleSunnahComBook('bukhari', { rows: [] }), /has no rows/u);
  assert.throws(() => bundleSunnahComBook('bukhari', [null]), /non-object row/u);
  assert.throws(() => bundleSunnahComBook('missing', rows), /Unknown Sunnah.com collection/u);
});

test('Sunnah.com dataset keys and metadata use the sunnahcom namespace', () => {
  assert.equal(datasetKeyForCollection('mishkat_almasabih'), 'sunnahcom__mishkat_almasabih');
  const metadata = datasetMetadataForCollection('bukhari');
  assert.equal(metadata.providerId, 'sunnahcom');
  assert.equal(metadata.kind, 'hadith');
  assert.equal(metadata.label, 'Sahih Al-Bukhari');
  assert.deepEqual(metadata.categories, ['hadith']);
  assert.deepEqual(metadata.languages, ['ar', 'en']);
  const entries = buildSunnahComMetadataEntries();
  assert.equal(Object.keys(entries).length, 17);
  assert.deepEqual(Object.keys(entries), Object.keys(entries).sort());
  assert.equal(entries.sunnahcom__virtues.label, "Special Virtues of the Qur'an's Chapters and Verses");
});

test('stage-sunnahcom parses positional args and rejects unsafe or overlapping output paths', t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'qhf-stage-paths-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(parseStageSunnahComArgs([]), { source: 'SunnahCom-2026-12-01', output: 'release-sunnahcom', help: false });
  assert.equal(parseStageSunnahComArgs(['--help']).help, true);
  assert.throws(() => parseStageSunnahComArgs(['--bogus']), /Unknown option/u);
  assert.throws(() => parseStageSunnahComArgs(['a', 'b', 'c']), /Too many arguments/u);

  writeSnapshotSource(path.join(root, 'SunnahCom-test'));
  mkdirSync(path.join(root, 'nested', 'source'), { recursive: true });
  assert.throws(() => validateStagePaths('SunnahCom-test', 'SunnahCom-test', root), /must not equal, contain, or be inside/u);
  assert.throws(() => validateStagePaths('SunnahCom-test', '.', root), /working directory/u);
  assert.throws(() => validateStagePaths('SunnahCom-test', '../outside', root), /inside the working directory/u);
  assert.throws(() => validateStagePaths('SunnahCom-test', '/', root), /filesystem root/u);
  assert.throws(() => validateStagePaths('nested/source', 'nested', root), /must not equal, contain, or be inside/u);
  assert.throws(() => validateStagePaths('nested/source', 'nested/source/out', root), /must not equal, contain, or be inside/u);
});

test('stage-sunnahcom validates all sources before replacing output and stages extras', t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'qhf-stage-run-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const sourceDir = path.join(root, 'SunnahCom-test');
  writeSnapshotSource(sourceDir);
  writeFileSync(path.join(sourceDir, 'convert.py'), 'print("ok")\n');
  const outputDir = path.join(root, 'release-sunnahcom');
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(path.join(outputDir, 'stale.txt'), 'old');

  const result = stageSunnahCom('SunnahCom-test', 'release-sunnahcom', { cwd: root, log: () => {} });
  assert.equal(result.files, 18);
  assert.equal(existsSync(path.join(outputDir, 'stale.txt')), false);
  assert.equal(readFileSync(path.join(outputDir, 'convert.py'), 'utf8'), 'print("ok")\n');
  assert.match(readFileSync(path.join(outputDir, 'bukhari.json'), 'utf8'), /hadithNumber/u);
});

test('stage-sunnahcom leaves an existing output untouched when a source file is missing', t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'qhf-stage-missing-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const sourceDir = path.join(root, 'SunnahCom-test');
  writeSnapshotSource(sourceDir, SUNNAHCOM_COLLECTIONS.slice(0, 3));
  const outputDir = path.join(root, 'release-sunnahcom');
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(path.join(outputDir, 'keep.txt'), 'keep');
  assert.throws(() => stageSunnahCom('SunnahCom-test', 'release-sunnahcom', { cwd: root, log: () => {} }), /Missing source file/u);
  assert.equal(readFileSync(path.join(outputDir, 'keep.txt'), 'utf8'), 'keep');
  assert.deepEqual(readdirSync(root).filter(name => name.startsWith('.release-sunnahcom.tmp-')), []);
});

test('build-sunnahcom-data converts a staged snapshot atomically and rejects malformed JSON', t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'qhf-sunnah-build-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const sourceDir = path.join(root, 'staged');
  writeStagedSnapshot(sourceDir);
  // Exercise an object-wrapped upstream shape as well.
  writeFileSync(path.join(sourceDir, 'bukhari.json'), JSON.stringify({ rows: [{ hadithNumber: '1', arabicText: 'AR', englishText: 'EN' }] }));
  assert.deepEqual(parseBuildSunnahComDataArgs(['--source', 'staged', '--out', 'out']), { source: 'staged', out: 'out', help: false });
  assert.throws(() => parseBuildSunnahComDataArgs(['--typo']), /Unknown option/u);

  const outDir = path.join(root, 'out');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, 'stale.txt'), 'old');
  const built = buildSunnahComData({ source: 'staged', out: 'out', cwd: root, log: () => {} });
  assert.equal(built.count, 17);
  assert.equal(existsSync(path.join(outDir, 'stale.txt')), false);
  const metadata = JSON.parse(readFileSync(path.join(outDir, 'metadata.json'), 'utf8'));
  assert.equal(Object.keys(metadata).length, 17);
  assert.equal(metadata.sunnahcom__bukhari.label, 'Sahih Al-Bukhari');
  const bundle = JSON.parse(gunzipSync(readFileSync(path.join(outDir, 'sunnahcom__bukhari.json.gz'))).toString('utf8'));
  assert.equal(bundle.version, 1);
  assert.equal(bundle.id, 'sunnahcom:bukhari');
  assert.equal(Array.isArray(bundle.parts.book.rows), true);

  writeFileSync(path.join(sourceDir, 'muslim.json'), '{not json');
  writeFileSync(path.join(outDir, 'keep.txt'), 'keep');
  assert.throws(() => buildSunnahComData({ source: 'staged', out: 'out', cwd: root, log: () => {} }), /not valid JSON/u);
  assert.equal(readFileSync(path.join(outDir, 'keep.txt'), 'utf8'), 'keep');
  assert.deepEqual(readdirSync(root).filter(name => name.startsWith('.out.tmp-')), []);
});
