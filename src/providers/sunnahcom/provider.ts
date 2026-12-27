import type { FetchContext, HadithProvider, ProviderHealth } from '../../domain/provider';
import type { CollectionDefinition, HadithGrade, HadithReference, HadithResult, ProviderCapabilities, ProviderMetadata, TranslationDefinition } from '../../domain/models';
import type { OfflineDatabaseStore } from '../../domain/offline';
import { OfflineDatabaseRequiredError } from '../../domain/offline';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { SingleFlight } from '../../core/cache';
import { normalizeHadithCollectionMetadata } from '../../core/catalog';
import type { SmartDownloadHandler } from '../../core/smart-download';
import { decodeHtmlEntities } from '../../core/html-entities';
import { type ProviderIdleOptions } from '../../core/idle';
import { resolveLatestSunnahSnapshot, SUNNAHCOM_FALLBACK_DATE, SUNNAHCOM_FALLBACK_TAG } from './release';
import { BookCache } from '../books';
import { asRecord, numericHadithRange, plainGradeFromText, providerHealth, str } from '../shared';

export const SUNNAHCOM_DATASET_DATE = SUNNAHCOM_FALLBACK_DATE;
const RELEASE_BASE = 'https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases/download';
const RELEASE_TAG_BASE = 'https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases/tag';
interface SunnahLanguage { id: string; language: string; name: string; textField: string; babField: string; gradeField: string; }
const LANGUAGE_NAMES: Readonly<Record<string, [string, string]>> = {
  english: ['en', 'English'], urdu: ['ur', 'Urdu'], bengali: ['bn', 'Bengali'], indonesian: ['id', 'Indonesian'], turkish: ['tr', 'Turkish'],
  french: ['fr', 'French'], spanish: ['es', 'Spanish'], russian: ['ru', 'Russian'], hindi: ['hi', 'Hindi'], malayalam: ['ml', 'Malayalam'],
  tamil: ['ta', 'Tamil'], pashto: ['ps', 'Pashto'], persian: ['fa', 'Persian'], german: ['de', 'German'], portuguese: ['pt', 'Portuguese'],
  swahili: ['sw', 'Swahili'], somali: ['so', 'Somali'], hausa: ['ha', 'Hausa'], };
function languageForPrefix(prefix: string): SunnahLanguage | undefined { if (!prefix || prefix === 'arabic') return undefined;
  const known = LANGUAGE_NAMES[prefix];
  return { id: known?.[0] ?? prefix, language: known?.[0] ?? prefix, name: known?.[1] ?? `${prefix.charAt(0).toUpperCase()}${prefix.slice(1)}`, textField: `${prefix}Text`, babField: `${prefix}BabName`, gradeField: `${prefix}grade1` }; }
const ENGLISH_LANGUAGE = languageForPrefix('english')!;
interface SunnahBook extends CollectionDefinition { file: string; urlId: string; }
const book = (id: string, name: string, author: string | undefined, file: string, urlId: string): SunnahBook => ({ id, name, providerId: 'sunnahcom', ...(author ? { author } : {}), file, urlId });
const BOOKS: readonly SunnahBook[] = [
  book('bukhari', 'Sahih Al-Bukhari', 'Imam Muhammad Ibn Ismail Al-Bukhari', 'bukhari.json', 'bukhari'), book('muslim', 'Sahih Muslim', 'Imam Muslim Ibn Al-Hajjaj Al-Naysaburi', 'muslim.json', 'muslim'),
  book('nasai', "Sunan An-Nasa'i", "Imam Ahmad Ibn Shu'ayb An-Nasa'i", 'nasai.json', 'nasai'), book('abudawud', 'Sunan Abi Dawud', 'Imam Sulayman Ibn Al-Ashath Abu Dawud Al-Sijistani', 'abudawud.json', 'abudawud'),
  book('tirmidhi', "Jami' At-Tirmidhi", 'Imam Abu Isa Muhammad Ibn Isa At-Tirmidhi', 'tirmidhi.json', 'tirmidhi'), book('ibnmajah', 'Sunan Ibn Majah', 'Imam Muhammad Ibn Yazid Ibn Majah Al-Qazwini', 'ibnmajah.json', 'ibnmajah'),
  book('ahmad', 'Musnad Ahmad Ibn Hanbal', 'Imam Ahmad Ibn Hanbal', 'ahmad.json', 'ahmad'), book('nawawi40', 'The Forty Hadith of Imam Nawawi', 'Imam Yahya Ibn Sharaf Al-Nawawi', 'nawawi40.json', 'nawawi40'),
  book('qudsi40', 'The Forty Hadith Qudsi', undefined, 'qudsi40.json', 'qudsi40'), book('shahwaliullah40', 'The Forty Hadith of Shah Waliullah', 'Shah Waliullah Dahlawi', 'shahwaliullah40.json', 'shahwaliullah40'),
  book('riyadussalihin', 'Riyad As-Salihin', 'Imam Yahya Ibn Sharaf Al-Nawawi', 'riyadussalihin.json', 'riyadussalihin'), book('mishkat_almasabih', 'Mishkat Al-Masabih', 'Al-Khatib Al-Tabrizi', 'mishkat.json', 'mishkat'),
  book('aladab_almufrad', 'Al-Adab Al-Mufrad', 'Imam Muhammad Ibn Ismail Al-Bukhari', 'adab.json', 'adab'), book('shamail_muhammadiyah', "Shama'il Muhammadiyah", 'Imam Tirmidhi', 'shamail.json', 'shamail'),
  book('bulugh_almaram', 'Bulugh Al-Maram', 'Ibn Hajar Al-Asqalani', 'bulugh.json', 'bulugh'), book('hisn', 'Hisn al-Muslim (Fortress of the Muslim)', "Sa'id Ibn Ali Ibn Wahf Al-Qahtani", 'hisn.json', 'hisn'),
  book('virtues', "Special Virtues of the Qur'an's Chapters and Verses", 'Shaykh Suleiman Hani', 'virtues.json', 'virtues'), ];
function cleanText(value: unknown): string | undefined { const raw = str(value);
  if (!raw) return undefined;
  const stripped = raw.replace(/\[\/?prematn\]/giu, ' ').replace(/\[\/?matn\]/giu, ' ').replace(/\[\/?narrator[^\]]*\]/giu, ' ')
    .replace(/<br\s*\/?>/giu, ' ').replace(/<\/?p[^>]*>/giu, ' ').replace(/<[^>]+>/gu, ' ').replace(/\\n/gu, ' ').replace(/\r?\n/gu, ' ');
  return decodeHtmlEntities(stripped).replace(/\s+/gu, ' ').trim() || undefined; }
function normalizeNumber(value: unknown): string | undefined {
  return typeof value === 'string' || typeof value === 'number' ? String(value).replace(/\s+/gu, '').toLowerCase() || undefined : undefined; }
function numberKeys(value: unknown): string[] { const text = normalizeNumber(value);
  if (!text) return [];
  const keys = new Set<string>(), add = (key: string) => { if (key) keys.add(key); };
  for (const rawPart of text.split(',')) for (const part of rawPart.split('/')) { if (!part) continue;
    const numericRange = /^(\d+)-(\d+)$/u.exec(part);
    if (numericRange) { const start = Number(numericRange[1]), end = Number(numericRange[2]);
      if (Number.isInteger(start) && Number.isInteger(end) && end >= start && end - start <= 1000) for (let n = start; n <= end; n++) add(String(n));
      else add(part);
      continue; }
    const letterRange = /^(\d+)([a-z])-([a-z])$/u.exec(part);
    if (letterRange) { const start = letterRange[2]!.charCodeAt(0), end = letterRange[3]!.charCodeAt(0);
      if (end >= start) for (let code = start; code <= end; code++) add(`${letterRange[1]}${String.fromCharCode(code)}`);
      else add(part);
      continue; }
    add(part); }
  return [...keys]; }
function parseGrades(value: unknown): HadithGrade[] { const raw = str(value);
  if (!raw) return [];
  const decoded = (candidate: unknown): string | undefined => { const text = str(candidate); return text ? decodeHtmlEntities(text) : undefined; };
  const grades: HadithGrade[] = [], add = (grade: HadithGrade) => { if (!grades.some(existing => existing.id === grade.id)) grades.push(grade); };
  if (raw.startsWith('[')) { try { const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) { for (const item of parsed) { const record = asRecord(item), grade = decoded(record?.grade);
          if (!grade) continue;
          const author = decoded(record?.graded_by);
          add({ id: `${grade}\u0000${author ?? ''}`.toLowerCase(), text: grade, ...(author ? { author } : {}) }); }
        return grades; }
    } catch { /* Fall through to the plain-text parser for malformed metadata. */ } }
  add(plainGradeFromText(decodeHtmlEntities(raw)));
  return grades; }
function firstGrades(...candidates: unknown[]): HadithGrade[] {
  for (const candidate of candidates) { const grades = parseGrades(candidate); if (grades.length) return grades; }
  return []; }
function pickRows(raw: unknown): unknown[] { if (Array.isArray(raw)) return raw;
  const record = asRecord(raw);
  if (!record) return [];
  for (const key of ['data', 'hadiths', 'rows', 'items']) if (Array.isArray(record[key])) return record[key] as unknown[];
  return []; }
const encodeAssetPath = (value: string): string => encodeURIComponent(value).replace(/[!'()*]/gu, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
const assetUrl = (file: string, tag: string): string => `${RELEASE_BASE}/${encodeAssetPath(tag)}/${encodeAssetPath(file)}`;
const cancelled = (cause?: unknown): AppError => new AppError('Operation cancelled.', 'cancelled', undefined, cause === undefined ? undefined : { cause });
function isCancelledError(error: unknown, signal: AbortSignal): boolean {
  return signal.aborted || (error instanceof AppError && error.kind === 'cancelled')
    || (error instanceof Error && error.name === 'AbortError'); }
export class SunnahComProvider implements HadithProvider {
  readonly metadata: ProviderMetadata = { id: 'sunnahcom', name: 'Sunnah.com (1st Dec 2026 snapshot)', kind: 'hadith', baseUrl: 'https://sunnah.com', projectUrl: 'https://sunnah.com' };
  readonly capabilities: ProviderCapabilities = { arabicText: true, englishTranslation: true, multipleTranslations: true, collectionListing: true, rangeRetrieval: true, grading: true, metadata: true, directSourceUrls: true, search: false, wholeBookDownload: true };
  private readonly bookState: BookCache<Map<string, unknown>>;
  private readonly bookLoads = new SingleFlight<unknown>();
  private readonly bookLanguages = new Map<string, { source: unknown; revision?: string | null; languages: SunnahLanguage[] }>();
  private readonly cacheEnabled: () => boolean;
  constructor(private readonly offline: OfflineDatabaseStore, private readonly http?: HttpClient, private readonly smartDownload?: SmartDownloadHandler, idle?: ProviderIdleOptions, cacheEnabled: () => boolean = () => true) {
    this.cacheEnabled = cacheEnabled;
    this.bookState = new BookCache<Map<string, unknown>>(id => {
      this.bookLanguages.delete(this.databaseId(id));
      this.offline.releaseCachedPart?.(`sunnahcom:${id}`, 'book'); }, 2, idle); }
  async listCollections(_ctx: FetchContext): Promise<CollectionDefinition[]> {
    return BOOKS.map(({ id, name, providerId, author }) => normalizeHadithCollectionMetadata({ id, name, providerId, ...(author ? { author } : {}) })); }
  async listTranslations(ctx: FetchContext): Promise<TranslationDefinition[]> {
    return (await this.availableLanguages(ctx)).map(language => ({ id: language.id, language: language.language, name: language.name, providerId: this.metadata.id })); }
  hadithResourceUrl(reference: HadithReference, _translationId?: string): string | undefined {
    const found = BOOKS.find(item => item.id === reference.collectionId);
    return found ? assetUrl(found.file, SUNNAHCOM_FALLBACK_TAG) : undefined; }
  async fetchHadith(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult> {
    const book = this.getBook(reference.collectionId);
    return this.parseFromBook(reference, book, translation, await this.loadBook(book, ctx)); }
  async fetchHadithRange(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult[]> {
    const end = reference.endHadithNumber ?? reference.hadithNumber;
    if (end === reference.hadithNumber) return [await this.fetchHadith(reference, translation, ctx)];
    const { start, end: rangeEnd } = numericHadithRange(reference, true);
    const book = this.getBook(reference.collectionId), data = await this.loadBook(book, ctx), results: HadithResult[] = [];
    for (let number = start; number <= rangeEnd; number++) {
      if (ctx.signal.aborted) throw cancelled();
      results.push(this.parseFromBook({ kind: 'hadith', collectionId: book.id, hadithNumber: number }, book, translation, data)); }
    return results; }
  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    if (!this.http) return { providerId: this.metadata.id, ok: true, latencyMs: 0 };
    return providerHealth(this.metadata.id, async () => { const snapshot = await resolveLatestSunnahSnapshot(this.http, ctx.signal);
      return (await this.http!.getText(`${RELEASE_TAG_BASE}/${encodeAssetPath(snapshot.tag)}`, ctx.signal)).status; }); }
  private databaseId(collectionId: string): string { return `${this.metadata.id}:${collectionId}`; }
  private getBook(id: string): SunnahBook { const found = BOOKS.find(item => item.id === id);
    if (!found) throw new AppError('Unknown collection.', 'validation');
    return found; }
  private detectLanguages(data: unknown): SunnahLanguage[] { const prefixes = new Set<string>();
    for (const value of pickRows(data)) { const record = asRecord(value);
      if (!record) continue;
      for (const key of Object.keys(record)) { const match = /^([a-z]+)(?:Text|BabName|grade\d*)$/u.exec(key); if (match?.[1]) prefixes.add(match[1]); } }
    const detected = [...prefixes].sort().map(languageForPrefix).filter((language): language is SunnahLanguage => Boolean(language));
    if (!detected.some(language => language.id === ENGLISH_LANGUAGE.id)) detected.unshift(ENGLISH_LANGUAGE);
    return detected; }
  private languagesForBook(collectionId: string, data: unknown, revision?: string | null): SunnahLanguage[] {
    const databaseId = this.databaseId(collectionId);
    if (!this.cacheEnabled()) { this.bookLanguages.clear(); return this.detectLanguages(data); }
    const existing = this.bookLanguages.get(databaseId);
    if (existing && existing.source === data && (revision === undefined || existing.revision === revision)) return existing.languages;
    const languages = this.detectLanguages(data);
    this.bookLanguages.set(databaseId, { source: data, revision, languages });
    return languages; }
  private async availableLanguages(ctx: FetchContext): Promise<SunnahLanguage[]> {
    if (ctx.signal.aborted) throw cancelled();
    if (!this.cacheEnabled()) this.bookLanguages.clear();
    const merged = new Map<string, SunnahLanguage>();
    const add = (languages: readonly SunnahLanguage[]): void => { for (const language of languages) merged.set(language.id, language); };
    try {
      const installed = await this.offline.listInstalled();
      const providerInstalled = installed.filter(database => database.providerId === this.metadata.id);
      if (this.cacheEnabled()) {
        const installedIds = new Set(providerInstalled.map(database => database.id));
        for (const id of [...this.bookLanguages.keys()]) if (!installedIds.has(id)) this.bookLanguages.delete(id); }
      for (const database of providerInstalled) {
        if (ctx.signal.aborted) throw cancelled();
        const collectionId = database.id.startsWith(`${this.metadata.id}:`) ? database.id.slice(this.metadata.id.length + 1) : database.id;
        const revision = this.cacheEnabled() ? await this.installedRevision(database.id) : undefined;
        if (revision === null) { this.bookLanguages.delete(database.id); continue; }
        const cachedLanguages = this.cacheEnabled() ? this.bookLanguages.get(database.id) : undefined;
        if (cachedLanguages && cachedLanguages.source != null && (revision === undefined || cachedLanguages.revision === revision)) {
          add(cachedLanguages.languages); continue; }
        const cachedBook = this.cacheEnabled() ? this.bookState.get(collectionId) : undefined;
        let data: unknown;
        if (cachedBook && (revision === undefined || cachedBook.revision === revision)) data = cachedBook.data;
        else data = await this.offline.getJson<unknown>(database.id, 'book');
        if (data === null || data === undefined) { this.bookLanguages.delete(database.id); continue; }
        add(this.languagesForBook(collectionId, data, revision)); }
    } catch (error) {
      if (isCancelledError(error, ctx.signal)) {
        if (error instanceof AppError && error.kind === 'cancelled') throw error;
        throw cancelled(error); } }
    const others = [...merged.values()].filter(language => language.id !== ENGLISH_LANGUAGE.id).sort((a, b) => a.id.localeCompare(b.id));
    return [ENGLISH_LANGUAGE, ...others]; }
  private validateTranslation(translation: TranslationDefinition, collectionId: string, data: unknown): SunnahLanguage {
    if (translation.providerId !== this.metadata.id) throw new AppError('Translation is not supported by Sunnah.com.', 'validation');
    const language = this.languagesForBook(collectionId, data).find(item => item.id === translation.id)
      ?? (translation.id === ENGLISH_LANGUAGE.id ? ENGLISH_LANGUAGE : undefined);
    if (!language) throw new AppError('Translation is not supported by Sunnah.com.', 'validation');
    return language; }
  sweepIdleBooks(now = this.bookState.now()): number { return this.bookState.sweep(now); }
  private buildIndex(data: unknown): Map<string, unknown> {
    const index = new Map<string, unknown>();
    for (const value of pickRows(data)) for (const key of numberKeys(asRecord(value)?.hadithNumber)) if (!index.has(key)) index.set(key, value);
    return index; }
  private indexBook(collectionId: string, data: unknown): Map<string, unknown> {
    if (!this.cacheEnabled()) { this.bookState.clear(); return this.buildIndex(data); }
    const cached = this.bookState.cachedIndex(collectionId, data);
    if (cached) return cached;
    const index = this.buildIndex(data);
    this.bookState.rememberIndex(collectionId, data, index, index.size);
    return index; }
  private async trySmartDownload(collectionId: string, ctx: FetchContext): Promise<unknown> { if (!this.smartDownload) return undefined;
    const databaseId = this.databaseId(collectionId);
    if (ctx.signal.aborted) throw cancelled();
    let installed: boolean;
    try { installed = await this.smartDownload(databaseId, ctx.signal); }
    catch (error) {
      if (isCancelledError(error, ctx.signal)) {
        if (error instanceof AppError && error.kind === 'cancelled') throw error;
        throw cancelled(error); }
      return undefined; }
    if (ctx.signal.aborted) throw cancelled();
    if (!installed) return undefined;
    const data = await this.offline.getJson<unknown>(databaseId, 'book');
    if (ctx.signal.aborted) throw cancelled();
    return data ?? undefined; }
  private async installedRevision(databaseId: string): Promise<string | null | undefined> {
    return this.offline.revision ? this.offline.revision(databaseId).catch(() => undefined) : undefined; }
  private async loadBook(book: SunnahBook, ctx: FetchContext): Promise<unknown> {
    if (ctx.signal.aborted) throw cancelled();
    if (!this.cacheEnabled()) { this.bookState.clear(); this.bookLanguages.clear(); }
    return this.bookLoads.runWithSignal(book.id, ctx.signal, async signal => {
      const taskCtx: FetchContext = { ...ctx, signal };
      return this.loadBookCore(book, taskCtx); }); }
  private async loadBookCore(book: SunnahBook, ctx: FetchContext): Promise<unknown> {
    if (ctx.signal.aborted) throw cancelled();
    const databaseId = this.databaseId(book.id), caching = this.cacheEnabled();
    let revision = caching ? await this.installedRevision(databaseId) : undefined;
    if (revision === null) {
      if (caching) { this.bookState.release(book.id); this.bookLanguages.delete(databaseId); }
    } else {
      const cached = caching ? this.bookState.get(book.id) : undefined;
      if (cached && (revision === undefined || cached.revision === revision)) {
        if (this.bookState.isIdle(book.id)) { this.bookState.release(book.id); }
        else { this.bookState.promote(book.id); return cached.data; } }
    }
    let data: unknown = null;
    if (revision !== null) {
      let baseline = revision;
      for (let attempt = 0; attempt < 2; attempt++) {
        data = await this.offline.getJson<unknown>(databaseId, 'book');
        if (data === null || data === undefined) { data = null; break; }
        if (!caching) { revision = undefined; break; }
        const revisionAfter = await this.installedRevision(databaseId);
        if (revisionAfter === null) {
          this.bookState.release(book.id); this.bookLanguages.delete(databaseId);
          data = null; revision = null; break; }
        if (baseline !== undefined && revisionAfter !== undefined && revisionAfter !== baseline && attempt === 0) {
          baseline = revisionAfter; revision = revisionAfter; continue; }
        revision = revisionAfter !== undefined ? revisionAfter : baseline;
        break; } }
    if (data === null || data === undefined) {
      if (ctx.signal.aborted) throw cancelled();
      data = await this.trySmartDownload(book.id, ctx);
      if (ctx.signal.aborted) throw cancelled();
      if (data === null || data === undefined) {
        const snapshot = await resolveLatestSunnahSnapshot(this.http, ctx.signal);
        if (ctx.signal.aborted) throw cancelled();
        throw new OfflineDatabaseRequiredError(this.metadata.id, databaseId, book.name, snapshot.date, snapshot.tag); }
      revision = caching ? await this.installedRevision(databaseId) : undefined;
      if (revision === null) { this.bookState.release(book.id); this.bookLanguages.delete(databaseId); } }
    if (ctx.signal.aborted) throw cancelled();
    if (caching) {
      this.bookState.remember(book.id, data, revision);
      this.languagesForBook(book.id, data, revision); }
    return data; }
  private parseFromBook(reference: HadithReference, book: SunnahBook, translation: TranslationDefinition, data: unknown): HadithResult {
    const key = normalizeNumber(reference.hadithNumber), item = key ? this.indexBook(book.id, data).get(key) : undefined;
    if (!item) throw new AppError(`Hadith ${reference.hadithNumber} was not found in ${book.name}.`, 'parse');
    const record = asRecord(item);
    if (!record) throw new AppError(`Hadith ${reference.hadithNumber} was not found in ${book.name}.`, 'parse');
    const language = this.validateTranslation(translation, book.id, data), rowNumber = numberKeys(record.hadithNumber)[0] ?? (key ? key : '');
    const sourceUrl = `https://sunnah.com/${book.urlId}:${encodeURIComponent(rowNumber)}`;
    const arabic = cleanText(record.arabicText), english = cleanText(record[language.textField]) ?? cleanText(record.englishText);
    if (!arabic && !english) throw new AppError(`Hadith ${reference.hadithNumber} was not found in ${book.name}.`, 'parse');
    return { kind: 'hadith', reference, collectionName: book.name,
      title: cleanText(record[language.babField]) ?? cleanText(record.englishBabName),
      arabic, english,
      grades: firstGrades(record[language.gradeField], record.englishgrade1, record.arabicgrade1),
      source: { providerId: this.metadata.id, providerName: this.metadata.name, sourceUrl, retrievedAt: new Date().toISOString(), collectionId: book.id, collectionName: book.name, translationId: language.id, translationName: language.name },
    }; } }