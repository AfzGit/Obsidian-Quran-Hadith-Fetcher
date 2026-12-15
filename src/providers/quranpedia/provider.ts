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
import { asRecord, cachedSurahCovers, isCancellation, makeAyah, providerHealth, quranResult, rangeNumbers, reportQuranAyahs, sliceQuranResult, str, translationValue } from '../shared';
const BASE = 'https://api.quranpedia.net/v1';
const MUSHAF_ID = 1;
const FALLBACK_TRANSLATIONS: readonly TranslationDefinition[] = [
  { id: '1947', language: 'en', name: 'Saheeh International', providerId: 'quranpedia' },
  { id: '1948', language: 'en', name: 'Hilali-Khan', providerId: 'quranpedia' },
  { id: '13625', language: 'en', name: 'Muhammad Junagirhi', providerId: 'quranpedia' }, ];
interface TranslationBook { id?: unknown; name?: unknown; short_name?: unknown; language?: { code?: unknown; en_name?: unknown; local_name?: unknown }; }
interface ArabicAyah { number?: unknown; text?: unknown; }
interface TranslationAyah { ayah_number?: unknown; translation_text?: unknown; }
interface OfflineQuranData { arabic: Map<number, string>; translations: Map<number, string>; }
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
  const match = /^\s*(?:\(\s*([\d٠-٩]+)\s*\)|\[\s*([\d٠-٩]+)\s*\]|\{\s*([\d٠-٩]+)\s*\}|([\d٠-٩]+)\s*[.:)-])\s*/u.exec(value);
  if (!match) return value;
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
  private books: Promise<TranslationDefinition[]> | null = null;
  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, private readonly offline?: OfflineDatabaseStore, cacheStore?: CacheStore) {
    this.cache = cacheStore ?? new MemoryCacheStore(); }
  async listTranslations(ctx: FetchContext): Promise<TranslationDefinition[]> { let catalog: TranslationDefinition[];
    try { if (!this.books) this.books = this.loadTranslations(ctx).catch(error => { this.books = null; throw error; });
      catalog = (await this.books).map(item => ({ ...item }));
    } catch (error) { console.warn('[Quran Hadith Fetcher] Quranpedia translation catalog unavailable; using fallback.', error);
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
    return this.cacheEnabled() && cachedSurahCovers(this.cache, makeCacheKey({ provider: this.metadata.id, surah: reference.surah, translation: translationId }), reference); }
  private async loadTranslations(ctx: FetchContext): Promise<TranslationDefinition[]> {
    const raw = (await this.http.getJson<unknown>(`${BASE}/translation-books`, ctx.signal)).json;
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
    }).sort((a, b) => a.language.localeCompare(b.language) || a.name.localeCompare(b.name)); }
  async fetchQuran(reference: QuranReference, translation: TranslationDefinition, ctx: FetchContext): Promise<QuranResult> {
    if (translation.providerId !== this.metadata.id) throw new AppError('Translation belongs to a different provider.', 'validation');
    const offline = await this.readOffline(reference, translation);
    if (this.hasCompleteTranslation(reference, offline)) {
      const result = this.buildResult(reference, translation, offline.arabic, offline.translations);
      if (result) { reportQuranAyahs(ctx, reference.surah, result.ayahs, () => ({ source: 'offline', databaseId: `quranpedia:translation-${translation.id}` })); return result; } }
    assertRangeSize(reference.startAyah, reference.endAyah, 300, 'Quran range');
    try { const online = await this.fetchOnline(reference, translation, ctx);
      return this.mergeOffline(online.result, reference, translation, offline, online.source, ctx);
    } catch (error) { if (isCancellation(error, ctx)) throw error;
      const fallback = this.buildResult(reference, translation, offline.arabic, offline.translations);
      if (fallback) { reportQuranAyahs(ctx, reference.surah, fallback.ayahs, () => ({ source: 'offline', databaseId: `quranpedia:translation-${translation.id}` })); return fallback; }
      throw error; } }
  private async fetchOnline(reference: QuranReference, translation: TranslationDefinition, ctx: FetchContext): Promise<{ result: QuranResult; source: 'online' | 'cache' }> {
    const key = makeCacheKey({ provider: this.metadata.id, surah: reference.surah, translation: translation.id });
    return this.loads.run(key, async () => { if (this.cacheEnabled()) { const cached = await this.cache.get<QuranResult>(key);
        if (cached) return { result: sliceQuranResult(structuredClone(cached.value), reference), source: 'cache' }; }
      const [arabicRaw, translationRaw] = await Promise.all([
        this.http.getJson<unknown>(`${BASE}/mushafs/${MUSHAF_ID}/${reference.surah}`, ctx.signal),
        this.http.getJson<unknown>(`${BASE}/translation/${encodeURIComponent(translation.id)}/${reference.surah}`, ctx.signal), ]);
      const translationByAyah = new Map<number, { text: string; footnotes: QuranFootnote[] }>();
      for (const item of (Array.isArray(translationRaw.json) ? translationRaw.json : []) as TranslationAyah[]) {
        const number = typeof item.ayah_number === 'number' ? item.ayah_number : Number(item.ayah_number), raw = str(item.translation_text);
        if (Number.isInteger(number) && raw) translationByAyah.set(number, parseTranslation(raw, number)); }
      const arabicByAyah = new Map<number, string>();
      for (const item of (Array.isArray(arabicRaw.json) ? arabicRaw.json : []) as ArabicAyah[]) {
        const number = typeof item.number === 'number' ? item.number : Number(item.number), text = str(item.text);
        if (Number.isInteger(number) && text) arabicByAyah.set(number, text); }
      const numbers = [...new Set<number>([...arabicByAyah.keys(), ...translationByAyah.keys()])].sort((a, b) => a - b);
      const ayahs: Ayah[] = numbers.map(number => { const parsed = translationByAyah.get(number);
        return makeAyah(reference.surah, number, { arabic: arabicByAyah.get(number), translation: parsed ? translationValue(this.metadata.id, translation, parsed.text) : undefined, footnotes: parsed?.footnotes }); });
      const result = quranResult(this.metadata, { kind: 'quran', surah: reference.surah, startAyah: 1, endAyah: ayahs.length },
        SURAH_NAMES[reference.surah - 1] ?? `Surah ${reference.surah}`, ayahs,
        translationRaw.json ? `${BASE}/translation/${encodeURIComponent(translation.id)}/${reference.surah}` : `${BASE}/mushafs/${MUSHAF_ID}/${reference.surah}`, translation);
      if (this.cacheEnabled()) await setCacheBestEffort(this.cache, { version: 1, key, storedAt: Date.now(), value: result });
      return { result: sliceQuranResult(structuredClone(result), reference), source: 'online' }; }); }
  private async readOffline(reference: QuranReference, translation: TranslationDefinition): Promise<OfflineQuranData> {
    const arabic = new Map<number, string>(), translations = new Map<number, string>();
    if (!this.offline) return { arabic, translations };
    for (const databaseId of ['quranpedia:core', 'quranpedia:complete']) {
      const raw = await this.offline.getJson<unknown>(databaseId, 'mushafs-1').catch(() => null);
      const surah = raw ? parseQuranpediaMushaf(raw)?.surahs.get(reference.surah) : undefined;
      if (!surah) continue;
      for (const number of rangeNumbers(reference.startAyah, reference.endAyah)) { const text = surah.get(number); if (text) arabic.set(number, text); }
      if (arabic.size) break; }
    const translationRaw = await this.offline.getJson<unknown>(`quranpedia:translation-${translation.id}`, 'file').catch(() => null);
    if (translationRaw) { const all = parseQuranpediaTranslation(translationRaw);
      for (const number of rangeNumbers(reference.startAyah, reference.endAyah)) { const text = all.get(`${reference.surah}:${number}`); if (text) translations.set(number, text); } }
    return { arabic, translations }; }
  private hasCompleteTranslation(reference: QuranReference, offline: OfflineQuranData): boolean {
    for (const number of rangeNumbers(reference.startAyah, reference.endAyah)) if (!offline.translations.has(number)) return false;
    return true; }
  private buildResult(reference: QuranReference, translation: TranslationDefinition, arabic: Map<number, string>, translations: Map<number, string>): QuranResult | null {
    const ayahs: Ayah[] = [];
    for (const number of rangeNumbers(reference.startAyah, reference.endAyah)) {
      const rawText = translations.get(number), parsed = rawText ? parseTranslation(rawText, number) : undefined, arabicText = arabic.get(number);
      if (!arabicText && !parsed?.text) continue;
      ayahs.push(makeAyah(reference.surah, number, { arabic: arabicText, translation: parsed?.text ? translationValue(this.metadata.id, translation, parsed.text) : undefined, footnotes: parsed?.footnotes })); }
    if (!ayahs.length) return null;
    return quranResult(this.metadata, reference, SURAH_NAMES[reference.surah - 1] ?? `Surah ${reference.surah}`, ayahs, 'https://quranpedia.net', translation);
  }
  private mergeOffline(online: QuranResult, reference: QuranReference, translation: TranslationDefinition, offline: OfflineQuranData, onlineSource: 'online' | 'cache', ctx: FetchContext): QuranResult {
    if (!offline.arabic.size && !offline.translations.size) { reportQuranAyahs(ctx, reference.surah, online.ayahs, () => ({ source: onlineSource })); return online; }
    const ayahs = new Map<number, Ayah>();
    for (const ayah of online.ayahs) ayahs.set(ayah.reference.startAyah, { ...ayah });
    for (const number of rangeNumbers(reference.startAyah, reference.endAyah)) {
      const arabicText = offline.arabic.get(number), rawText = offline.translations.get(number);
      if (!arabicText && rawText === undefined) continue;
      const parsed = rawText ? parseTranslation(rawText, number) : undefined;
      const next: Ayah = ayahs.get(number) ?? { reference: { kind: 'quran', surah: reference.surah, startAyah: number, endAyah: number } };
      if (arabicText) next.arabic = arabicText;
      if (parsed?.text) { next.translation = translationValue(this.metadata.id, translation, parsed.text);
        if (parsed.footnotes.length) next.footnotes = parsed.footnotes; else delete next.footnotes; }
      ayahs.set(number, next); }
    const merged = { ...online, reference, ayahs: [...ayahs.values()].sort((a, b) => a.reference.startAyah - b.reference.startAyah) };
    reportQuranAyahs(ctx, reference.surah, merged.ayahs, ayah => offline.translations.has(ayah.reference.startAyah)
      ? { source: 'offline', databaseId: `quranpedia:translation-${translation.id}` } : { source: onlineSource });
    return merged; }
  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    return providerHealth(this.metadata.id, async () => (await this.http.getJson<unknown>(`${BASE}/mushafs/${MUSHAF_ID}/1`, ctx.signal)).status); } }
