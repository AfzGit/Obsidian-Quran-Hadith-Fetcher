import type { FetchContext, ProviderHealth, QuranProvider } from '../../domain/provider';
import type { Ayah, ProviderCapabilities, ProviderMetadata, QuranReference, QuranResult, TranslationDefinition } from '../../domain/models';
import type { OfflineDatabaseStore } from '../../domain/offline';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { makeCacheKey, MemoryCacheStore, SingleFlight, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { parseQuranProjectChapter, parseQuranProjectVerse, type ParsedQuranProjectChapter } from './parser';
import { normalizeQuranTranslationMetadata } from '../../core/catalog';
import { mapWithConcurrency, shouldFetchWholeQuranSurah } from '../../core/fetch';
import { ayahRangeCached, isCancellation, makeAyah, providerHealth, quranResult, rangeNumbers, reportQuranAyahs, translationValue } from '../shared';
const BASE = 'https://quranapi.pages.dev/api';
const TRANSLATIONS: readonly TranslationDefinition[] = [
  { id: 'en', language: 'en', name: 'The Clear Quran', author: 'Dr. Mustafa Khattab', providerId: 'quran-project' },
  { id: 'bn', language: 'bn', name: 'Rawai Al-bayan', author: 'Bayaan Foundation', providerId: 'quran-project' },
  { id: 'ur', language: 'ur', name: 'Fatah Muhammad Jalandhari', author: 'Fatah Muhammad Jalandhari', providerId: 'quran-project' }, ];
interface CachedAyah { surahName: string; ayah: Ayah; }
interface SourceInfo { source: 'online' | 'offline' | 'cache'; databaseId?: string; }
function mergePreferBase(base: CachedAyah | undefined, extra: CachedAyah): CachedAyah {
  if (!base) return structuredClone(extra);
  return { surahName: base.surahName || extra.surahName,
    ayah: { ...base.ayah, ...extra.ayah, reference: base.ayah.reference,
      arabic: base.ayah.arabic ?? extra.ayah.arabic,
      translation: base.ayah.translation ?? extra.ayah.translation } };
}
export class QuranProjectProvider implements QuranProvider {
  readonly metadata: ProviderMetadata = { id: 'quran-project', name: 'Quran Project API', kind: 'quran', baseUrl: 'https://quranapi.pages.dev', projectUrl: 'https://github.com/The-Quran-Project/Quran-API' };
  readonly capabilities: ProviderCapabilities = { arabicText: true, englishTranslation: true, multipleTranslations: true, collectionListing: false, rangeRetrieval: true, grading: false, metadata: true, directSourceUrls: true, search: false };
  private readonly cache: CacheStore;
  private readonly verseLoads = new SingleFlight<CachedAyah>();
  private readonly chapterLoads = new SingleFlight<ParsedQuranProjectChapter>();
  private readonly offline?: OfflineDatabaseStore;
  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, offline?: OfflineDatabaseStore, cacheStore?: CacheStore) {
    this.offline = offline; this.cache = cacheStore ?? new MemoryCacheStore(); }
  async listTranslations(_ctx: FetchContext): Promise<TranslationDefinition[]> { return TRANSLATIONS.map(normalizeQuranTranslationMetadata); }
  async isRangeCached(reference: QuranReference, translationId: string): Promise<boolean> { if (!this.cacheEnabled()) return false;
    return ayahRangeCached<CachedAyah>(this.cache, reference, number => this.cacheKey(reference.surah, number, translationId), value => this.hasComplete(value?.ayah)); }
  private cacheKey(surah: number, ayah: number, translation: string): string { return makeCacheKey({ provider: this.metadata.id, surah, ayah, translation }); }
  private hasComplete(ayah: Ayah | undefined): boolean { return Boolean(ayah?.arabic && ayah.translation?.text); }
  private makeCachedAyah(reference: QuranReference, number: number, translation: TranslationDefinition, arabic?: string, text?: string, surahName?: string): CachedAyah {
    return { surahName: surahName ?? `Surah ${reference.surah}`,
      ayah: makeAyah(reference.surah, number, { arabic, translation: text ? translationValue(this.metadata.id, translation, text) : undefined }) };
  }
  private async readOffline(ctx: FetchContext, surah: number): Promise<unknown> {
    if (!this.offline) return null;
    try { return await this.offline.getJson<unknown>('quran-project:complete', String(surah)); }
    catch (error) {
      if (isCancellation(error, ctx)) throw error;
      console.warn(`[Quran Hadith Fetcher] Quran Project offline surah ${surah} could not be read; falling back.`, error);
      return null;
    }
  }
  async fetchQuran(reference: QuranReference, translation: TranslationDefinition, ctx: FetchContext): Promise<QuranResult> {
    if (translation.providerId !== this.metadata.id || !TRANSLATIONS.some(item => item.id === translation.id)) throw new AppError('Translation belongs to a different provider.', 'validation');
    const numbers = rangeNumbers(reference.startAyah, reference.endAyah), requestedNumbers = new Set(numbers);
    const cached = new Map<number, CachedAyah>();
    const arabicSources = new Map<number, SourceInfo>(), translationSources = new Map<number, SourceInfo>();
    let usedRuntimeSource = false;
    const offlineRaw = await this.readOffline(ctx, reference.surah);
    if (offlineRaw !== null && offlineRaw !== undefined) {
      const parsed = parseQuranProjectChapter(offlineRaw, reference);
      const languageMap = parsed.translations.get(translation.id);
      for (const number of numbers) {
        const arabic = parsed.arabic.get(number), text = languageMap?.get(number);
        if (!arabic && !text) continue;
        cached.set(number, this.makeCachedAyah(reference, number, translation, arabic, text, parsed.surahName));
        if (arabic) arabicSources.set(number, { source: 'offline', databaseId: 'quran-project:complete' });
        if (text) translationSources.set(number, { source: 'offline', databaseId: 'quran-project:complete' });
      }
    }
    if (this.cacheEnabled()) {
      const cacheCandidates = numbers.filter(number => !this.hasComplete(cached.get(number)?.ayah));
      if (cacheCandidates.length) {
        const entries = await Promise.all(cacheCandidates.map(async number => ({ number, entry: await this.cache.get<CachedAyah>(this.cacheKey(reference.surah, number, translation.id)) })));
        for (const { number, entry } of entries) if (entry?.value) {
          const before = cached.get(number)?.ayah;
          const merged = mergePreferBase(cached.get(number), entry.value);
          cached.set(number, merged);
          usedRuntimeSource = true;
          if (!before?.arabic && merged.ayah.arabic) arabicSources.set(number, { source: 'cache' });
          if (!before?.translation?.text && merged.ayah.translation?.text) translationSources.set(number, { source: 'cache' });
        }
      }
    }
    const stillMissing = numbers.filter(number => !this.hasComplete(cached.get(number)?.ayah));
    const writes: Promise<void>[] = [];
    const write = (number: number, value: CachedAyah): void => {
      if (this.cacheEnabled()) writes.push(setCacheBestEffort(this.cache, { version: 1, key: this.cacheKey(reference.surah, number, translation.id), storedAt: Date.now(), value })); };
    if (stillMissing.length && shouldFetchWholeQuranSurah(reference, stillMissing.length, 1, 1, 3)) {
      const parsed = await this.loadChapter(reference.surah, ctx), languageMap = parsed.translations.get(translation.id);
      const chapterNumbers = new Set<number>([...parsed.arabic.keys(), ...(languageMap?.keys() ?? [])]);
      usedRuntimeSource = true;
      for (const number of chapterNumbers) {
        const arabic = parsed.arabic.get(number), text = languageMap?.get(number);
        if (!arabic && !text) continue;
        const existing = cached.get(number), before = existing?.ayah;
        const online = this.makeCachedAyah(reference, number, translation, arabic, text, parsed.surahName);
        const merged = mergePreferBase(existing, online);
        cached.set(number, merged);
        if (requestedNumbers.has(number)) {
          if (!before?.arabic && merged.ayah.arabic) arabicSources.set(number, { source: 'online' });
          if (!before?.translation?.text && merged.ayah.translation?.text) translationSources.set(number, { source: 'online' });
        }
        write(number, merged);
      }
    } else if (stillMissing.length) {
      const fetched = await mapWithConcurrency(stillMissing, 4, number => this.fetchVerse(reference.surah, number, translation, ctx));
      usedRuntimeSource = true;
      for (const value of fetched) {
        const number = value.ayah.reference.startAyah, before = cached.get(number)?.ayah;
        const merged = mergePreferBase(cached.get(number), value);
        cached.set(number, merged);
        if (!before?.arabic && merged.ayah.arabic) arabicSources.set(number, { source: 'online' });
        if (!before?.translation?.text && merged.ayah.translation?.text) translationSources.set(number, { source: 'online' });
        write(number, merged);
      }
    }
    await Promise.all(writes);
    const selected = numbers.map(number => cached.get(number)?.ayah);
    if (selected.some(ayah => !ayah || !this.hasComplete(ayah))) throw new AppError('No Quran text was found for the selected reference.', 'parse');
    const ayahs = selected as Ayah[];
    reportQuranAyahs(ctx, reference.surah, ayahs, ayah => {
      const number = ayah.reference.startAyah;
      const direct = translationSources.get(number) ?? arabicSources.get(number);
      return { source: direct?.source ?? 'online', ...(direct?.databaseId ? { databaseId: direct.databaseId } : {}) };
    });
    const sourceUrl = !usedRuntimeSource ? `${BASE}/${reference.surah}.json`
      : reference.startAyah === reference.endAyah ? `${BASE}/${reference.surah}/${reference.startAyah}.json` : `${BASE}/${reference.surah}.json`;
    return quranResult(this.metadata, reference, cached.get(reference.startAyah)?.surahName ?? `Surah ${reference.surah}`, ayahs, sourceUrl, translation); }
  private fetchVerse(surah: number, ayah: number, translation: TranslationDefinition, ctx: FetchContext): Promise<CachedAyah> {
    return this.verseLoads.runWithSignal(`${surah}:${ayah}:${translation.id}`, ctx.signal, async flightSignal => {
      const response = await this.http.getJson<unknown>(`${BASE}/${surah}/${ayah}.json`, flightSignal);
      const parsed = parseQuranProjectVerse(response.json, { kind: 'quran', surah, startAyah: ayah, endAyah: ayah }, translation);
      if (!parsed.arabic && !parsed.translation) throw new AppError('No Quran text was found for the selected reference.', 'parse', response.status);
      return { surahName: parsed.surahName, ayah: makeAyah(surah, ayah, { arabic: parsed.arabic, translation: parsed.translation ? translationValue(this.metadata.id, translation, parsed.translation) : undefined }) }; });
  }
  private loadChapter(surah: number, ctx: FetchContext): Promise<ParsedQuranProjectChapter> {
    return this.chapterLoads.runWithSignal(String(surah), ctx.signal, async flightSignal => {
      const response = await this.http.getJson<unknown>(`${BASE}/${surah}.json`, flightSignal);
      const parsed = parseQuranProjectChapter(response.json, { kind: 'quran', surah, startAyah: 1, endAyah: 1 });
      const hasAny = parsed.arabic.size > 0 || [...parsed.translations.values()].some(map => map.size > 0);
      if (!hasAny) throw new AppError(`Quran Project returned no usable chapter for surah ${surah}.`, 'parse', response.status);
      return parsed;
    }); }
  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    return providerHealth(this.metadata.id, async () => (await this.http.getJson<unknown>(`${BASE}/1/1.json`, ctx.signal)).status); } }
