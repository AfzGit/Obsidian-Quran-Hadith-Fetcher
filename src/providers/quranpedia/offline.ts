export interface QuranpediaMushafData {
  surahs: Map<number, Map<number, string>>;
}

export function parseQuranpediaMushaf(raw: unknown): QuranpediaMushafData | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = (raw as { data?: unknown }).data;
  if (!data || typeof data !== 'object') return null;
  const surahsRaw = (data as { surahs?: unknown }).surahs;
  if (!Array.isArray(surahsRaw)) return null;
  const surahs = new Map<number, Map<number, string>>();
  for (const surahRaw of surahsRaw) {
    if (!surahRaw || typeof surahRaw !== 'object') continue;
    const surahId = Number((surahRaw as { id?: unknown }).id);
    const ayahsRaw = (surahRaw as { ayahs?: unknown }).ayahs;
    if (!Number.isInteger(surahId) || !Array.isArray(ayahsRaw)) continue;
    const ayahs = new Map<number, string>();
    for (const ayahRaw of ayahsRaw) {
      if (!ayahRaw || typeof ayahRaw !== 'object') continue;
      const number = Number((ayahRaw as { number?: unknown }).number);
      const text = (ayahRaw as { text?: unknown }).text;
      if (Number.isInteger(number) && typeof text === 'string' && text.trim()) ayahs.set(number, text.trim());
    }
    if (ayahs.size) surahs.set(surahId, ayahs);
  }
  return surahs.size ? { surahs } : null;
}

export function parseQuranpediaTranslation(raw: unknown): Map<string, string> {
  if (!raw || typeof raw !== 'object') return new Map();
  const ayahsRaw = (raw as { ayahs?: unknown }).ayahs;
  if (!Array.isArray(ayahsRaw)) return new Map();
  const ayahs = new Map<string, string>();
  for (const row of ayahsRaw) {
    if (!row || typeof row !== 'object') continue;
    const number = Number((row as { ayah_number?: unknown }).ayah_number);
    const surah = Number((row as { surah_number?: unknown }).surah_number);
    const text = (row as { translated_text?: unknown }).translated_text;
    if (surah && Number.isInteger(number) && typeof text === 'string' && text.trim()) ayahs.set(`${surah}:${number}`, text);
  }
  return ayahs;
}
