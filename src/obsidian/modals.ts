import { formatScholarName } from '../core/names';
import { decodeHtmlEntities } from '../core/html-entities';
import { SURAH_NAMES, surahSearchText } from '../core/quran';
import { Menu, Component, FuzzySuggestModal, MarkdownRenderer, Notice, setIcon, type App, type FuzzyMatch, type IconName, type SearchResult } from 'obsidian';
import type { CollectionDefinition, HadithReference, OutputOptions, ProviderKind, QuranReference, TafsirDefinition } from '../domain/models';
import type { InstalledOfflineDatabase, OfflineCatalogInfo, OfflineDatabaseDefinition, OfflineInstallProgress } from '../domain/offline';
import type { ReplacementRule } from '../core/normalization';
import { listNavigationDirection } from '../core/list-navigation';
import { scrollRatio, scrollTopForRatio } from '../core/preview-scroll';
import { formatHadithCollectionLabel, hadithCollectionOrder, hadithCollectionSearchText, normalizeHadithCollectionMetadata } from '../core/catalog';
import { languageTextLabel, languageName, sanitizeLanguageCode } from '../core/languages';
import { formatCatalogAge, mergeOfflineCatalog } from '../core/offline-catalog-cache';
import { filterOfflineDefinitions, OFFLINE_PAGE_SIZE, offlineInstallAction, offlineLanguageCodes, paginateOfflineDefinitions, sortOfflineDefinitionsByType, type OfflineTypeFilters } from '../core/offline-filter';
import { parseHadithReferences, parseQuranReference } from '../parsing/references';
import { setButtonIcon } from './icons';
import { destroyModalAccessKeys, installModalAccessKeys } from './access-keys';
import { CoalescingRenderQueue } from './render-queue';
import { findPreviewLinkAt, previewLinkMenuLabel, type PreviewLink } from '../core/preview-links';
import { collectTopLevelCalloutBlocks, topLevelCalloutAt } from '../core/preview-callouts';
import { markdownToPlainText, type CopyBehavior } from '../core/copy';
import { downloadDomain, downloadProgressTitle, formatByteSize, installSuccessMessage, removeSuccessMessage } from '../core/offline-feedback';
import { dataManifestUpdateState, type DataManifestUpdateState } from '../core/data-manifest';
import { offlineKindLabel, offlineProviderText, offlineSearchMatches, offlineSearchText } from '../core/offline-search';
import type { ProviderOfflineTarget } from '../core/provider-offline';
import {
  PluginModal, addAyahFormattingSettings, addText, addTextArea, addToggle, createButton, createSetting, errorText, modalActions, normalizeRangeInput, progressPercent, progressText,
} from './ui';
import {
  populateTafsirOptions, renderHadithPane as buildHadithPane, renderQuranPane as buildQuranPane, setTafsirSelectorsUnavailable, type ProviderReferenceState,
} from './all-in-one-shared';
import { createPreviewSection, createRenderedViewToggle, syncPreviewNavigation, type PreviewElements } from './preview-ui';
interface OfflineProviderSummary { id:string; name:string; kind:ProviderKind; }
/** Normalize searchable UI labels without changing the underlying stored value. */
export function normalizeChoiceText(value:string):string { return value.normalize('NFKC').trim().toLocaleLowerCase('en-US'); }
const alphanumericCollator=new Intl.Collator('en-US',{numeric:true,sensitivity:'base'});
/** Enter submits a dialog only from a plain text field. */
function isEnterSubmitTarget(event:KeyboardEvent):boolean{
  if(event.defaultPrevented) return false; const target=event.target; return !(target instanceof HTMLElement && target.closest('button, select, textarea, a')); }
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
    matches.push({item,text,match:{score:0,matches:ranges}}); }
  matches.sort((a,b)=>alphanumericCollator.compare(a.text,b.text)); return matches.map(({item,match})=>({item,match})); }
// Modal drafts stay local until the primary action is confirmed; Cancel/Escape is side-effect free.
export class InputModal extends PluginModal {
  private input!:HTMLInputElement;
  private errorEl!:HTMLElement;
  private useProviderReference=false;
  constructor(app:App, private readonly title:string, private readonly placeholder:string, private readonly initial:string, private readonly onSubmit:(value:string,useProviderReference?:boolean)=>void|Promise<void>, private readonly onCancel:()=>void, private readonly validateInput?:(value:string,useProviderReference?:boolean)=>string|null, private readonly inputMode:HTMLInputElement['inputMode']='numeric', private readonly inputType:HTMLInputElement['type']='text', private readonly options?:{allowProviderReference?:boolean;providerReferenceDefault?:boolean;providerReferenceDescription?:string;warning?:string;onBack?:()=>void}){ super(app); }
  override onOpen():void {
    this.prepare(this.title);
    if(this.options?.warning) this.contentEl.createDiv({text:this.options.warning,cls:'qhf-input-warning mod-warning',attr:{role:'alert'}});
    if(this.options?.allowProviderReference){
      this.useProviderReference=this.options.providerReferenceDefault===true;
      createSetting(this.contentEl,'Use in-book reference',{desc:this.options.providerReferenceDescription ?? 'Use this provider\'s internal Sahih Muslim numbering instead of the canonical reference system.'})
        .addToggle(t=>t.setValue(this.useProviderReference).onChange(v=>{this.useProviderReference=v;})); }
    const referenceSetting=createSetting(this.contentEl,'Reference'); referenceSetting.settingEl.addClass('qhf-reference-input-setting');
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
const SURAH_CHOICES:{number:number;name:string}[]=SURAH_NAMES.map((name,index)=>({number:index+1,name}));
const SURAH_LABELS=new Map<number,string>(SURAH_CHOICES.map(item=>[item.number,`${String(item.number).padStart(3,'0')} ${item.name}`]));
const SURAH_NORMALIZED=new Map<number,string>(SURAH_CHOICES.map(item=>[item.number,normalizeChoiceText(surahSearchText(item.number))]));
export class QuranSurahModal extends ListNavigableSuggestModal<{number:number;name:string}> {
  constructor(app:App, private readonly onChoose:(surah:number)=>void|Promise<void>){ super(app); this.setPlaceholder('Search surah…'); }
  override getItems(){return SURAH_CHOICES;}
  override getItemText(item:{number:number;name:string}){return SURAH_LABELS.get(item.number) ?? `${String(item.number).padStart(3,'0')} ${item.name}`;}
  override getSuggestions(query:string):FuzzyMatch<{number:number;name:string}>[]{
    return searchableSuggestions(this.getItems(),query,item=>this.getItemText(item),item=>SURAH_NORMALIZED.get(item.number) ?? normalizeChoiceText(this.getItemText(item))); }
  override onChooseItem(item:{number:number;name:string}){this.close();void this.onChoose(item.number);}
}
export class CollectionModal extends ListNavigableSuggestModal<CollectionDefinition> {
  private sortedItems?:CollectionDefinition[];
  private readonly itemTexts=new Map<string,string>();
  private readonly normalizedTexts=new Map<string,string>();
  private offlineCollectionIds:ReadonlySet<string>;
  constructor(app:App, private readonly collections:CollectionDefinition[], private readonly onChoose:(collection:CollectionDefinition)=>void, offlineCollectionIds:ReadonlySet<string>=new Set()){
    super(app); this.offlineCollectionIds=offlineCollectionIds; this.setPlaceholder('Search collection…'); }
  /** Update installed markers after the modal is already visible. */
  updateOfflineCollectionIds(ids:ReadonlySet<string>):void{
    this.offlineCollectionIds=ids; this.itemTexts.clear(); this.normalizedTexts.clear();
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
  private normalizedText(item:CollectionDefinition):string{
    const cached=this.normalizedTexts.get(item.id);
    if(cached!==undefined) return cached; const normalized=normalizeChoiceText(`${this.getItemText(item)} ${hadithCollectionSearchText(item)}`); this.normalizedTexts.set(item.id,normalized); return normalized; }
  override getSuggestions(query:string):FuzzyMatch<CollectionDefinition>[]{
    return searchableSuggestions(this.getItems(),query,item=>this.getItemText(item),item=>this.normalizedText(item)); }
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
  constructor(
    app:App, private readonly initial:OutputOptions, private readonly capabilities:{
      arabic:boolean;english:boolean;grading:boolean;quran?:boolean;quranFootnotes?:boolean;tafsir?:boolean;
      traditionalHadithTerms?:boolean;translationLanguage?:string;debugMode?:boolean; selectedTranslation?:()=>string|undefined|Promise<string|undefined>;
      selectedTafsir?:()=>string|undefined|Promise<string|undefined>;
    }, private readonly onSubmit:(options:OutputOptions,onProgress:FetchProgressReporter)=>void|Promise<void>,
    private readonly onBack?:()=>void, ){super(app);}
  override onOpen(){
    this.prepare('Output options'); const opts:OutputOptions={...this.initial};
    const make=(name:'arabic'|'english'|'grading'|'link'|'quranFootnotes'|'tafsir'|'debugText',label:string,enabled:boolean,description?:string)=>{
      const setting=createSetting(this.contentEl,label,description?{desc:description}:{});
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
      if(fetching)return; fetching=true; submit.disabled=true; submit.setAttribute('aria-busy','true'); setPhase('fetching');
      try{ await this.onSubmit(opts,setPhase); }
      finally{
        if(submit.isConnected){
          submit.disabled=false; submit.removeAttribute('aria-busy'); submit.empty(); setButtonIcon(submit,'download'); submit.createSpan({text:'Fetch'}); status.empty(); this.close(); }
      }
    }; submit.onclick=()=>{void submitOptions();};
    this.contentEl.addEventListener('keydown',e=>{
      if(e.key==='Enter'&&isEnterSubmitTarget(e)){ e.preventDefault(); e.stopPropagation(); void submitOptions(); }
    },true); window.setTimeout(()=>submit.focus(),0); }
}
export interface AllInOneProviderOption { id:string; name:string; }
export interface AllInOneProviderState {
  collections?:CollectionDefinition[]; hadithArabicAvailable?:boolean; hadithGradingAvailable?:boolean;
  providerReferenceAvailable?:boolean; providerReferenceDefault?:boolean; quranFootnotesAvailable?:boolean; }
export interface AllInOneOptions {
  quranOptions:OutputOptions; hadithOptions:OutputOptions; collections:CollectionDefinition[];
  hadithArabicAvailable:boolean; hadithGradingAvailable:boolean; providerReferenceAvailable:boolean;
  providerReferenceDefault:boolean; quranProviders:AllInOneProviderOption[]; hadithProviders:AllInOneProviderOption[];
  tafsirProviders:AllInOneProviderOption[]; quranProvider:string; hadithProvider:string;
  quranLanguage?:string; hadithLanguage?:string; tafsirProvider:string; tafsirId:string; tafsirLanguage:string;
  quranFootnotesAvailable:boolean; debugMode:boolean; initialTab:'quran'|'hadith'; initialSurah?:number; initialAyah?:string; initialBook?:string; initialReference?:string;
  onSaveState?:(state:{tab:'quran'|'hadith';surah:number;ayah:string;book:string;reference:string})=>void|Promise<void>;
  onProviderChange?:(kind:'quran'|'hadith',id:string)=>Promise<AllInOneProviderState>;
  onTafsirProviderChange?:(id:string)=>void|Promise<{tafsirId:string;tafsirLanguage:string}|void>; onTafsirChange?:(id:string,language:string)=>void|Promise<void>;
  listTafsirs?:(providerId:string,signal:AbortSignal)=>Promise<TafsirDefinition[]>; onFetchQuran:(reference:QuranReference,options:OutputOptions)=>void|Promise<void>;
  onFetchHadith:(collection:CollectionDefinition,references:HadithReference[],options:OutputOptions,useProviderReference:boolean)=>void|Promise<void>; onCancel:()=>void; }
/** One tabbed dialog for both Quran and Hadith fetching. */
export class AllInOneModal extends PluginModal {
  private tab:'quran'|'hadith'; private readonly quranOptions:OutputOptions; private readonly hadithOptions:OutputOptions;
  private collections:CollectionDefinition[]; private hadithArabicAvailable:boolean; private hadithGradingAvailable:boolean;
  private providerReferenceAvailable:boolean; private providerReferenceDefault:boolean;
  private quranProvider:string; private hadithProvider:string; private tafsirProvider:string; private tafsirId:string; private tafsirLanguage:string;
  private tafsirLanguageToken=0; private quranProviderToken=0; private hadithProviderToken=0; private tafsirProviderToken=0;
  private quranFootnotesAvailable:boolean; private debugMode:boolean;
  private quranPane!:HTMLElement; private hadithPane!:HTMLElement; private surahSelect!:HTMLSelectElement; private ayahInput!:HTMLInputElement;
  private collectionSelect!:HTMLSelectElement; private referenceInput!:HTMLInputElement;
  private readonly providerReference:ProviderReferenceState={toggle:false,userChanged:false}; private errorEl!:HTMLElement;
  constructor(app:App,private readonly config:AllInOneOptions){
    super(app); this.tab=config.initialTab; this.quranOptions={...config.quranOptions}; this.hadithOptions={...config.hadithOptions}; this.collections=config.collections;
    this.hadithArabicAvailable=config.hadithArabicAvailable; this.hadithGradingAvailable=config.hadithGradingAvailable;
    this.providerReferenceAvailable=config.providerReferenceAvailable; this.providerReferenceDefault=config.providerReferenceDefault;
    this.quranProvider=config.quranProvider; this.hadithProvider=config.hadithProvider;
    this.tafsirProvider=config.tafsirProvider; this.tafsirId=config.tafsirId; this.tafsirLanguage=config.tafsirLanguage;
    this.quranFootnotesAvailable=config.quranFootnotesAvailable; this.debugMode=config.debugMode; }
  override onOpen():void{
    this.prepare('All-in-one fetcher'); this.modalEl.addClass('qhf-all-in-one-modal');
    const tabs=this.contentEl.createDiv({cls:'qhf-tabs'}); const quranTab=createButton(tabs,'Quran','book-open',undefined,{cls:'qhf-tab'});
    const hadithTab=createButton(tabs,'Hadith','library',undefined,{cls:'qhf-tab'}); this.quranPane=this.contentEl.createDiv({cls:'qhf-tab-pane'});
    this.hadithPane=this.contentEl.createDiv({cls:'qhf-tab-pane'}); this.renderQuranPane(); this.renderHadithPane();
    const syncTabs=()=>{
      quranTab.toggleClass('qhf-tab-active',this.tab==='quran'); hadithTab.toggleClass('qhf-tab-active',this.tab==='hadith');
      this.quranPane.toggleClass('qhf-tab-pane-hidden',this.tab!=='quran'); this.hadithPane.toggleClass('qhf-tab-pane-hidden',this.tab!=='hadith');
    }; quranTab.onclick=()=>{this.tab='quran';syncTabs();}; hadithTab.onclick=()=>{this.tab='hadith';syncTabs();}; syncTabs();
    this.errorEl=this.contentEl.createDiv({cls:'qhf-input-error'}); const row=modalActions(this.contentEl);
    createButton(row,'Cancel','x',()=>{this.close();this.config.onCancel();}); const submit=createButton(row,'Fetch','download',undefined,{cta:true});
    submit.onclick=()=>{void this.submit(submit);};
    this.contentEl.addEventListener('keydown',event=>{
      if(event.key==='Enter'&&isEnterSubmitTarget(event)){event.preventDefault();event.stopPropagation();void this.submit(submit);}
    },true); window.setTimeout(()=>submit.focus(),0); }
  private renderQuranPane():void{
    const elements=buildQuranPane({
      pane:this.quranPane, options:this.quranOptions, providers:this.config.quranProviders, providerId:this.quranProvider,
      tafsirProviders:this.config.tafsirProviders, tafsirProviderId:this.tafsirProvider, language:this.config.quranLanguage ?? 'en',
      footnotesSupported:this.quranFootnotesAvailable, debugMode:this.debugMode, initialSurah:this.surahSelect?.value ?? String(this.config.initialSurah ?? 1),
      initialAyah:this.ayahInput?.value ?? this.config.initialAyah ?? '1', persist:()=>{}, onProviderChange:value=>{void this.changeProvider('quran',value);},
      onTafsirProviderChange:value=>{void this.changeTafsirProvider(value);}, loadTafsirOptions:(book,language)=>{void this.loadTafsirOptions(book,language);},
    }); this.surahSelect=elements.surahSelect; this.ayahInput=elements.ayahInput; }
  private renderHadithPane():void{
    const elements=buildHadithPane({
      pane:this.hadithPane, options:this.hadithOptions, providers:this.config.hadithProviders, providerId:this.hadithProvider, language:this.config.hadithLanguage ?? 'en',
      initialBook:this.collectionSelect?.value ?? this.config.initialBook, initialReference:this.referenceInput?.value ?? this.config.initialReference ?? '1',
      collections:this.collections,
      capabilities:{arabic:this.hadithArabicAvailable,grading:this.hadithGradingAvailable,providerReference:this.providerReferenceAvailable,providerReferenceDefault:this.providerReferenceDefault},
      providerReference:this.providerReference, resetProviderReferenceUserChanged:false, providerReferenceDefault:()=>this.providerReferenceDefault,
      debugMode:this.debugMode, persist:()=>{}, onProviderChange:value=>{void this.changeProvider('hadith',value);},
    }); this.collectionSelect=elements.collectionSelect!; this.referenceInput=elements.referenceInput!; }
  private async changeTafsirProvider(id:string):Promise<void>{
    const token=++this.tafsirProviderToken; this.errorEl?.empty();
    try{
      const selection=await this.config.onTafsirProviderChange?.(id);
      if(token!==this.tafsirProviderToken) return; this.tafsirProvider=id;
      if(selection){ this.tafsirId=selection.tafsirId; this.tafsirLanguage=selection.tafsirLanguage; }
      this.renderQuranPane();
    }catch(error){
      if(token!==this.tafsirProviderToken) return; this.errorEl?.setText(errorText(error,'Could not change the Tafsir provider.')); }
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
    this.errorEl?.empty();
    try{ await this.config.onTafsirChange?.(id,language); this.tafsirId=id; this.tafsirLanguage=language; }
    catch(error){ this.errorEl?.setText(errorText(error,'Could not change the Tafsir language.')); }
  }
  private async changeProvider(kind:'quran'|'hadith',id:string):Promise<void>{
    const token=kind==='quran' ? ++this.quranProviderToken : ++this.hadithProviderToken; const current=()=>kind==='quran' ? this.quranProviderToken : this.hadithProviderToken;
    try{
      const state=await this.config.onProviderChange?.(kind,id);
      if(token!==current()) return;
      if(state?.collections) this.collections=state.collections;
      if(typeof state?.hadithArabicAvailable==='boolean') this.hadithArabicAvailable=state.hadithArabicAvailable;
      if(typeof state?.hadithGradingAvailable==='boolean') this.hadithGradingAvailable=state.hadithGradingAvailable;
      if(typeof state?.providerReferenceAvailable==='boolean') this.providerReferenceAvailable=state.providerReferenceAvailable;
      if(typeof state?.providerReferenceDefault==='boolean') this.providerReferenceDefault=state.providerReferenceDefault;
      if(typeof state?.quranFootnotesAvailable==='boolean') this.quranFootnotesAvailable=state.quranFootnotesAvailable;
      if(kind==='quran'){
        this.quranProvider=id;
        if(!this.quranFootnotesAvailable) this.quranOptions.quranFootnotes=false; this.renderQuranPane();
      }else{ this.hadithProvider=id; this.renderHadithPane(); }
    }catch(error){
      if(token!==current()) return; this.errorEl?.setText(errorText(error,'Could not change the provider.')); }
  }
  private async submit(button:HTMLButtonElement):Promise<void>{
    this.errorEl.empty(); button.disabled=true;
    try{
      if(this.tab==='quran'){
        const reference=parseQuranReference(`${this.surahSelect.value}:${normalizeRangeInput(this.ayahInput.value)}`);
        if(!reference){this.errorEl.setText('Enter a valid Ayah number or range.');return;}
        await this.config.onSaveState?.({tab:'quran',surah:Number(this.surahSelect.value),ayah:this.ayahInput.value,book:this.collectionSelect?.value ?? '',reference:this.referenceInput?.value ?? '1'});
        await this.config.onFetchQuran(reference,this.quranOptions);
      }else{
        const collection=this.collections.find(item=>item.id===this.collectionSelect.value);
        if(!collection){this.errorEl.setText('Select a Hadith book.');return;}
        const references=parseHadithReferences(`${collection.id}:${normalizeRangeInput(this.referenceInput.value).toLowerCase()}`)?.map(reference=>this.providerReference.toggle ? {...reference,referenceSystem:'provider' as const} : reference);
        if(!references){this.errorEl.setText('Enter a valid Hadith reference or range.');return;}
        await this.config.onSaveState?.({tab:'hadith',surah:Number(this.surahSelect?.value ?? 1),ayah:this.ayahInput?.value ?? '1',book:collection.id,reference:this.referenceInput.value});
        await this.config.onFetchHadith(collection,references,this.hadithOptions,this.providerReference.toggle); }
      this.close();
    }catch(error){ this.errorEl.setText(errorText(error,'Could not fetch the selected reference.')); }
    finally{ button.disabled=false; }
  }
  override onClose():void{ this.modalEl.removeClass('qhf-all-in-one-modal'); super.onClose(); }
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
    const draft:ReplacementRule={...this.rule}; addText(this.contentEl,'Title',draft.title,v=>{draft.title=v;},{desc:'Name shown in Text Conversion settings.'});
    addTextArea(this.contentEl,'Description',draft.description,v=>{draft.description=v;},{desc:'Optional description.',rows:2});
    addText(this.contentEl,'Preconversion',draft.from,v=>{draft.from=v;updateValidation();},{desc:'Whole words only; matching is case-insensitive.'});
    addText(this.contentEl,'Postconversion',draft.to,v=>{draft.to=v;updateValidation();}); addToggle(this.contentEl,'Enabled',draft.enabled,v=>{draft.enabled=v;});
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
}
/** A destination that can display fetched Markdown and update its navigation. */
export interface PreviewTarget {
  setMarkdown(markdown:string):void;
  /** Optional incremental path for multi-section previews (streamed Hadith). */
  setSections?(sections:readonly string[]):void; setNavigation(navigation:PreviewNavigation):void; open?():void; }
type PreviewScrollable = HTMLTextAreaElement|HTMLElement;
type PreviewScrollDirection = 'previous'|'next';
interface PreviewTouchGesture {
  identifier:number; startX:number; startY:number; lastY:number;
  startAtTop:boolean; startAtBottom:boolean;
  armed:PreviewScrollDirection|null; armY:number; ready:PreviewScrollDirection|null; horizontal:boolean;
}
function previewScrollAtBottom(element:PreviewScrollable):boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= 4;
}
export class PreviewModal extends PluginModal implements PreviewTarget {
  private preview?:PreviewElements; private renderedView=true; private pendingScroll:'top'|'bottom'|null=null; private viewGeneration=0;
  private renderComponent=new Component(); private sectionEls:HTMLElement[]=[]; private sectionValues:string[]=[];
  private sectionComponents:Component[]=[]; private sectionChains:Promise<void>[]=[]; private sectionsMode=false;
  private sectionsReady=false; private lastSectionJoined=''; private renderGeneration=0; private markdown:string;
  private navigation:PreviewNavigation={}; private currentReference='';
  private touchGesture:PreviewTouchGesture|null=null;
  private readonly renderQueue=new CoalescingRenderQueue(
    ()=>this.renderMarkdown().then(()=>this.applyPendingScroll()), error=>console.warn('[Quran Hadith Fetcher] Preview render failed.',error),150);
  constructor(app:App, markdown:string, private readonly onInsert:(markdown:string)=>void, private readonly copyBehavior:CopyBehavior='default', onBack?:()=>void, onPrevious?:()=>void, onNext?:()=>void, onDecreaseRange?:()=>void, onIncreaseRange?:()=>void, onGoTo?:(reference:string)=>void){
    super(app); this.markdown=markdown; this.navigation={onBack,onPrevious,onNext,onDecreaseRange,onIncreaseRange,onGoTo}; }
  setMarkdown(markdown:string):void{
    if(markdown===this.markdown){ if(this.preview) this.preview.textarea.value=markdown; return; }
    this.markdown=markdown; this.lastSectionJoined=markdown; this.clearSectionState();
    if(this.preview) this.preview.textarea.value=markdown;
    if(this.renderedView){
      this.sectionsReady=false; void this.renderQueue.request().then(()=>{ if(this.markdown===markdown) this.sectionsReady=true; });
    }else this.applyPendingScroll(); }
  /** Incremental path for streamed results: render only sections whose text changed. */
  setSections(sections:readonly string[]):void{
    if(!this.preview) return; const parts=[...sections]; const joined=parts.filter(Boolean).join('\n\n'); const edited=this.lastSectionJoined!==this.markdown;
    this.markdown=joined; this.preview.textarea.value=joined; this.lastSectionJoined=joined;
    if(edited||!this.renderedView||!this.preview.renderedEl||!this.sectionsReady){
      this.clearSectionState(); this.sectionsReady=false;
      if(this.renderedView) void this.renderQueue.request().then(()=>{ if(this.markdown===joined) this.sectionsReady=true; }); return; }
    if(!this.sectionsMode){ this.preview.renderedEl.empty(); this.sectionsMode=true; }
    this.syncSections(parts); }
  private clearSectionState():void{
    for(const component of this.sectionComponents) component.unload();
    this.sectionEls=[]; this.sectionValues=[]; this.sectionComponents=[]; this.sectionChains=[]; this.sectionsMode=false; }
  private syncSections(parts:readonly string[]):void{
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
      if(this.sectionValues[index]!==markdown) return; const element=this.sectionEls[index];
      if(!element) return; element.empty(); const previous=this.sectionComponents[index];
      if(!markdown){ previous?.unload(); this.sectionComponents[index]=new Component(); return; }
      const component=new Component(); component.load(); this.sectionComponents[index]=component; await MarkdownRenderer.render(this.app,markdown,element,'',component);
      if(this.sectionComponents[index]!==component) component.unload(); else previous?.unload();
    };
    this.sectionChains[index]=(this.sectionChains[index]??Promise.resolve()).then(run)
      .catch(error=>console.warn('[Quran Hadith Fetcher] Preview section render failed.',error)); }
  private async renderMarkdown():Promise<void>{
    if(!this.preview || !this.renderedView) return;
    // The textarea is the editable source of truth; read it at render time.
    if(this.preview.textarea) this.markdown=this.preview.textarea.value; const markdown=this.markdown;
    const generation=++this.renderGeneration; this.clearSectionState(); this.preview.renderedEl.empty();
    // Rotate the component so repeated renders do not accumulate Markdown children.
    const previous=this.renderComponent; this.renderComponent=new Component(); this.renderComponent.load();
    await MarkdownRenderer.render(this.app,markdown,this.preview.renderedEl,'',this.renderComponent); previous.unload();
    if(generation!==this.renderGeneration) return; }
  private async setRenderedView(value:boolean):Promise<void>{
    const ratio=this.capturePreviewRatio(); const generation=++this.viewGeneration; this.renderedView=value; this.preview?.textarea.toggleClass('qhf-hidden',value);
    this.preview?.renderedEl.toggleClass('qhf-hidden',!value);
    if(value){
      this.sectionsReady=false; const markdown=this.markdown; await this.renderQueue.request();
      if(this.markdown===markdown) this.sectionsReady=true;
    }else this.sectionsReady=false; this.restorePreviewRatio(ratio,generation); }
  private applyPendingScroll():void{
    const position=this.pendingScroll;
    if(!position) return; this.pendingScroll=null;
    window.requestAnimationFrame(()=>{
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
      if(generation!==this.viewGeneration) return; const target=this.currentScrollElement();
      if(target) target.scrollTop=scrollTopForRatio(ratio,target.scrollHeight,target.clientHeight);
    }); }
  setNavigation(navigation:PreviewNavigation):void{
    this.navigation={...navigation}; this.currentReference=navigation.currentReference ?? '';
    if(this.preview) this.preview.goToInput.value=this.currentReference; this.syncNavigation(); }
  private contextTargetElement(event:MouseEvent):Element|null {
    const target=event.targetNode ?? event.target;
    if(!target) return null;
    if(typeof (target as Element).closest==='function') return target as Element;
    return (target as Node).parentElement ?? null;
  }
  private previewLinkAtEvent(event:MouseEvent):PreviewLink|undefined {
    if(this.renderedView && this.preview){
      const anchor=this.contextTargetElement(event)?.closest<HTMLAnchorElement>('a[href]');
      const href=anchor?.getAttribute('href')?.trim();
      if(anchor && href && href!=='#' && !href.toLowerCase().startsWith('javascript:')) return {label:anchor.textContent?.trim() || href,url:href};
      return undefined;
    }
    const textarea=this.preview?.textarea;
    return textarea ? findPreviewLinkAt(textarea.value,textarea.selectionStart) : undefined;
  }
  private previewCalloutAtEvent(event:MouseEvent,markdown:string):string|undefined {
    if(this.renderedView && this.preview){
      const rendered=this.preview.renderedEl, callout=this.contextTargetElement(event)?.closest<HTMLElement>('.callout');
      if(!callout || !rendered.contains(callout)) return undefined;
      let top=callout;
      for(;;){
        const parent=top.parentElement?.closest<HTMLElement>('.callout');
        if(!parent || !rendered.contains(parent)) break;
        top=parent;
      }
      const topLevel=Array.from(rendered.querySelectorAll<HTMLElement>('.callout')).filter(element=>{
        const parent=element.parentElement?.closest<HTMLElement>('.callout');
        return !parent || !rendered.contains(parent);
      });
      const index=topLevel.indexOf(top);
      return index>=0 ? collectTopLevelCalloutBlocks(markdown)[index]?.markdown : undefined;
    }
    const textarea=this.preview?.textarea;
    return textarea ? topLevelCalloutAt(markdown,textarea.selectionStart)?.markdown : undefined;
  }
  private async copyText(text:string,message:string):Promise<void>{
    try{
      if(!navigator.clipboard?.writeText) throw new Error('Clipboard copy is unavailable.');
      await navigator.clipboard.writeText(text); new Notice(message);
    }catch{ new Notice('Could not copy to clipboard.'); }
  }
  private readonly handlePreviewContextMenu=(event:MouseEvent):void=>{
    event.preventDefault(); event.stopPropagation();
    const markdown=this.preview?.textarea.value ?? this.markdown;
    const link=this.previewLinkAtEvent(event);
    const callout=link ? undefined : this.previewCalloutAtEvent(event,markdown);
    const menu=new Menu();
    if(link) menu.addItem(item=>item.setTitle(previewLinkMenuLabel(link)).setIcon('copy').onClick(()=>{void this.copyText(link.url,'Link copied to clipboard.');}));
    else if(callout!==undefined) menu.addItem(item=>item.setTitle('Copy callout').setIcon('copy').onClick(()=>{void this.copyText(callout,'Callout copied to clipboard.');}));
    else menu.addItem(item=>item.setTitle('Copy').setIcon('copy').onClick(()=>{void this.copyText(markdown,'Copied to clipboard.');}));
    const nav=this.navigation;
    const commands:Array<{title:string;icon?:IconName;onClick?:()=>void}>=[];
    if(nav.rangeMode){
      commands.push(
        {title:'Decrement Start',icon:'minus',onClick:nav.onDecrementStart ? ()=>{this.pendingScroll='top';nav.onDecrementStart?.();} : undefined},
        {title:'Increment Start',icon:'plus',onClick:nav.onIncrementStart ? ()=>{this.pendingScroll='top';nav.onIncrementStart?.();} : undefined},
        {title:'Decrement End',icon:'minus',onClick:nav.onDecrementEnd ? ()=>{this.pendingScroll='bottom';nav.onDecrementEnd?.();} : undefined},
        {title:'Increment End',icon:'plus',onClick:nav.onIncrementEnd ? ()=>{this.pendingScroll='bottom';nav.onIncrementEnd?.();} : undefined},
      );
    }else{
      if(nav.onPrevious) commands.push({title:'Previous',icon:'chevron-left',onClick:()=>{this.pendingScroll='bottom';nav.onPrevious?.();}});
      if(nav.onNext) commands.push({title:'Next',icon:'chevron-right',onClick:()=>{this.pendingScroll='top';nav.onNext?.();}});
    }
    const activeCommands=commands.filter(command=>command.onClick);
    const toggles=nav.optionToggles ?? [], hasToggles=Boolean(nav.onToggleOption && toggles.length);
    if(activeCommands.length || hasToggles) menu.addSeparator();
    for(const command of commands){
      if(!command.onClick){ if(nav.rangeMode) menu.addItem(item=>item.setTitle(command.title).setDisabled(true)); continue; }
      menu.addItem(item=>{ item.setTitle(command.title); if(command.icon) item.setIcon(command.icon); item.onClick(command.onClick!); });
    }
    if(hasToggles){
      if(activeCommands.length || commands.length) menu.addSeparator();
      for(const toggle of toggles) menu.addItem(item=>item.setTitle(toggle.label).setChecked(toggle.checked).onClick(()=>{void nav.onToggleOption?.(toggle.key,!toggle.checked);}));
    }
    menu.showAtMouseEvent(event);
  };
  private previewScrollable(target:EventTarget|null):PreviewScrollable|null {
    if(target===this.preview?.textarea || target===this.preview?.renderedEl) return target as PreviewScrollable;
    return null;
  }
  private scrollGestureAllowed(direction:PreviewScrollDirection):boolean {
    const enabled=this.navigation.scrollGestures?.();
    return direction==='previous' ? enabled?.top===true : enabled?.bottom===true;
  }
  private previousScrollAction():(()=>void)|undefined {
    const nav=this.navigation;
    if(!nav.rangeMode) return nav.onPrevious;
    return nav.scrollGestures?.().maintainRange && nav.onShiftPrevious ? nav.onShiftPrevious : nav.onDecrementStart;
  }
  private nextScrollAction():(()=>void)|undefined {
    const nav=this.navigation;
    if(!nav.rangeMode) return nav.onNext;
    return nav.scrollGestures?.().maintainRange && nav.onShiftNext ? nav.onShiftNext : nav.onIncrementEnd;
  }
  private runScrollNavigation(direction:PreviewScrollDirection):void {
    if(!this.scrollGestureAllowed(direction)) return;
    if(direction==='previous'){
      const action=this.previousScrollAction(); if(!action) return;
      this.pendingScroll='top'; action();
    }else{
      const action=this.nextScrollAction(); if(!action) return;
      this.pendingScroll='bottom'; action();
    }
  }
  private readonly handlePreviewWheel=(event:WheelEvent):void=>{
    const target=this.previewScrollable(event.currentTarget); if(!target || event.deltaY===0) return;
    // One wheel event corresponds to one physical scroll action. The OS line-count
    // setting (for example 10 lines per notch) changes how far that action scrolls,
    // not how many fetches it should trigger.
    if(event.deltaY<0 && target.scrollTop<=1 && this.scrollGestureAllowed('previous') && this.previousScrollAction()){
      event.preventDefault(); this.runScrollNavigation('previous');
    }else if(event.deltaY>0 && previewScrollAtBottom(target) && this.scrollGestureAllowed('next') && this.nextScrollAction()){
      event.preventDefault(); this.runScrollNavigation('next');
    }
  };
  private readonly handlePreviewTouchStart=(event:TouchEvent):void=>{
    const enabled=this.navigation.scrollGestures?.();
    if((!enabled?.top && !enabled?.bottom) || event.touches.length!==1){ this.touchGesture=null; return; }
    const touch=event.touches[0]!, target=this.previewScrollable(event.currentTarget); if(!target){ this.touchGesture=null; return; }
    this.touchGesture={ identifier:touch.identifier, startX:touch.clientX, startY:touch.clientY, lastY:touch.clientY,
      startAtTop:target.scrollTop<=1, startAtBottom:previewScrollAtBottom(target), armed:null, armY:touch.clientY, ready:null, horizontal:false };
  };
  private readonly handlePreviewTouchMove=(event:TouchEvent):void=>{
    const gesture=this.touchGesture; if(!gesture) return;
    const touch=Array.from(event.touches).find(item=>item.identifier===gesture.identifier); if(!touch) return;
    const target=this.previewScrollable(event.currentTarget); if(!target) return;
    const dx=touch.clientX-gesture.startX, dy=touch.clientY-gesture.startY;
    if(!gesture.horizontal && Math.abs(dx)>12 && Math.abs(dx)>Math.abs(dy)){ gesture.horizontal=true; gesture.armed=null; gesture.ready=null; return; }
    if(gesture.horizontal) return;
    const atTop=target.scrollTop<=1, atBottom=previewScrollAtBottom(target);
    if(!atTop) gesture.startAtTop=false;
    if(!atBottom) gesture.startAtBottom=false;
    const step=touch.clientY-gesture.lastY; gesture.lastY=touch.clientY;
    const direction:PreviewScrollDirection|null=step>0?'previous':step<0?'next':null;
    let armed:PreviewScrollDirection|null=null;
    if(direction==='previous' && atTop && this.scrollGestureAllowed('previous') && this.previousScrollAction()) armed='previous';
    else if(direction==='next' && atBottom && this.scrollGestureAllowed('next') && this.nextScrollAction()) armed='next';
    if(!armed){
      if(gesture.armed && (direction!==gesture.armed || (gesture.armed==='previous' ? !atTop : !atBottom))){ gesture.armed=null; gesture.ready=null; }
      return;
    }
    if(gesture.armed!==armed){
      gesture.armed=armed;
      gesture.armY=(armed==='previous' ? gesture.startAtTop : gesture.startAtBottom) ? gesture.startY : touch.clientY;
      gesture.ready=null;
    }
    const distance=armed==='previous' ? touch.clientY-gesture.armY : gesture.armY-touch.clientY;
    if(distance<=0){ gesture.armY=touch.clientY; gesture.ready=null; return; }
    if(event.cancelable) event.preventDefault();
    gesture.ready=distance>=48 ? armed : null;
  };
  private readonly handlePreviewTouchEnd=(event:TouchEvent):void=>{
    const gesture=this.touchGesture; if(!gesture) return;
    const ended=event.type==='touchend' && Array.from(event.changedTouches).some(touch=>touch.identifier===gesture.identifier);
    if(event.type==='touchcancel' || ended || !Array.from(event.touches).some(touch=>touch.identifier===gesture.identifier)){
      this.touchGesture=null;
      if(ended && gesture.ready) this.runScrollNavigation(gesture.ready);
    }
  };
  private clearPreviewGestures():void{
    this.touchGesture=null;
    const preview=this.preview; if(!preview) return;
    for(const element of [preview.textarea,preview.renderedEl]){
      element.removeEventListener('wheel',this.handlePreviewWheel);
      element.removeEventListener('touchstart',this.handlePreviewTouchStart);
      element.removeEventListener('touchmove',this.handlePreviewTouchMove);
      element.removeEventListener('touchend',this.handlePreviewTouchEnd);
      element.removeEventListener('touchcancel',this.handlePreviewTouchEnd);
    }
  }
  private syncNavigation():void{ if(this.preview) syncPreviewNavigation(this.preview,this.navigation,false); }
  override onOpen():void{
    this.prepare('Preview'); this.renderComponent.load(); this.modalEl.addClass('qhf-preview-modal'); const toggleRow=this.contentEl.createDiv({cls:'qhf-preview-toggle-row'});
    createRenderedViewToggle(toggleRow,this.renderedView,value=>{void this.setRenderedView(value);});
    const copyText=async(clean:boolean,closeAfterCopy:boolean):Promise<void>=>{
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
        this.markdown=textarea.value; this.sectionsReady=false;
        if(this.renderedView){
          const value=this.markdown; void this.renderQueue.request().then(()=>{ if(this.markdown===value) this.sectionsReady=true; }); }
      }, handlers:{
        onGoTo:value=>{ if(!this.navigation.onGoTo) return; this.pendingScroll='top'; this.navigation.onGoTo(value); },
        onPrevious:()=>{ if(!this.navigation.onPrevious) return; this.pendingScroll='bottom'; this.navigation.onPrevious(); },
        onNext:()=>{ if(!this.navigation.onNext) return; this.pendingScroll='top'; this.navigation.onNext(); }, onDecreaseRange:()=>{this.navigation.onDecreaseRange?.();},
        onIncreaseRange:()=>{this.navigation.onIncreaseRange?.();}, getShiftPrevious:()=>this.navigation.onShiftPrevious ? ()=>{this.pendingScroll='top';this.navigation.onShiftPrevious?.();} : undefined,
        getShiftNext:()=>this.navigation.onShiftNext ? ()=>{this.pendingScroll='bottom';this.navigation.onShiftNext?.();} : undefined,
        getDecreaseBy5:()=>this.navigation.onDecreaseRangeBy5 ? ()=>{this.navigation.onDecreaseRangeBy5?.();} : undefined,
        getIncreaseBy5:()=>this.navigation.onIncreaseRangeBy5 ? ()=>{this.navigation.onIncreaseRangeBy5?.();} : undefined,
        onBack:this.navigation.onBack ? ()=>{this.close();this.navigation.onBack?.();} : undefined, onCopy:action=>{void copyText(action.clean,!action.fromContextMenu);},
        onInsert:()=>{ const value=this.preview?.textarea.value ?? ''; this.close(); this.onInsert(value); }, copyTitle, getCopyBehavior:()=>this.copyBehavior,
      }, }); this.preview=preview;
    preview.textarea.addEventListener('contextmenu',this.handlePreviewContextMenu); preview.renderedEl.addEventListener('contextmenu',this.handlePreviewContextMenu);
    for(const element of [preview.textarea,preview.renderedEl]){
      element.addEventListener('wheel',this.handlePreviewWheel,{passive:false});
      element.addEventListener('touchstart',this.handlePreviewTouchStart,{passive:true});
      element.addEventListener('touchmove',this.handlePreviewTouchMove,{passive:false});
      element.addEventListener('touchend',this.handlePreviewTouchEnd,{passive:true});
      element.addEventListener('touchcancel',this.handlePreviewTouchEnd,{passive:true});
    }
    this.syncNavigation();
    if(this.renderedView) void this.setRenderedView(true);
    // Re-assert focus on the primary action after the modal has settled.
    const focusInsertButton=()=>{ preview.textarea.blur(); preview.insertButton.focus({preventScroll:true}); };
    window.requestAnimationFrame(()=>{ focusInsertButton(); window.requestAnimationFrame(focusInsertButton); }); window.setTimeout(focusInsertButton,50); }
  override onClose():void{
    this.clearPreviewGestures(); this.renderComponent.unload(); this.modalEl.removeClass('qhf-preview-modal'); super.onClose(); }
}
export interface OfflineCollectionPromptOptions {
  providerName:string; date:string; collectionLabel:string; allCount:number; onDownloadRequested:(signal:AbortSignal,onProgress:(message:string)=>void)=>Promise<void>;
  onDownloadAll:(signal:AbortSignal,onProgress:(message:string)=>void)=>Promise<void>; onComplete:()=>void; }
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
  private setStatus(message:string):void{ this.statusEl.setText(message); }
  private async run(download:()=>Promise<void>,initialStatus:string):Promise<void>{
    this.setStatus(initialStatus);
    for(const button of this.buttons)button.disabled=true;
    try{
      await download(); this.finished=true; this.close(); this.options.onComplete();
    }catch(error){
      if(this.controller.signal.aborted)return; this.setStatus(errorText(error,'The offline database could not be downloaded.'));
      for(const button of this.buttons)button.disabled=false; }
  }
  override onClose():void{ if(!this.finished)this.controller.abort(); super.onClose(); }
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
  onComplete:()=>void; onDisablePrompt:()=>void; }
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
    for(const button of this.buttons) button.disabled=true; this.progressEl.show(); this.statusEl.setText('Starting download…');
    try{
      await this.options.onDownload(this.controller.signal,progress=>{
        this.progressEl.value=progressPercent(progress); this.statusEl.setText(progressText(progress));
      }); this.finished=true; this.close(); this.options.onComplete();
    }catch(error){
      if(this.controller.signal.aborted) return; this.statusEl.setText(errorText(error,'The book could not be downloaded.'));
      new Notice('Download failed. Try changing the Hadith provider in settings.',10000);
      for(const button of this.buttons) button.disabled=false; }
  }
  override onClose():void{ if(!this.finished) this.controller.abort(); super.onClose(); }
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
export class ProviderOfflineFilesModal extends PluginModal {
  constructor(app:App, private readonly target:ProviderOfflineTarget){ super(app); }
  override onOpen():void {
    this.prepare('Downloaded/Missing Files'); this.contentEl.addClass('qhf-provider-offline-files');
    const {target}=this;
    if(target.kind==='tafsir' && target.selectionLabel) this.contentEl.createDiv({text:`Selected: ${target.selectionLabel}`,cls:'qhf-offline-description'});
    if(!target.providerHasDatasets && target.items.length===0){
      this.contentEl.createDiv({text:'No offline database is available for this provider.',cls:'qhf-offline-description'});
    } else if(target.items.length===0){
      const noun=target.kind==='hadith' ? 'Hadith catalog' : target.kind==='tafsir' ? 'Tafsir database' : 'Quran database';
      this.contentEl.createDiv({text:`No offline ${noun} is available for ${target.selectionLabel}.`,cls:'qhf-offline-description'});
    } else {
      const addSection=(heading:string,items:readonly ProviderOfflineTarget['items'][number][]):void=>{
        const section=this.contentEl.createDiv({cls:'qhf-provider-offline-files-section'});
        section.createEl('h4',{text:`${heading} (${items.length})`});
        if(!items.length){ section.createDiv({text:'None',cls:'qhf-offline-description'}); return; }
        const list=section.createEl('ul',{cls:'qhf-provider-offline-files-list'});
        for(const item of items){
          const entry=list.createEl('li',{text:item.label});
          if(heading==='Missing' && !item.definition) entry.createSpan({text:' — not available offline',cls:'qhf-offline-description'});
        }
      };
      addSection('Downloaded',target.installed);
      addSection('Missing',target.missing);
    }
    const row=modalActions(this.contentEl); createButton(row,'Close','x',()=>this.close());
  }
}
export class OfflineDatabaseModal extends PluginModal {
  private readonly states=new Map<string,InstalledOfflineDatabase>(); private readonly controllers=new Set<AbortController>(); private readonly installing=new Set<string>();
  private readonly providersWithDefinitions=new Set<string>(); private readonly searchText=new Map<string,string>(); private readonly providerNames=new Map<string,string>();
  private readonly providerLines=new Map<string,string>(); private readonly languageLabels=new Map<string,string>();
  private searchInput!:HTMLInputElement; private listEl!:HTMLElement; private statusEl!:HTMLElement;
  private definitions:OfflineDatabaseDefinition[]; private readonly sortedProviders:OfflineProviderSummary[];
  private selectedLanguage='all'; private languageSelect?:HTMLSelectElement; private languageSetting?:ReturnType<typeof createSetting>;
  private languageOptionsKey=''; private readonly initialLanguageWasInvalid:boolean; private searchTimer:number|null=null;
  private showDownloadedOnly=false; private showQuran=true; private showQuranTranslation=true; private showHadith=true; private showTafsir=true;
  private visibleLimit=OFFLINE_PAGE_SIZE; private renderKey=''; private catalogDefinitions:OfflineDatabaseDefinition[];
  private catalogSetting?:ReturnType<typeof createSetting>; private refreshButton?:HTMLButtonElement; private refreshing=false;
  private refreshController?:AbortController; private catalogProgressEl?:HTMLElement; private catalogProgressBar?:HTMLProgressElement;
  private catalogProgressDetail?:HTMLElement; private opened=false;
  constructor(
    app:App, definitions:OfflineDatabaseDefinition[], installed:InstalledOfflineDatabase[], providers:OfflineProviderSummary[],
    private readonly onInstall:(definition:OfflineDatabaseDefinition,signal:AbortSignal,onProgress:(progress:OfflineInstallProgress)=>void)=>Promise<InstalledOfflineDatabase>,
    private readonly onRemove:(databaseId:string)=>Promise<void>,
    private readonly onRefreshCatalog:(signal:AbortSignal,onProgress:(percent:number,detail:string)=>void)=>Promise<OfflineDatabaseDefinition[]>,
    private readonly catalogInfo:OfflineCatalogInfo={hasCache:false,stale:false}, private readonly initialLanguageFilter:string='all',
    private readonly onLanguageFilterChange:(language:string)=>void=()=>{}, ) {
    super(app); this.catalogDefinitions=definitions;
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
    this.opened=true; this.prepare('Offline databases'); this.catalogSetting=createSetting(this.contentEl,'Online catalog',{desc:this.catalogDescription()});
    this.catalogSetting.addButton(button=>{
      this.refreshButton=button.buttonEl; button.setButtonText('Refresh Catalog'); setButtonIcon(button.buttonEl,'refresh-cw'); button.onClick(()=>void this.refreshCatalog(false));
    }); this.catalogProgressEl=this.contentEl.createDiv({cls:'qhf-catalog-progress qhf-hidden'});
    this.catalogProgressBar=this.catalogProgressEl.createEl('progress',{cls:'qhf-offline-notice-progress'}); this.catalogProgressBar.max=100; this.catalogProgressBar.value=0;
    this.catalogProgressDetail=this.catalogProgressEl.createDiv({cls:'qhf-offline-description'}); const filterRow=this.contentEl.createDiv({cls:'qhf-offline-filters'});
    const filter=(label:string,icon:IconName,get:()=>boolean,set:(value:boolean)=>void)=>{
      this.createFilterButton(filterRow,label,()=>{set(!get());this.render();},get,icon);
    }; filter('Quran','book-open',()=>this.showQuran,v=>{this.showQuran=v;});
    filter('Quran Translation','languages',()=>this.showQuranTranslation,v=>{this.showQuranTranslation=v;}); filter('Hadith','library',()=>this.showHadith,v=>{this.showHadith=v;});
    filter('Tafsir','book',()=>this.showTafsir,v=>{this.showTafsir=v;});
    addToggle(this.contentEl,'Show only downloaded',this.showDownloadedOnly,value=>{ this.showDownloadedOnly=value; this.render(); });
    this.languageSetting=createSetting(this.contentEl,'Language');
    this.languageSetting.addDropdown(dropdown=>{
      this.languageSelect=dropdown.selectEl; this.syncLanguageOptions();
      dropdown.setValue(this.selectedLanguage).onChange(value=>{
        this.selectedLanguage=value; this.onLanguageFilterChange(value); this.render();
      });
    });
    const searchSetting=addText(this.contentEl,'Search','',()=>{},{
      placeholder:'Search provider, book, language, or author…', inputClass:'qhf-offline-search', onInput:input=>{ this.searchInput=input; input.oninput=()=>this.scheduleRender(); },
    }); searchSetting.settingEl.addClass('qhf-offline-search-item'); this.syncLanguageOptions();
    if(this.initialLanguageWasInvalid){
      new Notice(`The saved offline language filter "${this.initialLanguageFilter}" is not available; showing All.`); this.onLanguageFilterChange('all'); }
    this.statusEl=this.contentEl.createDiv({cls:'qhf-offline-status'}); this.listEl=this.contentEl.createDiv({cls:'qhf-offline-list'});
    this.render(); window.setTimeout(()=>this.searchInput.focus(),0);
    if(this.catalogInfo.hasCache && this.catalogInfo.stale){
      window.setTimeout(()=>{ if(this.opened) void this.refreshCatalog(true); },100); }
  }
  private catalogDescription():string {
    if(!this.catalogInfo.hasCache || this.catalogInfo.fetchedAt===undefined){
      return 'No catalog saved yet. Installed databases are shown below; use Refresh Catalog to fetch the newest download list.'; }
    const age=formatCatalogAge(this.catalogInfo.fetchedAt);
    if(this.catalogInfo.stale) return this.catalogInfo.refreshReason==='plugin-update'
      ? `Saved catalog from ${age}. The plugin was updated, so the catalog is being refreshed automatically in the background.`
      : `Saved catalog from ${age}. It is older than 30 days, so it is being refreshed in the background.`;
    return `Saved catalog from ${age}. It is reused for 30 days; refresh only when you want the newest editions.`; }
  private setCatalogStatus(text:string):void { this.catalogSetting?.setDesc(text); }
  private setCatalogProgress(percent:number,detail:string):void {
    this.catalogProgressEl?.removeClass('qhf-hidden');
    if(this.catalogProgressBar) this.catalogProgressBar.value=Math.max(0,Math.min(100,percent)); this.catalogProgressDetail?.setText(detail); }
  private restoreRefreshButton():void { if(this.refreshButton) setButtonIcon(this.refreshButton,'refresh-cw','Refresh Catalog'); }
  private async refreshCatalog(background:boolean):Promise<void> {
    if(this.refreshing) return; this.refreshing=true; const controller=new AbortController(); this.refreshController=controller; this.controllers.add(controller);
    if(this.refreshButton){ this.refreshButton.disabled=true; this.setLoadingButton(this.refreshButton,'Refreshing…'); }
    this.setCatalogStatus(background?'Refreshing the saved catalog in the background…':'Refreshing the catalog…'); this.setCatalogProgress(2,'Starting catalog refresh…');
    const entries=(count:number)=>`${count} entr${count===1?'y':'ies'}`;
    try {
      const definitions=await this.onRefreshCatalog(controller.signal,(percent,detail)=>this.setCatalogProgress(percent,detail));
      this.catalogDefinitions=definitions; this.rebuildDefinitionIndexes(); this.languageOptionsKey='';
      this.setCatalogProgress(100,`Catalog updated with ${entries(definitions.length)}.`); this.setCatalogStatus(`Catalog updated just now (${entries(definitions.length)}).`);
      if(this.opened) this.render();
      if(!background && this.opened) new Notice(`Offline catalog updated (${entries(definitions.length)}).`,5000);
    } catch(error) {
      if(controller.signal.aborted){
        this.setCatalogProgress(0,'Catalog refresh cancelled.'); this.setCatalogStatus('Catalog refresh cancelled; showing the saved catalog.');
      } else {
        this.catalogProgressEl?.addClass('qhf-hidden');
        this.setCatalogStatus(background ? 'The saved catalog could not be refreshed; showing the saved copy.' : 'Could not refresh the catalog; showing the saved copy.');
        if(!background && this.opened) new Notice('Could not refresh the offline catalog. Showing the saved catalog.',8000);
        console.warn('[Quran Hadith Fetcher] Offline catalog refresh failed.',error); }
    } finally {
      this.refreshing=false; this.refreshController=undefined; this.controllers.delete(controller);
      if(this.refreshButton){ this.refreshButton.disabled=false; this.restoreRefreshButton(); }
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
    if(!this.opened) return; const query=this.searchInput?.value.trim().toLocaleLowerCase('en-US') ?? ''; const options=this.filterOptions();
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
