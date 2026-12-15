import type { FetchContext, ProviderHealth, QuranProvider } from '../../domain/provider';
import type { OfflineDatabaseStore } from '../../domain/offline';
import type { Ayah, ProviderCapabilities, ProviderMetadata, QuranFootnote, QuranReference, QuranResult, TranslationDefinition } from '../../domain/models';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { normalizeLanguageCode } from '../../core/languages';
import { SURAH_NAMES } from '../../core/quran';
import { cachedSurahCovers, isRecord, makeAyah, providerHealth, quranResult, rangeNumbers, reportQuranAyahs, sliceQuranResult, str, translationValue } from '../shared';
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
export class QuranEncProvider implements QuranProvider {
  readonly metadata: ProviderMetadata = { id: 'quranenc', name: 'QuranEnc', kind: 'quran', baseUrl: BASE, projectUrl: 'https://quranenc.com/en/home' };
  readonly capabilities: ProviderCapabilities = { arabicText: true, englishTranslation: true, multipleTranslations: true, collectionListing: false, rangeRetrieval: true, grading: false, metadata: true, directSourceUrls: true, search: false, quranFootnotes: true };
  private readonly cache: CacheStore;
  private readonly loads = new SingleFlight<QuranResult>();
  private catalog: Promise<CatalogTranslation[]> | null = null;
  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, private readonly offline?: OfflineDatabaseStore, cacheStore?: CacheStore) {
    this.cache = cacheStore ?? new MemoryCacheStore(); }
  private async loadCatalog(ctx: FetchContext): Promise<CatalogTranslation[]> { if (!this.catalog) this.catalog = (async () => {
      const raw = (await this.http.getJson<unknown>(CATALOG, ctx.signal)).json;
      const list = isRecord(raw) ? raw.translations : undefined;
      return Array.isArray(list) ? list.filter(isCatalogTranslation) : [];
    })().catch(error => { this.catalog = null; throw error; });
    return this.catalog; }
  async listTranslations(ctx: FetchContext): Promise<TranslationDefinition[]> { try { const catalog = await this.loadCatalog(ctx);
      if (catalog.length) { return catalog.map(item => ({
          id: String(item.key), language: normalizeLanguageCode(typeof item.language_iso_code === 'string' ? item.language_iso_code : 'en'),
          name: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : String(item.key), providerId: this.metadata.id,
        })).sort((a, b) => a.language.localeCompare(b.language) || a.name.localeCompare(b.name)); }
    } catch { /* Fall back to the built-in English catalog below. */ }
    return TRANSLATIONS.map(item => ({ ...item, providerId: this.metadata.id })); }
  async isRangeCached(reference: QuranReference, translationId: string): Promise<boolean> { if (!this.cacheEnabled()) return false;
    return cachedSurahCovers(this.cache, makeCacheKey({ provider: this.metadata.id, surah: reference.surah, translation: translationId }), reference); }
  async fetchQuran(reference: QuranReference, translation: TranslationDefinition, ctx: FetchContext): Promise<QuranResult> {
    if (translation.providerId !== this.metadata.id) throw new AppError('Translation belongs to a different provider.', 'validation');
    const offline = await this.fetchOffline(reference, translation);
    if (offline) {
      reportQuranAyahs(ctx, reference.surah, offline.ayahs, () => ({ source: 'offline', databaseId: `quranenc:${translation.id}` }));
      return offline; }
    const key = makeCacheKey({ provider: this.metadata.id, surah: reference.surah, translation: translation.id });
    return this.loads.run(key, async () => { if (this.cacheEnabled()) { const cached = await this.cache.get<QuranResult>(key);
        if (cached) { const sliced = sliceQuranResult(structuredClone(cached.value), reference);
          reportQuranAyahs(ctx, reference.surah, sliced.ayahs, () => ({ source: 'cache' }));
          return sliced; } }
      const url = `${BASE}/translation/sura/${encodeURIComponent(translation.id)}/${reference.surah}`;
      const json = (await this.http.getJson<unknown>(url, ctx.signal)).json;
      if (!isRecord(json)) throw new AppError(`QuranEnc returned an unexpected response for surah ${reference.surah}.`, 'parse');
      const ayahs: Ayah[] = [];
      for (const row of (Array.isArray(json.result) ? json.result : []) as EncAyah[]) {
        const number = typeof row.aya === 'number' ? row.aya : Number(row.aya);
        if (!Number.isInteger(number)) continue;
        const arabic = str(row.arabic_text), text = str(row.translation);
        ayahs.push(makeAyah(reference.surah, number, { arabic, translation: text ? translationValue(this.metadata.id, translation, clean(text)) : undefined, footnotes: parseFootnotes(row.footnotes) })); }
      if (!ayahs.length) throw new AppError(`Surah ${reference.surah} was not found in QuranEnc.`, 'parse');
      const result = quranResult(this.metadata, { kind: 'quran', surah: reference.surah, startAyah: 1, endAyah: ayahs.length },
        SURAH_NAMES[reference.surah - 1] ?? `Surah ${reference.surah}`, ayahs, url, translation);
      if (this.cacheEnabled()) await setCacheBestEffort(this.cache, { version: 1, key, storedAt: Date.now(), value: result });
      const sliced = sliceQuranResult(structuredClone(result), reference);
      reportQuranAyahs(ctx, reference.surah, sliced.ayahs, () => ({ source: 'online' }));
      return sliced; }); }
  private async fetchOffline(reference: QuranReference, translation: TranslationDefinition): Promise<QuranResult | null> {
    if (!this.offline) return null;
    const [translationRows, arabic] = await Promise.all([this.readOfflineTranslation(reference, translation.id), this.readOfflineArabic()]);
    if (!translationRows) return null;
    for (const number of rangeNumbers(reference.startAyah, reference.endAyah)) if (!translationRows.get(number)?.text) return null;
    const ayahs: Ayah[] = [];
    for (const number of rangeNumbers(reference.startAyah, reference.endAyah)) {
      const row = translationRows.get(number), text = row?.text, footnotes = parseFootnotes(row?.footnotes), arabicText = arabic?.get(`${reference.surah}:${number}`);
      if (!text && !arabicText) continue;
      ayahs.push(makeAyah(reference.surah, number, { arabic: arabicText, translation: text ? translationValue(this.metadata.id, translation, clean(text)) : undefined, footnotes })); }
    if (!ayahs.length) return null;
    return quranResult(this.metadata, reference, SURAH_NAMES[reference.surah - 1] ?? `Surah ${reference.surah}`, ayahs, 'https://quranenc.com', translation);
  }
  private async readOfflineTranslation(reference: QuranReference, translationId: string): Promise<Map<number, OfflineTranslationRow> | null> {
    const raw = await this.offline?.getJson<unknown>(`quranenc:${translationId}`, 'database').catch(() => null);
    return this.parseOfflineTranslationJson(raw, reference); }
  private parseOfflineTranslationJson(raw: unknown, reference: QuranReference): Map<number, OfflineTranslationRow> | null {
    const rows = mirrorRows(raw, 'quranenc-rows-v1');
    if (!rows) return null;
    const byAyah = new Map<number, OfflineTranslationRow>();
    for (const value of rows) { if (!isRecord(value) || Number(value.sura) !== reference.surah) continue;
      const number = Number(value.aya);
      if (!Number.isInteger(number) || number < reference.startAyah || number > reference.endAyah) continue;
      const text = str(value.translation), footnotes = value.footnotes;
      if (!text && footnotes === undefined) continue;
      byAyah.set(number, { ...(text ? { text } : {}), ...(footnotes !== undefined ? { footnotes } : {}) }); }
    return byAyah.size ? byAyah : null; }
  private async readOfflineArabic(): Promise<Map<string, string> | null> {
    return this.parseOfflineArabicJson(await this.offline?.getJson<unknown>('quranenc:arabic', 'Quran_text.csv').catch(() => null)); }
  private parseOfflineArabicJson(raw: unknown): Map<string, string> | null { const rows = mirrorRows(raw, 'quranenc-csv-v1');
    if (!rows) return null;
    const arabic = new Map<string, string>();
    for (const value of rows) { if (!isRecord(value)) continue;
      const sura = Number(value.sura), aya = Number(value.aya), text = str(value.uthmani);
      if (Number.isInteger(sura) && Number.isInteger(aya) && text) arabic.set(`${sura}:${aya}`, text); }
    return arabic.size ? arabic : null; }
  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    return providerHealth(this.metadata.id, async () => (await this.http.getJson<unknown>(`${BASE}/translation/sura/english_hilali_khan/1`, ctx.signal)).status); } }
