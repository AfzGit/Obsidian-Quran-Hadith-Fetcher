import type { CollectionDefinition, HadithReference, QuranReference } from '../domain/models';
import { QURAN_SURAH_AYAH_COUNTS } from '../core/quran';

/** Authoritative 114-surah ayah counts; callers import `AYAH_COUNTS` from here. */
const AYAH_COUNTS = QURAN_SURAH_AYAH_COUNTS;

/** Validate semantic Quran constraints after parsing; returns a user-facing error or null. */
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

function hadithNumberValue(value: HadithReference['hadithNumber']): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value;
  return typeof value === 'string' && /^\d{1,6}$/u.test(value) ? Number(value) : null;
}

function isValidHadithNumber(value: HadithReference['hadithNumber'], allowAlphabetic: boolean, allowExtended = false): boolean {
  if (typeof value === 'number') return Number.isInteger(value) && value > 0 && value <= 999_999;
  // Every accepted shape must also carry a positive numeric part, so `0a` and `a0` fail.
  const pattern = allowExtended ? /^(?:[a-z]+)?(\d{1,6})[a-z]{0,2}$/iu : allowAlphabetic ? /^(\d{1,6})[a-z]?$/iu : /^(\d{1,6})$/u;
  const match = pattern.exec(value);
  return match !== null && Number(match[1]) > 0;
}

/** Validate a Hadith reference against the known collection catalog and range limits. */
export function validateHadithReference(reference: HadithReference, collections: CollectionDefinition[], maxRange?: number): string | null {
  const collection = collections.find((item) => item.id === reference.collectionId);
  if (!collection) return 'Unknown collection.';
  const allowExtended = collection.providerId === 'sunnahcom';
  const allowAlphabetic = collection.id === 'muslim' || collection.providerId === 'hadith-unlocked';
  if (!isValidHadithNumber(reference.hadithNumber, allowAlphabetic, allowExtended)) return 'Invalid Hadith reference.';
  const end = reference.endHadithNumber ?? reference.hadithNumber;
  if (!isValidHadithNumber(end, allowAlphabetic, allowExtended)) return 'Invalid Hadith range.';
  const startNumeric = hadithNumberValue(reference.hadithNumber), endNumeric = hadithNumberValue(end);
  if (startNumeric === null || endNumeric === null) {
    return reference.endHadithNumber !== undefined ? 'Alphabetic Hadith ranges are not supported; enter a single reference such as 202a.' : null;
  }
  if (startNumeric > endNumeric) return 'Invalid range: start must be less than or equal to end.';
  if (maxRange !== undefined && endNumeric - startNumeric + 1 > maxRange) return `Hadith fetch limit is ${maxRange} hadiths. Download the relevant dataset from Settings → General → Offline databases to fetch larger ranges.`;
  return null;
}

export { AYAH_COUNTS };
