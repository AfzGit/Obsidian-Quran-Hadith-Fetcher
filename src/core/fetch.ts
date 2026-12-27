import { QURAN_SURAH_AYAH_COUNTS } from './quran';
import { AppError } from './errors';
export interface NumberRange { start:number; end:number; }
export function assertRangeSize(start:number, end:number, max:number, label='range'):void {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) throw new AppError(`The ${label} is not valid.`, 'validation');
  if (end < start) throw new AppError(`The ${label} end must not be before its start.`, 'validation');
  if (end - start + 1 > max) throw new AppError(`The ${label} is limited to ${max} items.`, 'validation');
} export function contiguousRanges(numbers:readonly number[]):NumberRange[] {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  if (!sorted.length) return []; const ranges: NumberRange[] = [];
  let start = sorted[0]!; let end = start;
  for (let index = 1; index < sorted.length; index++) {
    const number = sorted[index]!;
    if (number === end + 1) { end = number; continue; }
    ranges.push({ start, end }); start = end = number;
  } ranges.push({ start, end }); return ranges;
}
const DEFAULT_MAP_CONCURRENCY = 1;
const MAX_MAP_CONCURRENCY = 64;
export async function mapWithConcurrency<T,R>(items:readonly T[], concurrency:number, worker:(item:T,index:number)=>Promise<R>):Promise<R[]> {
  if (!items.length) return [];
  const requested = Number.isFinite(concurrency) ? Math.floor(concurrency) : DEFAULT_MAP_CONCURRENCY;
  const width = Math.min(Math.max(1, requested), MAX_MAP_CONCURRENCY);
  const results = new Array<R>(items.length); let nextIndex = 0;
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (nextIndex < items.length) { const index = nextIndex++;
      results[index] = await worker(items[index]!, index);
    }
  })); return results;
} export { QURAN_SURAH_AYAH_COUNTS };
export function shouldFetchWholeQuranSurah(
  reference: {surah:number; startAyah:number; endAyah:number}, missingCount: number, requestsPerAyah: number,
  wholeSurahRequests: number, minimumMissingCount: number, minimumMissingCoverage = 0.20,
): boolean { if (missingCount < minimumMissingCount) return false;
  const totalAyahs = QURAN_SURAH_AYAH_COUNTS[reference.surah - 1];
  if (!totalAyahs || totalAyahs <= 0) return false;
  if (missingCount / totalAyahs < Math.max(0, Math.min(1, minimumMissingCoverage))) return false;
  return missingCount * Math.max(1, requestsPerAyah) > Math.max(1, wholeSurahRequests);
}
