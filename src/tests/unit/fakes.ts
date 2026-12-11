import type { HttpClient } from '../../core/http';
import type { PersistentJsonStore } from '../../core/cache';
import type {
  InstalledOfflineDatabase,
  OfflineDatabaseDefinition,
  OfflineDatabaseStore,
  OfflineInstallProgress,
} from '../../domain/offline';

export interface FakeOfflineStoreOptions {
  installed?: InstalledOfflineDatabase[];
  /**
   * Derive installed database ids from stored keys (`provider:collection:part`).
   * Needed by provider tests that list installed books from the same map.
   */
  deriveInstalledIds?: boolean;
  /**
   * Revision reported by `revision()`. Defaults to `undefined`, which emulates a
   * store without revision support; set `null` to emulate a removed database.
   */
  revision?: string | null;
}

/** In-memory offline store shared by provider tests. */
export class FakeOfflineStore implements OfflineDatabaseStore {
  reads = 0;
  released: string[] = [];
  revisionValue: string | null | undefined;
  private readonly values: Map<string, unknown>;
  private readonly installed: InstalledOfflineDatabase[];
  private readonly deriveInstalledIds: boolean;

  constructor(
    values = new Map<string, unknown>(),
    installedOrOptions: InstalledOfflineDatabase[] | FakeOfflineStoreOptions = {},
  ) {
    this.values = values;
    if (Array.isArray(installedOrOptions)) {
      this.installed = installedOrOptions;
      this.deriveInstalledIds = false;
    } else {
      this.installed = installedOrOptions.installed ?? [];
      this.deriveInstalledIds = installedOrOptions.deriveInstalledIds === true;
      this.revisionValue = installedOrOptions.revision;
    }
  }

  async listInstalled(): Promise<InstalledOfflineDatabase[]> {
    if (!this.deriveInstalledIds) return this.installed;
    const ids = new Set<string>();
    for (const key of this.values.keys()) {
      const separator = key.lastIndexOf(':');
      if (separator > 0) ids.add(key.slice(0, separator));
    }
    return [...ids].map(id => ({
      id,
      providerId: id.split(':')[0] ?? id,
      kind: 'hadith',
      label: id,
      description: '',
      installedAt: 0,
      sizeBytes: 0,
      parts: ['book'],
    }));
  }

  async getJson<T>(databaseId: string, partId: string): Promise<T | null> {
    this.reads++;
    const value = this.values.get(`${databaseId}:${partId}`);
    return value === undefined ? null : value as T;
  }

  async revision(): Promise<string | null> {
    // The domain type does not include undefined, but providers treat a missing
    // method as "cannot detect"; returning it emulates that without a subclass.
    return this.revisionValue as string | null;
  }

  releaseCachedPart(databaseId: string, partId: string): void {
    this.released.push(`${databaseId}:${partId}`);
  }

  async install(
    _definition: OfflineDatabaseDefinition,
    _http: HttpClient,
    _signal: AbortSignal,
    _onProgress?: (progress: OfflineInstallProgress) => void,
  ): Promise<InstalledOfflineDatabase> {
    throw new Error('not used');
  }

  async remove(_databaseId: string): Promise<void> {}
}

/** In-memory persistent cache shared by provider tests. */
export class FakePersistentJsonStore implements PersistentJsonStore {
  readonly values = new Map<string, unknown>();

  async get<T>(key: string): Promise<T | null> {
    return this.values.has(key) ? this.values.get(key) as T : null;
  }

  async set<T>(key: string, value: T): Promise<void> {
    this.values.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.values.delete(key);
  }

  async clear(): Promise<void> {
    this.values.clear();
  }
}
