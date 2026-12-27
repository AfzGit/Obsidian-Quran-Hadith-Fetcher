import type { FetchContext, ProviderHealth, QuranProvider } from '../../domain/provider';
import type { OfflineDatabaseStore } from '../../domain/offline';
import type { Ayah, ProviderCapabilities, ProviderMetadata, QuranFootnote, QuranReference, QuranResult, TranslationDefinition } from '../../domain/models';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { normalizeLanguageCode } from '../../core/languages';
import { SURAH_NAMES } from '../../core/quran';
import { isCancellation, isRecord, makeAyah, providerHealth, quranResult, rangeNumbers, reportQuranAyahs, str, translationValue } from '../shared';
const BASE = 'https://quranenc.com/api/v1';
const CATALOG = `${BASE}/translations/list/`;
const TRANSLATIONS: Array<{ id: string; language: string; name: string }> = [
  { id: 'english_hilali_khan', language: 'en', name: 'Hilali and Khan' }, { id: 'english_saheeh', language: 'en', name: 'Noor International Center' },
  { id: 'english_rwwad', language: 'en', name: 'Rowwad Translation Center' }, { id: 'english_waleed', language: 'en', name: 'Dr. Waleed Bleyhesh Al-Amri' }, ];
interface CatalogTranslation { key?: unknown; language_iso_code?: unknown; title?: unknown; }
interface EncAyah { aya?: unknown; arabic_text?: unknown; translation?: unknown; footnotes?: unknown; }
interface OfflineTranslationRow { text?: string; footnotes?: unknown; }
const isCatalogTranslation = (value: unknown): value is CatalogTranslation => Boolean(value && typeof value === 'object' && typeof (value as { key?: unknown }).key === 'string');
const clean = (value: string): string => value.replace(/<br\s*\/?>/giu, ' ').replace(/<[^>]+>/gu, ' ').replace(/\s+/gu, ' ').trim();
const toPositiveInteger = (value: unknown): number | undefined => typeof value === 'number' && Number.isInteger(value) && value > 0 ? value
  : typeof value === 'string' && /^\d+$/u.test(value.trim()) && Number(value) > 0 ? Number(value) : undefined;
function parseFootnotes(value: unknown): QuranFootnote[] { const text = str(value);
  if (!text) return [];
  const notes: QuranFootnote[] = [];
  for (const match of text.matchAll(/\[(\d+)\]\s*([\s\S]*?)(?=\n?\s*\[\d+\]|$)/gu)) {
    const number = Number(match[1]), body = clean(match[2] ?? '');
    if (Number.isInteger(number) && body) notes.push({ number, text: body }); }
  return notes; }
function mirrorRows(value: unknown, format: string): unknown[] | null { if (!isRecord(value)) return null;
  if (typeof value.format === 'string' && value.format !== format) return null;
  return Array.isArray(value.rows) ? value.rows : null; }

const translationMirrorCache = new WeakMap<object, Map<number, Map<number, OfflineTranslationRow> | null>>();
function parseOfflineTranslationSurah(raw: unknown, surah: number): Map<number, OfflineTranslationRow> | null {
  if (!isRecord(raw)) return null;
  let bySurah = translationMirrorCache.get(raw);
  if (!bySurah) { bySurah = new Map(); translationMirrorCache.set(raw, bySurah); }
  if (bySurah.has(surah)) return bySurah.get(surah) ?? null;
  const rows = mirrorRows(raw, 'quranenc-rows-v1');
  if (!rows) { bySurah.set(surah, null); return null; }
  const byAyah = new Map<number, OfflineTranslationRow>();
  for (const value of rows) { if (!isRecord(value) || toPositiveInteger(value.sura) !== surah) continue;
    const number = toPositiveInteger(value.aya);
    if (number === undefined) continue;
    const text = str(value.translation), footnotes = value.footnotes;
    if (!text && footnotes === undefined) continue;
    byAyah.set(number, { ...(text ? { text } : {}), ...(footnotes !== undefined ? { footnotes } : {}) }); }
  const parsed = byAyah.size ? byAyah : null;
  bySurah.set(surah, parsed);
  return parsed;
}
const arabicMirrorCache = new WeakMap<object, Map<string, string> | null>();
function parseOfflineArabic(raw: unknown): Map<string, string> | null {
  if (!isRecord(raw)) return null;
  if (arabicMirrorCache.has(raw)) return arabicMirrorCache.get(raw) ?? null;
  const rows = mirrorRows(raw, 'quranenc-csv-v1');
  if (!rows) { arabicMirrorCache.set(raw, null); return null; }
  const arabic = new Map<string, string>();
  for (const value of rows) { if (!isRecord(value)) continue;
    const sura = toPositiveInteger(value.sura), aya = toPositiveInteger(value.aya), text = str(value.uthmani);
    if (sura !== undefined && aya !== undefined && text) arabic.set(`${sura}:${aya}`, text); }
  const parsed = arabic.size ? arabic : null;
  arabicMirrorCache.set(raw, parsed);
  return parsed;
}
export class QuranEncProvider implements QuranProvider {
  readonly metadata: ProviderMetadata = { id: 'quranenc', name: 'QuranEnc', kind: 'quran', baseUrl: BASE, projectUrl: 'https://quranenc.com/en/home' };
  readonly capabilities: ProviderCapabilities = { arabicText: true, englishTranslation: true, multipleTranslations: true, collectionListing: false, rangeRetrieval: true, grading: false, metadata: true, directSourceUrls: true, search: false, quranFootnotes: true };
  private readonly cache: CacheStore;
  private readonly loads = new SingleFlight<{ result: QuranResult; source: 'online' | 'cache' }>();
  private readonly catalogLoads = new SingleFlight<CatalogTranslation[]>();
  private catalog: CatalogTranslation[] | null = null;
  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, private readonly offline?: OfflineDatabaseStore, cacheStore?: CacheStore) {
    this.cache = cacheStore ?? new MemoryCacheStore(); }
  private async loadCatalog(ctx: FetchContext): Promise<CatalogTranslation[]> {
    if (this.catalog) return this.catalog;
    const catalog = await this.catalogLoads.runWithSignal('catalog', ctx.signal, async flightSignal => {
      const raw = (await this.http.getJson<unknown>(CATALOG, flightSignal)).json;
      const list = isRecord(raw) ? raw.translations : undefined;
      return Array.isArray(list) ? list.filter(isCatalogTranslation) : [];
    });
    if (catalog.length) this.catalog = catalog;
    return catalog;
  }
  async listTranslations(ctx: FetchContext): Promise<TranslationDefinition[]> {
    try { const catalog = await this.loadCatalog(ctx);
      if (catalog.length) { return catalog.map(item => ({
          id: String(item.key), language: normalizeLanguageCode(typeof item.language_iso_code === 'string' ? item.language_iso_code : 'en'),
          name: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : String(item.key), providerId: this.metadata.id,
        })).sort((a, b) => a.language.localeCompare(b.language) || a.name.localeCompare(b.name)); }
    } catch (error) { if (isCancellation(error, ctx)) throw error; /* Fall back to the built-in English catalog below. */ }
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
  async isRangeCached(reference: QuranReference, translationId: string): Promise<boolean> {
    if (!this.cacheEnabled()) return false;
    const cached = await this.cache.get<QuranResult>(this.cacheKey(reference.surah, translationId));
    return Boolean(cached?.value) && this.coversReference(cached!.value, reference);
  }
  private async readOfflineJson(ctx: FetchContext, databaseId: string, partId: string): Promise<unknown> {
    if (!this.offline) return null;
    try { return await this.offline.getJson<unknown>(databaseId, partId); }
    catch (error) {
      if (isCancellation(error, ctx)) throw error;
      console.warn(`[Quran Hadith Fetcher] QuranEnc offline part ${databaseId}:${partId} could not be read; falling back.`, error);
      return null;
    }
  }
  private buildResult(reference: QuranReference, translation: TranslationDefinition, translationRows: Map<number, OfflineTranslationRow>, arabic: Map<string, string> | null): QuranResult | null {
    const ayahs: Ayah[] = [];
    for (const number of rangeNumbers(reference.startAyah, reference.endAyah)) {
      const row = translationRows.get(number), text = row?.text, footnotes = parseFootnotes(row?.footnotes);
      const arabicText = arabic?.get(`${reference.surah}:${number}`);
      if (!text && !arabicText) return null;
      ayahs.push(makeAyah(reference.surah, number, { arabic: arabicText, translation: text ? translationValue(this.metadata.id, translation, clean(text)) : undefined, footnotes })); }
    if (ayahs.length !== rangeNumbers(reference.startAyah, reference.endAyah).length) return null;
    return quranResult(this.metadata, reference, SURAH_NAMES[reference.surah - 1] ?? `Surah ${reference.surah}`, ayahs, 'https://quranenc.com', translation);
  }
  async fetchQuran(reference: QuranReference, translation: TranslationDefinition, ctx: FetchContext): Promise<QuranResult> {
    if (translation.providerId !== this.metadata.id) throw new AppError('Translation belongs to a different provider.', 'validation');
    const numbers = rangeNumbers(reference.startAyah, reference.endAyah);
    const [translationRaw, arabicRaw] = await Promise.all([
      this.readOfflineJson(ctx, `quranenc:${translation.id}`, 'database'),
      this.readOfflineJson(ctx, 'quranenc:arabic', 'Quran_text.csv'),
    ]);
    const offlineSurah = translationRaw !== null && translationRaw !== undefined ? parseOfflineTranslationSurah(translationRaw, reference.surah) : null;
    const offlineTranslationRows = new Map<number, OfflineTranslationRow>();
    if (offlineSurah) for (const number of numbers) { const row = offlineSurah.get(number); if (row?.text) offlineTranslationRows.set(number, row); }
    const offlineArabic = arabicRaw !== null && arabicRaw !== undefined ? parseOfflineArabic(arabicRaw) : null;
    if (numbers.every(number => offlineTranslationRows.has(number))) {
      const offlineResult = this.buildResult(reference, translation, offlineTranslationRows, offlineArabic);
      if (offlineResult) {
        reportQuranAyahs(ctx, reference.surah, offlineResult.ayahs, () => ({ source: 'offline', databaseId: `quranenc:${translation.id}` }));
        return offlineResult;
      }
    }
    let loaded = await this.loadSurah(reference.surah, translation, ctx);
    if (loaded.source === 'cache' && !this.coversReference(loaded.result, reference)) {
      await this.deleteCache(reference.surah, translation.id);
      loaded = await this.loadSurah(reference.surah, translation, ctx, true);
    }
    const merged = this.mergeSources(loaded.result, reference, translation, offlineTranslationRows, offlineArabic, loaded.source);
    if (!this.coversReference(merged.result, reference)) {
      if (loaded.source === 'online') await this.deleteCache(reference.surah, translation.id);
      throw new AppError('No Quran text was found for the selected reference.', 'parse');
    }
    reportQuranAyahs(ctx, reference.surah, merged.result.ayahs, ayah =>
      merged.sources.get(ayah.reference.startAyah) ?? { source: loaded.source });
    return merged.result;
  }
  private mergeSources(online: QuranResult, reference: QuranReference, translation: TranslationDefinition, offlineTranslation: Map<number, OfflineTranslationRow>, offlineArabic: Map<string, string> | null, onlineSource: 'online' | 'cache'): { result: QuranResult; sources: Map<number, { source: 'online' | 'offline' | 'cache'; databaseId?: string }> } {
    const ayahs = new Map<number, Ayah>();
    const translationSources = new Map<number, { source: 'online' | 'offline' | 'cache'; databaseId?: string }>();
    const arabicSources = new Map<number, { source: 'online' | 'offline' | 'cache'; databaseId?: string }>();
    for (const ayah of online.ayahs) {
      const number = ayah.reference.startAyah;
      if (number < reference.startAyah || number > reference.endAyah) continue;
      const copy = structuredClone(ayah);
      copy.reference = { kind: 'quran', surah: reference.surah, startAyah: number, endAyah: number };
      ayahs.set(number, copy);
      if (copy.translation?.text) translationSources.set(number, { source: onlineSource });
      if (copy.arabic) arabicSources.set(number, { source: onlineSource });
    }
    for (const number of rangeNumbers(reference.startAyah, reference.endAyah)) {
      const offlineRow = offlineTranslation.get(number);
      const offlineArabicText = offlineArabic?.get(`${reference.surah}:${number}`);
      if (!offlineRow?.text && !offlineArabicText) continue;
      const next: Ayah = ayahs.get(number) ?? { reference: { kind: 'quran', surah: reference.surah, startAyah: number, endAyah: number } };
      if (offlineArabicText) {
        next.arabic = offlineArabicText;
        arabicSources.set(number, { source: 'offline', databaseId: 'quranenc:arabic' });
      }
      if (offlineRow?.text && !next.translation?.text) {
        next.translation = translationValue(this.metadata.id, translation, clean(offlineRow.text));
        const footnotes = parseFootnotes(offlineRow.footnotes);
        if (footnotes.length) next.footnotes = footnotes;
        translationSources.set(number, { source: 'offline', databaseId: `quranenc:${translation.id}` });
      }
      ayahs.set(number, next);
    }
    const sorted = [...ayahs.values()].sort((a, b) => a.reference.startAyah - b.reference.startAyah);
    const sources = new Map<number, { source: 'online' | 'offline' | 'cache'; databaseId?: string }>();
    for (const ayah of sorted) {
      const number = ayah.reference.startAyah;
      const source = ayah.translation?.text
        ? translationSources.get(number) ?? { source: onlineSource }
        : arabicSources.get(number) ?? { source: onlineSource };
      sources.set(number, source);
    }
    return { result: { ...online, reference, ayahs: sorted }, sources };
  }
  private async loadSurah(surah: number, translation: TranslationDefinition, ctx: FetchContext, forceNetwork = false): Promise<{ result: QuranResult; source: 'online' | 'cache' }> {
    const key = this.cacheKey(surah, translation.id);
    const flightKey = forceNetwork ? `${key}&force=1` : key;
    return this.loads.runWithSignal(flightKey, ctx.signal, async flightSignal => {
      if (!forceNetwork && this.cacheEnabled()) {
        const cached = await this.cache.get<QuranResult>(key);
        if (cached?.value) return { result: structuredClone(cached.value), source: 'cache' as const };
      }
      const url = `${BASE}/translation/sura/${encodeURIComponent(translation.id)}/${surah}`;
      const json = (await this.http.getJson<unknown>(url, flightSignal)).json;
      if (!isRecord(json)) throw new AppError(`QuranEnc returned an unexpected response for surah ${surah}.`, 'parse');
      if (!Array.isArray(json.result)) throw new AppError(`QuranEnc returned an unexpected response for surah ${surah}.`, 'parse');
      const byAyah = new Map<number, Ayah>();
      for (const value of json.result as unknown[]) {
        const row = isRecord(value) ? value as EncAyah : undefined;
        if (!row) continue;
        const number = toPositiveInteger(row.aya);
        if (number === undefined) continue;
        const arabic = str(row.arabic_text), text = str(row.translation);
        if (!arabic && !text) continue;
        byAyah.set(number, makeAyah(surah, number, {
          arabic,
          translation: text ? translationValue(this.metadata.id, translation, clean(text)) : undefined,
          footnotes: parseFootnotes(row.footnotes),
        }));
      }
      const numbers = [...byAyah.keys()].sort((a, b) => a - b);
      if (!numbers.length) throw new AppError(`Surah ${surah} was not found in QuranEnc.`, 'parse');
      const endAyah = numbers[numbers.length - 1]!;
      const result = quranResult(this.metadata, { kind: 'quran', surah, startAyah: 1, endAyah },
        SURAH_NAMES[surah - 1] ?? `Surah ${surah}`, numbers.map(number => byAyah.get(number)!),
        url, translation);
      if (this.cacheEnabled()) await setCacheBestEffort(this.cache, { version: 1, key, storedAt: Date.now(), value: result });
      return { result, source: 'online' as const };
    });
  }
  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    return providerHealth(this.metadata.id, async () => (await this.http.getJson<unknown>(`${BASE}/translation/sura/english_hilali_khan/1`, ctx.signal)).status); } }
