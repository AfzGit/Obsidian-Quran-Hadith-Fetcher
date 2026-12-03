import type { OfflineDatabaseStore } from '../domain/offline';

/**
 * True when the installed copy is available. Providers use this to skip
 * online-only range limits: reading an installed database consumes no upstream
 * resources, so the web-protection caps should not apply.
 */
export async function isOfflineDatabaseInstalled(
  store: OfflineDatabaseStore | undefined,
  databaseId: string,
): Promise<boolean> {
  if (!store) return false;
  if (store.has) return store.has(databaseId);
  if (store.installedIds) return (await store.installedIds()).has(databaseId);
  return (await store.listInstalled()).some(item => item.id === databaseId);
}
