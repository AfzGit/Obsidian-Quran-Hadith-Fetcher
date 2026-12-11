/**
 * Process-local memory cache for installed offline databases.
 *
 * Offline datasets are read from the vault, parsed, and then re-read by provider
 * code that may not have its own cache (or may bypass it for installed data).
 * This helper keeps both the parsed manifest and the parsed JSON parts in memory
 * so a fetch does not repeat disk reads and JSON.parse work.
 *
 * The cache is bounded by the on-disk byte size of the stored parts, which is a
 * stable, manifest-provided proxy for heap cost. Cache keys include a revision so
 * a reinstalled database can never return stale parsed data.
 */
export interface OfflineManifestCacheValue<T> {
  manifest: T | null;
  revision: string;
}

interface PartEntry {
  revision: string;
  value: unknown;
  /** Estimated heap cost: JSON bytes multiplied by the configured heap factor. */
  bytes: number;
  lastUsed: number;
}

const DEFAULT_MAX_BYTES = 32 * 1024 * 1024;
const DEFAULT_MAX_PARTS = 12;
const DEFAULT_MAX_MANIFESTS = 256;

export interface OfflineCacheBudget {
  /** Estimated heap bytes retained for parsed parts. */
  maxBytes: number;
  maxParts: number;
  /** Multiplier applied to JSON text bytes to estimate parsed heap cost. */
  heapFactor: number;
  /** Estimated bytes below which idle parts are not auto-unloaded. */
  idleMinEstimatedBytes: number;
}

/**
 * Platform retention budget. The decision to call this on mobile stays in the
 * Obsidian layer; core only maps a boolean to constants.
 */
export function offlineCacheBudget(isMobile: boolean): OfflineCacheBudget {
  return isMobile
    ? { maxBytes: 24 * 1024 * 1024, maxParts: 6, heapFactor: 2, idleMinEstimatedBytes: 512 * 1024 }
    : { maxBytes: 64 * 1024 * 1024, maxParts: 12, heapFactor: 2, idleMinEstimatedBytes: 1024 * 1024 };
}

function normalizeLimit(value: number, fallback: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : fallback;
}

export class OfflineDatabaseMemoryCache {
  private readonly manifests = new Map<string, OfflineManifestCacheValue<unknown>>();
  private readonly parts = new Map<string, PartEntry>();
  private cachedBytes = 0;
  private readonly maxBytes: number;
  private readonly maxParts: number;
  private readonly maxManifests: number;
  private readonly heapFactor: number;
  private readonly now: () => number;

  constructor(options: { maxBytes?: number; maxParts?: number; maxManifests?: number; heapFactor?: number; now?: () => number } = {}) {
    this.maxBytes = normalizeLimit(options.maxBytes ?? DEFAULT_MAX_BYTES, DEFAULT_MAX_BYTES);
    // Keeping at least one slot avoids a degenerate configuration where the cache
    // could never retain anything even for zero-byte parts.
    this.maxParts = Math.max(1, normalizeLimit(options.maxParts ?? DEFAULT_MAX_PARTS, DEFAULT_MAX_PARTS));
    this.maxManifests = Math.max(1, normalizeLimit(options.maxManifests ?? DEFAULT_MAX_MANIFESTS, DEFAULT_MAX_MANIFESTS));
    const factor = options.heapFactor ?? 1;
    this.heapFactor = Number.isFinite(factor) && factor > 0 ? factor : 1;
    this.now = options.now ?? Date.now;
  }

  private partKey(databaseId: string, partId: string): string {
    return `${databaseId}\u0000${partId}`;
  }

  getManifest<T>(databaseId: string): OfflineManifestCacheValue<T> | undefined {
    const value = this.manifests.get(databaseId);
    if (!value) return undefined;
    // Re-insert to keep the map ordered from least to most recently used.
    this.manifests.delete(databaseId);
    this.manifests.set(databaseId, value);
    return value as OfflineManifestCacheValue<T>;
  }

  setManifest<T>(databaseId: string, manifest: T | null, revision: string): void {
    this.manifests.delete(databaseId);
    this.manifests.set(databaseId, { manifest, revision });
    while (this.manifests.size > this.maxManifests) {
      const oldest = this.manifests.keys().next().value;
      if (oldest === undefined) break;
      this.manifests.delete(oldest);
    }
  }

  getPart<T>(databaseId: string, partId: string, revision: string, idle?: { now: number; ttlMs: number; minEstimatedBytes: number }): T | undefined {
    const key = this.partKey(databaseId, partId);
    const entry = this.parts.get(key);
    if (!entry) return undefined;
    if (entry.revision !== revision) {
      // A reinstalled database has a different revision; drop the stale value.
      this.parts.delete(key);
      this.cachedBytes -= entry.bytes;
      return undefined;
    }
    const now = idle?.now ?? this.now();
    // Lazy backstop: a background timer may be throttled, so an access must not
    // return a part that has already been idle past the limit.
    if (idle && idle.ttlMs > 0 && now - entry.lastUsed > idle.ttlMs && entry.bytes >= idle.minEstimatedBytes) {
      this.parts.delete(key);
      this.cachedBytes -= entry.bytes;
      return undefined;
    }
    entry.lastUsed = now;
    this.parts.delete(key);
    this.parts.set(key, entry);
    return entry.value as T;
  }

  setPart<T>(databaseId: string, partId: string, revision: string, value: T, bytes: number): void {
    const cost = Number.isFinite(bytes) ? Math.max(0, Math.floor(bytes * this.heapFactor)) : 0;
    // A part larger than the whole budget is returned to the caller but never
    // retained; otherwise the next insert would immediately evict it again.
    if (cost > this.maxBytes) return;

    const key = this.partKey(databaseId, partId);
    const existing = this.parts.get(key);
    if (existing) {
      this.parts.delete(key);
      this.cachedBytes -= existing.bytes;
    }
    this.parts.set(key, { revision, value, bytes: cost, lastUsed: this.now() });
    this.cachedBytes += cost;

    while ((this.cachedBytes > this.maxBytes || this.parts.size > this.maxParts) && this.parts.size > 1) {
      const oldest = this.parts.keys().next().value;
      if (oldest === undefined) break;
      const removed = this.parts.get(oldest);
      this.parts.delete(oldest);
      if (removed) this.cachedBytes -= removed.bytes;
    }
  }

  /**
   * Drop idle parts above the size threshold. Small parts are cheap enough to
   * keep and are still bounded by the normal byte/part LRU. A non-positive TTL
   * disables idle expiry.
   */
  sweepIdle(now: number, ttlMs: number, minEstimatedBytes: number): number {
    if (!(ttlMs > 0)) return 0;
    let freed = 0;
    for (const [key, entry] of this.parts) {
      if (now - entry.lastUsed <= ttlMs) continue;
      if (entry.bytes < minEstimatedBytes) continue;
      this.parts.delete(key);
      this.cachedBytes -= entry.bytes;
      freed++;
    }
    return freed;
  }

  /** Drop one part without touching the manifest or the other parts. */
  invalidatePart(databaseId: string, partId: string): void {
    const key = this.partKey(databaseId, partId);
    const entry = this.parts.get(key);
    if (!entry) return;
    this.parts.delete(key);
    this.cachedBytes -= entry.bytes;
  }


  /** Drop every cached value for one database, or everything when no id is given. */
  invalidate(databaseId?: string): void {
    if (databaseId === undefined) {
      this.clear();
      return;
    }
    this.manifests.delete(databaseId);
    const prefix = `${databaseId}\u0000`;
    for (const [key, entry] of this.parts) {
      if (!key.startsWith(prefix)) continue;
      this.parts.delete(key);
      this.cachedBytes -= entry.bytes;
    }
  }

  clear(): void {
    this.manifests.clear();
    this.parts.clear();
    this.cachedBytes = 0;
  }

  get bytes(): number {
    return this.cachedBytes;
  }

  get partCount(): number {
    return this.parts.size;
  }

  get manifestCount(): number {
    return this.manifests.size;
  }
}
