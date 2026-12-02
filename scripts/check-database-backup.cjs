#!/usr/bin/env node
/* Validate a generated Databases folder before publishing it. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const DIR = path.resolve(ROOT, process.argv.includes('--dir')
  ? process.argv[process.argv.indexOf('--dir') + 1]
  : path.join(ROOT, 'Databases'));
const INDEX = path.join(DIR, 'index.json');

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

if (!fs.existsSync(INDEX)) {
  console.error(`Missing ${INDEX}. Run scripts/backup-databases.cjs first.`);
  process.exit(1);
}

const index = JSON.parse(fs.readFileSync(INDEX, 'utf8'));
if (index.version !== 1 || !Array.isArray(index.databases)) {
  console.error('Unsupported or malformed backup index.');
  process.exit(1);
}

const seenIds = new Set();
const seenFiles = new Set();
const problems = [];
let totalBytes = 0;

for (const entry of index.databases) {
  if (!entry || typeof entry.id !== 'string' || typeof entry.file !== 'string') {
    problems.push('Invalid index entry');
    continue;
  }
  if (seenIds.has(entry.id)) problems.push(`Duplicate database ID: ${entry.id}`);
  if (seenFiles.has(entry.file)) problems.push(`Duplicate file name: ${entry.file}`);
  seenIds.add(entry.id);
  seenFiles.add(entry.file);
  if (!/^[a-zA-Z0-9._-]+\.json$/u.test(entry.file)) {
    problems.push(`Bad file name: ${entry.file}`);
    continue;
  }
  const filePath = path.join(DIR, entry.file);
  if (!fs.existsSync(filePath)) {
    problems.push(`Missing file: ${entry.file}`);
    continue;
  }
  const text = fs.readFileSync(filePath, 'utf8');
  const bytes = Buffer.byteLength(text);
  totalBytes += bytes;
  if (entry.bytes !== bytes) problems.push(`Size mismatch: ${entry.file}`);
  if (entry.sha256 !== sha256(text)) problems.push(`SHA-256 mismatch: ${entry.file}`);
  try {
    const bundle = JSON.parse(text);
    if (bundle.version !== 1 || bundle.id !== entry.id || !bundle.parts || typeof bundle.parts !== 'object') {
      problems.push(`Invalid bundle: ${entry.file}`);
    }
  } catch {
    problems.push(`Invalid JSON: ${entry.file}`);
  }
}

const files = fs.readdirSync(DIR).filter(file => file.endsWith('.json'));
if (files.length !== index.databases.length + 1) {
  problems.push(`Expected ${index.databases.length + 1} JSON files, found ${files.length}`);
}
for (const fallback of index.fallbacks ?? []) {
  if (!fallback?.id || !Array.isArray(fallback.parts) || !fallback.parts.length) {
    problems.push('Invalid fallback definition');
    continue;
  }
  if (seenIds.has(fallback.id)) problems.push(`Duplicate database ID: ${fallback.id}`);
  seenIds.add(fallback.id);
  for (const part of fallback.parts) {
    if (!/^https?:\/\//u.test(String(part?.url ?? ''))) problems.push(`Invalid fallback URL: ${fallback.id}`);
  }
}
for (const entry of index.unavailable ?? []) {
  if (!entry?.id || !entry.reason) problems.push('Invalid unavailable entry');
  if (seenIds.has(entry.id)) problems.push(`Duplicate database ID: ${entry.id}`);
  seenIds.add(entry.id);
}
if (index.databases.length >= 1000) {
  problems.push(`GitHub allows fewer than 1,000 assets per release; found ${index.databases.length}`);
}

console.log(`Databases: ${index.databases.length}`);
console.log(`JSON files: ${files.length}`);
console.log(`Size: ${(totalBytes / 1024 / 1024).toFixed(1)} MB`);
if (problems.length) {
  console.error(`Problems (${problems.length}):`);
  for (const problem of problems.slice(0, 50)) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log('Backup index and assets are valid.');
