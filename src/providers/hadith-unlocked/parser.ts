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
    .map(key => nestedText(item[key], ['text', 'body', 'english', 'en']))
    .find((value): value is string => Boolean(value && /[A-Za-z]/u.test(value))); }
const referenceKey = (value: unknown): string | undefined => scalarText(value)?.trim().toLowerCase();
const collectionPrefix = (collectionId: string): string => `${collectionId.toLowerCase()}:`;
function ownReferenceFromOtherCollection(item: HadithUnlockedItem, collectionId: string): boolean {
  const ownRef = referenceKey(item.ref);
  return Boolean(ownRef && ownRef.includes(':') && !ownRef.startsWith(collectionPrefix(collectionId))); }
function localReferenceValue(key: string, collectionId: string): string | undefined {
  if (!key.includes(':')) return key;
  const prefix = collectionPrefix(collectionId);
  return key.startsWith(prefix) ? key.slice(prefix.length) : undefined; }
function itemCandidateKeys(item: HadithUnlockedItem, collectionId: string): string[] {
  const keys = new Set<string>();
  const add = (value: unknown): void => {
    const key = referenceKey(value);
    if (!key) return;
    keys.add(key);
    const local = localReferenceValue(key, collectionId);
    if (local) keys.add(local);
  };
  for (const value of [item.ref, item.number, item.num]) add(value);
  return [...keys]; }
function itemMatchesReference(item: HadithUnlockedItem, reference: HadithReference): boolean {
  const target = String(reference.hadithNumber).trim().toLowerCase(), expectedRef = `${reference.collectionId}:${target}`.toLowerCase();
  const source = isRecord(item.source) ? item.source : undefined;
  if (ownReferenceFromOtherCollection(item, reference.collectionId)) return false;
  if ([item.ref, source?.ref].some(value => referenceKey(value) === expectedRef)) return true;
  return [item.number, item.num].some(value => referenceKey(value) === target); }
function itemMatchesRedirect(item: HadithUnlockedItem, reference: HadithReference): boolean {
  const target = String(reference.hadithNumber).trim().toLowerCase();
  const match = /^(\d+)[a-z]$/u.exec(target);
  if (!match || ownReferenceFromOtherCollection(item, reference.collectionId)) return false;
  return itemCandidateKeys(item, reference.collectionId).some(key => key === match[1]); }
function firstSuffixedMatch<T>(entries: readonly T[], reference: HadithReference, itemOf: (entry: T) => HadithUnlockedItem): T | undefined {
  const target = String(reference.hadithNumber).trim().toLowerCase();
  if (!/^\d+$/u.test(target)) return undefined;
  let best: { suffix: string; entry: T } | undefined;
  for (const entry of entries) {
    const item = itemOf(entry);
    if (ownReferenceFromOtherCollection(item, reference.collectionId)) continue;
    for (const key of itemCandidateKeys(item, reference.collectionId)) {
      const match = /^(\d+)([a-z])$/u.exec(key);
      if (!match || match[1] !== target) continue;
      const suffix = match[2]!;
      if (!best || suffix < best.suffix) best = { suffix, entry }; }
  }
  return best?.entry; }
function itemMatchesChapterReference(item: HadithUnlockedItem, reference: HadithReference): boolean {
  const target = String(reference.hadithNumber).trim().toLowerCase();
  if (!isMalikChapterReference(reference, target) || ownReferenceFromOtherCollection(item, reference.collectionId)) return false;
  return itemCandidateKeys(item, reference.collectionId).some(key => {
    const prefix = `${target}-`;
    return key.startsWith(prefix) && /^\d+$/u.test(key.slice(prefix.length)); }); }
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
const allowsSectionFallback = (keys: Iterable<string>, target: string): boolean => {
  let hasNonNumeric = false, anyNumeric = false, min = Number.POSITIVE_INFINITY, max = Number.NEGATIVE_INFINITY;
  for (const key of keys) {
    if (/^\d+$/u.test(key)) { const value = Number(key); anyNumeric = true; min = Math.min(min, value); max = Math.max(max, value); }
    else hasNonNumeric = true; }
  if (!hasNonNumeric) return false;
  if (/^\d+$/u.test(target) && anyNumeric) { const value = Number(target); if (value >= min && value <= max) return false; }
  return true; };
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
function matchItems(items: readonly HadithUnlockedItem[], reference: HadithReference): HadithUnlockedItem | undefined {
  const exact = items.find(item => itemMatchesReference(item, reference));
  if (exact) return exact;
  const redirect = items.find(item => itemMatchesRedirect(item, reference));
  if (redirect) return redirect;
  const suffixed = firstSuffixedMatch(items, reference, item => item);
  if (suffixed) return suffixed;
  return items.find(item => itemMatchesChapterReference(item, reference)); }
function pickItem(raw: unknown, reference: HadithReference): HadithUnlockedItem | undefined { const entries = bookEntries(raw);
  if (entries) { const exact = entries.find(entry => itemMatchesReference(entry.item, reference));
    if (exact) return exact.item;
    const redirect = entries.find(entry => itemMatchesRedirect(entry.item, reference));
    if (redirect) return redirect.item;
    const suffixed = firstSuffixedMatch(entries, reference, entry => entry.item);
    if (suffixed) return suffixed.item;
    const target = String(reference.hadithNumber).trim().toLowerCase();
    if (isMalikChapterReference(reference, target)) {
      const chapter = entries.find(entry => chapterNumber(entry.item) === target || itemMatchesChapterReference(entry.item, reference));
      if (chapter) return chapter.item; }
    const keys = entries.flatMap(entry => itemCandidateKeys(entry.item, reference.collectionId));
    if (!allowsSectionFallback(keys, target)) return undefined;
    return entries.find(entry => entry.section?.toLowerCase() === target)?.item; }
  return matchItems(apiCandidates(raw), reference); }
export function pickHadithFromIndex(index: HadithUnlockedBookIndex, reference: HadithReference): HadithUnlockedItem | undefined {
  const target = String(reference.hadithNumber).trim().toLowerCase();
  const refHit = index.byRef.get(`${reference.collectionId.toLowerCase()}:${target}`), numberHit = index.byNumber.get(target);
  const exact = refHit && numberHit ? (refHit.position <= numberHit.position ? refHit : numberHit) : refHit ?? numberHit;
  if (exact) return exact.item;
  const lettered = /^(\d+)[a-z]$/u.exec(target);
  if (lettered) {
    const base = lettered[1]!;
    const refBase = index.byRef.get(`${reference.collectionId.toLowerCase()}:${base}`), numberBase = index.byNumber.get(base);
    const redirect = refBase && numberBase ? (refBase.position <= numberBase.position ? refBase : numberBase) : refBase ?? numberBase;
    if (redirect) return redirect.item; }
  if (/^\d+$/u.test(target)) {
    let best: { suffix: string; item: HadithUnlockedItem } | undefined;
    const consider = (key: string, entry: IndexedBookEntry | undefined): void => {
      if (!entry) return;
      const match = /^(\d+)([a-z])$/u.exec(key);
      if (!match || match[1] !== target) return;
      const suffix = match[2]!;
      if (!best || suffix < best.suffix) best = { suffix, item: entry.item }; };
    for (const [key, entry] of index.byNumber) consider(key, entry);
    const prefix = `${reference.collectionId.toLowerCase()}:`;
    for (const [key, entry] of index.byRef) {
      const local = localReferenceValue(key, reference.collectionId);
      if (key.startsWith(prefix) && local) consider(local, entry); }
    if (best) return best.item; }
  if (isMalikChapterReference(reference, target)) {
    const chapter = index.byChapter.get(target)?.item;
    if (chapter) return chapter; }
  if (!allowsSectionFallback(index.byNumber.keys(), target)) return undefined;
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
function responseReferenceMatches(value: unknown, reference: HadithReference): boolean {
  const candidate = referenceKey(value);
  if (!candidate) return false;
  const target = String(reference.hadithNumber).trim().toLowerCase();
  const collection = reference.collectionId.toLowerCase();
  if (candidate === `${collection}:${target}` || candidate === target) return true;
  const localCandidate = candidate.startsWith(`${collection}:`) ? candidate.slice(collection.length + 1) : candidate;
  if (/^\d+$/u.test(target) && localCandidate.length === target.length + 1
    && localCandidate.startsWith(target) && /^[a-z]$/u.test(localCandidate.slice(target.length))) return true;
  if (isMalikChapterReference(reference, target)) {
    const prefix = `${collection}:${target}-`;
    if (candidate.startsWith(prefix) && /^\d+$/u.test(candidate.slice(prefix.length))) return true; }
  const lettered = /^(\d+)[a-z]$/u.exec(target);
  if (lettered && (candidate === `${collection}:${lettered[1]}` || candidate === lettered[1])) return true;
  return false; }
function mcpItem(record: McpHadithRecord): HadithUnlockedItem {
  return {
    ref: record.reference, num: record.number, body: str(record.arabic?.body), body_en: str(record.english?.body),
    isnad_ar: str(record.arabic?.chain), isnad_en: str(record.english?.chain), title_en: str(record.english?.title),
    grader_shortName_en: record.grade?.grader_english, metadata: record.metadata,
    ...(record.grade ? { grades: [{ grade_en: record.grade.english }] } : {}), }; }
export const hadithUnlockedMcpErrorMessage = (raw: unknown): string | undefined => mcpEnvelope(raw, 'Hadith Unlocked', str).error;
export function parseHadithUnlockedMcpResponse(raw: unknown, reference: HadithReference, collection: CollectionDefinition, sourceUrl: string): HadithResult {
  const structured = mcpEnvelope(raw, 'Hadith Unlocked', str).structured;
  if (!structured) return emptyHadithResult(reference, collection, sourceUrl);
  if (structured.requested_reference !== undefined && structured.requested_reference !== null
    && !responseReferenceMatches(structured.requested_reference, reference)) return emptyHadithResult(reference, collection, sourceUrl);
  const records = (structured && Array.isArray(structured.records) ? structured.records : []).filter(isRecord) as McpHadithRecord[];
  for (const record of records) {
    const hasRecordReference = record.reference !== undefined && record.reference !== null;
    if (hasRecordReference && !responseReferenceMatches(record.reference, reference)) continue;
    const item = mcpItem(record);
    if (hasRecordReference || itemMatchesReference(item, reference) || itemMatchesRedirect(item, reference)
      || itemMatchesChapterReference(item, reference) || firstSuffixedMatch([item], reference, value => value)) {
      return formatHadithItem(item, reference, collection, sourceUrl); } }
  return emptyHadithResult(reference, collection, sourceUrl); }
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