#!/usr/bin/env node
/*
 * Convert the staged Sunnah.com snapshot export into publishable offline
 * dataset bundles matching `src/providers/sunnahcom/provider.ts`.
 *
 * Usage:
 *   node scripts/stage-sunnahcom.mjs SunnahCom-2026-12-01
 *   node scripts/build-sunnahcom-data.mjs --source release-sunnahcom --out tmp/sunnahcom-data
 *   npm run data:publish -- --files tmp/sunnahcom-data --metadata tmp/sunnahcom-data/metadata.json --dry-run
 *
 * Outputs:
 *   sunnahcom__<collection>.json.gz and metadata.json, keyed by the publish
 *   manifest dataset key for `scripts/publish-data.mjs --metadata`.
 */
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCliOptions } from './tools/cli-args.mjs';
import { isSameOrAncestor, makeStagingDirectory, replaceDirectory } from './tools/atomic-output.mjs';
import {
  SUNNAHCOM_COLLECTIONS,
  buildSunnahComMetadataEntries,
  datasetKeyForCollection,
  gzipSunnahComBook,
} from './tools/sunnahcom-datasets.mjs';

const USAGE = `Convert a staged Sunnah.com snapshot into offline dataset bundles.

Usage:
  node scripts/build-sunnahcom-data.mjs [--source release-sunnahcom] [--out tmp/sunnahcom-data]

Options:
  --source <dir>   Directory produced by scripts/stage-sunnahcom.mjs (default: release-sunnahcom).
  --out <dir>      Output directory (default: tmp/sunnahcom-data).
  --help, -h       Show this help.

Outputs sunnahcom__<collection>.json.gz for all 17 collections plus metadata.json
for scripts/publish-data.mjs.
`;

export function parseBuildSunnahComDataArgs(argv) {
  const cli = parseCliOptions(argv, {
    usage: USAGE,
    options: {
      source: { type: 'string' },
      out: { type: 'string' },
      help: { type: 'boolean', alias: 'h' },
    },
  });
  return {
    source: cli.source ?? 'release-sunnahcom',
    out: cli.out ?? 'tmp/sunnahcom-data',
    help: cli.help,
  };
}

export function buildSunnahComData({ source = 'release-sunnahcom', out = 'tmp/sunnahcom-data', cwd = process.cwd(), log = console.log } = {}) {
  const root = path.resolve(cwd);
  const sourceDir = path.resolve(root, source);
  const outDir = path.resolve(root, out);
  const filesystemRoot = path.parse(outDir).root;
  if (outDir === filesystemRoot) throw new Error('Refusing to use the filesystem root as the output directory.');
  if (outDir === root) throw new Error('Refusing to use the working directory as the output directory.');
  if (!isSameOrAncestor(root, outDir)) throw new Error(`Output directory must be inside the working directory: ${out}`);
  if (!existsSync(sourceDir) || !statSync(sourceDir).isDirectory()) {
    throw new Error(`Staged Sunnah.com snapshot directory not found: ${source}`);
  }
  if (isSameOrAncestor(outDir, sourceDir) || isSameOrAncestor(sourceDir, outDir)) {
    throw new Error('Output directory must not overlap the staged snapshot source directory.');
  }

  const sources = SUNNAHCOM_COLLECTIONS.map(collection => {
    const filePath = path.join(sourceDir, collection.file);
    if (!existsSync(filePath) || !statSync(filePath).isFile()) {
      throw new Error(`Missing staged snapshot file for ${collection.id}: ${collection.file}`);
    }
    return { collection, filePath };
  });

  const stagingDir = makeStagingDirectory(outDir);
  let totalBytes = 0;
  try {
    const metadataEntries = buildSunnahComMetadataEntries();
    for (const { collection, filePath } of sources) {
      let raw;
      try {
        raw = JSON.parse(readFileSync(filePath, 'utf8'));
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`Staged snapshot file ${collection.file} is not valid JSON: ${detail}`);
      }
      const bytes = gzipSunnahComBook(collection.id, raw);
      const key = datasetKeyForCollection(collection.id);
      writeFileSync(path.join(stagingDir, `${key}.json.gz`), bytes);
      totalBytes += bytes.length;
      log(`${key}.json.gz <- ${collection.file} (${(bytes.length / 1024 / 1024).toFixed(1)} MB)`);
    }
    writeFileSync(path.join(stagingDir, 'metadata.json'), `${JSON.stringify(metadataEntries, null, 2)}\n`, 'utf8');
    replaceDirectory(stagingDir, outDir);
    log(`Built ${sources.length} dataset(s) in ${outDir} (${(totalBytes / (1024 * 1024)).toFixed(2)} MiB).`);
    return { outDir, count: sources.length, totalBytes };
  } catch (error) {
    rmSync(stagingDir, { recursive: true, force: true });
    throw error;
  }
}

async function main(argv = process.argv.slice(2)) {
  const options = parseBuildSunnahComDataArgs(argv);
  if (options.help) {
    console.log(USAGE);
    return;
  }
  buildSunnahComData({ source: options.source, out: options.out });
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
const currentPath = fileURLToPath(import.meta.url);
if (invokedPath && invokedPath === currentPath) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
