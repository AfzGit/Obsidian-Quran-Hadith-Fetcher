#!/usr/bin/env node
/*
 * Build a deterministic manifest.json for the rolling `data` release.
 *
 * Usage:
 *   npm run manifest:build -- --files data --out manifest.json
 *   npm run manifest:build -- --files a.json.gz,b.json.gz --remove old__dataset --dry-run
 *   node scripts/build-manifest.mjs --files data --previous manifest.json --out manifest.json
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCliOptions } from './tools/cli-args.mjs';
import { assertNoOverlappingDatasets, buildDataManifest, formatDataManifest, readJsonObjectFile, summarizeManifestChanges } from './tools/data-manifest-builder.mjs';
import { keyForDatasetFile, validatePublishInputs } from './tools/publish-inputs.mjs';

const USAGE = `Build a deterministic manifest for the rolling data release.

Usage:
  npm run manifest:build -- --files <dir|file,...> [--out manifest.json]
  node scripts/build-manifest.mjs --files <dir|file,...> [options]

Options:
  --files <input>      Dataset directory or comma/newline-separated .json.gz paths (required unless using --remove only).
  --remove <ids>       Comma/newline-separated dataset IDs to mark removed (tombstones).
  --previous <path>    Previous manifest.json. Omit on the first publish; if supplied it must exist.
  --metadata <path>    Optional metadata.json. Omit if not needed; if supplied it must exist.
  --out <path>         Output manifest path (default: data-manifest.json).
  --now <iso-date>     Override the manifest timestamp (for deterministic builds/tests).
  --dry-run            Print the summary without writing the manifest file.
  --help, -h           Show this help.

The npm script compiles dist-test first. Running this script directly requires
the compiled files under dist-test/ (run "npm run clean:test && npx tsc -p tsconfig.test.json").
`;

export function parseBuildManifestArgs(argv) {
  const cli = parseCliOptions(argv, {
    usage: USAGE,
    options: {
      files: { type: 'string', allowEmpty: true },
      remove: { type: 'string', allowEmpty: true },
      previous: { type: 'string' },
      metadata: { type: 'string' },
      out: { type: 'string' },
      now: { type: 'string' },
      'dry-run': { type: 'boolean' },
      help: { type: 'boolean', alias: 'h' },
    },
  });
  const files = cli.files ?? '';
  const remove = cli.remove ?? '';
  if (!cli.help && !files.trim() && !remove.trim()) {
    throw new Error('Provide --files, --remove, or both.');
  }
  return {
    files,
    remove,
    previous: cli.previous,
    metadata: cli.metadata,
    out: cli.out ?? 'data-manifest.json',
    now: cli.now,
    dryRun: cli['dry-run'],
    help: cli.help,
  };
}

async function loadParseDataManifest(root) {
  const compiled = path.join(root, 'dist-test/core/data-manifest.js');
  if (!existsSync(compiled)) {
    throw new Error(
      `Compiled test sources are missing (${path.relative(root, compiled) || compiled}). ` +
      'Use "npm run manifest:build -- ..." (which compiles first), or run ' +
      '"npm run clean:test && npx tsc -p tsconfig.test.json" before invoking scripts/build-manifest.mjs directly.',
    );
  }
  return (await import('../dist-test/core/data-manifest.js')).parseDataManifest;
}

async function main(argv = process.argv.slice(2)) {
  const options = parseBuildManifestArgs(argv);
  if (options.help) {
    console.log(USAGE);
    return;
  }
  const root = process.cwd();
  const parseDataManifest = await loadParseDataManifest(root);
  const inputs = validatePublishInputs(root, options.files, options.remove);
  assertNoOverlappingDatasets(inputs.files.map(file => keyForDatasetFile(file)), inputs.removed);
  // An explicitly supplied path must exist; only an omitted optional path is allowed.
  const previous = options.previous
    ? parseDataManifest(readJsonObjectFile(options.previous, 'previous manifest'))
    : undefined;
  const metadata = options.metadata ? readJsonObjectFile(options.metadata, 'metadata') : {};

  const files = inputs.files.map(file => {
    const key = keyForDatasetFile(file);
    return {
      key,
      data: new Uint8Array(readFileSync(file)),
      ...(Object.hasOwn(metadata, key) ? { metadata: metadata[key] } : {}),
    };
  });

  const next = buildDataManifest({ files, previous, removed: inputs.removed, now: options.now });
  const text = formatDataManifest(next);
  if (!options.dryRun) writeFileSync(options.out, text);

  const summary = summarizeManifestChanges(previous, next);
  console.log(`Manifest: ${Object.keys(next.datasets).length} dataset(s)`);
  console.log(`  added: ${summary.added.length}${summary.added.length ? ` (${summary.added.join(', ')})` : ''}`);
  console.log(`  updated: ${summary.updated.length}${summary.updated.length ? ` (${summary.updated.join(', ')})` : ''}`);
  console.log(`  unchanged: ${summary.unchanged.length}`);
  console.log(`  removed: ${summary.removed.length}${summary.removed.length ? ` (${summary.removed.join(', ')})` : ''}`);
  console.log(options.dryRun ? 'Dry run: manifest not written.' : `Wrote ${path.relative(root, options.out)}.`);
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
const currentPath = fileURLToPath(import.meta.url);
if (invokedPath && invokedPath === currentPath) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
