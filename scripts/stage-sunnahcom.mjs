#!/usr/bin/env node
import { copyFileSync, existsSync, linkSync, lstatSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isSameOrAncestor, makeStagingDirectory, replaceDirectory } from './tools/atomic-output.mjs';
import { SUNNAHCOM_COLLECTIONS } from './tools/sunnahcom-datasets.mjs';

/**
 * Stage the dated Sunnah.com export under the stable release asset names used by
 * src/providers/sunnahcom/provider.ts. GitHub sanitizes spaces and apostrophes in
 * uploaded asset names, so the provider must not depend on the source file names.
 *
 * Usage: node scripts/stage-sunnahcom.mjs SunnahCom-2026-12-01 [outputDir]
 */
const USAGE = `Stage a dated Sunnah.com snapshot export under stable release asset names.

Usage:
  node scripts/stage-sunnahcom.mjs [sourceDir] [outputDir]

Defaults:
  sourceDir   SunnahCom-2026-12-01
  outputDir   release-sunnahcom

The output directory must be inside the current working directory, must not
overlap the source directory, and is replaced only after every source file has
been validated.
`;

export function parseStageSunnahComArgs(argv) {
  if (argv.includes('--help') || argv.includes('-h')) return { help: true };
  const positional = [];
  for (const arg of argv) {
    if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}\n\n${USAGE}`);
    positional.push(arg);
  }
  if (positional.length > 2) throw new Error(`Too many arguments.\n\n${USAGE}`);
  return {
    source: positional[0] ?? 'SunnahCom-2026-12-01',
    output: positional[1] ?? 'release-sunnahcom',
    help: false,
  };
}

export function validateStagePaths(sourceInput, outputInput, cwd = process.cwd()) {
  const root = path.resolve(cwd);
  const sourceDir = path.resolve(root, sourceInput);
  const outputDir = path.resolve(root, outputInput);
  const filesystemRoot = path.parse(outputDir).root;
  if (outputDir === filesystemRoot) throw new Error('Refusing to use the filesystem root as the output directory.');
  if (outputDir === root) throw new Error('Refusing to use the working directory as the output directory.');
  if (!isSameOrAncestor(root, outputDir)) {
    throw new Error(`Output directory must be inside the working directory: ${outputInput}`);
  }
  if (!existsSync(sourceDir) || !statSync(sourceDir).isDirectory()) {
    throw new Error(`Source directory not found: ${sourceInput}`);
  }
  const realRoot = realpathSync(root);
  const realSource = realpathSync(sourceDir);
  if (isSameOrAncestor(outputDir, sourceDir) || isSameOrAncestor(sourceDir, outputDir)
    || isSameOrAncestor(path.resolve(outputDir), realSource)) {
    throw new Error('Output directory must not equal, contain, or be inside the source directory.');
  }
  if (existsSync(outputDir)) {
    if (lstatSync(outputDir).isSymbolicLink()) throw new Error(`Output directory must not be a symbolic link: ${outputInput}`);
    const realOutput = realpathSync(outputDir);
    if (!isSameOrAncestor(realRoot, realOutput)) throw new Error(`Output directory resolves outside the working directory: ${outputInput}`);
    if (isSameOrAncestor(realOutput, realSource) || isSameOrAncestor(realSource, realOutput)) {
      throw new Error('Output directory must not overlap the source directory.');
    }
  } else {
    let ancestor = path.dirname(outputDir);
    while (!existsSync(ancestor)) ancestor = path.dirname(ancestor);
    if (!isSameOrAncestor(realRoot, realpathSync(ancestor))) {
      throw new Error(`Output directory resolves outside the working directory: ${outputInput}`);
    }
  }
  return { root, sourceDir, outputDir };
}

export function buildStagePlan(sourceDir) {
  const mappedSources = new Set(SUNNAHCOM_COLLECTIONS.map(collection => collection.sourceFile));
  const plan = [];
  const seenTargets = new Set();
  const add = (target, sourcePath, sourceLabel) => {
    if (seenTargets.has(target)) throw new Error(`Duplicate staged target file: ${target}`);
    seenTargets.add(target);
    plan.push({ target, sourcePath, sourceLabel });
  };
  for (const collection of SUNNAHCOM_COLLECTIONS) {
    const sourcePath = path.join(sourceDir, collection.sourceFile);
    if (!existsSync(sourcePath) || !statSync(sourcePath).isFile()) {
      throw new Error(`Missing source file: ${collection.sourceFile}`);
    }
    add(collection.file, sourcePath, collection.sourceFile);
  }
  // Validate and plan every other snapshot file before touching the output.
  for (const entry of readdirSync(sourceDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isFile() || mappedSources.has(entry.name)) continue;
    add(entry.name, path.join(sourceDir, entry.name), entry.name);
  }
  return plan;
}

export function stageSunnahCom(sourceInput = 'SunnahCom-2026-12-01', outputInput = 'release-sunnahcom', { cwd = process.cwd(), log = console.log } = {}) {
  const { sourceDir, outputDir } = validateStagePaths(sourceInput, outputInput, cwd);
  const plan = buildStagePlan(sourceDir);
  const stagingDir = makeStagingDirectory(outputDir);
  try {
    for (const item of plan) {
      const targetPath = path.join(stagingDir, item.target);
      try { linkSync(item.sourcePath, targetPath); }
      catch { copyFileSync(item.sourcePath, targetPath); }
      log(`${item.target} <- ${item.sourceLabel}`);
    }
    replaceDirectory(stagingDir, outputDir);
    return { sourceDir, outputDir, files: plan.length };
  } catch (error) {
    rmSync(stagingDir, { recursive: true, force: true });
    throw error;
  }
}

async function main(argv = process.argv.slice(2)) {
  const options = parseStageSunnahComArgs(argv);
  if (options.help) {
    console.log(USAGE);
    return;
  }
  stageSunnahCom(options.source, options.output);
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
const currentPath = fileURLToPath(import.meta.url);
if (invokedPath && invokedPath === currentPath) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
