import { createHash } from 'node:crypto';

export const DATA_MANIFEST_SCHEMA_VERSION = 1;
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;

function isSafeKey(value) {
  return SAFE_NAME.test(value) && !value.includes('..');
}

function isSafeFile(value) {
  return isSafeKey(value) && value.endsWith('.json.gz');
}

function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function providerIdFor(key) {
  return key.split('__')[0] ?? 'unknown';
}

function inferredKind(providerId) {
  if (providerId === 'sunnahcom' || providerId.startsWith('hadith')) return 'hadith';
  if (providerId.startsWith('tafsir')) return 'tafsir';
  return 'quran';
}

function defaultMetadata(key) {
  const providerId = providerIdFor(key);
  const kind = inferredKind(providerId);
  return {
    providerId,
    kind,
    label: key,
    description: `Published offline dataset ${key}.`,
  };
}

function mergedMetadata(previous, key, supplied) {
  if (!previous) return { ...defaultMetadata(key), ...supplied };
  const existing = {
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

function sortedDatasets(datasets) {
  return Object.fromEntries(Object.keys(datasets).sort().map(key => [key, datasets[key]]));
}

function stableDatasets(datasets) {
  return JSON.stringify(sortedDatasets(datasets));
}

/**
 * Apply the manifest versioning rules. Unchanged hashes keep their version and
 * per-dataset update time; changed hashes increment by one. Removed datasets
 * remain as tombstones, and restoring one continues its version history.
 */
export function buildDataManifest(options) {
  const now = options.now ?? new Date().toISOString();
  assert(Number.isFinite(Date.parse(now)), `Invalid manifest timestamp: ${now}`);
  const previous = options.previous;
  const next = { ...(previous?.datasets ?? {}) };
  const seenKeys = new Set();
  const seenFiles = new Set();

  for (const file of [...options.files].sort((a, b) => a.key.localeCompare(b.key))) {
    assert(isSafeKey(file.key), `Invalid dataset ID: ${file.key}`);
    assert(!seenKeys.has(file.key), `Duplicate dataset ID: ${file.key}`);
    seenKeys.add(file.key);
    const fileName = file.file ?? `${file.key}.json.gz`;
    assert(isSafeFile(fileName), `Invalid dataset file name for ${file.key}: ${fileName}`);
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
    assert(isSafeKey(key), `Invalid removed dataset ID: ${key}`);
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
export function formatDataManifest(manifest) {
  return `${JSON.stringify({ ...manifest, datasets: sortedDatasets(manifest.datasets) }, null, 2)}\n`;
}
