import type { OfflineDatabaseStore } from '../domain/offline';
export async function isOfflineDatabaseInstalled(store: OfflineDatabaseStore | undefined, databaseId: string): Promise<boolean> {
  if (!store) return false; if (store.has) return store.has(databaseId);
  if (store.installedIds) return (await store.installedIds()).has(databaseId);
  return (await store.listInstalled()).some(item => item.id === databaseId);
}
