import { isRecord } from '../shared';

export interface TanzilTextData {
  /** Surah number → ayah number → text. */
  surahs: Map<number, Map<number, string>>;
}

function textOrEmpty(value: string): string {
  return value.trim();
}

/** Parse a raw Tanzil text file (`surah|ayah|text` lines with `#` comments). */
export function parseTanzilRaw(raw: string): TanzilTextData | null {
  const surahs = new Map<number, Map<number, string>>();
  for (const line of raw.split(/\r?\n/u)) {
    if (!line.trim() || line.startsWith('#') || line.startsWith('//')) continue;
    const match = /^(\d{1,3})\|(\d{1,3})\|(.*)$/u.exec(line);
    if (!match) return null;
    const surah = Number(match[1]), ayah = Number(match[2]);
    if (!Number.isInteger(surah) || surah < 1 || surah > 114 || !Number.isInteger(ayah) || ayah < 1) return null;
    let ayahs = surahs.get(surah);
    if (!ayahs) { ayahs = new Map<number, string>(); surahs.set(surah, ayahs); }
    ayahs.set(ayah, textOrEmpty(match[3] ?? ''));
  }
  return surahs.size ? { surahs } : null;
}

const datasetCache = new WeakMap<object, Map<string, TanzilTextData | null>>();

function parseTanzilDatasetUncached(raw: Record<string, unknown>, expectedId?: string): TanzilTextData | null {
  if (raw.format !== 'tanzil-quran-v1' && raw.format !== 'tanzil-translation-v1') return null;
  if (expectedId !== undefined && raw.id !== expectedId) return null;
  if (!Array.isArray(raw.surahs)) return null;
  const surahRows = raw.surahs as readonly unknown[];
  const surahs = new Map<number, Map<number, string>>();
  for (let surahIndex = 0; surahIndex < surahRows.length; surahIndex++) {
    const list = surahRows[surahIndex];
    if (!Array.isArray(list)) return null;
    const ayahValues = list as readonly unknown[];
    if (!ayahValues.length) continue;
    const ayahs = new Map<number, string>();
    for (let ayahIndex = 0; ayahIndex < ayahValues.length; ayahIndex++) {
      const value = ayahValues[ayahIndex];
      if (typeof value !== 'string') return null;
      ayahs.set(ayahIndex + 1, textOrEmpty(value));
    }
    surahs.set(surahIndex + 1, ayahs);
  }
  return surahs.size ? { surahs } : null;
}

/** Parse a converted Tanzil offline JSON dataset (Quran text or translation). */
export function parseTanzilDataset(raw: unknown, expectedId?: string): TanzilTextData | null {
  if (!isRecord(raw)) return null;
  const key = expectedId ?? '';
  let entries = datasetCache.get(raw);
  if (entries?.has(key)) return entries.get(key) ?? null;
  const parsed = parseTanzilDatasetUncached(raw, expectedId);
  if (!entries) { entries = new Map<string, TanzilTextData | null>(); datasetCache.set(raw, entries); }
  entries.set(key, parsed);
  return parsed;
}
