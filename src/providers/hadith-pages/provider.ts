import type { FetchContext, HadithProvider, ProviderHealth } from '../../domain/provider';
import type { CollectionDefinition, HadithReference, HadithResult, ProviderCapabilities, ProviderMetadata, TranslationDefinition } from '../../domain/models';
import type { HttpClient } from '../../core/http';
import { AppError, withProviderRecoveryHint } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { assertRangeSize } from '../../core/fetch';
import { normalizeHadithCollectionMetadata } from '../../core/catalog';
import { asRecord, cachedHadithRange, fetchHadithRangeBatches, isRecord, numericHadithRange, providerHealth, scalarText, sourceFor, str } from '../shared';
const BASE = 'https://hadithapi.pages.dev/api';
const TRANSLATION: TranslationDefinition = { id: 'en', language: 'en', name: 'English', providerId: 'hadith-pages' };
const COLLECTIONS: readonly CollectionDefinition[] = [
  { id: 'bukhari', name: 'Sahih Al-Bukhari', providerId: 'hadith-pages', author: 'Imam Muhammad Ibn Ismail Al-Bukhari' },
  { id: 'muslim', name: 'Sahih Muslim', providerId: 'hadith-pages', author: 'Imam Muslim Ibn Al-Hajjaj Al-Naysaburi' },
  { id: 'abudawud', name: 'Sunan Abi Dawud', providerId: 'hadith-pages', author: 'Imam Sulayman Ibn Al-Ashath Abu Dawud Al-Sijistani' },
  { id: 'tirmidhi', name: "Jami' At-Tirmidhi", providerId: 'hadith-pages', author: 'Imam Abu Isa Muhammad Ibn Isa At-Tirmidhi' },
  { id: 'nasai', name: "Sunan An-Nasa'i", providerId: 'hadith-pages', author: "Imam Ahmad Ibn Shu'ayb An-Nasa'i" },
  { id: 'ibnmajah', name: 'Sunan Ibn Majah', providerId: 'hadith-pages', author: 'Imam Muhammad Ibn Yazid Ibn Majah Al-Qazwini' }, ];
interface PagesRecord { id?: unknown; header?: unknown; hadith_english?: unknown; refno?: unknown; book?: unknown; bookName?: unknown; chapterName?: unknown; }
const clean = (value: unknown): string | undefined => { const text = str(value); return text ? text.replace(/\s+/gu, ' ').trim() : undefined; };
function numericReferenceValue(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return typeof value === 'string' && /^\d+$/u.test(value.trim()) ? Number(value.trim()) : undefined; }
function notFound(reference: HadithReference, collection: Pick<CollectionDefinition, 'name'>, cause?: unknown): AppError {
  return new AppError(`Hadith ${reference.hadithNumber} was not found in ${collection.name}.`, 'parse', undefined, cause === undefined ? undefined : { cause }); }
function mapHttpError(error: unknown, reference: HadithReference, collection: Pick<CollectionDefinition, 'name'>): unknown {
  if (!(error instanceof AppError) || error.kind !== 'http' || error.status !== 400) return error;
  const detail = error.responseBody?.trim();
  const message = detail
    ? `Hadith ${reference.hadithNumber} was not found in ${collection.name}: ${detail.slice(0, 300)}`
    : `Hadith ${reference.hadithNumber} was not found in ${collection.name}.`;
  const mapped = new AppError(message, 'parse', 400, { cause: error });
  if (error.responseBody !== undefined) mapped.responseBody = error.responseBody;
  return mapped; }
export class HadithPagesProvider implements HadithProvider {
  readonly metadata: ProviderMetadata = { id: 'hadith-pages', name: 'Hadith API (pages.dev)', kind: 'hadith', baseUrl: BASE, projectUrl: 'https://hadithapi.pages.dev' };
  readonly capabilities: ProviderCapabilities = { arabicText: false, englishTranslation: true, multipleTranslations: false, collectionListing: true, rangeRetrieval: true, grading: false, metadata: true, directSourceUrls: true, search: true };
  private readonly cache: CacheStore;
  private readonly loads = new SingleFlight<HadithResult>();
  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, cacheStore?: CacheStore) { this.cache = cacheStore ?? new MemoryCacheStore(); }
  async listCollections(_ctx: FetchContext): Promise<CollectionDefinition[]> { return COLLECTIONS.map(item => normalizeHadithCollectionMetadata(item)); }
  async listTranslations(_ctx: FetchContext): Promise<TranslationDefinition[]> { return [{ ...TRANSLATION }]; }
  async isRangeCached(references: readonly HadithReference[], _translationId: string): Promise<boolean> {
    if (!this.cacheEnabled()) return false;
    return cachedHadithRange(this.cache, references, (reference, hadithNumber) => makeCacheKey({ provider: this.metadata.id, collection: reference.collectionId, hadith: hadithNumber })); }
  hadithResourceUrl(reference: HadithReference): string | undefined {
    if (reference.hadithNumber === undefined || reference.hadithNumber === null) return undefined;
    const number = encodeURIComponent(String(reference.hadithNumber));
    return reference.collectionId === 'nasai'
      ? `https://raw.githubusercontent.com/fawazahmed0/hadith-api/1/editions/eng-nasai/${number}.min.json`
      : `${BASE}/${encodeURIComponent(reference.collectionId)}/${number}`; }
  async fetchHadith(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult> {
    this.validate(reference, translation);
    const collection = COLLECTIONS.find(value => value.id === reference.collectionId)!;
    const key = makeCacheKey({ provider: this.metadata.id, collection: reference.collectionId, hadith: reference.hadithNumber });
    return this.loads.runWithSignal(key, ctx.signal, async signal => {
      const taskCtx: FetchContext = { ...ctx, signal };
      if (this.cacheEnabled()) { const cached = await this.cache.get<HadithResult>(key); if (cached) return structuredClone(cached.value); }
      let result: HadithResult;
      try {
        result = reference.collectionId === 'nasai'
          ? await this.fetchNasaiFallback(reference, taskCtx)
          : this.parse((await this.http.getJson<unknown>(`${BASE}/${encodeURIComponent(reference.collectionId)}/${encodeURIComponent(String(reference.hadithNumber))}`, signal)).json, reference);
      } catch (error) {
        const mapped = mapHttpError(error, reference, collection);
        if (mapped !== error) throw mapped;
        throw error;
      }
      if (this.cacheEnabled()) await setCacheBestEffort(this.cache, { version: 1, key, storedAt: Date.now(), value: result });
      return result; }); }
  private async fetchNasaiFallback(reference: HadithReference, ctx: FetchContext): Promise<HadithResult> {
    const url = `https://raw.githubusercontent.com/fawazahmed0/hadith-api/1/editions/eng-nasai/${encodeURIComponent(String(reference.hadithNumber))}.min.json`;
    let json: unknown;
    try { json = (await this.http.getJson<unknown>(url, ctx.signal)).json; }
    catch (error) {
      const collection = COLLECTIONS.find(value => value.id === 'nasai')!;
      const mapped = mapHttpError(error, reference, collection);
      if (mapped !== error) throw mapped;
      throw error instanceof AppError ? withProviderRecoveryHint(error) : error; }
    if (!isRecord(json)) throw notFound(reference, COLLECTIONS.find(value => value.id === 'nasai')!);
    const target = String(reference.hadithNumber).trim().toLowerCase();
    const item = ((json.hadiths as unknown[] | undefined) ?? []).find(value => { const record = asRecord(value);
      return Boolean(record) && (scalarText(record?.hadithnumber) ?? '').trim().toLowerCase() === target;
    }) as { hadithnumber?: unknown; text?: unknown } | undefined;
    const english = clean(item?.text);
    if (!english) throw notFound(reference, COLLECTIONS.find(value => value.id === 'nasai')!);
    const collection = COLLECTIONS.find(value => value.id === 'nasai')!;
    return { kind: 'hadith', reference, collectionName: collection.name, english, grades: [],
      source: sourceFor(this.metadata, url, { collectionId: collection.id, collectionName: collection.name, translationId: TRANSLATION.id, translationName: TRANSLATION.name }), }; }
  async fetchHadithRange(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult[]> {
    const end = reference.endHadithNumber ?? reference.hadithNumber;
    if (end === reference.hadithNumber) return [await this.fetchHadith(reference, translation, ctx)];
    const { start, end: rangeEnd } = numericHadithRange(reference, true);
    if (!(await this.isRangeCached([reference], translation.id))) assertRangeSize(start, rangeEnd, 200, 'Hadith range');
    return fetchHadithRangeBatches(this, reference, translation, ctx); }
  private validate(reference: HadithReference, translation: TranslationDefinition): void {
    if (translation.providerId !== this.metadata.id || translation.id !== 'en') throw new AppError('Translation is not supported by Hadith API (pages.dev).', 'validation');
    if (!COLLECTIONS.some(item => item.id === reference.collectionId)) throw new AppError('Unknown collection.', 'validation');
    if (numericReferenceValue(reference.hadithNumber) === undefined) throw new AppError(`Hadith API (pages.dev) does not support lettered or non-numeric references such as ${reference.collectionId}:${reference.hadithNumber}. Only numeric Hadith numbers are available.`, 'parse'); }
  private parse(raw: unknown, reference: HadithReference): HadithResult {
    if (!raw || typeof raw !== 'object') throw new AppError(`Hadith ${reference.hadithNumber} was not found.`, 'parse');
    const item = raw as PagesRecord, collection = COLLECTIONS.find(value => value.id === reference.collectionId)!;
    const requested = numericReferenceValue(reference.hadithNumber);
    if (item.id !== undefined && item.id !== null) {
      const returned = numericReferenceValue(item.id);
      if (requested === undefined || returned === undefined || returned !== requested) {
        throw new AppError(`Hadith ${reference.hadithNumber} was not found in ${collection.name}: the provider returned Hadith ${scalarText(item.id) ?? 'with an unexpected id'} instead.`, 'parse'); } }
    const english = clean(item.hadith_english);
    if (!english) throw new AppError(`Hadith ${reference.hadithNumber} was not found in ${collection.name}.`, 'parse');
    return { kind: 'hadith', reference, collectionName: collection.name,
      title: clean(item.chapterName), englishIsnad: clean(item.header), english, grades: [],
      source: sourceFor(this.metadata, `${BASE}/${encodeURIComponent(reference.collectionId)}/${encodeURIComponent(String(reference.hadithNumber))}`, {
        collectionId: collection.id, collectionName: collection.name, translationId: TRANSLATION.id, translationName: TRANSLATION.name, }), }; }
  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    return providerHealth(this.metadata.id, async () => (await this.http.getJson<unknown>(`${BASE}/bukhari/1`, ctx.signal)).status); } }