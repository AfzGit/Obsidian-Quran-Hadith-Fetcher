import type { ProviderKind } from './models';
import type { HttpClient } from '../core/http';

export type OfflinePartFormat = 'json' | 'zip' | 'binary';

export interface OfflineDatabasePart {
  id: string;
  label: string;
  url: string;
  fileName: string;
  /** Defaults to JSON text; ZIP archives and binary SQLite files are also supported. */
  format?: OfflinePartFormat;
  /** Decompress a single gzip payload before storing it as JSON. */
  encoding?: 'gzip';
  /** Extract only this archive entry and store it under the part ID. */
  archiveEntry?: string;
  /** Expected SHA-256 of each compressed archive entry, keyed by entry name. */
  entryHashes?: Readonly<Record<string, string>>;
  /**
   * The downloaded JSON is a bundle whose `parts` object contains the real
   * database parts keyed by their expected part IDs. Used by GitHub backup
   * assets so one release file can carry multi-file databases.
   */
  bundle?: boolean;
  /** Optional checksum from the backup index; verified before installation. */
  sha256?: string;
}

export type OfflineDatabaseCategory = 'quran' | 'quran-translation' | 'hadith' | 'tafsir';

/** Version and integrity metadata from the rolling `data` release manifest. */
export interface OfflineDatasetMetadata {
  key: string;
  version: number;
  sha256: string;
  size: number;
  updatedAt: string;
  removed: boolean;
}

export interface OfflineDatabaseDefinition {
  id: string;
  providerId: string;
  kind: ProviderKind;
  category?: OfflineDatabaseCategory;
  categories?: readonly OfflineDatabaseCategory[];
  label: string;
  description: string;
  languages?: readonly string[];
  parts: readonly OfflineDatabasePart[];
  /** Present when this definition comes from the rolling data manifest. */
  dataset?: OfflineDatasetMetadata;
  /**
   * Present when this definition points at a bundled GitHub backup release.
   * Installation falls back to the provider definition if the backup fails.
   */
  backup?: { tag: string; file: string };
}

export interface InstalledOfflineDatabase {
  id: string;
  providerId: string;
  kind: ProviderKind;
  category?: OfflineDatabaseCategory;
  categories?: readonly OfflineDatabaseCategory[];
  label: string;
  description: string;
  installedAt: number;
  sizeBytes: number;
  parts: readonly string[];
  /** Dataset manifest version, when this copy was installed from the data release. */
  version?: number;
  /** Dataset manifest SHA-256, when this copy was installed from the data release. */
  sha256?: string;
  /** Dataset manifest update time, when this copy was installed from the data release. */
  updatedAt?: string;
  /** True when the dataset is no longer present upstream (tombstone). */
  removed?: boolean;
}

export interface OfflineInstallProgress {
  databaseId: string;
  completed: number;
  total: number;
  partLabel: string;
  /** URL currently being downloaded, used to show the source domain. */
  url?: string;
}

/** Display state for the catalog saved on disk and shown by the manager. */
export interface OfflineCatalogInfo {
  fetchedAt?: number;
  stale: boolean;
  hasCache: boolean;
}

/**
 * Raised when a provider that only reads installed databases is asked for a
 * collection that has not been downloaded yet. The UI catches this specific
 * error to look up the published dataset and offer a download.
 */
export class OfflineDatabaseRequiredError extends Error {
  constructor(
    public readonly providerId: string,
    public readonly databaseId: string,
    public readonly label: string,
    public readonly snapshotDate?: string,
    public readonly snapshotTag?: string,
  ) {
    super(`The offline database “${label}” is not installed yet.`);
    this.name = 'OfflineDatabaseRequiredError';
  }
}

export interface OfflineDatabaseStore {
  listInstalled(): Promise<InstalledOfflineDatabase[]>;
  /**
   * Cheap installed-ID lookup used before fetches. Implementations may cache the
   * result and refresh it when installed data changes. Optional so lightweight
   * test stores can keep implementing only listInstalled().
   */
  installedIds?(): Promise<ReadonlySet<string>>;
  has?(databaseId: string): Promise<boolean>;
  getJson<T>(databaseId: string, partId: string): Promise<T | null>;
  /** Read an installed binary part such as a SQLite database. */
  getBinary?(databaseId: string, partId: string): Promise<Uint8Array | null>;
  /**
   * Cheap identity for the installed copy of a database. Implementations return a
   * value that changes whenever the database is reinstalled, or `null` when it is
   * not installed. Optional so lightweight/test stores stay simple; `undefined`
   * means the caller cannot detect replacements.
   */
  revision?(databaseId: string): Promise<string | null>;
  install(
    definition: OfflineDatabaseDefinition,
    http: HttpClient,
    signal: AbortSignal,
    onProgress?: (progress: OfflineInstallProgress) => void,
  ): Promise<InstalledOfflineDatabase>;
  remove(databaseId: string): Promise<void>;
}
