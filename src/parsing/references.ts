import type { HadithReference, QuranReference } from '../domain/models';
import { isAsciiText, normalizeArabicDigits } from '../core/arabic';
import { resolveArabicHadithAlias } from '../core/catalog';

/** Parse a comma-delimited Hadith expression without discarding order or repeats. */
export function parseHadithReferences(input: string): HadithReference[] | null {
  const value = normalizeInput(input), colon = value.indexOf(':');
  if (colon <= 0) return null;
  const collection = value.slice(0, colon).trim(), values = value.slice(colon + 1).split(',');
  if (!collection || !values.length || values.some(part => !part.trim())) return null;
  const references: HadithReference[] = [];
  for (const part of values) {
    const parsed = parseHadithReference(`${collection}:${part.trim()}`);
    if (!parsed) return null;
    references.push(parsed);
  }
  return references;
}

const HADITH_ALIASES: Record<string, string> = {
  bukhari: 'bukhari', 'sahih al-bukhari': 'bukhari', 'sahih bukhari': 'bukhari', muslim: 'muslim', 'sahih muslim': 'muslim',
  abudawud: 'abudawud', 'abu dawud': 'abudawud', 'sunan abu dawud': 'abudawud',
  tirmidhi: 'tirmidhi', 'jami at-tirmidhi': 'tirmidhi', 'jami al-tirmidhi': 'tirmidhi',
  nasai: 'nasai', 'sunan an-nasai': 'nasai', 'sunan al-nasai': 'nasai',
  ibnmajah: 'ibnmajah', 'ibn majah': 'ibnmajah', 'sunan ibn majah': 'ibnmajah',
  ahmad: 'ahmad', darimi: 'darimi', malik: 'malik', 'muwatta malik': 'malik', dehlawi: 'dehlawi', nawawi: 'nawawi', qudsi: 'qudsi',
  nawawi40: 'nawawi40', qudsi40: 'qudsi40', shahwaliullah40: 'shahwaliullah40', riyadussalihin: 'riyadussalihin',
  mishkat_almasabih: 'mishkat_almasabih', aladab_almufrad: 'aladab_almufrad', shamail_muhammadiyah: 'shamail_muhammadiyah', bulugh_almaram: 'bulugh_almaram',
  b: 'bukhari', m: 'muslim', d: 'abudawud', n: 'nasai', t: 'tirmidhi', j: 'ibnmajah', a: 'ahmad', mm: 'malik',
  majah: 'ibnmajah', mjh: 'ibnmajah',
};

function normalizeInput(input: string): string { const normalized = isAsciiText(input) ? input : input.normalize('NFKC'); return normalizeArabicDigits(normalized).trim().replace(/\s+/g, ' '); }

/** Parse the user-facing Quran reference grammar into the provider-neutral model. */
export function parseQuranReference(input: string): QuranReference | null {
  const value = normalizeInput(input);
  // Hyphen, en dash and em dash are all accepted as the range separator.
  const match = /^(\d{1,3})\s*:\s*(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?$/.exec(value);
  if (!match) return null;
  const surah = Number(match[1]), startAyah = Number(match[2]), endAyah = match[3] ? Number(match[3]) : startAyah;
  return { kind: 'quran', surah, startAyah, endAyah };
}

/** Parse compact Hadith reference syntax, including supported collection aliases. */
export function parseHadithReference(input: string): HadithReference | null {
  const value = normalizeInput(input);
  const match = /^(.+?)\s*:\s*((?:[a-z]+)?\d{1,6}[a-z]{0,2})(?:\s*[-–—]\s*((?:[a-z]+)?\d{1,6}[a-z]{0,2}))?$/iu.exec(value);
  const alias = match?.[1]?.toLocaleLowerCase('en-US');
  if (!match || !alias) return null;
  let collectionId = Object.prototype.hasOwnProperty.call(HADITH_ALIASES, alias) ? HADITH_ALIASES[alias]! : alias;
  if (/[\u0600-\u06FF]/u.test(alias)) {
    const resolved = resolveArabicHadithAlias(alias);
    if (!resolved) return null;
    collectionId = resolved;
  }
  const parseHadithNumber = (raw: string): number | string => /^\d{1,6}$/u.test(raw) ? Number(raw) : raw.toLowerCase();
  const hadithNumber = parseHadithNumber(match[2]!), endHadithNumber = match[3] ? parseHadithNumber(match[3]) : hadithNumber;
  return { kind: 'hadith', collectionId, hadithNumber, ...(endHadithNumber !== hadithNumber ? { endHadithNumber } : {}) };
}

export { HADITH_ALIASES };
