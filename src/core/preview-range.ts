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
export function decrementHadithStartReference(reference: HadithReference): HadithReference {
  if (reference.endHadithNumber === undefined) return reference;
  const next = shiftHadithValue(reference.hadithNumber, -1, 1);
  return next === reference.hadithNumber ? reference : { ...reference, hadithNumber: next };
}
export function incrementHadithStartReference(reference: HadithReference): HadithReference {
  if (reference.endHadithNumber === undefined) return reference;
  const next = shiftHadithValue(reference.hadithNumber, 1, 1);
  if (next === reference.hadithNumber) return reference;
  if (next === reference.endHadithNumber) {
    const { endHadithNumber: _end, ...single } = reference;
    return { ...single, hadithNumber: next };
  }
  return { ...reference, hadithNumber: next };
}
export function decrementHadithEndReference(reference: HadithReference): HadithReference {
  if (reference.endHadithNumber === undefined) return reference;
  const next = shiftHadithValue(reference.endHadithNumber, -1, 1);
  if (next === reference.endHadithNumber) return reference;
  if (next === reference.hadithNumber) {
    const { endHadithNumber: _end, ...single } = reference;
    return single;
  }
  return { ...reference, endHadithNumber: next };
}
export function incrementHadithEndReference(reference: HadithReference): HadithReference {
  if (reference.endHadithNumber === undefined) return reference;
  const next = shiftHadithValue(reference.endHadithNumber, 1, 1);
  return next === reference.endHadithNumber ? reference : { ...reference, endHadithNumber: next };
}
