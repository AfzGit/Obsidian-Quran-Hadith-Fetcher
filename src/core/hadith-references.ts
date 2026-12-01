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

type ReferenceJob = () => Promise<HadithResult[]>;

/** Bounded concurrency keeps comma-separated requests from becoming a burst. */
const HADITH_FETCH_CONCURRENCY = 4;

/** Count expanded reference numbers without allocating an array for large ranges. */
function expandedCount(references: readonly HadithReference[]): number {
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
 * Resolve references in UI order.
 *
 * Simple numeric ranges are delegated to `HadithProvider.fetchHadithRange` so a
 * whole collection is parsed/downloaded once instead of once per Hadith. Only
 * references that genuinely need individual handling (Sahih Muslim suffix
 * probing, provider-local numbering) run one by one; those independent lookups
 * are still executed with bounded concurrency while results stay in input order.
 */
export async function fetchHadithReferences(
  provider: HadithProvider, references: readonly HadithReference[], translation: TranslationDefinition,
  ctx: FetchContext, maximum: number,
): Promise<HadithResult[]> {
  if (expandedCount(references) > maximum) throw new AppError(`Hadith fetch limit is ${maximum} hadiths.`, 'validation');

  const jobs: ReferenceJob[] = [];
  for (const reference of references) {
    if (isBatchableRange(reference)) {
      jobs.push(() => provider.fetchHadithRange(reference, translation, ctx));
      continue;
    }
    for (const item of numbers(reference)) {
      jobs.push(isMuslimProbe(item)
        ? () => fetchMuslimReference(provider, item, translation, ctx)
        : async () => [await fetchOne(provider, item, translation, ctx)]);
    }
  }

  // Run independent lookups concurrently, but report failures in input order so
  // the user sees the same "first bad reference" message as the serial version.
  const outcomes = await mapWithConcurrency(jobs, HADITH_FETCH_CONCURRENCY, async job => {
    try { return {results: await job()}; }
    catch (error) { return {error}; }
  });
  const results: HadithResult[] = [];
  for (const outcome of outcomes) {
    if ('error' in outcome) throw outcome.error;
    results.push(...outcome.results);
  }
  if (results.length > maximum) throw new AppError(`Hadith fetch limit is ${maximum} hadiths.`, 'validation');
  return results;
}
