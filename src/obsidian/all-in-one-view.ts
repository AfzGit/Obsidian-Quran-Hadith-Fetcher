import { Component, ItemView, MarkdownRenderer, Notice, type WorkspaceLeaf } from 'obsidian';
import { parseHadithReferences, parseQuranReference } from '../parsing/references';
import type { CollectionDefinition, HadithReference, OutputOptions, QuranReference, TafsirDefinition, TranslationDefinition } from '../domain/models';
import type { PreviewNavigation, PreviewTarget } from './modals';
import { setButtonIcon } from './icons';
import { installViewAccessKeys } from './access-keys';
import { CoalescingRenderQueue } from './render-queue';
import { createButton, errorText, normalizeRangeInput } from './ui';
import {
  populateHadithTranslationOptions, populateQuranTranslationOptions, populateTafsirOptions, renderHadithPane as buildHadithPane,
  renderQuranPane as buildQuranPane, setHadithTranslationSelectorsUnavailable, setQuranTranslationSelectorsUnavailable,
  setTafsirSelectorsUnavailable, type ProviderReferenceState,
} from './all-in-one-shared';
import { clearPreviewRendered, createPreviewSection, createRenderedViewToggle, syncPreviewCopyControls, syncPreviewNavigation, type PreviewElements } from './preview-ui';
import { PreviewGestureController } from './preview-gestures';
import { showPreviewContextMenu, updatePreviewCalloutTooltips } from './preview-menu';
import { markdownToPlainText, type CopyBehavior } from '../core/copy';
import { scrollRatio, scrollTopForRatio } from '../core/preview-scroll';
export const ALL_IN_ONE_VIEW_TYPE='quran-hadith-fetcher-all-in-one';
export interface AllInOneViewState { tab:'quran'|'hadith'; surah:number; ayah:string; book:string; reference:string; }
export interface AllInOneHadithCapabilities {
  arabic:boolean; grading:boolean; providerReference:boolean; providerReferenceDefault:boolean;
  providerReferenceAllCollections?:boolean; providerReferenceLabel?:string; providerReferenceDescription?:string;
}
export interface AllInOneViewHost {
  getState():AllInOneViewState; saveState(state:AllInOneViewState):Promise<void>; quranOptions():OutputOptions; hadithOptions():OutputOptions;
  saveQuranOptions(options:OutputOptions):Promise<void>; saveHadithOptions(options:OutputOptions):Promise<void>;
  quranProviders():ReadonlyArray<{id:string;name:string}>; hadithProviders():ReadonlyArray<{id:string;name:string}>;
  tafsirProviders():ReadonlyArray<{id:string;name:string}>; quranProviderId():string; hadithProviderId():string; quranLanguage():string;
  quranTranslationId():string; hadithLanguage():string; hadithTranslationId():string; tafsirProviderId():string; tafsirId():string; tafsirLanguage():string;
  quranFootnotesSupported():boolean; debugMode():boolean; accessKeysEnabled():boolean; copyBehavior():CopyBehavior; setQuranProvider(id:string):Promise<void>;
  setQuranTranslation(language:string,translationId:string):Promise<void>; listQuranTranslations(providerId:string,signal:AbortSignal):Promise<TranslationDefinition[]>;
  setHadithProvider(id:string):Promise<void>; setHadithTranslation(language:string,translationId:string):Promise<void>; listHadithTranslations(providerId:string,signal:AbortSignal):Promise<TranslationDefinition[]>; setTafsirProvider(id:string):Promise<void>;
  setTafsirLanguage(id:string,language:string):Promise<void>; listTafsirs(providerId:string,signal:AbortSignal):Promise<TafsirDefinition[]>;
  listCollections(signal:AbortSignal):Promise<CollectionDefinition[]>; hadithCapabilities(collections:CollectionDefinition[]):AllInOneHadithCapabilities;
  fetchQuran(reference:QuranReference, options:OutputOptions, target:PreviewTarget, back:()=>void):Promise<void>;
  fetchHadith(collection:CollectionDefinition, references:HadithReference[], collections:CollectionDefinition[], options:OutputOptions, target:PreviewTarget, back:()=>void):Promise<void>;
  insertMarkdown(markdown:string):void;
  /** Cancel in-flight work owned by the host when the view closes. */
  cancelActiveOperation?():void; }
/** Workspace-tab version of the all-in-one fetcher; fetching is delegated to the host. */
export class AllInOneView extends ItemView {
  private readonly initialState:AllInOneViewState; private tab:'quran'|'hadith';
  private readonly quranOptions:OutputOptions; private readonly hadithOptions:OutputOptions;
  private collections:CollectionDefinition[]=[]; private collectionsLoaded=false; private collectionsAbort?:AbortController;
  private quranTranslationsAbort?:AbortController; private hadithTranslationsAbort?:AbortController; private tafsirOptionsAbort?:AbortController;
  private quranPane?:HTMLElement; private hadithPane?:HTMLElement; private surahSelect?:HTMLSelectElement; private ayahInput?:HTMLInputElement;
  private collectionSelect?:HTMLSelectElement; private referenceInput?:HTMLInputElement; private errorEl?:HTMLElement; private fetchButton?:HTMLButtonElement;
  private readonly providerReference:ProviderReferenceState={toggle:false,userChanged:false}; private tafsirLanguageToken=0; private quranLanguageToken=0; private hadithLanguageToken=0;
  private quranProviderToken=0; private hadithProviderToken=0; private tafsirProviderToken=0;
  private preview?:PreviewElements; private renderedView=true; private renderComponent=new Component();
  private readonly renderQueue=new CoalescingRenderQueue(()=>this.renderRendered(),error=>{ if(!this.closed) console.warn('[Quran Hadith Fetcher] Preview render failed.',error); });
  private renderGeneration=0; private viewGeneration=0; private fetchGeneration=0; private closed=false; private markdown='';
  private sectionsMode=false; private sectionsReady=false; private lastSectionsJoined=''; private sectionEpoch=0;
  private sectionEls:HTMLElement[]=[]; private sectionValues:string[]=[]; private sectionComponents:Component[]=[]; private sectionChains:Promise<void>[]=[];
  private previewNavigation:PreviewNavigation={}; private pendingPreviewScroll:'top'|'bottom'|null=null; private previewFetching=false; private destroyAccessKeys?:()=>void;
  private readonly previewGestures=new PreviewGestureController({
    navigation:()=>this.previewNavigation,
    onNavigate:direction=>{ this.pendingPreviewScroll=direction==='previous'?'top':'bottom'; },
  });
  constructor(leaf:WorkspaceLeaf, private readonly host:AllInOneViewHost){
    super(leaf); this.initialState=host.getState(); this.tab=this.initialState.tab; this.quranOptions={...host.quranOptions()}; this.hadithOptions={...host.hadithOptions()}; }
  override getViewType():string { return ALL_IN_ONE_VIEW_TYPE; }
  override getDisplayText():string { return 'Quran & Hadith Fetcher'; }
  override getIcon(){ return 'book-open'; }
  protected override async onOpen():Promise<void>{
    this.closed=false; this.renderComponent.load(); this.contentEl.empty(); this.contentEl.addClass('qhf-aio-view');
    this.renderShell(); this.destroyAccessKeys=installViewAccessKeys(this.contentEl,{enabled:()=>this.host.accessKeysEnabled(),suppressOtherKeybinds:true});
    (this.contentEl.ownerDocument.defaultView ?? window).addEventListener('focus',this.handleWindowFocus);
    await this.loadCollections(); }
  protected override async onClose():Promise<void>{
    // Invalidate in-flight fetches and renders before tearing down.
    this.closed=true; this.previewFetching=false; this.fetchGeneration++; this.renderGeneration++; this.viewGeneration++;
    this.quranProviderToken++; this.hadithProviderToken++; this.tafsirProviderToken++;
    this.quranLanguageToken++; this.hadithLanguageToken++; this.tafsirLanguageToken++;
    this.previewGestures.detach(); this.destroyAccessKeys?.(); this.destroyAccessKeys=undefined;
    this.collectionsAbort?.abort(); this.collectionsAbort=undefined;
    this.quranTranslationsAbort?.abort(); this.quranTranslationsAbort=undefined;
    this.hadithTranslationsAbort?.abort(); this.hadithTranslationsAbort=undefined;
    this.tafsirOptionsAbort?.abort(); this.tafsirOptionsAbort=undefined;
    (this.contentEl.ownerDocument.defaultView ?? window).removeEventListener('focus',this.handleWindowFocus);
    this.preview?.dispose?.();
    this.clearSectionState(); this.preview=undefined;
    try{ this.host.cancelActiveOperation?.(); }catch{ /* keep view teardown resilient */ }
    this.renderComponent.unload(); this.contentEl.empty(); }
  private readonly handleWindowFocus=():void=>{ if(!this.closed) this.syncPreviewCopyBehavior(); };
  private renderShell():void{
    const controls=this.contentEl.createDiv({cls:'qhf-aio-controls'}); const tabs=controls.createDiv({cls:'qhf-tabs'});
    const quranTab=createButton(tabs,'Quran','book-open',undefined,{cls:'qhf-tab'}); const hadithTab=createButton(tabs,'Hadith','library',undefined,{cls:'qhf-tab'});
    this.quranPane=controls.createDiv({cls:'qhf-tab-pane'}); this.hadithPane=controls.createDiv({cls:'qhf-tab-pane'});
    this.renderQuranPane(); this.renderHadithPane(); this.errorEl=controls.createDiv({cls:'qhf-input-error'});
    const actions=controls.createDiv({cls:'qhf-aio-fetch-actions'}); this.fetchButton=createButton(actions,'Fetch','download',()=>{void this.fetchCurrent();},{cta:true});
    const syncTabs=()=>{
      quranTab.toggleClass('qhf-tab-active',this.tab==='quran'); hadithTab.toggleClass('qhf-tab-active',this.tab==='hadith');
      this.quranPane?.toggleClass('qhf-tab-pane-hidden',this.tab!=='quran'); this.hadithPane?.toggleClass('qhf-tab-pane-hidden',this.tab!=='hadith');
    };
    const selectTab=(next:'quran'|'hadith')=>{
      if(this.closed || this.tab===next)return; this.tab=next; this.fetchGeneration++; this.setBusy(false); syncTabs(); this.clearPreview(); void this.persistState();
    }; quranTab.onclick=()=>selectTab('quran'); hadithTab.onclick=()=>selectTab('hadith'); syncTabs(); this.renderPreview(this.contentEl.createDiv({cls:'qhf-aio-preview'})); }
  private renderQuranPane():void{
    if(this.closed || !this.quranPane)return;
    const elements=buildQuranPane({
      pane:this.quranPane, options:this.quranOptions, providers:this.host.quranProviders(), providerId:this.host.quranProviderId(),
      tafsirProviders:this.host.tafsirProviders(), tafsirProviderId:this.host.tafsirProviderId(), language:this.host.quranLanguage(),
      footnotesSupported:this.host.quranFootnotesSupported(), debugMode:this.host.debugMode(), initialSurah:this.surahSelect?.value ?? String(this.initialState.surah),
      initialAyah:this.ayahInput?.value ?? this.initialState.ayah, persist:()=>this.saveQuranOptions(),
      onProviderChange:value=>{void this.changeProvider('quran',value);}, onTafsirProviderChange:value=>{void this.changeTafsirProvider(value);},
      loadTafsirOptions:(book,language)=>{void this.loadTafsirOptions(book,language);},
      loadQuranTranslations:(languageSelect,translationSelect,onSelect)=>{void this.loadQuranTranslations(languageSelect,translationSelect,onSelect);},
      onTranslationChange:translation=>{void this.changeQuranTranslation(translation);}, }); this.surahSelect=elements.surahSelect; this.ayahInput=elements.ayahInput;
  }
  private renderHadithPane():void{
    if(this.closed || !this.hadithPane)return;
    const capabilities=this.collections.length ? this.host.hadithCapabilities(this.collections)
      : {arabic:false,grading:false,providerReference:false,providerReferenceDefault:false};
    const elements=buildHadithPane({
      pane:this.hadithPane, options:this.hadithOptions, providers:this.host.hadithProviders(), providerId:this.host.hadithProviderId(), language:this.host.hadithLanguage(),
      initialBook:this.collectionSelect?.value || this.initialState.book, initialReference:this.referenceInput?.value || this.initialState.reference,
      collections:this.collections, emptyMessage:this.collections.length ? undefined : (this.collectionsLoaded ? 'No Hadith books are available for the current provider.' : 'Loading Hadith books…'),
      capabilities, providerReference:this.providerReference, providerReferenceDefault:()=>this.host.hadithCapabilities(this.collections).providerReferenceDefault,
      debugMode:this.host.debugMode(), persist:()=>this.saveHadithOptions(), onProviderChange:value=>{void this.changeProvider('hadith',value);},
      loadHadithTranslations:(translationSelect,onSelect)=>{void this.loadHadithTranslations(translationSelect,onSelect);},
      onTranslationChange:translation=>{void this.changeHadithTranslation(translation);},
    });
    if(elements.collectionSelect) this.collectionSelect=elements.collectionSelect;
    if(elements.referenceInput) this.referenceInput=elements.referenceInput; }
  private async changeTafsirProvider(id:string):Promise<void>{
    if(this.closed) return; this.errorEl?.empty();
    const token=++this.tafsirProviderToken;
    try{
      await this.host.setTafsirProvider(id);
      if(this.closed || token!==this.tafsirProviderToken) return;
      this.clearPreview(); this.renderQuranPane();
    }catch(error){
      if(this.closed || token!==this.tafsirProviderToken) return;
      this.errorEl?.setText(errorText(error,'Could not change the Tafsir provider.')); }
  }
  private async loadQuranTranslations(
    languageSelect:HTMLSelectElement, translationSelect:HTMLSelectElement, onSelect:(translation:TranslationDefinition)=>void,
  ):Promise<void>{
    this.quranTranslationsAbort?.abort(); const controller=new AbortController(); this.quranTranslationsAbort=controller;
    const providerId=this.host.quranProviderId(); const token=++this.quranLanguageToken;
    try{
      const translations=await this.host.listQuranTranslations(providerId,controller.signal);
      if(this.closed || controller.signal.aborted || token!==this.quranLanguageToken || !languageSelect.isConnected || !translationSelect.isConnected || providerId!==this.host.quranProviderId()) return;
      populateQuranTranslationOptions(languageSelect,translationSelect,translations,this.host.quranLanguage(),this.host.quranTranslationId(),onSelect);
    }catch{
      if(this.closed || controller.signal.aborted || token!==this.quranLanguageToken || !languageSelect.isConnected || !translationSelect.isConnected || providerId!==this.host.quranProviderId()) return;
      setQuranTranslationSelectorsUnavailable(languageSelect,translationSelect);
    } finally { if(this.quranTranslationsAbort===controller) this.quranTranslationsAbort=undefined; }
  }
  private async changeQuranTranslation(translation:TranslationDefinition):Promise<void>{
    if(this.closed) return; this.errorEl?.empty();
    try{ await this.host.setQuranTranslation(translation.language,translation.id); }
    catch(error){ if(!this.closed) this.errorEl?.setText(errorText(error,'Could not change the Quran translation.')); }
  }
  private async loadHadithTranslations(
    translationSelect:HTMLSelectElement, onSelect:(translation:TranslationDefinition)=>void,
  ):Promise<void>{
    this.hadithTranslationsAbort?.abort(); const controller=new AbortController(); this.hadithTranslationsAbort=controller;
    const providerId=this.host.hadithProviderId(); const token=++this.hadithLanguageToken;
    try{
      const translations=await this.host.listHadithTranslations(providerId,controller.signal);
      if(this.closed || controller.signal.aborted || token!==this.hadithLanguageToken || !translationSelect.isConnected || providerId!==this.host.hadithProviderId()) return;
      populateHadithTranslationOptions(translationSelect,translations,this.host.hadithLanguage(),this.host.hadithTranslationId(),onSelect);
    }catch{
      if(this.closed || controller.signal.aborted || token!==this.hadithLanguageToken || !translationSelect.isConnected || providerId!==this.host.hadithProviderId()) return;
      setHadithTranslationSelectorsUnavailable(translationSelect);
    } finally { if(this.hadithTranslationsAbort===controller) this.hadithTranslationsAbort=undefined; }
  }
  private async changeHadithTranslation(translation:TranslationDefinition):Promise<void>{
    if(this.closed) return; this.errorEl?.empty();
    try{ await this.host.setHadithTranslation(translation.language,translation.id); }
    catch(error){ if(!this.closed) this.errorEl?.setText(errorText(error,'Could not change the Hadith translation.')); }
  }
  private async loadTafsirOptions(bookSelect:HTMLSelectElement,languageSelect:HTMLSelectElement):Promise<void>{
    this.tafsirOptionsAbort?.abort(); const controller=new AbortController(); this.tafsirOptionsAbort=controller;
    const providerId=this.host.tafsirProviderId(); const token=++this.tafsirLanguageToken;
    try{
      const tafsirs=await this.host.listTafsirs(providerId,controller.signal);
      if(this.closed || controller.signal.aborted || token!==this.tafsirLanguageToken || !bookSelect.isConnected || !languageSelect.isConnected || providerId!==this.host.tafsirProviderId()) return;
      populateTafsirOptions(bookSelect,languageSelect,tafsirs,this.host.tafsirId(),()=>this.host.tafsirLanguage(),(id,language)=>{
        void this.changeTafsirLanguage(id,language);
      });
    }catch{
      if(this.closed || controller.signal.aborted || token!==this.tafsirLanguageToken || !bookSelect.isConnected || !languageSelect.isConnected || providerId!==this.host.tafsirProviderId()) return;
      setTafsirSelectorsUnavailable(bookSelect,languageSelect);
    } finally { if(this.tafsirOptionsAbort===controller) this.tafsirOptionsAbort=undefined; }
  }
  private async changeTafsirLanguage(id:string,language:string):Promise<void>{
    if(this.closed) return; this.errorEl?.empty();
    try{ await this.host.setTafsirLanguage(id,language); }
    catch(error){ if(!this.closed) this.errorEl?.setText(errorText(error,'Could not change the Tafsir language.')); }
  }
  private async changeProvider(kind:'quran'|'hadith',id:string):Promise<void>{
    if(this.closed) return; this.errorEl?.empty();
    const token=kind==='quran' ? ++this.quranProviderToken : ++this.hadithProviderToken;
    const isCurrent=()=>!this.closed && token===(kind==='quran' ? this.quranProviderToken : this.hadithProviderToken);
    try{
      if(kind==='quran'){
        await this.host.setQuranProvider(id);
        if(!isCurrent()) return;
        if(!this.host.quranFootnotesSupported()) this.quranOptions.quranFootnotes=false; this.clearPreview(); this.renderQuranPane();
      }else{
        await this.host.setHadithProvider(id);
        if(!isCurrent()) return;
        this.clearPreview(); await this.loadCollections(); }
    }catch(error){ if(!isCurrent()) return; this.errorEl?.setText(errorText(error,'Could not change the provider.')); }
  }
  private previewCopyTitle(behavior:CopyBehavior=this.host.copyBehavior()):string{
    return behavior==='without-callout' ? 'Copy without callout. Right-click to copy without callout without closing anything.'
      : behavior==='right-click-clean' ? 'Copy to clipboard. Right-click to copy without callout without closing anything.'
      : 'Copy to clipboard. Right-click to copy without closing anything.';
  }
  private syncPreviewCopyBehavior():void{
    if(!this.preview) return;
    if(this.preview.syncCopyControls) this.preview.syncCopyControls();
    else syncPreviewCopyControls(this.preview,this.host.copyBehavior());
  }
  private renderPreview(parent:HTMLElement):void{
    if(this.closed) return;
    const header=parent.createDiv({cls:'qhf-aio-preview-header'}); header.createEl('strong',{text:'Preview'});
    createRenderedViewToggle(header,this.renderedView,value=>{void this.setRenderedView(value);});
    const preview=createPreviewSection({
      parent, rows:24, value:this.markdown, placeholder:'Fetch a reference to see the preview.', actionsClass:'qhf-modal-actions qhf-aio-preview-actions',
      onInput:textarea=>{
        this.markdown=textarea.value; this.updatePreviewActions();
        if(this.renderedView){
          this.sectionsReady=false;
          const value=this.markdown;
          void this.renderQueue.request().then(()=>{ if(!this.closed && this.markdown===value) this.sectionsReady=true; });
        }
      }, handlers:{
        onGoTo:value=>{ if(!this.previewNavigation.onGoTo) return; this.pendingPreviewScroll='top'; this.previewNavigation.onGoTo(value); },
        onPrevious:()=>{ if(!this.previewNavigation.onPrevious) return; this.pendingPreviewScroll='bottom'; this.previewNavigation.onPrevious(); },
        onNext:()=>{ if(!this.previewNavigation.onNext) return; this.pendingPreviewScroll='top'; this.previewNavigation.onNext(); },
        onDecreaseRange:()=>{this.previewNavigation.onDecreaseRange?.();}, onIncreaseRange:()=>{this.previewNavigation.onIncreaseRange?.();},
        getShiftPrevious:()=>this.previewNavigation.onShiftPrevious ? ()=>{this.pendingPreviewScroll='top';this.previewNavigation.onShiftPrevious?.();} : undefined,
        getShiftNext:()=>this.previewNavigation.onShiftNext ? ()=>{this.pendingPreviewScroll='bottom';this.previewNavigation.onShiftNext?.();} : undefined,
        getDecreaseBy5:()=>this.previewNavigation.onDecreaseRangeBy5 ? ()=>{this.previewNavigation.onDecreaseRangeBy5?.();} : undefined,
        getIncreaseBy5:()=>this.previewNavigation.onIncreaseRangeBy5 ? ()=>{this.previewNavigation.onIncreaseRangeBy5?.();} : undefined,
        onBack:()=>{this.previewNavigation.onBack?.();}, onCopy:action=>{ if(this.notifyPreviewFetching()) return; void this.copyMarkdown(action.clean); },
        onInsert:()=>{ if(this.notifyPreviewFetching()) return; const value=this.preview?.textarea.value ?? this.markdown; if(value)this.host.insertMarkdown(value); },
        copyTitle:this.previewCopyTitle(), getCopyTitle:()=>this.previewCopyTitle(), getCopyBehavior:()=>this.host.copyBehavior(), alwaysBackButton:true,
      }, }); this.preview=preview; this.previewGestures.attach(preview.textarea,preview.renderedEl);
    preview.textarea.addEventListener('contextmenu',this.handlePreviewContextMenu); preview.renderedEl.addEventListener('contextmenu',this.handlePreviewContextMenu);
    const syncCopyOnInteraction=():void=>{ if(!this.closed) this.syncPreviewCopyBehavior(); };
    preview.copyButton.addEventListener('pointerenter',syncCopyOnInteraction); preview.copyButton.addEventListener('focus',syncCopyOnInteraction);
    this.syncNavigation(); this.syncPreviewCopyBehavior(); this.updatePreviewActions();
    if(this.renderedView) void this.setRenderedView(true); }
  private applyMarkdown(markdown:string):void{
    if(this.closed || markdown===this.markdown) return;
    this.clearSectionState(); this.lastSectionsJoined=markdown; this.sectionsReady=false; this.markdown=markdown;
    if(this.preview){ this.preview.textarea.value=markdown; this.preview.textarea.scrollTop=0; }
    if(this.renderedView){
      void this.renderQueue.request().then(()=>{ if(!this.closed && this.markdown===markdown) this.sectionsReady=true; });
    } else this.applyPendingPreviewScroll();
    this.updatePreviewActions(); }
  private applySections(sections:readonly string[]):void{
    if(this.closed || !this.preview) return;
    const parts=[...sections]; const joined=parts.filter(Boolean).join('\n\n');
    const edited=this.lastSectionsJoined!==this.markdown;
    this.markdown=joined; this.lastSectionsJoined=joined;
    this.preview.textarea.value=joined; this.updatePreviewActions();
    if(edited || !this.renderedView || !this.preview.renderedEl || !this.sectionsReady){
      this.clearSectionState(); this.sectionsReady=false;
      if(this.renderedView){
        void this.renderQueue.request().then(()=>{ if(!this.closed && this.markdown===joined) this.sectionsReady=true; });
      } else this.applyPendingPreviewScroll();
      return;
    }
    if(!this.sectionsMode){ clearPreviewRendered(this.preview.renderedEl); this.sectionsMode=true; }
    this.syncSections(parts);
  }
  private clearSectionState():void{
    this.sectionEpoch++;
    for(const component of this.sectionComponents) component.unload();
    this.sectionEls=[]; this.sectionValues=[]; this.sectionComponents=[]; this.sectionChains=[]; this.sectionsMode=false;
  }
  private syncSections(parts:readonly string[]):void{
    const root=this.preview?.renderedEl; if(!root || this.closed) return;
    while(this.sectionEls.length<parts.length){
      this.sectionEls.push(root.createDiv({cls:'qhf-preview-section'})); this.sectionValues.push('\u0000'); this.sectionChains.push(Promise.resolve());
    }
    while(this.sectionEls.length>parts.length){
      const element=this.sectionEls.pop(); this.sectionComponents.pop()?.unload(); void this.sectionChains.pop(); this.sectionValues.pop(); element?.remove();
    }
    parts.forEach((markdown,index)=>{ if(this.sectionValues[index]!==markdown) this.queueSection(index,markdown); });
  }
  private queueSection(index:number,markdown:string):void{
    this.sectionValues[index]=markdown;
    const epoch=this.sectionEpoch;
    const run=async():Promise<void>=>{
      if(this.closed || epoch!==this.sectionEpoch || this.sectionValues[index]!==markdown) return;
      const element=this.sectionEls[index]; if(!element) return;
      element.empty(); const previous=this.sectionComponents[index];
      if(!markdown){ previous?.unload(); this.sectionComponents[index]=new Component(); return; }
      const component=new Component(); component.load(); this.sectionComponents[index]=component;
      try{ await MarkdownRenderer.render(this.app,markdown,element,'',component); }
      catch(error){
        if(!this.closed && epoch===this.sectionEpoch && this.sectionComponents[index]===component){
          this.sectionComponents[index]=previous ?? new Component(); component.unload();
        }
        throw error;
      }
      if(this.closed || epoch!==this.sectionEpoch) return;
      if(this.sectionComponents[index]!==component) return;
      previous?.unload(); updatePreviewCalloutTooltips(element,markdown,this.previewNavigation);
    };
    this.sectionChains[index]=(this.sectionChains[index]??Promise.resolve()).then(run)
      .catch(error=>{ if(!this.closed) console.warn('[Quran Hadith Fetcher] Preview section render failed.',error); }); }
  private applyNavigation(navigation:PreviewNavigation):void{
    if(this.closed) return; this.previewNavigation=navigation;
    if(this.preview){
      this.preview.goToInput.value=navigation.currentReference ?? '';
      if(this.renderedView) updatePreviewCalloutTooltips(this.preview.renderedEl,this.preview.textarea.value,navigation);
    }
    this.syncNavigation(); }
  private syncNavigation():void{ if(this.preview) syncPreviewNavigation(this.preview,this.previewNavigation,true); }
  private updatePreviewActions():void{
    if(!this.preview) return; const enabled=this.markdown.length>0; this.preview.insertButton.disabled=!enabled; this.preview.copyButton.disabled=!enabled; this.preview.copyCleanButton.disabled=!enabled; }
  private clearPreview():void{
    if(this.closed) return;
    // Any render already in flight belongs to the cleared content.
    this.renderGeneration++; this.clearSectionState(); this.sectionsReady=false; this.lastSectionsJoined='';
    this.markdown=''; this.pendingPreviewScroll=null;
    if(this.preview){ this.preview.textarea.value=''; this.preview.textarea.scrollTop=0; this.preview.goToInput.value=''; clearPreviewRendered(this.preview.renderedEl); this.preview.renderedEl.scrollTop=0; }
    this.previewNavigation={}; this.syncNavigation(); this.updatePreviewActions();
    if(this.tab==='quran'){ if(this.ayahInput?.isConnected) this.ayahInput.focus(); } else if(this.referenceInput?.isConnected) this.referenceInput.focus(); }
  private async setRenderedView(value:boolean):Promise<void>{
    if(this.closed) return;
    const ratio=this.capturePreviewRatio(), generation=++this.viewGeneration;
    this.renderedView=value; this.preview?.textarea.toggleClass('qhf-hidden',value); this.preview?.renderedEl.toggleClass('qhf-hidden',!value);
    if(value){
      this.sectionsReady=false; const markdown=this.markdown;
      await this.renderQueue.request();
      if(!this.closed && generation===this.viewGeneration && this.markdown===markdown) this.sectionsReady=true;
    }else{ this.sectionsReady=false; this.clearSectionState(); }
    this.restorePreviewRatio(ratio,generation); }
  private currentScrollElement():HTMLTextAreaElement|HTMLElement|undefined{
    return this.renderedView ? this.preview?.renderedEl : this.preview?.textarea; }
  private capturePreviewRatio():number|undefined{
    const target=this.currentScrollElement(); return target ? scrollRatio(target.scrollTop,target.scrollHeight,target.clientHeight) : undefined; }
  private restorePreviewRatio(ratio:number|undefined,generation:number):void{
    if(ratio===undefined) return;
    window.requestAnimationFrame(()=>{
      if(generation!==this.viewGeneration || this.closed) return;
      const target=this.currentScrollElement();
      if(target) target.scrollTop=scrollTopForRatio(ratio,target.scrollHeight,target.clientHeight);
    }); }
  private async renderRendered():Promise<void>{
    // After close the queue may still drain; never touch detached DOM.
    if(this.closed || !this.preview) return;
    if(this.preview.textarea) this.markdown=this.preview.textarea.value; const markdown=this.markdown;
    const generation=++this.renderGeneration; const container=this.preview.renderedEl;
    this.clearSectionState(); clearPreviewRendered(container);
    // Rotate the component so repeated previews do not accumulate Markdown children.
    const previous=this.renderComponent; const component=new Component(); this.renderComponent=component; component.load();
    try{ await MarkdownRenderer.render(this.app,markdown,container,'',component); }
    finally{ previous.unload(); }
    if(this.closed) return;
    if(generation!==this.renderGeneration){ if(this.renderComponent===component) clearPreviewRendered(container); }
    else { this.applyPendingPreviewScroll(); updatePreviewCalloutTooltips(container,markdown,this.previewNavigation); }
  }
  private applyPendingPreviewScroll():void{
    const position=this.pendingPreviewScroll;
    if(!position) return; this.pendingPreviewScroll=null;
    window.requestAnimationFrame(()=>{
      if(this.closed || !this.preview) return;
      const target=this.renderedView ? this.preview.renderedEl : this.preview.textarea;
      target.scrollTop=position==='top' ? 0 : target.scrollHeight;
    }); }
  private notifyPreviewFetching():boolean{
    if(!this.previewFetching) return false;
    new Notice('Fetching is in progress…');
    return true;
  }
  private async copyText(text:string,message:string):Promise<void>{
    if(this.notifyPreviewFetching()) return;
    try{
      if(!navigator.clipboard?.writeText) throw new Error('Clipboard copy is unavailable.');
      await navigator.clipboard.writeText(text); if(!this.closed) new Notice(message);
    }catch{ if(!this.closed) new Notice('Could not copy to clipboard.'); }
  }
  private readonly handlePreviewContextMenu=(event:MouseEvent):void=>{
    const preview=this.preview; if(!preview || this.closed) return;
    showPreviewContextMenu({
      event, markdown:preview.textarea.value, renderedView:this.renderedView,
      textarea:preview.textarea, renderedEl:preview.renderedEl, navigation:this.previewNavigation,
      copyText:(text,message)=>{void this.copyText(text,message);},
      onJump:position=>{this.pendingPreviewScroll=position;},
    });
  };
  private async copyMarkdown(clean:boolean):Promise<void>{
    if(this.notifyPreviewFetching()) return;
    try{
      if(!navigator.clipboard?.writeText) throw new Error('Clipboard copy is unavailable.');
      const source=this.preview?.textarea.value ?? this.markdown;
      await navigator.clipboard.writeText(clean ? markdownToPlainText(source) : source);
      if(!this.closed) new Notice(clean ? 'Copied without callout.' : 'Copied to clipboard.');
    }catch{ if(!this.closed) new Notice('Could not copy to clipboard.'); }
  }
  private async fetchCurrent():Promise<void>{
    if(this.closed || !this.errorEl) return; this.errorEl.empty();
    // A tab switch or newer fetch invalidates this one; results never reach the shared preview.
    const generation=++this.fetchGeneration; const isCurrent=()=>!this.closed && generation===this.fetchGeneration;
    if(this.tab==='quran'){
      if(!this.surahSelect||!this.ayahInput) return; const reference=parseQuranReference(`${this.surahSelect.value}:${normalizeRangeInput(this.ayahInput.value)}`);
      if(!reference){this.errorEl.setText('Enter a valid Ayah number or range.');return;}
      this.setBusy(true);
      try{
        await this.persistState();
        if(!isCurrent()) return; await this.host.fetchQuran(reference,{...this.quranOptions},this.fetchTarget(generation),()=>{if(isCurrent()) this.clearPreview();});
      }catch(error){ if(isCurrent()) this.errorEl?.setText(errorText(error,'Could not fetch the selected reference.')); }
      finally{ if(isCurrent()) this.setBusy(false); }
      return; }
    if(!this.collectionSelect||!this.referenceInput) return; const collection=this.collections.find(item=>item.id===this.collectionSelect?.value);
    if(!collection){this.errorEl.setText('Select a Hadith book.');return;}
    const normalized=normalizeRangeInput(this.referenceInput.value).toLowerCase();
    const references=parseHadithReferences(`${collection.id}:${normalized}`)?.map(reference=>this.providerReference.toggle ? {...reference,referenceSystem:'provider' as const} : reference);
    if(!references){this.errorEl.setText('Enter a valid Hadith reference or range.');return;}
    const options={...this.hadithOptions};
    if(!this.host.hadithCapabilities(this.collections).arabic) options.arabic=false; this.setBusy(true);
    try{
      await this.persistState();
      if(!isCurrent()) return; await this.host.fetchHadith(collection,references,this.collections,options,this.fetchTarget(generation),()=>{if(isCurrent()) this.clearPreview();});
    }catch(error){ if(isCurrent()) this.errorEl?.setText(errorText(error,'Could not fetch the selected reference.')); }
    finally{ if(isCurrent()) this.setBusy(false); }
  }
  private fetchTarget(generation:number):PreviewTarget{
    const isCurrent=()=>!this.closed && generation===this.fetchGeneration;
    return {
      setMarkdown:markdown=>{if(isCurrent()) this.applyMarkdown(markdown);},
      setSections:sections=>{if(isCurrent()) this.applySections(sections);},
      setBusy:busy=>{if(isCurrent()) this.previewFetching=busy;},
      setNavigation:navigation=>{if(isCurrent()) this.applyNavigation(navigation);},
    }; }
  private setBusy(busy:boolean):void{
    if(!this.closed) this.previewFetching=busy;
    if(this.closed || !this.fetchButton) return; this.fetchButton.disabled=busy; setButtonIcon(this.fetchButton,busy?'loader-circle':'download',busy?'Fetching…':'Fetch');
    if(busy) this.fetchButton.querySelector('svg')?.addClass('qhf-loading-icon'); }
  private currentState():AllInOneViewState{
    return {
      tab:this.tab, surah:Number(this.surahSelect?.value ?? this.initialState.surah),
      ayah:this.ayahInput?.value ?? this.initialState.ayah, book:this.collectionSelect?.value ?? this.initialState.book,
      reference:this.referenceInput?.value ?? this.initialState.reference, };
  }
  private async persistState():Promise<void>{ await this.host.saveState(this.currentState()); }
  private saveQuranOptions():void{ void this.host.saveQuranOptions({...this.quranOptions}); }
  private saveHadithOptions():void{ void this.host.saveHadithOptions({...this.hadithOptions}); }
  private async loadCollections():Promise<void>{
    this.collectionsAbort?.abort(); const controller=new AbortController(); this.collectionsAbort=controller;
    try{
      const collections=await this.host.listCollections(controller.signal);
      if(controller.signal.aborted || this.closed) return; this.collections=collections; this.collectionsLoaded=true; this.renderHadithPane();
    }catch(error){
      if(controller.signal.aborted || this.closed) return; this.collectionsLoaded=true; this.collections=[]; this.renderHadithPane();
      if(!this.closed) this.errorEl?.setText(errorText(error,'Could not load Hadith books.')); }
    finally{ if(this.collectionsAbort===controller) this.collectionsAbort=undefined; }
  }
}
