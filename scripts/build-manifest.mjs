#!/usr/bin/env node
/*
 * Build a deterministic manifest.json for the rolling `data` release.
 *
 * Usage:
 *   node scripts/build-manifest.mjs --files data --previous manifest.json --out manifest.json
 *   node scripts/build-manifest.mjs --files a.json.gz,b.json.gz --remove old__dataset --dry-run
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildDataManifest, formatDataManifest, assertNoOverlappingDatasets, isPlainObject, readJsonObjectFile } from './tools/data-manifest-builder.mjs';
import { keyForDatasetFile, validatePublishInputs } from './tools/publish-inputs.mjs';
import { parseDataManifest } from '../dist-test/core/data-manifest.js';

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

function has(name) {
  return process.argv.includes(`--${name}`);
}

const root = process.cwd();
const previousPath = arg('previous', '');
const outPath = arg('out', 'data-manifest.json');
const metadataPath = arg('metadata', '');
const now = arg('now', undefined);
const dryRun = has('dry-run');

const inputs = validatePublishInputs(root, arg('files', ''), arg('remove', ''));
assertNoOverlappingDatasets(inputs.files.map(file => keyForDatasetFile(file)), inputs.removed);
// An explicitly supplied path must exist; only an omitted `--previous` is optional.
const previous = previousPath
  ? parseDataManifest(readJsonObjectFile(previousPath, 'previous manifest'))
  : undefined;
const metadata = metadataPath ? readJsonObjectFile(metadataPath, 'metadata') : {};

const files = inputs.files.map(file => {
  const key = keyForDatasetFile(file);
  const supplied = metadata[key];
  return {
    key,
    data: new Uint8Array(readFileSync(file)),
    ...(isPlainObject(supplied) ? { metadata: supplied } : {}),
  };
});

const next = buildDataManifest({ files, previous, removed: inputs.removed, now });
const text = formatDataManifest(next);
if (!dryRun) writeFileSync(outPath, text);

const previousDatasets = previous?.datasets ?? {};
const added = [];
const updated = [];
const unchanged = [];
for (const [key, entry] of Object.entries(next.datasets)) {
  const old = previousDatasets[key];
  if (!old) added.push(key);
  else if (old.sha256 !== entry.sha256) updated.push(key);
  else if (!old.removed && entry.removed) continue;
  else unchanged.push(key);
}
const removed = Object.entries(next.datasets).filter(([key, entry]) => entry.removed && !previousDatasets[key]?.removed).map(([key]) => key);

console.log(`Manifest: ${Object.keys(next.datasets).length} dataset(s)`);
console.log(`  added: ${added.length}${added.length ? ` (${added.join(', ')})` : ''}`);
console.log(`  updated: ${updated.length}${updated.length ? ` (${updated.join(', ')})` : ''}`);
console.log(`  unchanged: ${unchanged.length}`);
console.log(`  removed: ${removed.length}${removed.length ? ` (${removed.join(', ')})` : ''}`);
console.log(dryRun ? 'Dry run: manifest not written.' : `Wrote ${path.relative(root, outPath)}.`);
