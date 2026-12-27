import type { QuranReference } from '../../domain/models';
import { SURAH_NAMES } from '../../core/quran';
import { asRecord } from '../shared';
interface VerseLike { sura?: unknown; surah?: unknown; chapter?: unknown; chapterNumber?: unknown; aya?: unknown; ayah?: unknown; verse?: unknown; number?: unknown; numberInSurah?: unknown; text?: unknown; }
const numberOf = (value: unknown): number | undefined => typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value
  : typeof value === 'string' && /^\d+$/u.test(value.trim()) ? Number(value) : undefined;
const explicitSurahNumber = (item: VerseLike): number | undefined =>
  numberOf(item.sura) ?? numberOf(item.surah) ?? numberOf(item.chapterNumber)
  ?? (typeof item.chapter === 'number' || (typeof item.chapter === 'string' && /^\d+$/u.test(item.chapter.trim())) ? numberOf(item.chapter) : undefined);
const surahNumber = (item: VerseLike): number | undefined => explicitSurahNumber(item);
const verseNumber = (item: VerseLike): number | undefined => numberOf(item.aya) ?? numberOf(item.ayah) ?? numberOf(item.verse) ?? numberOf(item.numberInSurah) ?? numberOf(item.number);
function collect(value: unknown, out: VerseLike[], inheritedSurah?: number): void {
  if (Array.isArray(value)) { for (const item of value) collect(item, out, inheritedSurah); return; }
  const r = asRecord(value);
  if (!r) return;
  const record = r as VerseLike;
  const surah = explicitSurahNumber(record) ?? inheritedSurah;
  if (typeof r.text === 'string' && r.text) {
    out.push(surah !== undefined && explicitSurahNumber(record) === undefined ? { ...record, sura: surah } : record);
  }
  for (const key of ['data', 'quran', 'chapter', 'ayahs', 'verses', 'items', 'result']) if (key in r) collect(r[key], out, surah);
  for (const [key, child] of Object.entries(r)) { if (/^\d+:\d+$/u.test(key) && typeof child === 'string') {
      const [sura, aya] = key.split(':').map(Number);
      out.push({ sura, aya, text: child }); } }
}
export interface ParsedQuranApiEdition { surahName: string; verses: Map<number, string>; }
const editionCache = new WeakMap<object, Map<number, ParsedQuranApiEdition>>();
function parseUncached(raw: unknown, reference: QuranReference): ParsedQuranApiEdition {
  const root = asRecord(raw);
  if (root) {
    const rootSurah = explicitSurahNumber(root);
    if (rootSurah !== undefined && rootSurah !== reference.surah) {
      return { surahName: SURAH_NAMES[reference.surah - 1] ?? `Surah ${reference.surah}`, verses: new Map() };
    }
  }
  const items: VerseLike[] = [];
  collect(raw, items, root ? explicitSurahNumber(root) : undefined);
  const verses = new Map<number, string>();
  for (const item of items) { const surah = surahNumber(item), number = verseNumber(item);
    const text = typeof item.text === 'string' ? item.text.trim() : '';
    if (!text || number === undefined || number < 1 || (surah !== undefined && surah !== reference.surah)) continue;
    verses.set(number, text); }
  return { surahName: SURAH_NAMES[reference.surah - 1] ?? `Surah ${reference.surah}`, verses };
}
export function parseQuranApiEdition(raw: unknown, reference: QuranReference): ParsedQuranApiEdition {
  if (!rootObject(raw)) return parseUncached(raw, reference);
  const object = raw;
  let bySurah = editionCache.get(object);
  if (!bySurah) { bySurah = new Map<number, ParsedQuranApiEdition>(); editionCache.set(object, bySurah); }
  let parsed = bySurah.get(reference.surah);
  if (!parsed) { parsed = parseUncached(object, reference); bySurah.set(reference.surah, parsed); }
  return { surahName: parsed.surahName, verses: new Map(parsed.verses) };
}
function rootObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
