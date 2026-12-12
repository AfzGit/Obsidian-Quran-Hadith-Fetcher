import { formatScholarName } from '../core/names';
import { SURAH_NAMES } from '../core/quran';
import { Menu, Component, FuzzySuggestModal, MarkdownRenderer, Modal, Notice, Setting, setIcon, type App, type FuzzyMatch, type IconName, type SearchResult, type ToggleComponent } from 'obsidian';
import type { CollectionDefinition, HadithReference, OutputOptions, ProviderKind, QuranMergeNumbering, QuranRangeBase, QuranReference, QuranTableNumbering, TafsirDefinition } from '../domain/models';
import type { InstalledOfflineDatabase, OfflineCatalogInfo, OfflineDatabaseDefinition, OfflineInstallProgress } from '../domain/offline';
import type { ReplacementRule } from '../core/normalization';
import { listNavigationDirection } from '../core/list-navigation';
import { scrollRatio, scrollTopForRatio } from '../core/preview-scroll';
import { formatHadithCollectionLabel, hadithCollectionOrder, normalizeHadithCollectionMetadata } from '../core/catalog';
import { groupTafsirDefinitions, type TafsirGroup } from '../core/tafsir';
import { languageName, languageTextLabel, sanitizeLanguageCode } from '../core/languages';
import { formatCatalogAge, mergeOfflineCatalog } from '../core/offline-catalog-cache';
import { filterOfflineDefinitions, OFFLINE_PAGE_SIZE, offlineInstallAction, offlineLanguageCodes, paginateOfflineDefinitions, sortOfflineDefinitionsByType, type OfflineTypeFilters } from '../core/offline-filter';
import { parseHadithReferences, parseQuranReference } from '../parsing/references';
import { setButtonIcon, setSettingNameIcon } from './icons';
import { destroyModalAccessKeys, installModalAccessKeys } from './access-keys';
import { CoalescingRenderQueue } from './render-queue';
import { findPreviewLinkAt, previewLinkMenuLabel, previewLinksCopyText, type PreviewLink } from '../core/preview-links';
import { downloadDomain, downloadProgressTitle, formatByteSize, installSuccessMessage, removeSuccessMessage } from '../core/offline-feedback';
import { dataManifestUpdateState, type DataManifestUpdateState } from '../core/data-manifest';
import { offlineKindLabel, offlineProviderText, offlineSearchMatches, offlineSearchText } from '../core/offline-search';

interface OfflineProviderSummary { id:string; name:string; kind:ProviderKind; }



/**
 * Normalize searchable UI labels without changing the underlying stored value.
 * NFKC collapses compatible Unicode forms and the fixed English locale makes search
 * behavior deterministic across devices with different locale settings.
 */
export function normalizeChoiceText(value:string):string { return value.normalize('NFKC').trim().toLocaleLowerCase('en-US'); }

const alphanumericCollator=new Intl.Collator('en-US',{numeric:true,sensitivity:'base'});

/**
 * Enter submits a dialog only from a plain text field. A focused button,
 * select, textarea, or link already handles Enter itself, so the capture-phase
 * listener must leave that keypress alone.
 */
function isEnterSubmitTarget(event:KeyboardEvent):boolean{
  if(event.defaultPrevented) return false;
  const target=event.target;
  return !(target instanceof HTMLElement && target.closest('button, select, textarea, a'));
}

/**
 * Keep list search deterministic and ordered. Unlike Obsidian's fuzzy ranking,
 * matches are returned in the same alphanumeric order as the underlying list, so
 * a query such as "4" puts "004" before "040" instead of letting fuzzy scoring
 * reorder the options. Matching itself delegates to offlineSearchMatches so
 * root-style queries ("frq" for Al-Furqan, Arabic roots, diacritic variants)
 * match too; the highlight ranges below still come from plain substring hits,
 * so a root-only match simply has no highlighted range.
 */
function searchableSuggestions<T>(items:readonly T[],query:string,getText:(item:T)=>string):FuzzyMatch<T>[]{
  const tokens=normalizeChoiceText(query).split(/\s+/u).filter(Boolean);
  // Label normalization is the expensive part of a suggestion pass; do it once
  // per item and reuse the raw text for the final ordering.
  const prepared=items.map(item=>{const text=getText(item);return {item,text,normalized:normalizeChoiceText(text)};});
  const matches:Array<{item:T;text:string;match:SearchResult}>=[];
  for(const {item,text,normalized} of prepared){
    if(tokens.length && !offlineSearchMatches(normalized,query)) continue;
    const ranges:SearchResult['matches']=[];
    for(const token of tokens){
      let index=normalized.indexOf(token);
      while(index>=0){
        ranges.push([index,index+token.length]);
        index=normalized.indexOf(token,index+token.length);
      }
    }
    matches.push({item,text,match:{score:0,matches:ranges}});
  }
  matches.sort((a,b)=>alphanumericCollator.compare(a.text,b.text));
  return matches.map(({item,match})=>({item,match}));
}

function decodeHtmlEntities(value:string):string {
  return value
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&quot;|&#x22;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, n:string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n:string) => String.fromCodePoint(parseInt(n,16)));
}

// Modal implementations below keep drafts local until their primary action is
// confirmed. Cancel/Escape must be side-effect free, which is particularly important
// for Add Conversion: an unsaved draft must never create an empty settings row.
export class InputModal extends Modal {
  private input!: HTMLInputElement;
  private errorEl!: HTMLElement;
  private useProviderReference=false;
  constructor(app:App, private readonly title:string, private readonly placeholder:string, private readonly initial:string, private readonly onSubmit:(value:string,useProviderReference?:boolean)=>void|Promise<void>, private readonly onCancel:()=>void, private readonly validateInput?:(value:string,useProviderReference?:boolean)=>string|null, private readonly inputMode:HTMLInputElement['inputMode']='numeric', private readonly inputType:HTMLInputElement['type']='text', private readonly options?:{allowProviderReference?:boolean;providerReferenceDefault?:boolean;providerReferenceDescription?:string;warning?:string;onBack?:()=>void}){ super(app); }
  override onOpen():void {
    installModalAccessKeys(this);
    this.contentEl.empty();
    this.titleEl.setText(this.title);
    if(this.options?.warning) this.contentEl.createDiv({text:this.options.warning,cls:'qhf-input-warning mod-warning',attr:{role:'alert'}});
    if(this.options?.allowProviderReference){
      this.useProviderReference=this.options.providerReferenceDefault === true;
      new Setting(this.contentEl)
        .setName('Use in-book reference')
        .setDesc(this.options.providerReferenceDescription ?? 'Use this provider\'s internal Sahih Muslim numbering instead of the canonical reference system.')
        .addToggle(t=>t.setValue(this.useProviderReference).onChange(v=>{this.useProviderReference=v;}));
    }
    const referenceSetting=new Setting(this.contentEl).setName('Reference');
    referenceSetting.settingEl.addClass('qhf-reference-input-setting');
    referenceSetting.addText(t=>{this.input=t.inputEl;t.setPlaceholder(this.placeholder).setValue(this.initial);this.input.type=this.inputType;this.input.inputMode=this.inputMode;this.input.autocomplete='off';this.input.spellcheck=false;});
    this.errorEl=this.contentEl.createDiv({cls:'qhf-input-error'});
    const row=this.contentEl.createDiv({cls:'qhf-modal-actions'});
    if(this.options?.onBack){
      const back=row.createEl('button',{text:'Back'});
      setButtonIcon(back,'arrow-left');
      back.onclick=()=>{this.close();this.options?.onBack?.();};
    }
    const cancel=row.createEl('button',{text:'Cancel'});
    setButtonIcon(cancel,'x');
    cancel.onclick=()=>{this.close();this.onCancel();};
    const submit=row.createEl('button',{text:'Continue',cls:'mod-cta'});
    setButtonIcon(submit,'check');
    const submitValue=()=>{
      const value=this.input.value.trim();
      const error=this.validateInput?.(value,this.useProviderReference) ?? null;
      if(error){this.errorEl.setText(error);this.input.addClass('qhf-invalid');this.input.setAttribute('aria-invalid','true');this.input.focus();return;}
      this.input.removeClass('qhf-invalid');
      this.input.removeAttribute('aria-invalid');
      this.errorEl.empty();
      this.close();
      void this.onSubmit(value,this.useProviderReference);
    };
    submit.onclick=submitValue;
    this.input.addEventListener('keydown',(e)=>{if(e.key==='Enter'){e.preventDefault();submitValue();}if(e.key==='Escape'){this.close();this.onCancel();}});
    window.setTimeout(()=>this.input.focus(),0);
  }
  override onClose():void { destroyModalAccessKeys(this); this.contentEl.empty(); }
}

/**
 * Fuzzy suggestion list with Ctrl/Alt+J and Ctrl/Alt+K navigation.
 *
 * Obsidian's suggestion list already handles the arrow keys, so the custom
 * shortcuts forward to those keys instead of duplicating its selection state.
 */
abstract class ListNavigableSuggestModal<T> extends FuzzySuggestModal<T> {
  private listKeyHandler?: (event:KeyboardEvent)=>void;

  override onOpen():void{
    installModalAccessKeys(this);
    void super.onOpen();
    this.listKeyHandler=event=>{
      const direction=listNavigationDirection(event);
      if(!direction) return;
      event.preventDefault();
      event.stopPropagation();
      const key=direction==='down' ? 'ArrowDown' : 'ArrowUp';
      this.inputEl.dispatchEvent(new KeyboardEvent('keydown',{key,code:key,bubbles:true,cancelable:true}));
    };
    this.containerEl.addEventListener('keydown',this.listKeyHandler,{capture:true});
  }

  override onClose():void{
    destroyModalAccessKeys(this);
    if(this.listKeyHandler){
      this.containerEl.removeEventListener('keydown',this.listKeyHandler,{capture:true});
      this.listKeyHandler=undefined;
    }
    super.onClose();
  }
}

export class ChoiceModal<T> extends ListNavigableSuggestModal<T> {
  constructor(
    app:App,
    private readonly items:T[],
    private readonly getText:(item:T)=>string,
    private readonly onChoose:(item:T)=>void|Promise<void>,
    placeholder='Choose…',
  ){ super(app); this.setPlaceholder(placeholder); }
  override getItems():T[]{ return this.items; }
  override getItemText(item:T):string{ return this.getText(item); }
  override onChooseItem(item:T):void{ this.close(); void this.onChoose(item); }
}

export interface CommandVisibilityItem { id:string; name:string; enabled:boolean; }

export class CommandVisibilityModal extends Modal {
  constructor(
    app:App,
    private readonly items:CommandVisibilityItem[],
    private readonly onSave:(enabled:Record<string,boolean>)=>void|Promise<void>,
  ){ super(app); }
  override onOpen():void {
    installModalAccessKeys(this);
    this.contentEl.empty();
    this.titleEl.setText('Command palette');
    const draft=Object.fromEntries(this.items.map(item=>[item.id,item.enabled]));
    for(const item of this.items){
      new Setting(this.contentEl).setName(item.name).addToggle(t=>t.setValue(item.enabled).onChange(v=>{draft[item.id]=v;}));
    }
    const row=this.contentEl.createDiv({cls:'qhf-modal-actions'});
    const cancel=row.createEl('button',{text:'Cancel'});
    setButtonIcon(cancel,'x');
    cancel.onclick=()=>this.close();
    const save=row.createEl('button',{text:'Save',cls:'mod-cta'});
    setButtonIcon(save,'save');
    save.onclick=()=>{this.close();void this.onSave(draft);};
  }
  override onClose():void{ destroyModalAccessKeys(this); this.contentEl.empty(); }
}

const SURAH_CHOICES:{number:number;name:string}[]=SURAH_NAMES.map((name,index)=>({number:index+1,name}));

export class QuranSurahModal extends ListNavigableSuggestModal<{number:number;name:string}> {
  constructor(app:App, private readonly onChoose:(surah:number)=>void|Promise<void>){ super(app); this.setPlaceholder('Search surah…'); }
  override getItems(){return SURAH_CHOICES;}
  override getItemText(item:{number:number;name:string}){return `${String(item.number).padStart(3,'0')} ${item.name}`;}
  override getSuggestions(query:string):FuzzyMatch<{number:number;name:string}>[]{return searchableSuggestions(this.getItems(),query,item=>this.getItemText(item));}
  override onChooseItem(item:{number:number;name:string}){this.close();void this.onChoose(item.number);}
}

export class CollectionModal extends ListNavigableSuggestModal<CollectionDefinition> {
  private sortedItems?:CollectionDefinition[];
  private readonly itemTexts=new Map<string,string>();
  private offlineCollectionIds:ReadonlySet<string>;
  constructor(
    app:App,
    private readonly collections:CollectionDefinition[],
    private readonly onChoose:(collection:CollectionDefinition)=>void,
    offlineCollectionIds:ReadonlySet<string>=new Set(),
  ){
    super(app);
    this.offlineCollectionIds=offlineCollectionIds;
    this.setPlaceholder('Search collection…');
  }
  /** Update installed markers after the modal is already visible. */
  updateOfflineCollectionIds(ids:ReadonlySet<string>):void{
    this.offlineCollectionIds=ids;
    this.itemTexts.clear();
    if(!this.containerEl.isConnected) return;
    this.inputEl.dispatchEvent(new Event('input',{bubbles:true}));
  }
  override getItems(){
    // The collection list is fixed for the life of the modal; sort it once instead
    // of on every keystroke.
    if(!this.sortedItems) this.sortedItems=[...this.collections].sort((a,b)=>{
      const order=hadithCollectionOrder(a.id)-hadithCollectionOrder(b.id);
      return order || a.name.localeCompare(b.name);
    });
    return this.sortedItems;
  }
  override getItemText(item:CollectionDefinition){
    const cached=this.itemTexts.get(item.id);
    if(cached!==undefined) return cached;
    const normalized=normalizeHadithCollectionMetadata(item);
    const name=decodeHtmlEntities(formatHadithCollectionLabel(normalized));
    const author=normalized.author ? formatScholarName(decodeHtmlEntities(normalized.author)) : '';
    const base=author ? `${name} — ${author}` : name;
    const text=this.offlineCollectionIds.has(item.id) ? `${base} ⬇️` : base;
    this.itemTexts.set(item.id,text);
    return text;
  }
  override getSuggestions(query:string):FuzzyMatch<CollectionDefinition>[]{return searchableSuggestions(this.getItems(),query,item=>this.getItemText(item));}
  override onChooseItem(item:CollectionDefinition){this.close();this.onChoose(item);}
}

/** Visible stages reported while an Output Options submit is running. */
export type FetchPhase = 'fetching' | 'downloading' | 'installing' | 'formatting';
export type FetchProgressReporter = (phase:FetchPhase, detail?:string) => void;

const FETCH_PHASE_LABELS:Readonly<Record<FetchPhase,string>> = {
  fetching:'Fetching…',
  downloading:'Downloading book…',
  installing:'Installing offline database…',
  formatting:'Formatting preview…',
};

const FETCH_PHASE_DETAILS:Readonly<Record<FetchPhase,string>> = {
  fetching:'Requesting the selected source.',
  downloading:'This provider downloads the whole book the first time.',
  installing:'Saving the published dataset for offline use.',
  formatting:'Preparing the preview.',
};

/**
 * Ayah formatting base dropdown plus the sub-settings for that base. Each
 * base keeps its own persisted sub-choices on `opts`, so switching away and
 * back restores them; only the selected base's rows are visible. Obsidian's
 * Setting typings have no setVisible(), so rows hide via the same
 * `qhf-hidden` class used by the provider-reference toggle below.
 */
function addAyahFormattingSettings(parent:HTMLElement, opts:OutputOptions, onChange?:()=>void, withTextIcon=false):void{
  let syncAyahSubSettings:()=>void=()=>{};
  const baseSetting=new Setting(parent)
    .setName('Ayah formatting');
  if(withTextIcon) setSettingNameIcon(baseSetting,'text');
  baseSetting.addDropdown(d=>d
      .addOptions({
        'line-by-line':'Line by line',
        'merge-ayahs':'Merge Ayahs',
        'side-by-side-table':'Side-by-side using tables',
      })
      .setValue(opts.quranRangeBase)
      .onChange(v=>{
        opts.quranRangeBase=v as QuranRangeBase;
        syncAyahSubSettings();
        onChange?.();
      }));
  const lineAlternateSetting=new Setting(parent)
    .setName('Alternate')
    .addToggle(t=>t.setValue(opts.quranLineByLineAlternate).onChange(v=>{opts.quranLineByLineAlternate=v;onChange?.();}));
  const lineNumberingSetting=new Setting(parent)
    .setName('Numbering')
    .addToggle(t=>t.setValue(opts.quranLineByLineNumbering).onChange(v=>{opts.quranLineByLineNumbering=v;onChange?.();}));
  const mergeMushafSetting=new Setting(parent)
    .setName('Mushaf-like')
    .addToggle(t=>t.setValue(opts.quranMergeMushafLike).onChange(v=>{opts.quranMergeMushafLike=v;onChange?.();}));
  const mergeNumberingSetting=new Setting(parent)
    .setName('Numbering')
    .setDesc('Arabic numbers use Arabic-Indic digits in both blocks, English numbers use Western digits in both, and Both uses Arabic-Indic for Arabic text with Western digits for the translation.')
    .addDropdown(d=>d
      .addOptions({
        'off':'Off (no numbers)',
        'arabic':'Arabic numbers',
        'english':'English numbers',
        'both':'Both Arabic and English numbers',
      })
      .setValue(opts.quranMergeNumbering)
      .onChange(v=>{opts.quranMergeNumbering=v as QuranMergeNumbering;onChange?.();}));
  const tableNumberingSetting=new Setting(parent)
    .setName('Numbering')
    .addDropdown(d=>d
      .addOptions({
        'off':'Off (no numbers)',
        'arabic':'Arabic numbers',
        'english':'English numbers',
      })
      .setValue(opts.quranTableNumbering)
      .onChange(v=>{opts.quranTableNumbering=v as QuranTableNumbering;onChange?.();}));
  syncAyahSubSettings=()=>{
    lineAlternateSetting.settingEl.toggleClass('qhf-hidden',opts.quranRangeBase!=='line-by-line');
    lineNumberingSetting.settingEl.toggleClass('qhf-hidden',opts.quranRangeBase!=='line-by-line');
    mergeMushafSetting.settingEl.toggleClass('qhf-hidden',opts.quranRangeBase!=='merge-ayahs');
    mergeNumberingSetting.settingEl.toggleClass('qhf-hidden',opts.quranRangeBase!=='merge-ayahs');
    tableNumberingSetting.settingEl.toggleClass('qhf-hidden',opts.quranRangeBase!=='side-by-side-table');
  };
  syncAyahSubSettings();
}

export class OptionsModal extends Modal {
  constructor(
    app:App,
    private readonly initial:OutputOptions,
    private readonly capabilities:{
      arabic:boolean;english:boolean;grading:boolean;quran?:boolean;quranFootnotes?:boolean;tafsir?:boolean;
      traditionalHadithTerms?:boolean;translationLanguage?:string;debugMode?:boolean;
      selectedTranslation?:()=>string|undefined|Promise<string|undefined>;
      selectedTafsir?:()=>string|undefined|Promise<string|undefined>;
    },
    private readonly onSubmit:(options:OutputOptions,onProgress:FetchProgressReporter)=>void|Promise<void>,
    private readonly onBack?:()=>void,
  ){super(app);}

  override onOpen(){
    installModalAccessKeys(this);
    this.contentEl.empty();
    this.titleEl.setText('Output options');
    const opts:OutputOptions={...this.initial};
    const make=(name:'arabic'|'english'|'grading'|'link'|'quranFootnotes'|'tafsir'|'debugText',label:string,enabled:boolean,description?:string)=>{
      const setting=new Setting(this.contentEl).setName(label);
      if(description) setting.setDesc(description);
      if(!enabled) { setting.setDisabled(true); opts[name]=false; }
      setting.addToggle(t=>t.setValue(enabled && opts[name]).onChange(v=>{opts[name]=v;}));
      return setting;
    };
    const showSelection=(setting:Setting,label:string,resolve?:()=>string|undefined|Promise<string|undefined>,prefix='')=>{
      if(!resolve) return;
      const render=(value:string|undefined)=>{
        const selected=value?.trim() || 'Not selected';
        setting.setDesc(`${prefix}${label}: ${selected}`);
      };
      render('Loading…');
      void Promise.resolve().then(resolve).then(value=>{
        if(setting.settingEl.isConnected) render(value);
      }).catch(()=>{
        if(setting.settingEl.isConnected) setting.setDesc(`${prefix}${label}: Unavailable`);
      });
    };

    if(this.capabilities.arabic) make('arabic','Arabic text',true);
    else opts.arabic=false;
    const translationSetting=make('english',languageTextLabel(this.capabilities.translationLanguage ?? 'en'),this.capabilities.english);
    showSelection(translationSetting,'Selected',this.capabilities.selectedTranslation);
    if(this.capabilities.grading && !this.capabilities.quran) make('grading','Grading',true);
    make('link','Insert link',true);

    if(this.capabilities.quran){
      if(this.capabilities.quranFootnotes) make('quranFootnotes','Footnotes',true);
      else opts.quranFootnotes=false;
      if(this.capabilities.tafsir){
        const tafsirSetting=make('tafsir','Tafsir',true);
        showSelection(tafsirSetting,'Selected',this.capabilities.selectedTafsir);
      }
      addAyahFormattingSettings(this.contentEl,opts);
    }

    if(this.capabilities.debugMode) make('debugText','Debug text',true,'Include the debug callout for this fetch. Global Debug mode must also be enabled.');

    const row=this.contentEl.createDiv({cls:'qhf-modal-actions'});
    if(this.onBack){
      const back=row.createEl('button',{text:'Back'});
      setButtonIcon(back,'arrow-left');
      back.onclick=()=>{this.close();this.onBack?.();};
    }
    const submit=row.createEl('button',{text:'Fetch',cls:'mod-cta'});
    setButtonIcon(submit,'download');
    const status=this.contentEl.createDiv({cls:'qhf-fetch-status'});
    status.setAttribute('role','status');
    status.setAttribute('aria-live','polite');
    let fetching=false;
    const setPhase:FetchProgressReporter=(phase,detail)=>{
      // The preview modal can replace this modal before submit resolves, so only
      // update live UI while the button is still mounted.
      if(!submit.isConnected) return;
      submit.empty();
      setIcon(submit, phase==='formatting' ? 'file-text' : 'loader-circle');
      submit.createSpan({text:` ${FETCH_PHASE_LABELS[phase]}`}).addClass('qhf-fetching-label');
      status.setText(detail ?? FETCH_PHASE_DETAILS[phase]);
    };
    const submitOptions=async()=>{
      if(fetching)return;
      fetching=true;
      submit.disabled=true;
      submit.setAttribute('aria-busy','true');
      setPhase('fetching');
      try { await this.onSubmit(opts,setPhase); }
      finally {
        // The preview modal replaces this modal before submit resolves. Only reset
        // and close a modal that is still mounted, so onClose cannot run twice.
        if(submit.isConnected){
          submit.disabled=false;
          submit.removeAttribute('aria-busy');
          submit.empty();
          setButtonIcon(submit,'download');
          submit.createSpan({text:'Fetch'});
          status.empty();
          this.close();
        }
      }
    };
    submit.onclick=()=>{void submitOptions();};
    this.contentEl.addEventListener('keydown',(e)=>{
      if(e.key==='Enter'&&isEnterSubmitTarget(e)){
        e.preventDefault(); e.stopPropagation(); void submitOptions();
      }
    },true);
    window.setTimeout(()=>submit.focus(),0);
  }

  override onClose():void{
    destroyModalAccessKeys(this);
    this.contentEl.empty();
  }
}



export interface AllInOneProviderOption { id:string; name:string; }

export interface AllInOneProviderState {
  collections?:CollectionDefinition[];
  hadithArabicAvailable?:boolean;
  hadithGradingAvailable?:boolean;
  providerReferenceAvailable?:boolean;
  providerReferenceDefault?:boolean;
  quranFootnotesAvailable?:boolean;
}

export interface AllInOneOptions {
  quranOptions:OutputOptions;
  hadithOptions:OutputOptions;
  collections:CollectionDefinition[];
  hadithArabicAvailable:boolean;
  hadithGradingAvailable:boolean;
  providerReferenceAvailable:boolean;
  providerReferenceDefault:boolean;
  quranProviders:AllInOneProviderOption[];
  hadithProviders:AllInOneProviderOption[];
  tafsirProviders:AllInOneProviderOption[];
  quranProvider:string;
  hadithProvider:string;
  quranLanguage?:string;
  hadithLanguage?:string;
  tafsirProvider:string;
  tafsirId:string;
  tafsirLanguage:string;
  quranFootnotesAvailable:boolean;
  debugMode:boolean;
  initialTab:'quran'|'hadith';
  initialSurah?:number;
  initialAyah?:string;
  initialBook?:string;
  initialReference?:string;
  onSaveState?:(state:{tab:'quran'|'hadith';surah:number;ayah:string;book:string;reference:string})=>void|Promise<void>;
  onProviderChange?:(kind:'quran'|'hadith',id:string)=>Promise<AllInOneProviderState>;
  onTafsirProviderChange?:(id:string)=>void|Promise<{tafsirId:string;tafsirLanguage:string}|void>;
  onTafsirChange?:(id:string,language:string)=>void|Promise<void>;
  listTafsirs?:(providerId:string,signal:AbortSignal)=>Promise<TafsirDefinition[]>;
  onFetchQuran:(reference:QuranReference,options:OutputOptions)=>void|Promise<void>;
  onFetchHadith:(collection:CollectionDefinition,references:HadithReference[],options:OutputOptions,useProviderReference:boolean)=>void|Promise<void>;
  onCancel:()=>void;
}

/** One tabbed dialog for both Quran and Hadith fetching. */
export class AllInOneModal extends Modal {
  private tab:'quran'|'hadith';
  private readonly quranOptions:OutputOptions;
  private readonly hadithOptions:OutputOptions;
  private collections:CollectionDefinition[];
  private hadithArabicAvailable:boolean;
  private hadithGradingAvailable:boolean;
  private providerReferenceAvailable:boolean;
  private providerReferenceDefault:boolean;
  private quranProvider:string;
  private hadithProvider:string;
  private tafsirProvider:string;
  private tafsirId:string;
  private tafsirLanguage:string;
  private tafsirLanguageToken=0;
  // Provider switches await the host before updating local state. A generation
  // per pane makes the newest selection win even when an older response lands
  // last, so the dropdown never diverges from the saved setting.
  private quranProviderToken=0;
  private hadithProviderToken=0;
  private tafsirProviderToken=0;
  private quranFootnotesAvailable:boolean;
  private debugMode:boolean;
  private quranPane!:HTMLElement;
  private hadithPane!:HTMLElement;
  private surahSelect!:HTMLSelectElement;
  private ayahInput!:HTMLInputElement;
  private collectionSelect!:HTMLSelectElement;
  private referenceInput!:HTMLInputElement;
  private providerReferenceToggle=false;
  private providerReferenceSetting?:Setting;
  private providerReferenceToggleComponent?:ToggleComponent;
  private providerReferenceUserChanged=false;
  private errorEl!:HTMLElement;

  constructor(app:App,private readonly config:AllInOneOptions){
    super(app);
    this.tab=config.initialTab;
    this.quranOptions={...config.quranOptions};
    this.hadithOptions={...config.hadithOptions};
    this.collections=config.collections;
    this.hadithArabicAvailable=config.hadithArabicAvailable;
    this.hadithGradingAvailable=config.hadithGradingAvailable;
    this.providerReferenceAvailable=config.providerReferenceAvailable;
    this.providerReferenceDefault=config.providerReferenceDefault;
    this.quranProvider=config.quranProvider;
    this.hadithProvider=config.hadithProvider;
    this.tafsirProvider=config.tafsirProvider;
    this.tafsirId=config.tafsirId;
    this.tafsirLanguage=config.tafsirLanguage;
    this.quranFootnotesAvailable=config.quranFootnotesAvailable;
    this.debugMode=config.debugMode;
  }

  override onOpen():void{
    installModalAccessKeys(this);
    this.contentEl.empty();
    this.modalEl.addClass('qhf-all-in-one-modal');
    this.titleEl.setText('All-in-one fetcher');
    const tabs=this.contentEl.createDiv({cls:'qhf-tabs'});
    const quranTab=tabs.createEl('button',{text:'Quran',cls:'qhf-tab'});
    const hadithTab=tabs.createEl('button',{text:'Hadith',cls:'qhf-tab'});
    setButtonIcon(quranTab,'book-open');
    setButtonIcon(hadithTab,'library');
    this.quranPane=this.contentEl.createDiv({cls:'qhf-tab-pane'});
    this.hadithPane=this.contentEl.createDiv({cls:'qhf-tab-pane'});
    this.renderQuranPane();
    this.renderHadithPane();
    const syncTabs=()=>{
      quranTab.toggleClass('qhf-tab-active',this.tab==='quran');
      hadithTab.toggleClass('qhf-tab-active',this.tab==='hadith');
      this.quranPane.toggleClass('qhf-tab-pane-hidden',this.tab!=='quran');
      this.hadithPane.toggleClass('qhf-tab-pane-hidden',this.tab!=='hadith');
    };
    quranTab.onclick=()=>{this.tab='quran';syncTabs();};
    hadithTab.onclick=()=>{this.tab='hadith';syncTabs();};
    syncTabs();

    this.errorEl=this.contentEl.createDiv({cls:'qhf-input-error'});
    const row=this.contentEl.createDiv({cls:'qhf-modal-actions'});
    const cancel=row.createEl('button',{text:'Cancel'});
    setButtonIcon(cancel,'x');
    cancel.onclick=()=>{this.close();this.config.onCancel();};
    const submit=row.createEl('button',{text:'Fetch',cls:'mod-cta'});
    setButtonIcon(submit,'download');
    submit.onclick=()=>{void this.submit(submit);};
    this.contentEl.addEventListener('keydown',(event)=>{
      if(event.key==='Enter'&&isEnterSubmitTarget(event)){event.preventDefault();event.stopPropagation();void this.submit(submit);}
    },true);
    window.setTimeout(()=>submit.focus(),0);
  }

  private renderQuranPane():void{
    const previousSurah=this.surahSelect?.value ?? String(this.config.initialSurah ?? 1);
    const previousAyah=this.ayahInput?.value ?? this.config.initialAyah ?? '1';
    this.quranPane.empty();
    const quranProviderSetting=new Setting(this.quranPane).setName('Quran provider');
    setSettingNameIcon(quranProviderSetting,'cloud');
    quranProviderSetting.addDropdown(dropdown=>{
      for(const provider of this.config.quranProviders) dropdown.addOption(provider.id,provider.name);
      dropdown.setValue(this.quranProvider).onChange(value=>{void this.changeProvider('quran',value);});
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
    this.toggle(this.quranPane,'Arabic text',()=>this.quranOptions.arabic,value=>{this.quranOptions.arabic=value;});
    this.toggle(this.quranPane,languageTextLabel(this.config.quranLanguage ?? 'en'),()=>this.quranOptions.english,value=>{this.quranOptions.english=value;});
    this.toggle(this.quranPane,'Insert link',()=>this.quranOptions.link,value=>{this.quranOptions.link=value;});
    if(this.quranFootnotesAvailable) this.toggle(this.quranPane,'Footnotes',()=>this.quranOptions.quranFootnotes,value=>{this.quranOptions.quranFootnotes=value;});
    else this.quranOptions.quranFootnotes=false;
    let tafsirSelectors:HTMLElement|undefined;
    this.toggle(this.quranPane,'Tafsir',()=>this.quranOptions.tafsir,value=>{
      this.quranOptions.tafsir=value;
      tafsirSelectors?.toggleClass('qhf-hidden',!value);
    });
    tafsirSelectors=this.quranPane.createDiv({cls:'qhf-tafsir-selectors'});
    tafsirSelectors.toggleClass('qhf-hidden',!this.quranOptions.tafsir);
    const tafsirProviderSetting=new Setting(tafsirSelectors).setName('Tafsir provider');
    setSettingNameIcon(tafsirProviderSetting,'book-open');
    tafsirProviderSetting.addDropdown(dropdown=>{
      for(const provider of this.config.tafsirProviders) dropdown.addOption(provider.id,provider.name);
      dropdown.setValue(this.tafsirProvider).onChange(value=>{void this.changeTafsirProvider(value);});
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
    if(this.debugMode) this.toggle(this.quranPane,'Debug text',()=>this.quranOptions.debugText,value=>{this.quranOptions.debugText=value;});
    addAyahFormattingSettings(this.quranPane,this.quranOptions,undefined,true);
  }

  private renderHadithPane():void{
    const previousBook=this.collectionSelect?.value ?? this.config.initialBook;
    const previousReference=this.referenceInput?.value ?? this.config.initialReference ?? '1';
    this.hadithPane.empty();
    const hadithProviderSetting=new Setting(this.hadithPane).setName('Hadith provider');
    setSettingNameIcon(hadithProviderSetting,'library');
    hadithProviderSetting.addDropdown(dropdown=>{
      for(const provider of this.config.hadithProviders) dropdown.addOption(provider.id,provider.name);
      dropdown.setValue(this.hadithProvider).onChange(value=>{void this.changeProvider('hadith',value);});
    });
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
    if(this.providerReferenceAvailable){
      this.providerReferenceToggle=this.providerReferenceDefault;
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
    if(this.hadithArabicAvailable) this.toggle(this.hadithPane,'Arabic text',()=>this.hadithOptions.arabic,value=>{this.hadithOptions.arabic=value;});
    else this.hadithOptions.arabic=false;
    this.toggle(this.hadithPane,languageTextLabel(this.config.hadithLanguage ?? 'en'),()=>this.hadithOptions.english,value=>{this.hadithOptions.english=value;});
    if(this.hadithGradingAvailable) this.toggle(this.hadithPane,'Grading',()=>this.hadithOptions.grading,value=>{this.hadithOptions.grading=value;});
    this.toggle(this.hadithPane,'Insert link',()=>this.hadithOptions.link,value=>{this.hadithOptions.link=value;});
    if(this.debugMode) this.toggle(this.hadithPane,'Debug text',()=>this.hadithOptions.debugText,value=>{this.hadithOptions.debugText=value;});
  }

  private async changeTafsirProvider(id:string):Promise<void>{
    const token=++this.tafsirProviderToken;
    this.errorEl?.empty();
    try{
      const selection=await this.config.onTafsirProviderChange?.(id);
      if(token!==this.tafsirProviderToken) return;
      this.tafsirProvider=id;
      if(selection){
        this.tafsirId=selection.tafsirId;
        this.tafsirLanguage=selection.tafsirLanguage;
      }
      this.renderQuranPane();
    }catch(error){
      if(token!==this.tafsirProviderToken) return;
      this.errorEl?.setText(error instanceof Error ? error.message : 'Could not change the Tafsir provider.');
    }
  }

  private async loadTafsirOptions(bookSelect:HTMLSelectElement,languageSelect:HTMLSelectElement):Promise<void>{
    const providerId=this.tafsirProvider;
    const token=++this.tafsirLanguageToken;
    try{
      const tafsirs=await this.config.listTafsirs?.(providerId,new AbortController().signal) ?? [];
      if(token!==this.tafsirLanguageToken || !bookSelect.isConnected || !languageSelect.isConnected || providerId!==this.tafsirProvider) return;
      const groups=groupTafsirDefinitions(tafsirs);
      if(!groups.length){
        bookSelect.replaceChildren(new Option('Unavailable',''));
        languageSelect.replaceChildren(new Option('Unavailable',''));
        return;
      }
      bookSelect.replaceChildren(...groups.map(group=>new Option(group.name,group.id)));
      const currentId=this.tafsirId;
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

      renderLanguages(selectedGroup,currentId,this.tafsirLanguage);
      bookSelect.onchange=()=>{
        const group=groups.find(item=>item.id===bookSelect.value) ?? groups[0]!;
        const chosen=renderLanguages(group,'',this.tafsirLanguage);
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
      await this.config.onTafsirChange?.(id,language);
      this.tafsirId=id;
      this.tafsirLanguage=language;
    }catch(error){
      this.errorEl?.setText(error instanceof Error ? error.message : 'Could not change the Tafsir language.');
    }
  }

  private async changeProvider(kind:'quran'|'hadith',id:string):Promise<void>{
    const token=kind==='quran' ? ++this.quranProviderToken : ++this.hadithProviderToken;
    const current=()=>kind==='quran' ? this.quranProviderToken : this.hadithProviderToken;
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
        if(!this.quranFootnotesAvailable) this.quranOptions.quranFootnotes=false;
        this.renderQuranPane();
      }else{
        this.hadithProvider=id;
        this.renderHadithPane();
      }
    }catch(error){
      if(token!==current()) return;
      this.errorEl?.setText(error instanceof Error ? error.message : 'Could not change the provider.');
    }
  }

  private syncProviderReferenceVisibility():void{
    const isMuslim=this.collectionSelect?.value.toLowerCase()==='muslim';
    this.providerReferenceSetting?.settingEl.toggleClass('qhf-hidden',!isMuslim);
    if(!isMuslim){
      this.providerReferenceToggle=false;
      this.providerReferenceToggleComponent?.setValue(false);
    } else if(!this.providerReferenceUserChanged){
      this.providerReferenceToggle=this.providerReferenceDefault;
      this.providerReferenceToggleComponent?.setValue(this.providerReferenceToggle);
    }
  }

  private toggle(parent:HTMLElement,name:string,get:()=>boolean,set:(value:boolean)=>void):void{
    new Setting(parent).setName(name).addToggle(toggle=>toggle.setValue(get()).onChange(set));
  }

  private async submit(button:HTMLButtonElement):Promise<void>{
    this.errorEl.empty();
    button.disabled=true;
    try{
      if(this.tab==='quran'){
        const reference=parseQuranReference(`${this.surahSelect.value}:${this.ayahInput.value.replace(/\s*[-–—]\s*/u,'-').trim()}`);
        if(!reference){this.errorEl.setText('Enter a valid Ayah number or range.');return;}
        await this.config.onSaveState?.({tab:'quran',surah:Number(this.surahSelect.value),ayah:this.ayahInput.value,book:this.collectionSelect?.value ?? '',reference:this.referenceInput?.value ?? '1'});
        await this.config.onFetchQuran(reference,this.quranOptions);
      }else{
        const collection=this.collections.find(item=>item.id===this.collectionSelect.value);
        if(!collection){this.errorEl.setText('Select a Hadith book.');return;}
        const normalized=this.referenceInput.value.replace(/\s*[-–—]\s*/u,'-').trim().toLowerCase();
        const references=parseHadithReferences(`${collection.id}:${normalized}`)?.map(reference=>this.providerReferenceToggle ? {...reference,referenceSystem:'provider' as const} : reference);
        if(!references){this.errorEl.setText('Enter a valid Hadith reference or range.');return;}
        await this.config.onSaveState?.({tab:'hadith',surah:Number(this.surahSelect?.value ?? 1),ayah:this.ayahInput?.value ?? '1',book:collection.id,reference:this.referenceInput.value});
        await this.config.onFetchHadith(collection,references,this.hadithOptions,this.providerReferenceToggle);
      }
      this.close();
    }catch(error){
      this.errorEl.setText(error instanceof Error ? error.message : 'Could not fetch the selected reference.');
    }finally{
      button.disabled=false;
    }
  }

  override onClose():void{
    destroyModalAccessKeys(this);
    this.modalEl.removeClass('qhf-all-in-one-modal');
    this.contentEl.empty();
  }
}

export class ReplacementRuleModal extends Modal {
  constructor(
    app:App,
    private readonly rule:ReplacementRule,
    private readonly onSave:(draft:ReplacementRule)=>void|Promise<void>,
    private readonly onDelete:()=>void|Promise<void>,
    private readonly onCancel:()=>void,
    private readonly textConversionsEnabled: boolean | (() => boolean)=true,
    private readonly isNew=false,
  ){ super(app); }

  override onOpen():void {
    installModalAccessKeys(this);
    this.contentEl.empty();
    this.titleEl.setText(this.isNew ? 'Add text conversion' : 'Edit text conversion');
    const textConversionsEnabled=typeof this.textConversionsEnabled === 'function' ? this.textConversionsEnabled() : this.textConversionsEnabled;
    if(!textConversionsEnabled){
      const warning=this.contentEl.createDiv({cls:'qhf-text-conversion-warning mod-warning',attr:{role:'alert'}});
      warning.createEl('strong',{text:'Text conversions are currently disabled.'});
      warning.createDiv({text:'Changes made here will still be saved, but they will not be applied to fetched text until Text Conversions is enabled in settings.'});
    }
    const draft:ReplacementRule={...this.rule};

    new Setting(this.contentEl).setName('Title').setDesc('Name shown in Text Conversion settings.')
      .addText(t=>t.setValue(draft.title).onChange(v=>{draft.title=v;}));
    new Setting(this.contentEl).setName('Description').setDesc('Optional description.')
      .addTextArea(t=>{t.setValue(draft.description);t.inputEl.rows=2;t.onChange(v=>{draft.description=v;});});
    new Setting(this.contentEl).setName('Preconversion').setDesc('Whole words only; matching is case-insensitive.')
      .addText(t=>t.setValue(draft.from).onChange(v=>{draft.from=v;updateValidation();}));
    new Setting(this.contentEl).setName('Postconversion')
      .addText(t=>t.setValue(draft.to).onChange(v=>{draft.to=v;updateValidation();}));
    new Setting(this.contentEl).setName('Enabled')
      .addToggle(t=>t.setValue(draft.enabled).onChange(v=>{draft.enabled=v;}));

    const validation=this.contentEl.createDiv({cls:'qhf-validation-message'});
    const isValid=()=>draft.from.trim().length>0 && draft.to.trim().length>0;
    const updateValidation=()=>{validation.setText(isValid() ? '' : 'Preconversion and postconversion are required.');saveButton.disabled=!isValid();};
    const actions=this.contentEl.createDiv({cls:'qhf-modal-actions'});
    const cancel=actions.createEl('button',{text:'Cancel'});
    setButtonIcon(cancel,'x');
    cancel.onclick=()=>{this.close();this.onCancel();};
    const deleteButton=actions.createEl('button',{text:'Delete'});
    setButtonIcon(deleteButton,'trash-2');
    deleteButton.onclick=()=>{this.close();void this.onDelete();};
    const saveButton=actions.createEl('button',{text:'Save',cls:'mod-cta'});
    setButtonIcon(saveButton,'save');
    saveButton.onclick=()=>{if(!isValid()){updateValidation();return;}Object.assign(this.rule,draft);this.close();void this.onSave(draft);};
    updateValidation();
  }

  override onClose():void{
    destroyModalAccessKeys(this);
    this.contentEl.empty();
  }
}

export interface PreviewNavigation {
  onBack?:()=>void;
  onPrevious?:()=>void;
  onNext?:()=>void;
  /** Right-clicking Previous shifts the whole range one step backward. */
  onShiftPrevious?:()=>void;
  /** Right-clicking Next shifts the whole range one step forward. */
  onShiftNext?:()=>void;
  onDecreaseRange?:()=>void;
  onIncreaseRange?:()=>void;
  /** Right-clicking Decrease Range shrinks it by five steps. */
  onDecreaseRangeBy5?:()=>void;
  /** Right-clicking Increase Range grows it by five steps. */
  onIncreaseRangeBy5?:()=>void;
  onGoTo?:(reference:string)=>void;
  /** The reference currently shown in the preview, used to keep Go to editable. */
  currentReference?:string;
}

/** A destination that can display fetched Markdown and update its navigation. */
export interface PreviewTarget {
  setMarkdown(markdown:string):void;
  /** Optional incremental path for multi-section previews (streamed Hadith). */
  setSections?(sections:readonly string[]):void;
  setNavigation(navigation:PreviewNavigation):void;
  open?():void;
}

export class PreviewModal extends Modal implements PreviewTarget {
  private textarea!: HTMLTextAreaElement;
  private insertButton!: HTMLButtonElement;
  private previousButton?:HTMLButtonElement;
  private nextButton?:HTMLButtonElement;
  private decreaseRangeButton?:HTMLButtonElement;
  private increaseRangeButton?:HTMLButtonElement;
  private rangeActions?:HTMLElement;
  private goToRow?:HTMLElement;
  private goToInput?:HTMLInputElement;
  private renderedEl?:HTMLElement;
  private renderedView=true;
  private pendingScroll:'top'|'bottom'|null=null;
  private viewGeneration=0;
  private renderComponent=new Component();
  /** Incremental section preview: one container per streamed section. */
  private sectionEls:HTMLElement[]=[];
  private sectionValues:string[]=[];
  private sectionComponents:Component[]=[];
  private sectionChains:Promise<void>[]=[];
  private sectionsMode=false;
  private sectionsReady=false;
  private lastSectionJoined='';
  private readonly renderQueue=new CoalescingRenderQueue(
    ()=>this.renderMarkdown().then(()=>this.applyPendingScroll()),
    error=>console.warn('[Quran Hadith Fetcher] Preview render failed.',error),
    150,
  );
  private renderGeneration=0;
  private markdown:string;
  private onBack?:()=>void;
  private onPrevious?:()=>void;
  private onNext?:()=>void;
  private onShiftPrevious?:()=>void;
  private onShiftNext?:()=>void;
  private onDecreaseRange?:()=>void;
  private onIncreaseRange?:()=>void;
  private onDecreaseRangeBy5?:()=>void;
  private onIncreaseRangeBy5?:()=>void;
  private onGoTo?:(reference:string)=>void;
  private currentReference='';
  constructor(app:App, markdown:string, private readonly onInsert:(markdown:string)=>void, onBack?:()=>void, onPrevious?:()=>void, onNext?:()=>void, onDecreaseRange?:()=>void, onIncreaseRange?:()=>void, onGoTo?:(reference:string)=>void){
    super(app);
    this.markdown=markdown;
    this.onBack=onBack;
    this.onPrevious=onPrevious;
    this.onNext=onNext;
    this.onDecreaseRange=onDecreaseRange;
    this.onIncreaseRange=onIncreaseRange;
    this.onGoTo=onGoTo;
  }
  setMarkdown(markdown:string):void{
    if(markdown===this.markdown){
      if(this.textarea) this.textarea.value=markdown;
      return;
    }
    this.markdown=markdown;
    this.lastSectionJoined=markdown;
    this.clearSectionState();
    if(this.textarea) this.textarea.value=markdown;
    if(this.renderedView){
      this.sectionsReady=false;
      void this.renderQueue.request().then(()=>{ if(this.markdown===markdown) this.sectionsReady=true; });
    }else this.applyPendingScroll();
  }

  /**
   * Incremental path for streamed results: render only the sections whose text
   * changed. Falls back to a full render when the user edited the raw text, the
   * rendered view is hidden, or a full render is still settling.
   */
  setSections(sections:readonly string[]):void{
    if(!this.textarea) return;
    const parts=[...sections];
    const joined=parts.filter(Boolean).join('\n\n');
    const edited=this.lastSectionJoined!==this.markdown;
    this.markdown=joined;
    this.textarea.value=joined;
    this.lastSectionJoined=joined;
    if(edited||!this.renderedView||!this.renderedEl||!this.sectionsReady){
      this.clearSectionState();
      this.sectionsReady=false;
      if(this.renderedView){
        void this.renderQueue.request().then(()=>{ if(this.markdown===joined) this.sectionsReady=true; });
      }
      return;
    }
    if(!this.sectionsMode){
      // A full render owns the element until now; replace it with section blocks.
      this.renderedEl.empty();
      this.sectionsMode=true;
    }
    this.syncSections(parts);
  }

  private clearSectionState():void{
    for(const component of this.sectionComponents) component.unload();
    this.sectionEls=[];
    this.sectionValues=[];
    this.sectionComponents=[];
    this.sectionChains=[];
    this.sectionsMode=false;
  }

  private syncSections(parts:readonly string[]):void{
    const root=this.renderedEl;
    if(!root) return;
    while(this.sectionEls.length<parts.length){
      const element=root.createDiv({cls:'qhf-preview-section'});
      this.sectionEls.push(element);
      this.sectionValues.push('\u0000');
      this.sectionChains.push(Promise.resolve());
    }
    while(this.sectionEls.length>parts.length){
      const element=this.sectionEls.pop();
      this.sectionComponents.pop()?.unload();
      void this.sectionChains.pop();
      this.sectionValues.pop();
      element?.remove();
    }
    parts.forEach((markdown,index)=>{
      if(this.sectionValues[index]!==markdown) this.queueSection(index,markdown);
    });
  }

  private queueSection(index:number,markdown:string):void{
    this.sectionValues[index]=markdown;
    const run=async():Promise<void>=>{
      if(this.sectionValues[index]!==markdown) return;
      const element=this.sectionEls[index];
      if(!element) return;
      element.empty();
      const previous=this.sectionComponents[index];
      if(!markdown){
        previous?.unload();
        this.sectionComponents[index]=new Component();
        return;
      }
      const component=new Component();
      component.load();
      this.sectionComponents[index]=component;
      await MarkdownRenderer.render(this.app,markdown,element,'',component);
      if(this.sectionComponents[index]!==component) component.unload();
      else previous?.unload();
    };
    this.sectionChains[index]=(this.sectionChains[index]??Promise.resolve())
      .then(run)
      .catch(error=>console.warn('[Quran Hadith Fetcher] Preview section render failed.',error));
  }
  private async renderMarkdown():Promise<void>{
    if(!this.renderedEl || !this.renderedView) return;
    // The textarea is the editable source of truth. Read it at render time so an
    // edit made with Rendered view off appears as soon as the view is toggled on.
    if(this.textarea) this.markdown=this.textarea.value;
    const markdown=this.markdown;
    const generation=++this.renderGeneration;
    this.clearSectionState();
    this.renderedEl.empty();
    // MarkdownRenderer registers child components on the supplied Component. Reusing
    // one across renders accumulates them until the modal closes, so rotate it.
    const previous=this.renderComponent;
    this.renderComponent=new Component();
    this.renderComponent.load();
    await MarkdownRenderer.render(this.app,markdown,this.renderedEl,'',this.renderComponent);
    previous.unload();
    if(generation!==this.renderGeneration) return;
  }
  private async setRenderedView(value:boolean):Promise<void>{
    const ratio=this.capturePreviewRatio();
    const generation=++this.viewGeneration;
    this.renderedView=value;
    this.textarea?.toggleClass('qhf-hidden',value);
    this.renderedEl?.toggleClass('qhf-hidden',!value);
    if(value){
      this.sectionsReady=false;
      const markdown=this.markdown;
      await this.renderQueue.request();
      if(this.markdown===markdown) this.sectionsReady=true;
    }else this.sectionsReady=false;
    this.restorePreviewRatio(ratio,generation);
  }
  private applyPendingScroll():void{
    const position=this.pendingScroll;
    if(!position) return;
    this.pendingScroll=null;
    window.requestAnimationFrame(()=>{
      const target=this.currentScrollElement();
      if(target) target.scrollTop=position==='top' ? 0 : target.scrollHeight;
    });
  }
  private currentScrollElement():HTMLElement|HTMLTextAreaElement|undefined{
    return this.renderedView ? this.renderedEl : this.textarea;
  }
  private capturePreviewRatio():number|undefined{
    const target=this.currentScrollElement();
    return target ? scrollRatio(target.scrollTop,target.scrollHeight,target.clientHeight) : undefined;
  }
  private restorePreviewRatio(ratio:number|undefined,generation:number):void{
    if(ratio===undefined) return;
    window.requestAnimationFrame(()=>{
      if(generation!==this.viewGeneration) return;
      const target=this.currentScrollElement();
      if(target) target.scrollTop=scrollTopForRatio(ratio,target.scrollHeight,target.clientHeight);
    });
  }
  setNavigation(navigation:PreviewNavigation):void{
    this.onBack=navigation.onBack;
    this.onPrevious=navigation.onPrevious;
    this.onNext=navigation.onNext;
    this.onShiftPrevious=navigation.onShiftPrevious;
    this.onShiftNext=navigation.onShiftNext;
    this.onDecreaseRange=navigation.onDecreaseRange;
    this.onIncreaseRange=navigation.onIncreaseRange;
    this.onDecreaseRangeBy5=navigation.onDecreaseRangeBy5;
    this.onIncreaseRangeBy5=navigation.onIncreaseRangeBy5;
    this.onGoTo=navigation.onGoTo;
    this.currentReference=navigation.currentReference ?? '';
    if(this.goToInput) this.goToInput.value=this.currentReference;
    this.syncNavigation();
  }
  /**
   * In the rendered preview, right-clicking a link copies that link and
   * right-clicking elsewhere offers a single "Copy links" action. If there are no
   * links, the event is left alone so the normal context menu is unchanged.
   */
  private readonly handlePreviewContextMenu=(event:MouseEvent):void=>{
    const links=this.previewContextLinks(event);
    if(!links.length) return;
    event.preventDefault();
    event.stopPropagation();
    const menu=new Menu();
    if(links.length===1){
      const link=links[0]!;
      menu.addItem(item=>item
        .setTitle(previewLinkMenuLabel(link))
        .setIcon('copy')
        .onClick(()=>{void this.copyPreviewLinks([link]);}));
    }else{
      menu.addItem(item=>item
        .setTitle(`Copy links (${links.length})`)
        .setIcon('copy')
        .onClick(()=>{void this.copyPreviewLinks(links);}));
    }
    menu.showAtMouseEvent(event);
  };
  private previewContextLinks(event:MouseEvent):PreviewLink[]{
    if(this.renderedView && event.target instanceof Element){
      const anchor=event.target.closest('a[href]');
      const href=anchor?.getAttribute('href')?.trim();
      if(anchor && href && href!=='#' && !href.toLowerCase().startsWith('javascript:')){
        return [{label:anchor.textContent?.trim() || href,url:href}];
      }
      const anchors=this.renderedEl?.querySelectorAll<HTMLAnchorElement>('a[href]');
      if(anchors?.length){
        const links:PreviewLink[]=[];
        const seen=new Set<string>();
        for(const item of Array.from(anchors)){
          const value=item.getAttribute('href')?.trim();
          if(!value || value==='#' || value.toLowerCase().startsWith('javascript:') || seen.has(value)) continue;
          seen.add(value);
          links.push({label:item.textContent?.trim() || value,url:value});
        }
        if(links.length) return links;
      }
    }
    // In the raw Markdown textarea only intercept a right-click that lands on a
    // link, leaving the normal cut/copy/paste context menu available elsewhere.
    const textarea=this.textarea;
    if(textarea){
      const link=findPreviewLinkAt(textarea.value,textarea.selectionStart);
      return link ? [link] : [];
    }
    return [];
  }
  private async copyPreviewLinks(links:readonly PreviewLink[]):Promise<void>{
    try{
      if(!navigator.clipboard?.writeText) throw new Error('Clipboard copy is unavailable.');
      await navigator.clipboard.writeText(previewLinksCopyText(links));
      new Notice(links.length===1?'Link copied to clipboard.':`${links.length} links copied to clipboard.`);
    }catch{
      new Notice(links.length===1?'Could not copy the link to clipboard.':'Could not copy links to clipboard.');
    }
  }
  private syncNavigation():void{
    this.previousButton?.toggleClass('qhf-hidden',!this.onPrevious);
    this.nextButton?.toggleClass('qhf-hidden',!this.onNext);
    this.rangeActions?.toggleClass('qhf-hidden',!this.onDecreaseRange&&!this.onIncreaseRange);
    this.decreaseRangeButton?.toggleClass('qhf-hidden',!this.onDecreaseRange);
    this.increaseRangeButton?.toggleClass('qhf-hidden',!this.onIncreaseRange);
    this.goToRow?.toggleClass('qhf-hidden',!this.onGoTo);
  }
  override onOpen(){
    installModalAccessKeys(this);
    this.renderComponent.load();
    this.contentEl.empty();
    this.modalEl.addClass('qhf-preview-modal');
    this.titleEl.setText('Preview');
    const toggleRow=this.contentEl.createDiv({cls:'qhf-preview-toggle-row'});
    const renderedLabel=toggleRow.createEl('label',{cls:'qhf-aio-rendered-toggle'});
    const renderedCheckbox=renderedLabel.createEl('input',{type:'checkbox'});
    renderedCheckbox.checked=this.renderedView;
    renderedCheckbox.onchange=()=>{void this.setRenderedView(renderedCheckbox.checked);};
    const renderedIcon=renderedLabel.createSpan({cls:'qhf-inline-icon'});
    setIcon(renderedIcon,'eye');
    renderedLabel.createSpan({text:'Rendered view'});
    this.textarea=this.contentEl.createEl('textarea',{cls:'qhf-preview qhf-preview-scroll'});
    this.textarea.value=this.markdown;
    this.textarea.readOnly=false;
    this.textarea.rows=30;
    this.textarea.spellcheck=false;
    // Keep the Markdown model in sync with direct edits. The coalescing queue
    // folds rapid keystrokes into one render and leaves the textarea cursor alone.
    this.textarea.addEventListener('input',()=>{
      this.markdown=this.textarea.value;
      this.sectionsReady=false;
      if(this.renderedView){
        const value=this.markdown;
        void this.renderQueue.request().then(()=>{ if(this.markdown===value) this.sectionsReady=true; });
      }
    });
    this.renderedEl=this.contentEl.createDiv({cls:'qhf-preview-rendered markdown-rendered qhf-hidden'});
    this.textarea.addEventListener('contextmenu', this.handlePreviewContextMenu);
    this.renderedEl.addEventListener('contextmenu', this.handlePreviewContextMenu);
    const controls=this.contentEl.createDiv({cls:'qhf-preview-controls'});
    this.goToRow=controls.createDiv({cls:'qhf-preview-goto'});
    this.goToRow.createSpan({text:'Go to:'});
    this.goToInput=this.goToRow.createEl('input',{type:'text',cls:'qhf-preview-goto-input'});
    this.goToInput.placeholder='e.g. 2:255 or 1000-1010';
    this.goToInput.value=this.currentReference;
    const go=this.goToRow.createEl('button',{text:'Go'});
    setButtonIcon(go,'arrow-right');
    const submitGo=()=>{
      const value=this.goToInput?.value.trim();
      if(!value||!this.onGoTo) return;
      this.pendingScroll='top';
      this.onGoTo(value);
    };
    go.onclick=submitGo;
    this.goToInput.addEventListener('keydown',event=>{
      if(event.key==='Enter'){event.preventDefault();submitGo();}
    });
    this.rangeActions=controls.createDiv({cls:'qhf-preview-range-actions'});
    this.decreaseRangeButton=this.rangeActions.createEl('button',{cls:'qhf-preview-range-button'});
    setIcon(this.decreaseRangeButton,'minus');
    this.decreaseRangeButton.createSpan({text:'Decrease Range'});
    this.decreaseRangeButton.setAttribute('title','Decrease Range by 1. Right-click to decrease by 5.');
    this.decreaseRangeButton.onclick=()=>this.onDecreaseRange?.();
    this.decreaseRangeButton.oncontextmenu=event=>{
      if(!this.onDecreaseRangeBy5) return;
      event.preventDefault();
      this.onDecreaseRangeBy5();
    };
    this.increaseRangeButton=this.rangeActions.createEl('button',{cls:'qhf-preview-range-button'});
    setIcon(this.increaseRangeButton,'plus');
    this.increaseRangeButton.createSpan({text:'Increase Range'});
    this.increaseRangeButton.setAttribute('title','Increase Range by 1. Right-click to increase by 5.');
    this.increaseRangeButton.onclick=()=>this.onIncreaseRange?.();
    this.increaseRangeButton.oncontextmenu=event=>{
      if(!this.onIncreaseRangeBy5) return;
      event.preventDefault();
      this.onIncreaseRangeBy5();
    };
    this.syncNavigation();
    if(this.renderedView) void this.setRenderedView(true);
    const row=this.contentEl.createDiv({cls:'qhf-modal-actions'});
    const nav=row.createDiv({cls:'qhf-preview-nav'});
    this.previousButton=nav.createEl('button',{cls:'qhf-preview-nav-button'});
    setIcon(this.previousButton,'chevron-left');
    this.previousButton.createSpan({text:'Previous'});
    this.previousButton.setAttribute('title','Previous. Right-click to shift the whole range one step back.');
    this.previousButton.onclick=()=>{
      if(!this.onPrevious) return;
      this.pendingScroll='bottom';
      this.onPrevious();
    };
    this.previousButton.oncontextmenu=event=>{
      if(!this.onShiftPrevious) return;
      event.preventDefault();
      this.pendingScroll='top';
      this.onShiftPrevious();
    };
    this.nextButton=nav.createEl('button',{cls:'qhf-preview-nav-button'});
    setIcon(this.nextButton,'chevron-right');
    this.nextButton.createSpan({text:'Next'});
    this.nextButton.setAttribute('title','Next. Right-click to shift the whole range one step forward.');
    this.nextButton.onclick=()=>{
      if(!this.onNext) return;
      this.pendingScroll='top';
      this.onNext();
    };
    this.nextButton.oncontextmenu=event=>{
      if(!this.onShiftNext) return;
      event.preventDefault();
      this.pendingScroll='bottom';
      this.onShiftNext();
    };
    this.syncNavigation();
    if(this.onBack){
      const back=row.createEl('button',{text:'Back'});
      setButtonIcon(back,'arrow-left');
      back.onclick=()=>{this.close();this.onBack?.();};
    }
    const copy=row.createEl('button',{text:'Copy'});
    setButtonIcon(copy,'copy');
    copy.setAttribute('title','Copy and close. Right-click to copy without closing the preview.');
    const copyText=async(closeAfterCopy:boolean):Promise<void>=>{
      try{
        // Clipboard.writeText is the cross-platform Web API recommended by
        // Obsidian. The preview opens from a button click, which supplies the
        // user gesture mobile browsers require for clipboard writes.
        if(!navigator.clipboard?.writeText) throw new Error('Clipboard copy is unavailable.');
        await navigator.clipboard.writeText(this.textarea.value);
        if(closeAfterCopy) this.close();
        new Notice('Copied to clipboard.');
      }catch{
        new Notice('Could not copy to clipboard.');
      }
    };
    copy.onclick=()=>{void copyText(true);};
    copy.oncontextmenu=event=>{
      event.preventDefault();
      void copyText(false);
    };
    this.insertButton=row.createEl('button',{text:'Insert',cls:'mod-cta'});
    setButtonIcon(this.insertButton,'check');
    this.insertButton.onclick=()=>{const value=this.textarea.value;this.close();this.onInsert(value);};

    // Obsidian may restore focus to the preview textarea while the modal is
    // settling. Re-assert focus on the primary action after the modal has
    // finished opening, with a second frame as a fallback for focus traps.
    const focusInsertButton=()=>{
      this.textarea.blur();
      this.insertButton.focus({preventScroll:true});
    };
    window.requestAnimationFrame(()=>{
      focusInsertButton();
      window.requestAnimationFrame(focusInsertButton);
    });
    window.setTimeout(focusInsertButton,50);
  }
  override onClose(){destroyModalAccessKeys(this);this.renderComponent.unload();this.modalEl.removeClass('qhf-preview-modal');this.contentEl.empty();}
}


export interface OfflineCollectionPromptOptions {
  providerName:string;
  date:string;
  collectionLabel:string;
  allCount:number;
  onDownloadRequested:(signal:AbortSignal,onProgress:(message:string)=>void)=>Promise<void>;
  onDownloadAll:(signal:AbortSignal,onProgress:(message:string)=>void)=>Promise<void>;
  onComplete:()=>void;
}

/**
 * Offers to download a single missing Sunnah.com collection or the complete
 * snapshot. Declining is silent: the user is only asked again if they later try
 * to fetch a collection that is still missing.
 */
export class OfflineCollectionPromptModal extends Modal {
  private readonly controller=new AbortController();
  private finished=false;
  private buttons:HTMLButtonElement[]=[];
  private statusEl!:HTMLElement;

  constructor(app:App,private readonly options:OfflineCollectionPromptOptions){super(app);}

  override onOpen():void{
    installModalAccessKeys(this);
    this.contentEl.empty();
    this.titleEl.setText('Download offline collection?');
    this.contentEl.createEl('p',{text:`Download the ${this.options.providerName} Collection as of ${this.options.date}?`});
    this.contentEl.createEl('p',{text:`Requested book: ${this.options.collectionLabel}`,cls:'qhf-offline-description'});
    this.statusEl=this.contentEl.createDiv({cls:'qhf-input-error',attr:{role:'status','aria-live':'polite'}});
    const row=this.contentEl.createDiv({cls:'qhf-modal-actions'});
    const one=row.createEl('button',{text:'Download requested book',cls:'mod-cta'});
    setButtonIcon(one,'download');
    const all=row.createEl('button',{text:'Download all books'});
    setButtonIcon(all,'download');
    const no=row.createEl('button',{text:'No'});
    setButtonIcon(no,'x');
    this.buttons=[one,all,no];
    one.onclick=()=>void this.run(()=>this.options.onDownloadRequested(this.controller.signal,message=>this.setStatus(message)),'Downloading the requested book…');
    all.onclick=()=>void this.run(()=>this.options.onDownloadAll(this.controller.signal,message=>this.setStatus(message)),`Downloading ${this.options.allCount} books…`);
    no.onclick=()=>{this.finished=true;this.close();};
    window.setTimeout(()=>one.focus(),0);
  }

  private setStatus(message:string):void{
    this.statusEl.setText(message);
  }

  private async run(download:()=>Promise<void>,initialStatus:string):Promise<void>{
    this.setStatus(initialStatus);
    for(const button of this.buttons)button.disabled=true;
    try{
      await download();
      this.finished=true;
      this.close();
      this.options.onComplete();
    }catch(error){
      if(this.controller.signal.aborted)return;
      this.setStatus(error instanceof Error?error.message:'The offline database could not be downloaded.');
      for(const button of this.buttons)button.disabled=false;
    }
  }

  override onClose():void{
    destroyModalAccessKeys(this);
    if(!this.finished)this.controller.abort();
    this.contentEl.empty();
  }
}

export interface OfflineProgressNotice {
  notice: Notice;
  titleEl: HTMLElement;
  detailEl: HTMLElement;
  progressEl: HTMLProgressElement;
}

export function createOfflineProgressNotice(title:string,indeterminate=false):OfflineProgressNotice {
  const fragment=createFragment();
  const container=createDiv({cls:'qhf-offline-notice'});
  const titleEl=container.createDiv({cls:'qhf-offline-notice-title',text:title});
  const progressEl=container.createEl('progress',{cls:'qhf-offline-notice-progress'});
  progressEl.max=100;
  if(indeterminate) progressEl.removeAttribute('value');
  else progressEl.value=0;
  const detailEl=container.createDiv({cls:'qhf-offline-notice-detail',text:indeterminate?'Working…':'Starting…'});
  fragment.appendChild(container);
  return {notice:new Notice(fragment,0),titleEl,detailEl,progressEl};
}

function offlineIconFor(definition:OfflineDatabaseDefinition):IconName {
  const categories=definition.categories?.length ? definition.categories : (definition.category ? [definition.category] : [definition.kind]);
  if(categories.includes('quran-translation') && !categories.includes('quran')) return 'languages';
  if(categories.includes('quran')) return 'book-open';
  if(categories.includes('hadith')) return 'library';
  if(categories.includes('tafsir')) return 'book';
  return 'database';
}

export interface MissingHadithBookPromptOptions {
  bookLabel:string;
  sizeBytes?:number;
  onDownload:(signal:AbortSignal,onProgress:(progress:OfflineInstallProgress)=>void)=>Promise<InstalledOfflineDatabase>;
  onComplete:()=>void;
  onDisablePrompt:()=>void;
}

/**
 * Offers to download a missing Hadith book when the online provider is
 * unreachable. "Don't ask me again" persists a settings toggle.
 */
export class MissingHadithBookPromptModal extends Modal {
  private readonly controller=new AbortController();
  private finished=false;
  private buttons:HTMLButtonElement[]=[];
  private statusEl!:HTMLElement;
  private progressEl!:HTMLProgressElement;

  constructor(app:App,private readonly options:MissingHadithBookPromptOptions){super(app);}

  override onOpen():void{
    installModalAccessKeys(this);
    this.contentEl.empty();
    this.titleEl.setText('Download missing Hadith book?');
    const size=this.options.sizeBytes && this.options.sizeBytes>0 ? ` (${formatByteSize(this.options.sizeBytes)})` : '';
    this.contentEl.createEl('p',{text:`Try downloading ${this.options.bookLabel}${size} and try again?`});
    this.contentEl.createEl('p',{text:'The plugin will download this book from the published GitHub offline library.',cls:'qhf-offline-description'});
    this.progressEl=this.contentEl.createEl('progress',{cls:'qhf-offline-notice-progress'});
    this.progressEl.max=100;
    this.progressEl.value=0;
    this.progressEl.hide();
    this.statusEl=this.contentEl.createDiv({cls:'qhf-input-error',attr:{role:'status','aria-live':'polite'}});
    const row=this.contentEl.createDiv({cls:'qhf-modal-actions'});
    const yes=row.createEl('button',{text:'Yes',cls:'mod-cta'});
    setButtonIcon(yes,'download');
    const no=row.createEl('button',{text:'No'});
    setButtonIcon(no,'x');
    const never=row.createEl('button',{text:"Don't ask me again"});
    setButtonIcon(never,'bell-off');
    this.buttons=[yes,no,never];
    yes.onclick=()=>void this.download();
    no.onclick=()=>{this.finished=true;this.close();};
    never.onclick=()=>{
      this.finished=true;
      this.options.onDisablePrompt();
      this.close();
    };
    window.setTimeout(()=>yes.focus(),0);
  }

  private async download():Promise<void>{
    for(const button of this.buttons) button.disabled=true;
    this.progressEl.show();
    this.statusEl.setText('Starting download…');
    try{
      await this.options.onDownload(this.controller.signal,progress=>{
        const percent=progress.total>0 ? Math.round((progress.completed/progress.total)*100) : 0;
        this.progressEl.value=percent;
        this.statusEl.setText(`${percent}% (${progress.completed}/${progress.total}) · ${progress.partLabel}`);
      });
      this.finished=true;
      this.close();
      this.options.onComplete();
    }catch(error){
      if(this.controller.signal.aborted) return;
      this.statusEl.setText(error instanceof Error ? error.message : 'The book could not be downloaded.');
      new Notice('Download failed. Try changing the Hadith provider in settings.',10000);
      for(const button of this.buttons) button.disabled=false;
    }
  }

  override onClose():void{
    destroyModalAccessKeys(this);
    if(!this.finished) this.controller.abort();
    this.contentEl.empty();
  }
}

export class OfflineDatabaseModal extends Modal {
  private readonly states = new Map<string, InstalledOfflineDatabase>();
  private readonly controllers = new Set<AbortController>();
  private searchInput!: HTMLInputElement;
  private listEl!: HTMLElement;
  private statusEl!: HTMLElement;
  private definitions: OfflineDatabaseDefinition[];
  private readonly sortedProviders: OfflineProviderSummary[];
  private readonly providersWithDefinitions = new Set<string>();
  private readonly searchText = new Map<string, string>();
  private readonly providerNames = new Map<string, string>();
  /** Cached provider/type line so filtering and re-renders do not rebuild it. */
  private readonly providerLines = new Map<string, string>();
  private selectedLanguage = 'all';
  private languageSelect?: HTMLSelectElement;
  private languageSetting?: Setting;
  private languageOptionsKey = '';
  private readonly initialLanguageWasInvalid: boolean;
  private searchTimer: number | null = null;
  private showDownloadedOnly=false;
  private showQuran=true;
  private showQuranTranslation=true;
  private showHadith=true;
  private showTafsir=true;
  private visibleLimit=OFFLINE_PAGE_SIZE;
  private renderKey='';
  private catalogDefinitions: OfflineDatabaseDefinition[];
  private catalogSetting?: Setting;
  private refreshButton?: HTMLButtonElement;
  private refreshing = false;
  private refreshController?: AbortController;
  private catalogProgressEl?: HTMLElement;
  private catalogProgressBar?: HTMLProgressElement;
  private catalogProgressDetail?: HTMLElement;
  private opened = false;
  /** Database ids with an install/update in flight, so re-renders keep them disabled. */
  private readonly installing = new Set<string>();

  constructor(
    app:App,
    definitions:OfflineDatabaseDefinition[],
    installed:InstalledOfflineDatabase[],
    providers:OfflineProviderSummary[],
    private readonly onInstall:(definition:OfflineDatabaseDefinition,signal:AbortSignal,onProgress:(progress:OfflineInstallProgress)=>void)=>Promise<InstalledOfflineDatabase>,
    private readonly onRemove:(databaseId:string)=>Promise<void>,
    private readonly onRefreshCatalog:(signal:AbortSignal,onProgress:(percent:number,detail:string)=>void)=>Promise<OfflineDatabaseDefinition[]>,
    private readonly catalogInfo:OfflineCatalogInfo = {hasCache:false,stale:false},
    private readonly initialLanguageFilter:string = 'all',
    private readonly onLanguageFilterChange:(language:string)=>void = () => {},
  ) {
    super(app);
    this.catalogDefinitions=definitions;
    for(const item of installed)this.states.set(item.id,item);
    this.definitions=mergeOfflineCatalog(definitions,installed);
    for (const provider of providers) this.providerNames.set(provider.id, provider.name);
    const availableLanguages = offlineLanguageCodes(this.definitions);
    const requestedLanguage = initialLanguageFilter?.trim() || 'all';
    const normalizedLanguage = requestedLanguage.toLowerCase() === 'all'
      ? 'all'
      : (sanitizeLanguageCode(requestedLanguage) ?? requestedLanguage);
    this.initialLanguageWasInvalid = normalizedLanguage !== 'all' && !availableLanguages.includes(normalizedLanguage);
    this.selectedLanguage = this.initialLanguageWasInvalid ? 'all' : normalizedLanguage;
    this.rebuildDefinitionIndexes();
    this.sortedProviders=[...providers].sort((a,b)=>a.name.localeCompare(b.name));
  }

  /** Rebuild the merged definition list and its searchable text after a catalog change. */
  private rebuildDefinitionIndexes():void {
    this.definitions=mergeOfflineCatalog(this.catalogDefinitions,[...this.states.values()]);
    this.searchText.clear();
    for(const definition of this.definitions){
      const providerName=this.providerNames.get(definition.providerId);
      this.searchText.set(definition.id,offlineSearchText({label:definition.label,providerId:definition.providerId,providerName,kind:definition.kind}));
    }
    this.providersWithDefinitions.clear();
    this.providerLines.clear();
    for(const definition of this.definitions){
      this.providersWithDefinitions.add(definition.providerId);
      const providerName=this.providerNames.get(definition.providerId) ?? definition.providerId;
      this.providerLines.set(definition.id,`${providerName} · (${offlineKindLabel(definition.kind)})`);
    }
  }

  override onOpen():void {
    installModalAccessKeys(this);
    this.opened=true;
    this.contentEl.empty();
    this.titleEl.setText('Offline databases');
    this.catalogSetting=new Setting(this.contentEl)
      .setName('Online catalog')
      .setDesc(this.catalogDescription());
    this.catalogSetting.addButton(button=>{
      this.refreshButton=button.buttonEl;
      button.setButtonText('Refresh Catalog');
      setButtonIcon(button.buttonEl,'refresh-cw');
      button.onClick(()=>void this.refreshCatalog(false));
    });
    this.catalogProgressEl=this.contentEl.createDiv({cls:'qhf-catalog-progress qhf-hidden'});
    this.catalogProgressBar=this.catalogProgressEl.createEl('progress',{cls:'qhf-offline-notice-progress'});
    this.catalogProgressBar.max=100;
    this.catalogProgressBar.value=0;
    this.catalogProgressDetail=this.catalogProgressEl.createDiv({cls:'qhf-offline-description'});

    const filterRow=this.contentEl.createDiv({cls:'qhf-offline-filters'});
    this.createFilterButton(filterRow,'Quran',()=>{
      this.showQuran=!this.showQuran;
      this.render();
    },()=>this.showQuran,'book-open');
    this.createFilterButton(filterRow,'Quran Translation',()=>{
      this.showQuranTranslation=!this.showQuranTranslation;
      this.render();
    },()=>this.showQuranTranslation,'languages');
    this.createFilterButton(filterRow,'Hadith',()=>{
      this.showHadith=!this.showHadith;
      this.render();
    },()=>this.showHadith,'library');
    this.createFilterButton(filterRow,'Tafsir',()=>{
      this.showTafsir=!this.showTafsir;
      this.render();
    },()=>this.showTafsir,'book');

    new Setting(this.contentEl).setName('Show only downloaded').addToggle(toggle=>{
      toggle.setValue(this.showDownloadedOnly).onChange(value=>{
        this.showDownloadedOnly=value;
        this.render();
      });
    });

    this.languageSetting=new Setting(this.contentEl).setName('Language');
    this.languageSetting.addDropdown(dropdown=>{
      this.languageSelect=dropdown.selectEl;
      this.syncLanguageOptions();
      dropdown.setValue(this.selectedLanguage).onChange(value=>{
        this.selectedLanguage=value;
        this.onLanguageFilterChange(value);
        this.render();
      });
    });

    const searchSetting = new Setting(this.contentEl).setName('Search').addText(t=>{
      this.searchInput=t.inputEl;
      this.searchInput.addClass('qhf-offline-search');
      t.setPlaceholder('Search provider, book, language, or author…');
      this.searchInput.oninput=()=>this.scheduleRender();
    });
    searchSetting.settingEl.addClass('qhf-offline-search-item');

    this.syncLanguageOptions();
    if(this.initialLanguageWasInvalid){
      new Notice(`The saved offline language filter "${this.initialLanguageFilter}" is not available; showing All.`);
      this.onLanguageFilterChange('all');
    }

    this.statusEl=this.contentEl.createDiv({cls:'qhf-offline-status'});
    this.listEl=this.contentEl.createDiv({cls:'qhf-offline-list'});
    this.render();
    window.setTimeout(()=>this.searchInput.focus(),0);
    if(this.catalogInfo.hasCache && this.catalogInfo.stale){
      // Older than 30 days: keep the saved catalog usable and refresh without
      // blocking the manager. Failures leave the saved copy untouched.
      window.setTimeout(()=>{ if(this.opened) void this.refreshCatalog(true); },100);
    }
  }

  private catalogDescription():string {
    if(!this.catalogInfo.hasCache || this.catalogInfo.fetchedAt===undefined){
      return 'No catalog saved yet. Installed databases are shown below; use Refresh Catalog to fetch the newest download list.';
    }
    const age=formatCatalogAge(this.catalogInfo.fetchedAt);
    return this.catalogInfo.stale
      ? `Saved catalog from ${age}. It is older than 30 days, so it is being refreshed in the background.`
      : `Saved catalog from ${age}. It is reused for 30 days; refresh only when you want the newest editions.`;
  }

  private setCatalogStatus(text:string):void {
    this.catalogSetting?.setDesc(text);
  }

  private setCatalogProgress(percent:number,detail:string):void {
    this.catalogProgressEl?.removeClass('qhf-hidden');
    if(this.catalogProgressBar) this.catalogProgressBar.value=Math.max(0,Math.min(100,percent));
    this.catalogProgressDetail?.setText(detail);
  }

  private restoreRefreshButton():void {
    if(!this.refreshButton) return;
    this.refreshButton.empty();
    setIcon(this.refreshButton,'refresh-cw');
    this.refreshButton.createSpan({text:'Refresh Catalog'});
  }

  private async refreshCatalog(background:boolean):Promise<void> {
    if(this.refreshing) return;
    this.refreshing=true;
    const controller=new AbortController();
    this.refreshController=controller;
    this.controllers.add(controller);
    if(this.refreshButton){
      this.refreshButton.disabled=true;
      this.setLoadingButton(this.refreshButton,'Refreshing…');
    }
    this.setCatalogStatus(background?'Refreshing the saved catalog in the background…':'Refreshing the catalog…');
    this.setCatalogProgress(2,'Starting catalog refresh…');
    try {
      const definitions=await this.onRefreshCatalog(controller.signal,(percent,detail)=>this.setCatalogProgress(percent,detail));
      this.catalogDefinitions=definitions;
      this.rebuildDefinitionIndexes();
      this.languageOptionsKey='';
      this.setCatalogProgress(100,`Catalog updated with ${definitions.length} entr${definitions.length===1?'y':'ies'}.`);
      this.setCatalogStatus(`Catalog updated just now (${definitions.length} entr${definitions.length===1?'y':'ies'}).`);
      if(this.opened) this.render();
      if(!background && this.opened) new Notice(`Offline catalog updated (${definitions.length} entr${definitions.length===1?'y':'ies'}).`,5000);
    } catch(error) {
      if(controller.signal.aborted){
        this.setCatalogProgress(0,'Catalog refresh cancelled.');
        this.setCatalogStatus('Catalog refresh cancelled; showing the saved catalog.');
      } else {
        this.catalogProgressEl?.addClass('qhf-hidden');
        this.setCatalogStatus(background
          ? 'The saved catalog could not be refreshed; showing the saved copy.'
          : 'Could not refresh the catalog; showing the saved copy.');
        if(!background && this.opened) new Notice('Could not refresh the offline catalog. Showing the saved catalog.',8000);
        console.warn('[Quran Hadith Fetcher] Offline catalog refresh failed.',error);
      }
    } finally {
      this.refreshing=false;
      this.refreshController=undefined;
      this.controllers.delete(controller);
      if(this.refreshButton){
        this.refreshButton.disabled=false;
        this.restoreRefreshButton();
      }
    }
  }

  private createFilterButton(parent:HTMLElement,label:string,onClick:()=>void,isActive:()=>boolean,icon:IconName):HTMLButtonElement {
    const button=parent.createEl('button',{text:label,cls:'qhf-filter-button'});
    setButtonIcon(button,icon);
    button.type='button';
    const sync=()=>{
      const active=isActive();
      button.setAttribute('aria-pressed',String(active));
      button.toggleClass('qhf-filter-active',active);
    };
    button.onclick=()=>{onClick();sync();};
    sync();
    return button;
  }

  private languageLabel(code:string):string {
    const english=languageName(code);
    let native='';
    try{ native=new Intl.DisplayNames([code],{type:'language'}).of(code) ?? ''; }catch{ /* unknown locale */ }
    return native && native.toLocaleLowerCase('en-US') !== english.toLocaleLowerCase('en-US')
      ? `${english} (${native})`
      : english;
  }

  private filterOptions(): { types: OfflineTypeFilters; downloadedOnly: boolean; isDownloaded: (definition: OfflineDatabaseDefinition) => boolean } {
    return {
      types: {
        quran: this.showQuran,
        quranTranslation: this.showQuranTranslation,
        hadith: this.showHadith,
        tafsir: this.showTafsir,
      } satisfies OfflineTypeFilters,
      downloadedOnly: this.showDownloadedOnly,
      isDownloaded: definition => this.states.has(definition.id),
    };
  }

  /**
   * Keep the language dropdown in sync with the editions that survive the
   * current type/downloaded filters. A language is only listed when it has at
   * least one usable edition for the selected types.
   */
  private syncLanguageOptions(codes = offlineLanguageCodes(this.definitions, this.filterOptions())): void {
    const key = codes.join('\u0000');
    if (key === this.languageOptionsKey) {
      if (this.languageSelect && this.languageSelect.value !== this.selectedLanguage) {
        this.languageSelect.value = this.selectedLanguage;
      }
      return;
    }
    this.languageOptionsKey = key;
    const hidden = codes.length === 0;
    this.languageSetting?.settingEl.toggleClass('qhf-hidden', hidden);
    if (!this.languageSelect) return;
    this.languageSelect.replaceChildren(
      new Option('All', 'all'),
      ...codes.map(code => new Option(this.languageLabel(code), code)),
    );
    this.languageSelect.value = codes.includes(this.selectedLanguage) ? this.selectedLanguage : 'all';
  }

  private emptyStateMessage(query: string): string {
    const language = this.selectedLanguage;
    if (language !== 'all') {
      const types = this.filterOptions().types;
      const enabled: string[] = [];
      if (types.quran) enabled.push('Quran');
      if (types.quranTranslation) enabled.push('Quran translation');
      if (types.hadith) enabled.push('Hadith');
      if (types.tafsir) enabled.push('Tafsir');
      const typeLabel = enabled.length === 1 ? ` ${enabled[0]}` : '';
      return query
        ? `No ${languageName(language)}${typeLabel} databases match this search.`
        : `No ${languageName(language)}${typeLabel} databases are available.`;
    }
    return 'No matching offline databases.';
  }

  private providerMatches(provider:OfflineProviderSummary,query:string):boolean {
    if(this.showDownloadedOnly) return false;
    if(provider.kind==='hadith' && !this.showHadith) return false;
    if(provider.kind==='tafsir' && !this.showTafsir) return false;
    if(provider.kind==='quran' && !this.showQuran && !this.showQuranTranslation) return false;
    return offlineSearchMatches(`${provider.name} ${provider.id} ${offlineKindLabel(provider.kind)}`.toLocaleLowerCase('en-US'),query);
  }

  private scheduleRender():void {
    if(this.searchTimer!==null) return;
    this.searchTimer=window.setTimeout(()=>{
      this.searchTimer=null;
      this.render();
    },150);
  }

  private render():void {
    // Async catalog/install work can finish after the dialog closes; writing rows
    // into a detached DOM would only churn objects and re-enable dead buttons.
    if(!this.opened) return;
    const query=this.searchInput?.value.trim().toLocaleLowerCase('en-US') ?? '';
    const options=this.filterOptions();
    // The Arabic Quran filter has no language dimension; a stale language
    // selection would otherwise hide every row while only "Quran" is active.
    const onlyQuran=this.showQuran && !this.showQuranTranslation && !this.showHadith && !this.showTafsir;
    if(onlyQuran && this.selectedLanguage!=='all'){
      this.selectedLanguage='all';
      this.onLanguageFilterChange('all');
    }
    const availableLanguages=offlineLanguageCodes(this.definitions,options);
    if(this.selectedLanguage!=='all' && !availableLanguages.includes(this.selectedLanguage)){
      this.selectedLanguage='all';
      this.onLanguageFilterChange('all');
    }
    this.syncLanguageOptions(availableLanguages);
    const matches=sortOfflineDefinitionsByType(filterOfflineDefinitions(this.definitions,{
      ...options,
      language:this.selectedLanguage,
      search:definition=>offlineSearchMatches(this.searchText.get(definition.id) ?? '',query),
    })
      .filter(definition=>!(definition.dataset?.removed && !this.states.has(definition.id)))
      // Installed-only fallback entries have no download parts. Drop them once
      // the database is removed instead of leaving an unusable row behind.
      .filter(definition=>definition.parts.length>0 || this.states.has(definition.id)));
    const matchingProviderIds=new Set(matches.map(def=>def.providerId));
    const emptyProviders=this.sortedProviders.filter(provider=>
      !matchingProviderIds.has(provider.id) && this.providerMatches(provider,query) &&
      !this.providersWithDefinitions.has(provider.id)
    );

    const renderKey=[query,this.selectedLanguage,this.showDownloadedOnly,this.showQuran,this.showQuranTranslation,this.showHadith,this.showTafsir].join('\u0000');
    if(renderKey!==this.renderKey){
      this.renderKey=renderKey;
      this.visibleLimit=OFFLINE_PAGE_SIZE;
    }
    const page=paginateOfflineDefinitions(matches,this.visibleLimit);
    const visible=page.visible;

    this.listEl.empty();
    const total=page.total+emptyProviders.length;
    this.statusEl.setText(page.hasMore
      ? `Showing ${visible.length} of ${total} offline databases. Search or load more to see the rest.`
      : `${total} offline database${total===1?'':'s'} / provider${total===1?'':'s'}`);

    for(const provider of emptyProviders){
      const row=this.listEl.createDiv({cls:'qhf-offline-row qhf-offline-unavailable'});
      const info=row.createDiv({cls:'qhf-offline-info'});
      info.createDiv({text:provider.name,cls:'qhf-offline-label'});
      info.createDiv({text:'No downloadable offline database is currently implemented for this provider.',cls:'qhf-offline-description'});
      info.createDiv({text:offlineProviderText(provider.id,provider.kind),cls:'qhf-offline-provider'});
    }

    if(!visible.length && !emptyProviders.length){
      this.listEl.createDiv({text:this.emptyStateMessage(query)});
      return;
    }

    for(const definition of visible){
      const row=this.listEl.createDiv({cls:'qhf-offline-row'});
      const info=row.createDiv({cls:'qhf-offline-info'});
      const installed=this.states.get(definition.id);
      const state=this.definitionState(definition,installed);
      const details=this.stateDetails(definition,installed);
      const tooltip=[definition.description,details,this.stateLabel(state)].filter(Boolean).join('\n');
      row.setAttribute('title',tooltip);
      info.setAttribute('title',tooltip);
      info.setAttribute('aria-label',tooltip);
      const labelEl=info.createDiv({cls:'qhf-offline-label'});
      const iconEl=labelEl.createSpan({cls:'qhf-offline-label-icon'});
      setIcon(iconEl,offlineIconFor(definition));
      labelEl.createSpan({text:definition.label});
      const infoIcon=labelEl.createSpan({text:'(i)',cls:'qhf-offline-info-icon'});
      infoIcon.setAttribute('title',tooltip);
      infoIcon.setAttribute('aria-label',tooltip);
      infoIcon.setAttribute('tabindex','0');
      const providerLine=this.providerLines.get(definition.id)
        ?? `${this.providerNames.get(definition.providerId) ?? definition.providerId} · (${offlineKindLabel(definition.kind)})`;
      info.createDiv({text:installed?`${providerLine} · Installed ✅`:providerLine,cls:'qhf-offline-provider'});
      const action=offlineInstallAction(state,definition.parts.length>0);
      const installing=this.installing.has(definition.id);
      const disableWhileInstalling=(button:HTMLButtonElement)=>{
        if(!installing) return;
        button.disabled=true;
        button.setAttribute('aria-busy','true');
      };
      if(installed){
        if(action==='update'||action==='reinstall'){
          const update=row.createEl('button',{text:action==='update'?'Update':'Reinstall'});
          setButtonIcon(update,'refresh-cw');
          disableWhileInstalling(update);
          update.onclick=()=>void this.install(definition,update);
        }
        const remove=row.createEl('button',{text:'Remove'});
        setButtonIcon(remove,'trash-2');
        disableWhileInstalling(remove);
        remove.onclick=()=>void this.remove(definition,remove);
      }else if(action==='install'){
        const install=row.createEl('button',{text:'Install'});
        setButtonIcon(install,'download');
        disableWhileInstalling(install);
        install.onclick=()=>void this.install(definition,install);
      }
    }

    if(page.hasMore){
      const remaining=page.total-visible.length;
      const more=this.listEl.createEl('button',{text:`Load ${Math.min(OFFLINE_PAGE_SIZE,remaining)} more`,cls:'qhf-offline-more'});
      setButtonIcon(more,'chevron-down');
      more.onclick=()=>{
        this.visibleLimit+=OFFLINE_PAGE_SIZE;
        this.render();
      };
    }
  }

  private definitionState(definition:OfflineDatabaseDefinition,installed:InstalledOfflineDatabase|undefined):DataManifestUpdateState {
    return definition.dataset ? dataManifestUpdateState(definition,installed) : (installed ? 'installed-unknown' : 'not-installed');
  }

  private stateLabel(state:DataManifestUpdateState):string {
    switch(state){
      case 'up-to-date': return 'Installed — up to date';
      case 'update-available': return 'Update available';
      case 'differs': return 'Differs from installed';
      case 'removed': return 'Removed upstream';
      case 'installed-unknown': return 'Installed — version unknown';
      default: return 'Not installed';
    }
  }

  private stateDetails(definition:OfflineDatabaseDefinition,installed:InstalledOfflineDatabase|undefined):string {
    const details:string[]=[];
    if(definition.dataset){
      details.push(`Version ${definition.dataset.version}`);
      details.push(`Download ${formatByteSize(definition.dataset.size)}`);
      details.push(`Updated ${new Date(definition.dataset.updatedAt).toLocaleDateString()}`);
    }
    // The published size is the compressed asset; the installed size is the
    // decompressed JSON written to disk. Show both so they are not mistaken for
    // the same measurement.
    if(installed) details.push(`Installed ${formatByteSize(installed.sizeBytes)}`);
    if(installed?.version!==undefined) details.push(`Installed version ${installed.version}`);
    return details.join(' · ');
  }

  private setLoadingButton(button:HTMLButtonElement,label:string):HTMLSpanElement {
    button.empty();
    setIcon(button,'loader-circle');
    const icon=button.querySelector('svg');
    if(icon) icon.addClass('qhf-loading-icon');
    return button.createSpan({text:label,cls:'qhf-loading-label'});
  }

  private async install(definition:OfflineDatabaseDefinition,button:HTMLButtonElement):Promise<void>{
    if(this.installing.has(definition.id)) return;
    this.installing.add(definition.id);
    button.disabled=true;
    button.setAttribute('aria-busy','true');
    button.setAttribute('aria-label',`Installing ${definition.label}`);
    const label=this.setLoadingButton(button,'0%');
    const controller=new AbortController();
    this.controllers.add(controller);
    let domain=downloadDomain(definition.parts[0]?.url);
    const progressNotice=createOfflineProgressNotice(downloadProgressTitle(definition.label,domain));
    try{
      const installed=await this.onInstall(definition,controller.signal,progress=>{
        const percent=progress.total>0 ? Math.round((progress.completed/progress.total)*100) : 0;
        domain=downloadDomain(progress.url ?? definition.parts[0]?.url);
        progressNotice.titleEl.setText(downloadProgressTitle(definition.label,domain));
        progressNotice.progressEl.value=percent;
        progressNotice.detailEl.setText(`${percent}% (${progress.completed}/${progress.total}) · ${progress.partLabel}`);
        label.setText(`${percent}% (${progress.completed}/${progress.total})`);
      });
      progressNotice.notice.hide();
      this.states.set(installed.id,installed);
      new Notice(installSuccessMessage(installed,domain,definition.dataset?.size),8000);
    }catch(error){
      progressNotice.notice.hide();
      // Cancelling by closing the dialog is intentional, not a failed install.
      if(controller.signal.aborted && !this.opened) return;
      new Notice(`Failed to install ${definition.label}: ${error instanceof Error?error.message:'Offline database installation failed.'}`,10000);
    }finally{
      this.controllers.delete(controller);
      this.installing.delete(definition.id);
      if(this.opened){
        button.disabled=false;
        button.removeAttribute('aria-busy');
      }
      this.render();
    }
  }

  private async remove(definition:OfflineDatabaseDefinition,button:HTMLButtonElement):Promise<void>{
    button.disabled=true;
    button.setAttribute('aria-label',`Removing ${definition.label}`);
    button.setAttribute('aria-busy','true');
    this.setLoadingButton(button,'Removing…');
    const installed=this.states.get(definition.id);
    const progressNotice=createOfflineProgressNotice(`Removing ${definition.label}…`,true);
    try{
      await this.onRemove(definition.id);
      progressNotice.notice.hide();
      this.states.delete(definition.id);
      this.rebuildDefinitionIndexes();
      new Notice(removeSuccessMessage(definition.label,installed?.sizeBytes ?? 0),8000);
    }catch(error){
      progressNotice.notice.hide();
      new Notice(`Failed to remove ${definition.label}: ${error instanceof Error?error.message:'Offline database removal failed.'}`,10000);
    }finally{
      button.disabled=false;
      button.removeAttribute('aria-busy');
      this.render();
    }
  }

  override onClose():void {
    this.opened=false;
    if(this.searchTimer!==null){window.clearTimeout(this.searchTimer);this.searchTimer=null;}
    destroyModalAccessKeys(this);
    this.refreshController?.abort();
    this.refreshController=undefined;
    for (const controller of this.controllers) controller.abort();
    this.controllers.clear();
    this.installing.clear();
    this.contentEl.empty();
  }
}
