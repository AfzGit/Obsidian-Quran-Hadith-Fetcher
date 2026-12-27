import assert from 'node:assert/strict';
import test from 'node:test';
import type { InstalledOfflineDatabase, OfflineDatabaseStore } from '../../domain/offline.js';
import { parseDataManifest } from '../../core/data-manifest.js';
import {
  OFFLINE_CATALOG_CLOCK_SKEW_MS,
  OFFLINE_CATALOG_MAX_AGE_MS,
  catalogDefinitionsFromManifest,
  formatCatalogAge,
  installedCatalogDefinitions,
  isCachedOfflineCatalogFresh,
  mergeOfflineCatalog,
  offlineCatalogRefreshReason,
  parseCachedOfflineCatalog,
  serializeCachedOfflineCatalog,
} from '../../core/offline-catalog-cache.js';
import { isOfflineDatabaseInstalled } from '../../core/offline-access.js';

const SHA = 'a'.repeat(64);

function manifest(overrides: Record<string, unknown> = {}) {
  return parseDataManifest({
    schemaVersion: 1,
    updatedAt: '2026-12-02T10:00:00Z',
    datasets: {
      'hadith-api__bukhari__eng': {
        file: 'hadith-api__bukhari__eng.json.gz',
        version: 3,
        sha256: SHA,
        size: 100,
        updatedAt: '2026-12-02T09:50:00Z',
        removed: false,
        providerId: 'hadith-api',
        kind: 'hadith',
        label: 'Sahih Al-Bukhari — EN',
        description: 'Arabic and English.',
        languages: ['ar', 'en'],
        ...overrides,
      },
    },
  });
}

function installed(overrides: Partial<InstalledOfflineDatabase> = {}): InstalledOfflineDatabase {
  return {
    id: 'hadith-api:bukhari:eng',
    providerId: 'hadith-api',
    kind: 'hadith',
    label: 'Sahih Al-Bukhari — EN',
    description: '',
    installedAt: 1,
    sizeBytes: 1,
    parts: ['dataset'],
    ...overrides,
  };
}

test('saved catalogs round-trip and reject malformed files', () => {
  const cached = { fetchedAt: 1_000, pluginVersion: '2.2.6', manifest: manifest() };
  const parsed = parseCachedOfflineCatalog(JSON.parse(serializeCachedOfflineCatalog(cached)));
  assert.equal(parsed?.fetchedAt, 1_000);
  assert.equal(parsed?.pluginVersion, '2.2.6');
  assert.equal(parsed?.manifest.datasets['hadith-api__bukhari__eng']?.version, 3);
  const legacy = parseCachedOfflineCatalog({ schemaVersion: 1, fetchedAt: 1_000, manifest: manifest() });
  assert.equal(legacy?.fetchedAt, 1_000);
  assert.equal(legacy?.pluginVersion, undefined);

  assert.equal(parseCachedOfflineCatalog(null), null);
  assert.equal(parseCachedOfflineCatalog({ schemaVersion: 2, fetchedAt: 1, manifest: manifest() }), null);
  assert.equal(parseCachedOfflineCatalog({ schemaVersion: 1, fetchedAt: 'now', manifest: manifest() }), null);
  assert.equal(parseCachedOfflineCatalog({ schemaVersion: 1, fetchedAt: 1, manifest: { bad: true } }), null);
});

test('catalog freshness switches at thirty days', () => {
  const now = 100 * OFFLINE_CATALOG_MAX_AGE_MS;
  assert.equal(isCachedOfflineCatalogFresh(now - OFFLINE_CATALOG_MAX_AGE_MS + 1, now), true);
  assert.equal(isCachedOfflineCatalogFresh(now - OFFLINE_CATALOG_MAX_AGE_MS, now), false);
  assert.equal(isCachedOfflineCatalogFresh(now - OFFLINE_CATALOG_MAX_AGE_MS - 1, now), false);
});

test('future catalog timestamps are rejected or treated as stale', () => {
  const now = 100 * OFFLINE_CATALOG_MAX_AGE_MS;
  assert.equal(isCachedOfflineCatalogFresh(now + OFFLINE_CATALOG_CLOCK_SKEW_MS, now), true);
  assert.equal(isCachedOfflineCatalogFresh(now + OFFLINE_CATALOG_CLOCK_SKEW_MS + 1, now), false);
  assert.equal(isCachedOfflineCatalogFresh(Number.NaN, now), false);
  const farFuture = Date.now() + OFFLINE_CATALOG_MAX_AGE_MS * 2;
  assert.equal(parseCachedOfflineCatalog({ schemaVersion: 1, fetchedAt: farFuture, manifest: manifest() }), null);
  assert.equal(offlineCatalogRefreshReason({ fetchedAt: farFuture, pluginVersion: '2.2.6' }, '2.2.6'), 'age');
  const skew = Date.now() + OFFLINE_CATALOG_CLOCK_SKEW_MS / 2;
  assert.notEqual(parseCachedOfflineCatalog({ schemaVersion: 1, fetchedAt: skew, manifest: manifest() }), null);
});

test('a new plugin version invalidates the saved catalog even when it is recent', () => {
  const now = 1_000;
  assert.equal(offlineCatalogRefreshReason({ fetchedAt: now, pluginVersion: '2.2.5' }, '2.2.6', now), 'plugin-update');
  assert.equal(offlineCatalogRefreshReason({ fetchedAt: now }, '2.2.6', now), 'plugin-update');
  assert.equal(offlineCatalogRefreshReason({ fetchedAt: now, pluginVersion: '2.2.6' }, '2.2.6', now), null);
  assert.equal(offlineCatalogRefreshReason({ fetchedAt: now - OFFLINE_CATALOG_MAX_AGE_MS, pluginVersion: '2.2.6' }, '2.2.6', now), 'age');
  assert.equal(offlineCatalogRefreshReason({ fetchedAt: now - OFFLINE_CATALOG_MAX_AGE_MS, pluginVersion: '2.2.5' }, '2.2.6', now), 'plugin-update');
});

test('catalog definitions carry dataset metadata and install parts', () => {
  const [definition] = catalogDefinitionsFromManifest(manifest());
  assert.equal(definition?.id, 'hadith-api:bukhari:eng');
  assert.equal(definition?.dataset?.version, 3);
  assert.equal(definition?.parts.length, 1);
});

test('installed databases produce a minimal usable catalog', () => {
  const [definition] = installedCatalogDefinitions([installed()]);
  assert.equal(definition?.id, 'hadith-api:bukhari:eng');
  assert.equal(definition?.label, 'Sahih Al-Bukhari — English');
  assert.deepEqual(definition?.languages, ['en']);
  assert.deepEqual(definition?.parts, []);
});

test('merging keeps catalog entries and adds installed-only databases', () => {
  const catalog = catalogDefinitionsFromManifest(manifest());
  const onlyInstalled = installed({
    id: 'hadith-unlocked:bukhari',
    providerId: 'hadith-unlocked',
    label: 'Sahih Al-Bukhari',
    parts: ['book'],
  });
  const merged = mergeOfflineCatalog(catalog, [installed(), onlyInstalled]);
  assert.deepEqual(merged.map(item => item.id).sort(), ['hadith-api:bukhari:eng', 'hadith-unlocked:bukhari']);
  const catalogEntry = merged.find(item => item.id === 'hadith-api:bukhari:eng');
  assert.equal(catalogEntry?.parts.length, 1);
  assert.equal(catalogEntry?.dataset?.version, 3);
  const installedOnly = merged.find(item => item.id === 'hadith-unlocked:bukhari');
  assert.deepEqual(installedOnly?.parts, []);
});

test('catalog ages are described in human terms', () => {
  const now = Date.UTC(2026, 11, 3, 12, 0, 0);
  assert.equal(formatCatalogAge(now, now), 'just now');
  assert.equal(formatCatalogAge(now - 60_000, now), '1 minute ago');
  assert.equal(formatCatalogAge(now - 2 * 60 * 60_000, now), '2 hours ago');
  assert.equal(formatCatalogAge(now - 34 * 24 * 60 * 60_000, now), '34 days ago');
});

test('offline availability uses the cheapest store lookup that exists', async () => {
  const hasStore = {
    has: async (id: string) => id === 'present',
    listInstalled: async () => [],
  } as unknown as OfflineDatabaseStore;
  assert.equal(await isOfflineDatabaseInstalled(hasStore, 'present'), true);
  assert.equal(await isOfflineDatabaseInstalled(hasStore, 'missing'), false);

  const idsStore = {
    installedIds: async () => new Set(['present']),
    listInstalled: async () => [],
  } as unknown as OfflineDatabaseStore;
  assert.equal(await isOfflineDatabaseInstalled(idsStore, 'present'), true);

  const listStore = {
    listInstalled: async () => [installed({ id: 'present' })],
  } as unknown as OfflineDatabaseStore;
  assert.equal(await isOfflineDatabaseInstalled(listStore, 'present'), true);
  assert.equal(await isOfflineDatabaseInstalled(undefined, 'present'), false);
});
