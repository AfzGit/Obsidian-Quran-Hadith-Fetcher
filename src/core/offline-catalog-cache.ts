import type { DataManifest } from './data-manifest';
import { dataManifestDefinitions, parseDataManifest } from './data-manifest';
import type { InstalledOfflineDatabase, OfflineDatabaseDefinition } from '../domain/offline';
import { normalizeOfflineLabel, offlineDefinitionLanguages, prepareOfflineDefinitions } from './offline-catalog';

/** Reuse a saved catalog for 30 days before refreshing it. */
export const OFFLINE_CATALOG_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const OFFLINE_CATALOG_SCHEMA_VERSION = 1;

export interface CachedOfflineCatalog {
  fetchedAt: number;
  manifest: DataManifest;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validate a catalog file read from disk. Malformed or unsupported files are
 * treated as a cache miss so a broken file can never prevent the manager from
 * opening or keep a stale catalog alive forever.
 */
export function parseCachedOfflineCatalog(raw: unknown): CachedOfflineCatalog | null {
  if (!isRecord(raw) || raw.schemaVersion !== OFFLINE_CATALOG_SCHEMA_VERSION) return null;
  const fetchedAt = raw.fetchedAt;
  if (typeof fetchedAt !== 'number' || !Number.isFinite(fetchedAt) || fetchedAt <= 0) return null;
  try {
    return { fetchedAt, manifest: parseDataManifest(raw.manifest) };
  } catch {
    return null;
  }
}

export function serializeCachedOfflineCatalog(catalog: CachedOfflineCatalog): string {
  return JSON.stringify({
    schemaVersion: OFFLINE_CATALOG_SCHEMA_VERSION,
    fetchedAt: catalog.fetchedAt,
    manifest: catalog.manifest,
  });
}

export function isCachedOfflineCatalogFresh(fetchedAt: number, now = Date.now()): boolean {
  return now - fetchedAt < OFFLINE_CATALOG_MAX_AGE_MS;
}

/** Convert the published manifest into the definition shape used by the manager. */
export function catalogDefinitionsFromManifest(manifest: DataManifest): OfflineDatabaseDefinition[] {
  return dataManifestDefinitions(manifest);
}

/**
 * Minimal entries for databases that are already installed. Used when no saved
 * catalog exists (first run offline, cache cleared) so downloaded books stay
 * visible and removable.
 */
export function installedCatalogDefinitions(installed: readonly InstalledOfflineDatabase[]): OfflineDatabaseDefinition[] {
  return installed.map(item => {
    const definition: OfflineDatabaseDefinition = {
      id: item.id,
      providerId: item.providerId,
      kind: item.kind,
      label: normalizeOfflineLabel(item.label),
      description: item.description || 'Installed offline database.',
      parts: [],
      ...(item.category ? { category: item.category } : {}),
      ...(item.categories ? { categories: item.categories } : {}),
    };
    return {
      ...definition,
      languages: offlineDefinitionLanguages(definition),
    };
  });
}

function sortOfflineDefinitions(definitions: readonly OfflineDatabaseDefinition[]): OfflineDatabaseDefinition[] {
  return [...definitions].sort((a, b) => `${a.providerId}:${a.label}`.localeCompare(`${b.providerId}:${b.label}`));
}

/**
 * Merge the cached/downloaded catalog with installed-only records. A catalog
 * entry always wins because it carries install parts and dataset metadata; an
 * installed database that the catalog does not know about remains usable.
 */
export function mergeOfflineCatalog(
  catalog: readonly OfflineDatabaseDefinition[],
  installed: readonly InstalledOfflineDatabase[],
): OfflineDatabaseDefinition[] {
  const known = new Set(catalog.map(item => item.id));
  const installedOnly = installedCatalogDefinitions(installed.filter(item => !known.has(item.id)));
  return sortOfflineDefinitions(prepareOfflineDefinitions([...catalog, ...installedOnly]));
}

/** Short, human-readable cache age for the manager description. */
export function formatCatalogAge(fetchedAt: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - fetchedAt) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}
