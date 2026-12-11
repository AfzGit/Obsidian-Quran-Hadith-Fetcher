import { App, normalizePath } from 'obsidian';
import { PersistentJsonCache, type PersistentJsonStore } from '../core/cache';

/**
 * Vault-backed persistent cache. The platform-neutral implementation lives in
 * `core/cache.ts` and is the only copy of the hashing and version logic; this
 * adapter only supplies the vault filesystem and the cache root.
 */
export class ObsidianPersistentJsonStore implements PersistentJsonStore {
  private readonly cache: PersistentJsonCache;

  constructor(app: App, pluginDir: string, subdir = 'provider-cache') {
    this.cache = new PersistentJsonCache(app.vault.adapter, normalizePath(`${pluginDir}/${subdir}`));
  }

  get<T>(key: string): Promise<T | null> {
    return this.cache.get<T>(key);
  }

  set<T>(key: string, value: T): Promise<void> {
    return this.cache.set(key, value);
  }

  delete(key: string): Promise<void> {
    return this.cache.delete(key);
  }

  clear(): Promise<void> {
    return this.cache.clear();
  }
}
