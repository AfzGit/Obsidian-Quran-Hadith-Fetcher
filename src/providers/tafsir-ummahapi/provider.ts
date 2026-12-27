import type { FetchContext, ProviderHealth, TafsirProvider } from '../../domain/provider';
import type { ProviderCapabilities, ProviderMetadata, QuranReference, TafsirAyah, TafsirDefinition, TafsirResult } from '../../domain/models';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { normalizeLanguageCode } from '../../core/languages';
import { tafsirGroupKey } from '../../core/tafsir';
import { assertRangeSize } from '../../core/fetch';
import { asRecord, isRecord, providerHealth, rangeNumbers, sourceFor, str } from '../shared';
const BASE = 'https://ummahapi.com/api/tafsir';
interface SourceRecord { key?: unknown; name?: unknown; language?: unknown; author?: unknown; }
const cleanTafsirText = (value: string): string => value.replace(/\r\n?/gu, '\n').trim();
const toPositiveInteger = (value: unknown): number | undefined => typeof value === 'number' && Number.isInteger(value) && value > 0 ? value
  : typeof value === 'string' && /^\d+$/u.test(value.trim()) && Number(value) > 0 ? Number(value) : undefined;
function extractTafsirTexts(raw: unknown): Map<number, string> | null {
  const root = asRecord(raw), data = asRecord(root?.data);
  if (!data || !Array.isArray(data.verses)) return null;
  const texts = new Map<number, string>();
  for (const value of data.verses as unknown[]) {
    const item = asRecord(value);
    if (!item) continue;
    const number = toPositiveInteger(item.ayah), text = str(item.text);
    if (number === undefined || !text) continue;
    const cleaned = cleanTafsirText(text);
    if (cleaned) texts.set(number, cleaned);
  }
  return texts;
}
export class UmmahApiTafsirProvider implements TafsirProvider {
  readonly metadata: ProviderMetadata = { id: 'tafsir-ummahapi', name: 'UmmahAPI Tafsir', kind: 'tafsir', baseUrl: BASE, projectUrl: 'https://ummahapi.com/api/docs' };
  readonly capabilities: ProviderCapabilities = { arabicText: true, englishTranslation: true, multipleTranslations: true, collectionListing: false, rangeRetrieval: true, grading: false, metadata: true, directSourceUrls: true, search: false };
  private readonly cache: CacheStore;
  private readonly loads = new SingleFlight<{ raw: unknown; source: 'online' | 'cache' }>();
  private readonly catalogLoads = new SingleFlight<TafsirDefinition[]>();
  private sourcesCache: TafsirDefinition[] | null = null;
  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, cacheStore?: CacheStore) { this.cache = cacheStore ?? new MemoryCacheStore(); }
  private wholeSurahKey(tafsirId: string, surah: number): string {
    return makeCacheKey({ provider: this.metadata.id, tafsir: tafsirId, surah });
  }
  async listTafsirs(ctx: FetchContext): Promise<TafsirDefinition[]> {
    if (this.sourcesCache) return this.sourcesCache.map(item => ({ ...item }));
    const sources = await this.catalogLoads.runWithSignal('sources', ctx.signal, async flightSignal => this.loadSources(flightSignal));
    this.sourcesCache = sources;
    return sources.map(item => ({ ...item }));
  }
  async isRangeCached(reference: QuranReference, tafsirId: string): Promise<boolean> { if (!this.cacheEnabled()) return false;
    const cached = await this.cache.get<unknown>(this.wholeSurahKey(tafsirId, reference.surah));
    if (!cached || cached.value === null || cached.value === undefined) return false;
    const texts = extractTafsirTexts(cached.value);
    return Boolean(texts && rangeNumbers(reference.startAyah, reference.endAyah).every(number => texts.has(number))); }
  private async loadSources(signal: AbortSignal): Promise<TafsirDefinition[]> {
    const json = (await this.http.getJson<unknown>(BASE, signal)).json;
    if (!isRecord(json)) throw new AppError('UmmahAPI Tafsir returned an unexpected source list.', 'parse');
    const data = asRecord(json.data);
    if (!data || !Array.isArray(data.tafasir)) throw new AppError('UmmahAPI Tafsir returned an unexpected source list.', 'parse');
    return data.tafasir.flatMap(value => { const item = isRecord(value) ? value as SourceRecord : undefined;
      if (!item) return [];
      const id = str(item.key), name = str(item.name);
      if (!id || !name) return [];
      const author = str(item.author);
      return [{ id, name, author, language: normalizeLanguageCode(str(item.language) ?? 'en'), providerId: this.metadata.id, groupId: tafsirGroupKey({ name, author }), groupName: name }];
    }).sort((a, b) => a.name.localeCompare(b.name) || a.language.localeCompare(b.language)); }
  private async deleteCache(key: string): Promise<void> {
    if (!this.cacheEnabled()) return;
    try { await this.cache.delete(key); } catch { /* Cache cleanup is best effort. */ }
  }
  private async loadSurah(surah: number, tafsir: TafsirDefinition, ctx: FetchContext, forceNetwork = false): Promise<{ raw: unknown; source: 'online' | 'cache' }> {
    const key = this.wholeSurahKey(tafsir.id, surah);
    const flightKey = forceNetwork ? `${key}&force=1` : key;
    return this.loads.runWithSignal(flightKey, ctx.signal, async flightSignal => {
      if (!forceNetwork && this.cacheEnabled()) {
        const cached = await this.cache.get<unknown>(key);
        if (cached && cached.value !== null && cached.value !== undefined) return { raw: structuredClone(cached.value), source: 'cache' as const };
      }
      const url = `${BASE}/${encodeURIComponent(tafsir.id)}/surah/${surah}`;
      const json = (await this.http.getJson<unknown>(url, flightSignal)).json;
      const texts = extractTafsirTexts(json);
      if (!texts || !texts.size) throw new AppError(`UmmahAPI Tafsir returned an unexpected response for surah ${surah}.`, 'parse');
      if (this.cacheEnabled()) await setCacheBestEffort(this.cache, { version: 1, key, storedAt: Date.now(), value: json });
      return { raw: json, source: 'online' as const };
    });
  }
  async fetchTafsir(reference: QuranReference, tafsir: TafsirDefinition, ctx: FetchContext): Promise<TafsirResult> {
    if (tafsir.providerId !== this.metadata.id) throw new AppError('Tafsir edition belongs to a different provider.', 'validation');
    const numbers = rangeNumbers(reference.startAyah, reference.endAyah);
    if (!(await this.isRangeCached(reference, tafsir.id))) {
      assertRangeSize(reference.startAyah, reference.endAyah, 300, 'Tafsir range');
    }
    const key = this.wholeSurahKey(tafsir.id, reference.surah);
    const covers = (texts: Map<number, string> | null): boolean => Boolean(texts && numbers.every(number => texts.has(number)));
    let loaded = await this.loadSurah(reference.surah, tafsir, ctx);
    let texts = extractTafsirTexts(loaded.raw);
    if (!covers(texts) && loaded.source === 'cache') {
      await this.deleteCache(key);
      loaded = await this.loadSurah(reference.surah, tafsir, ctx, true);
      texts = extractTafsirTexts(loaded.raw);
    }
    if (!texts || !covers(texts)) {
      if (loaded.source === 'online') await this.deleteCache(key);
      throw new AppError('No Tafsir text was found for the selected reference.', 'parse');
    }
    const resolvedTexts = texts;
    const ayahs: TafsirAyah[] = numbers.map(number => ({
      reference: { kind: 'quran', surah: reference.surah, startAyah: number, endAyah: number },
      text: resolvedTexts.get(number)!,
    }));
    for (const ayah of ayahs) ctx.reportSource?.({ kind: 'tafsir', surah: reference.surah, ayah: ayah.reference.startAyah, source: loaded.source });
    const url = `${BASE}/${encodeURIComponent(tafsir.id)}/surah/${reference.surah}`;
    return { kind: 'tafsir', reference, name: tafsir.name, language: tafsir.language, ayahs, source: sourceFor(this.metadata, url) };
  }
  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    return providerHealth(this.metadata.id, async () => (await this.http.getJson<unknown>(BASE, ctx.signal)).status); } }
