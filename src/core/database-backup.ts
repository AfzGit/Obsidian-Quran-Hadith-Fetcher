import type { HttpClient } from './http';
import type { OfflineDatabaseCategory, OfflineDatabaseDefinition, OfflineDatabasePart } from '../domain/offline';

export const DATABASE_BACKUP_RELEASE_PREFIX = 'database-backup-';
export const DATABASE_BACKUP_INDEX_FILE = 'index.json';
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
  languages?: readonly string[];
}

export interface DatabaseBackupUnavailable {
  id: string;
  providerId: string;
  kind: 'quran' | 'hadith' | 'tafsir';
  label: string;
  reason: string;
}

export interface DatabaseBackupIndex {
  version: 1;
  createdAt?: string;
  databases: readonly DatabaseBackupEntry[];
  /** Databases that failed transiently and should still be offered via the provider. */
  fallbacks?: readonly OfflineDatabaseDefinition[];
  /** Databases whose upstream resource returned 404 and must not be offered. */
  unavailable?: readonly DatabaseBackupUnavailable[];
}

export interface DatabaseBackupCatalog {
  databases: OfflineDatabaseDefinition[];
  fallbacks: OfflineDatabaseDefinition[];
  unavailable: readonly DatabaseBackupUnavailable[];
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
  return `${slug}.json`;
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
  if (!/^[a-zA-Z0-9._-]+\.json$/u.test(file)) return undefined;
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
  const languages = Array.isArray(value.languages)
    ? value.languages.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : undefined;
  return {
    id, providerId, kind, label, description, file,
    ...(category ? { category } : {}),
    ...(categories?.length ? { categories } : {}),
    ...(bytes !== undefined ? { bytes } : {}),
    ...(sha256 ? { sha256 } : {}),
    ...(languages?.length ? { languages } : {}),
  };
}

function parsePart(value: unknown): OfflineDatabasePart | undefined {
  if (!isRecord(value)) return undefined;
  const id = text(value.id);
  const label = text(value.label);
  const url = text(value.url);
  const fileName = text(value.fileName);
  if (!id || !label || !url || !fileName) return undefined;
  if (!/^https?:\/\//iu.test(url)) return undefined;
  return { id, label, url, fileName };
}

function parseFallbackDefinition(value: unknown): OfflineDatabaseDefinition | undefined {
  if (!isRecord(value)) return undefined;
  const id = text(value.id);
  const providerId = text(value.providerId);
  const kind = value.kind;
  const label = text(value.label);
  const description = text(value.description);
  if (!id || !providerId || !label || !description) return undefined;
  if (kind !== 'quran' && kind !== 'hadith' && kind !== 'tafsir') return undefined;
  if (!Array.isArray(value.parts)) return undefined;
  const parts: OfflineDatabasePart[] = [];
  const seenParts = new Set<string>();
  for (const part of value.parts) {
    const parsed = parsePart(part);
    if (!parsed || seenParts.has(parsed.id)) continue;
    seenParts.add(parsed.id);
    parts.push(parsed);
  }
  if (!parts.length) return undefined;
  const category = CATEGORIES.includes(value.category as OfflineDatabaseCategory)
    ? value.category as OfflineDatabaseCategory
    : undefined;
  const categories = Array.isArray(value.categories)
    ? value.categories.filter((item): item is OfflineDatabaseCategory => CATEGORIES.includes(item as OfflineDatabaseCategory))
    : undefined;
  const languages = Array.isArray(value.languages)
    ? value.languages.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : undefined;
  return {
    id, providerId, kind, label, description, parts,
    ...(category ? { category } : {}),
    ...(categories?.length ? { categories } : {}),
    ...(languages?.length ? { languages } : {}),
  };
}

function parseUnavailable(value: unknown): DatabaseBackupUnavailable | undefined {
  if (!isRecord(value)) return undefined;
  const id = text(value.id);
  const providerId = text(value.providerId);
  const kind = value.kind;
  const label = text(value.label);
  const reason = text(value.reason);
  if (!id || !providerId || !label || !reason) return undefined;
  if (kind !== 'quran' && kind !== 'hadith' && kind !== 'tafsir') return undefined;
  return { id, providerId, kind, label, reason };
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
  const fallbacks: OfflineDatabaseDefinition[] = [];
  if (Array.isArray(raw.fallbacks)) {
    for (const value of raw.fallbacks) {
      const definition = parseFallbackDefinition(value);
      if (!definition || seen.has(definition.id) || fallbacks.some(item => item.id === definition.id)) continue;
      fallbacks.push(definition);
    }
  }
  const unavailable: DatabaseBackupUnavailable[] = [];
  if (Array.isArray(raw.unavailable)) {
    for (const value of raw.unavailable) {
      const entry = parseUnavailable(value);
      if (!entry || seen.has(entry.id) || unavailable.some(item => item.id === entry.id)) continue;
      unavailable.push(entry);
    }
  }
  return {
    version: 1,
    ...(text(raw.createdAt) ? { createdAt: text(raw.createdAt) } : {}),
    databases,
    ...(fallbacks.length ? { fallbacks } : {}),
    ...(unavailable.length ? { unavailable } : {}),
  };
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
    ...(entry.languages ? { languages: entry.languages } : {}),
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

/** Provider-backed definitions for databases whose backup asset is unavailable. */
export function databaseBackupFallbackDefinitions(index: DatabaseBackupIndex): OfflineDatabaseDefinition[] {
  return (index.fallbacks ?? []).map(definition => ({
    ...definition,
    parts: definition.parts.map(part => ({ ...part })),
  }));
}

/**
 * Load the latest backup catalog. Undefined means no backup release exists;
 * callers should then use the providers' own download definitions.
 */
export async function fetchDatabaseBackupCatalog(
  http: HttpClient,
  signal: AbortSignal,
): Promise<DatabaseBackupCatalog | undefined> {
  const snapshot = await resolveLatestDatabaseBackup(http, signal);
  if (!snapshot) return undefined;
  const index = await loadDatabaseBackupIndex(http, snapshot, signal);
  const databases = databaseBackupDefinitions(index, snapshot);
  const fallbacks = databaseBackupFallbackDefinitions(index);
  const unavailable = index.unavailable ?? [];
  if (!databases.length && !fallbacks.length && !unavailable.length) return undefined;
  return { databases, fallbacks, unavailable };
}

/**
 * Backward-compatible wrapper returning only the backup-asset definitions.
 */
export async function fetchDatabaseBackupDefinitions(
  http: HttpClient,
  signal: AbortSignal,
): Promise<OfflineDatabaseDefinition[] | undefined> {
  const catalog = await fetchDatabaseBackupCatalog(http, signal);
  if (!catalog) return undefined;
  return catalog.databases;
}
