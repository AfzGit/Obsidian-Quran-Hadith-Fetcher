import type { OfflineDatabaseDefinition } from '../domain/offline';
import { isPublishedOfflineDataset } from './data-manifest';
export interface SmartDownloadDecision { settingEnabled: boolean; installed: boolean; definition: OfflineDatabaseDefinition | undefined; }
export function shouldSmartDownloadDatabases({ settingEnabled, installed, definition }: SmartDownloadDecision): boolean {
  return settingEnabled && !installed && definition !== undefined && definition.parts.length > 0 && isPublishedOfflineDataset(definition);
}
export function findSmartDownloadDefinition(definitions: readonly OfflineDatabaseDefinition[], databaseId: string): OfflineDatabaseDefinition | undefined {
  return definitions.find(definition => definition.id === databaseId && !definition.dataset?.removed && isPublishedOfflineDataset(definition));
}
export type SmartDownloadHandler = (databaseId: string, signal: AbortSignal) => Promise<boolean>;
