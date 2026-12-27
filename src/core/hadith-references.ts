import { AppError } from './errors';
import { mapWithConcurrency } from './fetch';
import type { HadithReference, HadithResult, TranslationDefinition } from '../domain/models';
import type { FetchContext, HadithProvider } from '../domain/provider';
function missing(error: unknown): boolean {
  return error instanceof AppError && (error.kind === 'parse' || (error.kind === 'http' && error.status === 404));
} function checkedHadithRange(reference: HadithReference): { start: number; end: number } | null {
  const start = reference.hadithNumber, end = reference.endHadithNumber ?? reference.hadithNumber;
  if (typeof start === 'number' && typeof end === 'number') {
    if (end < start) throw new AppError('Hadith range end must not be before its start.', 'validation');
    return { start, end };
  }
  if (reference.endHadithNumber !== undefined && reference.endHadithNumber !== reference.hadithNumber) {
    throw new AppError('Alphabetic Hadith ranges are not supported.', 'validation');
  }
  return null;
} function notFoundMessage(reference: HadithReference): string {
  const label = `${reference.collectionId} ${reference.hadithNumber}`;
  if (reference.collectionId.toLowerCase() === 'muslim') {
    return `Hadith ${label} was not found. The selected Hadith provider may not have this Hadith. Check the reference system: use canonical references such as 204a, or enable Use in-book reference only for a provider's internal number.`;
  }
  return `Hadith ${label} was not found. The selected Hadith provider may not have this Hadith. Check the selected collection, provider, and reference number.`;
}
async function fetchOne(provider: HadithProvider, reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult> {
  try { return await provider.fetchHadith(reference, translation, ctx); }
  catch (error) {
    if (missing(error)) throw new AppError(notFoundMessage(reference), 'parse', error instanceof AppError ? error.status : undefined, { cause: error });
    throw error;
  }
} function numbers(reference: HadithReference): HadithReference[] {
  const range = checkedHadithRange(reference);
  if (!range) return [{ ...reference, endHadithNumber: undefined }];
  const { start, end } = range;
  return Array.from({ length: end - start + 1 }, (_, offset) => ({
    kind: 'hadith', collectionId: reference.collectionId, hadithNumber: start + offset,
    ...(reference.referenceSystem ? { referenceSystem: reference.referenceSystem } : {}),
  }));
} function isMuslimProbe(reference: HadithReference): boolean {
  if (reference.collectionId.toLowerCase() !== 'muslim' || reference.referenceSystem === 'provider') return false;
  return !(typeof reference.hadithNumber === 'string' && /[a-z]/iu.test(reference.hadithNumber));
} function isBatchableRange(reference: HadithReference): boolean {
  return reference.referenceSystem === undefined && typeof reference.hadithNumber === 'number'
    && typeof reference.endHadithNumber === 'number' && reference.endHadithNumber > reference.hadithNumber
    && !isMuslimProbe(reference);
}
async function fetchMuslimReference(provider: HadithProvider, reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult[]> {
  const base = String(reference.hadithNumber);
  const lettered: HadithResult[] = []; const seenContent = new Set<string>();
  for (let code = 97; code <= 122; code++) { try {
      const result = await provider.fetchHadith({ ...reference, hadithNumber: `${base}${String.fromCharCode(code)}` }, translation, ctx);
      const identity = `${result.arabic ?? ''}\u0000${result.english ?? ''}`;
      if (seenContent.has(identity)) break; seenContent.add(identity);
      lettered.push(result);
    } catch (error) { if (missing(error)) break; throw error; }
  } if (lettered.length) return lettered;
  try { return [await provider.fetchHadith(reference, translation, ctx)]; }
  catch (error) {
    if (missing(error)) throw new AppError(notFoundMessage(reference), 'parse', error instanceof AppError ? error.status : undefined, { cause: error });
    throw error;
  }
}
export interface HadithFetchMiss { reference: HadithReference; error: unknown; }
export interface HadithFetchOutcome { results: HadithResult[]; missing: HadithFetchMiss[]; }
export function expandHadithReferenceNumbers(reference: HadithReference): HadithReference['hadithNumber'][] {
  const range = checkedHadithRange(reference);
  if (range && Number.isSafeInteger(range.start) && Number.isSafeInteger(range.end)) {
    return Array.from({ length: range.end - range.start + 1 }, (_, index) => range.start + index);
  }
  return [reference.hadithNumber];
}
export function expandHadithReferences(references: readonly HadithReference[]): HadithReference[] {
  const expanded: HadithReference[] = []; for (const reference of references) {
    for (const hadithNumber of expandHadithReferenceNumbers(reference)) {
      expanded.push({ kind: 'hadith', collectionId: reference.collectionId, hadithNumber,
        ...(reference.referenceSystem ? { referenceSystem: reference.referenceSystem } : {}) });
    }
  } return expanded;
}
interface ReferenceJob { reference: HadithReference; run: () => Promise<HadithResult[]>; }
const HADITH_FETCH_CONCURRENCY = 4;
export function countHadithReferences(references: readonly HadithReference[]): number {
  let total = 0; for (const reference of references) {
    const range = checkedHadithRange(reference);
    if (range) total += range.end - range.start + 1;
    else total++;
  } return total;
}
export function assertHadithFetchLimit(references: readonly HadithReference[], maximum: number): void {
  if (countHadithReferences(references) > maximum) throw new AppError(`Hadith fetch limit is ${maximum} hadiths. Download the relevant dataset from Settings → General → Offline databases to fetch larger ranges.`, 'validation');
}
async function runReferenceJob(job: ReferenceJob, provider: HadithProvider, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithFetchOutcome> {
  try { return { results: await job.run(), missing: [] }; } catch (error) {
    if (!missing(error)) throw error; const parts = numbers(job.reference);
    if (parts.length <= 1) return { results: [], missing: [{ reference: job.reference, error }] };
    const results: HadithResult[] = []; const misses: HadithFetchMiss[] = [];
    for (const part of parts) { try { results.push(...(isMuslimProbe(part)
          ? await fetchMuslimReference(provider, part, translation, ctx)
          : [await fetchOne(provider, part, translation, ctx)]));
      } catch (partError) { if (!missing(partError)) throw partError;
        misses.push({ reference: part, error: partError });
      }
    } return { results, missing: misses };
  }
} export async function fetchHadithReferencesWithMisses(
  provider: HadithProvider, references: readonly HadithReference[], translation: TranslationDefinition,
  ctx: FetchContext, maximum: number,
): Promise<HadithFetchOutcome> { assertHadithFetchLimit(references, maximum);
  const jobs: ReferenceJob[] = []; for (const reference of references) {
    if (isBatchableRange(reference)) { jobs.push({ reference, run: () => provider.fetchHadithRange(reference, translation, ctx) }); continue; }
    for (const item of numbers(reference)) {
      jobs.push({ reference: item, run: isMuslimProbe(item)
        ? () => fetchMuslimReference(provider, item, translation, ctx)
        : async () => [await fetchOne(provider, item, translation, ctx)] });
    }
  }
  const outcomes = await mapWithConcurrency(jobs, HADITH_FETCH_CONCURRENCY, async job => {
    try { return { ...await runReferenceJob(job, provider, translation, ctx), error: undefined }; }
    catch (error) {
      return { results: [] as HadithResult[], missing: [] as HadithFetchMiss[],
        error: error instanceof Error ? error : new AppError(String(error), 'unknown', undefined, { cause: error }) };
    }
  }); const results: HadithResult[] = []; const misses: HadithFetchMiss[] = [];
  for (const outcome of outcomes) {
    if (outcome.error !== undefined) throw outcome.error;
    results.push(...outcome.results); misses.push(...outcome.missing);
  }
  if (results.length > maximum) throw new AppError(`Hadith fetch limit is ${maximum} hadiths. Download the relevant dataset from Settings → General → Offline databases to fetch larger ranges.`, 'validation');
  return { results, missing: misses };
} export async function fetchHadithReferences(
  provider: HadithProvider, references: readonly HadithReference[], translation: TranslationDefinition,
  ctx: FetchContext, maximum: number,
): Promise<HadithResult[]> {
  const outcome = await fetchHadithReferencesWithMisses(provider, references, translation, ctx, maximum);
  const first = outcome.missing[0]; if (first) throw first.error;
  return outcome.results;
}
