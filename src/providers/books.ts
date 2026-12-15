import { setPersistentCacheBestEffort, type PersistentJsonStore } from '../core/cache';
import type { OfflineDatabaseStore } from '../domain/offline';
import type { FetchContext } from '../domain/provider';
import { estimatedBookBytes, idleTtlMs, isIdleSince, type ProviderIdleOptions } from '../core/idle';
import type { SmartDownloadHandler } from '../core/smart-download';
export interface BookEntry { revision?: string | null; data: unknown; }
export class BookCache<TIndex = unknown> { readonly books = new Map<string, BookEntry>();
  readonly indexes = new Map<string, { source: unknown; index: TIndex }>();
  private readonly lastUsed = new Map<string, number>();
  private readonly estimatedBytes = new Map<string, number>();
  private readonly idle: ProviderIdleOptions;
  constructor(private readonly releasePart: (id: string) => void, private readonly maxBooks = 2, idle?: ProviderIdleOptions) { this.idle = idle ?? {}; }
  now(): number { return this.idle.now?.() ?? Date.now(); }
  touch(id: string): void { this.lastUsed.set(id, this.now()); }
  get(id: string): BookEntry | undefined { return this.books.get(id); }
  promote(id: string): void { const entry = this.books.get(id); if (!entry) return; this.books.delete(id); this.books.set(id, entry); this.touch(id); }
  remember(id: string, data: unknown, revision?: string | null): void { this.books.delete(id); this.books.set(id, { revision, data }); this.touch(id); this.evictBooks(); }
  evictBooks(): void { while (this.books.size > this.maxBooks) { const oldest = this.books.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.books.delete(oldest); this.indexes.delete(oldest); this.lastUsed.delete(oldest); this.estimatedBytes.delete(oldest); } }
  isIdle(id: string): boolean { return isIdleSince(this.lastUsed.get(id), this.now(), idleTtlMs(this.idle)); }
  release(id: string): void { this.drop(id); this.releasePart(id); }
  drop(id: string): void { this.books.delete(id); this.indexes.delete(id); this.lastUsed.delete(id); this.estimatedBytes.delete(id); }
  clear(): void { this.books.clear(); this.indexes.clear(); this.lastUsed.clear(); this.estimatedBytes.clear(); }
  sweep(now = this.now()): number { const ttl = idleTtlMs(this.idle), minBytes = Math.max(0, this.idle.minEstimatedBytes ?? 0);
    if (!(ttl > 0)) return 0;
    let freed = 0;
    for (const [id, lastUsed] of this.lastUsed) {
      if (!isIdleSince(lastUsed, now, ttl) || (this.estimatedBytes.get(id) ?? 0) < minBytes) continue;
      this.release(id); freed++; }
    return freed; }
  cachedIndex(id: string, source: unknown): TIndex | undefined { const existing = this.indexes.get(id);
    if (!existing || existing.source !== source) return undefined;
    this.indexes.delete(id); this.indexes.set(id, existing); this.touch(id);
    return existing.index; }
  rememberIndex(id: string, source: unknown, index: TIndex, entries: number): void {
    this.indexes.set(id, { source, index }); this.estimatedBytes.set(id, estimatedBookBytes(entries)); this.touch(id);
    while (this.indexes.size > this.maxBooks) { const oldest = this.indexes.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.indexes.delete(oldest); } }
  removeIndex(id: string): void { this.indexes.delete(id); } }
export interface WholeBookLoadOptions { id: string; databaseId: string; persistentKey: string;
  cacheEnabled: () => boolean; offline?: OfflineDatabaseStore; persistentCache?: PersistentJsonStore; smartDownload?: SmartDownloadHandler;
  state: BookCache; loads: Map<string, Promise<unknown>>; fetchOnline: (signal: AbortSignal) => Promise<unknown>; }
export async function loadWholeBook(options: WholeBookLoadOptions, ctx: FetchContext): Promise<unknown> {
  const { id, databaseId, persistentKey, cacheEnabled, offline, persistentCache, smartDownload, state, loads, fetchOnline } = options;
  const offlineData = await offline?.getJson<unknown>(databaseId, 'book');
  if (offlineData !== null && offlineData !== undefined) { if (cacheEnabled()) state.remember(id, offlineData); return offlineData; }
  const existing = loads.get(id);
  if (existing) return existing;
  const load = (async (): Promise<unknown> => { if (smartDownload) { if (await smartDownload(databaseId, ctx.signal).catch(() => false)) {
        const data = await offline?.getJson<unknown>(databaseId, 'book');
        if (data !== null && data !== undefined) { if (cacheEnabled()) state.remember(id, data); return data; } } }
    if (cacheEnabled()) { const cached = state.get(id);
      if (cached) { if (state.isIdle(id)) state.release(id);
        else { state.promote(id); return cached.data; } }
      const persistent = await persistentCache?.get<unknown>(persistentKey);
      if (persistent !== null && persistent !== undefined) { state.remember(id, persistent); return persistent; } }
    const data = await fetchOnline(ctx.signal);
    if (cacheEnabled()) { state.remember(id, data); await setPersistentCacheBestEffort(persistentCache, persistentKey, data); }
    return data;
  })();
  loads.set(id, load);
  try { return await load; } finally { if (loads.get(id) === load) loads.delete(id); } }
