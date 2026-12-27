import type { HadithReference, QuranReference } from '../domain/models';
import { QURAN_SURAH_AYAH_COUNTS } from './quran';

export function isQuranRangeReference(reference: QuranReference): boolean {
  return reference.startAyah !== reference.endAyah;
}
export function isHadithRangeReference(reference: HadithReference): boolean {
  return reference.endHadithNumber !== undefined && reference.endHadithNumber !== reference.hadithNumber;
}
export function decrementQuranStart(reference: QuranReference): QuranReference {
  return reference.startAyah > 1 ? { ...reference, startAyah: reference.startAyah - 1 } : reference;
}
export function incrementQuranStart(reference: QuranReference): QuranReference {
  return reference.startAyah < reference.endAyah ? { ...reference, startAyah: reference.startAyah + 1 } : reference;
}
export function decrementQuranEnd(reference: QuranReference): QuranReference {
  return reference.endAyah > reference.startAyah ? { ...reference, endAyah: reference.endAyah - 1 } : reference;
}
export function incrementQuranEnd(reference: QuranReference): QuranReference {
  const max = QURAN_SURAH_AYAH_COUNTS[reference.surah - 1] ?? reference.endAyah;
  return reference.endAyah < max ? { ...reference, endAyah: reference.endAyah + 1 } : reference;
}
export function shiftHadithValue(value: HadithReference['hadithNumber'], direction: -1 | 1, distance: number): HadithReference['hadithNumber'] {
  if (typeof value === 'number') return Math.max(1, value + direction * distance);
  const match = /^(\d+)([a-z]*)$/iu.exec(value);
  return match ? `${Math.max(1, Number(match[1]) + direction * distance)}${match[2]}` : value;
}
interface ParsedHadithNumber { number: number; suffix: string; }
function parseHadithNumber(value: HadithReference['hadithNumber']): ParsedHadithNumber | null {
  if (typeof value === 'number') return Number.isFinite(value) ? { number: value, suffix: '' } : null;
  const match = /^(\d+)([a-z]*)$/iu.exec(value);
  return match ? { number: Number(match[1]), suffix: match[2]!.toLowerCase() } : null;
}
function compareHadithNumbers(left: HadithReference['hadithNumber'], right: HadithReference['hadithNumber']): number | null {
  const a = parseHadithNumber(left), b = parseHadithNumber(right);
  if (!a || !b) return null;
  if (a.number !== b.number) return a.number < b.number ? -1 : 1;
  if (a.suffix === b.suffix) return 0;
  if (a.suffix.length !== b.suffix.length) return a.suffix.length < b.suffix.length ? -1 : 1;
  return a.suffix < b.suffix ? -1 : 1;
}
/** Step a range boundary, keeping lettered suffixes within their base number. */
function shiftHadithBoundary(value: HadithReference['hadithNumber'], direction: -1 | 1): HadithReference['hadithNumber'] {
  if (typeof value === 'number') return Math.max(1, value + direction);
  const match = /^(\d+)([a-z]*)$/iu.exec(value);
  if (!match) return value;
  const digits = match[1]!, suffix = match[2]!.toLowerCase();
  if (!suffix) return `${Math.max(1, Number(digits) + direction)}`;
  const letters = suffix.split('');
  for (let index = letters.length - 1; index >= 0; index--) {
    const next = letters[index]!.charCodeAt(0) + direction;
    if (next >= 97 && next <= 122) {
      letters[index] = String.fromCharCode(next);
      return `${digits}${letters.join('')}`;
    }
    if (direction > 0) letters[index] = 'a';
    else letters[index] = 'z';
  }
  return value;
}
export function decrementHadithStartReference(reference: HadithReference): HadithReference {
  if (reference.endHadithNumber === undefined) return reference;
  const next = shiftHadithBoundary(reference.hadithNumber, -1);
  if (next === reference.hadithNumber) return reference;
  const order = compareHadithNumbers(next, reference.endHadithNumber);
  if (order !== null && order > 0) return reference;
  return { ...reference, hadithNumber: next };
}
export function incrementHadithStartReference(reference: HadithReference): HadithReference {
  if (reference.endHadithNumber === undefined) return reference;
  const next = shiftHadithBoundary(reference.hadithNumber, 1);
  if (next === reference.hadithNumber) return reference;
  const order = compareHadithNumbers(next, reference.endHadithNumber);
  if (order !== null && order > 0) return reference;
  if (next === reference.endHadithNumber || order === 0) {
    const { endHadithNumber: _end, ...single } = reference;
    return { ...single, hadithNumber: next };
  }
  return { ...reference, hadithNumber: next };
}
export function decrementHadithEndReference(reference: HadithReference): HadithReference {
  if (reference.endHadithNumber === undefined) return reference;
  const next = shiftHadithBoundary(reference.endHadithNumber, -1);
  if (next === reference.endHadithNumber) return reference;
  const order = compareHadithNumbers(next, reference.hadithNumber);
  if (order !== null && order < 0) return reference;
  if (next === reference.hadithNumber || order === 0) {
    const { endHadithNumber: _end, ...single } = reference;
    return single;
  }
  return { ...reference, endHadithNumber: next };
}
export function incrementHadithEndReference(reference: HadithReference): HadithReference {
  if (reference.endHadithNumber === undefined) return reference;
  const next = shiftHadithBoundary(reference.endHadithNumber, 1);
  if (next === reference.endHadithNumber) return reference;
  const order = compareHadithNumbers(next, reference.hadithNumber);
  if (order !== null && order < 0) return reference;
  return { ...reference, endHadithNumber: next };
}
