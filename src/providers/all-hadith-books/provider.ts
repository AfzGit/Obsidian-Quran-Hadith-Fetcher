import type { FetchContext, HadithProvider, ProviderHealth } from '../../domain/provider';
import type { CollectionDefinition, HadithReference, HadithResult, ProviderCapabilities, ProviderMetadata, TranslationDefinition } from '../../domain/models';
import type { OfflineDatabaseStore } from '../../domain/offline';
import type { HttpClient } from '../../core/http';
import { AppError, withProviderRecoveryHint } from '../../core/errors';
import { makeCacheKey, MemoryCacheStore, SingleFlight, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { assertRangeSize } from '../../core/fetch';
import { estimatedBookBytes, idleTtlMs, isIdleSince, type ProviderIdleOptions } from '../../core/idle';
import { normalizeArabicDigits } from '../../core/arabic';
import { normalizeHadithCollectionMetadata } from '../../core/catalog';
import { asRecord, cachedHadithRange, fetchHadithRangeBatches, numericHadithRange, providerHealth } from '../shared';
import { BookCache } from '../books';
import { ALL_HADITH_BOOKS_COLLECTION_BY_ID, ALL_HADITH_BOOKS_COLLECTIONS, type AllHadithBooksCollection } from './collections';
import {
  buildAllHadithBooksBookIndex, buildMuslimCanonicalCrosswalk, normalizeAllHadithBooksCanonicalNumber, parseAllHadithBooksPage,
  parseAllHadithBooksRecord, parseStoredMuslimCrosswalk, type AllHadithBooksBookIndex, type MuslimCrosswalkTarget,
} from './parser';

const BASE = 'https://uthumany.github.io/all-hadith-books/api';
const PAGE_SIZE = 50;
const PAGE_CACHE_LIMIT = 12;
const BULK_EDITION_TIMEOUT_MS = 60_000;
const MUSLIM_CROSSWALK_URLS = [
  'https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/eng-muslim.min.json',
  'https://raw.githubusercontent.com/fawazahmed0/hadith-api/1/editions/eng-muslim.min.json',
];
const TRANSLATION: TranslationDefinition = { id: 'en', language: 'en', name: 'English', providerId: 'all-hadith-books' };

interface OfflineBookState {
  readonly book: unknown[];
  readonly crosswalkRaw: unknown;
  readonly index: AllHadithBooksBookIndex;
  readonly crosswalk?: Map<string, MuslimCrosswalkTarget>;
}

function notFound(reference: HadithReference, collection: Pick<CollectionDefinition, 'name'>): AppError {
  return new AppError(`Hadith ${reference.collectionId}:${reference.hadithNumber} was not found in ${collection.name}.`, 'parse');
}

export class AllHadithBooksProvider implements HadithProvider {
  readonly metadata: ProviderMetadata = {
    id: 'all-hadith-books', name: 'All Hadith Books', kind: 'hadith', baseUrl: BASE,
    projectUrl: 'https://github.com/uthumany/all-hadith-books',
  };
  readonly capabilities: ProviderCapabilities = {
    arabicText: true, englishTranslation: true, multipleTranslations: false, collectionListing: true,
    rangeRetrieval: true, grading: false, metadata: true, directSourceUrls: true, search: false,
  };
  private readonly cache: CacheStore;
  private readonly hadithLoads = new SingleFlight<HadithResult>();
  private readonly pageCache = new Map<string, unknown[]>();
  private readonly pageLoads = new SingleFlight<unknown[]>();
  private readonly chapterStarts = new Map<string, Map<number, number>>();
  private readonly chapterLoads = new SingleFlight<Map<number, number>>();
  private readonly bookState: BookCache<unknown>;
  private readonly muslimCrosswalkLoads = new SingleFlight<Map<string, MuslimCrosswalkTarget>>();
  private muslimCrosswalk: Map<string, MuslimCrosswalkTarget> | null = null;
  private muslimCrosswalkLastUsed = 0;
  private muslimCrosswalkSize = 0;
  private readonly idle: ProviderIdleOptions;

  constructor(
    private readonly http: HttpClient,
    private readonly cacheEnabled: () => boolean = () => true,
    private readonly offline?: OfflineDatabaseStore,
    cacheStore?: CacheStore,
    idle?: ProviderIdleOptions,
  ) {
    this.cache = cacheStore ?? new MemoryCacheStore();
    this.idle = idle ?? {};
    this.bookState = new BookCache<unknown>(id => {
      const databaseId = `all-hadith-books:${id}`;
      this.offline?.releaseCachedPart?.(databaseId, 'book');
      if (id === 'muslim') this.offline?.releaseCachedPart?.(databaseId, 'crosswalk');
    }, 2, idle);
  }

  private now(): number { return this.idle.now?.() ?? Date.now(); }

  private enforceCachePolicy(): void {
    if (this.cacheEnabled()) return;
    this.bookState.clear();
    this.pageCache.clear();
    this.chapterStarts.clear();
    this.muslimCrosswalk = null;
    this.muslimCrosswalkLastUsed = 0;
    this.muslimCrosswalkSize = 0;
  }

  async listCollections(_ctx: FetchContext): Promise<CollectionDefinition[]> {
    return ALL_HADITH_BOOKS_COLLECTIONS.map(({ id, name, providerId, author }) =>
      normalizeHadithCollectionMetadata({ id, name, providerId, author }));
  }

  async listTranslations(_ctx: FetchContext): Promise<TranslationDefinition[]> {
    return [{ ...TRANSLATION }];
  }

  private cacheKey(reference: HadithReference, translationId: string): string {
    return makeCacheKey({
      provider: this.metadata.id,
      collection: reference.collectionId,
      hadith: reference.hadithNumber,
      referenceSystem: reference.referenceSystem ?? 'canonical',
      translation: translationId,
    });
  }

  async isRangeCached(references: readonly HadithReference[], translationId: string): Promise<boolean> {
    if (!this.cacheEnabled()) return false;
    return cachedHadithRange(this.cache, references, (reference, hadithNumber) => this.cacheKey(
      { kind: 'hadith', collectionId: reference.collectionId, hadithNumber, ...(reference.referenceSystem ? { referenceSystem: reference.referenceSystem } : {}) },
      translationId,
    ));
  }

  hadithResourceUrl(reference: HadithReference, _translationId?: string): string | undefined {
    const collection = ALL_HADITH_BOOKS_COLLECTION_BY_ID.get(reference.collectionId);
    return collection ? `${BASE}/${collection.slug}.json` : undefined;
  }

  private async loadInstalledBook(collectionId: string): Promise<OfflineBookState | null> {
    if (!this.offline) return null;
    const databaseId = `all-hadith-books:${collectionId}`;
    const raw = await this.offline.getJson<unknown>(databaseId, 'book');
    if (!Array.isArray(raw) || !raw.length) { this.bookState.release(collectionId); return null; }
    const crosswalkRaw = collectionId === 'muslim' ? await this.offline.getJson<unknown>(databaseId, 'crosswalk') : null;
    if (!this.cacheEnabled()) this.bookState.clear();
    if (this.cacheEnabled()) {
      const existing = this.bookState.get(collectionId)?.data as OfflineBookState | undefined;
      if (existing && existing.book === raw && existing.crosswalkRaw === crosswalkRaw) {
        if (this.bookState.isIdle(collectionId)) this.bookState.release(collectionId);
        else { this.bookState.promote(collectionId); return existing; } }
    }
    const index = buildAllHadithBooksBookIndex(raw);
    if (!index) { this.bookState.release(collectionId); return null; }
    const state: OfflineBookState = {
      book: raw, crosswalkRaw, index,
      ...(collectionId === 'muslim' ? { crosswalk: parseStoredMuslimCrosswalk(crosswalkRaw) } : {}),
    };
    if (this.cacheEnabled()) {
      this.bookState.remember(collectionId, state);
      this.bookState.rememberIndex(collectionId, state, state.index, raw.length); }
    return state;
  }

  private async resolveInstalledRecord(state: OfflineBookState, reference: HadithReference, collection: AllHadithBooksCollection, signal: AbortSignal): Promise<unknown> {
    if (collection.id === 'muslim' && reference.referenceSystem !== 'provider') {
      const crosswalk = state.crosswalk ?? await this.loadMuslimCrosswalk(signal);
      const canonical = normalizeAllHadithBooksCanonicalNumber(reference.hadithNumber);
      if (!canonical) return undefined;
      const target = crosswalk.get(canonical) ?? (/^\d+$/u.test(canonical) ? crosswalk.get(`${canonical}a`) : undefined);
      if (!target) return undefined;
      return state.index.byChapterLocal.get(`${target.chapterId}:${target.localId}`);
    }
    const raw = normalizeArabicDigits(String(reference.hadithNumber)).trim();
    if (!/^\d+$/u.test(raw)) return undefined;
    const number = Number(raw);
    if (!Number.isSafeInteger(number) || number < 1 || number > state.book.length) return undefined;
    return state.book[number - 1];
  }

  private resultFromRecord(reference: HadithReference, collection: AllHadithBooksCollection, translation: TranslationDefinition, rawRecord: unknown): HadithResult {
    const record = asRecord(rawRecord);
    if (!record) throw notFound(reference, collection);
    const parsed = parseAllHadithBooksRecord(record);
    if (!parsed.arabic && !parsed.english) throw notFound(reference, collection);
    return {
      kind: 'hadith',
      reference,
      collectionName: collection.name,
      ...(parsed.englishIsnad ? { englishIsnad: parsed.englishIsnad } : {}),
      ...(parsed.arabic ? { arabic: parsed.arabic } : {}),
      ...(parsed.english ? { english: parsed.english } : {}),
      grades: [],
      source: {
        providerId: this.metadata.id,
        providerName: this.metadata.name,
        sourceUrl: `${BASE}/${collection.slug}.json`,
        retrievedAt: new Date().toISOString(),
        collectionId: collection.id,
        collectionName: collection.name,
        translationId: translation.id,
        translationName: translation.name,
      },
    };
  }

  private async loadPage(collection: AllHadithBooksCollection, page: number, signal: AbortSignal): Promise<unknown[]> {
    const key = `${collection.slug}:${page}`;
    const cached = this.cacheEnabled() ? this.pageCache.get(key) : undefined;
    if (cached) {
      this.pageCache.delete(key);
      this.pageCache.set(key, cached);
      return cached;
    }
    return this.pageLoads.runWithSignal(key, signal, async sharedSignal => {
      const again = this.cacheEnabled() ? this.pageCache.get(key) : undefined;
      if (again) {
        this.pageCache.delete(key);
        this.pageCache.set(key, again);
        return again;
      }
      const raw = (await this.http.getJson<unknown>(`${BASE}/${collection.slug}/page/${page}.json`, sharedSignal)).json;
      const items = parseAllHadithBooksPage(raw);
      if (!items) throw new AppError(`Malformed page response from All Hadith Books for ${collection.name}.`, 'parse');
      if (this.cacheEnabled()) {
        this.pageCache.delete(key);
        this.pageCache.set(key, items);
        while (this.pageCache.size > PAGE_CACHE_LIMIT) {
          const oldest = this.pageCache.keys().next().value;
          if (oldest === undefined) break;
          this.pageCache.delete(oldest);
        }
      }
      return items;
    });
  }

  private loadChapterStarts(collection: AllHadithBooksCollection, signal: AbortSignal): Promise<Map<number, number>> {
    if (this.cacheEnabled()) {
      const cached = this.chapterStarts.get(collection.id);
      if (cached) return Promise.resolve(cached);
    }
    return this.chapterLoads.runWithSignal(collection.id, signal, async sharedSignal => {
      if (this.cacheEnabled()) {
        const again = this.chapterStarts.get(collection.id);
        if (again) return again;
      }
      const raw = (await this.http.getJson<unknown>(`${BASE}/books/${collection.slug}/chapters.json`, sharedSignal)).json;
      const starts = new Map<number, number>();
      if (!Array.isArray(raw)) return starts;
      let offset = 0;
      for (const value of raw) {
        const item = asRecord(value);
        const id = Number(item?.id);
        const count = Number(item?.hadithsCount);
        if (!Number.isInteger(id) || !Number.isInteger(count) || count < 0) continue;
        if (!starts.has(id)) starts.set(id, offset);
        offset += count;
      }
      if (this.cacheEnabled()) this.chapterStarts.set(collection.id, starts);
      return starts;
    });
  }

  private async fetchMuslimCrosswalk(signal: AbortSignal): Promise<Map<string, MuslimCrosswalkTarget>> {
    let lastError: unknown;
    for (const url of MUSLIM_CROSSWALK_URLS) {
      if (signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
      try {
        const raw = (await this.http.getJson<unknown>(url, signal, { timeoutMs: BULK_EDITION_TIMEOUT_MS })).json;
        const index = buildMuslimCanonicalCrosswalk(raw);
        if (!index.size) throw new AppError('Sahih Muslim reference metadata was empty.', 'parse');
        return index;
      } catch (error) {
        lastError = error;
        if (signal.aborted || (error instanceof AppError && error.kind === 'cancelled')) throw error;
      }
    }
    if (lastError instanceof AppError) throw withProviderRecoveryHint(lastError);
    throw lastError instanceof Error ? lastError : new AppError('Could not load Sahih Muslim reference metadata.', 'network');
  }

  private loadMuslimCrosswalk(signal: AbortSignal): Promise<Map<string, MuslimCrosswalkTarget>> {
    const cached = this.cacheEnabled() ? this.muslimCrosswalk : null;
    if (cached) {
      this.muslimCrosswalkLastUsed = this.now();
      return Promise.resolve(cached);
    }
    return this.muslimCrosswalkLoads.runWithSignal('muslim-crosswalk', signal, async sharedSignal => {
      if (this.cacheEnabled() && this.muslimCrosswalk) {
        this.muslimCrosswalkLastUsed = this.now();
        return this.muslimCrosswalk;
      }
      const index = await this.fetchMuslimCrosswalk(sharedSignal);
      if (this.cacheEnabled()) {
        this.muslimCrosswalk = index;
        this.muslimCrosswalkLastUsed = this.now();
        this.muslimCrosswalkSize = index.size;
      }
      return index;
    });
  }

  sweepIdleBooks(now = this.now()): number {
    if (!this.cacheEnabled()) { this.enforceCachePolicy(); return 0; }
    let freed = this.bookState.sweep(now);
    const ttl = idleTtlMs(this.idle), minBytes = Math.max(0, this.idle.minEstimatedBytes ?? 0);
    if (ttl > 0 && this.muslimCrosswalk && isIdleSince(this.muslimCrosswalkLastUsed, now, ttl)
      && estimatedBookBytes(this.muslimCrosswalkSize) >= minBytes) {
      this.muslimCrosswalk = null;
      this.muslimCrosswalkLastUsed = 0;
      this.muslimCrosswalkSize = 0;
      freed++; }
    return freed;
  }

  private parseSequentialNumber(value: HadithReference['hadithNumber'], collection: AllHadithBooksCollection): number | undefined {
    const raw = normalizeArabicDigits(String(value)).trim();
    if (!/^\d+$/u.test(raw)) return undefined;
    const number = Number(raw);
    if (!Number.isSafeInteger(number) || number < 1 || number > collection.totalHadiths) return undefined;
    return number;
  }

  private async resolvePosition(reference: HadithReference, collection: AllHadithBooksCollection, signal: AbortSignal): Promise<{ position: number; expected?: MuslimCrosswalkTarget }> {
    if (collection.id === 'muslim' && reference.referenceSystem !== 'provider') {
      const crosswalk = await this.loadMuslimCrosswalk(signal);
      const canonical = normalizeAllHadithBooksCanonicalNumber(reference.hadithNumber);
      if (!canonical) throw notFound(reference, collection);
      const target = crosswalk.get(canonical) ?? (/^\d+$/u.test(canonical) ? crosswalk.get(`${canonical}a`) : undefined);
      if (!target) throw notFound(reference, collection);
      const starts = await this.loadChapterStarts(collection, signal);
      const start = starts.get(target.chapterId);
      if (start === undefined) throw notFound(reference, collection);
      const position = start + target.localId;
      if (position < 1 || position > collection.totalHadiths) throw notFound(reference, collection);
      return { position, expected: target };
    }
    const position = this.parseSequentialNumber(reference.hadithNumber, collection);
    if (position === undefined) throw notFound(reference, collection);
    return { position };
  }

  async fetchHadith(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult> {
    if (translation.providerId !== this.metadata.id || translation.id !== TRANSLATION.id) {
      throw new AppError('Translation is not supported by All Hadith Books.', 'validation');
    }
    const collection = ALL_HADITH_BOOKS_COLLECTION_BY_ID.get(reference.collectionId);
    if (!collection) throw new AppError('Unknown collection.', 'validation');
    this.enforceCachePolicy();
    const key = this.cacheKey(reference, translation.id);
    return this.hadithLoads.runWithSignal(key, ctx.signal, async signal => {
      const installed = await this.loadInstalledBook(collection.id);
      if (installed) {
        const record = await this.resolveInstalledRecord(installed, reference, collection, signal);
        if (record === undefined) throw notFound(reference, collection);
        return this.resultFromRecord(reference, collection, translation, record);
      }
      if (this.cacheEnabled()) {
        const cached = await this.cache.get<HadithResult>(key);
        if (cached) return structuredClone(cached.value);
      }
      const { position, expected } = await this.resolvePosition(reference, collection, signal);
      const page = Math.ceil(position / PAGE_SIZE);
      const items = await this.loadPage(collection, page, signal);
      const index = (position - 1) % PAGE_SIZE;
      const record = asRecord(items[index]);
      if (!record) throw notFound(reference, collection);
      if (expected) {
        if (Number(record.chapterId) !== expected.chapterId || Number(record.id) !== expected.localId) throw notFound(reference, collection);
      }
      const result = this.resultFromRecord(reference, collection, translation, record);
      if (this.cacheEnabled()) await setCacheBestEffort(this.cache, { version: 1, key, storedAt: Date.now(), value: result });
      return result;
    });
  }

  async fetchHadithRange(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult[]> {
    const end = reference.endHadithNumber ?? reference.hadithNumber;
    if (end === reference.hadithNumber) return [await this.fetchHadith(reference, translation, ctx)];
    if (translation.providerId !== this.metadata.id || translation.id !== TRANSLATION.id) {
      throw new AppError('Translation is not supported by All Hadith Books.', 'validation');
    }
    const collection = ALL_HADITH_BOOKS_COLLECTION_BY_ID.get(reference.collectionId);
    if (!collection) throw new AppError('Unknown collection.', 'validation');
    this.enforceCachePolicy();
    const { start, end: rangeEnd } = numericHadithRange(reference, true);
    const installed = await this.loadInstalledBook(collection.id);
    if (installed) {
      const results: HadithResult[] = [];
      for (let hadithNumber = start; hadithNumber <= rangeEnd; hadithNumber++) {
        if (ctx.signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
        const itemReference: HadithReference = {
          kind: 'hadith', collectionId: reference.collectionId, hadithNumber,
          ...(reference.referenceSystem ? { referenceSystem: reference.referenceSystem } : {}),
        };
        const record = await this.resolveInstalledRecord(installed, itemReference, collection, ctx.signal);
        if (record === undefined) throw notFound(itemReference, collection);
        results.push(this.resultFromRecord(itemReference, collection, translation, record));
      }
      return results;
    }
    if (!(await this.isRangeCached([reference], translation.id))) assertRangeSize(start, rangeEnd, 200, 'Hadith range');
    return fetchHadithRangeBatches(this, reference, translation, ctx, true);
  }

  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    return providerHealth(this.metadata.id, async () => (await this.http.getJson<unknown>(`${BASE}/books.json`, ctx.signal)).status);
  }
}