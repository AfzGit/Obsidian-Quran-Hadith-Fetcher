import { Editor, MarkdownView, Modal, Notice, Platform, Plugin, setIcon } from 'obsidian';
import { ObsidianHttpClient } from './core/http';
import { OperationManager } from './core/operation';
import { mapWithConcurrency } from './core/fetch';
import { withTimeout } from './core/timeout';
import { errorToNotice, AppError, isInternetUnavailable } from './core/errors';
import { formatHealthReport } from './core/health';
import { DEFAULT_FORMATTING, formatHadith, formatQuran } from './core/formatting';
import { rawHadithCallout, rawQuranCallout } from './core/debug-raw';
import { collectTopLevelCalloutBlocks } from './core/preview-callouts';
import { debugLog, debugSourceLines, prependDebugCallout as formatDebugCallout, setDebugLoggingEnabled, type DebugSourceStatus } from './core/debug';
import type { FetchSourceEvent, HadithProvider } from './domain/provider';
import { normalizeBlessing, normalizeStandaloneRa, transformFetchedEnglishText, transformFetchedArabicText, transformFetchedHadithGrades, transformFetchedQuranAyah } from './core/normalization';
import { buildHadithSourceUrl, hadithLinkDestinationForReference, makeQuranUrl, providerDisplayLabel, QURAN_WEBSITES, validateTemplate } from './core/url';
import { fetchHadithReferencesWithMisses, expandHadithReferences, assertHadithFetchLimit, countHadithReferences, type HadithFetchOutcome } from './core/hadith-references';
import { formatHadithFailureCallout, formatHadithFetchPlaceholder, formatMissingHadithCallouts } from './core/hadith-errors';
import { parseHadithReferences, parseQuranReference } from './parsing/references';
import { planSelectionInsertion, scanSelectedReferences, selectedReferenceIdentity, selectionLineInsertionAction, type ScannedReferenceToken, type SelectedReference, type SelectionEdit, type SelectionLineTarget } from './parsing/selection-references';
import { calloutMarkdownForLineInsertion, ensureBlankLineAfterCallouts } from './core/callout-spacing';
import { formatReferenceErrorCallout } from './core/selection-errors';
import { hadithNavigationStep, hadithReferenceLabel, quranNavigationStep, quranReferenceLabel } from './core/reference-navigation';
import { decrementHadithEndReference, decrementHadithStartReference, decrementQuranEnd, decrementQuranStart, incrementHadithEndReference, incrementHadithStartReference, incrementQuranEnd, incrementQuranStart, isHadithRangeReference, isQuranRangeReference, shiftHadithValue } from './core/preview-range';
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
import { TanzilProvider } from './providers/tanzil/provider';
import { SunnahComProvider, SUNNAHCOM_DATASET_DATE } from './providers/sunnahcom/provider';
import { HadithPagesProvider } from './providers/hadith-pages/provider';
import { SunanIoProvider } from './providers/sunan-io/provider';
import { AllHadithBooksProvider } from './providers/all-hadith-books/provider';
import { Spa5kTafsirProvider } from './providers/tafsir-spa5k/provider';
import { UmmahApiTafsirProvider } from './providers/tafsir-ummahapi/provider';
import { ObsidianOfflineDatabaseStore } from './obsidian/offline-store';
import { offlineCacheBudget } from './core/offline-cache';
import { ProviderFairCacheStore } from './core/cache';
import { ObsidianOfflineCatalogStore } from './obsidian/offline-catalog-store';
import { DataManifestError, isPublishedOfflineDataset, loadDataManifest, type DataManifest } from './core/data-manifest';
import { findHadithOfflineDefinition } from './core/offline-filter';
import { offlineFetchLimitMessage, quranOfflineRequirements, tafsirOfflineRequirement } from './core/offline-requirements';
import { catalogDefinitionsFromManifest, mergeOfflineCatalog, offlineCatalogRefreshReason } from './core/offline-catalog-cache';
import { withoutRetiredOfflineProviders } from './core/offline-catalog';
import { buildHadithProviderOfflineTarget, buildQuranProviderOfflineTarget, buildTafsirProviderOfflineTarget, type ProviderOfflineTarget } from './core/provider-offline';
import { downloadDomain, downloadProgressTitle, installSuccessMessage, shouldOfferOfflineBookDownload } from './core/offline-feedback';
import { findSmartDownloadDefinition, shouldSmartDownloadDatabases } from './core/smart-download';
import { migrateSettings, MAX_FETCH_LIMIT, type Settings } from './settings/model';
import { AllInOneModal, ChoiceModal, CollectionModal, CommandVisibilityModal, ConfirmModal, InputModal, OptionsModal, PreviewModal, QuranSurahModal, OfflineDatabaseModal, OfflineCollectionPromptModal, MissingHadithBookPromptModal, createOfflineProgressNotice, type FetchProgressReporter, type PreviewBooleanOptionKey, type PreviewNavigation, type PreviewOptionToggle, type PreviewTarget } from './obsidian/modals';
import { ALL_IN_ONE_VIEW_TYPE, AllInOneView, type AllInOneViewHost, type AllInOneViewState } from './obsidian/all-in-one-view';
import { SURAH_NAMES } from './core/quran';
import { groupTafsirDefinitions, preferredTafsirDefinition } from './core/tafsir';
import { COMMAND_DEFINITIONS, type CommandId } from './core/commands';
import { languageName, languageTextLabel, sanitizeLanguageCode } from './core/languages';
import { FetcherSettingTab } from './obsidian/settings-tab';
import { setAccessKeysEnabled, resetAccessKeysEnabled } from './obsidian/access-keys';
import { createQuickLensExtension, type QuickLensHost } from './obsidian/quick-lens-extension';
import { createQuickLensReading, type ReadingLookupLocation } from './obsidian/quick-lens-reading';
import { QuickLensHoverPreview } from './obsidian/quick-lens-hover';
import { isQuickLensAvailable, type QuickLensAction } from './core/quick-lens';
import type { Ayah, CollectionDefinition, HadithReference, HadithResult, OutputOptions, ProviderKind, QuranReference, QuranResult, TafsirDefinition, TafsirResult, TranslationDefinition } from './domain/models';
import type { OfflineCatalogInfo, OfflineDatabaseDefinition, InstalledOfflineDatabase, OfflineInstallProgress } from './domain/offline';
import { OfflineDatabaseRequiredError } from './domain/offline';
interface HadithDebugItem { index:number; label:string; source:string; error?:unknown; }
interface SelectedReferenceEntry { reference:SelectedReference; kind:'quran'|'hadith'; identity:string; error?:string; offlineError?:OfflineDatabaseRequiredError; block?:string; blocks?:string[]; rawCallouts?:Map<string,string>; }
interface LastQuranFetch { kind:'quran'; reference:QuranReference; options:OutputOptions; }
interface LastHadithFetch { kind:'hadith'; references:HadithReference[]; options:OutputOptions; collections?:CollectionDefinition[]; }
interface LastSelectedFetch { kind:'selected'; references:SelectedReference[]; collections:CollectionDefinition[]; options:{quran:OutputOptions;hadith:OutputOptions}; }
type LastFetchRequest=LastQuranFetch|LastHadithFetch|LastSelectedFetch;
interface ReferencePreviewInsertion { lines:readonly SelectionLineTarget[]; tokensByLine:readonly (readonly ScannedReferenceToken[])[]; lineCount:number; }
const ONLINE_HADITH_REQUEST_LIMIT = 200;
const EDITOR_ONLY_COMMANDS = new Set<CommandId>(['normalize-salutations','convert-ra']);
const REFERENCE_DETECTION_URL='https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/blob/main/docs/reference-detection.md';
function referenceDetectionNotice(reference:string):DocumentFragment {
  const fragment=createFragment();
  fragment.append(`Failed to find reference ${reference}, see `);
  const link=createEl('a',{text:'Reference detection',href:REFERENCE_DETECTION_URL,attr:{target:'_blank',rel:'noopener noreferrer'}});
  fragment.append(link,' to understand usage. You can additionally add custom aliases under ');
  fragment.append(createEl('code',{text:'Quran and Hadith Fetcher settings > Quick Lens > Edit Surah/Hadith Aliases'}));
  return fragment;
}
const QURAN_PROVIDER_DEFAULTS: Record<string,[string,string]> = {
  'alquran-cloud':['en','en.hilali'], 'quran-unlocked':['en','hilali-khan'], 'quran-api':['en','eng-muhammadtaqiudd'],
  'quran-project':['en','en'], ummahapi:['en','sahih_international'], quranpedia:['en','1948'], quranenc:['en','english_hilali_khan'], tanzil:['en','en.hilali'],
};
function clampQuranReference(reference:QuranReference):QuranReference {
  const max=AYAH_COUNTS[reference.surah-1] ?? 1;
  const length=Math.min(max,Math.max(1,reference.endAyah-reference.startAyah+1));
  const latestStart=max-length+1;
  const start=Math.min(Math.max(1,reference.startAyah),latestStart);
  const end=Math.min(max,start+length-1);
  return {...reference,startAyah:start,endAyah:end};
}
function clampHadithNumber(value:HadithReference['hadithNumber']):HadithReference['hadithNumber'] {
  return shiftHadithValue(value,1,0);
}
function clampHadithReferences(references:readonly HadithReference[]):HadithReference[] {
  return references.map(reference=>{
    const hadithNumber=clampHadithNumber(reference.hadithNumber);
    if(reference.endHadithNumber===undefined) return {...reference,hadithNumber};
    let endHadithNumber=clampHadithNumber(reference.endHadithNumber);
    if(typeof hadithNumber==='number'&&typeof endHadithNumber==='number'&&endHadithNumber<hadithNumber) endHadithNumber=hadithNumber;
    return {...reference,hadithNumber,...(endHadithNumber===hadithNumber?{}:{endHadithNumber})};
  });
}
function shiftQuranReference(reference:QuranReference,direction:-1|1,distance=1):QuranReference {
  const max=AYAH_COUNTS[reference.surah-1] ?? Math.max(1,reference.endAyah);
  const length=Math.min(max,Math.max(1,reference.endAyah-reference.startAyah+1));
  const latestStart=max-length+1;
  const start=Math.min(latestStart,Math.max(1,reference.startAyah+direction*distance));
  return {...reference,startAyah:start,endAyah:Math.min(max,start+length-1)};
}
function resizeQuranReference(reference:QuranReference,direction:-1|1,distance=1):QuranReference {
  const max=AYAH_COUNTS[reference.surah-1] ?? Math.max(1,reference.endAyah);
  if(reference.startAyah===reference.endAyah){
    if(direction<0) return reference;
    const end=Math.min(max,reference.startAyah+distance);
    return end===reference.endAyah ? reference : {...reference,endAyah:end};
  }
  if(direction>0){
    const end=Math.min(max,reference.endAyah+distance);
    return end===reference.endAyah ? reference : {...reference,endAyah:end};
  }
  const end=Math.max(reference.startAyah,reference.endAyah+direction*distance);
  return end===reference.endAyah ? reference : {...reference,endAyah:end};
}
function shiftHadithReferences(references:readonly HadithReference[],direction:-1|1,distance=1):HadithReference[] {
  const shifted=references.map(reference=>({...reference}));
  if(!shifted.length) return shifted;
  const target=shifted[direction>0 ? shifted.length-1 : 0]!;
  if(target.endHadithNumber!==undefined && target.endHadithNumber!==target.hadithNumber){
    if(typeof target.hadithNumber==='number' && typeof target.endHadithNumber==='number'){
      const length=target.endHadithNumber-target.hadithNumber+1, start=Math.max(1,target.hadithNumber+direction*distance);
      target.hadithNumber=start; target.endHadithNumber=start+length-1;
      return shifted;
    }
    if(typeof target.hadithNumber==='string' && typeof target.endHadithNumber==='string'){
      const start=shiftHadithValue(target.hadithNumber,direction,distance), end=shiftHadithValue(target.endHadithNumber,direction,distance);
      if(start!==target.hadithNumber || end!==target.endHadithNumber){
        target.hadithNumber=start;
        if(end===start) delete target.endHadithNumber; else target.endHadithNumber=end;
      }
      return shifted;
    }
  }
  target.hadithNumber=shiftHadithValue(target.hadithNumber,direction,distance);
  delete target.endHadithNumber;
  return shifted;
}
function resizeHadithReferences(references:readonly HadithReference[],direction:-1|1,distance=1):HadithReference[] {
  if(references.length!==1) return references.map(reference=>({...reference}));
  const target={...references[0]!};
  if(typeof target.hadithNumber==='number'){
    if(typeof target.endHadithNumber!=='number'){ if(direction>0) target.endHadithNumber=target.hadithNumber+distance; }
    else { const end=target.endHadithNumber+direction*distance; if(end<=target.hadithNumber) delete target.endHadithNumber; else target.endHadithNumber=end; }
  }
  return [target];
}
function shiftHadithSelection(references:readonly HadithReference[],direction:-1|1,distance=1):HadithReference[] {
  return references.map(reference=>{
    const hadithNumber=shiftHadithValue(reference.hadithNumber,direction,distance), shifted:HadithReference={...reference,hadithNumber};
    if(reference.endHadithNumber!==undefined){
      if(typeof reference.endHadithNumber==='number'&&typeof reference.hadithNumber==='number'&&typeof hadithNumber==='number'){
        const length=reference.endHadithNumber-reference.hadithNumber+1;
        if(length>1) shifted.endHadithNumber=hadithNumber+length-1; else delete shifted.endHadithNumber;
      }else if(typeof reference.endHadithNumber==='string'&&typeof reference.hadithNumber==='string'){
        const end=shiftHadithValue(reference.endHadithNumber,direction,distance);
        if(end===hadithNumber) delete shifted.endHadithNumber; else shifted.endHadithNumber=end;
      }
    }
    return shifted;
  });
}
function withPreviewOption(opts:OutputOptions,key:PreviewBooleanOptionKey,value:boolean):OutputOptions {
  const next={...opts};
  switch(key){
    case 'arabic': next.arabic=value; break;
    case 'english': next.english=value; break;
    case 'grading': next.grading=value; break;
    case 'link': next.link=value; break;
    case 'quranFootnotes': next.quranFootnotes=value; break;
    case 'tafsir': next.tafsir=value; break;
    case 'debugText': next.debugText=value; break;
  }
  return next;
}
function formatHadithReferences(references:readonly HadithReference[]):string {
  return references.map(r=>r.endHadithNumber!==undefined&&r.endHadithNumber!==r.hadithNumber ? `${r.hadithNumber}-${r.endHadithNumber}` : String(r.hadithNumber)).join(',');
}
const labelledName=(item:{name:string;author?:string}|undefined, fallback:string):string =>
  !item ? fallback : item.author ? `${item.name} — ${item.author}` : item.name;
const translationSelectionLabel=(translation:{id:string;language:string;name:string;author?:string}):string=>{
  const language=languageName(translation.language), author=translation.author?.trim(), name=translation.name?.trim();
  return author && author.toLocaleLowerCase('en-US')!==language.toLocaleLowerCase('en-US') ? author
    : name && name.toLocaleLowerCase('en-US')!==language.toLocaleLowerCase('en-US') ? name : translation.id;
};
function applyDefaultHadithGrading(result:HadithResult):HadithResult {
  const collection=result.reference.collectionId.toLocaleLowerCase('en-US');
  return result.grades.length===0 && (collection==='bukhari' || collection==='muslim') ? {...result,grades:[{id:'default-sahih',text:'Sahih'}]} : result;
}
function createNormalizers(s: Settings) {
  const options={ textConversionsEnabled:s.textConversionsEnabled, blessingNormalization:s.blessingNormalization, raNormalization:s.raNormalization, romanEnglish:s.romanEnglish, codeSyntaxMode:s.formatting.codeSyntaxMode, replacementRules:s.replacementRules } as const;
  return {
    normalizeEnglish:(text:string)=>transformFetchedEnglishText(text,options), normalizeArabic:(text:string)=>transformFetchedArabicText(text,options),
    normalizeGrades:<T extends {text:string; author?:string}>(grades:readonly T[])=>transformFetchedHadithGrades(grades,options),
    normalizeQuranAyah:(ayah:Ayah):Ayah=>transformFetchedQuranAyah(ayah,options),
  };
}
type Normalizers = ReturnType<typeof createNormalizers>;
export default class QuranHadithFetcherPlugin extends Plugin {
  declare pluginSettings: Settings;
  private readonly registry=new ProviderRegistry(); private readonly operations=new OperationManager(); private readonly pendingCommands=new Set<CommandId>(); private readonly commandModals=new Map<string,Modal>(); private readonly http=new ObsidianHttpClient();
  private offlineStore!:ObsidianOfflineDatabaseStore; private offlineCatalogStore!:ObsidianOfflineCatalogStore;
  private lastActiveEditor:Editor|null=null; private settingsSaveQueue:Promise<void>=Promise.resolve(); private settingsSaveTimer:number|null=null;
  private quickLensToggled=false; private quickLensCollections:readonly CollectionDefinition[]=[]; private quickLensCollectionsFor='';
  private quickLensCollectionsGeneration=0; private quickLensCollectionsLoading:Promise<void>|null=null;
  private readonly quickLensRefreshListeners=new Set<()=>void>(); private readonly quickLensActiveEditors=new Set<object>();
  private quickLensStatusEl:HTMLElement|null=null; private quickLensHover:QuickLensHoverPreview|null=null; private readonly quickLensHoverCache=new Map<string,string[]>();
  private readonly ambientController=new AbortController(); private activeFetchProgress?:FetchProgressReporter; private lastFetch:LastFetchRequest|null=null;
  private hadithFetchGeneration=0; private tafsirProviderGeneration=0; private smartCatalogRetryAt=0;
  private readonly smartInstallRetryAt=new Map<string,number>();
  private offlineCatalogMemo:{source:unknown;definitions:OfflineDatabaseDefinition[]}|null=null;
  private offlineCatalogForPromptPromise:Promise<OfflineDatabaseDefinition[]>|null=null;
  override async onload():Promise<void> {
    this.pluginSettings=migrateSettings(await this.loadData());
    setDebugLoggingEnabled(this.pluginSettings.debugMode);
    const pluginDir=this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`, budget=offlineCacheBudget(Platform.isMobile);
    this.offlineStore=new ObsidianOfflineDatabaseStore(this.app,pluginDir,undefined,{
      cache:budget, cacheEnabled:()=>this.pluginSettings.cacheEnabled, idleTtlMs:()=>this.pluginSettings.idleUnloadMinutes*60_000, idleMinEstimatedBytes:budget.idleMinEstimatedBytes,
    });
    this.offlineCatalogStore=new ObsidianOfflineCatalogStore(this.app,pluginDir);
    void this.refreshOfflineCatalogAfterUpdate();
    void this.offlineStore.recoverInterruptedInstalls().catch(error=>console.warn('[Quran Hadith Fetcher] Offline recovery failed; it will be retried when databases are listed.',error));
    setAccessKeysEnabled(()=>this.pluginSettings.accessKeysEnabled);
    const resultCache=new ProviderFairCacheStore(), cacheEnabled=()=>this.pluginSettings.cacheEnabled;
    const idleOptions={ idleMinutes:()=>this.pluginSettings.idleUnloadMinutes, minEstimatedBytes:budget.idleMinEstimatedBytes };
    const quranProviders=[
      new TanzilProvider(this.http,cacheEnabled,this.offlineStore,resultCache,()=>this.pluginSettings.tanzilQuranText),
      new AlQuranCloudProvider(this.http,cacheEnabled,resultCache), new QuranUnlockedProvider(this.http,cacheEnabled,resultCache),
      new QuranApiProvider(this.http,cacheEnabled,this.offlineStore,resultCache), new QuranProjectProvider(this.http,cacheEnabled,this.offlineStore,resultCache),
      new UmmahApiQuranProvider(this.http,cacheEnabled,resultCache), new QuranpediaProvider(this.http,cacheEnabled,this.offlineStore,resultCache), new QuranEncProvider(this.http,cacheEnabled,this.offlineStore,resultCache) ];
    const hadithUnlocked=new HadithUnlockedProvider(this.http,cacheEnabled,this.offlineStore,resultCache,idleOptions), smart=(id:string,signal:AbortSignal)=>this.smartDownloadDatabase(id,signal);
    const hadithApi=new HadithApiProvider(this.http,cacheEnabled,this.offlineStore,resultCache,idleOptions);
    const sunnahCom=new SunnahComProvider(this.offlineStore,this.http,smart,idleOptions,cacheEnabled);
    const allHadithBooks=new AllHadithBooksProvider(this.http,cacheEnabled,this.offlineStore,resultCache,idleOptions);
    const hadithProviders=[ hadithUnlocked, hadithApi, sunnahCom, new HadithPagesProvider(this.http,cacheEnabled,resultCache), new SunanIoProvider(this.http,cacheEnabled,resultCache), allHadithBooks ];
    const tafsirProviders=[ new Spa5kTafsirProvider(this.http,cacheEnabled,this.offlineStore,resultCache), new UmmahApiTafsirProvider(this.http,cacheEnabled,resultCache) ];
    for(const provider of quranProviders) this.registry.registerQuran(provider);
    for(const provider of hadithProviders) this.registry.registerHadith(provider);
    for(const provider of tafsirProviders) this.registry.registerTafsir(provider);
    this.registerInterval(window.setInterval(()=>{
      const now=Date.now();
      try { this.offlineStore.sweepIdleParts(now); } catch { /* best effort */ }
      for(const provider of [hadithUnlocked,hadithApi,sunnahCom,allHadithBooks]){ try { provider.sweepIdleBooks(now); } catch { /* best effort */ } }
    },15_000));
    this.registerView(ALL_IN_ONE_VIEW_TYPE,leaf=>new AllInOneView(leaf,this.createAllInOneHost()));
    this.registerEvent(this.app.workspace.on('active-leaf-change',()=>{
      const editor=this.getActiveEditor();
      if(editor){ this.lastActiveEditor=editor; return; }
      if(this.lastActiveEditor && !this.isEditorOpen(this.lastActiveEditor)) this.lastActiveEditor=null;
    }));
    this.app.workspace.onLayoutReady(()=>{
      const editor=this.getActiveEditor();
      if(editor) this.lastActiveEditor=editor;
      void this.offlineStore.installedIds().catch(error=>console.warn('[Quran Hadith Fetcher] Installed database index warm-up failed; it will be retried on demand.',error));
    });
    this.registerCommands();
    const quickLensHost=this.createQuickLensHost();
    this.quickLensHover=new QuickLensHoverPreview(this.app,(references,signal)=>this.fetchQuickLensHoverMarkdown(references,signal));
    this.register(()=>{ this.quickLensHover?.dispose(); this.quickLensHover=null; });
    this.registerEditorExtension(createQuickLensExtension(quickLensHost));
    const quickLensReading=createQuickLensReading(quickLensHost);
    this.registerMarkdownPostProcessor((el,ctx)=>quickLensReading.process(el,ctx));
    this.register(()=>quickLensReading.dispose());
    if(!Platform.isMobile){
      const status=this.addStatusBarItem();
      status.addClass('qhf-quick-lens-status');
      status.setAttr('role','button'); status.setAttr('tabindex','0');
      setIcon(status,'search');
      status.addEventListener('click',()=>this.promptDisableQuickLens());
      status.addEventListener('keydown',event=>{
        if(event.key!=='Enter' && event.key!==' ') return;
        event.preventDefault(); this.promptDisableQuickLens();
      });
      this.quickLensStatusEl=status;
      this.updateQuickLensStatus();
    }
    void this.refreshQuickLensCollections(true);
    this.addSettingTab(new FetcherSettingTab(this.app,this,()=>this.runHealthChecks()));
  }
  clearOfflineMemoryCache(): void { this.offlineStore.clearMemory(); }
  async saveSettings() {
    this.flushScheduledSettingsSave();
    this.quickLensHoverCache.clear();
    this.pluginSettings=mangleFormatting(this.pluginSettings);
    const snapshot=structuredClone(this.pluginSettings), write=this.settingsSaveQueue.then(()=>this.saveData(snapshot));
    this.settingsSaveQueue=write.then(()=>undefined,()=>undefined);
    await write;
  }
  private scheduleSettingsSave():void {
    if(this.settingsSaveTimer!==null) return;
    this.settingsSaveTimer=window.setTimeout(()=>{ this.settingsSaveTimer=null; void this.saveSettings().catch(error=>console.warn('[Quran Hadith Fetcher] Settings write failed.',error)); },250);
  }
  private flushScheduledSettingsSave():void {
    if(this.settingsSaveTimer===null) return;
    window.clearTimeout(this.settingsSaveTimer); this.settingsSaveTimer=null;
  }
  override onunload():void {
    this.operations.cancel();
    for(const modal of [...this.commandModals.values()]){ try{ modal.close(); }catch{ /* may already be closing */ } }
    this.commandModals.clear();
    if(this.settingsSaveTimer!==null){ this.flushScheduledSettingsSave(); void this.saveSettings().catch(error=>console.warn('[Quran Hadith Fetcher] Settings write failed during unload.',error)); }
    this.ambientController.abort(); resetAccessKeysEnabled();
    this.quickLensRefreshListeners.clear(); this.quickLensActiveEditors.clear();
    this.quickLensStatusEl?.remove(); this.quickLensStatusEl=null;
  }
  async listQuranTranslations(providerId:string, signal?:AbortSignal):Promise<TranslationDefinition[]>{ return this.registry.getQuran(providerId).listTranslations({signal:signal ?? this.ambientController.signal}); }
  async listHadithTranslations(providerId:string, signal?:AbortSignal):Promise<TranslationDefinition[]>{ return this.registry.getHadith(providerId).listTranslations({signal:signal ?? this.ambientController.signal}); }
  async listTafsirs(providerId:string, signal?:AbortSignal){ return this.registry.getTafsir(providerId).listTafsirs({signal:signal ?? this.ambientController.signal}); }
  private selectQuranTranslation(translations:readonly TranslationDefinition[]):TranslationDefinition|undefined {
    const s=this.pluginSettings, storedLanguage=sanitizeLanguageCode(s.quranLanguage);
    return translations.find(t=>t.id===s.quranTranslation && sanitizeLanguageCode(t.language)===storedLanguage)
      ?? translations.find(t=>t.id===s.quranTranslation) ?? translations.find(t=>t.id==='en.hilali') ?? translations.find(t=>t.id==='hilali-khan')
      ?? translations.find(t=>t.id==='en.hilali') ?? translations.find(t=>sanitizeLanguageCode(t.language)==='en') ?? translations[0];
  }
  private selectHadithTranslation(translations:readonly TranslationDefinition[]):TranslationDefinition|undefined {
    const s=this.pluginSettings, language=s.hadithLanguage.toLowerCase();
    return translations.find(t=>t.id===s.hadithTranslation && t.language.toLowerCase()===language)
      ?? translations.find(t=>t.id===s.hadithTranslation) ?? translations.find(t=>t.language.toLowerCase()===language)
      ?? translations.find(t=>t.id==='eng') ?? translations[0];
  }
  private selectTafsir(tafsirs:readonly TafsirDefinition[]):TafsirDefinition|undefined {
    const s=this.pluginSettings, storedLanguage=sanitizeLanguageCode(s.tafsirLanguage);
    return tafsirs.find(item=>item.id===s.tafsirId && sanitizeLanguageCode(item.language)===storedLanguage)
      ?? tafsirs.find(item=>item.id===s.tafsirId) ?? tafsirs.find(item=>item.groupId===s.tafsirId) ?? preferredTafsirDefinition(tafsirs);
  }
  private async selectedLabel(kind:'quran'|'hadith'|'tafsir',signal?:AbortSignal):Promise<string> {
    const s=this.pluginSettings;
    try {
      if(kind==='quran') return labelledName(this.selectQuranTranslation(await this.listQuranTranslations(s.quranProvider,signal)),s.quranTranslation);
      if(kind==='hadith') return labelledName(this.selectHadithTranslation(await this.listHadithTranslations(s.hadithProvider,signal)),s.hadithTranslation);
      return labelledName(this.selectTafsir(await this.listTafsirs(s.tafsirProvider,signal)),s.tafsirId);
    } catch { return kind==='quran' ? s.quranTranslation : kind==='hadith' ? s.hadithTranslation : s.tafsirId; }
  }
  private providerSummaries<K extends ProviderKind>(kind:K):{id:string;name:string;url:string;kind:K}[] {
    const list=kind==='quran' ? this.registry.listQuran() : kind==='hadith' ? this.registry.listHadith() : this.registry.listTafsir();
    return list.map(p=>({id:p.metadata.id,name:p.metadata.name,url:p.metadata.projectUrl,kind}));
  }
  getQuranProviderSummaries():{id:string;name:string;url:string;kind:'quran'}[]{ return this.providerSummaries('quran'); }
  getHadithProviderSummaries():{id:string;name:string;url:string;kind:'hadith'}[]{ return this.providerSummaries('hadith'); }
  getTafsirProviderSummaries():{id:string;name:string;url:string;kind:'tafsir'}[]{ return this.providerSummaries('tafsir'); }
  private providerOptions(kind:ProviderKind):{id:string;name:string}[] { return this.providerSummaries(kind).map(({id,name})=>({id,name})); }
  async setQuranProvider(id:string):Promise<void> {
    const s=this.pluginSettings, defaults=QURAN_PROVIDER_DEFAULTS[id];
    s.quranProvider=id;
    if(defaults){ s.quranLanguage=defaults[0]; s.quranTranslation=defaults[1]; }
    if(this.registry.getQuran(id).capabilities.quranFootnotes!==true) s.lastQuranOptions.quranFootnotes=false;
    await this.saveSettings();
  }
  async setQuranTranslation(language:string,translationId:string):Promise<void> {
    this.pluginSettings.quranLanguage=language; this.pluginSettings.quranTranslation=translationId;
    await this.saveSettings();
  }
  async setHadithProvider(id:string):Promise<void> {
    const s=this.pluginSettings;
    s.hadithProvider=id; s.hadithLanguage='en'; s.hadithTranslation=id==='hadith-api' ? 'eng' : 'en';
    await this.saveSettings();
    this.quickLensCollections=[]; this.notifyQuickLensChanged();
    await this.refreshQuickLensCollections(true);
  }
  async setHadithTranslation(language:string,translationId:string):Promise<void> {
    this.pluginSettings.hadithLanguage=language; this.pluginSettings.hadithTranslation=translationId;
    await this.saveSettings();
  }
  quranFootnotesSupported():boolean { return this.registry.getQuran(this.pluginSettings.quranProvider).capabilities.quranFootnotes===true; }
  private hadithProviderReferenceInfo(providerId:string):{supported:boolean;allCollections:boolean;label?:string;description?:string} {
    if(providerId==='hadith-api') return {supported:true,allCollections:false};
    if(providerId==='sunan-io') return {
      supported:true,allCollections:true,label:'Use Harf (original) numbering',
      description:"Use Sunan.io's original Harf numbering instead of printed numbering. Muwatta Malik always uses Harf numbering because printed numbers are not searchable on Sunan.io.",
    };
    return {supported:false,allCollections:false};
  }
  private hadithUiCapabilities(collections:CollectionDefinition[],providerId=this.pluginSettings.hadithProvider):{arabic:boolean;grading:boolean;providerReference:boolean;providerReferenceDefault:boolean;providerReferenceAllCollections?:boolean;providerReferenceLabel?:string;providerReferenceDescription?:string} {
    const provider=this.registry.getHadith(providerId), id=provider.metadata.id, reference=this.hadithProviderReferenceInfo(id);
    return {
      arabic:provider.capabilities.arabicText, grading:provider.capabilities.grading || collections.some(c=>['bukhari','muslim'].includes(c.id.toLowerCase())),
      providerReference:reference.supported, providerReferenceDefault:false,
      ...(reference.allCollections?{providerReferenceAllCollections:true}:{}),
      ...(reference.label?{providerReferenceLabel:reference.label}:{}),
      ...(reference.description?{providerReferenceDescription:reference.description}:{}),
    };
  }
  openCommandPaletteSettings():void {
    const items=COMMAND_DEFINITIONS.map(command=>({id:command.id,name:command.name,enabled:this.pluginSettings.commandVisibility[command.id] !== false}));
    this.openCommandModal('command-visibility',new CommandVisibilityModal(this.app,items,async enabled=>{
      this.pluginSettings.commandVisibility={...this.pluginSettings.commandVisibility,...enabled}; await this.saveSettings();
    }));
  }
  private async readOfflineCatalogDefinitions():Promise<{cached:Awaited<ReturnType<ObsidianOfflineCatalogStore['read']>>;definitions:OfflineDatabaseDefinition[]}> {
    const cached=await this.offlineCatalogStore.read();
    if(this.offlineCatalogMemo?.source===cached) return {cached,definitions:this.offlineCatalogMemo.definitions};
    const definitions=cached ? withoutRetiredOfflineProviders(catalogDefinitionsFromManifest(cached.manifest)) : [];
    this.offlineCatalogMemo={source:cached,definitions};
    return {cached,definitions};
  }
  private async loadOfflineCatalog():Promise<{catalog:OfflineDatabaseDefinition[];installed:InstalledOfflineDatabase[];info:OfflineCatalogInfo}> {
    const {cached,definitions}=await this.readOfflineCatalogDefinitions();
    let installed:InstalledOfflineDatabase[]=[];
    try { installed=await this.offlineStore.listInstalled(); }
    catch(error) { console.warn('[Quran Hadith Fetcher] Could not read installed offline databases.',error); }
    const refreshReason=cached ? offlineCatalogRefreshReason(cached,this.manifest.version) : null;
    const info:OfflineCatalogInfo={ hasCache:Boolean(cached), stale:refreshReason!==null, ...(refreshReason ? {refreshReason} : {}), ...(cached ? {fetchedAt:cached.fetchedAt} : {}) };
    return { catalog:definitions, installed, info };
  }
  private async writeOfflineCatalog(manifest:DataManifest,fetchedAt:number,warning='Could not save the offline catalog.'):Promise<void> {
    try { await this.offlineCatalogStore.write({fetchedAt,pluginVersion:this.manifest.version,manifest}); }
    catch(error) { console.warn(`[Quran Hadith Fetcher] ${warning}`,error); }
  }
  /** Refresh a saved catalog once after a plugin update so new datasets appear automatically. */
  private async refreshOfflineCatalogAfterUpdate():Promise<void> {
    try {
      const cached=await this.offlineCatalogStore.read();
      if(!cached || cached.pluginVersion===this.manifest.version) return;
      await this.refreshOfflineCatalog(this.ambientController.signal);
    } catch(error) {
      if(!this.ambientController.signal.aborted) console.warn('[Quran Hadith Fetcher] Offline catalog update refresh failed; the saved copy will be used.',error);
    }
  }
  async listOfflineDatabases(_signal?:AbortSignal):Promise<OfflineDatabaseDefinition[]> {
    const {catalog,installed}=await this.loadOfflineCatalog();
    return mergeOfflineCatalog(catalog,installed);
  }
  private async quranProviderDownloadState():Promise<Map<string,'full'|'partial'>> {
    const state=new Map<string,'full'|'partial'>();
    try {
      const {catalog,installed}=await this.loadOfflineCatalog(), installedIds=new Set(installed.map(item=>item.id)), byProvider=new Map<string,string[]>();
      for(const definition of catalog){
        if(definition.kind!=='quran') continue;
        const ids=byProvider.get(definition.providerId) ?? [];
        ids.push(definition.id); byProvider.set(definition.providerId,ids);
      }
      for(const [providerId,ids] of byProvider){
        const count=ids.filter(id=>installedIds.has(id)).length;
        if(count===ids.length) state.set(providerId,'full'); else if(count>0) state.set(providerId,'partial');
      }
    } catch { return state; }
    return state;
  }
  private async ensureOfflineCatalogLoaded():Promise<void> {
    const {catalog}=await this.loadOfflineCatalog();
    if(catalog.some(isPublishedOfflineDataset)) return;
    if(!this.offlineCatalogForPromptPromise){
      this.offlineCatalogForPromptPromise=this.offlineCatalogForPrompt().finally(()=>{ this.offlineCatalogForPromptPromise=null; });
    }
    await this.offlineCatalogForPromptPromise;
  }
  private async offlineCatalogForPrompt():Promise<OfflineDatabaseDefinition[]> {
    const {catalog,installed}=await this.loadOfflineCatalog(), published=catalog.filter(isPublishedOfflineDataset);
    if(published.length) return mergeOfflineCatalog(published,installed);
    const manifest=await loadDataManifest(this.http,this.ambientController.signal);
    await this.writeOfflineCatalog(manifest,Date.now());
    return mergeOfflineCatalog(withoutRetiredOfflineProviders(catalogDefinitionsFromManifest(manifest)),installed);
  }
  private async refreshOfflineCatalog(signal:AbortSignal,onProgress?:(percent:number,detail:string)=>void):Promise<OfflineDatabaseDefinition[]> {
    const manifest=await loadDataManifest(this.http,signal,Date.now(),{force:true,onProgress}), fetchedAt=Date.now();
    onProgress?.(92,'Saving the catalog…'); await this.writeOfflineCatalog(manifest,fetchedAt);
    onProgress?.(98,'Preparing the database list…');
    return withoutRetiredOfflineProviders(catalogDefinitionsFromManifest(manifest));
  }
  async getProviderOfflineTarget(kind:ProviderKind):Promise<ProviderOfflineTarget> {
    let loaded=await this.loadOfflineCatalog();
    if(!loaded.catalog.some(isPublishedOfflineDataset)){
      try { await this.ensureOfflineCatalogLoaded(); loaded=await this.loadOfflineCatalog(); }
      catch { /* Keep the installed-only view when the catalog is unreachable. */ }
    }
    const {catalog,installed}=loaded, s=this.pluginSettings;
    if(kind==='quran'){
      let selected:TranslationDefinition|undefined;
      try { selected=this.selectQuranTranslation(await this.listQuranTranslations(s.quranProvider)); } catch { /* Fall back to stored selection. */ }
      const translation=selected ?? { id:s.quranTranslation, language:s.quranLanguage, name:s.quranTranslation, providerId:s.quranProvider };
      return buildQuranProviderOfflineTarget({
        providerId:s.quranProvider, translationId:translation.id, translationLabel:translationSelectionLabel(translation), tanzilQuranText:s.tanzilQuranText,
      },catalog,installed);
    }
    if(kind==='hadith'){
      let selected:TranslationDefinition|undefined;
      try { selected=this.selectHadithTranslation(await this.listHadithTranslations(s.hadithProvider)); } catch { /* Fall back to stored selection. */ }
      const translation=selected ?? { id:s.hadithTranslation, language:s.hadithLanguage, name:s.hadithTranslation, providerId:s.hadithProvider };
      const language=translation.language || s.hadithLanguage;
      return buildHadithProviderOfflineTarget({
        providerId:s.hadithProvider, translationId:translation.id, languageLabel:languageName(language),
      },catalog,installed);
    }
    let selectedTafsir:TafsirDefinition|undefined;
    try { selectedTafsir=this.selectTafsir(await this.listTafsirs(s.tafsirProvider)); } catch { /* Fall back to stored selection. */ }
    const tafsir=selectedTafsir ?? { id:s.tafsirId, name:s.tafsirId, language:s.tafsirLanguage, providerId:s.tafsirProvider, groupId:s.tafsirId, groupName:s.tafsirId };
    const tafsirLabel=tafsir.name + (tafsir.language ? ` (${languageName(tafsir.language)})` : '');
    return buildTafsirProviderOfflineTarget({
      providerId:s.tafsirProvider, tafsirId:tafsir.id, tafsirLabel,
    },catalog,installed);
  }
  async listInstalledOfflineDatabases():Promise<InstalledOfflineDatabase[]> { return this.offlineStore.listInstalled(); }
  async installOfflineDatabase(definition:OfflineDatabaseDefinition, signal:AbortSignal, onProgress?:(progress:OfflineInstallProgress)=>void):Promise<InstalledOfflineDatabase> {
    if(!isPublishedOfflineDataset(definition)) throw new AppError('Offline datasets can only be installed from the published GitHub data release.','validation');
    return this.offlineStore.install(definition,this.http,signal,onProgress);
  }
  private async smartDownloadDatabase(databaseId:string,signal:AbortSignal):Promise<boolean> {
    const debug=(reason:string):void=>debugLog(`Smart Download skipped: reason=${reason} database=${databaseId}`);
    const cancelled=(error:unknown):boolean=>signal.aborted || (error instanceof AppError && error.kind==='cancelled');
    const settingEnabled=this.pluginSettings.smartDownloadDatabases!==false;
    if(!settingEnabled){ debug('setting-off'); return false; }
    if(signal.aborted) return false;
    let loaded;
    try { loaded=await this.loadOfflineCatalog(); }
    catch(error) {
      if(cancelled(error)){ debug('cancelled'); return false; }
      console.warn('[Quran Hadith Fetcher] Smart Download could not read the saved catalog.',error); return false;
    }
    if(signal.aborted){ debug('cancelled'); return false; }
    const {installed}=loaded;
    if(installed.some(database=>database.id===databaseId)){ debug('already-installed'); return false; }
    if((this.smartInstallRetryAt.get(databaseId) ?? 0)>Date.now()){ debug('recent-failure'); return false; }
    let definition=findSmartDownloadDefinition(loaded.catalog,databaseId);
    if(!definition && Date.now()>=this.smartCatalogRetryAt){
      try {
        const manifest=await loadDataManifest(this.http,signal);
        if(signal.aborted){ debug('cancelled'); return false; }
        this.smartCatalogRetryAt=0; await this.writeOfflineCatalog(manifest,Date.now(),'Smart Download could not save the catalog.');
        if(signal.aborted){ debug('cancelled'); return false; }
        definition=findSmartDownloadDefinition(withoutRetiredOfflineProviders(catalogDefinitionsFromManifest(manifest)),databaseId);
      }
      catch(error) {
        if(cancelled(error)){ debug('cancelled'); return false; }
        this.smartCatalogRetryAt=Date.now()+5*60*1000; console.warn('[Quran Hadith Fetcher] Smart Download could not load the catalog; using the online path.',error);
      }
    }
    if(!definition){ debug('catalog-missing'); return false; }
    if(!shouldSmartDownloadDatabases({settingEnabled,installed:false,definition})){ debug('no-published-definition'); return false; }
    if(signal.aborted){ debug('cancelled'); return false; }
    this.activeFetchProgress?.('installing',`Installing ${definition.label}…`);
    let domain=downloadDomain(definition.parts[0]?.url);
    const progressNotice=createOfflineProgressNotice(downloadProgressTitle(definition.label,domain));
    try {
      const result=await this.installOfflineDatabase(definition,signal,progress=>{
        const percent=progress.total>0?Math.round((progress.completed/progress.total)*100):0;
        domain=downloadDomain(progress.url ?? definition.parts[0]?.url);
        progressNotice.titleEl.setText(downloadProgressTitle(definition.label,domain)); progressNotice.progressEl.value=percent;
        progressNotice.detailEl.setText(`${percent}% (${progress.completed}/${progress.total}) · ${progress.partLabel}`);
      });
      progressNotice.notice.hide();
      if(signal.aborted) return false;
      this.smartInstallRetryAt.delete(databaseId);
      void this.offlineStore.listInstalled().catch(()=>{ /* badges stay best-effort */ });
      new Notice(installSuccessMessage(result,domain,definition.dataset?.size),8000);
      return true;
    } catch(error) {
      progressNotice.notice.hide();
      if(!cancelled(error)){ this.smartInstallRetryAt.set(databaseId,Date.now()+5*60*1000); new Notice(`Smart Download failed for ${definition.label}: ${errorToNotice(error)}`,10000); }
      return false;
    }
  }
  async removeOfflineDatabase(databaseId:string):Promise<void> { await this.offlineStore.remove(databaseId); }
  private async saveLastOptions(kind:'quran'|'hadith', options:OutputOptions):Promise<void> { this.storeLastOptions(kind,options); await this.saveSettings(); }
  private saveLastOptionsSoon(kind:'quran'|'hadith', options:OutputOptions):void { this.storeLastOptions(kind,options); this.scheduleSettingsSave(); }
  private storeLastOptions(kind:'quran'|'hadith', options:OutputOptions):void {
    this.quickLensHoverCache.clear();
    if(kind==='quran') this.pluginSettings.lastQuranOptions={...options}; else this.pluginSettings.lastHadithOptions={...options};
  }
  private async runHealthChecks():Promise<import('./domain/provider').ProviderHealth[]> {
    const providers=[...this.registry.listQuran(),...this.registry.listHadith(),...this.registry.listTafsir()], ctx={signal:this.ambientController.signal};
    return mapWithConcurrency(providers,4,async provider=>{
      try { return {...await withTimeout(provider.healthCheck(ctx),10_000), providerName:provider.metadata.name}; }
      catch(error) { return { providerId:provider.metadata.id, providerName:provider.metadata.name, ok:false, errorKind:'unknown' as const, message:error instanceof AppError ? error.userMessage : error instanceof Error ? error.message : 'Unknown error.' }; }
    });
  }
  private getActiveEditor():Editor|null { return this.app.workspace.getActiveViewOfType(MarkdownView)?.editor ?? null; }
  private insertMarkdownBelowCursor(editor:Editor,markdown:string):void {
    const cursor=editor.getCursor(), line=editor.getLine(cursor.line) ?? '';
    const nextLineBlank=cursor.line+1<editor.lineCount() && editor.getLine(cursor.line+1).trim()==='';
    const block=ensureBlankLineAfterCallouts(markdown);
    const prepared=nextLineBlank && block.endsWith('\n') ? block.slice(0,-1) : block;
    let text:string, from:{line:number;ch:number}, to:{line:number;ch:number};
    if(line.trim().length>0){
      from={line:cursor.line,ch:line.length}; to=from;
      text=`\n${prepared}`;
    }else{
      const previousLine=cursor.line>0 ? editor.getLine(cursor.line-1) : '';
      const leading=previousLine.trim().length>0 ? '\n' : '';
      from={line:cursor.line,ch:0}; to={line:cursor.line,ch:line.length};
      text=`${leading}${prepared}`;
    }
    editor.replaceRange(text,from,to);
    editor.setCursor({line:cursor.line+(text.match(/\n/gu) ?? []).length,ch:0});
  }
  private snapshotMatches(editor:Editor,lines:readonly SelectionLineTarget[],lineCount?:number):boolean {
    if(lineCount!==undefined && editor.lineCount()!==lineCount) return false;
    return lines.every(line=>line.lineIndex>=0 && line.lineIndex<editor.lineCount() && editor.getLine(line.lineIndex)===line.fullLine);
  }
  private verifySnapshot(editor:Editor,lines:readonly SelectionLineTarget[],lineCount?:number):boolean {
    if(this.snapshotMatches(editor,lines,lineCount)) return true;
    new Notice('The note changed while the reference was loading. Nothing was inserted; try again.');
    return false;
  }
  private insertReferencePreviewMarkdown(editor:Editor,markdown:string,insertion?:ReferencePreviewInsertion):void {
    if(!insertion){ this.insertMarkdownBelowCursor(editor,markdown); return; }
    if(!this.verifySnapshot(editor,insertion.lines,insertion.lineCount)) return;
    let position=0;
    while(position<insertion.lines.length && !(insertion.tokensByLine[position]?.length)) position++;
    if(position>=insertion.lines.length){ this.insertMarkdownBelowCursor(editor,markdown); return; }
    const line=insertion.lines[position]!, tokens=insertion.tokensByLine[position]!;
    const action=selectionLineInsertionAction(line,tokens);
    const nextLine=insertion.lines.find(item=>item.lineIndex===line.lineIndex+1);
    const nextLineIsBlank=nextLine ? nextLine.fullLine.trim()===''
      : line.lineIndex+1<editor.lineCount() && editor.getLine(line.lineIndex+1).trim()==='';
    const formatted=calloutMarkdownForLineInsertion(markdown,nextLineIsBlank);
    const inserted=action==='replace' ? formatted : `\n${formatted}`;
    if(action==='replace') editor.replaceRange(inserted,{line:line.lineIndex,ch:0},{line:line.lineIndex,ch:line.fullLine.length});
    else editor.replaceRange(inserted,{line:line.lineIndex,ch:line.fullLine.length});
    editor.setCursor({line:line.lineIndex+(inserted.match(/\n/gu) ?? []).length,ch:0});
  }
  private tokenLookupKey(token:ScannedReferenceToken):string {
    return `${token.raw}\u0000${token.references.map(selectedReferenceIdentity).join('\u0000')}`;
  }
  private findReferencePreviewInsertion(editor:Editor,token:ScannedReferenceToken,location?:ReadingLookupLocation):ReferencePreviewInsertion|null {
    const lineCount=editor.lineCount(), identities=new Set(token.references.map(selectedReferenceIdentity)), key=this.tokenLookupKey(token);
    const matches=(candidate:ScannedReferenceToken)=>this.tokenLookupKey(candidate)===key
      || (candidate.raw===token.raw && candidate.references.some(reference=>identities.has(selectedReferenceIdentity(reference))));
    if(location?.line!==undefined){
      if(location.line<0 || location.line>=lineCount) return null;
      const fullLine=editor.getLine(location.line);
      if(!fullLine.includes(token.raw)) return null;
      const tokens=scanSelectedReferences(fullLine,this.quickLensCollections,this.pluginSettings.referenceMatcher);
      const exact=location.offset!==undefined ? tokens.find(item=>item.start===location.offset && matches(item)) : undefined;
      const chosen=exact ?? tokens.find(matches);
      if(!chosen) return null;
      return {lines:[{lineIndex:location.line,fullLine,selectedText:fullLine,selectionStartCh:0}],tokensByLine:[tokens],lineCount};
    }
    let occurrence=0;
    for(let lineIndex=0;lineIndex<lineCount;lineIndex++){
      const fullLine=editor.getLine(lineIndex);
      if(!fullLine.includes(token.raw)) continue;
      const tokens=scanSelectedReferences(fullLine,this.quickLensCollections,this.pluginSettings.referenceMatcher);
      for(const candidate of tokens){
        if(!matches(candidate)) continue;
        if(location?.occurrence===undefined) return {lines:[{lineIndex,fullLine,selectedText:fullLine,selectionStartCh:0}],tokensByLine:[tokens],lineCount};
        if(occurrence===location.occurrence) return {lines:[{lineIndex,fullLine,selectedText:fullLine,selectionStartCh:0}],tokensByLine:[tokens],lineCount};
        occurrence++;
      }
    }
    return null;
  }
  private isCommandVisible(id:CommandId):boolean { return this.pluginSettings.commandVisibility[id] !== false; }
  private registerCommands():void {
    for(const command of COMMAND_DEFINITIONS) this.addCommand({
      id:command.id, name:command.name,
      checkCallback:(checking:boolean)=>{
        if(!this.isCommandVisible(command.id) || (EDITOR_ONLY_COMMANDS.has(command.id) && !this.getActiveEditor())) return false;
        if(checking) return true;
        void this.executeCommand(command.id); return true;
      },
    });
  }
  private openCommandModal(key:string,modal:Modal):void {
    const existing=this.commandModals.get(key);
    if(existing && existing!==modal){
      (existing as unknown as {suppressCancel?:()=>void}).suppressCancel?.();
      try{ existing.close(); }catch{ /* may already be closing */ }
    }
    const originalOnClose=modal.onClose.bind(modal);
    (modal as unknown as {onClose:()=>void}).onClose=()=>{ originalOnClose(); if(this.commandModals.get(key)===modal) this.commandModals.delete(key); };
    this.commandModals.set(key,modal); modal.open();
  }
  private showChoice<T>(key:string,items:T[],getText:(item:T)=>string,onChoose:(item:T)=>void|Promise<void>,placeholder:string):void {
    this.openCommandModal(key,new ChoiceModal(this.app,items,getText,onChoose,placeholder));
  }
  private rememberQuranFetch(reference:QuranReference,options:OutputOptions):void {
    this.lastFetch={kind:'quran',reference:{...reference},options:{...options}};
  }
  private rememberHadithFetch(references:readonly HadithReference[],options:OutputOptions,collections?:readonly CollectionDefinition[]):void {
    this.lastFetch={kind:'hadith',references:references.map(reference=>({...reference})),options:{...options},...(collections ? {collections:[...collections]} : {})};
  }
  private rememberSelectedFetch(references:readonly SelectedReference[],collections:readonly CollectionDefinition[],options:{quran:OutputOptions;hadith:OutputOptions}):void {
    this.lastFetch={kind:'selected',references:references.map(reference=>({...reference})),collections:[...collections],options:{quran:{...options.quran},hadith:{...options.hadith}}};
  }
  private async repeatLastFetch(editor:Editor):Promise<void> {
    const last=this.lastFetch;
    if(!last){ new Notice('No previous fetch to repeat.'); return; }
    const operation=this.operations.begin();
    if(last.kind==='quran'){
      await this.fetchAndInsertQuran(editor,{...last.reference},operation.id,operation.signal,{...last.options}); return;
    }
    if(last.kind==='hadith'){
      await this.fetchAndInsertHadith(editor,last.references.map(reference=>({...reference})),operation.id,operation.signal,{...last.options},last.collections ? [...last.collections] : undefined); return;
    }
    const refs=last.references.map(reference=>({...reference})), opts={quran:{...last.options.quran},hadith:{...last.options.hadith}};
    await this.renderSelectedPreview(editor,refs,last.collections,opts,operation.id,operation.signal);
  }
  private async executeCommand(id:CommandId):Promise<void> {
    if(this.pendingCommands.has(id)){ new Notice('This command is still loading. Please wait.'); return; }
    this.pendingCommands.add(id);
    try { await this.executeCommandUnlocked(id); } finally { this.pendingCommands.delete(id); }
  }
  private async executeCommandUnlocked(id:CommandId):Promise<void> {
    switch(id){
      case 'fetch-quran': { const editor=this.getInsertionEditor(); if(editor) await this.insertQuran(editor); else new Notice('Open a note to fetch Quran.'); return; }
      case 'fetch-hadith': { const editor=this.getInsertionEditor(); if(editor) await this.insertHadith(editor); else new Notice('Open a note to fetch Hadith.'); return; }
      case 'repeat-last-fetch': { const editor=this.getInsertionEditor(); if(editor) await this.repeatLastFetch(editor); else new Notice('Open a note to repeat the last fetch.'); return; }
      case 'fetch-selected-preview': { const editor=this.getInsertionEditor(); if(editor) await this.previewSelectedReferences(editor); else new Notice('Open a note to preview selected references.'); return; }
      case 'fetch-selected-insert': { const editor=this.getInsertionEditor(); if(editor) await this.insertSelectedReferences(editor); else new Notice('Open a note to insert selected references.'); return; }
      case 'toggle-quick-lens': {
        this.quickLensToggled=!this.quickLensToggled;
        if(this.quickLensToggled && this.quickLensCollections.length===0) await this.refreshQuickLensCollections(true);
        this.refreshQuickLens();
        new Notice(this.quickLensToggled ? 'Quick Lens Lookup: Persistent highlighting on' : 'Quick Lens Lookup: Persistent highlighting off');
        return;
      }
      case 'all-in-one': { const editor=this.getInsertionEditor(); if(editor) await this.openAllInOne(editor); else new Notice('Open a note to use the All-in-one fetcher.'); return; }
      case 'all-in-one-tab': return this.openAllInOneTab();
      case 'set-quran-provider': return this.pickProvider('quran');
      case 'set-quran-language': return this.pickQuranLanguage();
      case 'set-quran-translation': return this.pickQuranTranslation();
      case 'set-quran-website': return this.pickQuranWebsite();
      case 'set-hadith-provider': return this.pickProvider('hadith');
      case 'set-hadith-translation': return this.pickHadithTranslation();
      case 'set-hadith-website': return this.pickHadithWebsite();
      case 'set-tafsir-provider': return this.pickProvider('tafsir');
      case 'set-tafsir-book': return this.pickTafsirBook();
      case 'set-tafsir-language': return this.pickTafsirLanguage();
      case 'manage-offline-databases': return this.openOfflineDatabaseManager();
      case 'check-provider-health': { await this.showProviderHealth(); return; }
      case 'normalize-salutations': return this.normalizeSelectedText('salutation');
      case 'convert-ra': return this.normalizeSelectedText('ra');
      case 'toggle-text-conversions': {
        this.pluginSettings.textConversionsEnabled=!this.pluginSettings.textConversionsEnabled; await this.saveSettings();
        new Notice(this.pluginSettings.textConversionsEnabled ? 'Text conversions enabled.' : 'Text conversions disabled.');
        return;
      }
      case 'toggle-debug-mode': {
        this.pluginSettings.debugMode=!this.pluginSettings.debugMode; setDebugLoggingEnabled(this.pluginSettings.debugMode); await this.saveSettings();
        new Notice(this.pluginSettings.debugMode ? 'Debug mode enabled.' : 'Debug mode disabled.');
        return;
      }
    }
  }
  private async pickProvider(kind:'quran'|'hadith'|'tafsir'):Promise<void> {
    const providers:{id:string;name:string;url:string}[]=kind==='quran' ? this.getQuranProviderSummaries() : kind==='hadith' ? this.getHadithProviderSummaries() : this.getTafsirProviderSummaries();
    const current=kind==='quran' ? this.pluginSettings.quranProvider : kind==='hadith' ? this.pluginSettings.hadithProvider : this.pluginSettings.tafsirProvider;
    const downloadState=kind==='quran' ? await this.quranProviderDownloadState() : new Map<string,'full'|'partial'>();
    const badge=(id:string):string=>downloadState.get(id)==='full'?' ⬇️':downloadState.get(id)==='partial'?' ~⬇️':'';
    const title=kind==='quran' ? 'Select Quran content provider' : kind==='hadith' ? 'Select Hadith content provider' : 'Select Tafsir provider';
    this.showChoice(`${kind}-provider`,providers,p=>`${p.id===current?'🚩 ':''}${providerDisplayLabel(`${p.name}${kind==='quran'?badge(p.id):''}`, p.url)}`,async p=>{
      try{
        if(kind==='quran') await this.setQuranProvider(p.id); else if(kind==='hadith') await this.setHadithProvider(p.id); else await this.setTafsirProvider(p.id);
      }catch(error){ new Notice(errorToNotice(error)); }
    },title);
  }
  private async pickQuranLanguage():Promise<void> {
    try {
      const translations=await this.listQuranTranslations(this.pluginSettings.quranProvider), languages=new Map<string,string>();
      for(const t of translations){ const code=sanitizeLanguageCode(t.language); if(code && !languages.has(code)) languages.set(code,t.language); }
      const groups=[...languages.entries()].sort((a,b)=>languageName(a[0]).localeCompare(languageName(b[0])));
      if(!groups.length){ new Notice('No valid Quran translation languages are available from this provider.'); return; }
      this.showChoice('quran-language',groups.map(([id,name])=>({id,name})),item=>languageName(item.id),async item=>{
        this.pluginSettings.quranLanguage=item.id;
        const match=translations.find(t=>sanitizeLanguageCode(t.language)===item.id);
        if(match) this.pluginSettings.quranTranslation=match.id;
        await this.saveSettings();
      },'Select Quran translation language');
    } catch(error) { new Notice(errorToNotice(error)); }
  }
  private async pickQuranTranslation():Promise<void> {
    try {
      const translations=await this.listQuranTranslations(this.pluginSettings.quranProvider);
      const stored=this.pluginSettings.quranLanguage.trim(), storedCode=sanitizeLanguageCode(stored), language=storedCode ?? 'en';
      if(stored && !storedCode) new Notice(`The saved Quran translation language "${stored}" is not valid; showing English.`);
      else if(!stored) new Notice('No Quran translation language is saved; showing English.');
      const matches=translations.filter(t=>sanitizeLanguageCode(t.language)===language);
      if(!matches.length){ new Notice(`No ${languageName(language)} Quran translation is available from this provider.`); return; }
      this.showChoice('quran-translation',matches.map(t=>({translation:t,label:`${languageName(t.language)} — ${t.author ?? t.name}`})),item=>item.label,async item=>{
        this.pluginSettings.quranLanguage=item.translation.language; this.pluginSettings.quranTranslation=item.translation.id; await this.saveSettings();
      },'Select Quran translation');
    } catch(error) { new Notice(errorToNotice(error)); }
  }
  private async pickQuranWebsite():Promise<void> {
    const items:Array<{id:Settings['quranWebsite'];label:string}>=Object.entries(QURAN_WEBSITES).map(([id,label])=>({id:id as Settings['quranWebsite'],label}));
    items.push({id:'custom',label:'Custom'});
    this.showChoice('quran-website',items,item=>item.id==='custom' ? 'Custom' : item.label,async item=>{
      if(item.id!=='custom'){ this.pluginSettings.quranWebsite=item.id; await this.saveSettings(); return; }
      this.openCommandModal('quran-custom-url',new InputModal(this.app,'Custom Quran URL','e.g. https://example.com/$surah/$ayah',this.pluginSettings.customQuranUrl,async value=>{
        this.pluginSettings.quranWebsite='custom'; this.pluginSettings.customQuranUrl=value; await this.saveSettings();
      },()=>{},value=>{ const invalid=validateTemplate(value); return value.includes('$surah') ? (invalid.length ? `Unknown URL placeholder(s): ${invalid.join(', ')}` : null) : 'URL template must contain $surah.'; },'text'));
    },'Select Quran website');
  }
  private async pickHadithTranslation():Promise<void> {
    try {
      const translations=await this.listHadithTranslations(this.pluginSettings.hadithProvider);
      this.showChoice('hadith-translation',translations.map(t=>({translation:t,label:`${languageName(t.language)} — ${t.name}`})),item=>item.label,async item=>{
        this.pluginSettings.hadithLanguage=item.translation.language; this.pluginSettings.hadithTranslation=item.translation.id; await this.saveSettings();
      },'Select Hadith translation');
    } catch(error) { new Notice(errorToNotice(error)); }
  }
  private async pickHadithWebsite():Promise<void> {
    this.showChoice('hadith-website',[{id:'provider' as const,label:'Original provider URL'},{id:'sunnah' as const,label:'Sunnah.com'},{id:'hadithhub' as const,label:'Hadith Hub'}],item=>item.label,async item=>{
      this.pluginSettings.hadithLinkDestination=item.id; await this.saveSettings();
    },'Select Hadith link website');
  }
  async setTafsirProvider(id:string):Promise<void> {
    const generation=++this.tafsirProviderGeneration;
    const previous={provider:this.pluginSettings.tafsirProvider,id:this.pluginSettings.tafsirId,language:this.pluginSettings.tafsirLanguage};
    let tafsirs:TafsirDefinition[];
    try {
      tafsirs=await this.listTafsirs(id);
    } catch(error) {
      if(generation!==this.tafsirProviderGeneration) return;
      throw error;
    }
    if(generation!==this.tafsirProviderGeneration) return;
    const preferred=preferredTafsirDefinition(tafsirs);
    this.pluginSettings.tafsirProvider=id;
    this.pluginSettings.tafsirId=preferred?.id ?? ''; this.pluginSettings.tafsirLanguage=preferred?.language ?? 'en';
    try { await this.saveSettings(); }
    catch(error) {
      if(generation===this.tafsirProviderGeneration){
        this.pluginSettings.tafsirProvider=previous.provider; this.pluginSettings.tafsirId=previous.id; this.pluginSettings.tafsirLanguage=previous.language;
      }
      throw error;
    }
  }
  async setTafsirLanguage(id:string, language:string):Promise<void> {
    this.pluginSettings.tafsirId=id; this.pluginSettings.tafsirLanguage=language; await this.saveSettings();
  }
  private async pickTafsirBook():Promise<void> {
    try {
      const tafsirs=await this.listTafsirs(this.pluginSettings.tafsirProvider), groups=groupTafsirDefinitions(tafsirs);
      const current=tafsirs.find(item=>item.id===this.pluginSettings.tafsirId);
      this.showChoice('tafsir-book',groups,group=>`${group.id===current?.groupId?'🚩 ':''}${group.name}`,async group=>{
        const chosen=group.definitions.find(item=>item.language===this.pluginSettings.tafsirLanguage) ?? preferredTafsirDefinition(group.definitions) ?? group.definitions[0];
        if(!chosen) return;
        this.pluginSettings.tafsirId=chosen.id; this.pluginSettings.tafsirLanguage=chosen.language; await this.saveSettings();
      },'Select Tafsir book');
    } catch(error) { new Notice(errorToNotice(error)); }
  }
  private async pickTafsirLanguage():Promise<void> {
    try {
      const tafsirs=(await this.listTafsirs(this.pluginSettings.tafsirProvider)).filter(item=>sanitizeLanguageCode(item.language));
      if(!tafsirs.length){ new Notice('No valid Tafsir languages are available from this provider.'); return; }
      const current=tafsirs.find(item=>item.id===this.pluginSettings.tafsirId), group=current ? tafsirs.filter(item=>item.groupId===current.groupId) : tafsirs;
      const items=group.map(item=>({tafsir:item,label:`${languageName(item.language)} — ${item.name}`}));
      this.showChoice('tafsir-language',items,item=>`${item.tafsir.id===this.pluginSettings.tafsirId?'🚩 ':''}${item.label}`,async item=>{
        this.pluginSettings.tafsirId=item.tafsir.id; this.pluginSettings.tafsirLanguage=item.tafsir.language; await this.saveSettings();
      },'Select Tafsir language');
    } catch(error) { new Notice(errorToNotice(error)); }
  }
  async openOfflineDatabaseManager():Promise<void> {
    try {
      const {catalog,installed,info}=await this.loadOfflineCatalog();
      const providers=[...this.getQuranProviderSummaries(),...this.getHadithProviderSummaries(),...this.getTafsirProviderSummaries()];
      this.openCommandModal('offline-manager',new OfflineDatabaseModal(this.app,catalog,installed,providers,
        async(definition,signal,progress)=>this.installOfflineDatabase(definition,signal,progress), async databaseId=>this.removeOfflineDatabase(databaseId),
        async(signal,onProgress)=>this.refreshOfflineCatalog(signal,onProgress), info, this.pluginSettings.offlineLanguageFilter ?? 'all',
        language=>{ this.pluginSettings.offlineLanguageFilter=language; void this.saveSettings(); },
      ));
    } catch(error) { new Notice(errorToNotice(error)); }
  }
  private async showProviderHealth():Promise<void> {
    new Notice('Checking provider health…');
    try { new Notice(formatHealthReport(await this.runHealthChecks()),15000); } catch(error) { new Notice(errorToNotice(error)); }
  }
  private normalizeSelectedText(mode:'salutation'|'ra'):Promise<void> {
    const editor=this.getActiveEditor();
    if(!editor){ new Notice('No active editor.'); return Promise.resolve(); }
    const normalize=(text:string)=>mode==='salutation' ? normalizeBlessing(text) : normalizeStandaloneRa(text), selected=editor.getSelection();
    if(selected){ editor.replaceSelection(normalize(selected)); return Promise.resolve(); }
    const cursor=editor.getCursor(), line=editor.getLine(cursor.line);
    editor.replaceRange(normalize(line),{line:cursor.line,ch:0},{line:cursor.line,ch:line.length}); return Promise.resolve();
  }
  private async openAllInOneTab():Promise<void> {
    let leaf=this.app.workspace.getLeavesOfType(ALL_IN_ONE_VIEW_TYPE)[0];
    if(!leaf){ leaf=this.app.workspace.getLeaf('tab'); await leaf.setViewState({type:ALL_IN_ONE_VIEW_TYPE,active:true}); }
    await this.app.workspace.revealLeaf(leaf);
  }
  private storeAllInOneState(state:AllInOneViewState):void {
    const s=this.pluginSettings;
    s.lastAllInOneTab=state.tab; s.lastAllInOneSurah=state.surah; s.lastAllInOneAyah=state.ayah; s.lastAllInOneBook=state.book; s.lastAllInOneReference=state.reference; this.scheduleSettingsSave();
  }
  private async listHadithCollections(signal:AbortSignal):Promise<CollectionDefinition[]> { return this.registry.getHadith(this.pluginSettings.hadithProvider).listCollections({signal}); }
  private createAllInOneHost():AllInOneViewHost {
    const s=()=>this.pluginSettings;
    return {
      getState:()=>({ tab:s().lastAllInOneTab, surah:s().lastAllInOneSurah, ayah:s().lastAllInOneAyah, book:s().lastAllInOneBook, reference:s().lastAllInOneReference }),
      saveState:async state=>{ this.storeAllInOneState(state); }, quranOptions:()=>s().lastQuranOptions, hadithOptions:()=>s().lastHadithOptions,
      saveQuranOptions:async options=>{ this.saveLastOptionsSoon('quran',options); }, saveHadithOptions:async options=>{ this.saveLastOptionsSoon('hadith',options); },
      listCollections:signal=>this.listHadithCollections(signal), quranProviders:()=>this.providerOptions('quran'), hadithProviders:()=>this.providerOptions('hadith'), tafsirProviders:()=>this.providerOptions('tafsir'),
      quranProviderId:()=>s().quranProvider, hadithProviderId:()=>s().hadithProvider, quranLanguage:()=>s().quranLanguage, quranTranslationId:()=>s().quranTranslation, hadithLanguage:()=>s().hadithLanguage, hadithTranslationId:()=>s().hadithTranslation,
      tafsirProviderId:()=>s().tafsirProvider, tafsirId:()=>s().tafsirId, tafsirLanguage:()=>s().tafsirLanguage, quranFootnotesSupported:()=>this.quranFootnotesSupported(), debugMode:()=>s().debugMode, accessKeysEnabled:()=>s().accessKeysEnabled, copyBehavior:()=>s().copyBehavior,
      setQuranProvider:id=>this.setQuranProvider(id), setQuranTranslation:(language,translationId)=>this.setQuranTranslation(language,translationId), listQuranTranslations:(providerId,signal)=>this.listQuranTranslations(providerId,signal), setHadithProvider:id=>this.setHadithProvider(id), setHadithTranslation:(language,translationId)=>this.setHadithTranslation(language,translationId), listHadithTranslations:(providerId,signal)=>this.listHadithTranslations(providerId,signal), setTafsirProvider:id=>this.setTafsirProvider(id),
      setTafsirLanguage:(id,language)=>this.setTafsirLanguage(id,language), listTafsirs:(providerId,signal)=>this.listTafsirs(providerId,signal), hadithCapabilities:collections=>this.hadithUiCapabilities(collections),
      fetchQuran:async(reference,options,target,back)=>{ const operation=this.operations.begin(); await this.fetchAndInsertQuran(null,reference,operation.id,operation.signal,options,target,back); },
      fetchHadith:async(_collection,references,collections,options,target,back)=>{ const operation=this.operations.begin(); await this.fetchAndInsertHadith(null,references,operation.id,operation.signal,options,collections,target,back); },
      insertMarkdown:markdown=>this.insertMarkdownFromView(markdown),
      cancelActiveOperation:()=>this.operations.cancel(),
    };
  }
  private insertMarkdownFromView(markdown:string):void {
    const editor=this.getInsertionEditor();
    if(!editor){ new Notice('Open a note to insert the fetched text.'); return; }
    try { this.insertMarkdownBelowCursor(editor,markdown); new Notice('Inserted into the active note.'); } catch { new Notice('Could not insert into the active note. Open a note and try again.'); }
  }
  private getInsertionEditor():Editor|null {
    const active=this.getActiveEditor();
    if(active) return active;
    if(this.lastActiveEditor){ if(this.isEditorOpen(this.lastActiveEditor)) return this.lastActiveEditor; this.lastActiveEditor=null; }
    let fallback:Editor|null=null;
    this.app.workspace.iterateAllLeaves(leaf=>{ if(fallback) return; const view=leaf.view; if(view instanceof MarkdownView) fallback=view.editor; });
    return fallback;
  }
  private isEditorOpen(editor:Editor):boolean {
    let open=false;
    this.app.workspace.iterateAllLeaves(leaf=>{ if(open) return; const view=leaf.view; if(view instanceof MarkdownView && view.editor===editor) open=true; });
    return open;
  }
  private async openAllInOne(editor:Editor,state?:{tab:'quran'|'hadith';surah:number;ayah:string;book:string;reference:string}):Promise<void> {
    const operation=this.operations.begin(), provider=this.registry.getHadith(this.pluginSettings.hadithProvider);
    let collections:CollectionDefinition[];
    try { collections=await provider.listCollections({signal:operation.signal}); } catch(error){ if(this.operations.isCurrent(operation.id)) new Notice(errorToNotice(error)); return; }
    if(!this.operations.isCurrent(operation.id)) return;
    let collectionsProvider=this.pluginSettings.hadithProvider;
    const hadithCaps=this.hadithUiCapabilities(collections), s=this.pluginSettings;
    this.openCommandModal('all-in-one',new AllInOneModal(this.app,{
      quranOptions:s.lastQuranOptions, hadithOptions:s.lastHadithOptions, collections,
      hadithArabicAvailable:hadithCaps.arabic, hadithGradingAvailable:hadithCaps.grading,
      providerReferenceAvailable:hadithCaps.providerReference, providerReferenceDefault:hadithCaps.providerReferenceDefault,
      providerReferenceAllCollections:hadithCaps.providerReferenceAllCollections, providerReferenceLabel:hadithCaps.providerReferenceLabel, providerReferenceDescription:hadithCaps.providerReferenceDescription,
      quranProviders:this.providerOptions('quran'), hadithProviders:this.providerOptions('hadith'), tafsirProviders:this.providerOptions('tafsir'),
      quranProvider:s.quranProvider, hadithProvider:s.hadithProvider, quranLanguage:s.quranLanguage, quranTranslation:s.quranTranslation, hadithLanguage:s.hadithLanguage, hadithTranslation:s.hadithTranslation,
      tafsirProvider:s.tafsirProvider, tafsirId:s.tafsirId, tafsirLanguage:s.tafsirLanguage,
      quranFootnotesAvailable:this.quranFootnotesSupported(), debugMode:s.debugMode,
      initialTab:state?.tab ?? s.lastAllInOneTab, initialSurah:state?.surah ?? s.lastAllInOneSurah, initialAyah:state?.ayah ?? s.lastAllInOneAyah,
      initialBook:state?.book ?? s.lastAllInOneBook, initialReference:state?.reference ?? s.lastAllInOneReference,
      onProviderChange:async(kind,id)=>{
        if(kind==='quran'){
          await this.setQuranProvider(id);
          if(!this.operations.isCurrent(operation.id)) return {};
          return { quranFootnotesAvailable:this.quranFootnotesSupported(), quranLanguage:this.pluginSettings.quranLanguage, quranTranslation:this.pluginSettings.quranTranslation };
        }
        await this.setHadithProvider(id);
        if(!this.operations.isCurrent(operation.id)) return {};
        let nextCollections:CollectionDefinition[]=[];
        try { nextCollections=await this.listHadithCollections(operation.signal); }
        catch(error){ if(!this.operations.isCurrent(operation.id)) return {}; new Notice(errorToNotice(error)); }
        if(!this.operations.isCurrent(operation.id)) return {};
        collections=nextCollections; collectionsProvider=this.pluginSettings.hadithProvider;
        const caps=this.hadithUiCapabilities(nextCollections);
        return { collections:nextCollections, hadithArabicAvailable:caps.arabic, hadithGradingAvailable:caps.grading, providerReferenceAvailable:caps.providerReference, providerReferenceDefault:caps.providerReferenceDefault, providerReferenceAllCollections:caps.providerReferenceAllCollections, providerReferenceLabel:caps.providerReferenceLabel, providerReferenceDescription:caps.providerReferenceDescription, hadithLanguage:this.pluginSettings.hadithLanguage, hadithTranslation:this.pluginSettings.hadithTranslation };
      },
      onSaveState:async next=>{ this.storeAllInOneState(next); },
      onQuranTranslationChange:(language,translationId)=>this.setQuranTranslation(language,translationId),
      listQuranTranslations:(providerId,signal)=>this.listQuranTranslations(providerId,signal),
      onHadithTranslationChange:(language,translationId)=>this.setHadithTranslation(language,translationId),
      listHadithTranslations:(providerId,signal)=>this.listHadithTranslations(providerId,signal),
      onTafsirProviderChange:async id=>{ await this.setTafsirProvider(id); return {tafsirId:this.pluginSettings.tafsirId,tafsirLanguage:this.pluginSettings.tafsirLanguage}; },
      listTafsirs:(providerId,signal)=>this.listTafsirs(providerId,signal), onTafsirChange:async(id,language)=>{ await this.setTafsirLanguage(id,language); },
      onFetchQuran:async(reference,options)=>{
        const snapshot={...options};
        await this.saveLastOptions('quran',snapshot);
        if(!this.operations.isCurrent(operation.id)) return;
        const ayah=reference.startAyah===reference.endAyah?String(reference.startAyah):`${reference.startAyah}-${reference.endAyah}`;
        await this.fetchAndInsertQuran(editor,reference,operation.id,operation.signal,snapshot,undefined,()=>{ void this.openAllInOne(editor,{tab:'quran',surah:reference.surah,ayah,book:this.pluginSettings.lastAllInOneBook,reference:this.pluginSettings.lastAllInOneReference}); });
      },
      onFetchHadith:async(collection,references,options,_useProviderReference)=>{
        const activeProvider=this.registry.getHadith(this.pluginSettings.hadithProvider);
        let activeCollections=collections;
        if(this.pluginSettings.hadithProvider!==collectionsProvider){
          try { activeCollections=await this.listHadithCollections(operation.signal); }
          catch(error){ if(!this.operations.isCurrent(operation.id)) return; new Notice(errorToNotice(error)); return; }
          if(!this.operations.isCurrent(operation.id)) return;
          collections=activeCollections; collectionsProvider=this.pluginSettings.hadithProvider;
        }
        const translationId=await this.selectedHadithTranslationId(activeProvider,operation.signal);
        if(!this.operations.isCurrent(operation.id)) return;
        const limit=await this.hadithEffectiveFetchLimit(activeProvider,references,translationId);
        if(!this.operations.isCurrent(operation.id)) return;
        const error=this.hadithValidationError(references,activeCollections,limit);
        if(error){ new Notice(`ERROR: ${error}`); return; }
        const snapshot={...options};
        await this.saveLastOptions('hadith',snapshot);
        if(!this.operations.isCurrent(operation.id)) return;
        const referenceValue=formatHadithReferences(references);
        await this.fetchAndInsertHadith(editor,references,operation.id,operation.signal,snapshot,activeCollections,undefined,()=>{ void this.openAllInOne(editor,{tab:'hadith',surah:this.pluginSettings.lastAllInOneSurah,ayah:this.pluginSettings.lastAllInOneAyah,book:collection.id,reference:referenceValue}); });
      },
      onCancel:()=>{ if(this.operations.isCurrent(operation.id)) this.operations.cancel(); },
    }));
  }
  private hadithValidationError(references:readonly HadithReference[],collections:CollectionDefinition[],maxRange?:number):string|null {
    return references.map(reference=>validateHadithReference(reference,collections,maxRange)).find((value): value is string => value !== null) ?? null;
  }
  private async insertQuran(editor:Editor):Promise<void> {
    const operation=this.operations.begin(), selectedRef=parseQuranReference(editor.getSelection());
    if(selectedRef && validateQuranReference(selectedRef)===null){
      if(!this.operations.isCurrent(operation.id)) return;
      await this.chooseQuranOptions(editor,selectedRef,operation.id,operation.signal); return;
    }
    if(!this.operations.isCurrent(operation.id)) return;
    this.openCommandModal('quran-flow',new QuranSurahModal(this.app,async surah=>this.chooseQuranAyahs(editor,surah,operation.id,operation.signal)));
  }
  private chooseQuranAyahs(editor:Editor, surah:number, id:number, signal:AbortSignal, initialValue='') {
    if(!this.operations.isCurrent(id)) return;
    const normalize=(value:string)=>value.replace(/\s*[-–—]\s*/u,'-'), parse=(value:string)=>parseQuranReference(`${surah}:${normalize(value)}`);
    this.openCommandModal('quran-flow',new InputModal(
      this.app, `Ayah — ${String(surah).padStart(3,'0')} ${SURAH_NAMES[surah-1]}`, 'e.g. 13 or 13-15', initialValue,
      async value=>{ const ref=parse(value); if(ref && !validateQuranReference(ref)) await this.chooseQuranOptions(editor,ref,id,signal); },
      ()=>this.operations.cancel(),
      value=>{
        const normalized=normalize(value);
        if(!/^\d{1,3}(?:-\d{1,3})?$/.test(normalized)) return 'Enter an ayah number or range, e.g. 1 or 1 - 10.';
        const ref=parse(value);
        return ref ? validateQuranReference(ref) : 'Invalid Ayah/range.';
      },
      'text','text',{onBack:()=>void this.insertQuran(editor)},
    ));
  }
  private async chooseQuranOptions(editor:Editor, ref:Exclude<ReturnType<typeof parseQuranReference>,null>, id:number, signal:AbortSignal, initialOptions:OutputOptions=this.pluginSettings.lastQuranOptions) {
    if(!this.operations.isCurrent(id)) return;
    const ayahValue=ref.startAyah===ref.endAyah ? String(ref.startAyah) : `${ref.startAyah}-${ref.endAyah}`;
    const provider=this.registry.getQuran(this.pluginSettings.quranProvider), s=this.pluginSettings;
    this.openCommandModal('quran-flow',new OptionsModal(this.app,initialOptions,{
        arabic:true, english:true, grading:false, quran:true, quranFootnotes:provider.capabilities.quranFootnotes===true, tafsir:true,
        translationLanguage:s.quranLanguage, debugMode:s.debugMode, selectedTranslation:()=>this.selectedLabel('quran'), selectedTafsir:()=>this.selectedLabel('tafsir'),
      },async(options,progress)=>{
        await this.saveLastOptions('quran',options);
        if(!this.operations.isCurrent(id)) return;
        await this.fetchAndInsertQuran(editor,ref,id,signal,options,undefined,undefined,progress);
      },
      ()=>{ const operation=this.operations.begin(); this.chooseQuranAyahs(editor,ref.surah,operation.id,operation.signal,ayahValue); },
      ()=>{ if(this.operations.isCurrent(id)) this.operations.cancel(); }));
  }
  private async fetchQuranMarkdown(ref:QuranReference, opts:OutputOptions, id:number, signal:AbortSignal, progress?:FetchProgressReporter, ops:OperationManager=this.operations):Promise<{markdown:string;rawCallouts:ReadonlyMap<string,string>}|null> {
    const current=()=>ops.isCurrent(id);
    progress?.('fetching');
    const debugEnabled=this.pluginSettings.debugMode && opts.debugText!==false, quranSources=new Map<number,string>(), tafsirSources=new Map<number,string>();
    const reportSource=debugEnabled ? (event:FetchSourceEvent):void=>{
      const label=event.source==='offline'&&event.databaseId ? `offline (${event.databaseId})` : event.source;
      (event.kind==='quran' ? quranSources : tafsirSources).set(event.ayah,label);
    } : undefined;
    const debugContext={signal,...(reportSource?{reportSource}:{})}, provider=this.registry.getQuran(this.pluginSettings.quranProvider);
    if(opts.quranFootnotes && provider.capabilities.quranFootnotes!==true) opts={...opts,quranFootnotes:false};
    const translations=await provider.listTranslations({signal});
    if(!current()) return null;
    const translation=this.selectQuranTranslation(translations);
    if(!translation && opts.english) throw new AppError('No English translation is configured for this provider.','validation');
    if(!translation) throw new AppError('No Quran translation is available for this provider.','validation');
    const local=await this.quranRequestIsLocal(provider,ref,translation.id), rangeError=validateQuranReference(ref);
    if(!current()) return null;
    if(rangeError) throw new AppError(rangeError,'validation');
    if(!local && ref.endAyah-ref.startAyah+1>this.pluginSettings.quranFetchLimit){
      const message=await this.quranFetchLimitMessage(provider,translation);
      if(!current()) return null;
      throw new AppError(message,'validation');
    }
    if(!current()) return null;
    const quranDebugStart=this.debugRequestStart(), result=await provider.fetchQuran(ref,translation,debugContext);
    if(!current()) return null;
    const quranRequestLines=this.debugRequestLines(quranDebugStart), providerResourceUrl=result.source.sourceUrl;
    const {normalizeEnglish,normalizeArabic,normalizeQuranAyah}=createNormalizers(this.pluginSettings);
    const transformed:QuranResult={ ...result, ...(this.pluginSettings.romanEnglish ? {surahName:normalizeEnglish(result.surahName)} : {}), ayahs:result.ayahs.map(ayah=>normalizeQuranAyah(ayah)), source:{...result.source} };
    let tafsirDebug:{name:string;provider:string;resource:string;offlineLine?:string;requestLines:string[]}|undefined, rawTafsir:TafsirResult|undefined;
    if(opts.tafsir){
      const tafsirRange=ref.endAyah-ref.startAyah+1, tafsirProvider=this.registry.getTafsir(this.pluginSettings.tafsirProvider), tafsirDebugStart=this.debugRequestStart();
      const tafsirs=await tafsirProvider.listTafsirs({signal});
      if(!current()) return null;
      const chosen=this.selectTafsir(tafsirs);
      if(!chosen) throw new AppError('No Tafsir is configured for this provider.','validation');
      const tafsirOffline=await this.tafsirRequestIsLocal(tafsirProvider,chosen,ref);
      if(!current()) return null;
      if(!tafsirOffline && tafsirRange>this.pluginSettings.tafsirFetchLimit){
        const message=await this.tafsirFetchLimitMessage(tafsirProvider,chosen);
        if(!current()) return null;
        throw new AppError(message,'validation');
      }
      if(!current()) return null;
      progress?.('fetching','Fetching the selected Tafsir.');
      const tafsir=await tafsirProvider.fetchTafsir(ref,chosen,debugContext), normalizeTafsir=chosen.language.toLowerCase()==='ar' ? normalizeArabic : normalizeEnglish;
      if(!current()) return null;
      rawTafsir=tafsir;
      transformed.tafsir={...tafsir,ayahs:tafsir.ayahs.map(ayah=>({...ayah,...(ayah.text?{text:normalizeTafsir(ayah.text)}:{})}))};
      const offlineLine=await this.debugOfflineLine([`${tafsirProvider.metadata.id}:${chosen.id}`]);
      if(!current()) return null;
      tafsirDebug={ name:chosen.name, provider:tafsirProvider.metadata.name, resource:tafsir.source.sourceUrl, offlineLine, requestLines:this.debugRequestLines(tafsirDebugStart) };
    }
    if(!current()) return null;
    transformed.source.sourceUrl=makeQuranUrl(this.pluginSettings.quranWebsite,this.pluginSettings.customQuranUrl,ref.surah,ref.startAyah,ref.endAyah,'hilali-khan');
    transformed.source.providerId=provider.metadata.id; progress?.('formatting');
    let markdown=formatQuran(transformed,{...this.pluginSettings.formatting,showLink:opts.link},opts);
    const rawCallouts=new Map<string,string>();
    if(this.pluginSettings.debugMode){
      const block=collectTopLevelCalloutBlocks(markdown)[0]?.markdown;
      if(block) rawCallouts.set(block,rawQuranCallout(result,rawTafsir,opts));
    }
    if(debugEnabled){
      const debugLines=[`🧩 Provider: ${provider.metadata.name} (${provider.metadata.id})`];
      debugLines.push('📚 Sources:',...this.ayahDebugSourceLines('quran',ref,result.ayahs,quranSources));
      const quranOfflineLine=[...quranSources.values()].some(source=>source.startsWith('offline')) ? await this.debugOfflineLine(this.quranOfflineCandidates(provider.metadata.id,translation.id)) : undefined;
      if(!current()) return null;
      if(quranOfflineLine) debugLines.push(`💾 ${quranOfflineLine}`);
      debugLines.push(`🔗 Resource: ${providerResourceUrl}`,...quranRequestLines.map(line=>`📡 ${line}`));
      if(tafsirDebug){
        debugLines.push(`📖 Tafsir: ${tafsirDebug.name} (${tafsirDebug.provider})`,'📚 Tafsir sources:',...this.ayahDebugSourceLines('tafsir',ref,transformed.tafsir?.ayahs ?? [],tafsirSources));
        const tafsirOfflineLine=[...tafsirSources.values()].some(source=>source.startsWith('offline')) ? tafsirDebug.offlineLine : undefined;
        if(tafsirOfflineLine) debugLines.push(`💾 ${tafsirOfflineLine}`);
        debugLines.push(`🔗 Tafsir resource: ${tafsirDebug.resource}`,...tafsirDebug.requestLines.map(line=>`📡 ${line}`));
      }
      markdown=this.prependDebugCallout(markdown,debugLines);
    }
    return current() ? {markdown,rawCallouts} : null;
  }
  private previewScrollDirections():{top:boolean;bottom:boolean;maintainRange:boolean} {
    const s=this.pluginSettings;
    return {
      top:s.previewScrollNavigation && s.previewScrollTop,
      bottom:s.previewScrollNavigation && s.previewScrollBottom,
      maintainRange:s.previewScrollNavigation && s.previewScrollMaintainRange,
    };
  }
  private quranPreviewOptionToggles(opts:OutputOptions):PreviewOptionToggle[] {
    const provider=this.registry.getQuran(this.pluginSettings.quranProvider);
    const toggles:PreviewOptionToggle[]=[
      {key:'arabic',label:'Arabic text',checked:opts.arabic},
      {key:'english',label:languageTextLabel(this.pluginSettings.quranLanguage),checked:opts.english},
      {key:'link',label:'Insert link',checked:opts.link},
    ];
    if(provider.capabilities.quranFootnotes===true) toggles.push({key:'quranFootnotes',label:'Footnotes',checked:opts.quranFootnotes});
    toggles.push({key:'tafsir',label:'Tafsir',checked:opts.tafsir});
    if(this.pluginSettings.debugMode) toggles.push({key:'debugText',label:'Debug text',checked:opts.debugText});
    return toggles;
  }
  private hadithPreviewOptionToggles(opts:OutputOptions,refs:readonly HadithReference[]):PreviewOptionToggle[] {
    const provider=this.registry.getHadith(this.pluginSettings.hadithProvider);
    const toggles:PreviewOptionToggle[]=[];
    if(provider.capabilities.arabicText===true) toggles.push({key:'arabic',label:'Arabic text',checked:opts.arabic});
    if(provider.capabilities.englishTranslation!==false) toggles.push({key:'english',label:languageTextLabel(this.pluginSettings.hadithLanguage),checked:opts.english});
    const grading=provider.capabilities.grading || refs.some(ref=>['bukhari','muslim'].includes(ref.collectionId.toLowerCase()));
    if(grading) toggles.push({key:'grading',label:'Grading',checked:opts.grading});
    toggles.push({key:'link',label:'Insert link',checked:opts.link});
    if(this.pluginSettings.debugMode) toggles.push({key:'debugText',label:'Debug text',checked:opts.debugText});
    return toggles;
  }
  private async fetchAndInsertQuran(
    editor:Editor|null, ref:Exclude<ReturnType<typeof parseQuranReference>,null>, id:number, signal:AbortSignal,
    opts:OutputOptions=this.pluginSettings.lastQuranOptions, preview?:PreviewTarget, back?:()=>void, progress?:FetchProgressReporter,
  ) {
    opts={...opts};
    if(!this.operations.isCurrent(id)) return;
    preview?.setBusy?.(true);
    try {
      ref=clampQuranReference(ref);
      if(!this.operations.isCurrent(id)) return;
      this.rememberQuranFetch(ref,opts);
      const fetched=await this.fetchQuranMarkdown(ref,opts,id,signal,progress);
      if(fetched===null || !this.operations.isCurrent(id)) return;
      const {markdown,rawCallouts}=fetched;
      const modal=preview ?? new PreviewModal(this.app,markdown,edited=>{ if(editor) this.insertMarkdownBelowCursor(editor,edited); },this.pluginSettings.copyBehavior);
      modal.setMarkdown(markdown);
      const navigationStep=quranNavigationStep(ref);
      const navigate=(next:QuranReference)=>{ const operation=this.operations.begin(); void this.fetchAndInsertQuran(editor,next,operation.id,operation.signal,opts,modal,back); };
      const rangeMode=isQuranRangeReference(ref);
      const decrementStart=rangeMode ? decrementQuranStart(ref) : ref, incrementStart=rangeMode ? incrementQuranStart(ref) : ref;
      const decrementEnd=rangeMode ? decrementQuranEnd(ref) : ref, incrementEnd=rangeMode ? incrementQuranEnd(ref) : ref;
      const toggleOption=(key:PreviewBooleanOptionKey,value:boolean)=>{
        const nextOpts=withPreviewOption(opts,key,value), operation=this.operations.begin();
        void (async()=>{ await this.saveLastOptions('quran',nextOpts); if(!this.operations.isCurrent(operation.id)) return; await this.fetchAndInsertQuran(editor,ref,operation.id,operation.signal,nextOpts,modal,back); })();
      };
      modal.setNavigation({
        currentReference:quranReferenceLabel(ref),
        onBack:back ? ()=>{ this.operations.begin(); back(); } : editor ? ()=>{ const operation=this.operations.begin(); void this.chooseQuranOptions(editor,ref,operation.id,operation.signal,opts); } : undefined,
        onPrevious:()=>navigate(shiftQuranReference(ref,-1,navigationStep)), onNext:()=>navigate(shiftQuranReference(ref,1,navigationStep)),
        onShiftPrevious:()=>navigate(shiftQuranReference(ref,-1)), onShiftNext:()=>navigate(shiftQuranReference(ref,1)),
        onDecreaseRange:()=>navigate(resizeQuranReference(ref,-1)), onIncreaseRange:()=>navigate(resizeQuranReference(ref,1)),
        onDecreaseRangeBy5:()=>navigate(resizeQuranReference(ref,-1,5)), onIncreaseRangeBy5:()=>navigate(resizeQuranReference(ref,1,5)),
        onGoTo:value=>{ const parsed=value.includes(':')?parseQuranReference(value):parseQuranReference(`${ref.surah}:${value}`); if(!parsed){ new Notice('Invalid Quran reference.'); return; } navigate(clampQuranReference(parsed)); },
        rangeMode,
        onDecrementStart:rangeMode && decrementStart!==ref ? ()=>navigate(decrementStart) : undefined,
        onIncrementStart:rangeMode && incrementStart!==ref ? ()=>navigate(incrementStart) : undefined,
        onDecrementEnd:rangeMode && decrementEnd!==ref ? ()=>navigate(decrementEnd) : undefined,
        onIncrementEnd:rangeMode && incrementEnd!==ref ? ()=>navigate(incrementEnd) : undefined,
        optionToggles:this.quranPreviewOptionToggles(opts),
        onToggleOption:toggleOption,
        scrollGestures:()=>this.previewScrollDirections(), rawCallouts, debugMode:this.pluginSettings.debugMode,
        onCancel:()=>this.operations.cancel(),
      });
      if(!preview) this.openCommandModal('quran-flow',modal as PreviewModal);
    } catch(error) {
      if(this.operations.isCurrent(id)) new Notice(errorToNotice(error));
    } finally {
      preview?.setBusy?.(false);
    }
  }
  private readSelectionLines(editor:Editor):SelectionLineTarget[] {
    const from=editor.getCursor('from'), to=editor.getCursor('to');
    if(from.line===to.line && from.ch===to.ch){
      const lineIndex=from.line, fullLine=editor.getLine(lineIndex);
      return [{lineIndex,fullLine,selectedText:fullLine,selectionStartCh:0}];
    }
    const lines:SelectionLineTarget[]=[];
    for(let lineIndex=from.line;lineIndex<=to.line;lineIndex++){
      const fullLine=editor.getLine(lineIndex);
      const start=lineIndex===from.line ? from.ch : 0, end=lineIndex===to.line ? to.ch : fullLine.length;
      const selectionStartCh=Math.max(0,Math.min(fullLine.length,start));
      const selectionEndCh=Math.max(selectionStartCh,Math.min(fullLine.length,end));
      lines.push({lineIndex,fullLine,selectedText:fullLine.slice(selectionStartCh,selectionEndCh),selectionStartCh});
    }
    return lines;
  }
  private selectedEntries(references:readonly SelectedReference[]):SelectedReferenceEntry[] {
    const seen=new Set<string>(), entries:SelectedReferenceEntry[]=[];
    for(const reference of references){
      const identity=selectedReferenceIdentity(reference);
      if(seen.has(identity)) continue;
      seen.add(identity); entries.push({reference,kind:reference.kind,identity});
    }
    return entries;
  }
  private async scanSelectionEntries(editor:Editor, signal:AbortSignal):Promise<{lines:SelectionLineTarget[];lineCount:number;tokensByLine:ScannedReferenceToken[][];entries:SelectedReferenceEntry[];collections:CollectionDefinition[]}|null> {
    const lines=this.readSelectionLines(editor), lineCount=editor.lineCount();
    let collections:CollectionDefinition[]=[];
    try { collections=await this.registry.getHadith(this.pluginSettings.hadithProvider).listCollections({signal}); }
    catch(error){ if(!signal.aborted) new Notice(errorToNotice(error)); }
    if(signal.aborted) return null;
    const tokensByLine=lines.map(line=>scanSelectedReferences(line.selectedText,collections,this.pluginSettings.referenceMatcher));
    const references:SelectedReference[]=[];
    for(const tokens of tokensByLine) for(const token of tokens) for(const reference of token.references) references.push(reference);
    const entries=this.selectedEntries(references);
    if(!entries.length){
      const reference=lines.map(line=>line.selectedText.trim()).filter(Boolean).join(' / ') || 'the selected text';
      new Notice(referenceDetectionNotice(reference),10000);
      return null;
    }
    return {lines,lineCount,tokensByLine,entries,collections};
  }
  private validateSelectedEntries(entries:readonly SelectedReferenceEntry[], collections:CollectionDefinition[]):void {
    for(const entry of entries){
      if(entry.error) continue;
      const error=entry.reference.kind==='quran' ? validateQuranReference(entry.reference) : validateHadithReference(entry.reference,collections);
      if(error) entry.error=error;
    }
  }
  private selectedReferenceTitle(entry:SelectedReferenceEntry, collections:CollectionDefinition[]):string {
    const reference=entry.reference;
    if(reference.kind==='quran') return `Quran ${quranReferenceLabel(reference)}`;
    return `Hadith ${this.hadithCollectionName(collections,reference.collectionId)} ${hadithReferenceLabel([reference])}`;
  }
  private selectedErrorBlock(entry:SelectedReferenceEntry, collections:CollectionDefinition[], message:string):string {
    return formatReferenceErrorCallout(this.selectedReferenceTitle(entry,collections),message);
  }
  private async fetchSelectedEntries(
    entries:SelectedReferenceEntry[], collections:CollectionDefinition[],
    opts:{quran:OutputOptions;hadith:OutputOptions}, id:number, signal:AbortSignal, progress?:FetchProgressReporter,
    ops:OperationManager=this.operations, quiet=false,
  ):Promise<void> {
    this.validateSelectedEntries(entries,collections);
    for(const entry of entries){
      if(!entry.error) continue;
      entry.block=this.selectedErrorBlock(entry,collections,entry.error);
      if(!quiet) new Notice(`ERROR: ${this.selectedReferenceTitle(entry,collections)}: ${entry.error}`);
    }
    const validHadith=entries.filter(entry=>!entry.error && entry.kind==='hadith');
    let hadithContext:{
      provider:HadithProvider; translation:TranslationDefinition; resourceUrlFor:(reference:HadithReference)=>string;
      normalizers:Normalizers; debugEnabled:boolean;
    }|undefined;
    const current=()=>!signal.aborted && ops.isCurrent(id);
    if(validHadith.length){
      try {
        const provider=this.registry.getHadith(this.pluginSettings.hadithProvider), translations=await provider.listTranslations({signal});
        if(!current()) return;
        const translation=this.selectHadithTranslation(translations);
        if(!translation) throw new AppError('No Hadith translation is configured for this provider.','validation');
        const refs=validHadith.map(entry=>entry.reference as HadithReference), limit=await this.hadithEffectiveFetchLimit(provider,refs,translation.id);
        if(!current()) return;
        assertHadithFetchLimit(refs,limit);
        const resourceUrlFor=await this.hadithResourceUrlResolver(provider,refs,translation.id);
        if(!current()) return;
        hadithContext={
          provider, translation, resourceUrlFor,
          normalizers:createNormalizers(this.pluginSettings), debugEnabled:this.pluginSettings.debugMode && opts.hadith.debugText!==false,
        };
      } catch(error){
        if(!current()) return;
        const message=errorToNotice(error); if(!quiet) new Notice(message);
        for(const entry of validHadith){
          entry.error=message; entry.block=this.selectedErrorBlock(entry,collections,message);
          if(error instanceof OfflineDatabaseRequiredError) entry.offlineError=error;
        }
      }
    }
    const jobs=entries.filter(entry=>!entry.error);
    await mapWithConcurrency(jobs,4,async entry=>{
      if(!current()) return;
      if(entry.kind==='quran'){
        try {
          const fetched=await this.fetchQuranMarkdown(entry.reference as QuranReference,opts.quran,id,signal,progress,ops);
          if(fetched===null || !current()) return; entry.block=fetched.markdown; entry.rawCallouts=new Map(fetched.rawCallouts);
        } catch(error){
          if(!current()) return;
          const message=errorToNotice(error); entry.error=message;
          entry.block=this.selectedErrorBlock(entry,collections,message); if(!quiet) new Notice(message);
        }
        return;
      }
      const context=hadithContext; if(!context) return;
      const reference=entry.reference as HadithReference, resourceUrl=context.resourceUrlFor(reference);
      const debugStart=this.debugRequestStart();
      const cachedBefore=context.debugEnabled ? await this.hadithItemIsCached(context.provider,reference,context.translation.id) : false;
      if(!current()) return;
      let itemError:unknown=undefined;
      try {
        const outcome=await fetchHadithReferencesWithMisses(context.provider,[reference],context.translation,{signal},Number.POSITIVE_INFINITY);
        if(!current()) return;
        if(!outcome.results.length){
          itemError=outcome.missing[0]?.error ?? new AppError('The selected provider returned no Hadith for this reference.','parse');
          if(!quiet) new Notice(errorToNotice(itemError));
        } else if(outcome.missing.length && !quiet) new Notice(errorToNotice(outcome.missing[0]!.error));
        const formatted=this.formatHadithOutcome(outcome,collections,opts.hadith,context.provider,resourceUrl,context.normalizers);
        let markdown=formatted.markdown; entry.rawCallouts=new Map(formatted.rawCallouts);
        entry.blocks=formatted.blocks;
        if(!markdown){ markdown=this.hadithFailureCallout(collections,[reference],'The selected provider returned no Hadith for this reference.',resourceUrl); entry.blocks=[markdown]; }
        if(context.debugEnabled){
          const source=await this.hadithItemSource(context.provider,reference,context.translation.id,cachedBefore);
          if(!current()) return;
          const label=`${this.hadithCollectionName(collections,reference.collectionId)} ${hadithReferenceLabel([reference])}`;
          const items=new Map<number,HadithDebugItem>([[0,{index:0,label,source,...(itemError!==undefined?{error:itemError}:{})}]]);
          markdown=this.prependDebugCallout(markdown,this.hadithDebugLines(context.provider.metadata.name,context.provider.metadata.id,items,new Set(resourceUrl?[resourceUrl]:[]),debugStart));
          entry.blocks=undefined;
        }
        entry.block=markdown;
      } catch(error){
        if(!current()) return;
        itemError=error; const message=errorToNotice(error); if(!quiet) new Notice(message);
        if(error instanceof OfflineDatabaseRequiredError) entry.offlineError=error;
        let markdown=this.hadithFailureCallout(collections,[reference],message,resourceUrl);
        if(context.debugEnabled){
          try {
            const source=await this.hadithItemSource(context.provider,reference,context.translation.id,cachedBefore);
            if(!current()) return;
            const label=`${this.hadithCollectionName(collections,reference.collectionId)} ${hadithReferenceLabel([reference])}`;
            const items=new Map<number,HadithDebugItem>([[0,{index:0,label,source,error:itemError}]]);
            markdown=this.prependDebugCallout(markdown,this.hadithDebugLines(context.provider.metadata.name,context.provider.metadata.id,items,new Set(resourceUrl?[resourceUrl]:[]),debugStart));
          } catch { /* debug output is best effort */ }
        }
        entry.block=markdown;
      }
    });
    if(!current()) return;
    progress?.('formatting');
  }
  private setSelectedQuranNavigation(
    target:PreviewModal, editor:Editor, refs:QuranReference[], collections:CollectionDefinition[],
    opts:{quran:OutputOptions;hadith:OutputOptions}, id:number, signal:AbortSignal, insertion?:ReferencePreviewInsertion,
    rawCallouts?:ReadonlyMap<string,string>,
  ):void {
    const navigate=(next:readonly QuranReference[])=>{ const operation=this.operations.begin(); void this.renderSelectedPreview(editor,next.map(ref=>clampQuranReference(ref)),collections,opts,operation.id,operation.signal,target,undefined,insertion); };
    const first=refs[0], rangeMode=refs.length===1 && Boolean(first && isQuranRangeReference(first));
    const decrementStart=rangeMode && first ? decrementQuranStart(first) : first, incrementStart=rangeMode && first ? incrementQuranStart(first) : first;
    const decrementEnd=rangeMode && first ? decrementQuranEnd(first) : first, incrementEnd=rangeMode && first ? incrementQuranEnd(first) : first;
    const toggleOption=(key:PreviewBooleanOptionKey,value:boolean)=>{
      const nextQuran=withPreviewOption(opts.quran,key,value), operation=this.operations.begin();
      void (async()=>{ await this.saveLastOptions('quran',nextQuran); if(!this.operations.isCurrent(operation.id)) return; await this.renderSelectedPreview(editor,refs,collections,{...opts,quran:nextQuran},operation.id,operation.signal,target,undefined,insertion); })();
    };
    target.setNavigation({
      currentReference:refs.map(quranReferenceLabel).join(', '),
      onBack:()=>{ const operation=this.operations.begin(); this.openSelectedOptions(editor,'quran',refs,collections,opts,operation.id,operation.signal,insertion); },
      onPrevious:()=>navigate(refs.map(ref=>shiftQuranReference(ref,-1,quranNavigationStep(ref)))),
      onNext:()=>navigate(refs.map(ref=>shiftQuranReference(ref,1,quranNavigationStep(ref)))),
      onShiftPrevious:()=>navigate(refs.map(ref=>shiftQuranReference(ref,-1))), onShiftNext:()=>navigate(refs.map(ref=>shiftQuranReference(ref,1))),
      onDecreaseRange:()=>navigate(refs.map(ref=>resizeQuranReference(ref,-1))), onIncreaseRange:()=>navigate(refs.map(ref=>resizeQuranReference(ref,1))),
      onDecreaseRangeBy5:()=>navigate(refs.map(ref=>resizeQuranReference(ref,-1,5))), onIncreaseRangeBy5:()=>navigate(refs.map(ref=>resizeQuranReference(ref,1,5))),
      onGoTo:value=>{
        if(!first) return;
        const parsed=value.includes(':')?parseQuranReference(value):parseQuranReference(`${first.surah}:${value}`);
        if(!parsed){ new Notice('Invalid Quran reference.'); return; }
        navigate([parsed]);
      },
      rangeMode,
      onDecrementStart:rangeMode && first && decrementStart!==first ? ()=>navigate([decrementStart!]) : undefined,
      onIncrementStart:rangeMode && first && incrementStart!==first ? ()=>navigate([incrementStart!]) : undefined,
      onDecrementEnd:rangeMode && first && decrementEnd!==first ? ()=>navigate([decrementEnd!]) : undefined,
      onIncrementEnd:rangeMode && first && incrementEnd!==first ? ()=>navigate([incrementEnd!]) : undefined,
      optionToggles:this.quranPreviewOptionToggles(opts.quran),
      onToggleOption:toggleOption,
      scrollGestures:()=>this.previewScrollDirections(), rawCallouts, debugMode:this.pluginSettings.debugMode,
      onCancel:()=>this.operations.cancel(),
    });
  }
  private setSelectedHadithNavigation(
    target:PreviewModal, editor:Editor, refs:HadithReference[], collections:CollectionDefinition[],
    opts:{quran:OutputOptions;hadith:OutputOptions}, id:number, signal:AbortSignal, insertion?:ReferencePreviewInsertion,
    rawCallouts?:ReadonlyMap<string,string>,
  ):void {
    const step=hadithNavigationStep(refs);
    const navigate=(next:readonly HadithReference[])=>{ const operation=this.operations.begin(); void this.renderSelectedPreview(editor,clampHadithReferences(next),collections,opts,operation.id,operation.signal,target,undefined,insertion); };
    const first=refs[0], rangeMode=refs.length===1 && Boolean(first && isHadithRangeReference(first));
    const decrementStart=rangeMode && first ? decrementHadithStartReference(first) : first, incrementStart=rangeMode && first ? incrementHadithStartReference(first) : first;
    const decrementEnd=rangeMode && first ? decrementHadithEndReference(first) : first, incrementEnd=rangeMode && first ? incrementHadithEndReference(first) : first;
    const toggleOption=(key:PreviewBooleanOptionKey,value:boolean)=>{
      const nextHadith=withPreviewOption(opts.hadith,key,value), operation=this.operations.begin();
      void (async()=>{ await this.saveLastOptions('hadith',nextHadith); if(!this.operations.isCurrent(operation.id)) return; await this.renderSelectedPreview(editor,refs,collections,{...opts,hadith:nextHadith},operation.id,operation.signal,target,undefined,insertion); })();
    };
    target.setNavigation({
      currentReference:hadithReferenceLabel(refs),
      onBack:()=>{ const operation=this.operations.begin(); this.openSelectedOptions(editor,'hadith',refs,collections,opts,operation.id,operation.signal,insertion); },
      onPrevious:()=>navigate(shiftHadithReferences(refs,-1,step)), onNext:()=>navigate(shiftHadithReferences(refs,1,step)),
      onShiftPrevious:()=>navigate(shiftHadithSelection(refs,-1)), onShiftNext:()=>navigate(shiftHadithSelection(refs,1)),
      onDecreaseRange:()=>navigate(resizeHadithReferences(refs,-1)), onIncreaseRange:()=>navigate(resizeHadithReferences(refs,1)),
      onDecreaseRangeBy5:()=>navigate(resizeHadithReferences(refs,-1,5)), onIncreaseRangeBy5:()=>navigate(resizeHadithReferences(refs,1,5)),
      onGoTo:value=>{
        const collectionId=refs[0]?.collectionId; if(!collectionId) return;
        const parsed=parseHadithReferences(value.includes(':')?value:`${collectionId}:${value}`);
        if(!parsed){ new Notice('Invalid Hadith reference.'); return; }
        navigate(clampHadithReferences(parsed));
      },
      rangeMode,
      onDecrementStart:rangeMode && first && decrementStart!==first ? ()=>navigate([decrementStart!]) : undefined,
      onIncrementStart:rangeMode && first && incrementStart!==first ? ()=>navigate([incrementStart!]) : undefined,
      onDecrementEnd:rangeMode && first && decrementEnd!==first ? ()=>navigate([decrementEnd!]) : undefined,
      onIncrementEnd:rangeMode && first && incrementEnd!==first ? ()=>navigate([incrementEnd!]) : undefined,
      optionToggles:this.hadithPreviewOptionToggles(opts.hadith,refs),
      onToggleOption:toggleOption,
      scrollGestures:()=>this.previewScrollDirections(), rawCallouts, debugMode:this.pluginSettings.debugMode,
      onCancel:()=>this.operations.cancel(),
    });
  }
  private openSelectedOptions(
    editor:Editor, kind:'quran'|'hadith', refs:readonly SelectedReference[], collections:CollectionDefinition[],
    opts:{quran:OutputOptions;hadith:OutputOptions}, id:number, signal:AbortSignal, insertion?:ReferencePreviewInsertion,
  ):void {
    const s=this.pluginSettings, initial=kind==='quran'?opts.quran:opts.hadith;
    let capabilities:ConstructorParameters<typeof OptionsModal>[2];
    if(kind==='quran'){
      capabilities={
        arabic:true, english:true, grading:false, quran:true,
        quranFootnotes:this.registry.getQuran(s.quranProvider).capabilities.quranFootnotes===true, tafsir:true,
        translationLanguage:s.quranLanguage, debugMode:s.debugMode,
        selectedTranslation:()=>this.selectedLabel('quran'), selectedTafsir:()=>this.selectedLabel('tafsir'),
      };
    } else {
      const provider=this.registry.getHadith(s.hadithProvider);
      const hadithRefs=refs.filter((ref):ref is HadithReference=>ref.kind==='hadith');
      capabilities={
        arabic:provider.capabilities.arabicText, english:provider.capabilities.englishTranslation,
        grading:provider.capabilities.grading || hadithRefs.some(ref=>['bukhari','muslim'].includes(ref.collectionId.toLowerCase())),
        traditionalHadithTerms:s.formatting.traditionalHadithTerms, translationLanguage:s.hadithLanguage, debugMode:s.debugMode,
        selectedTranslation:()=>this.selectedLabel('hadith'),
      };
    }
    this.openCommandModal('selected-references',new OptionsModal(this.app,initial,capabilities,async(options,progress)=>{
      await this.saveLastOptions(kind,options);
      if(!this.operations.isCurrent(id)) return;
      const nextOpts=kind==='quran'?{...opts,quran:{...options}}:{...opts,hadith:{...options}};
      await this.renderSelectedPreview(editor,refs,collections,nextOpts,id,signal,undefined,progress,insertion);
    }, undefined, ()=>{ if(this.operations.isCurrent(id)) this.operations.cancel(); }));
  }
  private async renderSelectedPreview(
    editor:Editor, references:readonly SelectedReference[], collections:CollectionDefinition[],
    opts:{quran:OutputOptions;hadith:OutputOptions}, id:number, signal:AbortSignal,
    preview?:PreviewModal, progress?:FetchProgressReporter, insertion?:ReferencePreviewInsertion,
  ):Promise<void> {
    if(!this.operations.isCurrent(id)) return;
    opts={quran:{...opts.quran},hadith:{...opts.hadith}};
    this.rememberSelectedFetch(references,collections,opts);
    const entries=this.selectedEntries(references);
    preview?.setBusy?.(true);
    try {
      await this.fetchSelectedEntries(entries,collections,opts,id,signal,progress);
    } finally {
      preview?.setBusy?.(false);
    }
    if(!this.operations.isCurrent(id)) return;
    const markdown=entries.map(entry=>entry.block ?? '').filter(Boolean).join('\n\n');
    const rawCallouts=new Map<string,string>();
    for(const entry of entries){
      if(!entry.rawCallouts) continue;
      for(const [block,raw] of entry.rawCallouts) rawCallouts.set(block,raw);
    }
    const modal=preview ?? new PreviewModal(this.app,markdown,edited=>{ if(editor) this.insertReferencePreviewMarkdown(editor,edited,insertion); },this.pluginSettings.copyBehavior,undefined,undefined,undefined,undefined,undefined,undefined,()=>this.operations.cancel());
    modal.setMarkdown(markdown);
    const kinds=new Set(entries.map(entry=>entry.kind));
    if(kinds.size>1 || !entries.length) modal.setNavigation({debugMode:this.pluginSettings.debugMode,rawCallouts,onCancel:()=>this.operations.cancel()});
    else if(kinds.has('quran')) this.setSelectedQuranNavigation(modal,editor,entries.map(entry=>entry.reference as QuranReference),collections,opts,id,signal,insertion,rawCallouts);
    else this.setSelectedHadithNavigation(modal,editor,entries.map(entry=>entry.reference as HadithReference),collections,opts,id,signal,insertion,rawCallouts);
    if(!preview) this.openCommandModal('selected-references',modal);
    const offlineError=entries.find(entry=>entry.offlineError)?.offlineError;
    if(offlineError){
      void this.promptForOfflineCollection(offlineError,()=>{
        if(this.operations.isCurrent(id)) void this.renderSelectedPreview(editor,references,collections,opts,id,signal,preview,progress,insertion);
      },id);
    }
  }
  private async previewSelectedReferences(editor:Editor):Promise<void> {
    const operation=this.operations.begin();
    const scanned=await this.scanSelectionEntries(editor,operation.signal);
    if(!scanned || !this.operations.isCurrent(operation.id)) return;
    const opts={quran:{...this.pluginSettings.lastQuranOptions},hadith:{...this.pluginSettings.lastHadithOptions}};
    await this.renderSelectedPreview(editor,scanned.entries.map(entry=>entry.reference),scanned.collections,opts,operation.id,operation.signal,undefined,undefined,
      {lines:scanned.lines,tokensByLine:scanned.tokensByLine,lineCount:scanned.lineCount});
  }
  private async insertSelectedReferences(editor:Editor):Promise<void> {
    const operation=this.operations.begin();
    const scanned=await this.scanSelectionEntries(editor,operation.signal);
    if(!scanned || !this.operations.isCurrent(operation.id)) return;
    const opts={quran:{...this.pluginSettings.lastQuranOptions},hadith:{...this.pluginSettings.lastHadithOptions}};
    this.rememberSelectedFetch(scanned.entries.map(entry=>entry.reference),scanned.collections,opts);
    await this.fetchSelectedEntries(scanned.entries,scanned.collections,opts,operation.id,operation.signal);
    if(!this.operations.isCurrent(operation.id)) return;
    const offlineError=scanned.entries.find(entry=>entry.offlineError)?.offlineError;
    if(offlineError){
      void this.promptForOfflineCollection(offlineError,()=>{
        if(this.operations.isCurrent(operation.id)) void this.insertSelectedReferences(editor);
      },operation.id);
      return;
    }
    const blocks=new Map(scanned.entries.map(entry=>[entry.identity,entry.block ?? '']));
    const edits=planSelectionInsertion(scanned.lines,scanned.tokensByLine,blocks);
    this.applySelectionEdits(editor,scanned.lines,edits,scanned.lineCount);
  }
  private applySelectionEdits(editor:Editor, lines:readonly SelectionLineTarget[], edits:readonly SelectionEdit[], lineCount?:number):void {
    if(!this.verifySnapshot(editor,lines,lineCount)) return;
    for(const edit of [...edits].sort((a,b)=>b.lineIndex-a.lineIndex)){
      const line=lines.find(item=>item.lineIndex===edit.lineIndex);
      if(!line) continue;
      const nextLine=lines.find(item=>item.lineIndex===edit.lineIndex+1);
      const nextLineIsBlank=nextLine ? nextLine.fullLine.trim()===''
        : edit.lineIndex+1<editor.lineCount() && editor.getLine(edit.lineIndex+1).trim()==='';
      const markdown=calloutMarkdownForLineInsertion(edit.markdown,nextLineIsBlank);
      if(edit.action==='replace') editor.replaceRange(markdown,{line:edit.lineIndex,ch:0},{line:edit.lineIndex,ch:line.fullLine.length});
      else editor.replaceRange(`\n${markdown}`,{line:edit.lineIndex,ch:line.fullLine.length});
    }
  }
  isQuickLensToggled():boolean { return this.quickLensToggled; }
  private quickLensAvailable():boolean { return isQuickLensAvailable(this.pluginSettings.quickLensEnabled,this.quickLensToggled); }
  private createQuickLensHost():QuickLensHost {
    return {
      getConfig:()=>({ enabled:this.quickLensAvailable(), hoverPreview:this.pluginSettings.quickLensHoverPreview, matcher:this.pluginSettings.referenceMatcher, modifier:this.pluginSettings.quickLensModifier, action:this.pluginSettings.quickLensAction, style:this.pluginSettings.quickLensStyle, toggled:this.quickLensToggled, collections:this.quickLensCollections }),
      onActiveChange:(source,active)=>this.setQuickLensEditorActive(source,active),
      onLookup:(editor,lineIndex,token,action)=>this.runQuickLensLookup(editor,lineIndex,token,action),
      onReadingLookup:(sourcePath,token,action,location?:ReadingLookupLocation)=>this.runQuickLensReadingLookup(sourcePath,token,action,location),
      onHoverPreview:(anchor,references)=>{ if(this.quickLensAvailable() && this.pluginSettings.quickLensHoverPreview) this.quickLensHover?.schedule(anchor,references); },
      onHoverPreviewEnd:(anchor)=>{ this.quickLensHover?.end(anchor); },
      subscribe:listener=>{ this.quickLensRefreshListeners.add(listener); return ()=>{ this.quickLensRefreshListeners.delete(listener); }; },
    };
  }
  private async refreshQuickLensCollections(force=false):Promise<void> {
    const providerId=this.pluginSettings.hadithProvider;
    if(!force && this.quickLensCollectionsFor===providerId && (this.quickLensCollectionsLoading || this.quickLensCollections.length)) {
      if(this.quickLensCollectionsLoading) await this.quickLensCollectionsLoading;
      return;
    }
    const generation=++this.quickLensCollectionsGeneration; this.quickLensCollectionsFor=providerId;
    let task!:Promise<void>;
    task=(async()=>{
      try {
        const collections=await this.listHadithCollections(this.ambientController.signal);
        if(generation!==this.quickLensCollectionsGeneration || this.pluginSettings.hadithProvider!==providerId) return;
        this.quickLensCollections=collections; this.notifyQuickLensChanged();
      } catch {
        if(generation===this.quickLensCollectionsGeneration){ this.quickLensCollections=[]; this.notifyQuickLensChanged(); }
      } finally {
        if(this.quickLensCollectionsLoading===task) this.quickLensCollectionsLoading=null;
      }
    })();
    this.quickLensCollectionsLoading=task; await task;
  }
  private notifyQuickLensChanged():void {
    this.quickLensHoverCache.clear();
    for(const listener of [...this.quickLensRefreshListeners]){ try{ listener(); }catch{ /* keep other editors refreshed */ } }
  }
  refreshQuickLens():void {
    this.quickLensHover?.dismiss();
    this.notifyQuickLensChanged(); this.updateQuickLensStatus();
  }
  async reloadQuickLensCollections():Promise<void> { await this.refreshQuickLensCollections(true); }
  private setQuickLensEditorActive(source:object, active:boolean):void {
    if(active) this.quickLensActiveEditors.add(source); else this.quickLensActiveEditors.delete(source);
    this.updateQuickLensStatus();
  }
  private updateQuickLensStatus():void {
    const status=this.quickLensStatusEl; if(!status) return;
    const active=this.quickLensToggled;
    status.toggleClass('qhf-hidden',!active);
    status.setAttr('title',active ? 'Quick Lens persistent highlighting is on. Click to turn off.' : '');
    status.setAttr('aria-label',active ? 'Quick Lens persistent highlighting is on. Click to turn off.' : 'Quick Lens persistent highlighting');
  }
  private promptDisableQuickLens():void {
    this.openCommandModal('quick-lens-disable',new ConfirmModal(this.app,'Turn off persistent Quick Lens highlighting?','Persistent highlighting from the Quick Lens: Toggle Quick Lens Lookup command is on. Turn it off? Quick Lens Lookup settings stay unchanged.','Turn off',()=>{ this.disableQuickLens(); }));
  }
  private disableQuickLens():void {
    this.quickLensToggled=false;
    this.refreshQuickLens();
    new Notice('Quick Lens persistent highlighting off.');
  }
  private findReadingEditor(sourcePath:string|undefined):Editor|null {
    if(!sourcePath) return this.getActiveEditor() ?? this.getInsertionEditor();
    let editor:Editor|null=null;
    this.app.workspace.iterateAllLeaves(leaf=>{
      if(editor) return;
      const view=leaf.view;
      if(view instanceof MarkdownView && view.file?.path===sourcePath) editor=view.editor;
    });
    return editor;
  }
  private async runQuickLensReadingLookup(sourcePath:string|undefined, token:ScannedReferenceToken, action:QuickLensAction, location?:ReadingLookupLocation):Promise<void> {
    this.quickLensHover?.dismiss();
    const editor=this.findReadingEditor(sourcePath);
    if(!editor){ new Notice(sourcePath ? 'Open the referenced note in editing view to use Quick Lens.' : 'Open a note to use Quick Lens.'); return; }
    const references=token.references; if(!references.length) return;
    const entries=this.selectedEntries(references); if(!entries.length) return;
    const collections=[...this.quickLensCollections];
    const opts={quran:{...this.pluginSettings.lastQuranOptions},hadith:{...this.pluginSettings.lastHadithOptions}};
    const insertion=this.findReferencePreviewInsertion(editor,token,location) ?? undefined;
    if(sourcePath && !insertion){ new Notice('Could not locate the clicked reference in the note. Nothing was changed; try again.'); return; }
    const operation=this.operations.begin();
    if(action==='preview'){
      await this.renderSelectedPreview(editor,references,collections,opts,operation.id,operation.signal,undefined,undefined,insertion);
      return;
    }
    this.rememberSelectedFetch(references,collections,opts);
    await this.fetchSelectedEntries(entries,collections,opts,operation.id,operation.signal);
    if(!this.operations.isCurrent(operation.id)) return;
    const offlineError=entries.find(entry=>entry.offlineError)?.offlineError;
    if(offlineError){
      void this.promptForOfflineCollection(offlineError,()=>{
        if(this.operations.isCurrent(operation.id)) void this.runQuickLensReadingLookup(sourcePath,token,action,location);
      },operation.id);
      return;
    }
    const markdown=entries.map(entry=>entry.block ?? '').filter(Boolean).join('\n\n');
    if(markdown) this.insertReferencePreviewMarkdown(editor,markdown,insertion);
  }
  private async fetchQuickLensHoverMarkdown(references:readonly SelectedReference[], externalSignal:AbortSignal):Promise<readonly string[]> {
    if(externalSignal.aborted) return [];
    const cacheKey=references.map(selectedReferenceIdentity).join('\u0000');
    const cached=this.quickLensHoverCache.get(cacheKey);
    if(cached!==undefined) return cached;
    const entries=this.selectedEntries(references);
    if(!entries.length) return [];
    let collections=[...this.quickLensCollections];
    if(!collections.length && entries.some(entry=>entry.kind==='hadith')){
      try { collections=await this.registry.getHadith(this.pluginSettings.hadithProvider).listCollections({signal:externalSignal}); }
      catch { /* validation turns this into a callout inside the hover popover */ }
    }
    if(externalSignal.aborted) return [];
    const operations=new OperationManager(), abort=()=>operations.cancel();
    externalSignal.addEventListener('abort',abort,{once:true});
    const operation=operations.begin();
    const opts={quran:{...this.pluginSettings.lastQuranOptions},hadith:{...this.pluginSettings.lastHadithOptions}};
    try {
      await this.fetchSelectedEntries(entries,collections,opts,operation.id,operation.signal,undefined,operations,true);
      if(externalSignal.aborted) return [];
      const blocks=entries.flatMap(entry=>entry.blocks?.length ? entry.blocks : entry.block ? [entry.block] : []).filter(block=>block.trim().length>0);
      const cacheable=blocks.length>0 && entries.every(entry=>!entry.error && entry.block && !entry.block.includes('[!Error]'));
      if(cacheable){
        if(this.quickLensHoverCache.size>=64){
          const oldest=this.quickLensHoverCache.keys().next().value;
          if(oldest!==undefined) this.quickLensHoverCache.delete(oldest);
        }
        this.quickLensHoverCache.set(cacheKey,blocks);
      }
      return blocks;
    } finally {
      externalSignal.removeEventListener('abort',abort);
    }
  }
  private async runQuickLensLookup(editor:Editor, lineIndex:number, token:ScannedReferenceToken, action:QuickLensAction):Promise<void> {
    this.quickLensHover?.dismiss();
    const fullLine=editor.getLine(lineIndex); if(fullLine===undefined) return;
    const references=token.references; if(!references.length) return;
    const entries=this.selectedEntries(references); if(!entries.length) return;
    const collections=[...this.quickLensCollections];
    const opts={quran:{...this.pluginSettings.lastQuranOptions},hadith:{...this.pluginSettings.lastHadithOptions}};
    const operation=this.operations.begin();
    const lineCount=editor.lineCount();
    const lines:SelectionLineTarget[]=[{lineIndex,fullLine,selectedText:fullLine,selectionStartCh:0}];
    const insertion:ReferencePreviewInsertion={lines,tokensByLine:[[token]],lineCount};
    if(action==='preview'){
      editor.setCursor({line:lineIndex,ch:Math.min(fullLine.length,token.end)});
      await this.renderSelectedPreview(editor,references,collections,opts,operation.id,operation.signal,undefined,undefined,insertion);
      return;
    }
    this.rememberSelectedFetch(references,collections,opts);
    await this.fetchSelectedEntries(entries,collections,opts,operation.id,operation.signal);
    if(!this.operations.isCurrent(operation.id)) return;
    const offlineError=entries.find(entry=>entry.offlineError)?.offlineError;
    if(offlineError){
      void this.promptForOfflineCollection(offlineError,()=>{
        if(this.operations.isCurrent(operation.id)) void this.runQuickLensLookup(editor,lineIndex,token,action);
      },operation.id);
      return;
    }
    const blocks=new Map(entries.map(entry=>[entry.identity,entry.block ?? '']));
    const edits=planSelectionInsertion(lines,[[token]],blocks);
    this.applySelectionEdits(editor,lines,edits,lineCount);
  }
  private async insertHadith(editor:Editor):Promise<void> {
    const operation=this.operations.begin(), selectedRefs=parseHadithReferences(editor.getSelection()), provider=this.registry.getHadith(this.pluginSettings.hadithProvider);
    if(selectedRefs){
      try {
        const collections=await provider.listCollections({signal:operation.signal});
        if(!this.operations.isCurrent(operation.id)) return;
        const error=this.hadithValidationError(selectedRefs,collections);
        if(error){ new Notice(`ERROR: ${error}`); return; }
      } catch(error) { if(this.operations.isCurrent(operation.id)) new Notice(errorToNotice(error)); return; }
      if(!this.operations.isCurrent(operation.id)) return;
      await this.chooseHadithOptions(editor,selectedRefs,operation.id,operation.signal); return;
    }
    let collections;
    try { collections=await provider.listCollections({signal:operation.signal}); }
    catch(error) { if(this.operations.isCurrent(operation.id)) new Notice(errorToNotice(error)); return; }
    if(!this.operations.isCurrent(operation.id)) return;
    const cachedInstalled=this.offlineStore.cachedInstalled(), initialOfflineIds=cachedInstalled ? this.getOfflineHadithCollectionIds(provider.metadata.id,cachedInstalled) : new Set<string>();
    const modal=new CollectionModal(this.app,collections,collection=>{ void this.chooseHadithReference(editor,collection,collections,operation.id,operation.signal); },initialOfflineIds);
    this.openCommandModal('hadith-flow',modal);
    void this.offlineStore.listInstalled().then(installed=>{ if(this.operations.isCurrent(operation.id)) modal.updateOfflineCollectionIds(this.getOfflineHadithCollectionIds(provider.metadata.id,installed)); })
      .catch(()=>{ /* keep the picker usable without installed badges */ });
  }
  private chooseHadithReference(editor:Editor, collection:CollectionDefinition, collections:CollectionDefinition[], id:number, signal:AbortSignal, initialValue='', initialProviderReference=false):void {
    if(!this.operations.isCurrent(id)) return;
    const provider=this.registry.getHadith(this.pluginSettings.hadithProvider), providerId=provider.metadata.id, isMuslim=collection.id.toLowerCase()==='muslim';
    const providerReference=this.hadithProviderReferenceInfo(providerId);
    const supportsProviderReferences=providerReference.supported && (providerReference.allCollections || isMuslim);
    const parseRefs=(value:string,useProviderReference?:boolean)=>{
      const normalized=value.replace(/\s*[-–—]\s*/u,'-').trim().toLowerCase();
      return parseHadithReferences(`${collection.id}:${normalized}`)?.map(ref=>useProviderReference ? {...ref,referenceSystem:'provider' as const} : ref);
    };
    this.openCommandModal('hadith-flow',new InputModal(this.app,`${collection.name} — Hadith`,isMuslim ? 'e.g. 202, 204a or 202-205,204' : 'e.g. 1, 5, 10-15',initialValue,
      async(value,useProviderReference)=>{ const refs=parseRefs(value,useProviderReference); if(refs) await this.chooseHadithOptions(editor,refs,id,signal,collections); },
      ()=>this.operations.cancel(),
      (value,useProviderReference)=>{ const refs=parseRefs(value,useProviderReference); return refs ? this.hadithValidationError(refs,collections) : 'Enter numbers, ranges, or comma-separated references (e.g. 1-5,10).'; },
      'text','text',{
        allowProviderReference:supportsProviderReferences, providerReferenceDefault:initialProviderReference,
        ...(providerReference.label?{providerReferenceLabel:providerReference.label}:{}),
        ...(providerReference.description?{providerReferenceDescription:providerReference.description}:{}),
        onBack:()=>{ void this.insertHadith(editor); },
      }));
  }
  private async cachedProbe(probe:()=>Promise<boolean>|undefined):Promise<boolean> { try { return Boolean(await probe()); } catch { return false; } }
  private async selectedHadithTranslationId(provider:import('./domain/provider').HadithProvider,signal:AbortSignal):Promise<string> {
    try { return this.selectHadithTranslation(await provider.listTranslations({signal}))?.id ?? this.pluginSettings.hadithTranslation; }
    catch { return this.pluginSettings.hadithTranslation; }
  }
  private async hadithRequestIsLocal(provider:import('./domain/provider').HadithProvider,references:readonly HadithReference[],translationId:string):Promise<boolean> {
    if(provider.metadata.id==='sunnahcom' || await this.cachedProbe(()=>provider.isRangeCached?.(references,translationId))) return true;
    const collectionIds=new Set(references.map(reference=>reference.collectionId));
    if(!collectionIds.size) return false;
    const installed=await this.installedOfflineIds();
    for(const collectionId of collectionIds){
      const candidates=this.hadithOfflineCandidates(provider.metadata.id,collectionId,translationId);
      if(!candidates.length || !candidates.some(id=>installed.has(id))) return false;
    }
    return true;
  }
  private async hadithEffectiveFetchLimit(provider:import('./domain/provider').HadithProvider,references:readonly HadithReference[],translationId=this.pluginSettings.hadithTranslation):Promise<number> {
    const configured=Math.min(this.pluginSettings.hadithFetchLimit,MAX_FETCH_LIMIT), count=countHadithReferences(references);
    const onlineLimit=Math.min(configured,ONLINE_HADITH_REQUEST_LIMIT);
    if(count<=onlineLimit) return configured;
    if(count>MAX_FETCH_LIMIT) return MAX_FETCH_LIMIT;
    const local=await this.hadithRequestIsLocal(provider,references,translationId).catch(()=>false);
    return local ? MAX_FETCH_LIMIT : onlineLimit;
  }
  private async quranRequestIsLocal(provider:import('./domain/provider').QuranProvider,reference:QuranReference,translationId:string):Promise<boolean> {
    if(await this.cachedProbe(()=>provider.isRangeCached?.(reference,translationId))) return true;
    return this.quranRequestUsesOffline(provider.metadata.id,translationId);
  }
  private async quranRequestUsesOffline(providerId:string,translationId:string):Promise<boolean> {
    const installed=await this.installedOfflineIds();
    switch(providerId){
      case 'quran-project': return installed.has('quran-project:complete');
      case 'quran-api': return installed.has('quran-api:arabic') && installed.has(`quran-api:${translationId}`);
      case 'quranenc': return installed.has(`quranenc:${translationId}`);
      case 'quranpedia': return installed.has(`quranpedia:translation-${translationId}`);
      case 'tanzil': return installed.has(`tanzil:${this.pluginSettings.tanzilQuranText}`) && installed.has(`tanzil:${translationId}`);
      default: return false;
    }
  }
  private async offlineLimitMessage(kind:'Quran'|'Tafsir',limit:number,providerName:string,requirements:ReturnType<typeof quranOfflineRequirements>):Promise<string> {
    return offlineFetchLimitMessage({ kind, limit, providerName, requirements, installed:await this.installedOfflineIds(), catalogLabels:await this.offlineCatalogLabels() });
  }
  private quranFetchLimitMessage(provider:import('./domain/provider').QuranProvider,translation:TranslationDefinition):Promise<string> {
    return this.offlineLimitMessage('Quran',this.pluginSettings.quranFetchLimit,provider.metadata.name,quranOfflineRequirements(provider.metadata.id,translation,this.pluginSettings.tanzilQuranText));
  }
  private tafsirFetchLimitMessage(provider:import('./domain/provider').TafsirProvider,tafsir:TafsirDefinition):Promise<string> {
    const requirement=tafsirOfflineRequirement(provider.metadata.id,tafsir);
    return this.offlineLimitMessage('Tafsir',this.pluginSettings.tafsirFetchLimit,provider.metadata.name,requirement ? [requirement] : undefined);
  }
  private async offlineCatalogLabels():Promise<ReadonlyMap<string,string>> {
    try { const {catalog}=await this.loadOfflineCatalog(); return new Map(catalog.map(definition=>[definition.id,definition.label])); }
    catch { return new Map(); }
  }
  private async tafsirRequestIsLocal(provider:import('./domain/provider').TafsirProvider,tafsir:TafsirDefinition,reference:QuranReference):Promise<boolean> {
    if(await this.cachedProbe(()=>provider.isRangeCached?.(reference,tafsir.id))) return true;
    return (await this.installedOfflineIds()).has(`${provider.metadata.id}:${tafsir.id}`);
  }
  private async installedOfflineIds():Promise<ReadonlySet<string>> {
    try {
      if(this.offlineStore.installedIds) return await this.offlineStore.installedIds();
      return new Set((await this.offlineStore.listInstalled()).map(database=>database.id));
    } catch { return new Set(); }
  }
  private debugRequestStart():number { return this.http.getDebugRequestCount(); }
  private debugRequestLines(start:number):string[] {
    const seen=new Set<string>(), lines:string[]=[];
    for(const request of this.http.getDebugRequestsSince(start)){ const line=`Fetched: ${request.method} ${request.url}`; if(!seen.has(line)){ seen.add(line); lines.push(line); } }
    return lines;
  }
  private ayahDebugSourceLines(kind:'quran'|'tafsir',reference:QuranReference,ayahs:readonly {reference:{startAyah:number}}[],sources:ReadonlyMap<number,string>):string[] {
    const present=new Set(ayahs.map(ayah=>ayah.reference.startAyah)), noun=kind==='quran'?'Quran text':'Tafsir text', items:DebugSourceStatus[]=[];
    for(let number=reference.startAyah;number<=reference.endAyah;number++){
      const label=`${reference.surah}:${number}`, source=sources.get(number)??'online';
      items.push(present.has(number) ? {order:number,label,source} : {order:number,label,source,error:`ERROR: No ${noun} was returned for ${label}.`});
    }
    return debugSourceLines(items);
  }
  private hadithDebugLines(providerName:string,providerId:string,items:ReadonlyMap<number,HadithDebugItem>,resourceUrls:ReadonlySet<string>,requestStart:number):string[] {
    const lines=[`🧩 Provider: ${providerName} (${providerId})`];
    if(items.size) lines.push('📚 Sources:',...debugSourceLines([...items.values()].map(item=>({ order:item.index+1, label:item.label, source:item.source, ...(item.error!==undefined ? {error:errorToNotice(item.error)} : {}) }))));
    for(const url of resourceUrls) lines.push(`🔗 Resource: ${url}`);
    for(const line of this.debugRequestLines(requestStart)) lines.push(`📡 ${line}`);
    return lines;
  }
  private hadithItemIsCached(provider:import('./domain/provider').HadithProvider,reference:HadithReference,translationId:string):Promise<boolean> { return this.cachedProbe(()=>provider.isRangeCached?.([reference],translationId)); }
  private async hadithItemSource(provider:import('./domain/provider').HadithProvider,reference:HadithReference,translationId:string,cachedBefore:boolean):Promise<string> {
    const installed=await this.installedOfflineIds(), offlineId=this.hadithOfflineCandidates(provider.metadata.id,reference.collectionId,translationId).find(id=>installed.has(id));
    return offlineId ? `offline (${offlineId})` : cachedBefore ? 'cache' : 'online';
  }
  private async debugOfflineLine(candidateIds:readonly string[]):Promise<string|undefined> {
    const installed=await this.installedOfflineIds(), ids=candidateIds.filter(id=>installed.has(id));
    return ids.length ? `Offline database${ids.length>1?'s':''}: ${ids.map(id=>`${id} (${this.offlineStore.databasePath(id)})`).join('; ')}` : undefined;
  }
  private quranOfflineCandidates(providerId:string,translationId:string):string[] {
    if(providerId==='quran-project') return ['quran-project:complete'];
    if(providerId==='quran-api') return ['quran-api:arabic',`quran-api:${translationId}`];
    if(providerId==='quranenc') return [`quranenc:${translationId}`,'quranenc:arabic'];
    if(providerId==='quranpedia') return [`quranpedia:translation-${translationId}`,'quranpedia:core','quranpedia:complete'];
    if(providerId==='tanzil') return [
      `tanzil:${this.pluginSettings.tanzilQuranText}`,
      `tanzil:${translationId}`,
    ];
    return [];
  }
  private hadithOfflineCandidates(providerId:string,collectionId:string|undefined,translationId:string):string[] {
    if(!collectionId) return [];
    return providerId==='hadith-api' ? [`${providerId}:${collectionId}:${translationId}`] : [`${providerId}:${collectionId}`];
  }
  private prependDebugCallout(markdown:string,lines:readonly string[]):string { return !this.pluginSettings.debugMode || !lines.length ? markdown : formatDebugCallout(markdown,lines); }
  private getOfflineHadithCollectionIds(providerId:string, installed:InstalledOfflineDatabase[]):Set<string> {
    const ids=new Set<string>(), prefix=`${providerId}:`;
    for(const database of installed){
      if(database.providerId!==providerId || database.kind!=='hadith' || !database.id.startsWith(prefix)) continue;
      const remainder=database.id.slice(prefix.length), separator=providerId==='hadith-api' ? remainder.lastIndexOf(':') : -1;
      const collectionId=separator>0 ? remainder.slice(0,separator) : remainder;
      if(collectionId) ids.add(collectionId);
    }
    return ids;
  }
  private async chooseHadithOptions(editor:Editor, refs:readonly HadithReference[], id:number, signal:AbortSignal, knownCollections?:CollectionDefinition[], initialOptions:OutputOptions=this.pluginSettings.lastHadithOptions) {
    if(!this.operations.isCurrent(id)) return;
    const provider=this.registry.getHadith(this.pluginSettings.hadithProvider);
    let collections=knownCollections;
    if(!collections){
      try { collections=await provider.listCollections({signal}); } catch(error) { if(this.operations.isCurrent(id)) new Notice(errorToNotice(error)); return; }
      if(!this.operations.isCurrent(id)) return;
    }
    const translationId=await this.selectedHadithTranslationId(provider,signal);
    if(!this.operations.isCurrent(id)) return;
    const limit=await this.hadithEffectiveFetchLimit(provider,refs,translationId);
    if(!this.operations.isCurrent(id)) return;
    const error=this.hadithValidationError(refs,collections,limit);
    if(error){ new Notice(`ERROR: ${error}`); return; }
    const firstRef=refs[0], collection=firstRef ? collections.find(item=>item.id===firstRef.collectionId) : undefined;
    const initialValue=formatHadithReferences(refs), initialProviderReference=refs.some(ref=>ref.referenceSystem==='provider'), s=this.pluginSettings;
    this.openCommandModal('hadith-flow',new OptionsModal(this.app,initialOptions,{
        arabic:provider.capabilities.arabicText, english:provider.capabilities.englishTranslation,
        grading:provider.capabilities.grading || refs.some(ref=>['bukhari','muslim'].includes(ref.collectionId.toLowerCase())),
        traditionalHadithTerms:s.formatting.traditionalHadithTerms, translationLanguage:s.hadithLanguage, debugMode:s.debugMode, selectedTranslation:()=>this.selectedLabel('hadith'),
      },async(options,progress)=>{
        await this.saveLastOptions('hadith',options);
        if(!this.operations.isCurrent(id)) return;
        await this.fetchAndInsertHadith(editor,refs,id,signal,options,collections,undefined,undefined,progress);
      },
      collection ? ()=>{ const operation=this.operations.begin(); this.chooseHadithReference(editor,collection,collections,operation.id,operation.signal,initialValue,initialProviderReference); } : undefined,
      ()=>{ if(this.operations.isCurrent(id)) this.operations.cancel(); }));
  }
  private async hadithResourceUrlResolver(provider:import('./domain/provider').HadithProvider,refs:readonly HadithReference[],translationId:string):Promise<(reference:HadithReference)=>string> {
    let datasetUrl:string|undefined;
    if(provider.capabilities.wholeBookDownload && this.pluginSettings.smartDownloadDatabases!==false){
      const collectionId=refs[0]?.collectionId;
      if(collectionId){
        try { const {definitions}=await this.readOfflineCatalogDefinitions(); datasetUrl=findSmartDownloadDefinition(definitions,`${provider.metadata.id}:${collectionId}`)?.parts[0]?.url; }
        catch { /* fall back to the provider URL */ }
      }
    }
    return reference=>{
      if(datasetUrl) return datasetUrl;
      try { return provider.hadithResourceUrl?.(reference,translationId) ?? provider.metadata.baseUrl; } catch { return provider.metadata.baseUrl; }
    };
  }
  private hadithCollectionName(collections:CollectionDefinition[]|undefined,collectionId:string):string { return collections?.find(collection=>collection.id===collectionId)?.name ?? collectionId; }
  private hadithFailureCallout(collections:CollectionDefinition[]|undefined,refs:readonly HadithReference[],details:string,resourceUrl?:string):string {
    return formatHadithFailureCallout({ collectionName:this.hadithCollectionName(collections,refs[0]?.collectionId ?? ''), referenceLabel:hadithReferenceLabel(refs), details, ...(resourceUrl ? {resourceUrl} : {}) });
  }
  private hadithPreviewNavigation(options:{editor:Editor|null; refs:readonly HadithReference[]; id?:number; signal?:AbortSignal; opts:OutputOptions; collections?:CollectionDefinition[]; modal:PreviewTarget; back?:()=>void; rawCallouts?:ReadonlyMap<string,string>;}):PreviewNavigation {
    const {editor,refs,opts,collections,modal,back,rawCallouts}=options, navigationStep=hadithNavigationStep(refs);
    const navigate=(next:readonly HadithReference[])=>{ const operation=this.operations.begin(); void this.fetchAndInsertHadith(editor,next,operation.id,operation.signal,opts,collections,modal,back); };
    const first=refs[0], rangeMode=refs.length===1 && Boolean(first && isHadithRangeReference(first));
    const decrementStart=rangeMode && first ? decrementHadithStartReference(first) : first, incrementStart=rangeMode && first ? incrementHadithStartReference(first) : first;
    const decrementEnd=rangeMode && first ? decrementHadithEndReference(first) : first, incrementEnd=rangeMode && first ? incrementHadithEndReference(first) : first;
    const toggleOption=(key:PreviewBooleanOptionKey,value:boolean)=>{
      const nextOpts=withPreviewOption(opts,key,value), operation=this.operations.begin();
      void (async()=>{ await this.saveLastOptions('hadith',nextOpts); if(!this.operations.isCurrent(operation.id)) return; await this.fetchAndInsertHadith(editor,refs,operation.id,operation.signal,nextOpts,collections,modal,back); })();
    };
    return {
      currentReference:hadithReferenceLabel(refs),
      onBack:back ? ()=>{ this.operations.begin(); back(); } : editor ? ()=>{ const operation=this.operations.begin(); void this.chooseHadithOptions(editor,refs,operation.id,operation.signal,collections,opts); } : undefined,
      onPrevious:()=>navigate(shiftHadithReferences(refs,-1,navigationStep)), onNext:()=>navigate(shiftHadithReferences(refs,1,navigationStep)),
      onShiftPrevious:()=>navigate(shiftHadithSelection(refs,-1)), onShiftNext:()=>navigate(shiftHadithSelection(refs,1)),
      onDecreaseRange:()=>navigate(resizeHadithReferences(refs,-1)), onIncreaseRange:()=>navigate(resizeHadithReferences(refs,1)),
      onDecreaseRangeBy5:()=>navigate(resizeHadithReferences(refs,-1,5)), onIncreaseRangeBy5:()=>navigate(resizeHadithReferences(refs,1,5)),
      onGoTo:value=>{
        const collectionId=refs[0]?.collectionId;
        if(!collectionId) return;
        const parsed=parseHadithReferences(value.includes(':')?value:`${collectionId}:${value}`);
        if(!parsed){ new Notice('Invalid Hadith reference.'); return; }
        navigate(clampHadithReferences(parsed));
      },
      rangeMode,
      onDecrementStart:rangeMode && first && decrementStart!==first ? ()=>navigate([decrementStart!]) : undefined,
      onIncrementStart:rangeMode && first && incrementStart!==first ? ()=>navigate([incrementStart!]) : undefined,
      onDecrementEnd:rangeMode && first && decrementEnd!==first ? ()=>navigate([decrementEnd!]) : undefined,
      onIncrementEnd:rangeMode && first && incrementEnd!==first ? ()=>navigate([incrementEnd!]) : undefined,
      optionToggles:this.hadithPreviewOptionToggles(opts,refs),
      onToggleOption:toggleOption,
      scrollGestures:()=>this.previewScrollDirections(), rawCallouts, debugMode:this.pluginSettings.debugMode,
      onCancel:()=>this.operations.cancel(),
    };
  }
  private formatHadithOutcome(outcome:HadithFetchOutcome,collections:CollectionDefinition[]|undefined,opts:OutputOptions,provider:import('./domain/provider').HadithProvider,resourceUrl:string|undefined,normalizers:Normalizers):{markdown:string;rawCallouts:Map<string,string>;blocks:string[]} {
    const {normalizeArabic,normalizeEnglish,normalizeGrades}=normalizers;
    const transformed:HadithResult[]=outcome.results.map(raw=>{
      const graded=applyDefaultHadithGrading(raw), item:HadithResult={...graded,source:{...graded.source}};
      if(item.arabicIsnad) item.arabicIsnad=normalizeArabic(item.arabicIsnad);
      if(item.arabic) item.arabic=normalizeArabic(item.arabic);
      if(item.englishIsnad) item.englishIsnad=normalizeEnglish(item.englishIsnad);
      if(item.english) item.english=normalizeEnglish(item.english);
      item.grades=normalizeGrades(item.grades);
      const destination=hadithLinkDestinationForReference(this.pluginSettings.hadithLinkDestination,provider.metadata.id,item.reference.collectionId,item.reference.referenceSystem==='provider');
      if(destination){ const link=buildHadithSourceUrl(destination,item.reference.collectionId,item.reference.hadithNumber); if(link) item.source.sourceUrl=link; }
      return item;
    });
    const cfg={...this.pluginSettings.formatting,showLink:opts.link}, rawCallouts=new Map<string,string>();
    const formattedParts=transformed.map((item,index)=>{
      const part=formatHadith(item,cfg,opts);
      if(this.pluginSettings.debugMode){
        const raw=outcome.results[index];
        const block=collectTopLevelCalloutBlocks(part)[0]?.markdown;
        if(raw && block) rawCallouts.set(block,rawHadithCallout(raw,opts));
      }
      return part;
    });
    const hadithMarkdown=formattedParts.join('\n\n');
    const missingMarkdown=formatMissingHadithCallouts(outcome.missing.map(miss=>({ collectionName:this.hadithCollectionName(collections,miss.reference.collectionId), reference:miss.reference, details:errorToNotice(miss.error), ...(resourceUrl ? {resourceUrl} : {}) })));
    const blocks=[...formattedParts,...(missingMarkdown?[missingMarkdown]:[])].filter(Boolean);
    return {markdown:[hadithMarkdown,missingMarkdown].filter(Boolean).join('\n\n'),rawCallouts,blocks};
  }
  private handleHadithFailure(error:unknown,collectionId:string|undefined,retry:()=>void,id:number,alwaysNotice:boolean):void {
    const detail=errorToNotice(error);
    if(collectionId && isInternetUnavailable(error)){ new Notice(`Internet is not reachable. Check your connection.\n${detail}`,12000); return; }
    if(collectionId && this.shouldOfferHadithDownload(error)){ new Notice(detail,8000); void this.promptForMissingHadithBook(this.pluginSettings.hadithProvider,collectionId,error,retry,id); return; }
    if(alwaysNotice) new Notice(detail);
  }
  private async fetchAndInsertHadith(editor:Editor|null, refs:readonly HadithReference[], id:number, signal:AbortSignal, opts:OutputOptions=this.pluginSettings.lastHadithOptions, collections?:CollectionDefinition[], preview?:PreviewTarget, back?:()=>void, progress?:FetchProgressReporter) {
    opts={...opts};
    this.activeFetchProgress=progress;
    const generation=++this.hadithFetchGeneration, isCurrent=()=>generation===this.hadithFetchGeneration && this.operations.isCurrent(id);
    let modal:PreviewTarget|undefined=preview, resourceUrlFor:((reference:HadithReference)=>string)|undefined, cancelPreviewTimer=()=>{};
    const retry=(nextRefs:readonly HadithReference[])=>{ if(this.operations.isCurrent(id)) void this.fetchAndInsertHadith(editor,nextRefs,id,signal,opts,collections,modal,back); };
    try {
      progress?.('fetching');
      preview?.setBusy?.(true);
      const clamped=clampHadithReferences(refs), provider=this.registry.getHadith(this.pluginSettings.hadithProvider);
      this.rememberHadithFetch(clamped,opts,collections);
      const translations=await provider.listTranslations({signal});
      if(!isCurrent()) return;
      const translation=this.selectHadithTranslation(translations);
      if(!translation) throw new AppError('No Hadith translation is configured for this provider.','validation');
      const limit=await this.hadithEffectiveFetchLimit(provider,clamped,translation.id);
      if(!isCurrent()) return;
      assertHadithFetchLimit(clamped,limit);
      const items=expandHadithReferences(clamped);
      if(provider.capabilities.arabicText!==true) opts={...opts,arabic:false};
      const resolveResourceUrl=await this.hadithResourceUrlResolver(provider,clamped,translation.id);
      if(!isCurrent()) return;
      resourceUrlFor=resolveResourceUrl;
      const sections=new Map<number,string>();
      items.forEach((reference,index)=>sections.set(index,formatHadithFetchPlaceholder({ collectionName:this.hadithCollectionName(collections,reference.collectionId), referenceLabel:hadithReferenceLabel([reference]), url:resolveResourceUrl(reference) })));
      const compose=()=>items.map((_,index)=>sections.get(index)).filter((value):value is string=>Boolean(value)).join('\n\n');
      const target=preview ?? new PreviewModal(this.app,compose(),edited=>{ if(editor) this.insertMarkdownBelowCursor(editor,edited); },this.pluginSettings.copyBehavior);
      const rawCallouts=new Map<string,string>();
      modal=target; if(!preview) target.setBusy?.(true); target.setNavigation(this.hadithPreviewNavigation({editor,refs:clamped,id,signal,opts,collections,modal:target,back,rawCallouts}));
      if(preview) target.setMarkdown(compose()); else this.openCommandModal('hadith-flow',target as PreviewModal);
      if(!isCurrent()) return;
      const local=await this.hadithRequestIsLocal(provider,clamped,translation.id);
      if(!isCurrent()) return;
      if(!local && provider.capabilities.wholeBookDownload) progress?.('downloading',`Downloading ${this.hadithCollectionName(collections,clamped[0]?.collectionId ?? '')} — this provider downloads the whole book the first time.`);
      const debugEnabled=this.pluginSettings.debugMode && opts.debugText!==false, debugStart=this.debugRequestStart();
      const debugResourceUrls=new Set<string>(), debugItems=new Map<number,HadithDebugItem>(), normalizers=createNormalizers(this.pluginSettings);
      const noteResource=(reference:HadithReference):string|undefined=>{ const url=resourceUrlFor?.(reference); if(url) debugResourceUrls.add(url); return url; };
      const buildPreviewMarkdown=()=>{
        const markdown=compose();
        return debugEnabled && debugItems.size ? this.prependDebugCallout(markdown,this.hadithDebugLines(provider.metadata.name,provider.metadata.id,debugItems,debugResourceUrls,debugStart)) : markdown;
      };
      let previewTimer:number|null=null, previewLastAt=0;
      const cancelTimer=()=>{ if(previewTimer!==null){ window.clearTimeout(previewTimer); previewTimer=null; } };
      cancelPreviewTimer=cancelTimer;
      const applyPreviewNow=()=>{
        cancelTimer();
        if(!isCurrent()) return;
        previewLastAt=Date.now();
        if(!debugEnabled && target.setSections){ target.setSections(items.map((_,index)=>sections.get(index) ?? '')); return; }
        target.setMarkdown(buildPreviewMarkdown());
      };
      const applyPreview=(immediate=false)=>{
        if(!immediate && !debugEnabled && target.setSections){ applyPreviewNow(); return; }
        const elapsed=Date.now()-previewLastAt;
        if(immediate || elapsed>=150){ applyPreviewNow(); return; }
        if(previewTimer!==null) return;
        previewTimer=window.setTimeout(()=>{ previewTimer=null; applyPreviewNow(); },150-elapsed);
      };
      const settled=new Set<number>();
      const failUnsettledSections=(details:string)=>{ items.forEach((reference,index)=>{ if(settled.has(index)) return; sections.set(index,this.hadithFailureCallout(collections,[reference],details,noteResource(reference))); settled.add(index); }); };
      let firstError:unknown=undefined, offlineError:OfflineDatabaseRequiredError|undefined=undefined;
      await mapWithConcurrency(items.map((reference,index)=>({reference,index})),4,async item=>{
        if(!isCurrent() || offlineError) return;
        const cachedBefore=debugEnabled ? await this.hadithItemIsCached(provider,item.reference,translation.id) : false;
        if(!isCurrent()) return;
        let itemError:unknown=undefined;
        try {
          const outcome=await fetchHadithReferencesWithMisses(provider,[item.reference],translation,{signal},Number.POSITIVE_INFINITY);
          if(!isCurrent()) return;
          const resourceUrl=noteResource(item.reference);
          if(!outcome.results.length) itemError=outcome.missing[0]?.error ?? new AppError('The selected provider returned no Hadith for this reference.','parse');
          const formatted=this.formatHadithOutcome(outcome,collections,opts,provider,resourceUrl,normalizers);
          for(const [block,raw] of formatted.rawCallouts) rawCallouts.set(block,raw);
          sections.set(item.index,formatted.markdown || this.hadithFailureCallout(collections,[item.reference],'The selected provider returned no Hadith for this reference.',resourceUrl));
          settled.add(item.index);
        } catch(error) {
          if(!isCurrent()) return;
          itemError=error; if(error instanceof OfflineDatabaseRequiredError) offlineError ??= error; else firstError ??= error;
          sections.set(item.index,this.hadithFailureCallout(collections,[item.reference],errorToNotice(error),noteResource(item.reference)));
          settled.add(item.index);
        } finally {
          if(isCurrent()){
            if(debugEnabled){
              const source=await this.hadithItemSource(provider,item.reference,translation.id,cachedBefore);
              if(isCurrent()) debugItems.set(item.index,{ index:item.index, label:`${this.hadithCollectionName(collections,item.reference.collectionId)} ${hadithReferenceLabel([item.reference])}`, source, ...(itemError!==undefined ? {error:itemError} : {}) });
            }
            if(isCurrent()) applyPreview();
          }
        }
      });
      if(!isCurrent()){ cancelTimer(); return; }
      if(offlineError) failUnsettledSections(errorToNotice(offlineError));
      progress?.('formatting'); applyPreview(true);
      if(offlineError){ void this.promptForOfflineCollection(offlineError,()=>retry(clamped),id); return; }
      if(firstError) this.handleHadithFailure(firstError,clamped[0]?.collectionId,()=>retry(clamped),id,true);
    } catch(error) {
      cancelPreviewTimer();
      if(!isCurrent()) return;
      const fallbackRefs=clampHadithReferences(refs), resourceUrl=fallbackRefs[0] ? resourceUrlFor?.(fallbackRefs[0]) : undefined;
      if(error instanceof OfflineDatabaseRequiredError){
        modal?.setMarkdown(this.hadithFailureCallout(collections,fallbackRefs,errorToNotice(error),resourceUrl));
        void this.promptForOfflineCollection(error,()=>retry(fallbackRefs),id); return;
      }
      modal?.setMarkdown(this.hadithFailureCallout(collections,fallbackRefs,errorToNotice(error),resourceUrl));
      this.handleHadithFailure(error,fallbackRefs[0]?.collectionId,()=>retry(fallbackRefs),id,!modal);
    } finally {
      cancelPreviewTimer();
      modal?.setBusy?.(false);
      if(this.activeFetchProgress===progress) this.activeFetchProgress=undefined;
    }
  }
  private async offlinePromptDefinitions(operationId:number):Promise<OfflineDatabaseDefinition[]|null> {
    try { const definitions=await this.offlineCatalogForPrompt(); return this.operations.isCurrent(operationId) ? definitions : null; }
    catch(manifestError) {
      if(!this.operations.isCurrent(operationId)) return null;
      new Notice(manifestError instanceof DataManifestError ? manifestError.message : 'The offline library is unavailable. No download was offered.'); return null;
    }
  }
  private async promptForOfflineCollection(error:OfflineDatabaseRequiredError,retry:()=>void,operationId:number):Promise<void>{
    const definitions=await this.offlinePromptDefinitions(operationId);
    if(!definitions) return;
    const available=definitions.filter(definition=>definition.providerId===error.providerId && isPublishedOfflineDataset(definition));
    const requested=available.find(definition=>definition.id===error.databaseId);
    if(!requested){ new Notice(`${error.label} is not available in the published offline library.`); return; }
    const install=async(items:readonly OfflineDatabaseDefinition[],signal:AbortSignal,progress:(message:string)=>void):Promise<void>=>{
      for(let index=0;index<items.length;index++){
        const definition=items[index]!, prefix=items.length>1 ? `${index+1}/${items.length}: ${definition.label}` : definition.label;
        progress(`Downloading ${prefix}…`);
        await this.installOfflineDatabase(definition,signal,update=>{ const percent=update.total>0?Math.round((update.completed/update.total)*100):0; progress(`Downloading ${prefix}… ${percent}%`); });
      }
    };
    this.openCommandModal('offline-collection-prompt',new OfflineCollectionPromptModal(this.app,{
      providerName:'Sunnah.com', date:error.snapshotDate ?? SUNNAHCOM_DATASET_DATE, collectionLabel:requested.label, allCount:available.length,
      onDownloadRequested:(signal,progress)=>install([requested],signal,progress), onDownloadAll:(signal,progress)=>install(available,signal,progress), onComplete:retry,
      onCancel:()=>{ if(this.operations.isCurrent(operationId)) this.operations.cancel(); },
    }));
  }
  private shouldOfferHadithDownload(error:unknown):boolean {
    return error instanceof AppError && shouldOfferOfflineBookDownload(error.kind,error.status,this.pluginSettings.promptHadithBookDownload!==false);
  }
  private async promptForMissingHadithBook(providerId:string,collectionId:string,error:unknown,retry:()=>void,operationId:number):Promise<void>{
    const definitions=await this.offlinePromptDefinitions(operationId);
    if(!definitions) return;
    const definition=findHadithOfflineDefinition(definitions.filter(isPublishedOfflineDataset),providerId,collectionId);
    if(!definition){ new Notice(errorToNotice(error)); return; }
    this.openCommandModal('missing-book-prompt',new MissingHadithBookPromptModal(this.app,{
      bookLabel:definition.label, sizeBytes:definition.dataset?.size,
      onDownload:async(signal,onProgress)=>{
        let domain=downloadDomain(definition.parts[0]?.url);
        const installed=await this.installOfflineDatabase(definition,signal,progress=>{ domain=downloadDomain(progress.url ?? definition.parts[0]?.url); onProgress(progress); });
        new Notice(`${installSuccessMessage(installed,domain,definition.dataset?.size)} Manage offline databases in: Quran and Hadith Fetcher → General → Offline Databases → Manage.`,12000); return installed;
      },
      onComplete:retry,
      onDisablePrompt:()=>{ this.pluginSettings.promptHadithBookDownload=false; void this.saveSettings(); new Notice('Download prompts disabled. Re-enable in Settings → General → Offline Databases.',8000); },
      onCancel:()=>{ if(this.operations.isCurrent(operationId)) this.operations.cancel(); },
    }));
  }
}
function mangleFormatting(pluginSettings:Settings):Settings {
  // Preserve the settings and formatting object identities so open settings
  // controls keep writing to the live objects after each save.
  const merged={...DEFAULT_FORMATTING,...pluginSettings.formatting};
  if(pluginSettings.formatting && typeof pluginSettings.formatting==='object') Object.assign(pluginSettings.formatting,merged);
  else pluginSettings.formatting=merged;
  return pluginSettings;
}
