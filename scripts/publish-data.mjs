#!/usr/bin/env node
/*
 * Publish changed offline datasets and manifest.json to the rolling `data` release.
 *
 * Usage:
 *   node scripts/publish-data.mjs --files data --dry-run
 *   node scripts/publish-data.mjs --files data/new__book.json.gz,data/other__book.json.gz
 *   node scripts/publish-data.mjs --remove hadith-api__old__eng
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildDataManifest, formatDataManifest } from './tools/data-manifest-builder.mjs';
import { keyForDatasetFile, validatePublishInputs } from './tools/publish-inputs.mjs';
import { parseDataManifest } from '../dist-test/core/data-manifest.js';

const root = process.cwd();
const repo = arg('repo', 'AfzGit/Obsidian-Quran-Hadith-Fetcher');
const dryRun = has('dry-run');
const outPath = path.resolve(root, arg('out', 'release-data/manifest.json'));
const metadataPath = arg('metadata', '');
const now = arg('now', undefined);

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

function has(name) {
  return process.argv.includes(`--${name}`);
}

async function loadPrevious() {
  const response = await fetch(`https://github.com/${repo}/releases/download/data/manifest.json`);
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`Could not download the current manifest (HTTP ${response.status}).`);
  return parseDataManifest(await response.json());
}

function ensureRelease() {
  try {
    execFileSync('gh', ['release', 'view', 'data', '--repo', repo], { stdio: 'ignore' });
  } catch {
    execFileSync('gh', [
      'release', 'create', 'data',
      '--repo', repo,
      '--title', 'Offline database data',
      '--notes', 'Rolling offline database datasets and manifest. Do not edit this release manually.',
      '--latest=false',
    ], { stdio: 'inherit' });
  }
}

const inputs = validatePublishInputs(root, arg('files', ''), arg('remove', ''));
const previous = await loadPrevious();
const metadata = metadataPath && existsSync(metadataPath)
  ? JSON.parse(readFileSync(metadataPath, 'utf8'))
  : {};
if (metadata && typeof metadata !== 'object') throw new Error('Metadata must be a JSON object keyed by dataset ID.');

const datasetFiles = inputs.files.map(file => {
  const key = keyForDatasetFile(file);
  return {
    key,
    file,
    data: new Uint8Array(readFileSync(file)),
    ...(metadata[key] && typeof metadata[key] === 'object' ? { metadata: metadata[key] } : {}),
  };
});
const next = buildDataManifest({ files: datasetFiles, previous, removed: inputs.removed, now });
const changed = datasetFiles.filter(file => previous?.datasets[file.key]?.sha256 !== next.datasets[file.key]?.sha256);

console.log(`Manifest: ${Object.keys(next.datasets).length} dataset(s)`);
console.log(`  uploading: ${changed.length} changed file(s)`);
for (const file of changed) console.log(`    ${file.key}`);
console.log(`  unchanged: ${datasetFiles.length - changed.length}`);
console.log(`  removed: ${inputs.removed.length}`);

if (dryRun) {
  console.log('Dry run: no files or manifest uploaded.');
  process.exit(0);
}

mkdirSync(path.dirname(outPath), { recursive: true });
writeFileSync(outPath, formatDataManifest(next));
ensureRelease();
const uploads = [...changed.map(file => file.file), outPath];
execFileSync('gh', ['release', 'upload', 'data', ...uploads, '--clobber', '--repo', repo], { stdio: 'inherit' });
console.log(`Uploaded ${changed.length} dataset file(s) and ${path.relative(root, outPath)}.`);
