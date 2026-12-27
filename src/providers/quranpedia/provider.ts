import type { FetchContext, ProviderHealth, QuranProvider } from '../../domain/provider';
import type { OfflineDatabaseStore } from '../../domain/offline';
import type { Ayah, ProviderCapabilities, ProviderMetadata, QuranFootnote, QuranReference, QuranResult, TranslationDefinition } from '../../domain/models';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { normalizeLanguageCode, sanitizeLanguageCode } from '../../core/languages';
import { SURAH_NAMES } from '../../core/quran';
import { assertRangeSize } from '../../core/fetch';
import { decodeHtmlEntities } from '../../core/html-entities';
import { parseQuranpediaMushaf, parseQuranpediaTranslation } from './offline';
import { asRecord, isCancellation, makeAyah, providerHealth, quranResult, rangeNumbers, reportQuranAyahs, sliceQuranResult, str, translationValue } from '../shared';
const BASE = 'https://api.quranpedia.net/v1';
const MUSHAF_ID = 1;
const FALLBACK_TRANSLATIONS: readonly TranslationDefinition[] = [
  { id: '1947', language: 'en', name: 'Saheeh International', providerId: 'quranpedia' },
  { id: '1948', language: 'en', name: 'Hilali-Khan', providerId: 'quranpedia' },
  { id: '13625', language: 'en', name: 'Muhammad Junagirhi', providerId: 'quranpedia' } ];
interface TranslationBook { id?: unknown; name?: unknown; short_name?: unknown; language?: { code?: unknown; en_name?: unknown; local_name?: unknown }; }
interface OfflineQuranData { arabic: Map<number, string>; translations: Map<number, string>; arabicDatabaseId?: string; }
const toPositiveInteger = (value: unknown): number | undefined => typeof value === 'number' && Number.isInteger(value) && value > 0 ? value
  : typeof value === 'string' && /^\d+$/u.test(value.trim()) && Number(value) > 0 ? Number(value) : undefined;
const cleanTranslation = (value: string): string => decodeHtmlEntities(value.replace(/<br\s*\/?>/giu, ' ').replace(/<[^>]+>/gu, ' ')).replace(/\s+/gu, ' ').trim();
const cleanFootnoteText = (value: string): string => value.trimStart()
  .replace(/^\(V\.\s*\d+\s*:\s*\d+\s*\)\.?\s*/iu, '').replace(/^\[?\d+\]?\s*[:.)-]\s*/u, '').replace(/^[-–—:]\s*/u, '').replace(/^[::]\s*/u, '')
  .replace(/\s+/gu, ' ').trim().replace(/^[_\s]+/u, '').replace(/[_\s]+$/u, '');
function parseFootnotes(value: string, fallbackNumbers: readonly number[] = []): QuranFootnote[] {
  const text = decodeHtmlEntities(value.replace(/<br\s*\/?>/giu, '\n').replace(/<[^>]+>/gu, ' ')).replace(/[ \t]+/gu, ' ');
  const notes: QuranFootnote[] = [];
  for (const match of text.matchAll(/\[(\d+)\]\s*([\s\S]*?)(?=\n?\s*\[\d+\]|$)/gu)) {
    const number = Number(match[1]), body = cleanFootnoteText(match[2] ?? '');
    if (Number.isInteger(number) && body) notes.push({ number, text: body }); }
  if (notes.length) return notes;
  const body = cleanFootnoteText(text);
  return body ? [{ number: fallbackNumbers[0] ?? 1, text: body }] : []; }
const inlineFootnoteNumbers = (value: string): number[] => [...value.matchAll(/\[(\d+)\]/gu)].map(match => Number(match[1])).filter(number => Number.isInteger(number));
function stripAyahNumberPrefix(value: string, ayahNumber?: number): string {
  const match = /^\s*(?:\(\s*([\d٠-٩]+)\s*\)|\[\s*([\d٠-٩]+)\s*\]|\{\s*([\d٠-٩]+)\s*\}|([\d٠-٩]+)\s*([.:)-]))\s*/u.exec(value);
  if (!match) return value;
  if (match[4] !== undefined && match[5] === '.' && /^\d/u.test(value.slice(match[0].length))) return value;
  const digits = match[1] ?? match[2] ?? match[3] ?? match[4] ?? '';
  const normalized = digits.replace(/[٠-٩]/gu, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
  return ayahNumber !== undefined && Number(normalized) !== ayahNumber ? value : value.slice(match[0].length); }
function parseTranslation(value: string, ayahNumber?: number): { text: string; footnotes: QuranFootnote[] } {
  const noteBlock = /<div[^>]*class="foot-notes"[^>]*>([\s\S]*?)<\/div>/iu.exec(value);
  if (noteBlock) { const body = value.slice(0, noteBlock.index);
    return { text: cleanTranslation(stripAyahNumberPrefix(body, ayahNumber)), footnotes: parseFootnotes(noteBlock[1] ?? '', inlineFootnoteNumbers(body)) }; }
  const separator = /_{5,}/u.exec(value);
  if (separator) { const body = value.slice(0, separator.index);
    return { text: cleanTranslation(stripAyahNumberPrefix(body, ayahNumber)), footnotes: parseFootnotes(value.slice(separator.index), inlineFootnoteNumbers(body)) }; }
  return { text: cleanTranslation(stripAyahNumberPrefix(value, ayahNumber)), footnotes: [] }; }
export class QuranpediaProvider implements QuranProvider {
  readonly metadata: ProviderMetadata = { id: 'quranpedia', name: 'Quranpedia', kind: 'quran', baseUrl: BASE, projectUrl: 'https://api.quranpedia.net/' };
  readonly capabilities: ProviderCapabilities = { arabicText: true, englishTranslation: true, multipleTranslations: true, collectionListing: false, rangeRetrieval: true, grading: false, metadata: true, directSourceUrls: true, search: false, quranFootnotes: true };
  private readonly cache: CacheStore;
  private readonly loads = new SingleFlight<{ result: QuranResult; source: 'online' | 'cache' }>();
  private readonly catalogLoads = new SingleFlight<TranslationDefinition[]>();
  private catalog: TranslationDefinition[] | null = null;
  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, private readonly offline?: OfflineDatabaseStore, cacheStore?: CacheStore) {
    this.cache = cacheStore ?? new MemoryCacheStore(); }
  private async loadCatalog(ctx: FetchContext): Promise<TranslationDefinition[]> {
    if (this.catalog) return this.catalog.map(item => ({ ...item }));
    const loaded = await this.catalogLoads.runWithSignal('catalog', ctx.signal, async flightSignal => {
      const raw = (await this.http.getJson<unknown>(`${BASE}/translation-books`, flightSignal)).json;
      return this.parseCatalog(raw);
    });
    this.catalog = loaded.map(item => ({ ...item }));
    return loaded.map(item => ({ ...item }));
  }
  private parseCatalog(raw: unknown): TranslationDefinition[] {
    if (!Array.isArray(raw)) throw new AppError('Quranpedia returned an unexpected translation list.', 'parse');
    const seen = new Set<string>();
    return raw.flatMap(value => { const item = asRecord(value) as TranslationBook | undefined;
      if (!item) return [];
      const id = typeof item.id === 'number' ? String(item.id) : str(item.id);
      if (!id || seen.has(id)) return [];
      seen.add(id);
      const language = normalizeLanguageCode(str(item.language?.code) ?? str(item.language?.en_name) ?? 'en');
      const knownName = id === '1947' ? 'Saheeh International' : id === '1948' ? 'Hilali-Khan' : id === '13625' ? 'Muhammad Junagirhi' : undefined;
      return [{ id, language, name: knownName ?? str(item.short_name) ?? str(item.name) ?? str(item.language?.en_name) ?? `Translation ${id}`, providerId: this.metadata.id }];
    }).sort((a, b) => a.language.localeCompare(b.language) || a.name.localeCompare(b.name));
  }
  async listTranslations(ctx: FetchContext): Promise<TranslationDefinition[]> { let catalog: TranslationDefinition[];
    try { catalog = await this.loadCatalog(ctx);
    } catch (error) {
      if (isCancellation(error, ctx)) throw error;
      console.warn('[Quran Hadith Fetcher] Quranpedia translation catalog unavailable; using fallback.', error);
      catalog = FALLBACK_TRANSLATIONS.map(item => ({ ...item })); }
    const installed = await this.installedTranslations();
    if (!installed.length) return catalog;
    const merged = new Map(catalog.map(item => [item.id, item]));
    for (const item of installed) if (!merged.has(item.id)) merged.set(item.id, item);
    return [...merged.values()].sort((a, b) => a.language.localeCompare(b.language) || a.name.localeCompare(b.name)); }
  private async installedTranslations(): Promise<TranslationDefinition[]> { if (!this.offline) return [];
    let installed;
    try { installed = await this.offline.listInstalled(); } catch { return []; }
    return installed.flatMap(item => { const prefix = 'quranpedia:translation-';
      if (item.providerId !== this.metadata.id || !item.id.startsWith(prefix)) return [];
      const id = item.id.slice(prefix.length);
      if (!id) return [];
      const separator = item.label.lastIndexOf(' — ');
      const language = sanitizeLanguageCode(separator > 0 ? item.label.slice(separator + 3) : '') ?? 'en';
      return [{ id, language, name: (separator > 0 ? item.label.slice(0, separator) : item.label).trim() || `Translation ${id}`, providerId: this.metadata.id }]; }); }
  async isRangeCached(reference: QuranReference, translationId: string): Promise<boolean> {
    if (!this.cacheEnabled()) return false;
    const cached = await this.cache.get<QuranResult>(this.cacheKey(reference.surah, translationId));
    return Boolean(cached?.value) && this.coversReference(cached!.value, reference);
  }
  private cacheKey(surah: number, translationId: string): string { return makeCacheKey({ provider: this.metadata.id, surah, translation: translationId }); }
  private hasText(ayah: Ayah | undefined): boolean { return Boolean(ayah?.arabic || ayah?.translation?.text); }
  private coversReference(result: QuranResult, reference: QuranReference): boolean {
    if (!Array.isArray(result.ayahs)) return false;
    const byAyah = new Map(result.ayahs.map(ayah => [ayah.reference.startAyah, ayah]));
    return rangeNumbers(reference.startAyah, reference.endAyah).every(number => this.hasText(byAyah.get(number)));
  }
  private hasAnyRequested(result: QuranResult, reference: QuranReference): boolean {
    if (!Array.isArray(result.ayahs)) return false;
    const byAyah = new Map(result.ayahs.map(ayah => [ayah.reference.startAyah, ayah]));
    return rangeNumbers(reference.startAyah, reference.endAyah).some(number => this.hasText(byAyah.get(number)));
  }
  private async deleteCache(surah: number, translationId: string): Promise<void> {
    if (!this.cacheEnabled()) return;
    try { await this.cache.delete(this.cacheKey(surah, translationId)); } catch { /* Cache cleanup is best effort. */ }
  }
  private async readOfflineJson(databaseId: string, partId: string): Promise<unknown> {
    if (!this.offline) return null;
    try { return await this.offline.getJson<unknown>(databaseId, partId); }
    catch (error) {
      console.warn(`[Quran Hadith Fetcher] Quranpedia offline part ${databaseId}:${partId} could not be read; falling back.`, error);
      return null;
    }
  }
  private async readOffline(reference: QuranReference, translation: TranslationDefinition): Promise<OfflineQuranData> {
    const arabic = new Map<number, string>(), translations = new Map<number, string>();
    let arabicDatabaseId: string | undefined;
    for (const databaseId of ['quranpedia:core', 'quranpedia:complete']) {
      const raw = await this.readOfflineJson(databaseId, 'mushafs-1');
      if (raw === null || raw === undefined) continue;
      const surah = parseQuranpediaMushaf(raw)?.surahs.get(reference.surah);
      if (!surah) continue;
      for (const number of rangeNumbers(reference.startAyah, reference.endAyah)) { const text = surah.get(number); if (text) arabic.set(number, text); }
      if (arabic.size) { arabicDatabaseId = databaseId; break; } }
    const translationRaw = await this.readOfflineJson(`quranpedia:translation-${translation.id}`, 'file');
    if (translationRaw !== null && translationRaw !== undefined) {
      const all = parseQuranpediaTranslation(translationRaw);
      for (const number of rangeNumbers(reference.startAyah, reference.endAyah)) {
        const text = all.get(`${reference.surah}:${number}`);
        if (text) translations.set(number, text);
      }
    }
    return { arabic, translations, ...(arabicDatabaseId ? { arabicDatabaseId } : {}) };
  }
  async fetchQuran(reference: QuranReference, translation: TranslationDefinition, ctx: FetchContext): Promise<QuranResult> {
    if (translation.providerId !== this.metadata.id) throw new AppError('Translation belongs to a different provider.', 'validation');
    const offline = await this.readOffline(reference, translation);
    if (this.hasCompleteTranslation(reference, offline)) {
      const result = this.buildResult(reference, translation, offline.arabic, offline.translations);
      if (result) {
        reportQuranAyahs(ctx, reference.surah, result.ayahs, () => ({ source: 'offline', databaseId: `quranpedia:translation-${translation.id}` }));
        return result;
      } }
    assertRangeSize(reference.startAyah, reference.endAyah, 300, 'Quran range');
    try {
      let loaded = await this.fetchOnline(reference.surah, translation, ctx);
      if (loaded.source === 'cache' && !this.coversReference(loaded.result, reference)) {
        await this.deleteCache(reference.surah, translation.id);
        loaded = await this.fetchOnline(reference.surah, translation, ctx, true);
      }
      if (!this.hasAnyRequested(loaded.result, reference)) {
        if (loaded.source === 'online') await this.deleteCache(reference.surah, translation.id);
        throw new AppError('No Quran text was found for the selected reference.', 'parse');
      }
      const online = sliceQuranResult(structuredClone(loaded.result), reference);
      const merged = this.mergeOffline(online, reference, translation, offline, loaded.source);
      if (!this.coversReference(merged.result, reference)) {
        if (loaded.source === 'online') await this.deleteCache(reference.surah, translation.id);
        throw new AppError('No Quran text was found for the selected reference.', 'parse');
      }
      reportQuranAyahs(ctx, reference.surah, merged.result.ayahs, ayah =>
        merged.sources.get(ayah.reference.startAyah) ?? { source: loaded.source });
      return merged.result;
    } catch (error) { if (isCancellation(error, ctx)) throw error;
      const fallback = this.buildResult(reference, translation, offline.arabic, offline.translations);
      if (fallback) {
        const databaseId = this.hasCompleteTranslation(reference, offline)
          ? `quranpedia:translation-${translation.id}`
          : offline.arabicDatabaseId ?? 'quranpedia:core';
        reportQuranAyahs(ctx, reference.surah, fallback.ayahs, () => ({ source: 'offline', databaseId }));
        return fallback;
      }
      throw error; } }
  private async fetchOnline(surah: number, translation: TranslationDefinition, ctx: FetchContext, forceNetwork = false): Promise<{ result: QuranResult; source: 'online' | 'cache' }> {
    const key = this.cacheKey(surah, translation.id);
    const flightKey = forceNetwork ? `${key}&force=1` : key;
    return this.loads.runWithSignal(flightKey, ctx.signal, async flightSignal => {
      if (!forceNetwork && this.cacheEnabled()) {
        const cached = await this.cache.get<QuranResult>(key);
        if (cached?.value) return { result: structuredClone(cached.value), source: 'cache' as const };
      }
      const [arabicRaw, translationRaw] = await Promise.all([
        this.http.getJson<unknown>(`${BASE}/mushafs/${MUSHAF_ID}/${surah}`, flightSignal),
        this.http.getJson<unknown>(`${BASE}/translation/${encodeURIComponent(translation.id)}/${surah}`, flightSignal), ]);
      if (!Array.isArray(arabicRaw.json) || !Array.isArray(translationRaw.json)) {
        throw new AppError(`Quranpedia returned an unexpected response for surah ${surah}.`, 'parse', translationRaw.status);
      }
      const translationByAyah = new Map<number, { text: string; footnotes: QuranFootnote[] }>();
      for (const value of translationRaw.json as unknown[]) {
        const item = asRecord(value); if (!item) continue;
        const number = toPositiveInteger(item.ayah_number), raw = str(item.translation_text);
        if (number === undefined || !raw) continue;
        const parsed = parseTranslation(raw, number);
        if (parsed.text) translationByAyah.set(number, parsed);
      }
      const arabicByAyah = new Map<number, string>();
      for (const value of arabicRaw.json as unknown[]) {
        const item = asRecord(value); if (!item) continue;
        const number = toPositiveInteger(item.number), text = str(item.text);
        if (number !== undefined && text) arabicByAyah.set(number, text);
      }
      const numbers = [...new Set<number>([...arabicByAyah.keys(), ...translationByAyah.keys()])].sort((a, b) => a - b);
      if (!numbers.length) throw new AppError('No Quran text was found for the selected reference.', 'parse', translationRaw.status);
      const ayahs: Ayah[] = numbers.map(number => { const parsed = translationByAyah.get(number);
        return makeAyah(surah, number, { arabic: arabicByAyah.get(number), translation: parsed ? translationValue(this.metadata.id, translation, parsed.text) : undefined, footnotes: parsed?.footnotes }); });
      const endAyah = numbers[numbers.length - 1]!;
      const result = quranResult(this.metadata, { kind: 'quran', surah, startAyah: 1, endAyah },
        SURAH_NAMES[surah - 1] ?? `Surah ${surah}`, ayahs,
        `${BASE}/translation/${encodeURIComponent(translation.id)}/${surah}`, translation);
      if (this.cacheEnabled()) await setCacheBestEffort(this.cache, { version: 1, key, storedAt: Date.now(), value: result });
      return { result, source: 'online' as const };
    }); }
  private hasCompleteTranslation(reference: QuranReference, offline: OfflineQuranData): boolean {
    for (const number of rangeNumbers(reference.startAyah, reference.endAyah)) if (!offline.translations.has(number)) return false;
    return true; }
  private buildResult(reference: QuranReference, translation: TranslationDefinition, arabic: Map<number, string>, translations: Map<number, string>): QuranResult | null {
    const ayahs: Ayah[] = [];
    for (const number of rangeNumbers(reference.startAyah, reference.endAyah)) {
      const rawText = translations.get(number), parsed = rawText ? parseTranslation(rawText, number) : undefined, arabicText = arabic.get(number);
      if (!arabicText && !parsed?.text) return null;
      ayahs.push(makeAyah(reference.surah, number, { arabic: arabicText, translation: parsed?.text ? translationValue(this.metadata.id, translation, parsed.text) : undefined, footnotes: parsed?.footnotes })); }
    if (ayahs.length !== rangeNumbers(reference.startAyah, reference.endAyah).length) return null;
    return quranResult(this.metadata, reference, SURAH_NAMES[reference.surah - 1] ?? `Surah ${reference.surah}`, ayahs, 'https://quranpedia.net', translation);
  }
  private mergeOffline(online: QuranResult, reference: QuranReference, translation: TranslationDefinition, offline: OfflineQuranData, onlineSource: 'online' | 'cache'): { result: QuranResult; sources: Map<number, { source: 'online' | 'offline' | 'cache'; databaseId?: string }> } {
    const ayahs = new Map<number, Ayah>();
    for (const ayah of online.ayahs) {
      const number = ayah.reference.startAyah;
      if (number < reference.startAyah || number > reference.endAyah) continue;
      ayahs.set(number, { ...ayah, reference: { kind: 'quran', surah: reference.surah, startAyah: number, endAyah: number } });
    }
    const sources = new Map<number, { source: 'online' | 'offline' | 'cache'; databaseId?: string }>();
    for (const number of rangeNumbers(reference.startAyah, reference.endAyah)) {
      const arabicText = offline.arabic.get(number), rawText = offline.translations.get(number);
      const parsed = rawText ? parseTranslation(rawText, number) : undefined;
      let usedOffline = false;
      if (arabicText || parsed?.text) {
        const next: Ayah = ayahs.get(number) ?? { reference: { kind: 'quran', surah: reference.surah, startAyah: number, endAyah: number } };
        if (arabicText) { next.arabic = arabicText; usedOffline = true; }
        if (parsed?.text) { next.translation = translationValue(this.metadata.id, translation, parsed.text);
          if (parsed.footnotes.length) next.footnotes = parsed.footnotes; else delete next.footnotes; usedOffline = true; }
        ayahs.set(number, next);
      }
      if (usedOffline) {
        sources.set(number, {
          source: 'offline',
          databaseId: parsed?.text ? `quranpedia:translation-${translation.id}` : offline.arabicDatabaseId ?? 'quranpedia:core',
        });
      }
    }
    const merged: QuranResult = { ...online, reference, ayahs: [...ayahs.values()].sort((a, b) => a.reference.startAyah - b.reference.startAyah) };
    for (const ayah of merged.ayahs) {
      const number = ayah.reference.startAyah;
      if (!sources.has(number)) sources.set(number, { source: onlineSource });
    }
    return { result: merged, sources };
  }
  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    return providerHealth(this.metadata.id, async () => (await this.http.getJson<unknown>(`${BASE}/mushafs/${MUSHAF_ID}/1`, ctx.signal)).status); } }
