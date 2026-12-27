import type { FetchContext, ProviderHealth, QuranProvider } from '../../domain/provider';
import type { Ayah, ProviderCapabilities, ProviderMetadata, QuranFootnote, QuranReference, QuranResult, TranslationDefinition } from '../../domain/models';
import { AppError } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { normalizeQuranTranslationMetadata } from '../../core/catalog';
import type { HttpClient } from '../../core/http';
import { parseQuranUnlockedMcpAyah, parseQuranUnlockedMcpTranslation, quranUnlockedMcpErrorMessage } from './parser';
import { mapWithConcurrency } from '../../core/fetch';
import { QURAN_SURAH_AYAH_COUNTS } from '../../core/quran';
import { makeAyah, providerHealth, quranResult, rangeNumbers, reportQuranAyahs, translationValue } from '../shared';
const TRANSLATIONS: TranslationDefinition[] = [
  { id: 'hilali-khan', language: 'en', name: 'Interpretation of the Meanings of the Noble Quran', author: 'Muhammad Taqi-ud-Din Al-Hilali and Muhammad Muhsin Khan', providerId: 'quran-unlocked' },
  { id: 'en-khattab', language: 'en', name: 'The Clear Quran', author: 'Mustafa Khattab', providerId: 'quran-unlocked' },
  { id: 'en-saheeh-intl', language: 'en', name: 'The Holy Quran (Saheeh International)', author: 'Saheeh International', providerId: 'quran-unlocked' },
  { id: 'en-bridges', language: 'en', name: "Bridges' Translation of the Ten Qira'at of the Noble Quran", author: 'Bridges Translation Center', providerId: 'quran-unlocked' },
  { id: 'en-taqi-usmani', language: 'en', name: 'The Meanings of the Noble Quran with Explanatory Notes', author: 'Mufti Taqi Usmani', providerId: 'quran-unlocked' },
  { id: 'en-itani', language: 'en', name: 'Quran in English: Clear and Easy to Read', author: 'Talal Itani', providerId: 'quran-unlocked' },
  { id: 'en-bewley', language: 'en', name: 'The Noble Quran: A New Rendering of Its Meaning in English', author: 'Aisha Bewley', providerId: 'quran-unlocked' },
  { id: 'en-study-quran', language: 'en', name: 'The Study Quran: A New Translation and Commentary', author: 'Seyyed Hossein Nasr et al.', providerId: 'quran-unlocked' },
  { id: 'en-ghali', language: 'en', name: 'Towards Understanding the Ever-glorious Quran', author: 'Muhammad Mahmud Ghali', providerId: 'quran-unlocked' },
  { id: 'en-ahmedraza', language: 'en', name: 'The Holy Quran', author: 'Ahmed Raza Khan', providerId: 'quran-unlocked' },
  { id: 'en-wahiduddin', language: 'en', name: 'The Quran: Translation and Commentary with Parallel Arabic Text', author: 'Wahiduddin Khan', providerId: 'quran-unlocked' },
  { id: 'en-qaribullah', language: 'en', name: 'The Holy Quran', author: 'Hasan Al-Fatih Qaribullah and Ahmad Darwish', providerId: 'quran-unlocked' },
  { id: 'en-busool', language: 'en', name: 'The Wise Quran: These Are the Verses of the Wise Book', author: 'Busool', providerId: 'quran-unlocked' },
  { id: 'en-tahir-ul-qadri', language: 'en', name: 'Irfan-ul-Quran', author: 'Tahir-ul-Qadri', providerId: 'quran-unlocked' },
  { id: 'en-rowwad', language: 'en', name: 'Explanation of the Meanings of the Noble Quran', author: 'Rowwad Translation Center', providerId: 'quran-unlocked' },
  { id: 'en-asad', language: 'en', name: 'The Message of the Quran', author: 'Muhammad Asad', providerId: 'quran-unlocked' },
  { id: 'en-sarwar', language: 'en', name: 'The Holy Quran: The Arabic Text and English Translation', author: 'Muhammad Sarwar', providerId: 'quran-unlocked' },
  { id: 'en-daryabadi', language: 'en', name: 'Tafseer-e-Majidi', author: 'Abdul Majid Daryabadi', providerId: 'quran-unlocked' },
  { id: 'en-shakir', language: 'en', name: 'The Quran', author: 'Mohammad Habib Shakir', providerId: 'quran-unlocked' },
  { id: 'en-pickthall', language: 'en', name: 'The Meaning of the Glorious Koran', author: 'Mohammed Marmaduke William Pickthall', providerId: 'quran-unlocked' },
  { id: 'en-qarai', language: 'en', name: 'The Quran with an English Paraphrase', author: 'Ali Quli Qarai', providerId: 'quran-unlocked' },
  { id: 'yusuf-ali', language: 'en', name: 'The Meaning of the Holy Quran', author: 'Abdullah Yusuf Ali', providerId: 'quran-unlocked' }, ];
interface CachedAyah { surahName: string; ayah: Ayah; }
interface AyahRecord { arabic?: string; text?: string; footnotes: QuranFootnote[]; surahName?: string; }
const MCP_ENDPOINT = 'https://hadithunlocked.com/mcp';
const DEFAULT_TRANSLATION_ID = 'en-saheeh-intl';
const MCP_HEADERS = { Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-11-25' };
const MAX_CONCURRENT_RPC = 4;
interface CallWaiter { resolve: () => void; signal: AbortSignal; onAbort: () => void; }
export class QuranUnlockedProvider implements QuranProvider {
  readonly metadata: ProviderMetadata = { id: 'quran-unlocked', name: 'Quran Unlocked', kind: 'quran', baseUrl: 'https://quran.islamunlocked.com', projectUrl: 'https://quran.islamunlocked.com/quran' };
  readonly capabilities: ProviderCapabilities = { arabicText: true, englishTranslation: true, multipleTranslations: true, collectionListing: false, rangeRetrieval: true, grading: false, metadata: true, directSourceUrls: true, search: false, quranFootnotes: true };
  private readonly cache: CacheStore;
  private readonly ayahLoads = new SingleFlight<AyahRecord>();
  private activeCalls = 0;
  private readonly callWaiters: CallWaiter[] = [];
  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, cacheStore?: CacheStore) {
    this.cache = cacheStore ?? new MemoryCacheStore(); }
  async listTranslations(_ctx: FetchContext): Promise<TranslationDefinition[]> { return TRANSLATIONS.map(normalizeQuranTranslationMetadata); }
  private hasText(ayah: Ayah | undefined): boolean { return Boolean(ayah?.arabic || ayah?.translation?.text); }
  private cachedSurahCovers(ayahs: readonly Ayah[], reference: QuranReference): boolean {
    const byNumber = new Map(ayahs.map(ayah => [ayah.reference.startAyah, ayah]));
    return rangeNumbers(reference.startAyah, reference.endAyah).every(number => this.hasText(byNumber.get(number)));
  }
  async isRangeCached(reference: QuranReference, translationId: string): Promise<boolean> { if (!this.cacheEnabled()) return false;
    const numbers = rangeNumbers(reference.startAyah, reference.endAyah);
    const surah = await this.cache.get<QuranResult>(this.surahCacheKey(reference.surah, translationId));
    if (surah?.value && this.cachedSurahCovers(surah.value.ayahs, reference)) return true;
    for (const number of numbers) {
      const value = (await this.cache.get<CachedAyah>(this.cacheKey(reference.surah, number, translationId)))?.value;
      if (!this.hasText(value?.ayah)) return false;
    }
    return true; }
  async fetchQuran(reference: QuranReference, translation: TranslationDefinition, ctx: FetchContext): Promise<QuranResult> {
    if (translation.providerId !== this.metadata.id) throw new AppError('Translation belongs to a different provider.', 'validation');
    const numbers = rangeNumbers(reference.startAyah, reference.endAyah);
    if (this.cacheEnabled()) { const surahEntry = await this.cache.get<QuranResult>(this.surahCacheKey(reference.surah, translation.id));
      if (surahEntry?.value && this.cachedSurahCovers(surahEntry.value.ayahs, reference)) {
        const byNumber = new Map(surahEntry.value.ayahs.map(ayah => [ayah.reference.startAyah, ayah]));
        const ayahs = numbers.map(number => structuredClone(byNumber.get(number)!));
        reportQuranAyahs(ctx, reference.surah, ayahs, () => ({ source: 'cache' }));
        return { ...surahEntry.value, reference, ayahs }; } }
    const cached = new Map<number, CachedAyah>(), sources = new Map<number, 'online' | 'cache'>();
    if (this.cacheEnabled()) {
      const entries = await Promise.all(numbers.map(async number => ({ number, entry: await this.cache.get<CachedAyah>(this.cacheKey(reference.surah, number, translation.id)) })));
      for (const { number, entry } of entries) if (entry?.value && this.hasText(entry.value.ayah)) { cached.set(number, structuredClone(entry.value)); sources.set(number, 'cache'); } }
    const missing = numbers.filter(number => !cached.has(number));
    if (missing.length) {
      const records = await mapWithConcurrency(missing, 4, number => this.loadAyah(reference.surah, number, translation, ctx));
      const writes: Promise<void>[] = [];
      for (let index = 0; index < missing.length; index++) {
        const number = missing[index]!, record = records[index]!;
        const ayah = makeAyah(reference.surah, number, {
          arabic: record.arabic, translation: record.text ? translationValue(translation.providerId, translation, record.text) : undefined, footnotes: record.footnotes,
        });
        if (!ayah.arabic && !ayah.translation) throw new AppError('No Quran text was found for the selected reference.', 'parse');
        const value = { surahName: record.surahName ?? `Surah ${reference.surah}`, ayah };
        cached.set(number, value);
        sources.set(number, 'online');
        if (this.cacheEnabled()) writes.push(setCacheBestEffort(this.cache, { version: 1, key: this.cacheKey(reference.surah, number, translation.id), storedAt: Date.now(), value }));
      }
      await Promise.all(writes);
      if (this.cacheEnabled() && this.coversWholeSurah(reference)) {
        const surahAyahs = numbers.map(number => cached.get(number)?.ayah).filter((ayah): ayah is Ayah => Boolean(ayah));
        if (surahAyahs.length === numbers.length) {
          const surahResult = quranResult(this.metadata, reference, cached.get(1)?.surahName ?? `Surah ${reference.surah}`, surahAyahs, this.makeSourceUrl(reference, translation.id), translation);
          await setCacheBestEffort(this.cache, { version: 1, key: this.surahCacheKey(reference.surah, translation.id), storedAt: Date.now(), value: surahResult });
        } } }
    const ayahs = numbers.map(number => cached.get(number)?.ayah).filter((ayah): ayah is Ayah => Boolean(ayah));
    if (ayahs.length !== numbers.length || !ayahs.every(ayah => this.hasText(ayah))) throw new AppError('No Quran text was found for the selected reference.', 'parse');
    reportQuranAyahs(ctx, reference.surah, ayahs, ayah => ({ source: sources.get(ayah.reference.startAyah) ?? 'online' }));
    return quranResult(this.metadata, reference, cached.get(reference.startAyah)?.surahName ?? `Surah ${reference.surah}`, ayahs, this.makeSourceUrl(reference, translation.id), translation); }
  private coversWholeSurah(reference: QuranReference): boolean { const total = QURAN_SURAH_AYAH_COUNTS[reference.surah - 1];
    return Boolean(total) && reference.startAyah === 1 && reference.endAyah === total; }
  private cacheKey(surah: number, ayah: number, translation: string): string { return makeCacheKey({ provider: this.metadata.id, surah, ayah, translation }); }
  private surahCacheKey(surah: number, translation: string): string { return makeCacheKey({ provider: this.metadata.id, surah, translation, scope: 'surah' }); }
  private translationAlias(id: string): string { return id === 'hilali-khan' ? 'en-hilali-khan' : id; }
  private makeSourceUrl(reference: QuranReference, translationId: string): string {
    return `${this.metadata.baseUrl}/quran/${this.translationAlias(translationId)}/quran:${reference.surah}:${reference.startAyah}${reference.endAyah > reference.startAyah ? `-${reference.endAyah}` : ''}`; }
  private acquireCallSlot(signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.reject(new AppError('Operation cancelled.', 'cancelled'));
    if (this.activeCalls < MAX_CONCURRENT_RPC) { this.activeCalls++; return Promise.resolve(); }
    return new Promise<void>((resolve, reject) => {
      const waiter: CallWaiter = { signal, resolve: () => {}, onAbort: () => {} };
      waiter.onAbort = () => {
        const index = this.callWaiters.indexOf(waiter);
        if (index >= 0) this.callWaiters.splice(index, 1);
        reject(new AppError('Operation cancelled.', 'cancelled'));
      };
      waiter.resolve = () => { signal.removeEventListener('abort', waiter.onAbort); resolve(); };
      signal.addEventListener('abort', waiter.onAbort, { once: true });
      this.callWaiters.push(waiter);
    });
  }
  private releaseCallSlot(): void {
    this.activeCalls = Math.max(0, this.activeCalls - 1);
    const next = this.callWaiters.shift();
    if (next) {
      next.signal.removeEventListener('abort', next.onAbort);
      this.activeCalls++;
      next.resolve();
    }
  }
  private async callMcp(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    if (!this.http.postJson) throw new AppError('Quran Unlocked now requires a JSON-RPC request, which this client cannot send.', 'network');
    await this.acquireCallSlot(signal);
    try {
      let response;
      try {
        response = await this.http.postJson<unknown>(MCP_ENDPOINT, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, signal, { headers: MCP_HEADERS });
      } catch (error) { if (error instanceof AppError && error.kind === 'parse') {
          throw new AppError('Quran Unlocked returned an unexpected response instead of Quran data. The provider may be temporarily unavailable; try another Quran provider.', 'parse', error.status, { cause: error }); }
        throw error; }
      const message = quranUnlockedMcpErrorMessage(response.json);
      if (message) throw new AppError(message, 'parse', response.status);
      return response.json;
    } finally { this.releaseCallSlot(); }
  }
  private async requestAyah(surah: number, ayah: number, translation: TranslationDefinition, signal: AbortSignal): Promise<AyahRecord> {
    if (this.translationAlias(translation.id) === DEFAULT_TRANSLATION_ID) {
      const record = parseQuranUnlockedMcpAyah(await this.callMcp('lookup_quran_ayah', { surah, ayah }, signal), surah);
      if (!record || (!record.arabic && !record.english)) throw new AppError(`Quran ${surah}:${ayah} was not found in Quran Unlocked.`, 'parse');
      const base = { ...(record.arabic ? { arabic: record.arabic } : {}), ...(record.surahName ? { surahName: record.surahName } : {}) };
      return { ...base, ...(record.english ? { text: record.english } : {}), footnotes: record.footnotes };
    }
    const [ayahRaw, translationRaw] = await Promise.all([
      this.callMcp('lookup_quran_ayah', { surah, ayah }, signal),
      this.callMcp('lookup_quran_translation', { translation: this.translationAlias(translation.id), surah, ayah }, signal),
    ]);
    const record = parseQuranUnlockedMcpAyah(ayahRaw, surah);
    if (!record || (!record.arabic && !record.english)) throw new AppError(`Quran ${surah}:${ayah} was not found in Quran Unlocked.`, 'parse');
    const parsed = parseQuranUnlockedMcpTranslation(translationRaw, surah, ayah);
    if (!parsed?.text) throw new AppError(`The selected translation was not found for Quran ${surah}:${ayah}.`, 'parse');
    const base = { ...(record.arabic ? { arabic: record.arabic } : {}), ...(record.surahName ? { surahName: record.surahName } : {}) };
    return { ...base, text: parsed.text, footnotes: parsed.footnotes };
  }
  private loadAyah(surah: number, ayah: number, translation: TranslationDefinition, ctx: FetchContext): Promise<AyahRecord> {
    return this.ayahLoads.runWithSignal(`${surah}:${ayah}:${translation.id}`, ctx.signal, flightSignal =>
      this.requestAyah(surah, ayah, translation, flightSignal));
  }
  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> { return providerHealth(this.metadata.id, async () => {
      const record = parseQuranUnlockedMcpAyah(await this.callMcp('lookup_quran_ayah', { surah: 1, ayah: 1 }, ctx.signal), 1);
      if (!record?.arabic && !record?.english) throw new AppError('Quran Unlocked health probe returned no text.', 'parse');
      return 200; }); } }
