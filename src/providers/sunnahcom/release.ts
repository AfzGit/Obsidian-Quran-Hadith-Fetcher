import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { asRecord } from '../shared';
export interface SunnahSnapshot { tag: string; date: string; }
export const SUNNAHCOM_RELEASE_PREFIX = 'sunnahcom-';
export const SUNNAHCOM_FALLBACK_DATE = '2026-12-01';
export const SUNNAHCOM_FALLBACK_TAG = `${SUNNAHCOM_RELEASE_PREFIX}${SUNNAHCOM_FALLBACK_DATE}`;
const RELEASES_API = 'https://api.github.com/repos/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases?per_page=30';
function snapshotDate(tag: string): string | undefined { if (!tag.startsWith(SUNNAHCOM_RELEASE_PREFIX)) return undefined;
  const date = tag.slice(SUNNAHCOM_RELEASE_PREFIX.length);
  return /^\d{4}-\d{2}-\d{2}$/u.test(date) ? date : undefined; }
function isCancelled(error: unknown, signal: AbortSignal): boolean {
  return signal.aborted || (error instanceof AppError && error.kind === 'cancelled')
    || (error instanceof Error && error.name === 'AbortError'); }
function cancelled(error?: unknown): AppError { return new AppError('Operation cancelled.', 'cancelled', undefined, error === undefined ? undefined : { cause: error }); }
export async function resolveLatestSunnahSnapshot(http?: HttpClient, signal?: AbortSignal): Promise<SunnahSnapshot> { const effectiveSignal = signal ?? new AbortController().signal;
  if (effectiveSignal.aborted) throw cancelled();
  if (http) { try {
      const raw = await http.getJson<unknown>(RELEASES_API, effectiveSignal);
      if (effectiveSignal.aborted) throw cancelled();
      const candidates: Array<{ tag: string; date: string; published: string }> = [];
      for (const value of Array.isArray(raw.json) ? raw.json : []) {
        const record = asRecord(value), tag = typeof record?.tag_name === 'string' ? record.tag_name : '';
        const date = snapshotDate(tag);
        if (date) candidates.push({ tag, date, published: typeof record?.published_at === 'string' ? record.published_at : '' }); }
      candidates.sort((a, b) => b.date.localeCompare(a.date) || b.published.localeCompare(a.published));
      if (candidates[0]) return { tag: candidates[0].tag, date: candidates[0].date };
    } catch (error) { if (isCancelled(error, effectiveSignal)) {
        if (error instanceof AppError && error.kind === 'cancelled') throw error;
        throw cancelled(error); } /* Fall back to the pinned snapshot below. */ } }
  return { tag: SUNNAHCOM_FALLBACK_TAG, date: SUNNAHCOM_FALLBACK_DATE }; }