import type { CollectionDefinition, HadithGrade, HadithReference, HadithResult } from '../../domain/models';
import { decodeHtmlEntities } from '../../core/html-entities';
import { isObject as isRecord, mcpEnvelope, scalarText, str } from '../shared';
interface HadithUnlockedGradeLike {
  grade?: unknown; grade_en?: unknown; grade_ar?: unknown; grader?: unknown; grader_en?: unknown; grader_ar?: unknown;
  shortName?: unknown; shortName_en?: unknown; shortName_ar?: unknown; name?: unknown; name_en?: unknown; name_ar?: unknown;
  source?: unknown; source_en?: unknown; source_ar?: unknown; }
interface HadithUnlockedItem {
  ref?: unknown; num?: unknown; num_ar?: unknown; number?: unknown; body?: unknown; body_en?: unknown; body_ar?: unknown;
  text?: unknown; text_arabic?: unknown; text_english?: unknown; full_arabic?: unknown; full_english?: unknown;
  isnad?: unknown; isnad_ar?: unknown; arabic_isnad?: unknown; chain?: unknown; chain_ar?: unknown; sanad?: unknown; sanad_ar?: unknown;
  isnad_en?: unknown; english_isnad?: unknown; chain_en?: unknown; grade?: unknown; gradeText?: unknown;
  grade_grade?: unknown; grade_grade_en?: unknown; grade_grade_ar?: unknown;
  grader_shortName?: unknown; grader_shortName_en?: unknown; grader_shortName_ar?: unknown;
  grader_name?: unknown; grader_name_en?: unknown; grader_name_ar?: unknown;
  graded_by?: unknown; graded_by_en?: unknown; graded_by_ar?: unknown;
  grades?: unknown; source?: unknown; metadata?: unknown; title?: unknown; title_en?: unknown; book_shortName?: unknown; book_shortName_en?: unknown; }
const decodeEntities = (value: string): string => decodeHtmlEntities(value).trim();
function nestedText(value: unknown, keys: readonly string[]): string | undefined { const direct = str(value);
  if (direct) return direct;
  if (!isRecord(value)) return undefined;
  for (const key of keys) { const candidate = str(value[key]); if (candidate) return candidate; }
  return undefined; }
function extractArabicIsnad(item: HadithUnlockedItem): string | undefined {
  const candidates = (['isnad_ar', 'arabic_isnad', 'chain_ar', 'sanad_ar', 'isnad', 'chain', 'sanad'] as const)
    .map(key => nestedText(item[key], ['text', 'body', 'arabic', 'ar']));
  return candidates.find((value): value is string => Boolean(value && /[\u0600-\u06FF]/u.test(value))); }
function extractEnglishIsnad(item: HadithUnlockedItem): string | undefined {
  return (['isnad_en', 'english_isnad', 'chain_en', 'chain'] as const)
    .map(key => nestedText(item[key], ['text', 'body', 'english', 'en'])).find((value): value is string => Boolean(value)); }
const referenceKey = (value: unknown): string | undefined => scalarText(value)?.toLowerCase();
function itemMatchesReference(item: HadithUnlockedItem, reference: HadithReference): boolean {
  const target = String(reference.hadithNumber).trim().toLowerCase(), expectedRef = `${reference.collectionId}:${target}`.toLowerCase();
  const source = isRecord(item.source) ? item.source : undefined;
  if ([item.ref, source?.ref].some(value => referenceKey(value) === expectedRef)) return true;
  return [item.number, item.num].some(value => referenceKey(value) === target); }
interface BookEntry { item: HadithUnlockedItem; section?: string; }
interface IndexedBookEntry { position: number; item: HadithUnlockedItem; }
export interface HadithUnlockedBookIndex { readonly byRef: Map<string, IndexedBookEntry>;
  readonly byNumber: Map<string, IndexedBookEntry>;
  readonly byChapter: Map<string, IndexedBookEntry>;
  readonly bySection: Map<string, HadithUnlockedItem>; }
function sectionNumber(value: unknown): string | undefined { const text = scalarText(value);
  if (!text) return undefined;
  const numeric = Number(text);
  return Number.isFinite(numeric) ? String(numeric) : text.toLowerCase(); }
function chapterNumber(item: HadithUnlockedItem): string | undefined {
  const value = referenceKey(item.num) ?? referenceKey(item.number);
  return value ? /^(\d+)-/u.exec(value)?.[1] : undefined; }
const isMalikChapterReference = (reference: HadithReference, target: string): boolean =>
  reference.collectionId.toLowerCase() === 'malik' && /^\d+$/u.test(target);
const entryNumberKey = (item: HadithUnlockedItem): string | undefined => referenceKey(item.number) ?? referenceKey(item.num);
const allowsSectionFallback = (keys: Iterable<string>): boolean => [...keys].some(key => !/^\d+$/u.test(key));
function bookEntries(raw: unknown): BookEntry[] | undefined { if (!isRecord(raw)) return undefined;
  if (Array.isArray(raw.entries)) {
    return raw.entries.flatMap(item => isRecord(item) ? [{ item, section: sectionNumber(item.h2 ?? item.h1) }] : []); }
  if (!Array.isArray(raw.chapters)) return undefined;
  const entries: BookEntry[] = [];
  for (const chapter of raw.chapters) { if (!isRecord(chapter) || !Array.isArray(chapter.sections)) continue;
    for (const section of chapter.sections) { if (!isRecord(section) || !Array.isArray(section.items)) continue;
      const entrySection = scalarText(section.number);
      for (const item of section.items) if (isRecord(item)) entries.push({ item, section: entrySection }); } }
  return entries; }
export function buildHadithUnlockedBookIndex(raw: unknown): HadithUnlockedBookIndex | undefined { const entries = bookEntries(raw);
  if (!entries) return undefined;
  const byRef = new Map<string, IndexedBookEntry>(), byNumber = new Map<string, IndexedBookEntry>(), bySection = new Map<string, HadithUnlockedItem>(),
    byChapter = new Map<string, IndexedBookEntry>();
  entries.forEach((entry, position) => { const item = entry.item, source = isRecord(item.source) ? item.source : undefined;
    for (const key of [referenceKey(item.ref), referenceKey(source?.ref)]) if (key && !byRef.has(key)) byRef.set(key, { position, item });
    for (const key of [referenceKey(item.number), referenceKey(item.num)]) if (key && !byNumber.has(key)) byNumber.set(key, { position, item });
    const chapter = chapterNumber(item);
    if (chapter && !byChapter.has(chapter)) byChapter.set(chapter, { position, item });
    const section = entry.section?.toLowerCase();
    if (section && !bySection.has(section)) bySection.set(section, item); });
  return { byRef, byNumber, byChapter, bySection }; }
function apiCandidates(raw: unknown): HadithUnlockedItem[] { if (Array.isArray(raw)) return raw.filter(isRecord);
  if (isRecord(raw) && Array.isArray(raw.result)) return raw.result.filter(isRecord);
  return isRecord(raw) ? [raw] : []; }
function pickItem(raw: unknown, reference: HadithReference): HadithUnlockedItem | undefined { const entries = bookEntries(raw);
  if (entries) { const exact = entries.find(entry => itemMatchesReference(entry.item, reference));
    if (exact) return exact.item;
    const target = String(reference.hadithNumber).trim().toLowerCase();
    if (isMalikChapterReference(reference, target)) return entries.find(entry => chapterNumber(entry.item) === target)?.item;
    const keys = entries.flatMap(entry => { const key = entryNumberKey(entry.item); return key ? [key] : []; });
    if (!allowsSectionFallback(keys)) return undefined;
    return entries.find(entry => entry.section?.toLowerCase() === target)?.item; }
  const candidates = apiCandidates(raw);
  return candidates.find(item => itemMatchesReference(item, reference)) ?? candidates[0]; }
export function pickHadithFromIndex(index: HadithUnlockedBookIndex, reference: HadithReference): HadithUnlockedItem | undefined {
  const target = String(reference.hadithNumber).trim().toLowerCase();
  const refHit = index.byRef.get(`${reference.collectionId.toLowerCase()}:${target}`), numberHit = index.byNumber.get(target);
  const exact = refHit && numberHit ? (refHit.position <= numberHit.position ? refHit : numberHit) : refHit ?? numberHit;
  if (exact) return exact.item;
  if (isMalikChapterReference(reference, target)) return index.byChapter.get(target)?.item;
  if (!allowsSectionFallback(index.byNumber.keys())) return undefined;
  return index.bySection.get(target); }
function resolvedReference(item: HadithUnlockedItem, requested: HadithReference): HadithReference {
  const direct = referenceKey(item.ref), expectedPrefix = `${requested.collectionId.toLowerCase()}:`;
  const value = direct?.startsWith(expectedPrefix) ? direct.slice(expectedPrefix.length) : referenceKey(item.num) ?? referenceKey(item.number);
  if (!value || !/^\d{1,6}[a-z]?$/iu.test(value)) return requested;
  return { ...requested, hadithNumber: /^\d+$/u.test(value) ? Number(value) : value.toLowerCase() }; }
function gradeTextAndGrader(raw: unknown, item: HadithUnlockedItem): { text?: string; grader?: string } {
  const obj = isRecord(raw) ? raw as HadithUnlockedGradeLike : undefined;
  let text = (typeof raw === 'string' ? str(raw) : undefined) ?? str(obj?.grade_en) ?? str(obj?.grade) ?? str(item.grade_grade_en) ?? str(item.grade_grade) ?? str(item.gradeText);
  let grader = str(obj?.shortName_en) ?? str(obj?.grader_en) ?? str(obj?.name_en) ?? str(obj?.source_en)
    ?? str(item.grader_shortName_en) ?? str(item.grader_name_en) ?? str(item.graded_by_en)
    ?? str(obj?.shortName) ?? str(obj?.grader) ?? str(obj?.name) ?? str(obj?.source) ?? str(item.grader_shortName) ?? str(item.grader_name) ?? str(item.graded_by);
  if (!text) return {};
  const match = text.match(/^(.*?)\s*\(([^()]{2,120})\)\s*$/);
  const gradePart = match?.[1]?.trim(), graderPart = match?.[2]?.trim();
  if (!grader && gradePart && graderPart) { text = gradePart; grader = graderPart; }
  return { text, grader }; }
const isPlaceholderGrade = (text: string): boolean => /^no\s+grade$/iu.test(text.trim());
function gradeFromItem(item: HadithUnlockedItem): HadithGrade[] { const rawGrades: unknown[] = [];
  if (Array.isArray(item.grades)) rawGrades.push(...(item.grades as unknown[]));
  const metadata = isRecord(item.metadata) ? item.metadata : undefined;
  if (Array.isArray(metadata?.grades)) rawGrades.push(...(metadata.grades as unknown[]));
  if (item.grade !== undefined) rawGrades.push(item.grade);
  if (str(item.gradeText)) rawGrades.push(item.gradeText);
  if (!rawGrades.length && (str(item.grade_grade_en) || str(item.grade_grade))) rawGrades.push(item);
  const out: HadithGrade[] = [], seen = new Set<string>();
  for (const raw of rawGrades) { const { text, grader } = gradeTextAndGrader(raw, item);
    if (!text || isPlaceholderGrade(text)) continue;
    const key = `${grader?.normalize('NFKC').trim().toLocaleLowerCase('en-US') ?? ''}\u0000${text.normalize('NFKC').trim().toLocaleLowerCase('en-US')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: `grade:${key}`, text, ...(grader ? { author: grader } : {}) }); }
  return out; }
interface McpHadithRecord { reference?: unknown; number?: unknown;
  english?: { title?: unknown; chain?: unknown; body?: unknown };
  arabic?: { title?: unknown; chain?: unknown; body?: unknown };
  grade?: { english?: unknown; arabic?: unknown; grader_english?: unknown; grader_arabic?: unknown };
  metadata?: unknown; }
function mcpRecord(raw: unknown): McpHadithRecord | undefined { const structured = mcpEnvelope(raw, 'Hadith Unlocked', str).structured;
  const records = structured && Array.isArray(structured.records) ? structured.records : [];
  return records.find(isRecord); }
export const hadithUnlockedMcpErrorMessage = (raw: unknown): string | undefined => mcpEnvelope(raw, 'Hadith Unlocked', str).error;
export function parseHadithUnlockedMcpResponse(raw: unknown, reference: HadithReference, collection: CollectionDefinition, sourceUrl: string): HadithResult {
  const record = mcpRecord(raw);
  if (!record) return emptyHadithResult(reference, collection, sourceUrl);
  const item: HadithUnlockedItem = {
    ref: record.reference, num: record.number, body: str(record.arabic?.body), body_en: str(record.english?.body),
    isnad_ar: str(record.arabic?.chain), isnad_en: str(record.english?.chain), title_en: str(record.english?.title),
    grader_shortName_en: record.grade?.grader_english, metadata: record.metadata,
    ...(record.grade ? { grades: [{ grade_en: record.grade.english }] } : {}), };
  return parseHadithUnlockedResponse(item, reference, collection, sourceUrl); }
export function parseHadithUnlockedResponse(raw: unknown, reference: HadithReference, collection: CollectionDefinition, sourceUrl: string): HadithResult {
  const item = pickItem(raw, reference);
  return item ? formatHadithItem(item, reference, collection, sourceUrl) : emptyHadithResult(reference, collection, sourceUrl); }
export function parseHadithUnlockedBookIndex(index: HadithUnlockedBookIndex, reference: HadithReference, collection: CollectionDefinition, sourceUrl: string): HadithResult {
  const item = pickHadithFromIndex(index, reference);
  return item ? formatHadithItem(item, reference, collection, sourceUrl) : emptyHadithResult(reference, collection, sourceUrl); }
function emptyHadithResult(reference: HadithReference, collection: CollectionDefinition, sourceUrl: string): HadithResult {
  const collectionName = decodeEntities(collection.name);
  return { kind: 'hadith', reference, collectionName, grades: [], source: { providerId: collection.providerId, providerName: 'Hadith Unlocked', sourceUrl, retrievedAt: new Date().toISOString(), collectionId: collection.id, collectionName } };
}
function formatHadithItem(item: HadithUnlockedItem, reference: HadithReference, collection: CollectionDefinition, sourceUrl: string): HadithResult {
  const collectionName = decodeEntities(collection.name);
  const result: HadithResult = { kind: 'hadith', reference: resolvedReference(item, reference), collectionName, grades: gradeFromItem(item),
    source: { providerId: collection.providerId, providerName: 'Hadith Unlocked', sourceUrl, retrievedAt: new Date().toISOString(), collectionId: collection.id, collectionName }, };
  const text = (value: string | undefined): string | undefined => value ? decodeEntities(value) : undefined;
  const arabic = text(str(item.body) ?? str(item.body_ar) ?? str(item.text_arabic) ?? str(item.full_arabic) ?? nestedText(item.text, ['ar', 'arabic']));
  const english = text(str(item.body_en) ?? str(item.text_english) ?? str(item.full_english) ?? nestedText(item.text, ['en', 'english']));
  const arabicIsnad = text(extractArabicIsnad(item)), englishIsnad = text(extractEnglishIsnad(item));
  const title = text(nestedText(item.title, ['en', 'english']) ?? str(item.title_en));
  if (title) result.title = title;
  if (arabicIsnad) result.arabicIsnad = arabicIsnad;
  if (englishIsnad) result.englishIsnad = englishIsnad;
  if (arabic) result.arabic = arabic;
  if (english) result.english = english;
  return result; }
