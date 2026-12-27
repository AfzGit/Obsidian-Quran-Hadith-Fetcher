import type { FetchContext, ProviderHealth, QuranProvider } from '../../domain/provider';
import type { OfflineDatabaseStore } from '../../domain/offline';
import type { Ayah, ProviderCapabilities, ProviderMetadata, QuranReference, QuranResult, TranslationDefinition } from '../../domain/models';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { normalizeQuranTranslationMetadata } from '../../core/catalog';
import { sanitizeLanguageCode } from '../../core/languages';
import { SURAH_NAMES } from '../../core/quran';
import { makeAyah, providerHealth, quranResult, rangeNumbers, reportQuranAyahs, translationValue } from '../shared';
import {
  DEFAULT_TANZIL_QURAN_TEXT, TANZIL_QURAN_TEXT_IDS, TANZIL_TRANSLATIONS,
  isTanzilQuranTextId, tanzilQuranTextDefinition, type TanzilQuranTextId,
} from './catalog';
import { parseTanzilDataset, parseTanzilRaw, type TanzilTextData } from './parser';

const TANZIL_BASE = 'https://tanzil.net';
const DOWNLOAD_URL = `${TANZIL_BASE}/pub/download/index.php`;
const TEXT_TIMEOUT_MS = 60_000;

function rawQuranUrl(variant: TanzilQuranTextId): string {
  const type = tanzilQuranTextDefinition(variant).tanzilType;
  return `${DOWNLOAD_URL}?quranType=${encodeURIComponent(type)}&outType=txt-2&marks=true&sajdah=true&tatweel=true&stanween=true&agree=true`;
}

function rawTranslationUrl(translationId: string): string {
  return `${TANZIL_BASE}/trans/${encodeURIComponent(translationId)}`;
}

function translateDefinition(entry: { id: string; language: string; name: string; author?: string }): TranslationDefinition {
  return normalizeQuranTranslationMetadata({
    id: entry.id, language: entry.language, name: entry.name, ...(entry.author ? { author: entry.author } : {}), providerId: 'tanzil',
  });
}

interface LoadedText {
  data: TanzilTextData;
  source: 'offline' | 'online' | 'cache';
  databaseId?: string;
}

export type TanzilArabicTextResolver = () => string | undefined;

export class TanzilProvider implements QuranProvider {
  readonly metadata: ProviderMetadata = { id: 'tanzil', name: 'Tanzil', kind: 'quran', baseUrl: TANZIL_BASE, projectUrl: 'https://tanzil.net/trans/' };
  readonly capabilities: ProviderCapabilities = { arabicText: true, englishTranslation: true, multipleTranslations: true, collectionListing: false, rangeRetrieval: true, grading: false, metadata: true, directSourceUrls: true, search: false };
  private readonly cache: CacheStore;
  private readonly loads = new SingleFlight<LoadedText>();

  constructor(
    private readonly http: HttpClient,
    private readonly cacheEnabled: () => boolean = () => true,
    private readonly offline?: OfflineDatabaseStore,
    cacheStore?: CacheStore,
    private readonly getQuranText?: TanzilArabicTextResolver,
  ) {
    this.cache = cacheStore ?? new MemoryCacheStore();
  }

  private selectedQuranText(): TanzilQuranTextId {
    const value = this.getQuranText?.();
    return isTanzilQuranTextId(value) ? value : DEFAULT_TANZIL_QURAN_TEXT;
  }

  private async installedIds(): Promise<Set<string>> {
    if (!this.offline) return new Set();
    try {
      const installed = await this.offline.listInstalled();
      return new Set(installed.filter(item => item.providerId === this.metadata.id).map(item => item.id));
    } catch { return new Set(); }
  }

  private resolveArabicVariant(installed: ReadonlySet<string>): { variant: TanzilQuranTextId; databaseId?: string } {
    const selected = this.selectedQuranText();
    const selectedId = `tanzil:${selected}`;
    return installed.has(selectedId) ? { variant: selected, databaseId: selectedId } : { variant: selected };
  }

  private cacheKey(kind: 'quran-text' | 'translation-text', id: string): string {
    return makeCacheKey({ provider: this.metadata.id, kind, id });
  }

  private covers(data: TanzilTextData, surah: number, numbers: readonly number[]): boolean {
    const ayahs = data.surahs.get(surah);
    return Boolean(ayahs) && numbers.every(number => ayahs!.has(number));
  }

  private async cachedText(kind: 'quran-text' | 'translation-text', id: string): Promise<TanzilTextData | null> {
    if (!this.cacheEnabled()) return null;
    try {
      const entry = await this.cache.get<TanzilTextData>(this.cacheKey(kind, id));
      return entry?.value?.surahs?.size ? entry.value : null;
    } catch { return null; }
  }

  private async readOffline(databaseId: string | undefined, expectedId: string): Promise<TanzilTextData | null> {
    if (!databaseId || !this.offline) return null;
    try {
      const raw = await this.offline.getJson<unknown>(databaseId, 'text');
      return parseTanzilDataset(raw, expectedId);
    } catch (error) {
      console.warn('[Quran Hadith Fetcher] Tanzil offline database could not be read; falling back to cache/network.', error);
      return null;
    }
  }

  private async loadQuranText(variant: TanzilQuranTextId, databaseId: string | undefined, ctx: FetchContext, surah: number, numbers: readonly number[]): Promise<LoadedText> {
    const offline = await this.readOffline(databaseId, variant);
    if (offline && this.covers(offline, surah, numbers)) return { data: offline, source: 'offline', ...(databaseId ? { databaseId } : {}) };
    const cached = await this.cachedText('quran-text', variant);
    if (cached && this.covers(cached, surah, numbers)) return { data: cached, source: 'cache' };
    const key = `${this.cacheKey('quran-text', variant)}#online`;
    const loaded = await this.loads.runWithSignal(key, ctx.signal, async flightSignal => {
      const response = await this.http.getText(rawQuranUrl(variant), flightSignal, { timeoutMs: TEXT_TIMEOUT_MS });
      const parsed = parseTanzilRaw(response.text);
      if (!parsed) throw new AppError(`Tanzil returned an unexpected Quran text file for ${variant}.`, 'parse', response.status);
      if (!this.covers(parsed, surah, numbers)) {
        throw new AppError(`Tanzil returned an incomplete Quran text file for ${variant}.`, 'parse', response.status);
      }
      if (this.cacheEnabled()) await setCacheBestEffort(this.cache, { version: 1, key: this.cacheKey('quran-text', variant), storedAt: Date.now(), value: parsed });
      return { data: parsed, source: 'online' as const };
    });
    if (!this.covers(loaded.data, surah, numbers)) {
      throw new AppError(`Tanzil returned an incomplete Quran text file for ${variant}.`, 'parse');
    }
    return loaded;
  }

  private async loadTranslationText(translationId: string, databaseId: string | undefined, ctx: FetchContext, surah: number, numbers: readonly number[]): Promise<LoadedText> {
    const offline = await this.readOffline(databaseId, translationId);
    if (offline && this.covers(offline, surah, numbers)) return { data: offline, source: 'offline', ...(databaseId ? { databaseId } : {}) };
    const cached = await this.cachedText('translation-text', translationId);
    if (cached && this.covers(cached, surah, numbers)) return { data: cached, source: 'cache' };
    const key = `${this.cacheKey('translation-text', translationId)}#online`;
    const loaded = await this.loads.runWithSignal(key, ctx.signal, async flightSignal => {
      const response = await this.http.getText(rawTranslationUrl(translationId), flightSignal, { timeoutMs: TEXT_TIMEOUT_MS });
      const parsed = parseTanzilRaw(response.text);
      if (!parsed) throw new AppError(`Tanzil returned an unexpected translation file for “${translationId}”.`, 'parse', response.status);
      if (!this.covers(parsed, surah, numbers)) {
        throw new AppError(`Tanzil returned an incomplete translation file for “${translationId}”.`, 'parse', response.status);
      }
      if (this.cacheEnabled()) await setCacheBestEffort(this.cache, { version: 1, key: this.cacheKey('translation-text', translationId), storedAt: Date.now(), value: parsed });
      return { data: parsed, source: 'online' as const };
    });
    if (!this.covers(loaded.data, surah, numbers)) {
      throw new AppError(`Tanzil returned an incomplete translation file for “${translationId}”.`, 'parse');
    }
    return loaded;
  }

  async listTranslations(_ctx: FetchContext): Promise<TranslationDefinition[]> {
    const translations = new Map<string, TranslationDefinition>();
    for (const entry of TANZIL_TRANSLATIONS) {
      const definition = translateDefinition(entry);
      translations.set(definition.id, definition);
    }
    const installed = await this.installedIds();
    for (const id of installed) {
      if (!id.startsWith('tanzil:') || TANZIL_QURAN_TEXT_IDS.some(variant => id === `tanzil:${variant}`)) continue;
      const translationId = id.slice('tanzil:'.length);
      if (!translationId || translations.has(translationId)) continue;
      const language = sanitizeLanguageCode(translationId.split('.')[0] ?? '') ?? 'en';
      const definition = translateDefinition({ id: translationId, language, name: translationId, author: translationId });
      translations.set(translationId, definition);
    }
    return [...translations.values()].sort((a, b) => {
      const byLanguage = a.language.localeCompare(b.language);
      if (byLanguage) return byLanguage;
      if (a.language === 'en' && (a.id === 'en.hilali' || b.id === 'en.hilali')) {
        if (a.id === b.id) return 0;
        return a.id === 'en.hilali' ? -1 : 1;
      }
      return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
    });
  }

  async isRangeCached(reference: QuranReference, translationId: string): Promise<boolean> {
    const numbers = rangeNumbers(reference.startAyah, reference.endAyah);
    const installed = await this.installedIds();
    const { variant, databaseId } = this.resolveArabicVariant(installed);
    let hasArabic = Boolean(databaseId && this.covers(await this.readOffline(databaseId, variant) ?? { surahs: new Map() }, reference.surah, numbers));
    if (!hasArabic) {
      const cached = await this.cachedText('quran-text', variant);
      hasArabic = Boolean(cached && this.covers(cached, reference.surah, numbers));
    }
    if (!hasArabic) return false;
    const translationDatabaseId = installed.has(`tanzil:${translationId}`) ? `tanzil:${translationId}` : undefined;
    let hasTranslation = Boolean(translationDatabaseId && this.covers(
      await this.readOffline(translationDatabaseId, translationId) ?? { surahs: new Map() }, reference.surah, numbers));
    if (!hasTranslation) {
      const cached = await this.cachedText('translation-text', translationId);
      hasTranslation = Boolean(cached && this.covers(cached, reference.surah, numbers));
    }
    return hasTranslation;
  }

  async fetchQuran(reference: QuranReference, translation: TranslationDefinition, ctx: FetchContext): Promise<QuranResult> {
    if (translation.providerId !== this.metadata.id) throw new AppError('Translation belongs to a different provider.', 'validation');
    if (!translation.id.trim()) throw new AppError('No Quran translation is available for this provider.', 'validation');
    const numbers = rangeNumbers(reference.startAyah, reference.endAyah);
    const installed = await this.installedIds();
    const { variant, databaseId: arabicDatabaseId } = this.resolveArabicVariant(installed);
    const translationDatabaseId = installed.has(`tanzil:${translation.id}`) ? `tanzil:${translation.id}` : undefined;
    const [arabic, translated] = await Promise.all([
      this.loadQuranText(variant, arabicDatabaseId, ctx, reference.surah, numbers),
      this.loadTranslationText(translation.id, translationDatabaseId, ctx, reference.surah, numbers),
    ]);
    const surahArabic = arabic.data.surahs.get(reference.surah);
    const surahTranslation = translated.data.surahs.get(reference.surah);
    const ayahs: Ayah[] = [];
    const sources: Array<{ source: 'offline' | 'online' | 'cache'; databaseId?: string }> = [];
    for (const number of numbers) {
      const arabicText = surahArabic?.get(number)?.trim() || undefined;
      const translationText = surahTranslation?.get(number)?.trim() || undefined;
      if (!arabicText && !translationText) continue;
      ayahs.push(makeAyah(reference.surah, number, {
        arabic: arabicText,
        translation: translationText ? translationValue(this.metadata.id, translation, translationText) : undefined,
      }));
      const bothOffline = arabic.source === 'offline' && (translated.source === 'offline' || !translationText);
      const source = bothOffline ? 'offline' : arabic.source === 'online' || (translationText && translated.source === 'online') ? 'online' : 'cache';
      const offlineId = translated.source === 'offline' ? translated.databaseId : arabic.databaseId;
      sources.push({ source, ...(source === 'offline' && offlineId ? { databaseId: offlineId } : {}) });
    }
    if (ayahs.length !== numbers.length || !ayahs.length) {
      throw new AppError('No Quran text was found for the selected reference.', 'parse');
    }
    reportQuranAyahs(ctx, reference.surah, ayahs, ayah => {
      const index = ayah.reference.startAyah - reference.startAyah;
      return sources[index] ?? { source: 'online' };
    });
    const sourceUrl = `${TANZIL_BASE}/#trans/${encodeURIComponent(translation.id)}/${reference.surah}:${reference.startAyah}`;
    return quranResult(this.metadata, reference, SURAH_NAMES[reference.surah - 1] ?? `Surah ${reference.surah}`, ayahs, sourceUrl, translation);
  }

  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    return providerHealth(this.metadata.id, async () => (await this.http.getText(`${TANZIL_BASE}/trans/`, ctx.signal)).status);
  }
}
