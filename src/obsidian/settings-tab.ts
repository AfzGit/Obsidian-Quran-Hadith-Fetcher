import { App, Notice, Plugin, PluginSettingTab, type ButtonComponent, type IconName, type Setting, type SettingDefinitionItem } from 'obsidian';
import type { ProviderHealth } from '../domain/provider';
import { formatHealthReport } from '../core/health';
import { MAX_FETCH_LIMIT, MAX_IDLE_UNLOAD_MINUTES, type Settings } from '../settings/model';
import { parseCustomReplacementRulesJson, serializeCustomReplacementRules, type ReplacementRule } from '../core/normalization';
import type { TafsirDefinition, TranslationDefinition } from '../domain/models';
import type { InstalledOfflineDatabase, OfflineDatabaseDefinition, OfflineInstallProgress } from '../domain/offline';
import { languageName, sanitizeLanguageCode } from '../core/languages';
import { groupTafsirDefinitions, preferredTafsirDefinition } from '../core/tafsir';
import { formatScholarName } from '../core/names';
import { QURAN_WEBSITES, validateTemplate } from '../core/url';
import { ChoiceModal, CommandVisibilityModal, ConfirmModal, ProviderOfflineFilesModal, ReplacementRuleModal, createOfflineProgressNotice } from './modals';
import { ReferenceAliasesModal } from './reference-alias-modals';
import { parseReferenceMatcherJson, resetReferenceMatcherKind, serializeReferenceMatcherJson } from '../core/reference-matcher';
import { COMMAND_DEFINITIONS } from '../core/commands';
import { setButtonIcon, updateSettingName } from './icons';
import { addDropdown, addSettingButton, addText, addTextArea, addToggle, createButton, createSetting, errorText, progressText } from './ui';
import { setDebugLoggingEnabled } from '../core/debug';
import { SETTINGS_RESET_SECTIONS, applySettingsValues, parseSettingsBackup, resetSettingsSection as resetSettingsValues, serializeSettingsBackup, type SettingsResetSection } from '../core/settings-backup';
import { COPY_BEHAVIOR_OPTIONS, isCopyBehavior } from '../core/copy';
import { downloadDomain, downloadProgressTitle } from '../core/offline-feedback';
import {
  providerOfflineSettingTitle,
  type ProviderOfflineItem, type ProviderOfflineTarget,
} from '../core/provider-offline';
import { TANZIL_QURAN_TEXTS, isTanzilQuranTextId } from '../providers/tanzil/catalog';
import { QUICK_LENS_ACTION_OPTIONS, QUICK_LENS_MODIFIER_OPTIONS, isQuickLensAction, isQuickLensAvailable, isQuickLensModifier, quickLensEffectiveAction, quickLensHidesAction } from '../core/quick-lens';
const QURAN_PROVIDERS={'tanzil':'Tanzil','alquran-cloud':'Al Quran Cloud','quran-unlocked':'Quran Unlocked','quran-api':'Quran API','quran-project':'Quran Project API','ummahapi':'UmmahAPI','quranpedia':'Quranpedia','quranenc':'QuranEnc'};
const HADITH_PROVIDERS={'hadith-api':'hadith-api','hadith-unlocked':'Hadith Unlocked','hadith-pages':'Hadith API (pages.dev)','sunnahcom':'Sunnah.com (1st Dec 2026 snapshot)','sunan-io':'Sunan.io (AI Translated)','all-hadith-books':'All Hadith Books'};
const CALLOUT_TYPES={none:'None',quote:'Quote',note:'Note',abstract:'Abstract',info:'Info',todo:'Todo',tip:'Tip',success:'Success',question:'Question',warning:'Warning',failure:'Failure',danger:'Danger',bug:'Bug',example:'Example',cite:'Cite',custom:'Custom'};
const AYAH_NUMBER_BRACKETS:Record<string,[string,string]>={angle:['⟪','⟫'],square:['[',']'],round:['(',')'],curly:['{','}'],heavyAngle:['❰','❱'],ceiling:['⌈','⌉'],floor:['⌊','⌋'],heavyAngleAlt:['❮','❯'],lenticular:['〖','〗']};
const QURAN_AYAH_BRACKETS:Record<string,[string,string]>={curly:['{','}'],square:['[',']'],round:['(',')'],angle:['⟪','⟫'],heavyAngle:['❰','❱'],ceiling:['⌈','⌉'],floor:['⌊','⌋'],heavyAngleAlt:['❮','❯'],lenticular:['〖','〗']};
const LEGACY_AYAH_DETECT=['angle','square','round','curly']; type SettingsTabId='providers'|'formatting'|'text'|'quick-lens'|'general';
const TRANSLATION_CACHE_TTL_MS=5*60*1000;
interface FocusControlDescriptor { tag:string; type:string; label:string; text:string; index:number; }
type FocusDescriptor =
  | { kind:'tab'; label:string }
  | { kind:'setting'; name:string; control:FocusControlDescriptor }
  | { kind:'other'; label:string; control:FocusControlDescriptor };
function normalizeFocusText(value:string|null|undefined):string { return (value ?? '').replace(/\s+/gu,' ').trim(); }
function describeFocusControl(element:HTMLElement, scope:ParentNode):FocusControlDescriptor {
  const tag=element.tagName.toLowerCase(); const type=tag==='input' ? (element as HTMLInputElement).type : '';
  const text=normalizeFocusText(element.textContent);
  const label=normalizeFocusText(element.getAttribute('aria-label') ?? element.getAttribute('title') ?? (tag==='button' ? text : ''));
  const peers=Array.from(scope.querySelectorAll<HTMLElement>('button,input,select,textarea')).filter(item=>{
    if(item.tagName.toLowerCase()!==tag) return false;
    if(tag==='input' && type && (item as HTMLInputElement).type!==type) return false;
    return true;
  });
  const index=peers.indexOf(element);
  return { tag, type, label, text, index:index<0 ? 0 : index };
}
function isMatchingControl(element:HTMLElement, descriptor:FocusControlDescriptor):boolean {
  if(element.tagName.toLowerCase()!==descriptor.tag) return false;
  if(descriptor.tag==='input' && descriptor.type && (element as HTMLInputElement).type!==descriptor.type) return false;
  return true;
}
const SETTINGS_TABS:ReadonlyArray<{id:SettingsTabId;label:string;icon:IconName}>=[
  {id:'providers',label:'Providers',icon:'cloud'},{id:'formatting',label:'Formatting',icon:'sliders-horizontal'},
  {id:'text',label:'Text Conversions',icon:'languages'},{id:'quick-lens',label:'Quick Lens',icon:'search'},
  {id:'general',label:'General',icon:'settings'}, ];
function createSettingLink(url:string,label=url):HTMLAnchorElement {
  return createEl('a',{text:label,href:url,cls:'qhf-setting-link',attr:{target:'_blank',rel:'noopener noreferrer'}}); }
function linkifySettingText(text:string):DocumentFragment {
  const fragment=createFragment(); const pattern=/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s<]+)/gu; let cursor=0;
  for(const match of text.matchAll(pattern)){
    const index=match.index ?? 0; fragment.append(text.slice(cursor,index)); const markdownLabel=match[1], markdownUrl=match[2];
    if(markdownUrl) fragment.append(createSettingLink(markdownUrl,markdownLabel));
    else {
      const raw=match[3] ?? ''; const trailing=raw.match(/[.,;:!?]+$/u)?.[0] ?? ''; const url=trailing ? raw.slice(0,-trailing.length) : raw;
      if(url) fragment.append(createSettingLink(url));
      if(trailing) fragment.append(trailing); }
    cursor=index+match[0].length; }
  fragment.append(text.slice(cursor)); return fragment; }
/** Linkify every settings description after the tab renders so plain-text URLs stay clickable. */
function linkifySettingDescriptions(root:HTMLElement):void {
  for(const description of Array.from(root.querySelectorAll<HTMLElement>('.setting-item-description, .qhf-settings-section-description'))){
    for(const link of Array.from(description.querySelectorAll('a'))){
      link.classList.add('qhf-setting-link'); link.target='_blank'; link.rel='noopener noreferrer'; }
    const walker=activeDocument.createTreeWalker(description,NodeFilter.SHOW_TEXT); const nodes:Text[]=[];
    while(walker.nextNode()){
      const node=walker.currentNode as Text;
      if(node.parentElement?.closest('a')) continue; const value=node.nodeValue ?? '';
      if(value.includes('http://')||value.includes('https://')) nodes.push(node);
    }
    for(const node of nodes) node.replaceWith(linkifySettingText(node.nodeValue ?? '')); }
}
function setDescriptionWithLink(setting:ReturnType<typeof createSetting>,text:string,linkText:string,url:string,suffix=''):void {
  const fragment=createFragment(); fragment.append(text,createSettingLink(url,linkText),suffix); setting.setDesc(fragment); }
function inlineCodeDescription(text:string):DocumentFragment {
  const fragment=createFragment(); const pattern=/`([^`]+)`/gu; let cursor=0;
  for(const match of text.matchAll(pattern)){
    const index=match.index ?? 0; fragment.append(text.slice(cursor,index)); fragment.append(createEl('code',{text:match[1] ?? ''}));
    cursor=index+match[0].length; }
  fragment.append(text.slice(cursor)); return fragment; }
function customRuleId():string { return `custom-${Date.now()}-${Math.random().toString(36).slice(2,8)}`; }
// Declarative settings require the Obsidian 1.13 API; minAppVersion is 1.9.0, so
// the imperative display() path remains the single source of truth for now.
export class FetcherSettingTab extends PluginSettingTab {
  private displayToken=0;
  private activeTab:SettingsTabId='providers';
  private pendingScrollPosition:{top:number;left:number}|undefined;
  private readonly translationCache=new Map<string,{items:TranslationDefinition[];expiresAt:number}>();
  private readonly tafsirCache=new Map<string,{items:TafsirDefinition[];expiresAt:number}>();
  private readonly translationRequests=new Map<string,Promise<TranslationDefinition[]>>();
  private readonly tafsirRequests=new Map<string,Promise<TafsirDefinition[]>>();
  private providerCacheGeneration=0;
  private readonly offlineControllers=new Set<AbortController>();
  private quranProviderToken=0; private hadithProviderToken=0; private tafsirProviderToken=0;
  private isHidden=false; private disposeQuickLensSync?:()=>void;
  constructor(
    app:App, private readonly plugin:Plugin & {
      pluginSettings:Settings; saveSettings():Promise<void>; setQuranProvider(id:string):Promise<void>; setHadithProvider(id:string):Promise<void>; setTafsirProvider(id:string):Promise<void>;
      listQuranTranslations(providerId:string, signal?:AbortSignal):Promise<TranslationDefinition[]>;
      listHadithTranslations(providerId:string, signal?:AbortSignal):Promise<TranslationDefinition[]>; listTafsirs(providerId:string, signal?:AbortSignal):Promise<TafsirDefinition[]>;
      openOfflineDatabaseManager():Promise<void>; getQuranProviderSummaries():{id:string;name:string;url:string;kind:'quran'}[];
      getHadithProviderSummaries():{id:string;name:string;url:string;kind:'hadith'}[]; getTafsirProviderSummaries():{id:string;name:string;url:string;kind:'tafsir'}[];
      getProviderOfflineTarget(kind:'quran'|'hadith'|'tafsir'):Promise<ProviderOfflineTarget>;
      installOfflineDatabase(definition:OfflineDatabaseDefinition, signal:AbortSignal, onProgress?:(progress:OfflineInstallProgress)=>void):Promise<InstalledOfflineDatabase>;
      removeOfflineDatabase(databaseId:string):Promise<void>;
      clearOfflineMemoryCache():void; refreshQuickLens():void; reloadQuickLensCollections():Promise<void>; isQuickLensToggled():boolean;
    }, private readonly healthChecks:()=>Promise<ProviderHealth[]>,
  ){ super(app,plugin); }
  override display():void { this.isHidden=false; this.clearProviderCaches(); this.renderAll(); }
  override hide():void {
    this.isHidden=true; this.displayToken++;
    this.disposeQuickLensSync?.(); this.disposeQuickLensSync=undefined;
    for(const controller of this.offlineControllers) controller.abort();
    this.offlineControllers.clear();
    this.clearProviderCaches();
    super.hide();
  }
  override getSettingDefinitions():SettingDefinitionItem[] { return []; }
  private clearProviderCaches():void {
    this.providerCacheGeneration++;
    this.translationCache.clear(); this.tafsirCache.clear();
    this.translationRequests.clear(); this.tafsirRequests.clear();
  }
  private captureFocusDescriptor():FocusDescriptor|null {
    const active=activeDocument.activeElement;
    if(!active || typeof (active as HTMLElement).closest!=='function' || !this.containerEl.contains(active)) return null;
    const element=active as HTMLElement;
    const tab=element.closest<HTMLElement>('.qhf-settings-tab');
    if(tab) return { kind:'tab', label:normalizeFocusText(tab.textContent) };
    const setting=element.closest<HTMLElement>('.setting-item');
    if(setting){
      const name=normalizeFocusText(setting.querySelector('.setting-item-name')?.textContent);
      if(name) return { kind:'setting', name, control:describeFocusControl(element, setting) };
    }
    const control=describeFocusControl(element, this.containerEl);
    return control.label || control.text ? { kind:'other', label:control.label || control.text, control } : null;
  }
  private findFocusControl(scope:ParentNode, descriptor:FocusControlDescriptor):HTMLElement|undefined {
    const candidates=Array.from(scope.querySelectorAll<HTMLElement>('button,input,select,textarea')).filter(element=>isMatchingControl(element, descriptor));
    if(!candidates.length) return undefined;
    if(candidates.length>1){
      const byLabel=candidates.find(element=>descriptor.label && normalizeFocusText(element.getAttribute('aria-label') ?? element.getAttribute('title'))===descriptor.label);
      if(byLabel) return byLabel;
      const byText=candidates.find(element=>descriptor.text && normalizeFocusText(element.textContent)===descriptor.text);
      if(byText) return byText;
    }
    return candidates[descriptor.index] ?? candidates[0];
  }
  private restoreFocusDescriptor(descriptor:FocusDescriptor|null):void {
    if(!descriptor || !this.containerEl.isConnected) return;
    let target:HTMLElement|undefined;
    if(descriptor.kind==='tab'){
      target=Array.from(this.containerEl.querySelectorAll<HTMLElement>('.qhf-settings-tab')).find(button=>normalizeFocusText(button.textContent)===descriptor.label);
    }else if(descriptor.kind==='setting'){
      const settings=Array.from(this.containerEl.querySelectorAll<HTMLElement>('.setting-item')).filter(setting=>normalizeFocusText(setting.querySelector('.setting-item-name')?.textContent)===descriptor.name);
      for(const setting of settings){
        target=this.findFocusControl(setting, descriptor.control);
        if(target) break;
      }
    }else{
      target=this.findFocusControl(this.containerEl, descriptor.control);
    }
    if(!target) return;
    try{ target.focus({preventScroll:true}); }catch{ target.focus(); }
  }
  private renderAll():void {
    const token=++this.displayToken; const {containerEl}=this; const focus=this.captureFocusDescriptor();
    this.disposeQuickLensSync?.(); this.disposeQuickLensSync=undefined;
    containerEl.empty(); containerEl.addClass('qhf-settings-root'); const titleSetting=createSetting(containerEl,'Quran & Hadith Fetcher',{icon:'book-open'}); titleSetting.setHeading();
    this.renderSettingsTabs(containerEl); const content=containerEl.createDiv({cls:'qhf-settings-tab-content',attr:{role:'tabpanel'}});
    this.renderActiveTab(content,token); linkifySettingDescriptions(containerEl); this.restoreFocusDescriptor(focus); const pending=this.pendingScrollPosition;
    if(!pending) return; const restore=()=>{ const host=this.getSettingsScrollHost(); host.scrollTop=pending.top; host.scrollLeft=pending.left; };
    window.requestAnimationFrame(()=>{ restore(); window.requestAnimationFrame(()=>restore()); });
    window.setTimeout(()=>{
      restore();
      if(this.pendingScrollPosition===pending) this.pendingScrollPosition=undefined;
    },500); }
  private renderSettingsTabs(containerEl:HTMLElement):void {
    const tabs=containerEl.createDiv({cls:'qhf-settings-tabs',attr:{role:'tablist','aria-label':'Settings sections'}});
    const buttons=SETTINGS_TABS.map(tab=>{
      const active=tab.id===this.activeTab;
      const button=createButton(tabs,tab.label,tab.icon,()=>this.switchSettingsTab(tab.id),{
        cls:'qhf-settings-tab', attrs:{type:'button',role:'tab','aria-selected':String(active),tabindex:'0'},
      }); button.toggleClass('qhf-settings-tab-active',active); return button;
    });
    // Arrow keys move focus between sections without changing the displayed section.
    buttons.forEach((button,index)=>button.addEventListener('keydown',event=>{
      const step=event.key==='ArrowRight'?1:event.key==='ArrowLeft'?-1:0;
      if(!step) return; event.preventDefault(); buttons[(index+step+buttons.length)%buttons.length]?.focus();
    })); }
  private renderActiveTab(containerEl:HTMLElement,token:number):void {
    switch(this.activeTab){
      case 'providers': this.renderSectionHeading(containerEl,'Provider Settings for Quran & Hadith','Choose Quran, Hadith, and Tafsir sources, translations, and link destinations.','cloud');
        this.renderProviderSettings(containerEl,token); break;
      case 'formatting':
        this.renderSectionHeading(containerEl,'Auto-formatting settings','','sliders-horizontal');
        this.renderFormattingSection(containerEl); break;
      case 'text':
        this.renderSectionHeading(containerEl,'Text Conversion Settings','Optionally standardize common Islamic text variants after fetching, including salutations, Sahaba honorifics, transliteration, and your custom replacement rules.','languages');
        this.renderTextConversionSection(containerEl); break;
      case 'quick-lens':
        this.renderSectionHeading(containerEl,'Quick Lens Lookup',inlineCodeDescription('Recognizes and highlights reference text like `1:1` and `Bukhari:1` for replacing, adding, or viewing the full reference with click or command. Hold modifier key to highlight them and make them clickable, or run the command `Quick Lens: Toggle Quick Lens Lookup` to always highlight them'),'search');
        this.renderQuickLensSettings(containerEl); break;
      case 'general': this.renderSectionHeading(containerEl,'General Settings','Data, shortcuts, fetch limits, and debug controls.','settings');
        this.renderGeneralSettings(containerEl); break; }
  }
  private switchSettingsTab(tab:SettingsTabId):void {
    if(tab===this.activeTab) return; this.activeTab=tab; this.pendingScrollPosition=undefined; this.renderAll(); const host=this.getSettingsScrollHost();
    const resetScroll=()=>{ host.scrollTop=0; host.scrollLeft=0; }; window.requestAnimationFrame(()=>{ resetScroll(); window.requestAnimationFrame(resetScroll); }); }
  private renderSectionHeading(containerEl:HTMLElement,text:string,description:string|DocumentFragment,icon:IconName):void {
    const heading=containerEl.createDiv({cls:'qhf-settings-section-heading'}); const sectionSetting=createSetting(heading,text,{icon}); sectionSetting.setHeading();
    if(description){
      const descriptionEl=heading.createDiv({cls:'qhf-settings-section-description'});
      if(typeof description==='string') descriptionEl.setText(description); else descriptionEl.append(description);
    } }
  private renderProviderSettings(containerEl:HTMLElement,token:number):void {
    const settings=this.plugin.pluginSettings; const quranUrl=this.plugin.getQuranProviderSummaries().find(p=>p.id===settings.quranProvider)?.url ?? 'Unknown';
    this.renderSectionHeading(containerEl,"Qur'an",'','book-open');
    addDropdown(containerEl,'Quran content provider',QURAN_PROVIDERS,settings.quranProvider,async v=>{
      await this.changeQuranProvider(v);
    },{icon:'cloud',desc:"Choose the online project used to retrieve Quran Arabic text and translations. The provider project URL is shown for reference. URL: " + quranUrl});
    if(settings.quranProvider==='tanzil'){
      const tanzilOptions:Record<string,string>={};
      for(const item of TANZIL_QURAN_TEXTS) tanzilOptions[item.id]=`${item.name}${item.recommended?' (Recommended)':''}`;
      addDropdown(containerEl,'Quran Style',tanzilOptions,settings.tanzilQuranText,async v=>{
        if(isTanzilQuranTextId(v)) settings.tanzilQuranText=v; await this.plugin.saveSettings(); this.refreshAfterSettingsChange();
      },{icon:'book-open',desc:"Control how the Quran's Ayah look"});
    }
    void this.renderQuranTranslationSelectors(containerEl,settings.quranProvider,token);
    addDropdown(containerEl,'Quran link website',{...QURAN_WEBSITES,custom:'Custom'},settings.quranWebsite,async v=>{
      settings.quranWebsite=v as Settings['quranWebsite']; await this.plugin.saveSettings(); this.refreshAfterSettingsChange();
    },{icon:'link',desc:'Choose the website used in the generated Quran link. In custom templates, $surah inserts the Surah number, $ayah inserts the first Ayah, and $ayahlast inserts the last Ayah of a range.'});
    if(settings.quranWebsite==='custom'){
      const markInvalid=(input:HTMLTextAreaElement,v:string):boolean=>{
        const unknown=validateTemplate(v);
        const problem=unknown.length ? `Unknown URL placeholder(s): ${unknown.join(', ')}` : v.includes('$surah') ? '' : 'URL template must contain $surah.'; const bad=Boolean(problem);
        input.toggleClass('qhf-invalid',bad); input.setAttribute('aria-invalid',String(bad)); input.setAttribute('title',problem); return bad;
      };
      addTextArea(containerEl,'Custom Quran link template',settings.customQuranUrl,async(v,input)=>{
        if(markInvalid(input,v)) return; settings.customQuranUrl=v; await this.plugin.saveSettings();
      },{
        icon:'file-text',desc:'Use $surah, $ayah, and $ayahlast in the URL template. The template must contain $surah.',
        rows:4, inputClass:'qhf-url-template', onTextArea:input=>{ markInvalid(input,settings.customQuranUrl); }, });
    }
    void this.renderProviderOfflineDownload(containerEl,'quran',token);
    this.renderSectionHeading(containerEl,'Tafsir','','book'); const tafsirProviders=this.plugin.getTafsirProviderSummaries();
    addDropdown(containerEl,'Tafsir provider',tafsirProviders.map(provider=>[provider.id,provider.name] as const),settings.tafsirProvider,async value=>{
      await this.changeTafsirProvider(value);
    },{icon:'book-open',desc:'Choose the source used for Tafsir explanations.'}); void this.renderTafsirSelectors(containerEl,settings.tafsirProvider,token);
    void this.renderProviderOfflineDownload(containerEl,'tafsir',token);
    this.renderSectionHeading(containerEl,'Hadith','','library'); const hadithUrl=this.plugin.getHadithProviderSummaries().find(p=>p.id===settings.hadithProvider)?.url ?? 'Unknown';
    addDropdown(containerEl,'Hadith content provider',HADITH_PROVIDERS,settings.hadithProvider,async v=>{
      await this.changeHadithProvider(v);
    },{icon:'library',desc:'Choose the source used to retrieve Hadith text, translations, and grading where supported. The provider project URL is shown for reference. URL: ' + hadithUrl});
    void this.renderHadithTranslationSelector(containerEl,settings.hadithProvider,token);
    addDropdown(containerEl,'Hadith link website',{provider:'Original provider URL',sunnah:'Sunnah.com',hadithhub:'Hadith Hub'},settings.hadithLinkDestination,async value=>{
      settings.hadithLinkDestination=value as Settings['hadithLinkDestination']; await this.plugin.saveSettings(); this.refreshAfterSettingsChange();
    },{icon:'link',desc:'Keep the original source URL, or use Sunnah.com / Hadith Hub for hadith-api. Verify that generated destination links open the intended Hadith. Hadith Unlocked keeps its native links.'});
    void this.renderProviderOfflineDownload(containerEl,'hadith',token);
  }
  private async changeQuranProvider(value:string):Promise<void> {
    const token=++this.quranProviderToken;
    try{ await this.plugin.setQuranProvider(value); }
    catch(error){
      if(token!==this.quranProviderToken) return;
      new Notice(errorText(error,'Could not change the Quran provider.'),10000);
    }
    if(token!==this.quranProviderToken) return;
    this.clearProviderCaches(); this.refreshAfterSettingsChange();
  }
  private async changeHadithProvider(value:string):Promise<void> {
    const token=++this.hadithProviderToken;
    try{ await this.plugin.setHadithProvider(value); }
    catch(error){
      if(token!==this.hadithProviderToken) return;
      new Notice(errorText(error,'Could not change the Hadith provider.'),10000);
    }
    if(token!==this.hadithProviderToken) return;
    this.clearProviderCaches(); this.refreshAfterSettingsChange();
  }
  private async changeTafsirProvider(value:string):Promise<void> {
    const token=++this.tafsirProviderToken;
    const settings=this.plugin.pluginSettings;
    const previous={ provider:settings.tafsirProvider, id:settings.tafsirId, language:settings.tafsirLanguage };
    try{ await this.plugin.setTafsirProvider(value); }
    catch(error){
      if(token!==this.tafsirProviderToken) return;
      settings.tafsirProvider=previous.provider; settings.tafsirId=previous.id; settings.tafsirLanguage=previous.language;
      new Notice(errorText(error,'Could not change the Tafsir provider.'),10000);
    }
    if(token!==this.tafsirProviderToken) return;
    this.clearProviderCaches(); this.refreshAfterSettingsChange();
  }
  private async renderProviderOfflineDownload(containerEl:HTMLElement, kind:'quran'|'hadith'|'tafsir', token:number):Promise<void> {
    const setting=createSetting(containerEl,'Checking offline databases…',{icon:'database',cls:'qhf-provider-offline-setting'});
    try {
      const target=await this.plugin.getProviderOfflineTarget(kind);
      if(token!==this.displayToken) return;
      updateSettingName(setting,providerOfflineSettingTitle(target));
      this.populateProviderOfflineButtons(setting,target);
    } catch(error) {
      if(token!==this.displayToken) return;
      updateSettingName(setting,kind==='quran' ? "Download Selected Quran provider's Quran and translation for offline use"
        : kind==='hadith' ? 'Download complete Hadith catalog of selected provider for offline use' : 'Download selected tafsir for offline use:');
      new Notice(errorText(error,'Could not check offline databases.'));
    }
  }
  private populateProviderOfflineButtons(setting:Setting, target:ProviderOfflineTarget):void {
    if(target.missing.length>0){
      setting.addButton(button=>{
        button.setButtonText('Download'); setButtonIcon(button.buttonEl,'download');
        if(!target.canDownloadMissing){ button.setDisabled(true); button.buttonEl.setAttribute('title','Some missing databases are not available in the offline catalog.'); }
        else button.onClick(()=>void this.installProviderOfflineDefinitions(target.missing.flatMap(item=>item.definition ? [item.definition] : []), button.buttonEl));
      });
    } else if(target.items.length===0){
      setting.addButton(button=>{
        button.setButtonText('Download'); setButtonIcon(button.buttonEl,'download'); button.setDisabled(true);
        button.buttonEl.setAttribute('title','No matching offline databases are available for this selection.');
      });
    }
    if(target.installed.length>0){
      const reinstall=target.installed.flatMap(item=>item.definition ? [item.definition] : []);
      setting.addButton(button=>{
        button.setButtonText('Reinstall'); setButtonIcon(button.buttonEl,'refresh-cw');
        if(reinstall.length!==target.installed.length){ button.setDisabled(true); button.buttonEl.setAttribute('title','Some installed databases are not in the current offline catalog.'); }
        else button.onClick(()=>void this.installProviderOfflineDefinitions(reinstall, button.buttonEl));
      });
      setting.addButton(button=>{
        button.setButtonText('Remove'); setButtonIcon(button.buttonEl,'trash-2');
        button.onClick(()=>void this.removeProviderOfflineItems(target.installed, button.buttonEl));
      });
    }
    setting.addButton(button=>{
      button.setButtonText('View Downloaded/Missing files'); setButtonIcon(button.buttonEl,'list');
      button.onClick(()=>new ProviderOfflineFilesModal(this.app,target,{
        install:(definition,button)=>this.installProviderOfflineDefinitions([definition],button),
        remove:(item,button)=>this.removeProviderOfflineItems([item],button),
        refresh:()=>this.plugin.getProviderOfflineTarget(target.kind),
      }).open());
    });
  }
  private async installProviderOfflineDefinitions(definitions:readonly OfflineDatabaseDefinition[], button?:HTMLButtonElement):Promise<void> {
    if(!definitions.length) return;
    if(button){ button.disabled=true; button.setAttribute('aria-busy','true'); }
    const controller=new AbortController(), notice=createOfflineProgressNotice('Downloading offline databases…');
    this.offlineControllers.add(controller);
    let completed=0;
    try {
      for(const definition of definitions){
        const domain=downloadDomain(definition.parts[0]?.url);
        await this.plugin.installOfflineDatabase(definition,controller.signal,progress=>{
          const fraction=progress.total>0 ? progress.completed/progress.total : 0;
          const percent=Math.round(((completed+fraction)/definitions.length)*100);
          notice.titleEl.setText(downloadProgressTitle(definition.label,domain));
          notice.progressEl.value=percent;
          notice.detailEl.setText(`${completed+1}/${definitions.length} · ${definition.label} · ${progressText(progress)}`);
        });
        completed++;
      }
      notice.notice.hide();
      new Notice(`Downloaded ${definitions.length} database${definitions.length===1?'':'s'} for offline use.`,8000);
    } catch(error) {
      notice.notice.hide();
      if(controller.signal.aborted) new Notice('Offline download cancelled.',5000);
      else new Notice(`Offline download failed: ${errorText(error,'The database could not be downloaded.')}`,10000);
    } finally {
      this.offlineControllers.delete(controller);
      if(button){ button.disabled=false; button.removeAttribute('aria-busy'); }
      this.clearProviderCaches();
      this.refreshAfterSettingsChange();
    }
  }
  private async removeProviderOfflineItems(items:readonly ProviderOfflineItem[], button?:HTMLButtonElement):Promise<void> {
    if(!items.length) return;
    if(button){ button.disabled=true; button.setAttribute('aria-busy','true'); }
    const notice=createOfflineProgressNotice(`Removing ${items.length} offline database${items.length===1?'':'s'}…`,true);
    let removed=0;
    try {
      for(const item of items){ await this.plugin.removeOfflineDatabase(item.id); removed++; }
      notice.notice.hide();
      new Notice(`Removed ${removed} offline database${removed===1?'':'s'}.`,8000);
    } catch(error) {
      notice.notice.hide();
      new Notice(`Could not remove offline database: ${errorText(error,'Removal failed.')}`,10000);
    } finally {
      if(button){ button.disabled=false; button.removeAttribute('aria-busy'); }
      this.clearProviderCaches();
      this.refreshAfterSettingsChange();
    }
  }
  private renderGeneralSettings(containerEl:HTMLElement):void {
    const settings=this.plugin.pluginSettings;
    const buttonRow=(name:string,desc:string,text:string,icon:IconName,onClick:(button:ButtonComponent)=>unknown):void=>{
      createSetting(containerEl,name,{desc,icon}).addButton(button=>{
        button.setButtonText(text); setButtonIcon(button.buttonEl,icon); button.onClick(()=>onClick(button));
      });
    };
    this.renderSectionHeading(containerEl,'Data','Offline databases, downloads, caching, and provider health.','database');
    buttonRow('Offline databases','Download databases for offline-only use. The manager opens instantly with installed databases and the saved catalog; use Refresh Catalog there to fetch the newest list.','Manage','database',async button=>{
      button.setDisabled(true);
      try{ await this.plugin.openOfflineDatabaseManager(); }
      catch(error){ new Notice(errorText(error,'Could not load offline databases.')); }
      finally{ button.setDisabled(false); this.clearProviderCaches(); }
    });
    addToggle(containerEl,'Smart Download Databases',settings.smartDownloadDatabases !== false,async value=>{
      settings.smartDownloadDatabases=value; await this.plugin.saveSettings();
    },{icon:'download',desc:'Automatically download and install the book when a fetch would otherwise download the whole book. Uses the published data release.'});
    addToggle(containerEl,'Prompt to download missing Hadith books',settings.promptHadithBookDownload !== false,async value=>{
      settings.promptHadithBookDownload=value; await this.plugin.saveSettings();
    },{icon:'bell',desc:'When a Hadith fetch cannot reach its provider, offer to download the book for offline use. Re-enable prompts here if they were disabled.'});
    addToggle(containerEl,'Cache fetched content',settings.cacheEnabled,async v=>{
      settings.cacheEnabled=v; await this.plugin.saveSettings(); if(!v) this.plugin.clearOfflineMemoryCache();
    },{icon:'database',desc:'Reuse previously fetched content before making a network request.'});
    addText(containerEl,'Unload unused books after (minutes)',String(settings.idleUnloadMinutes),async(value,input)=>{
      const trimmed=value.trim(); const number=trimmed==='' ? Number.NaN : Number(trimmed);
      const valid=Number.isFinite(number)&&number>=0&&number<=MAX_IDLE_UNLOAD_MINUTES;
      input.toggleClass('qhf-invalid',!valid); input.setAttribute('aria-invalid',String(!valid));
      if(valid){ settings.idleUnloadMinutes=number; await this.plugin.saveSettings(); }
    },{icon:'timer',desc:'Automatically unload downloaded books that have not been used for this long, to free memory. Decimals allowed (0.5 = 30 seconds). 0 disables auto-unload.',type:'number',min:'0',step:'0.1',max:String(MAX_IDLE_UNLOAD_MINUTES),
      onInput:input=>{
        input.addEventListener('change',()=>{
          const trimmed=input.value.trim(), number=trimmed==='' ? Number.NaN : Number(trimmed);
          if(Number.isFinite(number)&&number>=0&&number<=MAX_IDLE_UNLOAD_MINUTES) return;
          input.value=String(settings.idleUnloadMinutes);
          input.toggleClass('qhf-invalid',false); input.setAttribute('aria-invalid','false');
        });
      }});
    buttonRow('Check provider health','Check all configured providers concurrently and list any failures with their HTTP or error code.','Check now','activity',async button=>{
      button.setDisabled(true); new Notice('Checking provider health…');
      try{ new Notice(formatHealthReport(await this.healthChecks()), 15000); }
      finally{ button.setDisabled(false); }
    });
    this.renderSectionHeading(containerEl,'Shortcuts','Command visibility, keyboard access keys, and preview scroll/swipe gestures.','keyboard');
    buttonRow('Command palette commands','Choose which plugin commands appear in Obsidian’s command palette.','Configure','command',()=>{
      const items=COMMAND_DEFINITIONS.map(command=>({id:command.id,name:command.name,enabled:settings.commandVisibility[command.id] !== false}));
      new CommandVisibilityModal(this.app,items,async enabled=>{
        settings.commandVisibility={...settings.commandVisibility,...enabled}; await this.plugin.saveSettings();
      }).open();
    });
    addToggle(containerEl,'Keyboard access keys',settings.accessKeysEnabled,async v=>{
      settings.accessKeysEnabled=v; await this.plugin.saveSettings();
    },{icon:'keyboard',desc:'Hold Alt (Option on macOS) to underline shortcut letters on buttons and fields, then press the letter to activate the control. This also controls access keys in the All-in-one view.'});
    let syncScrollToggles=()=>{};
    addToggle(containerEl,'Preview scroll/swipe gestures',settings.previewScrollNavigation,async v=>{
      settings.previewScrollNavigation=v; syncScrollToggles(); await this.plugin.saveSettings();
    },{icon:'move-vertical',desc:'Enable edge scrolling/swiping in preview windows. Choose separately whether the top and bottom edges fetch new content, and whether ranges keep their length.'});
    const topScrollSetting=addToggle(containerEl,'Top scroll/swipe fetch',settings.previewScrollTop,async v=>{
      settings.previewScrollTop=v; await this.plugin.saveSettings();
    },{icon:'arrow-up',desc:'At the top of a preview, scrolling up or swiping down fetches the previous Ayah or Hadith (or decrements a range start). Enabled by default.'});
    const bottomScrollSetting=addToggle(containerEl,'Bottom scroll/swipe fetch',settings.previewScrollBottom,async v=>{
      settings.previewScrollBottom=v; await this.plugin.saveSettings();
    },{icon:'arrow-down',desc:'At the bottom of a preview, scrolling down or swiping up fetches the next Ayah or Hadith (or increments a range end). Disabled by default: can cause annoyances if user doesn’t know how this feature works.'});
    const maintainRangeSetting=addToggle(containerEl,'Maintain range length',settings.previewScrollMaintainRange,async v=>{
      settings.previewScrollMaintainRange=v; await this.plugin.saveSettings();
    },{icon:'move-horizontal',desc:'When scrolling or swiping at the top or bottom of a range preview, shift both the start and end by one step so the range length stays the same.'});
    syncScrollToggles=()=>{
      topScrollSetting.settingEl.toggleClass('qhf-hidden',!settings.previewScrollNavigation);
      bottomScrollSetting.settingEl.toggleClass('qhf-hidden',!settings.previewScrollNavigation);
      maintainRangeSetting.settingEl.toggleClass('qhf-hidden',!settings.previewScrollNavigation);
    };
    syncScrollToggles();
    this.renderSectionHeading(containerEl,'Fetch Limits','Maximum content requested per online fetch.','sliders-horizontal');
    this.renderFetchLimitSetting(containerEl,'Maximum Quran ayahs per fetch','Maximum ayahs requested by one online Fetch Quran operation. Cached and installed offline results are not limited.','quranFetchLimit');
    this.renderFetchLimitSetting(containerEl,'Maximum Hadith per fetch','Maximum Hadith requested by one online Fetch Hadith operation (online providers cap a single range at 200). Installed and cached results can go past this setting, up to the 500 per-fetch maximum.','hadithFetchLimit');
    this.renderFetchLimitSetting(containerEl,'Maximum Tafsir ayahs per fetch','Maximum ayahs requested for one online Tafsir fetch. Cached and installed Tafsir results are not limited.','tafsirFetchLimit');
    this.renderSectionHeading(containerEl,'Other','Debug mode and diagnostic output.','bug');
    addToggle(containerEl,'Debug mode',settings.debugMode,async v=>{
      settings.debugMode=v; setDebugLoggingEnabled(v); await this.plugin.saveSettings();
    },{icon:'bug',desc:'Append a nested Bug callout with the provider, resource URL, and offline database path used by each fetch. Disabled by default.'});
    const backupSetting=createSetting(containerEl,'Backup and restore settings',{icon:'archive',desc:'Export all plugin settings to a JSON file, or import them from a backup. Importing replaces your current settings.'});
    backupSetting.addButton(button=>{
      button.setButtonText('Export settings'); setButtonIcon(button.buttonEl,'download'); button.onClick(()=>this.exportSettings());
    }).addButton(button=>{
      button.setButtonText('Import settings'); setButtonIcon(button.buttonEl,'upload'); button.onClick(()=>this.importSettings());
    });
    createSetting(containerEl,'Reset section to defaults',{icon:'rotate-ccw',desc:'Reset one settings section, or all settings, to their original defaults. Your downloaded offline databases and notes are not removed.'})
      .addButton(button=>{
        button.setButtonText('Reset section…'); setButtonIcon(button.buttonEl,'rotate-ccw'); button.onClick(()=>this.chooseResetSettingsSection());
      }); }
  private renderQuickLensSettings(containerEl:HTMLElement):void {
    const settings=this.plugin.pluginSettings;
    let syncAction:()=>void=()=>{};
    createSetting(containerEl,'Quick Lens Lookup',{icon:'search',desc:'Enable modifier-key Quick Lens Lookup. The Quick Lens: Toggle Quick Lens Lookup command independently toggles persistent highlighting.'}).addToggle(toggle=>{
      toggle.setValue(settings.quickLensEnabled).onChange(async value=>{
        settings.quickLensEnabled=value; syncAction(); await this.plugin.saveSettings(); this.plugin.refreshQuickLens(); syncAction();
      });
    });
    createSetting(containerEl,'Modifier key',{icon:'keyboard',desc:'Choose the key to hold, or use the Quick Lens: Toggle Quick Lens Lookup command instead.'}).addDropdown(dropdown=>{
      for(const [value,label] of Object.entries(QUICK_LENS_MODIFIER_OPTIONS)) dropdown.addOption(value,label);
      dropdown.setValue(settings.quickLensModifier).onChange(async value=>{
        if(isQuickLensModifier(value)) settings.quickLensModifier=value;
        syncAction();
        await this.plugin.saveSettings(); this.plugin.refreshQuickLens();
      });
    });
    let actionSelect!:HTMLSelectElement;
    const actionSetting=createSetting(containerEl,'Action',{icon:'mouse-pointer-click',desc:'Choose whether clicking a highlighted reference previews or inserts it. Only by command and Alt + Ctrl always use Preview.'});
    actionSetting.addDropdown(dropdown=>{
      actionSelect=dropdown.selectEl;
      for(const [value,label] of Object.entries(QUICK_LENS_ACTION_OPTIONS)) dropdown.addOption(value,label);
      dropdown.setValue(settings.quickLensAction).onChange(async value=>{
        if(isQuickLensAction(value)) settings.quickLensAction=value;
        await this.plugin.saveSettings(); this.plugin.refreshQuickLens();
      });
    });
    syncAction=():void=>{
      const hidden=quickLensHidesAction(settings.quickLensModifier);
      const disabled=!isQuickLensAvailable(settings.quickLensEnabled,this.plugin.isQuickLensToggled()) || hidden;
      actionSetting.settingEl.toggleClass('qhf-hidden',hidden);
      actionSetting.setDisabled(disabled);
      actionSelect.disabled=disabled;
      actionSelect.value=hidden ? quickLensEffectiveAction(settings.quickLensModifier,settings.quickLensAction) : settings.quickLensAction;
    };
    syncAction();
    actionSelect.addEventListener('focus',()=>syncAction());
    const win=this.containerEl.ownerDocument.defaultView ?? window;
    const doc=this.containerEl.ownerDocument;
    const syncOnFocus=():void=>{ if(!this.isHidden) syncAction(); };
    win.addEventListener('focus',syncOnFocus); doc.addEventListener('visibilitychange',syncOnFocus);
    this.disposeQuickLensSync=()=>{ win.removeEventListener('focus',syncOnFocus); doc.removeEventListener('visibilitychange',syncOnFocus); };
    createSetting(containerEl,'Hover preview',{icon:'eye',desc:'Hold the modifier key (or toggle Quick Lens on) and hover a highlighted reference to show a preview popup, like page previews for internal links.'}).addToggle(toggle=>{
      toggle.setValue(settings.quickLensHoverPreview).onChange(async value=>{
        settings.quickLensHoverPreview=value; await this.plugin.saveSettings(); this.plugin.refreshQuickLens();
      });
    });
    const aliasHost={
      getConfig:()=>this.plugin.pluginSettings.referenceMatcher,
      saveConfig:async (config:import('../core/reference-matcher').ReferenceMatcherConfig)=>{
        this.plugin.pluginSettings.referenceMatcher=config;
        await this.plugin.saveSettings();
        this.plugin.refreshQuickLens();
      },
    };
    const resetAliases=async(kind:'surah'|'hadith'):Promise<void>=>{
      const label=kind==='surah' ? 'Surah' : 'Hadith';
      await aliasHost.saveConfig(resetReferenceMatcherKind(this.plugin.pluginSettings.referenceMatcher,kind));
      new Notice(`${label} aliases reset to default.`);
    };
    const addAliasResetButton=(setting:Setting,kind:'surah'|'hadith'):void=>{
      const label=kind==='surah' ? 'Surah' : 'Hadith';
      setting.addButton(button=>{
        button.setButtonText('Reset'); setButtonIcon(button.buttonEl,'rotate-ccw');
        button.buttonEl.setAttr('aria-label',`Reset ${label} aliases to default`);
        button.buttonEl.setAttr('title',`Reset ${label} aliases to default`);
        button.onClick(()=>{ void resetAliases(kind); });
      });
    };
    const surahAliasesSetting=createSetting(containerEl,'Surah aliases',{icon:'book-open',desc:'Edit the Surah names and aliases used for matching. Changes apply to Quick Lens and the selected-reference commands.'});
    surahAliasesSetting.addButton(button=>{
      button.setButtonText('Edit Surah Aliases'); setButtonIcon(button.buttonEl,'list');
      button.onClick(()=>new ReferenceAliasesModal(this.app,aliasHost,'surah').open());
    });
    addAliasResetButton(surahAliasesSetting,'surah');
    const hadithAliasesSetting=createSetting(containerEl,'Hadith aliases',{icon:'library',desc:'Edit the Hadith book names and aliases used for matching. Changes apply to Quick Lens and the selected-reference commands.'});
    hadithAliasesSetting.addButton(button=>{
      button.setButtonText('Edit Hadith Aliases'); setButtonIcon(button.buttonEl,'list');
      button.onClick(()=>new ReferenceAliasesModal(this.app,aliasHost,'hadith').open());
    });
    addAliasResetButton(hadithAliasesSetting,'hadith');
    createSetting(containerEl,'Reference aliases JSON',{desc:'Import or export the complete Surah and Hadith alias tables together as one JSON file.',icon:'braces'})
      .addButton(button=>{
        button.setButtonText('Import JSON'); setButtonIcon(button.buttonEl,'upload');
        button.onClick(()=>this.importReferenceAliases());
      })
      .addButton(button=>{
        button.setButtonText('Export JSON'); setButtonIcon(button.buttonEl,'download');
        button.onClick(()=>this.exportReferenceAliases());
      });
    containerEl.createEl('hr');
    const appearancesSetting=createSetting(containerEl,'Appearances',{icon:'palette'}); appearancesSetting.setHeading();
    this.renderQuickLensAppearanceSettings(containerEl);
  }
  private renderQuickLensAppearanceSettings(containerEl:HTMLElement):void {
    const style=this.plugin.pluginSettings.quickLensStyle;
    const saveStyle=async()=>{ await this.plugin.saveSettings(); this.plugin.refreshQuickLens(); };
    const addReset=(setting:Setting,label:string,onReset:()=>Promise<void>):void=>{
      setting.addButton(button=>{
        button.setButtonText(''); setButtonIcon(button.buttonEl,'rotate-ccw');
        button.buttonEl.setAttr('aria-label',label); button.buttonEl.setAttr('title',label);
        button.onClick(()=>void onReset());
      });
    };
    const recognized=createSetting(containerEl,'Recognized text color',{icon:'type',desc:'Choose the text color for recognized references. Unset inherits the Obsidian theme text color.'});
    recognized.addColorPicker(picker=>{
      picker.setValue(style.recognizedTextColor || '#7c3aed').onChange(async value=>{ style.recognizedTextColor=value; await saveStyle(); });
    });
    addReset(recognized,'Reset recognized text color',async()=>{ style.recognizedTextColor=''; await saveStyle(); this.refreshAfterSettingsChange(); });
    createSetting(containerEl,'Underline',{icon:'underline',desc:'Show an underline under recognized references.'}).addToggle(toggle=>{
      toggle.setValue(style.underlineEnabled).onChange(async value=>{ style.underlineEnabled=value; await saveStyle(); });
    });
    createSetting(containerEl,'Bold',{icon:'bold',desc:'Make recognized references bold.'}).addToggle(toggle=>{
      toggle.setValue(style.bold).onChange(async value=>{ style.bold=value; await saveStyle(); });
    });
    const background=createSetting(containerEl,'Background',{icon:'paintbrush',desc:'Show a rounded background highlight and choose its color. Reset uses the default accent highlight.'});
    background.addToggle(toggle=>{
      toggle.setValue(style.backgroundEnabled).onChange(async value=>{ style.backgroundEnabled=value; await saveStyle(); });
    });
    background.addColorPicker(picker=>{
      picker.setValue(style.backgroundColor || '#7c3aed').onChange(async value=>{ style.backgroundColor=value; await saveStyle(); });
    });
    addReset(background,'Reset background color',async()=>{ style.backgroundColor=''; await saveStyle(); this.refreshAfterSettingsChange(); });
  }
  private importReferenceAliases():void {
    const input=createEl('input',{type:'file',attr:{accept:'application/json,.json'}});
    input.addEventListener('change',()=>{
      void (async()=>{
        const file=input.files?.[0]; if(!file) return;
        try {
          const config=parseReferenceMatcherJson(await file.text());
          this.plugin.pluginSettings.referenceMatcher=config;
          await this.plugin.saveSettings(); this.plugin.refreshQuickLens();
          new Notice('Reference aliases imported.');
        } catch(error) {
          new Notice(`Could not import aliases: ${errorText(error,'Invalid file.')}`,10000);
        }
      })();
    });
    input.click();
  }
  private exportReferenceAliases():void {
    try {
      const blob=new Blob([serializeReferenceMatcherJson(this.plugin.pluginSettings.referenceMatcher)],{type:'application/json'});
      const url=URL.createObjectURL(blob);
      const anchor=createEl('a',{href:url,attr:{download:'quran-hadith-fetcher-reference-aliases.json'}});
      activeDocument.body.appendChild(anchor); anchor.click(); anchor.remove();
      window.setTimeout(()=>URL.revokeObjectURL(url),0);
      new Notice('Reference aliases exported.');
    } catch {
      new Notice('Could not export reference aliases.');
    }
  }
  private renderFetchLimitSetting(containerEl:HTMLElement,name:string,description:string,key:'quranFetchLimit'|'hadithFetchLimit'|'tafsirFetchLimit'):void {
    addText(containerEl,name,String(this.plugin.pluginSettings[key]),async(value,input)=>{
      const number=Number(value); const valid=Number.isInteger(number) && number>=1 && number<=MAX_FETCH_LIMIT; input.toggleClass('qhf-invalid',!valid);
      if(valid){ this.plugin.pluginSettings[key]=number; await this.plugin.saveSettings(); }
    },{icon:key==='quranFetchLimit'?'book-open':key==='hadithFetchLimit'?'library':'book',desc:description,type:'number',min:'1',max:String(MAX_FETCH_LIMIT),step:'1'}); }
  private async renderQuranTranslationSelectors(containerEl:HTMLElement,providerId:string,token:number):Promise<void>{
    let languageSelect!:HTMLSelectElement; let translationSelect!:HTMLSelectElement;
    const setUnavailable=():void=>{
      languageSelect.replaceChildren(new Option('Unavailable','')); translationSelect.replaceChildren(new Option('Unavailable',''));
    };
    createSetting(containerEl,'Quran translation language',{icon:'languages',cls:'qhf-translation-setting'}).addDropdown(d=>{languageSelect=d.selectEl;d.addOption('','Loading…').setValue('');});
    createSetting(containerEl,'Quran Translation',{icon:'book',cls:'qhf-translation-setting',desc:'Choose the specific translation inserted alongside Arabic Quran text. Available translations depend on the selected provider and language. Recommended: Hilali-Khan for English.'})
      .addDropdown(d=>{translationSelect=d.selectEl;d.addOption('','Loading…').setValue('');});
    try{
      const translations=await this.getTranslations('quran',providerId);
      if(token!==this.displayToken)return; const languages=new Map<string,string>(); const byLanguage=new Map<string,TranslationDefinition[]>();
      for(const translation of translations){
        const code=sanitizeLanguageCode(translation.language);
        if(!code) continue;
        if(!languages.has(code)) languages.set(code,translation.language); const list=byLanguage.get(code);
        if(list) list.push(translation); else byLanguage.set(code,[translation]); }
      const groups=[...languages.entries()].sort((a,b)=>languageName(a[0]).localeCompare(languageName(b[0])));
      if(!groups.length){ setUnavailable(); return; }
      const storedLang=sanitizeLanguageCode(this.plugin.pluginSettings.quranLanguage) ?? ''; const storedTranslation=this.plugin.pluginSettings.quranTranslation;
      const selectedTranslation=translations.find(t=>t.id===storedTranslation);
      const selectedLanguage=selectedTranslation ? sanitizeLanguageCode(selectedTranslation.language) : undefined;
      const initial=groups.some(([code])=>code===storedLang) ? storedLang : selectedLanguage && groups.some(([code])=>code===selectedLanguage) ? selectedLanguage : 'en';
      languageSelect.replaceChildren(...groups.map(([code])=>new Option(languageName(code),code)));
      languageSelect.value=groups.some(([code])=>code===initial) ? initial : (groups[0]?.[0] ?? ''); let urduMatches:TranslationDefinition[]|undefined;
      const labelCache=new Map<TranslationDefinition,string>();
      const optionLabel=(t:TranslationDefinition):string=>{
        let label=labelCache.get(t);
        if(label===undefined){
          const languageLabel=languageName(t.language); const author=t.author?.trim(), name=t.name?.trim();
          const chosen=author&&author.toLocaleLowerCase('en-US')!==languageLabel.toLocaleLowerCase('en-US') ? author
            : name&&name.toLocaleLowerCase('en-US')!==languageLabel.toLocaleLowerCase('en-US') ? name : t.id;
          label=formatScholarName(chosen); labelCache.set(t,label); }
        return label;
      };
      const renderTranslations=(lang:string,preferred:string):TranslationDefinition|undefined=>{
        const normalizedLang=lang.toLowerCase();
        const matches=normalizedLang==='ur' ? (urduMatches ??= [...(byLanguage.get('ur') ?? [])].sort((a,b)=>{
            const aJun=/junag[aei]r|جوناگڑھی/iu.test(`${a.id} ${a.name} ${a.author ?? ''}`); const bJun=/junag[aei]r|جوناگڑھی/iu.test(`${b.id} ${b.name} ${b.author ?? ''}`);
            return aJun!==bJun ? (aJun ? -1 : 1) : (a.author ?? a.name).localeCompare(b.author ?? b.name);
          })) : (byLanguage.get(normalizedLang) ?? []);
        translationSelect.replaceChildren(...matches.map(t=>new Option(optionLabel(t),t.id)));
        const chosen=matches.find(t=>t.id===preferred) ?? (normalizedLang==='ur' ? matches.find(t=>/junag[aei]r|جوناگڑھی/iu.test(`${t.id} ${t.name} ${t.author ?? ''}`)) : undefined)
          ?? (normalizedLang==='en' ? matches.find(t=>t.id==='hilali-khan' || t.id==='en.hilali') : undefined) ?? matches[0];
        if(!chosen)return undefined;
        translationSelect.value=chosen.id; return chosen;
      };
      // Initial fallback only changes what is displayed; stored settings are
      // updated when the user explicitly picks a language or translation.
      renderTranslations(languageSelect.value,storedTranslation);
      languageSelect.onchange=async()=>{
        const chosen=renderTranslations(languageSelect.value,'');
        if(!chosen)return;
        this.plugin.pluginSettings.quranLanguage=chosen.language; this.plugin.pluginSettings.quranTranslation=chosen.id;
        await this.plugin.saveSettings(); this.refreshAfterSettingsChange();
      };
      translationSelect.onchange=async()=>{
        const chosen=translations.find(t=>t.id===translationSelect.value);
        if(!chosen)return; this.plugin.pluginSettings.quranLanguage=chosen.language; this.plugin.pluginSettings.quranTranslation=chosen.id; await this.plugin.saveSettings(); this.refreshAfterSettingsChange();
      };
    } catch {
      if(token!==this.displayToken)return; setUnavailable(); }
  }
  private async renderTafsirSelectors(containerEl:HTMLElement,providerId:string,token:number):Promise<void>{
    let tafsirSelect!:HTMLSelectElement; let languageSelect!:HTMLSelectElement;
    const setUnavailable=():void=>{
      tafsirSelect.replaceChildren(new Option('Unavailable','')); languageSelect.replaceChildren(new Option('Unavailable',''));
    };
    createSetting(containerEl,'Tafsir',{icon:'book',desc:'Choose a Tafsir work. Languages available for the selected work are shown in the next setting.'})
      .addDropdown(d=>{tafsirSelect=d.selectEl;d.addOption('','Loading…').setValue('');});
    createSetting(containerEl,'Tafsir language',{icon:'languages'}).addDropdown(d=>{languageSelect=d.selectEl;d.addOption('','Loading…').setValue('');});
    try{
      const tafsirs=(await this.getTafsirs(providerId)).filter(item=>sanitizeLanguageCode(item.language));
      if(token!==this.displayToken)return; const groups=groupTafsirDefinitions(tafsirs);
      if(!groups.length){ setUnavailable(); return; }
      tafsirSelect.replaceChildren(...groups.map(group=>new Option(group.name,group.id))); const preferred=preferredTafsirDefinition(tafsirs);
      const stored=tafsirs.find(item=>item.id===this.plugin.pluginSettings.tafsirId);
      const initialGroup=groups.find(group=>group.id===stored?.groupId) ?? groups.find(group=>group.definitions.some(item=>item.id===this.plugin.pluginSettings.tafsirId))
        ?? groups.find(group=>group.id===preferred?.groupId) ?? groups.find(group=>group.definitions.some(item=>item.language.toLowerCase()==='en'))
        ?? groups[0];
      if(!initialGroup){ setUnavailable(); return; }
      tafsirSelect.value=initialGroup.id;
      const renderLanguages=(definitions:TafsirDefinition[]|undefined,preferredId:string,preferredLanguage:string):TafsirDefinition|undefined=>{
        const items=definitions ?? []; languageSelect.replaceChildren(...items.map(item=>new Option(languageName(item.language),item.id)));
        const chosen=items.find(item=>item.id===preferredId) ?? items.find(item=>item.language.toLowerCase()===preferredLanguage.toLowerCase())
          ?? items.find(item=>item.language.toLowerCase()==='en') ?? items[0];
        if(!chosen)return undefined;
        languageSelect.value=chosen.id; return chosen;
      };
      // Initial selection is display-only so a partial catalog cannot overwrite saved values.
      renderLanguages(initialGroup.definitions,stored?.id ?? '',stored?.language ?? this.plugin.pluginSettings.tafsirLanguage);
      tafsirSelect.onchange=async()=>{
        const group=groups.find(item=>item.id===tafsirSelect.value);
        const chosen=renderLanguages(group?.definitions,'',this.plugin.pluginSettings.tafsirLanguage);
        if(!chosen)return;
        this.plugin.pluginSettings.tafsirId=chosen.id; this.plugin.pluginSettings.tafsirLanguage=chosen.language;
        await this.plugin.saveSettings(); this.refreshAfterSettingsChange();
      };
      languageSelect.onchange=async()=>{
        const chosen=groups.flatMap(item=>item.definitions).find(item=>item.id===languageSelect.value);
        if(!chosen)return; this.plugin.pluginSettings.tafsirId=chosen.id; this.plugin.pluginSettings.tafsirLanguage=chosen.language; await this.plugin.saveSettings(); this.refreshAfterSettingsChange();
      };
    }catch{
      if(token!==this.displayToken)return; setUnavailable(); }
  }
  private async renderHadithTranslationSelector(containerEl:HTMLElement,providerId:string,token:number):Promise<void>{
    let select!:HTMLSelectElement;
    const setUnavailable=():void=>{ select.replaceChildren(new Option('Unavailable','')); };
    createSetting(containerEl,'Hadith translation',{icon:'languages',cls:'qhf-translation-setting'}).addDropdown(d=>{select=d.selectEl;d.addOption('','Loading…').setValue('');});
    try{
      const translations=await this.getTranslations('hadith',providerId);
      if(token!==this.displayToken)return;
      if(!translations.length){ setUnavailable(); return; }
      const currentId=this.plugin.pluginSettings.hadithTranslation; const currentLang=this.plugin.pluginSettings.hadithLanguage.toLowerCase();
      const chosen=translations.find(t=>t.id===currentId && t.language.toLowerCase()===currentLang) ?? translations.find(t=>t.id===currentId)
        ?? translations.find(t=>t.language.toLowerCase()==='en') ?? translations[0];
      if(!chosen){ setUnavailable(); return; }
      select.replaceChildren(...translations.map(t=>{
        const lang=languageName(t.language); const label=t.name===lang ? lang : `${lang} — ${t.name}`; return new Option(label,`${t.language.toLowerCase()}\u0000${t.id}`);
      })); select.value=`${chosen.language.toLowerCase()}\u0000${chosen.id}`;
      // Display fallback without persisting it; only the change event saves.
      select.onchange=async()=>{
        const [language,id]=select.value.split('\u0000'); const item=translations.find(t=>t.id===id && t.language.toLowerCase()===language);
        if(!item)return; this.plugin.pluginSettings.hadithLanguage=item.language; this.plugin.pluginSettings.hadithTranslation=item.id; await this.plugin.saveSettings(); this.refreshAfterSettingsChange();
      };
    } catch {
      if(token!==this.displayToken)return; setUnavailable(); }
  }
  private async getTranslations(kind:'quran'|'hadith',providerId:string):Promise<TranslationDefinition[]>{
    const key=`${kind}:${providerId}`; const cached=this.translationCache.get(key);
    if(cached && cached.expiresAt>Date.now()) return cached.items.map(x=>({...x}));
    const pending=this.translationRequests.get(key);
    if(pending) return pending.then(items=>items.map(x=>({...x})));
    const generation=this.providerCacheGeneration;
    let request!:Promise<TranslationDefinition[]>;
    request=(kind==='quran' ? this.plugin.listQuranTranslations(providerId) : this.plugin.listHadithTranslations(providerId)).then(translations=>{
      const copy=translations.map(x=>({...x}));
      if(generation===this.providerCacheGeneration) this.translationCache.set(key,{items:copy,expiresAt:Date.now()+TRANSLATION_CACHE_TTL_MS});
      return copy;
    }).finally(()=>{ if(this.translationRequests.get(key)===request) this.translationRequests.delete(key); });
    this.translationRequests.set(key,request);
    return request.then(items=>items.map(x=>({...x})));
  }
  private async getTafsirs(providerId:string):Promise<TafsirDefinition[]>{
    const cached=this.tafsirCache.get(providerId);
    if(cached && cached.expiresAt>Date.now()) return cached.items.map(x=>({...x}));
    const pending=this.tafsirRequests.get(providerId);
    if(pending) return pending.then(items=>items.map(x=>({...x})));
    const generation=this.providerCacheGeneration;
    let request!:Promise<TafsirDefinition[]>;
    request=this.plugin.listTafsirs(providerId).then(tafsirs=>{
      const copy=tafsirs.map(x=>({...x}));
      if(generation===this.providerCacheGeneration) this.tafsirCache.set(providerId,{items:copy,expiresAt:Date.now()+TRANSLATION_CACHE_TTL_MS});
      return copy;
    }).finally(()=>{ if(this.tafsirRequests.get(providerId)===request) this.tafsirRequests.delete(providerId); });
    this.tafsirRequests.set(providerId,request);
    return request.then(items=>items.map(x=>({...x})));
  }
  private renderFormattingSection(containerEl:HTMLElement):void {
    const formatting=this.plugin.pluginSettings.formatting;
    addToggle(containerEl,'Use traditional Hadith terminology',formatting.traditionalHadithTerms,async v=>{
      formatting.traditionalHadithTerms=v; await this.plugin.saveSettings();
    },{icon:'graduation-cap',desc:'Display Sahih and Hasan instead of Sound and Good. Enabled by default.'});
    addToggle(containerEl,'Use Arabic-Indic ayah numbers',formatting.arabicAyahNumbers,async v=>{
      formatting.arabicAyahNumbers=v; await this.plugin.saveSettings();
    },{icon:'hash',desc:'Show Quran ayah numbers with Arabic-Indic digits (١، ٢، ٣) instead of Western digits (1, 2, 3) in inserted output.'});
    addDropdown(containerEl,'Handle code-like apostrophes',{replace:'Replace ` with ʿ',remove:'Remove `',none:'Do not modify'},formatting.codeSyntaxMode,async v=>{
      formatting.codeSyntaxMode=v as Settings['formatting']['codeSyntaxMode']; await this.plugin.saveSettings();
    },{icon:'type',desc:'Choose how backticks in inserted Quran and Hadith text are handled, so transliteration marks do not look like Markdown code syntax.'});
    addDropdown(containerEl,'Copy button Behavior',COPY_BEHAVIOR_OPTIONS,this.plugin.pluginSettings.copyBehavior,async v=>{
      if(isCopyBehavior(v)) this.plugin.pluginSettings.copyBehavior=v; await this.plugin.saveSettings();
    },{icon:'copy',desc:'How the copy button in preview modal acts'});
    this.renderSectionHeading(containerEl,'Brackets','','braces');
    this.renderBracketSetting(containerEl,'Ayah number brackets',this.currentAyahBracketStyle(),'Choose the opening and closing characters placed around visible ayah numbers in inserted output.',AYAH_NUMBER_BRACKETS,'ayahNumberOpen','ayahNumberClose','ayahNumberStyle','code');
    this.renderBracketSetting(containerEl,'Quran Ayah brackets',this.currentQuranAyahStyle(),'Choose the opening and closing characters placed around Quran ayah references when reference formatting is enabled.',QURAN_AYAH_BRACKETS,'quranAyahOpen','quranAyahClose','quranAyahStyle','braces');
    this.renderSectionHeading(containerEl,'Callout Styles','','quote');
    this.renderCalloutSetting(containerEl,'Callout style','Choose the Obsidian callout used to wrap fetched Quran or Hadith content. Select None for plain Markdown without a callout.','callout','customCalloutType');
    this.renderCalloutSetting(containerEl,'Footnotes callout style','Choose the callout used for the Footnotes block.','footnoteCallout','footnoteCustomCalloutType');
    this.renderCalloutSetting(containerEl,'Tafsir callout style','Choose the callout used for Tafsir explanations.','tafsirCallout','tafsirCustomCalloutType'); }
  private renderCalloutSetting(containerEl:HTMLElement,name:string,description:string,styleKey:'callout'|'footnoteCallout'|'tafsirCallout',customKey:'customCalloutType'|'footnoteCustomCalloutType'|'tafsirCustomCalloutType'):void {
    const formatting=this.plugin.pluginSettings.formatting;
    const icon:IconName=styleKey==='callout' ? 'quote' : styleKey==='footnoteCallout' ? 'message-square' : 'book-open';
    addDropdown(containerEl,name,CALLOUT_TYPES,formatting[styleKey],async v=>{
      formatting[styleKey]=v as Settings['formatting'][typeof styleKey]; await this.plugin.saveSettings(); this.refreshAfterSettingsChange();
    },{icon,desc:description});
    if(formatting[styleKey]==='custom'){
      addText(containerEl,`Custom ${name.toLocaleLowerCase('en-US')} type`,formatting[customKey],async v=>{
        formatting[customKey]=v.trim(); await this.plugin.saveSettings();
      },{icon:'type',desc:'Enter the Obsidian callout type without the [!] marker; for example, my-callout.'}); }
  }
  private renderBracketSetting(
    containerEl:HTMLElement,name:string,current:string,description:string,presets:Record<string,[string,string]>,
    openKey:'ayahNumberOpen'|'quranAyahOpen',closeKey:'ayahNumberClose'|'quranAyahClose',styleKey:'ayahNumberStyle'|'quranAyahStyle',icon:IconName, ):void{
    const formatting=this.plugin.pluginSettings.formatting as unknown as Record<string,unknown>; const options:Record<string,string>={};
    for(const [key,[open,close]] of Object.entries(presets)) options[key]=`${open}${close}`; options.custom='Custom';
    addDropdown(containerEl,name,options,current,async v=>{
      formatting[styleKey]=v;
      if(v!=='custom'){ const [open,close]=presets[v]!; formatting[openKey]=open; formatting[closeKey]=close; }
      await this.plugin.saveSettings(); this.refreshAfterSettingsChange();
    },{icon,desc:description});
    if(current==='custom'){
      const openValue=typeof formatting[openKey]==='string' ? formatting[openKey] : '';
      const closeValue=typeof formatting[closeKey]==='string' ? formatting[closeKey] : '';
      addText(containerEl,`${name} opening`,openValue,async v=>{
        formatting[openKey]=v; await this.plugin.saveSettings();
      },{icon:'type',desc:'Character placed before the formatted value.'});
      addText(containerEl,`${name} closing`,closeValue,async v=>{
        formatting[closeKey]=v; await this.plugin.saveSettings();
      },{icon:'type',desc:'Character placed after the formatted value.'}); }
  }
  private getSettingsScrollHost():HTMLElement {
    const verticalTabContent=this.containerEl.closest<HTMLElement>('.vertical-tab-content');
    if(verticalTabContent) return verticalTabContent; const candidates=this.getSettingsScrollElements();
    return candidates.find(el=>el.scrollHeight>el.clientHeight || el.scrollWidth>el.clientWidth) ?? this.containerEl; }
  private getSettingsScrollElements():HTMLElement[] {
    const elements:HTMLElement[]=[]; const seen=new Set<HTMLElement>(); let el:HTMLElement|null=this.containerEl;
    while(el){
      if(!seen.has(el)){ seen.add(el); elements.push(el); }
      el=el.parentElement; }
    const scrollingElement=activeDocument.scrollingElement;
    if(scrollingElement?.instanceOf(HTMLElement) && !seen.has(scrollingElement)) elements.push(scrollingElement); return elements; }
  private captureSettingsScroll():Array<{element:HTMLElement;top:number;left:number}> {
    const host=this.getSettingsScrollHost();
    return [host,...this.getSettingsScrollElements().filter(el=>el!==host)]
      .filter(el=>el.scrollTop>0 || el.scrollLeft>0 || el===host)
      .map(element=>({element,top:element.scrollTop,left:element.scrollLeft})); }
  private restoreSettingsScroll(positions:Array<{element:HTMLElement;top:number;left:number}>):void {
    for(const position of positions){ position.element.scrollTop=position.top; position.element.scrollLeft=position.left; }
  }
  /** Preserve every relevant settings scroll container during a setting save. */
  private preserveSettingsScroll<T>(action:()=>T|Promise<T>):Promise<T> {
    const positions=this.captureSettingsScroll(); const activeElement=activeDocument.activeElement;
    const active=activeElement?.instanceOf(HTMLElement) ? activeElement : null;
    const restore=()=>{
      this.restoreSettingsScroll(positions);
      if(active?.isConnected){ try{ active.focus({preventScroll:true}); }catch{ active.focus(); } }
    }; this.pendingScrollPosition=positions[0] ? {top:positions[0].top,left:positions[0].left} : undefined; restore();
    return Promise.resolve(action()).finally(()=>{
      restore();
      window.requestAnimationFrame(()=>{
        restore();
        window.requestAnimationFrame(()=>{
          restore(); window.setTimeout(restore,50); window.setTimeout(restore,200); window.setTimeout(restore,500);
        });
      });
    }); }
  /** Rebuild the settings view while preserving the current settings scroll position. */
  private refreshAfterSettingsChange():void {
    if(this.isHidden) return;
    const first=this.captureSettingsScroll()[0]; this.pendingScrollPosition=first ? {top:first.top,left:first.left} : undefined; this.renderAll(); }
  private renderTextConversionSection(containerEl:HTMLElement):void {
    const settings=this.plugin.pluginSettings; const conversionsEnabled=settings.textConversionsEnabled === true; let controls!:HTMLDivElement;
    addToggle(containerEl,'Toggle Text Conversions',conversionsEnabled,v=>this.preserveSettingsScroll(async()=>{
      const enabled=v === true;
      // ON means enabled; OFF means disabled.
      settings.textConversionsEnabled=enabled; controls.toggleClass('qhf-text-conversions-disabled',!enabled);
      controls.setAttribute('aria-disabled',String(!enabled)); await this.plugin.saveSettings();
    }),{icon:'languages',desc:'Enable or disable every automatic text conversion applied after fetching. Rule settings remain editable while this master switch is off, but their conversions are not applied.'});
    controls=containerEl.createDiv({cls:`qhf-text-conversion-controls${conversionsEnabled ? '' : ' qhf-text-conversions-disabled'}`,attr:{'aria-disabled':String(!conversionsEnabled)}});
    const blessingSetting=createSetting(controls,'Normalize salutations to ﷺ',{icon:'sparkles'});
    setDescriptionWithLink(blessingSetting,'Convert common salutation variants to ﷺ. Examples: SAW, S.A.W., S.A.W.S., and P.B.U.H. Becomes ﷺ. See more ','here','https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/blob/main/salutation-conversions.md','.');
    blessingSetting.addToggle(t=>t.setValue(settings.blessingNormalization).onChange(async v=>{
      settings.blessingNormalization=v; await this.plugin.saveSettings();
    })); blessingSetting.settingEl.addClass('qhf-setting-ltr'); const raSetting=createSetting(controls,'Convert Variants of RA used for the Sahaba to رَضِيَ اللهُ عَنْهُ',{icon:'heart'});
    setDescriptionWithLink(raSetting,'Convert English and abbreviated variants of the Sahaba honorific to Arabic. Examples: RA, R.A., R.A. → رَضِيَ ٱللَّٰهُ عَنْهُ; (May Allah be pleased with Him) → (رضي اللّه عنه). See more ','here','https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/blob/main/ra-conversions.md','.');
    raSetting.addToggle(t=>t.setValue(settings.raNormalization).onChange(async v=>{
      settings.raNormalization=v; await this.plugin.saveSettings();
    }));
    addToggle(controls,'Use standard English transliteration',settings.romanEnglish,async v=>{
      settings.romanEnglish=v; await this.plugin.saveSettings();
    },{icon:'type',desc:'Replace selected transliteration marks with simpler English spellings in fetched text, including Hadith gradings. Example: Ayât → Ayat.'});
    this.renderSectionHeading(controls,'Custom conversions','','wrench');
    const backupSetting=createSetting(controls,'Custom conversion backup',{icon:'file-text',desc:'Export your custom conversions as JSON, or import a previously exported JSON file.'});
    addSettingButton(backupSetting,'Export JSON','download',()=>this.exportCustomConversions());
    addSettingButton(backupSetting,'Import JSON','upload',()=>this.importCustomConversions());
    createSetting(controls).addButton(b=>{
      b.setButtonText('Add conversion'); b.setCta(); setButtonIcon(b.buttonEl,'plus');
      b.onClick(()=>{
        const rule:ReplacementRule={id:customRuleId(),language:'en',title:'Custom conversion',description:'',from:'',to:'',enabled:true,caseSensitive:false};
        // A new conversion is only added after Save is pressed.
        void new ReplacementRuleModal(this.app,rule,async draft=>{
          settings.replacementRules.push({...draft}); await this.plugin.saveSettings(); this.refreshAfterSettingsChange();
        },async()=>{ /* A new, unsaved rule is never present in settings. */ },()=>{ /* Cancel/Escape must not mutate or persist a new rule. */ },
        ()=>settings.textConversionsEnabled === true,true).open();
      });
    }); const list=controls.createDiv({cls:'qhf-replacement-list'});
    for(const rule of settings.replacementRules) this.renderReplacementRule(list,rule); }
  private exportSettings():void {
    try {
      const blob=new Blob([serializeSettingsBackup(this.plugin.pluginSettings)],{type:'application/json'});
      const url=URL.createObjectURL(blob); const anchor=createEl('a',{href:url,attr:{download:'quran-hadith-fetcher-settings.json'}});
      activeDocument.body.appendChild(anchor); anchor.click(); anchor.remove();
      window.setTimeout(()=>URL.revokeObjectURL(url),0); new Notice('Settings exported.');
    } catch(error) { new Notice(errorText(error,'Could not export settings.')); }
  }
  private importSettings():void {
    const input=createEl('input',{type:'file',attr:{accept:'application/json,.json'}});
    input.addEventListener('change',()=>{ void this.applyImportedSettings(input); });
    input.click();
  }
  private async applyImportedSettings(input:HTMLInputElement):Promise<void> {
    const file=input.files?.[0]; if(!file) return;
    try {
      const imported=parseSettingsBackup(await file.text());
      const settings=this.plugin.pluginSettings;
      applySettingsValues(settings, imported);
      setDebugLoggingEnabled(settings.debugMode);
      if(!settings.cacheEnabled) this.plugin.clearOfflineMemoryCache();
      this.quranProviderToken++; this.hadithProviderToken++; this.tafsirProviderToken++;
      await this.plugin.saveSettings();
      await this.plugin.reloadQuickLensCollections();
      this.clearProviderCaches();
      this.plugin.refreshQuickLens(); this.refreshAfterSettingsChange();
      new Notice('Settings imported.');
    } catch(error) { new Notice(`Could not import settings: ${errorText(error,'Invalid file.')}`,10000); }
  }
  private chooseResetSettingsSection():void {
    new ChoiceModal(this.app,[...SETTINGS_RESET_SECTIONS],section=>section.label,section=>{
      const all=section.id==='all';
      new ConfirmModal(this.app,all?'Reset all settings?':`Reset ${section.label} settings?`,
        all?'Reset every plugin setting to its original defaults? Your downloaded offline databases and notes are not changed.'
          :`Reset ${section.label} settings to their original defaults? Other sections are not changed.`,
        'Reset',()=>{ void this.resetSettings(section.id); }).open();
    },'Choose a settings section to reset').open();
  }
  private async resetSettings(section:SettingsResetSection):Promise<void> {
    const settings=this.plugin.pluginSettings;
    resetSettingsValues(settings, section);
    setDebugLoggingEnabled(settings.debugMode);
    if(!settings.cacheEnabled) this.plugin.clearOfflineMemoryCache();
    this.quranProviderToken++; this.hadithProviderToken++; this.tafsirProviderToken++;
    await this.plugin.saveSettings();
    if(section==='providers'||section==='all') await this.plugin.reloadQuickLensCollections();
    this.clearProviderCaches();
    this.plugin.refreshQuickLens(); this.refreshAfterSettingsChange();
    const label=SETTINGS_RESET_SECTIONS.find(item=>item.id===section)?.label ?? 'Settings';
    new Notice(`${label} reset to defaults.`,7000);
  }
  private exportCustomConversions():void {
    const custom=this.plugin.pluginSettings.replacementRules.filter(rule=>rule.id.startsWith('custom-'));
    if(!custom.length){ new Notice('There are no custom conversions to export.'); return; }
    try {
      const blob=new Blob([serializeCustomReplacementRules(custom)],{type:'application/json'}); const url=URL.createObjectURL(blob);
      const anchor=createEl('a',{href:url,attr:{download:'quran-hadith-fetcher-custom-conversions.json'}}); activeDocument.body.appendChild(anchor); anchor.click(); anchor.remove();
      window.setTimeout(()=>URL.revokeObjectURL(url),0); new Notice(`Exported ${custom.length} custom conversion${custom.length===1?'':'s'}.`);
    } catch(error) { new Notice(errorText(error,'Could not export custom conversions.')); }
  }
  private importCustomConversions():void {
    const input=createEl('input',{type:'file',attr:{accept:'application/json,.json'}}); input.addEventListener('change',()=>{ void this.applyImportedConversions(input); });
    input.click(); }
  private async applyImportedConversions(input:HTMLInputElement):Promise<void> {
    const file=input.files?.[0];
    if(!file) return;
    try {
      const imported=parseCustomReplacementRulesJson(await file.text());
      const seen=new Set(this.plugin.pluginSettings.replacementRules.map(rule=>`${rule.from.trim().toLocaleLowerCase('en-US')}\u0000${rule.to.trim().toLocaleLowerCase('en-US')}`));
      const additions:ReplacementRule[]=[];
      for(const rule of imported){
        const key=`${rule.from.toLocaleLowerCase('en-US')}\u0000${rule.to.toLocaleLowerCase('en-US')}`;
        if(seen.has(key)) continue; seen.add(key); additions.push({...rule,id:customRuleId()}); }
      if(!additions.length){ new Notice('No new custom conversions were imported.'); return; }
      this.plugin.pluginSettings.replacementRules.push(...additions); await this.plugin.saveSettings(); this.refreshAfterSettingsChange();
      new Notice(`Imported ${additions.length} custom conversion${additions.length===1?'':'s'}.`);
    } catch(error) { new Notice(errorText(error,'Could not import custom conversions.')); }
  }
  private renderReplacementRule(containerEl:HTMLElement,rule:ReplacementRule):void{
    const card=containerEl.createDiv({cls:'qhf-replacement-rule'}); card.toggleClass('qhf-replacement-disabled',!rule.enabled);
    card.createDiv({text:rule.title || 'Text conversion',cls:'qhf-replacement-title'});
    if(rule.description.trim()) card.createDiv({text:rule.description,cls:'qhf-replacement-description'}); const row=card.createDiv({cls:'qhf-replacement-summary'});
    row.createSpan({text:rule.from || '—',cls:'qhf-replacement-term'}); row.createSpan({text:'→',cls:'qhf-replacement-arrow'});
    row.createSpan({text:rule.to || '—',cls:'qhf-replacement-term'});
    createButton(row,'Edit','pencil',()=>{
      void new ReplacementRuleModal(this.app,rule, async()=>{ await this.plugin.saveSettings(); this.refreshAfterSettingsChange(); },
        async()=>{ this.plugin.pluginSettings.replacementRules=this.plugin.pluginSettings.replacementRules.filter(x=>x.id!==rule.id); await this.plugin.saveSettings(); this.refreshAfterSettingsChange(); },
        ()=>this.refreshAfterSettingsChange(), ()=>this.plugin.pluginSettings.textConversionsEnabled === true).open();
    },{cls:'qhf-replacement-edit',type:'button',ariaLabel:'Edit conversion',title:'Edit conversion'});
    const toggle=row.createEl('button',{cls:'qhf-conversion-toggle',attr:{
      type:'button',role:'switch','aria-checked':String(rule.enabled), 'aria-label':rule.enabled ? 'Disable conversion' : 'Enable conversion',
      title:rule.enabled ? 'Disable conversion' : 'Enable conversion', }});
    const syncToggle=()=>{
      const action=rule.enabled ? 'Disable conversion' : 'Enable conversion'; toggle.setAttribute('aria-checked',String(rule.enabled));
      toggle.setAttribute('aria-label',action); toggle.setAttribute('title',action); toggle.toggleClass('qhf-conversion-toggle-active',rule.enabled);
      toggle.empty(); toggle.createSpan({cls:'qhf-conversion-toggle-track'}).createSpan({cls:'qhf-conversion-toggle-thumb'}); card.toggleClass('qhf-replacement-disabled',!rule.enabled);
    }; toggle.addEventListener('click',()=>{ rule.enabled=!rule.enabled; syncToggle(); void this.plugin.saveSettings(); }); syncToggle(); }
  private resolveBracketStyle(stored:string|undefined,open:string,close:string,presets:Record<string,[string,string]>,keys=Object.keys(presets)):string {
    if(stored) return stored;
    for(const key of keys){ const pair=presets[key]; if(pair && open===pair[0] && close===pair[1]) return key; }
    return 'custom'; }
  private currentQuranAyahStyle(): 'curly'|'square'|'round'|'angle'|'heavyAngle'|'ceiling'|'floor'|'heavyAngleAlt'|'lenticular'|'custom' {
    const f=this.plugin.pluginSettings.formatting;
    return this.resolveBracketStyle(f.quranAyahStyle,f.quranAyahOpen,f.quranAyahClose,QURAN_AYAH_BRACKETS) as 'curly'|'square'|'round'|'angle'|'heavyAngle'|'ceiling'|'floor'|'heavyAngleAlt'|'lenticular'|'custom';
  }
  private currentAyahBracketStyle(): 'angle'|'square'|'round'|'curly'|'heavyAngle'|'ceiling'|'floor'|'heavyAngleAlt'|'lenticular'|'custom' {
    const f=this.plugin.pluginSettings.formatting;
    return this.resolveBracketStyle(f.ayahNumberStyle,f.ayahNumberOpen,f.ayahNumberClose,AYAH_NUMBER_BRACKETS,LEGACY_AYAH_DETECT) as 'angle'|'square'|'round'|'curly'|'heavyAngle'|'ceiling'|'floor'|'heavyAngleAlt'|'lenticular'|'custom';
  }
}
