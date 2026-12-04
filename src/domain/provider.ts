import type {
  CollectionDefinition,
  HadithReference,
  HadithResult,
  ProviderCapabilities,
  ProviderMetadata,
  QuranReference,
  QuranResult,
  TafsirDefinition,
  TafsirResult,
  TranslationDefinition,
} from './models';

export type FetchSourceKind = 'online' | 'offline' | 'cache';

export interface FetchSourceEvent {
  kind: 'quran' | 'tafsir';
  surah: number;
  ayah: number;
  source: FetchSourceKind;
  databaseId?: string;
}

export interface FetchContext {
  signal: AbortSignal;
  /** Optional debug observer; providers report how each ayah was resolved. */
  reportSource?: (event: FetchSourceEvent) => void;
}

export interface ProviderHealth {
  providerId: string;
  /** Display name attached by the health-check runner, not by providers. */
  providerName?: string;
  ok: boolean;
  status?: number;
  latencyMs?: number;
  errorKind?: 'network' | 'http' | 'timeout' | 'parse' | 'unknown';
  message?: string;
}

export interface QuranProvider {
  readonly metadata: ProviderMetadata;
  readonly capabilities: ProviderCapabilities;
  listTranslations(ctx: FetchContext): Promise<TranslationDefinition[]>;
  fetchQuran(reference: QuranReference, translation: TranslationDefinition, ctx: FetchContext): Promise<QuranResult>;
  /**
   * True when the entire requested range can be served from a runtime or
   * persistent cache with no network request. Used to exempt cached reads from
   * the user's online fetch limit. Optional for lightweight test providers.
   */
  isRangeCached?(reference: QuranReference, translationId: string): Promise<boolean>;
  healthCheck(ctx: FetchContext): Promise<ProviderHealth>;
}


export interface HadithProvider {
  readonly metadata: ProviderMetadata;
  readonly capabilities: ProviderCapabilities;
  listCollections(ctx: FetchContext): Promise<CollectionDefinition[]>;
  listTranslations(ctx: FetchContext): Promise<TranslationDefinition[]>;
  fetchHadith(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult>;
  fetchHadithRange(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult[]>;
  /**
   * Full URL of the primary resource requested for one Hadith, when the provider
   * can identify it without performing the request. Used by preview placeholders
   * and error callouts. Optional for lightweight/test providers.
   */
  hadithResourceUrl?(reference: HadithReference, translationId?: string): string | undefined;
  /**
   * True when every requested reference can be served from a runtime, persistent,
   * or installed book cache with no network request. Used to exempt cached reads
   * from the user's online fetch limit. Optional for lightweight test providers.
   */
  isRangeCached?(references: readonly HadithReference[], translationId: string): Promise<boolean>;
  healthCheck(ctx: FetchContext): Promise<ProviderHealth>;
}

export interface TafsirProvider {
  readonly metadata: ProviderMetadata;
  readonly capabilities: ProviderCapabilities;
  listTafsirs(ctx: FetchContext): Promise<TafsirDefinition[]>;
  fetchTafsir(reference: QuranReference, tafsir: TafsirDefinition, ctx: FetchContext): Promise<TafsirResult>;
  /**
   * True when the requested range can be served from a runtime or installed
   * cache with no network request. Optional for lightweight test providers.
   */
  isRangeCached?(reference: QuranReference, tafsirId: string): Promise<boolean>;
  healthCheck(ctx: FetchContext): Promise<ProviderHealth>;
}
