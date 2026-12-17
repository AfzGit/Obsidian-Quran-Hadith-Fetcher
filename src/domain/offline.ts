import type { ProviderKind } from './models';
import type { HttpClient } from '../core/http';

export interface OfflineDatabasePart {
  id: string; label: string; url: string; fileName: string;
  /** Decompress a single gzip payload before storing it as JSON. */
  encoding?: 'gzip';
  /** Bundle whose `parts` object holds the real database parts keyed by part ID. */
  bundle?: boolean;
  /** Optional checksum; verified before installation. */
  sha256?: string;
}

export type OfflineDatabaseCategory = 'quran' | 'quran-translation' | 'hadith' | 'tafsir';
/** Version and integrity metadata from the rolling `data` release manifest. */
export interface OfflineDatasetMetadata { key: string; version: number; sha256: string; size: number; updatedAt: string; removed: boolean; release?: string; }

export interface OfflineDatabaseDefinition {
  id: string; providerId: string; kind: ProviderKind; category?: OfflineDatabaseCategory; categories?: readonly OfflineDatabaseCategory[];
  label: string; description: string; languages?: readonly string[]; parts: readonly OfflineDatabasePart[];
  /** Present when this definition comes from the rolling data manifest. */
  dataset?: OfflineDatasetMetadata;
}

export interface InstalledOfflineDatabase {
  id: string; providerId: string; kind: ProviderKind; category?: OfflineDatabaseCategory; categories?: readonly OfflineDatabaseCategory[];
  label: string; description: string; installedAt: number; sizeBytes: number; parts: readonly string[];
  version?: number; sha256?: string; updatedAt?: string; /** True when the dataset is no longer present upstream (tombstone). */ removed?: boolean;
}

export interface OfflineInstallProgress {
  databaseId: string; completed: number; total: number; partLabel: string;
  /** URL currently being downloaded, used to show the source domain. */
  url?: string;
}

/** Display state for the catalog saved on disk and shown by the manager. */
export interface OfflineCatalogInfo { fetchedAt?: number; stale: boolean; hasCache: boolean; refreshReason?: 'age' | 'plugin-update'; }

/** Raised when an offline-only provider is asked for a collection that has not been downloaded yet. */
export class OfflineDatabaseRequiredError extends Error {
  constructor(
    public readonly providerId: string, public readonly databaseId: string, public readonly label: string,
    public readonly snapshotDate?: string, public readonly snapshotTag?: string,
  ) { super(`The offline database “${label}” is not installed yet.`); this.name = 'OfflineDatabaseRequiredError'; }
}

export interface OfflineDatabaseStore {
  listInstalled(): Promise<InstalledOfflineDatabase[]>;
  /** Cheap installed-ID lookup; optional so lightweight test stores stay simple. */
  installedIds?(): Promise<ReadonlySet<string>>;
  has?(databaseId: string): Promise<boolean>;
  getJson<T>(databaseId: string, partId: string): Promise<T | null>;
  /** Cheap identity for installed copy; `undefined` means replacement is undetectable. */
  revision?(databaseId: string): Promise<string | null>;
  /** Drop one parsed part retained in memory; optional for lightweight stores. */
  releaseCachedPart?(databaseId: string, partId: string): void;
  install(definition: OfflineDatabaseDefinition, http: HttpClient, signal: AbortSignal, onProgress?: (progress: OfflineInstallProgress) => void): Promise<InstalledOfflineDatabase>;
  remove(databaseId: string): Promise<void>;
}
