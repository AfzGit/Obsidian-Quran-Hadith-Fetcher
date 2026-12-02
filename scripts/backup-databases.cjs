#!/usr/bin/env node
/*
 * Build a flat GitHub database-backup folder from the plugin's own offline
 * database definitions. Local vault copies and the published Sunnah.com assets
 * are used first so provider APIs are only contacted for missing data.
 *
 * Usage: node scripts/backup-databases.cjs [--out Databases] [--concurrency 16]
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.resolve(ROOT, process.argv.includes('--out')
  ? process.argv[process.argv.indexOf('--out') + 1]
  : path.join(ROOT, 'Databases'));
const CONCURRENCY = Number(process.argv.includes('--concurrency')
  ? process.argv[process.argv.indexOf('--concurrency') + 1]
  : 16) || 16;
const VAULT_OFFLINE = 'C:\\Users\\malan\\OneDrive\\Documents\\Obsidian\\Islam\\.obsidian\\plugins\\quran-hadith-fetcher\\offline';
const SUNNAH_RELEASE = path.join(ROOT, 'release-sunnahcom');
const TAFSIR_RAW = 'https://raw.githubusercontent.com/spa5k/tafsir_api/main/tafsir/';
const TAFSIR_CDN = 'https://cdn.jsdelivr.net/gh/spa5k/tafsir_api@v1.2.3/tafsir/';
function load(relative) {
  return require(path.join(ROOT, 'dist-test', relative));
}

const {
  databaseBackupFileName,
  databaseBackupAssetUrl,
  DATABASE_BACKUP_INDEX_FILE,
} = load('core/database-backup.js');

class BackupHttp {
  async getText(url, signal) {
    let lastError;
    for (let attempt = 0; attempt < 5; attempt++) {
      if (signal?.aborted) throw new Error('cancelled');
      try {
        const response = await fetch(url, {
          headers: {
            'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            accept: 'application/json,text/plain,*/*',
          },
          signal: AbortSignal.timeout(90_000),
        });
        if (response.status === 429 || response.status === 503 || response.status >= 500) {
          const retry = Number(response.headers.get('retry-after'));
          const delay = Number.isFinite(retry) && retry > 0 ? Math.min(120_000, retry * 1000) : Math.min(30_000, 750 * 2 ** attempt);
          lastError = new Error(`HTTP ${response.status} for ${url}`);
          await new Promise(resolve => setTimeout(resolve, delay));
          continue;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
        return { status: response.status, text: await response.text(), headers: Object.fromEntries(response.headers) };
      } catch (error) {
        lastError = error;
        if (attempt < 4) await new Promise(resolve => setTimeout(resolve, Math.min(15_000, 500 * 2 ** attempt)));
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  async getJson(url, signal) {
    const raw = await this.getText(url, signal);
    return { status: raw.status, json: JSON.parse(raw.text), headers: raw.headers };
  }
}

const http = new BackupHttp();
const signal = new AbortController().signal;
const dummyStore = { async getJson() { return null; }, async revision() { return null; } };

function providers() {
  const { QuranApiProvider } = load('providers/quran-api/provider.js');
  const { QuranProjectProvider } = load('providers/quran-project/provider.js');
  const { HadithApiProvider } = load('providers/hadith-api/provider.js');
  const { HadithJsonProvider } = load('providers/hadith-json/provider.js');
  const { HadithDatasetsProvider } = load('providers/hadith-datasets/provider.js');
  const { HadithUnlockedProvider } = load('providers/hadith-unlocked/provider.js');
  const { SunnahComProvider } = load('providers/sunnahcom/provider.js');
  const { Spa5kTafsirProvider } = load('providers/tafsir-spa5k/provider.js');
  return [
    new QuranApiProvider(http),
    new QuranProjectProvider(http),
    new HadithApiProvider(http),
    new HadithJsonProvider(http),
    new HadithDatasetsProvider(http),
    new HadithUnlockedProvider(http),
    new SunnahComProvider(dummyStore, http),
    new Spa5kTafsirProvider(http),
  ];
}

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function normalizeUrl(url) {
  // Prefer raw GitHub over jsDelivr for bulk downloads. jsDelivr rate-limits
  // large backup runs, while raw.githubusercontent.com handles the same files.
  if (url.startsWith(TAFSIR_CDN)) return TAFSIR_RAW + url.slice(TAFSIR_CDN.length);
  return url
    .replace('cdn.jsdelivr.net/gh/fawazahmed0/quran-api@1/', 'raw.githubusercontent.com/fawazahmed0/quran-api/1/')
    .replace('cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/', 'raw.githubusercontent.com/fawazahmed0/hadith-api/1/');
}

function alternateUrls(url) {
  const alternates = [];
  if (url.includes('raw.githubusercontent.com/fawazahmed0/quran-api/1/')) {
    alternates.push(url.replace('raw.githubusercontent.com/fawazahmed0/quran-api/1/', 'cdn.jsdelivr.net/gh/fawazahmed0/quran-api@1/'));
  }
  if (url.includes('raw.githubusercontent.com/fawazahmed0/hadith-api/1/')) {
    alternates.push(url.replace('raw.githubusercontent.com/fawazahmed0/hadith-api/1/', 'cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/'));
  }
  if (url.startsWith(TAFSIR_RAW)) alternates.push(TAFSIR_CDN + url.slice(TAFSIR_RAW.length));
  if (url.includes('/ur-tafsir-fe-zalul-quran-syed-qatab/')) {
    alternates.push(url.replace('/ur-tafsir-fe-zalul-quran-syed-qatab/', '/tafsir-fe-zalul-quran-syed-qatab/'));
  }
  if (url.startsWith('https://hadithunlocked.com/')) {
    alternates.push('https://www.hadithunlocked.com/' + url.slice('https://hadithunlocked.com/'.length));
  }
  return alternates;
}

function vaultPath(databaseId) {
  return path.join(VAULT_OFFLINE, encodeURIComponent(databaseId));
}

/** Return every expected part from an installed vault copy, or undefined. */
function readVaultParts(definition) {
  try {
    const directory = vaultPath(definition.id);
    const manifestPath = path.join(directory, 'manifest.json');
    if (!fs.existsSync(manifestPath)) return undefined;
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (!manifest || manifest.id !== definition.id || !manifest.parts) return undefined;
    const parts = {};
    for (const part of definition.parts) {
      const entry = manifest.parts[part.id];
      if (!entry || typeof entry.fileName !== 'string') return undefined;
      const filePath = path.join(directory, entry.fileName);
      if (!fs.existsSync(filePath)) return undefined;
      const text = fs.readFileSync(filePath, 'utf8');
      JSON.parse(text);
      parts[part.id] = text;
    }
    return parts;
  } catch {
    return undefined;
  }
}

/** Sunnah.com snapshot assets are already staged in the repository. */
function readSunnahParts(definition) {
  if (definition.providerId !== 'sunnahcom') return undefined;
  try {
    const fileName = decodeURIComponent(new URL(definition.parts[0].url).pathname.split('/').pop());
    const filePath = path.join(SUNNAH_RELEASE, fileName);
    if (!fs.existsSync(filePath)) return undefined;
    const text = fs.readFileSync(filePath, 'utf8');
    JSON.parse(text);
    return { [definition.parts[0].id]: text };
  } catch {
    return undefined;
  }
}

function localParts(definition) {
  return readVaultParts(definition) ?? readSunnahParts(definition);
}

async function downloadPart(part) {
  const primary = normalizeUrl(part.url);
  let lastError;
  const errors = [];
  for (const url of [primary, ...alternateUrls(primary)]) {
    try {
      const raw = await http.getText(url, signal);
      if (!raw.text.trim()) throw new Error(`empty response for ${url}`);
      JSON.parse(raw.text);
      return raw.text;
    } catch (error) {
      lastError = error;
      errors.push(error);
    }
  }
  // Some spa5k editions intentionally publish only the Surahs that contain
  // commentary. A raw 404 is definitive even if the CDN fallback is rate-limited,
  // so store an empty ayah list for the rest and keep the database installable.
  if (part.url.includes('/tafsir/') && errors.some(error => /HTTP 404\b/u.test(error instanceof Error ? error.message : String(error)))) {
    return '[]';
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function definitions() {
  const all = [];
  for (const provider of providers()) {
    try {
      const list = await provider.listOfflineDatabases({ signal });
      all.push(...list);
      console.log(`Definitions: ${provider.metadata.id} — ${list.length}`);
    } catch (error) {
      console.warn(`Definitions failed: ${provider.metadata.id} — ${error instanceof Error ? error.message : error}`);
    }
  }
  const seen = new Set();
  return all.filter(definition => {
    if (seen.has(definition.id)) return false;
    seen.add(definition.id);
    return true;
  }).sort((a, b) => `${a.providerId}:${a.label}`.localeCompare(`${b.providerId}:${b.label}`));
}

async function main() {
  if (!fs.existsSync(path.join(ROOT, 'dist-test', 'core', 'database-backup.js'))) {
    throw new Error('dist-test is missing. Run: npm run clean:test && npx tsc -p tsconfig.test.json');
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const list = await definitions();
  console.log(`Downloading ${list.length} databases into ${OUT_DIR}`);
  if (process.argv.includes('--list-only')) {
    for (const definition of list) {
      console.log(`${definition.id} | ${definition.parts.length} part(s) | ${definition.label}`);
    }
    return;
  }

  const index = [];
  const failures = [];
  const usedFiles = new Set();
  const resume = process.argv.includes('--resume');
  const previous = new Map();
  if (resume) {
    for (const file of fs.readdirSync(OUT_DIR).filter(name => name.endsWith('.json'))) {
      if (file === DATABASE_BACKUP_INDEX_FILE) continue;
      try {
        const bundle = JSON.parse(fs.readFileSync(path.join(OUT_DIR, file), 'utf8'));
        if (bundle?.version === 1 && typeof bundle.id === 'string') previous.set(bundle.id, file);
      } catch {
        // Ignore incomplete files; their database will be downloaded again.
      }
    }
  }

  const makeIndexEntry = (definition, file, text) => ({
    id: definition.id,
    providerId: definition.providerId,
    kind: definition.kind,
    ...(definition.category ? { category: definition.category } : {}),
    ...(definition.categories ? { categories: definition.categories } : {}),
    label: definition.label,
    description: definition.description.replace(/\s+from the pinned.*$/u, '').replace(/\s+from the Sunnah\.com export dated .*$/u, ''),
    ...(definition.languages ? { languages: definition.languages } : {}),
    file,
    bytes: Buffer.byteLength(text),
    sha256: sha256(text),
  });

  const states = list.map(definition => {
    const state = { definition, results: new Map(), completed: 0, failed: false, written: false, localLoaded: false, local: undefined };
    const existingFile = previous.get(definition.id);
    if (existingFile) {
      try {
        const text = fs.readFileSync(path.join(OUT_DIR, existingFile), 'utf8');
        const bundle = JSON.parse(text);
        if (definition.parts.every(part => bundle?.parts && Object.prototype.hasOwnProperty.call(bundle.parts, part.id))) {
          usedFiles.add(existingFile);
          index.push(makeIndexEntry(definition, existingFile, text));
          state.written = true;
        }
      } catch {
        // Rebuild incomplete or corrupt backups below.
      }
    }
    return state;
  });
  if (index.length) console.log(`Resuming with ${index.length} existing database file(s)`);

  const queue = [];
  const indexOnly = process.argv.includes('--index-only');
  if (!indexOnly) {
    for (const state of states) {
      if (state.written) continue;
      for (const part of state.definition.parts) queue.push({ state, part });
    }
  }

  let downloadedParts = 0;
  const started = Date.now();
  const reportEvery = 25;

  async function writeBundle(state) {
    if (state.written || state.failed) return;
    state.written = true;
    const { definition } = state;
    const parts = {};
    for (const part of definition.parts) parts[part.id] = JSON.parse(state.results.get(part.id));
    const text = JSON.stringify({ version: 1, id: definition.id, parts });
    let file = databaseBackupFileName(definition.id);
    if (usedFiles.has(file)) {
      const stem = file.slice(0, -'.json'.length);
      let suffix = 2;
      while (usedFiles.has(`${stem}-${suffix}.json`)) suffix++;
      file = `${stem}-${suffix}.json`;
    }
    usedFiles.add(file);
    fs.writeFileSync(path.join(OUT_DIR, file), text);
    index.push(makeIndexEntry(definition, file, text));
    state.results.clear();
  }

  async function worker() {
    while (queue.length) {
      const task = queue.shift();
      if (!task || task.state.failed || task.state.written) continue;
      const { state, part } = task;
      try {
        if (!state.localLoaded) {
          state.local = localParts(state.definition);
          state.localLoaded = true;
        }
        const text = state.local?.[part.id] ?? await downloadPart(part);
        state.results.set(part.id, text);
        downloadedParts++;
      } catch (error) {
        state.failed = true;
        failures.push({
          id: state.definition.id,
          label: state.definition.label,
          part: part.id,
          error: error instanceof Error ? error.message : String(error),
        });
        console.warn(`FAILED ${state.definition.id} [${part.id}] — ${error instanceof Error ? error.message : error}`);
      } finally {
        state.completed++;
        if (!state.failed && state.completed === state.definition.parts.length) await writeBundle(state);
        if (downloadedParts % reportEvery === 0) {
          const elapsed = Math.round((Date.now() - started) / 1000);
          console.log(`Progress: ${index.length}/${list.length} databases, ${downloadedParts} parts, ${elapsed}s`);
        }
      }
    }
  }

  await Promise.all(Array.from({ length: Math.max(1, CONCURRENCY) }, worker));
  // Retry nothing: failed databases are excluded from the index so the release
  // never points at a missing or partial asset.

  index.sort((a, b) => `${a.providerId}:${a.label}`.localeCompare(`${b.providerId}:${b.label}`));
  const availableIds = new Set(index.map(entry => entry.id));
  const failuresById = new Map();
  for (const failure of failures) {
    const list = failuresById.get(failure.id) ?? [];
    list.push(failure);
    failuresById.set(failure.id, list);
  }
  const fallbacks = [];
  const unavailable = [];
  for (const definition of list) {
    if (availableIds.has(definition.id)) continue;
    const dbFailures = failuresById.get(definition.id) ?? [];
    if (!dbFailures.length) continue;
    if (dbFailures.some(failure => /HTTP 404\b/u.test(failure.error))) {
      unavailable.push({
        id: definition.id,
        providerId: definition.providerId,
        kind: definition.kind,
        label: definition.label,
        reason: 'HTTP 404',
      });
    } else {
      fallbacks.push(definition);
    }
  }
  fallbacks.sort((a, b) => `${a.providerId}:${a.label}`.localeCompare(`${b.providerId}:${b.label}`));
  unavailable.sort((a, b) => `${a.providerId}:${a.label}`.localeCompare(`${b.providerId}:${b.label}`));
  const indexText = JSON.stringify({ version: 1, createdAt: new Date().toISOString(), databases: index, fallbacks, unavailable }, null, 0);
  fs.writeFileSync(path.join(OUT_DIR, DATABASE_BACKUP_INDEX_FILE), indexText);

  const totalBytes = index.reduce((sum, entry) => sum + entry.bytes, 0)
    + Buffer.byteLength(indexText);
  console.log('');
  console.log(`Wrote ${index.length} database files + ${DATABASE_BACKUP_INDEX_FILE}`);
  console.log(`Provider fallbacks: ${fallbacks.length}`);
  console.log(`Unavailable (404): ${unavailable.length}`);
  console.log(`Total size: ${(totalBytes / 1024 / 1024).toFixed(1)} MB`);
  if (failures.length) {
    console.log(`Skipped ${failures.length} failed database(s):`);
    for (const failure of failures.slice(0, 40)) console.log(`  - ${failure.id}: ${failure.error}`);
    if (failures.length > 40) console.log(`  ... and ${failures.length - 40} more`);
  }
  fs.writeFileSync(path.join(ROOT, 'databases-download-report.json'), JSON.stringify({
    createdAt: new Date().toISOString(),
    databases: index.length,
    fallbacks: fallbacks.map(item => item.id),
    unavailable: unavailable.map(item => item.id),
    failures,
  }, null, 2));
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
