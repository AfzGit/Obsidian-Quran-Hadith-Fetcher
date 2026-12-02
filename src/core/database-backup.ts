import type { HttpClient } from './http';
import type { OfflineDatabaseCategory, OfflineDatabaseDefinition } from '../domain/offline';

export const DATABASE_BACKUP_RELEASE_PREFIX = 'database-backup-';
export const DATABASE_BACKUP_INDEX_FILE = 'file-index.json';
export const DATABASE_BACKUP_INDEX_VERSION = 1;

const RELEASES_API = 'https://api.github.com/repos/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases?per_page=100';
const RELEASE_BASE = 'https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases/download';
const CATEGORIES: readonly OfflineDatabaseCategory[] = ['quran', 'quran-translation', 'hadith', 'tafsir'];

export interface DatabaseBackupSnapshot {
  tag: string;
  date: string;
}

export interface DatabaseBackupEntry {
  id: string;
  providerId: string;
  kind: 'quran' | 'hadith' | 'tafsir';
  category?: OfflineDatabaseCategory;
  categories?: readonly OfflineDatabaseCategory[];
  label: string;
  description: string;
  file: string;
  bytes?: number;
  sha256?: string;
}

export interface DatabaseBackupIndex {
  version: 1;
  createdAt?: string;
  databases: readonly DatabaseBackupEntry[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function databaseBackupDate(tag: string): string | undefined {
  if (!tag.startsWith(DATABASE_BACKUP_RELEASE_PREFIX)) return undefined;
  const date = tag.slice(DATABASE_BACKUP_RELEASE_PREFIX.length);
  return /^\d{4}-\d{2}-\d{2}$/u.test(date) ? date : undefined;
}

function databaseBackupTitleDate(name: string): string | undefined {
  const match = /^Database Backup (\d{4}-\d{2}-\d{2})$/iu.exec(name.trim());
  return match?.[1];
}

/**
 * Stable asset name for one offline database. Parentheses are deliberately
 * avoided: GitHub normalizes them when uploading release assets, which would
 * make the index URL differ from the stored asset name.
 */
export function databaseBackupFileName(databaseId: string): string {
  const slug = databaseId
    .replace(/[^a-zA-Z0-9._-]+/gu, '-')
    .replace(/-+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 180) || 'database';
  return `file-${slug}.json`;
}

function encodeAsset(file: string): string {
  return encodeURIComponent(file).replace(/[!'()*]/gu, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
}

export function databaseBackupAssetUrl(tag: string, file: string): string {
  return `${RELEASE_BASE}/${encodeAsset(tag)}/${encodeAsset(file)}`;
}

/**
 * Resolve the newest `database-backup-YYYY-MM-DD` release. Returns undefined when
 * no backup has been published yet, which makes callers fall back to providers.
 */
export async function resolveLatestDatabaseBackup(
  http: HttpClient,
  signal: AbortSignal,
): Promise<DatabaseBackupSnapshot | undefined> {
  const raw = await http.getJson<unknown>(RELEASES_API, signal);
  const releases = Array.isArray(raw.json) ? raw.json : [];
  const candidates: Array<DatabaseBackupSnapshot & { published: string }> = [];
  for (const value of releases) {
    if (!isRecord(value)) continue;
    const tag = text(value.tag_name);
    if (!tag) continue;
    const date = databaseBackupDate(tag) ?? databaseBackupTitleDate(text(value.name) ?? '');
    if (!date) continue;
    candidates.push({ tag, date, published: text(value.published_at) ?? '' });
  }
  candidates.sort((a, b) => b.date.localeCompare(a.date) || b.published.localeCompare(a.published));
  const latest = candidates[0];
  return latest ? { tag: latest.tag, date: latest.date } : undefined;
}

function parseEntry(value: unknown): DatabaseBackupEntry | undefined {
  if (!isRecord(value)) return undefined;
  const id = text(value.id);
  const providerId = text(value.providerId);
  const kind = value.kind;
  const label = text(value.label);
  const description = text(value.description);
  const file = text(value.file);
  if (!id || !providerId || !label || !description || !file) return undefined;
  if (kind !== 'quran' && kind !== 'hadith' && kind !== 'tafsir') return undefined;
  if (!file.startsWith('file-') || !file.endsWith('.json')) return undefined;
  const category = CATEGORIES.includes(value.category as OfflineDatabaseCategory)
    ? value.category as OfflineDatabaseCategory
    : undefined;
  const categories = Array.isArray(value.categories)
    ? value.categories.filter((item): item is OfflineDatabaseCategory => CATEGORIES.includes(item as OfflineDatabaseCategory))
    : undefined;
  const bytes = typeof value.bytes === 'number' && Number.isFinite(value.bytes) && value.bytes >= 0
    ? value.bytes
    : undefined;
  const sha256 = typeof value.sha256 === 'string' && /^[0-9a-f]{64}$/iu.test(value.sha256)
    ? value.sha256
    : undefined;
  return {
    id, providerId, kind, label, description, file,
    ...(category ? { category } : {}),
    ...(categories?.length ? { categories } : {}),
    ...(bytes !== undefined ? { bytes } : {}),
    ...(sha256 ? { sha256 } : {}),
  };
}

export function parseDatabaseBackupIndex(raw: unknown): DatabaseBackupIndex {
  if (!isRecord(raw) || raw.version !== DATABASE_BACKUP_INDEX_VERSION) {
    throw new Error('The database backup index has an unsupported format.');
  }
  if (!Array.isArray(raw.databases)) throw new Error('The database backup index has no databases.');
  const databases: DatabaseBackupEntry[] = [];
  const seen = new Set<string>();
  for (const value of raw.databases) {
    const entry = parseEntry(value);
    if (!entry || seen.has(entry.id)) continue;
    seen.add(entry.id);
    databases.push(entry);
  }
  return { version: 1, ...(text(raw.createdAt) ? { createdAt: text(raw.createdAt) } : {}), databases };
}

export async function loadDatabaseBackupIndex(
  http: HttpClient,
  snapshot: DatabaseBackupSnapshot,
  signal: AbortSignal,
): Promise<DatabaseBackupIndex> {
  const raw = await http.getJson<unknown>(
    databaseBackupAssetUrl(snapshot.tag, DATABASE_BACKUP_INDEX_FILE),
    signal,
  );
  return parseDatabaseBackupIndex(raw.json);
}

/** Convert backup index entries into installable offline database definitions. */
export function databaseBackupDefinitions(
  index: DatabaseBackupIndex,
  snapshot: DatabaseBackupSnapshot,
): OfflineDatabaseDefinition[] {
  return index.databases.map(entry => ({
    id: entry.id,
    providerId: entry.providerId,
    kind: entry.kind,
    ...(entry.category ? { category: entry.category } : {}),
    ...(entry.categories ? { categories: entry.categories } : {}),
    label: entry.label,
    description: entry.description,
    parts: [{
      id: 'bundle',
      label: entry.label,
      url: databaseBackupAssetUrl(snapshot.tag, entry.file),
      fileName: 'bundle.json',
      bundle: true,
      ...(entry.sha256 ? { sha256: entry.sha256 } : {}),
    }],
    backup: { tag: snapshot.tag, file: entry.file },
  }));
}

/**
 * Load the latest backup definitions. Undefined means no backup release exists;
 * callers should then use the providers' own download definitions.
 */
export async function fetchDatabaseBackupDefinitions(
  http: HttpClient,
  signal: AbortSignal,
): Promise<OfflineDatabaseDefinition[] | undefined> {
  const snapshot = await resolveLatestDatabaseBackup(http, signal);
  if (!snapshot) return undefined;
  const index = await loadDatabaseBackupIndex(http, snapshot, signal);
  const definitions = databaseBackupDefinitions(index, snapshot);
  return definitions.length ? definitions : undefined;
}
