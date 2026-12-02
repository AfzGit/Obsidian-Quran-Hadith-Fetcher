#!/usr/bin/env node
/*
 * Convert the legacy flat database-backup assets into gzipped data-release assets
 * plus a metadata.json for the manifest builder.
 *
 * Usage:
 *   node scripts/prepare-data-assets.mjs --source Databases --out data
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { parseDatabaseBackupIndex } from '../dist-test/core/database-backup.js';
import { dataManifestKeyForDatabaseId } from '../dist-test/core/data-manifest.js';

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const root = process.cwd();
const source = path.resolve(root, arg('source', 'Databases'));
const out = path.resolve(root, arg('out', 'data'));
const indexPath = path.join(source, 'index.json');
if (!existsSync(indexPath)) throw new Error(`Missing legacy backup index: ${indexPath}`);

const index = parseDatabaseBackupIndex(JSON.parse(readFileSync(indexPath, 'utf8')));
mkdirSync(out, { recursive: true });
const metadata = {};
let count = 0;
for (const entry of index.databases) {
  const input = path.join(source, entry.file);
  if (!existsSync(input)) {
    console.warn(`Skipping missing legacy asset: ${entry.file}`);
    continue;
  }
  const key = dataManifestKeyForDatabaseId(entry.id);
  const data = readFileSync(input);
  JSON.parse(data.toString('utf8'));
  writeFileSync(path.join(out, `${key}.json.gz`), gzipSync(data, { level: 9 }));
  metadata[key] = {
    providerId: entry.providerId,
    kind: entry.kind,
    label: entry.label,
    description: entry.description,
    ...(entry.category ? { category: entry.category } : {}),
    ...(entry.categories ? { categories: entry.categories } : {}),
    ...(entry.languages ? { languages: entry.languages } : {}),
  };
  count++;
}
writeFileSync(path.join(out, 'metadata.json'), `${JSON.stringify(metadata, null, 2)}\n`);
console.log(`Wrote ${count} gzipped dataset(s) and metadata.json to ${path.relative(root, out)}.`);
