import { Component, ItemView, MarkdownRenderer, Notice, Setting, setIcon, type ToggleComponent, type WorkspaceLeaf } from 'obsidian';
import { SURAH_NAMES } from '../core/quran';
import { formatHadithCollectionLabel, hadithCollectionOrder } from '../core/catalog';
import { parseHadithReferences, parseQuranReference } from '../parsing/references';
import type { CollectionDefinition, HadithReference, OutputOptions, QuranMergeNumbering, QuranRangeBase, QuranReference, QuranTableNumbering, TafsirDefinition } from '../domain/models';
import { groupTafsirDefinitions, type TafsirGroup } from '../core/tafsir';
import { languageName, languageTextLabel } from '../core/languages';
import type { PreviewNavigation, PreviewTarget } from './modals';
import { setButtonIcon, setSettingNameIcon } from './icons';
import { installViewAccessKeys } from './access-keys';
import { CoalescingRenderQueue } from './render-queue';

export const ALL_IN_ONE_VIEW_TYPE='quran-hadith-fetcher-all-in-one';

export interface AllInOneViewState {
  tab:'quran'|'hadith';
  surah:number;
  ayah:string;
  book:string;
  reference:string;
}

export interface AllInOneHadithCapabilities {
  arabic:boolean;
  grading:boolean;
  providerReference:boolean;
  providerReferenceDefault:boolean;
}

export interface AllInOneViewHost {
  getState():AllInOneViewState;
  saveState(state:AllInOneViewState):Promise<void>;
  quranOptions():OutputOptions;
  hadithOptions():OutputOptions;
  saveQuranOptions(options:OutputOptions):Promise<void>;
  saveHadithOptions(options:OutputOptions):Promise<void>;
  quranProviders():ReadonlyArray<{id:string;name:string}>;
  hadithProviders():ReadonlyArray<{id:string;name:string}>;
  tafsirProviders():ReadonlyArray<{id:string;name:string}>;
  quranProviderId():string;
  hadithProviderId():string;
  quranLanguage():string;
  hadithLanguage():string;
  tafsirProviderId():string;
  tafsirId():string;
  tafsirLanguage():string;
  quranFootnotesSupported():boolean;
  debugMode():boolean;
  accessKeysEnabled():boolean;
  setQuranProvider(id:string):Promise<void>;
  setHadithProvider(id:string):Promise<void>;
  setTafsirProvider(id:string):Promise<void>;
  setTafsirLanguage(id:string,language:string):Promise<void>;
  listTafsirs(providerId:string,signal:AbortSignal):Promise<TafsirDefinition[]>;
  listCollections(signal:AbortSignal):Promise<CollectionDefinition[]>;
  hadithCapabilities(collections:CollectionDefinition[]):AllInOneHadithCapabilities;
  fetchQuran(reference:QuranReference, options:OutputOptions, target:PreviewTarget, back:()=>void):Promise<void>;
  fetchHadith(collection:CollectionDefinition, references:HadithReference[], collections:CollectionDefinition[], options:OutputOptions, target:PreviewTarget, back:()=>void):Promise<void>;
  insertMarkdown(markdown:string):void;
}

/**
 * Workspace-tab version of the all-in-one fetcher. The controls and the live
 * preview occupy the same view so users can navigate, adjust ranges, and insert
 * without leaving the tab. Fetching is delegated to the host so provider,
 * formatting, and navigation behavior stays identical to the modal flow.
 */
export class AllInOneView extends ItemView {
  private readonly initialState:AllInOneViewState;
  private tab:'quran'|'hadith';
  private readonly quranOptions:OutputOptions;
  private readonly hadithOptions:OutputOptions;
  private collections:CollectionDefinition[]=[];
  private collectionsLoaded=false;
  private collectionsAbort?:AbortController;

  private quranPane?:HTMLElement;
  private hadithPane?:HTMLElement;
  private surahSelect?:HTMLSelectElement;
  private ayahInput?:HTMLInputElement;
  private collectionSelect?:HTMLSelectElement;
  private referenceInput?:HTMLInputElement;
  private providerReferenceToggle=false;
  private providerReferenceSetting?:Setting;
  private providerReferenceToggleComponent?:ToggleComponent;
  private providerReferenceUserChanged=false;
  private errorEl?:HTMLElement;
  private fetchButton?:HTMLButtonElement;
  private tafsirLanguageToken=0;
  private tafsirSelectorsEl?:HTMLElement;

  private previewText?:HTMLTextAreaElement;
  private renderedEl?:HTMLElement;
  private renderedView=true;
  private renderComponent=new Component();
  private readonly renderQueue=new CoalescingRenderQueue(
    ()=>this.renderRendered(),
    error=>console.warn('[Quran Hadith Fetcher] Preview render failed.',error),
  );
  private renderGeneration=0;
  private fetchGeneration=0;
  private closed=false;
  private markdown='';
  private previewNavigation:PreviewNavigation={};
  private goToRow?:HTMLElement;
  private goToInput?:HTMLInputElement;
  private rangeActions?:HTMLElement;
  private backButton?:HTMLButtonElement;
  private previousButton?:HTMLButtonElement;
  private nextButton?:HTMLButtonElement;
  private decreaseRangeButton?:HTMLButtonElement;
  private increaseRangeButton?:HTMLButtonElement;
  private copyButton?:HTMLButtonElement;
  private insertButton?:HTMLButtonElement;
  private destroyAccessKeys?:()=>void;

  constructor(leaf:WorkspaceLeaf, private readonly host:AllInOneViewHost){
    super(leaf);
    this.initialState=host.getState();
    this.tab=this.initialState.tab;
    this.quranOptions={...host.quranOptions()};
    this.hadithOptions={...host.hadithOptions()};
  }

  override getViewType():string { return ALL_IN_ONE_VIEW_TYPE; }
  override getDisplayText():string { return 'Quran & Hadith Fetcher'; }
  override getIcon(){ return 'book-open'; }

  protected override async onOpen():Promise<void>{
    this.closed=false;
    this.renderComponent.load();
    this.contentEl.empty();
    this.contentEl.addClass('qhf-aio-view');
    this.renderShell();
    this.destroyAccessKeys=installViewAccessKeys(this.contentEl,{
      enabled:()=>this.host.accessKeysEnabled(),
      suppressOtherKeybinds:true,
    });
    await this.loadCollections();
  }

  protected override async onClose():Promise<void>{
    // Invalidate in-flight fetches and renders before tearing down so their
    // late results cannot write into this (now detached) DOM.
    this.closed=true;
    this.fetchGeneration++;
    this.renderGeneration++;
    this.destroyAccessKeys?.();
    this.destroyAccessKeys=undefined;
    this.collectionsAbort?.abort();
    this.renderComponent.unload();
    this.contentEl.empty();
  }

  private renderShell():void{
    const controls=this.contentEl.createDiv({cls:'qhf-aio-controls'});
    const tabs=controls.createDiv({cls:'qhf-tabs'});
    const quranTab=tabs.createEl('button',{text:'Quran',cls:'qhf-tab'});
    const hadithTab=tabs.createEl('button',{text:'Hadith',cls:'qhf-tab'});
    setButtonIcon(quranTab,'book-open');
    setButtonIcon(hadithTab,'library');
    this.quranPane=controls.createDiv({cls:'qhf-tab-pane'});
    this.hadithPane=controls.createDiv({cls:'qhf-tab-pane'});
    this.renderQuranPane();
    this.renderHadithPane();
    this.errorEl=controls.createDiv({cls:'qhf-input-error'});
    const actions=controls.createDiv({cls:'qhf-aio-fetch-actions'});
    this.fetchButton=actions.createEl('button',{text:'Fetch',cls:'mod-cta'});
    setButtonIcon(this.fetchButton,'download');
    this.fetchButton.onclick=()=>{void this.fetchCurrent();};

    const syncTabs=()=>{
      quranTab.toggleClass('qhf-tab-active',this.tab==='quran');
      hadithTab.toggleClass('qhf-tab-active',this.tab==='hadith');
      this.quranPane?.toggleClass('qhf-tab-pane-hidden',this.tab!=='quran');
      this.hadithPane?.toggleClass('qhf-tab-pane-hidden',this.tab!=='hadith');
    };
    quranTab.onclick=()=>{
      if(this.tab==='quran')return;
      this.tab='quran';
      this.fetchGeneration++;
      this.setBusy(false);
      syncTabs();
      this.clearPreview();
      void this.persistState();
    };
    hadithTab.onclick=()=>{
      if(this.tab==='hadith')return;
      this.tab='hadith';
      this.fetchGeneration++;
      this.setBusy(false);
      syncTabs();
      this.clearPreview();
      void this.persistState();
    };
    syncTabs();

    const preview=this.contentEl.createDiv({cls:'qhf-aio-preview'});
    this.renderPreview(preview);
  }

  private renderQuranPane():void{
    if(!this.quranPane)return;
    const previousSurah=this.surahSelect?.value ?? String(this.initialState.surah);
    const previousAyah=this.ayahInput?.value ?? this.initialState.ayah;
    this.quranPane.empty();
    const providerSetting=new Setting(this.quranPane).setName('Quran provider');
    setSettingNameIcon(providerSetting,'cloud');
    providerSetting.addDropdown(dropdown=>{
      for(const provider of this.host.quranProviders()) dropdown.addOption(provider.id,provider.name);
      dropdown.setValue(this.host.quranProviderId()).onChange(value=>{void this.changeProvider('quran',value);});
    });
    const surahSetting=new Setting(this.quranPane).setName('Surah');
    setSettingNameIcon(surahSetting,'book-open');
    surahSetting.addDropdown(dropdown=>{
      this.surahSelect=dropdown.selectEl;
      SURAH_NAMES.forEach((name,index)=>{dropdown.addOption(String(index+1),`${String(index+1).padStart(3,'0')} ${name}`);});
      dropdown.setValue(previousSurah);
    });
    const ayahSetting=new Setting(this.quranPane).setName('Ayah');
    setSettingNameIcon(ayahSetting,'hash');
    ayahSetting.addText(input=>{
      this.ayahInput=input.inputEl;
      input.setPlaceholder('e.g. 1 or 1-5').setValue(previousAyah);
      this.ayahInput.inputMode='text';
    });
    this.toggle(this.quranPane,'Arabic text',()=>this.quranOptions.arabic,value=>{this.quranOptions.arabic=value;},()=>this.saveQuranOptions());
    this.toggle(this.quranPane,languageTextLabel(this.host.quranLanguage()),()=>this.quranOptions.english,value=>{this.quranOptions.english=value;},()=>this.saveQuranOptions());
    this.toggle(this.quranPane,'Insert link',()=>this.quranOptions.link,value=>{this.quranOptions.link=value;},()=>this.saveQuranOptions());
    if(this.host.quranFootnotesSupported()) this.toggle(this.quranPane,'Footnotes',()=>this.quranOptions.quranFootnotes,value=>{this.quranOptions.quranFootnotes=value;},()=>this.saveQuranOptions());
    else this.quranOptions.quranFootnotes=false;
    this.toggle(this.quranPane,'Tafsir',()=>this.quranOptions.tafsir,value=>{
      this.quranOptions.tafsir=value;
      this.tafsirSelectorsEl?.toggleClass('qhf-hidden',!value);
    },()=>this.saveQuranOptions());
    const tafsirSelectors=this.quranPane.createDiv({cls:'qhf-tafsir-selectors'});
    this.tafsirSelectorsEl=tafsirSelectors;
    tafsirSelectors.toggleClass('qhf-hidden',!this.quranOptions.tafsir);
    const tafsirProviderSetting=new Setting(tafsirSelectors).setName('Tafsir provider');
    setSettingNameIcon(tafsirProviderSetting,'book-open');
    tafsirProviderSetting.addDropdown(dropdown=>{
      for(const provider of this.host.tafsirProviders()) dropdown.addOption(provider.id,provider.name);
      dropdown.setValue(this.host.tafsirProviderId()).onChange(value=>{void this.changeTafsirProvider(value);});
    });
    const tafsirSetting=new Setting(tafsirSelectors).setName('Tafsir book');
    setSettingNameIcon(tafsirSetting,'book');
    const tafsirLanguageSetting=new Setting(tafsirSelectors).setName('Tafsir language');
    setSettingNameIcon(tafsirLanguageSetting,'languages');
    let bookSelect!:HTMLSelectElement;
    let languageSelect!:HTMLSelectElement;
    tafsirSetting.addDropdown(dropdown=>{
      bookSelect=dropdown.selectEl;
      bookSelect.replaceChildren(new Option('Loading…',''));
    });
    tafsirLanguageSetting.addDropdown(dropdown=>{
      languageSelect=dropdown.selectEl;
      languageSelect.replaceChildren(new Option('Loading…',''));
    });
    void this.loadTafsirOptions(bookSelect,languageSelect);
    if(this.host.debugMode()) this.toggle(this.quranPane,'Debug text',()=>this.quranOptions.debugText,value=>{this.quranOptions.debugText=value;},()=>this.saveQuranOptions());
    // Base dropdown plus per-base sub-settings, mirroring the modal version:
    // each base keeps its own persisted choices, and every change saves.
    let syncAyahSubSettings:()=>void=()=>{};
    const formattingSetting=new Setting(this.quranPane).setName('Ayah formatting');
    setSettingNameIcon(formattingSetting,'text');
    formattingSetting.addDropdown(dropdown=>dropdown
      .addOptions({
        'line-by-line':'Line by line',
        'merge-ayahs':'Merge Ayahs',
        'side-by-side-table':'Side-by-side using tables',
      })
      .setValue(this.quranOptions.quranRangeBase)
      .onChange(value=>{
        this.quranOptions.quranRangeBase=value as QuranRangeBase;
        syncAyahSubSettings();
        void this.saveQuranOptions();
      }));
    const lineAlternateSetting=new Setting(this.quranPane).setName('Alternate')
      .addToggle(toggle=>toggle.setValue(this.quranOptions.quranLineByLineAlternate).onChange(value=>{this.quranOptions.quranLineByLineAlternate=value;void this.saveQuranOptions();}));
    const lineNumberingSetting=new Setting(this.quranPane).setName('Numbering')
      .addToggle(toggle=>toggle.setValue(this.quranOptions.quranLineByLineNumbering).onChange(value=>{this.quranOptions.quranLineByLineNumbering=value;void this.saveQuranOptions();}));
    const mergeMushafSetting=new Setting(this.quranPane).setName('Mushaf-like')
      .addToggle(toggle=>toggle.setValue(this.quranOptions.quranMergeMushafLike).onChange(value=>{this.quranOptions.quranMergeMushafLike=value;void this.saveQuranOptions();}));
    const mergeNumberingSetting=new Setting(this.quranPane).setName('Numbering')
      .setDesc('Arabic numbers use Arabic-Indic digits in both blocks, English numbers use Western digits in both, and Both uses Arabic-Indic for Arabic text with Western digits for the translation.')
      .addDropdown(dropdown=>dropdown
        .addOptions({
          'off':'Off (no numbers)',
          'arabic':'Arabic numbers',
          'english':'English numbers',
          'both':'Both Arabic and English numbers',
        })
        .setValue(this.quranOptions.quranMergeNumbering)
        .onChange(value=>{this.quranOptions.quranMergeNumbering=value as QuranMergeNumbering;void this.saveQuranOptions();}));
    const tableNumberingSetting=new Setting(this.quranPane).setName('Numbering')
      .addDropdown(dropdown=>dropdown
        .addOptions({
          'off':'Off (no numbers)',
          'arabic':'Arabic numbers',
          'english':'English numbers',
        })
        .setValue(this.quranOptions.quranTableNumbering)
        .onChange(value=>{this.quranOptions.quranTableNumbering=value as QuranTableNumbering;void this.saveQuranOptions();}));
    syncAyahSubSettings=()=>{
      lineAlternateSetting.settingEl.toggleClass('qhf-hidden',this.quranOptions.quranRangeBase!=='line-by-line');
      lineNumberingSetting.settingEl.toggleClass('qhf-hidden',this.quranOptions.quranRangeBase!=='line-by-line');
      mergeMushafSetting.settingEl.toggleClass('qhf-hidden',this.quranOptions.quranRangeBase!=='merge-ayahs');
      mergeNumberingSetting.settingEl.toggleClass('qhf-hidden',this.quranOptions.quranRangeBase!=='merge-ayahs');
      tableNumberingSetting.settingEl.toggleClass('qhf-hidden',this.quranOptions.quranRangeBase!=='side-by-side-table');
    };
    syncAyahSubSettings();
  }

  private renderHadithPane():void{
    if(!this.hadithPane)return;
    const previousBook=this.collectionSelect?.value || this.initialState.book;
    const previousReference=this.referenceInput?.value || this.initialState.reference;
    this.hadithPane.empty();
    const hadithProviderSetting=new Setting(this.hadithPane).setName('Hadith provider');
    setSettingNameIcon(hadithProviderSetting,'library');
    hadithProviderSetting.addDropdown(dropdown=>{
      for(const provider of this.host.hadithProviders()) dropdown.addOption(provider.id,provider.name);
      dropdown.setValue(this.host.hadithProviderId()).onChange(value=>{void this.changeProvider('hadith',value);});
    });
    if(!this.collections.length){
      // No provider reference toggle can be shown, so a value left over from a
      // previous provider must not be used to flag references.
      this.providerReferenceToggle=false;
      this.providerReferenceToggleComponent=undefined;
      this.providerReferenceSetting=undefined;
      this.providerReferenceUserChanged=false;
      this.hadithPane.createDiv({
        cls:'qhf-aio-empty',
        text:this.collectionsLoaded ? 'No Hadith books are available for the current provider.' : 'Loading Hadith books…',
      });
      return;
    }
    const capabilities=this.host.hadithCapabilities(this.collections);
    const bookSetting=new Setting(this.hadithPane).setName('Hadith book');
    setSettingNameIcon(bookSetting,'book');
    bookSetting.addDropdown(dropdown=>{
      this.collectionSelect=dropdown.selectEl;
      const sorted=[...this.collections].sort((a,b)=>hadithCollectionOrder(a.id)-hadithCollectionOrder(b.id)||a.name.localeCompare(b.name));
      for(const collection of sorted) dropdown.addOption(collection.id,formatHadithCollectionLabel(collection));
      const initialBook=sorted.find(collection=>collection.id===previousBook)?.id ?? sorted[0]?.id;
      if(initialBook) dropdown.setValue(initialBook);
    });
    const referenceSetting=new Setting(this.hadithPane).setName('Reference');
    setSettingNameIcon(referenceSetting,'hash');
    referenceSetting.addText(input=>{
      this.referenceInput=input.inputEl;
      input.setPlaceholder('e.g. 1, 5, 10-15').setValue(previousReference);
      this.referenceInput.inputMode='text';
    });
    if(capabilities.providerReference){
      this.providerReferenceUserChanged=false;
      this.providerReferenceToggle=capabilities.providerReferenceDefault;
      this.providerReferenceSetting=new Setting(this.hadithPane).setName('Use in-book reference').setDesc('Use the provider\'s internal Sahih Muslim numbering.');
      this.providerReferenceSetting.addToggle(toggle=>{
        this.providerReferenceToggleComponent=toggle;
        toggle.setValue(this.providerReferenceToggle).onChange(value=>{this.providerReferenceToggle=value;this.providerReferenceUserChanged=true;});
      });
      const select=this.collectionSelect;
      if(select) select.onchange=()=>this.syncProviderReferenceVisibility();
      this.syncProviderReferenceVisibility();
    }else{
      // The toggle is gone for this provider, so its state must not survive and
      // re-flag references with referenceSystem:'provider'.
      this.providerReferenceToggle=false;
      this.providerReferenceToggleComponent=undefined;
      this.providerReferenceSetting=undefined;
      this.providerReferenceUserChanged=false;
    }
    if(capabilities.arabic) this.toggle(this.hadithPane,'Arabic text',()=>this.hadithOptions.arabic,value=>{this.hadithOptions.arabic=value;},()=>this.saveHadithOptions());
    else this.hadithOptions.arabic=false;
    this.toggle(this.hadithPane,languageTextLabel(this.host.hadithLanguage()),()=>this.hadithOptions.english,value=>{this.hadithOptions.english=value;},()=>this.saveHadithOptions());
    if(capabilities.grading) this.toggle(this.hadithPane,'Grading',()=>this.hadithOptions.grading,value=>{this.hadithOptions.grading=value;},()=>this.saveHadithOptions());
    this.toggle(this.hadithPane,'Insert link',()=>this.hadithOptions.link,value=>{this.hadithOptions.link=value;},()=>this.saveHadithOptions());
    if(this.host.debugMode()) this.toggle(this.hadithPane,'Debug text',()=>this.hadithOptions.debugText,value=>{this.hadithOptions.debugText=value;},()=>this.saveHadithOptions());
  }

  private syncProviderReferenceVisibility():void{
    const isMuslim=this.collectionSelect?.value.toLowerCase()==='muslim';
    this.providerReferenceSetting?.settingEl.toggleClass('qhf-hidden',!isMuslim);
    if(!isMuslim){
      this.providerReferenceToggle=false;
      this.providerReferenceToggleComponent?.setValue(false);
    } else if(!this.providerReferenceUserChanged){
      const capabilities=this.host.hadithCapabilities(this.collections);
      this.providerReferenceToggle=capabilities.providerReferenceDefault;
      this.providerReferenceToggleComponent?.setValue(this.providerReferenceToggle);
    }
  }

  private async changeTafsirProvider(id:string):Promise<void>{
    this.errorEl?.empty();
    try{
      await this.host.setTafsirProvider(id);
      this.clearPreview();
      this.renderQuranPane();
    }catch(error){
      this.errorEl?.setText(error instanceof Error ? error.message : 'Could not change the Tafsir provider.');
    }
  }

  private async loadTafsirOptions(bookSelect:HTMLSelectElement,languageSelect:HTMLSelectElement):Promise<void>{
    const providerId=this.host.tafsirProviderId();
    const token=++this.tafsirLanguageToken;
    try{
      const tafsirs=await this.host.listTafsirs(providerId,new AbortController().signal);
      if(token!==this.tafsirLanguageToken || !bookSelect.isConnected || !languageSelect.isConnected || providerId!==this.host.tafsirProviderId()) return;
      const groups=groupTafsirDefinitions(tafsirs);
      if(!groups.length){
        bookSelect.replaceChildren(new Option('Unavailable',''));
        languageSelect.replaceChildren(new Option('Unavailable',''));
        return;
      }
      bookSelect.replaceChildren(...groups.map(group=>new Option(group.name,group.id)));
      const currentId=this.host.tafsirId();
      const selectedGroup=groups.find(group=>group.definitions.some(definition=>definition.id===currentId)) ?? groups[0]!;
      bookSelect.value=selectedGroup.id;

      const renderLanguages=(group:TafsirGroup,preferredId:string,preferredLanguage:string):TafsirDefinition=>{
        const editions=group.definitions;
        languageSelect.replaceChildren(...editions.map(edition=>new Option(languageName(edition.language),`${edition.id}\u0000${edition.language}`)));
        const chosen=editions.find(edition=>edition.id===preferredId)
          ?? editions.find(edition=>edition.language.toLowerCase()===preferredLanguage.toLowerCase())
          ?? editions[0]!;
        languageSelect.value=`${chosen.id}\u0000${chosen.language}`;
        return chosen;
      };

      renderLanguages(selectedGroup,currentId,this.host.tafsirLanguage());
      bookSelect.onchange=()=>{
        const group=groups.find(item=>item.id===bookSelect.value) ?? groups[0]!;
        const chosen=renderLanguages(group,'',this.host.tafsirLanguage());
        void this.changeTafsirLanguage(chosen.id,chosen.language);
      };
      languageSelect.onchange=()=>{
        const [id,language]=languageSelect.value.split('\u0000');
        if(id&&language) void this.changeTafsirLanguage(id,language);
      };
    }catch{
      if(token===this.tafsirLanguageToken && bookSelect.isConnected && languageSelect.isConnected){
        bookSelect.replaceChildren(new Option('Unavailable',''));
        languageSelect.replaceChildren(new Option('Unavailable',''));
      }
    }
  }

  private async changeTafsirLanguage(id:string,language:string):Promise<void>{
    this.errorEl?.empty();
    try{
      await this.host.setTafsirLanguage(id,language);
    }catch(error){
      this.errorEl?.setText(error instanceof Error ? error.message : 'Could not change the Tafsir language.');
    }
  }

  private async changeProvider(kind:'quran'|'hadith',id:string):Promise<void>{
    this.errorEl?.empty();
    try{
      if(kind==='quran'){
        await this.host.setQuranProvider(id);
        if(!this.host.quranFootnotesSupported()) this.quranOptions.quranFootnotes=false;
        this.clearPreview();
        this.renderQuranPane();
      }else{
        await this.host.setHadithProvider(id);
        this.clearPreview();
        await this.loadCollections();
      }
    }catch(error){
      this.errorEl?.setText(error instanceof Error ? error.message : 'Could not change the provider.');
    }
  }

  private toggle(parent:HTMLElement,name:string,get:()=>boolean,set:(value:boolean)=>void,persist:()=>void):void{
    new Setting(parent).setName(name).addToggle(toggle=>toggle.setValue(get()).onChange(value=>{set(value);persist();}));
  }

  private renderPreview(parent:HTMLElement):void{
    const header=parent.createDiv({cls:'qhf-aio-preview-header'});
    header.createEl('strong',{text:'Preview'});
    const renderedLabel=header.createEl('label',{cls:'qhf-aio-rendered-toggle'});
    const renderedCheckbox=renderedLabel.createEl('input',{type:'checkbox'});
    renderedCheckbox.checked=this.renderedView;
    renderedCheckbox.onchange=()=>{void this.setRenderedView(renderedCheckbox.checked);};
    const renderedIcon=renderedLabel.createSpan({cls:'qhf-inline-icon'});
    setIcon(renderedIcon,'eye');
    renderedLabel.createSpan({text:'Rendered view'});

    this.previewText=parent.createEl('textarea',{cls:'qhf-preview qhf-preview-scroll'});
    this.previewText.value=this.markdown;
    this.previewText.placeholder='Fetch a reference to see the preview.';
    this.previewText.readOnly=false;
    this.previewText.rows=24;
    this.previewText.spellcheck=false;
    this.previewText.addEventListener('input',()=>{
      this.markdown=this.previewText?.value ?? '';
      this.updatePreviewActions();
      if(this.renderedView) void this.renderQueue.request();
    });
    this.renderedEl=parent.createDiv({cls:'qhf-preview-rendered markdown-rendered qhf-hidden'});

    const controlsRow=parent.createDiv({cls:'qhf-preview-controls'});
    this.goToRow=controlsRow.createDiv({cls:'qhf-preview-goto'});
    this.goToRow.createSpan({text:'Go to:'});
    this.goToInput=this.goToRow.createEl('input',{type:'text',cls:'qhf-preview-goto-input'});
    this.goToInput.placeholder='e.g. 2:255 or 1000-1010';
    const go=this.goToRow.createEl('button',{text:'Go'});
    setButtonIcon(go,'arrow-right');
    const submitGo=()=>{
      const value=this.goToInput?.value.trim();
      if(value) this.previewNavigation.onGoTo?.(value);
    };
    go.onclick=submitGo;
    this.goToInput.addEventListener('keydown',event=>{
      if(event.key==='Enter'){event.preventDefault();submitGo();}
    });

    this.rangeActions=controlsRow.createDiv({cls:'qhf-preview-range-actions'});
    this.decreaseRangeButton=this.rangeActions.createEl('button',{cls:'qhf-preview-range-button'});
    setIcon(this.decreaseRangeButton,'minus');
    this.decreaseRangeButton.createSpan({text:'Decrease Range'});
    this.decreaseRangeButton.setAttribute('title','Decrease Range by 1. Right-click to decrease by 5.');
    this.decreaseRangeButton.onclick=()=>this.previewNavigation.onDecreaseRange?.();
    this.decreaseRangeButton.oncontextmenu=event=>{
      if(!this.previewNavigation.onDecreaseRangeBy5) return;
      event.preventDefault();
      this.previewNavigation.onDecreaseRangeBy5();
    };
    this.increaseRangeButton=this.rangeActions.createEl('button',{cls:'qhf-preview-range-button'});
    setIcon(this.increaseRangeButton,'plus');
    this.increaseRangeButton.createSpan({text:'Increase Range'});
    this.increaseRangeButton.setAttribute('title','Increase Range by 1. Right-click to increase by 5.');
    this.increaseRangeButton.onclick=()=>this.previewNavigation.onIncreaseRange?.();
    this.increaseRangeButton.oncontextmenu=event=>{
      if(!this.previewNavigation.onIncreaseRangeBy5) return;
      event.preventDefault();
      this.previewNavigation.onIncreaseRangeBy5();
    };

    const row=parent.createDiv({cls:'qhf-modal-actions qhf-aio-preview-actions'});
    const nav=row.createDiv({cls:'qhf-preview-nav'});
    this.previousButton=nav.createEl('button',{cls:'qhf-preview-nav-button'});
    setIcon(this.previousButton,'chevron-left');
    this.previousButton.createSpan({text:'Previous'});
    this.previousButton.setAttribute('title','Previous. Right-click to shift the whole range one step back.');
    this.previousButton.onclick=()=>this.previewNavigation.onPrevious?.();
    this.previousButton.oncontextmenu=event=>{
      if(!this.previewNavigation.onShiftPrevious) return;
      event.preventDefault();
      this.previewNavigation.onShiftPrevious();
    };
    this.nextButton=nav.createEl('button',{cls:'qhf-preview-nav-button'});
    setIcon(this.nextButton,'chevron-right');
    this.nextButton.createSpan({text:'Next'});
    this.nextButton.setAttribute('title','Next. Right-click to shift the whole range one step forward.');
    this.nextButton.onclick=()=>this.previewNavigation.onNext?.();
    this.nextButton.oncontextmenu=event=>{
      if(!this.previewNavigation.onShiftNext) return;
      event.preventDefault();
      this.previewNavigation.onShiftNext();
    };
    this.backButton=row.createEl('button',{text:'Back'});
    setButtonIcon(this.backButton,'arrow-left');
    this.backButton.onclick=()=>this.previewNavigation.onBack?.();
    this.copyButton=row.createEl('button',{text:'Copy'});
    setButtonIcon(this.copyButton,'copy');
    this.copyButton.setAttribute('title','Copy to clipboard. Right-click to copy without closing anything.');
    this.copyButton.onclick=()=>{void this.copyMarkdown();};
    this.copyButton.oncontextmenu=event=>{
      event.preventDefault();
      void this.copyMarkdown();
    };
    this.insertButton=row.createEl('button',{text:'Insert',cls:'mod-cta'});
    setButtonIcon(this.insertButton,'check');
    this.insertButton.onclick=()=>{
      const value=this.previewText?.value ?? this.markdown;
      if(value)this.host.insertMarkdown(value);
    };

    this.syncNavigation();
    this.updatePreviewActions();
    if(this.renderedView) void this.setRenderedView(true);
  }

  private applyMarkdown(markdown:string):void{
    if(this.closed || markdown===this.markdown) return;
    this.markdown=markdown;
    if(this.previewText){
      this.previewText.value=markdown;
      this.previewText.scrollTop=0;
    }
    if(this.renderedView) void this.renderQueue.request();
    this.updatePreviewActions();
  }

  private applyNavigation(navigation:PreviewNavigation):void{
    if(this.closed) return;
    this.previewNavigation=navigation;
    if(this.goToInput) this.goToInput.value=navigation.currentReference ?? '';
    this.syncNavigation();
  }

  private syncNavigation():void{
    this.backButton?.toggleClass('qhf-hidden',!this.previewNavigation.onBack);
    this.previousButton?.toggleClass('qhf-hidden',!this.previewNavigation.onPrevious);
    this.nextButton?.toggleClass('qhf-hidden',!this.previewNavigation.onNext);
    this.rangeActions?.toggleClass('qhf-hidden',!this.previewNavigation.onDecreaseRange&&!this.previewNavigation.onIncreaseRange);
    this.decreaseRangeButton?.toggleClass('qhf-hidden',!this.previewNavigation.onDecreaseRange);
    this.increaseRangeButton?.toggleClass('qhf-hidden',!this.previewNavigation.onIncreaseRange);
    this.goToRow?.toggleClass('qhf-hidden',!this.previewNavigation.onGoTo);
  }

  private updatePreviewActions():void{
    const enabled=this.markdown.length>0;
    if(this.insertButton) this.insertButton.disabled=!enabled;
    if(this.copyButton) this.copyButton.disabled=!enabled;
  }

  private clearPreview():void{
    // Any render already in flight belongs to the cleared content.
    this.renderGeneration++;
    this.markdown='';
    if(this.previewText) this.previewText.value='';
    if(this.goToInput) this.goToInput.value='';
    this.renderedEl?.empty();
    this.previewNavigation={};
    this.syncNavigation();
    this.updatePreviewActions();
    if(this.tab==='quran') this.ayahInput?.focus();
    else this.referenceInput?.focus();
  }

  private async setRenderedView(value:boolean):Promise<void>{
    this.renderedView=value;
    this.previewText?.toggleClass('qhf-hidden',value);
    this.renderedEl?.toggleClass('qhf-hidden',!value);
    if(value) await this.renderQueue.request();
  }

  private async renderRendered():Promise<void>{
    // After close the queue may still drain; never create or load a Component or
    // write Markdown into the detached view.
    if(this.closed || !this.renderedEl) return;
    // Direct edits with Rendered view off must be visible when it is turned on.
    if(this.previewText) this.markdown=this.previewText.value;
    const markdown=this.markdown;
    const generation=++this.renderGeneration;
    const container=this.renderedEl;
    container.empty();
    // Rotate the component so repeated previews do not accumulate Markdown children.
    const previous=this.renderComponent;
    const component=new Component();
    this.renderComponent=component;
    component.load();
    try{
      await MarkdownRenderer.render(this.app,markdown,container,'',component);
    }finally{
      previous.unload();
    }
    if(generation!==this.renderGeneration){
      // Cleared or superseded while the renderer worked: drop the late output.
      if(this.renderComponent===component) container.empty();
    }
  }

  private async copyMarkdown():Promise<void>{
    try{
      if(!navigator.clipboard?.writeText) throw new Error('Clipboard copy is unavailable.');
      await navigator.clipboard.writeText(this.previewText?.value ?? this.markdown);
      new Notice('Copied to clipboard.');
    }catch{
      new Notice('Could not copy to clipboard.');
    }
  }

  private async fetchCurrent():Promise<void>{
    if(this.closed || !this.errorEl) return;
    this.errorEl.empty();
    // A tab switch or a newer fetch invalidates this one; its results must never
    // reach the shared preview.
    const generation=++this.fetchGeneration;
    const isCurrent=()=>!this.closed && generation===this.fetchGeneration;
    if(this.tab==='quran'){
      if(!this.surahSelect||!this.ayahInput) return;
      const reference=parseQuranReference(`${this.surahSelect.value}:${normalizeRange(this.ayahInput.value)}`);
      if(!reference){this.errorEl.setText('Enter a valid Ayah number or range.');return;}
      this.setBusy(true);
      try{
        await this.persistState();
        if(!isCurrent()) return;
        await this.host.fetchQuran(reference,{...this.quranOptions},this.fetchTarget(generation),()=>{if(isCurrent()) this.clearPreview();});
      }finally{
        if(isCurrent()) this.setBusy(false);
      }
      return;
    }
    if(!this.collectionSelect||!this.referenceInput) return;
    const collection=this.collections.find(item=>item.id===this.collectionSelect?.value);
    if(!collection){this.errorEl.setText('Select a Hadith book.');return;}
    const normalized=normalizeRange(this.referenceInput.value).toLowerCase();
    const references=parseHadithReferences(`${collection.id}:${normalized}`)?.map(reference=>this.providerReferenceToggle ? {...reference,referenceSystem:'provider' as const} : reference);
    if(!references){this.errorEl.setText('Enter a valid Hadith reference or range.');return;}
    const options={...this.hadithOptions};
    if(!this.host.hadithCapabilities(this.collections).arabic) options.arabic=false;
    this.setBusy(true);
    try{
      await this.persistState();
      if(!isCurrent()) return;
      await this.host.fetchHadith(collection,references,this.collections,options,this.fetchTarget(generation),()=>{if(isCurrent()) this.clearPreview();});
    }finally{
      if(isCurrent()) this.setBusy(false);
    }
  }

  /** Preview target for one fetch; stale generations are silently ignored. */
  private fetchTarget(generation:number):PreviewTarget{
    const isCurrent=()=>!this.closed && generation===this.fetchGeneration;
    return {
      setMarkdown:markdown=>{if(isCurrent()) this.applyMarkdown(markdown);},
      setNavigation:navigation=>{if(isCurrent()) this.applyNavigation(navigation);},
    };
  }

  private setBusy(busy:boolean):void{
    if(!this.fetchButton) return;
    this.fetchButton.disabled=busy;
    setButtonIcon(this.fetchButton,busy?'loader-circle':'download',busy?'Fetching…':'Fetch');
    if(busy) this.fetchButton.querySelector('svg')?.addClass('qhf-loading-icon');
  }

  private currentState():AllInOneViewState{
    return {
      tab:this.tab,
      surah:Number(this.surahSelect?.value ?? this.initialState.surah),
      ayah:this.ayahInput?.value ?? this.initialState.ayah,
      book:this.collectionSelect?.value ?? this.initialState.book,
      reference:this.referenceInput?.value ?? this.initialState.reference,
    };
  }

  private async persistState():Promise<void>{
    await this.host.saveState(this.currentState());
  }

  private saveQuranOptions():void{
    void this.host.saveQuranOptions({...this.quranOptions});
  }

  private saveHadithOptions():void{
    void this.host.saveHadithOptions({...this.hadithOptions});
  }

  private async loadCollections():Promise<void>{
    this.collectionsAbort?.abort();
    const controller=new AbortController();
    this.collectionsAbort=controller;
    try{
      const collections=await this.host.listCollections(controller.signal);
      if(controller.signal.aborted) return;
      this.collections=collections;
      this.collectionsLoaded=true;
      this.renderHadithPane();
    }catch(error){
      if(controller.signal.aborted) return;
      this.collectionsLoaded=true;
      this.collections=[];
      this.renderHadithPane();
      this.errorEl?.setText(error instanceof Error ? error.message : 'Could not load Hadith books.');
    }
  }
}

function normalizeRange(value:string):string{
  return value.replace(/\s*[-–—]\s*/u,'-').trim();
}
