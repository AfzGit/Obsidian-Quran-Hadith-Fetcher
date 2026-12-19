import { Modal, Setting, setIcon, type DropdownComponent, type IconName } from 'obsidian';
import type { OutputOptions } from '../domain/models';
import type { OfflineInstallProgress } from '../domain/offline';
import { setButtonIcon, setSettingNameIcon } from './icons';
import { destroyModalAccessKeys, installModalAccessKeys } from './access-keys';
export type OptionList=Record<string,string>|ReadonlyArray<readonly [string,string]>;
export interface SettingOptions { desc?:string|DocumentFragment; icon?:IconName; cls?:string; }
export interface TextSettingOptions extends SettingOptions {
  placeholder?:string; type?:string; min?:string; max?:string; step?:string; rows?:number;
  inputMode?:HTMLInputElement['inputMode']; autocomplete?:string; spellcheck?:boolean; inputClass?:string;
  onInput?:(input:HTMLInputElement)=>void; onTextArea?:(textarea:HTMLTextAreaElement)=>void; }
export interface ButtonOptions { cls?:string; cta?:boolean; title?:string; ariaLabel?:string; type?:string; attrs?:Record<string,string>; }
export function createSetting(parent:HTMLElement, name?:string, options:SettingOptions={}):Setting {
  const setting=new Setting(parent);
  if(name!==undefined) setting.setName(name);
  if(options.desc!==undefined) setting.setDesc(options.desc);
  if(options.icon) setSettingNameIcon(setting, options.icon);
  if(options.cls) setting.settingEl.addClass(options.cls); return setting; }
export function fillOptions(dropdown:DropdownComponent, options:OptionList):DropdownComponent {
  if(Array.isArray(options)){ for(const [value,text] of options as ReadonlyArray<readonly [string,string]>) dropdown.addOption(value,text); }
  else dropdown.addOptions(options as Record<string,string>); return dropdown; }
export function addToggle(parent:HTMLElement, name:string, value:boolean, onChange:(value:boolean)=>unknown, options:SettingOptions={}):Setting {
  return createSetting(parent,name,options).addToggle(toggle=>toggle.setValue(value).onChange(onChange)); }
export function addDropdown(parent:HTMLElement, name:string, options:OptionList, value:string, onChange:(value:string)=>unknown, settingOptions:SettingOptions={}):Setting {
  return createSetting(parent,name,settingOptions).addDropdown(dropdown=>fillOptions(dropdown,options).setValue(value).onChange(onChange)); }
export function addText(
  parent:HTMLElement, name:string, value:string, onChange:(value:string,input:HTMLInputElement)=>unknown, options:TextSettingOptions={}, ):Setting {
  return createSetting(parent,name,options).addText(text=>{
    text.setValue(value);
    if(options.placeholder!==undefined) text.setPlaceholder(options.placeholder); const input=text.inputEl;
    if(options.type) input.type=options.type;
    if(options.min!==undefined) input.min=options.min;
    if(options.max!==undefined) input.max=options.max;
    if(options.step!==undefined) input.step=options.step;
    if(options.inputMode) input.inputMode=options.inputMode;
    if(options.autocomplete!==undefined) input.autocomplete=options.autocomplete as HTMLInputElement['autocomplete'];
    if(options.spellcheck!==undefined) input.spellcheck=options.spellcheck;
    if(options.inputClass) input.addClass(options.inputClass); options.onInput?.(input); text.onChange(current=>onChange(current,input));
  }); }
export function addTextArea(
  parent:HTMLElement, name:string, value:string, onChange:(value:string,textarea:HTMLTextAreaElement)=>unknown, options:TextSettingOptions={}, ):Setting {
  return createSetting(parent,name,options).addTextArea(area=>{
    area.setValue(value);
    if(options.placeholder!==undefined) area.setPlaceholder(options.placeholder); const input=area.inputEl;
    if(options.rows!==undefined) input.rows=options.rows;
    if(options.inputClass) input.addClass(options.inputClass); options.onTextArea?.(input); area.onChange(current=>onChange(current,input));
  }); }
export function addSettingButton(setting:Setting, text:string, icon:IconName, onClick:(event:MouseEvent)=>unknown):Setting {
  return setting.addButton(button=>{
    button.setButtonText(text);
    if(icon) setButtonIcon(button.buttonEl, icon); button.onClick(onClick);
  }); }
function buttonAttrs(options:ButtonOptions):Record<string,string> {
  const attr:Record<string,string>={...options.attrs};
  if(options.title) attr.title=options.title;
  if(options.ariaLabel) attr['aria-label']=options.ariaLabel;
  if(options.type) attr.type=options.type; return attr; }
export function createButton(
  parent:HTMLElement, text:string, icon?:IconName, onClick?:(event:MouseEvent)=>unknown, options:ButtonOptions={}, ):HTMLButtonElement {
  const cls=[options.cls, options.cta ? 'mod-cta' : ''].filter(Boolean).join(' ') || undefined; const button=parent.createEl('button',{text, cls, attr:buttonAttrs(options)});
  if(icon) setButtonIcon(button, icon);
  if(!options.ariaLabel && text) button.setAttribute('aria-label', text);
  if(onClick) button.onclick=onClick; return button; }
/** Button with a leading icon and span label, without the shared qhf-icon-button class. */
export function createIconSpanButton(
  parent:HTMLElement, text:string, icon:IconName, onClick?:(event:MouseEvent)=>unknown, options:ButtonOptions={}, ):HTMLButtonElement {
  const button=parent.createEl('button',{cls:options.cls, attr:buttonAttrs(options)}); setIcon(button, icon); button.createSpan({text});
  if(!options.ariaLabel && text) button.setAttribute('aria-label', text);
  if(onClick) button.onclick=onClick; return button; }
export function modalActions(parent:HTMLElement, cls='qhf-modal-actions'):HTMLDivElement { return parent.createDiv({cls}); }
export function errorText(error:unknown, fallback:string):string { return error instanceof Error ? error.message : fallback; }
export function normalizeRangeInput(value:string):string { return value.replace(/\s*[-–—]\s*/u,'-').trim(); }
export function progressPercent(progress:Pick<OfflineInstallProgress,'completed'|'total'>):number {
  return progress.total>0 ? Math.round((progress.completed/progress.total)*100) : 0; }
export function progressText(progress:Pick<OfflineInstallProgress,'completed'|'total'|'partLabel'>):string {
  return `${progressPercent(progress)}% (${progress.completed}/${progress.total}) · ${progress.partLabel}`; }
export abstract class PluginModal extends Modal {
  protected prepare(title?:string):void {
    installModalAccessKeys(this); this.contentEl.empty();
    if(title!==undefined) this.titleEl.setText(title); }
  override onClose():void { destroyModalAccessKeys(this); this.contentEl.empty(); }
}
/** Ayah formatting base dropdown and the sub-settings visible for the selected base. */
export function addAyahFormattingSettings(parent:HTMLElement, opts:OutputOptions, onChange?:()=>void):void {
  let sync=():void=>{};
  createSetting(parent,'Ayah formatting',{icon:'text'}).addDropdown(dropdown=>fillOptions(dropdown,{
    'line-by-line':'Line by line','merge-ayahs':'Merge Ayahs','side-by-side-table':'Side-by-side using tables', }).setValue(opts.quranRangeBase).onChange(value=>{
    opts.quranRangeBase=value as OutputOptions['quranRangeBase']; sync(); onChange?.();
  }));
  const bool=(name:string, key:'quranLineByLineAlternate'|'quranLineByLineNumbering'|'quranMergeMushafLike', icon:IconName):Setting =>
    addToggle(parent,name,opts[key],value=>{ opts[key]=value; onChange?.(); },{icon});
  const lineAlternate=bool('Alternate','quranLineByLineAlternate','repeat'); const lineNumbering=bool('Numbering','quranLineByLineNumbering','list-ordered');
  const mergeMushaf=bool('Mushaf-like','quranMergeMushafLike','book-open');
  const numbering=(key:'quranMergeNumbering'|'quranTableNumbering', options:Record<string,string>):Setting =>
    addDropdown(parent,'Numbering',options,opts[key],value=>{ (opts as unknown as Record<string,string>)[key]=value; onChange?.(); },{icon:'list-ordered'});
  const mergeNumbering=numbering('quranMergeNumbering',{off:'Off (no numbers)',arabic:'Arabic numbers',english:'English numbers',both:'Both Arabic and English numbers'});
  const tableNumbering=numbering('quranTableNumbering',{off:'Off (no numbers)',arabic:'Arabic numbers',english:'English numbers'});
  sync=()=>{
    const base=opts.quranRangeBase; lineAlternate.settingEl.toggleClass('qhf-hidden',base!=='line-by-line');
    lineNumbering.settingEl.toggleClass('qhf-hidden',base!=='line-by-line'); mergeMushaf.settingEl.toggleClass('qhf-hidden',base!=='merge-ayahs');
    mergeNumbering.settingEl.toggleClass('qhf-hidden',base!=='merge-ayahs'); tableNumbering.settingEl.toggleClass('qhf-hidden',base!=='side-by-side-table');
  }; sync(); }
