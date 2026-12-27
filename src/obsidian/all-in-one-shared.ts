import type { IconName, Setting, ToggleComponent } from 'obsidian';
import { SURAH_NAMES } from '../core/quran';
import { formatHadithCollectionLabel, hadithCollectionOrder } from '../core/catalog';
import { groupTafsirDefinitions, type TafsirGroup } from '../core/tafsir';
import { languageName, languageTextLabel, sanitizeLanguageCode } from '../core/languages';
import { formatScholarName } from '../core/names';
import type { CollectionDefinition, OutputOptions, TafsirDefinition, TranslationDefinition } from '../domain/models';
import { OUTPUT_OPTION_ICONS, updateSettingName } from './icons';
import { addAyahFormattingSettings, addToggle, createSetting, fillOptions } from './ui';
export interface ProviderOption { id:string; name:string; }
export interface HadithCapabilities {
  arabic:boolean; grading:boolean; providerReference:boolean; providerReferenceDefault:boolean;
  providerReferenceAllCollections?:boolean; providerReferenceLabel?:string; providerReferenceDescription?:string;
}
export interface ProviderReferenceState { toggle:boolean; setting?:Setting; component?:ToggleComponent; userChanged:boolean; }
const TRANSLATION_LABEL_MAX_LENGTH=32;
function shortTranslationLabel(label:string):string {
  const trimmed=label.trim();
  if(trimmed.length<=TRANSLATION_LABEL_MAX_LENGTH) return trimmed;
  const slice=trimmed.slice(0,TRANSLATION_LABEL_MAX_LENGTH-1), breakIndex=slice.lastIndexOf(' ');
  const base=breakIndex>=16 ? slice.slice(0,breakIndex) : slice;
  return `${base.trimEnd()}…`;
}
export function resetProviderReferenceState(state:ProviderReferenceState):void {
  state.toggle=false; state.component=undefined; state.setting=undefined; state.userChanged=false; }
export function syncProviderReferenceVisibility(state:ProviderReferenceState, select:HTMLSelectElement|undefined, defaultEnabled:()=>boolean, allCollections=false):void {
  const visible=allCollections || select?.value.toLowerCase()==='muslim'; state.setting?.settingEl.toggleClass('qhf-hidden',!visible);
  if(!visible){ state.toggle=false; state.component?.setValue(false); }
  else if(!state.userChanged){ state.toggle=defaultEnabled(); state.component?.setValue(state.toggle); }
}
export function setTafsirSelectorsUnavailable(bookSelect:HTMLSelectElement, languageSelect:HTMLSelectElement):void {
  bookSelect.replaceChildren(new Option('Unavailable','')); languageSelect.replaceChildren(new Option('Unavailable','')); }
export function setQuranTranslationSelectorsUnavailable(languageSelect:HTMLSelectElement, translationSelect:HTMLSelectElement):void {
  languageSelect.replaceChildren(new Option('Unavailable','')); translationSelect.replaceChildren(new Option('Unavailable',''));
  languageSelect.removeAttribute('title'); translationSelect.removeAttribute('title'); }
export function setHadithTranslationSelectorsUnavailable(translationSelect:HTMLSelectElement):void {
  translationSelect.replaceChildren(new Option('Unavailable','')); translationSelect.removeAttribute('title'); }
/** Fill the Hadith translation dropdown and wire its change event. */
export function populateHadithTranslationOptions(
  translationSelect:HTMLSelectElement, translations:readonly TranslationDefinition[],
  currentLanguage:string, currentTranslationId:string, onSelect:(translation:TranslationDefinition)=>void,
):void {
  if(!translations.length){ setHadithTranslationSelectorsUnavailable(translationSelect); return; }
  const currentLower=currentLanguage.toLowerCase();
  const chosen=translations.find(translation=>translation.id===currentTranslationId && translation.language.toLowerCase()===currentLower)
    ?? translations.find(translation=>translation.id===currentTranslationId)
    ?? translations.find(translation=>translation.language.toLowerCase()===currentLower)
    ?? translations.find(translation=>translation.id==='eng') ?? translations[0]!;
  const optionValue=(translation:TranslationDefinition):string=>`${translation.language.toLowerCase()}\u0000${translation.id}`;
  const fullLabel=(translation:TranslationDefinition):string=>{
    const languageLabel=languageName(translation.language);
    return translation.name===languageLabel ? languageLabel : `${languageLabel} — ${translation.name}`;
  };
  translationSelect.replaceChildren(...translations.map(translation=>{
    const full=fullLabel(translation), option=new Option(shortTranslationLabel(full),optionValue(translation));
    option.title=full; return option;
  }));
  translationSelect.value=optionValue(chosen); translationSelect.title=fullLabel(chosen);
  translationSelect.onchange=()=>{
    const [language,id]=translationSelect.value.split('\u0000');
    const item=translations.find(translation=>translation.id===id && translation.language.toLowerCase()===language);
    if(item){ translationSelect.title=fullLabel(item); onSelect(item); }
  };
  // Show a sensible fallback when the stored translation is unavailable, but do
  // not overwrite the stored selection until the user chooses one explicitly.
}
/** Fill the Quran translation dropdowns and wire their change events. */
export function populateQuranTranslationOptions(
  languageSelect:HTMLSelectElement, translationSelect:HTMLSelectElement, translations:readonly TranslationDefinition[],
  currentLanguage:string, currentTranslationId:string, onSelect:(translation:TranslationDefinition)=>void,
):void {
  const byLanguage=new Map<string,TranslationDefinition[]>();
  for(const translation of translations){
    const code=sanitizeLanguageCode(translation.language); if(!code) continue;
    const list=byLanguage.get(code); if(list) list.push(translation); else byLanguage.set(code,[translation]);
  }
  const codes=[...byLanguage.keys()].sort((a,b)=>languageName(a).localeCompare(languageName(b)));
  if(!codes.length){ setQuranTranslationSelectorsUnavailable(languageSelect,translationSelect); return; }
  const urduMatches=byLanguage.get('ur');
  if(urduMatches){
    byLanguage.set('ur',[...urduMatches].sort((a,b)=>{
      const aJun=/junag[aei]r|جوناگڑھی/iu.test(`${a.id} ${a.name} ${a.author ?? ''}`);
      const bJun=/junag[aei]r|جوناگڑھی/iu.test(`${b.id} ${b.name} ${b.author ?? ''}`);
      return aJun!==bJun ? (aJun ? -1 : 1) : (a.author ?? a.name).localeCompare(b.author ?? b.name);
    }));
  }
  const labelCache=new Map<TranslationDefinition,string>();
  const fullOptionLabel=(translation:TranslationDefinition):string=>{
    let label=labelCache.get(translation);
    if(label===undefined){
      const languageLabel=languageName(translation.language); const author=translation.author?.trim(), name=translation.name?.trim();
      const chosen=author&&author.toLocaleLowerCase('en-US')!==languageLabel.toLocaleLowerCase('en-US') ? author
        : name&&name.toLocaleLowerCase('en-US')!==languageLabel.toLocaleLowerCase('en-US') ? name : translation.id;
      label=formatScholarName(chosen); labelCache.set(translation,label);
    }
    return label;
  };
  const matchesFor=(code:string):TranslationDefinition[]=>byLanguage.get(code) ?? [];
  const defaultFor=(code:string,preferredId=''):TranslationDefinition|undefined=>{
    const matches=matchesFor(code);
    const preferred=preferredId ? matches.find(translation=>translation.id===preferredId) : undefined;
    if(preferred) return preferred;
    if(code==='ur'){
      const junagadhi=matches.find(translation=>/junag[aei]r|جوناگڑھی/iu.test(`${translation.id} ${translation.name} ${translation.author ?? ''}`));
      if(junagadhi) return junagadhi;
    }
    if(code==='en'){
      const hilali=matches.find(translation=>translation.id==='hilali-khan' || translation.id==='en.hilali');
      if(hilali) return hilali;
    }
    return matches[0];
  };
  const storedTranslation=translations.find(translation=>translation.id===currentTranslationId);
  const storedTranslationCode=storedTranslation ? sanitizeLanguageCode(storedTranslation.language) : undefined;
  const storedLanguage=sanitizeLanguageCode(currentLanguage);
  const initialCode=storedLanguage && byLanguage.has(storedLanguage) ? storedLanguage
    : storedTranslationCode && byLanguage.has(storedTranslationCode) ? storedTranslationCode
    : byLanguage.has('en') ? 'en' : codes[0]!;
  languageSelect.replaceChildren(...codes.map(code=>new Option(languageName(code),code)));
  const renderTranslations=(code:string,preferredId=''):TranslationDefinition|undefined=>{
    const matches=matchesFor(code);
    translationSelect.replaceChildren(...matches.map(translation=>{
      const full=fullOptionLabel(translation), option=new Option(shortTranslationLabel(full),translation.id);
      option.title=full; return option;
    }));
    const chosen=defaultFor(code,preferredId);
    if(chosen){ translationSelect.value=chosen.id; translationSelect.title=fullOptionLabel(chosen); }
    return chosen;
  };
  languageSelect.value=initialCode;
  renderTranslations(initialCode,storedTranslation?.id ?? '');
  languageSelect.onchange=()=>{
    const chosen=renderTranslations(languageSelect.value);
    if(chosen) onSelect(chosen);
  };
  translationSelect.onchange=()=>{
    const chosen=matchesFor(languageSelect.value).find(translation=>translation.id===translationSelect.value);
    if(chosen){ translationSelect.title=fullOptionLabel(chosen); onSelect(chosen); }
  };
  // Initial rendering may show a sensible fallback when the stored language or
  // translation is missing from a partial catalog; only explicit user choices
  // are saved back to settings.
}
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
  onProviderChange:(id:string)=>void; onTafsirProviderChange:(id:string)=>void; loadTafsirOptions:(bookSelect:HTMLSelectElement,languageSelect:HTMLSelectElement)=>void;
  loadQuranTranslations:(languageSelect:HTMLSelectElement,translationSelect:HTMLSelectElement,onSelect:(translation:TranslationDefinition)=>void)=>void|Promise<void>;
  onTranslationChange:(translation:TranslationDefinition)=>void; }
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
  let translationLanguageSelect!:HTMLSelectElement; let translationSelect!:HTMLSelectElement;
  createSetting(pane,'Translation language',{icon:'languages',cls:'qhf-translation-setting'}).addDropdown(dropdown=>{
    translationLanguageSelect=dropdown.selectEl; translationLanguageSelect.replaceChildren(new Option('Loading…',''));
  });
  createSetting(pane,'Quran Translation',{icon:'book',cls:'qhf-translation-setting'}).addDropdown(dropdown=>{
    translationSelect=dropdown.selectEl; translationSelect.replaceChildren(new Option('Loading…',''));
  });
  const toggle=(name:string, get:()=>boolean, set:(value:boolean)=>void, icon?:IconName):Setting=>{
    return addToggle(pane,name,get(),value=>{ set(value); config.persist(); },icon ? {icon} : {});
  };
  toggle('Arabic text',()=>options.arabic,value=>{options.arabic=value;},OUTPUT_OPTION_ICONS.arabic);
  const translationToggle=toggle(languageTextLabel(config.language),()=>options.english,value=>{options.english=value;},OUTPUT_OPTION_ICONS.english);
  toggle('Insert link',()=>options.link,value=>{options.link=value;},OUTPUT_OPTION_ICONS.link);
  if(config.footnotesSupported) toggle('Footnotes',()=>options.quranFootnotes,value=>{options.quranFootnotes=value;},OUTPUT_OPTION_ICONS.quranFootnotes);
  else options.quranFootnotes=false; let tafsirSelectorsEl:HTMLElement|undefined;
  toggle('Tafsir',()=>options.tafsir,value=>{ options.tafsir=value; tafsirSelectorsEl?.toggleClass('qhf-hidden',!value); },OUTPUT_OPTION_ICONS.tafsir);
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
  if(config.debugMode) toggle('Debug text',()=>options.debugText,value=>{options.debugText=value;},OUTPUT_OPTION_ICONS.debugText); addAyahFormattingSettings(pane,options,config.persist);
  void config.loadQuranTranslations(translationLanguageSelect,translationSelect,translation=>{
    updateSettingName(translationToggle,languageTextLabel(translation.language)); config.onTranslationChange(translation);
  });
  return {surahSelect,ayahInput,tafsirSelectorsEl}; }
export interface HadithPaneConfig {
  pane:HTMLElement; options:OutputOptions; providers:readonly ProviderOption[]; providerId:string; language:string;
  initialBook:string|undefined; initialReference:string; collections:CollectionDefinition[]; emptyMessage?:string;
  capabilities:HadithCapabilities; providerReference:ProviderReferenceState; resetProviderReferenceUserChanged?:boolean;
  providerReferenceDefault:()=>boolean; debugMode:boolean; persist:()=>void; onProviderChange:(id:string)=>void;
  loadHadithTranslations:(translationSelect:HTMLSelectElement,onSelect:(translation:TranslationDefinition)=>void)=>void|Promise<void>;
  onTranslationChange:(translation:TranslationDefinition)=>void; }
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
  let translationSelect!:HTMLSelectElement;
  createSetting(pane,'Hadith translation',{icon:'languages',cls:'qhf-translation-setting'}).addDropdown(dropdown=>{
    translationSelect=dropdown.selectEl; translationSelect.replaceChildren(new Option('Loading…',''));
  });
  if(capabilities.providerReference){
    if(config.resetProviderReferenceUserChanged!==false) providerReference.userChanged=false; providerReference.toggle=capabilities.providerReferenceDefault;
    const allCollections=capabilities.providerReferenceAllCollections===true;
    providerReference.setting=createSetting(pane,capabilities.providerReferenceLabel ?? 'Use in-book reference',{icon:'hash',desc:capabilities.providerReferenceDescription ?? "Use the provider's internal Sahih Muslim numbering."});
    providerReference.setting.addToggle(toggle=>{
      providerReference.component=toggle;
      toggle.setValue(providerReference.toggle).onChange(value=>{
        providerReference.toggle=value; providerReference.userChanged=true;
      });
    }); collectionSelect.onchange=()=>syncProviderReferenceVisibility(providerReference,collectionSelect,config.providerReferenceDefault,allCollections);
    syncProviderReferenceVisibility(providerReference,collectionSelect,config.providerReferenceDefault,allCollections);
  } else resetProviderReferenceState(providerReference);
  const toggle=(name:string, get:()=>boolean, set:(value:boolean)=>void, icon?:IconName):Setting=>{
    return addToggle(pane,name,get(),value=>{ set(value); config.persist(); },icon ? {icon} : {});
  };
  if(capabilities.arabic) toggle('Arabic text',()=>options.arabic,value=>{options.arabic=value;},OUTPUT_OPTION_ICONS.arabic);
  else options.arabic=false; const translationToggle=toggle(languageTextLabel(config.language),()=>options.english,value=>{options.english=value;},OUTPUT_OPTION_ICONS.english);
  if(capabilities.grading) toggle('Grading',()=>options.grading,value=>{options.grading=value;},OUTPUT_OPTION_ICONS.grading); toggle('Insert link',()=>options.link,value=>{options.link=value;},OUTPUT_OPTION_ICONS.link);
  if(config.debugMode) toggle('Debug text',()=>options.debugText,value=>{options.debugText=value;},OUTPUT_OPTION_ICONS.debugText);
  void config.loadHadithTranslations(translationSelect,translation=>{
    updateSettingName(translationToggle,languageTextLabel(translation.language)); config.onTranslationChange(translation);
  });
  return {collectionSelect,referenceInput}; }
