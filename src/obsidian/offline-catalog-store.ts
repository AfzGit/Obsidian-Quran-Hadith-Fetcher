import { App, normalizePath } from 'obsidian';
import type { CachedOfflineCatalog } from '../core/offline-catalog-cache';
import { parseCachedOfflineCatalog, serializeCachedOfflineCatalog } from '../core/offline-catalog-cache';

interface Adapter {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
}

/**
 * Persist the published offline catalog next to the plugin's other data files.
 * A missing, unreadable, or invalid file is simply a cache miss.
 */
export class ObsidianOfflineCatalogStore {
  private readonly adapter: Adapter;
  private readonly path: string;
  /** Last parsed catalog; `undefined` means it has not been read this session. */
  private cached: CachedOfflineCatalog | null | undefined;

  constructor(app: App, pluginId: string) {
    this.adapter = app.vault.adapter;
    this.path = normalizePath(`${app.vault.configDir}/plugins/${pluginId}/offline-catalog.json`);
  }

  async read(): Promise<CachedOfflineCatalog | null> {
    // Smart Download and the manager read this catalog in hot paths. Keep the
    // parsed value in memory; write() is the only writer in this process.
    if (this.cached !== undefined) return this.cached;
    try {
      if (!(await this.adapter.exists(this.path))) {
        this.cached = null;
        return null;
      }
      const parsed = parseCachedOfflineCatalog(JSON.parse(await this.adapter.read(this.path)));
      this.cached = parsed;
      return parsed;
    } catch {
      this.cached = null;
      return null;
    }
  }

  async write(catalog: CachedOfflineCatalog): Promise<void> {
    await this.adapter.write(this.path, serializeCachedOfflineCatalog(catalog));
    this.cached = catalog;
  }
}
