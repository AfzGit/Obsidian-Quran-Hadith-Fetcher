import type { FetchContext, HadithProvider, ProviderHealth } from '../../domain/provider';
import type { CollectionDefinition, HadithReference, HadithResult, ProviderCapabilities, ProviderMetadata, TranslationDefinition } from '../../domain/models';
import type { OfflineDatabaseStore } from '../../domain/offline';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { buildHadithUnlockedBookIndex, hadithUnlockedMcpErrorMessage, parseHadithUnlockedBookIndex, parseHadithUnlockedMcpResponse, parseHadithUnlockedResponse } from './parser';
import type { HadithUnlockedBookIndex } from './parser';
import { HADITH_UNLOCKED_COLLECTIONS } from './collections';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { normalizeHadithCollectionMetadata } from '../../core/catalog';
import { assertRangeSize } from '../../core/fetch';
import { expandHadithReferenceNumbers } from '../../core/hadith-references';
import { estimatedBookBytes, idleTtlMs, isIdleSince, type ProviderIdleOptions } from '../../core/idle';

/**
 * Hadith Unlocked adapter. Collection IDs and response quirks remain local to the
 * provider; application code works exclusively with shared domain models.
 */
export class HadithUnlockedProvider implements HadithProvider {
  readonly metadata: ProviderMetadata = { id:'hadith-unlocked', name:'Hadith Unlocked', kind:'hadith', baseUrl:'https://hadithunlocked.com', projectUrl:'https://hadithunlocked.com' };
  readonly capabilities: ProviderCapabilities = { arabicText:true, englishTranslation:true, multipleTranslations:false, collectionListing:true, rangeRetrieval:true, grading:true, metadata:true, directSourceUrls:true, search:true };
  private readonly cache: CacheStore;
  private readonly hadithLoads = new SingleFlight<HadithResult>();
  private readonly installedBooks = new Map<string, { revision: string | null | undefined; data: unknown }>();
  private readonly indexes = new Map<string, { source: unknown; index: HadithUnlockedBookIndex }>();
  private readonly maxMemoryBooks = 2;
  private readonly idle: ProviderIdleOptions;
  private readonly bookLastUsed = new Map<string, number>();
  private readonly bookEstimatedBytes = new Map<string, number>();
  private collectionsCache: CollectionDefinition[] | null = null;
  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, private readonly offline?: OfflineDatabaseStore, cacheStore?: CacheStore, idle?: ProviderIdleOptions) {
    this.cache = cacheStore ?? new MemoryCacheStore();
    this.idle = idle ?? {};
  }

  async listCollections(_ctx: FetchContext): Promise<CollectionDefinition[]> {
    if (!this.collectionsCache) this.collectionsCache = HADITH_UNLOCKED_COLLECTIONS.map(x => normalizeHadithCollectionMetadata(x));
    return this.collectionsCache.map(x => ({...x}));
  }

  async listTranslations(_ctx: FetchContext): Promise<TranslationDefinition[]> { return [{id:'en',language:'en',name:'English',providerId:this.metadata.id}]; }

  /** Installed books and per-Hadith runtime cache hits need no network request. */
  async isRangeCached(references:readonly HadithReference[],translationId:string):Promise<boolean>{
    if(!this.cacheEnabled()) return false;
    for(const reference of references){
      for(const hadithNumber of expandHadithReferenceNumbers(reference)){
        const key=makeCacheKey({provider:this.metadata.id,collection:reference.collectionId,hadith:hadithNumber,translation:translationId});
        if(!(await this.cache.get(key))) return false;
      }
    }
    return true;
  }

  /**
   * Read an installed book through a small LRU cache. Parsing a complete Hadith
   * Unlocked book is the expensive part of an offline lookup, so repeated single
   * fetches keep the parsed book in memory. `revision()` invalidates the entry when
   * the database is reinstalled or removed; stores without it keep the entry for
   * the session.
   */
  private async loadInstalledBook(collectionId: string): Promise<unknown> {
    const store = this.offline;
    if (!store) return null;
    const databaseId = `hadith-unlocked:${collectionId}`;
    const caching = this.cacheEnabled();
    const revision = caching && store.revision ? await store.revision(databaseId) : undefined;
    if (!caching) {
      this.installedBooks.clear();
      this.indexes.clear();
      this.bookLastUsed.clear();
      this.bookEstimatedBytes.clear();
      const data = await store.getJson<unknown>(databaseId, 'book');
      return data ?? null;
    }
    const cached = this.installedBooks.get(collectionId);
    if (cached && (revision === undefined || cached.revision === revision)) {
      if (isIdleSince(this.bookLastUsed.get(collectionId), this.idle.now?.() ?? Date.now(), idleTtlMs(this.idle))) {
        // Lazy backstop for throttled timers: drop the stale copy and reload.
        this.releaseBook(collectionId);
      } else {
        // Touch the entry so the bounded map behaves as an LRU.
        this.installedBooks.delete(collectionId);
        this.installedBooks.set(collectionId, cached);
        this.touchBook(collectionId);
        return cached.data;
      }
    }
    if (revision === null) {
      this.installedBooks.delete(collectionId);
      this.indexes.delete(collectionId);
      this.bookLastUsed.delete(collectionId);
      this.bookEstimatedBytes.delete(collectionId);
      return null;
    }
    const data = await store.getJson<unknown>(databaseId, 'book');
    if (data === null || data === undefined) {
      this.installedBooks.delete(collectionId);
      this.indexes.delete(collectionId);
      this.bookLastUsed.delete(collectionId);
      this.bookEstimatedBytes.delete(collectionId);
      return null;
    }
    this.installedBooks.set(collectionId, { revision, data });
    this.touchBook(collectionId);
    while (this.installedBooks.size > this.maxMemoryBooks) {
      const oldest = this.installedBooks.keys().next().value;
      if (oldest === undefined) break;
      this.installedBooks.delete(oldest);
      this.indexes.delete(oldest);
      this.bookLastUsed.delete(oldest);
      this.bookEstimatedBytes.delete(oldest);
    }
    return data;
  }

  private touchBook(collectionId: string): void {
    this.bookLastUsed.set(collectionId, this.idle.now?.() ?? Date.now());
  }

  private releaseBook(collectionId: string): void {
    this.installedBooks.delete(collectionId);
    this.indexes.delete(collectionId);
    this.bookLastUsed.delete(collectionId);
    this.bookEstimatedBytes.delete(collectionId);
    this.offline?.releaseCachedPart?.(`hadith-unlocked:${collectionId}`, 'book');
  }

  /**
   * Drop books that have not been touched for the configured idle time. Local
   * references held by an in-flight fetch remain valid; only cache pointers are
   * removed, so the fetch completes normally.
   */
  sweepIdleBooks(now = this.idle.now?.() ?? Date.now()): number {
    const ttl = idleTtlMs(this.idle);
    if (!(ttl > 0)) return 0;
    const minBytes = Math.max(0, this.idle.minEstimatedBytes ?? 0);
    let freed = 0;
    for (const [collectionId, lastUsed] of this.bookLastUsed) {
      if (!isIdleSince(lastUsed, now, ttl)) continue;
      if ((this.bookEstimatedBytes.get(collectionId) ?? 0) < minBytes) continue;
      this.releaseBook(collectionId);
      freed++;
    }
    return freed;
  }

  /**
   * Build or reuse the flattening index for an installed book. Books are already
   * cached by object identity, so a matching source means the index is current;
   * rebuilding is synchronous, which keeps the check and the set atomic.
   */
  private indexBook(collectionId: string, raw: unknown): HadithUnlockedBookIndex | undefined {
    const existing = this.indexes.get(collectionId);
    if (existing && existing.source === raw) {
      this.indexes.delete(collectionId);
      this.indexes.set(collectionId, existing);
      this.touchBook(collectionId);
      return existing.index;
    }
    const index = buildHadithUnlockedBookIndex(raw);
    if (!index) {
      this.indexes.delete(collectionId);
      return undefined;
    }
    this.indexes.set(collectionId, { source: raw, index });
    // The size threshold only needs a rough order of magnitude. Entry count is
    // free to obtain here and the text strings dominate the real heap anyway.
    this.bookEstimatedBytes.set(collectionId, estimatedBookBytes(Math.max(index.byNumber.size, index.byRef.size)));
    this.touchBook(collectionId);
    while (this.indexes.size > this.maxMemoryBooks) {
      const oldest = this.indexes.keys().next().value;
      if (oldest === undefined) break;
      this.indexes.delete(oldest);
    }
    return index;
  }

  private parseInstalled(raw: unknown, reference: HadithReference, collection: CollectionDefinition, index?: HadithUnlockedBookIndex): HadithResult {
    const pageUrl = `${this.metadata.baseUrl}/${reference.collectionId}:${reference.hadithNumber}`;
    const result = index
      ? parseHadithUnlockedBookIndex(index, reference, collection, pageUrl)
      : parseHadithUnlockedResponse(raw, reference, collection, pageUrl);
    if (!result.arabic && !result.english) {
      throw new AppError(`Hadith ${reference.hadithNumber} was not found in the installed ${collection.name} offline database.`, 'parse');
    }
    return result;
  }

  /**
   * Hadith Unlocked's former `collection:number?json` route now returns the
   * reader's HTML page. Its supported machine interface is the stateless MCP
   * JSON-RPC `lookup_hadith_detail` tool, which returns the same fields the
   * offline parser already understands.
   */
  private async requestOnlineHadith(reference: HadithReference, collection: CollectionDefinition, ctx: FetchContext): Promise<HadithResult> {
    const pageUrl = `${this.metadata.baseUrl}/${reference.collectionId}:${reference.hadithNumber}`;
    if (!this.http.postJson) throw new AppError('Hadith Unlocked now requires a JSON-RPC request, which this client cannot send.', 'network');
    const payload = {
      jsonrpc:'2.0',
      id:1,
      method:'tools/call',
      params:{ name:'lookup_hadith_detail', arguments:{ reference:`${reference.collectionId}:${reference.hadithNumber}`, response_profile:'compact' } },
    };
    const response = await this.http.postJson<unknown>(`${this.metadata.baseUrl}/mcp`, payload, ctx.signal, {
      headers:{ Accept:'application/json, text/event-stream', 'MCP-Protocol-Version':'2025-11-25' },
    });
    const error = hadithUnlockedMcpErrorMessage(response.json);
    if (error) throw new AppError(error, 'parse', response.status);
    return parseHadithUnlockedMcpResponse(response.json, reference, collection, pageUrl);
  }

  /** Canonical Hadith Unlocked page used as the resource identifier. */
  hadithResourceUrl(reference: HadithReference): string {
    return `${this.metadata.baseUrl}/${reference.collectionId}:${reference.hadithNumber}`;
  }

  async fetchHadith(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult> {
    const key = makeCacheKey({ provider: this.metadata.id, collection: reference.collectionId, hadith: reference.hadithNumber, translation: translation.id });
    return this.hadithLoads.run(key, async()=>{
      const collections = await this.listCollections(ctx);
      const collection = collections.find(x => x.id === reference.collectionId);
      if (!collection) throw new AppError('Unknown collection.', 'validation');
      if(translation.providerId!==this.metadata.id || translation.id!=='en') throw new AppError('Translation is not supported by Hadith Unlocked.','validation');

      const offline = await this.loadInstalledBook(collection.id);
      if(offline!==null&&offline!==undefined) return this.parseInstalled(offline, reference, collection, this.indexBook(collection.id, offline));
      if (this.cacheEnabled()) {
        const cached = await this.cache.get<HadithResult>(key);
        if (cached) return structuredClone(cached.value);
      }
      const result = await this.requestOnlineHadith(reference, collection, ctx);
      if (!result.arabic && !result.english) throw new AppError(`Hadith ${reference.hadithNumber} was not found in ${collection.name}.`, 'parse');
      if (this.cacheEnabled()) await setCacheBestEffort(this.cache, { version: 1, key, storedAt: Date.now(), value: result });
      return result;
    });
  }

  async fetchHadithRange(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult[]> {
    const end = reference.endHadithNumber ?? reference.hadithNumber;
    if (end === reference.hadithNumber) return [await this.fetchHadith(reference, translation, ctx)];
    if (typeof reference.hadithNumber !== 'number' || typeof end !== 'number') {
      throw new AppError('Alphabetic Hadith ranges are not supported.','validation');
    }
    const collection = (await this.listCollections(ctx)).find(x => x.id === reference.collectionId);
    if (!collection) throw new AppError('Unknown collection.', 'validation');
    if (translation.providerId!==this.metadata.id || translation.id!=='en') throw new AppError('Translation is not supported by Hadith Unlocked.','validation');

    // An installed book already contains every Hadith. Reading it once keeps a
    // range from re-reading and re-parsing the same large file per number.
    const offline = await this.loadInstalledBook(collection.id);
    if (offline !== null && offline !== undefined) {
      // Build the flattened index once, not once per Hadith in the range.
      const index = this.indexBook(collection.id, offline);
      const results: HadithResult[] = [];
      for (let hadithNumber = reference.hadithNumber; hadithNumber <= end; hadithNumber++) {
        results.push(this.parseInstalled(offline, {kind:'hadith',collectionId:reference.collectionId,hadithNumber}, collection, index));
      }
      return results;
    }

    // No installed book was found. A fully cached range is still free to read.
    if (!(await this.isRangeCached([reference], translation.id))) assertRangeSize(reference.hadithNumber, end, 200, 'Hadith range');
    const results: HadithResult[] = [];
    const concurrency = 4;
    for (let start = reference.hadithNumber; start <= end; start += concurrency) {
      const batch = Array.from({length: Math.min(concurrency, end - start + 1)}, (_, index) => start + index);
      const batchResults = await Promise.all(batch.map(hadithNumber => this.fetchHadith({kind:'hadith',collectionId:reference.collectionId,hadithNumber}, translation, ctx)));
      results.push(...batchResults);
    }
    return results;
  }
  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    const started=performance.now();
    // Probe one compact MCP detail response: the old ?json route now returns HTML.
    try {
      const collection=(await this.listCollections(ctx)).find(item=>item.id==='bukhari');
      if(!collection) throw new AppError('Hadith Unlocked collection list is unavailable.','parse');
      const result=await this.requestOnlineHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},collection,ctx);
      if(!result.arabic && !result.english) throw new AppError('Hadith Unlocked health probe returned no text.','parse');
      return {providerId:this.metadata.id,ok:true,status:200,latencyMs:Math.round(performance.now()-started)};
    }
    catch(e) { const err=e as AppError; return {providerId:this.metadata.id,ok:false,status:err.status,latencyMs:Math.round(performance.now()-started),errorKind: ['network','http','timeout','parse','unknown'].includes(err.kind) ? err.kind as ProviderHealth['errorKind'] : 'unknown',message:err.userMessage}; }
  }
}
