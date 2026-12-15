import type { FetchContext, HadithProvider, ProviderHealth } from '../../domain/provider';
import type { CollectionDefinition, HadithGrade, HadithReference, HadithResult, ProviderCapabilities, ProviderMetadata, TranslationDefinition } from '../../domain/models';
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
import { asRecord, numericHadithRange, plainGradeFromText, providerHealth, str } from '../shared';
const BASE = 'https://huggingface.co/datasets/meeAtif/hadith_datasets/resolve';
const REVISION = 'cd62605e4fef3c46968a5f9fdcccbbbffdf631b5';
const DATASET_VERSION = '2026-02-09';
const TRANSLATION: TranslationDefinition = { id: 'en', language: 'en', name: 'English', providerId: 'hadith-datasets' };
const COLLECTIONS: readonly (CollectionDefinition & { file: string })[] = [
  { id: 'bukhari', name: 'Sahih Al-Bukhari', providerId: 'hadith-datasets', author: 'Imam Muhammad Ibn Ismail Al-Bukhari', file: 'Sahih al-Bukhari.json' },
  { id: 'muslim', name: 'Sahih Muslim', providerId: 'hadith-datasets', author: 'Imam Muslim Ibn Al-Hajjaj Al-Naysaburi', file: 'Sahih Muslim.json' },
  { id: 'abudawud', name: 'Sunan Abi Dawud', providerId: 'hadith-datasets', author: 'Imam Sulayman Ibn Al-Ashath Abu Dawud Al-Sijistani', file: 'Sunan Abi Dawud.json' },
  { id: 'tirmidhi', name: "Jami' At-Tirmidhi", providerId: 'hadith-datasets', author: 'Imam Abu Isa Muhammad Ibn Isa At-Tirmidhi', file: 'Jami` at-Tirmidhi.json' },
  { id: 'nasai', name: "Sunan An-Nasa'i", providerId: 'hadith-datasets', author: "Imam Ahmad Ibn Shu'ayb An-Nasa'i", file: "Sunan an-Nasa'i.json" },
  { id: 'ibnmajah', name: 'Sunan Ibn Majah', providerId: 'hadith-datasets', author: 'Imam Muhammad Ibn Yazid Ibn Majah Al-Qazwini', file: 'Sunan Ibn Majah.json' }, ];
interface DatasetRow { Book?: unknown; Chapter_Number?: unknown; Chapter_Title_Arabic?: unknown; Chapter_Title_English?: unknown;
  Arabic_Text?: unknown; English_Text?: unknown; Grade?: unknown; Reference?: unknown; 'In-book reference'?: unknown; }
function cleanText(value: unknown): string | undefined { const text = str(value);
  if (!text) return undefined;
  return text.replace(/\\n/gu, ' ').replace(/\r?\n/gu, ' ').replace(/\s+/gu, ' ').trim() || undefined; }
function referenceKey(value: unknown): string | undefined { const text = str(value);
  return text ? /(?:^|[/:])(\d+[a-z]?)\/?$/iu.exec(text)?.[1]?.toLowerCase() : undefined; }
function pickRows(raw: unknown): unknown[] { if (Array.isArray(raw)) return raw;
  const record = asRecord(raw);
  if (!record) return [];
  for (const key of ['data', 'hadiths', 'rows', 'items']) if (Array.isArray(record[key])) return record[key] as unknown[];
  return []; }
const parseGrade = (value: unknown): HadithGrade | undefined => { const text = cleanText(value); return text ? plainGradeFromText(text) : undefined; };
export class HadithDatasetsProvider implements HadithProvider {
  readonly metadata: ProviderMetadata = { id: 'hadith-datasets', name: 'Hadith Datasets (Hugging Face)', kind: 'hadith', baseUrl: BASE, projectUrl: 'https://huggingface.co/datasets/meeAtif/hadith_datasets' };
  readonly capabilities: ProviderCapabilities = { arabicText: true, englishTranslation: true, multipleTranslations: false, collectionListing: true, rangeRetrieval: true, grading: true, metadata: true, directSourceUrls: true, search: false, wholeBookDownload: true };
  private readonly bookState: BookCache<Map<string, unknown>>;
  private readonly bookLoads = new Map<string, Promise<unknown>>();
  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, private readonly offline?: OfflineDatabaseStore, private readonly persistentCache?: PersistentJsonStore, private readonly smartDownload?: SmartDownloadHandler, idle?: ProviderIdleOptions) {
    this.bookState = new BookCache<Map<string, unknown>>(id => this.offline?.releaseCachedPart?.(`hadith-datasets:${id}`, 'book'), 2, idle); }
  private bookUrl(collectionId: string): string {
    return `${BASE}/${REVISION}/${encodeURIComponent(this.getCollection(collectionId).file)}`; }
  async listCollections(_ctx: FetchContext): Promise<CollectionDefinition[]> {
    return COLLECTIONS.map(({ id, name, providerId, author }) => normalizeHadithCollectionMetadata({ id, name, providerId, author })); }
  async listTranslations(_ctx: FetchContext): Promise<TranslationDefinition[]> { return [{ ...TRANSLATION }]; }
  async isRangeCached(references: readonly HadithReference[], _translationId: string): Promise<boolean> {
    for (const collectionId of new Set(references.map(reference => reference.collectionId))) {
      if (await isOfflineDatabaseInstalled(this.offline, `hadith-datasets:${collectionId}`)) continue;
      if (!this.cacheEnabled()) return false;
      if (this.bookState.books.has(collectionId)) continue;
      const persistent = await this.persistentCache?.get<unknown>(this.persistentKey(collectionId));
      if (persistent === null || persistent === undefined) return false; }
    return true; }
  hadithResourceUrl(reference: HadithReference, _translationId?: string): string | undefined {
    const collection = COLLECTIONS.find(item => item.id === reference.collectionId);
    return collection ? `${BASE}/${REVISION}/${encodeURIComponent(collection.file)}` : undefined; }
  async fetchHadith(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult> {
    const collection = this.getCollection(reference.collectionId);
    this.validateTranslation(translation);
    return this.parseFromBook(reference, collection, translation, await this.loadBook(collection.id, ctx)); }
  async fetchHadithRange(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult[]> {
    const end = reference.endHadithNumber ?? reference.hadithNumber;
    if (end === reference.hadithNumber) return [await this.fetchHadith(reference, translation, ctx)];
    const { start, end: rangeEnd } = numericHadithRange(reference, true);
    const collection = this.getCollection(reference.collectionId);
    this.validateTranslation(translation);
    if (!(await this.isRangeCached([reference], translation.id))) assertRangeSize(start, rangeEnd, 200, 'Hadith range');
    const data = await this.loadBook(collection.id, ctx), results: HadithResult[] = [];
    for (let number = start; number <= rangeEnd; number++) results.push(this.parseFromBook({ kind: 'hadith', collectionId: collection.id, hadithNumber: number }, collection, translation, data));
    return results; }
  private getCollection(id: string): CollectionDefinition & { file: string } { const collection = COLLECTIONS.find(item => item.id === id);
    if (!collection) throw new AppError('Unknown collection.', 'validation');
    return collection; }
  private validateTranslation(translation: TranslationDefinition): void {
    if (translation.providerId !== this.metadata.id || translation.id !== 'en') throw new AppError('Translation is not supported by Hadith Datasets.', 'validation'); }
  private persistentKey(collectionId: string): string { return `hadith-datasets:${DATASET_VERSION}:${collectionId}:book`; }
  sweepIdleBooks(now = this.bookState.now()): number { return this.bookState.sweep(now); }
  private indexBook(collectionId: string, data: unknown): Map<string, unknown> {
    const cached = this.bookState.cachedIndex(collectionId, data);
    if (cached) return cached;
    const index = new Map<string, unknown>();
    for (const value of pickRows(data)) { const key = referenceKey(asRecord(value)?.Reference);
      if (key && !index.has(key)) index.set(key, value); }
    this.bookState.rememberIndex(collectionId, data, index, index.size);
    return index; }
  private async loadBook(collectionId: string, ctx: FetchContext): Promise<unknown> { return loadWholeBook({
      id: collectionId, databaseId: `hadith-datasets:${collectionId}`, persistentKey: this.persistentKey(collectionId),
      cacheEnabled: this.cacheEnabled, offline: this.offline, persistentCache: this.persistentCache, smartDownload: this.smartDownload,
      state: this.bookState, loads: this.bookLoads,
      fetchOnline: async signal => (await this.http.getJson<unknown>(this.bookUrl(collectionId), signal)).json,
    }, ctx); }
  private parseFromBook(reference: HadithReference, collection: CollectionDefinition, translation: TranslationDefinition, data: unknown): HadithResult {
    const item = this.indexBook(collection.id, data).get(String(reference.hadithNumber).trim().toLowerCase());
    if (!item) throw new AppError(`Hadith ${reference.hadithNumber} was not found in ${collection.name}.`, 'parse');
    const record = asRecord(item) as DatasetRow | undefined;
    if (!record) throw new AppError(`Hadith ${reference.hadithNumber} was not found in ${collection.name}.`, 'parse');
    const grade = parseGrade(record.Grade);
    return { kind: 'hadith', reference, collectionName: collection.name,
      title: cleanText(record.Chapter_Title_English), arabic: cleanText(record.Arabic_Text), english: cleanText(record.English_Text),
      grades: grade ? [grade] : [],
      source: { providerId: this.metadata.id, providerName: this.metadata.name,
        sourceUrl: str(record.Reference) ?? `https://sunnah.com/${collection.id}:${encodeURIComponent(String(reference.hadithNumber))}`,
        retrievedAt: new Date().toISOString(), collectionId: collection.id, collectionName: collection.name, translationId: translation.id, translationName: translation.name, }, }; }
  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    return providerHealth(this.metadata.id, async () => (await this.http.getText('https://huggingface.co/api/datasets/meeAtif/hadith_datasets', ctx.signal)).status);
  } }
