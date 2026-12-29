#!/usr/bin/env node
/*
 * Publish changed offline datasets and manifest.json to the rolling `data` release.
 *
 * Usage:
 *   npm run data:publish -- --files data --dry-run
 *   npm run data:publish -- --tag data-tanzil --files tmp/tanzil-data --metadata tmp/tanzil-data/metadata.json
 *   npm run data:publish -- --files data/new__book.json.gz,data/other__book.json.gz
 *   npm run data:publish -- --remove hadith-api__old__eng
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCliOptions } from './tools/cli-args.mjs';
import { assertNoOverlappingDatasets, buildDataManifest, formatDataManifest, readJsonObjectFile, summarizeManifestChanges } from './tools/data-manifest-builder.mjs';
import { keyForDatasetFile, validatePublishInputs } from './tools/publish-inputs.mjs';
import { loadPreviousDataManifest } from './tools/publish-data-remote.mjs';

const DEFAULT_REPO = 'AfzGit/Obsidian-Quran-Hadith-Fetcher';
const ALLOWED_TAGS = new Set(['data', 'data-tanzil']);
const USAGE = `Publish offline datasets and manifest.json to a published data release.

Usage:
  npm run data:publish -- --files <dir|file,...> [options]
  node scripts/publish-data.mjs --files <dir|file,...> [options]

Options:
  --tag <tag>              Release tag: data (default) or data-tanzil.
  --repo <owner/name>      GitHub repository (default: ${DEFAULT_REPO}).
  --files <input>          Dataset directory or comma/newline-separated .json.gz paths.
  --remove <ids>           Comma/newline-separated dataset IDs to mark removed (tombstones).
  --metadata <path>        Optional metadata.json. Omit if not needed; if supplied it must exist.
  --out <path>             Local manifest output path (default: release-data[/<tag>]/manifest.json).
  --now <iso-date>         Override the manifest timestamp.
  --allow-new-manifest     Allow starting a new manifest when the release exists without manifest.json.
  --dry-run                Validate and print added/updated/unchanged/removed counts without uploading.
  --help, -h               Show this help.

The npm script compiles dist-test first. Running this script directly requires
the compiled files under dist-test/ (run "npm run clean:test && npx tsc -p tsconfig.test.json").
`;

export function parsePublishDataArgs(argv) {
  const cli = parseCliOptions(argv, {
    usage: USAGE,
    options: {
      repo: { type: 'string' },
      tag: { type: 'string' },
      files: { type: 'string', allowEmpty: true },
      remove: { type: 'string', allowEmpty: true },
      metadata: { type: 'string' },
      out: { type: 'string' },
      now: { type: 'string' },
      'allow-new-manifest': { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      help: { type: 'boolean', alias: 'h' },
    },
  });
  const repo = cli.repo ?? DEFAULT_REPO;
  if (!/^[^/\s]+\/[^/\s]+$/u.test(repo)) {
    throw new Error(`--repo must be OWNER/REPO, got: ${repo}`);
  }
  const tag = cli.tag ?? 'data';
  if (!ALLOWED_TAGS.has(tag)) {
    throw new Error(`--tag must be one of: ${[...ALLOWED_TAGS].join(', ')} (got: ${tag})`);
  }
  const files = cli.files ?? '';
  const remove = cli.remove ?? '';
  if (!cli.help && !files.trim() && !remove.trim()) {
    throw new Error('Provide --files, --remove, or both.');
  }
  return {
    repo,
    tag,
    files,
    remove,
    metadata: cli.metadata,
    out: cli.out,
    now: cli.now,
    allowNewManifest: cli['allow-new-manifest'],
    dryRun: cli['dry-run'],
    help: cli.help,
  };
}

async function loadParseDataManifest(root) {
  const compiled = path.join(root, 'dist-test/core/data-manifest.js');
  if (!existsSync(compiled)) {
    throw new Error(
      `Compiled test sources are missing (${path.relative(root, compiled) || compiled}). ` +
      'Use "npm run data:publish -- ..." (which compiles first), or run ' +
      '"npm run clean:test && npx tsc -p tsconfig.test.json" before invoking scripts/publish-data.mjs directly.',
    );
  }
  return (await import('../dist-test/core/data-manifest.js')).parseDataManifest;
}

function ensureRelease(repo, tag) {
  try {
    execFileSync('gh', ['release', 'view', tag, '--repo', repo], { stdio: 'ignore' });
  } catch {
    execFileSync('gh', [
      'release', 'create', tag,
      '--repo', repo,
      '--title', 'Offline database data',
      '--notes', 'Rolling offline database datasets and manifest. Do not edit this release manually.',
      '--latest=false',
    ], { stdio: 'inherit' });
  }
}

async function main(argv = process.argv.slice(2)) {
  const options = parsePublishDataArgs(argv);
  if (options.help) {
    console.log(USAGE);
    return;
  }
  const root = process.cwd();
  const parseDataManifest = await loadParseDataManifest(root);
  const outPath = path.resolve(
    root,
    options.out ?? (options.tag === 'data' ? 'release-data/manifest.json' : `release-data/${options.tag}/manifest.json`),
  );
  // Validate local inputs before any network work so a typo fails without network access.
  const inputs = validatePublishInputs(root, options.files, options.remove);
  assertNoOverlappingDatasets(inputs.files.map(file => keyForDatasetFile(file)), inputs.removed);
  const metadata = options.metadata ? readJsonObjectFile(options.metadata, 'metadata') : {};
  const previous = await loadPreviousDataManifest({
    repo: options.repo,
    tag: options.tag,
    allowNewManifest: options.allowNewManifest,
    parseManifest: parseDataManifest,
  });

  const datasetFiles = inputs.files.map(file => {
    const key = keyForDatasetFile(file);
    return {
      key,
      // The release asset name, not the local path: the manifest builder only
      // accepts a bare safe file name.
      file: path.basename(file),
      path: file,
      data: new Uint8Array(readFileSync(file)),
      ...(Object.hasOwn(metadata, key) ? { metadata: metadata[key] } : {}),
    };
  });
  const next = buildDataManifest({ files: datasetFiles, previous, removed: inputs.removed, now: options.now });
  const summary = summarizeManifestChanges(previous, next);
  const changed = datasetFiles.filter(file => previous?.datasets[file.key]?.sha256 !== next.datasets[file.key]?.sha256);

  console.log(`Manifest: ${Object.keys(next.datasets).length} dataset(s)`);
  console.log(`  added: ${summary.added.length}${summary.added.length ? ` (${summary.added.join(', ')})` : ''}`);
  console.log(`  updated: ${summary.updated.length}${summary.updated.length ? ` (${summary.updated.join(', ')})` : ''}`);
  console.log(`  unchanged: ${summary.unchanged.length}`);
  console.log(`  removed: ${summary.removed.length}${summary.removed.length ? ` (${summary.removed.join(', ')})` : ''}`);
  console.log(`  uploading: ${changed.length} changed file(s)`);
  for (const file of changed) console.log(`    ${file.key}`);

  if (options.dryRun) {
    console.log('Dry run: no files or manifest uploaded.');
    return;
  }

  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, formatDataManifest(next));
  ensureRelease(options.repo, options.tag);
  if (changed.length > 0) {
    execFileSync('gh', ['release', 'upload', options.tag, ...changed.map(file => file.path), '--clobber', '--repo', options.repo], { stdio: 'inherit' });
  }
  // Upload the manifest last so clients cannot see a manifest before its assets exist.
  execFileSync('gh', ['release', 'upload', options.tag, outPath, '--clobber', '--repo', options.repo], { stdio: 'inherit' });
  console.log(`Uploaded ${changed.length} dataset file(s), then ${path.relative(root, outPath)}.`);
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
const currentPath = fileURLToPath(import.meta.url);
if (invokedPath && invokedPath === currentPath) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
