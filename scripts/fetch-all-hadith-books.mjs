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
import { fileURLToPath } from 'node:url';
import { assertKnownOnlyIds, parseCliOptions, parseIdList, parsePositiveInteger } from './tools/cli-args.mjs';
import {
  ALL_HADITH_BOOKS_COLLECTIONS,
  buildMuslimCrosswalk,
  datasetKeyForCollection,
  datasetMetadataForCollection,
  gzipAllHadithBooks,
} from './tools/all-hadith-books-datasets.mjs';

const USAGE = `Download and stage All Hadith Books collections.

Usage:
  node scripts/fetch-all-hadith-books.mjs [options]

Options:
  --out <dir>          Output directory (default: Databases/all-hadith-books).
  --metadata <path>    Metadata output path (default: Databases/metadata-all-hadith-books.json).
  --only <ids>         Comma/newline-separated collection IDs; unknown IDs are rejected.
  --base-url <url>     Base API URL (default: https://uthumany.github.io/all-hadith-books/api).
  --attempts <n>       Download attempts per request (positive integer, default: 5).
  --timeout <ms>       Request timeout in milliseconds (positive integer, default: 180000).
  --concurrency <n>    Parallel downloads, 1-6 (default: 3).
  --force              Re-download books even when a valid dataset already exists.
  --dry-run            Validate and download in memory without writing files.
  --help, -h           Show this help.
`;

export function parseFetchAllHadithBooksArgs(argv) {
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
  assertKnownOnlyIds(onlyIds, ALL_HADITH_BOOKS_COLLECTIONS.map(collection => collection.id), 'collection');
  return {
    out: cli.out ?? 'Databases/all-hadith-books',
    metadata: cli.metadata ?? 'Databases/metadata-all-hadith-books.json',
    dryRun: cli['dry-run'],
    only: new Set(onlyIds),
    baseUrl: cli['base-url'] ?? 'https://uthumany.github.io/all-hadith-books/api',
    attempts: parsePositiveInteger(cli.attempts ?? '5', 'attempts'),
    timeoutMs: parsePositiveInteger(cli.timeout ?? '180000', 'timeout'),
    concurrency: parsePositiveInteger(cli.concurrency ?? '3', 'concurrency', { max: 6 }),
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
      && bundle?.id === `all-hadith-books:${collectionId}`
      && Array.isArray(bundle?.parts?.book)
      && bundle.parts.book.length > 0
      && (collectionId !== 'muslim' || (bundle?.parts?.crosswalk && typeof bundle.parts.crosswalk === 'object'));
  } catch {
    return false;
  }
}

async function main(argv = process.argv.slice(2)) {
  const options = parseFetchAllHadithBooksArgs(argv);
  if (options.help) {
    console.log(USAGE);
    return;
  }
  const root = process.cwd();
  const outDir = path.resolve(root, options.out);
  const metadataPath = path.resolve(root, options.metadata);
  const dryRun = options.dryRun;
  const only = options.only;
  const baseUrl = options.baseUrl;
  const attempts = options.attempts;
  const timeoutMs = options.timeoutMs;
  const force = options.force;
  const crosswalkUrls = [
    'https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/eng-muslim.min.json',
    'https://raw.githubusercontent.com/fawazahmed0/hadith-api/1/editions/eng-muslim.min.json',
  ];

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
