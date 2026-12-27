import { asRecord, str } from '../shared';
export interface QuranpediaMushafData { surahs: Map<number, Map<number, string>>; }

const toPositiveInteger = (value: unknown): number | undefined => typeof value === 'number' && Number.isInteger(value) && value > 0 ? value
  : typeof value === 'string' && /^\d+$/u.test(value.trim()) && Number(value) > 0 ? Number(value) : undefined;

const mushafCache = new WeakMap<object, QuranpediaMushafData | null>();
export function parseQuranpediaMushaf(raw: unknown): QuranpediaMushafData | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  if (mushafCache.has(raw)) return mushafCache.get(raw) ?? null;
  const surahsRaw = asRecord(asRecord(raw)?.data)?.surahs;
  if (!Array.isArray(surahsRaw)) { mushafCache.set(raw, null); return null; }
  const surahs = new Map<number, Map<number, string>>();
  for (const surahRaw of surahsRaw) { const surah = asRecord(surahRaw), surahId = toPositiveInteger(surah?.id);
    if (surahId === undefined || surahId > 114 || !Array.isArray(surah?.ayahs)) continue;
    const ayahs = new Map<number, string>();
    for (const ayahRaw of surah.ayahs) { const ayah = asRecord(ayahRaw), number = toPositiveInteger(ayah?.number), text = str(ayah?.text);
      if (number !== undefined && text) ayahs.set(number, text); }
    if (ayahs.size) surahs.set(surahId, ayahs); }
  const parsed = surahs.size ? { surahs } : null;
  mushafCache.set(raw, parsed);
  return parsed;
}

const translationCache = new WeakMap<object, Map<string, string>>();
export function parseQuranpediaTranslation(raw: unknown): Map<string, string> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return new Map();
  const cached = translationCache.get(raw);
  if (cached) return cached;
  const ayahs = new Map<string, string>(), rows = asRecord(raw)?.ayahs;
  if (Array.isArray(rows)) {
    for (const rowRaw of rows) {
      const row = asRecord(rowRaw), number = toPositiveInteger(row?.ayah_number), surah = toPositiveInteger(row?.surah_number), text = row?.translated_text;
      if (surah !== undefined && number !== undefined && typeof text === 'string' && text.trim()) ayahs.set(`${surah}:${number}`, text);
    }
  }
  translationCache.set(raw, ayahs);
  return ayahs;
}
