import type { HadithReference, QuranReference } from '../domain/models';

/**
 * Distance used by the regular Previous/Next buttons. Moving a range such as
 * 2:2-3 advances by one so the next window is 2:3-4, while 1000-1010 advances
 * by ten to 1010-1020. Right-click keeps using a one-step shift.
 */
export function quranNavigationStep(reference:QuranReference):number {
  return Math.max(1,reference.endAyah-reference.startAyah);
}

export function quranReferenceLabel(reference:QuranReference):string {
  return reference.startAyah===reference.endAyah
    ? `${reference.surah}:${reference.startAyah}`
    : `${reference.surah}:${reference.startAyah}-${reference.endAyah}`;
}

export function hadithNavigationStep(references:readonly HadithReference[]):number {
  if(references.length!==1) return Math.max(1,references.length);
  const reference=references[0]!;
  if(typeof reference.hadithNumber==='number'&&typeof reference.endHadithNumber==='number'&&reference.endHadithNumber>reference.hadithNumber){
    return reference.endHadithNumber-reference.hadithNumber;
  }
  return 1;
}

export function hadithReferenceLabel(references:readonly HadithReference[]):string {
  return references.map(reference=>
    reference.endHadithNumber!==undefined&&reference.endHadithNumber!==reference.hadithNumber
      ? `${reference.hadithNumber}-${reference.endHadithNumber}`
      : String(reference.hadithNumber)
  ).join(',');
}
