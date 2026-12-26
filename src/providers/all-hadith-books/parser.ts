import { asRecord } from '../shared';

export interface AllHadithBooksRecord {
  readonly arabic?: string;
  readonly english?: string;
  readonly englishIsnad?: string;
}

export interface MuslimCrosswalkTarget {
  readonly chapterId: number;
  readonly localId: number;
}

function cleanText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/\\n/gu, ' ').replace(/\s+/gu, ' ').trim();
  return text || undefined;
}

export function parseAllHadithBooksPage(raw: unknown): unknown[] | undefined {
  const record = asRecord(raw);
  return Array.isArray(record?.items) ? record.items : undefined;
}

export function parseAllHadithBooksRecord(raw: unknown): AllHadithBooksRecord {
  const record = asRecord(raw);
  if (!record) return {};
  const english = asRecord(record.english);
  const arabic = cleanText(record.arabic);
  const englishText = cleanText(english?.text);
  const englishIsnad = cleanText(english?.narrator);
  return {
    ...(arabic ? { arabic } : {}),
    ...(englishText ? { english: englishText } : {}),
    ...(englishIsnad ? { englishIsnad } : {}),
  };
}

/** Convert a canonical reference (including Muslim forms such as 204a or 204.01) into a crosswalk key. */
export function normalizeAllHadithBooksCanonicalNumber(value: unknown): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const text = String(value).trim().toLowerCase();
  if (!text) return undefined;
  const match = /^(\d+)(?:\.(\d+))?$/u.exec(text);
  if (!match) return /^\d+[a-z]$/u.test(text) ? text : undefined;
  const base = String(Number(match[1]));
  if (!/^\d+$/u.test(base) || Number(base) <= 0) return undefined;
  if (match[2] === undefined) return base;
  const part = Number(match[2]);
  if (!Number.isInteger(part) || part < 1 || part > 26) return undefined;
  return `${base}${String.fromCharCode(96 + part)}`;
}

/** Build Sunnah-style canonical Muslim reference -> (chapter, number-in-chapter) map from a hadith-api edition. */
export function buildMuslimCanonicalCrosswalk(raw: unknown): Map<string, MuslimCrosswalkTarget> {
  const root = asRecord(raw);
  const hadiths = Array.isArray(root?.hadiths) ? root.hadiths : [];
  const index = new Map<string, MuslimCrosswalkTarget>();
  for (const value of hadiths) {
    const item = asRecord(value);
    if (!item) continue;
    const canonical = normalizeAllHadithBooksCanonicalNumber(item.arabicnumber);
    const reference = asRecord(item.reference);
    const chapterId = Number(reference?.book);
    const localId = Number(reference?.hadith);
    if (!canonical || index.has(canonical)) continue;
    if (!Number.isInteger(chapterId) || chapterId < 1 || !Number.isInteger(localId) || localId < 1) continue;
    index.set(canonical, { chapterId, localId });
  }
  return index;
}

export interface AllHadithBooksBookIndex {
  readonly byChapterLocal: Map<string, unknown>;
}

/** Index an installed All Hadith Books array by chapterId + number-in-chapter. */
export function buildAllHadithBooksBookIndex(raw: unknown): AllHadithBooksBookIndex | undefined {
  if (!Array.isArray(raw)) return undefined;
  const byChapterLocal = new Map<string, unknown>();
  for (const value of raw) {
    const record = asRecord(value);
    const chapterId = Number(record?.chapterId);
    const localId = Number(record?.id);
    if (!Number.isInteger(chapterId) || chapterId < 0 || !Number.isInteger(localId) || localId < 1) continue;
    const key = `${chapterId}:${localId}`;
    if (!byChapterLocal.has(key)) byChapterLocal.set(key, value);
  }
  return { byChapterLocal };
}

/** Parse the compact Sahih Muslim crosswalk stored in an offline bundle. */
export function parseStoredMuslimCrosswalk(raw: unknown): Map<string, MuslimCrosswalkTarget> | undefined {
  const root = asRecord(raw);
  if (!root) return undefined;
  const index = new Map<string, MuslimCrosswalkTarget>();
  for (const [key, value] of Object.entries(root)) {
    const item = asRecord(value);
    const chapterId = Number(item?.chapterId);
    const localId = Number(item?.localId);
    if (!key || !Number.isInteger(chapterId) || chapterId < 1 || !Number.isInteger(localId) || localId < 1) continue;
    index.set(key, { chapterId, localId });
  }
  return index.size ? index : undefined;
}
