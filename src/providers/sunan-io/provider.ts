import type { FetchContext, HadithProvider, ProviderHealth } from '../../domain/provider';
import type { CollectionDefinition, HadithReference, HadithResult, ProviderCapabilities, ProviderMetadata, TranslationDefinition } from '../../domain/models';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { makeCacheKey, MemoryCacheStore, SingleFlight, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { assertRangeSize } from '../../core/fetch';
import { normalizeHadithCollectionMetadata } from '../../core/catalog';
import { asRecord, cachedHadithRange, fetchHadithRangeBatches, numericHadithRange, providerHealth } from '../shared';
import { SUNAN_IO_COLLECTION_BY_ID, SUNAN_IO_COLLECTIONS, type SunanCollectionDefinition } from './collections';
import { parseSunanHadithDetail, parseSunanNumberSearch, parseSunanRequestedNumber, parseSunanTranslation, type SunanParsedNumber, type SunanSearchItem } from './parser';

const BASE = 'https://sunan.io';
const API_URL = `${BASE}/api/query`;
const TRANSLATIONS: readonly TranslationDefinition[] = [
  { id: 'en', language: 'en', name: 'English', providerId: 'sunan-io' },
  { id: 'fr', language: 'fr', name: 'French', providerId: 'sunan-io' },
];
const SEARCH_LIMIT = 50;
const SEARCH_CACHE_LIMIT = 32;

function notFound(reference: HadithReference, collection: Pick<CollectionDefinition, 'name'>): AppError {
  return new AppError(`Hadith ${reference.collectionId}:${reference.hadithNumber} was not found in ${collection.name} on Sunan.io.`, 'parse');
}
function searchValueMatchesRequest(value: string, parsed: SunanParsedNumber): boolean {
  const parts = value.split('/').map(part => part.trim()).filter(Boolean);
  const candidates = parts.map(parseSunanRequestedNumber).filter((candidate): candidate is SunanParsedNumber => candidate !== undefined);
  if (!candidates.length) return false;
  return candidates.some(candidate => candidate.base === parsed.base
    && (!candidate.letter || !parsed.letter || candidate.letter === parsed.letter));
}
function searchItemMatchesRequest(entry: SunanSearchItem, parsed: SunanParsedNumber, numbering: 'printed' | 'harf'): boolean {
  const primary = numbering === 'harf' ? entry.harfNumber : entry.printedNumber;
  const field = primary !== undefined ? primary : entry.number;
  return field === undefined ? true : searchValueMatchesRequest(field, parsed);
}

export class SunanIoProvider implements HadithProvider {
  readonly metadata: ProviderMetadata = {
    id: 'sunan-io', name: 'Sunan.io (AI Translated)', kind: 'hadith', baseUrl: BASE, projectUrl: BASE,
  };
  readonly capabilities: ProviderCapabilities = {
    arabicText: true, englishTranslation: true, multipleTranslations: true, collectionListing: true,
    rangeRetrieval: true, grading: false, metadata: true, directSourceUrls: true, search: true,
  };
  private readonly cache: CacheStore;
  private readonly hadithLoads = new SingleFlight<HadithResult>();
  private readonly searchLoads = new SingleFlight<SunanSearchItem[]>();
  private readonly searchCache = new Map<string, SunanSearchItem[]>();

  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, cacheStore?: CacheStore) {
    this.cache = cacheStore ?? new MemoryCacheStore();
  }

  async listCollections(_ctx: FetchContext): Promise<CollectionDefinition[]> {
    return SUNAN_IO_COLLECTIONS.map(({ id, name, providerId, author }) =>
      normalizeHadithCollectionMetadata({ id, name, providerId, author }));
  }

  async listTranslations(_ctx: FetchContext): Promise<TranslationDefinition[]> {
    return TRANSLATIONS.map(translation => ({ ...translation }));
  }

  private numberingFor(reference: HadithReference, collection: Pick<SunanCollectionDefinition, 'id'>): 'printed' | 'harf' {
    if (reference.referenceSystem === 'provider' || collection.id === 'malik') return 'harf';
    return 'printed';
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

  private async query(body: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    if (!this.http.postJson) throw new AppError('Sunan.io requires JSON requests, which this client cannot send.', 'network');
    try {
      return (await this.http.postJson<unknown>(API_URL, body, signal, { headers: { Accept: 'application/json' } })).json;
    } catch (error) {
      if (error instanceof AppError && error.kind === 'http' && error.status === 400) {
        throw new AppError('The requested Hadith reference was not accepted by Sunan.io.', 'parse', 400, { cause: error });
      }
      throw error;
    }
  }

  private async numberSearch(collection: SunanCollectionDefinition, parsed: SunanParsedNumber, numbering: 'printed' | 'harf', signal: AbortSignal): Promise<SunanSearchItem[]> {
    const key = `${collection.sunanBookId}:${numbering}:${parsed.base}`;
    const cached = this.cacheEnabled() ? this.searchCache.get(key) : undefined;
    if (cached) {
      this.searchCache.delete(key);
      this.searchCache.set(key, cached);
      return cached;
    }
    return this.searchLoads.runWithSignal(key, signal, async sharedSignal => {
      const again = this.cacheEnabled() ? this.searchCache.get(key) : undefined;
      if (again) {
        this.searchCache.delete(key);
        this.searchCache.set(key, again);
        return again;
      }
      const raw = await this.query({
        op: 'number_search',
        bookId: collection.sunanBookId,
        number: parsed.base,
        numbering,
        offset: 0,
        limit: SEARCH_LIMIT,
      }, sharedSignal);
      const items = parseSunanNumberSearch(raw);
      if (this.cacheEnabled()) {
        this.searchCache.set(key, items);
        while (this.searchCache.size > SEARCH_CACHE_LIMIT) {
          const oldest = this.searchCache.keys().next().value;
          if (oldest === undefined) break;
          this.searchCache.delete(oldest);
        }
      }
      return items;
    });
  }

  hadithResourceUrl(reference: HadithReference, translationId = 'en'): string | undefined {
    const collection = SUNAN_IO_COLLECTION_BY_ID.get(reference.collectionId);
    if (!collection) return undefined;
    const parsed = parseSunanRequestedNumber(reference.hadithNumber);
    if (!parsed) return undefined;
    const language = translationId === 'fr' ? 'fr' : 'en';
    const numbering = this.numberingFor(reference, collection);
    return `${BASE}/${language}/search/number?books=${collection.sunanBookId}&number=${parsed.base}${numbering === 'harf' ? '&numbering=harf' : ''}`;
  }

  async fetchHadith(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult> {
    if (translation.providerId !== this.metadata.id || !TRANSLATIONS.some(item => item.id === translation.id)) {
      throw new AppError('Translation is not supported by Sunan.io.', 'validation');
    }
    const collection = SUNAN_IO_COLLECTION_BY_ID.get(reference.collectionId);
    if (!collection) throw new AppError('Unknown collection.', 'validation');
    const key = this.cacheKey(reference, translation.id);
    return this.hadithLoads.runWithSignal(key, ctx.signal, async signal => {
      if (!this.cacheEnabled()) this.searchCache.clear();
      if (this.cacheEnabled()) {
        const cached = await this.cache.get<HadithResult>(key);
        if (cached) return structuredClone(cached.value);
      }
      const parsed = parseSunanRequestedNumber(reference.hadithNumber);
      if (!parsed) throw notFound(reference, collection);
      const numbering = this.numberingFor(reference, collection);
      const items = await this.numberSearch(collection, parsed, numbering, signal);
      const entry = items[parsed.letterIndex];
      if (!entry || !searchItemMatchesRequest(entry, parsed, numbering)) throw notFound(reference, collection);
      const [detailRaw, translationRaw] = await Promise.all([
        this.query({ op: 'hadith', id: entry.id }, signal),
        this.query({ op: 'content_translations', entityKind: 'entry', entityId: entry.id, language: translation.language }, signal),
      ]);
      const detail = parseSunanHadithDetail(detailRaw);
      const translated = parseSunanTranslation(translationRaw);
      if (!detail.arabic && !translated) throw notFound(reference, collection);
      const language = translation.language === 'fr' ? 'fr' : 'en';
      const sourceUrl = `${BASE}/${language}/book/${collection.slug}/text/${entry.id}`;
      const result: HadithResult = {
        kind: 'hadith',
        reference,
        collectionName: collection.name,
        ...(detail.title ? { title: detail.title } : {}),
        ...(detail.arabicIsnad ? { arabicIsnad: detail.arabicIsnad } : {}),
        ...(detail.arabic ? { arabic: detail.arabic } : {}),
        ...(translated ? { english: translated } : {}),
        grades: [],
        source: {
          providerId: this.metadata.id,
          providerName: this.metadata.name,
          sourceUrl,
          retrievedAt: new Date().toISOString(),
          collectionId: collection.id,
          collectionName: collection.name,
          translationId: translation.id,
          translationName: translation.name,
        },
      };
      if (this.cacheEnabled()) await setCacheBestEffort(this.cache, { version: 1, key, storedAt: Date.now(), value: result });
      return result;
    });
  }

  async fetchHadithRange(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult[]> {
    const end = reference.endHadithNumber ?? reference.hadithNumber;
    if (end === reference.hadithNumber) return [await this.fetchHadith(reference, translation, ctx)];
    if (translation.providerId !== this.metadata.id || !TRANSLATIONS.some(item => item.id === translation.id)) {
      throw new AppError('Translation is not supported by Sunan.io.', 'validation');
    }
    const { start, end: rangeEnd } = numericHadithRange(reference, true);
    if (!(await this.isRangeCached([reference], translation.id))) assertRangeSize(start, rangeEnd, 200, 'Hadith range');
    return fetchHadithRangeBatches(this, reference, translation, ctx, true);
  }

  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    return providerHealth(this.metadata.id, async () => {
      const raw = await this.query({ op: 'status' }, ctx.signal);
      const status = asRecord(raw);
      if (status?.available === false) throw new AppError('Sunan.io reports its text service is unavailable.', 'parse');
      return 200;
    });
  }
}