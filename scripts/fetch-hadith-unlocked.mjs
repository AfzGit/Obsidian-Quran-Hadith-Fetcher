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
import { fileURLToPath } from 'node:url';
import { assertKnownOnlyIds, parseCliOptions, parseIdList, parsePositiveInteger } from './tools/cli-args.mjs';
import {
  HADITH_UNLOCKED_COLLECTIONS,
  datasetKeyForCollection,
  datasetMetadataForCollection,
  gzipHadithUnlockedBook,
} from './tools/hadith-unlocked-datasets.mjs';

const USAGE = `Download and stage Hadith Unlocked collections.

Usage:
  node scripts/fetch-hadith-unlocked.mjs [options]

Options:
  --out <dir>          Output directory (default: Databases/hadith-unlocked).
  --metadata <path>    Metadata output path (default: Databases/metadata-hadith-unlocked.json).
  --only <ids>         Comma/newline-separated collection IDs; unknown IDs are rejected.
  --base-url <url>     Base API URL (default: https://hadithunlocked.com/api/v1/books).
  --attempts <n>       Download attempts per request (positive integer, default: 5).
  --timeout <ms>       Request timeout in milliseconds (positive integer, default: 120000).
  --concurrency <n>    Parallel downloads, 1-8 (default: 4).
  --force              Re-download books even when a valid dataset already exists.
  --dry-run            Validate and download in memory without writing files.
  --help, -h           Show this help.
`;

export function parseFetchHadithUnlockedArgs(argv) {
  const cli = parseCliOptions(argv, {
    usage: USAGE,
    options: {
      out: { type: 'string' },
      metadata: { type: 'string' },
      only: { type: 'string', allowEmpty: true },
      'base-url': { type: 'string' },
      attempts: { type: 'string' },
      timeout: { type: 'string' },
      concurrency: { type: 'string' },
      force: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      help: { type: 'boolean', alias: 'h' },
    },
  });
  const onlyIds = parseIdList(cli.only);
  assertKnownOnlyIds(onlyIds, HADITH_UNLOCKED_COLLECTIONS.map(collection => collection.id), 'collection');
  return {
    out: cli.out ?? 'Databases/hadith-unlocked',
    metadata: cli.metadata ?? 'Databases/metadata-hadith-unlocked.json',
    dryRun: cli['dry-run'],
    only: new Set(onlyIds),
    baseUrl: cli['base-url'] ?? 'https://hadithunlocked.com/api/v1/books',
    attempts: parsePositiveInteger(cli.attempts ?? '5', 'attempts'),
    timeoutMs: parsePositiveInteger(cli.timeout ?? '120000', 'timeout'),
    concurrency: parsePositiveInteger(cli.concurrency ?? '4', 'concurrency', { max: 8 }),
    force: cli.force,
    help: cli.help,
  };
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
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

async function main(argv = process.argv.slice(2)) {
  const options = parseFetchHadithUnlockedArgs(argv);
  if (options.help) {
    console.log(USAGE);
    return;
  }
  // Cloudflare's IPv6 path to hadithunlocked.com can stall mid-download; the
  // IPv4 route is consistently fast, so prefer it for this bulk fetch.
  setDefaultResultOrder('ipv4first');

  const root = process.cwd();
  const outDir = path.resolve(root, options.out);
  const metadataPath = path.resolve(root, options.metadata);
  const dryRun = options.dryRun;
  const only = options.only;
  const baseUrl = options.baseUrl;
  const attempts = options.attempts;
  const timeoutMs = options.timeoutMs;
  const force = options.force;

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
  const workerCount = Math.min(options.concurrency, collections.length);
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
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
const currentPath = fileURLToPath(import.meta.url);
if (invokedPath && invokedPath === currentPath) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
