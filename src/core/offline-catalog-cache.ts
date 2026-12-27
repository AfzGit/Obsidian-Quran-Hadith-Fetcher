import type { DataManifest } from './data-manifest';
import { dataManifestDefinitions, parseDataManifest } from './data-manifest';
import type { InstalledOfflineDatabase, OfflineDatabaseDefinition } from '../domain/offline';
import { normalizeOfflineLabel, offlineDefinitionLanguages, prepareOfflineDefinitions } from './offline-catalog';
export const OFFLINE_CATALOG_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const OFFLINE_CATALOG_SCHEMA_VERSION = 1;
export const OFFLINE_CATALOG_CLOCK_SKEW_MS = 5 * 60 * 1000;
export interface CachedOfflineCatalog { fetchedAt: number; pluginVersion?: string; manifest: DataManifest; }
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function parseCachedOfflineCatalog(raw: unknown): CachedOfflineCatalog | null {
  if (!isRecord(raw) || raw.schemaVersion !== OFFLINE_CATALOG_SCHEMA_VERSION) return null;
  const fetchedAt = raw.fetchedAt;
  if (typeof fetchedAt !== 'number' || !Number.isFinite(fetchedAt) || fetchedAt <= 0) return null;
  if (fetchedAt > Date.now() + OFFLINE_CATALOG_CLOCK_SKEW_MS) return null;
  const pluginVersion = typeof raw.pluginVersion === 'string' && raw.pluginVersion.trim() ? raw.pluginVersion.trim() : undefined;
  try { return { fetchedAt, ...(pluginVersion ? { pluginVersion } : {}), manifest: parseDataManifest(raw.manifest) }; }
  catch { return null; }
}
export function serializeCachedOfflineCatalog(catalog: CachedOfflineCatalog): string {
  return JSON.stringify({ schemaVersion: OFFLINE_CATALOG_SCHEMA_VERSION, fetchedAt: catalog.fetchedAt, ...(catalog.pluginVersion ? { pluginVersion: catalog.pluginVersion } : {}), manifest: catalog.manifest });
}
export function isCachedOfflineCatalogFresh(fetchedAt: number, now = Date.now()): boolean {
  if (!Number.isFinite(fetchedAt) || !Number.isFinite(now)) return false;
  if (fetchedAt > now + OFFLINE_CATALOG_CLOCK_SKEW_MS) return false;
  return now - fetchedAt < OFFLINE_CATALOG_MAX_AGE_MS;
}
export type OfflineCatalogRefreshReason = 'age' | 'plugin-update';
/** A saved catalog is refreshed when it is older than 30 days or the plugin has been updated. */
export function offlineCatalogRefreshReason(catalog: Pick<CachedOfflineCatalog, 'fetchedAt' | 'pluginVersion'>, pluginVersion: string, now = Date.now()): OfflineCatalogRefreshReason | null {
  if (catalog.pluginVersion !== pluginVersion) return 'plugin-update';
  return isCachedOfflineCatalogFresh(catalog.fetchedAt, now) ? null : 'age';
}
export function catalogDefinitionsFromManifest(manifest: DataManifest): OfflineDatabaseDefinition[] {
  return dataManifestDefinitions(manifest);
}
export function installedCatalogDefinitions(installed: readonly InstalledOfflineDatabase[]): OfflineDatabaseDefinition[] {
  return installed.map(item => { const definition: OfflineDatabaseDefinition = {
      id: item.id, providerId: item.providerId, kind: item.kind, label: normalizeOfflineLabel(item.label),
      description: item.description || 'Installed offline database.', parts: [],
      ...(item.category ? { category: item.category } : {}), ...(item.categories ? { categories: item.categories } : {}),
    };
    return { ...definition, languages: offlineDefinitionLanguages(definition) };
  });
}
function sortOfflineDefinitions(definitions: readonly OfflineDatabaseDefinition[]): OfflineDatabaseDefinition[] {
  return [...definitions].sort((a, b) => `${a.providerId}:${a.label}`.localeCompare(`${b.providerId}:${b.label}`));
}
export function mergeOfflineCatalog(catalog: readonly OfflineDatabaseDefinition[], installed: readonly InstalledOfflineDatabase[]): OfflineDatabaseDefinition[] {
  const known = new Set(catalog.map(item => item.id));
  return sortOfflineDefinitions(prepareOfflineDefinitions([...catalog, ...installedCatalogDefinitions(installed.filter(item => !known.has(item.id)))]));
}
export function formatCatalogAge(fetchedAt: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - fetchedAt) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}
