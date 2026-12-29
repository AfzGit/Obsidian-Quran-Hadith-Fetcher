import assert from 'node:assert/strict';
import test from 'node:test';
import type { HttpClient } from '../../core/http.js';
import { AppError } from '../../core/errors.js';
import type { InstalledOfflineDatabase, OfflineDatabaseDefinition } from '../../domain/offline.js';
import {
  DataManifestError,
  DataManifestUnavailableError,
  dataManifestAssetUrl,
  dataManifestDefinitions,
  dataManifestUpdateState,
  databaseIdForDataManifestKey,
  dataManifestKeyForDatabaseId,
  loadDataManifest,
  isPublishedOfflineDataset,
  parseDataManifest,
  resetDataManifestCache,
} from '../../core/data-manifest.js';

const SHA = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);

function manifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    updatedAt: '2026-12-02T10:00:00Z',
    datasets: {
      'hadith-api__bukhari__eng': {
        file: 'hadith-api__bukhari__eng.json.gz',
        version: 3,
        sha256: SHA,
        size: 412345,
        updatedAt: '2026-12-02T09:50:00Z',
        removed: false,
        providerId: 'hadith-api',
        kind: 'hadith',
        label: 'Sahih Al-Bukhari — English',
        description: 'Arabic and English full edition for offline use.',
        languages: ['ar', 'en'],
        ...overrides,
      },
    },
  };
}

function definition(overrides: Partial<OfflineDatabaseDefinition> = {}): OfflineDatabaseDefinition {
  const parsed = parseDataManifest(manifest());
  return { ...dataManifestDefinitions(parsed)[0]!, ...overrides };
}

function installed(overrides: Partial<InstalledOfflineDatabase> = {}): InstalledOfflineDatabase {
  return {
    id: 'hadith-api:bukhari:eng',
    providerId: 'hadith-api',
    kind: 'hadith',
    label: 'Sahih Al-Bukhari — English',
    description: '',
    installedAt: 1,
    sizeBytes: 1,
    parts: ['book'],
    ...overrides,
  };
}

test('manifest keys round-trip existing database IDs losslessly', () => {
  assert.equal(dataManifestKeyForDatabaseId('hadith-api:bukhari:eng'), 'hadith-api__bukhari__eng');
  assert.equal(databaseIdForDataManifestKey('hadith-api__bukhari__eng'), 'hadith-api:bukhari:eng');
  assert.equal(dataManifestKeyForDatabaseId('quranenc:english_hilali_khan'), 'quranenc__english_hilali_khan');
  assert.match(dataManifestAssetUrl('a.json.gz'), /\/releases\/download\/data\/a\.json\.gz$/u);
});

test('manifest parsing accepts a complete entry and builds an installable definition', () => {
  const parsed = parseDataManifest(manifest());
  const [entry] = dataManifestDefinitions(parsed);
  assert.ok(entry);
  assert.equal(entry.id, 'hadith-api:bukhari:eng');
  assert.equal(entry.kind, 'hadith');
  assert.equal(entry.dataset?.version, 3);
  assert.equal(entry.parts[0]?.encoding, 'gzip');
  assert.equal(entry.parts[0]?.bundle, true);
  assert.equal(entry.parts[0]?.sha256, SHA);
  assert.match(entry.parts[0]!.url, /hadith-api__bukhari__eng\.json\.gz$/u);
});

test('manifest definitions infer Hadith kind for all-hadith-books and sunan-io without metadata', () => {
  const parsed = parseDataManifest({
    schemaVersion: 1,
    updatedAt: '2026-12-02T10:00:00Z',
    datasets: Object.fromEntries(['all-hadith-books__bukhari', 'sunan-io__muslim'].map(key => [key, {
      file: `${key}.json.gz`, version: 1, sha256: SHA, size: 1, updatedAt: '2026-12-02T09:50:00Z', removed: false,
    }])),
  });
  const definitions = dataManifestDefinitions(parsed);
  for (const kind of ['all-hadith-books', 'sunan-io']) {
    const entry = definitions.find(item => item.providerId === kind);
    assert.ok(entry);
    assert.equal(entry.kind, 'hadith');
    assert.deepEqual(entry.categories, ['hadith']);
  }
});

test('manifest parsing rejects unknown versions, bad hashes, and unsafe names', () => {
  assert.throws(() => parseDataManifest({ ...manifest(), schemaVersion: 2 }), DataManifestError);
  assert.throws(() => parseDataManifest({ ...manifest(), datasets: { 'bad key': { file: 'a.json.gz', version: 1, sha256: SHA, size: 1, updatedAt: '2026-12-02T09:50:00Z', removed: false } } }), DataManifestError);
  assert.throws(() => parseDataManifest(manifest({ file: '../a.json.gz' })), DataManifestError);
  assert.throws(() => parseDataManifest(manifest({ file: 'sub/a.json.gz' })), DataManifestError);
  assert.throws(() => parseDataManifest(manifest({ sha256: 'abc' })), DataManifestError);
  assert.throws(() => parseDataManifest(manifest({ version: 0 })), DataManifestError);
  assert.throws(() => parseDataManifest(manifest({ size: -1 })), DataManifestError);
  assert.throws(() => parseDataManifest(manifest({ removed: 'no' })), DataManifestError);
});

test('only published manifest definitions are installable', () => {
  const published = definition();
  assert.equal(isPublishedOfflineDataset(published), true);
  assert.match(published.parts[0]!.url, /^https:\/\/github\.com\/AfzGit\/Obsidian-Quran-Hadith-Fetcher\/releases\/download\/data\//u);
  assert.equal(published.parts[0]?.encoding, 'gzip');
  assert.equal(published.parts[0]?.bundle, true);
  assert.equal(published.parts[0]?.sha256, SHA);

  const provider = definition({
    dataset: undefined,
    parts: [{ id: 'book', label: 'Book', url: 'https://provider.example/book.json', fileName: 'book.json' }],
  });
  assert.equal(isPublishedOfflineDataset(provider), false);

  const disguised = definition({
    parts: [{ id: 'dataset', label: 'Book', url: 'https://provider.example/book.json.gz', fileName: 'book.json.gz', encoding: 'gzip', bundle: true }],
  });
  assert.equal(isPublishedOfflineDataset(disguised), false);

  const removed = definition({ dataset: { ...published.dataset!, removed: true } });
  assert.equal(isPublishedOfflineDataset(removed), false);
});

test('update state covers installed, legacy, newer, differing, and removed copies', () => {
  const current = definition();
  assert.equal(dataManifestUpdateState(current, undefined), 'not-installed');
  assert.equal(dataManifestUpdateState(current, installed({ version: 3, sha256: SHA })), 'up-to-date');
  assert.equal(dataManifestUpdateState(current, installed({ version: 2, sha256: SHA_B })), 'update-available');
  assert.equal(dataManifestUpdateState(current, installed({ version: 4, sha256: SHA_B })), 'differs');
  assert.equal(dataManifestUpdateState(current, installed({ version: 4, sha256: SHA })), 'up-to-date');
  assert.equal(dataManifestUpdateState(current, installed()), 'update-available');

  const removed = definition({ dataset: { ...current.dataset!, removed: true } });
  assert.equal(dataManifestUpdateState(removed, installed({ version: 3, sha256: SHA })), 'removed');

  const legacy = definition({ dataset: undefined });
  assert.equal(dataManifestUpdateState(legacy, installed()), 'installed-unknown');
});

test('manifest loading caches success and falls back to the cached copy after failure', async () => {
  resetDataManifestCache();
  const signal = new AbortController().signal;
  const ok: HttpClient = {
    getText: async (url) => {
      if (url.includes('/download/data-tanzil/')) throw new AppError('HTTP Code 404', 'http', 404);
      return { status: 200, text: JSON.stringify(manifest()), headers: {} };
    },
    getJson: async () => { throw new Error('not used'); },
  };
  const first = await loadDataManifest(ok, signal, 1_000);
  assert.equal(first.datasets['hadith-api__bukhari__eng']?.version, 3);
  const failing: HttpClient = {
    getText: async () => { throw new Error('offline'); },
    getJson: async () => { throw new Error('offline'); },
  };
  const fallback = await loadDataManifest(failing, signal, 2_000);
  assert.equal(fallback.datasets['hadith-api__bukhari__eng']?.version, 3);
  resetDataManifestCache();
  await assert.rejects(() => loadDataManifest(failing, signal, 3_000), DataManifestUnavailableError);
});

test('manifest loading sends and honors an ETag', async () => {
  resetDataManifestCache();
  const signal = new AbortController().signal;
  const headersSeen: Array<Record<string, string> | undefined> = [];
  const http: HttpClient = {
    getText: async (url, _signal, options) => {
      if (url.includes('/download/data-tanzil/')) throw new AppError('HTTP Code 404', 'http', 404);
      headersSeen.push(options?.headers);
      if (options?.headers?.['If-None-Match'] === '"v1"') return { status: 304, text: '', headers: { etag: '"v1"' } };
      return { status: 200, text: JSON.stringify(manifest()), headers: { etag: '"v1"' } };
    },
    getJson: async () => { throw new Error('not used'); },
  };
  await loadDataManifest(http, signal, 0);
  const second = await loadDataManifest(http, signal, 10 * 60 * 1000 + 1);
  assert.equal(second.datasets['hadith-api__bukhari__eng']?.version, 3);
  assert.deepEqual(headersSeen[1], { 'If-None-Match': '"v1"' });
});

test('forced manifest loading bypasses a fresh cache and reports progress steps', async () => {
  resetDataManifestCache();
  const signal = new AbortController().signal;
  let calls = 0;
  const http: HttpClient = {
    getText: async (url) => {
      if (url.includes('/download/data-tanzil/')) throw new AppError('HTTP Code 404', 'http', 404);
      calls++;
      return { status: 200, text: JSON.stringify(manifest()), headers: {} };
    },
    getJson: async () => { throw new Error('not used'); },
  };
  await loadDataManifest(http, signal, 1_000);
  await loadDataManifest(http, signal, 1_001);
  assert.equal(calls, 1);
  const progress: Array<{ percent: number; detail: string }> = [];
  await loadDataManifest(http, signal, 1_002, { force: true, onProgress: (percent, detail) => progress.push({ percent, detail }) });
  assert.equal(calls, 2);
  assert.deepEqual(progress.map(step => step.percent), [10, 45, 70, 90]);
  assert.deepEqual(progress.map(step => step.percent), [...progress.map(step => step.percent)].sort((a, b) => a - b));
  resetDataManifestCache();
});

test('a forced refresh reports failure instead of silently renewing the cached copy', async () => {
  resetDataManifestCache();
  const signal = new AbortController().signal;
  const ok: HttpClient = {
    getText: async (url) => {
      if (url.includes('/download/data-tanzil/')) throw new AppError('HTTP Code 404', 'http', 404);
      return { status: 200, text: JSON.stringify(manifest()), headers: {} };
    },
    getJson: async () => { throw new Error('not used'); },
  };
  await loadDataManifest(ok, signal, 1_000);
  const failing: HttpClient = {
    getText: async () => { throw new AppError('Could not reach github.com.', 'network'); },
    getJson: async () => { throw new Error('not used'); },
  };
  await assert.rejects(
    () => loadDataManifest(failing, signal, 1_001, { force: true }),
    (error: unknown) => error instanceof DataManifestUnavailableError,
  );
  resetDataManifestCache();
});

test('manifest loading reports an unreachable internet connection clearly', async () => {
  resetDataManifestCache();
  const offline: HttpClient = {
    getText: async () => { throw new AppError('Could not reach github.com.', 'network'); },
    getJson: async () => { throw new Error('not used'); },
  };
  await assert.rejects(
    () => loadDataManifest(offline, new AbortController().signal, 1_000),
    (error: unknown) => error instanceof DataManifestUnavailableError && /Internet is not reachable/u.test(error.message),
  );
});

test('manifest loading propagates cancellation instead of the cached copy', async () => {
  resetDataManifestCache();
  const signal = new AbortController().signal;
  const ok: HttpClient = {
    getText: async (url) => {
      if (url.includes('/download/data-tanzil/')) throw new AppError('HTTP Code 404', 'http', 404);
      return { status: 200, text: JSON.stringify(manifest()), headers: {} };
    },
    getJson: async () => { throw new Error('not used'); },
  };
  await loadDataManifest(ok, signal, 1_000);

  const cancelled = new AppError('Operation cancelled.', 'cancelled');
  const cancelledHttp: HttpClient = {
    getText: async () => { throw cancelled; },
    getJson: async () => { throw new Error('not used'); },
  };
  await assert.rejects(
    () => loadDataManifest(cancelledHttp, signal, 1_000_000),
    (error: unknown) => error === cancelled,
  );

  const abortError = new Error('The operation was aborted.');
  abortError.name = 'AbortError';
  const abortedHttp: HttpClient = {
    getText: async () => { throw abortError; },
    getJson: async () => { throw new Error('not used'); },
  };
  await assert.rejects(
    () => loadDataManifest(abortedHttp, signal, 1_000_001),
    (error: unknown) => error === abortError,
  );
  resetDataManifestCache();
});

test('an unsupported manifest is reported as a manifest error, not a network error', async () => {
  resetDataManifestCache();
  const http: HttpClient = {
    getText: async () => ({ status: 200, text: JSON.stringify({ ...manifest(), schemaVersion: 99 }), headers: {} }),
    getJson: async () => { throw new Error('not used'); },
  };
  await assert.rejects(() => loadDataManifest(http, new AbortController().signal, 1_000), DataManifestError);
});

test('secondary release manifests merge their installable datasets', async () => {
  resetDataManifestCache();
  const secondary = {
    schemaVersion: 1,
    updatedAt: '2026-12-03T10:00:00Z',
    datasets: {
      'tanzil__en.hilali': {
        file: 'tanzil__en.hilali.json.gz',
        version: 1,
        sha256: SHA_B,
        size: 100,
        updatedAt: '2026-12-03T09:50:00Z',
        removed: false,
        providerId: 'tanzil',
        kind: 'quran',
        category: 'quran-translation',
        categories: ['quran-translation'],
        label: 'Hilali & Khan — English',
        languages: ['en'],
      },
    },
  };
  const urls: string[] = [];
  const http: HttpClient = {
    getText: async (url) => {
      urls.push(url);
      if (url.includes('/download/data-tanzil/')) return { status: 200, text: JSON.stringify(secondary), headers: {} };
      return { status: 200, text: JSON.stringify(manifest()), headers: {} };
    },
    getJson: async () => { throw new Error('not used'); },
  };
  const merged = await loadDataManifest(http, new AbortController().signal, 1_000);
  assert.deepEqual(urls.sort(), [
    'https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases/download/data-tanzil/manifest.json',
    'https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases/download/data/manifest.json',
  ]);
  const entry = merged.datasets['tanzil__en.hilali'];
  assert.equal(entry?.release, 'data-tanzil');
  const definitions = dataManifestDefinitions(merged);
  const hilali = definitions.find(item => item.id === 'tanzil:en.hilali');
  assert.ok(hilali);
  assert.equal(hilali.parts[0]?.url, 'https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases/download/data-tanzil/tanzil__en.hilali.json.gz');
  assert.equal(isPublishedOfflineDataset(hilali), true);
  const rediscovered = parseDataManifest(JSON.parse(JSON.stringify(merged)));
  assert.equal(rediscovered.datasets['tanzil__en.hilali']?.release, 'data-tanzil');
  assert.equal(dataManifestDefinitions(rediscovered).find(item => item.id === 'tanzil:en.hilali')?.parts[0]?.url, hilali.parts[0]?.url);
});

test('a failed secondary release lookup does not break the main catalog', async () => {
  resetDataManifestCache();
  const http: HttpClient = {
    getText: async (url) => {
      if (url.includes('/download/data-tanzil/')) throw new AppError('HTTP Code 404', 'http', 404);
      return { status: 200, text: JSON.stringify(manifest()), headers: {} };
    },
    getJson: async () => { throw new Error('not used'); },
  };
  const merged = await loadDataManifest(http, new AbortController().signal, 1_000);
  assert.equal(merged.datasets['hadith-api__bukhari__eng']?.version, 3);
  resetDataManifestCache();
});

test('manifest definitions derive categories from category when categories are omitted', () => {
  const translation = dataManifestDefinitions(parseDataManifest(manifest({
    kind: 'quran', category: 'quran-translation', label: 'Translation — English',
  })))[0];
  assert.deepEqual(translation?.categories, ['quran-translation']);
  const tafsir = dataManifestDefinitions(parseDataManifest(manifest({ kind: 'tafsir' })))[0];
  assert.deepEqual(tafsir?.categories, ['tafsir']);
  const explicit = dataManifestDefinitions(parseDataManifest(manifest({
    category: 'quran-translation', categories: ['quran', 'quran-translation'],
  })))[0];
  assert.deepEqual(explicit?.categories, ['quran', 'quran-translation']);
});

test('a successful primary response without an ETag clears the stored ETag', async () => {
  resetDataManifestCache();
  const headersSeen: Array<Record<string, string> | undefined> = [];
  let withEtag = true;
  const http: HttpClient = {
    getText: async (url, _signal, options) => {
      if (url.includes('/download/data-tanzil/')) throw new AppError('HTTP Code 404', 'http', 404);
      headersSeen.push(options?.headers);
      const headers: Record<string, string> = withEtag ? { etag: '"v1"' } : {};
      return { status: 200, text: JSON.stringify(manifest()), headers };
    },
    getJson: async () => { throw new Error('not used'); },
  };
  const signal = new AbortController().signal;
  await loadDataManifest(http, signal, 1_000);
  withEtag = false;
  await loadDataManifest(http, signal, 1_001, { force: true });
  await loadDataManifest(http, signal, 1_002, { force: true });
  assert.equal(headersSeen[0]?.['If-None-Match'], undefined);
  assert.equal(headersSeen[1]?.['If-None-Match'], '"v1"');
  assert.equal(headersSeen[2]?.['If-None-Match'], undefined);
  resetDataManifestCache();
});

test('concurrent non-forced manifest loads share one request and keep individual cancellation', async () => {
  resetDataManifestCache();
  let primaryCalls = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const http: HttpClient = {
    getText: async (url) => {
      if (url.includes('/download/data-tanzil/')) throw new AppError('HTTP Code 404', 'http', 404);
      primaryCalls++;
      await gate;
      return { status: 200, text: JSON.stringify(manifest()), headers: {} };
    },
    getJson: async () => { throw new Error('not used'); },
  };
  const cancelledController = new AbortController();
  const liveController = new AbortController();
  const cancelled = loadDataManifest(http, cancelledController.signal, 1_000);
  const live = loadDataManifest(http, liveController.signal, 1_000);
  assert.equal(primaryCalls, 1);
  cancelledController.abort();
  await assert.rejects(() => cancelled, (error: unknown) => error instanceof AppError && error.kind === 'cancelled');
  release();
  const result = await live;
  assert.equal(result.datasets['hadith-api__bukhari__eng']?.version, 3);
  assert.equal(primaryCalls, 1);
  resetDataManifestCache();
});

test('a slower older manifest response does not overwrite a newer cached manifest', async () => {
  resetDataManifestCache();
  const resolvers: Array<(value: { status: number; text: string; headers: Record<string, string> }) => void> = [];
  const http: HttpClient = {
    getText: (url) => {
      if (url.includes('/download/data-tanzil/')) return Promise.reject(new AppError('HTTP Code 404', 'http', 404));
      return new Promise(resolve => { resolvers.push(resolve); });
    },
    getJson: async () => { throw new Error('not used'); },
  };
  const first = loadDataManifest(http, new AbortController().signal, 1_000, { force: true });
  const second = loadDataManifest(http, new AbortController().signal, 5_000, { force: true });
  assert.equal(resolvers.length, 2);
  resolvers[1]!({ status: 200, text: JSON.stringify(manifest({ version: 4 })), headers: {} });
  assert.equal((await second).datasets['hadith-api__bukhari__eng']?.version, 4);
  resolvers[0]!({ status: 200, text: JSON.stringify(manifest({ version: 3 })), headers: {} });
  assert.equal((await first).datasets['hadith-api__bukhari__eng']?.version, 3);
  const cached = await loadDataManifest(http, new AbortController().signal, 5_001);
  assert.equal(cached.datasets['hadith-api__bukhari__eng']?.version, 4);
  assert.equal(resolvers.length, 2);
  resetDataManifestCache();
});

test('a cached manifest timestamp in the future is treated as stale', async () => {
  resetDataManifestCache();
  let primaryCalls = 0;
  const http: HttpClient = {
    getText: async (url) => {
      if (url.includes('/download/data-tanzil/')) throw new AppError('HTTP Code 404', 'http', 404);
      primaryCalls++;
      return { status: 200, text: JSON.stringify(manifest()), headers: {} };
    },
    getJson: async () => { throw new Error('not used'); },
  };
  const signal = new AbortController().signal;
  await loadDataManifest(http, signal, 10_000);
  await loadDataManifest(http, signal, 5_000);
  assert.equal(primaryCalls, 2);
  resetDataManifestCache();
});
