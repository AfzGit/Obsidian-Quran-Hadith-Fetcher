import { Editor, MarkdownView, Modal, Notice, Platform, Plugin } from 'obsidian';
import { ObsidianHttpClient } from './core/http';
import { OperationManager } from './core/operation';
import { mapWithConcurrency } from './core/fetch';
import { withTimeout } from './core/timeout';
import { errorToNotice, AppError, isInternetUnavailable } from './core/errors';
import { formatHealthReport } from './core/health';
import { DEFAULT_FORMATTING, formatHadith, formatHadithRange, formatQuran } from './core/formatting';
import { debugLog, debugSourceLines, prependDebugCallout as formatDebugCallout, setDebugLoggingEnabled, type DebugSourceStatus } from './core/debug';
import type { FetchSourceEvent } from './domain/provider';
import { normalizeBlessing, normalizeStandaloneRa, transformFetchedEnglishText, transformFetchedArabicText, transformFetchedHadithGrades } from './core/normalization';
import { buildHadithSourceUrl, hadithLinkDestinationForReference, makeQuranUrl, validateTemplate } from './core/url';
import { fetchHadithReferencesWithMisses, expandHadithReferences, assertHadithFetchLimit, countHadithReferences, type HadithFetchOutcome } from './core/hadith-references';
import { formatHadithFailureCallout, formatHadithFetchPlaceholder, formatMissingHadithCallouts } from './core/hadith-errors';
import { parseHadithReferences, parseQuranReference } from './parsing/references';
import { hadithNavigationStep, hadithReferenceLabel, quranNavigationStep, quranReferenceLabel } from './core/reference-navigation';
import { AYAH_COUNTS, validateHadithReference, validateQuranReference } from './parsing/validation';
import { ProviderRegistry } from './providers/registry';
import { QuranUnlockedProvider } from './providers/quran-unlocked/provider';
import { AlQuranCloudProvider } from './providers/alquran-cloud/provider';
import { HadithUnlockedProvider } from './providers/hadith-unlocked/provider';
import { HadithApiProvider } from './providers/hadith-api/provider';
import { QuranApiProvider } from './providers/quran-api/provider';
import { QuranProjectProvider } from './providers/quran-project/provider';
import { UmmahApiQuranProvider } from './providers/ummahapi/provider';
import { QuranpediaProvider } from './providers/quranpedia/provider';
import { QuranEncProvider } from './providers/quranenc/provider';
import { HadithJsonProvider } from './providers/hadith-json/provider';
import { HadithDatasetsProvider } from './providers/hadith-datasets/provider';
import { SunnahComProvider, SUNNAHCOM_DATASET_DATE } from './providers/sunnahcom/provider';
import { HadithPagesProvider } from './providers/hadith-pages/provider';
import { Spa5kTafsirProvider } from './providers/tafsir-spa5k/provider';
import { UmmahApiTafsirProvider } from './providers/tafsir-ummahapi/provider';
import { ObsidianOfflineDatabaseStore } from './obsidian/offline-store';
import { offlineCacheBudget } from './core/offline-cache';
import { ProviderFairCacheStore } from './core/cache';
import { ObsidianOfflineCatalogStore } from './obsidian/offline-catalog-store';
import { DataManifestError, isPublishedOfflineDataset, loadDataManifest } from './core/data-manifest';
import { findHadithOfflineDefinition } from './core/offline-filter';
import { offlineFetchLimitMessage, quranOfflineRequirements, tafsirOfflineRequirement } from './core/offline-requirements';
import {
  catalogDefinitionsFromManifest,
  isCachedOfflineCatalogFresh,
  mergeOfflineCatalog,
} from './core/offline-catalog-cache';
import { downloadDomain, downloadProgressTitle, installSuccessMessage, shouldOfferOfflineBookDownload } from './core/offline-feedback';
import { findSmartDownloadDefinition, shouldSmartDownloadDatabases } from './core/smart-download';
import { ObsidianPersistentJsonStore } from './obsidian/persistent-json-store';
import { migrateSettings, MAX_FETCH_LIMIT, type Settings } from './settings/model';
import { AllInOneModal, ChoiceModal, CollectionModal, CommandVisibilityModal, InputModal, OptionsModal, PreviewModal, QuranSurahModal, OfflineDatabaseModal, OfflineCollectionPromptModal, MissingHadithBookPromptModal, createOfflineProgressNotice, type FetchProgressReporter, type PreviewNavigation, type PreviewTarget } from './obsidian/modals';
import { ALL_IN_ONE_VIEW_TYPE, AllInOneView, type AllInOneViewHost, type AllInOneViewState } from './obsidian/all-in-one-view';
import { SURAH_NAMES } from './core/quran';
import { groupTafsirDefinitions, preferredTafsirDefinition } from './core/tafsir';
import { QURAN_WEBSITES } from './core/url';
import { COMMAND_DEFINITIONS, type CommandId } from './core/commands';
import { languageName, sanitizeLanguageCode } from './core/languages';
import { FetcherSettingTab } from './obsidian/settings-tab';
import { setAccessKeysEnabled, resetAccessKeysEnabled } from './obsidian/access-keys';
import type { Ayah, CollectionDefinition, HadithReference, HadithResult, OutputOptions, QuranReference, QuranResult, TafsirDefinition, TranslationDefinition } from './domain/models';
import type { OfflineCatalogInfo, OfflineDatabaseDefinition, InstalledOfflineDatabase, OfflineInstallProgress } from './domain/offline';
import { OfflineDatabaseRequiredError } from './domain/offline';

interface HadithDebugItem {
  index:number;
  label:string;
  source:string;
  error?:unknown;
}

function clampQuranReference(reference:QuranReference):QuranReference {
  const max=AYAH_COUNTS[reference.surah-1] ?? 1;
  let start=Math.min(Math.max(1,reference.startAyah),max);
  let end=Math.min(Math.max(1,reference.endAyah),max);
  if(start>end){
    if(reference.startAyah>max){start=max;end=max;}
    else {start=1;end=1;}
  }
  return {...reference,startAyah:start,endAyah:end};
}

function clampHadithReferences(references:readonly HadithReference[]):HadithReference[] {
  return references.map(reference=>{
    const clamp=(value:HadithReference['hadithNumber']):HadithReference['hadithNumber']=>{
      if(typeof value==='number') return Math.max(1,value);
      const numeric=Number(value);
      return Number.isInteger(numeric)?Math.max(1,numeric):value;
    };
    const hadithNumber=clamp(reference.hadithNumber);
    if(reference.endHadithNumber===undefined) return {...reference,hadithNumber};
    let endHadithNumber=clamp(reference.endHadithNumber);
    if(typeof hadithNumber==='number'&&typeof endHadithNumber==='number'&&endHadithNumber<hadithNumber) endHadithNumber=hadithNumber;
    return {...reference,hadithNumber,...(endHadithNumber===hadithNumber?{}:{endHadithNumber})};
  });
}

function quranRangeLength(reference:QuranReference):number {
  return Math.max(1,reference.endAyah-reference.startAyah+1);
}

function shiftQuranReference(reference:QuranReference,direction:-1|1,distance=1):QuranReference {
  const length=quranRangeLength(reference);
  const start=Math.max(1,reference.startAyah+direction*distance);
  return {...reference,startAyah:start,endAyah:start+length-1};
}

function resizeQuranReference(reference:QuranReference,direction:-1|1,distance=1):QuranReference {
  if(reference.startAyah===reference.endAyah) {
    return direction>0 ? {...reference,endAyah:reference.startAyah+distance} : reference;
  }
  return {...reference,endAyah:Math.max(reference.startAyah,reference.endAyah+direction*distance)};
}

function shiftHadithNumber(value:HadithReference['hadithNumber'],direction:-1|1,distance=1):HadithReference['hadithNumber'] {
  if(typeof value==='number') return Math.max(1,value+direction*distance);
  const numeric=Number(value);
  return Number.isInteger(numeric) ? Math.max(1,numeric+direction*distance) : value;
}

function shiftHadithReferences(references:readonly HadithReference[],direction:-1|1,distance=1):HadithReference[] {
  const shifted=references.map(reference=>({...reference}));
  if(!shifted.length) return shifted;
  const index=direction>0 ? shifted.length-1 : 0;
  const target=shifted[index]!;
  const isRange=target.endHadithNumber!==undefined && target.endHadithNumber!==target.hadithNumber;
  if(isRange && typeof target.hadithNumber==='number' && typeof target.endHadithNumber==='number'){
    const length=target.endHadithNumber-target.hadithNumber+1;
    const start=Math.max(1,target.hadithNumber+direction*distance);
    target.hadithNumber=start;
    target.endHadithNumber=start+length-1;
    return shifted;
  }
  target.hadithNumber=shiftHadithNumber(target.hadithNumber,direction,distance);
  delete target.endHadithNumber;
  return shifted;
}

function resizeHadithReferences(references:readonly HadithReference[],direction:-1|1,distance=1):HadithReference[] {
  if(references.length!==1) return references.map(reference=>({...reference}));
  const target={...references[0]!};
  if(typeof target.hadithNumber==='number'){
    if(typeof target.endHadithNumber!=='number'){
      if(direction>0) target.endHadithNumber=target.hadithNumber+distance;
    } else {
      const end=target.endHadithNumber+direction*distance;
      if(end<=target.hadithNumber) delete target.endHadithNumber;
      else target.endHadithNumber=end;
    }
  }
  return [target];
}

function shiftHadithValue(value:HadithReference['hadithNumber'],direction:-1|1,distance:number):HadithReference['hadithNumber'] {
  if(typeof value==='number') return Math.max(1,value+direction*distance);
  const match=/^(\d+)([a-z]*)$/iu.exec(value);
  if(!match) return value;
  return `${Math.max(1,Number(match[1])+direction*distance)}${match[2]}`;
}

/**
 * Move every selected Hadith reference together while preserving each range's
 * length. This backs the preview's right-click Previous/Next action, where a
 * 2:2-4-style selection should become 2:1-3 or 2:3-5 instead of jumping a whole
 * page.
 */
function shiftHadithSelection(references:readonly HadithReference[],direction:-1|1,distance=1):HadithReference[] {
  return references.map(reference=>{
    const hadithNumber=shiftHadithValue(reference.hadithNumber,direction,distance);
    const shifted:HadithReference={...reference,hadithNumber};
    if(typeof reference.endHadithNumber==='number'&&typeof reference.hadithNumber==='number'&&typeof hadithNumber==='number'){
      const length=reference.endHadithNumber-reference.hadithNumber+1;
      if(length>1) shifted.endHadithNumber=hadithNumber+length-1;
      else delete shifted.endHadithNumber;
    }
    return shifted;
  });
}

function translationDisplayLabel(translation:TranslationDefinition|undefined,fallbackId:string):string {
  if(!translation) return fallbackId;
  return translation.author ? `${translation.name} — ${translation.author}` : translation.name;
}

function applyDefaultHadithGrading(result:HadithResult):HadithResult {
  if (
    result.grades.length === 0 &&
    (result.reference.collectionId.toLocaleLowerCase('en-US') === 'bukhari' || result.reference.collectionId.toLocaleLowerCase('en-US') === 'muslim')
  ) {
    return {...result,grades:[{id:'default-sahih',text:'Sahih'}]};
  }
  return result;
}

function createNormalizers(pluginSettings: Settings) {
  const options = {
    textConversionsEnabled: pluginSettings.textConversionsEnabled,
    blessingNormalization: pluginSettings.blessingNormalization,
    raNormalization: pluginSettings.raNormalization,
    romanEnglish: pluginSettings.romanEnglish,
    codeSyntaxMode: pluginSettings.formatting.codeSyntaxMode,
    replacementRules: pluginSettings.replacementRules,
  } as const;
  const normalizeEnglish = (text: string) => transformFetchedEnglishText(text, options);
  const normalizeArabic = (text: string) => transformFetchedArabicText(text, options);
  const normalizeGrades = <T extends {text:string; author?:string}>(grades:readonly T[]) => transformFetchedHadithGrades(grades, options);
  return { normalizeEnglish, normalizeArabic, normalizeGrades };
}

export default class QuranHadithFetcherPlugin extends Plugin {
  declare pluginSettings: Settings;
  private readonly registry = new ProviderRegistry();
  private readonly operations = new OperationManager();
  private readonly pendingCommands = new Set<CommandId>();
  private readonly commandModals = new Map<string, Modal>();
  private readonly http = new ObsidianHttpClient();
  private offlineStore!: ObsidianOfflineDatabaseStore;
  private offlineCatalogStore!: ObsidianOfflineCatalogStore;
  private hadithJsonBookCache!: ObsidianPersistentJsonStore;
  private hadithDatasetBookCache!: ObsidianPersistentJsonStore;
  /** The last Markdown editor keeps insert-from-tab working while the fetcher tab is focused. */
  private lastActiveEditor:Editor|null=null;
  /** Serialize settings writes so rapid UI changes cannot race saveData(). */
  private settingsSaveQueue:Promise<void>=Promise.resolve();
  /** Coalesce high-frequency UI state writes into one persisted snapshot. */
  private settingsSaveTimer:number|null=null;
  /** Shared signal for operations that are not tied to a user cancel action. */
  private readonly ambientController=new AbortController();
  /** Loading-state reporter for the currently open Output Options modal, if any. */
  private activeFetchProgress?:FetchProgressReporter;
  /** Only the newest Hadith preview fetch may replace preview sections. */
  private hadithFetchGeneration=0;
  /** Only the newest Tafsir provider selection may persist its book/language pair. */
  private tafsirProviderGeneration=0;
  /** Backoff for a failed Smart Download catalog request, so offline fetches stay fast. */
  private smartCatalogRetryAt=0;
  /** Per-database backoff after a failed install attempt. */
  private readonly smartInstallRetryAt=new Map<string,number>();
  /** Catalog definitions derived from the last catalog object read this session. */
  private offlineCatalogMemo:{source:unknown;definitions:OfflineDatabaseDefinition[]}|null=null;

  override async onload():Promise<void> {
    this.pluginSettings = migrateSettings(await this.loadData());
    setDebugLoggingEnabled(this.pluginSettings.debugMode);
    // Use the folder Obsidian assigned to this plugin rather than rebuilding it
    // from the vault config directory and plugin id.
    const pluginDir = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
    this.offlineStore = new ObsidianOfflineDatabaseStore(this.app, pluginDir, undefined, {
      cache: offlineCacheBudget(Platform.isMobile),
      cacheEnabled: () => this.pluginSettings.cacheEnabled,
      idleTtlMs: () => this.pluginSettings.idleUnloadMinutes * 60_000,
      idleMinEstimatedBytes: offlineCacheBudget(Platform.isMobile).idleMinEstimatedBytes,
    });
    this.offlineCatalogStore = new ObsidianOfflineCatalogStore(this.app, pluginDir);
    void this.offlineStore.recoverInterruptedInstalls().catch(error => {
      console.warn('[Quran Hadith Fetcher] Offline recovery failed; it will be retried when databases are listed.', error);
    });
    setAccessKeysEnabled(() => this.pluginSettings.accessKeysEnabled);
    this.hadithJsonBookCache = new ObsidianPersistentJsonStore(this.app, pluginDir, 'cache/hadith-json');
    this.hadithDatasetBookCache = new ObsidianPersistentJsonStore(this.app, pluginDir, 'cache/hadith-datasets');
    const resultCache = new ProviderFairCacheStore();
    const idleOptions = {
      idleMinutes: () => this.pluginSettings.idleUnloadMinutes,
      minEstimatedBytes: offlineCacheBudget(Platform.isMobile).idleMinEstimatedBytes,
    };
    this.registry.registerQuran(new QuranUnlockedProvider(this.http, () => this.pluginSettings.cacheEnabled, resultCache));
    this.registry.registerQuran(new AlQuranCloudProvider(this.http, () => this.pluginSettings.cacheEnabled, resultCache));
    this.registry.registerQuran(new QuranApiProvider(this.http, () => this.pluginSettings.cacheEnabled, this.offlineStore, resultCache));
    this.registry.registerQuran(new QuranProjectProvider(this.http, () => this.pluginSettings.cacheEnabled, this.offlineStore, resultCache));
    this.registry.registerQuran(new UmmahApiQuranProvider(this.http, () => this.pluginSettings.cacheEnabled, resultCache));
    this.registry.registerQuran(new QuranpediaProvider(this.http, () => this.pluginSettings.cacheEnabled, this.offlineStore, resultCache));
    this.registry.registerQuran(new QuranEncProvider(this.http, () => this.pluginSettings.cacheEnabled, this.offlineStore, resultCache));
    const hadithUnlocked = new HadithUnlockedProvider(this.http, () => this.pluginSettings.cacheEnabled, this.offlineStore, resultCache, idleOptions);
    const hadithJson = new HadithJsonProvider(this.http, () => this.pluginSettings.cacheEnabled, this.offlineStore, this.hadithJsonBookCache, (databaseId,signal)=>this.smartDownloadDatabase(databaseId,signal), idleOptions);
    const hadithDatasets = new HadithDatasetsProvider(this.http, () => this.pluginSettings.cacheEnabled, this.offlineStore, this.hadithDatasetBookCache, (databaseId,signal)=>this.smartDownloadDatabase(databaseId,signal), idleOptions);
    const sunnahCom = new SunnahComProvider(this.offlineStore, this.http, (databaseId,signal)=>this.smartDownloadDatabase(databaseId,signal), idleOptions);
    this.registry.registerHadith(hadithUnlocked);
    this.registry.registerHadith(new HadithApiProvider(this.http, () => this.pluginSettings.cacheEnabled, this.offlineStore, resultCache));
    this.registry.registerHadith(hadithJson);
    this.registry.registerHadith(hadithDatasets);
    this.registry.registerHadith(sunnahCom);
    this.registry.registerHadith(new HadithPagesProvider(this.http, () => this.pluginSettings.cacheEnabled, resultCache));
    this.registry.registerTafsir(new Spa5kTafsirProvider(this.http, () => this.pluginSettings.cacheEnabled, this.offlineStore, resultCache));
    this.registry.registerTafsir(new UmmahApiTafsirProvider(this.http, () => this.pluginSettings.cacheEnabled, resultCache));
    // One timer frees idle book caches and parsed store parts. Lazy expiry on
    // access covers background throttling; this sweep just makes it proactive.
    this.registerInterval(window.setInterval(() => {
      const now = Date.now();
      try { this.offlineStore.sweepIdleParts(now); } catch { /* memory cleanup is best effort */ }
      for (const provider of [hadithUnlocked, hadithJson, hadithDatasets, sunnahCom]) {
        try { provider.sweepIdleBooks(now); } catch { /* memory cleanup is best effort */ }
      }
    }, 15_000));
    this.registerView(ALL_IN_ONE_VIEW_TYPE, leaf => new AllInOneView(leaf, this.createAllInOneHost()));
    this.registerEvent(this.app.workspace.on('active-leaf-change',()=>{
      const editor=this.getActiveEditor();
      if(editor){
        this.lastActiveEditor=editor;
        return;
      }
      // Leaving a note keeps its editor for insert-from-tab, but a closed note
      // must not keep receiving text. Drop the reference once its leaf is gone.
      if(this.lastActiveEditor && !this.isEditorOpen(this.lastActiveEditor)) this.lastActiveEditor=null;
    }));
    this.app.workspace.onLayoutReady(()=>{
      const editor=this.getActiveEditor();
      if(editor) this.lastActiveEditor=editor;
      // Warm only the lightweight installed index. It lets the first collection
      // picker show downloaded badges without waiting for a cold folder scan,
      // and never parses a book file. Failures are retried on demand.
      void this.offlineStore.installedIds().catch(error=>{
        console.warn('[Quran Hadith Fetcher] Installed database index warm-up failed; it will be retried on demand.',error);
      });
    });
    this.registerCommands();
    this.addSettingTab(new FetcherSettingTab(this.app, this, () => this.runHealthChecks()));
  }

  /** Free parsed offline parts retained in memory when caching is turned off. */
  clearOfflineMemoryCache(): void {
    this.offlineStore.clearMemory();
  }

  async saveSettings() {
    this.flushScheduledSettingsSave();
    // Snapshot after normalization so each queued write represents the settings state
    // at the moment the caller changed it, rather than whichever state exists later.
    this.pluginSettings = mangleFormatting(this.pluginSettings);
    const snapshot = structuredClone(this.pluginSettings);
    const write = this.settingsSaveQueue.then(() => this.saveData(snapshot));
    // Keep the queue usable after a failed write; the current call still receives the
    // original rejection so the UI can report it normally.
    this.settingsSaveQueue = write.then(() => undefined, () => undefined);
    await write;
  }

  /**
   * Persist settings soon, coalescing bursts from preview/tab interactions into
   * one write. Anything that requires the change to be durable immediately (for
   * example provider selection) still calls `saveSettings()` directly.
   */
  private scheduleSettingsSave():void {
    if(this.settingsSaveTimer!==null) return;
    this.settingsSaveTimer=window.setTimeout(()=>{
      this.settingsSaveTimer=null;
      void this.saveSettings().catch(error=>console.warn('[Quran Hadith Fetcher] Settings write failed.',error));
    },250);
  }

  private flushScheduledSettingsSave():void {
    if(this.settingsSaveTimer===null) return;
    window.clearTimeout(this.settingsSaveTimer);
    this.settingsSaveTimer=null;
  }

  override onunload():void {
    // Stop the running fetch and dismiss command dialogs so no callback fires
    // against a plugin that is being unloaded.
    this.operations.cancel();
    for(const modal of [...this.commandModals.values()]){
      try{ modal.close(); }catch{ /* the modal may already be closing */ }
    }
    this.commandModals.clear();
    // Flush a pending coalesced write so the last preview/tab state survives a reload.
    if(this.settingsSaveTimer!==null){
      this.flushScheduledSettingsSave();
      void this.saveSettings().catch(error=>console.warn('[Quran Hadith Fetcher] Settings write failed during unload.',error));
    }
    this.ambientController.abort();
    resetAccessKeysEnabled();
  }

  async listQuranTranslations(providerId:string, signal?:AbortSignal):Promise<TranslationDefinition[]> {
    return this.registry.getQuran(providerId).listTranslations({signal:signal ?? this.ambientController.signal});
  }

  async listHadithTranslations(providerId:string, signal?:AbortSignal):Promise<TranslationDefinition[]> {
    return this.registry.getHadith(providerId).listTranslations({signal:signal ?? this.ambientController.signal});
  }

  async listTafsirs(providerId:string, signal?:AbortSignal) {
    return this.registry.getTafsir(providerId).listTafsirs({signal:signal ?? this.ambientController.signal});
  }

  /** Resolve the translation fetch will use, so UI labels and fetching agree. */
  private selectQuranTranslation(translations:readonly TranslationDefinition[]):TranslationDefinition|undefined {
    const storedLanguage=sanitizeLanguageCode(this.pluginSettings.quranLanguage);
    return translations.find(t => t.id === this.pluginSettings.quranTranslation && sanitizeLanguageCode(t.language) === storedLanguage)
      ?? translations.find(t => t.id === this.pluginSettings.quranTranslation)
      ?? translations.find(t => t.id === 'hilali-khan')
      ?? translations.find(t => t.id === 'en.hilali')
      ?? translations.find(t => sanitizeLanguageCode(t.language) === 'en')
      ?? translations[0];
  }

  private selectHadithTranslation(translations:readonly TranslationDefinition[]):TranslationDefinition|undefined {
    const language=this.pluginSettings.hadithLanguage.toLowerCase();
    return translations.find(t => t.id === this.pluginSettings.hadithTranslation && t.language.toLowerCase() === language)
      ?? translations.find(t => t.id === this.pluginSettings.hadithTranslation)
      ?? translations.find(t => t.language.toLowerCase() === language)
      ?? translations.find(t => t.id === 'eng')
      ?? translations[0];
  }

  private selectTafsir(tafsirs:readonly TafsirDefinition[]):TafsirDefinition|undefined {
    const storedLanguage=sanitizeLanguageCode(this.pluginSettings.tafsirLanguage);
    return tafsirs.find(item=>item.id===this.pluginSettings.tafsirId && sanitizeLanguageCode(item.language)===storedLanguage)
      ?? tafsirs.find(item=>item.id===this.pluginSettings.tafsirId)
      ?? tafsirs.find(item=>item.groupId===this.pluginSettings.tafsirId)
      ?? preferredTafsirDefinition(tafsirs);
  }

  private async selectedQuranTranslationLabel(signal?:AbortSignal):Promise<string> {
    try {
      const translations=await this.listQuranTranslations(this.pluginSettings.quranProvider,signal);
      return translationDisplayLabel(this.selectQuranTranslation(translations),this.pluginSettings.quranTranslation);
    } catch {
      return this.pluginSettings.quranTranslation;
    }
  }

  private async selectedHadithTranslationLabel(signal?:AbortSignal):Promise<string> {
    try {
      const translations=await this.listHadithTranslations(this.pluginSettings.hadithProvider,signal);
      return translationDisplayLabel(this.selectHadithTranslation(translations),this.pluginSettings.hadithTranslation);
    } catch {
      return this.pluginSettings.hadithTranslation;
    }
  }

  private async selectedTafsirLabel(signal?:AbortSignal):Promise<string> {
    try {
      const tafsirs=await this.listTafsirs(this.pluginSettings.tafsirProvider,signal);
      const chosen=this.selectTafsir(tafsirs);
      return chosen ? (chosen.author ? `${chosen.name} — ${chosen.author}` : chosen.name) : this.pluginSettings.tafsirId;
    } catch {
      return this.pluginSettings.tafsirId;
    }
  }

  getQuranProviderSummaries():{id:string;name:string;url:string;kind:'quran'}[]{ return this.registry.listQuran().map(p=>({id:p.metadata.id,name:p.metadata.name,url:p.metadata.projectUrl,kind:'quran'})); }
  getHadithProviderSummaries():{id:string;name:string;url:string;kind:'hadith'}[]{ return this.registry.listHadith().map(p=>({id:p.metadata.id,name:p.metadata.name,url:p.metadata.projectUrl,kind:'hadith'})); }
  getTafsirProviderSummaries():{id:string;name:string;url:string;kind:'tafsir'}[]{ return this.registry.listTafsir().map(p=>({id:p.metadata.id,name:p.metadata.name,url:p.metadata.projectUrl,kind:'tafsir'})); }

  async setQuranProvider(id:string):Promise<void> {
    this.pluginSettings.quranProvider=id;
    if(id==='alquran-cloud'){this.pluginSettings.quranLanguage='en';this.pluginSettings.quranTranslation='en.hilali';}
    else if(id==='quran-unlocked'){this.pluginSettings.quranLanguage='en';this.pluginSettings.quranTranslation='hilali-khan';}
    else if(id==='quran-api'){this.pluginSettings.quranLanguage='en';this.pluginSettings.quranTranslation='eng-muhammadtaqiudd';}
    else if(id==='quran-project'){this.pluginSettings.quranLanguage='en';this.pluginSettings.quranTranslation='en';}
    else if(id==='ummahapi'){this.pluginSettings.quranLanguage='en';this.pluginSettings.quranTranslation='sahih_international';}
    else if(id==='quranpedia'){this.pluginSettings.quranLanguage='en';this.pluginSettings.quranTranslation='1948';}
    else if(id==='quranenc'){this.pluginSettings.quranLanguage='en';this.pluginSettings.quranTranslation='english_hilali_khan';}
    if(this.registry.getQuran(id).capabilities.quranFootnotes!==true) this.pluginSettings.lastQuranOptions.quranFootnotes=false;
    await this.saveSettings();
  }

  async setHadithProvider(id:string):Promise<void> {
    this.pluginSettings.hadithProvider=id;
    this.pluginSettings.hadithLanguage='en';
    this.pluginSettings.hadithTranslation=id==='hadith-api' ? 'eng' : 'en';
    await this.saveSettings();
  }

  quranFootnotesSupported():boolean {
    return this.registry.getQuran(this.pluginSettings.quranProvider).capabilities.quranFootnotes===true;
  }

  private hadithUiCapabilities(collections:CollectionDefinition[],providerId=this.pluginSettings.hadithProvider):{arabic:boolean;grading:boolean;providerReference:boolean;providerReferenceDefault:boolean} {
    const provider=this.registry.getHadith(providerId);
    return {
      arabic:provider.capabilities.arabicText,
      grading:provider.capabilities.grading || collections.some(collection=>['bukhari','muslim'].includes(collection.id.toLowerCase())),
      providerReference:provider.metadata.id==='hadith-json' || provider.metadata.id==='hadith-api',
      providerReferenceDefault:provider.metadata.id==='hadith-json',
    };
  }

  openCommandPaletteSettings():void {
    const items=COMMAND_DEFINITIONS.map(command=>({id:command.id,name:command.name,enabled:this.pluginSettings.commandVisibility[command.id] !== false}));
    this.openCommandModal('command-visibility', new CommandVisibilityModal(this.app,items,async enabled=>{
      this.pluginSettings.commandVisibility={...this.pluginSettings.commandVisibility,...enabled};
      await this.saveSettings();
    }));
  }

  /**
   * Read the catalog saved on disk plus installed records. This never performs a
   * network request, so the manager can open immediately even on day 34 offline.
   */
  private async loadOfflineCatalog():Promise<{catalog:OfflineDatabaseDefinition[];installed:InstalledOfflineDatabase[];info:OfflineCatalogInfo}> {
    const cached=await this.offlineCatalogStore.read();
    let definitions:OfflineDatabaseDefinition[];
    if(this.offlineCatalogMemo?.source===cached){
      definitions=this.offlineCatalogMemo.definitions;
    }else{
      definitions=cached ? catalogDefinitionsFromManifest(cached.manifest) : [];
      this.offlineCatalogMemo={source:cached,definitions};
    }
    let installed:InstalledOfflineDatabase[]=[];
    try {
      installed=await this.offlineStore.listInstalled();
    } catch(error) {
      console.warn('[Quran Hadith Fetcher] Could not read installed offline databases.',error);
    }
    const info:OfflineCatalogInfo={
      hasCache:Boolean(cached),
      stale:cached ? !isCachedOfflineCatalogFresh(cached.fetchedAt) : false,
      ...(cached ? {fetchedAt:cached.fetchedAt} : {}),
    };
    return {
      catalog:definitions,
      installed,
      info,
    };
  }

  /**
   * Public discovery API: cached catalog plus installed-only entries. No network
   * request is made; use the manager's Refresh Catalog action for that.
   */
  async listOfflineDatabases(_signal?:AbortSignal):Promise<OfflineDatabaseDefinition[]> {
    const {catalog,installed}=await this.loadOfflineCatalog();
    return mergeOfflineCatalog(catalog,installed);
  }

  /**
   * Quran providers whose published offline datasets are fully or partly
   * installed. Used by the Set Quran provider list.
   */
  private async quranProviderDownloadState():Promise<Map<string,'full'|'partial'>> {
    const state=new Map<string,'full'|'partial'>();
    try {
      const {catalog,installed}=await this.loadOfflineCatalog();
      const installedIds=new Set(installed.map(item=>item.id));
      const byProvider=new Map<string,string[]>();
      // Only the published catalog can say whether a provider is complete; an
      // installed-only fallback list would make a partial install look complete.
      for(const definition of catalog){
        if(definition.kind!=='quran') continue;
        const ids=byProvider.get(definition.providerId) ?? [];
        ids.push(definition.id);
        byProvider.set(definition.providerId,ids);
      }
      for(const [providerId,ids] of byProvider){
        const count=ids.filter(id=>installedIds.has(id)).length;
        if(count===ids.length) state.set(providerId,'full');
        else if(count>0) state.set(providerId,'partial');
      }
    } catch {
      return state;
    }
    return state;
  }

  /**
   * Definitions for the missing-book prompts. These prompts are already the
   * result of a failed fetch, so preserve the old behavior: use the saved catalog
   * when it has installable entries, otherwise make one manifest request and save it.
   */
  private async offlineCatalogForPrompt():Promise<OfflineDatabaseDefinition[]> {
    const {catalog,installed}=await this.loadOfflineCatalog();
    const published=catalog.filter(isPublishedOfflineDataset);
    if(published.length) return mergeOfflineCatalog(published,installed);
    const manifest=await loadDataManifest(this.http,this.ambientController.signal);
    try {
      await this.offlineCatalogStore.write({fetchedAt:Date.now(),manifest});
    } catch(error) {
      console.warn('[Quran Hadith Fetcher] Could not save the offline catalog.',error);
    }
    return mergeOfflineCatalog(catalogDefinitionsFromManifest(manifest),installed);
  }

  /** Force a network refresh, save it to disk, and return fresh catalog entries. */
  private async refreshOfflineCatalog(signal:AbortSignal,onProgress?:(percent:number,detail:string)=>void):Promise<OfflineDatabaseDefinition[]> {
    const manifest=await loadDataManifest(this.http,signal,Date.now(),{force:true,onProgress});
    const fetchedAt=Date.now();
    onProgress?.(92,'Saving the catalog…');
    try {
      await this.offlineCatalogStore.write({fetchedAt,manifest});
    } catch(error) {
      // A read-only or full vault should not hide a catalog that was just fetched.
      console.warn('[Quran Hadith Fetcher] Could not save the offline catalog.',error);
    }
    onProgress?.(98,'Preparing the database list…');
    return catalogDefinitionsFromManifest(manifest);
  }

  async listInstalledOfflineDatabases():Promise<InstalledOfflineDatabase[]> { return this.offlineStore.listInstalled(); }

  /** Install the published dataset. Manifest definitions carry their own checksum. */
  async installOfflineDatabase(definition:OfflineDatabaseDefinition, signal:AbortSignal, onProgress?:(progress:OfflineInstallProgress)=>void):Promise<InstalledOfflineDatabase> {
    if(!isPublishedOfflineDataset(definition)){
      throw new AppError('Offline datasets can only be installed from the published GitHub data release.','validation');
    }
    return this.offlineStore.install(definition,this.http,signal,onProgress);
  }

  /**
   * Whole-book providers call this before their network download. The saved
   * catalog is preferred so a fetch normally never waits on a manifest request.
   * If no catalog has ever been saved, one small manifest request is made and
   * persisted: that is still far cheaper than downloading a whole book. Returns
   * true only when the database is ready to read locally.
   */
  private async smartDownloadDatabase(databaseId:string,signal:AbortSignal):Promise<boolean> {
    const debug=(reason:string):void=>debugLog(`Smart Download skipped: reason=${reason} database=${databaseId}`);
    const settingEnabled=this.pluginSettings.smartDownloadDatabases!==false;
    if(!settingEnabled){ debug('setting-off'); return false; }
    if(signal.aborted) return false;
    let loaded;
    try {
      loaded=await this.loadOfflineCatalog();
    } catch(error) {
      console.warn('[Quran Hadith Fetcher] Smart Download could not read the saved catalog.',error);
      return false;
    }
    const {installed}=loaded;
    if(installed.some(database=>database.id===databaseId)){ debug('already-installed'); return false; }
    if((this.smartInstallRetryAt.get(databaseId) ?? 0)>Date.now()){ debug('recent-failure'); return false; }

    let definition=findSmartDownloadDefinition(loaded.catalog,databaseId);
    if(!definition && Date.now()>=this.smartCatalogRetryAt){
      try {
        const manifest=await loadDataManifest(this.http,signal);
        this.smartCatalogRetryAt=0;
        try {
          await this.offlineCatalogStore.write({fetchedAt:Date.now(),manifest});
        } catch(error) {
          console.warn('[Quran Hadith Fetcher] Smart Download could not save the catalog.',error);
        }
        definition=findSmartDownloadDefinition(catalogDefinitionsFromManifest(manifest),databaseId);
      } catch(error) {
        // Do not retry a failed manifest request on every fetch; the provider's
        // normal online path is still available in the meantime.
        this.smartCatalogRetryAt=Date.now()+5*60*1000;
        console.warn('[Quran Hadith Fetcher] Smart Download could not load the catalog; using the online path.',error);
      }
    }
    if(!definition){ debug('catalog-missing'); return false; }
    if(!shouldSmartDownloadDatabases({settingEnabled,installed:false,definition})){
      debug('no-published-definition');
      return false;
    }

    this.activeFetchProgress?.('installing',`Installing ${definition.label}…`);
    let domain=downloadDomain(definition.parts[0]?.url);
    const progressNotice=createOfflineProgressNotice(downloadProgressTitle(definition.label,domain));
    try {
      const result=await this.installOfflineDatabase(definition,signal,progress=>{
        const percent=progress.total>0?Math.round((progress.completed/progress.total)*100):0;
        domain=downloadDomain(progress.url ?? definition.parts[0]?.url);
        progressNotice.titleEl.setText(downloadProgressTitle(definition.label,domain));
        progressNotice.progressEl.value=percent;
        progressNotice.detailEl.setText(`${percent}% (${progress.completed}/${progress.total}) · ${progress.partLabel}`);
      });
      progressNotice.notice.hide();
      if(signal.aborted) return false;
      this.smartInstallRetryAt.delete(databaseId);
      // Warm the installed index again so a picker opened after this fetch shows
      // the downloaded badge immediately instead of waiting for its async refresh.
      void this.offlineStore.listInstalled().catch(()=>{ /* badges stay best-effort */ });
      new Notice(installSuccessMessage(result,domain,definition.dataset?.size),8000);
      return true;
    } catch(error) {
      progressNotice.notice.hide();
      if(!signal.aborted){
        this.smartInstallRetryAt.set(databaseId,Date.now()+5*60*1000);
        new Notice(`Smart Download failed for ${definition.label}: ${errorToNotice(error)}`,10000);
      }
      return false;
    }
  }

  async removeOfflineDatabase(databaseId:string):Promise<void> { await this.offlineStore.remove(databaseId); }

  private async saveLastOptions(kind:'quran'|'hadith', options:OutputOptions):Promise<void> {
    this.storeLastOptions(kind, options);
    await this.saveSettings();
  }

  /** Keep the option snapshot in memory and let the coalesced writer persist it. */
  private saveLastOptionsSoon(kind:'quran'|'hadith', options:OutputOptions):void {
    this.storeLastOptions(kind, options);
    this.scheduleSettingsSave();
  }

  private storeLastOptions(kind:'quran'|'hadith', options:OutputOptions):void {
    // saveSettings() snapshots the whole settings object, so assigning the (already
    // caller-owned) options object here cannot leak a later mutation into disk state.
    if (kind === 'quran') this.pluginSettings.lastQuranOptions = options;
    else this.pluginSettings.lastHadithOptions = options;
  }

  private async runHealthChecks():Promise<import('./domain/provider').ProviderHealth[]> {
    const providers = [...this.registry.listQuran(), ...this.registry.listHadith(), ...this.registry.listTafsir()];
    const ctx = { signal:this.ambientController.signal };
    // Bound both the per-provider wait and the fan-out: a stalled provider must
    // not hold the whole report, and testing every provider at once can burst
    // upstream rate limits.
    return mapWithConcurrency(providers, 4, async provider=>{
      try{
        const health=await withTimeout(provider.healthCheck(ctx), 10_000);
        return {...health, providerName:provider.metadata.name};
      }catch(error){
        return {
          providerId:provider.metadata.id,
          providerName:provider.metadata.name,
          ok:false,
          errorKind:'unknown' as const,
          message:error instanceof AppError ? error.userMessage : error instanceof Error ? error.message : 'Unknown error.',
        };
      }
    });
  }

  private getActiveEditor():Editor|null {
    return this.app.workspace.getActiveViewOfType(MarkdownView)?.editor ?? null;
  }

  private insertMarkdownBelowCursor(editor:Editor,markdown:string):void {
    const cursor=editor.getCursor();
    const inserted=markdown.endsWith('\n') ? markdown : `${markdown}\n`;
    editor.replaceRange(inserted,cursor);
    const lineOffset=(inserted.match(/\n/gu) ?? []).length;
    editor.setCursor({line:cursor.line+lineOffset,ch:0});
  }

  private isCommandVisible(id:CommandId):boolean { return this.pluginSettings.commandVisibility[id] !== false; }

  // Command registration is data-driven from COMMAND_DEFINITIONS. Visibility is
  // checked in `checkCallback`, which means disabled commands disappear from normal
  // command-palette use without changing their underlying command implementation.
  private registerCommands():void {
    for(const command of COMMAND_DEFINITIONS){
      this.addCommand({
        id:command.id,
        name:command.name,
        checkCallback:(checking:boolean)=>{
          if(!this.isCommandVisible(command.id)) return false;
          // Fetch commands stay visible when no note is focused; execution uses the
          // last note or any open note so the palette is not tied to the active leaf.
          const editorCommands = new Set<CommandId>(['all-in-one','normalize-salutations','convert-ra']);
          if(editorCommands.has(command.id) && !this.getActiveEditor()) return false;
          if(checking) return true;
          void this.executeCommand(command.id);
          return true;
        },
      });
    }
  }

  // Central command dispatcher. Keep behavior here thin: choosing a provider or modal
  // belongs in dedicated methods, while actual fetching/formatting remains in their
  // existing orchestration helpers. This makes command IDs safe to rename through
  // settings migration without duplicating application logic.
  private openCommandModal(key:string,modal:Modal):void {
    const existing=this.commandModals.get(key);
    if(existing && existing!==modal){
      try{ existing.close(); }catch{ /* the previous modal may already be closing */ }
    }
    const originalOnClose=modal.onClose.bind(modal);
    (modal as unknown as {onClose:()=>void}).onClose=()=>{
      originalOnClose();
      if(this.commandModals.get(key)===modal) this.commandModals.delete(key);
    };
    this.commandModals.set(key,modal);
    modal.open();
  }

  private async executeCommand(id:CommandId):Promise<void> {
    if(this.pendingCommands.has(id)){
      new Notice('This command is still loading. Please wait.');
      return;
    }
    this.pendingCommands.add(id);
    try {
      await this.executeCommandUnlocked(id);
    } finally {
      this.pendingCommands.delete(id);
    }
  }

  private async executeCommandUnlocked(id:CommandId):Promise<void> {
    switch(id){
      case 'fetch-quran': {
        const editor=this.getInsertionEditor();
        if(editor) await this.insertQuran(editor);
        else new Notice('Open a note to fetch Quran.');
        return;
      }
      case 'fetch-hadith': {
        const editor=this.getInsertionEditor();
        if(editor) await this.insertHadith(editor);
        else new Notice('Open a note to fetch Hadith.');
        return;
      }
      case 'all-in-one': { const editor=this.getActiveEditor(); if(editor) await this.openAllInOne(editor); return; }
      case 'all-in-one-tab': return this.openAllInOneTab();
      case 'set-quran-provider': return this.pickQuranProvider();
      case 'set-quran-language': return this.pickQuranLanguage();
      case 'set-quran-translation': return this.pickQuranTranslation();
      case 'set-quran-website': return this.pickQuranWebsite();
      case 'set-hadith-provider': return this.pickHadithProvider();
      case 'set-hadith-translation': return this.pickHadithTranslation();
      case 'set-hadith-website': return this.pickHadithWebsite();
      case 'set-tafsir-provider': return this.pickTafsirProvider();
      case 'set-tafsir-book': return this.pickTafsirBook();
      case 'set-tafsir-language': return this.pickTafsirLanguage();
      case 'manage-offline-databases': return this.openOfflineDatabaseManager();
      case 'check-provider-health': { await this.showProviderHealth(); return; }
      case 'normalize-salutations': return this.normalizeSelectedText('salutation');
      case 'convert-ra': return this.normalizeSelectedText('ra');
      case 'toggle-text-conversions': {
        this.pluginSettings.textConversionsEnabled=!this.pluginSettings.textConversionsEnabled;
        await this.saveSettings();
        new Notice(this.pluginSettings.textConversionsEnabled ? 'Text conversions enabled.' : 'Text conversions disabled.');
        return;
      }
    }
  }

  private async pickQuranProvider():Promise<void> {
    const providers=this.getQuranProviderSummaries();
    const downloadState=await this.quranProviderDownloadState();
    const badge=(id:string):string=>downloadState.get(id)==='full'?' ⬇️':downloadState.get(id)==='partial'?' ~⬇️':'';
    this.openCommandModal('quran-provider', new ChoiceModal(this.app,providers,p=>`${p.id===this.pluginSettings.quranProvider?'🚩 ':''}${p.name}${badge(p.id)} — URL: ${p.url}`,async p=>{
      await this.setQuranProvider(p.id);
    },'Select Quran content provider'));
  }

  private async pickQuranLanguage():Promise<void> {
    try {
      const translations=await this.listQuranTranslations(this.pluginSettings.quranProvider);
      const languages=new Map<string,string>();
      for(const translation of translations){
        const code=sanitizeLanguageCode(translation.language);
        if(code && !languages.has(code)) languages.set(code,translation.language);
      }
      const groups=[...languages.entries()].sort((a,b)=>languageName(a[0]).localeCompare(languageName(b[0])));
      if(!groups.length){
        new Notice('No valid Quran translation languages are available from this provider.');
        return;
      }
      const items=groups.map(([id,name])=>({id,name}));
      this.openCommandModal('quran-language', new ChoiceModal(this.app,items,item=>languageName(item.id),async item=>{
        this.pluginSettings.quranLanguage=item.id;
        const match=translations.find(t=>sanitizeLanguageCode(t.language)===item.id);
        if(match)this.pluginSettings.quranTranslation=match.id;
        await this.saveSettings();
      },'Select Quran translation language'));
    } catch(error) { new Notice(errorToNotice(error)); }
  }

  private async pickQuranTranslation():Promise<void> {
    try {
      const translations=await this.listQuranTranslations(this.pluginSettings.quranProvider);
      const stored=this.pluginSettings.quranLanguage.trim();
      const storedCode=sanitizeLanguageCode(stored);
      const language=storedCode ?? 'en';
      if(stored && !storedCode){
        new Notice(`The saved Quran translation language "${stored}" is not valid; showing English.`);
      } else if(!stored){
        new Notice('No Quran translation language is saved; showing English.');
      }
      const matches=translations.filter(t=>sanitizeLanguageCode(t.language)===language);
      if(!matches.length){
        new Notice(`No ${languageName(language)} Quran translation is available from this provider.`);
        return;
      }
      const items=matches.map(t=>({translation:t,label:`${languageName(t.language)} — ${t.author ?? t.name}`}));
      this.openCommandModal('quran-translation', new ChoiceModal(this.app,items,item=>item.label,async item=>{
        this.pluginSettings.quranLanguage=item.translation.language;
        this.pluginSettings.quranTranslation=item.translation.id;
        await this.saveSettings();
      },'Select Quran translation'));
    } catch(error) { new Notice(errorToNotice(error)); }
  }

  private async pickQuranWebsite():Promise<void> {
    const items:Array<{id:Settings['quranWebsite'];label:string}>=Object.entries(QURAN_WEBSITES).map(([id,label])=>({id:id as Settings['quranWebsite'],label}));
    items.push({id:'custom',label:'Custom'});
    this.openCommandModal('quran-website', new ChoiceModal(this.app,items,item=>item.id==='custom' ? 'Custom' : item.label,async item=>{
      if(item.id!=='custom'){this.pluginSettings.quranWebsite=item.id;await this.saveSettings();return;}
      this.openCommandModal('quran-custom-url', new InputModal(this.app,'Custom Quran URL','e.g. https://example.com/$surah/$ayah',this.pluginSettings.customQuranUrl,async value=>{this.pluginSettings.quranWebsite='custom';this.pluginSettings.customQuranUrl=value;await this.saveSettings();},()=>{},value=>{const invalid=validateTemplate(value);return value.includes('$surah') ? (invalid.length ? `Unknown URL placeholder(s): ${invalid.join(', ')}` : null) : 'URL template must contain $surah.';},'text'));
    },'Select Quran website'));
  }

  private async pickHadithProvider():Promise<void> {
    const providers=this.getHadithProviderSummaries();
    this.openCommandModal('hadith-provider', new ChoiceModal(this.app,providers,p=>`${p.id===this.pluginSettings.hadithProvider?'🚩 ':''}${p.name} — URL: ${p.url}`,async p=>{
      await this.setHadithProvider(p.id);
    },'Select Hadith content provider'));
  }

  private async pickHadithTranslation():Promise<void> {
    try {
      const translations=await this.listHadithTranslations(this.pluginSettings.hadithProvider);
      const items=translations.map(t=>({translation:t,label:`${languageName(t.language)} — ${t.name}`}));
      this.openCommandModal('hadith-translation', new ChoiceModal(this.app,items,item=>item.label,async item=>{
        this.pluginSettings.hadithLanguage=item.translation.language;
        this.pluginSettings.hadithTranslation=item.translation.id;
        await this.saveSettings();
      },'Select Hadith translation'));
    } catch(error) { new Notice(errorToNotice(error)); }
  }

  private async pickHadithWebsite():Promise<void> {
    this.openCommandModal('hadith-website', new ChoiceModal(this.app, [{id:'provider' as const,label:'Original provider URL'},{id:'sunnah' as const,label:'Sunnah.com'},{id:'hadithhub' as const,label:'Hadith Hub'}], item=>item.label, async item=>{
      this.pluginSettings.hadithLinkDestination=item.id;
      await this.saveSettings();
    }, 'Select Hadith link website'));
  }

  private async pickTafsirProvider():Promise<void> {
    const providers=this.getTafsirProviderSummaries();
    this.openCommandModal('tafsir-provider', new ChoiceModal(this.app,providers,p=>`${p.id===this.pluginSettings.tafsirProvider?'🚩 ':''}${p.name} — URL: ${p.url}`,async p=>{
      await this.setTafsirProvider(p.id);
    },'Select Tafsir provider'));
  }

  async setTafsirProvider(id:string):Promise<void> {
    // Resolve the book/language pair for the newest selection only: a slow
    // earlier request must not overwrite the pair of a provider chosen later.
    const generation=++this.tafsirProviderGeneration;
    this.pluginSettings.tafsirProvider=id;
    let preferredId='';
    let preferredLanguage='en';
    try{
      const tafsirs=await this.listTafsirs(id);
      if(generation!==this.tafsirProviderGeneration) return;
      const preferred=preferredTafsirDefinition(tafsirs);
      preferredId=preferred?.id ?? '';
      preferredLanguage=preferred?.language ?? 'en';
    }catch{
      if(generation!==this.tafsirProviderGeneration) return;
    }
    if(generation!==this.tafsirProviderGeneration) return;
    this.pluginSettings.tafsirId=preferredId;
    this.pluginSettings.tafsirLanguage=preferredLanguage;
    await this.saveSettings();
  }

  async setTafsirLanguage(id:string, language:string):Promise<void> {
    this.pluginSettings.tafsirId=id;
    this.pluginSettings.tafsirLanguage=language;
    await this.saveSettings();
  }

  private async pickTafsirBook():Promise<void> {
    try{
      const tafsirs=await this.listTafsirs(this.pluginSettings.tafsirProvider);
      const groups=groupTafsirDefinitions(tafsirs);
      const current=tafsirs.find(item=>item.id===this.pluginSettings.tafsirId);
      this.openCommandModal('tafsir-book', new ChoiceModal(this.app,groups,group=>`${group.id===current?.groupId?'🚩 ':''}${group.name}`,async group=>{
        const chosen=group.definitions.find(item=>item.language===this.pluginSettings.tafsirLanguage)
          ?? preferredTafsirDefinition(group.definitions)
          ?? group.definitions[0];
        if(!chosen)return;
        this.pluginSettings.tafsirId=chosen.id;
        this.pluginSettings.tafsirLanguage=chosen.language;
        await this.saveSettings();
      },'Select Tafsir book'));
    }catch(error){ new Notice(errorToNotice(error)); }
  }

  private async pickTafsirLanguage():Promise<void> {
    try{
      const tafsirs=(await this.listTafsirs(this.pluginSettings.tafsirProvider))
        .filter(item=>sanitizeLanguageCode(item.language));
      if(!tafsirs.length){
        new Notice('No valid Tafsir languages are available from this provider.');
        return;
      }
      const current=tafsirs.find(item=>item.id===this.pluginSettings.tafsirId);
      const group=current ? tafsirs.filter(item=>item.groupId===current.groupId) : tafsirs;
      const items=group.map(item=>({tafsir:item,label:`${languageName(item.language)} — ${item.name}`}));
      this.openCommandModal('tafsir-language', new ChoiceModal(this.app,items,item=>`${item.tafsir.id===this.pluginSettings.tafsirId?'🚩 ':''}${item.label}`,async item=>{
        this.pluginSettings.tafsirId=item.tafsir.id;
        this.pluginSettings.tafsirLanguage=item.tafsir.language;
        await this.saveSettings();
      },'Select Tafsir language'));
    }catch(error){ new Notice(errorToNotice(error)); }
  }

  async openOfflineDatabaseManager():Promise<void> {
    try {
      // No network request here: open with the saved catalog and installed books.
      // A stale catalog refreshes in the background from inside the modal.
      const {catalog,installed,info}=await this.loadOfflineCatalog();
      const providers=[...this.getQuranProviderSummaries(),...this.getHadithProviderSummaries(),...this.getTafsirProviderSummaries()];
      this.openCommandModal('offline-manager', new OfflineDatabaseModal(this.app,catalog,installed,providers,
        async(definition,signal,progress)=>this.installOfflineDatabase(definition,signal,progress),
        async(databaseId)=>this.removeOfflineDatabase(databaseId),
        async(signal,onProgress)=>this.refreshOfflineCatalog(signal,onProgress),
        info,
        this.pluginSettings.offlineLanguageFilter ?? 'all',
        language=>{ this.pluginSettings.offlineLanguageFilter=language; void this.saveSettings(); },
      ));
    } catch(error) {
      new Notice(errorToNotice(error));
    }
  }

  private async showProviderHealth():Promise<void> {
    new Notice('Checking provider health…');
    try {
      const results=await this.runHealthChecks();
      new Notice(formatHealthReport(results), 15000);
    } catch(error) { new Notice(errorToNotice(error)); }
  }

  private normalizeSelectedText(mode:'salutation'|'ra'):Promise<void> {
    const editor=this.getActiveEditor();
    if(!editor) { new Notice('No active editor.'); return Promise.resolve(); }
    const selected=editor.getSelection();
    if(selected) {
      const normalized=mode==='salutation' ? normalizeBlessing(selected) : normalizeStandaloneRa(selected);
      editor.replaceSelection(normalized);
      return Promise.resolve();
    }

    const cursor=editor.getCursor();
    const line=editor.getLine(cursor.line);
    const normalized=mode==='salutation' ? normalizeBlessing(line) : normalizeStandaloneRa(line);
    editor.replaceRange(normalized,{line:cursor.line,ch:0},{line:cursor.line,ch:line.length});
    return Promise.resolve();
  }

  private async openAllInOneTab():Promise<void> {
    const existing=this.app.workspace.getLeavesOfType(ALL_IN_ONE_VIEW_TYPE)[0];
    let leaf=existing;
    if(!leaf){
      leaf=this.app.workspace.getLeaf('tab');
      await leaf.setViewState({type:ALL_IN_ONE_VIEW_TYPE,active:true});
    }
    await this.app.workspace.revealLeaf(leaf);
  }

  private createAllInOneHost():AllInOneViewHost {
    return {
      getState:():AllInOneViewState=>({
        tab:this.pluginSettings.lastAllInOneTab,
        surah:this.pluginSettings.lastAllInOneSurah,
        ayah:this.pluginSettings.lastAllInOneAyah,
        book:this.pluginSettings.lastAllInOneBook,
        reference:this.pluginSettings.lastAllInOneReference,
      }),
      saveState:async state=>{
        this.pluginSettings.lastAllInOneTab=state.tab;
        this.pluginSettings.lastAllInOneSurah=state.surah;
        this.pluginSettings.lastAllInOneAyah=state.ayah;
        this.pluginSettings.lastAllInOneBook=state.book;
        this.pluginSettings.lastAllInOneReference=state.reference;
        this.scheduleSettingsSave();
      },
      quranOptions:()=>this.pluginSettings.lastQuranOptions,
      hadithOptions:()=>this.pluginSettings.lastHadithOptions,
      saveQuranOptions:async options=>{ this.saveLastOptionsSoon('quran',options); },
      saveHadithOptions:async options=>{ this.saveLastOptionsSoon('hadith',options); },
      listCollections:signal=>this.registry.getHadith(this.pluginSettings.hadithProvider).listCollections({signal}),
      quranProviders:()=>this.getQuranProviderSummaries().map(provider=>({id:provider.id,name:provider.name})),
      hadithProviders:()=>this.getHadithProviderSummaries().map(provider=>({id:provider.id,name:provider.name})),
      tafsirProviders:()=>this.getTafsirProviderSummaries().map(provider=>({id:provider.id,name:provider.name})),
      quranProviderId:()=>this.pluginSettings.quranProvider,
      hadithProviderId:()=>this.pluginSettings.hadithProvider,
      quranLanguage:()=>this.pluginSettings.quranLanguage,
      hadithLanguage:()=>this.pluginSettings.hadithLanguage,
      tafsirProviderId:()=>this.pluginSettings.tafsirProvider,
      tafsirId:()=>this.pluginSettings.tafsirId,
      tafsirLanguage:()=>this.pluginSettings.tafsirLanguage,
      quranFootnotesSupported:()=>this.quranFootnotesSupported(),
      debugMode:()=>this.pluginSettings.debugMode,
      accessKeysEnabled:()=>this.pluginSettings.accessKeysEnabled,
      setQuranProvider:id=>this.setQuranProvider(id),
      setHadithProvider:id=>this.setHadithProvider(id),
      setTafsirProvider:id=>this.setTafsirProvider(id),
      setTafsirLanguage:(id,language)=>this.setTafsirLanguage(id,language),
      listTafsirs:(providerId,signal)=>this.listTafsirs(providerId,signal),
      hadithCapabilities:collections=>this.hadithUiCapabilities(collections),
      fetchQuran:async(reference,options,target,back)=>{
        const operation=this.operations.begin();
        await this.fetchAndInsertQuran(null,reference,operation.id,operation.signal,options,target,back);
      },
      fetchHadith:async(_collection,references,collections,options,target,back)=>{
        const operation=this.operations.begin();
        await this.fetchAndInsertHadith(null,references,operation.id,operation.signal,options,collections,target,back);
      },
      insertMarkdown:markdown=>this.insertMarkdownFromView(markdown),
    };
  }

  private insertMarkdownFromView(markdown:string):void {
    const editor=this.getInsertionEditor();
    if(!editor){ new Notice('Open a note to insert the fetched text.'); return; }
    try {
      this.insertMarkdownBelowCursor(editor,markdown);
      new Notice('Inserted into the active note.');
    } catch {
      new Notice('Could not insert into the active note. Open a note and try again.');
    }
  }

  private getInsertionEditor():Editor|null {
    const active=this.getActiveEditor();
    if(active) return active;
    if(this.lastActiveEditor){
      if(this.isEditorOpen(this.lastActiveEditor)) return this.lastActiveEditor;
      // The remembered note was closed; fall through to a live leaf instead.
      this.lastActiveEditor=null;
    }
    let fallback:Editor|null=null;
    this.app.workspace.iterateAllLeaves(leaf=>{
      if(fallback) return;
      const view=leaf.view;
      if(view instanceof MarkdownView) fallback=view.editor;
    });
    return fallback;
  }

  /** True while the editor still belongs to an open Markdown leaf. */
  private isEditorOpen(editor:Editor):boolean {
    let open=false;
    this.app.workspace.iterateAllLeaves(leaf=>{
      if(open) return;
      const view=leaf.view;
      if(view instanceof MarkdownView && view.editor===editor) open=true;
    });
    return open;
  }

  private async openAllInOne(editor:Editor,state?:{tab:'quran'|'hadith';surah:number;ayah:string;book:string;reference:string}):Promise<void> {
    const operation=this.operations.begin();
    const provider=this.registry.getHadith(this.pluginSettings.hadithProvider);
    let collections:CollectionDefinition[];
    try { collections=await provider.listCollections({signal:operation.signal}); }
    catch(error){ new Notice(errorToNotice(error)); return; }
    if(!this.operations.isCurrent(operation.id)) return;
    const hadithCaps=this.hadithUiCapabilities(collections);
    this.openCommandModal('all-in-one', new AllInOneModal(this.app,{
      quranOptions:this.pluginSettings.lastQuranOptions,
      hadithOptions:this.pluginSettings.lastHadithOptions,
      collections,
      hadithArabicAvailable:hadithCaps.arabic,
      hadithGradingAvailable:hadithCaps.grading,
      providerReferenceAvailable:hadithCaps.providerReference,
      providerReferenceDefault:hadithCaps.providerReferenceDefault,
      quranProviders:this.getQuranProviderSummaries().map(provider=>({id:provider.id,name:provider.name})),
      hadithProviders:this.getHadithProviderSummaries().map(provider=>({id:provider.id,name:provider.name})),
      tafsirProviders:this.getTafsirProviderSummaries().map(provider=>({id:provider.id,name:provider.name})),
      quranProvider:this.pluginSettings.quranProvider,
      hadithProvider:this.pluginSettings.hadithProvider,
      quranLanguage:this.pluginSettings.quranLanguage,
      hadithLanguage:this.pluginSettings.hadithLanguage,
      tafsirProvider:this.pluginSettings.tafsirProvider,
      tafsirId:this.pluginSettings.tafsirId,
      tafsirLanguage:this.pluginSettings.tafsirLanguage,
      quranFootnotesAvailable:this.quranFootnotesSupported(),
      debugMode:this.pluginSettings.debugMode,
      initialTab:state?.tab ?? this.pluginSettings.lastAllInOneTab,
      initialSurah:state?.surah ?? this.pluginSettings.lastAllInOneSurah,
      initialAyah:state?.ayah ?? this.pluginSettings.lastAllInOneAyah,
      initialBook:state?.book ?? this.pluginSettings.lastAllInOneBook,
      initialReference:state?.reference ?? this.pluginSettings.lastAllInOneReference,
      onProviderChange:async(kind,id)=>{
        if(kind==='quran'){
          await this.setQuranProvider(id);
          return {quranFootnotesAvailable:this.quranFootnotesSupported()};
        }
        await this.setHadithProvider(id);
        const nextProvider=this.registry.getHadith(this.pluginSettings.hadithProvider);
        let nextCollections:CollectionDefinition[]=[];
        try{ nextCollections=await nextProvider.listCollections({signal:operation.signal}); }
        catch(error){ new Notice(errorToNotice(error)); }
        collections=nextCollections;
        const caps=this.hadithUiCapabilities(nextCollections);
        return {
          collections:nextCollections,
          hadithArabicAvailable:caps.arabic,
          hadithGradingAvailable:caps.grading,
          providerReferenceAvailable:caps.providerReference,
          providerReferenceDefault:caps.providerReferenceDefault,
        };
      },
      onSaveState:async state=>{
        this.pluginSettings.lastAllInOneTab=state.tab;
        this.pluginSettings.lastAllInOneSurah=state.surah;
        this.pluginSettings.lastAllInOneAyah=state.ayah;
        this.pluginSettings.lastAllInOneBook=state.book;
        this.pluginSettings.lastAllInOneReference=state.reference;
        this.scheduleSettingsSave();
      },
      onTafsirProviderChange:async id=>{
        await this.setTafsirProvider(id);
        return {tafsirId:this.pluginSettings.tafsirId,tafsirLanguage:this.pluginSettings.tafsirLanguage};
      },
      listTafsirs:(providerId,signal)=>this.listTafsirs(providerId,signal),
      onTafsirChange:async(id,language)=>{ await this.setTafsirLanguage(id,language); },
      onFetchQuran:async(reference,options)=>{
        await this.saveLastOptions('quran',options);
        const ayah=reference.startAyah===reference.endAyah?String(reference.startAyah):`${reference.startAyah}-${reference.endAyah}`;
        await this.fetchAndInsertQuran(editor,reference,operation.id,operation.signal,options,undefined,()=>{void this.openAllInOne(editor,{tab:'quran',surah:reference.surah,ayah,book:this.pluginSettings.lastAllInOneBook,reference:this.pluginSettings.lastAllInOneReference});});
      },
      onFetchHadith:async(collection,references,options,_useProviderReference)=>{
        const limit=await this.hadithEffectiveFetchLimit(provider,references);
        const error=references.map(reference=>validateHadithReference(reference,collections,limit)).find((value): value is string => value !== null);
        if(error){new Notice(`ERROR: ${error}`);return;}
        await this.saveLastOptions('hadith',options);
        const referenceValue=references.map(reference=>reference.endHadithNumber!==undefined&&reference.endHadithNumber!==reference.hadithNumber?`${reference.hadithNumber}-${reference.endHadithNumber}`:String(reference.hadithNumber)).join(',');
        await this.fetchAndInsertHadith(editor,references,operation.id,operation.signal,options,collections,undefined,()=>{void this.openAllInOne(editor,{tab:'hadith',surah:this.pluginSettings.lastAllInOneSurah,ayah:this.pluginSettings.lastAllInOneAyah,book:collection.id,reference:referenceValue});});
      },
      onCancel:()=>this.operations.cancel(),
    }));
  }

  /**
   * Orchestrate the complete Quran insertion flow: collect UI input, validate it,
   * fetch provider-neutral data, format it, and finally insert at the current editor
   * cursor. Keeping the stages explicit makes provider failures distinguishable from
   * formatting/cancellation failures and prevents UI code from parsing API payloads.
   */
  private async insertQuran(editor:Editor):Promise<void> {
    const operation = this.operations.begin();
    const selectedRef = parseQuranReference(editor.getSelection());
    if (selectedRef && validateQuranReference(selectedRef) === null) {
      if(!this.operations.isCurrent(operation.id)) return;
      await this.chooseQuranOptions(editor, selectedRef, operation.id, operation.signal);
      return;
    }
    if(!this.operations.isCurrent(operation.id)) return;
    this.openCommandModal('quran-flow', new QuranSurahModal(this.app, async surah => this.chooseQuranAyahs(editor, surah, operation.id, operation.signal)));
  }

  private chooseQuranAyahs(editor:Editor, surah:number, id:number, signal:AbortSignal, initialValue='') {
    if(!this.operations.isCurrent(id)) return;
    this.openCommandModal('quran-flow', new InputModal(
      this.app,
      `Ayah — ${String(surah).padStart(3,'0')} ${SURAH_NAMES[surah-1]}`,
      'e.g. 13 or 13-15',
      initialValue,
      async value => {
        const normalized = value.replace(/\s*[-–—]\s*/u, '-');
        const ref = parseQuranReference(`${surah}:${normalized}`);
        if (!ref) return;
        const error = validateQuranReference(ref);
        if (error) return;
        await this.chooseQuranOptions(editor, ref, id, signal);
      },
      () => this.operations.cancel(),
      value => {
        const normalized = value.replace(/\s*[-–—]\s*/u, '-');
        if (!/^\d{1,3}(?:-\d{1,3})?$/.test(normalized)) return 'Enter an ayah number or range, e.g. 1 or 1 - 10.';
        const ref=parseQuranReference(`${surah}:${normalized}`);
        return ref ? validateQuranReference(ref) : 'Invalid Ayah/range.';
      },
      'text',
      'text',
      {onBack:()=>void this.insertQuran(editor)},
    ));
  }

  private async chooseQuranOptions(editor:Editor, ref:Exclude<ReturnType<typeof parseQuranReference>,null>, id:number, signal:AbortSignal, initialOptions:OutputOptions=this.pluginSettings.lastQuranOptions) {
    if(!this.operations.isCurrent(id)) return;
    const ayahValue=ref.startAyah===ref.endAyah ? String(ref.startAyah) : `${ref.startAyah}-${ref.endAyah}`;
    const provider=this.registry.getQuran(this.pluginSettings.quranProvider);
    this.openCommandModal('quran-flow', new OptionsModal(
      this.app,
      initialOptions,
      {
        arabic:true, english:true, grading:false, quran:true, quranFootnotes:provider.capabilities.quranFootnotes===true,
        tafsir:true, translationLanguage:this.pluginSettings.quranLanguage, debugMode:this.pluginSettings.debugMode,
        selectedTranslation:()=>this.selectedQuranTranslationLabel(),
        selectedTafsir:()=>this.selectedTafsirLabel(),
      },
      async (options,progress) => {
        await this.saveLastOptions('quran', options);
        await this.fetchAndInsertQuran(editor, ref, id, signal, options, undefined, undefined, progress);
      },
      () => this.chooseQuranAyahs(editor,ref.surah,id,signal,ayahValue),
    ));
  }

  private async fetchAndInsertQuran(
    editor:Editor|null,
    ref:Exclude<ReturnType<typeof parseQuranReference>,null>,
    id:number,
    signal:AbortSignal,
    opts:OutputOptions = this.pluginSettings.lastQuranOptions,
    preview?:PreviewTarget,
    back?:()=>void,
    progress?:FetchProgressReporter,
  ) {
    try {
      progress?.('fetching');
      ref=clampQuranReference(ref);
      const debugEnabled=this.pluginSettings.debugMode && opts.debugText !== false;
      const quranSources=new Map<number,string>();
      const tafsirSources=new Map<number,string>();
      const reportSource=debugEnabled ? (event:FetchSourceEvent):void=>{
        const label=event.source==='offline'&&event.databaseId ? `offline (${event.databaseId})` : event.source;
        (event.kind==='quran' ? quranSources : tafsirSources).set(event.ayah,label);
      } : undefined;
      const debugContext={signal,...(reportSource?{reportSource}:{})};
      const provider = this.registry.getQuran(this.pluginSettings.quranProvider);
      if(opts.quranFootnotes && provider.capabilities.quranFootnotes!==true) opts={...opts,quranFootnotes:false};
      const translations = await provider.listTranslations({signal});
      const translation = this.selectQuranTranslation(translations);
      if (!translation && opts.english) throw new AppError('No English translation is configured for this provider.', 'validation');
      if (!translation) throw new AppError('No Quran translation is available for this provider.', 'validation');
      const local=await this.quranRequestIsLocal(provider,ref,translation.id);
      const rangeError=validateQuranReference(ref);
      if(rangeError) throw new AppError(rangeError,'validation');
      if(!local && ref.endAyah-ref.startAyah+1>this.pluginSettings.quranFetchLimit){
        throw new AppError(await this.quranFetchLimitMessage(provider,translation),'validation');
      }

      const quranDebugStart=this.debugRequestStart();
      const result = await provider.fetchQuran(ref, translation, debugContext);
      const quranRequestLines=this.debugRequestLines(quranDebugStart);
      const providerResourceUrl=result.source.sourceUrl;
      if (!this.operations.isCurrent(id)) return;

      const { normalizeEnglish, normalizeArabic } = createNormalizers(this.pluginSettings);
      // Copy only the objects this pipeline mutates instead of deep-cloning the
      // whole provider result (which can contain many ayahs and footnotes).
      const transformed:QuranResult = {
        ...result,
        ...(this.pluginSettings.romanEnglish ? {surahName:normalizeEnglish(result.surahName)} : {}),
        ayahs: result.ayahs.map(ayah=>{
          const next:Ayah={...ayah};
          if(next.translation) next.translation={...next.translation,text:normalizeEnglish(next.translation.text)};
          if(next.footnotes) next.footnotes=next.footnotes.map(footnote=>({...footnote,text:normalizeEnglish(footnote.text)}));
          return next;
        }),
        source:{...result.source},
      };
      let tafsirDebug:{name:string;provider:string;resource:string;offlineLine?:string;requestLines:string[]}|undefined;
      if(opts.tafsir){
        const tafsirRange=ref.endAyah-ref.startAyah+1;
        const tafsirProvider=this.registry.getTafsir(this.pluginSettings.tafsirProvider);
        const tafsirDebugStart=this.debugRequestStart();
        const tafsirs=await tafsirProvider.listTafsirs({signal});
        const chosen=this.selectTafsir(tafsirs);
        if(!chosen) throw new AppError('No Tafsir is configured for this provider.','validation');
        const tafsirOffline=await this.tafsirRequestIsLocal(tafsirProvider,chosen,ref);
        if(!tafsirOffline && tafsirRange>this.pluginSettings.tafsirFetchLimit) throw new AppError(await this.tafsirFetchLimitMessage(tafsirProvider,chosen),'validation');
        progress?.('fetching','Fetching the selected Tafsir.');
        const tafsir=await tafsirProvider.fetchTafsir(ref,chosen,debugContext);
        const normalizeTafsir=chosen.language.toLowerCase()==='ar' ? normalizeArabic : normalizeEnglish;
        transformed.tafsir={...tafsir,ayahs:tafsir.ayahs.map(ayah=>({...ayah,...(ayah.text?{text:normalizeTafsir(ayah.text)}:{})}))};
        tafsirDebug={
          name:chosen.name,
          provider:tafsirProvider.metadata.name,
          resource:tafsir.source.sourceUrl,
          offlineLine:await this.debugOfflineLine([`${tafsirProvider.metadata.id}:${chosen.id}`]),
          requestLines:this.debugRequestLines(tafsirDebugStart),
        };
      }
      // The generated Quran link is a stable website destination, not a
      // provider-specific translation route. Keep Quran Unlocked's canonical
      // Hilali-Khan route regardless of which provider supplied the text.
      transformed.source.sourceUrl = makeQuranUrl(this.pluginSettings.quranWebsite, this.pluginSettings.customQuranUrl, ref.surah, ref.startAyah, ref.endAyah, 'hilali-khan');
      transformed.source.providerId = provider.metadata.id;
      progress?.('formatting');
      let markdown = formatQuran(transformed, {...this.pluginSettings.formatting, showLink:opts.link}, opts);
      if(debugEnabled){
        const debugLines=[`🧩 Provider: ${provider.metadata.name} (${provider.metadata.id})`];
        debugLines.push('📚 Sources:',...this.ayahDebugSourceLines('quran',ref,result.ayahs,quranSources));
        const quranOfflineLine=[...quranSources.values()].some(source=>source.startsWith('offline'))
          ? await this.debugOfflineLine(this.quranOfflineCandidates(provider.metadata.id,translation.id))
          : undefined;
        if(quranOfflineLine) debugLines.push(`💾 ${quranOfflineLine}`);
        debugLines.push(`🔗 Resource: ${providerResourceUrl}`);
        debugLines.push(...quranRequestLines.map(line=>`📡 ${line}`));
        if(tafsirDebug){
          debugLines.push(`📖 Tafsir: ${tafsirDebug.name} (${tafsirDebug.provider})`);
          debugLines.push('📚 Tafsir sources:',...this.ayahDebugSourceLines('tafsir',ref,transformed.tafsir?.ayahs ?? [],tafsirSources));
          const tafsirOfflineLine=[...tafsirSources.values()].some(source=>source.startsWith('offline'))
            ? tafsirDebug.offlineLine
            : undefined;
          if(tafsirOfflineLine) debugLines.push(`💾 ${tafsirOfflineLine}`);
          debugLines.push(`🔗 Tafsir resource: ${tafsirDebug.resource}`);
          debugLines.push(...tafsirDebug.requestLines.map(line=>`📡 ${line}`));
        }
        markdown=this.prependDebugCallout(markdown,debugLines);
      }
      const modal=preview ?? new PreviewModal(
        this.app,
        markdown,
        edited => { if (editor) this.insertMarkdownBelowCursor(editor,edited); },
      );
      modal.setMarkdown(markdown);
      const navigationStep=quranNavigationStep(ref);
      // Preview navigation must survive another command. Reuse the live operation
      // while it is current; when it was superseded, begin a fresh one so the
      // buttons still fetch/navigate instead of silently doing nothing.
      const currentOperation=()=>this.operations.isCurrent(id) ? {id,signal} : this.operations.begin();
      const navigate=(next:QuranReference)=>{
        const operation=currentOperation();
        void this.fetchAndInsertQuran(editor,next,operation.id,operation.signal,opts,modal,back);
      };
      modal.setNavigation({
        currentReference:quranReferenceLabel(ref),
        onBack:back ?? (editor ? () => {
          const operation=currentOperation();
          void this.chooseQuranOptions(editor,ref,operation.id,operation.signal,opts);
        } : undefined),
        onPrevious:() => navigate(shiftQuranReference(ref,-1,navigationStep)),
        onNext:() => navigate(shiftQuranReference(ref,1,navigationStep)),
        onShiftPrevious:() => navigate(shiftQuranReference(ref,-1)),
        onShiftNext:() => navigate(shiftQuranReference(ref,1)),
        onDecreaseRange:() => navigate(resizeQuranReference(ref,-1)),
        onIncreaseRange:() => navigate(resizeQuranReference(ref,1)),
        onDecreaseRangeBy5:() => navigate(resizeQuranReference(ref,-1,5)),
        onIncreaseRangeBy5:() => navigate(resizeQuranReference(ref,1,5)),
        onGoTo:value => {
          const parsed=value.includes(':')?parseQuranReference(value):parseQuranReference(`${ref.surah}:${value}`);
          if(!parsed){new Notice('Invalid Quran reference.');return;}
          navigate(clampQuranReference(parsed));
        },
      });
      if(!preview) this.openCommandModal('quran-flow', modal as PreviewModal);
    } catch (error) {
      if (!this.operations.isCurrent(id)) return;
      new Notice(errorToNotice(error));
    }
  }

  /**
   * Orchestrate Hadith insertion using the same high-level pipeline as Quran. The
   * provider is selected before fetching, while normalization/formatting remains
   * centralized so different Hadith sources produce a consistent Markdown shape.
   */
  private async insertHadith(editor:Editor):Promise<void> {
    const operation = this.operations.begin();
    const selectedRefs = parseHadithReferences(editor.getSelection());
    if (selectedRefs) {
      const provider=this.registry.getHadith(this.pluginSettings.hadithProvider);
      try {
        const collections=await provider.listCollections({signal:operation.signal});
        if(!this.operations.isCurrent(operation.id)) return;
        const error=selectedRefs.map(ref=>validateHadithReference(ref,collections,undefined)).find((value): value is string => value !== null);
        if(error){new Notice(`ERROR: ${error}`);return;}
      } catch(error) { new Notice(errorToNotice(error)); return; }
      await this.chooseHadithOptions(editor, selectedRefs, operation.id, operation.signal);
      return;
    }
    const provider = this.registry.getHadith(this.pluginSettings.hadithProvider);
    let collections;
    try { collections = await provider.listCollections({signal:operation.signal}); }
    catch (error) { new Notice(errorToNotice(error)); return; }
    if(!this.operations.isCurrent(operation.id)) return;
    // Seed the badges from the index warmed at startup when it is ready, so the
    // first picker already shows downloaded collections. The async refresh below
    // still covers the startup race (index not yet warm).
    const cachedInstalled=this.offlineStore.cachedInstalled();
    const initialOfflineIds=cachedInstalled
      ? this.getOfflineHadithCollectionIds(provider.metadata.id,cachedInstalled)
      : new Set<string>();
    const modal=new CollectionModal(this.app, collections, collection => {
      void this.chooseHadithReference(editor,collection,collections,operation.id,operation.signal);
    }, initialOfflineIds);
    this.openCommandModal('hadith-flow', modal);
    // Installed badges are decoration only; load them without delaying the picker.
    void this.offlineStore.listInstalled().then(installed => {
      if(!this.operations.isCurrent(operation.id)) return;
      modal.updateOfflineCollectionIds(this.getOfflineHadithCollectionIds(provider.metadata.id, installed));
    }).catch(() => { /* keep the picker usable without installed badges */ });
  }

  private chooseHadithReference(editor:Editor, collection:CollectionDefinition, collections:CollectionDefinition[], id:number, signal:AbortSignal, initialValue='', initialProviderReference=false):void {
    if(!this.operations.isCurrent(id)) return;
    const provider=this.registry.getHadith(this.pluginSettings.hadithProvider);
    const isMuslim = collection.id.toLowerCase() === 'muslim';
    const isHadithJson = provider.metadata.id === 'hadith-json';
    const supportsProviderReferences=isMuslim && ['hadith-api','hadith-json'].includes(provider.metadata.id);
    const warning=isHadithJson
      ? collection.id.toLowerCase()==='ibnmajah'
        ? 'HadithJSON collection is incomplete, and its Ibn Majah numbering is corrupted. Use hadith-api or Hadith Unlocked for reliable references.'
        : 'HadithJSON collection is incomplete. Some Hadith may be missing or use incorrect numbering; use hadith-api or Hadith Unlocked for reliable references.'
      : undefined;
    const placeholder = isMuslim ? 'e.g. 202, 204a or 202-205,204' : 'e.g. 1, 5, 10-15';
    this.openCommandModal('hadith-flow', new InputModal(this.app, `${collection.name} — Hadith`, placeholder, initialValue, async (value,useProviderReference) => {
        const normalized=value.replace(/\s*[-–—]\s*/u,'-').trim().toLowerCase();
        const refs=parseHadithReferences(`${collection.id}:${normalized}`)?.map(ref=>useProviderReference ? {...ref,referenceSystem:'provider' as const} : ref);
        if(!refs)return;
        await this.chooseHadithOptions(editor, refs, id, signal, collections);
      }, () => this.operations.cancel(), (value,useProviderReference) => {
        const normalized=value.replace(/\s*[-–—]\s*/u,'-').trim().toLowerCase();
        const refs=parseHadithReferences(`${collection.id}:${normalized}`)?.map(ref=>useProviderReference ? {...ref,referenceSystem:'provider' as const} : ref);
        if(!refs) return 'Enter numbers, ranges, or comma-separated references (e.g. 1-5,10).';
        return refs.map(ref=>validateHadithReference(ref,collections,undefined)).find((value): value is string => value !== null) ?? null;
      }, 'text','text',{
        allowProviderReference:supportsProviderReferences,
        providerReferenceDefault:initialProviderReference || provider.metadata.id==='hadith-json',
        providerReferenceDescription:provider.metadata.id==='hadith-json'
          ? 'Use HadithJSON\'s internal Sahih Muslim numbering. Canonical Sahih Muslim numbering is not properly supported by HadithJSON.'
          : undefined,
        warning,
        onBack:()=>{ void this.insertHadith(editor); },
      }));
  }

  /**
   * True when the request can be answered without a network request, either from
   * an installed database or from a provider's runtime/persistent cache. Cached
   * reads must not consume the user's online fetch allowance. Sunnah.com is
   * always offline, even before its first book has been downloaded.
   */
  private async hadithRequestIsLocal(provider:import('./domain/provider').HadithProvider,references:readonly HadithReference[],translationId:string):Promise<boolean> {
    if(provider.metadata.id==='sunnahcom') return true;
    try {
      if(await provider.isRangeCached?.(references,translationId)) return true;
    } catch { /* a cache probe must never block the fetch */ }
    const collectionId=references[0]?.collectionId;
    if(!collectionId) return false;
    const installed=await this.installedOfflineIds();
    return provider.metadata.id==='hadith-api'
      ? installed.has(`${provider.metadata.id}:${collectionId}:${translationId}`)
      : installed.has(`${provider.metadata.id}:${collectionId}`);
  }

  /**
   * The configured limit is an online allowance. A request served by an
   * installed book or a warm cache may exceed it, but never the absolute
   * per-request ceiling: a preview allocates one section per Hadith, so a range
   * such as 1-999999 must still be rejected before expansion.
   */
  private async hadithEffectiveFetchLimit(provider:import('./domain/provider').HadithProvider,references:readonly HadithReference[]):Promise<number> {
    const configured=this.pluginSettings.hadithFetchLimit;
    const count=countHadithReferences(references);
    if(count<=configured) return configured;
    // Reject anything past the ceiling before probing caches: a range such as
    // 1-999999 must never be expanded just to decide whether it is local.
    if(count>MAX_FETCH_LIMIT) return MAX_FETCH_LIMIT;
    let local=false;
    try {
      local=await this.hadithRequestIsLocal(provider,references,this.pluginSettings.hadithTranslation);
    } catch { /* a failed locality probe must not block the fetch */ }
    return local ? MAX_FETCH_LIMIT : configured;
  }

  /**
   * True when the whole range can be served without a network request. Installed
   * databases keep the old behavior; providers may additionally report runtime
   * caches so a repeated range does not consume the online fetch allowance.
   */
  private async quranRequestIsLocal(provider:import('./domain/provider').QuranProvider,reference:QuranReference,translationId:string):Promise<boolean> {
    try {
      if(await provider.isRangeCached?.(reference,translationId)) return true;
    } catch { /* a cache probe must never block the fetch */ }
    return this.quranRequestUsesOffline(provider.metadata.id,translationId);
  }

  private async quranRequestUsesOffline(providerId:string,translationId:string):Promise<boolean> {
    const installed=await this.installedOfflineIds();
    if(providerId==='quran-project') return installed.has('quran-project:complete');
    if(providerId==='quran-api') return installed.has('quran-api:arabic') && installed.has(`quran-api:${translationId}`);
    if(providerId==='quranenc') return installed.has(`quranenc:${translationId}`);
    if(providerId==='quranpedia'){
      // The selected translation is what makes the request local. Arabic-only
      // installs still need the translation from the network when it is missing.
      return installed.has(`quranpedia:translation-${translationId}`);
    }
    return false;
  }

  /** Explain which downloaded database would let this Quran range bypass the limit. */
  private async quranFetchLimitMessage(provider:import('./domain/provider').QuranProvider,translation:TranslationDefinition):Promise<string> {
    return offlineFetchLimitMessage({
      kind:'Quran',
      limit:this.pluginSettings.quranFetchLimit,
      providerName:provider.metadata.name,
      requirements:quranOfflineRequirements(provider.metadata.id,translation),
      installed:await this.installedOfflineIds(),
      catalogLabels:await this.offlineCatalogLabels(),
    });
  }

  /** Explain which downloaded Tafsir database would let this range bypass the limit. */
  private async tafsirFetchLimitMessage(provider:import('./domain/provider').TafsirProvider,tafsir:TafsirDefinition):Promise<string> {
    const requirement=tafsirOfflineRequirement(provider.metadata.id,tafsir);
    return offlineFetchLimitMessage({
      kind:'Tafsir',
      limit:this.pluginSettings.tafsirFetchLimit,
      providerName:provider.metadata.name,
      requirements:requirement ? [requirement] : undefined,
      installed:await this.installedOfflineIds(),
      catalogLabels:await this.offlineCatalogLabels(),
    });
  }

  /** Catalog labels for download hints; a missing catalog falls back to provider names. */
  private async offlineCatalogLabels():Promise<ReadonlyMap<string,string>> {
    try{
      const {catalog}=await this.loadOfflineCatalog();
      return new Map(catalog.map(definition=>[definition.id,definition.label]));
    }catch{
      return new Map();
    }
  }

  private async tafsirRequestIsLocal(provider:import('./domain/provider').TafsirProvider,tafsir:import('./domain/models').TafsirDefinition,reference:QuranReference):Promise<boolean> {
    try {
      if(await provider.isRangeCached?.(reference,tafsir.id)) return true;
    } catch { /* a cache probe must never block the fetch */ }
    return (await this.installedOfflineIds()).has(`${provider.metadata.id}:${tafsir.id}`);
  }

  private async installedOfflineIds():Promise<ReadonlySet<string>> {
    try {
      // The Obsidian store caches its installed index; using it avoids rescanning
      // every database folder for each fetch-limit check.
      if(this.offlineStore.installedIds) return await this.offlineStore.installedIds();
      return new Set((await this.offlineStore.listInstalled()).map(database=>database.id));
    } catch {
      return new Set();
    }
  }

  private debugRequestStart():number {
    return this.http.getDebugRequestCount();
  }

  private debugRequestLines(start:number):string[] {
    const seen=new Set<string>();
    const lines:string[]=[];
    for(const request of this.http.getDebugRequestsSince(start)){
      const line=`Fetched: ${request.method} ${request.url}`;
      if(seen.has(line)) continue;
      seen.add(line);
      lines.push(line);
    }
    return lines;
  }

  /**
   * Build per-ayah debug source lines from provider-reported events. Any ayah
   * missing from a partial result is marked failed with a clear reference.
   */
  private ayahDebugSourceLines(
    kind:'quran'|'tafsir',
    reference:QuranReference,
    ayahs:readonly {reference:{startAyah:number}}[],
    sources:ReadonlyMap<number,string>,
  ):string[] {
    const present=new Set(ayahs.map(ayah=>ayah.reference.startAyah));
    const noun=kind==='quran'?'Quran text':'Tafsir text';
    const items:DebugSourceStatus[]=[];
    for(let number=reference.startAyah;number<=reference.endAyah;number++){
      const label=`${reference.surah}:${number}`;
      const source=sources.get(number)??'online';
      items.push(present.has(number)
        ? {order:number,label,source}
        : {order:number,label,source,error:`ERROR: No ${noun} was returned for ${label}.`});
    }
    return debugSourceLines(items);
  }

  /**
   * Format the progressive Hadith debug block. Only items that have settled are
   * listed, so the callout starts small and grows as each source becomes known.
   */
  private hadithDebugLines(
    providerName:string,
    providerId:string,
    items:ReadonlyMap<number,HadithDebugItem>,
    resourceUrls:ReadonlySet<string>,
    requestStart:number,
  ):string[] {
    const lines=[`🧩 Provider: ${providerName} (${providerId})`];
    if(items.size){
      lines.push('📚 Sources:');
      lines.push(...debugSourceLines([...items.values()].map(item=>({
        order:item.index+1,
        label:item.label,
        source:item.source,
        ...(item.error!==undefined ? {error:errorToNotice(item.error)} : {}),
      }))));
    }
    for(const url of resourceUrls) lines.push(`🔗 Resource: ${url}`);
    for(const line of this.debugRequestLines(requestStart)) lines.push(`📡 ${line}`);
    return lines;
  }

  private async hadithItemIsCached(provider:import('./domain/provider').HadithProvider,reference:HadithReference,translationId:string):Promise<boolean> {
    try {
      return (await provider.isRangeCached?.([reference],translationId)) === true;
    } catch {
      return false;
    }
  }

  private async hadithItemSource(provider:import('./domain/provider').HadithProvider,reference:HadithReference,translationId:string,cachedBefore:boolean):Promise<string> {
    const installed=await this.installedOfflineIds();
    const offlineId=this.hadithOfflineCandidates(provider.metadata.id,reference.collectionId,translationId)
      .find(id=>installed.has(id));
    if(offlineId) return `offline (${offlineId})`;
    return cachedBefore ? 'cache' : 'online';
  }

  private async debugOfflineLine(candidateIds:readonly string[]):Promise<string|undefined> {
    const installed=await this.installedOfflineIds();
    const ids=candidateIds.filter(id=>installed.has(id));
    if(!ids.length) return undefined;
    return `Offline database${ids.length>1?'s':''}: ${ids.map(id=>`${id} (${this.offlineStore.databasePath(id)})`).join('; ')}`;
  }

  private quranOfflineCandidates(providerId:string,translationId:string):string[] {
    if(providerId==='quran-project') return ['quran-project:complete'];
    if(providerId==='quran-api') return ['quran-api:arabic',`quran-api:${translationId}`];
    if(providerId==='quranenc') return [`quranenc:${translationId}`,'quranenc:arabic'];
    if(providerId==='quranpedia') return [`quranpedia:translation-${translationId}`,'quranpedia:core','quranpedia:complete'];
    return [];
  }

  private hadithOfflineCandidates(providerId:string,collectionId:string|undefined,translationId:string):string[] {
    if(!collectionId) return [];
    return providerId==='hadith-api'
      ? [`${providerId}:${collectionId}:${translationId}`]
      : [`${providerId}:${collectionId}`];
  }

  private prependDebugCallout(markdown:string,lines:readonly string[]):string {
    if(!this.pluginSettings.debugMode || !lines.length) return markdown;
    return formatDebugCallout(markdown,lines);
  }

  private getOfflineHadithCollectionIds(providerId:string, installed:InstalledOfflineDatabase[]):Set<string> {
    const ids=new Set<string>();
    for(const database of installed){
      if(database.providerId!==providerId || database.kind!=='hadith') continue;
      const prefix=`${providerId}:`;
      if(!database.id.startsWith(prefix)) continue;
      const remainder=database.id.slice(prefix.length);
      const collectionId=providerId==='hadith-api'
        ? remainder.replace(/:eng$/u,'')
        : remainder;
      if(collectionId) ids.add(collectionId);
    }
    return ids;
  }

  private async chooseHadithOptions(editor:Editor, refs:readonly import('./domain/models').HadithReference[], id:number, signal:AbortSignal, knownCollections?:CollectionDefinition[], initialOptions:OutputOptions=this.pluginSettings.lastHadithOptions) {
    if(!this.operations.isCurrent(id)) return;
    const provider = this.registry.getHadith(this.pluginSettings.hadithProvider);
    let collections = knownCollections;
    if (!collections) {
      try { collections = await provider.listCollections({signal}); }
      catch (error) { new Notice(errorToNotice(error)); return; }
      if(!this.operations.isCurrent(id)) return;
    }
    const limit = await this.hadithEffectiveFetchLimit(provider, refs);
    if(!this.operations.isCurrent(id)) return;
    const error = refs.map(ref=>validateHadithReference(ref, collections, limit)).find((value): value is string => value !== null);
    if (error) { new Notice(`ERROR: ${error}`); return; }
    const firstRef=refs[0];
    const collection=firstRef ? collections.find(item=>item.id===firstRef.collectionId) : undefined;
    const initialValue=refs.map(ref=>ref.endHadithNumber!==undefined && ref.endHadithNumber!==ref.hadithNumber ? `${ref.hadithNumber}-${ref.endHadithNumber}` : String(ref.hadithNumber)).join(',');
    const initialProviderReference=refs.some(ref=>ref.referenceSystem==='provider');
    this.openCommandModal('hadith-flow', new OptionsModal(
      this.app,
      initialOptions,
      {
        arabic:provider.capabilities.arabicText,
        english:provider.capabilities.englishTranslation,
        // Bukhari and Muslim receive a default Sahih grade when the provider omits one.
        // Keep that fallback user-controlled even for providers without grade metadata.
        grading:provider.capabilities.grading || refs.some(ref=>['bukhari','muslim'].includes(ref.collectionId.toLowerCase())),
        traditionalHadithTerms:this.pluginSettings.formatting.traditionalHadithTerms,
        translationLanguage:this.pluginSettings.hadithLanguage,
        debugMode:this.pluginSettings.debugMode,
        selectedTranslation:()=>this.selectedHadithTranslationLabel(),
      },
      async (options,progress) => { await this.saveLastOptions('hadith', options); await this.fetchAndInsertHadith(editor, refs, id, signal, options, collections, undefined, undefined, progress); },
      collection ? () => this.chooseHadithReference(editor,collection,collections,id,signal,initialValue,initialProviderReference) : undefined,
    ));
  }

  /**
   * Resolve the full resource URL shown for each Hadith before any request
   * starts. Whole-book providers prefer the published dataset asset when Smart
   * Download can install it; every other provider supplies its own per-Hadith
   * URL so the placeholder names the exact resource.
   */
  private async hadithResourceUrlResolver(provider:import('./domain/provider').HadithProvider,refs:readonly HadithReference[],translationId:string):Promise<(reference:HadithReference)=>string> {
    let datasetUrl:string|undefined;
    if(provider.capabilities.wholeBookDownload && this.pluginSettings.smartDownloadDatabases!==false){
      const collectionId=refs[0]?.collectionId;
      if(collectionId){
        try{
          const cached=await this.offlineCatalogStore.read();
          if(cached){
            const definition=findSmartDownloadDefinition(catalogDefinitionsFromManifest(cached.manifest),`${provider.metadata.id}:${collectionId}`);
            datasetUrl=definition?.parts[0]?.url;
          }
        }catch{ /* fall back to the provider URL */ }
      }
    }
    return reference => {
      if(datasetUrl) return datasetUrl;
      try{
        return provider.hadithResourceUrl?.(reference,translationId) ?? provider.metadata.baseUrl;
      }catch{
        return provider.metadata.baseUrl;
      }
    };
  }

  private hadithCollectionName(collections:CollectionDefinition[]|undefined,collectionId:string):string {
    return collections?.find(collection=>collection.id===collectionId)?.name ?? collectionId;
  }

  /**
   * Navigation must survive a cancelled or superseded operation. Reusing the live
   * operation keeps Insert and Back working; when another command has cancelled
   * it, begin a fresh operation instead of silently doing nothing.
   */
  private hadithPreviewNavigation(options:{
    editor:Editor|null;
    refs:readonly HadithReference[];
    id:number;
    signal:AbortSignal;
    opts:OutputOptions;
    collections?:CollectionDefinition[];
    modal:PreviewTarget;
    back?:()=>void;
  }):PreviewNavigation {
    const {editor,refs,id,signal,opts,collections,modal,back}=options;
    const navigationStep=hadithNavigationStep(refs);
    const currentOperation=()=>this.operations.isCurrent(id) ? {id,signal} : this.operations.begin();
    const navigate=(next:readonly HadithReference[])=>{
      const operation=currentOperation();
      void this.fetchAndInsertHadith(editor,next,operation.id,operation.signal,opts,collections,modal,back);
    };
    return {
      currentReference:hadithReferenceLabel(refs),
      onBack:back ?? (editor ? () => {
        const operation=currentOperation();
        void this.chooseHadithOptions(editor,refs,operation.id,operation.signal,collections,opts);
      } : undefined),
      onPrevious:()=>navigate(shiftHadithReferences(refs,-1,navigationStep)),
      onNext:()=>navigate(shiftHadithReferences(refs,1,navigationStep)),
      onShiftPrevious:()=>navigate(shiftHadithSelection(refs,-1)),
      onShiftNext:()=>navigate(shiftHadithSelection(refs,1)),
      onDecreaseRange:()=>navigate(resizeHadithReferences(refs,-1)),
      onIncreaseRange:()=>navigate(resizeHadithReferences(refs,1)),
      onDecreaseRangeBy5:()=>navigate(resizeHadithReferences(refs,-1,5)),
      onIncreaseRangeBy5:()=>navigate(resizeHadithReferences(refs,1,5)),
      onGoTo:value => {
        const collectionId=refs[0]?.collectionId;
        if(!collectionId) return;
        const parsed=parseHadithReferences(value.includes(':')?value:`${collectionId}:${value}`);
        if(!parsed){new Notice('Invalid Hadith reference.');return;}
        navigate(clampHadithReferences(parsed));
      },
    };
  }

  /** Normalize and format the found and missing parts of one requested reference. */
  private formatHadithOutcome(outcome:HadithFetchOutcome,collections:CollectionDefinition[]|undefined,opts:OutputOptions,provider:import('./domain/provider').HadithProvider,resourceUrl?:string):string {
    const { normalizeArabic, normalizeEnglish, normalizeGrades } = createNormalizers(this.pluginSettings);
    const transformed:HadithResult[]=outcome.results.map(result=>{
      const gradedResult=applyDefaultHadithGrading(result);
      // Shallow copies keep provider-owned objects untouched while the pipeline
      // replaces the fields it normalizes.
      const item:HadithResult={...gradedResult,source:{...gradedResult.source}};
      if (item.arabicIsnad) item.arabicIsnad=normalizeArabic(item.arabicIsnad);
      if (item.arabic) item.arabic=normalizeArabic(item.arabic);
      if (item.englishIsnad) item.englishIsnad=normalizeEnglish(item.englishIsnad);
      if (item.english) item.english=normalizeEnglish(item.english);
      item.grades=normalizeGrades(item.grades);
      const destination=hadithLinkDestinationForReference(this.pluginSettings.hadithLinkDestination,provider.metadata.id,item.reference.collectionId,item.reference.referenceSystem === 'provider');
      if (destination) {
        const link=buildHadithSourceUrl(destination,item.reference.collectionId,item.reference.hadithNumber);
        if(link) item.source.sourceUrl=link;
      }
      return item;
    });
    const hadithMarkdown=transformed.length===0
      ? ''
      : transformed.length===1
        ? formatHadith(transformed[0]!, {...this.pluginSettings.formatting,showLink:opts.link}, opts)
        : formatHadithRange(transformed, {...this.pluginSettings.formatting,showLink:opts.link}, opts);
    // A missing reference is rendered inside the already-open preview instead
    // of throwing, so found Hadith and the modal both survive the attempt.
    const missingMarkdown=formatMissingHadithCallouts(outcome.missing.map(miss=>({
      collectionName:this.hadithCollectionName(collections,miss.reference.collectionId),
      reference:miss.reference,
      details:errorToNotice(miss.error),
      ...(resourceUrl ? {resourceUrl} : {}),
    })));
    return [hadithMarkdown,missingMarkdown].filter(Boolean).join('\n\n');
  }

  /**
   * Fetch Hadith in the preview. The modal opens immediately with one placeholder
   * per individual Hadith number; each placeholder is replaced as that number
   * settles, so a slow install never leaves the user staring at a blank dialog.
   * Navigation keeps the original references so ranges still move as a unit.
   */
  private async fetchAndInsertHadith(editor:Editor|null, refs:readonly HadithReference[], id:number, signal:AbortSignal, opts:OutputOptions = this.pluginSettings.lastHadithOptions, collections?:CollectionDefinition[], preview?:PreviewTarget, back?:()=>void, progress?:FetchProgressReporter) {
    this.activeFetchProgress=progress;
    const generation=++this.hadithFetchGeneration;
    const isCurrent=()=>generation===this.hadithFetchGeneration && this.operations.isCurrent(id);
    let modal:PreviewTarget|undefined=preview;
    let resourceUrlFor:((reference:HadithReference)=>string)|undefined;
    try {
      progress?.('fetching');
      const clamped=clampHadithReferences(refs);
      const provider = this.registry.getHadith(this.pluginSettings.hadithProvider);
      assertHadithFetchLimit(clamped, await this.hadithEffectiveFetchLimit(provider, clamped));
      if(!isCurrent()) return;
      const items=expandHadithReferences(clamped);
      if(provider.capabilities.arabicText !== true) opts={...opts,arabic:false};

      const resolveResourceUrl=await this.hadithResourceUrlResolver(provider,clamped,this.pluginSettings.hadithTranslation);
      resourceUrlFor=resolveResourceUrl;
      const sections=new Map<number,string>();
      items.forEach((reference,index)=>sections.set(index,formatHadithFetchPlaceholder({
        collectionName:this.hadithCollectionName(collections,reference.collectionId),
        referenceLabel:hadithReferenceLabel([reference]),
        url:resolveResourceUrl(reference),
      })));
      const compose=()=>items.map((_,index)=>sections.get(index)).filter((value):value is string=>Boolean(value)).join('\n\n');

      const target=preview ?? new PreviewModal(
        this.app,
        compose(),
        edited => { if (editor) this.insertMarkdownBelowCursor(editor,edited); },
      );
      modal=target;
      target.setNavigation(this.hadithPreviewNavigation({editor,refs:clamped,id,signal,opts,collections,modal:target,back}));
      if(preview) target.setMarkdown(compose());
      else this.openCommandModal('hadith-flow', target as PreviewModal);
      if(!isCurrent()) return;

      const translations = await provider.listTranslations({signal});
      const translation = this.selectHadithTranslation(translations);
      if(!translation) throw new AppError('No Hadith translation is configured for this provider.','validation');
      if(!isCurrent()) return;

      const local = await this.hadithRequestIsLocal(provider, clamped, translation.id);
      if(!isCurrent()) return;
      if(!local && provider.capabilities.wholeBookDownload){
        const collectionName=this.hadithCollectionName(collections,clamped[0]?.collectionId ?? '');
        progress?.('downloading',`Downloading ${collectionName} — this provider downloads the whole book the first time.`);
      }

      const debugEnabled=this.pluginSettings.debugMode && opts.debugText !== false;
      const debugStart=this.debugRequestStart();
      const debugResourceUrls=new Set<string>();
      const debugItems=new Map<number,HadithDebugItem>();
      const buildPreviewMarkdown=()=>{
        let markdown=compose();
        if(debugEnabled && debugItems.size){
          markdown=this.prependDebugCallout(markdown,this.hadithDebugLines(
            provider.metadata.name,
            provider.metadata.id,
            debugItems,
            debugResourceUrls,
            debugStart,
          ));
        }
        return markdown;
      };
      const applyPreview=()=>{
        if(!debugEnabled && target.setSections){
          target.setSections(items.map((_,index)=>sections.get(index) ?? ''));
          return;
        }
        target.setMarkdown(buildPreviewMarkdown());
      };
      // Track which sections received a real outcome, so a short-circuited loop
      // can turn the remaining placeholders into failures before the final commit.
      const settled=new Set<number>();
      const failUnsettledSections=(details:string)=>{
        items.forEach((reference,index)=>{
          if(settled.has(index)) return;
          const resourceUrl=resourceUrlFor?.(reference);
          if(resourceUrl) debugResourceUrls.add(resourceUrl);
          sections.set(index,formatHadithFailureCallout({
            collectionName:this.hadithCollectionName(collections,reference.collectionId),
            referenceLabel:hadithReferenceLabel([reference]),
            details,
            ...(resourceUrl ? {resourceUrl} : {}),
          }));
          settled.add(index);
        });
      };
      let firstError:unknown=undefined;
      let offlineError:OfflineDatabaseRequiredError|undefined=undefined;
      await mapWithConcurrency(items.map((reference,index)=>({reference,index})),4,async item=>{
        if(!isCurrent() || offlineError) return;
        const cachedBefore=debugEnabled ? await this.hadithItemIsCached(provider,item.reference,translation.id) : false;
        let itemError:unknown=undefined;
        try{
          const outcome=await fetchHadithReferencesWithMisses(provider,[item.reference],translation,{signal},Number.POSITIVE_INFINITY);
          if(!isCurrent()) return;
          const resourceUrl=resourceUrlFor?.(item.reference);
          if(resourceUrl) debugResourceUrls.add(resourceUrl);
          if(!outcome.results.length) itemError=outcome.missing[0]?.error
            ?? new AppError('The selected provider returned no Hadith for this reference.','parse');
          const block=this.formatHadithOutcome(outcome,collections,opts,provider,resourceUrl);
          sections.set(item.index,block || formatHadithFailureCallout({
            collectionName:this.hadithCollectionName(collections,item.reference.collectionId),
            referenceLabel:hadithReferenceLabel([item.reference]),
            details:'The selected provider returned no Hadith for this reference.',
            ...(resourceUrl ? {resourceUrl} : {}),
          }));
          settled.add(item.index);
        }catch(error){
          if(!isCurrent()) return;
          itemError=error;
          if(error instanceof OfflineDatabaseRequiredError) offlineError ??= error;
          else firstError ??= error;
          const resourceUrl=resourceUrlFor?.(item.reference);
          if(resourceUrl) debugResourceUrls.add(resourceUrl);
          sections.set(item.index,formatHadithFailureCallout({
            collectionName:this.hadithCollectionName(collections,item.reference.collectionId),
            referenceLabel:hadithReferenceLabel([item.reference]),
            details:errorToNotice(error),
            ...(resourceUrl ? {resourceUrl} : {}),
          }));
          settled.add(item.index);
        }finally{
          if(isCurrent()){
            if(debugEnabled){
              const source=await this.hadithItemSource(provider,item.reference,translation.id,cachedBefore);
              if(isCurrent()) debugItems.set(item.index,{
                index:item.index,
                label:`${this.hadithCollectionName(collections,item.reference.collectionId)} ${hadithReferenceLabel([item.reference])}`,
                source,
                ...(itemError!==undefined ? {error:itemError} : {}),
              });
            }
            if(isCurrent()) applyPreview();
          }
        }
      });
      if(!isCurrent()) return;

      // An offline database error stops the remaining fetches. Replace their
      // placeholders now so dismissing the install prompt cannot leave
      // "Fetching ..." sections behind in the preview.
      if(offlineError) failUnsettledSections(errorToNotice(offlineError));

      progress?.('formatting');
      // Always apply the final composition: a fully cached item can finish without
      // its per-item render becoming the last visible state.
      applyPreview();

      if(offlineError){
        void this.promptForOfflineCollection(offlineError,()=>{
          if(this.operations.isCurrent(id)) void this.fetchAndInsertHadith(editor,clamped,id,signal,opts,collections,target,back);
        },id);
        return;
      }
      if(firstError){
        const collectionId=clamped[0]?.collectionId;
        const detail=errorToNotice(firstError);
        if(collectionId && isInternetUnavailable(firstError)){
          new Notice(`Internet is not reachable. Check your connection.\n${detail}`,12000);
          return;
        }
        if(collectionId && this.shouldOfferHadithDownload(firstError)){
          new Notice(detail,8000);
          void this.promptForMissingHadithBook(this.pluginSettings.hadithProvider,collectionId,firstError,()=>{
            if(this.operations.isCurrent(id)) void this.fetchAndInsertHadith(editor,clamped,id,signal,opts,collections,target,back);
          },id);
          return;
        }
        new Notice(detail);
      }
    } catch (error) {
      if(!isCurrent()) return;
      const fallbackRefs=clampHadithReferences(refs);
      if(error instanceof OfflineDatabaseRequiredError){
        // The preview may already show per-item placeholders. Replace them before
        // offering the download so a declined prompt leaves a settled failure.
        const resourceUrl=fallbackRefs[0] && resourceUrlFor ? resourceUrlFor(fallbackRefs[0]) : undefined;
        modal?.setMarkdown(formatHadithFailureCallout({
          collectionName:this.hadithCollectionName(collections,fallbackRefs[0]?.collectionId ?? ''),
          referenceLabel:hadithReferenceLabel(fallbackRefs),
          details:errorToNotice(error),
          ...(resourceUrl ? {resourceUrl} : {}),
        }));
        void this.promptForOfflineCollection(error,()=>{
          if(this.operations.isCurrent(id)) void this.fetchAndInsertHadith(editor,fallbackRefs,id,signal,opts,collections,modal,back);
        },id);
        return;
      }
      const detail=errorToNotice(error);
      if(modal){
        const resourceUrl=fallbackRefs[0] && resourceUrlFor ? resourceUrlFor(fallbackRefs[0]) : undefined;
        modal.setMarkdown(formatHadithFailureCallout({
          collectionName:this.hadithCollectionName(collections,fallbackRefs[0]?.collectionId ?? ''),
          referenceLabel:hadithReferenceLabel(fallbackRefs),
          details:detail,
          ...(resourceUrl ? {resourceUrl} : {}),
        }));
      }
      const collectionId=fallbackRefs[0]?.collectionId;
      if(collectionId && isInternetUnavailable(error)){
        new Notice(`Internet is not reachable. Check your connection.\n${detail}`,12000);
        return;
      }
      if(collectionId && this.shouldOfferHadithDownload(error)){
        new Notice(detail,8000);
        void this.promptForMissingHadithBook(this.pluginSettings.hadithProvider,collectionId,error,()=>{
          if(this.operations.isCurrent(id)) void this.fetchAndInsertHadith(editor,fallbackRefs,id,signal,opts,collections,modal,back);
        },id);
        return;
      }
      if(!modal) new Notice(detail);
    } finally {
      if(this.activeFetchProgress===progress) this.activeFetchProgress=undefined;
    }
  }

  /**
   * A Sunnah.com fetch request arrived before its collection was downloaded.
   * Offer the requested book or the complete snapshot, then retry the original
   * fetch. Declining does not change settings, so the prompt only reappears when
   * the user asks for another missing collection later.
   */
  private async promptForOfflineCollection(error:OfflineDatabaseRequiredError,retry:()=>void,operationId:number):Promise<void>{
    let definitions:OfflineDatabaseDefinition[]=[];
    try{
      definitions=await this.offlineCatalogForPrompt();
    }catch(manifestError){
      new Notice(manifestError instanceof DataManifestError ? manifestError.message : 'The offline library is unavailable. No download was offered.');
      return;
    }
    if(!this.operations.isCurrent(operationId)) return;
    const available=definitions.filter(definition=>definition.providerId===error.providerId && isPublishedOfflineDataset(definition));
    const requested=available.find(definition=>definition.id===error.databaseId);
    if(!requested){
      new Notice(`${error.label} is not available in the published offline library.`);
      return;
    }
    const install=async(items:readonly OfflineDatabaseDefinition[],signal:AbortSignal,progress:(message:string)=>void):Promise<void>=>{
      for(let index=0;index<items.length;index++){
        const definition=items[index]!;
        const prefix=items.length>1 ? `${index+1}/${items.length}: ${definition.label}` : definition.label;
        progress(`Downloading ${prefix}…`);
        await this.installOfflineDatabase(definition,signal,update=>{
          const percent=update.total>0?Math.round((update.completed/update.total)*100):0;
          progress(`Downloading ${prefix}… ${percent}%`);
        });
      }
    };
    this.openCommandModal('offline-collection-prompt', new OfflineCollectionPromptModal(this.app,{
      providerName:'Sunnah.com',
      date:error.snapshotDate ?? SUNNAHCOM_DATASET_DATE,
      collectionLabel:requested.label,
      allCount:available.length,
      onDownloadRequested:(signal,progress)=>install([requested],signal,progress),
      onDownloadAll:(signal,progress)=>install(available,signal,progress),
      onComplete:retry,
    }));
  }

  private shouldOfferHadithDownload(error:unknown):boolean {
    if(!(error instanceof AppError)) return false;
    return shouldOfferOfflineBookDownload(error.kind, error.status, this.pluginSettings.promptHadithBookDownload !== false);
  }

  /**
   * Offer a GitHub-only download when an online Hadith fetch cannot reach the
   * provider. Declining is silent; disabling the prompt is persisted.
   */
  private async promptForMissingHadithBook(providerId:string,collectionId:string,error:unknown,retry:()=>void,operationId:number):Promise<void>{
    let definitions:OfflineDatabaseDefinition[]=[];
    try{
      definitions=await this.offlineCatalogForPrompt();
    }catch(manifestError){
      new Notice(manifestError instanceof DataManifestError ? manifestError.message : 'The offline library is unavailable. No download was offered.');
      return;
    }
    if(!this.operations.isCurrent(operationId)) return;
    const definition=findHadithOfflineDefinition(definitions.filter(isPublishedOfflineDataset),providerId,collectionId);
    if(!definition){
      new Notice(errorToNotice(error));
      return;
    }
    this.openCommandModal('missing-book-prompt', new MissingHadithBookPromptModal(this.app,{
      bookLabel:definition.label,
      sizeBytes:definition.dataset?.size,
      onDownload:async(signal,onProgress)=>{
        let domain=downloadDomain(definition.parts[0]?.url);
        const installed=await this.installOfflineDatabase(definition,signal,progress=>{
          domain=downloadDomain(progress.url ?? definition.parts[0]?.url);
          onProgress(progress);
        });
        new Notice(`${installSuccessMessage(installed,domain,definition.dataset?.size)} Manage offline databases in: Quran and Hadith Fetcher → General → Offline Databases → Manage.`,12000);
        return installed;
      },
      onComplete:retry,
      onDisablePrompt:()=>{
        this.pluginSettings.promptHadithBookDownload=false;
        void this.saveSettings();
        new Notice('Download prompts disabled. Re-enable in Settings → General → Offline Databases.',8000);
      },
    }));
  }
}

function mangleFormatting(pluginSettings:Settings):Settings { return {...pluginSettings, formatting:{...DEFAULT_FORMATTING,...pluginSettings.formatting}}; }
