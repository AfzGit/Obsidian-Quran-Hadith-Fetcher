import assert from 'node:assert/strict';
import test from 'node:test';
import {
  databaseBackupAssetUrl,
  databaseBackupDefinitions,
  databaseBackupFileName,
  fetchDatabaseBackupCatalog,
  fetchDatabaseBackupDefinitions,
  parseDatabaseBackupIndex,
  resolveLatestDatabaseBackup,
} from '../../core/database-backup.js';
import type { HttpClient } from '../../core/http.js';

function signal(): AbortSignal { return new AbortController().signal; }

class FakeHttp implements HttpClient {
  readonly calls: string[] = [];
  constructor(private readonly responses: Record<string, unknown>) {}
  async getText(url: string): Promise<{ status: number; text: string; headers: Record<string, string> }> {
    this.calls.push(url);
    const value = this.responses[url];
    if (value === undefined) throw new Error(`unexpected URL: ${url}`);
    return { status: 200, text: JSON.stringify(value), headers: {} };
  }
  async getJson<T>(url: string): Promise<{ status: number; json: T; headers: Record<string, string> }> {
    this.calls.push(url);
    const value = this.responses[url];
    if (value === undefined) throw new Error(`unexpected URL: ${url}`);
    return { status: 200, json: value as T, headers: {} };
  }
}

const releasesUrl = 'https://api.github.com/repos/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases?per_page=100';

test('database backup file names flatten database IDs', () => {
  assert.equal(databaseBackupFileName('quran-api:eng-muhammadtaqiudd'), 'quran-api-eng-muhammadtaqiudd.json');
  assert.equal(databaseBackupFileName('tafsir-spa5k:en-tafisr-ibn-kathir'), 'tafsir-spa5k-en-tafisr-ibn-kathir.json');
  assert.equal(databaseBackupFileName('  '), 'database.json');
});

test('latest database backup release wins by date and ignores other releases', async () => {
  const http = new FakeHttp({
    [releasesUrl]: [
      { tag_name: '1.3.7', published_at: '2026-12-01T00:00:00Z' },
      { tag_name: 'database-backup-2026-11-30', published_at: '2026-11-30T00:00:00Z' },
      { tag_name: 'database-backup-2026-12-02', published_at: '2026-12-02T00:00:00Z' },
      { tag_name: 'data-snapshot', name: 'Database Backup 2026-12-03', published_at: '2026-12-03T00:00:00Z' },
      { tag_name: 'sunnahcom-2026-12-01', published_at: '2026-12-01T00:00:00Z' },
    ],
  });
  assert.deepEqual(await resolveLatestDatabaseBackup(http, signal()), {
    tag: 'data-snapshot',
    date: '2026-12-03',
  });
});

test('database backup definitions point at bundled release assets', async () => {
  const indexUrl = databaseBackupAssetUrl('database-backup-2026-12-02', 'index.json');
  const http = new FakeHttp({
    [releasesUrl]: [{ tag_name: 'database-backup-2026-12-02', published_at: '2026-12-02T00:00:00Z' }],
    [indexUrl]: {
      version: 1,
      databases: [
        {
          id: 'sunnahcom:bukhari',
          providerId: 'sunnahcom',
          kind: 'hadith',
          label: 'Sahih Al-Bukhari',
          description: 'Sunnah.com offline database',
          file: 'sunnahcom-bukhari.json',
          sha256: 'a'.repeat(64),
        },
      ],
    },
  });
  const definitions = await fetchDatabaseBackupDefinitions(http, signal());
  assert.ok(definitions);
  assert.equal(definitions.length, 1);
  const definition = definitions[0]!;
  assert.equal(definition.id, 'sunnahcom:bukhari');
  assert.deepEqual(definition.backup, { tag: 'database-backup-2026-12-02', file: 'sunnahcom-bukhari.json' });
  assert.equal(definition.parts[0]?.bundle, true);
  assert.equal(definition.parts[0]?.sha256, 'a'.repeat(64));
  assert.equal(
    definition.parts[0]?.url,
    'https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases/download/database-backup-2026-12-02/sunnahcom-bukhari.json',
  );
});

test('database backup index rejects unsupported formats and keeps valid entries', () => {
  const index = parseDatabaseBackupIndex({
    version: 1,
    databases: [
      { id: 'a:b', providerId: 'a', kind: 'hadith', label: 'A', description: 'A', file: 'a-b.json' },
      { id: 'bad', providerId: 'a', kind: 'hadith', label: 'Bad', description: 'Bad', file: 'not-a-backup.txt' },
      { id: 'a:b', providerId: 'a', kind: 'hadith', label: 'Duplicate', description: 'Duplicate', file: 'a-b.json' },
    ],
  });
  assert.equal(index.databases.length, 1);
  assert.equal(index.databases[0]?.label, 'A');
  assert.throws(() => parseDatabaseBackupIndex({ version: 2, databases: [] }), /unsupported format/u);
  assert.throws(() => parseDatabaseBackupIndex({ version: 1 }), /no databases/u);
});

test('database backup definitions preserve categories and ordering', () => {
  const definitions = databaseBackupDefinitions({
    version: 1,
    databases: [{
      id: 'quran-api:arabic',
      providerId: 'quran-api',
      kind: 'quran',
      category: 'quran',
      categories: ['quran'],
      label: 'Quran Arabic',
      description: 'Arabic',
      file: 'quran-api-arabic.json',
    }],
  }, { tag: 'database-backup-2026-12-02', date: '2026-12-02' });
  assert.equal(definitions[0]?.category, 'quran');
  assert.deepEqual(definitions[0]?.categories, ['quran']);
});

test('database backup catalog keeps provider fallbacks and omits 404 databases', async () => {
  const indexUrl = databaseBackupAssetUrl('database-backup-2026-12-02', 'index.json');
  const http = new FakeHttp({
    [releasesUrl]: [{ tag_name: 'database-backup-2026-12-02', published_at: '2026-12-02T00:00:00Z' }],
    [indexUrl]: {
      version: 1,
      databases: [],
      fallbacks: [{
        id: 'hadith-unlocked:bukhari',
        providerId: 'hadith-unlocked',
        kind: 'hadith',
        label: 'Sahih Al-Bukhari',
        description: 'Provider fallback',
        parts: [{ id: 'book', label: 'Book', url: 'https://hadithunlocked.com/bukhari.json', fileName: 'book.json' }],
      }],
      unavailable: [{
        id: 'tafsir-spa5k:missing',
        providerId: 'tafsir-spa5k',
        kind: 'tafsir',
        label: 'Missing Tafsir',
        reason: 'HTTP 404',
      }],
    },
  });
  const catalog = await fetchDatabaseBackupCatalog(http, signal());
  assert.ok(catalog);
  assert.equal(catalog.databases.length, 0);
  assert.equal(catalog.fallbacks.length, 1);
  assert.equal(catalog.fallbacks[0]?.parts[0]?.url, 'https://hadithunlocked.com/bukhari.json');
  assert.equal(catalog.fallbacks[0]?.parts[0]?.bundle, undefined);
  assert.equal(catalog.unavailable.length, 1);
  assert.equal(catalog.unavailable[0]?.reason, 'HTTP 404');
});
