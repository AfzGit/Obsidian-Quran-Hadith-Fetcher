import type { OfflineDatabaseCategory, OfflineDatabaseDefinition, InstalledOfflineDatabase } from '../domain/offline';
import type { ProviderKind } from '../domain/models';
import type { HttpClient } from './http';
import { AppError, isInternetUnavailable } from './errors';
export const DATA_RELEASE_TAG = 'data';
export const DATA_EXTRA_RELEASE_TAGS = ['data-tanzil'] as const;
export const DATA_RELEASE_TAGS = [DATA_RELEASE_TAG, ...DATA_EXTRA_RELEASE_TAGS] as const;
export type DataReleaseTag = (typeof DATA_RELEASE_TAGS)[number];
export function dataReleaseBaseUrl(tag: DataReleaseTag = DATA_RELEASE_TAG): string {
  return `https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases/download/${tag}`;
}
export function isDataReleaseTag(value: unknown): value is DataReleaseTag {
  return typeof value === 'string' && (DATA_RELEASE_TAGS as readonly string[]).includes(value);
}
export const DATA_MANIFEST_SCHEMA_VERSION = 1;
const MANIFEST_TTL_MS = 10 * 60 * 1000; const MANIFEST_TIMEOUT_MS = 30_000;
const CATEGORIES: readonly OfflineDatabaseCategory[] = ['quran', 'quran-translation', 'hadith', 'tafsir'];
const KINDS: readonly ProviderKind[] = ['quran', 'hadith', 'tafsir'];
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
const SHA256 = /^[0-9a-f]{64}$/iu;
export interface DataManifestDataset { file: string; version: number; sha256: string; size: number; updatedAt: string; removed: boolean; release: DataReleaseTag; providerId?: string; kind?: ProviderKind; label?: string; description?: string; category?: OfflineDatabaseCategory; categories?: readonly OfflineDatabaseCategory[]; languages?: readonly string[]; }
export interface DataManifest { schemaVersion: 1; updatedAt: string; datasets: Record<string, DataManifestDataset>; }
export type DataManifestUpdateState = 'not-installed'|'up-to-date'|'update-available'|'differs'|'removed'|'installed-unknown';
export class DataManifestError extends Error {
  constructor(message: string, options?: { cause?: unknown }) { super(message, options); this.name = 'DataManifestError'; }
} export class DataManifestUnavailableError extends DataManifestError {
  constructor(message = 'The database list is unavailable. Check your connection and try again.', options?: { cause?: unknown }) {
    super(message, options); this.name = 'DataManifestUnavailableError';
  }
} function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
} function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
function safeName(value: string): boolean { return SAFE_NAME.test(value) && !value.includes('..'); }
export function isSafeDataManifestKey(value: string): boolean { return safeName(value); }
export function isSafeDataManifestFile(value: string): boolean { return safeName(value) && value.endsWith('.json.gz'); }
function isoDate(value: unknown): string | undefined { const raw = text(value);
  return raw && Number.isFinite(Date.parse(raw)) ? raw : undefined;
} function parseVersion(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : undefined;
}
function parseCategories(value: unknown): readonly OfflineDatabaseCategory[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const categories = value.filter((item): item is OfflineDatabaseCategory => CATEGORIES.includes(item as OfflineDatabaseCategory));
  return categories.length ? categories : undefined;
} function parseDataset(value: unknown, defaultRelease: DataReleaseTag): DataManifestDataset | undefined {
  if (!isRecord(value)) return undefined; const file = text(value.file);
  if (value.release !== undefined && !isDataReleaseTag(value.release)) return undefined;
  const release = isDataReleaseTag(value.release) ? value.release : defaultRelease;
  const version = parseVersion(value.version);
  const sha256 = text(value.sha256);
  const size = typeof value.size === 'number' && Number.isInteger(value.size) && value.size >= 0 ? value.size : undefined;
  const updatedAt = isoDate(value.updatedAt);
  if (!file || !isSafeDataManifestFile(file) || !version || !sha256 || !SHA256.test(sha256) || size === undefined || !updatedAt) return undefined;
  if (typeof value.removed !== 'boolean') return undefined;
  const providerId = text(value.providerId);
  const kind = KINDS.includes(value.kind as ProviderKind) ? value.kind as ProviderKind : undefined;
  const label = text(value.label); const description = text(value.description);
  const category = CATEGORIES.includes(value.category as OfflineDatabaseCategory) ? value.category as OfflineDatabaseCategory : undefined;
  const categories = parseCategories(value.categories);
  const languages = Array.isArray(value.languages)
    ? value.languages.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : undefined; return {
    file, version, sha256, size, updatedAt, removed: value.removed, release,
    ...(providerId ? { providerId } : {}), ...(kind ? { kind } : {}), ...(label ? { label } : {}),
    ...(description ? { description } : {}), ...(category ? { category } : {}),
    ...(categories ? { categories } : {}), ...(languages?.length ? { languages } : {}),
  };
} export function parseDataManifest(raw: unknown, defaultRelease: DataReleaseTag = DATA_RELEASE_TAG): DataManifest {
  if (!isRecord(raw)) throw new DataManifestError('The database list is malformed.');
  if (raw.schemaVersion !== DATA_MANIFEST_SCHEMA_VERSION) throw new DataManifestError('This plugin version cannot read the database list; please update the plugin.');
  const updatedAt = isoDate(raw.updatedAt);
  if (!updatedAt) throw new DataManifestError('The database list is missing its update time.');
  if (!isRecord(raw.datasets)) throw new DataManifestError('The database list has no datasets.');
  const datasets: Record<string, DataManifestDataset> = {};
  for (const [key, value] of Object.entries(raw.datasets)) {
    if (!isSafeDataManifestKey(key)) throw new DataManifestError(`The database list contains an unsafe dataset ID: ${key}`);
    const dataset = parseDataset(value, defaultRelease);
    if (!dataset) throw new DataManifestError(`The database list has an invalid entry for ${key}.`);
    datasets[key] = dataset;
  } return { schemaVersion: 1, updatedAt, datasets };
}
export function dataManifestKeyForDatabaseId(databaseId: string): string { return databaseId.replace(/:/gu, '__'); }
export function databaseIdForDataManifestKey(key: string): string { return key.replace(/__/gu, ':'); }
export function dataManifestAssetUrl(file: string, release: DataReleaseTag = DATA_RELEASE_TAG): string { return `${dataReleaseBaseUrl(release)}/${encodeURIComponent(file)}`; }
export function isPublishedOfflineDataset(definition: OfflineDatabaseDefinition): boolean {
  const part = definition.parts[0];
  const release = definition.dataset?.release ?? DATA_RELEASE_TAG;
  return Boolean(definition.dataset && !definition.dataset.removed && definition.parts.length === 1
    && isDataReleaseTag(release)
    && part?.id === 'dataset' && isSafeDataManifestFile(part.fileName) && part.url === dataManifestAssetUrl(part.fileName, release));
} function inferredKind(providerId: string): ProviderKind {
  if (['sunnahcom', 'all-hadith-books', 'sunan-io'].includes(providerId) || providerId.startsWith('hadith')) return 'hadith';
  if (providerId.startsWith('tafsir')) return 'tafsir'; return 'quran';
}
export function dataManifestDefinitions(manifest: DataManifest): OfflineDatabaseDefinition[] {
  return Object.entries(manifest.datasets).map(([key, entry]) => {
    const id = databaseIdForDataManifestKey(key);
    const providerId = entry.providerId ?? key.split('__')[0] ?? id.split(':')[0] ?? 'unknown';
    const kind = entry.kind ?? inferredKind(providerId);
    const label = entry.label ?? id;
    const categories = entry.categories
      ?? (entry.category ? [entry.category] : kind === 'hadith' ? ['hadith'] : kind === 'tafsir' ? ['tafsir'] : ['quran']);
    return {
      id, providerId, kind, ...(entry.category ? { category: entry.category } : {}), categories, label,
      description: entry.description ?? `Published offline dataset ${key}.`,
      ...(entry.languages ? { languages: entry.languages } : {}),
      parts: [{ id: 'dataset', label, url: dataManifestAssetUrl(entry.file, entry.release), fileName: entry.file, encoding: 'gzip', bundle: true, sha256: entry.sha256 }],
      dataset: { key, version: entry.version, sha256: entry.sha256, size: entry.size, updatedAt: entry.updatedAt, removed: entry.removed, release: entry.release },
    };
  });
}
export function dataManifestUpdateState(definition: OfflineDatabaseDefinition, installed: InstalledOfflineDatabase | undefined): DataManifestUpdateState {
  if (!definition.dataset) return installed ? 'installed-unknown' : 'not-installed';
  if (definition.dataset.removed) return 'removed';
  if (!installed) return 'not-installed';
  if (installed.version === undefined) return 'update-available';
  if (definition.dataset.version > installed.version) return 'update-available';
  if (installed.sha256 === undefined) return 'installed-unknown';
  return definition.dataset.sha256 === installed.sha256 ? 'up-to-date' : 'differs';
}
interface ManifestCacheEntry {
  manifest: DataManifest;
  primary: DataManifest;
  fetchedAt: number;
  etags: Partial<Record<DataReleaseTag, string>>;
  extras: Partial<Record<DataReleaseTag, DataManifest>>;
}
let manifestCache: ManifestCacheEntry | null = null;
let manifestLoadGeneration = 0;
interface ManifestWaiter {
  signal: AbortSignal;
  onProgress?: (percent: number, detail: string) => void;
}
interface SharedManifestLoad {
  controller: AbortController;
  waiters: Set<ManifestWaiter>;
  promise: Promise<DataManifest>;
}
let activeManifestLoad: SharedManifestLoad | null = null;
export function resetDataManifestCache(): void {
  manifestCache = null;
  manifestLoadGeneration++;
  const active = activeManifestLoad;
  activeManifestLoad = null;
  if (active) active.controller.abort();
}
export interface DataManifestLoadOptions { force?: boolean; onProgress?: (percent: number, detail: string) => void; }
function isCancellationError(error: unknown): boolean {
  if (error instanceof AppError && error.kind === 'cancelled') return true;
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError';
}
function mergeManifests(primary: DataManifest, extras: readonly DataManifest[]): DataManifest {
  const datasets = { ...primary.datasets };
  let updatedAtMs = Date.parse(primary.updatedAt);
  for (const extra of extras) {
    for (const [key, entry] of Object.entries(extra.datasets)) if (!(key in datasets)) datasets[key] = entry;
    updatedAtMs = Math.max(updatedAtMs, Date.parse(extra.updatedAt));
  }
  const sorted = Object.fromEntries(Object.keys(datasets).sort().map(key => [key, datasets[key]!]));
  return { schemaVersion: 1, updatedAt: new Date(updatedAtMs).toISOString(), datasets: sorted };
}
async function fetchReleaseManifest(
  http: HttpClient, signal: AbortSignal, tag: DataReleaseTag, url: string, etag: string | undefined, isPrimary: boolean,
  onProgress: (percent: number, detail: string) => void,
): Promise<{ manifest?: DataManifest; status: 'ok' | 'not-modified'; etag?: string }> {
  let raw;
  if (isPrimary) onProgress(10, 'Connecting to the catalog server…');
  try {
    raw = await http.getText(url, signal, {
      ...(etag ? { headers: { 'If-None-Match': etag } } : {}),
      timeoutMs: MANIFEST_TIMEOUT_MS,
    });
  } catch (error) {
    if (isCancellationError(error) || signal.aborted) throw error;
    if (!isPrimary) throw error;
    throw new DataManifestUnavailableError(isInternetUnavailable(error) ? 'Internet is not reachable. Check your connection.' : undefined, { cause: error });
  }
  const responseEtag = raw.headers.etag ?? raw.headers.ETag;
  if (raw.status === 304) return { status: 'not-modified', ...(responseEtag ? { etag: responseEtag } : {}) };
  if (isPrimary) onProgress(45, 'Downloading catalog entries…');
  let parsed: DataManifest;
  try {
    if (isPrimary) onProgress(70, 'Validating catalog entries…');
    parsed = parseDataManifest(JSON.parse(raw.text), tag);
  } catch (error) {
    throw error instanceof DataManifestError ? error : new DataManifestError('The database list is malformed.', { cause: error });
  }
  if (isPrimary) onProgress(90, 'Catalog downloaded.');
  return { manifest: parsed, status: 'ok', ...(responseEtag ? { etag: responseEtag } : {}) };
}
function isManifestCacheFresh(entry: ManifestCacheEntry, now: number): boolean {
  const age = now - entry.fetchedAt;
  return Number.isFinite(age) && age >= 0 && age < MANIFEST_TTL_MS;
}
function waitForSharedManifest(shared: SharedManifestLoad, waiter: ManifestWaiter): Promise<DataManifest> {
  return new Promise<DataManifest>((resolve, reject) => {
    let settled = false;
    let onAbort: () => void = () => undefined;
    const detach = (): void => {
      waiter.signal.removeEventListener('abort', onAbort);
      shared.waiters.delete(waiter);
    };
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      detach();
      fn();
    };
    if (waiter.signal.aborted) {
      shared.waiters.delete(waiter);
      if (!shared.waiters.size) {
        if (activeManifestLoad === shared) activeManifestLoad = null;
        shared.controller.abort();
      }
      reject(new AppError('Operation cancelled.', 'cancelled'));
      return;
    }
    onAbort = (): void => {
      finish(() => reject(new AppError('Operation cancelled.', 'cancelled')));
      if (!shared.waiters.size) {
        if (activeManifestLoad === shared) activeManifestLoad = null;
        shared.controller.abort();
      }
    };
    waiter.signal.addEventListener('abort', onAbort, { once: true });
    shared.promise.then(
      value => finish(() => resolve(value)),
      error => finish(() => reject(error instanceof Error ? error : new Error(String(error)))),
    );
  });
}
async function performManifestLoad(
  http: HttpClient, signal: AbortSignal, now: number, report: (percent: number, detail: string) => void,
  generation: number, force: boolean,
): Promise<DataManifest> {
  if (signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
  const primaryTag = DATA_RELEASE_TAG;
  const etags: Partial<Record<DataReleaseTag, string>> = { ...(manifestCache?.etags ?? {}) };
  const extras: Partial<Record<DataReleaseTag, DataManifest>> = { ...(manifestCache?.extras ?? {}) };
  let primary: DataManifest;
  try {
    const primaryEtag = etags[primaryTag];
    const fetched = await fetchReleaseManifest(http, signal, primaryTag, `${dataReleaseBaseUrl(primaryTag)}/manifest.json`, primaryEtag, true, report);
    if (signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
    if (fetched.status === 'not-modified') {
      if (!manifestCache) throw new DataManifestError('The catalog server returned an empty response.');
      report(100, 'Catalog is up to date.');
      primary = manifestCache.primary;
      if (fetched.etag) etags[primaryTag] = fetched.etag;
    } else {
      primary = fetched.manifest!;
      if (fetched.etag) etags[primaryTag] = fetched.etag;
      else delete etags[primaryTag];
    }
  } catch (error) {
    if (isCancellationError(error) || signal.aborted) throw error;
    if (manifestCache && !force) { report(100, 'Network unavailable; using the saved catalog.'); return manifestCache.manifest; }
    if (error instanceof DataManifestError) {
      if (manifestCache && !force) { report(100, 'Catalog was invalid; using the saved copy.'); return manifestCache.manifest; }
      throw error;
    }
    if (error instanceof DataManifestUnavailableError) throw error;
    throw new DataManifestUnavailableError(isInternetUnavailable(error) ? 'Internet is not reachable. Check your connection.' : undefined, { cause: error });
  }
  const extraManifests: DataManifest[] = [];
  for (const tag of DATA_EXTRA_RELEASE_TAGS) {
    try {
      const fetched = await fetchReleaseManifest(http, signal, tag, `${dataReleaseBaseUrl(tag)}/manifest.json`, etags[tag], false, report);
      if (fetched.status === 'not-modified') {
        if (extras[tag]) extraManifests.push(extras[tag]);
        if (fetched.etag) etags[tag] = fetched.etag;
      } else {
        extras[tag] = fetched.manifest!;
        extraManifests.push(fetched.manifest!);
        if (fetched.etag) etags[tag] = fetched.etag;
        else delete etags[tag];
      }
    } catch (error) {
      if (isCancellationError(error) || signal.aborted) throw error;
      if (extras[tag]) extraManifests.push(extras[tag]);
    }
  }
  if (signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
  const manifest = mergeManifests(primary, extraManifests);
  if (generation === manifestLoadGeneration) {
    manifestCache = { manifest, primary, fetchedAt: now, etags, extras };
  }
  return manifest;
}
export async function loadDataManifest(http: HttpClient, signal: AbortSignal, now = Date.now(), options: DataManifestLoadOptions = {}): Promise<DataManifest> {
  const report = options.onProgress ?? (() => undefined);
  if (signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
  if (!options.force && manifestCache && isManifestCacheFresh(manifestCache, now)) {
    report(100, 'Using the saved catalog.'); return manifestCache.manifest;
  }
  if (options.force) {
    // A forced refresh supersedes any shareable load that is still running.
    activeManifestLoad = null;
    const generation = ++manifestLoadGeneration;
    return performManifestLoad(http, signal, now, report, generation, true);
  }
  const existing = activeManifestLoad;
  if (existing) {
    const waiter: ManifestWaiter = { signal, ...(options.onProgress ? { onProgress: options.onProgress } : {}) };
    existing.waiters.add(waiter);
    return waitForSharedManifest(existing, waiter);
  }
  const generation = ++manifestLoadGeneration;
  const controller = new AbortController();
  const waiters = new Set<ManifestWaiter>();
  const waiter: ManifestWaiter = { signal, ...(options.onProgress ? { onProgress: options.onProgress } : {}) };
  waiters.add(waiter);
  const dispatch = (percent: number, detail: string): void => {
    for (const current of waiters) current.onProgress?.(percent, detail);
  };
  const shared: SharedManifestLoad = {
    controller, waiters,
    promise: performManifestLoad(http, controller.signal, now, dispatch, generation, false),
  };
  const clearActive = (): void => { if (activeManifestLoad === shared) activeManifestLoad = null; };
  void shared.promise.then(clearActive, clearActive);
  activeManifestLoad = shared;
  return waitForSharedManifest(shared, waiter);
}
