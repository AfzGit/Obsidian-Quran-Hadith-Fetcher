export interface ProviderIdleOptions { idleMinutes?: () => number; minEstimatedBytes?: number; now?: () => number; }
export const DEFAULT_IDLE_MINUTES = 5;
export const BOOK_ENTRY_ESTIMATE_BYTES = 256;
export function idleTtlMs(options: ProviderIdleOptions | undefined): number {
  const minutes = options?.idleMinutes?.() ?? DEFAULT_IDLE_MINUTES;
  return Number.isFinite(minutes) && minutes > 0 ? minutes * 60_000 : 0;
} export function estimatedBookBytes(entries: number): number {
  const count = Number.isFinite(entries) ? Math.max(0, Math.floor(entries)) : 0;
  return count * BOOK_ENTRY_ESTIMATE_BYTES;
}
export function isIdleSince(lastUsed: number | undefined, now: number, ttlMs: number): boolean {
  return ttlMs > 0 && lastUsed !== undefined && now - lastUsed > ttlMs;
}
