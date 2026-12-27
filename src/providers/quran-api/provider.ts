import type { FetchContext, ProviderHealth, QuranProvider } from '../../domain/provider';
import type { Ayah, ProviderCapabilities, ProviderMetadata, QuranReference, QuranResult, TranslationDefinition } from '../../domain/models';
import type { OfflineDatabaseStore } from '../../domain/offline';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { normalizeLanguageCode, sanitizeLanguageCode } from '../../core/languages';
import { parseQuranApiEdition, type ParsedQuranApiEdition } from './parser';
import { normalizeQuranTranslationMetadata } from '../../core/catalog';
import { mapWithConcurrency, shouldFetchWholeQuranSurah } from '../../core/fetch';
import { asRecord, ayahRangeCached, isCancellation, makeAyah, providerHealth, quranResult, rangeNumbers, reportQuranAyahs, translationValue } from '../shared';
const BASE = 'https://cdn.jsdelivr.net/gh/fawazahmed0/quran-api@1';
const EDITIONS_URL = `${BASE}/editions.min.json`;
const ARABIC_EDITION = 'ara-quranacademy';
const CATALOG_TTL_MS = 10 * 60 * 1000;
interface EditionMeta { name?: string; author?: string; language?: string; link?: string; linkmin?: string; }
interface CachedAyah { surahName: string; ayah: Ayah; }
interface SourceInfo { source: 'online' | 'offline' | 'cache'; databaseId?: string; }
function mergePreferBase(base: CachedAyah | undefined, extra: CachedAyah): CachedAyah {
  if (!base) return structuredClone(extra);
  return { surahName: base.surahName || extra.surahName,
    ayah: { ...base.ayah, ...extra.ayah, reference: base.ayah.reference,
      arabic: base.ayah.arabic ?? extra.ayah.arabic,
      translation: base.ayah.translation ?? extra.ayah.translation,
      footnotes: base.ayah.footnotes ?? extra.ayah.footnotes }, };
}
export class QuranApiProvider implements QuranProvider {
  readonly metadata: ProviderMetadata = { id: 'quran-api', name: 'Quran API', kind: 'quran', baseUrl: BASE, projectUrl: 'https://github.com/fawazahmed0/quran-api' };
  readonly capabilities: ProviderCapabilities = { arabicText: true, englishTranslation: true, multipleTranslations: true, collectionListing: false, rangeRetrieval: true, grading: false, metadata: true, directSourceUrls: true, search: false };
  private readonly cache: CacheStore;
  private readonly verseLoads = new SingleFlight<CachedAyah>();
  private readonly chapterLoads = new SingleFlight<ParsedQuranApiEdition>();
  private readonly catalogLoads = new SingleFlight<TranslationDefinition[]>();
  private translationsCache: TranslationDefinition[] | null = null;
  private translationsCachedAt = 0;
  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, private readonly offline?: OfflineDatabaseStore, cacheStore?: CacheStore) {
    this.cache = cacheStore ?? new MemoryCacheStore(); }
  private async installedTranslations(): Promise<TranslationDefinition[]> {
    if (!this.offline) return [];
    let installed;
    try { installed = await this.offline.listInstalled(); } catch { return []; }
    return installed
      .filter(item => item.providerId === this.metadata.id && item.id.startsWith('quran-api:') && item.id !== 'quran-api:arabic')
      .map(item => { const edition = item.id.slice('quran-api:'.length), separator = item.label.lastIndexOf(' — ');
        const language = sanitizeLanguageCode(separator > 0 ? item.label.slice(separator + 3) : '') ?? 'en';
        const author = separator > 0 ? item.label.slice(0, separator) : item.label;
        return normalizeQuranTranslationMetadata({ id: edition, language, name: author, author, providerId: this.metadata.id }); });
  }
  private parseCatalog(raw: unknown): TranslationDefinition[] {
    const unique = new Map<string, TranslationDefinition>();
    for (const value of Object.values(asRecord(raw) ?? {})) {
      const edition = asRecord(value) as EditionMeta | undefined;
      if (!edition) continue;
      const id = typeof edition.name === 'string' ? edition.name.trim() : '';
      const language = typeof edition.language === 'string' ? edition.language.trim() : '';
      if (!id || !language || /^arabic$/iu.test(language)) continue;
      const definition = normalizeQuranTranslationMetadata({ id, language: normalizeLanguageCode(language), name: id,
        author: typeof edition.author === 'string' && edition.author.trim() ? edition.author.trim() : id, providerId: this.metadata.id, });
      unique.set(`${definition.language}\u0000${definition.id}`, definition);
    }
    return this.sortTranslations([...unique.values()]);
  }
  private sortTranslations(items: TranslationDefinition[]): TranslationDefinition[] {
    return items.sort((a, b) => {
      const ah = /^en$/iu.test(a.language) && /muhammadtaqiudd/iu.test(a.id), bh = /^en$/iu.test(b.language) && /muhammadtaqiudd/iu.test(b.id);
      if (ah !== bh) return ah ? -1 : 1;
      const ae = a.language === 'en', be = b.language === 'en';
      if (ae !== be) return ae ? -1 : 1;
      return (a.author ?? '').localeCompare(b.author ?? '') || a.language.localeCompare(b.language) || a.id.localeCompare(b.id);
    });
  }
  async listTranslations(ctx: FetchContext): Promise<TranslationDefinition[]> {
    if (this.translationsCache && Date.now() - this.translationsCachedAt < CATALOG_TTL_MS) return this.translationsCache.map(x => ({ ...x }));
    let translations: TranslationDefinition[];
    try {
      translations = await this.catalogLoads.runWithSignal('editions', ctx.signal, async flightSignal => {
        const raw = await this.http.getJson<unknown>(EDITIONS_URL, flightSignal);
        return this.parseCatalog(raw.json);
      });
    } catch (error) {
      if (isCancellation(error, ctx)) throw error;
      const installed = await this.installedTranslations();
      if (installed.length) return installed;
      throw error;
    }
    if (!translations.length) {
      const installed = await this.installedTranslations();
      if (installed.length) return installed;
      throw new AppError('No Quran translations were returned by Quran API.', 'parse');
    }
    const merged = new Map(translations.map(item => [`${item.language}\u0000${item.id}`, item]));
    for (const item of await this.installedTranslations()) {
      const key = `${item.language}\u0000${item.id}`;
      if (!merged.has(key)) merged.set(key, item);
    }
    const sorted = this.sortTranslations([...merged.values()]);
    this.translationsCache = sorted;
    this.translationsCachedAt = Date.now();
    return sorted.map(x => ({ ...x })); }
  private cacheKey(surah: number, ayah: number, translation: string): string {
    return makeCacheKey({ provider: this.metadata.id, surah, ayah, translation }); }
  async isRangeCached(reference: QuranReference, translationId: string): Promise<boolean> { if (!this.cacheEnabled()) return false;
    return ayahRangeCached<CachedAyah>(this.cache, reference, number => this.cacheKey(reference.surah, number, translationId), value => Boolean(value?.ayah.arabic && value.ayah.translation?.text)); }
  private async readOfflineJson(ctx: FetchContext, databaseId: string, partId: string): Promise<unknown> {
    if (!this.offline) return null;
    try { return await this.offline.getJson<unknown>(databaseId, partId); }
    catch (error) {
      if (isCancellation(error, ctx)) throw error;
      console.warn(`[Quran Hadith Fetcher] Quran API offline part ${databaseId}:${partId} could not be read; falling back.`, error);
      return null;
    }
  }
  async fetchQuran(reference: QuranReference, translation: TranslationDefinition, ctx: FetchContext): Promise<QuranResult> {
    if (translation.providerId !== this.metadata.id) throw new AppError('Translation belongs to a different provider.', 'validation');
    const numbers = rangeNumbers(reference.startAyah, reference.endAyah), cached = new Map<number, CachedAyah>();
    const arabicSources = new Map<number, SourceInfo>(), translationSources = new Map<number, SourceInfo>();
    const [offlineArabic, offlineTranslation] = await Promise.all([
      this.readOfflineJson(ctx, 'quran-api:arabic', 'arabic'),
      this.readOfflineJson(ctx, `quran-api:${translation.id}`, 'translation'), ]);
    const arabicOffline = offlineArabic !== null && offlineArabic !== undefined ? parseQuranApiEdition(offlineArabic, reference) : null;
    const translationOffline = offlineTranslation !== null && offlineTranslation !== undefined ? parseQuranApiEdition(offlineTranslation, reference) : null;
    for (const number of numbers) {
      const arabic = arabicOffline?.verses.get(number), text = translationOffline?.verses.get(number);
      if (!arabic && !text) continue;
      const surahName = translationOffline?.surahName ?? arabicOffline?.surahName ?? `Surah ${reference.surah}`;
      cached.set(number, this.makeCachedAyah(reference, number, translation, arabic, text, surahName));
      if (arabic) arabicSources.set(number, { source: 'offline', databaseId: 'quran-api:arabic' });
      if (text) translationSources.set(number, { source: 'offline', databaseId: `quran-api:${translation.id}` });
    }
    if (this.cacheEnabled()) {
      const cacheCandidates = numbers.filter(number => { const ayah = cached.get(number)?.ayah; return !ayah?.arabic || !ayah?.translation?.text; });
      if (cacheCandidates.length) {
        const entries = await Promise.all(cacheCandidates.map(async number => ({ number, entry: await this.cache.get<CachedAyah>(this.cacheKey(reference.surah, number, translation.id)) })));
        for (const { number, entry } of entries) if (entry?.value) {
          const before = cached.get(number)?.ayah;
          const merged = mergePreferBase(cached.get(number), entry.value);
          cached.set(number, merged);
          if (!before?.arabic && merged.ayah.arabic) arabicSources.set(number, { source: 'cache' });
          if (!before?.translation?.text && merged.ayah.translation?.text) translationSources.set(number, { source: 'cache' });
        }
      }
    }
    const stillMissing = numbers.filter(number => { const ayah = cached.get(number)?.ayah; return !ayah?.arabic || !ayah.translation?.text; });
    const writes: Promise<void>[] = [];
    const write = (number: number, value: CachedAyah): void => {
      if (this.cacheEnabled()) writes.push(setCacheBestEffort(this.cache, { version: 1, key: this.cacheKey(reference.surah, number, translation.id), storedAt: Date.now(), value })); };
    if (stillMissing.length && shouldFetchWholeQuranSurah(reference, stillMissing.length, 2, 2, 4)) {
      const needsArabic = stillMissing.some(number => !cached.get(number)?.ayah.arabic);
      const needsTranslation = stillMissing.some(number => !cached.get(number)?.ayah.translation?.text);
      const [arabicRaw, translationRaw] = await Promise.all([
        needsArabic ? this.loadChapter(ARABIC_EDITION, reference.surah, ctx) : Promise.resolve(null),
        needsTranslation ? this.loadChapter(translation.id, reference.surah, ctx) : Promise.resolve(null), ]);
      for (const number of stillMissing) {
        const arabic = arabicRaw?.verses.get(number), text = translationRaw?.verses.get(number);
        if (!arabic && !text) continue;
        const before = cached.get(number)?.ayah;
        const merged = mergePreferBase(cached.get(number), this.makeCachedAyah(reference, number, translation, arabic, text, arabicRaw?.surahName ?? translationRaw?.surahName));
        if (!before?.arabic && merged.ayah.arabic) arabicSources.set(number, { source: 'online' });
        if (!before?.translation?.text && merged.ayah.translation?.text) translationSources.set(number, { source: 'online' });
        cached.set(number, merged);
        write(number, merged);
      }
    } else if (stillMissing.length) {
      const fetched = await mapWithConcurrency(stillMissing, 4, number => { const existing = cached.get(number)?.ayah;
        return this.fetchVerse(reference.surah, number, translation, ctx, !existing?.arabic, !existing?.translation?.text); });
      for (const value of fetched) { const number = value.ayah.reference.startAyah, before = cached.get(number)?.ayah;
        const merged = mergePreferBase(cached.get(number), value);
        if (!before?.arabic && merged.ayah.arabic) arabicSources.set(number, { source: 'online' });
        if (!before?.translation?.text && merged.ayah.translation?.text) translationSources.set(number, { source: 'online' });
        cached.set(number, merged);
        write(number, merged); } }
    await Promise.all(writes);
    const ayahs = numbers.map(number => cached.get(number)?.ayah).filter((ayah): ayah is Ayah => Boolean(ayah));
    if (ayahs.length !== numbers.length || !ayahs.every(ayah => ayah.arabic || ayah.translation?.text)) throw new AppError('No Quran text was found for the selected reference.', 'parse');
    reportQuranAyahs(ctx, reference.surah, ayahs, ayah => {
      const number = ayah.reference.startAyah;
      const direct = ayah.translation?.text
        ? translationSources.get(number) ?? arabicSources.get(number)
        : arabicSources.get(number) ?? translationSources.get(number);
      return { source: direct?.source ?? 'online', ...(direct?.databaseId ? { databaseId: direct.databaseId } : {}) };
    });
    const first = cached.get(reference.startAyah);
    return quranResult(this.metadata, reference, first?.surahName ?? translationOffline?.surahName ?? arabicOffline?.surahName ?? `Surah ${reference.surah}`, ayahs, this.makeSourceUrl(reference, translation.id), translation); }
  private makeSourceUrl(reference: QuranReference, translationId: string): string { return reference.startAyah === reference.endAyah
      ? `${BASE}/editions/${encodeURIComponent(translationId)}/${reference.surah}/${reference.startAyah}.json`
      : `${BASE}/editions/${encodeURIComponent(translationId)}/${reference.surah}.json`; }
  private makeCachedAyah(reference: QuranReference, number: number, translation: TranslationDefinition, arabic?: string, text?: string, surahName?: string): CachedAyah {
    return { surahName: surahName ?? `Surah ${reference.surah}`,
      ayah: makeAyah(reference.surah, number, { arabic, translation: text ? translationValue(this.metadata.id, translation, text) : undefined }), }; }
  private fetchVerse(surah: number, ayah: number, translation: TranslationDefinition, ctx: FetchContext, needArabic: boolean, needTranslation: boolean): Promise<CachedAyah> {
    const key = `${surah}:${ayah}:${translation.id}:ar=${needArabic}:en=${needTranslation}`;
    return this.verseLoads.runWithSignal(key, ctx.signal, async flightSignal => {
      const reference: QuranReference = { kind: 'quran', surah, startAyah: ayah, endAyah: ayah };
      const [arabicRaw, translationRaw] = await Promise.all([
        needArabic ? this.http.getJson<unknown>(`${BASE}/editions/${encodeURIComponent(ARABIC_EDITION)}/${surah}/${ayah}.min.json`, flightSignal) : Promise.resolve(null),
        needTranslation ? this.http.getJson<unknown>(`${BASE}/editions/${encodeURIComponent(translation.id)}/${surah}/${ayah}.min.json`, flightSignal) : Promise.resolve(null), ]);
      const arabic = arabicRaw ? parseQuranApiEdition(arabicRaw.json, reference) : { surahName: `Surah ${surah}`, verses: new Map<number, string>() };
      const translated = translationRaw ? parseQuranApiEdition(translationRaw.json, reference) : { surahName: arabic.surahName, verses: new Map<number, string>() };
      const arabicText = needArabic ? arabic.verses.get(ayah) : undefined;
      const text = needTranslation ? translated.verses.get(ayah) : undefined;
      if ((needArabic && !arabicText) || (needTranslation && !text)) {
        throw new AppError('No Quran text was found for the selected reference.', 'parse', (needArabic ? arabicRaw : translationRaw)?.status);
      }
      const value = this.makeCachedAyah(reference, ayah, translation, arabicText, text, arabic.surahName || translated.surahName);
      if (!value.ayah.arabic && !value.ayah.translation) throw new AppError('No Quran text was found for the selected reference.', 'parse');
      return value; }); }
  private loadChapter(edition: string, surah: number, ctx: FetchContext): Promise<ParsedQuranApiEdition> {
    return this.chapterLoads.runWithSignal(`${edition}:${surah}`, ctx.signal, async flightSignal => {
      const response = await this.http.getJson<unknown>(`${BASE}/editions/${encodeURIComponent(edition)}/${surah}.min.json`, flightSignal);
      const parsed = parseQuranApiEdition(response.json, { kind: 'quran', surah, startAyah: 1, endAyah: 1 });
      if (!parsed.verses.size) throw new AppError(`Quran API returned no usable verses for surah ${surah}.`, 'parse', response.status);
      return parsed;
    }); }
  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    return providerHealth(this.metadata.id, async () => (await this.http.getJson<unknown>(`${BASE}/editions/${encodeURIComponent(ARABIC_EDITION)}/1/1.min.json`, ctx.signal)).status); } }
