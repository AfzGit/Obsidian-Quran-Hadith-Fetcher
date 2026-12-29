import { formatScholarName } from '../core/names';
import { decodeHtmlEntities } from '../core/html-entities';
import { SURAH_NAMES, surahSearchText } from '../core/quran';
import { Component, FuzzySuggestModal, MarkdownRenderer, Notice, setIcon, type App, type FuzzyMatch, type IconName, type SearchResult } from 'obsidian';
import type { CollectionDefinition, HadithReference, OutputOptions, ProviderKind, QuranReference, TafsirDefinition, TranslationDefinition } from '../domain/models';
import type { InstalledOfflineDatabase, OfflineCatalogInfo, OfflineDatabaseDefinition, OfflineInstallProgress } from '../domain/offline';
import type { ReplacementRule } from '../core/normalization';
import { listNavigationDirection } from '../core/list-navigation';
import { scrollRatio, scrollTopForRatio } from '../core/preview-scroll';
import { formatHadithCollectionLabel, hadithCollectionOrder, normalizeHadithCollectionMetadata } from '../core/catalog';
import { rankHadithCollections } from '../core/collection-search';
import { languageTextLabel, languageName, sanitizeLanguageCode } from '../core/languages';
import { formatCatalogAge, mergeOfflineCatalog } from '../core/offline-catalog-cache';
import { filterOfflineDefinitions, OFFLINE_PAGE_SIZE, offlineInstallAction, offlineLanguageCodes, paginateOfflineDefinitions, sortOfflineDefinitionsByType, type OfflineTypeFilters } from '../core/offline-filter';
import { parseHadithReferences, parseQuranReference } from '../parsing/references';
import { OUTPUT_OPTION_ICONS, setButtonIcon } from './icons';
import { destroyModalAccessKeys, installModalAccessKeys } from './access-keys';
import { CoalescingRenderQueue } from './render-queue';
import { markdownToPlainText, type CopyBehavior } from '../core/copy';
import { downloadDomain, downloadProgressTitle, formatByteSize, installSuccessMessage, removeSuccessMessage } from '../core/offline-feedback';
import { dataManifestUpdateState, type DataManifestUpdateState } from '../core/data-manifest';
import { offlineKindLabel, offlineProviderText, offlineSearchMatches, offlineSearchText } from '../core/offline-search';
import type { ProviderOfflineItem, ProviderOfflineTarget } from '../core/provider-offline';
import {
  PluginModal, addAyahFormattingSettings, addText, addTextArea, addToggle, createButton, createSetting, errorText, modalActions, normalizeRangeInput, progressPercent, progressText,
} from './ui';
import {
  populateHadithTranslationOptions, populateQuranTranslationOptions, populateTafsirOptions, renderHadithPane as buildHadithPane,
  renderQuranPane as buildQuranPane, setHadithTranslationSelectorsUnavailable, setQuranTranslationSelectorsUnavailable,
  setTafsirSelectorsUnavailable, type ProviderReferenceState,
} from './all-in-one-shared';
import { clearPreviewRendered, createPreviewSection, createRenderedViewToggle, syncPreviewNavigation, type PreviewElements } from './preview-ui';
import { PreviewGestureController } from './preview-gestures';
import { showPreviewContextMenu, updatePreviewCalloutTooltips } from './preview-menu';
interface OfflineProviderSummary { id:string; name:string; kind:ProviderKind; }
/** Normalize searchable UI labels without changing the underlying stored value. */
export function normalizeChoiceText(value:string):string { return value.normalize('NFKC').trim().toLocaleLowerCase('en-US'); }
let alphanumericCollator:Intl.Collator|null=null;
function compareAlphanumeric(a:string,b:string):number{
  // Intl.Collator construction loads locale data; create it only when a list
  // is sorted instead of during plugin startup.
  alphanumericCollator ??= new Intl.Collator('en-US',{numeric:true,sensitivity:'base'});
  return alphanumericCollator.compare(a,b);
}
/** Enter submits a dialog only from a plain text field. */
function isEnterSubmitTarget(event:KeyboardEvent):boolean{
  if(event.defaultPrevented) return false; const target=event.target; return !(target instanceof HTMLElement && target.closest('button, select, textarea, a')); }
function sortedMatchRanges(ranges:SearchResult['matches']):SearchResult['matches']{
  const sorted=[...ranges].sort((a,b)=>a[0]-b[0]||a[1]-b[1]), merged:SearchResult['matches']=[];
  for(const range of sorted){
    const last=merged[merged.length-1];
    if(last && range[0]<=last[1]) last[1]=Math.max(last[1],range[1]);
    else merged.push([range[0],range[1]]);
  }
  return merged;
}
/** Keep list search deterministic and ordered while delegating matching to offlineSearchMatches. */
function searchableSuggestions<T>(
  items:readonly T[], query:string, getText:(item:T)=>string, getNormalized?:(item:T,text:string)=>string, ):FuzzyMatch<T>[]{
  const tokens=normalizeChoiceText(query).split(/\s+/u).filter(Boolean);
  const prepared=items.map(item=>{
    const text=getText(item); return {item,text,normalized:getNormalized?.(item,text) ?? normalizeChoiceText(text)};
  }); const matches:Array<{item:T;text:string;match:SearchResult}>=[];
  for(const {item,text,normalized} of prepared){
    if(tokens.length && !offlineSearchMatches(normalized,query)) continue; const ranges:SearchResult['matches']=[];
    for(const token of tokens){
      let index=normalized.indexOf(token);
      while(index>=0){ ranges.push([index,index+token.length]); index=normalized.indexOf(token,index+token.length); }
    }
    matches.push({item,text,match:{score:0,matches:sortedMatchRanges(ranges)}}); }
  matches.sort((a,b)=>compareAlphanumeric(a.text,b.text)); return matches.map(({item,match})=>({item,match})); }
// Modal drafts stay local until the primary action is confirmed; Cancel/Escape is side-effect free.
export class InputModal extends PluginModal {
  private input!:HTMLInputElement;
  private errorEl!:HTMLElement;
  private useProviderReference=false;
  constructor(app:App, private readonly title:string, private readonly placeholder:string, private readonly initial:string, private readonly onSubmit:(value:string,useProviderReference?:boolean)=>void|Promise<void>, private readonly onCancel:()=>void, private readonly validateInput?:(value:string,useProviderReference?:boolean)=>string|null, private readonly inputMode:HTMLInputElement['inputMode']='numeric', private readonly inputType:HTMLInputElement['type']='text', private readonly options?:{allowProviderReference?:boolean;providerReferenceDefault?:boolean;providerReferenceLabel?:string;providerReferenceDescription?:string;warning?:string;onBack?:()=>void}){ super(app); }
  override onOpen():void {
    this.prepare(this.title);
    if(this.options?.warning) this.contentEl.createDiv({text:this.options.warning,cls:'qhf-input-warning mod-warning',attr:{role:'alert'}});
    if(this.options?.allowProviderReference){
      this.useProviderReference=this.options.providerReferenceDefault===true;
      createSetting(this.contentEl,this.options.providerReferenceLabel ?? 'Use in-book reference',{icon:'hash',desc:this.options.providerReferenceDescription ?? 'Use this provider\'s internal Sahih Muslim numbering instead of the canonical reference system.'})
        .addToggle(t=>t.setValue(this.useProviderReference).onChange(v=>{this.useProviderReference=v;})); }
    const referenceSetting=createSetting(this.contentEl,'Reference',{icon:'hash'}); referenceSetting.settingEl.addClass('qhf-reference-input-setting');
    referenceSetting.addText(t=>{
      this.input=t.inputEl; t.setPlaceholder(this.placeholder).setValue(this.initial);
      this.input.type=this.inputType; this.input.inputMode=this.inputMode; this.input.autocomplete='off'; this.input.spellcheck=false;
    }); this.errorEl=this.contentEl.createDiv({cls:'qhf-input-error'}); const row=modalActions(this.contentEl);
    if(this.options?.onBack) createButton(row,'Back','arrow-left',()=>{this.close();this.options?.onBack?.();}); createButton(row,'Cancel','x',()=>{this.close();this.onCancel();});
    const submit=createButton(row,'Continue','check',undefined,{cta:true});
    const submitValue=()=>{
      const value=this.input.value.trim(); const error=this.validateInput?.(value,this.useProviderReference) ?? null;
      if(error){this.errorEl.setText(error);this.input.addClass('qhf-invalid');this.input.setAttribute('aria-invalid','true');this.input.focus();return;}
      this.input.removeClass('qhf-invalid'); this.input.removeAttribute('aria-invalid'); this.errorEl.empty(); this.close(); void this.onSubmit(value,this.useProviderReference);
    }; submit.onclick=submitValue;
    this.input.addEventListener('keydown',e=>{
      if(e.key==='Enter'){e.preventDefault();submitValue();}
      if(e.key==='Escape'){this.close();this.onCancel();}
    }); window.setTimeout(()=>this.input.focus(),0); }
}
/** Fuzzy suggestion list with Ctrl/Alt+J and Ctrl/Alt+K navigation. */
abstract class ListNavigableSuggestModal<T> extends FuzzySuggestModal<T> {
  private listKeyHandler?:(event:KeyboardEvent)=>void;
  override onOpen():void{
    installModalAccessKeys(this); void super.onOpen();
    this.listKeyHandler=event=>{
      const direction=listNavigationDirection(event);
      if(!direction) return; event.preventDefault(); event.stopPropagation();
      const key=direction==='down' ? 'ArrowDown' : 'ArrowUp'; this.inputEl.dispatchEvent(new KeyboardEvent('keydown',{key,code:key,bubbles:true,cancelable:true}));
    }; this.containerEl.addEventListener('keydown',this.listKeyHandler,{capture:true}); }
  override onClose():void{
    destroyModalAccessKeys(this);
    if(this.listKeyHandler){ this.containerEl.removeEventListener('keydown',this.listKeyHandler,{capture:true}); this.listKeyHandler=undefined; }
    super.onClose(); }
}
export class ChoiceModal<T> extends ListNavigableSuggestModal<T> {
  constructor(app:App, private readonly items:T[], private readonly getText:(item:T)=>string, private readonly onChoose:(item:T)=>void|Promise<void>, placeholder='Choose…'){ super(app); this.setPlaceholder(placeholder); }
  override getItems():T[]{ return this.items; }
  override getItemText(item:T):string{ return this.getText(item); }
  override onChooseItem(item:T):void{ this.close(); void this.onChoose(item); }
}
export interface CommandVisibilityItem { id:string; name:string; enabled:boolean; }
export class CommandVisibilityModal extends PluginModal {
  constructor(app:App, private readonly items:CommandVisibilityItem[], private readonly onSave:(enabled:Record<string,boolean>)=>void|Promise<void>){ super(app); }
  override onOpen():void {
    this.prepare('Command palette'); const draft=Object.fromEntries(this.items.map(item=>[item.id,item.enabled]));
    for(const item of this.items) addToggle(this.contentEl,item.name,item.enabled,v=>{draft[item.id]=v;}); const row=modalActions(this.contentEl);
    createButton(row,'Cancel','x',()=>this.close()); createButton(row,'Save','save',()=>{this.close();void this.onSave(draft);},{cta:true}); }
}
interface SurahChoices { items:{number:number;name:string}[]; labels:Map<number,string>; normalized:Map<number,string>; }
let surahChoices:SurahChoices|null=null;
function getSurahChoices():SurahChoices{
  if(!surahChoices){
    const items=SURAH_NAMES.map((name,index)=>({number:index+1,name}));
    surahChoices={
      items,
      labels:new Map(items.map(item=>[item.number,`${String(item.number).padStart(3,'0')} ${item.name}`])),
      normalized:new Map(items.map(item=>[item.number,normalizeChoiceText(surahSearchText(item.number))])),
    };
  }
  return surahChoices;
}
export class QuranSurahModal extends ListNavigableSuggestModal<{number:number;name:string}> {
  constructor(app:App, private readonly onChoose:(surah:number)=>void|Promise<void>){ super(app); this.setPlaceholder('Search surah…'); }
  override getItems(){return getSurahChoices().items;}
  override getItemText(item:{number:number;name:string}){return getSurahChoices().labels.get(item.number) ?? `${String(item.number).padStart(3,'0')} ${item.name}`;}
  override getSuggestions(query:string):FuzzyMatch<{number:number;name:string}>[]{
    const choices=getSurahChoices();
    return searchableSuggestions(choices.items,query,item=>this.getItemText(item),item=>choices.normalized.get(item.number) ?? normalizeChoiceText(this.getItemText(item))); }
  override onChooseItem(item:{number:number;name:string}){this.close();void this.onChoose(item.number);}
}
export class CollectionModal extends ListNavigableSuggestModal<CollectionDefinition> {
  private sortedItems?:CollectionDefinition[];
  private readonly itemTexts=new Map<string,string>();
  private offlineCollectionIds:ReadonlySet<string>;
  constructor(app:App, private readonly collections:CollectionDefinition[], private readonly onChoose:(collection:CollectionDefinition)=>void, offlineCollectionIds:ReadonlySet<string>=new Set()){
    super(app); this.offlineCollectionIds=offlineCollectionIds; this.setPlaceholder('Search collection…'); }
  /** Update installed markers after the modal is already visible. */
  updateOfflineCollectionIds(ids:ReadonlySet<string>):void{
    this.offlineCollectionIds=ids; this.itemTexts.clear();
    if(!this.containerEl.isConnected) return; this.inputEl.dispatchEvent(new Event('input',{bubbles:true})); }
  override getItems(){
    if(!this.sortedItems) this.sortedItems=[...this.collections].sort((a,b)=>{
      const order=hadithCollectionOrder(a.id)-hadithCollectionOrder(b.id); return order || a.name.localeCompare(b.name);
    }); return this.sortedItems; }
  override getItemText(item:CollectionDefinition){
    const cached=this.itemTexts.get(item.id);
    if(cached!==undefined) return cached; const normalized=normalizeHadithCollectionMetadata(item);
    const name=decodeHtmlEntities(formatHadithCollectionLabel(normalized)); const author=normalized.author ? formatScholarName(decodeHtmlEntities(normalized.author)) : '';
    const base=author ? `${name} — ${author}` : name; const text=this.offlineCollectionIds.has(item.id) ? `${base} ⬇️` : base; this.itemTexts.set(item.id,text); return text; }
  private matchRanges(text:string,query:string):SearchResult['matches']{
    const normalized=normalizeChoiceText(text), tokens=normalizeChoiceText(query).split(/\s+/u).filter(Boolean), ranges:SearchResult['matches']=[];
    for(const token of tokens){
      let index=normalized.indexOf(token);
      while(index>=0){ ranges.push([index,index+token.length]); index=normalized.indexOf(token,index+token.length); }
    }
    return sortedMatchRanges(ranges);
  }
  override getSuggestions(query:string):FuzzyMatch<CollectionDefinition>[]{
    return rankHadithCollections(this.getItems(),query).map(item=>{
      const text=this.getItemText(item);
      return { item, text, match:{ score:0, matches:this.matchRanges(text,query) } };
    }); }
  override onChooseItem(item:CollectionDefinition){this.close();this.onChoose(item);}
}
/** Visible stages reported while an Output Options submit is running. */
export type FetchPhase = 'fetching' | 'downloading' | 'installing' | 'formatting';
export type FetchProgressReporter = (phase:FetchPhase, detail?:string) => void;
const FETCH_PHASE_LABELS:Readonly<Record<FetchPhase,string>>={fetching:'Fetching…',downloading:'Downloading book…',installing:'Installing offline database…',formatting:'Formatting preview…'};
const FETCH_PHASE_DETAILS:Readonly<Record<FetchPhase,string>>={
  fetching:'Requesting the selected source.',downloading:'This provider downloads the whole book the first time.',
  installing:'Saving the published dataset for offline use.',formatting:'Preparing the preview.', };
export class OptionsModal extends PluginModal {
  private fetching=false;
  private cancelOnClose=true;
  constructor(
    app:App, private readonly initial:OutputOptions, private readonly capabilities:{
      arabic:boolean;english:boolean;grading:boolean;quran?:boolean;quranFootnotes?:boolean;tafsir?:boolean;
      traditionalHadithTerms?:boolean;translationLanguage?:string;debugMode?:boolean; selectedTranslation?:()=>string|undefined|Promise<string|undefined>;
      selectedTafsir?:()=>string|undefined|Promise<string|undefined>;
    }, private readonly onSubmit:(options:OutputOptions,onProgress:FetchProgressReporter)=>void|Promise<void>,
    private readonly onBack?:()=>void, private readonly onCancel?:()=>void, ){super(app);}
  /** Suppress the close-time cancel hook when the plugin replaces this modal with a preview. */
  suppressCancel():void { this.cancelOnClose=false; }
  override onOpen(){
    this.fetching=false; this.cancelOnClose=true;
    this.prepare('Output options'); const opts:OutputOptions={...this.initial};
    const make=(name:'arabic'|'english'|'grading'|'link'|'quranFootnotes'|'tafsir'|'debugText',label:string,enabled:boolean,description?:string)=>{
      const setting=createSetting(this.contentEl,label,{icon:OUTPUT_OPTION_ICONS[name],...(description ? {desc:description} : {})});
      if(!enabled){ setting.setDisabled(true); opts[name]=false; }
      setting.addToggle(t=>t.setValue(enabled && opts[name]).onChange(v=>{opts[name]=v;})); return setting;
    };
    const showSelection=(setting:ReturnType<typeof createSetting>,label:string,resolve?:()=>string|undefined|Promise<string|undefined>,prefix='')=>{
      if(!resolve) return; const render=(value:string|undefined)=>{ setting.setDesc(`${prefix}${label}: ${value?.trim() || 'Not selected'}`); }; render('Loading…');
      void Promise.resolve().then(resolve).then(value=>{ if(setting.settingEl.isConnected) render(value); })
        .catch(()=>{ if(setting.settingEl.isConnected) setting.setDesc(`${prefix}${label}: Unavailable`); });
    };
    if(this.capabilities.arabic) make('arabic','Arabic text',true); else opts.arabic=false;
    const translationSetting=make('english',languageTextLabel(this.capabilities.translationLanguage ?? 'en'),this.capabilities.english);
    showSelection(translationSetting,'Selected',this.capabilities.selectedTranslation);
    if(this.capabilities.grading && !this.capabilities.quran) make('grading','Grading',true); make('link','Insert link',true);
    if(this.capabilities.quran){
      if(this.capabilities.quranFootnotes) make('quranFootnotes','Footnotes',true); else opts.quranFootnotes=false;
      if(this.capabilities.tafsir){ const tafsirSetting=make('tafsir','Tafsir',true); showSelection(tafsirSetting,'Selected',this.capabilities.selectedTafsir); }
      addAyahFormattingSettings(this.contentEl,opts); }
    if(this.capabilities.debugMode) make('debugText','Debug text',true,'Include the debug callout for this fetch. Global Debug mode must also be enabled.');
    const row=modalActions(this.contentEl);
    if(this.onBack) createButton(row,'Back','arrow-left',()=>{this.close();this.onBack?.();}); const submit=createButton(row,'Fetch','download',undefined,{cta:true});
    const status=this.contentEl.createDiv({cls:'qhf-fetch-status'}); status.setAttribute('role','status'); status.setAttribute('aria-live','polite'); let fetching=false;
    const setPhase:FetchProgressReporter=(phase,detail)=>{
      // The preview modal can replace this modal before submit resolves.
      if(!submit.isConnected) return; submit.empty(); setIcon(submit, phase==='formatting' ? 'file-text' : 'loader-circle');
      submit.createSpan({text:` ${FETCH_PHASE_LABELS[phase]}`}).addClass('qhf-fetching-label'); status.setText(detail ?? FETCH_PHASE_DETAILS[phase]);
    };
    const submitOptions=async()=>{
      if(fetching)return; fetching=true; this.fetching=true; submit.disabled=true; submit.setAttribute('aria-busy','true'); setPhase('fetching');
      const snapshot={...opts};
      try{ await this.onSubmit(snapshot,setPhase); }
      finally{
        this.fetching=false;
        if(submit.isConnected){
          submit.disabled=false; submit.removeAttribute('aria-busy'); submit.empty(); setButtonIcon(submit,'download'); submit.createSpan({text:'Fetch'}); status.empty(); this.close(); }
      }
    }; submit.onclick=()=>{void submitOptions();};
    this.contentEl.addEventListener('keydown',e=>{
      if(e.key==='Enter'&&isEnterSubmitTarget(e)){ e.preventDefault(); e.stopPropagation(); void submitOptions(); }
    },true); window.setTimeout(()=>submit.focus(),0); }
  override onClose():void{
    const cancel=this.cancelOnClose && this.fetching;
    this.fetching=false;
    super.onClose();
    if(cancel) this.onCancel?.();
  }
}
export interface AllInOneProviderOption { id:string; name:string; }
export interface AllInOneProviderState {
  collections?:CollectionDefinition[]; hadithArabicAvailable?:boolean; hadithGradingAvailable?:boolean;
  providerReferenceAvailable?:boolean; providerReferenceDefault?:boolean;
  providerReferenceAllCollections?:boolean; providerReferenceLabel?:string; providerReferenceDescription?:string;
  quranFootnotesAvailable?:boolean;
  quranLanguage?:string; quranTranslation?:string; hadithLanguage?:string; hadithTranslation?:string; }
export interface AllInOneOptions {
  quranOptions:OutputOptions; hadithOptions:OutputOptions; collections:CollectionDefinition[];
  hadithArabicAvailable:boolean; hadithGradingAvailable:boolean; providerReferenceAvailable:boolean;
  providerReferenceDefault:boolean; providerReferenceAllCollections?:boolean; providerReferenceLabel?:string; providerReferenceDescription?:string;
  quranProviders:AllInOneProviderOption[]; hadithProviders:AllInOneProviderOption[];
  tafsirProviders:AllInOneProviderOption[]; quranProvider:string; hadithProvider:string;
  quranLanguage?:string; quranTranslation?:string; hadithLanguage?:string; hadithTranslation?:string; tafsirProvider:string; tafsirId:string; tafsirLanguage:string;
  quranFootnotesAvailable:boolean; debugMode:boolean; initialTab:'quran'|'hadith'; initialSurah?:number; initialAyah?:string; initialBook?:string; initialReference?:string;
  onSaveState?:(state:{tab:'quran'|'hadith';surah:number;ayah:string;book:string;reference:string})=>void|Promise<void>;
  onProviderChange?:(kind:'quran'|'hadith',id:string)=>Promise<AllInOneProviderState>;
  onQuranTranslationChange?:(language:string,translationId:string)=>void|Promise<void>;
  listQuranTranslations?:(providerId:string,signal:AbortSignal)=>Promise<TranslationDefinition[]>;
  onHadithTranslationChange?:(language:string,translationId:string)=>void|Promise<void>;
  listHadithTranslations?:(providerId:string,signal:AbortSignal)=>Promise<TranslationDefinition[]>;
  onTafsirProviderChange?:(id:string)=>void|Promise<{tafsirId:string;tafsirLanguage:string}|void>; onTafsirChange?:(id:string,language:string)=>void|Promise<void>;
  listTafsirs?:(providerId:string,signal:AbortSignal)=>Promise<TafsirDefinition[]>; onFetchQuran:(reference:QuranReference,options:OutputOptions)=>void|Promise<void>;
  onFetchHadith:(collection:CollectionDefinition,references:HadithReference[],options:OutputOptions,useProviderReference:boolean)=>void|Promise<void>; onCancel:()=>void; }
/** One tabbed dialog for both Quran and Hadith fetching. */
export class AllInOneModal extends PluginModal {
  private tab:'quran'|'hadith'; private readonly quranOptions:OutputOptions; private readonly hadithOptions:OutputOptions;
  private collections:CollectionDefinition[]; private hadithArabicAvailable:boolean; private hadithGradingAvailable:boolean;
  private providerReferenceAvailable:boolean; private providerReferenceDefault:boolean;
  private providerReferenceAllCollections:boolean; private providerReferenceLabel:string|undefined; private providerReferenceDescription:string|undefined;
  private quranProvider:string; private quranLanguage:string; private quranTranslation:string; private hadithProvider:string; private hadithLanguage:string; private hadithTranslation:string; private tafsirProvider:string; private tafsirId:string; private tafsirLanguage:string;
  private tafsirLanguageToken=0; private quranLanguageToken=0; private hadithLanguageToken=0; private quranProviderToken=0; private hadithProviderToken=0; private tafsirProviderToken=0;
  private quranFootnotesAvailable:boolean; private debugMode:boolean;
  private quranPane!:HTMLElement; private hadithPane!:HTMLElement; private surahSelect!:HTMLSelectElement; private ayahInput!:HTMLInputElement;
  private collectionSelect!:HTMLSelectElement; private referenceInput!:HTMLInputElement;
  private readonly providerReference:ProviderReferenceState={toggle:false,userChanged:false}; private errorEl!:HTMLElement;
  private submitting=false; private closed=false; private cancelOnClose=true;
  constructor(app:App,private readonly config:AllInOneOptions){
    super(app); this.tab=config.initialTab; this.quranOptions={...config.quranOptions}; this.hadithOptions={...config.hadithOptions}; this.collections=config.collections;
    this.hadithArabicAvailable=config.hadithArabicAvailable; this.hadithGradingAvailable=config.hadithGradingAvailable;
    this.providerReferenceAvailable=config.providerReferenceAvailable; this.providerReferenceDefault=config.providerReferenceDefault;
    this.providerReferenceAllCollections=config.providerReferenceAllCollections===true;
    this.providerReferenceLabel=config.providerReferenceLabel; this.providerReferenceDescription=config.providerReferenceDescription;
    this.quranProvider=config.quranProvider; this.quranLanguage=config.quranLanguage ?? 'en'; this.quranTranslation=config.quranTranslation ?? ''; this.hadithProvider=config.hadithProvider;
    this.hadithLanguage=config.hadithLanguage ?? 'en'; this.hadithTranslation=config.hadithTranslation ?? '';
    this.tafsirProvider=config.tafsirProvider; this.tafsirId=config.tafsirId; this.tafsirLanguage=config.tafsirLanguage;
    this.quranFootnotesAvailable=config.quranFootnotesAvailable; this.debugMode=config.debugMode; }
  /** Suppress the close-time cancel hook when the plugin replaces this modal. */
  suppressCancel():void { this.cancelOnClose=false; }
  override onOpen():void{
    this.closed=false; this.submitting=false; this.cancelOnClose=true;
    this.prepare('All-in-one fetcher'); this.modalEl.addClass('qhf-all-in-one-modal');
    const tabs=this.contentEl.createDiv({cls:'qhf-tabs'}); const quranTab=createButton(tabs,'Quran','book-open',undefined,{cls:'qhf-tab'});
    const hadithTab=createButton(tabs,'Hadith','library',undefined,{cls:'qhf-tab'}); this.quranPane=this.contentEl.createDiv({cls:'qhf-tab-pane'});
    this.hadithPane=this.contentEl.createDiv({cls:'qhf-tab-pane'}); this.renderQuranPane(); this.renderHadithPane();
    const syncTabs=()=>{
      quranTab.toggleClass('qhf-tab-active',this.tab==='quran'); hadithTab.toggleClass('qhf-tab-active',this.tab==='hadith');
      this.quranPane.toggleClass('qhf-tab-pane-hidden',this.tab!=='quran'); this.hadithPane.toggleClass('qhf-tab-pane-hidden',this.tab!=='hadith');
    }; quranTab.onclick=()=>{if(this.submitting)return;this.tab='quran';syncTabs();}; hadithTab.onclick=()=>{if(this.submitting)return;this.tab='hadith';syncTabs();}; syncTabs();
    this.errorEl=this.contentEl.createDiv({cls:'qhf-input-error'}); const row=modalActions(this.contentEl);
    createButton(row,'Cancel','x',()=>{this.close();}); const submit=createButton(row,'Fetch','download',undefined,{cta:true});
    submit.onclick=()=>{void this.submit(submit);};
    this.contentEl.addEventListener('keydown',event=>{
      if(event.key==='Enter'&&isEnterSubmitTarget(event)){event.preventDefault();event.stopPropagation();void this.submit(submit);}
    },true); window.setTimeout(()=>submit.focus(),0); }
  private renderQuranPane():void{
    const elements=buildQuranPane({
      pane:this.quranPane, options:this.quranOptions, providers:this.config.quranProviders, providerId:this.quranProvider,
      tafsirProviders:this.config.tafsirProviders, tafsirProviderId:this.tafsirProvider, language:this.quranLanguage,
      footnotesSupported:this.quranFootnotesAvailable, debugMode:this.debugMode, initialSurah:this.surahSelect?.value ?? String(this.config.initialSurah ?? 1),
      initialAyah:this.ayahInput?.value ?? this.config.initialAyah ?? '1', persist:()=>{}, onProviderChange:value=>{void this.changeProvider('quran',value);},
      onTafsirProviderChange:value=>{void this.changeTafsirProvider(value);}, loadTafsirOptions:(book,language)=>{void this.loadTafsirOptions(book,language);},
      loadQuranTranslations:(languageSelect,translationSelect,onSelect)=>{void this.loadQuranTranslations(languageSelect,translationSelect,onSelect);},
      onTranslationChange:translation=>{void this.changeQuranTranslation(translation);},
    }); this.surahSelect=elements.surahSelect; this.ayahInput=elements.ayahInput; }
  private async loadQuranTranslations(
    languageSelect:HTMLSelectElement, translationSelect:HTMLSelectElement, onSelect:(translation:TranslationDefinition)=>void,
  ):Promise<void>{
    const providerId=this.quranProvider; const token=++this.quranLanguageToken;
    try{
      const translations=await this.config.listQuranTranslations?.(providerId,new AbortController().signal) ?? [];
      if(token!==this.quranLanguageToken || !languageSelect.isConnected || !translationSelect.isConnected || providerId!==this.quranProvider) return;
      populateQuranTranslationOptions(languageSelect,translationSelect,translations,this.quranLanguage,this.quranTranslation,onSelect);
    }catch{
      if(token===this.quranLanguageToken && languageSelect.isConnected && translationSelect.isConnected){
        setQuranTranslationSelectorsUnavailable(languageSelect,translationSelect); }
    }
  }
  private async changeQuranTranslation(translation:TranslationDefinition):Promise<void>{
    if(this.submitting || this.closed) return;
    this.errorEl?.empty(); this.quranLanguage=translation.language; this.quranTranslation=translation.id;
    try{ await this.config.onQuranTranslationChange?.(translation.language,translation.id); }
    catch(error){ if(!this.closed) this.errorEl?.setText(errorText(error,'Could not change the Quran translation.')); }
  }
  private renderHadithPane():void{
    const elements=buildHadithPane({
      pane:this.hadithPane, options:this.hadithOptions, providers:this.config.hadithProviders, providerId:this.hadithProvider, language:this.hadithLanguage,
      initialBook:this.collectionSelect?.value ?? this.config.initialBook, initialReference:this.referenceInput?.value ?? this.config.initialReference ?? '1',
      collections:this.collections,
      capabilities:{arabic:this.hadithArabicAvailable,grading:this.hadithGradingAvailable,providerReference:this.providerReferenceAvailable,providerReferenceDefault:this.providerReferenceDefault,
        providerReferenceAllCollections:this.providerReferenceAllCollections,
        ...(this.providerReferenceLabel ? {providerReferenceLabel:this.providerReferenceLabel} : {}),
        ...(this.providerReferenceDescription ? {providerReferenceDescription:this.providerReferenceDescription} : {})},
      providerReference:this.providerReference, resetProviderReferenceUserChanged:false, providerReferenceDefault:()=>this.providerReferenceDefault,
      debugMode:this.debugMode, persist:()=>{}, onProviderChange:value=>{void this.changeProvider('hadith',value);},
      loadHadithTranslations:(translationSelect,onSelect)=>{void this.loadHadithTranslations(translationSelect,onSelect);},
      onTranslationChange:translation=>{void this.changeHadithTranslation(translation);},
    }); this.collectionSelect=elements.collectionSelect!; this.referenceInput=elements.referenceInput!; }
  private async loadHadithTranslations(
    translationSelect:HTMLSelectElement, onSelect:(translation:TranslationDefinition)=>void,
  ):Promise<void>{
    const providerId=this.hadithProvider; const token=++this.hadithLanguageToken;
    try{
      const translations=await this.config.listHadithTranslations?.(providerId,new AbortController().signal) ?? [];
      if(token!==this.hadithLanguageToken || !translationSelect.isConnected || providerId!==this.hadithProvider) return;
      populateHadithTranslationOptions(translationSelect,translations,this.hadithLanguage,this.hadithTranslation,onSelect);
    }catch{
      if(token===this.hadithLanguageToken && translationSelect.isConnected) setHadithTranslationSelectorsUnavailable(translationSelect);
    }
  }
  private async changeHadithTranslation(translation:TranslationDefinition):Promise<void>{
    if(this.submitting || this.closed) return;
    this.errorEl?.empty(); this.hadithLanguage=translation.language; this.hadithTranslation=translation.id;
    try{ await this.config.onHadithTranslationChange?.(translation.language,translation.id); }
    catch(error){ if(!this.closed) this.errorEl?.setText(errorText(error,'Could not change the Hadith translation.')); }
  }
  private async changeTafsirProvider(id:string):Promise<void>{
    if(this.submitting || this.closed) return;
    const token=++this.tafsirProviderToken; this.errorEl?.empty();
    try{
      const selection=await this.config.onTafsirProviderChange?.(id);
      if(token!==this.tafsirProviderToken || this.closed || this.submitting) return; this.tafsirProvider=id;
      if(selection){ this.tafsirId=selection.tafsirId; this.tafsirLanguage=selection.tafsirLanguage; }
      this.renderQuranPane();
    }catch(error){
      if(token!==this.tafsirProviderToken || this.closed || this.submitting) return; this.errorEl?.setText(errorText(error,'Could not change the Tafsir provider.')); }
  }
  private async loadTafsirOptions(bookSelect:HTMLSelectElement,languageSelect:HTMLSelectElement):Promise<void>{
    const providerId=this.tafsirProvider; const token=++this.tafsirLanguageToken;
    try{
      const tafsirs=await this.config.listTafsirs?.(providerId,new AbortController().signal) ?? [];
      if(token!==this.tafsirLanguageToken || !bookSelect.isConnected || !languageSelect.isConnected || providerId!==this.tafsirProvider) return;
      populateTafsirOptions(bookSelect,languageSelect,tafsirs,this.tafsirId,()=>this.tafsirLanguage,(id,language)=>{void this.changeTafsirLanguage(id,language);});
    }catch{
      if(token===this.tafsirLanguageToken && bookSelect.isConnected && languageSelect.isConnected) setTafsirSelectorsUnavailable(bookSelect,languageSelect); }
  }
  private async changeTafsirLanguage(id:string,language:string):Promise<void>{
    if(this.submitting || this.closed) return;
    this.errorEl?.empty();
    try{ await this.config.onTafsirChange?.(id,language); if(this.submitting || this.closed) return; this.tafsirId=id; this.tafsirLanguage=language; }
    catch(error){ if(!this.closed && !this.submitting) this.errorEl?.setText(errorText(error,'Could not change the Tafsir language.')); }
  }
  private async changeProvider(kind:'quran'|'hadith',id:string):Promise<void>{
    if(this.submitting || this.closed) return;
    const token=kind==='quran' ? ++this.quranProviderToken : ++this.hadithProviderToken; const current=()=>kind==='quran' ? this.quranProviderToken : this.hadithProviderToken;
    try{
      const state=await this.config.onProviderChange?.(kind,id);
      if(token!==current() || this.closed || this.submitting) return;
      if(state?.collections) this.collections=state.collections;
      if(typeof state?.hadithArabicAvailable==='boolean') this.hadithArabicAvailable=state.hadithArabicAvailable;
      if(typeof state?.hadithGradingAvailable==='boolean') this.hadithGradingAvailable=state.hadithGradingAvailable;
      if(typeof state?.providerReferenceAvailable==='boolean') this.providerReferenceAvailable=state.providerReferenceAvailable;
      if(typeof state?.providerReferenceDefault==='boolean') this.providerReferenceDefault=state.providerReferenceDefault;
      if(typeof state?.providerReferenceAllCollections==='boolean') this.providerReferenceAllCollections=state.providerReferenceAllCollections;
      this.providerReferenceLabel=state?.providerReferenceLabel; this.providerReferenceDescription=state?.providerReferenceDescription;
      if(typeof state?.quranFootnotesAvailable==='boolean') this.quranFootnotesAvailable=state.quranFootnotesAvailable;
      if(kind==='quran'){
        this.quranProvider=id;
        if(typeof state?.quranLanguage==='string') this.quranLanguage=state.quranLanguage;
        if(typeof state?.quranTranslation==='string') this.quranTranslation=state.quranTranslation;
        if(!this.quranFootnotesAvailable) this.quranOptions.quranFootnotes=false; this.renderQuranPane();
      }else{
        this.hadithProvider=id;
        if(typeof state?.hadithLanguage==='string') this.hadithLanguage=state.hadithLanguage;
        if(typeof state?.hadithTranslation==='string') this.hadithTranslation=state.hadithTranslation;
        this.renderHadithPane(); }
    }catch(error){
      if(token!==current() || this.closed || this.submitting) return; this.errorEl?.setText(errorText(error,'Could not change the provider.')); }
  }
  private async submit(button:HTMLButtonElement):Promise<void>{
    if(this.submitting || this.closed) return;
    this.submitting=true; this.errorEl.empty(); button.disabled=true;
    try{
      if(this.tab==='quran'){
        const reference=parseQuranReference(`${this.surahSelect.value}:${normalizeRangeInput(this.ayahInput.value)}`);
        if(!reference){this.errorEl.setText('Enter a valid Ayah number or range.');return;}
        await this.config.onSaveState?.({tab:'quran',surah:Number(this.surahSelect.value),ayah:this.ayahInput.value,book:this.collectionSelect?.value ?? '',reference:this.referenceInput?.value ?? '1'});
        if(this.closed) return;
        await this.config.onFetchQuran(reference,{...this.quranOptions});
      }else{
        const collection=this.collections.find(item=>item.id===this.collectionSelect.value);
        if(!collection){this.errorEl.setText('Select a Hadith book.');return;}
        const references=parseHadithReferences(`${collection.id}:${normalizeRangeInput(this.referenceInput.value).toLowerCase()}`)?.map(reference=>this.providerReference.toggle ? {...reference,referenceSystem:'provider' as const} : reference);
        if(!references){this.errorEl.setText('Enter a valid Hadith reference or range.');return;}
        await this.config.onSaveState?.({tab:'hadith',surah:Number(this.surahSelect?.value ?? 1),ayah:this.ayahInput?.value ?? '1',book:collection.id,reference:this.referenceInput.value});
        if(this.closed) return;
        await this.config.onFetchHadith(collection,references,{...this.hadithOptions},this.providerReference.toggle); }
      if(this.closed) return;
      this.cancelOnClose=false; this.close();
    }catch(error){ if(!this.closed) this.errorEl.setText(errorText(error,'Could not fetch the selected reference.')); }
    finally{ this.submitting=false; if(!this.closed) button.disabled=false; }
  }
  override onClose():void{
    const cancel=this.cancelOnClose;
    this.closed=true; this.cancelOnClose=false;
    this.modalEl.removeClass('qhf-all-in-one-modal');
    super.onClose();
    if(cancel) this.config.onCancel();
  }
}
export class ReplacementRuleModal extends PluginModal {
  constructor(
    app:App, private readonly rule:ReplacementRule, private readonly onSave:(draft:ReplacementRule)=>void|Promise<void>,
    private readonly onDelete:()=>void|Promise<void>, private readonly onCancel:()=>void, private readonly textConversionsEnabled:boolean|(()=>boolean)=true, private readonly isNew=false,
  ){ super(app); }
  override onOpen():void {
    this.prepare(this.isNew ? 'Add text conversion' : 'Edit text conversion');
    const textConversionsEnabled=typeof this.textConversionsEnabled==='function' ? this.textConversionsEnabled() : this.textConversionsEnabled;
    if(!textConversionsEnabled){
      const warning=this.contentEl.createDiv({cls:'qhf-text-conversion-warning mod-warning',attr:{role:'alert'}});
      warning.createEl('strong',{text:'Text conversions are currently disabled.'});
      warning.createDiv({text:'Changes made here will still be saved, but they will not be applied to fetched text until Text Conversions is enabled in settings.'}); }
    const draft:ReplacementRule={...this.rule}; addText(this.contentEl,'Title',draft.title,v=>{draft.title=v;},{icon:'type',desc:'Name shown in Text Conversion settings.'});
    addTextArea(this.contentEl,'Description',draft.description,v=>{draft.description=v;},{icon:'file-text',desc:'Optional description.',rows:2});
    addText(this.contentEl,'Preconversion',draft.from,v=>{draft.from=v;updateValidation();},{icon:'arrow-right',desc:'Whole words only; matching is case-insensitive.'});
    addText(this.contentEl,'Postconversion',draft.to,v=>{draft.to=v;updateValidation();},{icon:'arrow-left'}); addToggle(this.contentEl,'Enabled',draft.enabled,v=>{draft.enabled=v;},{icon:'check'});
    const validation=this.contentEl.createDiv({cls:'qhf-validation-message'}); const isValid=()=>draft.from.trim().length>0 && draft.to.trim().length>0;
    const updateValidation=()=>{validation.setText(isValid() ? '' : 'Preconversion and postconversion are required.');saveButton.disabled=!isValid();};
    const actions=modalActions(this.contentEl); createButton(actions,'Cancel','x',()=>{this.close();this.onCancel();});
    createButton(actions,'Delete','trash-2',()=>{this.close();void this.onDelete();});
    const saveButton=createButton(actions,'Save','save',()=>{
      if(!isValid()){updateValidation();return;}
      Object.assign(this.rule,draft); this.close(); void this.onSave(draft);
    },{cta:true}); updateValidation(); }
}
export type PreviewBooleanOptionKey = 'arabic'|'english'|'grading'|'link'|'quranFootnotes'|'tafsir'|'debugText';
export interface PreviewOptionToggle { key:PreviewBooleanOptionKey; label:string; checked:boolean; }
export interface PreviewNavigation {
  onBack?:()=>void; onPrevious?:()=>void; onNext?:()=>void;
  /** Right-clicking Previous/Next shifts the whole range one step backward/forward. */
  onShiftPrevious?:()=>void; onShiftNext?:()=>void; onDecreaseRange?:()=>void; onIncreaseRange?:()=>void;
  /** Right-clicking Decrease/Increase Range changes it by five steps. */
  onDecreaseRangeBy5?:()=>void; onIncreaseRangeBy5?:()=>void; onGoTo?:(reference:string)=>void;
  /** The reference currently shown in the preview, used to keep Go to editable. */
  currentReference?:string;
  /** True when the current preview is a range and exposes range-edge commands. */
  rangeMode?:boolean;
  onDecrementStart?:()=>void; onIncrementStart?:()=>void; onDecrementEnd?:()=>void; onIncrementEnd?:()=>void;
  /** Output-option checkboxes shown in the preview context menu. */
  optionToggles?:readonly PreviewOptionToggle[];
  onToggleOption?:(key:PreviewBooleanOptionKey,value:boolean)=>void|Promise<void>;
  /** Whether top and bottom edge scroll/swipe gestures are enabled for this preview. */
  scrollGestures?:()=>{top:boolean;bottom:boolean;maintainRange?:boolean};
  /** Raw unconverted provider text keyed by the formatted callout block, for Debug mode tooltips/copy. */
  rawCallouts?:ReadonlyMap<string,string>;
  /** When true, rendered callouts show their raw provider-text tooltip and raw-copy option. */
  debugMode?:boolean;
  /** Called when the preview modal closes so in-flight navigation fetches can be cancelled. */
  onCancel?:()=>void;
}
/** A destination that can display fetched Markdown and update its navigation. */
export interface PreviewTarget {
  setMarkdown(markdown:string):void;
  /** Optional incremental path for multi-section previews (streamed Hadith). */
  setSections?(sections:readonly string[]):void;
  /** Optional flag used while streamed content is still loading. */
  setBusy?(fetching:boolean):void;
  setNavigation(navigation:PreviewNavigation):void; open?():void; }
export class PreviewModal extends PluginModal implements PreviewTarget {
  private preview?:PreviewElements; private renderedView=true; private pendingScroll:'top'|'bottom'|null=null; private viewGeneration=0;
  private renderComponent=new Component(); private sectionEls:HTMLElement[]=[]; private sectionValues:string[]=[];
  private sectionComponents:Component[]=[]; private sectionChains:Promise<void>[]=[]; private sectionsMode=false;
  private sectionsReady=false; private lastSectionJoined=''; private renderGeneration=0; private markdown:string;
  private closed=false; private cancelOnClose=true; private busyCount=0;
  private navigation:PreviewNavigation={}; private currentReference='';
  private readonly previewGestures=new PreviewGestureController({
    navigation:()=>this.navigation,
    onNavigate:direction=>{ this.pendingScroll=direction==='previous'?'top':'bottom'; },
  });
  private readonly renderQueue=new CoalescingRenderQueue(
    ()=>this.renderMarkdown().then(()=>this.applyPendingScroll()), error=>{ if(!this.closed) console.warn('[Quran Hadith Fetcher] Preview render failed.',error); },150);
  constructor(app:App, markdown:string, private readonly onInsert:(markdown:string)=>void, private readonly copyBehavior:CopyBehavior='default', onBack?:()=>void, onPrevious?:()=>void, onNext?:()=>void, onDecreaseRange?:()=>void, onIncreaseRange?:()=>void, onGoTo?:(reference:string)=>void, private readonly onCancel?:()=>void){
    super(app); this.markdown=markdown; this.navigation={onBack,onPrevious,onNext,onDecreaseRange,onIncreaseRange,onGoTo}; }
  /** Suppress the close-time cancel hook when the plugin replaces this modal. */
  suppressCancel():void{ this.cancelOnClose=false; }
  setBusy(fetching:boolean):void{ if(this.closed) return; this.busyCount=Math.max(0,this.busyCount+(fetching?1:-1)); }
  private notifyIfFetching():boolean{ if(this.busyCount===0) return false; new Notice('Fetching is in progress…'); return true; }
  setMarkdown(markdown:string):void{
    if(this.closed) return;
    if(markdown===this.markdown){ if(this.preview) this.preview.textarea.value=markdown; return; }
    this.markdown=markdown; this.lastSectionJoined=markdown; this.clearSectionState();
    if(this.preview) this.preview.textarea.value=markdown;
    if(this.renderedView){
      this.sectionsReady=false; const value=markdown;
      void this.renderQueue.request().then(()=>{ if(!this.closed && this.markdown===value) this.sectionsReady=true; });
    }else this.applyPendingScroll(); }
  /** Incremental path for streamed results: render only sections whose text changed. */
  setSections(sections:readonly string[]):void{
    if(this.closed || !this.preview) return; const parts=[...sections]; const joined=parts.filter(Boolean).join('\n\n'); const edited=this.lastSectionJoined!==this.markdown;
    this.markdown=joined; this.preview.textarea.value=joined; this.lastSectionJoined=joined;
    if(edited||!this.renderedView||!this.preview.renderedEl||!this.sectionsReady){
      this.clearSectionState(); this.sectionsReady=false;
      if(this.renderedView){
        const value=joined;
        void this.renderQueue.request().then(()=>{ if(!this.closed && this.markdown===value) this.sectionsReady=true; });
      }
      return; }
    if(!this.sectionsMode){ clearPreviewRendered(this.preview.renderedEl); this.sectionsMode=true; }
    this.syncSections(parts); }
  private clearSectionState():void{
    for(const component of this.sectionComponents) component.unload();
    this.sectionEls=[]; this.sectionValues=[]; this.sectionComponents=[]; this.sectionChains=[]; this.sectionsMode=false; }
  private syncSections(parts:readonly string[]):void{
    if(this.closed) return;
    const root=this.preview?.renderedEl;
    if(!root) return;
    while(this.sectionEls.length<parts.length){
      this.sectionEls.push(root.createDiv({cls:'qhf-preview-section'})); this.sectionValues.push('\u0000'); this.sectionChains.push(Promise.resolve()); }
    while(this.sectionEls.length>parts.length){
      const element=this.sectionEls.pop(); this.sectionComponents.pop()?.unload(); void this.sectionChains.pop(); this.sectionValues.pop(); element?.remove(); }
    parts.forEach((markdown,index)=>{ if(this.sectionValues[index]!==markdown) this.queueSection(index,markdown); }); }
  private queueSection(index:number,markdown:string):void{
    this.sectionValues[index]=markdown;
    const run=async():Promise<void>=>{
      if(this.closed || this.sectionValues[index]!==markdown) return; const element=this.sectionEls[index];
      if(!element) return; element.empty(); const previous=this.sectionComponents[index];
      if(!markdown){ previous?.unload(); this.sectionComponents[index]=new Component(); return; }
      previous?.unload();
      const component=new Component(); component.load(); this.sectionComponents[index]=component;
      try{
        await MarkdownRenderer.render(this.app,markdown,element,'',component);
        if(this.closed || this.sectionComponents[index]!==component || this.sectionValues[index]!==markdown || this.sectionEls[index]!==element) return;
        updatePreviewCalloutTooltips(element,markdown,this.navigation);
      }finally{
        if(this.closed || this.sectionComponents[index]!==component || this.sectionValues[index]!==markdown || this.sectionEls[index]!==element){
          component.unload();
          if(!this.closed && this.sectionComponents[index]===component) this.sectionComponents[index]=new Component();
        }
      }
    };
    this.sectionChains[index]=(this.sectionChains[index]??Promise.resolve()).then(run)
      .catch(error=>{ if(!this.closed) console.warn('[Quran Hadith Fetcher] Preview section render failed.',error); }); }
  private async renderMarkdown():Promise<void>{
    if(this.closed || !this.preview || !this.renderedView) return;
    // The textarea is the editable source of truth; read it at render time.
    if(this.preview.textarea) this.markdown=this.preview.textarea.value; const markdown=this.markdown;
    const generation=++this.renderGeneration; this.clearSectionState(); clearPreviewRendered(this.preview.renderedEl);
    // Rotate the component so repeated renders do not accumulate Markdown children.
    const previous=this.renderComponent; const component=new Component(); this.renderComponent=component; component.load();
    try{ await MarkdownRenderer.render(this.app,markdown,this.preview.renderedEl,'',component); }
    finally{ previous.unload(); }
    if(this.closed || generation!==this.renderGeneration || !this.preview) return;
    updatePreviewCalloutTooltips(this.preview.renderedEl,markdown,this.navigation); }
  private async setRenderedView(value:boolean):Promise<void>{
    if(this.closed) return;
    const ratio=this.capturePreviewRatio(); const generation=++this.viewGeneration; this.renderedView=value; this.preview?.textarea.toggleClass('qhf-hidden',value);
    this.preview?.renderedEl.toggleClass('qhf-hidden',!value);
    if(value){
      this.sectionsReady=false; const markdown=this.markdown; await this.renderQueue.request();
      if(!this.closed && this.markdown===markdown) this.sectionsReady=true;
    }else this.sectionsReady=false; if(!this.closed) this.restorePreviewRatio(ratio,generation); }
  private applyPendingScroll():void{
    if(this.closed) return;
    const position=this.pendingScroll;
    if(!position) return; this.pendingScroll=null;
    window.requestAnimationFrame(()=>{
      if(this.closed) return;
      const target=this.currentScrollElement();
      if(target) target.scrollTop=position==='top' ? 0 : target.scrollHeight;
    }); }
  private currentScrollElement():HTMLElement|HTMLTextAreaElement|undefined{
    return this.renderedView ? this.preview?.renderedEl : this.preview?.textarea; }
  private capturePreviewRatio():number|undefined{
    const target=this.currentScrollElement(); return target ? scrollRatio(target.scrollTop,target.scrollHeight,target.clientHeight) : undefined; }
  private restorePreviewRatio(ratio:number|undefined,generation:number):void{
    if(ratio===undefined) return;
    window.requestAnimationFrame(()=>{
      if(this.closed || generation!==this.viewGeneration) return; const target=this.currentScrollElement();
      if(target) target.scrollTop=scrollTopForRatio(ratio,target.scrollHeight,target.clientHeight);
    }); }
  setNavigation(navigation:PreviewNavigation):void{
    if(this.closed) return;
    this.navigation={...navigation}; this.currentReference=navigation.currentReference ?? '';
    if(this.preview) this.preview.goToInput.value=this.currentReference; this.syncNavigation();
    if(this.preview && this.renderedView) updatePreviewCalloutTooltips(this.preview.renderedEl,this.preview.textarea.value,this.navigation); }
  private async copyText(text:string,message:string):Promise<void>{
    if(this.notifyIfFetching()) return;
    try{
      if(!navigator.clipboard?.writeText) throw new Error('Clipboard copy is unavailable.');
      await navigator.clipboard.writeText(text); new Notice(message);
    }catch{ new Notice('Could not copy to clipboard.'); }
  }
  private readonly handlePreviewContextMenu=(event:MouseEvent):void=>{
    const preview=this.preview; if(!preview) return;
    showPreviewContextMenu({
      event, markdown:preview.textarea.value, renderedView:this.renderedView,
      textarea:preview.textarea, renderedEl:preview.renderedEl, navigation:this.navigation,
      copyText:(text,message)=>{void this.copyText(text,message);},
      onJump:position=>{this.pendingScroll=position;},
    });
  };
  private syncNavigation():void{ if(this.preview) syncPreviewNavigation(this.preview,this.navigation,false); }
  override onOpen():void{
    this.closed=false; this.cancelOnClose=true;
    this.prepare('Preview'); this.renderComponent.load(); this.modalEl.addClass('qhf-preview-modal'); const toggleRow=this.contentEl.createDiv({cls:'qhf-preview-toggle-row'});
    createRenderedViewToggle(toggleRow,this.renderedView,value=>{void this.setRenderedView(value);});
    const copyText=async(clean:boolean,closeAfterCopy:boolean):Promise<void>=>{
      if(this.notifyIfFetching()) return;
      try{
        // Clipboard.writeText is the cross-platform Web API recommended by Obsidian.
        if(!navigator.clipboard?.writeText) throw new Error('Clipboard copy is unavailable.');
        const source=this.preview?.textarea.value ?? this.markdown;
        await navigator.clipboard.writeText(clean ? markdownToPlainText(source) : source);
        if(closeAfterCopy) this.close(); new Notice(clean ? 'Copied without callout.' : 'Copied to clipboard.');
      }catch{ new Notice('Could not copy to clipboard.'); }
    };
    const copyTitle=this.copyBehavior==='without-callout' ? 'Copy without callout and close. Right-click to copy without closing the preview.'
      : this.copyBehavior==='right-click-clean' ? 'Copy and close. Right-click to copy without callout without closing the preview.'
      : 'Copy and close. Right-click to copy without closing the preview.';
    const preview=createPreviewSection({
      parent:this.contentEl, rows:30, value:this.markdown, goToValue:this.currentReference, onInput:textarea=>{
        if(this.closed) return;
        this.markdown=textarea.value; this.sectionsReady=false;
        if(this.renderedView){
          const value=this.markdown; void this.renderQueue.request().then(()=>{ if(!this.closed && this.markdown===value) this.sectionsReady=true; }); }
      }, handlers:{
        onGoTo:value=>{ if(!this.navigation.onGoTo) return; this.pendingScroll='top'; this.navigation.onGoTo(value); },
        onPrevious:()=>{ if(!this.navigation.onPrevious) return; this.pendingScroll='bottom'; this.navigation.onPrevious(); },
        onNext:()=>{ if(!this.navigation.onNext) return; this.pendingScroll='top'; this.navigation.onNext(); }, onDecreaseRange:()=>{this.navigation.onDecreaseRange?.();},
        onIncreaseRange:()=>{this.navigation.onIncreaseRange?.();}, getShiftPrevious:()=>this.navigation.onShiftPrevious ? ()=>{this.pendingScroll='top';this.navigation.onShiftPrevious?.();} : undefined,
        getShiftNext:()=>this.navigation.onShiftNext ? ()=>{this.pendingScroll='bottom';this.navigation.onShiftNext?.();} : undefined,
        getDecreaseBy5:()=>this.navigation.onDecreaseRangeBy5 ? ()=>{this.navigation.onDecreaseRangeBy5?.();} : undefined,
        getIncreaseBy5:()=>this.navigation.onIncreaseRangeBy5 ? ()=>{this.navigation.onIncreaseRangeBy5?.();} : undefined,
        onBack:this.navigation.onBack ? ()=>{this.close();this.navigation.onBack?.();} : undefined, onCopy:action=>{void copyText(action.clean,!action.fromContextMenu);},
        onInsert:()=>{ if(this.notifyIfFetching()) return; const value=this.preview?.textarea.value ?? ''; this.onInsert(value); this.close(); }, copyTitle, getCopyBehavior:()=>this.copyBehavior,
      }, }); this.preview=preview;
    preview.textarea.addEventListener('contextmenu',this.handlePreviewContextMenu); preview.renderedEl.addEventListener('contextmenu',this.handlePreviewContextMenu);
    this.previewGestures.attach(preview.textarea,preview.renderedEl);
    this.syncNavigation();
    if(this.renderedView) void this.setRenderedView(true);
    // Re-assert focus on the primary action after the modal has settled.
    const focusInsertButton=()=>{ if(this.closed) return; preview.textarea.blur(); preview.insertButton.focus({preventScroll:true}); };
    window.requestAnimationFrame(()=>{ if(this.closed) return; focusInsertButton(); window.requestAnimationFrame(focusInsertButton); }); window.setTimeout(focusInsertButton,50); }
  override onClose():void{
    const cancel=!this.closed && this.cancelOnClose;
    const cancelHook=this.navigation.onCancel ?? this.onCancel;
    this.closed=true; this.cancelOnClose=false; this.busyCount=0;
    this.viewGeneration++; this.renderGeneration++; this.pendingScroll=null;
    this.previewGestures.detach(); this.clearSectionState(); this.sectionsReady=false;
    this.renderComponent.unload(); this.modalEl.removeClass('qhf-preview-modal');
    super.onClose();
    if(cancel) cancelHook?.();
  }
}
export interface OfflineCollectionPromptOptions {
  providerName:string; date:string; collectionLabel:string; allCount:number; onDownloadRequested:(signal:AbortSignal,onProgress:(message:string)=>void)=>Promise<void>;
  onDownloadAll:(signal:AbortSignal,onProgress:(message:string)=>void)=>Promise<void>; onComplete:()=>void; onCancel?:()=>void; }
/** Offers to download one missing Sunnah.com collection or the complete snapshot. */
export class OfflineCollectionPromptModal extends PluginModal {
  private readonly controller=new AbortController();
  private finished=false;
  private buttons:HTMLButtonElement[]=[];
  private statusEl!:HTMLElement;
  constructor(app:App,private readonly options:OfflineCollectionPromptOptions){super(app);}
  override onOpen():void{
    this.prepare('Download offline collection?'); this.contentEl.createEl('p',{text:`Download the ${this.options.providerName} Collection as of ${this.options.date}?`});
    this.contentEl.createEl('p',{text:`Requested book: ${this.options.collectionLabel}`,cls:'qhf-offline-description'});
    this.statusEl=this.contentEl.createDiv({cls:'qhf-input-error',attr:{role:'status','aria-live':'polite'}}); const row=modalActions(this.contentEl);
    const one=createButton(row,'Download requested book','download',()=>void this.run(()=>this.options.onDownloadRequested(this.controller.signal,message=>this.setStatus(message)),'Downloading the requested book…'),{cta:true});
    const all=createButton(row,'Download all books','download',()=>void this.run(()=>this.options.onDownloadAll(this.controller.signal,message=>this.setStatus(message)),`Downloading ${this.options.allCount} books…`));
    const no=createButton(row,'No','x',()=>{this.finished=true;this.close();}); this.buttons=[one,all,no]; window.setTimeout(()=>one.focus(),0); }
  private setStatus(message:string):void{ if(!this.controller.signal.aborted) this.statusEl.setText(message); }
  private async run(download:()=>Promise<void>,initialStatus:string):Promise<void>{
    if(this.controller.signal.aborted) return;
    this.setStatus(initialStatus);
    for(const button of this.buttons)button.disabled=true;
    try{
      await download();
      if(this.controller.signal.aborted) return;
      this.finished=true; this.close(); this.options.onComplete();
    }catch(error){
      if(this.controller.signal.aborted)return; this.setStatus(errorText(error,'The offline database could not be downloaded.'));
      for(const button of this.buttons)button.disabled=false; }
  }
  override onClose():void{
    const cancel=!this.finished;
    if(cancel) this.controller.abort();
    super.onClose();
    if(cancel) this.options.onCancel?.();
  }
}
export interface OfflineProgressNotice { notice:Notice; titleEl:HTMLElement; detailEl:HTMLElement; progressEl:HTMLProgressElement; }
export function createOfflineProgressNotice(title:string,indeterminate=false):OfflineProgressNotice {
  const fragment=createFragment(); const container=createDiv({cls:'qhf-offline-notice'});
  const titleEl=container.createDiv({cls:'qhf-offline-notice-title',text:title}); const progressEl=container.createEl('progress',{cls:'qhf-offline-notice-progress'});
  progressEl.max=100;
  if(indeterminate) progressEl.removeAttribute('value'); else progressEl.value=0;
  const detailEl=container.createDiv({cls:'qhf-offline-notice-detail',text:indeterminate?'Working…':'Starting…'}); fragment.appendChild(container);
  return {notice:new Notice(fragment,0),titleEl,detailEl,progressEl}; }
function offlineIconFor(definition:OfflineDatabaseDefinition):IconName {
  const categories=definition.categories?.length ? definition.categories : (definition.category ? [definition.category] : [definition.kind]);
  if(categories.includes('quran-translation') && !categories.includes('quran')) return 'languages';
  if(categories.includes('quran')) return 'book-open';
  if(categories.includes('hadith')) return 'library';
  if(categories.includes('tafsir')) return 'book'; return 'database'; }
export interface MissingHadithBookPromptOptions {
  bookLabel:string; sizeBytes?:number; onDownload:(signal:AbortSignal,onProgress:(progress:OfflineInstallProgress)=>void)=>Promise<InstalledOfflineDatabase>;
  onComplete:()=>void; onDisablePrompt:()=>void; onCancel?:()=>void; }
/** Offers to download a missing Hadith book when the online provider is unreachable. */
export class MissingHadithBookPromptModal extends PluginModal {
  private readonly controller=new AbortController();
  private finished=false;
  private buttons:HTMLButtonElement[]=[];
  private statusEl!:HTMLElement;
  private progressEl!:HTMLProgressElement;
  constructor(app:App,private readonly options:MissingHadithBookPromptOptions){super(app);}
  override onOpen():void{
    this.prepare('Download missing Hadith book?'); const size=this.options.sizeBytes && this.options.sizeBytes>0 ? ` (${formatByteSize(this.options.sizeBytes)})` : '';
    this.contentEl.createEl('p',{text:`Try downloading ${this.options.bookLabel}${size} and try again?`});
    this.contentEl.createEl('p',{text:'The plugin will download this book from the published GitHub offline library.',cls:'qhf-offline-description'});
    this.progressEl=this.contentEl.createEl('progress',{cls:'qhf-offline-notice-progress'}); this.progressEl.max=100; this.progressEl.value=0; this.progressEl.hide();
    this.statusEl=this.contentEl.createDiv({cls:'qhf-input-error',attr:{role:'status','aria-live':'polite'}}); const row=modalActions(this.contentEl);
    const yes=createButton(row,'Yes','download',()=>void this.download(),{cta:true}); const no=createButton(row,'No','x',()=>{this.finished=true;this.close();});
    const never=createButton(row,"Don't ask me again",'bell-off',()=>{this.finished=true;this.options.onDisablePrompt();this.close();}); this.buttons=[yes,no,never];
    window.setTimeout(()=>yes.focus(),0); }
  private async download():Promise<void>{
    if(this.controller.signal.aborted) return;
    for(const button of this.buttons) button.disabled=true; this.progressEl.show(); this.statusEl.setText('Starting download…');
    try{
      await this.options.onDownload(this.controller.signal,progress=>{
        if(this.controller.signal.aborted) return;
        this.progressEl.value=progressPercent(progress); this.statusEl.setText(progressText(progress));
      });
      if(this.controller.signal.aborted) return;
      this.finished=true; this.close(); this.options.onComplete();
    }catch(error){
      if(this.controller.signal.aborted) return; this.statusEl.setText(errorText(error,'The book could not be downloaded.'));
      new Notice('Download failed. Try changing the Hadith provider in settings.',10000);
      for(const button of this.buttons) button.disabled=false; }
  }
  override onClose():void{
    const cancel=!this.finished;
    if(cancel) this.controller.abort();
    super.onClose();
    if(cancel) this.options.onCancel?.();
  }
}
export class ConfirmModal extends PluginModal {
  constructor(app:App,private readonly titleText:string,private readonly message:string,private readonly confirmText:string,private readonly onConfirm:()=>void){super(app);}
  override onOpen():void{
    this.prepare(this.titleText); this.contentEl.createEl('p',{text:this.message});
    const row=modalActions(this.contentEl);
    createButton(row,'Cancel','x',()=>this.close());
    createButton(row,this.confirmText,'check',()=>{this.close();this.onConfirm();},{cta:true});
  }
}
export interface ProviderOfflineFilesModalActions {
  install:(definition:OfflineDatabaseDefinition,button?:HTMLButtonElement)=>Promise<void>;
  remove:(item:ProviderOfflineItem,button?:HTMLButtonElement)=>Promise<void>;
  refresh:()=>Promise<ProviderOfflineTarget>;
}
export class ProviderOfflineFilesModal extends PluginModal {
  private target:ProviderOfflineTarget;
  private active=false;
  private busy=false;
  private query='';
  private filesEl?:HTMLElement;
  private actionButtons:HTMLButtonElement[]=[];
  constructor(app:App,target:ProviderOfflineTarget,private readonly actions:ProviderOfflineFilesModalActions){
    super(app); this.target=target;
  }
  override onOpen():void {
    this.active=true; this.prepare('Downloaded/Missing Files'); this.contentEl.addClass('qhf-provider-offline-files'); this.renderFiles();
  }
  override onClose():void { this.active=false; super.onClose(); }
  private renderFiles():void {
    this.contentEl.empty(); this.actionButtons=[]; this.filesEl=undefined;
    const {target}=this;
    if(target.kind==='tafsir' && target.selectionLabel) this.contentEl.createDiv({text:`Selected: ${target.selectionLabel}`,cls:'qhf-offline-description'});
    if(!target.providerHasDatasets && target.items.length===0){
      this.contentEl.createDiv({text:'No offline database is available for this provider.',cls:'qhf-offline-description'});
    } else if(target.items.length===0){
      const noun=target.kind==='hadith' ? 'Hadith catalog' : target.kind==='tafsir' ? 'Tafsir database' : 'Quran database';
      this.contentEl.createDiv({text:`No offline ${noun} is available for ${target.selectionLabel}.`,cls:'qhf-offline-description'});
    } else {
      const searchSetting=addText(this.contentEl,'Search',this.query,()=>{},{
        icon:'search', placeholder:'Search downloaded or missing files…', inputClass:'qhf-offline-search',
        onInput:input=>{ input.oninput=()=>{ this.query=input.value; this.renderFileSections(); }; },
      });
      searchSetting.settingEl.addClass('qhf-offline-search-item');
      this.filesEl=this.contentEl.createDiv({cls:'qhf-provider-offline-files-content'});
      this.renderFileSections();
    }
    const row=modalActions(this.contentEl); createButton(row,'Close','x',()=>this.close());
  }
  private renderFileSections():void {
    if(!this.filesEl) return;
    const {target}=this; this.filesEl.empty(); this.actionButtons=[];
    const query=this.query.trim();
    const matches=(item:ProviderOfflineItem):boolean=>!query || offlineSearchMatches(`${item.label} ${item.id}`,query);
    const downloaded=target.installed.filter(matches), missing=target.missing.filter(matches);
    if(query && !downloaded.length && !missing.length){
      this.filesEl.createDiv({text:'No downloaded or missing files match this search.',cls:'qhf-offline-description'}); return;
    }
    const addSection=(heading:string,items:readonly ProviderOfflineItem[],installed:boolean):void=>{
      const section=this.filesEl!.createDiv({cls:'qhf-provider-offline-files-section'});
      section.createEl('h4',{text:`${heading} (${items.length})`});
      if(!items.length){ section.createDiv({text:query?'No matches.':'None',cls:'qhf-offline-description'}); return; }
      const list=section.createEl('ul',{cls:'qhf-provider-offline-files-list'});
      for(const item of items){
        const entry=list.createEl('li',{cls:'qhf-provider-offline-files-item'});
        const label=entry.createSpan({text:item.label,cls:'qhf-provider-offline-files-label'});
        if(!installed && !item.definition) label.createSpan({text:' — not available offline',cls:'qhf-offline-description'});
        const actions=entry.createDiv({cls:'qhf-provider-offline-files-actions'});
        if(installed){
          this.addItemButton(actions,'Reinstall','refresh-cw',!item.definition,'Not available in the offline catalog.',
            button=>this.actions.install(item.definition!,button));
          this.addItemButton(actions,'Delete','trash-2',false,'',button=>this.actions.remove(item,button));
        } else {
          this.addItemButton(actions,'Download','download',!item.definition,'Not available offline.',
            button=>this.actions.install(item.definition!,button));
        }
      }
    };
    addSection('Downloaded',downloaded,true);
    addSection('Missing',missing,false);
  }
  private addItemButton(parent:HTMLElement,text:string,icon:IconName,disabled:boolean,disabledTitle:string,action:(button:HTMLButtonElement)=>Promise<void>):void {
    const button=createButton(parent,text,icon,undefined);
    if(disabled || this.busy){ button.disabled=true; if(disabled && disabledTitle) button.title=disabledTitle; }
    else button.onclick=()=>void this.runItemAction(button,action);
    this.actionButtons.push(button);
  }
  private async runItemAction(button:HTMLButtonElement,action:(button:HTMLButtonElement)=>Promise<void>):Promise<void> {
    if(this.busy) return;
    this.busy=true;
    for(const item of this.actionButtons) if(item!==button) item.disabled=true;
    button.disabled=true; button.setAttribute('aria-busy','true');
    try{
      await action(button);
      try{ this.target=await this.actions.refresh(); }
      catch(error){ console.warn('[Quran Hadith Fetcher] Could not refresh offline files.',error); }
    }catch(error){ new Notice(errorText(error,'The offline operation failed.'),10000); }
    finally{ this.busy=false; button.removeAttribute('aria-busy'); if(this.active) this.renderFiles(); }
  }
}
export class OfflineDatabaseModal extends PluginModal {
  private readonly states=new Map<string,InstalledOfflineDatabase>(); private readonly controllers=new Set<AbortController>(); private readonly installing=new Set<string>();
  private readonly providersWithDefinitions=new Set<string>(); private readonly searchText=new Map<string,string>(); private readonly providerNames=new Map<string,string>();
  private readonly providerLines=new Map<string,string>(); private readonly languageLabels=new Map<string,string>();
  private searchInput!:HTMLInputElement; private listEl!:HTMLElement; private statusEl!:HTMLElement; private storageEl!:HTMLElement;
  private definitions:OfflineDatabaseDefinition[]; private readonly sortedProviders:OfflineProviderSummary[];
  private selectedLanguage='all'; private languageSelect?:HTMLSelectElement; private languageSetting?:ReturnType<typeof createSetting>;
  private languageOptionsKey=''; private readonly initialLanguageWasInvalid:boolean; private searchTimer:number|null=null;
  private showDownloadedOnly=false; private showQuran=true; private showQuranTranslation=true; private showHadith=true; private showTafsir=true;
  private visibleLimit=OFFLINE_PAGE_SIZE; private renderKey=''; private catalogDefinitions:OfflineDatabaseDefinition[];
  private catalogSetting?:ReturnType<typeof createSetting>; private refreshButton?:HTMLButtonElement; private updateAllButton?:HTMLButtonElement; private refreshing=false; private updatingAll=false;
  private refreshController?:AbortController; private catalogProgressEl?:HTMLElement; private catalogProgressBar?:HTMLProgressElement;
  private catalogProgressDetail?:HTMLElement; private opened=false; private catalogInfo:OfflineCatalogInfo;
  constructor(
    app:App, definitions:OfflineDatabaseDefinition[], installed:InstalledOfflineDatabase[], providers:OfflineProviderSummary[],
    private readonly onInstall:(definition:OfflineDatabaseDefinition,signal:AbortSignal,onProgress:(progress:OfflineInstallProgress)=>void)=>Promise<InstalledOfflineDatabase>,
    private readonly onRemove:(databaseId:string)=>Promise<void>,
    private readonly onRefreshCatalog:(signal:AbortSignal,onProgress:(percent:number,detail:string)=>void)=>Promise<OfflineDatabaseDefinition[]>,
    catalogInfo:OfflineCatalogInfo={hasCache:false,stale:false}, private readonly initialLanguageFilter:string='all',
    private readonly onLanguageFilterChange:(language:string)=>void=()=>{}, ) {
    super(app); this.catalogInfo={...catalogInfo}; this.catalogDefinitions=definitions;
    for(const item of installed)this.states.set(item.id,item); this.definitions=mergeOfflineCatalog(definitions,installed);
    for(const provider of providers) this.providerNames.set(provider.id,provider.name); const availableLanguages=offlineLanguageCodes(this.definitions);
    const requestedLanguage=initialLanguageFilter?.trim() || 'all';
    const normalizedLanguage=requestedLanguage.toLowerCase()==='all' ? 'all' : (sanitizeLanguageCode(requestedLanguage) ?? requestedLanguage);
    this.initialLanguageWasInvalid=normalizedLanguage!=='all' && !availableLanguages.includes(normalizedLanguage);
    this.selectedLanguage=this.initialLanguageWasInvalid ? 'all' : normalizedLanguage; this.rebuildDefinitionIndexes();
    this.sortedProviders=[...providers].sort((a,b)=>a.name.localeCompare(b.name)); }
  /** Rebuild the merged definition list and its searchable text after a catalog change. */
  private rebuildDefinitionIndexes():void {
    this.definitions=mergeOfflineCatalog(this.catalogDefinitions,[...this.states.values()]); this.searchText.clear(); this.providersWithDefinitions.clear(); this.providerLines.clear();
    for(const definition of this.definitions){
      const providerName=this.providerNames.get(definition.providerId);
      this.searchText.set(definition.id,offlineSearchText({label:definition.label,providerId:definition.providerId,providerName,kind:definition.kind}));
      this.providersWithDefinitions.add(definition.providerId); this.providerLines.set(definition.id,`${providerName ?? definition.providerId} · (${offlineKindLabel(definition.kind)})`); }
  }
  override onOpen():void {
    this.opened=true; this.prepare('Offline databases'); this.catalogSetting=createSetting(this.contentEl,'Online catalog',{icon:'database',desc:this.catalogDescription()});
    this.catalogSetting.addButton(button=>{
      this.refreshButton=button.buttonEl; button.setButtonText('Refresh Catalog'); setButtonIcon(button.buttonEl,'refresh-cw'); button.onClick(()=>void this.refreshCatalog(false));
    }).addButton(button=>{
      this.updateAllButton=button.buttonEl; button.setButtonText('Update all'); setButtonIcon(button.buttonEl,'download'); button.onClick(()=>void this.updateAll());
    }); this.syncCatalogButtons();
    this.catalogProgressEl=this.contentEl.createDiv({cls:'qhf-catalog-progress qhf-hidden'});
    this.catalogProgressBar=this.catalogProgressEl.createEl('progress',{cls:'qhf-offline-notice-progress'}); this.catalogProgressBar.max=100; this.catalogProgressBar.value=0;
    this.catalogProgressDetail=this.catalogProgressEl.createDiv({cls:'qhf-offline-description'}); const filterRow=this.contentEl.createDiv({cls:'qhf-offline-filters'});
    const filter=(label:string,icon:IconName,get:()=>boolean,set:(value:boolean)=>void)=>{
      this.createFilterButton(filterRow,label,()=>{set(!get());this.render();},get,icon);
    }; filter('Quran','book-open',()=>this.showQuran,v=>{this.showQuran=v;});
    filter('Quran Translation','languages',()=>this.showQuranTranslation,v=>{this.showQuranTranslation=v;}); filter('Hadith','library',()=>this.showHadith,v=>{this.showHadith=v;});
    filter('Tafsir','book',()=>this.showTafsir,v=>{this.showTafsir=v;});
    addToggle(this.contentEl,'Show only downloaded',this.showDownloadedOnly,value=>{ this.showDownloadedOnly=value; this.render(); },{icon:'download'});
    this.languageSetting=createSetting(this.contentEl,'Language',{icon:'languages'});
    this.languageSetting.addDropdown(dropdown=>{
      this.languageSelect=dropdown.selectEl; this.syncLanguageOptions();
      dropdown.setValue(this.selectedLanguage).onChange(value=>{
        this.selectedLanguage=value; this.onLanguageFilterChange(value); this.render();
      });
    });
    const searchSetting=addText(this.contentEl,'Search','',()=>{},{
      icon:'search', placeholder:'Search provider, book, language, or author…', inputClass:'qhf-offline-search', onInput:input=>{ this.searchInput=input; input.oninput=()=>this.scheduleRender(); },
    }); searchSetting.settingEl.addClass('qhf-offline-search-item'); this.syncLanguageOptions();
    if(this.initialLanguageWasInvalid){
      new Notice(`The saved offline language filter "${this.initialLanguageFilter}" is not available; showing All.`); this.onLanguageFilterChange('all'); }
    this.storageEl=this.contentEl.createDiv({cls:'qhf-offline-storage'}); this.statusEl=this.contentEl.createDiv({cls:'qhf-offline-status'}); this.listEl=this.contentEl.createDiv({cls:'qhf-offline-list'});
    this.render(); window.setTimeout(()=>this.searchInput.focus(),0);
    if(this.catalogInfo.hasCache && this.catalogInfo.stale){
      window.setTimeout(()=>{ if(this.opened) void this.refreshCatalog(true); },100); }
  }
  private catalogDescription():string {
    if(!this.catalogInfo.hasCache || this.catalogInfo.fetchedAt===undefined){
      return 'No catalog saved yet. Last checked: never. Installed databases are shown below; use Refresh Catalog to fetch the newest download list.'; }
    const age=formatCatalogAge(this.catalogInfo.fetchedAt), checked=`Last checked: ${age} (${new Date(this.catalogInfo.fetchedAt).toLocaleString()}).`;
    if(this.catalogInfo.stale) return this.catalogInfo.refreshReason==='plugin-update'
      ? `${checked} The plugin was updated, so the catalog is being refreshed automatically in the background.`
      : `${checked} It is older than 30 days, so it is being refreshed in the background.`;
    return `${checked} The catalog is reused for 30 days; refresh only when you want the newest editions.`; }
  private setCatalogStatus(text:string):void { this.catalogSetting?.setDesc(text); }
  private setCatalogProgress(percent:number,detail:string):void {
    this.catalogProgressEl?.removeClass('qhf-hidden');
    if(this.catalogProgressBar) this.catalogProgressBar.value=Math.max(0,Math.min(100,percent)); this.catalogProgressDetail?.setText(detail); }
  private restoreRefreshButton():void { if(this.refreshButton) setButtonIcon(this.refreshButton,'refresh-cw','Refresh Catalog'); }
  private async refreshCatalog(background:boolean):Promise<void> {
    if(this.refreshing) return; this.refreshing=true; const controller=new AbortController(); this.refreshController=controller; this.controllers.add(controller);
    this.syncCatalogButtons();
    if(this.refreshButton){ this.refreshButton.disabled=true; this.setLoadingButton(this.refreshButton,'Refreshing…'); }
    this.setCatalogStatus(background?'Refreshing the saved catalog in the background…':'Refreshing the catalog…'); this.setCatalogProgress(2,'Starting catalog refresh…');
    const entries=(count:number)=>`${count} entr${count===1?'y':'ies'}`;
    try {
      const definitions=await this.onRefreshCatalog(controller.signal,(percent,detail)=>this.setCatalogProgress(percent,detail));
      this.catalogDefinitions=definitions; this.rebuildDefinitionIndexes(); this.languageOptionsKey='';
      this.catalogInfo={hasCache:true,fetchedAt:Date.now(),stale:false};
      this.setCatalogProgress(100,`Catalog updated with ${entries(definitions.length)}.`); this.setCatalogStatus(this.catalogDescription());
      if(this.opened) this.render();
      if(!background && this.opened) new Notice(`Offline catalog updated (${entries(definitions.length)}).`,5000);
    } catch(error) {
      if(controller.signal.aborted){
        this.setCatalogProgress(0,'Catalog refresh cancelled.'); this.setCatalogStatus(`Catalog refresh cancelled; showing the saved catalog. ${this.catalogDescription()}`);
      } else {
        this.catalogProgressEl?.addClass('qhf-hidden');
        this.setCatalogStatus(`${background ? 'The saved catalog could not be refreshed; showing the saved copy.' : 'Could not refresh the catalog; showing the saved copy.'} ${this.catalogDescription()}`);
        if(!background && this.opened) new Notice('Could not refresh the offline catalog. Showing the saved catalog.',8000);
        console.warn('[Quran Hadith Fetcher] Offline catalog refresh failed.',error); }
    } finally {
      this.refreshing=false; this.refreshController=undefined; this.controllers.delete(controller);
      if(this.refreshButton) this.restoreRefreshButton();
      this.syncCatalogButtons();
    }
  }
  private updateCandidates():OfflineDatabaseDefinition[] {
    return this.definitions.filter(definition=>{
      const installed=this.states.get(definition.id);
      return Boolean(installed) && definition.parts.length>0 && this.definitionState(definition,installed)==='update-available';
    });
  }
  private syncCatalogButtons():void {
    const count=this.updateCandidates().length;
    if(this.updateAllButton){
      this.updateAllButton.disabled=this.refreshing || this.updatingAll || count===0;
      this.updateAllButton.title=this.updatingAll ? 'Updating downloaded databases…'
        : count===0 ? 'No offline database updates are available.' : `Update ${count} downloaded database${count===1?'':'s'}.`;
    }
    if(this.refreshButton && !this.refreshing) this.refreshButton.disabled=this.updatingAll;
  }
  private async updateAll():Promise<void> {
    if(this.refreshing || this.updatingAll) return;
    const updates=this.updateCandidates();
    if(!updates.length){ new Notice('No offline database updates are available.',5000); return; }
    this.updatingAll=true; this.syncCatalogButtons();
    const controller=new AbortController(); this.controllers.add(controller);
    const progressNotice=createOfflineProgressNotice(`Updating ${updates.length} offline database${updates.length===1?'':'s'}…`);
    let completed=0, failed=0, lastError:unknown;
    try {
      for(let index=0; index<updates.length; index++){
        if(controller.signal.aborted) break;
        const definition=updates[index]!;
        this.installing.add(definition.id); this.render();
        try {
          const installed=await this.onInstall(definition,controller.signal,progress=>{
            const fraction=progress.total>0 ? progress.completed/progress.total : 0;
            const percent=Math.round(((index+fraction)/updates.length)*100);
            const domain=downloadDomain(progress.url ?? definition.parts[0]?.url);
            progressNotice.titleEl.setText(downloadProgressTitle(definition.label,domain));
            progressNotice.progressEl.value=percent;
            progressNotice.detailEl.setText(`${index+1}/${updates.length} · ${definition.label} · ${progressText(progress)}`);
          });
          this.states.set(installed.id,installed); completed++;
        } catch(error) {
          failed++; lastError=error;
          if(controller.signal.aborted) break;
        } finally {
          this.installing.delete(definition.id);
          if(this.opened) this.render();
        }
      }
    } finally {
      progressNotice.notice.hide(); this.controllers.delete(controller); this.updatingAll=false;
      if(this.opened) this.render(); else this.syncCatalogButtons();
    }
    if(!(controller.signal.aborted && !this.opened)){
      if(failed) new Notice(`Updated ${completed} offline database${completed===1?'':'s'}; ${failed} failed${lastError ? `: ${errorText(lastError,'Offline database update failed.')}` : ''}.`,12000);
      else if(completed) new Notice(`Updated ${completed} offline database${completed===1?'':'s'}.`,8000);
    }
  }
  private createFilterButton(parent:HTMLElement,label:string,onClick:()=>void,isActive:()=>boolean,icon:IconName):HTMLButtonElement {
    const sync=()=>{ const active=isActive(); button.setAttribute('aria-pressed',String(active)); button.toggleClass('qhf-filter-active',active); };
    const button=createButton(parent,label,icon,()=>{onClick();sync();},{cls:'qhf-filter-button',type:'button'}); sync(); return button; }
  private languageLabel(code:string):string {
    const cached=this.languageLabels.get(code);
    if(cached!==undefined) return cached; const english=languageName(code); let native='';
    try{ native=new Intl.DisplayNames([code],{type:'language'}).of(code) ?? ''; }catch{ /* unknown locale */ }
    const label=native && native.toLocaleLowerCase('en-US')!==english.toLocaleLowerCase('en-US') ? `${english} (${native})` : english;
    this.languageLabels.set(code,label); return label; }
  private filterOptions():{types:OfflineTypeFilters;downloadedOnly:boolean;isDownloaded:(definition:OfflineDatabaseDefinition)=>boolean} {
    return {
      types:{quran:this.showQuran,quranTranslation:this.showQuranTranslation,hadith:this.showHadith,tafsir:this.showTafsir} satisfies OfflineTypeFilters,
      downloadedOnly:this.showDownloadedOnly, isDownloaded:definition=>this.states.has(definition.id), };
  }
  /** Keep the language dropdown in sync with the editions that survive current filters. */
  private syncLanguageOptions(codes=offlineLanguageCodes(this.definitions,this.filterOptions())):void {
    const key=codes.join('\u0000');
    if(key===this.languageOptionsKey){
      if(this.languageSelect && this.languageSelect.value!==this.selectedLanguage) this.languageSelect.value=this.selectedLanguage; return; }
    this.languageOptionsKey=key; this.languageSetting?.settingEl.toggleClass('qhf-hidden',codes.length===0);
    if(!this.languageSelect) return; this.languageSelect.replaceChildren(new Option('All','all'),...codes.map(code=>new Option(this.languageLabel(code),code)));
    this.languageSelect.value=codes.includes(this.selectedLanguage) ? this.selectedLanguage : 'all'; }
  private emptyStateMessage(query:string):string {
    const language=this.selectedLanguage;
    if(language!=='all'){
      const types=this.filterOptions().types; const enabled:string[]=[];
      if(types.quran) enabled.push('Quran');
      if(types.quranTranslation) enabled.push('Quran translation');
      if(types.hadith) enabled.push('Hadith');
      if(types.tafsir) enabled.push('Tafsir'); const typeLabel=enabled.length===1 ? ` ${enabled[0]}` : '';
      return query ? `No ${languageName(language)}${typeLabel} databases match this search.` : `No ${languageName(language)}${typeLabel} databases are available.`; }
    return 'No matching offline databases.'; }
  private providerMatches(provider:OfflineProviderSummary,query:string):boolean {
    if(this.showDownloadedOnly) return false;
    if(provider.kind==='hadith' && !this.showHadith) return false;
    if(provider.kind==='tafsir' && !this.showTafsir) return false;
    if(provider.kind==='quran' && !this.showQuran && !this.showQuranTranslation) return false;
    return offlineSearchMatches(`${provider.name} ${provider.id} ${offlineKindLabel(provider.kind)}`.toLocaleLowerCase('en-US'),query); }
  private scheduleRender():void {
    if(this.searchTimer!==null) return; this.searchTimer=window.setTimeout(()=>{ this.searchTimer=null; this.render(); },150); }
  private render():void {
    if(!this.opened) return; this.syncCatalogButtons(); const query=this.searchInput?.value.trim().toLocaleLowerCase('en-US') ?? ''; const options=this.filterOptions();
    // The Arabic Quran filter has no language dimension; reset a stale language selection.
    if(this.showQuran && !this.showQuranTranslation && !this.showHadith && !this.showTafsir && this.selectedLanguage!=='all'){
      this.selectedLanguage='all'; this.onLanguageFilterChange('all'); }
    const availableLanguages=offlineLanguageCodes(this.definitions,options);
    if(this.selectedLanguage!=='all' && !availableLanguages.includes(this.selectedLanguage)){
      this.selectedLanguage='all'; this.onLanguageFilterChange('all'); }
    this.syncLanguageOptions(availableLanguages);
    const matches=sortOfflineDefinitionsByType(filterOfflineDefinitions(this.definitions,{
      ...options, language:this.selectedLanguage, search:definition=>offlineSearchMatches(this.searchText.get(definition.id) ?? '',query),
    })
      .filter(definition=>!(definition.dataset?.removed && !this.states.has(definition.id)))
      .filter(definition=>definition.parts.length>0 || this.states.has(definition.id)));
    const matchingProviderIds=new Set(matches.map(def=>def.providerId));
    const emptyProviders=this.sortedProviders.filter(provider=>
      !matchingProviderIds.has(provider.id) && this.providerMatches(provider,query) && !this.providersWithDefinitions.has(provider.id));
    const renderKey=[query,this.selectedLanguage,this.showDownloadedOnly,this.showQuran,this.showQuranTranslation,this.showHadith,this.showTafsir].join('\u0000');
    if(renderKey!==this.renderKey){ this.renderKey=renderKey; this.visibleLimit=OFFLINE_PAGE_SIZE; }
    const page=paginateOfflineDefinitions(matches,this.visibleLimit); const visible=page.visible; this.listEl.empty(); const total=page.total+emptyProviders.length;
    const totalBytes=[...this.states.values()].reduce((sum,item)=>sum+(Number.isFinite(item.sizeBytes)?item.sizeBytes:0),0);
    this.storageEl.setText(`Downloaded storage: ${formatByteSize(totalBytes)} across ${this.states.size} database${this.states.size===1?'':'s'}.`);
    this.statusEl.setText(page.hasMore ? `Showing ${visible.length} of ${total} offline databases. Search or load more to see the rest.`
      : `${total} offline database${total===1?'':'s'} / provider${total===1?'':'s'}`);
    for(const provider of emptyProviders){
      const row=this.listEl.createDiv({cls:'qhf-offline-row qhf-offline-unavailable'}); const info=row.createDiv({cls:'qhf-offline-info'});
      info.createDiv({text:provider.name,cls:'qhf-offline-label'});
      info.createDiv({text:'No downloadable offline database is currently implemented for this provider.',cls:'qhf-offline-description'});
      info.createDiv({text:offlineProviderText(provider.id,provider.kind),cls:'qhf-offline-provider'}); }
    if(!visible.length && !emptyProviders.length){
      this.listEl.createDiv({text:this.emptyStateMessage(query)}); return; }
    for(const definition of visible){
      const row=this.listEl.createDiv({cls:'qhf-offline-row'}); const info=row.createDiv({cls:'qhf-offline-info'});
      const installed=this.states.get(definition.id); const state=this.definitionState(definition,installed);
      const details=this.stateDetails(definition,installed); const tooltip=[definition.description,details,this.stateLabel(state)].filter(Boolean).join('\n');
      row.setAttribute('title',tooltip); info.setAttribute('title',tooltip); info.setAttribute('aria-label',tooltip); const labelEl=info.createDiv({cls:'qhf-offline-label'});
      setIcon(labelEl.createSpan({cls:'qhf-offline-label-icon'}),offlineIconFor(definition)); labelEl.createSpan({text:definition.label});
      const infoIcon=labelEl.createSpan({text:'(i)',cls:'qhf-offline-info-icon'});
      infoIcon.setAttribute('title',tooltip); infoIcon.setAttribute('aria-label',tooltip); infoIcon.setAttribute('tabindex','0');
      const providerLine=this.providerLines.get(definition.id) ?? `${this.providerNames.get(definition.providerId) ?? definition.providerId} · (${offlineKindLabel(definition.kind)})`;
      info.createDiv({text:installed?`${providerLine} · Installed ✅`:providerLine,cls:'qhf-offline-provider'}); const action=offlineInstallAction(state,definition.parts.length>0);
      const installing=this.installing.has(definition.id);
      const addAction=(text:string,icon:IconName,onClick:(button:HTMLButtonElement)=>void):HTMLButtonElement=>{
        const button=createButton(row,text,icon,()=>onClick(button));
        if(installing){ button.disabled=true; button.setAttribute('aria-busy','true'); }
        return button;
      };
      if(installed){
        if(action==='update'||action==='reinstall') addAction(action==='update'?'Update':'Reinstall','refresh-cw',button=>void this.install(definition,button));
        addAction('Remove','trash-2',button=>void this.remove(definition,button));
      }else if(action==='install') addAction('Install','download',button=>void this.install(definition,button)); }
    if(page.hasMore){
      const remaining=page.total-visible.length;
      createButton(this.listEl,`Load ${Math.min(OFFLINE_PAGE_SIZE,remaining)} more`,'chevron-down',()=>{
        this.visibleLimit+=OFFLINE_PAGE_SIZE; this.render();
      },{cls:'qhf-offline-more'}); }
  }
  private definitionState(definition:OfflineDatabaseDefinition,installed:InstalledOfflineDatabase|undefined):DataManifestUpdateState {
    return definition.dataset ? dataManifestUpdateState(definition,installed) : (installed ? 'installed-unknown' : 'not-installed'); }
  private stateLabel(state:DataManifestUpdateState):string {
    switch(state){
      case 'up-to-date': return 'Installed — up to date';
      case 'update-available': return 'Update available';
      case 'differs': return 'Differs from installed';
      case 'removed': return 'Removed upstream';
      case 'installed-unknown': return 'Installed — version unknown';
      default: return 'Not installed'; }
  }
  private stateDetails(definition:OfflineDatabaseDefinition,installed:InstalledOfflineDatabase|undefined):string {
    const details:string[]=[];
    if(definition.dataset){
      details.push(`Version ${definition.dataset.version}`,`Download ${formatByteSize(definition.dataset.size)}`,`Updated ${new Date(definition.dataset.updatedAt).toLocaleDateString()}`); }
    // Published size is compressed; installed size is the decompressed JSON on disk.
    if(installed) details.push(`Installed ${formatByteSize(installed.sizeBytes)}`);
    if(installed?.version!==undefined) details.push(`Installed version ${installed.version}`); return details.join(' · '); }
  private setLoadingButton(button:HTMLButtonElement,label:string):HTMLSpanElement {
    button.empty(); setIcon(button,'loader-circle'); button.querySelector('svg')?.addClass('qhf-loading-icon'); return button.createSpan({text:label,cls:'qhf-loading-label'}); }
  private async install(definition:OfflineDatabaseDefinition,button:HTMLButtonElement):Promise<void>{
    if(this.installing.has(definition.id)) return; this.installing.add(definition.id);
    button.disabled=true; button.setAttribute('aria-busy','true'); button.setAttribute('aria-label',`Installing ${definition.label}`); const label=this.setLoadingButton(button,'0%');
    const controller=new AbortController(); this.controllers.add(controller);
    let domain=downloadDomain(definition.parts[0]?.url); const progressNotice=createOfflineProgressNotice(downloadProgressTitle(definition.label,domain));
    try{
      const installed=await this.onInstall(definition,controller.signal,progress=>{
        const percent=progressPercent(progress); domain=downloadDomain(progress.url ?? definition.parts[0]?.url);
        progressNotice.titleEl.setText(downloadProgressTitle(definition.label,domain)); progressNotice.progressEl.value=percent;
        progressNotice.detailEl.setText(progressText(progress)); label.setText(`${percent}% (${progress.completed}/${progress.total})`);
      }); progressNotice.notice.hide(); this.states.set(installed.id,installed); new Notice(installSuccessMessage(installed,domain,definition.dataset?.size),8000);
    }catch(error){
      progressNotice.notice.hide();
      // Cancelling by closing the dialog is intentional, not a failed install.
      if(controller.signal.aborted && !this.opened) return; new Notice(`Failed to install ${definition.label}: ${errorText(error,'Offline database installation failed.')}`,10000);
    }finally{
      this.controllers.delete(controller); this.installing.delete(definition.id);
      if(this.opened){ button.disabled=false; button.removeAttribute('aria-busy'); }
      this.render(); }
  }
  private async remove(definition:OfflineDatabaseDefinition,button:HTMLButtonElement):Promise<void>{
    button.disabled=true; button.setAttribute('aria-label',`Removing ${definition.label}`); button.setAttribute('aria-busy','true'); this.setLoadingButton(button,'Removing…');
    const installed=this.states.get(definition.id); const progressNotice=createOfflineProgressNotice(`Removing ${definition.label}…`,true);
    try{
      await this.onRemove(definition.id); progressNotice.notice.hide();
      this.states.delete(definition.id); this.rebuildDefinitionIndexes(); new Notice(removeSuccessMessage(definition.label,installed?.sizeBytes ?? 0),8000);
    }catch(error){
      progressNotice.notice.hide(); new Notice(`Failed to remove ${definition.label}: ${errorText(error,'Offline database removal failed.')}`,10000);
    }finally{
      button.disabled=false; button.removeAttribute('aria-busy'); this.render(); }
  }
  override onClose():void {
    this.opened=false;
    if(this.searchTimer!==null){window.clearTimeout(this.searchTimer);this.searchTimer=null;}
    this.refreshController?.abort(); this.refreshController=undefined;
    for(const controller of this.controllers) controller.abort(); this.controllers.clear(); this.installing.clear(); super.onClose(); }
}
