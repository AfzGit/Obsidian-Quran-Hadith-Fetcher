import type { FetchContext, ProviderHealth, QuranProvider } from '../../domain/provider';
import type { Ayah, ProviderCapabilities, ProviderMetadata, QuranReference, QuranResult, TranslationDefinition } from '../../domain/models';
import { AppError } from '../../core/errors';
import type { HttpClient } from '../../core/http';
import { normalizeLanguageCode } from '../../core/languages';
import { normalizeQuranTranslationMetadata } from '../../core/catalog';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { mapWithConcurrency, shouldFetchWholeQuranSurah } from '../../core/fetch';
import { asRecord, ayahRangeCached, makeAyah, providerHealth, quranResult, rangeNumbers, reportQuranAyahs, str, translationValue } from '../shared';
const BASE_URL = 'https://api.alquran.cloud/v1';
const ARABIC_EDITION = 'quran-uthmani';
interface Edition { identifier?: string; language?: string; name?: string; englishName?: string; format?: string; type?: string; }
interface SurahResponse { number?: number; name?: string; englishName?: string; englishNameTranslation?: string; numberOfAyahs?: number; ayahs?: Array<{ numberInSurah?: number; text?: string }>; }
interface AyahEditionResponse { number?: number; numberInSurah?: number; identifier?: string; text?: string;
  edition?: { identifier?: string; language?: string; englishName?: string; name?: string };
  surah?: { englishName?: string; name?: string };
  ayah?: { numberInSurah?: number; text?: string; surah?: { englishName?: string; name?: string } }; }
interface CachedAyah { surahName: string; ayah: Ayah; }
function editionsFrom(raw: unknown): Edition[] { const data = asRecord(raw)?.data;
  return Array.isArray(data) ? data.filter((x): x is Edition => typeof x === 'object' && x !== null) : []; }
function surahFrom(raw: unknown): SurahResponse | undefined { const data = asRecord(asRecord(raw)?.data);
  return data ? data as SurahResponse : undefined; }
function ayahEditionsFrom(raw: unknown): AyahEditionResponse[] { const data = asRecord(raw)?.data;
  if (Array.isArray(data)) return data.filter((x): x is AyahEditionResponse => typeof x === 'object' && x !== null);
  return asRecord(data) ? [data as AyahEditionResponse] : []; }
export class AlQuranCloudProvider implements QuranProvider {
  readonly metadata: ProviderMetadata = { id: 'alquran-cloud', name: 'Al Quran Cloud', kind: 'quran', baseUrl: 'https://alquran.cloud', projectUrl: 'https://alquran.cloud' };
  readonly capabilities: ProviderCapabilities = { arabicText: true, englishTranslation: true, multipleTranslations: true, collectionListing: false, rangeRetrieval: true, grading: false, metadata: true, directSourceUrls: true, search: false };
  private readonly cache: CacheStore;
  private readonly ayahLoads = new SingleFlight<CachedAyah>();
  private readonly surahLoads = new SingleFlight<SurahResponse | undefined>();
  private translationsCache: TranslationDefinition[] | null = null;
  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, cacheStore?: CacheStore) {
    this.cache = cacheStore ?? new MemoryCacheStore(); }
  async listTranslations(ctx: FetchContext): Promise<TranslationDefinition[]> {
    if (this.translationsCache) return this.translationsCache.map(x => ({ ...x }));
    const raw = await this.http.getJson<unknown>(`${BASE_URL}/edition/type/translation`, ctx.signal);
    const translations = editionsFrom(raw.json)
      .filter(e => e.format === 'text' && e.type === 'translation' && !!str(e.identifier))
      .map(e => normalizeQuranTranslationMetadata({ id: str(e.identifier)!, language: normalizeLanguageCode(str(e.language) ?? 'unknown'),
        name: str(e.name) ?? str(e.englishName) ?? str(e.identifier)!, author: str(e.englishName) ?? str(e.name) ?? str(e.identifier)!, providerId: this.metadata.id, }));
    if (!translations.length) throw new AppError('No Quran translations were found from Al Quran Cloud.', 'parse', raw.status);
    translations.sort((a, b) => (a.id === 'en.hilali' ? -1 : b.id === 'en.hilali' ? 1 : a.name.localeCompare(b.name)));
    this.translationsCache = translations;
    return translations.map(x => ({ ...x })); }
  async isRangeCached(reference: QuranReference, translationId: string): Promise<boolean> {
    return this.cacheEnabled() && ayahRangeCached<CachedAyah>(this.cache, reference, number => this.cacheKey(reference.surah, number, translationId), value => this.hasComplete(value?.ayah)); }
  async fetchQuran(reference: QuranReference, translation: TranslationDefinition, ctx: FetchContext): Promise<QuranResult> {
    if (translation.providerId !== this.metadata.id) throw new AppError('Translation belongs to a different provider.', 'validation');
    const numbers = rangeNumbers(reference.startAyah, reference.endAyah), cached = new Map<number, CachedAyah>(), sources = new Map<number, 'online' | 'cache'>();
    if (this.cacheEnabled()) {
      const entries = await Promise.all(numbers.map(async number => ({ number, entry: await this.cache.get<CachedAyah>(this.cacheKey(reference.surah, number, translation.id)) })));
      for (const { number, entry } of entries) if (entry?.value) { cached.set(number, structuredClone(entry.value)); sources.set(number, 'cache'); } }
    const missing = numbers.filter(number => !this.hasComplete(cached.get(number)?.ayah));
    if (missing.length) { if (shouldFetchWholeQuranSurah(reference, missing.length, 2, 2, 4)) {
        const [arabicRaw, translationRaw] = await Promise.all([
          this.loadSurah(reference.surah, ARABIC_EDITION, ctx), this.loadSurah(reference.surah, translation.id, ctx), ]);
        this.seedFromSurahs(reference.surah, reference, translation, arabicRaw, translationRaw, cached);
        for (const number of numbers) sources.set(number, 'online');
      } else { const fetched = await mapWithConcurrency(missing, 4, number => this.fetchAyah(reference.surah, number, translation, ctx));
        for (const value of fetched) { const number = value.ayah.reference.startAyah; cached.set(number, value); sources.set(number, 'online'); }
        if (this.cacheEnabled()) {
          await Promise.all(fetched.map(value => setCacheBestEffort(this.cache, { version: 1, key: this.cacheKey(reference.surah, value.ayah.reference.startAyah, translation.id), storedAt: Date.now(), value }))); } } }
    const ayahs = numbers.map(number => cached.get(number)?.ayah).filter((ayah): ayah is Ayah => Boolean(ayah));
    if (ayahs.length !== numbers.length || !ayahs.some(ayah => ayah.arabic || ayah.translation)) throw new AppError('No Quran text was found for the selected reference.', 'parse');
    reportQuranAyahs(ctx, reference.surah, ayahs, ayah => ({ source: sources.get(ayah.reference.startAyah) ?? 'online' }));
    return quranResult(this.metadata, reference, cached.get(reference.startAyah)?.surahName ?? `Surah ${reference.surah}`, ayahs, this.makeSourceUrl(reference, translation.id), translation); }
  private cacheKey(surah: number, ayah: number, translation: string): string {
    return makeCacheKey({ provider: this.metadata.id, surah, ayah, translation }); }
  private hasComplete(ayah: Ayah | undefined): boolean { return Boolean(ayah?.arabic && ayah.translation?.text); }
  private makeSourceUrl(reference: QuranReference, translationId: string): string { return reference.startAyah === reference.endAyah
      ? `${BASE_URL}/ayah/${reference.surah}:${reference.startAyah}/editions/${encodeURIComponent(translationId)}`
      : `${BASE_URL}/surah/${reference.surah}/${encodeURIComponent(translationId)}`; }
  private fetchAyahUrl(surah: number, ayah: number, edition: string): string { return `${BASE_URL}/ayah/${surah}:${ayah}/${encodeURIComponent(edition)}`; }
  private fetchAyah(surah: number, ayah: number, translation: TranslationDefinition, ctx: FetchContext): Promise<CachedAyah> {
    return this.ayahLoads.run(`${surah}:${ayah}:${translation.id}`, async () => { const [arabicRaw, translationRaw] = await Promise.all([
        this.http.getJson<unknown>(this.fetchAyahUrl(surah, ayah, ARABIC_EDITION), ctx.signal),
        this.http.getJson<unknown>(this.fetchAyahUrl(surah, ayah, translation.id), ctx.signal), ]);
      const arabicEntry = this.parseSingleAyah(arabicRaw.json, ARABIC_EDITION), translationEntry = this.parseSingleAyah(translationRaw.json, translation.id);
      if (!arabicEntry.text && !translationEntry.text) throw new AppError('No Quran text was found for the selected reference.', 'parse', translationRaw.status);
      return { surahName: arabicEntry.surahName ?? translationEntry.surahName ?? `Surah ${surah}`,
        ayah: makeAyah(surah, ayah, { arabic: arabicEntry.text, translation: translationEntry.text ? translationValue(this.metadata.id, translation, translationEntry.text) : undefined }), }; }); }
  private loadSurah(surah: number, edition: string, ctx: FetchContext): Promise<SurahResponse | undefined> {
    return this.surahLoads.run(`${surah}:${edition}`, async () =>
      surahFrom((await this.http.getJson<unknown>(`${BASE_URL}/surah/${surah}/${encodeURIComponent(edition)}`, ctx.signal)).json)); }
  private parseSingleAyah(raw: unknown, expectedEdition: string): { text?: string; surahName?: string } {
    for (const entry of ayahEditionsFrom(raw)) { const edition = asRecord(entry.edition), nestedAyah = asRecord(entry.ayah);
      const ayah = nestedAyah ?? entry as unknown as Record<string, unknown>;
      if ((str(entry.identifier) ?? str(edition?.identifier)) !== expectedEdition) continue;
      const surah = asRecord(ayah.surah) ?? asRecord(entry.surah);
      return { text: str(ayah.text), surahName: str(surah?.englishName) ?? str(surah?.name) }; }
    return {}; }
  private seedFromSurahs(surah: number, reference: QuranReference, translation: TranslationDefinition, arabic: SurahResponse | undefined, translated: SurahResponse | undefined, cached: Map<number, CachedAyah>): void {
    const arabicMap = new Map((arabic?.ayahs ?? []).map(item => [item.numberInSurah ?? -1, item.text ?? '']));
    const translationMap = new Map((translated?.ayahs ?? []).map(item => [item.numberInSurah ?? -1, item.text ?? '']));
    const surahName = str(translated?.englishName) ?? str(arabic?.englishName) ?? `Surah ${surah}`;
    const numbers = new Set<number>([...arabicMap.keys(), ...translationMap.keys()]);
    for (const number of numbers) { if (number < 1) continue;
      const arabicText = str(arabicMap.get(number)), translatedText = str(translationMap.get(number));
      if (!arabicText && !translatedText) continue;
      const value: CachedAyah = { surahName,
        ayah: makeAyah(surah, number, { arabic: arabicText, translation: translatedText ? translationValue(this.metadata.id, translation, translatedText) : undefined }), };
      cached.set(number, value);
      if (this.cacheEnabled()) void setCacheBestEffort(this.cache, { version: 1, key: this.cacheKey(surah, number, translation.id), storedAt: Date.now(), value }); }
    if (!numbers.size && reference.startAyah <= reference.endAyah) throw new AppError('No Quran text was found for the selected reference.', 'parse'); }
  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    return providerHealth(this.metadata.id, async () => (await this.http.getJson<unknown>(`${BASE_URL}/ayah/1:1/quran-uthmani`, ctx.signal)).status); } }
