import { AppError } from './errors';
import { mapWithConcurrency } from './fetch';
import type { HadithReference, HadithResult, TranslationDefinition } from '../domain/models';
import type { FetchContext, HadithProvider } from '../domain/provider';

function missing(error: unknown): boolean {
  return error instanceof AppError && (error.kind === 'parse' || (error.kind === 'http' && error.status === 404));
}

function notFoundMessage(reference: HadithReference): string {
  const label=`${reference.collectionId} ${reference.hadithNumber}`;
  if(reference.collectionId.toLowerCase() === 'muslim') {
    return `Hadith ${label} was not found. The selected Hadith provider may not have this Hadith. Check the reference system: use canonical references such as 204a, or enable Use in-book reference only for a provider's internal number.`;
  }
  return `Hadith ${label} was not found. The selected Hadith provider may not have this Hadith. Check the selected collection, provider, and reference number.`;
}

async function fetchOne(provider: HadithProvider, reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult> {
  try { return await provider.fetchHadith(reference, translation, ctx); }
  catch(error) {
    if(missing(error)) throw new AppError(notFoundMessage(reference),'parse',error instanceof AppError ? error.status : undefined,{cause:error});
    throw error;
  }
}

function numbers(reference: HadithReference): HadithReference[] {
  const end = reference.endHadithNumber ?? reference.hadithNumber;
  if (typeof reference.hadithNumber !== 'number' || typeof end !== 'number') return [{...reference, endHadithNumber: undefined}];
  const start = reference.hadithNumber;
  return Array.from({length:end - start + 1}, (_, offset) =>
    ({kind:'hadith', collectionId:reference.collectionId, hadithNumber:start + offset, ...(reference.referenceSystem ? {referenceSystem:reference.referenceSystem} : {})})
  );
}

function isMuslimProbe(reference: HadithReference): boolean {
  if (reference.collectionId.toLowerCase() !== 'muslim') return false;
  if (reference.referenceSystem === 'provider') return false;
  // Explicit lettered references (204a) and other non-numeric numbers address one
  // record directly; only a bare numeric reference needs suffix probing.
  return !(typeof reference.hadithNumber === 'string' && /[a-z]/iu.test(reference.hadithNumber));
}

/**
 * A range can be delegated to the provider's range endpoint only when it uses
 * plain numeric numbering. Muslim's bare canonical numbers use the lettered
 * suffix probing below, and provider-local numbering is passed through verbatim,
 * so both stay on the per-reference path.
 */
function isBatchableRange(reference: HadithReference): boolean {
  return reference.referenceSystem === undefined
    && typeof reference.hadithNumber === 'number'
    && typeof reference.endHadithNumber === 'number'
    && reference.endHadithNumber > reference.hadithNumber
    && !isMuslimProbe(reference);
}

/**
 * Resolve one Sahih Muslim bare number. Lettered canonical records win; an
 * unsuffixed record is used only when no lettered record exists. Only confirmed
 * misses end suffix probing.
 */
async function fetchMuslimReference(provider: HadithProvider, reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult[]> {
  const base = String(reference.hadithNumber);
  const lettered: HadithResult[] = [];
  const seenContent = new Set<string>();
  for (let code = 97; code <= 122; code++) {
    try {
      const result = await provider.fetchHadith({...reference, hadithNumber:`${base}${String.fromCharCode(code)}`}, translation, ctx);
      // Hadith Unlocked redirects a missing suffix (for example 204c) to the
      // first record for the base number. Its JSON response is therefore 200,
      // not a conventional not-found; repeated text is the confirmed boundary.
      const identity = `${result.arabic ?? ''}\u0000${result.english ?? ''}`;
      if (seenContent.has(identity)) break;
      seenContent.add(identity);
      lettered.push(result);
    }
    catch (error) { if (missing(error)) break; throw error; }
  }
  if (lettered.length) return lettered;
  try { return [await provider.fetchHadith(reference, translation, ctx)]; }
  catch (error) { if (missing(error)) throw new AppError(notFoundMessage(reference), 'parse', error instanceof AppError ? error.status : undefined, {cause:error}); throw error; }
}

export interface HadithFetchMiss {
  reference: HadithReference;
  error: unknown;
}

export interface HadithFetchOutcome {
  results: HadithResult[];
  missing: HadithFetchMiss[];
}

/** Expand one reference into the individual Hadith numbers it addresses. */
export function expandHadithReferenceNumbers(reference:HadithReference):HadithReference['hadithNumber'][]{
  const end=reference.endHadithNumber ?? reference.hadithNumber;
  if(typeof reference.hadithNumber==='number'&&typeof end==='number'
    &&Number.isSafeInteger(reference.hadithNumber)&&Number.isSafeInteger(end)&&end>=reference.hadithNumber){
    const start=reference.hadithNumber;
    return Array.from({length:end-start+1},(_,index)=>start+index);
  }
  return [reference.hadithNumber];
}

/**
 * Expand requested references into the single-number references used by the
 * streaming preview. Navigation keeps the original references so a range still
 * shifts and resizes as one unit even though each number renders on its own line.
 */
export function expandHadithReferences(references:readonly HadithReference[]):HadithReference[]{
  const expanded:HadithReference[]=[];
  for(const reference of references){
    for(const hadithNumber of expandHadithReferenceNumbers(reference)){
      expanded.push({
        kind:'hadith',
        collectionId:reference.collectionId,
        hadithNumber,
        ...(reference.referenceSystem?{referenceSystem:reference.referenceSystem}:{}),
      });
    }
  }
  return expanded;
}

interface ReferenceJob {
  reference: HadithReference;
  run: () => Promise<HadithResult[]>;
}

/** Bounded concurrency keeps comma-separated requests from becoming a burst. */
const HADITH_FETCH_CONCURRENCY = 4;

/** Count expanded reference numbers without allocating an array for large ranges. */
export function countHadithReferences(references: readonly HadithReference[]): number {
  let total = 0;
  for (const reference of references) {
    const end = reference.endHadithNumber ?? reference.hadithNumber;
    total += typeof reference.hadithNumber === 'number' && typeof end === 'number' && end >= reference.hadithNumber
      ? end - reference.hadithNumber + 1
      : typeof reference.hadithNumber === 'number' && typeof end === 'number'
        ? 0
        : 1;
  }
  return total;
}

/**
 * Reject an oversized request before it is expanded into one reference and one
 * rendered callout per number. Callers that build a preview must check this
 * first; otherwise a range such as 1-999999 allocates and renders a million
 * entries before the fetch layer ever sees the limit.
 */
export function assertHadithFetchLimit(references: readonly HadithReference[], maximum: number): void {
  if (countHadithReferences(references) > maximum) throw new AppError(`Hadith fetch limit is ${maximum} hadiths. Download the relevant dataset from Settings → General → Offline databases to fetch larger ranges.`, 'validation');
}

/**
 * Run one job and keep a genuine not-found from discarding the rest of a range.
 * A batch range fails as a unit, so retry its numbers individually only after a
 * miss; this preserves the fast path while still returning every found Hadith.
 */
async function runReferenceJob(
  job: ReferenceJob,
  provider: HadithProvider,
  translation: TranslationDefinition,
  ctx: FetchContext,
): Promise<HadithFetchOutcome> {
  try {
    return {results: await job.run(), missing: []};
  } catch (error) {
    if (!missing(error)) throw error;
    const parts = numbers(job.reference);
    if (parts.length <= 1) return {results: [], missing: [{reference:job.reference, error}]};
    const results: HadithResult[] = [];
    const misses: HadithFetchMiss[] = [];
    for (const part of parts) {
      try {
        results.push(...(isMuslimProbe(part)
          ? await fetchMuslimReference(provider, part, translation, ctx)
          : [await fetchOne(provider, part, translation, ctx)]));
      } catch (partError) {
        if (!missing(partError)) throw partError;
        misses.push({reference:part, error:partError});
      }
    }
    return {results, missing:misses};
  }
}

/**
 * Resolve references in UI order, keeping found Hadith even when some references
 * are absent. Missing references are reported separately so the preview can show
 * one error callout per miss without closing.
 */
export async function fetchHadithReferencesWithMisses(
  provider: HadithProvider, references: readonly HadithReference[], translation: TranslationDefinition,
  ctx: FetchContext, maximum: number,
): Promise<HadithFetchOutcome> {
  assertHadithFetchLimit(references, maximum);

  const jobs: ReferenceJob[] = [];
  for (const reference of references) {
    if (isBatchableRange(reference)) {
      jobs.push({reference, run:() => provider.fetchHadithRange(reference, translation, ctx)});
      continue;
    }
    for (const item of numbers(reference)) {
      jobs.push({reference:item, run:isMuslimProbe(item)
        ? () => fetchMuslimReference(provider, item, translation, ctx)
        : async () => [await fetchOne(provider, item, translation, ctx)]});
    }
  }

  // Run independent lookups concurrently while preserving input order in the output.
  // Non-miss failures are collected too, so the earliest reference still wins.
  const outcomes = await mapWithConcurrency(jobs, HADITH_FETCH_CONCURRENCY, async job => {
    try {
      return {...await runReferenceJob(job, provider, translation, ctx), error: undefined};
    } catch (error) {
      return {
        results: [] as HadithResult[],
        missing: [] as HadithFetchMiss[],
        error: error instanceof Error ? error : new AppError(String(error), 'unknown', undefined, {cause:error}),
      };
    }
  });
  const results: HadithResult[] = [];
  const misses: HadithFetchMiss[] = [];
  for (const outcome of outcomes) {
    if (outcome.error !== undefined) throw outcome.error;
    results.push(...outcome.results);
    misses.push(...outcome.missing);
  }
  if (results.length > maximum) throw new AppError(`Hadith fetch limit is ${maximum} hadiths. Download the relevant dataset from Settings → General → Offline databases to fetch larger ranges.`, 'validation');
  return {results, missing:misses};
}

/**
 * Strict variant used where a missing reference must fail the whole operation.
 * The first miss in input order is thrown with the same message as before.
 */
export async function fetchHadithReferences(
  provider: HadithProvider, references: readonly HadithReference[], translation: TranslationDefinition,
  ctx: FetchContext, maximum: number,
): Promise<HadithResult[]> {
  const outcome = await fetchHadithReferencesWithMisses(provider, references, translation, ctx, maximum);
  const first = outcome.missing[0];
  if (first) throw first.error;
  return outcome.results;
}
