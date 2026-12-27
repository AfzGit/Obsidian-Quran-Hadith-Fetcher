import { estimatedBookBytes, idleTtlMs, isIdleSince, type ProviderIdleOptions } from '../core/idle';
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
  private releaseBestEffort(id: string): void { try { this.releasePart(id); } catch { /* cleanup must not fail the caller */ } }
  private forget(id: string, release: boolean): void {
    const hadState = this.books.has(id) || this.indexes.has(id);
    this.books.delete(id); this.indexes.delete(id); this.lastUsed.delete(id); this.estimatedBytes.delete(id);
    if (release && hadState) this.releaseBestEffort(id); }
  evictBooks(): void { while (this.books.size > this.maxBooks) { const oldest = this.books.keys().next().value;
      if (oldest === undefined) break;
      this.forget(oldest, true); } }
  isIdle(id: string): boolean { return isIdleSince(this.lastUsed.get(id), this.now(), idleTtlMs(this.idle)); }
  release(id: string): void { const hadState = this.books.has(id) || this.indexes.has(id);
    this.forget(id, false); if (hadState) this.releaseBestEffort(id); }
  drop(id: string): void { this.forget(id, false); }
  clear(): void { const ids = new Set<string>([...this.books.keys(), ...this.indexes.keys(), ...this.lastUsed.keys(), ...this.estimatedBytes.keys()]);
    this.books.clear(); this.indexes.clear(); this.lastUsed.clear(); this.estimatedBytes.clear();
    for (const id of ids) this.releaseBestEffort(id); }
  sweep(now = this.now()): number { const ttl = idleTtlMs(this.idle), minBytes = Math.max(0, this.idle.minEstimatedBytes ?? 0);
    if (!(ttl > 0)) return 0;
    let freed = 0;
    for (const [id, lastUsed] of [...this.lastUsed]) {
      if (!isIdleSince(lastUsed, now, ttl) || (this.estimatedBytes.get(id) ?? 0) < minBytes) continue;
      const hadState = this.books.has(id) || this.indexes.has(id);
      this.release(id); if (hadState) freed++; }
    return freed; }
  cachedIndex(id: string, source: unknown): TIndex | undefined { const existing = this.indexes.get(id);
    if (!existing || existing.source !== source) return undefined;
    this.indexes.delete(id); this.indexes.set(id, existing); this.touch(id);
    return existing.index; }
  rememberIndex(id: string, source: unknown, index: TIndex, entries: number): void {
    this.indexes.delete(id); this.indexes.set(id, { source, index }); this.estimatedBytes.set(id, estimatedBookBytes(entries)); this.touch(id);
    while (this.indexes.size > this.maxBooks) { const oldest = this.indexes.keys().next().value;
      if (oldest === undefined) break;
      this.forget(oldest, true); } }
  removeIndex(id: string): void { this.indexes.delete(id); this.estimatedBytes.delete(id); } }