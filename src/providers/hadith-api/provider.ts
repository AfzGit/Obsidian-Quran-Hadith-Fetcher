import type { FetchContext, HadithProvider, ProviderHealth } from '../../domain/provider';
import type { CollectionDefinition, HadithReference, HadithResult, ProviderCapabilities, ProviderMetadata, TranslationDefinition } from '../../domain/models';
import type { OfflineDatabaseStore } from '../../domain/offline';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { makeCacheKey, MemoryCacheStore, SingleFlight, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { assertRangeSize } from '../../core/fetch';
import { parseHadithApiResponse, buildHadithApiBookIndex, parseHadithApiResponseFromIndex } from './parser';
import type { HadithApiBookIndex } from './parser';
import { HADITH_API_COLLECTIONS } from './collections';
import { normalizeHadithCollectionMetadata } from '../../core/catalog';
import { expandHadithReferenceNumbers } from '../../core/hadith-references';

const BASE = 'https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1';
const EDITIONS_URL = `${BASE}/editions.min.json`;
const CATALOG_TTL_MS = 10 * 60 * 1000;

/**
 * jsDelivr refuses packages over 150 MB with a 403. The body is the only way to
 * distinguish that CDN limit from a genuine authorization failure, and it is the
 * one 403 that a GitHub mirror can resolve.
 */
function isJsDelivrPackageSizeLimit(url:string,error:unknown):error is AppError {
  if(!/^https?:\/\/cdn\.jsdelivr\.net(?:\/|$)/iu.test(url)) return false;
  if(!(error instanceof AppError) || error.kind!=='http' || error.status!==403) return false;
  return /package size exceeded|configured limit|150\s*mb/iu.test(error.responseBody ?? '');
}

function languageCode(value:string, fallback:string):string {
  const map:Record<string,string>={english:'en',bengali:'bn',french:'fr',indonesian:'id',russian:'ru',turkish:'tr',urdu:'ur',persian:'fa'};
  return map[value.toLowerCase()] ?? fallback;
}

// Hadith API uses targeted `/edition/hadith` retrieval. Ranges are therefore a set
// of individual lookups, but offline/cache hits are removed first so a range never
// causes unnecessary network requests for data already stored locally.
/**
 * hadith-api adapter. Some collections expose Arabic and translations separately, so
 * this layer coordinates those resources before the parser returns one HadithResult.
 */
export class HadithApiProvider implements HadithProvider {
  readonly metadata: ProviderMetadata = { id: 'hadith-api', name: 'hadith-api', kind: 'hadith', baseUrl: BASE, projectUrl:'https://github.com/fawazahmed0/hadith-api' };
  readonly capabilities: ProviderCapabilities = { arabicText: true, englishTranslation: true, multipleTranslations: true, collectionListing: true, rangeRetrieval: true, grading: true, metadata: true, directSourceUrls: true, search: false };
  private readonly cache: CacheStore;
  private readonly hadithLoads = new SingleFlight<HadithResult>();
  private collectionsCache: CollectionDefinition[] | null = null;
  private translationsCache: TranslationDefinition[] | null = null;
  private translationsCachedAt = 0;
  private muslimReferenceIndex: Promise<Map<string,number>> | null = null;
  private readonly bookIndexes = new Map<string, { arabic: unknown; english: unknown; index: HadithApiBookIndex }>();
  private readonly maxMemoryBooks = 2;
  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, private readonly offline?: OfflineDatabaseStore, cacheStore?: CacheStore) { this.cache = cacheStore ?? new MemoryCacheStore(); }

  async listCollections(_ctx: FetchContext): Promise<CollectionDefinition[]> {
    if (!this.collectionsCache) {
      this.collectionsCache = HADITH_API_COLLECTIONS.map(item => normalizeHadithCollectionMetadata(item));
    }
    return this.collectionsCache.map(x=>({...x}));
  }

  async listTranslations(ctx: FetchContext): Promise<TranslationDefinition[]> {
    if (this.translationsCache && Date.now() - this.translationsCachedAt < CATALOG_TTL_MS) return this.translationsCache.map(x=>({...x}));
    let raw;
    try {
      raw=await this.http.getJson<unknown>(EDITIONS_URL,ctx.signal);
    } catch (error) {
      // A cancellation is not an outage; never hide it behind installed data.
      if(error instanceof AppError && error.kind==='cancelled') throw error;
      if(ctx.signal.aborted) throw error;
      const installed=await this.offline?.listInstalled() ?? [];
      if(installed.some(item=>item.providerId===this.metadata.id && item.id.endsWith(':eng'))){
        const fallback:TranslationDefinition={id:'eng',language:'en',name:'English',providerId:this.metadata.id};
        this.translationsCache=[fallback];
        this.translationsCachedAt=Date.now();
        return [{...fallback}];
      }
      throw error;
    }
    const root=raw.json && typeof raw.json==='object' ? raw.json as Record<string,unknown> : {};
    const byCode=new Map<string,string>();
    for(const value of Object.values(root)){
      if(!value || typeof value!=='object') continue;
      const collection=(value as Record<string,unknown>).collection;
      if(!Array.isArray(collection)) continue;
      for(const entry of collection){
        if(!entry || typeof entry!=='object') continue;
        const item=entry as Record<string,unknown>;
        const edition=typeof item.name==='string'?item.name:'';
        const language=typeof item.language==='string'?item.language.trim():'';
        if(!edition || !language || /^Arabic$/iu.test(language)) continue;
        const code=edition.split('-')[0]?.trim().toLowerCase();
        if(code) byCode.set(code,language);
      }
    }
    const translations=[...byCode.entries()]
      .sort(([aId,aLanguage],[bId,bLanguage])=>{
        const aEnglish=aId==='eng' || /^english$/iu.test(aLanguage);
        const bEnglish=bId==='eng' || /^english$/iu.test(bLanguage);
        if(aEnglish!==bEnglish) return aEnglish ? -1 : 1;
        return aLanguage.localeCompare(bLanguage);
      })
      .map(([id,language])=>({id,language:languageCode(language,id),name:language,providerId:this.metadata.id}));
    if(!translations.some(t=>t.id==='eng' && t.language==='en')) translations.unshift({id:'eng',language:'en',name:'English',providerId:this.metadata.id});
    this.translationsCache=translations;
    this.translationsCachedAt=Date.now();
    return translations.map(x=>({...x}));
  }

  /** Per-Hadith runtime cache hits require no network requests. */
  async isRangeCached(references:readonly HadithReference[],translationId:string):Promise<boolean>{
    if(!this.cacheEnabled()) return false;
    for(const reference of references){
      for(const hadithNumber of expandHadithReferenceNumbers(reference)){
        const key=makeCacheKey({provider:this.metadata.id,collection:reference.collectionId,hadith:hadithNumber,referenceSystem:reference.referenceSystem ?? 'canonical',translation:translationId});
        if(!(await this.cache.get(key))) return false;
      }
    }
    return true;
  }

  async fetchHadith(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult> {
    if(translation.providerId!==this.metadata.id) throw new AppError('Translation belongs to a different provider.','validation');
    const key = makeCacheKey({ provider: this.metadata.id, collection: reference.collectionId, hadith: reference.hadithNumber, referenceSystem:reference.referenceSystem ?? 'canonical', translation: translation.id });
    return this.hadithLoads.run(key, async()=>this.fetchHadithCore(reference, translation, ctx, key));
  }

  private async fetchHadithCore(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext, key: string): Promise<HadithResult> {
    let ar = null; let en = null;
    let collection: CollectionDefinition | undefined;
    let bookIndex: HadithApiBookIndex | undefined;

    // Installed offline data has priority over both runtime cache and network.
    if(translation.id==='eng') {
      const offlineId=`hadith-api:${reference.collectionId}:eng`;
      const offlineArabic = await this.offline?.getJson<unknown>(offlineId,'arabic');
      const offlineEnglish = await this.offline?.getJson<unknown>(offlineId,'translation');
      if(offlineArabic != null && offlineEnglish != null) {
        ar={status:200,json:offlineArabic,headers:{}};
        en={status:200,json:offlineEnglish,headers:{}};
        // Flatten both parts once per installed book; ranges reuse this index.
        bookIndex=this.indexBook(offlineId, offlineArabic, offlineEnglish);
        collection=this.collectionsCache?.find(x=>x.id===reference.collectionId) ?? HADITH_API_COLLECTIONS.find(x=>x.id===reference.collectionId);
        collection=collection ? normalizeHadithCollectionMetadata(collection) : {id:reference.collectionId,name:reference.collectionId,providerId:this.metadata.id};
      }
    }

    if(!collection && this.cacheEnabled()) {
      const cached = await this.cache.get<HadithResult>(key);
      if(cached) return structuredClone(cached.value);
    }

    if(!collection) {
      const collections = await this.listCollections(ctx);
      collection = collections.find(x => x.id === reference.collectionId);
    }
    if (!collection) throw new AppError('Unknown collection.', 'validation');

    // Fawaz's top-level Muslim numbers are an internal sequence.  Apply the
    // canonical-reference crosswalk for bare numbers as well as lettered ones:
    // e.g. canonical Muslim 203 is provider record 500, not record 203.
    const providerNumber = reference.collectionId === 'muslim' && reference.referenceSystem !== 'provider'
      ? await this.resolveMuslimProviderNumber(String(reference.hadithNumber), ctx.signal, en?.json)
      : reference.hadithNumber;
    const arabicEdition = collection.arabicEdition;
    const englishEdition = `${translation.id}-${reference.collectionId}`;
    if(!ar || !en) {
      [ar,en] = await Promise.all([
        arabicEdition ? this.getEditionHadith(arabicEdition, providerNumber, ctx.signal) : Promise.resolve(null),
        englishEdition ? this.getEditionHadith(englishEdition, providerNumber, ctx.signal) : Promise.resolve(null),
      ]);
    }
    const result = bookIndex
      ? parseHadithApiResponseFromIndex(bookIndex, reference, collection.name, this.metadata.id, translation, providerNumber)
      : parseHadithApiResponse(ar?.json, en?.json, reference, collection.name, this.metadata.id, translation, providerNumber);
    if (!result.arabic && !result.english) throw new AppError(`Hadith ${reference.hadithNumber} was not found in ${collection.name}.`, 'parse');
    if (this.cacheEnabled()) await setCacheBestEffort(this.cache, { version: 1, key, storedAt: Date.now(), value: result });
    return result;
  }

  /**
   * Build or reuse the installed-book index. Both part objects must match: a
   * reinstall replaces them, which naturally invalidates the index. Building is
   * synchronous, so the identity check and the store are atomic.
   */
  private indexBook(offlineId: string, arabicRaw: unknown, englishRaw: unknown): HadithApiBookIndex | undefined {
    const existing = this.bookIndexes.get(offlineId);
    if (existing && existing.arabic === arabicRaw && existing.english === englishRaw) {
      this.bookIndexes.delete(offlineId);
      this.bookIndexes.set(offlineId, existing);
      return existing.index;
    }
    const index = buildHadithApiBookIndex(arabicRaw, englishRaw);
    if (!index) {
      this.bookIndexes.delete(offlineId);
      return undefined;
    }
    this.bookIndexes.set(offlineId, { arabic: arabicRaw, english: englishRaw, index });
    while (this.bookIndexes.size > this.maxMemoryBooks) {
      const oldest = this.bookIndexes.keys().next().value;
      if (oldest === undefined) break;
      this.bookIndexes.delete(oldest);
    }
    return index;
  }

  private async resolveMuslimProviderNumber(canonical: string, signal: AbortSignal, offlineEnglish?: unknown): Promise<number> {
    const key=canonical.trim().toLowerCase();
    if (!this.muslimReferenceIndex) {
      // A failed or aborted rebuild must not poison every later Sahih Muslim
      // lookup, so drop the rejected promise and let the next call retry.
      let pending:Promise<Map<string,number>>;
      pending=this.createMuslimReferenceIndex(signal, offlineEnglish).catch(error=>{
        if(this.muslimReferenceIndex===pending) this.muslimReferenceIndex=null;
        throw error;
      });
      this.muslimReferenceIndex=pending;
    }
    const index=await this.muslimReferenceIndex;
    const id=index.get(key);
    if (id === undefined) throw new AppError(`Canonical Sahih Muslim reference ${canonical} was not found.`, 'parse');
    return id;
  }

  private async createMuslimReferenceIndex(signal: AbortSignal, offlineEnglish?: unknown): Promise<Map<string,number>> {
    const raw=offlineEnglish ?? await this.getMuslimReferenceEdition(signal);
    const root=raw && typeof raw==='object' ? raw as {hadiths?:unknown[]} : {};
    const index=new Map<string,number>();
    for (const value of root.hadiths ?? []) {
      if (!value || typeof value !== 'object') continue;
      const item=value as {hadithnumber?:unknown;arabicnumber?:unknown};
      if (typeof item.hadithnumber !== 'number' || typeof item.arabicnumber !== 'string') continue;
      const match=/^(\d+)(?:\.(\d+))?$/u.exec(item.arabicnumber.trim());
      if (!match) continue;
      const suffix=match[2] ? String.fromCharCode(96+Number(match[2])) : '';
      if (suffix && (suffix < 'a' || suffix > 'z')) continue;
      index.set(`${match[1]}${suffix}`,item.hadithnumber);
    }
    return index;
  }

  /** The full Muslim edition is needed only to reconcile canonical references.
   * Some CDN edges reject this large JSON file with 403, so use the same public
   * repository mirror as the targeted-fetch fallback instead of treating that as
   * a missing Hadith. */
  private async getMuslimReferenceEdition(signal:AbortSignal):Promise<unknown>{
    const urls=[
      `${BASE}/editions/eng-muslim.min.json`,
      `https://raw.githubusercontent.com/fawazahmed0/hadith-api/1/editions/eng-muslim.min.json`,
    ];
    let lastError:unknown;
    for(const url of urls){
      try{return (await this.http.getJson<unknown>(url,signal)).json;}
      catch(error){
        lastError=error;
        if(signal.aborted) throw error;
        if(error instanceof AppError && error.kind==='http' && ![403,404,500,502,503].includes(error.status ?? 0)) throw error;
      }
    }
    throw lastError instanceof Error ? lastError : new AppError('Could not load Sahih Muslim reference metadata.','network');
  }

  /** Full URL of the translation edition requested for one Hadith. */
  hadithResourceUrl(reference: HadithReference, translationId = 'eng'): string | undefined {
    if (reference.hadithNumber === undefined || reference.hadithNumber === null) return undefined;
    const edition = `${translationId}-${reference.collectionId}`;
    return `${BASE}/editions/${encodeURIComponent(edition)}/${encodeURIComponent(String(reference.hadithNumber))}.min.json`;
  }

  async fetchHadithRange(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult[]> {
    const end = reference.endHadithNumber ?? reference.hadithNumber;
    if (end === reference.hadithNumber) return [await this.fetchHadith(reference, translation, ctx)];
    if (typeof reference.hadithNumber !== 'number' || typeof end !== 'number') {
      throw new AppError('Alphabetic Hadith ranges are not supported.','validation');
    }
    // Cached reads are free, so the online request cap does not apply.
    const cached = await this.isRangeCached([reference], translation.id);
    if (!cached) assertRangeSize(reference.hadithNumber, end, 200, 'Hadith range');
    const results: HadithResult[] = [];
    const concurrency = 4;
    for (let start = reference.hadithNumber; start <= end; start += concurrency) {
      const batch = Array.from({length: Math.min(concurrency, end - start + 1)}, (_, index) => start + index);
      const batchResults = await Promise.all(batch.map(hadithNumber => this.fetchHadith({kind:'hadith',collectionId:reference.collectionId,hadithNumber, ...(reference.referenceSystem ? {referenceSystem:reference.referenceSystem} : {})}, translation, ctx)));
      results.push(...batchResults);
    }
    return results;
  }
  /**
   * Try the documented CDN first, then raw GitHub mirrors only for failures where
   * a mirror can realistically help. A 429 must not fan out into multiple mirrors:
   * the shared HTTP client has already honored Retry-After, and switching mirrors
   * would multiply load during an upstream rate-limit event. Authentication/
   * authorization failures likewise indicate that another mirror will not fix the
   * request, except for jsDelivr's 150 MB package-size limit.
   */
  private async getEditionHadith(edition: string, hadithNumber: number | string, signal: AbortSignal) {
    const resourcePath=`${edition}/${encodeURIComponent(String(hadithNumber))}`;
    const cdnUrls = [
      `${BASE}/editions/${resourcePath}.min.json`,
      `${BASE}/editions/${resourcePath}.json`,
    ];
    let lastError: unknown;
    for (const url of cdnUrls) {
      if(signal.aborted) throw new AppError('Operation cancelled.','cancelled');
      try {
        return await this.http.getJson<unknown>(url, signal);
      } catch (error) {
        lastError=error;
        if(signal.aborted) throw new AppError('Operation cancelled.','cancelled');
        if(isJsDelivrPackageSizeLimit(url,error)){
          return this.getEditionHadithFromGithubRaw(resourcePath,signal,error);
        }
        if(error instanceof AppError){
          if(error.kind==='cancelled') throw error;
          if(error.kind==='http' && [401,403,429].includes(error.status ?? 0)) throw error;
        }
      }
    }
    const mirrorUrls = [
      `https://raw.githubusercontent.com/fawazahmed0/hadith-api/1/editions/${resourcePath}.min.json`,
      `https://raw.githubusercontent.com/fawazahmed0/hadith-api/1/editions/${resourcePath}.json`,
    ];
    for (const url of mirrorUrls) {
      if(signal.aborted) throw new AppError('Operation cancelled.','cancelled');
      try {
        return await this.http.getJson<unknown>(url, signal);
      } catch (error) {
        lastError=error;
        if(signal.aborted) throw new AppError('Operation cancelled.','cancelled');
        if(error instanceof AppError){
          if(error.kind==='cancelled') throw error;
          if(error.kind==='http' && [401,403,429].includes(error.status ?? 0)) throw error;
        }
      }
    }
    if(lastError) throw lastError instanceof Error ? lastError : new AppError('Hadith API could not return the requested Hadith.','network');
    throw new AppError('Hadith API could not return the requested Hadith.','network');
  }

  /**
   * jsDelivr's package-size 403 is not an authorization problem: the same
   * repository path is available from GitHub's raw endpoint. Try both raw hosts
   * and both file variants before reporting a size-limit failure.
   */
  private async getEditionHadithFromGithubRaw(resourcePath:string,signal:AbortSignal,sizeLimitError:AppError) {
    const urls = [
      `https://github.com/fawazahmed0/hadith-api/raw/1/editions/${resourcePath}.min.json`,
      `https://github.com/fawazahmed0/hadith-api/raw/1/editions/${resourcePath}.json`,
      `https://raw.githubusercontent.com/fawazahmed0/hadith-api/1/editions/${resourcePath}.min.json`,
      `https://raw.githubusercontent.com/fawazahmed0/hadith-api/1/editions/${resourcePath}.json`,
    ];
    let lastError:unknown=sizeLimitError;
    for(const url of urls){
      if(signal.aborted) throw new AppError('Operation cancelled.','cancelled');
      try{
        return await this.http.getJson<unknown>(url,signal);
      }catch(error){
        lastError=error;
        if(signal.aborted) throw new AppError('Operation cancelled.','cancelled');
        if(error instanceof AppError && error.kind==='cancelled') throw error;
      }
    }
    throw new AppError(
      `hadith-api could not load ${resourcePath} because jsDelivr's 150 MB package limit blocked the CDN, and the GitHub raw mirrors did not have it.`,
      'http',
      403,
      { cause: lastError },
    );
  }

  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> { const started = performance.now(); try { const r = await this.http.getJson<unknown>(`${BASE}/editions/eng-bukhari/1.min.json`, ctx.signal); return { providerId: this.metadata.id, ok: true, status: r.status, latencyMs: Math.round(performance.now()-started) }; } catch (e) { const err = e as AppError; return { providerId: this.metadata.id, ok:false, status:err.status, latencyMs:Math.round(performance.now()-started), errorKind: ['network','http','timeout','parse','unknown'].includes(err.kind) ? err.kind as 'network'|'http'|'timeout'|'parse'|'unknown' : 'unknown', message:err.userMessage }; } }
}
