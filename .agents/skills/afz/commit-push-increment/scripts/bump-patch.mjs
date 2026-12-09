#!/usr/bin/env node
/**
 * Bump the plugin patch version across every file release:check validates.
 *
 * Usage:
 *   node bump-patch.mjs            # 2.0.2 -> 2.0.3
 *   node bump-patch.mjs --dry-run  # print the target version only
 *
 * Run from the repo root, or set QHF_ROOT to the repo root.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = process.env.QHF_ROOT ? path.resolve(process.env.QHF_ROOT) : process.cwd();
const dryRun = process.argv.includes('--dry-run');

function readJson(file) {
  const filePath = path.join(root, file);
  if (!existsSync(filePath)) {
    throw new Error(`${file} not found in ${root}. Run this from the repository root.`);
  }
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

function writeJson(file, value) {
  writeFileSync(path.join(root, file), JSON.stringify(value, null, '\t') + '\n');
}

function bumpPatch(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/u.exec(version);
  if (!match) throw new Error(`Unsupported version: ${version}`);
  return `${match[1]}.${match[2]}.${Number(match[3]) + 1}`;
}

const manifest = readJson('manifest.json');
const packageJson = readJson('package.json');
const lockfile = readJson('package-lock.json');
const versions = readJson('versions.json');

const current = manifest.version;
const next = bumpPatch(current);

if (packageJson.version !== current || lockfile.version !== current || lockfile.packages?.['']?.version !== current) {
  throw new Error(
    `Version files are out of sync (manifest ${current}, package ${packageJson.version}, ` +
      `lock ${lockfile.version}, lock package ${lockfile.packages?.['']?.version}). Fix them before bumping.`,
  );
}
if (!manifest.minAppVersion) throw new Error('manifest.json has no minAppVersion.');
if (versions[next] !== undefined) throw new Error(`versions.json already maps ${next}.`);

console.log(`${current} -> ${next}`);
if (dryRun) {
  console.log('Dry run: no files written.');
  process.exit(0);
}

manifest.version = next;
packageJson.version = next;
lockfile.version = next;
lockfile.packages[''].version = next;
versions[next] = manifest.minAppVersion;

writeJson('manifest.json', manifest);
writeJson('package.json', packageJson);
writeJson('package-lock.json', lockfile);
writeJson('versions.json', versions);

console.log('Updated manifest.json, package.json, package-lock.json, versions.json');
