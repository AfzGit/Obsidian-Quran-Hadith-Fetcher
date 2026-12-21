import type { FetchContext, ProviderHealth, TafsirProvider } from '../../domain/provider';
import type { OfflineDatabaseStore } from '../../domain/offline';
import type { ProviderCapabilities, ProviderMetadata, QuranReference, TafsirDefinition, TafsirResult } from '../../domain/models';
import type { HttpClient } from '../../core/http';
import { AppError, providerRecoveryMessage, withProviderRecoveryHint } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { normalizeLanguageCode } from '../../core/languages';
import { assertRangeSize } from '../../core/fetch';
import { isOfflineDatabaseInstalled } from '../../core/offline-access';
import { tafsirGroupKey } from '../../core/tafsir';
import { decodeHtmlEntities } from '../../core/html-entities';
import { asRecord, providerHealth, scalarText, sourceFor, str } from '../shared';
const VERSION = 'v1.2.3';
const RAW_BASE = 'https://raw.githubusercontent.com/spa5k/tafsir_api/main/tafsir';
const CDN_BASE = `https://cdn.jsdelivr.net/gh/spa5k/tafsir_api@${VERSION}/tafsir`;
const BASE = RAW_BASE;
interface EditionRecord { id?: unknown; slug?: unknown; name?: unknown; author_name?: unknown; language_name?: unknown; source?: unknown; }
const cleanTafsirText = (value: string): string => decodeHtmlEntities(value.replace(/\r\n?/gu, '\n')).trim();
function tafsirRows(raw: unknown): Map<number, unknown> { const rows = new Map<number, unknown>();
  if (Array.isArray(raw)) { raw.forEach((row, index) => rows.set(index + 1, row)); return rows; }
  const list = asRecord(raw)?.ayahs;
  if (Array.isArray(list)) list.forEach((row, index) => { const ayah = asRecord(row)?.ayah; rows.set(typeof ayah === 'number' ? ayah : index + 1, row); });
  return rows; }
export class Spa5kTafsirProvider implements TafsirProvider {
  readonly metadata: ProviderMetadata = { id: 'tafsir-spa5k', name: 'Tafsir API (spa5k)', kind: 'tafsir', baseUrl: `https://cdn.jsdelivr.net/gh/spa5k/tafsir_api@${VERSION}`, projectUrl: 'https://github.com/spa5k/tafsir_api' };
  readonly capabilities: ProviderCapabilities = { arabicText: true, englishTranslation: true, multipleTranslations: true, collectionListing: false, rangeRetrieval: true, grading: false, metadata: true, directSourceUrls: true, search: false };
  private readonly cache: CacheStore;
  private readonly loads = new SingleFlight<TafsirResult>();
  private editions: Promise<TafsirDefinition[]> | null = null;
  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, private readonly offline?: OfflineDatabaseStore, cacheStore?: CacheStore) { this.cache = cacheStore ?? new MemoryCacheStore(); }
  async listTafsirs(ctx: FetchContext): Promise<TafsirDefinition[]> {
    if (!this.editions) this.editions = this.loadEditions(ctx).catch(error => { this.editions = null; throw error; });
    return (await this.editions).map(definition => ({ ...definition })); }
  private async loadJson(path: string, ctx: FetchContext): Promise<unknown> { let lastError: unknown;
    for (const base of [RAW_BASE, CDN_BASE]) { if (ctx.signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
      try { return (await this.http.getJson<unknown>(`${base}/${path}`, ctx.signal)).json; }
      catch (error) { lastError = error; if (ctx.signal.aborted) throw error; } }
    if (lastError instanceof AppError) throw withProviderRecoveryHint(lastError);
    throw lastError instanceof Error ? lastError : new AppError(providerRecoveryMessage('The Tafsir API is unavailable.'), 'network'); }
  private async loadEditions(ctx: FetchContext): Promise<TafsirDefinition[]> { const raw = await this.loadJson('editions.json', ctx);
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
    return (await this.cache.get(makeCacheKey({ provider: this.metadata.id, tafsir: tafsirId, surah: reference.surah }))) !== null; }
  async fetchTafsir(reference: QuranReference, tafsir: TafsirDefinition, ctx: FetchContext): Promise<TafsirResult> {
    if (tafsir.providerId !== this.metadata.id) throw new AppError('Tafsir edition belongs to a different provider.', 'validation');
    if (!(await this.isRangeCached(reference, tafsir.id)) && !(await isOfflineDatabaseInstalled(this.offline, `${this.metadata.id}:${tafsir.id}`))) {
      assertRangeSize(reference.startAyah, reference.endAyah, 300, 'Tafsir range'); }
    const key = makeCacheKey({ provider: this.metadata.id, tafsir: tafsir.id, surah: reference.surah, start: reference.startAyah, end: reference.endAyah });
    return this.loads.run(key, async () => {
      const loaded = await this.loadSurah(reference.surah, tafsir, ctx), rows = tafsirRows(loaded.raw);
      const ayahs: TafsirResult['ayahs'] = [];
      for (let ayah = reference.startAyah; ayah <= reference.endAyah; ayah++) { const row = rows.get(ayah);
        if (!row || typeof row !== 'object') continue;
        const value = cleanTafsirText(str(asRecord(row)?.text) ?? '');
        if (value) ayahs.push({ reference: { kind: 'quran', surah: reference.surah, startAyah: ayah, endAyah: ayah }, text: value }); }
      for (const ayah of ayahs) {
        ctx.reportSource?.({ kind: 'tafsir', surah: reference.surah, ayah: ayah.reference.startAyah, source: loaded.source, ...(loaded.databaseId ? { databaseId: loaded.databaseId } : {}) }); }
      return { kind: 'tafsir', reference, name: tafsir.name, language: tafsir.language, ayahs, source: sourceFor(this.metadata, `${BASE}/${encodeURIComponent(tafsir.id)}/${reference.surah}.json`) }; }); }
  private async loadSurah(surah: number, tafsir: TafsirDefinition, ctx: FetchContext): Promise<{ raw: unknown; source: 'offline' | 'cache' | 'online'; databaseId?: string }> {
    const offlineId = `${this.metadata.id}:${tafsir.id}`, offline = await this.offline?.getJson<unknown>(offlineId, `surah-${surah}`);
    if (offline !== null && offline !== undefined) return { raw: offline, source: 'offline', databaseId: offlineId };
    const key = makeCacheKey({ provider: this.metadata.id, tafsir: tafsir.id, surah });
    if (this.cacheEnabled()) { const cached = await this.cache.get<unknown>(key); if (cached) return { raw: structuredClone(cached.value), source: 'cache' }; }
    const raw = await this.loadJson(`${encodeURIComponent(tafsir.id)}/${surah}.json`, ctx);
    if (this.cacheEnabled()) await setCacheBestEffort(this.cache, { version: 1, key, storedAt: Date.now(), value: raw });
    return { raw, source: 'online' }; }
  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    return providerHealth(this.metadata.id, async () => (await this.http.getJson<unknown>(`${RAW_BASE}/editions.json`, ctx.signal)).status); } }
