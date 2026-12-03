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

  constructor(app: App, pluginId: string) {
    this.adapter = app.vault.adapter;
    this.path = normalizePath(`${app.vault.configDir}/plugins/${pluginId}/offline-catalog.json`);
  }

  async read(): Promise<CachedOfflineCatalog | null> {
    try {
      if (!(await this.adapter.exists(this.path))) return null;
      return parseCachedOfflineCatalog(JSON.parse(await this.adapter.read(this.path)));
    } catch {
      return null;
    }
  }

  async write(catalog: CachedOfflineCatalog): Promise<void> {
    await this.adapter.write(this.path, serializeCachedOfflineCatalog(catalog));
  }
}
