import type { FetchContext, HadithProvider, ProviderHealth } from '../../domain/provider';
import type { CollectionDefinition, HadithReference, HadithResult, ProviderCapabilities, ProviderMetadata, TranslationDefinition } from '../../domain/models';
import type { OfflineDatabaseStore } from '../../domain/offline';
import type { HttpClient } from '../../core/http';
import { AppError, providerRecoveryMessage, withProviderRecoveryHint } from '../../core/errors';
import { makeCacheKey, MemoryCacheStore, SingleFlight, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { assertRangeSize } from '../../core/fetch';
import { estimatedBookBytes, idleTtlMs, isIdleSince, type ProviderIdleOptions } from '../../core/idle';
import { normalizeLanguageCode, sanitizeLanguageCode } from '../../core/languages';
import { parseHadithApiResponse, buildHadithApiBookIndex, parseHadithApiResponseFromIndex, type HadithApiBookIndex } from './parser';
import { HADITH_API_COLLECTIONS } from './collections';
import { normalizeHadithCollectionMetadata } from '../../core/catalog';
import { asRecord, cachedHadithRange, fetchHadithRangeBatches, numericHadithRange, providerHealth } from '../shared';
const BASE = 'https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1';
const EDITIONS_URL = `${BASE}/editions.min.json`;
const CATALOG_TTL_MS = 10 * 60 * 1000;
const BULK_EDITION_TIMEOUT_MS = 60_000;
const EDITION_LANGUAGE_CODES: Readonly<Record<string, string>> = {
  ara: 'ar', ben: 'bn', deu: 'de', eng: 'en', fra: 'fr', ind: 'id', per: 'fa', por: 'pt', rus: 'ru', spa: 'es', tam: 'ta', tur: 'tr', urd: 'ur',
};
const EDITION_LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  ara: 'Arabic', ben: 'Bengali', deu: 'German', eng: 'English', fra: 'French', ind: 'Indonesian', per: 'Persian', por: 'Portuguese', rus: 'Russian', spa: 'Spanish', tam: 'Tamil', tur: 'Turkish', urd: 'Urdu',
};
interface BookIndexEntry { readonly arabic: unknown; readonly english: unknown; readonly index: HadithApiBookIndex; lastUsed: number; readonly estimatedBytes: number; }
function isJsDelivrPackageSizeLimit(url: string, error: unknown): error is AppError {
  return /^https?:\/\/cdn\.jsdelivr\.net(?:\/|$)/iu.test(url) && error instanceof AppError && error.kind === 'http' && error.status === 403
    && /package size exceeded|configured limit|150\s*mb/iu.test(error.responseBody ?? ''); }
function languageCode(value: string, fallback: string): string {
  const normalized = normalizeLanguageCode(value);
  const code = sanitizeLanguageCode(normalized);
  if (code) return code;
  const map: Record<string, string> = { english: 'en', bengali: 'bn', french: 'fr', indonesian: 'id', russian: 'ru', turkish: 'tr', urdu: 'ur', persian: 'fa', tamil: 'ta' };
  return map[value.toLowerCase()] ?? fallback; }
function cancelledError(): AppError { return new AppError('Operation cancelled.', 'cancelled'); }
export class HadithApiProvider implements HadithProvider {
  readonly metadata: ProviderMetadata = { id: 'hadith-api', name: 'hadith-api', kind: 'hadith', baseUrl: BASE, projectUrl: 'https://github.com/fawazahmed0/hadith-api' };
  readonly capabilities: ProviderCapabilities = { arabicText: true, englishTranslation: true, multipleTranslations: true, collectionListing: true, rangeRetrieval: true, grading: true, metadata: true, directSourceUrls: true, search: false };
  private readonly cache: CacheStore;
  private readonly hadithLoads = new SingleFlight<HadithResult>();
  private collectionsCache: CollectionDefinition[] | null = null;
  private translationsCache: TranslationDefinition[] | null = null;
  private translationsCachedAt = 0;
  private readonly muslimReferenceLoads = new SingleFlight<Map<string, number>>();
  private muslimReferenceMap: Map<string, number> | null = null;
  private readonly bookIndexes = new Map<string, BookIndexEntry>();
  private readonly maxMemoryBooks = 2;
  private readonly idle: ProviderIdleOptions;
  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, private readonly offline?: OfflineDatabaseStore, cacheStore?: CacheStore, idle?: ProviderIdleOptions) {
    this.cache = cacheStore ?? new MemoryCacheStore();
    this.idle = idle ?? {}; }
  private now(): number { return this.idle.now?.() ?? Date.now(); }
  async listCollections(_ctx: FetchContext): Promise<CollectionDefinition[]> {
    if (!this.collectionsCache) this.collectionsCache = HADITH_API_COLLECTIONS.map(item => normalizeHadithCollectionMetadata(item));
    return this.collectionsCache.map(x => ({ ...x })); }
  private async installedTranslations(): Promise<TranslationDefinition[]> {
    const installed = await this.offline?.listInstalled() ?? [];
    const byId = new Map<string, TranslationDefinition>();
    for (const database of installed) {
      if (database.providerId !== this.metadata.id || database.kind !== 'hadith') continue;
      const match = /^hadith-api:[^:]+:([^:]+)$/u.exec(database.id);
      const id = match?.[1];
      if (!id || byId.has(id)) continue;
      const labelPart = database.label.includes(' — ') ? database.label.split(' — ').pop()?.trim() : undefined;
      const name = labelPart && labelPart !== database.label ? labelPart : EDITION_LANGUAGE_NAMES[id] ?? id;
      const code = EDITION_LANGUAGE_CODES[id] ?? sanitizeLanguageCode(normalizeLanguageCode(name)) ?? sanitizeLanguageCode(normalizeLanguageCode(id)) ?? id;
      byId.set(id, { id, language: code, name, providerId: this.metadata.id });
    }
    return [...byId.values()].sort((a, b) => (a.id === 'eng' ? 0 : 1) - (b.id === 'eng' ? 0 : 1) || a.name.localeCompare(b.name)); }
  async listTranslations(ctx: FetchContext): Promise<TranslationDefinition[]> {
    if (this.cacheEnabled() && this.translationsCache && Date.now() - this.translationsCachedAt < CATALOG_TTL_MS) return this.translationsCache.map(x => ({ ...x }));
    let raw;
    try { raw = await this.http.getJson<unknown>(EDITIONS_URL, ctx.signal); }
    catch (error) { if (error instanceof AppError && error.kind === 'cancelled') throw error;
      if (ctx.signal.aborted) throw error instanceof AppError ? error : cancelledError();
      const fallback = await this.installedTranslations();
      if (fallback.length) {
        if (this.cacheEnabled()) { this.translationsCache = fallback; this.translationsCachedAt = Date.now(); }
        return fallback.map(item => ({ ...item })); }
      throw error; }
    const byCode = new Map<string, string>();
    for (const value of Object.values(asRecord(raw.json) ?? {})) { const collection = asRecord(value)?.collection;
      if (!Array.isArray(collection)) continue;
      for (const entry of collection) { const item = asRecord(entry);
        if (!item) continue;
        const edition = typeof item.name === 'string' ? item.name : '';
        const language = typeof item.language === 'string' ? item.language.trim() : '';
        if (!edition || !language || /^Arabic$/iu.test(language)) continue;
        const code = edition.split('-')[0]?.trim().toLowerCase();
        if (code) byCode.set(code, language); } }
    const translations = [...byCode.entries()].sort(([aId, aLanguage], [bId, bLanguage]) => {
      const aEnglish = aId === 'eng' || /^english$/iu.test(aLanguage), bEnglish = bId === 'eng' || /^english$/iu.test(bLanguage);
      return aEnglish !== bEnglish ? (aEnglish ? -1 : 1) : aLanguage.localeCompare(bLanguage);
    }).map(([id, language]) => ({ id, language: languageCode(language, id), name: language, providerId: this.metadata.id }));
    if (!translations.some(t => t.id === 'eng' && t.language === 'en')) translations.unshift({ id: 'eng', language: 'en', name: 'English', providerId: this.metadata.id });
    if (this.cacheEnabled()) { this.translationsCache = translations; this.translationsCachedAt = Date.now(); }
    return translations.map(x => ({ ...x })); }
  async isRangeCached(references: readonly HadithReference[], translationId: string): Promise<boolean> {
    if (!this.cacheEnabled()) return false;
    return cachedHadithRange(this.cache, references, (reference, hadithNumber) => makeCacheKey({
      provider: this.metadata.id, collection: reference.collectionId, hadith: hadithNumber, referenceSystem: reference.referenceSystem ?? 'canonical', translation: translationId, })); }
  async fetchHadith(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult> {
    if (translation.providerId !== this.metadata.id) throw new AppError('Translation belongs to a different provider.', 'validation');
    const key = makeCacheKey({ provider: this.metadata.id, collection: reference.collectionId, hadith: reference.hadithNumber, referenceSystem: reference.referenceSystem ?? 'canonical', translation: translation.id });
    return this.hadithLoads.runWithSignal(key, ctx.signal, async signal => this.fetchHadithCore(reference, translation, { ...ctx, signal }, key)); }
  private async fetchHadithCore(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext, key: string): Promise<HadithResult> {
    let ar: { status: number; json: unknown; headers: Record<string, string> } | null = null;
    let en: { status: number; json: unknown; headers: Record<string, string> } | null = null;
    let collection: CollectionDefinition | undefined;
    let bookIndex: HadithApiBookIndex | undefined;
    let offlineArabic: unknown;
    let offlineTranslation: unknown;
    const offlineId = `hadith-api:${reference.collectionId}:${translation.id}`;
    offlineArabic = await this.offline?.getJson<unknown>(offlineId, 'arabic');
    offlineTranslation = await this.offline?.getJson<unknown>(offlineId, 'translation');
    if (offlineArabic != null && offlineTranslation != null) {
      ar = { status: 200, json: offlineArabic, headers: {} }; en = { status: 200, json: offlineTranslation, headers: {} };
      bookIndex = this.indexBook(offlineId, offlineArabic, offlineTranslation);
      collection = this.collectionsCache?.find(x => x.id === reference.collectionId) ?? HADITH_API_COLLECTIONS.find(x => x.id === reference.collectionId);
      collection = collection ? normalizeHadithCollectionMetadata(collection) : { id: reference.collectionId, name: reference.collectionId, providerId: this.metadata.id }; }
    if (!collection && this.cacheEnabled()) { const cached = await this.cache.get<HadithResult>(key); if (cached) return structuredClone(cached.value); }
    if (!collection) collection = (await this.listCollections(ctx)).find(x => x.id === reference.collectionId);
    if (!collection) throw new AppError('Unknown collection.', 'validation');
    const providerNumber = reference.collectionId === 'muslim' && reference.referenceSystem !== 'provider'
      ? await this.resolveMuslimProviderNumber(String(reference.hadithNumber), ctx.signal, [offlineTranslation, offlineArabic]) : reference.hadithNumber;
    const arabicEdition = collection.arabicEdition, englishEdition = `${translation.id}-${reference.collectionId}`;
    if (!ar || !en) { [ar, en] = await Promise.all([
        arabicEdition ? this.getEditionHadith(arabicEdition, providerNumber, ctx.signal) : Promise.resolve(null),
        englishEdition ? this.getEditionHadith(englishEdition, providerNumber, ctx.signal) : Promise.resolve(null), ]); }
    const result = bookIndex
      ? parseHadithApiResponseFromIndex(bookIndex, reference, collection.name, this.metadata.id, translation, providerNumber)
      : parseHadithApiResponse(ar?.json, en?.json, reference, collection.name, this.metadata.id, translation, providerNumber);
    if (!result.arabic && !result.english) throw new AppError(`Hadith ${reference.hadithNumber} was not found in ${collection.name}.`, 'parse');
    if (this.cacheEnabled()) await setCacheBestEffort(this.cache, { version: 1, key, storedAt: Date.now(), value: result });
    return result; }
  private releaseOfflineParts(id: string): void {
    try { this.offline?.releaseCachedPart?.(id, 'arabic'); this.offline?.releaseCachedPart?.(id, 'translation'); } catch { /* cleanup must not fail the caller */ }
  }
  private releaseBookIndex(id: string): void {
    this.bookIndexes.delete(id);
    this.releaseOfflineParts(id);
  }
  private indexBook(offlineId: string, arabicRaw: unknown, englishRaw: unknown): HadithApiBookIndex | undefined {
    if (!this.cacheEnabled()) {
      for (const id of [...this.bookIndexes.keys()]) this.releaseBookIndex(id);
      return buildHadithApiBookIndex(arabicRaw, englishRaw);
    }
    const existing = this.bookIndexes.get(offlineId);
    if (existing && existing.arabic === arabicRaw && existing.english === englishRaw) {
      const ttl = idleTtlMs(this.idle);
      if (ttl > 0 && isIdleSince(existing.lastUsed, this.now(), ttl)) this.releaseBookIndex(offlineId);
      else {
        this.bookIndexes.delete(offlineId); this.bookIndexes.set(offlineId, existing);
        existing.lastUsed = this.now();
        return existing.index; }
    }
    const index = buildHadithApiBookIndex(arabicRaw, englishRaw);
    if (!index) { this.releaseBookIndex(offlineId); return undefined; }
    if (existing) this.releaseOfflineParts(offlineId);
    this.bookIndexes.delete(offlineId);
    this.bookIndexes.set(offlineId, { arabic: arabicRaw, english: englishRaw, index, lastUsed: this.now(), estimatedBytes: estimatedBookBytes(Math.max(index.arabic.size, index.english.size)) });
    while (this.bookIndexes.size > this.maxMemoryBooks) { const oldest = this.bookIndexes.keys().next().value;
      if (oldest === undefined) break;
      this.releaseBookIndex(oldest); }
    return index; }
  sweepIdleBooks(now = this.now()): number {
    if (!this.cacheEnabled()) { this.muslimReferenceMap = null; for (const id of [...this.bookIndexes.keys()]) this.releaseBookIndex(id); return 0; }
    const ttl = idleTtlMs(this.idle), minBytes = Math.max(0, this.idle.minEstimatedBytes ?? 0);
    if (!(ttl > 0)) return 0;
    let freed = 0;
    for (const [id, entry] of [...this.bookIndexes]) {
      if (!isIdleSince(entry.lastUsed, now, ttl) || entry.estimatedBytes < minBytes) continue;
      this.releaseBookIndex(id); freed++; }
    return freed; }
  private async resolveMuslimProviderNumber(canonical: string, signal: AbortSignal, offlineSources: readonly unknown[] = []): Promise<number> {
    const key = canonical.trim().toLowerCase();
    let map = this.cacheEnabled() ? this.muslimReferenceMap : null;
    if (!map) {
      map = await this.muslimReferenceLoads.runWithSignal('muslim-reference-index', signal, async sharedSignal => {
        if (this.cacheEnabled() && this.muslimReferenceMap) return this.muslimReferenceMap;
        const index = await this.createMuslimReferenceIndex(sharedSignal, offlineSources);
        this.muslimReferenceMap = index;
        return index;
      });
    }
    const id = map.get(key);
    if (id === undefined) throw new AppError(`Canonical Sahih Muslim reference ${canonical} was not found.`, 'parse');
    return id; }
  private buildMuslimMap(raw: unknown): Map<string, number> {
    const root = asRecord(raw) as { hadiths?: unknown[] } | undefined ?? {};
    const index = new Map<string, number>();
    for (const value of root.hadiths ?? []) {
      const item = asRecord(value) as { hadithnumber?: unknown; arabicnumber?: unknown } | undefined;
      if (!item) continue;
      const hadithNumber = typeof item.hadithnumber === 'number' && Number.isFinite(item.hadithnumber) ? item.hadithnumber
        : typeof item.hadithnumber === 'string' && /^\d+$/u.test(item.hadithnumber.trim()) ? Number(item.hadithnumber.trim()) : undefined;
      const arabicNumber = typeof item.arabicnumber === 'number' && Number.isFinite(item.arabicnumber) ? String(item.arabicnumber)
        : typeof item.arabicnumber === 'string' ? item.arabicnumber : undefined;
      if (hadithNumber === undefined || arabicNumber === undefined) continue;
      const match = /^(\d+)(?:\.(\d+))?$/u.exec(arabicNumber.trim());
      if (!match) continue;
      const suffix = match[2] ? String.fromCharCode(96 + Number(match[2])) : '';
      if (suffix && (suffix < 'a' || suffix > 'z')) continue;
      index.set(`${match[1]}${suffix}`, hadithNumber); }
    return index; }
  private async createMuslimReferenceIndex(signal: AbortSignal, offlineSources: readonly unknown[] = []): Promise<Map<string, number>> {
    const index = new Map<string, number>();
    const sources = offlineSources.filter(source => source != null);
    for (const source of sources) for (const [key, value] of this.buildMuslimMap(source)) if (!index.has(key)) index.set(key, value);
    if (!sources.length) {
      const raw = await this.getMuslimReferenceEdition(signal);
      for (const [key, value] of this.buildMuslimMap(raw)) if (!index.has(key)) index.set(key, value); }
    if (!index.size) throw new AppError('Sahih Muslim reference metadata was empty.', 'parse');
    return index; }
  private async getMuslimReferenceEdition(signal: AbortSignal): Promise<unknown> {
    const urls = [`${BASE}/editions/eng-muslim.min.json`, 'https://raw.githubusercontent.com/fawazahmed0/hadith-api/1/editions/eng-muslim.min.json'];
    let lastError: unknown;
    for (const url of urls) { try { return (await this.http.getJson<unknown>(url, signal, { timeoutMs: BULK_EDITION_TIMEOUT_MS })).json; }
      catch (error) { lastError = error;
        if (signal.aborted) throw error;
        if (error instanceof AppError && error.kind === 'http' && ![403, 404, 500, 502, 503].includes(error.status ?? 0)) throw error; } }
    if (lastError instanceof AppError) throw withProviderRecoveryHint(lastError);
    throw lastError instanceof Error ? lastError : new AppError('Could not load Sahih Muslim reference metadata.', 'network'); }
  hadithResourceUrl(reference: HadithReference, translationId = 'eng'): string | undefined {
    if (reference.hadithNumber === undefined || reference.hadithNumber === null) return undefined;
    const edition = `${translationId}-${reference.collectionId}`;
    if (reference.collectionId === 'muslim' && reference.referenceSystem !== 'provider') {
      const mapped = this.muslimReferenceMap?.get(String(reference.hadithNumber).trim().toLowerCase());
      if (mapped === undefined) return undefined;
      return `${BASE}/editions/${encodeURIComponent(edition)}/${encodeURIComponent(String(mapped))}.min.json`; }
    return `${BASE}/editions/${encodeURIComponent(edition)}/${encodeURIComponent(String(reference.hadithNumber))}.min.json`; }
  private async hasOfflineEdition(collectionId: string, translationId: string): Promise<boolean> {
    const store = this.offline;
    if (!store) return false;
    const databaseId = `hadith-api:${collectionId}:${translationId}`;
    try {
      if (store.has) return await store.has(databaseId);
      if (store.installedIds) return (await store.installedIds()).has(databaseId);
      const installed = await store.listInstalled();
      if (installed.some(item => item.providerId === this.metadata.id && item.id === databaseId)) return true;
      const [arabic, translation] = await Promise.all([store.getJson<unknown>(databaseId, 'arabic'), store.getJson<unknown>(databaseId, 'translation')]);
      return arabic != null && translation != null;
    } catch { return false; } }
  async fetchHadithRange(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult[]> {
    const end = reference.endHadithNumber ?? reference.hadithNumber;
    if (end === reference.hadithNumber) return [await this.fetchHadith(reference, translation, ctx)];
    const { start, end: rangeEnd } = numericHadithRange(reference, true);
    const local = (await this.isRangeCached([reference], translation.id)) || (await this.hasOfflineEdition(reference.collectionId, translation.id));
    if (!local) assertRangeSize(start, rangeEnd, 200, 'Hadith range');
    return fetchHadithRangeBatches(this, reference, translation, ctx, true); }
  private async getEditionHadith(edition: string, hadithNumber: number | string, signal: AbortSignal) {
    const resourcePath = `${edition}/${encodeURIComponent(String(hadithNumber))}`;
    const urls = [ [`${BASE}/editions/${resourcePath}.min.json`, `${BASE}/editions/${resourcePath}.json`],
      [`https://raw.githubusercontent.com/fawazahmed0/hadith-api/1/editions/${resourcePath}.min.json`, `https://raw.githubusercontent.com/fawazahmed0/hadith-api/1/editions/${resourcePath}.json`],
    ];
    let lastError: unknown;
    for (const group of urls) { for (const url of group) { if (signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
        try { return await this.http.getJson<unknown>(url, signal); }
        catch (error) { lastError = error;
          if (signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
          if (isJsDelivrPackageSizeLimit(url, error)) return this.getEditionHadithFromGithubRaw(resourcePath, signal, error);
          if (error instanceof AppError) { if (error.kind === 'cancelled') throw error;
            if (error.kind === 'http' && [401, 403, 429].includes(error.status ?? 0)) throw error; } } } }
    if (lastError instanceof AppError) throw withProviderRecoveryHint(lastError);
    if (lastError) throw lastError instanceof Error ? lastError : new AppError('Hadith API could not return the requested Hadith.', 'network');
    throw new AppError('Hadith API could not return the requested Hadith.', 'network'); }
  private async getEditionHadithFromGithubRaw(resourcePath: string, signal: AbortSignal, sizeLimitError: AppError) { const urls = [
      `https://github.com/fawazahmed0/hadith-api/raw/1/editions/${resourcePath}.min.json`,
      `https://github.com/fawazahmed0/hadith-api/raw/1/editions/${resourcePath}.json`,
      `https://raw.githubusercontent.com/fawazahmed0/hadith-api/1/editions/${resourcePath}.min.json`,
      `https://raw.githubusercontent.com/fawazahmed0/hadith-api/1/editions/${resourcePath}.json`,
    ];
    let lastError: unknown = sizeLimitError;
    for (const url of urls) { if (signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
      try { return await this.http.getJson<unknown>(url, signal); }
      catch (error) { lastError = error;
        if (signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
        if (error instanceof AppError && error.kind === 'cancelled') throw error; } }
    throw new AppError(providerRecoveryMessage(`hadith-api could not load ${resourcePath} because jsDelivr's 150 MB package limit blocked the CDN, and the GitHub raw mirrors did not have it.`), 'http', 403, { cause: lastError }); }
  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    return providerHealth(this.metadata.id, async () => (await this.http.getJson<unknown>(`${BASE}/editions/eng-bukhari/1.min.json`, ctx.signal)).status); } }