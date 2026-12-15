import type { Setting, ToggleComponent } from 'obsidian';
import { SURAH_NAMES } from '../core/quran';
import { formatHadithCollectionLabel, hadithCollectionOrder } from '../core/catalog';
import { groupTafsirDefinitions, type TafsirGroup } from '../core/tafsir';
import { languageName, languageTextLabel } from '../core/languages';
import type { CollectionDefinition, OutputOptions, TafsirDefinition } from '../domain/models';
import { addAyahFormattingSettings, addToggle, createSetting, fillOptions } from './ui';
export interface ProviderOption { id:string; name:string; }
export interface HadithCapabilities { arabic:boolean; grading:boolean; providerReference:boolean; providerReferenceDefault:boolean; }
export interface ProviderReferenceState { toggle:boolean; setting?:Setting; component?:ToggleComponent; userChanged:boolean; }
export function resetProviderReferenceState(state:ProviderReferenceState):void {
  state.toggle=false; state.component=undefined; state.setting=undefined; state.userChanged=false; }
export function syncProviderReferenceVisibility(state:ProviderReferenceState, select:HTMLSelectElement|undefined, defaultEnabled:()=>boolean):void {
  const isMuslim=select?.value.toLowerCase()==='muslim'; state.setting?.settingEl.toggleClass('qhf-hidden',!isMuslim);
  if(!isMuslim){ state.toggle=false; state.component?.setValue(false); }
  else if(!state.userChanged){ state.toggle=defaultEnabled(); state.component?.setValue(state.toggle); }
}
export function setTafsirSelectorsUnavailable(bookSelect:HTMLSelectElement, languageSelect:HTMLSelectElement):void {
  bookSelect.replaceChildren(new Option('Unavailable','')); languageSelect.replaceChildren(new Option('Unavailable','')); }
/** Fill both Tafsir dropdowns and wire their change events. */
export function populateTafsirOptions(
  bookSelect:HTMLSelectElement, languageSelect:HTMLSelectElement, tafsirs:TafsirDefinition[], currentId:string, currentLanguage:()=>string, onLanguageSelected:(id:string,language:string)=>void,
):void {
  const groups=groupTafsirDefinitions(tafsirs);
  if(!groups.length){ setTafsirSelectorsUnavailable(bookSelect,languageSelect); return; }
  bookSelect.replaceChildren(...groups.map(group=>new Option(group.name,group.id)));
  const selectedGroup=groups.find(group=>group.definitions.some(definition=>definition.id===currentId)) ?? groups[0]!; bookSelect.value=selectedGroup.id;
  const renderLanguages=(group:TafsirGroup, preferredId:string, preferredLanguage:string):TafsirDefinition=>{
    const editions=group.definitions; languageSelect.replaceChildren(...editions.map(edition=>new Option(languageName(edition.language),`${edition.id}\u0000${edition.language}`)));
    const chosen=editions.find(edition=>edition.id===preferredId) ?? editions.find(edition=>edition.language.toLowerCase()===preferredLanguage.toLowerCase())
      ?? editions[0]!;
    languageSelect.value=`${chosen.id}\u0000${chosen.language}`; return chosen;
  }; renderLanguages(selectedGroup,currentId,currentLanguage());
  bookSelect.onchange=()=>{
    const group=groups.find(item=>item.id===bookSelect.value) ?? groups[0]!; const chosen=renderLanguages(group,'',currentLanguage()); onLanguageSelected(chosen.id,chosen.language);
  };
  languageSelect.onchange=()=>{
    const [id,language]=languageSelect.value.split('\u0000');
    if(id && language) onLanguageSelected(id,language);
  }; }
export interface QuranPaneConfig {
  pane:HTMLElement; options:OutputOptions; providers:readonly ProviderOption[]; providerId:string;
  tafsirProviders:readonly ProviderOption[]; tafsirProviderId:string; language:string;
  footnotesSupported:boolean; debugMode:boolean; initialSurah:string; initialAyah:string; persist:()=>void;
  onProviderChange:(id:string)=>void; onTafsirProviderChange:(id:string)=>void; loadTafsirOptions:(bookSelect:HTMLSelectElement,languageSelect:HTMLSelectElement)=>void; }
export interface QuranPaneElements { surahSelect:HTMLSelectElement; ayahInput:HTMLInputElement; tafsirSelectorsEl:HTMLElement; }
export function renderQuranPane(config:QuranPaneConfig):QuranPaneElements {
  const {pane,options}=config; pane.empty();
  createSetting(pane,'Quran provider',{icon:'cloud'}).addDropdown(dropdown=>{
    fillOptions(dropdown,config.providers.map(provider=>[provider.id,provider.name] as const))
      .setValue(config.providerId).onChange(value=>{ config.onProviderChange(value); });
  }); let surahSelect!:HTMLSelectElement;
  createSetting(pane,'Surah',{icon:'book-open'}).addDropdown(dropdown=>{
    surahSelect=dropdown.selectEl; fillOptions(dropdown,SURAH_NAMES.map((name,index)=>[String(index+1),`${String(index+1).padStart(3,'0')} ${name}`] as const));
    dropdown.setValue(config.initialSurah);
  }); let ayahInput!:HTMLInputElement;
  createSetting(pane,'Ayah',{icon:'hash'}).addText(input=>{
    ayahInput=input.inputEl; input.setPlaceholder('e.g. 1 or 1-5').setValue(config.initialAyah); ayahInput.inputMode='text';
  });
  const toggle=(name:string, get:()=>boolean, set:(value:boolean)=>void):void=>{
    addToggle(pane,name,get(),value=>{ set(value); config.persist(); });
  }; toggle('Arabic text',()=>options.arabic,value=>{options.arabic=value;});
  toggle(languageTextLabel(config.language),()=>options.english,value=>{options.english=value;}); toggle('Insert link',()=>options.link,value=>{options.link=value;});
  if(config.footnotesSupported) toggle('Footnotes',()=>options.quranFootnotes,value=>{options.quranFootnotes=value;});
  else options.quranFootnotes=false; let tafsirSelectorsEl:HTMLElement|undefined;
  toggle('Tafsir',()=>options.tafsir,value=>{ options.tafsir=value; tafsirSelectorsEl?.toggleClass('qhf-hidden',!value); });
  tafsirSelectorsEl=pane.createDiv({cls:'qhf-tafsir-selectors'}); tafsirSelectorsEl.toggleClass('qhf-hidden',!options.tafsir);
  createSetting(tafsirSelectorsEl,'Tafsir provider',{icon:'book-open'}).addDropdown(dropdown=>{
    fillOptions(dropdown,config.tafsirProviders.map(provider=>[provider.id,provider.name] as const))
      .setValue(config.tafsirProviderId).onChange(value=>{ config.onTafsirProviderChange(value); });
  }); let bookSelect!:HTMLSelectElement; let languageSelect!:HTMLSelectElement;
  createSetting(tafsirSelectorsEl,'Tafsir book',{icon:'book'}).addDropdown(dropdown=>{
    bookSelect=dropdown.selectEl; bookSelect.replaceChildren(new Option('Loading…',''));
  });
  createSetting(tafsirSelectorsEl,'Tafsir language',{icon:'languages'}).addDropdown(dropdown=>{
    languageSelect=dropdown.selectEl; languageSelect.replaceChildren(new Option('Loading…',''));
  }); config.loadTafsirOptions(bookSelect,languageSelect);
  if(config.debugMode) toggle('Debug text',()=>options.debugText,value=>{options.debugText=value;}); addAyahFormattingSettings(pane,options,config.persist,true);
  return {surahSelect,ayahInput,tafsirSelectorsEl}; }
export interface HadithPaneConfig {
  pane:HTMLElement; options:OutputOptions; providers:readonly ProviderOption[]; providerId:string; language:string;
  initialBook:string|undefined; initialReference:string; collections:CollectionDefinition[]; emptyMessage?:string;
  capabilities:HadithCapabilities; providerReference:ProviderReferenceState; resetProviderReferenceUserChanged?:boolean;
  providerReferenceDefault:()=>boolean; debugMode:boolean; persist:()=>void; onProviderChange:(id:string)=>void; }
export interface HadithPaneElements { collectionSelect?:HTMLSelectElement; referenceInput?:HTMLInputElement; }
export function renderHadithPane(config:HadithPaneConfig):HadithPaneElements {
  const {pane,options,collections,capabilities,providerReference}=config; pane.empty();
  createSetting(pane,'Hadith provider',{icon:'library'}).addDropdown(dropdown=>{
    fillOptions(dropdown,config.providers.map(provider=>[provider.id,provider.name] as const))
      .setValue(config.providerId).onChange(value=>{ config.onProviderChange(value); });
  });
  if(!collections.length && config.emptyMessage!==undefined){
    resetProviderReferenceState(providerReference); pane.createDiv({cls:'qhf-aio-empty',text:config.emptyMessage}); return {}; }
  let collectionSelect!:HTMLSelectElement;
  createSetting(pane,'Hadith book',{icon:'book'}).addDropdown(dropdown=>{
    collectionSelect=dropdown.selectEl; const sorted=[...collections].sort((a,b)=>hadithCollectionOrder(a.id)-hadithCollectionOrder(b.id)||a.name.localeCompare(b.name));
    fillOptions(dropdown,sorted.map(collection=>[collection.id,formatHadithCollectionLabel(collection)] as const));
    const initialBook=sorted.find(collection=>collection.id===config.initialBook)?.id ?? sorted[0]?.id;
    if(initialBook) dropdown.setValue(initialBook);
  }); let referenceInput!:HTMLInputElement;
  createSetting(pane,'Reference',{icon:'hash'}).addText(input=>{
    referenceInput=input.inputEl; input.setPlaceholder('e.g. 1, 5, 10-15').setValue(config.initialReference); referenceInput.inputMode='text';
  });
  if(capabilities.providerReference){
    if(config.resetProviderReferenceUserChanged!==false) providerReference.userChanged=false; providerReference.toggle=capabilities.providerReferenceDefault;
    providerReference.setting=createSetting(pane,'Use in-book reference',{desc:"Use the provider's internal Sahih Muslim numbering."});
    providerReference.setting.addToggle(toggle=>{
      providerReference.component=toggle;
      toggle.setValue(providerReference.toggle).onChange(value=>{
        providerReference.toggle=value; providerReference.userChanged=true;
      });
    }); collectionSelect.onchange=()=>syncProviderReferenceVisibility(providerReference,collectionSelect,config.providerReferenceDefault);
    syncProviderReferenceVisibility(providerReference,collectionSelect,config.providerReferenceDefault);
  } else resetProviderReferenceState(providerReference);
  const toggle=(name:string, get:()=>boolean, set:(value:boolean)=>void):void=>{
    addToggle(pane,name,get(),value=>{ set(value); config.persist(); });
  };
  if(capabilities.arabic) toggle('Arabic text',()=>options.arabic,value=>{options.arabic=value;});
  else options.arabic=false; toggle(languageTextLabel(config.language),()=>options.english,value=>{options.english=value;});
  if(capabilities.grading) toggle('Grading',()=>options.grading,value=>{options.grading=value;}); toggle('Insert link',()=>options.link,value=>{options.link=value;});
  if(config.debugMode) toggle('Debug text',()=>options.debugText,value=>{options.debugText=value;}); return {collectionSelect,referenceInput}; }
