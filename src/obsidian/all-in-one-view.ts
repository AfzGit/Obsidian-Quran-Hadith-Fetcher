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
  insertMarkdown(markdown:string):void; }
/** Workspace-tab version of the all-in-one fetcher; fetching is delegated to the host. */
export class AllInOneView extends ItemView {
  private readonly initialState:AllInOneViewState; private tab:'quran'|'hadith';
  private readonly quranOptions:OutputOptions; private readonly hadithOptions:OutputOptions;
  private collections:CollectionDefinition[]=[]; private collectionsLoaded=false; private collectionsAbort?:AbortController;
  private quranPane?:HTMLElement; private hadithPane?:HTMLElement; private surahSelect?:HTMLSelectElement; private ayahInput?:HTMLInputElement;
  private collectionSelect?:HTMLSelectElement; private referenceInput?:HTMLInputElement; private errorEl?:HTMLElement; private fetchButton?:HTMLButtonElement;
  private readonly providerReference:ProviderReferenceState={toggle:false,userChanged:false}; private tafsirLanguageToken=0; private quranLanguageToken=0; private hadithLanguageToken=0;
  private preview?:PreviewElements; private renderedView=true; private renderComponent=new Component();
  private readonly renderQueue=new CoalescingRenderQueue(()=>this.renderRendered(),error=>console.warn('[Quran Hadith Fetcher] Preview render failed.',error));
  private renderGeneration=0; private viewGeneration=0; private fetchGeneration=0; private closed=false; private markdown='';
  private previewNavigation:PreviewNavigation={}; private pendingPreviewScroll:'top'|'bottom'|null=null; private destroyAccessKeys?:()=>void;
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
    await this.loadCollections(); }
  protected override async onClose():Promise<void>{
    // Invalidate in-flight fetches and renders before tearing down.
    this.closed=true; this.fetchGeneration++; this.renderGeneration++; this.previewGestures.detach(); this.destroyAccessKeys?.(); this.destroyAccessKeys=undefined;
    this.collectionsAbort?.abort(); this.renderComponent.unload(); this.contentEl.empty(); }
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
      if(this.tab===next)return; this.tab=next; this.fetchGeneration++; this.setBusy(false); syncTabs(); this.clearPreview(); void this.persistState();
    }; quranTab.onclick=()=>selectTab('quran'); hadithTab.onclick=()=>selectTab('hadith'); syncTabs(); this.renderPreview(this.contentEl.createDiv({cls:'qhf-aio-preview'})); }
  private renderQuranPane():void{
    if(!this.quranPane)return;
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
    if(!this.hadithPane)return;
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
    this.errorEl?.empty();
    try{ await this.host.setTafsirProvider(id); this.clearPreview(); this.renderQuranPane(); }
    catch(error){ this.errorEl?.setText(errorText(error,'Could not change the Tafsir provider.')); }
  }
  private async loadQuranTranslations(
    languageSelect:HTMLSelectElement, translationSelect:HTMLSelectElement, onSelect:(translation:TranslationDefinition)=>void,
  ):Promise<void>{
    const providerId=this.host.quranProviderId(); const token=++this.quranLanguageToken;
    try{
      const translations=await this.host.listQuranTranslations(providerId,new AbortController().signal);
      if(token!==this.quranLanguageToken || !languageSelect.isConnected || !translationSelect.isConnected || providerId!==this.host.quranProviderId()) return;
      populateQuranTranslationOptions(languageSelect,translationSelect,translations,this.host.quranLanguage(),this.host.quranTranslationId(),onSelect);
    }catch{
      if(token===this.quranLanguageToken && languageSelect.isConnected && translationSelect.isConnected){
        setQuranTranslationSelectorsUnavailable(languageSelect,translationSelect); }
    }
  }
  private async changeQuranTranslation(translation:TranslationDefinition):Promise<void>{
    this.errorEl?.empty();
    try{ await this.host.setQuranTranslation(translation.language,translation.id); }
    catch(error){ this.errorEl?.setText(errorText(error,'Could not change the Quran translation.')); }
  }
  private async loadHadithTranslations(
    translationSelect:HTMLSelectElement, onSelect:(translation:TranslationDefinition)=>void,
  ):Promise<void>{
    const providerId=this.host.hadithProviderId(); const token=++this.hadithLanguageToken;
    try{
      const translations=await this.host.listHadithTranslations(providerId,new AbortController().signal);
      if(token!==this.hadithLanguageToken || !translationSelect.isConnected || providerId!==this.host.hadithProviderId()) return;
      populateHadithTranslationOptions(translationSelect,translations,this.host.hadithLanguage(),this.host.hadithTranslationId(),onSelect);
    }catch{
      if(token===this.hadithLanguageToken && translationSelect.isConnected) setHadithTranslationSelectorsUnavailable(translationSelect);
    }
  }
  private async changeHadithTranslation(translation:TranslationDefinition):Promise<void>{
    this.errorEl?.empty();
    try{ await this.host.setHadithTranslation(translation.language,translation.id); }
    catch(error){ this.errorEl?.setText(errorText(error,'Could not change the Hadith translation.')); }
  }
  private async loadTafsirOptions(bookSelect:HTMLSelectElement,languageSelect:HTMLSelectElement):Promise<void>{
    const providerId=this.host.tafsirProviderId(); const token=++this.tafsirLanguageToken;
    try{
      const tafsirs=await this.host.listTafsirs(providerId,new AbortController().signal);
      if(token!==this.tafsirLanguageToken || !bookSelect.isConnected || !languageSelect.isConnected || providerId!==this.host.tafsirProviderId()) return;
      populateTafsirOptions(bookSelect,languageSelect,tafsirs,this.host.tafsirId(),()=>this.host.tafsirLanguage(),(id,language)=>{
        void this.changeTafsirLanguage(id,language);
      });
    }catch{
      if(token===this.tafsirLanguageToken && bookSelect.isConnected && languageSelect.isConnected){
        setTafsirSelectorsUnavailable(bookSelect,languageSelect); }
    }
  }
  private async changeTafsirLanguage(id:string,language:string):Promise<void>{
    this.errorEl?.empty();
    try{ await this.host.setTafsirLanguage(id,language); }
    catch(error){ this.errorEl?.setText(errorText(error,'Could not change the Tafsir language.')); }
  }
  private async changeProvider(kind:'quran'|'hadith',id:string):Promise<void>{
    this.errorEl?.empty();
    try{
      if(kind==='quran'){
        await this.host.setQuranProvider(id);
        if(!this.host.quranFootnotesSupported()) this.quranOptions.quranFootnotes=false; this.clearPreview(); this.renderQuranPane();
      }else{
        await this.host.setHadithProvider(id); this.clearPreview(); await this.loadCollections(); }
    }catch(error){ this.errorEl?.setText(errorText(error,'Could not change the provider.')); }
  }
  private renderPreview(parent:HTMLElement):void{
    const header=parent.createDiv({cls:'qhf-aio-preview-header'}); header.createEl('strong',{text:'Preview'});
    createRenderedViewToggle(header,this.renderedView,value=>{void this.setRenderedView(value);});
    const behavior=this.host.copyBehavior();
    const copyTitle=behavior==='without-callout' ? 'Copy without callout. Right-click to copy without callout without closing anything.'
      : behavior==='right-click-clean' ? 'Copy to clipboard. Right-click to copy without callout without closing anything.'
      : 'Copy to clipboard. Right-click to copy without closing anything.';
    const preview=createPreviewSection({
      parent, rows:24, value:this.markdown, placeholder:'Fetch a reference to see the preview.', actionsClass:'qhf-modal-actions qhf-aio-preview-actions',
      onInput:textarea=>{
        this.markdown=textarea.value; this.updatePreviewActions();
        if(this.renderedView) void this.renderQueue.request();
      }, handlers:{
        onGoTo:value=>{ if(!this.previewNavigation.onGoTo) return; this.pendingPreviewScroll='top'; this.previewNavigation.onGoTo(value); },
        onPrevious:()=>{ if(!this.previewNavigation.onPrevious) return; this.pendingPreviewScroll='bottom'; this.previewNavigation.onPrevious(); },
        onNext:()=>{ if(!this.previewNavigation.onNext) return; this.pendingPreviewScroll='top'; this.previewNavigation.onNext(); },
        onDecreaseRange:()=>{this.previewNavigation.onDecreaseRange?.();}, onIncreaseRange:()=>{this.previewNavigation.onIncreaseRange?.();},
        getShiftPrevious:()=>this.previewNavigation.onShiftPrevious ? ()=>{this.pendingPreviewScroll='top';this.previewNavigation.onShiftPrevious?.();} : undefined,
        getShiftNext:()=>this.previewNavigation.onShiftNext ? ()=>{this.pendingPreviewScroll='bottom';this.previewNavigation.onShiftNext?.();} : undefined,
        getDecreaseBy5:()=>this.previewNavigation.onDecreaseRangeBy5 ? ()=>{this.previewNavigation.onDecreaseRangeBy5?.();} : undefined,
        getIncreaseBy5:()=>this.previewNavigation.onIncreaseRangeBy5 ? ()=>{this.previewNavigation.onIncreaseRangeBy5?.();} : undefined,
        onBack:()=>{this.previewNavigation.onBack?.();}, onCopy:action=>{void this.copyMarkdown(action.clean);},
        onInsert:()=>{ const value=this.preview?.textarea.value ?? this.markdown; if(value)this.host.insertMarkdown(value); },
        copyTitle, getCopyBehavior:()=>this.host.copyBehavior(), alwaysBackButton:true,
      }, }); this.preview=preview; this.previewGestures.attach(preview.textarea,preview.renderedEl);
    preview.textarea.addEventListener('contextmenu',this.handlePreviewContextMenu); preview.renderedEl.addEventListener('contextmenu',this.handlePreviewContextMenu);
    this.syncNavigation(); syncPreviewCopyControls(preview,behavior); this.updatePreviewActions();
    if(this.renderedView) void this.setRenderedView(true); }
  private applyMarkdown(markdown:string):void{
    if(this.closed || markdown===this.markdown) return; this.markdown=markdown;
    if(this.preview){ this.preview.textarea.value=markdown; this.preview.textarea.scrollTop=0; }
    if(this.renderedView) void this.renderQueue.request(); else this.applyPendingPreviewScroll(); this.updatePreviewActions(); }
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
    // Any render already in flight belongs to the cleared content.
    this.renderGeneration++; this.markdown=''; this.pendingPreviewScroll=null;
    if(this.preview){ this.preview.textarea.value=''; this.preview.textarea.scrollTop=0; this.preview.goToInput.value=''; clearPreviewRendered(this.preview.renderedEl); this.preview.renderedEl.scrollTop=0; }
    this.previewNavigation={}; this.syncNavigation(); this.updatePreviewActions();
    if(this.tab==='quran') this.ayahInput?.focus(); else this.referenceInput?.focus(); }
  private async setRenderedView(value:boolean):Promise<void>{
    const ratio=this.capturePreviewRatio(), generation=++this.viewGeneration;
    this.renderedView=value; this.preview?.textarea.toggleClass('qhf-hidden',value); this.preview?.renderedEl.toggleClass('qhf-hidden',!value);
    if(value) await this.renderQueue.request();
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
    const generation=++this.renderGeneration; const container=this.preview.renderedEl; clearPreviewRendered(container);
    // Rotate the component so repeated previews do not accumulate Markdown children.
    const previous=this.renderComponent; const component=new Component(); this.renderComponent=component; component.load();
    try{ await MarkdownRenderer.render(this.app,markdown,container,'',component); }
    finally{ previous.unload(); }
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
  private async copyText(text:string,message:string):Promise<void>{
    try{
      if(!navigator.clipboard?.writeText) throw new Error('Clipboard copy is unavailable.');
      await navigator.clipboard.writeText(text); new Notice(message);
    }catch{ new Notice('Could not copy to clipboard.'); }
  }
  private readonly handlePreviewContextMenu=(event:MouseEvent):void=>{
    const preview=this.preview; if(!preview) return;
    showPreviewContextMenu({
      event, markdown:preview.textarea.value, renderedView:this.renderedView,
      textarea:preview.textarea, renderedEl:preview.renderedEl, navigation:this.previewNavigation,
      copyText:(text,message)=>{void this.copyText(text,message);},
      onJump:position=>{this.pendingPreviewScroll=position;},
    });
  };
  private async copyMarkdown(clean:boolean):Promise<void>{
    try{
      if(!navigator.clipboard?.writeText) throw new Error('Clipboard copy is unavailable.');
      const source=this.preview?.textarea.value ?? this.markdown;
      await navigator.clipboard.writeText(clean ? markdownToPlainText(source) : source);
      new Notice(clean ? 'Copied without callout.' : 'Copied to clipboard.');
    }catch{ new Notice('Could not copy to clipboard.'); }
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
      }finally{ if(isCurrent()) this.setBusy(false); }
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
    }finally{ if(isCurrent()) this.setBusy(false); }
  }
  private fetchTarget(generation:number):PreviewTarget{
    const isCurrent=()=>!this.closed && generation===this.fetchGeneration;
    return {
      setMarkdown:markdown=>{if(isCurrent()) this.applyMarkdown(markdown);}, setNavigation:navigation=>{if(isCurrent()) this.applyNavigation(navigation);},
    }; }
  private setBusy(busy:boolean):void{
    if(!this.fetchButton) return; this.fetchButton.disabled=busy; setButtonIcon(this.fetchButton,busy?'loader-circle':'download',busy?'Fetching…':'Fetch');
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
      if(controller.signal.aborted) return; this.collections=collections; this.collectionsLoaded=true; this.renderHadithPane();
    }catch(error){
      if(controller.signal.aborted) return; this.collectionsLoaded=true; this.collections=[]; this.renderHadithPane();
      this.errorEl?.setText(errorText(error,'Could not load Hadith books.')); }
  }
}
