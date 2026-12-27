import type { FetchContext, ProviderHealth, TafsirProvider } from '../../domain/provider';
import type { OfflineDatabaseStore } from '../../domain/offline';
import type { ProviderCapabilities, ProviderMetadata, QuranReference, TafsirAyah, TafsirDefinition, TafsirResult } from '../../domain/models';
import type { HttpClient } from '../../core/http';
import { AppError, providerRecoveryMessage, withProviderRecoveryHint } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { normalizeLanguageCode } from '../../core/languages';
import { assertRangeSize } from '../../core/fetch';
import { isOfflineDatabaseInstalled } from '../../core/offline-access';
import { tafsirGroupKey } from '../../core/tafsir';
import { decodeHtmlEntities } from '../../core/html-entities';
import { asRecord, isCancellation, providerHealth, rangeNumbers, scalarText, sourceFor, str } from '../shared';
const VERSION = 'v1.2.3';
const RAW_BASE = 'https://raw.githubusercontent.com/spa5k/tafsir_api/main/tafsir';
const CDN_BASE = `https://cdn.jsdelivr.net/gh/spa5k/tafsir_api@${VERSION}/tafsir`;
const BASE = RAW_BASE;
interface EditionRecord { id?: unknown; slug?: unknown; name?: unknown; author_name?: unknown; language_name?: unknown; source?: unknown; }
const cleanTafsirText = (value: string): string => decodeHtmlEntities(value.replace(/\r\n?/gu, '\n')).trim();
const toPositiveInteger = (value: unknown): number | undefined => typeof value === 'number' && Number.isInteger(value) && value > 0 ? value
  : typeof value === 'string' && /^\d+$/u.test(value.trim()) && Number(value) > 0 ? Number(value) : undefined;
function parseTafsirRows(raw: unknown): Map<number, string> | null {
  const rows = new Map<number, unknown>();
  if (Array.isArray(raw)) {
    raw.forEach((row, index) => rows.set(index + 1, row));
  } else {
    const list = asRecord(raw)?.ayahs;
    if (!Array.isArray(list)) return null;
    list.forEach((row, index) => {
      const ayah = toPositiveInteger(asRecord(row)?.ayah);
      rows.set(ayah ?? index + 1, row);
    });
  }
  const texts = new Map<number, string>();
  for (const [number, row] of rows) {
    const value = cleanTafsirText(str(asRecord(row)?.text) ?? '');
    if (value) texts.set(number, value);
  }
  return texts;
}
export class Spa5kTafsirProvider implements TafsirProvider {
  readonly metadata: ProviderMetadata = { id: 'tafsir-spa5k', name: 'Tafsir API (spa5k)', kind: 'tafsir', baseUrl: `https://cdn.jsdelivr.net/gh/spa5k/tafsir_api@${VERSION}`, projectUrl: 'https://github.com/spa5k/tafsir_api' };
  readonly capabilities: ProviderCapabilities = { arabicText: true, englishTranslation: true, multipleTranslations: true, collectionListing: false, rangeRetrieval: true, grading: false, metadata: true, directSourceUrls: true, search: false };
  private readonly cache: CacheStore;
  private readonly loads = new SingleFlight<unknown>();
  private readonly catalogLoads = new SingleFlight<TafsirDefinition[]>();
  private editionsCache: TafsirDefinition[] | null = null;
  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, private readonly offline?: OfflineDatabaseStore, cacheStore?: CacheStore) { this.cache = cacheStore ?? new MemoryCacheStore(); }
  private wholeSurahKey(tafsirId: string, surah: number): string {
    return makeCacheKey({ provider: this.metadata.id, tafsir: tafsirId, surah });
  }
  async listTafsirs(ctx: FetchContext): Promise<TafsirDefinition[]> {
    if (this.editionsCache) return this.editionsCache.map(definition => ({ ...definition }));
    const definitions = await this.catalogLoads.runWithSignal('editions', ctx.signal, async flightSignal => this.loadEditions(flightSignal));
    this.editionsCache = definitions;
    return definitions.map(definition => ({ ...definition }));
  }
  private async loadJson(path: string, signal: AbortSignal): Promise<unknown> { let lastError: unknown;
    for (const base of [RAW_BASE, CDN_BASE]) { if (signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
      try { return (await this.http.getJson<unknown>(`${base}/${path}`, signal)).json; }
      catch (error) { lastError = error; if (signal.aborted) throw error; } }
    if (lastError instanceof AppError) throw withProviderRecoveryHint(lastError);
    throw lastError instanceof Error ? lastError : new AppError(providerRecoveryMessage('The Tafsir API is unavailable.'), 'network'); }
  private async loadEditions(signal: AbortSignal): Promise<TafsirDefinition[]> { const raw = await this.loadJson('editions.json', signal);
    if (!Array.isArray(raw)) throw new AppError('The Tafsir API returned an unexpected editions response.', 'parse');
    const definitions: TafsirDefinition[] = [];
    for (const value of raw) { const item = asRecord(value) as EditionRecord | undefined;
      if (!item) continue;
      const slug = scalarText(item.slug), rawName = scalarText(item.name), rawLanguage = scalarText(item.language_name);
      if (!slug || !rawName) continue;
      const name = rawLanguage ? rawName.replace(new RegExp(`\\s+-\\s+${rawLanguage.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\s*$`, 'iu'), '').trim() || rawName : rawName;
      const author = scalarText(item.author_name);
      definitions.push({ id: slug, name, author, language: normalizeLanguageCode(rawLanguage ?? 'en'), providerId: this.metadata.id, groupId: tafsirGroupKey({ name, author }), groupName: name }); }
    return definitions.sort((a, b) => a.name.localeCompare(b.name) || a.language.localeCompare(b.language)); }
  async isRangeCached(reference: QuranReference, tafsirId: string): Promise<boolean> { if (!this.cacheEnabled()) return false;
    const cached = await this.cache.get<unknown>(this.wholeSurahKey(tafsirId, reference.surah));
    if (!cached || cached.value === null || cached.value === undefined) return false;
    const texts = parseTafsirRows(cached.value);
    return Boolean(texts && rangeNumbers(reference.startAyah, reference.endAyah).every(number => texts.has(number))); }
  async fetchTafsir(reference: QuranReference, tafsir: TafsirDefinition, ctx: FetchContext): Promise<TafsirResult> {
    if (tafsir.providerId !== this.metadata.id) throw new AppError('Tafsir edition belongs to a different provider.', 'validation');
    const numbers = rangeNumbers(reference.startAyah, reference.endAyah);
    const s = tafsir;
    if (!(await this.isRangeCached(reference, s.id)) && !(await isOfflineDatabaseInstalled(this.offline, `${this.metadata.id}:${s.id}`))) {
      assertRangeSize(reference.startAyah, reference.endAyah, 300, 'Tafsir range'); }
    const key = this.wholeSurahKey(s.id, reference.surah);
    let loaded: { raw: unknown; source: 'offline' | 'cache' | 'online'; databaseId?: string } | undefined;
    const offlineId = `${this.metadata.id}:${s.id}`;
    if (this.offline) {
      let offlineRaw: unknown = null;
      try { offlineRaw = await this.offline.getJson<unknown>(offlineId, `surah-${reference.surah}`); }
      catch (error) {
        if (isCancellation(error, ctx)) throw error;
        console.warn(`[Quran Hadith Fetcher] Tafsir offline part ${offlineId}:surah-${reference.surah} could not be read; falling back.`, error);
      }
      if (offlineRaw !== null && offlineRaw !== undefined) {
        const texts = parseTafsirRows(offlineRaw);
        if (texts && numbers.every(number => texts.has(number))) loaded = { raw: offlineRaw, source: 'offline', databaseId: offlineId };
        else console.warn(`[Quran Hadith Fetcher] Tafsir offline part ${offlineId}:surah-${reference.surah} has no complete coverage; falling back.`);
      }
    }
    if (!loaded && this.cacheEnabled()) {
      try {
        const cached = await this.cache.get<unknown>(key);
        if (cached && cached.value !== null && cached.value !== undefined) {
          const texts = parseTafsirRows(cached.value);
          if (texts && numbers.every(number => texts.has(number))) loaded = { raw: structuredClone(cached.value), source: 'cache' };
          else await this.cache.delete(key);
        }
      } catch (error) {
        if (isCancellation(error, ctx)) throw error;
        console.warn(`[Quran Hadith Fetcher] Tafsir cache entry ${key} could not be read; falling back.`, error);
      }
    }
    if (!loaded) {
      const raw = await this.loadSurahRaw(reference.surah, s, ctx.signal);
      const texts = parseTafsirRows(raw);
      if (!texts || !numbers.every(number => texts.has(number))) {
        if (this.cacheEnabled()) { try { await this.cache.delete(key); } catch { /* Cache cleanup is best effort. */ } }
        throw new AppError('No Tafsir text was found for the selected reference.', 'parse');
      }
      loaded = { raw, source: 'online' };
    }
    const texts = parseTafsirRows(loaded.raw)!;
    const ayahs: TafsirAyah[] = numbers.map(number => ({
      reference: { kind: 'quran', surah: reference.surah, startAyah: number, endAyah: number },
      text: texts.get(number)!,
    }));
    for (const ayah of ayahs) {
      ctx.reportSource?.({ kind: 'tafsir', surah: reference.surah, ayah: ayah.reference.startAyah, source: loaded.source, ...(loaded.databaseId ? { databaseId: loaded.databaseId } : {}) });
    }
    return { kind: 'tafsir', reference, name: tafsir.name, language: tafsir.language, ayahs, source: sourceFor(this.metadata, `${BASE}/${encodeURIComponent(tafsir.id)}/${reference.surah}.json`) }; }
  private loadSurahRaw(surah: number, tafsir: TafsirDefinition, signal: AbortSignal): Promise<unknown> {
    const key = this.wholeSurahKey(tafsir.id, surah);
    return this.loads.runWithSignal(`${key}&online`, signal, async flightSignal => {
      const raw = await this.loadJson(`${encodeURIComponent(tafsir.id)}/${surah}.json`, flightSignal);
      const texts = parseTafsirRows(raw);
      if (!texts || !texts.size) throw new AppError('The Tafsir API returned an unexpected tafsir response.', 'parse');
      if (this.cacheEnabled()) await setCacheBestEffort(this.cache, { version: 1, key, storedAt: Date.now(), value: raw });
      return raw;
    });
  }
  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    return providerHealth(this.metadata.id, async () => { await this.loadJson('editions.json', ctx.signal); return 200; }); } }
