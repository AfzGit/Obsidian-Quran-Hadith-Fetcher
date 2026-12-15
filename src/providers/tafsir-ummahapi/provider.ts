import type { FetchContext, ProviderHealth, TafsirProvider } from '../../domain/provider';
import type { ProviderCapabilities, ProviderMetadata, QuranReference, TafsirDefinition, TafsirResult } from '../../domain/models';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { normalizeLanguageCode } from '../../core/languages';
import { tafsirGroupKey } from '../../core/tafsir';
import { isRecord, providerHealth, sourceFor, str } from '../shared';
const BASE = 'https://ummahapi.com/api/tafsir';
interface SourceRecord { key?: unknown; name?: unknown; language?: unknown; author?: unknown; }
const cleanTafsirText = (value: string): string => value.replace(/\r\n?/gu, '\n').trim();
export class UmmahApiTafsirProvider implements TafsirProvider {
  readonly metadata: ProviderMetadata = { id: 'tafsir-ummahapi', name: 'UmmahAPI Tafsir', kind: 'tafsir', baseUrl: BASE, projectUrl: 'https://ummahapi.com/api/docs' };
  readonly capabilities: ProviderCapabilities = { arabicText: true, englishTranslation: true, multipleTranslations: true, collectionListing: false, rangeRetrieval: true, grading: false, metadata: true, directSourceUrls: true, search: false };
  private readonly cache: CacheStore;
  private readonly loads = new SingleFlight<TafsirResult>();
  private sources: Promise<TafsirDefinition[]> | null = null;
  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, cacheStore?: CacheStore) { this.cache = cacheStore ?? new MemoryCacheStore(); }
  async listTafsirs(ctx: FetchContext): Promise<TafsirDefinition[]> {
    if (!this.sources) this.sources = this.loadSources(ctx).catch(error => { this.sources = null; throw error; });
    return (await this.sources).map(item => ({ ...item })); }
  async isRangeCached(reference: QuranReference, tafsirId: string): Promise<boolean> { if (!this.cacheEnabled()) return false;
    return (await this.cache.get(makeCacheKey({ provider: this.metadata.id, tafsir: tafsirId, surah: reference.surah, start: reference.startAyah, end: reference.endAyah }))) !== null; }
  private async loadSources(ctx: FetchContext): Promise<TafsirDefinition[]> {
    const json = (await this.http.getJson<unknown>(BASE, ctx.signal)).json;
    if (!isRecord(json)) throw new AppError('UmmahAPI Tafsir returned an unexpected source list.', 'parse');
    const list = Array.isArray((json as { data?: { tafasir?: unknown[] } }).data?.tafasir) ? (json as { data: { tafasir: unknown[] } }).data.tafasir : [];
    return list.flatMap(value => { const item = isRecord(value) ? value as SourceRecord : undefined;
      if (!item) return [];
      const id = str(item.key), name = str(item.name);
      if (!id || !name) return [];
      const author = str(item.author);
      return [{ id, name, author, language: normalizeLanguageCode(str(item.language) ?? 'en'), providerId: this.metadata.id, groupId: tafsirGroupKey({ name, author }), groupName: name }];
    }).sort((a, b) => a.name.localeCompare(b.name) || a.language.localeCompare(b.language)); }
  async fetchTafsir(reference: QuranReference, tafsir: TafsirDefinition, ctx: FetchContext): Promise<TafsirResult> {
    if (tafsir.providerId !== this.metadata.id) throw new AppError('Tafsir edition belongs to a different provider.', 'validation');
    const key = makeCacheKey({ provider: this.metadata.id, tafsir: tafsir.id, surah: reference.surah, start: reference.startAyah, end: reference.endAyah });
    return this.loads.run(key, async () => { const url = `${BASE}/${encodeURIComponent(tafsir.id)}/surah/${reference.surah}`;
      let raw: unknown, source: 'cache' | 'online' = 'online';
      if (this.cacheEnabled()) { const cached = await this.cache.get<unknown>(key); if (cached) { raw = structuredClone(cached.value); source = 'cache'; } }
      if (raw === undefined) { const json = (await this.http.getJson<unknown>(url, ctx.signal)).json;
        if (!isRecord(json)) throw new AppError(`UmmahAPI Tafsir returned an unexpected response for surah ${reference.surah}.`, 'parse');
        raw = json;
        if (this.cacheEnabled()) await setCacheBestEffort(this.cache, { version: 1, key, storedAt: Date.now(), value: raw }); }
      if (!isRecord(raw)) throw new AppError(`UmmahAPI Tafsir returned an unexpected response for surah ${reference.surah}.`, 'parse');
      const data = (raw as { data?: { verses?: unknown[] } }).data;
      const ayahs: TafsirResult['ayahs'] = [];
      for (const value of Array.isArray(data?.verses) ? data.verses : []) { if (!value || typeof value !== 'object') continue;
        const item = value as { ayah?: unknown; text?: unknown };
        const number = typeof item.ayah === 'number' ? item.ayah : Number(item.ayah), text = str(item.text);
        if (Number.isInteger(number) && number >= reference.startAyah && number <= reference.endAyah && text) {
          ayahs.push({ reference: { kind: 'quran', surah: reference.surah, startAyah: number, endAyah: number }, text: cleanTafsirText(text) }); } }
      for (const ayah of ayahs) ctx.reportSource?.({ kind: 'tafsir', surah: reference.surah, ayah: ayah.reference.startAyah, source });
      return { kind: 'tafsir', reference, name: tafsir.name, language: tafsir.language, ayahs, source: sourceFor(this.metadata, url) }; }); }
  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    return providerHealth(this.metadata.id, async () => (await this.http.getJson<unknown>(BASE, ctx.signal)).status); } }
