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
function referenceNumber(value: unknown): number | string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) return /^\d+$/u.test(value.trim()) ? Number(value.trim()) : value.trim();
  return undefined; }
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
    const key = makeCacheKey({ provider: this.metadata.id, collection: reference.collectionId, hadith: reference.hadithNumber });
    return this.loads.run(key, async () => {
      if (this.cacheEnabled()) { const cached = await this.cache.get<HadithResult>(key); if (cached) return structuredClone(cached.value); }
      const result = reference.collectionId === 'nasai'
        ? await this.fetchNasaiFallback(reference, ctx)
        : this.parse((await this.http.getJson<unknown>(`${BASE}/${encodeURIComponent(reference.collectionId)}/${encodeURIComponent(String(reference.hadithNumber))}`, ctx.signal)).json, reference);
      if (this.cacheEnabled()) await setCacheBestEffort(this.cache, { version: 1, key, storedAt: Date.now(), value: result });
      return result; }); }
  private async fetchNasaiFallback(reference: HadithReference, ctx: FetchContext): Promise<HadithResult> {
    const url = `https://raw.githubusercontent.com/fawazahmed0/hadith-api/1/editions/eng-nasai/${encodeURIComponent(String(reference.hadithNumber))}.min.json`;
    let json: unknown;
    try { json = (await this.http.getJson<unknown>(url, ctx.signal)).json; }
    catch (error) { throw error instanceof AppError ? withProviderRecoveryHint(error) : error; }
    if (!isRecord(json)) throw new AppError(`Hadith ${reference.hadithNumber} was not found in Sunan An-Nasa'i.`, 'parse');
    const target = String(reference.hadithNumber).trim().toLowerCase();
    const item = ((json.hadiths as unknown[] | undefined) ?? []).find(value => { const record = asRecord(value);
      return Boolean(record) && (scalarText(record?.hadithnumber) ?? '').trim().toLowerCase() === target;
    }) as { hadithnumber?: unknown; text?: unknown } | undefined;
    const english = clean(item?.text);
    if (!english) throw new AppError(`Hadith ${reference.hadithNumber} was not found in Sunan An-Nasa'i.`, 'parse');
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
    if (!COLLECTIONS.some(item => item.id === reference.collectionId)) throw new AppError('Unknown collection.', 'validation'); }
  private parse(raw: unknown, reference: HadithReference): HadithResult {
    if (!raw || typeof raw !== 'object') throw new AppError(`Hadith ${reference.hadithNumber} was not found.`, 'parse');
    const item = raw as PagesRecord, collection = COLLECTIONS.find(value => value.id === reference.collectionId)!;
    const resolved = referenceNumber(item.id), resolvedReference = resolved === undefined ? reference : { ...reference, hadithNumber: resolved };
    const english = clean(item.hadith_english);
    if (!english) throw new AppError(`Hadith ${reference.hadithNumber} was not found in ${collection.name}.`, 'parse');
    return { kind: 'hadith', reference: resolvedReference, collectionName: collection.name,
      title: clean(item.chapterName), englishIsnad: clean(item.header), english, grades: [],
      source: sourceFor(this.metadata, `${BASE}/${encodeURIComponent(reference.collectionId)}/${encodeURIComponent(String(reference.hadithNumber))}`, {
        collectionId: collection.id, collectionName: collection.name, translationId: TRANSLATION.id, translationName: TRANSLATION.name, }), }; }
  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    return providerHealth(this.metadata.id, async () => (await this.http.getJson<unknown>(`${BASE}/bukhari/1`, ctx.signal)).status); } }
