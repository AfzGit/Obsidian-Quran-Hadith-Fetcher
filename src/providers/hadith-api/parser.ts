import type { HadithGrade, HadithReference, HadithResult, TranslationDefinition } from '../../domain/models';
import { asRecord, str } from '../shared';
interface ApiHadith { hadithnumber?: string | number; text?: string; grades?: unknown; }
interface ApiContainer { metadata?: { name?: string; nameEn?: string }; hadiths?: ApiHadith[]; }
export interface HadithApiBookIndex { arabic: Map<string, ApiHadith>; english: Map<string, ApiHadith>; }
const gradeKey = (value: string): string => value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('en-US');
function splitEnglishIsnad(text: string | undefined): { isnad?: string; text?: string } { if (!text) return {};
  const match = /^([^:\r\n]*:)(?:(?:[ \t]*\r?\n[ \t]*)|(?=\S))([\s\S]+)$/u.exec(text);
  return match ? { isnad: match[1]!.trim(), text: match[2]!.trim() || undefined } : { text }; }
function normalizeGrades(value: unknown): Array<{ name?: string; grade?: string }> { if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => { const g = asRecord(entry); if (!g) return [];
    const grade = str(g.grade) ?? str(g.text) ?? str(g.grade_en) ?? str(g.grade_ar);
    const name = str(g.name) ?? str(g.grader) ?? str(g.author) ?? str(g.source) ?? str(g.name_en) ?? str(g.name_ar) ?? str(g.grader_en) ?? str(g.grader_ar);
    return grade ? [{ name, grade }] : []; }); }
function gradesFromHadith(...hadiths: Array<ApiHadith | undefined>): HadithGrade[] {
  const out: HadithGrade[] = [], seen = new Set<string>();
  for (const hadith of hadiths) for (const g of normalizeGrades(hadith?.grades)) { if (!g.grade) continue;
    const key = `${gradeKey(g.name ?? '')}\u0000${gradeKey(g.grade)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: key, text: g.grade, ...(g.name ? { author: g.name } : {}) }); }
  return out; }
function formatHadithApiResult(arHadith: ApiHadith | undefined, enHadith: ApiHadith | undefined, reference: HadithReference, collectionName: string, providerId: string, translation?: TranslationDefinition, providerNumber: number | string = reference.hadithNumber): HadithResult {
  const result: HadithResult = { kind: 'hadith', reference, collectionName, grades: gradesFromHadith(enHadith, arHadith),
    source: { providerId, providerName: providerId,
      sourceUrl: `https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/${translation?.id ?? 'eng'}-${reference.collectionId}/${encodeURIComponent(String(providerNumber))}.min.json`,
      retrievedAt: new Date().toISOString(), collectionId: reference.collectionId, collectionName, }, };
  if (arHadith?.text) result.arabic = arHadith.text;
  const english = splitEnglishIsnad(enHadith?.text);
  if (english.isnad) result.englishIsnad = english.isnad;
  if (english.text) result.english = english.text;
  return result; }
function selectHadith(raw: unknown, no: number | string): ApiHadith | undefined { const root = asRecord(raw) as ApiContainer | undefined;
  if (!root) return undefined;
  const target = String(no).trim().toLowerCase();
  const matches = (h: ApiHadith | undefined): boolean => h != null && String(h.hadithnumber ?? '').trim().toLowerCase() === target;
  return root.hadiths?.find(matches) ?? (('hadithnumber' in root) && matches(root as unknown as ApiHadith) ? root as unknown as ApiHadith : undefined); }
export function parseHadithApiResponse(arabicRaw: unknown, englishRaw: unknown, reference: HadithReference, collectionName: string, providerId: string, translation?: TranslationDefinition, providerNumber: number | string = reference.hadithNumber): HadithResult {
  return formatHadithApiResult(selectHadith(arabicRaw, providerNumber), selectHadith(englishRaw, providerNumber), reference, collectionName, providerId, translation, providerNumber); }
function partRows(raw: unknown): ApiHadith[] | undefined { const root = asRecord(raw) as ApiContainer | undefined;
  if (!root) return undefined;
  if (Array.isArray(root.hadiths)) return root.hadiths;
  return 'hadithnumber' in root ? [root as unknown as ApiHadith] : undefined; }
function rowsByNumber(rows: readonly ApiHadith[] | undefined): Map<string, ApiHadith> { const map = new Map<string, ApiHadith>();
  for (const item of rows ?? []) { if (!item || typeof item !== 'object') continue;
    const key = String(item.hadithnumber ?? '').trim().toLowerCase();
    if (!map.has(key)) map.set(key, item); }
  return map; }
export function buildHadithApiBookIndex(arabicRaw: unknown, englishRaw: unknown): HadithApiBookIndex | undefined {
  const arabicRows = partRows(arabicRaw), englishRows = partRows(englishRaw);
  return arabicRows || englishRows ? { arabic: rowsByNumber(arabicRows), english: rowsByNumber(englishRows) } : undefined; }
export function parseHadithApiResponseFromIndex(index: HadithApiBookIndex, reference: HadithReference, collectionName: string, providerId: string, translation?: TranslationDefinition, providerNumber: number | string = reference.hadithNumber): HadithResult {
  const target = String(providerNumber).trim().toLowerCase();
  return formatHadithApiResult(index.arabic.get(target), index.english.get(target), reference, collectionName, providerId, translation, providerNumber); }
