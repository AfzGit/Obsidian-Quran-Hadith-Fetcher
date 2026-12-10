import type { OfflineDatabaseCategory, OfflineDatabaseDefinition } from '../domain/offline';
import type { DataManifestUpdateState } from './data-manifest';
import { debugLog } from './debug';
import { languageName, sanitizeLanguageCode } from './languages';

export interface OfflineTypeFilters {
  quran: boolean;
  quranTranslation: boolean;
  hadith: boolean;
  tafsir: boolean;
}

export const ALL_OFFLINE_TYPES: OfflineTypeFilters = {
  quran: true,
  quranTranslation: true,
  hadith: true,
  tafsir: true,
};

export interface OfflineFilterOptions {
  types?: OfflineTypeFilters;
  /** `all` or a language code. Only exact, normalized matches are accepted. */
  language?: string;
  downloadedOnly?: boolean;
  isDownloaded?: (definition: OfflineDatabaseDefinition) => boolean;
  search?: (definition: OfflineDatabaseDefinition) => boolean;
}

const loggedLanguageDrops = new Set<string>();

function debugLanguageDrop(key: string, message: string): void {
  if (loggedLanguageDrops.has(key)) return;
  loggedLanguageDrops.add(key);
  debugLog(message);
}

function offlineDefinitionCategories(definition: OfflineDatabaseDefinition): OfflineDatabaseCategory[] {
  return definition.categories?.length
    ? [...definition.categories]
    : (definition.category ? [definition.category] : [definition.kind]);
}

/** The single type-filter implementation shared by every offline edition type. */
export function offlineTypeMatches(
  definition: OfflineDatabaseDefinition,
  types: OfflineTypeFilters,
): boolean {
  const categories = offlineDefinitionCategories(definition);
  const hasQuran = categories.includes('quran');
  const hasQuranTranslation = categories.includes('quran-translation');
  const hasHadith = categories.includes('hadith');
  const hasTafsir = categories.includes('tafsir');
  if (hasHadith && !types.hadith) return false;
  if (hasTafsir && !types.tafsir) return false;
  if ((hasQuran || hasQuranTranslation)
    && !(hasQuran && types.quran)
    && !(hasQuranTranslation && types.quranTranslation)) return false;
  return true;
}

/** Validated language codes declared on an offline definition, in declaration order. */
function offlineDefinitionLanguageCodes(definition: OfflineDatabaseDefinition): string[] {
  const codes: string[] = [];
  for (const value of definition.languages ?? []) {
    const code = sanitizeLanguageCode(value);
    if (code && !codes.includes(code)) codes.push(code);
  }
  return codes;
}

export function offlineDefinitionMatches(
  definition: OfflineDatabaseDefinition,
  options: OfflineFilterOptions = {},
): boolean {
  const types = options.types ?? ALL_OFFLINE_TYPES;
  if (!offlineTypeMatches(definition, types)) return false;
  if (options.downloadedOnly && !options.isDownloaded?.(definition)) return false;

  const requested = options.language?.trim() ?? 'all';
  if (requested.toLowerCase() !== 'all') {
    const selected = sanitizeLanguageCode(requested);
    const codes = offlineDefinitionLanguageCodes(definition);
    if (!selected || !codes.includes(selected)) {
      if (!codes.length) {
        debugLanguageDrop(
          `missing:${definition.id}:${requested}`,
          `Offline database "${definition.id}" has no valid language code and was hidden for "${requested}".`,
        );
      }
      return false;
    }
  }

  return options.search?.(definition) ?? true;
}

/**
 * Type order used by the manager list: Arabic Quran, Quran translations,
 * Hadith, then Tafsir. A mixed edition takes the first matching category.
 */
const OFFLINE_CATEGORY_ORDER: readonly OfflineDatabaseCategory[] = [
  'quran',
  'quran-translation',
  'hadith',
  'tafsir',
];

export function offlineCategoryRank(definition: OfflineDatabaseDefinition): number {
  const categories = offlineDefinitionCategories(definition);
  for (let rank = 0; rank < OFFLINE_CATEGORY_ORDER.length; rank++) {
    if (categories.includes(OFFLINE_CATEGORY_ORDER[rank]!)) return rank;
  }
  return OFFLINE_CATEGORY_ORDER.length;
}

/**
 * Stable sort by the manager's filter order. Existing catalog order is kept
 * inside a rank so a refresh does not shuffle equal-priority rows.
 */
export function sortOfflineDefinitionsByType(
  definitions: readonly OfflineDatabaseDefinition[],
): OfflineDatabaseDefinition[] {
  return definitions
    .map((definition, index) => ({ definition, index, rank: offlineCategoryRank(definition) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(item => item.definition);
}

/**
 * Apply the shared type, language, downloaded and search filters. A specific
 * language never falls back to all languages: with no match the result is empty.
 */
export function filterOfflineDefinitions(
  definitions: readonly OfflineDatabaseDefinition[],
  options: OfflineFilterOptions = {},
): OfflineDatabaseDefinition[] {
  return definitions.filter(definition => offlineDefinitionMatches(definition, options));
}

export interface OfflineDefinitionPage {
  visible: OfflineDatabaseDefinition[];
  total: number;
  hasMore: boolean;
}

/** Manager page size. Large catalogs render one page at a time. */
export const OFFLINE_PAGE_SIZE = 80;

/** Slice the already-filtered list without re-running filters or sorting. */
export function paginateOfflineDefinitions(
  definitions: readonly OfflineDatabaseDefinition[],
  limit: number = OFFLINE_PAGE_SIZE,
): OfflineDefinitionPage {
  const safeLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : OFFLINE_PAGE_SIZE;
  return {
    visible: definitions.slice(0, safeLimit),
    total: definitions.length,
    hasMore: definitions.length > safeLimit,
  };
}

/** Languages that actually have at least one edition matching the non-language filters. */
export function offlineLanguageCodes(
  definitions: readonly OfflineDatabaseDefinition[],
  options: Omit<OfflineFilterOptions, 'language'> = {},
): string[] {
  const codes = new Set<string>();
  for (const definition of definitions) {
    if (!offlineDefinitionMatches(definition, { ...options, language: 'all' })) continue;
    for (const code of offlineDefinitionLanguageCodes(definition)) codes.add(code);
  }
  return [...codes].sort((a, b) => languageName(a).localeCompare(languageName(b)));
}

/** Find a published Hadith dataset for a provider/collection without provider fallback. */
export function findHadithOfflineDefinition(
  definitions: readonly OfflineDatabaseDefinition[],
  providerId: string,
  collectionId: string,
): OfflineDatabaseDefinition | undefined {
  const available = definitions.filter(definition => !definition.dataset?.removed
    && definition.providerId === providerId);
  const exactId = `${providerId}:${collectionId}`;
  const englishId = `${exactId}:eng`;
  // Prefer an exact match, then the canonical English edition, and only then a
  // language-prefixed edition. Checking each tier across the whole catalog keeps
  // a label-sorted `:ara` entry from winning over the requested `:eng` edition.
  return available.find(definition => definition.id === exactId)
    ?? available.find(definition => definition.id === englishId)
    ?? available.find(definition => definition.id.startsWith(`${exactId}:`));
}

export type OfflineInstallAction = 'install' | 'update' | 'reinstall' | 'none';

/** Decide which install button the manager may show. */
export function offlineInstallAction(
  state: DataManifestUpdateState,
  hasParts: boolean,
): OfflineInstallAction {
  if (!hasParts) return 'none';
  if (state === 'not-installed') return 'install';
  if (state === 'update-available') return 'update';
  if (state === 'up-to-date' || state === 'differs' || state === 'installed-unknown') return 'reinstall';
  return 'none';
}
