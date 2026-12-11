import type { CollectionDefinition, HadithReference, QuranReference } from '../domain/models';
import { QURAN_SURAH_AYAH_COUNTS } from '../core/quran';

/**
 * Authoritative 114-surah ayah counts. Kept as a named export because callers
 * (and existing releases) import `AYAH_COUNTS` from this module.
 */
const AYAH_COUNTS = QURAN_SURAH_AYAH_COUNTS;

/**
 * Validate semantic Quran constraints after parsing. Returning a message rather than
 * throwing makes this suitable for live modal validation and keeps bad user input
 * out of the exception path.
 */
export function validateQuranReference(reference: QuranReference, maxRange?: number): string | null {
  if (!Number.isInteger(reference.surah) || reference.surah < 1 || reference.surah > 114) return 'Invalid Surah.';
  const max = AYAH_COUNTS[reference.surah - 1];
  if (!max) return 'Invalid Surah.';
  if (!Number.isInteger(reference.startAyah) || reference.startAyah < 1 || reference.startAyah > max) return 'Invalid Ayah.';
  if (!Number.isInteger(reference.endAyah) || reference.endAyah < 1 || reference.endAyah > max) return 'Invalid Ayah.';
  if (reference.startAyah > reference.endAyah) return 'Invalid range: start must be less than or equal to end.';
  if (maxRange !== undefined && reference.endAyah - reference.startAyah + 1 > maxRange) return `Quran fetch limit is ${maxRange} ayahs.`;
  return null;
}

/**
 * Validate a Hadith reference against the known collection catalog and range limits.
 * The function is deterministic and does not ask a remote provider whether a number
 * currently exists.
 */
function hadithNumberValue(value: HadithReference['hadithNumber']): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value;
  if (typeof value === 'string' && /^\d{1,6}$/u.test(value)) return Number(value);
  return null;
}

function isValidHadithNumber(value: HadithReference['hadithNumber'], allowAlphabetic: boolean, allowExtended=false): boolean {
  if (typeof value === 'number') return Number.isInteger(value) && value > 0 && value <= 999_999;
  // Every accepted shape must also carry a positive numeric part, so forms such
  // as `0a` and `a0` never pass as real references.
  const pattern = allowExtended
    ? /^(?:[a-z]+)?(\d{1,6})[a-z]{0,2}$/iu
    : allowAlphabetic ? /^(\d{1,6})[a-z]?$/iu : /^(\d{1,6})$/u;
  const match = pattern.exec(value);
  return match !== null && Number(match[1]) > 0;
}

export function validateHadithReference(reference: HadithReference, collections: CollectionDefinition[], maxRange?: number): string | null {
  const collection = collections.find((item) => item.id === reference.collectionId);
  if (!collection) return 'Unknown collection.';

  const allowExtended = collection.providerId === 'sunnahcom';
  const allowAlphabetic = collection.id === 'muslim';
  if (!isValidHadithNumber(reference.hadithNumber, allowAlphabetic, allowExtended)) return 'Invalid Hadith reference.';

  const end = reference.endHadithNumber ?? reference.hadithNumber;
  if (!isValidHadithNumber(end, allowAlphabetic, allowExtended)) return 'Invalid Hadith range.';

  const startNumeric = hadithNumberValue(reference.hadithNumber);
  const endNumeric = hadithNumberValue(end);
  if (startNumeric === null || endNumeric === null) {
    if (reference.endHadithNumber !== undefined) return 'Alphabetic Hadith ranges are not supported; enter a single reference such as 202a.';
    return null;
  }

  if (startNumeric > endNumeric) return 'Invalid range: start must be less than or equal to end.';
  if (maxRange !== undefined && endNumeric - startNumeric + 1 > maxRange) return `Hadith fetch limit is ${maxRange} hadiths. Download the relevant dataset from Settings → General → Offline databases to fetch larger ranges.`;
  return null;
}

export { AYAH_COUNTS };
