import { createHash } from 'node:crypto';
import {
  DATA_MANIFEST_SCHEMA_VERSION,
  isSafeDataManifestFile,
  isSafeDataManifestKey,
  type DataManifest,
  type DataManifestDataset,
} from '../core/data-manifest';

type DatasetDisplayMetadata = Omit<DataManifestDataset, 'file' | 'version' | 'sha256' | 'size' | 'updatedAt' | 'removed'>;

export interface DatasetFileInput {
  /** Manifest key such as `hadith-api__bukhari__eng`. */
  key: string;
  data: Uint8Array;
  /** Defaults to `<key>.json.gz`. */
  file?: string;
  metadata?: DatasetDisplayMetadata;
}

export interface BuildDataManifestOptions {
  files: readonly DatasetFileInput[];
  previous?: DataManifest;
  /** Manifest keys to mark as removed (tombstones). */
  removed?: readonly string[];
  /** ISO timestamp used for new and changed entries. */
  now?: string;
}

function sha256Hex(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function providerIdFor(key: string): string {
  return key.split('__')[0] ?? 'unknown';
}

function inferredKind(providerId: string): 'quran' | 'hadith' | 'tafsir' {
  if (providerId === 'sunnahcom' || providerId.startsWith('hadith')) return 'hadith';
  if (providerId.startsWith('tafsir')) return 'tafsir';
  return 'quran';
}

function defaultMetadata(key: string): DatasetDisplayMetadata {
  const providerId = providerIdFor(key);
  const kind = inferredKind(providerId);
  return {
    providerId,
    kind,
    label: key,
    description: `Published offline dataset ${key}.`,
  };
}

function mergedMetadata(
  previous: DataManifestDataset | undefined,
  key: string,
  supplied: DatasetDisplayMetadata | undefined,
): DatasetDisplayMetadata {
  if (!previous) return { ...defaultMetadata(key), ...supplied };
  const existing: DatasetDisplayMetadata = {
    ...(previous.providerId ? { providerId: previous.providerId } : {}),
    ...(previous.kind ? { kind: previous.kind } : {}),
    ...(previous.label ? { label: previous.label } : {}),
    ...(previous.description ? { description: previous.description } : {}),
    ...(previous.category ? { category: previous.category } : {}),
    ...(previous.categories ? { categories: previous.categories } : {}),
    ...(previous.languages ? { languages: previous.languages } : {}),
  };
  return { ...existing, ...supplied };
}

function sortedDatasets(datasets: Record<string, DataManifestDataset>): Record<string, DataManifestDataset> {
  return Object.fromEntries(Object.keys(datasets).sort().map(key => [key, datasets[key]!]));
}

function stableDatasets(datasets: Record<string, DataManifestDataset>): string {
  return JSON.stringify(sortedDatasets(datasets));
}

/**
 * Apply the manifest versioning rules. Unchanged hashes keep their version and
 * per-dataset update time; changed hashes increment by one. Removed datasets
 * remain as tombstones, and restoring one continues its version history.
 */
export function buildDataManifest(options: BuildDataManifestOptions): DataManifest {
  const now = options.now ?? new Date().toISOString();
  assert(Number.isFinite(Date.parse(now)), `Invalid manifest timestamp: ${now}`);
  const previous = options.previous;
  const next: Record<string, DataManifestDataset> = { ...(previous?.datasets ?? {}) };
  const seenKeys = new Set<string>();
  const seenFiles = new Set<string>();

  for (const file of [...options.files].sort((a, b) => a.key.localeCompare(b.key))) {
    assert(isSafeDataManifestKey(file.key), `Invalid dataset ID: ${file.key}`);
    assert(!seenKeys.has(file.key), `Duplicate dataset ID: ${file.key}`);
    seenKeys.add(file.key);
    const fileName = file.file ?? `${file.key}.json.gz`;
    assert(isSafeDataManifestFile(fileName), `Invalid dataset file name for ${file.key}: ${fileName}`);
    assert(!seenFiles.has(fileName), `Duplicate dataset file name: ${fileName}`);
    seenFiles.add(fileName);

    const sha256 = sha256Hex(file.data);
    const previousEntry = previous?.datasets[file.key];
    const metadata = mergedMetadata(previousEntry, file.key, file.metadata);
    if (!previousEntry) {
      next[file.key] = {
        ...metadata,
        file: fileName,
        version: 1,
        sha256,
        size: file.data.byteLength,
        updatedAt: now,
        removed: false,
      };
      continue;
    }
    const changed = previousEntry.sha256 !== sha256;
    next[file.key] = {
      ...metadata,
      file: fileName,
      version: changed ? previousEntry.version + 1 : previousEntry.version,
      sha256,
      size: file.data.byteLength,
      updatedAt: changed ? now : previousEntry.updatedAt,
      removed: false,
    };
  }

  for (const key of [...(options.removed ?? [])].sort()) {
    assert(isSafeDataManifestKey(key), `Invalid removed dataset ID: ${key}`);
    const previousEntry = previous?.datasets[key];
    assert(previousEntry, `Cannot remove dataset ${key}: it is not in the previous manifest.`);
    if (!previousEntry.removed) next[key] = { ...previousEntry, removed: true };
  }

  const datasets = sortedDatasets(next);
  const topLevelUpdatedAt = previous && stableDatasets(previous.datasets) === stableDatasets(datasets)
    ? previous.updatedAt
    : now;
  return { schemaVersion: DATA_MANIFEST_SCHEMA_VERSION, updatedAt: topLevelUpdatedAt, datasets };
}

/** Stable pretty JSON used by the publishing script and deterministic tests. */
export function formatDataManifest(manifest: DataManifest): string {
  return `${JSON.stringify({ ...manifest, datasets: sortedDatasets(manifest.datasets) }, null, 2)}\n`;
}
