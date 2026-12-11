import type { HadithGrade, HadithReference, HadithResult, TranslationDefinition } from '../../domain/models';

interface ApiHadith { hadithnumber?: string|number; text?: string; grades?: unknown; }
interface ApiContainer { metadata?: { name?: string; nameEn?: string }; hadiths?: ApiHadith[]; }

/** Lookup tables for one installed Hadith API book. Values reference the parsed rows. */
export interface HadithApiBookIndex {
  arabic: Map<string, ApiHadith>;
  english: Map<string, ApiHadith>;
}

function gradeKey(value: string): string { return value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('en-US'); }

function str(value: unknown): string | undefined { return typeof value === 'string' && value.trim() ? value.trim() : undefined; }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null; }

function splitEnglishIsnad(text: string | undefined): { isnad?: string; text?: string } {
  if (!text) return {};
  // Hadith API sometimes omits the space after a narrator's colon. A colon that
  // directly precedes text (or an existing newline) is the narrator/matn boundary;
  // requiring narrator keywords was too brittle across its English editions.
  const match = /^([^:\r\n]*:)(?:(?:[ \t]*\r?\n[ \t]*)|(?=\S))([\s\S]+)$/u.exec(text);
  if (!match) return { text };
  return { isnad: match[1]!.trim(), text: match[2]!.trim() || undefined };
}

function normalizeGrades(value: unknown): Array<{name?: string; grade?: string}> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((g) => {
    if (!isRecord(g)) return [];
    const grade = str(g.grade) ?? str(g.text) ?? str(g.grade_en) ?? str(g.grade_ar);
    const name = str(g.name) ?? str(g.grader) ?? str(g.author) ?? str(g.source) ?? str(g.name_en) ?? str(g.name_ar) ?? str(g.grader_en) ?? str(g.grader_ar);
    return grade ? [{ name, grade }] : [];
  });
}

function gradesFromHadith(...hadiths: Array<ApiHadith|undefined>): HadithGrade[] {
  const out: HadithGrade[] = [];
  const seen = new Set<string>();
  for (const hadith of hadiths) {
    for (const g of normalizeGrades(hadith?.grades)) {
      if (!g.grade) continue;
      const key = `${gradeKey(g.name ?? '')}\u0000${gradeKey(g.grade)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ id: key, text: g.grade, ...(g.name ? { author: g.name } : {}) });
    }
  }
  return out;
}

export function parseHadithApiResponse(arabicRaw: unknown, englishRaw: unknown, reference: HadithReference, collectionName: string, providerId: string, translation?: TranslationDefinition, providerNumber: number|string = reference.hadithNumber): HadithResult {
  const arHadith = selectHadith(arabicRaw, providerNumber);
  const enHadith = selectHadith(englishRaw, providerNumber);
  return formatHadithApiResult(arHadith, enHadith, reference, collectionName, providerId, translation);
}

/**
 * Rows are rebuilt by selection, never by re-reading the part shape: an installed
 * part is either `{ hadiths: [] }` or the single-Hadith object itself.
 */
function partRows(raw: unknown): ApiHadith[] | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const root = raw as ApiContainer;
  if (Array.isArray(root.hadiths)) return root.hadiths;
  if ('hadithnumber' in root) return [root as unknown as ApiHadith];
  return undefined;
}

function rowsByNumber(rows: readonly ApiHadith[] | undefined): Map<string, ApiHadith> {
  const map = new Map<string, ApiHadith>();
  for (const item of rows ?? []) {
    if (!item || typeof item !== 'object') continue;
    const key = String(item.hadithnumber ?? '').trim().toLowerCase();
    // First occurrence wins, matching Array.find over the same rows.
    if (!map.has(key)) map.set(key, item);
  }
  return map;
}

/**
 * Flatten both parts of an installed book once. Returns undefined when neither
 * part is book-shaped, so the online targeted path keeps using selectHadith.
 */
export function buildHadithApiBookIndex(arabicRaw: unknown, englishRaw: unknown): HadithApiBookIndex | undefined {
  const arabicRows = partRows(arabicRaw);
  const englishRows = partRows(englishRaw);
  if (!arabicRows && !englishRows) return undefined;
  return { arabic: rowsByNumber(arabicRows), english: rowsByNumber(englishRows) };
}

/** Parse one Hadith from a prebuilt installed-book index. */
export function parseHadithApiResponseFromIndex(index: HadithApiBookIndex, reference: HadithReference, collectionName: string, providerId: string, translation?: TranslationDefinition, providerNumber: number|string = reference.hadithNumber): HadithResult {
  const target = String(providerNumber).trim().toLowerCase();
  return formatHadithApiResult(index.arabic.get(target), index.english.get(target), reference, collectionName, providerId, translation);
}

function formatHadithApiResult(arHadith: ApiHadith|undefined, enHadith: ApiHadith|undefined, reference: HadithReference, collectionName: string, providerId: string, translation?: TranslationDefinition): HadithResult {
  const ar = arHadith?.text;
  const grades = gradesFromHadith(enHadith, arHadith);
  const result: HadithResult = { kind:'hadith', reference, collectionName, grades, source: { providerId, providerName: providerId, sourceUrl: `https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/${translation?.id ?? 'eng'}-${reference.collectionId}/${reference.hadithNumber}.min.json`, retrievedAt: new Date().toISOString(), collectionId: reference.collectionId, collectionName } };
  if (ar) result.arabic = ar;
  const english = splitEnglishIsnad(enHadith?.text);
  if (english.isnad) result.englishIsnad = english.isnad;
  if (english.text) result.english = english.text;
  return result;
}

function selectHadith(raw: unknown, no: number | string): ApiHadith|undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const root = raw as ApiContainer;
  const target = String(no).trim().toLowerCase();
  const matches = (h: ApiHadith | undefined): boolean => h != null && String(h.hadithnumber ?? '').trim().toLowerCase() === target;
  return root.hadiths?.find(matches) ?? (('hadithnumber' in root) && matches(root as unknown as ApiHadith) ? root as unknown as ApiHadith : undefined);
}

