import type { FetchContext, ProviderHealth, QuranProvider } from '../../domain/provider';
import type { Ayah, ProviderCapabilities, ProviderMetadata, QuranReference, QuranResult, TranslationDefinition } from '../../domain/models';
import type { OfflineDatabaseStore } from '../../domain/offline';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { normalizeLanguageCode, sanitizeLanguageCode } from '../../core/languages';
import { parseQuranApiEdition } from './parser';
import { normalizeQuranTranslationMetadata } from '../../core/catalog';
import { mapWithConcurrency, shouldFetchWholeQuranSurah } from '../../core/fetch';
import { asRecord, ayahRangeCached, makeAyah, providerHealth, quranResult, rangeNumbers, reportQuranAyahs, translationValue } from '../shared';
const BASE = 'https://cdn.jsdelivr.net/gh/fawazahmed0/quran-api@1';
const EDITIONS_URL = `${BASE}/editions.min.json`;
const ARABIC_EDITION = 'ara-quranacademy';
const CATALOG_TTL_MS = 10 * 60 * 1000;
interface EditionMeta { name?: string; author?: string; language?: string; link?: string; linkmin?: string; }
interface CachedAyah { surahName: string; ayah: Ayah; }
function mergeCached(base: CachedAyah | undefined, extra: CachedAyah): CachedAyah { if (!base) return structuredClone(extra);
  return { surahName: extra.surahName || base.surahName,
    ayah: { ...base.ayah, ...extra.ayah, reference: base.ayah.reference, arabic: extra.ayah.arabic ?? base.ayah.arabic, translation: extra.ayah.translation ?? base.ayah.translation }, }; }
export class QuranApiProvider implements QuranProvider {
  readonly metadata: ProviderMetadata = { id: 'quran-api', name: 'Quran API', kind: 'quran', baseUrl: BASE, projectUrl: 'https://github.com/fawazahmed0/quran-api' };
  readonly capabilities: ProviderCapabilities = { arabicText: true, englishTranslation: true, multipleTranslations: true, collectionListing: false, rangeRetrieval: true, grading: false, metadata: true, directSourceUrls: true, search: false };
  private readonly cache: CacheStore;
  private readonly verseLoads = new SingleFlight<CachedAyah>();
  private readonly chapterLoads = new SingleFlight<ReturnType<typeof parseQuranApiEdition>>();
  private translationsCache: TranslationDefinition[] | null = null;
  private translationsCachedAt = 0;
  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, private readonly offline?: OfflineDatabaseStore, cacheStore?: CacheStore) {
    this.cache = cacheStore ?? new MemoryCacheStore(); }
  async listTranslations(ctx: FetchContext): Promise<TranslationDefinition[]> {
    if (this.translationsCache && Date.now() - this.translationsCachedAt < CATALOG_TTL_MS) return this.translationsCache.map(x => ({ ...x }));
    let raw;
    try { raw = await this.http.getJson<unknown>(EDITIONS_URL, ctx.signal); }
    catch (error) { if (error instanceof AppError && error.kind === 'cancelled') throw error;
      if (ctx.signal.aborted) throw error;
      const installed = await this.offline?.listInstalled() ?? [];
      const installedTranslations = installed
        .filter(item => item.providerId === this.metadata.id && item.id.startsWith('quran-api:') && item.id !== 'quran-api:arabic')
        .map(item => { const edition = item.id.slice('quran-api:'.length), separator = item.label.lastIndexOf(' — ');
          const language = sanitizeLanguageCode(separator > 0 ? item.label.slice(separator + 3) : '') ?? 'en';
          const author = separator > 0 ? item.label.slice(0, separator) : item.label;
          return normalizeQuranTranslationMetadata({ id: edition, language, name: author, author, providerId: this.metadata.id }); });
      if (installedTranslations.length) return installedTranslations;
      throw error; }
    const translations: TranslationDefinition[] = [];
    for (const value of Object.values(asRecord(raw.json) ?? {})) { const edition = asRecord(value) as EditionMeta | undefined;
      if (!edition) continue;
      const id = typeof edition.name === 'string' ? edition.name.trim() : '', language = typeof edition.language === 'string' ? edition.language.trim() : '';
      if (!id || !language || /^arabic$/iu.test(language)) continue;
      translations.push(normalizeQuranTranslationMetadata({ id, language: normalizeLanguageCode(language), name: id,
        author: typeof edition.author === 'string' && edition.author.trim() ? edition.author.trim() : id, providerId: this.metadata.id, })); }
    const unique = [...new Map(translations.map(t => [`${t.language}\u0000${t.id}`, t])).values()];
    unique.sort((a, b) => {
      const ah = /^en$/iu.test(a.language) && /muhammadtaqiudd/iu.test(a.id), bh = /^en$/iu.test(b.language) && /muhammadtaqiudd/iu.test(b.id);
      if (ah !== bh) return ah ? -1 : 1;
      const ae = a.language === 'en', be = b.language === 'en';
      return ae !== be ? (ae ? -1 : 1) : a.author!.localeCompare(b.author!); });
    this.translationsCache = unique; this.translationsCachedAt = Date.now();
    return unique.map(x => ({ ...x })); }
  async isRangeCached(reference: QuranReference, translationId: string): Promise<boolean> { if (!this.cacheEnabled()) return false;
    return ayahRangeCached<CachedAyah>(this.cache, reference, number => this.cacheKey(reference.surah, number, translationId), value => Boolean(value?.ayah.arabic && value.ayah.translation?.text)); }
  async fetchQuran(reference: QuranReference, translation: TranslationDefinition, ctx: FetchContext): Promise<QuranResult> {
    if (translation.providerId !== this.metadata.id) throw new AppError('Translation belongs to a different provider.', 'validation');
    const numbers = rangeNumbers(reference.startAyah, reference.endAyah), cached = new Map<number, CachedAyah>();
    const sources = new Map<number, { source: 'online' | 'offline' | 'cache'; databaseId?: string }>();
    const [offlineArabic, offlineTranslation] = await Promise.all([ this.offline?.getJson<unknown>('quran-api:arabic', 'arabic'),
      this.offline?.getJson<unknown>(`quran-api:${translation.id}`, 'translation'), ]);
    const arabicOffline = offlineArabic !== null && offlineArabic !== undefined ? parseQuranApiEdition(offlineArabic, reference) : null;
    const translationOffline = offlineTranslation !== null && offlineTranslation !== undefined ? parseQuranApiEdition(offlineTranslation, reference) : null;
    for (const number of numbers) { const arabic = arabicOffline?.verses.get(number), text = translationOffline?.verses.get(number);
      if (arabic || text) { cached.set(number, this.makeCachedAyah(reference, number, translation, arabic, text, arabicOffline?.surahName));
        sources.set(number, { source: 'offline', databaseId: text ? `quran-api:${translation.id}` : 'quran-api:arabic' }); } }
    const missing = numbers.filter(number => { const ayah = cached.get(number)?.ayah; return !ayah?.arabic || !ayah.translation; });
    if (missing.length && this.cacheEnabled()) {
      const entries = await Promise.all(missing.map(async number => ({ number, entry: await this.cache.get<CachedAyah>(this.cacheKey(reference.surah, number, translation.id)) })));
      for (const { number, entry } of entries) if (entry?.value) {
        const hadTranslation = Boolean(cached.get(number)?.ayah.translation?.text);
        cached.set(number, mergeCached(cached.get(number), entry.value));
        if (!sources.has(number) || !hadTranslation) sources.set(number, { source: 'cache' }); } }
    const stillMissing = numbers.filter(number => { const ayah = cached.get(number)?.ayah; return !ayah?.arabic || !ayah.translation; });
    const writes: Promise<void>[] = [];
    const write = (number: number, value: CachedAyah): void => {
      if (this.cacheEnabled()) writes.push(setCacheBestEffort(this.cache, { version: 1, key: this.cacheKey(reference.surah, number, translation.id), storedAt: Date.now(), value })); };
    if (stillMissing.length && shouldFetchWholeQuranSurah(reference, stillMissing.length, 2, 2, 4)) {
      const needsArabic = stillMissing.some(number => !cached.get(number)?.ayah.arabic);
      const needsTranslation = stillMissing.some(number => !cached.get(number)?.ayah.translation?.text);
      const [arabicRaw, translationRaw] = await Promise.all([
        needsArabic ? this.loadChapter(ARABIC_EDITION, reference, ctx) : Promise.resolve(null),
        needsTranslation ? this.loadChapter(translation.id, reference, ctx) : Promise.resolve(null), ]);
      const missingSet = new Set<number>(stillMissing);
      const allNumbers = new Set<number>([...(arabicRaw?.verses.keys() ?? []), ...(translationRaw?.verses.keys() ?? []), ...stillMissing]);
      for (const number of allNumbers) { const arabic = arabicRaw?.verses.get(number), text = translationRaw?.verses.get(number);
        if (!arabic && !text) continue;
        const merged = mergeCached(cached.get(number), this.makeCachedAyah(reference, number, translation, arabic, text, arabicRaw?.surahName));
        if (missingSet.has(number)) { cached.set(number, merged); if (arabic || text) sources.set(number, { source: 'online' }); }
        write(number, merged); }
    } else if (stillMissing.length) {
      const hadTranslation = new Map(stillMissing.map(number => [number, Boolean(cached.get(number)?.ayah.translation?.text)]));
      const fetched = await mapWithConcurrency(stillMissing, 4, number => { const existing = cached.get(number)?.ayah;
        return this.fetchVerse(reference.surah, number, translation, ctx, !existing?.arabic, !existing?.translation); });
      for (const value of fetched) { const number = value.ayah.reference.startAyah, merged = mergeCached(cached.get(number), value);
        cached.set(number, merged);
        if (!hadTranslation.get(number) || !sources.has(number)) sources.set(number, { source: 'online' });
        write(number, merged); } }
    await Promise.all(writes);
    const ayahs = numbers.map(number => cached.get(number)?.ayah).filter((ayah): ayah is Ayah => Boolean(ayah));
    if (ayahs.length !== numbers.length || !ayahs.some(a => a.arabic || a.translation)) throw new AppError('No Quran text was found for the selected reference.', 'parse');
    reportQuranAyahs(ctx, reference.surah, ayahs, ayah => { const direct = sources.get(ayah.reference.startAyah);
      return { source: direct?.source ?? 'online', ...(direct?.databaseId ? { databaseId: direct.databaseId } : {}) }; });
    const first = cached.get(reference.startAyah);
    return quranResult(this.metadata, reference, first?.surahName ?? arabicOffline?.surahName ?? `Surah ${reference.surah}`, ayahs, this.makeSourceUrl(reference, translation.id), translation); }
  private cacheKey(surah: number, ayah: number, translation: string): string {
    return makeCacheKey({ provider: this.metadata.id, surah, ayah, translation }); }
  private makeSourceUrl(reference: QuranReference, translationId: string): string { return reference.startAyah === reference.endAyah
      ? `${BASE}/editions/${encodeURIComponent(translationId)}/${reference.surah}/${reference.startAyah}.json`
      : `${BASE}/editions/${encodeURIComponent(translationId)}/${reference.surah}.json`; }
  private makeCachedAyah(reference: QuranReference, number: number, translation: TranslationDefinition, arabic?: string, text?: string, surahName?: string): CachedAyah {
    return { surahName: surahName ?? `Surah ${reference.surah}`,
      ayah: makeAyah(reference.surah, number, { arabic, translation: text ? translationValue(this.metadata.id, translation, text) : undefined }), }; }
  private fetchVerse(surah: number, ayah: number, translation: TranslationDefinition, ctx: FetchContext, needArabic: boolean, needTranslation: boolean): Promise<CachedAyah> {
    const key = `${surah}:${ayah}:${translation.id}:ar=${needArabic}:en=${needTranslation}`;
    return this.verseLoads.run(key, async () => {
      const reference: QuranReference = { kind: 'quran', surah, startAyah: ayah, endAyah: ayah };
      const [arabicRaw, translationRaw] = await Promise.all([
        needArabic ? this.http.getJson<unknown>(`${BASE}/editions/${encodeURIComponent(ARABIC_EDITION)}/${surah}/${ayah}.min.json`, ctx.signal) : Promise.resolve(null),
        needTranslation ? this.http.getJson<unknown>(`${BASE}/editions/${encodeURIComponent(translation.id)}/${surah}/${ayah}.min.json`, ctx.signal) : Promise.resolve(null), ]);
      const arabic = arabicRaw ? parseQuranApiEdition(arabicRaw.json, reference) : { surahName: `Surah ${surah}`, verses: new Map<number, string>() };
      const translated = translationRaw ? parseQuranApiEdition(translationRaw.json, reference) : { surahName: arabic.surahName, verses: new Map<number, string>() };
      const value = this.makeCachedAyah(reference, ayah, translation, arabic.verses.get(ayah), translated.verses.get(ayah), arabic.surahName);
      if (!value.ayah.arabic && !value.ayah.translation) throw new AppError('No Quran text was found for the selected reference.', 'parse');
      return value; }); }
  private loadChapter(edition: string, reference: QuranReference, ctx: FetchContext): Promise<ReturnType<typeof parseQuranApiEdition>> {
    return this.chapterLoads.run(`${edition}:${reference.surah}`, async () =>
      parseQuranApiEdition((await this.http.getJson<unknown>(`${BASE}/editions/${encodeURIComponent(edition)}/${reference.surah}.min.json`, ctx.signal)).json, reference)); }
  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    return providerHealth(this.metadata.id, async () => (await this.http.getJson<unknown>(`${BASE}/editions/${encodeURIComponent(ARABIC_EDITION)}/1/1.min.json`, ctx.signal)).status); } }
