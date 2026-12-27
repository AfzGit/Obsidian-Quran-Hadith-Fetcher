import type { FetchContext, HadithProvider, ProviderHealth } from '../../domain/provider';
import type { CollectionDefinition, HadithReference, HadithResult, ProviderCapabilities, ProviderMetadata, TranslationDefinition } from '../../domain/models';
import type { OfflineDatabaseStore } from '../../domain/offline';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { buildHadithUnlockedBookIndex, hadithUnlockedMcpErrorMessage, parseHadithUnlockedBookIndex, parseHadithUnlockedMcpResponse, parseHadithUnlockedResponse, type HadithUnlockedBookIndex } from './parser';
import { HADITH_UNLOCKED_COLLECTIONS } from './collections';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { normalizeHadithCollectionMetadata } from '../../core/catalog';
import { assertRangeSize } from '../../core/fetch';
import { type ProviderIdleOptions } from '../../core/idle';
import { BookCache } from '../books';
import { cachedHadithRange, fetchHadithRangeBatches, numericHadithRange, providerHealth } from '../shared';
export class HadithUnlockedProvider implements HadithProvider {
  readonly metadata: ProviderMetadata = { id: 'hadith-unlocked', name: 'Hadith Unlocked', kind: 'hadith', baseUrl: 'https://hadithunlocked.com', projectUrl: 'https://hadithunlocked.com' };
  readonly capabilities: ProviderCapabilities = { arabicText: true, englishTranslation: true, multipleTranslations: false, collectionListing: true, rangeRetrieval: true, grading: true, metadata: true, directSourceUrls: true, search: true };
  private readonly cache: CacheStore;
  private readonly hadithLoads = new SingleFlight<HadithResult>();
  private readonly bookState: BookCache<HadithUnlockedBookIndex>;
  private collectionsCache: CollectionDefinition[] | null = null;
  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, private readonly offline?: OfflineDatabaseStore, cacheStore?: CacheStore, idle?: ProviderIdleOptions) {
    this.cache = cacheStore ?? new MemoryCacheStore();
    this.bookState = new BookCache<HadithUnlockedBookIndex>(id => this.offline?.releaseCachedPart?.(`hadith-unlocked:${id}`, 'book'), 2, idle); }
  async listCollections(_ctx: FetchContext): Promise<CollectionDefinition[]> {
    if (!this.collectionsCache) this.collectionsCache = HADITH_UNLOCKED_COLLECTIONS.map(x => normalizeHadithCollectionMetadata(x));
    return this.collectionsCache.map(x => ({ ...x })); }
  async listTranslations(_ctx: FetchContext): Promise<TranslationDefinition[]> {
    return [{ id: 'en', language: 'en', name: 'English', providerId: this.metadata.id }]; }
  async isRangeCached(references: readonly HadithReference[], translationId: string): Promise<boolean> {
    if (!this.cacheEnabled()) return false;
    return cachedHadithRange(this.cache, references, (reference, hadithNumber) => makeCacheKey({ provider: this.metadata.id, collection: reference.collectionId, hadith: hadithNumber, translation: translationId })); }
  private async loadInstalledBook(collectionId: string): Promise<unknown> { const store = this.offline;
    if (!store) return null;
    const databaseId = `hadith-unlocked:${collectionId}`, caching = this.cacheEnabled();
    if (!caching) { this.bookState.clear(); return (await store.getJson<unknown>(databaseId, 'book')) ?? null; }
    for (let attempt = 0; ; attempt++) {
      const revision = store.revision ? await store.revision(databaseId) : undefined;
      if (revision === null) { this.bookState.release(collectionId); return null; }
      const cached = this.bookState.get(collectionId);
      if (cached && (revision === undefined || cached.revision === revision)) {
        if (this.bookState.isIdle(collectionId)) this.bookState.release(collectionId);
        else { this.bookState.promote(collectionId); return cached.data; } }
      const data = await store.getJson<unknown>(databaseId, 'book');
      if (data === null || data === undefined) { this.bookState.release(collectionId); return null; }
      const revisionAfter = store.revision ? await store.revision(databaseId) : undefined;
      if (revisionAfter === null) { this.bookState.release(collectionId); return null; }
      if (revision !== undefined && revisionAfter !== undefined && revisionAfter !== revision && attempt === 0) continue;
      this.bookState.remember(collectionId, data, revisionAfter !== undefined ? revisionAfter : revision);
      return data; } }
  sweepIdleBooks(now = this.bookState.now()): number { return this.bookState.sweep(now); }
  private indexBook(collectionId: string, raw: unknown): HadithUnlockedBookIndex | undefined {
    if (!this.cacheEnabled()) {
      this.bookState.clear();
      return buildHadithUnlockedBookIndex(raw); }
    const cached = this.bookState.cachedIndex(collectionId, raw);
    if (cached) return cached;
    const index = buildHadithUnlockedBookIndex(raw);
    if (!index) { this.bookState.removeIndex(collectionId); return undefined; }
    this.bookState.rememberIndex(collectionId, raw, index, Math.max(index.byNumber.size, index.byRef.size));
    return index; }
  private parseInstalled(raw: unknown, reference: HadithReference, collection: CollectionDefinition, index?: HadithUnlockedBookIndex): HadithResult {
    const pageUrl = `${this.metadata.baseUrl}/${reference.collectionId}:${reference.hadithNumber}`;
    const result = index ? parseHadithUnlockedBookIndex(index, reference, collection, pageUrl) : parseHadithUnlockedResponse(raw, reference, collection, pageUrl);
    if (!result.arabic && !result.english) throw new AppError(`Hadith ${reference.hadithNumber} was not found in the installed ${collection.name} offline database.`, 'parse');
    return result; }
  private mcpReferences(reference: HadithReference): string[] {
    const collectionId = reference.collectionId, target = String(reference.hadithNumber).trim();
    const direct = `${collectionId}:${target}`;
    if (collectionId.toLowerCase() !== 'malik' || !/^\d+$/u.test(target)) return [direct];
    // Muwatta Malik's online references are chapter-hadith pairs (malik:1-1).
    // Its reader also accepts a bare chapter number (malik:1) and shows that chapter's first Hadith.
    return [1, 2].map(suffix => `${collectionId}:${target}-${suffix}`); }
  private async requestOnlineHadith(reference: HadithReference, collection: CollectionDefinition, ctx: FetchContext): Promise<HadithResult> {
    const pageUrl = `${this.metadata.baseUrl}/${reference.collectionId}:${reference.hadithNumber}`;
    if (!this.http.postJson) throw new AppError('Hadith Unlocked now requires a JSON-RPC request, which this client cannot send.', 'network');
    const references = this.mcpReferences(reference);
    let lastError: AppError | undefined;
    for (let index = 0; index < references.length; index++) {
      const mcpReference = references[index]!;
      const payload = { jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name: 'lookup_hadith_detail', arguments: { reference: mcpReference, response_profile: 'compact' } }, };
      const response = await this.http.postJson<unknown>(`${this.metadata.baseUrl}/mcp`, payload, ctx.signal, { headers: { Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-11-25' } });
      const error = hadithUnlockedMcpErrorMessage(response.json);
      if (error) {
        const failure = new AppError(error, 'parse', response.status);
        if (index < references.length - 1 && /not found/iu.test(error)) { lastError = failure; continue; }
        throw failure; }
      return parseHadithUnlockedMcpResponse(response.json, reference, collection, pageUrl); }
    throw lastError ?? new AppError(`Hadith ${reference.collectionId}:${reference.hadithNumber} was not found.`, 'parse'); }
  hadithResourceUrl(reference: HadithReference): string { return `${this.metadata.baseUrl}/${reference.collectionId}:${reference.hadithNumber}`; }
  async fetchHadith(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult> {
    const key = makeCacheKey({ provider: this.metadata.id, collection: reference.collectionId, hadith: reference.hadithNumber, translation: translation.id });
    return this.hadithLoads.runWithSignal(key, ctx.signal, async signal => {
      if (signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
      const taskCtx: FetchContext = { ...ctx, signal };
      const collection = (await this.listCollections(taskCtx)).find(x => x.id === reference.collectionId);
      if (!collection) throw new AppError('Unknown collection.', 'validation');
      if (translation.providerId !== this.metadata.id || translation.id !== 'en') throw new AppError('Translation is not supported by Hadith Unlocked.', 'validation');
      const offline = await this.loadInstalledBook(collection.id);
      if (offline !== null && offline !== undefined) return this.parseInstalled(offline, reference, collection, this.indexBook(collection.id, offline));
      if (this.cacheEnabled()) { const cached = await this.cache.get<HadithResult>(key); if (cached) return structuredClone(cached.value); }
      const result = await this.requestOnlineHadith(reference, collection, taskCtx);
      if (!result.arabic && !result.english) throw new AppError(`Hadith ${reference.hadithNumber} was not found in ${collection.name}.`, 'parse');
      if (this.cacheEnabled()) await setCacheBestEffort(this.cache, { version: 1, key, storedAt: Date.now(), value: result });
      return result; }); }
  async fetchHadithRange(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult[]> {
    const end = reference.endHadithNumber ?? reference.hadithNumber;
    if (end === reference.hadithNumber) return [await this.fetchHadith(reference, translation, ctx)];
    const { start, end: rangeEnd } = numericHadithRange(reference, true);
    const collection = (await this.listCollections(ctx)).find(x => x.id === reference.collectionId);
    if (!collection) throw new AppError('Unknown collection.', 'validation');
    if (translation.providerId !== this.metadata.id || translation.id !== 'en') throw new AppError('Translation is not supported by Hadith Unlocked.', 'validation');
    const offline = await this.loadInstalledBook(collection.id);
    if (offline !== null && offline !== undefined) { const index = this.indexBook(collection.id, offline), results: HadithResult[] = [];
      for (let hadithNumber = start; hadithNumber <= rangeEnd; hadithNumber++) {
        if (ctx.signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
        results.push(this.parseInstalled(offline, { kind: 'hadith', collectionId: reference.collectionId, hadithNumber }, collection, index)); }
      return results; }
    if (!(await this.isRangeCached([reference], translation.id))) assertRangeSize(start, rangeEnd, 200, 'Hadith range');
    return fetchHadithRangeBatches(this, reference, translation, ctx); }
  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> { return providerHealth(this.metadata.id, async () => {
      const collection = (await this.listCollections(ctx)).find(item => item.id === 'bukhari');
      if (!collection) throw new AppError('Hadith Unlocked collection list is unavailable.', 'parse');
      const result = await this.requestOnlineHadith({ kind: 'hadith', collectionId: 'bukhari', hadithNumber: 1 }, collection, ctx);
      if (!result.arabic && !result.english) throw new AppError('Hadith Unlocked health probe returned no text.', 'parse');
      return 200; }); } }