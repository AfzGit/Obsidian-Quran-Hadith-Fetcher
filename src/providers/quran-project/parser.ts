import type { QuranReference, TranslationDefinition } from '../../domain/models';
import { SURAH_NAMES } from '../../core/quran';
import { asRecord, str } from '../shared';
export interface QuranProjectChapter { surahName?: unknown; surahNameArabic?: unknown; surahNo?: unknown; totalAyah?: unknown;
  english?: unknown; arabic1?: unknown; arabic2?: unknown; bengali?: unknown; urdu?: unknown; }
const strings = (value: unknown): (string | undefined)[] => Array.isArray(value) ? value.map(item => str(item)) : [];
function byAyah(values: (string | undefined)[]): Map<number, string> { const map = new Map<number, string>();
  values.forEach((value, index) => { if (value !== undefined) map.set(index + 1, value); });
  return map; }
const surahNameFor = (value: unknown, reference: QuranReference): string => str(value) ?? SURAH_NAMES[reference.surah - 1] ?? `Surah ${reference.surah}`;
const positiveInteger = (value: unknown): number | undefined => typeof value === 'number' && Number.isInteger(value) && value > 0 ? value
  : typeof value === 'string' && /^\d+$/u.test(value.trim()) && Number(value) > 0 ? Number(value) : undefined;
export interface ParsedQuranProjectChapter { surahName: string; arabic: Map<number, string>; translations: Map<string, Map<number, string>>; }
const chapterCache = new WeakMap<object, Map<number, ParsedQuranProjectChapter>>();
function parseChapterUncached(raw: unknown, reference: QuranReference): ParsedQuranProjectChapter {
  const root = asRecord(raw) as QuranProjectChapter | undefined ?? {};
  const declaredSurah = positiveInteger(root.surahNo);
  const matches = declaredSurah === undefined || declaredSurah === reference.surah;
  return { surahName: surahNameFor(root.surahName, reference),
    arabic: matches ? byAyah(strings(root.arabic1)) : new Map<number, string>(),
    translations: new Map<string, Map<number, string>>(matches
      ? [['en', byAyah(strings(root.english))], ['bn', byAyah(strings(root.bengali))], ['ur', byAyah(strings(root.urdu))]]
      : [['en', new Map<number, string>()], ['bn', new Map<number, string>()], ['ur', new Map<number, string>()]]), }; }
export function parseQuranProjectChapter(raw: unknown, reference: QuranReference): ParsedQuranProjectChapter {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return parseChapterUncached(raw, reference);
  let bySurah = chapterCache.get(raw);
  if (!bySurah) { bySurah = new Map<number, ParsedQuranProjectChapter>(); chapterCache.set(raw, bySurah); }
  let parsed = bySurah.get(reference.surah);
  if (!parsed) { parsed = parseChapterUncached(raw, reference); bySurah.set(reference.surah, parsed); }
  return parsed;
}
export function parseQuranProjectVerse(raw: unknown, reference: QuranReference, translation: TranslationDefinition): { surahName: string; arabic?: string; translation?: string } {
  const root = asRecord(raw) ?? {};
  const declaredSurah = positiveInteger(root.surahNo), declaredAyah = positiveInteger(root.ayahNo);
  if ((declaredSurah !== undefined && declaredSurah !== reference.surah)
    || (declaredAyah !== undefined && declaredAyah !== reference.startAyah)) return { surahName: surahNameFor(root.surahName, reference) };
  const languageKey = translation.language === 'bn' ? 'bengali' : translation.language === 'ur' ? 'urdu' : 'english';
  return { surahName: surahNameFor(root.surahName, reference), arabic: str(root.arabic1), translation: str(root[languageKey]) };
}
