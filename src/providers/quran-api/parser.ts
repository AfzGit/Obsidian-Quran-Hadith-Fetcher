import type { QuranReference } from '../../domain/models';
import { SURAH_NAMES } from '../../core/quran';
import { asRecord } from '../shared';
interface VerseLike { sura?: unknown; surah?: unknown; chapter?: unknown; chapterNumber?: unknown; aya?: unknown; ayah?: unknown; verse?: unknown; number?: unknown; numberInSurah?: unknown; text?: unknown; }
const numberOf = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) ? value
  : typeof value === 'string' && /^\d+$/u.test(value.trim()) ? Number(value) : undefined;
const verseNumber = (item: VerseLike): number | undefined => numberOf(item.aya) ?? numberOf(item.ayah) ?? numberOf(item.verse) ?? numberOf(item.numberInSurah) ?? numberOf(item.number);
const surahNumber = (item: VerseLike): number | undefined => numberOf(item.sura) ?? numberOf(item.surah) ?? numberOf(item.chapterNumber) ?? numberOf(item.chapter);
function collect(value: unknown, out: VerseLike[]): void {
  if (Array.isArray(value)) { for (const item of value) collect(item, out); return; }
  const r = asRecord(value);
  if (!r) return;
  if (typeof r.text === 'string' && r.text) out.push(r);
  for (const key of ['data', 'quran', 'chapter', 'ayahs', 'verses', 'items', 'result']) if (key in r) collect(r[key], out);
  for (const [key, child] of Object.entries(r)) { if (/^\d+:\d+$/u.test(key) && typeof child === 'string') {
      const [sura, aya] = key.split(':').map(Number);
      out.push({ sura, aya, text: child }); } } }
export function parseQuranApiEdition(raw: unknown, reference: QuranReference): { surahName: string; verses: Map<number, string> } {
  const items: VerseLike[] = [];
  collect(raw, items);
  const verses = new Map<number, string>();
  for (const item of items) { const surah = surahNumber(item), number = verseNumber(item);
    const text = typeof item.text === 'string' ? item.text.trim() : '';
    if (!text || number === undefined || (surah !== undefined && surah !== reference.surah)) continue;
    verses.set(number, text); }
  return { surahName: SURAH_NAMES[reference.surah - 1] ?? `Surah ${reference.surah}`, verses }; }
