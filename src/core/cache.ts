import type { CacheEntry, CacheKey } from '../domain/models';
import { AppError } from './errors';
export interface CacheStore { get<T>(key: CacheKey): Promise<CacheEntry<T> | null>; set<T>(entry: CacheEntry<T>): Promise<void>; delete(key: CacheKey): Promise<void>; clear(): Promise<void>; }
function boundedLimit(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(1, Math.floor(value)) : fallback;
}
/** Bounded process-local LRU cache for disposable provider results. */
export class MemoryCacheStore implements CacheStore {
  private readonly values = new Map<string, CacheEntry<unknown>>();
  private readonly maxEntries: number; constructor(maxEntries = 512) {
    this.maxEntries = boundedLimit(maxEntries, 512);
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
    this.maxEntries = boundedLimit(options.maxEntries, 512);
    this.maxPerProvider = boundedLimit(options.maxPerProvider, 64);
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
interface FlightWaiter {
  settled: boolean;
  onAbort: (() => void) | undefined;
}
interface FlightEntry<T> {
  promise: Promise<T>;
  controller: AbortController;
  waiters: Set<FlightWaiter>;
  /** A plain `run()` caller cannot cancel, so the shared task must keep going. */
  pinned: boolean;
}
/** Share one in-flight operation among identical concurrent callers. */
export class SingleFlight<T> {
  private readonly pending = new Map<string, FlightEntry<T>>();
  private createEntry(key: string, task: (signal: AbortSignal) => Promise<T>, pinned: boolean): FlightEntry<T> {
    const controller = new AbortController();
    const promise = Promise.resolve().then(() => {
      if (controller.signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
      return task(controller.signal);
    });
    const entry: FlightEntry<T> = { promise, controller, waiters: new Set(), pinned };
    const clear = () => { if (this.pending.get(key) === entry) this.pending.delete(key); };
    void promise.then(clear, clear);
    this.pending.set(key, entry);
    return entry;
  }
  run(key: string, task: () => Promise<T>): Promise<T> {
    const existing = this.pending.get(key);
    if (existing) { existing.pinned = true; return existing.promise; }
    return this.createEntry(key, () => task(), true).promise;
  }
  /**
   * Share a task that receives its own AbortSignal. Each caller races its own
   * signal against the shared result; the shared task is only aborted when the
   * last signal-backed waiter leaves and no plain `run()` caller is waiting.
   */
  runWithSignal(key: string, signal: AbortSignal, task: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (signal.aborted) return Promise.reject(new AppError('Operation cancelled.', 'cancelled'));
    const entry = this.pending.get(key) ?? this.createEntry(key, task, false);
    return new Promise<T>((resolve, reject) => {
      const waiter: FlightWaiter = { settled: false, onAbort: undefined };
      const detach = (): void => {
        if (waiter.onAbort) signal.removeEventListener('abort', waiter.onAbort);
        entry.waiters.delete(waiter);
      };
      const settle = (fn: () => void): void => {
        if (waiter.settled) return;
        waiter.settled = true;
        detach();
        fn();
      };
      const onAbort = (): void => {
        if (waiter.settled) return;
        waiter.settled = true;
        detach();
        reject(new AppError('Operation cancelled.', 'cancelled'));
        if (!entry.waiters.size && !entry.pinned) {
          if (this.pending.get(key) === entry) this.pending.delete(key);
          entry.controller.abort();
        }
      };
      waiter.onAbort = onAbort;
      signal.addEventListener('abort', onAbort, { once: true });
      entry.waiters.add(waiter);
      entry.promise.then(
        value => settle(() => resolve(value)),
        error => settle(() => reject(error instanceof Error ? error : new Error(String(error)))),
      );
    });
  }
  get size(): number { return this.pending.size; }
}
/** Cache failures must never turn an already-fetched result into a fetch failure. */
export async function setCacheBestEffort<T>(store: CacheStore, entry: CacheEntry<T>): Promise<void> {
  try { await store.set(entry); }
  catch (error) { console.warn('[Quran Hadith Fetcher] Cache write failed; continuing without cache.', error); }
}

export function makeCacheKey(parts: Record<string, string | number | undefined>): string {
  return Object.keys(parts).sort().map(key => `${key}=${encodeURIComponent(String(parts[key] ?? ''))}`).join('&');
}
