import type { OfflineDatabaseDefinition } from '../domain/offline';
import { isPublishedOfflineDataset } from './data-manifest';

export interface SmartDownloadDecision {
  settingEnabled: boolean;
  installed: boolean;
  definition: OfflineDatabaseDefinition | undefined;
}

/**
 * Decide whether a whole-book network fetch should install the published
 * dataset first. Only a published dataset is eligible: provider definitions
 * and removed entries must keep using the normal online download.
 */
export function shouldSmartDownloadDatabases({
  settingEnabled,
  installed,
  definition,
}: SmartDownloadDecision): boolean {
  return settingEnabled
    && !installed
    && definition !== undefined
    && definition.parts.length > 0
    && isPublishedOfflineDataset(definition);
}

/** Find the installable published dataset for a database id in a saved catalog. */
export function findSmartDownloadDefinition(
  definitions: readonly OfflineDatabaseDefinition[],
  databaseId: string,
): OfflineDatabaseDefinition | undefined {
  return definitions.find(definition => definition.id === databaseId
    && !definition.dataset?.removed
    && isPublishedOfflineDataset(definition));
}

/**
 * Installs the published dataset for a whole-book fetch. Resolves true only when
 * the database is ready to read; false means "continue with the online path".
 */
export type SmartDownloadHandler = (databaseId: string, signal: AbortSignal) => Promise<boolean>;
