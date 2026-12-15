import type { FetchContext, HadithProvider, ProviderHealth } from '../../domain/provider';
import type { CollectionDefinition, HadithReference, HadithResult, ProviderCapabilities, ProviderMetadata, TranslationDefinition } from '../../domain/models';
import type { OfflineDatabaseStore } from '../../domain/offline';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { normalizeHadithCollectionMetadata } from '../../core/catalog';
import { type PersistentJsonStore } from '../../core/cache';
import { assertRangeSize } from '../../core/fetch';
import { isOfflineDatabaseInstalled } from '../../core/offline-access';
import type { SmartDownloadHandler } from '../../core/smart-download';
import { type ProviderIdleOptions } from '../../core/idle';
import { BookCache, loadWholeBook } from '../books';
import { asRecord, numericHadithRange, providerHealth } from '../shared';
const BASE = 'https://raw.githubusercontent.com/AhmedBaset/hadith-json/v1.2.0';
const DATASET_VERSION = 'v1.2.0';
const HADITH_API_CANONICAL_EDITIONS: Readonly<Record<string, string>> = {
  bukhari: 'https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/eng-bukhari.min.json',
  muslim: 'https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/eng-muslim.min.json',
};
const TRANSLATION: TranslationDefinition = { id: 'en', language: 'en', name: 'English', providerId: 'hadith-json' };
const COLLECTIONS: readonly CollectionDefinition[] = [
  { id: 'bukhari', name: 'Sahih Al-Bukhari', providerId: 'hadith-json', author: 'Imam Muhammad Ibn Ismail Al-Bukhari' },
  { id: 'muslim', name: 'Sahih Muslim', providerId: 'hadith-json', author: 'Imam Muslim Ibn Al-Hajjaj Al-Naysaburi' },
  { id: 'abudawud', name: 'Sunan Abi Dawud', providerId: 'hadith-json', author: 'Imam Sulayman Ibn Al-Ashath Abu Dawud Al-Sijistani' },
  { id: 'tirmidhi', name: "Jami' At-Tirmidhi", providerId: 'hadith-json', author: 'Imam Abu Isa Muhammad Ibn Isa At-Tirmidhi' },
  { id: 'nasai', name: "Sunan An-Nasa'i", providerId: 'hadith-json', author: "Imam Ahmad Ibn Shu'ayb An-Nasa'i" },
  { id: 'ibnmajah', name: 'Sunan Ibn Majah', providerId: 'hadith-json', author: 'Imam Muhammad Ibn Yazid Ibn Majah Al-Qazwini' },
  { id: 'malik', name: 'Muwatta Malik', providerId: 'hadith-json', author: 'Imam Malik Ibn Anas' },
  { id: 'ahmad', name: 'Musnad Ahmad Ibn Hanbal', providerId: 'hadith-json', author: 'Imam Ahmad Ibn Hanbal' },
  { id: 'darimi', name: 'Sunan Ad-Darimi', providerId: 'hadith-json', author: 'Imam Abu Muhammad Abd Al-Rahman Ibn Abd Allah Al-Darimi' },
  { id: 'nawawi40', name: 'The Forty Hadith of Imam Nawawi', providerId: 'hadith-json', author: 'Imam Yahya Ibn Sharaf Al-Nawawi' },
  { id: 'qudsi40', name: 'The Forty Hadith Qudsi', providerId: 'hadith-json' },
  { id: 'shahwaliullah40', name: 'The Forty Hadith of Shah Waliullah', providerId: 'hadith-json', author: 'Shah Waliullah Dahlawi' },
  { id: 'riyadussalihin', name: 'Riyad As-Salihin', providerId: 'hadith-json', author: 'Imam Yahya Ibn Sharaf Al-Nawawi' },
  { id: 'mishkat_almasabih', name: 'Mishkat Al-Masabih', providerId: 'hadith-json', author: 'Al-Khatib Al-Tabrizi' },
  { id: 'aladab_almufrad', name: 'Al-Adab Al-Mufrad', providerId: 'hadith-json', author: 'Imam Muhammad Ibn Ismail Al-Bukhari' },
  { id: 'shamail_muhammadiyah', name: "Shama'il Muhammadiyah", providerId: 'hadith-json', author: 'Imam Tirmidhi' },
  { id: 'bulugh_almaram', name: 'Bulugh Al-Maram', providerId: 'hadith-json', author: 'Ibn Hajar Al-Asqalani' }, ];
const BOOK_PATHS: Readonly<Record<string, string>> = {
  bukhari: 'the_9_books/bukhari', muslim: 'the_9_books/muslim', abudawud: 'the_9_books/abudawud', tirmidhi: 'the_9_books/tirmidhi', nasai: 'the_9_books/nasai', ibnmajah: 'the_9_books/ibnmajah', malik: 'the_9_books/malik', ahmad: 'the_9_books/ahmed', darimi: 'the_9_books/darimi',
  nawawi40: 'forties/nawawi40', qudsi40: 'forties/qudsi40', shahwaliullah40: 'forties/shahwaliullah40', riyadussalihin: 'other_books/riyad_assalihin', mishkat_almasabih: 'other_books/mishkat_almasabih', aladab_almufrad: 'other_books/aladab_almufrad', shamail_muhammadiyah: 'other_books/shamail_muhammadiyah', bulugh_almaram: 'other_books/bulugh_almaram',
};
function cleanText(value: string): string {
  const normalized = value.replace(/\\n/gu, ' ').replace(/\r?\n/gu, ' ').replace(/\s+/gu, ' ').trim();
  return normalized.replace(/:/gu, (colon: string, index: number, text: string) => {
    const before = text[index - 1] ?? '', after = text[index + 1] ?? '';
    return /\d/u.test(before) && /\d/u.test(after) ? colon : after && !/\s/u.test(after) ? `${colon} ` : colon; }); }
function asText(value: unknown): string | undefined { if (typeof value !== 'string') return undefined;
  return cleanText(value) || undefined; }
function normalizeCanonicalReference(value: unknown): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const text = String(value).trim().toLowerCase();
  if (!text) return undefined;
  const match = /^(\d+)(?:\.(\d+))?$/u.exec(text);
  if (!match) return /^\d+[a-z]$/u.test(text) ? text : undefined;
  const suffix = match[2] ? String.fromCharCode(96 + Number(match[2])) : '';
  return suffix && (suffix < 'a' || suffix > 'z') ? undefined : `${match[1]}${suffix}`; }
function pickBookData(raw: unknown): unknown[] { if (Array.isArray(raw)) return raw;
  const record = asRecord(raw);
  if (!record) return [];
  for (const key of ['data', 'hadiths', 'items']) if (Array.isArray(record[key])) return record[key] as unknown[];
  return []; }
export class HadithJsonProvider implements HadithProvider {
  readonly metadata: ProviderMetadata = { id: 'hadith-json', name: 'HadithJSON (not recommended)', kind: 'hadith', baseUrl: BASE, projectUrl: 'https://github.com/AhmedBaset/hadith-json' };
  readonly capabilities: ProviderCapabilities = { arabicText: true, englishTranslation: true, multipleTranslations: false, collectionListing: true, rangeRetrieval: true, grading: false, metadata: true, directSourceUrls: true, search: false, wholeBookDownload: true };
  private readonly bookState: BookCache<Map<string, unknown>>;
  private readonly bookLoads = new Map<string, Promise<unknown>>();
  private readonly canonicalIndexes = new Map<string, Promise<Map<string, string>>>();
  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, private readonly offline?: OfflineDatabaseStore, private readonly persistentCache?: PersistentJsonStore, private readonly smartDownload?: SmartDownloadHandler, idle?: ProviderIdleOptions) {
    this.bookState = new BookCache<Map<string, unknown>>(id => this.offline?.releaseCachedPart?.(`hadith-json:${id}`, 'book'), 2, idle); }
  async listCollections(_ctx: FetchContext): Promise<CollectionDefinition[]> { return COLLECTIONS.map(x => normalizeHadithCollectionMetadata(x)); }
  async listTranslations(_ctx: FetchContext): Promise<TranslationDefinition[]> { return [{ ...TRANSLATION }]; }
  async isRangeCached(references: readonly HadithReference[], _translationId: string): Promise<boolean> {
    for (const collectionId of new Set(references.map(reference => reference.collectionId))) {
      if (await isOfflineDatabaseInstalled(this.offline, `hadith-json:${collectionId}`)) continue;
      if (!this.cacheEnabled()) return false;
      if (this.bookState.books.has(collectionId)) continue;
      const persistent = await this.persistentCache?.get<unknown>(this.persistentKey(collectionId));
      if (persistent === null || persistent === undefined) return false; }
    return true; }
  hadithResourceUrl(reference: HadithReference, _translationId?: string): string | undefined {
    const path = BOOK_PATHS[reference.collectionId];
    return path ? `${BASE}/db/by_book/${path}.json` : undefined; }
  async fetchHadith(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult> {
    const collection = this.getCollection(reference.collectionId);
    this.validateTranslation(translation);
    const data = await this.loadBook(collection.id, ctx);
    return this.parseFromBook(reference, collection, translation, data, await this.resolveProviderReference(reference, data, ctx)); }
  async fetchHadithRange(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult[]> {
    const collection = this.getCollection(reference.collectionId);
    this.validateTranslation(translation);
    const end = reference.endHadithNumber ?? reference.hadithNumber;
    if (end === reference.hadithNumber) { const data = await this.loadBook(collection.id, ctx);
      return [this.parseFromBook(reference, collection, translation, data, await this.resolveProviderReference(reference, data, ctx))]; }
    const { start, end: rangeEnd } = numericHadithRange(reference, true);
    if (!(await this.isRangeCached([reference], translation.id))) assertRangeSize(start, rangeEnd, 200, 'Hadith range');
    const data = await this.loadBook(collection.id, ctx), results: HadithResult[] = [];
    for (let number = start; number <= rangeEnd; number++) {
      const item: HadithReference = { kind: 'hadith', collectionId: collection.id, hadithNumber: number, ...(reference.referenceSystem ? { referenceSystem: reference.referenceSystem } : {}) };
      results.push(this.parseFromBook(item, collection, translation, data, await this.resolveProviderReference(item, data, ctx))); }
    return results; }
  private getCollection(id: string): CollectionDefinition { const collection = COLLECTIONS.find(c => c.id === id);
    if (!collection) throw new AppError('Unknown collection.', 'validation');
    return collection; }
  private validateTranslation(translation: TranslationDefinition): void {
    if (translation.providerId !== this.metadata.id || translation.id !== 'en') throw new AppError('Translation is not supported by Hadith JSON.', 'validation'); }
  private persistentKey(collectionId: string): string { return `hadith-json:${DATASET_VERSION}:${collectionId}:book`; }
  sweepIdleBooks(now = this.bookState.now()): number { return this.bookState.sweep(now); }
  private indexBook(collectionId: string, data: unknown): Map<string, unknown> {
    const cached = this.bookState.cachedIndex(collectionId, data);
    if (cached) return cached;
    const index = new Map<string, unknown>(), chapterOrdinals = new Map<string, number>();
    pickBookData(data).forEach((value, position) => { const positionKey = String(position + 1);
      if (!index.has(positionKey)) index.set(positionKey, value);
      const record = asRecord(value);
      if (typeof record?.chapterId === 'string' || typeof record?.chapterId === 'number') {
        const chapterKey = String(record.chapterId), ordinal = (chapterOrdinals.get(chapterKey) ?? 0) + 1;
        chapterOrdinals.set(chapterKey, ordinal);
        index.set(`chapter:${chapterKey}:${ordinal}`, value); }
      for (const candidate of [record?.idInBook, record?.hadithnumber, record?.hadithNumber, record?.num, record?.ref]) {
        if (typeof candidate !== 'string' && typeof candidate !== 'number') continue;
        const raw = String(candidate).trim();
        if (!raw) continue;
        const key = raw.includes(':') ? raw.slice(raw.lastIndexOf(':') + 1).toLowerCase() : raw.toLowerCase();
        if (key && !index.has(key)) index.set(key, value); } });
    this.bookState.rememberIndex(collectionId, data, index, index.size);
    return index; }
  private async resolveProviderReference(reference: HadithReference, data: unknown, ctx: FetchContext): Promise<HadithReference['hadithNumber']> {
    if (reference.referenceSystem === 'provider' || !HADITH_API_CANONICAL_EDITIONS[reference.collectionId]) return reference.hadithNumber;
    const canonical = normalizeCanonicalReference(reference.hadithNumber);
    if (!canonical) return reference.hadithNumber;
    const crosswalk = await this.getCanonicalIndex(reference.collectionId, ctx).catch(() => null);
    if (!crosswalk || !crosswalk.size) return reference.hadithNumber;
    const providerKey = crosswalk.get(canonical);
    return providerKey && this.indexBook(reference.collectionId, data).has(providerKey) ? providerKey : reference.hadithNumber; }
  private getCanonicalIndex(collectionId: string, ctx: FetchContext): Promise<Map<string, string>> {
    let index = this.canonicalIndexes.get(collectionId);
    if (!index) { index = this.loadCanonicalIndex(collectionId, ctx);
      this.canonicalIndexes.set(collectionId, index);
      void index.catch(() => { if (this.canonicalIndexes.get(collectionId) === index) this.canonicalIndexes.delete(collectionId); }); }
    return index; }
  private async loadCanonicalIndex(collectionId: string, ctx: FetchContext): Promise<Map<string, string>> {
    const url = HADITH_API_CANONICAL_EDITIONS[collectionId];
    if (!url) return new Map();
    const raw = (await this.http.getJson<unknown>(url, ctx.signal)).json;
    const root = asRecord(raw);
    const hadiths = root && Array.isArray(root.hadiths) ? root.hadiths as unknown[] : [];
    const index = new Map<string, string>();
    for (const value of hadiths) { const item = asRecord(value);
      if (!item) continue;
      const canonical = normalizeCanonicalReference(item.arabicnumber), reference = asRecord(item.reference);
      const book = Number(reference?.book), hadith = Number(reference?.hadith);
      if (!canonical || !Number.isInteger(book) || !Number.isInteger(hadith)) continue;
      if (!index.has(canonical)) index.set(canonical, `chapter:${book}:${hadith}`); }
    return index; }
  private async loadBook(collectionId: string, ctx: FetchContext): Promise<unknown> { return loadWholeBook({
      id: collectionId, databaseId: `hadith-json:${collectionId}`, persistentKey: this.persistentKey(collectionId),
      cacheEnabled: this.cacheEnabled, offline: this.offline, persistentCache: this.persistentCache, smartDownload: this.smartDownload,
      state: this.bookState, loads: this.bookLoads,
      fetchOnline: async signal => { const path = BOOK_PATHS[collectionId];
        if (!path) throw new AppError('Unknown collection.', 'validation');
        return (await this.http.getJson<unknown>(`${BASE}/db/by_book/${path}.json`, signal)).json; },
    }, ctx); }
  private parseFromBook(reference: HadithReference, collection: CollectionDefinition, translation: TranslationDefinition, data: unknown, providerNumber: HadithReference['hadithNumber'] = reference.hadithNumber): HadithResult {
    const item = this.indexBook(collection.id, data).get(String(providerNumber).trim().toLowerCase());
    if (!item) throw new AppError(`Hadith ${reference.hadithNumber} was not found in ${collection.name}.`, 'parse');
    const record = asRecord(item), english = asRecord(record?.english);
    return { kind: 'hadith', reference, collectionName: collection.name, title: undefined,
      arabic: asText(record?.arabic), english: asText(english?.text), englishIsnad: asText(english?.narrator), grades: [],
      source: { providerId: this.metadata.id, providerName: this.metadata.name, sourceUrl: `${BASE}/db/by_book/${BOOK_PATHS[collection.id]}.json`, retrievedAt: new Date().toISOString(), collectionId: collection.id, collectionName: collection.name, translationId: translation.id, translationName: translation.name },
    }; }
  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    return providerHealth(this.metadata.id, async () => (await this.http.getText(`${BASE}/README.md`, ctx.signal)).status); } }
