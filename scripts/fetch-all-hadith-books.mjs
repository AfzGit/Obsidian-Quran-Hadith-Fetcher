#!/usr/bin/env node
/*
 * Download every All Hadith Books collection and stage it as a publishable dataset.
 *
 * Usage:
 *   node scripts/fetch-all-hadith-books.mjs --dry-run
 *   node scripts/fetch-all-hadith-books.mjs
 *   node scripts/fetch-all-hadith-books.mjs --only bukhari,muslim --out Databases/all-hadith-books
 *
 * Each book becomes `<out>/all-hadith-books__<id>.json.gz` containing the plugin's
 * bundle envelope, plus a metadata.json for `scripts/publish-data.mjs`.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import {
  ALL_HADITH_BOOKS_COLLECTIONS,
  buildMuslimCrosswalk,
  datasetKeyForCollection,
  datasetMetadataForCollection,
  gzipAllHadithBooks,
} from './tools/all-hadith-books-datasets.mjs';

const root = process.cwd();
const outDir = path.resolve(root, arg('out', 'Databases/all-hadith-books'));
const metadataPath = path.resolve(root, arg('metadata', 'Databases/metadata-all-hadith-books.json'));
const dryRun = has('dry-run');
const only = new Set(split(arg('only', '')));
const baseUrl = arg('base-url', 'https://uthumany.github.io/all-hadith-books/api');
const attempts = Number(arg('attempts', '5'));
const timeoutMs = Number(arg('timeout', '180000'));
const force = has('force');
const crosswalkUrls = [
  'https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/eng-muslim.min.json',
  'https://raw.githubusercontent.com/fawazahmed0/hadith-api/1/editions/eng-muslim.min.json',
];

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

function has(name) {
  return process.argv.includes(`--${name}`);
}

function split(value) {
  return (value ?? '').split(/[,\n\r]+/u).map(item => item.trim()).filter(Boolean);
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function downloadText(url) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'quran-hadith-fetcher-dataset-builder' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.text();
    } catch (error) {
      lastError = error;
      if (attempt === attempts) break;
      const wait = Math.min(30_000, 2_000 * attempt);
      console.warn(`  retry ${attempt}/${attempts - 1} in ${wait}ms: ${error.message}`);
      await sleep(wait);
    }
  }
  throw lastError;
}

function usableDataset(file, collectionId) {
  if (!existsSync(file)) return false;
  try {
    const bundle = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8'));
    return bundle?.version === 1
      && bundle?.id === `all-hadith-books:${collectionId}`
      && Array.isArray(bundle?.parts?.book)
      && bundle.parts.book.length > 0
      && (collectionId !== 'muslim' || (bundle?.parts?.crosswalk && typeof bundle.parts.crosswalk === 'object'));
  } catch {
    return false;
  }
}

async function loadMuslimCrosswalk() {
  let lastError;
  for (const url of crosswalkUrls) {
    try {
      const text = await downloadText(url);
      let raw;
      try { raw = JSON.parse(text); }
      catch (error) { throw new Error(`Sahih Muslim reference metadata is not valid JSON: ${error.message}`); }
      const crosswalk = buildMuslimCrosswalk(raw);
      console.log(`  Sahih Muslim crosswalk: ${Object.keys(crosswalk).length} canonical references`);
      return crosswalk;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

const collections = ALL_HADITH_BOOKS_COLLECTIONS.filter(collection => !only.size || only.has(collection.id));
if (!collections.length) throw new Error('No All Hadith Books collections matched --only.');

if (!dryRun) mkdirSync(outDir, { recursive: true });
const metadata = {};
const written = [];
const failures = [];
let crosswalk;
if (collections.some(collection => collection.id === 'muslim') && (force || dryRun)) {
  console.log('Loading Sahih Muslim canonical crosswalk…');
  crosswalk = await loadMuslimCrosswalk();
}
let nextIndex = 0;

async function downloadOne(collection) {
  const key = datasetKeyForCollection(collection.id);
  const file = path.join(outDir, `${key}.json.gz`);
  metadata[key] = datasetMetadataForCollection(collection);
  if (!force && !dryRun && usableDataset(file, collection.id)) {
    console.log(`Skipping ${collection.id} (already downloaded)`);
    written.push({ id: collection.id, skipped: true });
    return;
  }
  if (collection.id === 'muslim' && !crosswalk) crosswalk = await loadMuslimCrosswalk();
  const url = `${baseUrl}/${encodeURIComponent(collection.slug)}.json`;
  console.log(`Downloading ${collection.id}…`);
  const text = await downloadText(url);
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new Error(`All Hadith Books book ${collection.id} is not valid JSON: ${error.message}`);
  }
  const gzip = gzipAllHadithBooks(collection.id, raw, crosswalk);
  if (!dryRun) writeFileSync(file, gzip);
  written.push({ id: collection.id, entries: raw.length, bytes: gzip.byteLength });
  console.log(`  ${collection.id}: ${raw.length} entries, ${(gzip.byteLength / 1024 / 1024).toFixed(1)} MB gzipped`);
}

async function worker() {
  while (nextIndex < collections.length) {
    const collection = collections[nextIndex++];
    try {
      await downloadOne(collection);
    } catch (error) {
      failures.push({ id: collection.id, message: error.message });
      console.error(`  ${collection.id} failed: ${error.message}`);
    }
  }
}

if (collections.some(collection => collection.id === 'muslim') && !force && !dryRun) {
  const file = path.join(outDir, `${datasetKeyForCollection('muslim')}.json.gz`);
  if (!usableDataset(file, 'muslim')) {
    console.log('Loading Sahih Muslim canonical crosswalk…');
    crosswalk = await loadMuslimCrosswalk();
  }
}

const workerCount = Math.max(1, Math.min(Number(arg('concurrency', '3')), 6, collections.length));
console.log(`Downloading ${collections.length} book(s) with concurrency ${workerCount}…`);
await Promise.all(Array.from({ length: workerCount }, () => worker()));
if (failures.length) {
  console.error(`${failures.length} book(s) failed: ${failures.map(item => item.id).join(', ')}`);
  console.error('Re-run the script to resume; successful downloads are kept.');
  process.exitCode = 1;
}

if (!dryRun) {
  mkdirSync(path.dirname(metadataPath), { recursive: true });
  writeFileSync(metadataPath, `${JSON.stringify(metadata, null, 2)}\n`);
}
console.log(`${dryRun ? 'Would write' : 'Wrote'} ${written.length} dataset(s) to ${outDir}`);
if (!dryRun) console.log(`Metadata: ${metadataPath}`);
