import type { App } from 'obsidian';
import { AppError } from '../core/errors';
import type { HttpClient } from '../core/http';
import { OfflineDatabaseMemoryCache } from '../core/offline-cache';
import { parseOfflineBundle } from '../core/offline-bundle';
import { gunzip, unzip } from '../core/zip';
import { withAbort } from '../core/timeout';
import type {
  InstalledOfflineDatabase,
  OfflineDatabaseCategory,
  OfflineDatabaseDefinition,
  OfflineDatabasePart,
  OfflineDatabaseStore,
  OfflineInstallProgress,
} from '../domain/offline';

/** Minimal normalization for the vault-relative paths used by the offline store. */
function normalizePath(value: string): string {
  const normalized = value.replace(/\\/gu, '/').replace(/\/+/gu, '/').replace(/\/$/u, '');
  return normalized || '/';
}

interface OfflineManifest {
  version: 1;
  id: string;
  providerId: string;
  kind: 'quran' | 'hadith' | 'tafsir';
  category?: OfflineDatabaseCategory;
  categories?: readonly OfflineDatabaseCategory[];
  label: string;
  description: string;
  installedAt: number;
  sizeBytes: number;
  parts: Record<string, { fileName: string; bytes: number; sha256?: string; binary?: boolean }>;
  datasetVersion?: number;
  datasetSha256?: string;
  datasetUpdatedAt?: string;
}
interface OfflineAdapter {
  exists(path: string): Promise<boolean>;
  mkdir(path: string): Promise<void>;
  read(path: string): Promise<string>;
  readBinary(path: string): Promise<ArrayBuffer>;
  write(path: string, data: string): Promise<void>;
  writeBinary(path: string, data: ArrayBuffer): Promise<void>;
  remove(path: string, recursive?: boolean): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
}

const MANIFEST_FILE = 'manifest.json';
const DB_ROOT_NAME = 'offline';

function safePartFileName(part: OfflineDatabasePart): string {
  const name = part.fileName.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+/, '');
  return name || `${part.id}.json`;
}

function safeDatabaseName(id: string): string { return encodeURIComponent(id); }

function uniqueFileName(base: string, used: Set<string>): string {
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  const stem = base.endsWith('.json') ? base.slice(0, -'.json'.length) : base;
  let index = 2;
  while (used.has(`${stem}-${index}.json`)) index++;
  const name = `${stem}-${index}.json`;
  used.add(name);
  return name;
}


function subtleCrypto(): SubtleCrypto | undefined {
  return window.crypto?.subtle;
}

async function sha256(text: string): Promise<string | undefined> {
  const subtle = subtleCrypto();
  if (!subtle) return undefined;
  const bytes = new TextEncoder().encode(text);
  const digest = await subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

async function sha256Bytes(bytes: Uint8Array): Promise<string | undefined> {
  const subtle = subtleCrypto();
  if (!subtle) return undefined;
  const digest = await subtle.digest('SHA-256', bytes as unknown as BufferSource);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

// Offline storage uses a staged-install model. A complete, validated temporary
// copy is published only after all parts succeed, so cancellation or a broken
// download cannot destroy the user's previous known-good dataset.
export class ObsidianOfflineDatabaseStore implements OfflineDatabaseStore {
  private readonly verifiedParts = new Set<string>();
  private readonly installLocks = new Map<string, Promise<InstalledOfflineDatabase>>();
  private readonly adapter: OfflineAdapter;
  private readonly root: string;
  /**
   * Parsed manifests and parts are expensive to rebuild and are read on every
   * fetch. `memory` keeps them for the session; `installedCache` avoids rescanning
   * every database folder for the installed-id checks that run before a fetch.
   * Both are invalidated whenever this store changes installed data.
   */
  private readonly memory = new OfflineDatabaseMemoryCache();
  private installedCache: InstalledOfflineDatabase[] | null = null;
  private installedIdsCache: Set<string> | null = null;
  private recovered = false;
  private recoveryPromise: Promise<void> | null = null;
  private cleanupScheduled = false;

  constructor(app: App, pluginId: string, private readonly retryDelays: readonly number[] = [0, 100, 250, 500, 1000, 2000, 4000]) {
    this.adapter = app.vault.adapter;
    this.root = normalizePath(`${app.vault.configDir}/plugins/${pluginId}/${DB_ROOT_NAME}`);
  }

  private static revisionOf(manifest: OfflineManifest): string {
    return `${manifest.installedAt}:${manifest.sizeBytes}`;
  }

  /** Vault-relative folder for an installed database, used by debug output. */
  databasePath(databaseId: string): string {
    return normalizePath(`${this.root}/${safeDatabaseName(databaseId)}`);
  }

  private invalidate(databaseId?: string): void {
    this.memory.invalidate(databaseId);
    this.installedCache = null;
    this.installedIdsCache = null;
  }

  private copyInstalled(database: InstalledOfflineDatabase): InstalledOfflineDatabase {
    return { ...database, parts: [...database.parts] };
  }

  private async ensureDirectory(path: string): Promise<void> {
    const normalized = normalizePath(path);
    const parts = normalized.split('/').filter(Boolean);
    let current = normalized.startsWith('/') ? '/' : '';
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!(await this.adapter.exists(current))) await this.adapter.mkdir(current);
    }
  }

  private manifestPath(databaseId: string): string {
    return normalizePath(`${this.root}/${safeDatabaseName(databaseId)}/${MANIFEST_FILE}`);
  }

  private async readManifest(databaseId: string): Promise<OfflineManifest | null> {
    const cached = this.memory.getManifest<OfflineManifest>(databaseId);
    if (cached) return cached.manifest;
    const path = this.manifestPath(databaseId);
    if (!(await this.adapter.exists(path))) {
      this.memory.setManifest(databaseId, null, '');
      return null;
    }
    try {
      const raw = await this.adapter.read(path);
      const parsed = JSON.parse(raw) as Partial<OfflineManifest>;
      if (parsed.version !== 1 || parsed.id !== databaseId || typeof parsed.providerId !== 'string' || (parsed.kind !== 'quran' && parsed.kind !== 'hadith' && parsed.kind !== 'tafsir') || (parsed.category !== undefined && parsed.category !== 'quran' && parsed.category !== 'quran-translation' && parsed.category !== 'hadith' && parsed.category !== 'tafsir') || (parsed.categories !== undefined && (!Array.isArray(parsed.categories) || parsed.categories.some(value=>value !== 'quran' && value !== 'quran-translation' && value !== 'hadith' && value !== 'tafsir'))) || typeof parsed.label !== 'string' || !parsed.parts || typeof parsed.parts !== 'object') {
        throw new Error('Invalid offline manifest');
      }
      if (parsed.datasetVersion !== undefined && (!Number.isInteger(parsed.datasetVersion) || parsed.datasetVersion < 1)) throw new Error('Invalid offline manifest version');
      if (parsed.datasetSha256 !== undefined && (typeof parsed.datasetSha256 !== 'string' || !/^[0-9a-f]{64}$/iu.test(parsed.datasetSha256))) throw new Error('Invalid offline manifest dataset checksum');
      if (parsed.datasetUpdatedAt !== undefined && (typeof parsed.datasetUpdatedAt !== 'string' || !Number.isFinite(Date.parse(parsed.datasetUpdatedAt)))) throw new Error('Invalid offline manifest update time');
      const partEntries=Object.entries(parsed.parts as Record<string, unknown>);
      const fileNames=new Set<string>();
      for(const [partId,value] of partEntries){
        if(!partId || !value || typeof value!=='object') throw new Error('Invalid offline manifest part');
        const item=value as Record<string,unknown>;
        if(typeof item.fileName!=='string' || !item.fileName || typeof item.bytes!=='number' || !Number.isFinite(item.bytes) || item.bytes<0) throw new Error('Invalid offline manifest part');
        if(item.binary!==undefined && typeof item.binary!=='boolean') throw new Error('Invalid offline manifest part');
        if(fileNames.has(item.fileName)) throw new Error('Duplicate offline manifest file');
        fileNames.add(item.fileName);
        if(item.sha256!==undefined && (typeof item.sha256!=='string' || !/^[0-9a-f]{64}$/iu.test(item.sha256))) throw new Error('Invalid offline manifest checksum');
      }
      const manifest = parsed as OfflineManifest;
      this.memory.setManifest(databaseId, manifest, ObsidianOfflineDatabaseStore.revisionOf(manifest));
      return manifest;
    } catch (error) {
      throw new AppError('The offline database manifest is corrupted. Reinstall it.', 'parse', undefined, { cause: error });
    }
  }

  private async tryRemovePath(path: string, retry = true): Promise<boolean> {
    const delays = retry ? this.retryDelays : [0];
    for (const delay of delays) {
      if (delay) await new Promise<void>(resolve => window.setTimeout(resolve, delay));
      try {
        if (!(await this.adapter.exists(path))) return true;
        await this.adapter.remove(path, true);
        return true;
      } catch {
        // Retry below. Windows/OneDrive can transiently hold a directory.
      }
    }
    return false;
  }

  private childFolderName(folder: string): string {
    const prefix = `${this.root}/`;
    return folder.startsWith(prefix) ? folder.slice(prefix.length) : folder.split('/').pop() ?? folder;
  }

  private async cleanupRemovingDirectories(): Promise<void> {
    if (!(await this.adapter.exists(this.root))) return;
    const listing = await (this.adapter as unknown as { list(path: string): Promise<{ files: string[]; folders: string[] }> }).list(this.root);
    await Promise.all(listing.folders
      .map(folder => this.childFolderName(folder))
      .filter(folder => folder.includes('.removing-'))
      .map(folder => this.tryRemovePath(normalizePath(`${this.root}/${folder}`))));
  }

  /**
   * Delete stale `.removing-*` folders after the manager is usable. This is
   * deliberately not awaited by `listInstalled()`: a large OneDrive folder can
   * take seconds to delete and must never delay opening the manager.
   */
  private scheduleRemovingCleanup(): void {
    if (this.cleanupScheduled) return;
    this.cleanupScheduled = true;
    const run = (): void => {
      void this.cleanupRemovingDirectories().catch(() => { /* best effort */ });
    };
    if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
      window.setTimeout(run, 0);
    } else {
      void Promise.resolve().then(run);
    }
  }

  /** Await the background stale-folder cleanup (used by tests and shutdown). */
  async cleanupStaleRemovingDirectories(): Promise<void> {
    await this.cleanupRemovingDirectories();
  }

  private categoriesForManifest(manifest:OfflineManifest): readonly OfflineDatabaseCategory[] {
    if(manifest.categories?.length) return manifest.categories;
    if(manifest.category) return [manifest.category];
    if(manifest.kind==='hadith') return ['hadith'];
    if(manifest.kind==='tafsir') return ['tafsir'];
    if(manifest.providerId==='quran-project') return ['quran','quran-translation'];
    if(manifest.providerId==='quran-api') return manifest.id==='quran-api:arabic' ? ['quran'] : ['quran-translation'];
    return ['quran'];
  }

  private async isUsableFolder(path: string, databaseId: string): Promise<boolean> {
    const manifestPath = normalizePath(`${path}/${MANIFEST_FILE}`);
    try {
      if (!(await this.adapter.exists(manifestPath))) return false;
      const parsed = JSON.parse(await this.adapter.read(manifestPath)) as Record<string, unknown>;
      if (parsed.version !== 1 || parsed.id !== databaseId || !parsed.parts || typeof parsed.parts !== 'object') return false;
      for (const value of Object.values(parsed.parts as Record<string, unknown>)) {
        if (!value || typeof value !== 'object') return false;
        const fileName = (value as { fileName?: unknown }).fileName;
        if (typeof fileName !== 'string' || !fileName || !(await this.adapter.exists(normalizePath(`${path}/${fileName}`)))) return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Restore the last known-good copy after an interrupted replacement. The
   * primary folder wins when it is complete; otherwise a complete backup (or a
   * complete temporary install) is promoted. Leftovers are removed best-effort.
   */
  async recoverInterruptedInstalls(): Promise<void> {
    if (this.recoveryPromise) return this.recoveryPromise;
    const pending = this.recoverInterruptedInstallsUnlocked();
    this.recoveryPromise = pending;
    try {
      await pending;
      this.recovered = true;
    } finally {
      if (this.recoveryPromise === pending) this.recoveryPromise = null;
    }
  }

  private async recoverInterruptedInstallsUnlocked(): Promise<void> {
    if (!(await this.adapter.exists(this.root))) return;
    const listing = await (this.adapter as unknown as { list(path: string): Promise<{ files: string[]; folders: string[] }> }).list(this.root);
    const groups = new Map<string, { backups: string[]; installing: string[] }>();
    for (const fullFolder of listing.folders) {
      const folder = this.childFolderName(fullFolder);
      if (folder.includes('.removing-')) continue;
      const match = /^(.*?)\.(backup|installing)-\d+-[a-z0-9]+$/u.exec(folder);
      if (!match) continue;
      const group = groups.get(match[1]!) ?? { backups: [], installing: [] };
      if (match[2] === 'backup') group.backups.push(folder);
      else group.installing.push(folder);
      groups.set(match[1]!, group);
    }

    for (const [encodedId, group] of groups) {
      let databaseId = encodedId;
      try { databaseId = decodeURIComponent(encodedId); } catch { /* keep encoded */ }
      const primary = normalizePath(`${this.root}/${encodedId}`);
      const primaryValid = await this.isUsableFolder(primary, databaseId);
      const backup = [];
      for (const folder of group.backups) {
        if (await this.isUsableFolder(normalizePath(`${this.root}/${folder}`), databaseId)) backup.push(folder);
      }
      const temp = [];
      for (const folder of group.installing) {
        if (await this.isUsableFolder(normalizePath(`${this.root}/${folder}`), databaseId)) temp.push(folder);
      }

      if (!primaryValid) {
        const replacement = backup[0] ?? temp[0];
        if (replacement) {
          try {
            if (await this.adapter.exists(primary)) await this.tryRemovePath(primary);
            await this.adapter.rename(normalizePath(`${this.root}/${replacement}`), primary);
          } catch {
            // Leave the backup in place for the next recovery attempt.
            continue;
          }
        } else if (await this.adapter.exists(primary)) {
          // No valid copy remains; remove the unreadable primary so listing is stable.
          await this.tryRemovePath(primary, false);
        }
      }

      for (const folder of [...group.backups, ...group.installing]) {
        const path = normalizePath(`${this.root}/${folder}`);
        if (path === primary) continue;
        // The recovery pass must not sleep on the manager-open path. Leftovers
        // that are still locked are renamed and retried in the background.
        if (!(await this.tryRemovePath(path, false))) {
          const stale = `${path}.removing-${Date.now()}`;
          try { await this.adapter.rename(path, stale); void this.tryRemovePath(stale); } catch { /* best effort */ }
        }
      }
    }
    this.invalidate();
  }

  async listInstalled(): Promise<InstalledOfflineDatabase[]> {
    // Only trust the cached listing once recovery has completed. If recovery
    // failed, a cached result would hide the retry path for the rest of the session.
    if (this.installedCache && this.recovered) return this.installedCache.map(database => this.copyInstalled(database));
    if (!this.recovered) {
      try {
        await this.recoverInterruptedInstalls();
        this.recovered = true;
      } catch {
        // Leave `recovered` false so a transient adapter failure is retried on the
        // next call instead of leaving stale install folders for the whole session.
      }
    }
    this.scheduleRemovingCleanup();
    if (!(await this.adapter.exists(this.root))) {
      this.installedCache = [];
      this.installedIdsCache = new Set();
      return [];
    }
    const listing = await (this.adapter as unknown as { list(path: string): Promise<{ files: string[]; folders: string[] }> }).list(this.root);
    const ids = listing.folders
      .filter(folder => !folder.endsWith('.installing') && !folder.endsWith('.backup') && !folder.includes('.installing-') && !folder.includes('.backup-') && !folder.includes('.removing-'))
      .map(folder => {
        const encoded = this.childFolderName(folder);
        try { return decodeURIComponent(encoded); } catch { return encoded; }
      });
    const manifests = await Promise.all(ids.map(id => this.readManifest(id)));
    const installed: InstalledOfflineDatabase[] = [];
    for (const manifest of manifests) {
      if (!manifest) continue;
      installed.push({
        id: manifest.id,
        providerId: manifest.providerId,
        kind: manifest.kind,
        category: manifest.category ?? this.categoriesForManifest(manifest)[0],
        categories: this.categoriesForManifest(manifest),
        label: manifest.label,
        description: manifest.description,
        installedAt: manifest.installedAt,
        sizeBytes: manifest.sizeBytes,
        parts: Object.keys(manifest.parts),
        ...(manifest.datasetVersion !== undefined ? { version: manifest.datasetVersion } : {}),
        ...(manifest.datasetSha256 ? { sha256: manifest.datasetSha256 } : {}),
        ...(manifest.datasetUpdatedAt ? { updatedAt: manifest.datasetUpdatedAt } : {}),
      });
    }
    installed.sort((a, b) => a.label.localeCompare(b.label));
    this.installedCache = installed;
    this.installedIdsCache = new Set(installed.map(database => database.id));
    return installed.map(database => this.copyInstalled(database));
  }

  /**
   * Synchronous view of the installed index for callers that cannot await
   * (for example, seeding a modal before it opens). Returns `null` until the
   * first `listInstalled()` completes, so callers can fall back to the async path.
   */
  cachedInstalled(): InstalledOfflineDatabase[] | null {
    if (!this.installedCache || !this.recovered) return null;
    return this.installedCache.map(database => this.copyInstalled(database));
  }

  /**
   * Cheap installed-id lookup for fetch-limit decisions. The returned set is a
   * copy so callers cannot mutate the cached index.
   */
  async installedIds(): Promise<ReadonlySet<string>> {
    if (!this.installedIdsCache || !this.recovered) await this.listInstalled();
    return new Set(this.installedIdsCache ?? []);
  }

  async has(databaseId: string): Promise<boolean> {
    if (!this.installedIdsCache || !this.recovered) await this.listInstalled();
    return this.installedIdsCache?.has(databaseId) ?? false;
  }

  /** Remove every installed database and forget cached parsed data. */
  async clear(): Promise<void> {
    try {
      if (await this.adapter.exists(this.root)) await this.adapter.remove(this.root, true);
    } finally {
      this.invalidate();
    }
  }

  /**
   * Read and parse one installed offline database part. Checksums are verified lazily
   * on first access so installation stays fast while later disk corruption is still
   * detected before data is returned; verification is process-local by design.
   */
  async getJson<T>(databaseId: string, partId: string): Promise<T | null> {
    const manifest = await this.readManifest(databaseId);
    if (!manifest) return null;
    const part = manifest.parts[partId];
    if (!part) return null;
    if (part.binary) throw new AppError('This offline database part is binary and cannot be read as JSON.', 'parse');
    const revision = ObsidianOfflineDatabaseStore.revisionOf(manifest);
    const cached = this.memory.getPart<T>(databaseId, partId, revision);
    if (cached !== undefined) return cached;
    const key = `${databaseId}:${partId}`;
    const path = normalizePath(`${this.root}/${safeDatabaseName(databaseId)}/${part.fileName}`);
    try {
      const text = await this.adapter.read(path);
      const parsed = JSON.parse(text) as T;
      if (!this.verifiedParts.has(key) && part.sha256) {
        const actual = await sha256(text);
        if (actual && actual !== part.sha256) {
          this.verifiedParts.delete(key);
          throw new AppError('The offline database is corrupted. Please reinstall it.', 'parse');
        }
        this.verifiedParts.add(key);
      }
      this.memory.setPart(databaseId, partId, revision, parsed, part.bytes);
      return parsed;
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('The offline database could not be read. Please reinstall it.', 'parse', undefined, { cause: error });
    }
  }

  /**
   * Read an installed binary part such as a SQLite database. Checksums are
   * verified once per process, matching the JSON part path.
   */
  async getBinary(databaseId: string, partId: string): Promise<Uint8Array | null> {
    const manifest = await this.readManifest(databaseId);
    if (!manifest) return null;
    const part = manifest.parts[partId];
    if (!part) return null;
    const path = normalizePath(`${this.root}/${safeDatabaseName(databaseId)}/${part.fileName}`);
    try {
      const bytes = new Uint8Array(await this.adapter.readBinary(path));
      const key = `${databaseId}:${partId}`;
      if (!this.verifiedParts.has(key) && part.sha256) {
        const actual = await sha256Bytes(bytes);
        if (actual && actual !== part.sha256) {
          this.verifiedParts.delete(key);
          throw new AppError('The offline database is corrupted. Please reinstall it.', 'parse');
        }
        this.verifiedParts.add(key);
      }
      return bytes;
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('The offline database could not be read. Please reinstall it.', 'parse', undefined, { cause: error });
    }
  }

  /**
   * Report the identity of the installed copy without reading its data. Providers
   * use this to keep a small parsed-book cache while still noticing reinstalls.
   */
  async revision(databaseId: string): Promise<string | null> {
    try {
      const manifest = await this.readManifest(databaseId);
      return manifest ? ObsidianOfflineDatabaseStore.revisionOf(manifest) : null;
    } catch {
      return null;
    }
  }

  /**
   * Install an offline database through the transactional install path. A per-ID
   * promise lock deduplicates concurrent installs, preventing two UI actions from
   * writing competing partial copies of the same database.
   */
  async install(
    definition: OfflineDatabaseDefinition,
    http: HttpClient,
    signal: AbortSignal,
    onProgress?: (progress: OfflineInstallProgress) => void,
  ): Promise<InstalledOfflineDatabase> {
    const existing = this.installLocks.get(definition.id);
    if (existing) return this.waitForSharedInstall(existing, signal);

    const promise = this.installUnlocked(definition, http, signal, onProgress);
    this.installLocks.set(definition.id, promise);
    try {
      return await promise;
    } finally {
      this.installLocks.delete(definition.id);
      // Successful or not, the folder layout may have changed (including a
      // restored backup), so never keep the previous manifest/data caches.
      this.invalidate(definition.id);
    }
  }

  /**
   * A second install request joins the in-flight install instead of starting a
   * competing copy. Progress callbacks belong to the initiating caller, but this
   * caller can still cancel its own wait without cancelling the shared install.
   */
  private waitForSharedInstall(shared: Promise<InstalledOfflineDatabase>, signal: AbortSignal): Promise<InstalledOfflineDatabase> {
    return withAbort(shared, signal);
  }

  private async renameWithRetry(oldPath:string,newPath:string):Promise<void> {
    let lastError:unknown;
    for(const delay of this.retryDelays){
      if(delay) await new Promise<void>(resolve=>window.setTimeout(resolve,delay));
      try{ await this.adapter.rename(oldPath,newPath); return; }catch(error){ lastError=error; }
    }
    const detail=lastError instanceof Error ? lastError.message : 'unknown error';
    throw new AppError(`The offline database is currently in use and cannot be replaced. Close any process using its files and try again. (${detail})`,'unknown',undefined,{cause:lastError});
  }

  private async installUnlocked(
    definition: OfflineDatabaseDefinition,
    http: HttpClient,
    signal: AbortSignal,
    onProgress?: (progress: OfflineInstallProgress) => void,
  ): Promise<InstalledOfflineDatabase> {
    if (!definition.parts.length) throw new AppError('This offline database has no downloadable data.', 'validation');
    const uniqueParts = new Set(definition.parts.map(part => part.id));
    if (uniqueParts.size !== definition.parts.length) throw new AppError('This offline database has duplicate data parts.', 'validation');
    const uniqueFiles = new Set<string>();
    for (const part of definition.parts) {
      if (!/^https?:\/\//iu.test(part.url)) throw new AppError(`Offline source for “${part.label}” must use HTTP(S).`, 'validation');
      const fileName = safePartFileName(part);
      if (uniqueFiles.has(fileName)) throw new AppError('This offline database has duplicate file names.', 'validation');
      uniqueFiles.add(fileName);
    }

    await this.ensureDirectory(this.root);
    const finalDir = normalizePath(`${this.root}/${safeDatabaseName(definition.id)}`);
    const tempDir = `${finalDir}.installing-${Date.now()}-${Math.random().toString(36).slice(2,8)}`;
    await this.ensureDirectory(tempDir);

    const manifestParts: OfflineManifest['parts'] = {};
    const writtenFileNames = new Set<string>();
    const usedPartIds = new Set<string>();
    let sizeBytes = 0;

    const uniquePartId = (partId: string): string => {
      const base = partId.trim() || 'part';
      let candidate = base;
      let suffix = 2;
      while (usedPartIds.has(candidate)) candidate = `${base}-${suffix++}`;
      usedPartIds.add(candidate);
      return candidate;
    };

    const writeTextPart = async (partId: string, label: string, jsonText: string, baseName = `${partId}.json`): Promise<void> => {
      const fileName = uniqueFileName(safePartFileName({ id: partId, label, url: '', fileName: baseName }), writtenFileNames);
      const path = normalizePath(`${tempDir}/${fileName}`);
      await this.adapter.write(path, jsonText);
      const bytes = byteLength(jsonText);
      sizeBytes += bytes;
      manifestParts[partId] = { fileName, bytes, sha256: await sha256(jsonText) };
    };

    const writeBinaryPart = async (partId: string, label: string, data: Uint8Array, baseName = `${partId}.bin`): Promise<void> => {
      const fileName = uniqueFileName(safePartFileName({ id: partId, label, url: '', fileName: baseName }), writtenFileNames);
      const path = normalizePath(`${tempDir}/${fileName}`);
      const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
      await this.adapter.writeBinary(path, buffer);
      const bytes = data.byteLength;
      sizeBytes += bytes;
      manifestParts[partId] = { fileName, bytes, sha256: await sha256Bytes(data), binary: true };
    };

    const decodeText = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

    const entryShape = (name: string): { id: string; text: boolean; gzip: boolean } => {
      if (name.endsWith('.json.gz')) return { id: name.slice(0, -'.json.gz'.length), text: true, gzip: true };
      if (name.endsWith('.json')) return { id: name.slice(0, -'.json'.length), text: true, gzip: false };
      if (name.endsWith('.sqlite')) return { id: name.slice(0, -'.sqlite'.length), text: false, gzip: false };
      return { id: name, text: false, gzip: false };
    };

    try {
      for (let index = 0; index < definition.parts.length; index++) {
        if (signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
        const part = definition.parts[index]!;
        onProgress?.({ databaseId: definition.id, completed: index, total: definition.parts.length, partLabel: part.label, url: part.url });

        if (part.format === 'zip' || part.format === 'binary' || part.encoding === 'gzip') {
          if (!http.getBytes) throw new AppError('This build cannot download binary database files.', 'unknown');
          const raw = await http.getBytes(part.url, signal);
          if (!raw.bytes.length) throw new AppError(`Downloaded data for “${part.label}” is empty.`, 'parse', raw.status);
          if (part.sha256) {
            const actual = await sha256Bytes(raw.bytes);
            if (!actual) throw new AppError(`This device cannot verify the checksum for “${part.label}”.`, 'unknown', raw.status);
            if (actual !== part.sha256) throw new AppError(`Downloaded data for “${part.label}” failed its checksum.`, 'parse', raw.status);
          }
          if (part.encoding === 'gzip') {
            const text = decodeText(await gunzip(raw.bytes));
            let parsed: unknown;
            try { parsed = JSON.parse(text); } catch (error) { throw new AppError(`Downloaded data for “${part.label}” is not valid JSON.`, 'parse', raw.status, { cause: error }); }
            if (part.bundle) {
              const bundleParts = parseOfflineBundle(parsed, definition.id);
              for (const [partId, value] of Object.entries(bundleParts)) {
                if (signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
                await writeTextPart(uniquePartId(partId), part.label, JSON.stringify(value));
              }
            } else {
              await writeTextPart(uniquePartId(part.id), part.label, text);
            }
          } else if (part.format === 'zip') {
            const entries = await unzip(raw.bytes);
            const selected = part.archiveEntry ? entries.filter(entry => entry.name === part.archiveEntry) : entries;
            if (part.archiveEntry && !selected.length) throw new AppError(`The archive “${part.label}” does not contain ${part.archiveEntry}.`, 'parse', raw.status);
            for (const entry of selected) {
              if (signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
              const expected = part.entryHashes?.[entry.name];
              if (expected) {
                const actual = await sha256Bytes(entry.bytes);
                if (!actual) throw new AppError(`This device cannot verify the checksum for archive entry “${entry.name}”.`, 'unknown', raw.status);
                if (actual !== expected) throw new AppError(`Archive entry “${entry.name}” failed its checksum.`, 'parse', raw.status);
              }
              const shape = entryShape(entry.name);
              if (shape.text) {
                const bytes = shape.gzip ? await gunzip(entry.bytes) : entry.bytes;
                const text = decodeText(bytes);
                try { JSON.parse(text); } catch (error) { throw new AppError(`Archive entry “${entry.name}” is not valid JSON.`, 'parse', raw.status, { cause: error }); }
                const partId = part.archiveEntry ? part.id : shape.id;
                await writeTextPart(uniquePartId(partId), part.label, text, `${shape.id}.json`);
              } else {
                const partId = part.archiveEntry ? part.id : shape.id;
                await writeBinaryPart(uniquePartId(partId), part.label, entry.bytes, part.archiveEntry ? part.fileName : shape.id);
              }
            }
          } else {
            await writeBinaryPart(uniquePartId(part.id), part.label, raw.bytes, part.fileName);
          }
          onProgress?.({ databaseId: definition.id, completed: index + 1, total: definition.parts.length, partLabel: part.label, url: part.url });
          continue;
        }

        const raw = await http.getText(part.url, signal);
        if (!raw.text.trim()) throw new AppError(`Downloaded data for “${part.label}” is empty.`, 'parse', raw.status);
        if (part.sha256) {
          const actual = await sha256(raw.text);
          if (!actual) throw new AppError(`This device cannot verify the checksum for “${part.label}”.`, 'unknown', raw.status);
          if (actual !== part.sha256) {
            throw new AppError(`Downloaded data for “${part.label}” failed its checksum.`, 'parse', raw.status);
          }
        }

        if (part.bundle) {
          let parsed: unknown;
          try { parsed = JSON.parse(raw.text); } catch (error) { throw new AppError(`Downloaded data for “${part.label}” is not valid JSON.`, 'parse', raw.status, { cause: error }); }
          const bundleParts = parseOfflineBundle(parsed, definition.id);
          for (const [partId, value] of Object.entries(bundleParts)) {
            if (signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
            await writeTextPart(uniquePartId(partId), part.label, JSON.stringify(value));
          }
        } else {
          try { JSON.parse(raw.text); } catch (error) { throw new AppError(`Downloaded data for “${part.label}” is not valid JSON.`, 'parse', raw.status, { cause: error }); }
          await writeTextPart(uniquePartId(part.id), part.label, raw.text);
        }
        onProgress?.({ databaseId: definition.id, completed: index + 1, total: definition.parts.length, partLabel: part.label, url: part.url });
      }

      const manifest: OfflineManifest = {
        version: 1,
        id: definition.id,
        providerId: definition.providerId,
        kind: definition.kind,
        category: definition.category,
        categories: definition.categories,
        label: definition.label,
        description: definition.description,
        installedAt: Date.now(),
        sizeBytes,
        parts: manifestParts,
        ...(definition.dataset ? {
          datasetVersion: definition.dataset.version,
          datasetSha256: definition.dataset.sha256,
          datasetUpdatedAt: definition.dataset.updatedAt,
        } : {}),
      };
      await this.adapter.write(normalizePath(`${tempDir}/${MANIFEST_FILE}`), JSON.stringify(manifest));

      // Replace atomically where the vault adapter permits it: keep the previous
      // complete database until the new directory has been renamed successfully.
      const backupDir = `${finalDir}.backup-${Date.now()}-${Math.random().toString(36).slice(2,8)}`;
      if (await this.adapter.exists(finalDir)) await this.renameWithRetry(finalDir, backupDir);
      try {
        await this.renameWithRetry(tempDir, finalDir);
      } catch (error) {
        if (await this.adapter.exists(backupDir) && !(await this.adapter.exists(finalDir))) {
          try { await this.adapter.rename(backupDir, finalDir); } catch { /* preserve original error */ }
        }
        throw error;
      }
      if (await this.adapter.exists(backupDir)) {
        if (!(await this.tryRemovePath(backupDir))) {
          const cleanupPath=`${backupDir}.removing-${Date.now()}`;
          try { await this.adapter.rename(backupDir,cleanupPath); void this.tryRemovePath(cleanupPath); } catch { /* stale backup cleanup is non-fatal */ }
        }
      }
      for (const part of definition.parts) this.verifiedParts.delete(`${definition.id}:${part.id}`);
      return {
        id: manifest.id,
        providerId: manifest.providerId,
        kind: manifest.kind,
        category: manifest.category ?? this.categoriesForManifest(manifest)[0],
        categories: this.categoriesForManifest(manifest),
        label: manifest.label,
        description: manifest.description,
        installedAt: manifest.installedAt,
        sizeBytes: manifest.sizeBytes,
        parts: Object.keys(manifest.parts),
        ...(manifest.datasetVersion !== undefined ? { version: manifest.datasetVersion } : {}),
        ...(manifest.datasetSha256 ? { sha256: manifest.datasetSha256 } : {}),
        ...(manifest.datasetUpdatedAt ? { updatedAt: manifest.datasetUpdatedAt } : {}),
      };
    } catch (error) {
      try { if (await this.adapter.exists(tempDir)) await this.adapter.remove(tempDir, true); } catch { /* best effort cleanup */ }
      // Never remove the backup here: it is the last known-good copy and may be
      // needed after a failed adapter rename or an interrupted vault operation.
      throw error;
    }
  }

  async remove(databaseId: string): Promise<void> {
    const finalDir = normalizePath(`${this.root}/${safeDatabaseName(databaseId)}`);
    try {
      if (!(await this.adapter.exists(finalDir))) return;
      // Rename first so the database disappears from the installed set and the
      // UI returns immediately. Recursive deletion of a large OneDrive folder can
      // take a long time, so it is retried in the background after the rename.
      const removingPath = normalizePath(`${finalDir}.removing-${Date.now()}-${Math.random().toString(36).slice(2,8)}`);
      try {
        await this.adapter.rename(finalDir, removingPath);
      } catch (error) {
        if (!(await this.adapter.exists(finalDir))) return;
        const detail = error instanceof Error ? error.message : String(error);
        throw new AppError(`The offline database could not be removed. Close any process using its files and try again. (${detail})`, 'unknown', undefined, {cause:error});
      }
      void this.tryRemovePath(removingPath);
      this.cleanupScheduled = false;
      this.scheduleRemovingCleanup();
    } finally {
      for (const key of [...this.verifiedParts]) if (key.startsWith(`${databaseId}:`)) this.verifiedParts.delete(key);
      this.invalidate(databaseId);
    }
  }
}

