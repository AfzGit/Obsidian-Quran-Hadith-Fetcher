import { DEFAULT_FORMATTING, type FormattingConfig } from '../core/formatting';
import { DEFAULT_REPLACEMENT_RULES, type ReplacementRule } from '../core/normalization';
import { QURAN_WEBSITES, type HadithLinkDestination, type QuranWebsite } from '../core/url';
import type { OutputOptions, QuranMergeNumbering, QuranRangeBase, QuranTableNumbering } from '../domain/models';
import { COMMANDS_ENABLED_IN_V19, defaultCommandVisibility, type CommandVisibility } from '../core/commands';

export interface Settings {
  schemaVersion:number;
  quranProvider:string;
  hadithProvider:string;
  quranLanguage:string;
  quranTranslation:string;
  hadithLanguage:string;
  hadithTranslation:string;
  tafsirProvider:string;
  tafsirId:string;
  tafsirLanguage:string;
  quranWebsite:QuranWebsite;
  hadithLinkDestination:HadithLinkDestination;
  customQuranUrl:string;
  formatting:FormattingConfig;
  replacementRules:ReplacementRule[];
  blessingNormalization:boolean;
  cacheEnabled:boolean;
  debugMode:boolean;
  accessKeysEnabled:boolean;
  promptHadithBookDownload:boolean;
  smartDownloadDatabases:boolean;
  offlineLanguageFilter:string;
  romanEnglish:boolean;
  raNormalization:boolean;
  textConversionsEnabled:boolean;
  quranFetchLimit:number;
  hadithFetchLimit:number;
  /** Minutes of inactivity after which unused installed books are unloaded; 0 disables. */
  idleUnloadMinutes:number;
  tafsirFetchLimit:number;
  commandVisibility:CommandVisibility;
  lastQuranOptions:OutputOptions;
  lastHadithOptions:OutputOptions;
  lastAllInOneTab:'quran'|'hadith';
  lastAllInOneSurah:number;
  lastAllInOneAyah:string;
  lastAllInOneBook:string;
  lastAllInOneReference:string;
}

export const DEFAULT_QURAN_OPTIONS: OutputOptions = {
  arabic:true, english:true, grading:false, link:true,
  quranRangeBase:'line-by-line', quranLineByLineAlternate:false, quranLineByLineNumbering:false,
  quranMergeMushafLike:false, quranMergeNumbering:'both', quranTableNumbering:'off',
  quranFootnotes:false, tafsir:false,
  hadithSeparateIsnad:true, debugText:true,
};

export const DEFAULT_HADITH_OPTIONS: OutputOptions = {
  arabic:true, english:true, grading:true, link:true,
  quranRangeBase:'line-by-line', quranLineByLineAlternate:false, quranLineByLineNumbering:false,
  quranMergeMushafLike:false, quranMergeNumbering:'both', quranTableNumbering:'off',
  quranFootnotes:false, tafsir:false,
  hadithSeparateIsnad:true, debugText:true,
};

function mergeReplacementRules(raw: unknown, legacyRabbConversion?: boolean): ReplacementRule[] {
  const source = Array.isArray(raw) ? raw : [];
  const defaults = structuredClone(DEFAULT_REPLACEMENT_RULES);
  const byId = new Map<string, ReplacementRule>();
  for (const rule of source) {
    if (!rule || typeof rule !== 'object') continue;
    const value = rule as Partial<ReplacementRule> & { description?: string; title?: string; caseSensitive?: boolean };
    if (typeof value.id !== 'string' || typeof value.from !== 'string' || typeof value.to !== 'string') continue;
    // Unsaved Add-conversion drafts from older builds could leave a blank custom row behind.
    // A valid custom conversion always has both sides populated, so discard only blank custom
    // placeholders during settings migration; existing/default rules are left untouched.
    if (value.id.startsWith('custom-') && (!value.from.trim() || !value.to.trim())) continue;
    const base = defaults.find(item => item.id === value.id);
    byId.set(value.id, {
      ...(base ?? {id:value.id, language:'en', title:value.title ?? value.description ?? 'Custom replacement', description:'', from:value.from, to:value.to, enabled:true, caseSensitive:false}),
      ...value,
      language:'en',
      title:typeof value.title === 'string' ? value.title : (base?.title ?? (value.description ?? 'Custom replacement')),
      description:typeof value.description === 'string' ? value.description : (base?.description ?? ''),
      caseSensitive:false,
    });
  }
  byId.delete('ayat-to-ayah');
  for (const rule of defaults) {
    if (!byId.has(rule.id)) byId.set(rule.id, rule);
  }
  const lord = byId.get('lord-to-rabb');
  if (lord && typeof legacyRabbConversion === 'boolean') lord.enabled = legacyRabbConversion;
  // The built-in plural conversion used to output "Ayah". Upgrade only the old
  // default so a deliberately customized replacement is left alone.
  const verses = byId.get('verses-to-ayat');
  if (verses && verses.to === 'Ayah') verses.to = 'Ayaat';
  return [...byId.values()];
}

// Every field here must have a matching migration/default entry below and a
// settings test. Adding a persisted field without that safety net leaves existing
// users with `undefined` after upgrade.
export const DEFAULT_SETTINGS: Settings = {
  schemaVersion:19, quranProvider:'alquran-cloud', hadithProvider:'hadith-api',
  quranLanguage:'en', quranTranslation:'hilali-khan', hadithLanguage:'en', hadithTranslation:'eng',
  tafsirProvider:'tafsir-spa5k', tafsirId:'en-tafisr-ibn-kathir', tafsirLanguage:'en',
  quranWebsite:'quran-unlocked', hadithLinkDestination:'provider', customQuranUrl:'https://www.myquranwebsite.com/$surah/$ayah-$ayahlast',
  formatting:{...DEFAULT_FORMATTING,showLink:true,quranAyahOpen:'{',quranAyahClose:'}',quranAyahStyle:'curly',callout:'quote',customCalloutType:''}, replacementRules:DEFAULT_REPLACEMENT_RULES.map(x=>({...x})),
  blessingNormalization:true, cacheEnabled:true, debugMode:false, accessKeysEnabled:true, romanEnglish:true, raNormalization:false, textConversionsEnabled:true,
  promptHadithBookDownload:true, smartDownloadDatabases:true, offlineLanguageFilter:'all',
  quranFetchLimit:30, hadithFetchLimit:15, idleUnloadMinutes:5, tafsirFetchLimit:30, commandVisibility:defaultCommandVisibility(),
  lastQuranOptions:structuredClone(DEFAULT_QURAN_OPTIONS), lastHadithOptions:structuredClone(DEFAULT_HADITH_OPTIONS),
  lastAllInOneTab:'quran', lastAllInOneSurah:1, lastAllInOneAyah:'1', lastAllInOneBook:'', lastAllInOneReference:'1',
};

/** Flat range modes persisted before the base + sub-setting layout. */
const LEGACY_QURAN_RANGE_MODES = ['line-by-line','merged','merged-mushaf','alternate','alternate-numbered','numbered','table-aligned','table-aligned-numbered','table-aligned-numbered-alt'] as const;
type LegacyQuranRangeMode = (typeof LEGACY_QURAN_RANGE_MODES)[number];

const QURAN_RANGE_BASES: readonly QuranRangeBase[] = ['line-by-line','merge-ayahs','side-by-side-table'];
const QURAN_MERGE_NUMBERINGS: readonly QuranMergeNumbering[] = ['off','arabic','english','both'];
const QURAN_TABLE_NUMBERINGS: readonly QuranTableNumbering[] = ['off','arabic','english'];

/**
 * Lossless mapping from a legacy flat mode to the new base + sub-settings.
 * Old merged modes took their Arabic-block digit style from the global
 * `arabicAyahNumbers` formatting setting (Arabic-Indic when true, Western
 * when false; the translation block was always Western), so merge numbering
 * maps to 'both' for cfg=true and 'english' for cfg=false. That global lives
 * outside OutputOptions, so callers must pass its normalized value in.
 */
function migrateLegacyRangeMode(mode:LegacyQuranRangeMode, arabicAyahNumbers:boolean):Partial<OutputOptions> {
  const mergeNumbering:QuranMergeNumbering = arabicAyahNumbers ? 'both' : 'english';
  switch(mode){
    case 'line-by-line': return {quranRangeBase:'line-by-line',quranLineByLineAlternate:false,quranLineByLineNumbering:false};
    case 'numbered': return {quranRangeBase:'line-by-line',quranLineByLineAlternate:false,quranLineByLineNumbering:true};
    case 'alternate': return {quranRangeBase:'line-by-line',quranLineByLineAlternate:true,quranLineByLineNumbering:false};
    case 'alternate-numbered': return {quranRangeBase:'line-by-line',quranLineByLineAlternate:true,quranLineByLineNumbering:true};
    case 'merged': return {quranRangeBase:'merge-ayahs',quranMergeMushafLike:false,quranMergeNumbering:mergeNumbering};
    case 'merged-mushaf': return {quranRangeBase:'merge-ayahs',quranMergeMushafLike:true,quranMergeNumbering:mergeNumbering};
    case 'table-aligned': return {quranRangeBase:'side-by-side-table',quranTableNumbering:'off'};
    case 'table-aligned-numbered': return {quranRangeBase:'side-by-side-table',quranTableNumbering:'arabic'};
    case 'table-aligned-numbered-alt': return {quranRangeBase:'side-by-side-table',quranTableNumbering:'english'};
  }
}

function normalizeOptions(raw:unknown, defaults:OutputOptions, arabicAyahNumbers:boolean=true):OutputOptions {
  const rawSource=raw && typeof raw==='object' ? raw as (Partial<OutputOptions> & {quranMergeAyahs?:boolean;quranRangeMode?:unknown;hadithMarkSanad?:unknown}) : {};
  const {hadithMarkSanad:_removedHadithMarkSanad, quranRangeMode:legacyRangeMode, quranMergeAyahs:legacyMergeAyahs, ...source}=rawSource;
  const legacyMode:LegacyQuranRangeMode|undefined =
    (LEGACY_QURAN_RANGE_MODES as readonly unknown[]).includes(legacyRangeMode) ? legacyRangeMode as LegacyQuranRangeMode
    : legacyMergeAyahs === true ? 'merged'
    : undefined;
  // A still-present legacy flat mode wins over the new fields for its own
  // base (and this migration strips it, so the choice is made exactly once).
  const migrated = legacyMode ? migrateLegacyRangeMode(legacyMode, arabicAyahNumbers) : {};
  const pickBase=(value:unknown):QuranRangeBase=>QURAN_RANGE_BASES.includes(value as QuranRangeBase) ? value as QuranRangeBase : defaults.quranRangeBase;
  const pickMergeNumbering=(value:unknown):QuranMergeNumbering=>QURAN_MERGE_NUMBERINGS.includes(value as QuranMergeNumbering) ? value as QuranMergeNumbering : defaults.quranMergeNumbering;
  const pickTableNumbering=(value:unknown):QuranTableNumbering=>QURAN_TABLE_NUMBERINGS.includes(value as QuranTableNumbering) ? value as QuranTableNumbering : defaults.quranTableNumbering;
  const pickBoolean=(value:unknown,fallback:boolean):boolean=>typeof value==='boolean' ? value : fallback;
  return { ...defaults, ...source,
    quranRangeBase:migrated.quranRangeBase ?? pickBase(source.quranRangeBase),
    quranLineByLineAlternate:migrated.quranLineByLineAlternate ?? pickBoolean(source.quranLineByLineAlternate, defaults.quranLineByLineAlternate),
    quranLineByLineNumbering:migrated.quranLineByLineNumbering ?? pickBoolean(source.quranLineByLineNumbering, defaults.quranLineByLineNumbering),
    quranMergeMushafLike:migrated.quranMergeMushafLike ?? pickBoolean(source.quranMergeMushafLike, defaults.quranMergeMushafLike),
    quranMergeNumbering:migrated.quranMergeNumbering ?? pickMergeNumbering(source.quranMergeNumbering),
    quranTableNumbering:migrated.quranTableNumbering ?? pickTableNumbering(source.quranTableNumbering),
    quranFootnotes:source.quranFootnotes === true,
    tafsir:source.tafsir === true,
    hadithSeparateIsnad:source.hadithSeparateIsnad !== false,
    debugText:source.debugText !== false,
  };
}

// Fetch limits only control how much text a single command may insert. Bound
// them so malformed or hand-edited settings cannot request an unbounded payload.
// The settings UI imports this value so its input cap can never drift from migration.
export const MAX_FETCH_LIMIT = 500;
/** Upper bound for the idle-unload setting: one day. 0 disables auto-unload. */
export const MAX_IDLE_UNLOAD_MINUTES = 1440;

const QURAN_WEBSITE_IDS = new Set<string>([...Object.keys(QURAN_WEBSITES), 'custom']);

function normalizeQuranWebsite(value: unknown): QuranWebsite {
  return typeof value === 'string' && QURAN_WEBSITE_IDS.has(value)
    ? value as QuranWebsite
    : DEFAULT_SETTINGS.quranWebsite;
}

function normalizeCustomQuranUrl(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value : DEFAULT_SETTINGS.customQuranUrl;
}

function normalizeFetchLimit(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
    ? Math.min(value, MAX_FETCH_LIMIT)
    : fallback;
}

/**
 * Idle minutes accept decimals (0.5 = 30 seconds). An explicit 0 is preserved
 * because it disables auto-unload; only a missing or invalid value uses the
 * default.
 */
function normalizeIdleUnloadMinutes(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.min(value, MAX_IDLE_UNLOAD_MINUTES)
    : fallback;
}

function normalizeFormatting(raw: FormattingConfig): FormattingConfig {
  const allowed = new Set(['none','quote','note','abstract','info','todo','tip','success','question','warning','failure','danger','bug','example','cite','custom']);
  const callout = allowed.has(raw.callout) ? raw.callout : 'quote';
  const footnoteCallout = allowed.has(raw.footnoteCallout) ? raw.footnoteCallout : 'note';
  const tafsirCallout = allowed.has(raw.tafsirCallout) ? raw.tafsirCallout : 'abstract';
  return {
    ...raw,
    callout,
    codeSyntaxMode:raw.codeSyntaxMode === 'remove' || raw.codeSyntaxMode === 'none' ? raw.codeSyntaxMode : DEFAULT_FORMATTING.codeSyntaxMode,
    customCalloutType:typeof raw.customCalloutType === 'string' ? raw.customCalloutType : '',
    footnoteCallout,
    footnoteCustomCalloutType:typeof raw.footnoteCustomCalloutType === 'string' ? raw.footnoteCustomCalloutType : '',
    tafsirCallout,
    tafsirCustomCalloutType:typeof raw.tafsirCustomCalloutType === 'string' ? raw.tafsirCustomCalloutType : '',
  };
}

// Migration is a pure compatibility transform. Do not perform network/filesystem
// work here. Every new persisted field needs a default, validation, and (when
// applicable) a migration from its previous name/meaning.
/**
 * Convert persisted plugin data into the current settings schema. Older releases can
 * contain partial or differently shaped values, so migration preserves valid choices,
 * fills missing fields from defaults, and avoids trusting persisted shapes blindly.
 */
export function migrateSettings(raw:unknown):Settings {
  if(!raw || typeof raw!=='object') return structuredClone(DEFAULT_SETTINGS);
  const rawSource=raw as Partial<Settings> & {schemaVersion?:number;arabicEnabled?:boolean;englishEnabled?:boolean;hadithGradingEnabled?:boolean;linkInsertion?:boolean;quranMergeAyahs?:boolean;quranRangeMode?:string;rabbConversion?:boolean;romanEnglish?:boolean;romanEnglishAyat?:boolean;disableAllTextConversions?:boolean;accessKeysInAllInOneEnabled?:boolean;};
  const {arabicEnabled:_arabicEnabled,englishEnabled:_englishEnabled,hadithGradingEnabled:_hadithGradingEnabled,linkInsertion:_linkInsertion,rabbConversion:_legacyRabbConversion,romanEnglish:_sourceRomanEnglish,romanEnglishAyat:_legacyRomanEnglishAyat,disableAllTextConversions:_legacyDisableAllTextConversions,accessKeysInAllInOneEnabled:_removedAccessKeysInAllInOne, ...source}=rawSource;
  const legacyApiHadithDefault=source.schemaVersion !== undefined && source.schemaVersion < 8 && source.hadithProvider === 'hadith-api';
  const removedHadithProvider=source.hadithProvider === 'kafela' || source.hadithProvider === 'sahih-al-bukhari';
  const removedTafsirProvider=source.tafsirProvider === 'tafsir-quranpedia';
  const legacyProviderDefaults=source.schemaVersion !== undefined && source.schemaVersion < 11;
  const legacyQuran={...DEFAULT_QURAN_OPTIONS,
    arabic:_arabicEnabled ?? DEFAULT_QURAN_OPTIONS.arabic,
    english:_englishEnabled ?? DEFAULT_QURAN_OPTIONS.english,
    link:_linkInsertion ?? DEFAULT_QURAN_OPTIONS.link,
  };
  const legacyHadith={...DEFAULT_HADITH_OPTIONS,
    arabic:_arabicEnabled ?? DEFAULT_HADITH_OPTIONS.arabic,
    english:_englishEnabled ?? DEFAULT_HADITH_OPTIONS.english,
    grading:_hadithGradingEnabled ?? DEFAULT_HADITH_OPTIONS.grading,
    link:_linkInsertion ?? DEFAULT_HADITH_OPTIONS.link,
  };
  const sourceCommandVisibility = source.commandVisibility as Record<string, boolean> | undefined;
  const normalizedCommandVisibility: Record<string, boolean> = { ...(sourceCommandVisibility ?? {}) };
  if (typeof normalizedCommandVisibility['insert-quran'] === 'boolean' && typeof normalizedCommandVisibility['fetch-quran'] !== 'boolean') normalizedCommandVisibility['fetch-quran']=normalizedCommandVisibility['insert-quran'];
  if (typeof normalizedCommandVisibility['insert-hadith'] === 'boolean' && typeof normalizedCommandVisibility['fetch-hadith'] !== 'boolean') normalizedCommandVisibility['fetch-hadith']=normalizedCommandVisibility['insert-hadith'];
  if (typeof normalizedCommandVisibility['disable-all-text-conversions'] === 'boolean' && typeof normalizedCommandVisibility['toggle-text-conversions'] !== 'boolean') normalizedCommandVisibility['toggle-text-conversions']=normalizedCommandVisibility['disable-all-text-conversions'];
  delete normalizedCommandVisibility['insert-quran'];
  delete normalizedCommandVisibility['insert-hadith'];
  delete normalizedCommandVisibility['disable-all-text-conversions'];
  const knownDefaults = defaultCommandVisibility();
  const legacyAllEnabledIds = Object.keys(knownDefaults);
  const isPreV13Settings = source.schemaVersion === undefined || source.schemaVersion < 13;
  const allLegacyCommandsWereEnabled = isPreV13Settings
    && !!sourceCommandVisibility
    && legacyAllEnabledIds.every(id => normalizedCommandVisibility[id] === true);
  const migratedCommandVisibility = {
    ...(allLegacyCommandsWereEnabled ? knownDefaults : { ...knownDefaults, ...normalizedCommandVisibility }),
  };
  // 1.9.0 exposes every command by default. Older profiles stored the previous
  // defaults as explicit `false` values, so a one-time schema bump reveals the
  // formerly hidden set; a later explicit hide is preserved because it carries
  // the new schema version.
  if (source.schemaVersion === undefined || source.schemaVersion < 19) {
    for (const id of COMMANDS_ENABLED_IN_V19) migratedCommandVisibility[id] = true;
  }
  // Legacy merged modes encode their Arabic-block digits in this global, so
  // it must be normalized before normalizeOptions maps those modes losslessly.
  const normalizedFormatting=normalizeFormatting({...DEFAULT_FORMATTING,...source.formatting});
  const arabicAyahNumbers=Boolean(normalizedFormatting.arabicAyahNumbers);
  return {
    ...structuredClone(DEFAULT_SETTINGS), ...source, schemaVersion:19, quranProvider:legacyProviderDefaults && source.quranProvider==='quran-unlocked' ? 'alquran-cloud' : (typeof source.quranProvider==='string' && source.quranProvider.trim() ? source.quranProvider : DEFAULT_SETTINGS.quranProvider),
    quranWebsite:normalizeQuranWebsite(source.quranWebsite),
    customQuranUrl:normalizeCustomQuranUrl(source.customQuranUrl),
    hadithProvider:removedHadithProvider ? DEFAULT_SETTINGS.hadithProvider : (typeof source.hadithProvider==='string' && source.hadithProvider.trim() ? source.hadithProvider : DEFAULT_SETTINGS.hadithProvider),
    hadithLinkDestination:source.hadithLinkDestination === 'provider' || source.hadithLinkDestination === 'sunnah' || source.hadithLinkDestination === 'hadithhub' ? source.hadithLinkDestination : DEFAULT_SETTINGS.hadithLinkDestination,
    replacementRules:mergeReplacementRules(source.replacementRules, _legacyRabbConversion),
    formatting:normalizedFormatting,
    quranLanguage:typeof source.quranLanguage==='string'&&source.quranLanguage.trim()?source.quranLanguage:'en',
    quranTranslation:typeof source.quranTranslation==='string'&&source.quranTranslation.trim()?source.quranTranslation:'hilali-khan',
    hadithLanguage:legacyApiHadithDefault||removedHadithProvider?'en':(typeof source.hadithLanguage==='string'&&source.hadithLanguage.trim()?source.hadithLanguage:'en'),
    hadithTranslation:legacyApiHadithDefault||removedHadithProvider?'eng':(typeof source.hadithTranslation==='string'&&source.hadithTranslation.trim()?source.hadithTranslation:'eng'),
    tafsirProvider:removedTafsirProvider ? DEFAULT_SETTINGS.tafsirProvider : (typeof source.tafsirProvider==='string'&&source.tafsirProvider.trim()?source.tafsirProvider:DEFAULT_SETTINGS.tafsirProvider),
    tafsirId:removedTafsirProvider ? DEFAULT_SETTINGS.tafsirId : (typeof source.tafsirId==='string'&&source.tafsirId.trim()?source.tafsirId:DEFAULT_SETTINGS.tafsirId),
    tafsirLanguage:removedTafsirProvider ? DEFAULT_SETTINGS.tafsirLanguage : (typeof source.tafsirLanguage==='string'&&source.tafsirLanguage.trim()?source.tafsirLanguage:DEFAULT_SETTINGS.tafsirLanguage),
    accessKeysEnabled:typeof source.accessKeysEnabled === 'boolean' ? source.accessKeysEnabled : DEFAULT_SETTINGS.accessKeysEnabled,
    debugMode:source.debugMode === true,
    cacheEnabled:typeof source.cacheEnabled === 'boolean' ? source.cacheEnabled : DEFAULT_SETTINGS.cacheEnabled,
    blessingNormalization:typeof source.blessingNormalization === 'boolean' ? source.blessingNormalization : DEFAULT_SETTINGS.blessingNormalization,
    promptHadithBookDownload:typeof source.promptHadithBookDownload === 'boolean' ? source.promptHadithBookDownload : DEFAULT_SETTINGS.promptHadithBookDownload,
    smartDownloadDatabases:typeof source.smartDownloadDatabases === 'boolean' ? source.smartDownloadDatabases : DEFAULT_SETTINGS.smartDownloadDatabases,
    offlineLanguageFilter:typeof source.offlineLanguageFilter==='string' && source.offlineLanguageFilter.trim()
      ? source.offlineLanguageFilter.trim()
      : 'all',
    romanEnglish:typeof _sourceRomanEnglish === 'boolean' ? _sourceRomanEnglish : (_legacyRomanEnglishAyat === true || _sourceRomanEnglish === undefined),
    raNormalization:source.raNormalization === true,
    // Legacy setting was named `disableAllTextConversions`, so its boolean had the opposite meaning.
    textConversionsEnabled:typeof source.textConversionsEnabled === 'boolean'
      ? source.textConversionsEnabled
      : typeof _legacyDisableAllTextConversions === 'boolean'
        ? !_legacyDisableAllTextConversions
        : DEFAULT_SETTINGS.textConversionsEnabled,
    quranFetchLimit:normalizeFetchLimit(source.quranFetchLimit,DEFAULT_SETTINGS.quranFetchLimit),
    hadithFetchLimit:normalizeFetchLimit(source.hadithFetchLimit,DEFAULT_SETTINGS.hadithFetchLimit),
    idleUnloadMinutes:normalizeIdleUnloadMinutes(source.idleUnloadMinutes,DEFAULT_SETTINGS.idleUnloadMinutes),
    tafsirFetchLimit:normalizeFetchLimit(source.tafsirFetchLimit,DEFAULT_SETTINGS.tafsirFetchLimit),
    commandVisibility:migratedCommandVisibility,
    lastQuranOptions:normalizeOptions(source.lastQuranOptions,legacyQuran,arabicAyahNumbers),
    lastHadithOptions:normalizeOptions(source.lastHadithOptions,legacyHadith,arabicAyahNumbers),
    lastAllInOneTab:source.lastAllInOneTab==='hadith'?'hadith':'quran',
    lastAllInOneSurah:typeof source.lastAllInOneSurah==='number'&&Number.isInteger(source.lastAllInOneSurah)&&source.lastAllInOneSurah>=1&&source.lastAllInOneSurah<=114?source.lastAllInOneSurah:1,
    lastAllInOneAyah:typeof source.lastAllInOneAyah==='string'&&source.lastAllInOneAyah.trim()?source.lastAllInOneAyah:'1',
    lastAllInOneBook:typeof source.lastAllInOneBook==='string'?source.lastAllInOneBook:'',
    lastAllInOneReference:typeof source.lastAllInOneReference==='string'&&source.lastAllInOneReference.trim()?source.lastAllInOneReference:'1',
  };
}
