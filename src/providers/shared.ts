import type { CacheStore } from '../core/cache';
import { AppError } from '../core/errors';
import { expandHadithReferenceNumbers } from '../core/hadith-references';
import type { FetchContext, HadithProvider, ProviderHealth } from '../domain/provider';
import type { Ayah, HadithGrade, HadithReference, HadithResult, ProviderMetadata, QuranFootnote, QuranReference, QuranResult, SourceMetadata, Translation, TranslationDefinition } from '../domain/models';
export type JsonRecord = Record<string, unknown>;
export const asRecord = (value: unknown): JsonRecord | undefined => typeof value === 'object' && value !== null ? value as JsonRecord : undefined;
export const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);
export const isObject = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null;
export const str = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value.trim() : undefined;
export const nonEmpty = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value : undefined;
export const scalarText = (value: unknown): string | undefined => typeof value === 'string' ? value.trim() || undefined : typeof value === 'number' && Number.isFinite(value) ? String(value) : undefined;
export const rangeNumbers = (start: number, end: number): number[] => Array.from({ length: end - start + 1 }, (_, index) => start + index);
const HEALTH_KINDS = ['network', 'http', 'timeout', 'parse', 'unknown'] as const;
export async function providerHealth(providerId: string, probe: () => Promise<number | undefined>): Promise<ProviderHealth> {
  const started = performance.now();
  try { const status = await probe();
    return { providerId, ok: true, ...(status === undefined ? {} : { status }), latencyMs: Math.round(performance.now() - started) };
  } catch (error) { const err = error as AppError;
    const kind = HEALTH_KINDS.includes(err.kind as typeof HEALTH_KINDS[number]) ? err.kind as ProviderHealth['errorKind'] : 'unknown';
    return { providerId, ok: false, status: err.status, latencyMs: Math.round(performance.now() - started), errorKind: kind, message: err.userMessage }; } }
export function isCancellation(error: unknown, ctx: FetchContext): boolean {
  return (error instanceof AppError && error.kind === 'cancelled') || ctx.signal.aborted
    || (typeof error === 'object' && error !== null && 'name' in error && (error as { name?: unknown }).name === 'AbortError'); }
export const translationValue = (providerId: string, translation: Pick<TranslationDefinition, 'id' | 'language' | 'name'>, text: string): Translation =>
  ({ id: translation.id, language: translation.language, name: translation.name, text, providerId });
export const sourceFor = (metadata: ProviderMetadata, sourceUrl: string, extra: Partial<SourceMetadata> = {}): SourceMetadata =>
  ({ providerId: metadata.id, providerName: metadata.name, sourceUrl, retrievedAt: new Date().toISOString(), ...extra });
export const makeAyah = (surah: number, number: number, fields: { arabic?: string; translation?: Translation; footnotes?: QuranFootnote[] } = {}): Ayah => ({
  reference: { kind: 'quran', surah, startAyah: number, endAyah: number },
  ...(fields.arabic ? { arabic: fields.arabic } : {}),
  ...(fields.translation ? { translation: fields.translation } : {}),
  ...(fields.footnotes?.length ? { footnotes: fields.footnotes } : {}), });
export const quranResult = (metadata: ProviderMetadata, reference: QuranReference, surahName: string, ayahs: Ayah[], sourceUrl: string, translation: TranslationDefinition): QuranResult =>
  ({ kind: 'quran', reference, surahName, ayahs, source: sourceFor(metadata, sourceUrl, { translationId: translation.id, translationName: translation.name }) });
export const sliceQuranResult = (result: QuranResult, reference: QuranReference): QuranResult => ({ ...result,
  reference: { kind: 'quran', surah: reference.surah, startAyah: reference.startAyah, endAyah: reference.endAyah },
  ayahs: result.ayahs.filter(ayah => ayah.reference.startAyah >= reference.startAyah && ayah.reference.startAyah <= reference.endAyah), });
export async function cachedSurahCovers(cache: CacheStore, key: string, reference: QuranReference): Promise<boolean> {
  const cached = await cache.get<QuranResult>(key);
  return Boolean(cached?.value) && rangeNumbers(reference.startAyah, reference.endAyah).every(number => cached!.value.ayahs.some(ayah => ayah.reference.startAyah === number)); }
export async function ayahRangeCached<T>(cache: CacheStore, reference: QuranReference, keyFor: (ayah: number) => string, complete: (value: T | undefined) => boolean): Promise<boolean> {
  for (const number of rangeNumbers(reference.startAyah, reference.endAyah)) if (!complete((await cache.get<T>(keyFor(number)))?.value)) return false;
  return true; }
export function reportQuranAyahs(ctx: FetchContext, surah: number, ayahs: readonly Ayah[], sourceForAyah: (ayah: Ayah) => { source: 'online' | 'offline' | 'cache'; databaseId?: string }): void {
  for (const ayah of ayahs) { const direct = sourceForAyah(ayah);
    ctx.reportSource?.({ kind: 'quran', surah, ayah: ayah.reference.startAyah, source: direct.source, ...(direct.databaseId ? { databaseId: direct.databaseId } : {}) }); } }
export function mcpEnvelope(raw: unknown, label: string, text: (value: unknown) => string | undefined): { error?: string; structured?: JsonRecord } {
  if (!isObject(raw)) return {};
  if (isObject(raw.error)) return { error: text(raw.error.message) ?? `${label} reported an error.` };
  const result = isObject(raw.result) ? raw.result : raw;
  if (result.isError === true) { const structured = isObject(result.structuredContent) ? result.structuredContent : undefined;
    return { error: text(structured?.error) ?? text(result.error) ?? `${label} reported an error.` }; }
  return { structured: isObject(result.structuredContent) ? result.structuredContent : result }; }
export function plainGradeFromText(value: string): HadithGrade { const match = /^(.*?)\s*\(([^()]*)\)\s*$/u.exec(value);
  if (match?.[1]?.trim() && match[2]?.trim()) { const grade = match[1].trim(); const author = match[2].trim();
    return { id: `${grade}\u0000${author}`.toLowerCase(), text: grade, author }; }
  return { id: value.toLowerCase(), text: value }; }
export async function cachedHadithRange(cache: CacheStore, references: readonly HadithReference[], keyFor: (reference: HadithReference, hadithNumber: HadithReference['hadithNumber']) => string): Promise<boolean> {
  for (const reference of references) {
    for (const hadithNumber of expandHadithReferenceNumbers(reference)) if (!(await cache.get(keyFor(reference, hadithNumber)))) return false; }
  return true; }
export function numericHadithRange(reference: HadithReference, checkOrder: boolean): { start: number; end: number } {
  const end = reference.endHadithNumber ?? reference.hadithNumber;
  if (typeof reference.hadithNumber !== 'number' || typeof end !== 'number') throw new AppError('Alphabetic Hadith ranges are not supported.', 'validation');
  if (!Number.isSafeInteger(reference.hadithNumber) || !Number.isSafeInteger(end) || reference.hadithNumber < 1) throw new AppError('The Hadith reference is not valid.', 'validation');
  if (checkOrder && end < reference.hadithNumber) throw new AppError('Hadith range end must not be before its start.', 'validation');
  return { start: reference.hadithNumber, end }; }
export async function fetchHadithRangeBatches(provider: HadithProvider, reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext, includeReferenceSystem = false): Promise<HadithResult[]> {
  const { start, end } = numericHadithRange(reference, true);
  if (ctx.signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
  const controller = new AbortController();
  const onAbort = (): void => controller.abort();
  ctx.signal.addEventListener('abort', onAbort, { once: true });
  const results: HadithResult[] = [];
  try {
    for (let batchStart = start; batchStart <= end; batchStart += 4) {
      if (ctx.signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
      const batch = Array.from({ length: Math.min(4, end - batchStart + 1) }, (_, index) => batchStart + index);
      const batchCtx: FetchContext = { ...ctx, signal: controller.signal };
      try {
        const batchResults = await Promise.all(batch.map(hadithNumber => provider.fetchHadith({
          kind: 'hadith', collectionId: reference.collectionId, hadithNumber,
          ...(includeReferenceSystem && reference.referenceSystem ? { referenceSystem: reference.referenceSystem } : {}),
        }, translation, batchCtx)));
        results.push(...batchResults);
      } catch (error) {
        controller.abort();
        throw error;
      } }
    return results;
  } finally { ctx.signal.removeEventListener('abort', onAbort); } }