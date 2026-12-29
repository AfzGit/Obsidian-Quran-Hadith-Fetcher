import { DEFAULT_FORMATTING, type FormattingConfig } from '../core/formatting';
import { DEFAULT_REPLACEMENT_RULES, type ReplacementRule } from '../core/normalization';
import { sanitizeLanguageCode } from '../core/languages';
import { QURAN_WEBSITES, type HadithLinkDestination, type QuranWebsite } from '../core/url';
import type { OutputOptions, QuranMergeNumbering, QuranRangeBase, QuranTableNumbering } from '../domain/models';
import { COMMANDS_ENABLED_IN_V19, defaultCommandVisibility, type CommandVisibility } from '../core/commands';
import { DEFAULT_COPY_BEHAVIOR, isCopyBehavior, type CopyBehavior } from '../core/copy';
import { DEFAULT_TANZIL_QURAN_TEXT, isTanzilQuranTextId, type TanzilQuranTextId } from '../providers/tanzil/catalog';
import { DEFAULT_QUICK_LENS_ACTION, DEFAULT_QUICK_LENS_MODIFIER, DEFAULT_QUICK_LENS_STYLE, isQuickLensAction, isQuickLensModifier, normalizeQuickLensStyle, type QuickLensAction, type QuickLensModifier, type QuickLensStyle } from '../core/quick-lens';
import { getDefaultReferenceMatcherConfig, restoreReferenceMatcherConfig, type ReferenceMatcherConfig } from '../core/reference-matcher';

export interface Settings {
  schemaVersion:number; quranProvider:string; tanzilQuranText:TanzilQuranTextId; hadithProvider:string; quranLanguage:string; quranTranslation:string;
  hadithLanguage:string; hadithTranslation:string; tafsirProvider:string; tafsirId:string; tafsirLanguage:string;
  quranWebsite:QuranWebsite; hadithLinkDestination:HadithLinkDestination; customQuranUrl:string;
  formatting:FormattingConfig; replacementRules:ReplacementRule[];
  blessingNormalization:boolean; cacheEnabled:boolean; debugMode:boolean; accessKeysEnabled:boolean; copyBehavior:CopyBehavior; previewScrollNavigation:boolean; previewScrollTop:boolean; previewScrollBottom:boolean; previewScrollMaintainRange:boolean;
  promptHadithBookDownload:boolean; smartDownloadDatabases:boolean; offlineLanguageFilter:string;
  romanEnglish:boolean; raNormalization:boolean; textConversionsEnabled:boolean;
  quickLensEnabled:boolean; quickLensHoverPreview:boolean; quickLensModifier:QuickLensModifier; quickLensAction:QuickLensAction; quickLensStyle:QuickLensStyle;
  referenceMatcher:ReferenceMatcherConfig;
  quranFetchLimit:number; hadithFetchLimit:number;
  /** Minutes of inactivity after which unused installed books are unloaded; 0 disables. */
  idleUnloadMinutes:number;
  tafsirFetchLimit:number; commandVisibility:CommandVisibility;
  lastQuranOptions:OutputOptions; lastHadithOptions:OutputOptions;
  lastAllInOneTab:'quran'|'hadith'; lastAllInOneSurah:number; lastAllInOneAyah:string; lastAllInOneBook:string; lastAllInOneReference:string;
}

const BASE_OPTIONS: OutputOptions = {
  arabic:true, english:true, grading:false, link:true, quranRangeBase:'line-by-line', quranLineByLineAlternate:false, quranLineByLineNumbering:false,
  quranMergeMushafLike:false, quranMergeNumbering:'both', quranTableNumbering:'off', quranFootnotes:false, tafsir:false, hadithSeparateIsnad:true, debugText:true,
};
export const DEFAULT_QURAN_OPTIONS: OutputOptions = { ...BASE_OPTIONS };
export const DEFAULT_HADITH_OPTIONS: OutputOptions = { ...BASE_OPTIONS, grading:true };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function mergeReplacementRules(raw: unknown, legacyRabbConversion?: boolean): ReplacementRule[] {
  const source = Array.isArray(raw) ? raw : [], defaults = structuredClone(DEFAULT_REPLACEMENT_RULES), byId = new Map<string, ReplacementRule>();
  for (const rule of source) {
    if (!isRecord(rule)) continue;
    const value = rule;
    if (typeof value.id !== 'string' || !value.id.trim() || typeof value.from !== 'string' || typeof value.to !== 'string') continue;
    // Discard blank custom placeholders left by unsaved Add-conversion drafts in older builds.
    if (value.id.startsWith('custom-') && (!value.from.trim() || !value.to.trim())) continue;
    const base = defaults.find(item => item.id === value.id);
    const title = typeof value.title === 'string'
      ? value.title
      : (base?.title ?? (typeof value.description === 'string' ? value.description : 'Custom replacement'));
    const description = typeof value.description === 'string' ? value.description : (base?.description ?? '');
    byId.set(value.id, {
      id: value.id, language: 'en', title, description,
      from: value.from, to: value.to,
      enabled: typeof value.enabled === 'boolean' ? value.enabled : (base?.enabled ?? true),
      caseSensitive: false,
    });
  }
  byId.delete('ayat-to-ayah');
  for (const rule of defaults) if (!byId.has(rule.id)) byId.set(rule.id, rule);
  const lord = byId.get('lord-to-rabb');
  if (lord && typeof legacyRabbConversion === 'boolean') lord.enabled = legacyRabbConversion;
  // Upgrade only the old default plural output so customized replacements are untouched.
  const verses = byId.get('verses-to-ayat');
  if (verses && verses.to === 'Ayah') verses.to = 'Ayaat';
  return [...byId.values()];
}

export const DEFAULT_SETTINGS: Settings = {
  schemaVersion:20, quranProvider:'tanzil', tanzilQuranText:DEFAULT_TANZIL_QURAN_TEXT, hadithProvider:'hadith-api',
  quranLanguage:'en', quranTranslation:'en.hilali', hadithLanguage:'en', hadithTranslation:'eng',
  tafsirProvider:'tafsir-spa5k', tafsirId:'en-tafisr-ibn-kathir', tafsirLanguage:'en',
  quranWebsite:'quran-unlocked', hadithLinkDestination:'provider', customQuranUrl:'https://www.myquranwebsite.com/$surah/$ayah-$ayahlast',
  formatting:{...DEFAULT_FORMATTING,showLink:true,quranAyahOpen:'{',quranAyahClose:'}',quranAyahStyle:'curly',callout:'quote',customCalloutType:''},
  replacementRules:DEFAULT_REPLACEMENT_RULES.map(x=>({...x})),
  blessingNormalization:true, cacheEnabled:true, debugMode:false, accessKeysEnabled:true, copyBehavior:DEFAULT_COPY_BEHAVIOR, previewScrollNavigation:false, previewScrollTop:true, previewScrollBottom:false, previewScrollMaintainRange:false, romanEnglish:true, raNormalization:false, textConversionsEnabled:true,
  quickLensEnabled:true, quickLensHoverPreview:true, quickLensModifier:DEFAULT_QUICK_LENS_MODIFIER, quickLensAction:DEFAULT_QUICK_LENS_ACTION, quickLensStyle:{...DEFAULT_QUICK_LENS_STYLE},
  // Lazily normalized so loading the plugin does not compile the full alias table.
  get referenceMatcher(){ return getDefaultReferenceMatcherConfig(); },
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

/** Lossless mapping from a legacy flat mode to base + sub-settings; old merged modes read the `arabicAyahNumbers` global. */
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
  const rawSource=isRecord(raw) ? raw as (Partial<OutputOptions> & {quranMergeAyahs?:boolean;quranRangeMode?:unknown;hadithMarkSanad?:unknown}) : {};
  const legacyRangeMode=rawSource.quranRangeMode, legacyMergeAyahs=rawSource.quranMergeAyahs;
  const legacyMode:LegacyQuranRangeMode|undefined =
    (LEGACY_QURAN_RANGE_MODES as readonly unknown[]).includes(legacyRangeMode) ? legacyRangeMode as LegacyQuranRangeMode
    : legacyMergeAyahs === true ? 'merged' : undefined;
  // A still-present legacy flat mode wins over the new fields for its own base.
  const migrated = legacyMode ? migrateLegacyRangeMode(legacyMode, arabicAyahNumbers) : {};
  const pick = <T extends string>(value:unknown, allowed:readonly T[], fallback:T):T => allowed.includes(value as T) ? value as T : fallback;
  const bool = (value:unknown,fallback:boolean):boolean => typeof value==='boolean' ? value : fallback;
  return {
    arabic:bool(rawSource.arabic, defaults.arabic),
    english:bool(rawSource.english, defaults.english),
    grading:bool(rawSource.grading, defaults.grading),
    link:bool(rawSource.link, defaults.link),
    quranRangeBase:migrated.quranRangeBase ?? pick(rawSource.quranRangeBase,QURAN_RANGE_BASES,defaults.quranRangeBase),
    quranLineByLineAlternate:migrated.quranLineByLineAlternate ?? bool(rawSource.quranLineByLineAlternate, defaults.quranLineByLineAlternate),
    quranLineByLineNumbering:migrated.quranLineByLineNumbering ?? bool(rawSource.quranLineByLineNumbering, defaults.quranLineByLineNumbering),
    quranMergeMushafLike:migrated.quranMergeMushafLike ?? bool(rawSource.quranMergeMushafLike, defaults.quranMergeMushafLike),
    quranMergeNumbering:migrated.quranMergeNumbering ?? pick(rawSource.quranMergeNumbering,QURAN_MERGE_NUMBERINGS,defaults.quranMergeNumbering),
    quranTableNumbering:migrated.quranTableNumbering ?? pick(rawSource.quranTableNumbering,QURAN_TABLE_NUMBERINGS,defaults.quranTableNumbering),
    quranFootnotes:bool(rawSource.quranFootnotes, defaults.quranFootnotes),
    tafsir:bool(rawSource.tafsir, defaults.tafsir),
    hadithSeparateIsnad:bool(rawSource.hadithSeparateIsnad, defaults.hadithSeparateIsnad),
    debugText:bool(rawSource.debugText, defaults.debugText),
  };
}

// Bound fetch limits so malformed settings cannot request an unbounded payload.
export const MAX_FETCH_LIMIT = 500;
/** Upper bound for the idle-unload setting: one day. 0 disables auto-unload. */
export const MAX_IDLE_UNLOAD_MINUTES = 1440;

const QURAN_WEBSITE_IDS = new Set<string>([...Object.keys(QURAN_WEBSITES), 'custom']);
const CALLOUT_STYLES = new Set(['none','quote','note','abstract','info','todo','tip','success','question','warning','failure','danger','bug','example','cite','custom']);
const BRACKET_STYLES = new Set(['angle','square','round','curly','heavyAngle','ceiling','floor','heavyAngleAlt','lenticular','custom']);
type BracketStyle = NonNullable<FormattingConfig['quranAyahStyle']>;
const nonBlank = (value:unknown, fallback:string):string => typeof value==='string' && value.trim() ? value : fallback;
const boolOr = (value:unknown, fallback:boolean):boolean => typeof value==='boolean' ? value : fallback;
const normalizeFetchLimit = (value:unknown, fallback:number):number =>
  typeof value==='number' && Number.isInteger(value) && value>0 ? Math.min(value,MAX_FETCH_LIMIT) : fallback;
const normalizeIdleUnloadMinutes = (value:unknown, fallback:number):number =>
  typeof value==='number' && Number.isFinite(value) && value>=0 ? Math.min(value,MAX_IDLE_UNLOAD_MINUTES) : fallback;
const normalizeOfflineLanguageFilter = (value:unknown):string => {
  if (typeof value!=='string') return 'all';
  const trimmed=value.trim();
  if (!trimmed) return 'all';
  if (trimmed.toLowerCase()==='all') return 'all';
  return sanitizeLanguageCode(trimmed) ?? 'all';
};

function normalizeFormatting(raw: unknown): FormattingConfig {
  const source = isRecord(raw) ? raw : {};
  const textOr = (value: unknown, fallback: string): string => typeof value === 'string' ? value : fallback;
  const calloutOr = (value: unknown, fallback: FormattingConfig['callout']): FormattingConfig['callout'] =>
    typeof value === 'string' && CALLOUT_STYLES.has(value) ? value as FormattingConfig['callout'] : fallback;
  const bracketOr = (value: unknown, fallback: BracketStyle): BracketStyle =>
    typeof value === 'string' && BRACKET_STYLES.has(value) ? value as BracketStyle : fallback;
  const normalized: FormattingConfig = {
    entirePrefix: textOr(source.entirePrefix, DEFAULT_FORMATTING.entirePrefix),
    entireSuffix: textOr(source.entireSuffix, DEFAULT_FORMATTING.entireSuffix),
    linePrefix: textOr(source.linePrefix, DEFAULT_FORMATTING.linePrefix),
    lineSuffix: textOr(source.lineSuffix, DEFAULT_FORMATTING.lineSuffix),
    arabicOpen: textOr(source.arabicOpen, DEFAULT_FORMATTING.arabicOpen),
    arabicClose: textOr(source.arabicClose, DEFAULT_FORMATTING.arabicClose),
    englishOpen: textOr(source.englishOpen, DEFAULT_FORMATTING.englishOpen),
    englishClose: textOr(source.englishClose, DEFAULT_FORMATTING.englishClose),
    hadithOpen: textOr(source.hadithOpen, DEFAULT_FORMATTING.hadithOpen),
    hadithClose: textOr(source.hadithClose, DEFAULT_FORMATTING.hadithClose),
    callout: calloutOr(source.callout, DEFAULT_FORMATTING.callout),
    customCalloutType: textOr(source.customCalloutType, DEFAULT_FORMATTING.customCalloutType),
    footnoteCallout: calloutOr(source.footnoteCallout, DEFAULT_FORMATTING.footnoteCallout),
    footnoteCustomCalloutType: textOr(source.footnoteCustomCalloutType, DEFAULT_FORMATTING.footnoteCustomCalloutType),
    tafsirCallout: calloutOr(source.tafsirCallout, DEFAULT_FORMATTING.tafsirCallout),
    tafsirCustomCalloutType: textOr(source.tafsirCustomCalloutType, DEFAULT_FORMATTING.tafsirCustomCalloutType),
    showLink: boolOr(source.showLink, DEFAULT_FORMATTING.showLink),
    ayahNumberOpen: textOr(source.ayahNumberOpen, DEFAULT_FORMATTING.ayahNumberOpen),
    ayahNumberClose: textOr(source.ayahNumberClose, DEFAULT_FORMATTING.ayahNumberClose),
    arabicAyahNumbers: boolOr(source.arabicAyahNumbers, DEFAULT_FORMATTING.arabicAyahNumbers),
    ...(typeof source.ayahNumberStyle === 'string' && BRACKET_STYLES.has(source.ayahNumberStyle)
      ? { ayahNumberStyle: source.ayahNumberStyle as BracketStyle } : {}),
    quranAyahOpen: textOr(source.quranAyahOpen, DEFAULT_FORMATTING.quranAyahOpen),
    quranAyahClose: textOr(source.quranAyahClose, DEFAULT_FORMATTING.quranAyahClose),
    quranAyahStyle: bracketOr(source.quranAyahStyle, DEFAULT_FORMATTING.quranAyahStyle ?? 'curly'),
    codeSyntaxMode: source.codeSyntaxMode === 'replace' || source.codeSyntaxMode === 'remove' || source.codeSyntaxMode === 'none'
      ? source.codeSyntaxMode : DEFAULT_FORMATTING.codeSyntaxMode,
    traditionalHadithTerms: boolOr(source.traditionalHadithTerms, DEFAULT_FORMATTING.traditionalHadithTerms),
  };
  return normalized;
}

// Migration is a pure compatibility transform. Do not perform network/filesystem work here.
/** Convert persisted plugin data into the current settings schema. */
export function migrateSettings(raw:unknown):Settings {
  if(!isRecord(raw)) return structuredClone(DEFAULT_SETTINGS);
  const rawSource=raw as Partial<Settings> & {schemaVersion?:number;arabicEnabled?:boolean;englishEnabled?:boolean;hadithGradingEnabled?:boolean;linkInsertion?:boolean;quranMergeAyahs?:boolean;quranRangeMode?:string;rabbConversion?:boolean;romanEnglish?:boolean;romanEnglishAyat?:boolean;disableAllTextConversions?:boolean;accessKeysInAllInOneEnabled?:boolean;};
  const {arabicEnabled:_arabicEnabled,englishEnabled:_englishEnabled,hadithGradingEnabled:_hadithGradingEnabled,linkInsertion:_linkInsertion,rabbConversion:_legacyRabbConversion,romanEnglish:_sourceRomanEnglish,romanEnglishAyat:_legacyRomanEnglishAyat,disableAllTextConversions:_legacyDisableAllTextConversions,accessKeysInAllInOneEnabled:_removedAccessKeysInAllInOne, ...source}=rawSource;
  const schemaVersion = typeof source.schemaVersion === 'number' && Number.isFinite(source.schemaVersion) ? source.schemaVersion : undefined;
  const legacyApiHadithDefault=schemaVersion !== undefined && schemaVersion < 8 && source.hadithProvider === 'hadith-api';
  const removedHadithProvider=source.hadithProvider === 'kafela' || source.hadithProvider === 'sahih-al-bukhari' || source.hadithProvider === 'hadith-json' || source.hadithProvider === 'hadith-datasets';
  const removedTafsirProvider=source.tafsirProvider === 'tafsir-quranpedia', legacyProviderDefaults=schemaVersion !== undefined && schemaVersion < 11;
  const legacyQuran={...DEFAULT_QURAN_OPTIONS, arabic:boolOr(_arabicEnabled, DEFAULT_QURAN_OPTIONS.arabic), english:boolOr(_englishEnabled, DEFAULT_QURAN_OPTIONS.english), link:boolOr(_linkInsertion, DEFAULT_QURAN_OPTIONS.link)};
  const legacyHadith={...DEFAULT_HADITH_OPTIONS, arabic:boolOr(_arabicEnabled, DEFAULT_HADITH_OPTIONS.arabic), english:boolOr(_englishEnabled, DEFAULT_HADITH_OPTIONS.english), grading:boolOr(_hadithGradingEnabled, DEFAULT_HADITH_OPTIONS.grading), link:boolOr(_linkInsertion, DEFAULT_HADITH_OPTIONS.link)};
  const sourceCommandVisibility = isRecord(source.commandVisibility) ? source.commandVisibility : undefined;
  const normalizedCommandVisibility: Record<string, boolean> = {};
  if (sourceCommandVisibility) {
    for (const [key, value] of Object.entries(sourceCommandVisibility)) if (typeof value === 'boolean') normalizedCommandVisibility[key] = value;
  }
  if (typeof normalizedCommandVisibility['insert-quran'] === 'boolean' && typeof normalizedCommandVisibility['fetch-quran'] !== 'boolean') normalizedCommandVisibility['fetch-quran']=normalizedCommandVisibility['insert-quran'];
  if (typeof normalizedCommandVisibility['insert-hadith'] === 'boolean' && typeof normalizedCommandVisibility['fetch-hadith'] !== 'boolean') normalizedCommandVisibility['fetch-hadith']=normalizedCommandVisibility['insert-hadith'];
  if (typeof normalizedCommandVisibility['disable-all-text-conversions'] === 'boolean' && typeof normalizedCommandVisibility['toggle-text-conversions'] !== 'boolean') normalizedCommandVisibility['toggle-text-conversions']=normalizedCommandVisibility['disable-all-text-conversions'];
  delete normalizedCommandVisibility['insert-quran']; delete normalizedCommandVisibility['insert-hadith']; delete normalizedCommandVisibility['disable-all-text-conversions'];
  const knownDefaults = defaultCommandVisibility(), isPreV13Settings = schemaVersion === undefined || schemaVersion < 13;
  const allLegacyCommandsWereEnabled = isPreV13Settings && !!sourceCommandVisibility && Object.keys(knownDefaults).every(id => normalizedCommandVisibility[id] === true);
  const migratedCommandVisibility = { ...knownDefaults };
  if (!allLegacyCommandsWereEnabled) {
    for (const id of Object.keys(knownDefaults) as Array<keyof typeof knownDefaults>) {
      const value = normalizedCommandVisibility[id];
      if (typeof value === 'boolean') migratedCommandVisibility[id] = value;
    }
  }
  // 1.9.0 exposes every command by default; a one-time schema bump reveals formerly hidden commands.
  if (schemaVersion === undefined || schemaVersion < 19) for (const id of COMMANDS_ENABLED_IN_V19) migratedCommandVisibility[id] = true;
  // Legacy merged modes encode their Arabic-block digits in this global.
  const normalizedFormatting=normalizeFormatting(source.formatting), arabicAyahNumbers=Boolean(normalizedFormatting.arabicAyahNumbers);
  const quranWebsite = typeof source.quranWebsite === 'string' && QURAN_WEBSITE_IDS.has(source.quranWebsite) ? source.quranWebsite : DEFAULT_SETTINGS.quranWebsite;
  const customQuranUrl = typeof source.customQuranUrl === 'string' && source.customQuranUrl.trim() && source.customQuranUrl.includes('$surah')
    ? source.customQuranUrl : DEFAULT_SETTINGS.customQuranUrl;
  const hadithLinkDestination:HadithLinkDestination = source.hadithLinkDestination === 'provider' || source.hadithLinkDestination === 'sunnah' || source.hadithLinkDestination === 'hadithhub' ? source.hadithLinkDestination : DEFAULT_SETTINGS.hadithLinkDestination;
  const quranProvider = legacyProviderDefaults && source.quranProvider==='quran-unlocked' ? DEFAULT_SETTINGS.quranProvider : nonBlank(source.quranProvider, DEFAULT_SETTINGS.quranProvider);
  const hadithProvider = removedHadithProvider ? DEFAULT_SETTINGS.hadithProvider : nonBlank(source.hadithProvider, DEFAULT_SETTINGS.hadithProvider);
  const hadithLanguage = legacyApiHadithDefault || removedHadithProvider ? 'en' : nonBlank(source.hadithLanguage, 'en');
  const hadithTranslation = legacyApiHadithDefault || removedHadithProvider ? 'eng' : nonBlank(source.hadithTranslation, 'eng');
  const lastSurah = typeof source.lastAllInOneSurah==='number' && Number.isInteger(source.lastAllInOneSurah) && source.lastAllInOneSurah>=1 && source.lastAllInOneSurah<=114 ? source.lastAllInOneSurah : 1;
  const rawQuickLensModifier:unknown=source.quickLensModifier;
  const normalizedQuickLensModifier = rawQuickLensModifier === 'ctrl+alt' ? 'alt+ctrl' : rawQuickLensModifier;
  const quickLensModifier = isQuickLensModifier(normalizedQuickLensModifier) ? normalizedQuickLensModifier : DEFAULT_QUICK_LENS_MODIFIER;
  const textConversionsEnabled = typeof source.textConversionsEnabled === 'boolean' ? source.textConversionsEnabled
    : typeof _legacyDisableAllTextConversions === 'boolean' ? !_legacyDisableAllTextConversions : DEFAULT_SETTINGS.textConversionsEnabled;
  const romanEnglish = typeof _sourceRomanEnglish === 'boolean' ? _sourceRomanEnglish
    : typeof _legacyRomanEnglishAyat === 'boolean' ? _legacyRomanEnglishAyat : DEFAULT_SETTINGS.romanEnglish;
  return {
    schemaVersion:20, quranProvider, tanzilQuranText:isTanzilQuranTextId(source.tanzilQuranText) ? source.tanzilQuranText : DEFAULT_TANZIL_QURAN_TEXT, quranWebsite, customQuranUrl, hadithProvider, hadithLinkDestination,
    replacementRules:mergeReplacementRules(source.replacementRules, _legacyRabbConversion), formatting:normalizedFormatting,
    quranLanguage:nonBlank(source.quranLanguage,'en'), quranTranslation:nonBlank(source.quranTranslation,DEFAULT_SETTINGS.quranTranslation), hadithLanguage, hadithTranslation,
    tafsirProvider:removedTafsirProvider ? DEFAULT_SETTINGS.tafsirProvider : nonBlank(source.tafsirProvider,DEFAULT_SETTINGS.tafsirProvider),
    tafsirId:removedTafsirProvider ? DEFAULT_SETTINGS.tafsirId : nonBlank(source.tafsirId,DEFAULT_SETTINGS.tafsirId),
    tafsirLanguage:removedTafsirProvider ? DEFAULT_SETTINGS.tafsirLanguage : nonBlank(source.tafsirLanguage,DEFAULT_SETTINGS.tafsirLanguage),
    accessKeysEnabled:boolOr(source.accessKeysEnabled,DEFAULT_SETTINGS.accessKeysEnabled), copyBehavior:isCopyBehavior(source.copyBehavior) ? source.copyBehavior : DEFAULT_SETTINGS.copyBehavior, previewScrollNavigation:boolOr(source.previewScrollNavigation,false), previewScrollTop:boolOr(source.previewScrollTop,true), previewScrollBottom:boolOr(source.previewScrollBottom,false), previewScrollMaintainRange:boolOr(source.previewScrollMaintainRange,false), debugMode:boolOr(source.debugMode,false), cacheEnabled:boolOr(source.cacheEnabled,DEFAULT_SETTINGS.cacheEnabled),
    blessingNormalization:boolOr(source.blessingNormalization,DEFAULT_SETTINGS.blessingNormalization),
    promptHadithBookDownload:boolOr(source.promptHadithBookDownload,DEFAULT_SETTINGS.promptHadithBookDownload),
    smartDownloadDatabases:boolOr(source.smartDownloadDatabases,DEFAULT_SETTINGS.smartDownloadDatabases),
    offlineLanguageFilter:normalizeOfflineLanguageFilter(source.offlineLanguageFilter),
    romanEnglish,
    raNormalization:boolOr(source.raNormalization,false), textConversionsEnabled,
    quickLensEnabled:boolOr(source.quickLensEnabled,true), quickLensHoverPreview:boolOr(source.quickLensHoverPreview,true), quickLensModifier, quickLensAction:isQuickLensAction(source.quickLensAction) ? source.quickLensAction : DEFAULT_QUICK_LENS_ACTION, quickLensStyle:normalizeQuickLensStyle(source.quickLensStyle),
    referenceMatcher:restoreReferenceMatcherConfig(source.referenceMatcher) ?? getDefaultReferenceMatcherConfig(),
    quranFetchLimit:normalizeFetchLimit(source.quranFetchLimit,DEFAULT_SETTINGS.quranFetchLimit),
    hadithFetchLimit:normalizeFetchLimit(source.hadithFetchLimit,DEFAULT_SETTINGS.hadithFetchLimit),
    idleUnloadMinutes:normalizeIdleUnloadMinutes(source.idleUnloadMinutes,DEFAULT_SETTINGS.idleUnloadMinutes),
    tafsirFetchLimit:normalizeFetchLimit(source.tafsirFetchLimit,DEFAULT_SETTINGS.tafsirFetchLimit), commandVisibility:migratedCommandVisibility,
    lastQuranOptions:normalizeOptions(source.lastQuranOptions,legacyQuran,arabicAyahNumbers), lastHadithOptions:normalizeOptions(source.lastHadithOptions,legacyHadith,arabicAyahNumbers),
    lastAllInOneTab:source.lastAllInOneTab==='hadith'?'hadith':'quran', lastAllInOneSurah:lastSurah,
    lastAllInOneAyah:nonBlank(source.lastAllInOneAyah,'1'), lastAllInOneBook:typeof source.lastAllInOneBook==='string'?source.lastAllInOneBook:'',
    lastAllInOneReference:nonBlank(source.lastAllInOneReference,'1'),
  };
}
