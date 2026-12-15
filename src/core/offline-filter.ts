import type { OfflineDatabaseCategory, OfflineDatabaseDefinition } from '../domain/offline';
import type { DataManifestUpdateState } from './data-manifest';
import { debugLog } from './debug';
import { languageName, sanitizeLanguageCode } from './languages';
export interface OfflineTypeFilters { quran: boolean; quranTranslation: boolean; hadith: boolean; tafsir: boolean; }
export const ALL_OFFLINE_TYPES: OfflineTypeFilters = { quran: true, quranTranslation: true, hadith: true, tafsir: true };
export interface OfflineFilterOptions { types?: OfflineTypeFilters;
  /** `all` or a language code. Only exact, normalized matches are accepted. */
  language?: string; downloadedOnly?: boolean;
  isDownloaded?: (definition: OfflineDatabaseDefinition) => boolean;
  search?: (definition: OfflineDatabaseDefinition) => boolean;
} const loggedLanguageDrops = new Set<string>();
function debugLanguageDrop(key: string, message: string): void {
  if (loggedLanguageDrops.has(key)) return; loggedLanguageDrops.add(key);
  debugLog(message);
}
interface DefinitionDerived { categories: OfflineDatabaseCategory[]; languageCodes: string[]; }
const derivedCache = new WeakMap<OfflineDatabaseDefinition, DefinitionDerived>();
function derived(definition: OfflineDatabaseDefinition): DefinitionDerived {
  const existing = derivedCache.get(definition); if (existing) return existing;
  const categories = definition.categories?.length ? [...definition.categories] : definition.category ? [definition.category] : [definition.kind];
  const languageCodes: string[] = [];
  for (const value of definition.languages ?? []) {
    const code = sanitizeLanguageCode(value);
    if (code && !languageCodes.includes(code)) languageCodes.push(code);
  } const value = { categories, languageCodes };
  derivedCache.set(definition, value); return value;
}
/** The single type-filter implementation shared by every offline edition type. */
export function offlineTypeMatches(definition: OfflineDatabaseDefinition, types: OfflineTypeFilters): boolean {
  const categories = derived(definition).categories;
  const hasQuran = categories.includes('quran');
  const hasQuranTranslation = categories.includes('quran-translation');
  if (categories.includes('hadith') && !types.hadith) return false;
  if (categories.includes('tafsir') && !types.tafsir) return false;
  return !((hasQuran || hasQuranTranslation) && !(hasQuran && types.quran) && !(hasQuranTranslation && types.quranTranslation));
}
export function offlineDefinitionMatches(definition: OfflineDatabaseDefinition, options: OfflineFilterOptions = {}): boolean {
  if (!offlineTypeMatches(definition, options.types ?? ALL_OFFLINE_TYPES)) return false;
  if (options.downloadedOnly && !options.isDownloaded?.(definition)) return false;
  const requested = options.language?.trim() ?? 'all';
  if (requested.toLowerCase() !== 'all') {
    const selected = sanitizeLanguageCode(requested);
    const codes = derived(definition).languageCodes;
    if (!selected || !codes.includes(selected)) {
      if (!codes.length) debugLanguageDrop(`missing:${definition.id}:${requested}`, `Offline database "${definition.id}" has no valid language code and was hidden for "${requested}".`);
      return false;
    }
  } return options.search?.(definition) ?? true;
}
const OFFLINE_CATEGORY_ORDER: readonly OfflineDatabaseCategory[] = ['quran', 'quran-translation', 'hadith', 'tafsir'];
export function offlineCategoryRank(definition: OfflineDatabaseDefinition): number {
  const categories = derived(definition).categories;
  const rank = OFFLINE_CATEGORY_ORDER.findIndex(category => categories.includes(category));
  return rank < 0 ? OFFLINE_CATEGORY_ORDER.length : rank;
}
export function sortOfflineDefinitionsByType(definitions: readonly OfflineDatabaseDefinition[]): OfflineDatabaseDefinition[] {
  return definitions.map((definition, index) => ({ definition, index, rank: offlineCategoryRank(definition) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index).map(item => item.definition);
}
/** Apply the shared type, language, downloaded and search filters. */
export function filterOfflineDefinitions(definitions: readonly OfflineDatabaseDefinition[], options: OfflineFilterOptions = {}): OfflineDatabaseDefinition[] {
  return definitions.filter(definition => offlineDefinitionMatches(definition, options));
}
export interface OfflineDefinitionPage { visible: OfflineDatabaseDefinition[]; total: number; hasMore: boolean; }
export const OFFLINE_PAGE_SIZE = 80;
export function paginateOfflineDefinitions(definitions: readonly OfflineDatabaseDefinition[], limit: number = OFFLINE_PAGE_SIZE): OfflineDefinitionPage {
  const safeLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : OFFLINE_PAGE_SIZE;
  return { visible: definitions.slice(0, safeLimit), total: definitions.length, hasMore: definitions.length > safeLimit };
}
export function offlineLanguageCodes(definitions: readonly OfflineDatabaseDefinition[], options: Omit<OfflineFilterOptions, 'language'> = {}): string[] {
  const codes = new Set<string>();
  const matchOptions: OfflineFilterOptions = { ...options, language: 'all' };
  for (const definition of definitions) {
    if (!offlineDefinitionMatches(definition, matchOptions)) continue;
    for (const code of derived(definition).languageCodes) codes.add(code);
  }
  return [...codes].sort((a, b) => languageName(a).localeCompare(languageName(b)));
}
export function findHadithOfflineDefinition(definitions: readonly OfflineDatabaseDefinition[], providerId: string, collectionId: string): OfflineDatabaseDefinition | undefined {
  const available = definitions.filter(definition => !definition.dataset?.removed && definition.providerId === providerId);
  const exactId = `${providerId}:${collectionId}`;
  const englishId = `${exactId}:eng`;
  return available.find(definition => definition.id === exactId)
    ?? available.find(definition => definition.id === englishId)
    ?? available.find(definition => definition.id.startsWith(`${exactId}:`));
}
export type OfflineInstallAction = 'install' | 'update' | 'reinstall' | 'none';
export function offlineInstallAction(state: DataManifestUpdateState, hasParts: boolean): OfflineInstallAction {
  if (!hasParts) return 'none'; if (state === 'not-installed') return 'install';
  if (state === 'update-available') return 'update';
  if (state === 'up-to-date' || state === 'differs' || state === 'installed-unknown') return 'reinstall';
  return 'none';
}
