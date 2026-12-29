import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

export const DATA_MANIFEST_SCHEMA_VERSION = 1;
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
const METADATA_KEYS = Object.freeze(['providerId', 'kind', 'label', 'description', 'category', 'categories', 'languages']);
const METADATA_KINDS = new Set(['quran', 'hadith', 'tafsir']);
const METADATA_CATEGORIES = new Set(['quran', 'quran-translation', 'hadith', 'tafsir']);

/** True only for a JSON-style object: not null, not an array. */
export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Read a JSON input file for the publish CLIs. An explicitly supplied path must
 * exist and must contain an object; silently falling back to `{}` hides typos.
 */
export function readJsonObjectFile(filePath, label) {
  if (!existsSync(filePath)) throw new Error(`The ${label} file does not exist: ${filePath}`);
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`The ${label} file is not valid JSON: ${filePath} (${detail})`);
  }
  if (!isPlainObject(parsed)) throw new Error(`The ${label} file must contain a JSON object keyed by dataset ID: ${filePath}`);
  return parsed;
}

/** Reject the same dataset being uploaded and removed in one publish run. */
export function assertNoOverlappingDatasets(datasetKeys, removedKeys) {
  const removed = new Set(removedKeys ?? []);
  for (const key of datasetKeys) {
    assert(!removed.has(key), `Dataset ${key} cannot be both uploaded (--files) and removed (--remove): the inputs contradict each other.`);
  }
}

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
  if (['sunnahcom', 'all-hadith-books', 'sunan-io'].includes(providerId) || providerId.startsWith('hadith')) return 'hadith';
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

export function validateDatasetMetadata(metadata, key) {
  assert(isPlainObject(metadata), `Metadata for ${key} must be a JSON object.`);
  for (const field of Object.keys(metadata)) {
    assert(
      METADATA_KEYS.includes(field),
      `Metadata for ${key} contains unsupported field "${field}". Allowed fields: ${METADATA_KEYS.join(', ')}.`,
    );
  }
  if (Object.hasOwn(metadata, 'providerId')) {
    assert(typeof metadata.providerId === 'string' && metadata.providerId.trim().length > 0, `Metadata providerId for ${key} must be a non-empty string.`);
  }
  if (Object.hasOwn(metadata, 'kind')) {
    assert(METADATA_KINDS.has(metadata.kind), `Metadata kind for ${key} must be one of: quran, hadith, tafsir.`);
  }
  if (Object.hasOwn(metadata, 'label')) {
    assert(typeof metadata.label === 'string' && metadata.label.trim().length > 0, `Metadata label for ${key} must be a non-empty string.`);
  }
  if (Object.hasOwn(metadata, 'description')) {
    assert(typeof metadata.description === 'string' && metadata.description.trim().length > 0, `Metadata description for ${key} must be a non-empty string.`);
  }
  if (Object.hasOwn(metadata, 'category')) {
    assert(METADATA_CATEGORIES.has(metadata.category), `Metadata category for ${key} must be one of: quran, quran-translation, hadith, tafsir.`);
  }
  if (Object.hasOwn(metadata, 'categories')) {
    assert(Array.isArray(metadata.categories) && metadata.categories.length > 0, `Metadata categories for ${key} must be a non-empty array.`);
    for (const category of metadata.categories) {
      assert(METADATA_CATEGORIES.has(category), `Metadata categories for ${key} contains an unsupported category: ${String(category)}.`);
    }
  }
  if (Object.hasOwn(metadata, 'languages')) {
    assert(Array.isArray(metadata.languages) && metadata.languages.length > 0, `Metadata languages for ${key} must be a non-empty array.`);
    for (const language of metadata.languages) {
      assert(typeof language === 'string' && language.trim().length > 0, `Metadata languages for ${key} must contain non-empty strings.`);
    }
  }
  return metadata;
}

function mergedMetadata(previous, key, supplied) {
  if (supplied !== undefined) validateDatasetMetadata(supplied, key);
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
    // A key can also be uploaded in the same run (the publish CLIs reject that, but the
    // builder stays correct on its own). Prefer the entry already written to `next` so a
    // tombstone keeps the freshly computed sha/version instead of the stale record.
    const entry = next[key] ?? previous?.datasets[key];
    assert(entry, `Cannot remove dataset ${key}: it is not in the previous manifest.`);
    next[key] = { ...entry, removed: true };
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

/** Shared added/updated/unchanged/removed summary for manifest and publishing CLIs. */
export function summarizeManifestChanges(previous, next) {
  const previousDatasets = previous?.datasets ?? {};
  const nextDatasets = next?.datasets ?? {};
  const added = [];
  const updated = [];
  const unchanged = [];
  const removed = [];
  for (const [key, entry] of Object.entries(nextDatasets)) {
    const old = previousDatasets[key];
    if (entry.removed && !old?.removed) removed.push(key);
    if (!old) added.push(key);
    else if (old.sha256 !== entry.sha256) updated.push(key);
    else if (!old.removed && entry.removed) continue;
    else unchanged.push(key);
  }
  return {
    added: added.sort(),
    updated: updated.sort(),
    unchanged: unchanged.sort(),
    removed: removed.sort(),
  };
}
