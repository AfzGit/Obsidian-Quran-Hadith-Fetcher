import type { CacheEntry, CacheKey } from '../domain/models';
export interface CacheStore { get<T>(key: CacheKey): Promise<CacheEntry<T> | null>; set<T>(entry: CacheEntry<T>): Promise<void>; delete(key: CacheKey): Promise<void>; clear(): Promise<void>; }
/** Bounded process-local LRU cache for disposable provider results. */
export class MemoryCacheStore implements CacheStore {
  private readonly values = new Map<string, CacheEntry<unknown>>();
  private readonly maxEntries: number; constructor(maxEntries = 512) {
    this.maxEntries = Number.isFinite(maxEntries) ? Math.max(1, Math.floor(maxEntries)) : 512;
  } async get<T>(key: string): Promise<CacheEntry<T> | null> {
    const entry = this.values.get(key) as CacheEntry<T> | undefined;
    if (!entry) return null; this.values.delete(key);
    this.values.set(key, entry); return entry;
  } async set<T>(entry: CacheEntry<T>): Promise<void> {
    this.values.delete(entry.key); this.values.set(entry.key, entry);
    while (this.values.size > this.maxEntries) {
      const oldest = this.values.keys().next().value;
      if (oldest === undefined) break; this.values.delete(oldest);
    }
  } async delete(key: string): Promise<void> { this.values.delete(key); }
  async clear(): Promise<void> { this.values.clear(); }
  get size(): number { return this.values.size; }
}
export interface ProviderFairCacheOptions { maxEntries?: number; maxPerProvider?: number; }
function keyProvider(key: string): string {
  const match = /(?:^|&)provider=([^&]*)/u.exec(key);
  if (!match?.[1]) return '';
  try { return decodeURIComponent(match[1]); } catch { return match[1]; }
}
/** Shared result cache with global and per-provider bounds. */
export class ProviderFairCacheStore implements CacheStore {
  private readonly values = new Map<string, CacheEntry<unknown>>();
  private readonly byProvider = new Map<string, Set<string>>();
  private readonly providers = new Map<string, string>();
  private readonly maxEntries: number; private readonly maxPerProvider: number;
  constructor(options: ProviderFairCacheOptions = {}) {
    this.maxEntries = Math.max(1, Math.floor(options.maxEntries ?? 512));
    this.maxPerProvider = Math.max(1, Math.floor(options.maxPerProvider ?? 64));
  } private providerEntries(provider: string): Set<string> {
    let entries = this.byProvider.get(provider);
    if (!entries) { entries = new Set<string>(); this.byProvider.set(provider, entries); }
    return entries;
  } private forget(key: string): void { this.values.delete(key);
    const provider = this.providers.get(key) ?? keyProvider(key);
    this.providers.delete(key); const entries = this.byProvider.get(provider);
    if (!entries) return; entries.delete(key);
    if (!entries.size) this.byProvider.delete(provider);
  } async get<T>(key: string): Promise<CacheEntry<T> | null> {
    const entry = this.values.get(key) as CacheEntry<T> | undefined;
    if (!entry) return null;
    this.values.delete(key); this.values.set(key, entry);
    const provider = this.providers.get(key) ?? keyProvider(key);
    const entries = this.providerEntries(provider);
    entries.delete(key); entries.add(key); return entry;
  } async set<T>(entry: CacheEntry<T>): Promise<void> { this.forget(entry.key);
    this.values.set(entry.key, entry); const provider = keyProvider(entry.key);
    this.providers.set(entry.key, provider);
    const entries = this.providerEntries(provider); entries.add(entry.key);
    while (entries.size > this.maxPerProvider) {
      const oldest = entries.values().next().value;
      if (oldest === undefined) break; entries.delete(oldest);
      this.values.delete(oldest); this.providers.delete(oldest);
    } while (this.values.size > this.maxEntries) {
      const oldest = this.values.keys().next().value;
      if (oldest === undefined) break; this.forget(oldest);
    }
  } async delete(key: string): Promise<void> { this.forget(key); }
  async clear(): Promise<void> { this.values.clear(); this.byProvider.clear(); this.providers.clear(); }
  get size(): number { return this.values.size; }
}
/** Share one in-flight operation among identical concurrent callers. */
export class SingleFlight<T> {
  private readonly pending = new Map<string, Promise<T>>();
  run(key: string, task: () => Promise<T>): Promise<T> {
    const existing = this.pending.get(key); if (existing) return existing;
    const promise = Promise.resolve().then(task);
    this.pending.set(key, promise);
    const clear = () => { if (this.pending.get(key) === promise) this.pending.delete(key); };
    void promise.then(clear, clear); return promise;
  } get size(): number { return this.pending.size; }
}
/** Cache failures must never turn an already-fetched result into a fetch failure. */
export async function setCacheBestEffort<T>(store: CacheStore, entry: CacheEntry<T>): Promise<void> {
  try { await store.set(entry); }
  catch (error) { console.warn('[Quran Hadith Fetcher] Cache write failed; continuing without cache.', error); }
}
export interface PersistentJsonStore { get<T>(key: string): Promise<T | null>; set<T>(key: string, value: T): Promise<void>; delete(key: string): Promise<void>; clear(): Promise<void>; }
export async function setPersistentCacheBestEffort<T>(store: PersistentJsonStore | undefined, key: string, value: T): Promise<void> {
  if (!store) return; try { await store.set(key, value); }
  catch (error) { console.warn('[Quran Hadith Fetcher] Persistent cache write failed; continuing without cache.', error); }
}
export function makeCacheKey(parts: Record<string, string | number | undefined>): string {
  return Object.keys(parts).sort().map(key => `${key}=${encodeURIComponent(String(parts[key] ?? ''))}`).join('&');
} function hashKey(value: string): string { let hash = 2166136261;
  for (let index = 0; index < value.length; index++) hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
  return (hash >>> 0).toString(16).padStart(8, '0');
}
export interface JsonFileAdapter { exists(path: string): Promise<boolean>; mkdir(path: string): Promise<void>; read(path: string): Promise<string>; write(path: string, data: string): Promise<void>; remove(path: string, recursive?: boolean): Promise<void>; }
/** JSON-file cache keyed by a hashed filename; reads verify the stored key. */
export class PersistentJsonCache implements PersistentJsonStore {
  private rootReady = false; private rootPromise?: Promise<void>;
  constructor(private readonly adapter: JsonFileAdapter, private readonly root: string) {}
  private async ensureRoot(): Promise<void> { if (this.rootReady) return;
    if (this.rootPromise) return this.rootPromise;
    const pending = (async () => {
      let current = this.root.startsWith('/') ? '/' : '';
      for (const part of this.root.split('/').filter(Boolean)) {
        current = current ? `${current}/${part}` : part;
        if (!(await this.adapter.exists(current))) await this.adapter.mkdir(current);
      } this.rootReady = true;
    })(); this.rootPromise = pending; try { await pending; }
    finally { if (this.rootPromise === pending) this.rootPromise = undefined; }
  }
  private path(key: string): string { return `${this.root}/${hashKey(key)}.json`; }
  async get<T>(key: string): Promise<T | null> { try {
      const path = this.path(key);
      if (!(await this.adapter.exists(path))) return null;
      const parsed = JSON.parse(await this.adapter.read(path)) as { version?: number; key?: string; value?: unknown };
      if (parsed.version === 2) return parsed.key === key && 'value' in parsed ? parsed.value as T : null;
      if (parsed.version === 1) return (parsed.key === undefined || parsed.key === key) && 'value' in parsed ? parsed.value as T : null;
      return null;
    } catch { return null; }
  } async set<T>(key: string, value: T): Promise<void> {
    await this.ensureRoot();
    await this.adapter.write(this.path(key), JSON.stringify({ version: 2, key, storedAt: Date.now(), value }));
  } async delete(key: string): Promise<void> { const path = this.path(key);
    if (await this.adapter.exists(path)) await this.adapter.remove(path);
  } async clear(): Promise<void> {
    if (await this.adapter.exists(this.root)) await this.adapter.remove(this.root, true);
    this.rootReady = false;
  }
}
