import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;

function isSafeKey(value) {
  return SAFE_NAME.test(value) && !value.includes('..');
}

/** Split a workflow input that may be comma- or newline-separated. */
export function splitInputList(value) {
  return (value ?? '')
    .split(/[,\n\r]+/u)
    .map(item => item.trim())
    .filter(Boolean);
}

function isInside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function assertRealPathInside(realRoot, candidate, input) {
  const real = realpathSync(candidate);
  if (!isInside(realRoot, real)) {
    throw new Error(`Dataset path resolves outside the repository: ${input}`);
  }
  return real;
}

function validateRelativePath(root, input, realRoot) {
  if (path.isAbsolute(input)) throw new Error(`Dataset path must be relative to the repository: ${input}`);
  const normalized = input.replace(/\\/gu, '/');
  if (normalized.split('/').includes('..')) throw new Error(`Dataset path must not contain "..": ${input}`);
  const resolved = path.resolve(root, normalized);
  if (!isInside(root, resolved)) throw new Error(`Dataset path resolves outside the repository: ${input}`);
  if (!existsSync(resolved)) throw new Error(`Dataset path does not exist: ${input}`);
  assertRealPathInside(realRoot, resolved, input);
  return resolved;
}

function collectFiles(root, realRoot, input, visited = new Set()) {
  const resolved = validateRelativePath(root, input, realRoot);
  const real = realpathSync(resolved);
  const stats = statSync(resolved);
  if (stats.isDirectory()) {
    if (visited.has(real)) throw new Error(`Dataset directory contains a symbolic-link cycle: ${input}`);
    visited.add(real);
    const found = [];
    for (const entry of readdirSync(resolved, { withFileTypes: true })) {
      const child = path.join(resolved, entry.name);
      const childInput = path.relative(root, child).replace(/\\/gu, '/');
      let childStats;
      try {
        childStats = statSync(child);
      } catch {
        continue;
      }
      if (entry.isSymbolicLink()) assertRealPathInside(realRoot, child, childInput);
      if (childStats.isDirectory()) {
        found.push(...collectFiles(root, realRoot, childInput, visited));
      } else if (childStats.isFile() && entry.name.endsWith('.json.gz')) {
        assertRealPathInside(realRoot, child, childInput);
        found.push(child);
      }
    }
    return found;
  }
  if (!stats.isFile()) throw new Error(`Dataset path is neither a file nor a directory: ${input}`);
  if (!resolved.endsWith('.json.gz')) throw new Error(`Dataset file must end with .json.gz: ${input}`);
  keyForDatasetFile(resolved);
  return [resolved];
}

/** Validate workflow inputs before any download or upload. */
export function validatePublishInputs(root, fileInputs, removeInput) {
  const realRoot = realpathSync(root);
  const files = [];
  const seen = new Set();
  for (const input of splitInputList(fileInputs)) {
    const inputFiles = collectFiles(root, realRoot, input);
    if (inputFiles.length === 0) throw new Error(`Dataset directory contains no .json.gz files: ${input}`);
    for (const file of inputFiles) {
      const relative = path.relative(root, file).replace(/\\/gu, '/');
      if (seen.has(relative)) throw new Error(`Duplicate dataset file: ${relative}`);
      seen.add(relative);
      files.push(file);
    }
  }
  const removed = splitInputList(removeInput);
  const seenRemoved = new Set();
  for (const key of removed) {
    if (!isSafeKey(key)) throw new Error(`Invalid dataset ID to remove: ${key}`);
    if (seenRemoved.has(key)) throw new Error(`Duplicate dataset ID to remove: ${key}`);
    seenRemoved.add(key);
  }
  return { files: files.sort(), removed: removed.sort() };
}

export function keyForDatasetFile(file) {
  const name = path.basename(file);
  if (!name.endsWith('.json.gz')) throw new Error(`Dataset file must end with .json.gz: ${file}`);
  const key = name.slice(0, -'.json.gz'.length);
  if (!isSafeKey(key)) throw new Error(`Dataset file has an invalid dataset ID: ${file}`);
  return key;
}
