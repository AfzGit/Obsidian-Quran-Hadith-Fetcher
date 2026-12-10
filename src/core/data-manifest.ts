import type { OfflineDatabaseCategory, OfflineDatabaseDefinition, InstalledOfflineDatabase } from '../domain/offline';
import type { ProviderKind } from '../domain/models';
import type { HttpClient } from './http';
import { AppError, isInternetUnavailable } from './errors';

export const DATA_RELEASE_TAG = 'data';
export const DATA_RELEASE_BASE_URL = `https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases/download/${DATA_RELEASE_TAG}`;
export const DATA_MANIFEST_SCHEMA_VERSION = 1;

const MANIFEST_TTL_MS = 10 * 60 * 1000;
const MANIFEST_TIMEOUT_MS = 30_000;
const CATEGORIES: readonly OfflineDatabaseCategory[] = ['quran', 'quran-translation', 'hadith', 'tafsir'];
const KINDS: readonly ProviderKind[] = ['quran', 'hadith', 'tafsir'];
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
const SHA256 = /^[0-9a-f]{64}$/iu;

export interface DataManifestDataset {
  file: string;
  version: number;
  sha256: string;
  size: number;
  updatedAt: string;
  removed: boolean;
  /** Optional display metadata; the publisher includes it for a complete catalog. */
  providerId?: string;
  kind?: ProviderKind;
  label?: string;
  description?: string;
  category?: OfflineDatabaseCategory;
  categories?: readonly OfflineDatabaseCategory[];
  languages?: readonly string[];
}

export interface DataManifest {
  schemaVersion: 1;
  updatedAt: string;
  datasets: Record<string, DataManifestDataset>;
}

export type DataManifestUpdateState =
  | 'not-installed'
  | 'up-to-date'
  | 'update-available'
  | 'differs'
  | 'removed'
  | 'installed-unknown';

export class DataManifestError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'DataManifestError';
  }
}

export class DataManifestUnavailableError extends DataManifestError {
  constructor(message = 'The database list is unavailable. Check your connection and try again.', options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'DataManifestUnavailableError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function safeName(value: string): boolean {
  return SAFE_NAME.test(value) && !value.includes('..');
}

export function isSafeDataManifestKey(value: string): boolean {
  return safeName(value);
}

export function isSafeDataManifestFile(value: string): boolean {
  return safeName(value) && value.endsWith('.json.gz');
}

function isoDate(value: unknown): string | undefined {
  const raw = text(value);
  if (!raw) return undefined;
  return Number.isFinite(Date.parse(raw)) ? raw : undefined;
}

function parseInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : undefined;
}

function parseCategories(value: unknown): readonly OfflineDatabaseCategory[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const categories = value.filter((item): item is OfflineDatabaseCategory => CATEGORIES.includes(item as OfflineDatabaseCategory));
  return categories.length ? categories : undefined;
}

function parseDataset(value: unknown): DataManifestDataset | undefined {
  if (!isRecord(value)) return undefined;
  const file = text(value.file);
  const version = parseInt(value.version);
  const sha256 = text(value.sha256);
  const size = typeof value.size === 'number' && Number.isInteger(value.size) && value.size >= 0 ? value.size : undefined;
  const updatedAt = isoDate(value.updatedAt);
  if (!file || !isSafeDataManifestFile(file) || !version || !sha256 || !SHA256.test(sha256) || size === undefined || !updatedAt) return undefined;
  if (typeof value.removed !== 'boolean') return undefined;

  const providerId = text(value.providerId);
  const kind = KINDS.includes(value.kind as ProviderKind) ? value.kind as ProviderKind : undefined;
  const label = text(value.label);
  const description = text(value.description);
  const category = CATEGORIES.includes(value.category as OfflineDatabaseCategory)
    ? value.category as OfflineDatabaseCategory
    : undefined;
  const categories = parseCategories(value.categories);
  const languages = Array.isArray(value.languages)
    ? value.languages.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : undefined;
  return {
    file, version, sha256, size, updatedAt, removed: value.removed,
    ...(providerId ? { providerId } : {}),
    ...(kind ? { kind } : {}),
    ...(label ? { label } : {}),
    ...(description ? { description } : {}),
    ...(category ? { category } : {}),
    ...(categories ? { categories } : {}),
    ...(languages?.length ? { languages } : {}),
  };
}

/** Validate a downloaded manifest. Throws a friendly error for malformed or newer manifests. */
export function parseDataManifest(raw: unknown): DataManifest {
  if (!isRecord(raw)) throw new DataManifestError('The database list is malformed.');
  if (raw.schemaVersion !== DATA_MANIFEST_SCHEMA_VERSION) {
    throw new DataManifestError('This plugin version cannot read the database list; please update the plugin.');
  }
  const updatedAt = isoDate(raw.updatedAt);
  if (!updatedAt) throw new DataManifestError('The database list is missing its update time.');
  if (!isRecord(raw.datasets)) throw new DataManifestError('The database list has no datasets.');
  const datasets: Record<string, DataManifestDataset> = {};
  for (const [key, value] of Object.entries(raw.datasets)) {
    if (!isSafeDataManifestKey(key)) throw new DataManifestError(`The database list contains an unsafe dataset ID: ${key}`);
    const dataset = parseDataset(value);
    if (!dataset) throw new DataManifestError(`The database list has an invalid entry for ${key}.`);
    datasets[key] = dataset;
  }
  return { schemaVersion: 1, updatedAt, datasets };
}

/** Existing database IDs use `provider:collection:edition`; double underscores are safe in asset names. */
export function dataManifestKeyForDatabaseId(databaseId: string): string {
  return databaseId.replace(/:/gu, '__');
}

export function databaseIdForDataManifestKey(key: string): string {
  return key.replace(/__/gu, ':');
}

export function dataManifestAssetUrl(file: string): string {
  return `${DATA_RELEASE_BASE_URL}/${encodeURIComponent(file)}`;
}

/**
 * True only for a catalog entry that points at the rolling data release. This is
 * the install guard: provider definitions must never be used for runtime installs.
 */
export function isPublishedOfflineDataset(definition: OfflineDatabaseDefinition): boolean {
  const part = definition.parts[0];
  return Boolean(definition.dataset
    && !definition.dataset.removed
    && definition.parts.length === 1
    && part?.id === 'dataset'
    && isSafeDataManifestFile(part.fileName)
    && part.url === dataManifestAssetUrl(part.fileName));
}

function inferredKind(providerId: string): ProviderKind {
  if (providerId === 'sunnahcom' || providerId.startsWith('hadith')) return 'hadith';
  if (providerId.startsWith('tafsir')) return 'tafsir';
  return 'quran';
}

export function dataManifestDefinitions(manifest: DataManifest): OfflineDatabaseDefinition[] {
  return Object.entries(manifest.datasets).map(([key, entry]) => {
    const id = databaseIdForDataManifestKey(key);
    const providerId = entry.providerId ?? key.split('__')[0] ?? id.split(':')[0] ?? 'unknown';
    const kind = entry.kind ?? inferredKind(providerId);
    const label = entry.label ?? id;
    const categories = entry.categories ?? (kind === 'hadith' ? ['hadith'] : kind === 'tafsir' ? ['tafsir'] : ['quran']);
    return {
      id,
      providerId,
      kind,
      ...(entry.category ? { category: entry.category } : {}),
      categories,
      label,
      description: entry.description ?? `Published offline dataset ${key}.`,
      ...(entry.languages ? { languages: entry.languages } : {}),
      parts: [{
        id: 'dataset',
        label,
        url: dataManifestAssetUrl(entry.file),
        fileName: entry.file,
        encoding: 'gzip',
        bundle: true,
        sha256: entry.sha256,
      }],
      dataset: {
        key,
        version: entry.version,
        sha256: entry.sha256,
        size: entry.size,
        updatedAt: entry.updatedAt,
        removed: entry.removed,
      },
    };
  });
}

export function dataManifestUpdateState(
  definition: OfflineDatabaseDefinition,
  installed: InstalledOfflineDatabase | undefined,
): DataManifestUpdateState {
  if (!definition.dataset) return installed ? 'installed-unknown' : 'not-installed';
  if (definition.dataset.removed) return 'removed';
  if (!installed) return 'not-installed';
  if (installed.version === undefined) return 'update-available';
  if (definition.dataset.version > installed.version) return 'update-available';
  if (installed.sha256 === undefined) return 'installed-unknown';
  if (definition.dataset.sha256 === installed.sha256) return 'up-to-date';
  // A lower version is never "newer"; a differing hash is a distinct state.
  return 'differs';
}

let manifestCache: { manifest: DataManifest; fetchedAt: number; etag?: string } | null = null;

/** Clear the in-memory manifest cache; intended for tests and an explicit refresh. */
export function resetDataManifestCache(): void {
  manifestCache = null;
}

export interface DataManifestLoadOptions {
  /** Ignore the in-memory cache and perform a network request. */
  force?: boolean;
  /** Optional step reporting for UI progress displays. */
  onProgress?: (percent: number, detail: string) => void;
}

/** A user (or caller) cancellation must never be reported as a missing catalog. */
function isCancellationError(error: unknown): boolean {
  if (error instanceof AppError && error.kind === 'cancelled') return true;
  return typeof error === 'object'
    && error !== null
    && (error as { name?: unknown }).name === 'AbortError';
}

/**
 * Fetch the rolling data manifest with a short in-memory cache. On failure, an
 * existing copy (even an expired one) is used so installed databases remain
 * manageable while offline. `force` is used by the manual Refresh Catalog action.
 */
export async function loadDataManifest(
  http: HttpClient,
  signal: AbortSignal,
  now = Date.now(),
  options: DataManifestLoadOptions = {},
): Promise<DataManifest> {
  const report = options.onProgress ?? (() => undefined);
  if (!options.force && manifestCache && now - manifestCache.fetchedAt < MANIFEST_TTL_MS) {
    report(100, 'Using the saved catalog.');
    return manifestCache.manifest;
  }
  report(10, 'Connecting to the catalog server…');
  let raw;
  try {
    raw = await http.getText(
      `${DATA_RELEASE_BASE_URL}/manifest.json`,
      signal,
      {
        ...(manifestCache?.etag ? { headers: { 'If-None-Match': manifestCache.etag } } : {}),
        timeoutMs: MANIFEST_TIMEOUT_MS,
      },
    );
  } catch (error) {
    // Cancellation is not a network failure: rethrow it before the cache
    // fallback so callers can stop promptly instead of receiving stale data.
    if (isCancellationError(error) || signal.aborted) throw error;
    // A forced refresh is an explicit user action: report the failure so the
    // manager keeps the saved catalog instead of silently renewing its age.
    if (manifestCache && !options.force) {
      report(100, 'Network unavailable; using the saved catalog.');
      return manifestCache.manifest;
    }
    throw new DataManifestUnavailableError(
      isInternetUnavailable(error) ? 'Internet is not reachable. Check your connection.' : undefined,
      { cause: error },
    );
  }
  if (raw.status === 304 && manifestCache) {
    report(100, 'Catalog is up to date.');
    manifestCache.fetchedAt = now;
    return manifestCache.manifest;
  }
  report(45, 'Downloading catalog entries…');
  let manifest: DataManifest;
  try {
    report(70, 'Validating catalog entries…');
    manifest = parseDataManifest(JSON.parse(raw.text));
  } catch (error) {
    if (manifestCache && !options.force) {
      report(100, 'Catalog was invalid; using the saved copy.');
      return manifestCache.manifest;
    }
    throw error instanceof DataManifestError ? error : new DataManifestError('The database list is malformed.', { cause: error });
  }
  const etag = raw.headers.etag ?? raw.headers.ETag;
  manifestCache = { manifest, fetchedAt: now, ...(etag ? { etag } : {}) };
  report(90, 'Catalog downloaded.');
  return manifest;
}
