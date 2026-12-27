import type { FetchContext, ProviderHealth, QuranProvider } from '../../domain/provider';
import type { Ayah, ProviderCapabilities, ProviderMetadata, QuranReference, QuranResult, TranslationDefinition } from '../../domain/models';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { isRecord, makeAyah, providerHealth, rangeNumbers, reportQuranAyahs, sliceQuranResult, str, translationValue } from '../shared';
const BASE = 'https://ummahapi.com/api/quran';
const TRANSLATIONS: Array<{ id: string; language: string; name: string }> = [
  { id: 'sahih_international', language: 'en', name: 'Saheeh International' }, { id: 'pickthall', language: 'en', name: 'Pickthall' },
  { id: 'yusuf_ali', language: 'en', name: 'Yusuf Ali' }, { id: 'urdu', language: 'ur', name: 'Urdu' },
  { id: 'turkish', language: 'tr', name: 'Turkish' }, { id: 'indonesian', language: 'id', name: 'Indonesian' },
  { id: 'french', language: 'fr', name: 'French' }, { id: 'german', language: 'de', name: 'German' },
  { id: 'bengali', language: 'bn', name: 'Bengali' }, { id: 'spanish', language: 'es', name: 'Spanish' },
  { id: 'malay', language: 'ms', name: 'Malay' }, { id: 'bosnian', language: 'bs', name: 'Bosnian' }, ];
interface UmmahVerse { ayah?: unknown; arabic?: unknown; translation?: unknown; }
interface UmmahSurahResponse { data?: { surah?: { name_english?: unknown }; verses?: unknown }; }
const toPositiveInteger = (value: unknown): number | undefined => typeof value === 'number' && Number.isInteger(value) && value > 0 ? value
  : typeof value === 'string' && /^\d+$/u.test(value.trim()) && Number(value) > 0 ? Number(value) : undefined;
export class UmmahApiQuranProvider implements QuranProvider {
  readonly metadata: ProviderMetadata = { id: 'ummahapi', name: 'UmmahAPI', kind: 'quran', baseUrl: BASE, projectUrl: 'https://ummahapi.com/api/docs' };
  readonly capabilities: ProviderCapabilities = { arabicText: true, englishTranslation: true, multipleTranslations: true, collectionListing: false, rangeRetrieval: true, grading: false, metadata: true, directSourceUrls: true, search: false };
  private readonly cache: CacheStore;
  private readonly loads = new SingleFlight<{ result: QuranResult; source: 'online' | 'cache' }>();
  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, cacheStore?: CacheStore) { this.cache = cacheStore ?? new MemoryCacheStore(); }
  async listTranslations(_ctx: FetchContext): Promise<TranslationDefinition[]> {
    return TRANSLATIONS.map(item => ({ ...item, providerId: this.metadata.id })); }
  private cacheKey(surah: number, translationId: string): string {
    return makeCacheKey({ provider: this.metadata.id, surah, translation: translationId }); }
  private hasText(ayah: Ayah | undefined): boolean { return Boolean(ayah?.arabic || ayah?.translation?.text); }
  private coversReference(result: QuranResult, reference: QuranReference): boolean {
    if (!Array.isArray(result.ayahs)) return false;
    const byAyah = new Map(result.ayahs.map(ayah => [ayah.reference.startAyah, ayah]));
    return rangeNumbers(reference.startAyah, reference.endAyah).every(number => this.hasText(byAyah.get(number)));
  }
  private async deleteCache(surah: number, translationId: string): Promise<void> {
    if (!this.cacheEnabled()) return;
    try { await this.cache.delete(this.cacheKey(surah, translationId)); } catch { /* Cache cleanup is best effort. */ }
  }
  async isRangeCached(reference: QuranReference, translationId: string): Promise<boolean> { if (!this.cacheEnabled()) return false;
    const cached = await this.cache.get<QuranResult>(this.cacheKey(reference.surah, translationId));
    return Boolean(cached?.value) && this.coversReference(cached!.value, reference); }
  async fetchQuran(reference: QuranReference, translation: TranslationDefinition, ctx: FetchContext): Promise<QuranResult> {
    if (translation.providerId !== this.metadata.id) throw new AppError('Translation belongs to a different provider.', 'validation');
    let loaded = await this.loadSurah(reference.surah, translation, ctx);
    if (loaded.source === 'cache' && !this.coversReference(loaded.result, reference)) {
      await this.deleteCache(reference.surah, translation.id);
      loaded = await this.loadSurah(reference.surah, translation, ctx, true);
    }
    if (!this.coversReference(loaded.result, reference)) {
      if (loaded.source === 'online') await this.deleteCache(reference.surah, translation.id);
      throw new AppError('No Quran text was found for the selected reference.', 'parse');
    }
    const sliced = sliceQuranResult(structuredClone(loaded.result), reference);
    reportQuranAyahs(ctx, reference.surah, sliced.ayahs, () => ({ source: loaded.source }));
    return sliced;
  }
  private async loadSurah(surah: number, translation: TranslationDefinition, ctx: FetchContext, forceNetwork = false): Promise<{ result: QuranResult; source: 'online' | 'cache' }> {
    const key = this.cacheKey(surah, translation.id);
    const flightKey = forceNetwork ? `${key}&force=1` : key;
    return this.loads.runWithSignal(flightKey, ctx.signal, async flightSignal => {
      if (!forceNetwork && this.cacheEnabled()) { const cached = await this.cache.get<QuranResult>(key);
        if (cached?.value) return { result: structuredClone(cached.value), source: 'cache' as const }; }
      const url = `${BASE}/surah/${surah}?translation=${encodeURIComponent(translation.id)}`;
      const json = (await this.http.getJson<unknown>(url, flightSignal)).json;
      if (!isRecord(json)) throw new AppError(`UmmahAPI returned an unexpected response for surah ${surah}.`, 'parse');
      const raw = json as UmmahSurahResponse;
      const data = isRecord(raw.data) ? raw.data : undefined;
      if (!data || !Array.isArray(data.verses)) {
        throw new AppError(`UmmahAPI returned an unexpected response for surah ${surah}.`, 'parse');
      }
      const byAyah = new Map<number, Ayah>();
      for (const value of data.verses as unknown[]) {
        const verse = isRecord(value) ? value as UmmahVerse : undefined;
        if (!verse) continue;
        const number = toPositiveInteger(verse.ayah);
        if (number === undefined) continue;
        const arabic = str(verse.arabic), text = str(verse.translation);
        if (!arabic && !text) continue;
        byAyah.set(number, makeAyah(surah, number, { arabic, translation: text ? translationValue(this.metadata.id, translation, text) : undefined }));
      }
      if (!byAyah.size) throw new AppError(`Surah ${surah} was not found in UmmahAPI.`, 'parse');
      const numbers = [...byAyah.keys()].sort((a, b) => a - b);
      const endAyah = numbers[numbers.length - 1]!;
      const result: QuranResult = {
        kind: 'quran', reference: { kind: 'quran', surah, startAyah: 1, endAyah },
        surahName: str(data.surah?.name_english) ?? `Surah ${surah}`, ayahs: numbers.map(number => byAyah.get(number)!),
        source: { providerId: this.metadata.id, providerName: this.metadata.name, sourceUrl: url, retrievedAt: new Date().toISOString(), translationId: translation.id, translationName: translation.name }, };
      if (this.cacheEnabled()) await setCacheBestEffort(this.cache, { version: 1, key, storedAt: Date.now(), value: result });
      return { result, source: 'online' as const };
    }); }
  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    return providerHealth(this.metadata.id, async () => (await this.http.getJson<unknown>(`${BASE}/surah/1?translation=sahih_international`, ctx.signal)).status); } }
