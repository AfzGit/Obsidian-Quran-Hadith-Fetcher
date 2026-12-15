import { asRecord, str } from '../shared';
export interface QuranpediaMushafData { surahs: Map<number, Map<number, string>>; }
export function parseQuranpediaMushaf(raw: unknown): QuranpediaMushafData | null { const surahsRaw = asRecord(asRecord(raw)?.data)?.surahs;
  if (!Array.isArray(surahsRaw)) return null;
  const surahs = new Map<number, Map<number, string>>();
  for (const surahRaw of surahsRaw) { const surah = asRecord(surahRaw), surahId = Number(surah?.id);
    if (!Number.isInteger(surahId) || !Array.isArray(surah?.ayahs)) continue;
    const ayahs = new Map<number, string>();
    for (const ayahRaw of surah.ayahs) { const ayah = asRecord(ayahRaw), number = Number(ayah?.number), text = str(ayah?.text);
      if (Number.isInteger(number) && text) ayahs.set(number, text); }
    if (ayahs.size) surahs.set(surahId, ayahs); }
  return surahs.size ? { surahs } : null; }
export function parseQuranpediaTranslation(raw: unknown): Map<string, string> {
  const ayahs = new Map<string, string>(), rows = asRecord(raw)?.ayahs;
  if (!Array.isArray(rows)) return ayahs;
  for (const rowRaw of rows) {
    const row = asRecord(rowRaw), number = Number(row?.ayah_number), surah = Number(row?.surah_number), text = row?.translated_text;
    if (surah && Number.isInteger(number) && typeof text === 'string' && text.trim()) ayahs.set(`${surah}:${number}`, text); }
  return ayahs; }
