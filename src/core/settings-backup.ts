import { DEFAULT_SETTINGS, migrateSettings, type Settings } from '../settings/model';

export const SETTINGS_BACKUP_TYPE = 'quran-hadith-fetcher-settings';

export type SettingsResetSection = 'providers' | 'formatting' | 'text-conversions' | 'quick-lens' | 'general' | 'all';

export const SETTINGS_RESET_SECTIONS: readonly { id: SettingsResetSection; label: string }[] = [
  { id: 'providers', label: 'Providers' },
  { id: 'formatting', label: 'Formatting' },
  { id: 'text-conversions', label: 'Text Conversions' },
  { id: 'quick-lens', label: 'Quick Lens' },
  { id: 'general', label: 'General' },
  { id: 'all', label: 'All settings' },
];

type ResetKey = Exclude<SettingsResetSection, 'all'>;

const SECTION_KEYS: Readonly<Record<ResetKey, readonly (keyof Settings)[]>> = {
  providers: [
    'quranProvider', 'tanzilQuranText', 'quranLanguage', 'quranTranslation', 'quranWebsite', 'customQuranUrl',
    'hadithProvider', 'hadithLanguage', 'hadithTranslation', 'hadithLinkDestination',
    'tafsirProvider', 'tafsirId', 'tafsirLanguage',
  ],
  formatting: ['formatting', 'copyBehavior'],
  'text-conversions': ['textConversionsEnabled', 'blessingNormalization', 'raNormalization', 'romanEnglish', 'replacementRules'],
  'quick-lens': ['quickLensEnabled', 'quickLensHoverPreview', 'quickLensModifier', 'quickLensAction', 'quickLensStyle', 'referenceMatcher'],
  general: [
    'cacheEnabled', 'smartDownloadDatabases', 'promptHadithBookDownload', 'idleUnloadMinutes', 'accessKeysEnabled',
    'commandVisibility', 'previewScrollNavigation', 'previewScrollTop', 'previewScrollBottom', 'previewScrollMaintainRange',
    'quranFetchLimit', 'hadithFetchLimit', 'tafsirFetchLimit', 'debugMode', 'offlineLanguageFilter',
  ],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const SETTINGS_KEYS = new Set(Object.keys(DEFAULT_SETTINGS));
const GENUINE_SETTINGS_KEYS = new Set([...SETTINGS_KEYS].filter(key => key !== 'schemaVersion'));
const LEGACY_SETTINGS_KEYS = new Set([
  'arabicEnabled', 'englishEnabled', 'hadithGradingEnabled', 'linkInsertion', 'rabbConversion',
  'romanEnglishAyat', 'disableAllTextConversions', 'accessKeysInAllInOneEnabled',
]);
const UNRELATED_FILE_KEYS = ['datasets', 'manifest'];

function looksLikeRawSettings(value: Record<string, unknown>): boolean {
  // Recognize files that belong to other persisted formats (data manifests, cached catalogs, etc.).
  if (UNRELATED_FILE_KEYS.some(key => key in value)) return false;
  return Object.keys(value).some(key => key !== 'schemaVersion' && (GENUINE_SETTINGS_KEYS.has(key) || LEGACY_SETTINGS_KEYS.has(key)));
}

/** Serialize every persisted setting with enough metadata to recognize the file later. */
export function serializeSettingsBackup(settings: Settings, now = new Date()): string {
  return JSON.stringify({ version: 1, type: SETTINGS_BACKUP_TYPE, exportedAt: now.toISOString(), settings }, null, 2) + '\n';
}

/**
 * Parse a settings backup, or a raw plugin data object, through the normal settings migration.
 */
export function parseSettingsBackup(raw: string): Settings {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); }
  catch { throw new Error('The selected file is not valid JSON.'); }
  if (!isRecord(parsed)) throw new Error('The selected file is not a settings backup.');
  let source: Record<string, unknown>;
  if (parsed.type === SETTINGS_BACKUP_TYPE) {
    if (!isRecord(parsed.settings)) throw new Error('The selected settings backup is missing its settings.');
    source = parsed.settings;
  } else if (parsed.type !== undefined) {
    throw new Error('The selected file is not a settings backup.');
  } else if (looksLikeRawSettings(parsed)) {
    source = parsed;
  } else {
    throw new Error('The selected file is not a settings backup.');
  }
  return migrateSettings(source);
}

/** Copy all known settings from one settings object into another, keeping the target identity. */
export function applySettingsValues(target: Settings, source: Settings): void {
  const targetRecord = target as unknown as Record<string, unknown>;
  const sourceRecord = source as unknown as Record<string, unknown>;
  for (const key of SETTINGS_KEYS) targetRecord[key] = structuredClone(sourceRecord[key]);
}

/** Reset one settings section in place. Download caches and offline databases are untouched. */
export function resetSettingsSection(settings: Settings, section: SettingsResetSection): void {
  const defaults = structuredClone(DEFAULT_SETTINGS) as unknown as Record<string, unknown>;
  const target = settings as unknown as Record<string, unknown>;
  const keys = section === 'all' ? SETTINGS_KEYS : new Set<string>(SECTION_KEYS[section]);
  for (const key of keys) target[key] = defaults[key];
}
