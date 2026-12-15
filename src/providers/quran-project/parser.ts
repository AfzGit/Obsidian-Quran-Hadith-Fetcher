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
export function parseQuranProjectChapter(raw: unknown, reference: QuranReference): { surahName: string; arabic: Map<number, string>; translations: Map<string, Map<number, string>> } {
  const root = asRecord(raw) as QuranProjectChapter | undefined ?? {};
  return { surahName: surahNameFor(root.surahName, reference),
    arabic: byAyah(strings(root.arabic1)),
    translations: new Map<string, Map<number, string>>([['en', byAyah(strings(root.english))], ['bn', byAyah(strings(root.bengali))], ['ur', byAyah(strings(root.urdu))]]), }; }
export function parseQuranProjectVerse(raw: unknown, reference: QuranReference, translation: TranslationDefinition): { surahName: string; arabic?: string; translation?: string } {
  const root = asRecord(raw) ?? {};
  const languageKey = translation.language === 'bn' ? 'bengali' : translation.language === 'ur' ? 'urdu' : 'english';
  return { surahName: surahNameFor(root.surahName, reference), arabic: str(root.arabic1), translation: str(root[languageKey]) }; }
