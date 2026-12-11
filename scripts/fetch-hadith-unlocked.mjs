#!/usr/bin/env node
/*
 * Download every Hadith Unlocked book and stage it as a publishable dataset.
 *
 * Usage:
 *   node scripts/fetch-hadith-unlocked.mjs --dry-run
 *   node scripts/fetch-hadith-unlocked.mjs
 *   node scripts/fetch-hadith-unlocked.mjs --only adab,riyad --out Databases/hadith-unlocked
 *
 * Each book becomes `<out>/hadith-unlocked__<id>.json.gz` containing the plugin's
 * bundle envelope, plus a metadata.json for `scripts/publish-data.mjs`.
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { setDefaultResultOrder } from 'node:dns';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import {
  HADITH_UNLOCKED_COLLECTIONS,
  datasetKeyForCollection,
  datasetMetadataForCollection,
  gzipHadithUnlockedBook,
} from './tools/hadith-unlocked-datasets.mjs';

// Cloudflare's IPv6 path to hadithunlocked.com can stall mid-download; the
// IPv4 route is consistently fast, so prefer it for this bulk fetch.
setDefaultResultOrder('ipv4first');

const root = process.cwd();
const outDir = path.resolve(root, arg('out', 'Databases/hadith-unlocked'));
const metadataPath = path.resolve(root, arg('metadata', 'Databases/metadata-hadith-unlocked.json'));
const dryRun = has('dry-run');
const only = new Set(split(arg('only', '')));
const baseUrl = arg('base-url', 'https://hadithunlocked.com/api/v1/books');
const attempts = Number(arg('attempts', '5'));
const timeoutMs = Number(arg('timeout', '120000'));
const force = has('force');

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

async function download(url) {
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
      && bundle?.id === `hadith-unlocked:${collectionId}`
      && Array.isArray(bundle?.parts?.book?.entries)
      && bundle.parts.book.entries.length > 0;
  } catch {
    return false;
  }
}

const collections = HADITH_UNLOCKED_COLLECTIONS.filter(collection => !only.size || only.has(collection.id));
if (!collections.length) throw new Error('No Hadith Unlocked collections matched --only.');

if (!dryRun) mkdirSync(outDir, { recursive: true });
const metadata = {};
const written = [];
const failures = [];
let nextIndex = 0;
async function downloadOne(collection) {
  const key = datasetKeyForCollection(collection.id);
  const file = path.join(outDir, `${key}.json.gz`);
  metadata[key] = datasetMetadataForCollection(collection);
  // Resume an interrupted run instead of re-downloading books that already
  // contain a valid, non-empty payload.
  if (!force && !dryRun && usableDataset(file, collection.id)) {
    console.log(`Skipping ${collection.id} (already downloaded)`);
    written.push({ id: collection.id, skipped: true });
    return;
  }
  const url = `${baseUrl}/${encodeURIComponent(collection.id)}/download.json`;
  console.log(`Downloading ${collection.id}…`);
  const text = await download(url);
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new Error(`Hadith Unlocked book ${collection.id} is not valid JSON: ${error.message}`);
  }
  const gzip = gzipHadithUnlockedBook(collection.id, raw);
  if (!dryRun) writeFileSync(file, gzip);
  written.push({ id: collection.id, entries: raw.entries.length, bytes: gzip.byteLength });
  console.log(`  ${collection.id}: ${raw.entries.length} entries, ${(gzip.byteLength / 1024 / 1024).toFixed(1)} MB gzipped`);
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
const workerCount = Math.max(1, Math.min(Number(arg('concurrency', '4')), 8, collections.length));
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
