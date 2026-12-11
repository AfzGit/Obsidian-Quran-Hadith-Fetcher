/**
 * Idle-unload policy shared by the whole-book Hadith providers.
 *
 * Providers keep a small number of parsed books in memory. Books that are not
 * touched for a while are dropped so a session that stops reading them can
 * release the heap. The TTL is read live from settings on every check, so a
 * changed value applies without reloading Obsidian.
 */
export interface ProviderIdleOptions {
  /** Minutes of inactivity before a book becomes eligible. 0 disables. */
  idleMinutes?: () => number;
  /** Estimated bytes below which a book is too small to bother unloading. */
  minEstimatedBytes?: number;
  /** Clock override for deterministic tests. */
  now?: () => number;
}

export const DEFAULT_IDLE_MINUTES = 5;

/**
 * Rough per-entry overhead used only for the idle size threshold. Text strings
 * dominate the real cost, so this intentionally does not try to measure them
 * (that would require walking every book on each check).
 */
export const BOOK_ENTRY_ESTIMATE_BYTES = 256;

export function idleTtlMs(options: ProviderIdleOptions | undefined): number {
  const minutes = options?.idleMinutes?.() ?? DEFAULT_IDLE_MINUTES;
  return Number.isFinite(minutes) && minutes > 0 ? minutes * 60_000 : 0;
}

export function estimatedBookBytes(entries: number): number {
  const count = Number.isFinite(entries) ? Math.max(0, Math.floor(entries)) : 0;
  return count * BOOK_ENTRY_ESTIMATE_BYTES;
}

export function isIdleSince(lastUsed: number | undefined, now: number, ttlMs: number): boolean {
  return ttlMs > 0 && lastUsed !== undefined && now - lastUsed > ttlMs;
}
