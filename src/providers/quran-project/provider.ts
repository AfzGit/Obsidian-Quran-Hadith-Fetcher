import type { FetchContext, ProviderHealth, QuranProvider } from '../../domain/provider';
import type { Ayah, ProviderCapabilities, ProviderMetadata, QuranReference, QuranResult, TranslationDefinition } from '../../domain/models';
import type { OfflineDatabaseStore } from '../../domain/offline';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { makeCacheKey, MemoryCacheStore, SingleFlight, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { parseQuranProjectChapter, parseQuranProjectVerse } from './parser';
import { normalizeQuranTranslationMetadata } from '../../core/catalog';
import { mapWithConcurrency, shouldFetchWholeQuranSurah } from '../../core/fetch';
import { ayahRangeCached, makeAyah, providerHealth, quranResult, rangeNumbers, reportQuranAyahs, translationValue } from '../shared';
const BASE = 'https://quranapi.pages.dev/api';
const TRANSLATIONS: readonly TranslationDefinition[] = [
  { id: 'en', language: 'en', name: 'The Clear Quran', author: 'Dr. Mustafa Khattab', providerId: 'quran-project' },
  { id: 'bn', language: 'bn', name: 'Rawai Al-bayan', author: 'Bayaan Foundation', providerId: 'quran-project' },
  { id: 'ur', language: 'ur', name: 'Fatah Muhammad Jalandhari', author: 'Fatah Muhammad Jalandhari', providerId: 'quran-project' }, ];
interface CachedAyah { surahName: string; ayah: Ayah; }
export class QuranProjectProvider implements QuranProvider {
  readonly metadata: ProviderMetadata = { id: 'quran-project', name: 'Quran Project API', kind: 'quran', baseUrl: 'https://quranapi.pages.dev', projectUrl: 'https://github.com/The-Quran-Project/Quran-API' };
  readonly capabilities: ProviderCapabilities = { arabicText: true, englishTranslation: true, multipleTranslations: true, collectionListing: false, rangeRetrieval: true, grading: false, metadata: true, directSourceUrls: true, search: false };
  private readonly cache: CacheStore;
  private readonly verseLoads = new SingleFlight<CachedAyah>();
  private readonly chapterLoads = new SingleFlight<ReturnType<typeof parseQuranProjectChapter>>();
  private readonly offline?: OfflineDatabaseStore;
  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, offline?: OfflineDatabaseStore, cacheStore?: CacheStore) {
    this.offline = offline; this.cache = cacheStore ?? new MemoryCacheStore(); }
  async listTranslations(_ctx: FetchContext): Promise<TranslationDefinition[]> { return TRANSLATIONS.map(normalizeQuranTranslationMetadata); }
  async isRangeCached(reference: QuranReference, translationId: string): Promise<boolean> { if (!this.cacheEnabled()) return false;
    return ayahRangeCached<CachedAyah>(this.cache, reference, number => this.cacheKey(reference.surah, number, translationId), value => this.hasComplete(value?.ayah)); }
  async fetchQuran(reference: QuranReference, translation: TranslationDefinition, ctx: FetchContext): Promise<QuranResult> {
    if (translation.providerId !== this.metadata.id || !TRANSLATIONS.some(item => item.id === translation.id)) throw new AppError('Translation belongs to a different provider.', 'validation');
    const numbers = rangeNumbers(reference.startAyah, reference.endAyah), cached = new Map<number, CachedAyah>(), sources = new Map<number, 'online' | 'cache'>();
    const offlineRaw = await this.offline?.getJson<unknown>('quran-project:complete', String(reference.surah));
    if (offlineRaw !== null && offlineRaw !== undefined) {
      this.seedChapter(parseQuranProjectChapter(offlineRaw, reference), reference, translation, cached);
      const offlineAyahs = numbers.map(number => cached.get(number)?.ayah).filter((ayah): ayah is Ayah => Boolean(ayah));
      reportQuranAyahs(ctx, reference.surah, offlineAyahs, () => ({ source: 'offline', databaseId: 'quran-project:complete' }));
      return this.buildResult(reference, translation, cached, 'offline'); }
    if (this.cacheEnabled()) {
      const entries = await Promise.all(numbers.map(async number => ({ number, entry: await this.cache.get<CachedAyah>(this.cacheKey(reference.surah, number, translation.id)) })));
      for (const { number, entry } of entries) if (entry?.value) { cached.set(number, structuredClone(entry.value)); sources.set(number, 'cache'); } }
    const missing = numbers.filter(number => !this.hasComplete(cached.get(number)?.ayah));
    if (missing.length && shouldFetchWholeQuranSurah(reference, missing.length, 1, 1, 3)) {
      this.seedChapter(await this.loadChapter(reference.surah, ctx, reference), reference, translation, cached);
      for (const number of numbers) sources.set(number, 'online');
    } else if (missing.length) {
      const fetched = await mapWithConcurrency(missing, 4, number => this.fetchVerse(reference.surah, number, translation, ctx));
      for (const value of fetched) { const number = value.ayah.reference.startAyah; cached.set(number, value); sources.set(number, 'online'); }
      if (this.cacheEnabled()) {
        await Promise.all(fetched.map(value => setCacheBestEffort(this.cache, { version: 1, key: this.cacheKey(reference.surah, value.ayah.reference.startAyah, translation.id), storedAt: Date.now(), value }))); } }
    const present = numbers.map(number => cached.get(number)?.ayah).filter((ayah): ayah is Ayah => Boolean(ayah));
    reportQuranAyahs(ctx, reference.surah, present, ayah => ({ source: sources.get(ayah.reference.startAyah) ?? 'online' }));
    return this.buildResult(reference, translation, cached, 'online'); }
  private buildResult(reference: QuranReference, translation: TranslationDefinition, cached: Map<number, CachedAyah>, sourceMode: 'offline' | 'online'): QuranResult {
    const numbers = rangeNumbers(reference.startAyah, reference.endAyah);
    const ayahs = numbers.map(number => cached.get(number)?.ayah).filter((ayah): ayah is Ayah => Boolean(ayah));
    if (ayahs.length !== numbers.length) throw new AppError('No Quran text was found for the selected reference.', 'parse');
    const sourceUrl = sourceMode === 'offline' ? `${BASE}/${reference.surah}.json`
      : reference.startAyah === reference.endAyah ? `${BASE}/${reference.surah}/${reference.startAyah}.json` : `${BASE}/${reference.surah}.json`;
    return quranResult(this.metadata, reference, cached.get(reference.startAyah)?.surahName ?? `Surah ${reference.surah}`, ayahs, sourceUrl, translation); }
  private cacheKey(surah: number, ayah: number, translation: string): string { return makeCacheKey({ provider: this.metadata.id, surah, ayah, translation }); }
  private hasComplete(ayah: Ayah | undefined): boolean { return Boolean(ayah?.arabic && ayah.translation?.text); }
  private seedChapter(parsed: ReturnType<typeof parseQuranProjectChapter>, reference: QuranReference, translation: TranslationDefinition, cached: Map<number, CachedAyah>): void {
    const languageMap = parsed.translations.get(translation.id);
    for (const number of new Set<number>([...parsed.arabic.keys(), ...(languageMap?.keys() ?? [])])) {
      const arabic = parsed.arabic.get(number), text = languageMap?.get(number);
      if (!arabic && !text) continue;
      const value: CachedAyah = { surahName: parsed.surahName, ayah: makeAyah(reference.surah, number, { arabic, translation: text ? translationValue(this.metadata.id, translation, text) : undefined }) };
      cached.set(number, value);
      if (this.cacheEnabled()) void setCacheBestEffort(this.cache, { version: 1, key: this.cacheKey(reference.surah, number, translation.id), storedAt: Date.now(), value }); } }
  private fetchVerse(surah: number, ayah: number, translation: TranslationDefinition, ctx: FetchContext): Promise<CachedAyah> {
    return this.verseLoads.run(`${surah}:${ayah}:${translation.id}`, async () => {
      const raw = await this.http.getJson<unknown>(`${BASE}/${surah}/${ayah}.json`, ctx.signal);
      const parsed = parseQuranProjectVerse(raw.json, { kind: 'quran', surah, startAyah: ayah, endAyah: ayah }, translation);
      if (!parsed.arabic && !parsed.translation) throw new AppError('No Quran text was found for the selected reference.', 'parse', raw.status);
      return { surahName: parsed.surahName, ayah: makeAyah(surah, ayah, { arabic: parsed.arabic, translation: parsed.translation ? translationValue(this.metadata.id, translation, parsed.translation) : undefined }) }; });
  }
  private loadChapter(surah: number, ctx: FetchContext, reference: QuranReference): Promise<ReturnType<typeof parseQuranProjectChapter>> {
    return this.chapterLoads.run(String(surah), async () => parseQuranProjectChapter((await this.http.getJson<unknown>(`${BASE}/${surah}.json`, ctx.signal)).json, reference)); }
  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    return providerHealth(this.metadata.id, async () => (await this.http.getJson<unknown>(`${BASE}/1/1.json`, ctx.signal)).status); } }
