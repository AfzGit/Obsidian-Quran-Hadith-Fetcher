import type { OfflineDatabaseDefinition } from './offline';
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

export interface FetchContext {
  signal: AbortSignal;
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
  /** Publishing-only; the runtime discovers offline data from the data manifest. */
  listOfflineDatabases(ctx: FetchContext): Promise<OfflineDatabaseDefinition[]>;
  fetchQuran(reference: QuranReference, translation: TranslationDefinition, ctx: FetchContext): Promise<QuranResult>;
  healthCheck(ctx: FetchContext): Promise<ProviderHealth>;
}


export interface HadithProvider {
  readonly metadata: ProviderMetadata;
  readonly capabilities: ProviderCapabilities;
  listCollections(ctx: FetchContext): Promise<CollectionDefinition[]>;
  listTranslations(ctx: FetchContext): Promise<TranslationDefinition[]>;
  /** Publishing-only; the runtime discovers offline data from the data manifest. */
  listOfflineDatabases(ctx: FetchContext): Promise<OfflineDatabaseDefinition[]>;
  fetchHadith(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult>;
  fetchHadithRange(reference: HadithReference, translation: TranslationDefinition, ctx: FetchContext): Promise<HadithResult[]>;
  healthCheck(ctx: FetchContext): Promise<ProviderHealth>;
}

export interface TafsirProvider {
  readonly metadata: ProviderMetadata;
  readonly capabilities: ProviderCapabilities;
  listTafsirs(ctx: FetchContext): Promise<TafsirDefinition[]>;
  /** Publishing-only; the runtime discovers offline data from the data manifest. */
  listOfflineDatabases(ctx: FetchContext): Promise<OfflineDatabaseDefinition[]>;
  fetchTafsir(reference: QuranReference, tafsir: TafsirDefinition, ctx: FetchContext): Promise<TafsirResult>;
  healthCheck(ctx: FetchContext): Promise<ProviderHealth>;
}
