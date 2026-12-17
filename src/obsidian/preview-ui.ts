import { setIcon } from 'obsidian';
import type { CopyBehavior } from '../core/copy';
import { createButton, createIconSpanButton } from './ui';
export interface PreviewNavigationState {
  onBack?:()=>void; onPrevious?:()=>void; onNext?:()=>void; onDecreaseRange?:()=>void; onIncreaseRange?:()=>void; onGoTo?:(reference:string)=>void; }
export interface PreviewCopyAction { clean:boolean; fromContextMenu:boolean; }
export interface PreviewElements {
  textarea:HTMLTextAreaElement; renderedEl:HTMLElement; goToRow:HTMLElement; goToInput:HTMLInputElement;
  rangeActions:HTMLElement; decreaseRangeButton:HTMLButtonElement; increaseRangeButton:HTMLButtonElement;
  previousButton:HTMLButtonElement; nextButton:HTMLButtonElement; backButton?:HTMLButtonElement;
  copyButton:HTMLButtonElement; copyCleanButton:HTMLButtonElement; insertButton:HTMLButtonElement; }
export interface PreviewActionHandlers {
  onGoTo:(value:string)=>void; onPrevious:()=>void; onNext:()=>void; onDecreaseRange:()=>void; onIncreaseRange:()=>void;
  getShiftPrevious?:()=>(()=>void)|undefined; getShiftNext?:()=>(()=>void)|undefined; getDecreaseBy5?:()=>(()=>void)|undefined; getIncreaseBy5?:()=>(()=>void)|undefined;
  onBack?:()=>void; onCopy:(action:PreviewCopyAction)=>void; onInsert:()=>void; copyTitle:string; getCopyBehavior?:()=>CopyBehavior; alwaysBackButton?:boolean; }
export interface PreviewSectionConfig {
  parent:HTMLElement; rows:number; value:string; placeholder?:string; goToValue?:string; actionsClass?:string;
  handlers:PreviewActionHandlers; onInput:(textarea:HTMLTextAreaElement)=>void; }
/** Rendered-view checkbox and label shared by the preview modal and All-in-one view. */
export function createRenderedViewToggle(parent:HTMLElement, checked:boolean, onChange:(value:boolean)=>void):HTMLInputElement {
  const label=parent.createEl('label',{cls:'qhf-aio-rendered-toggle'}); const checkbox=label.createEl('input',{type:'checkbox'});
  checkbox.checked=checked; checkbox.onchange=()=>onChange(checkbox.checked); setIcon(label.createSpan({cls:'qhf-inline-icon'}),'eye'); label.createSpan({text:'Rendered view'});
  return checkbox; }
export function syncPreviewCopyControls(elements:Pick<PreviewElements,'copyCleanButton'>, behavior:CopyBehavior):void {
  elements.copyCleanButton.toggleClass('qhf-hidden',behavior!=='clean-button'); }
function secondaryAction(event:MouseEvent, getAction?:()=>(()=>void)|undefined):void {
  const action=getAction?.();
  if(!action) return; event.preventDefault(); action(); }
export function createPreviewSection(config:PreviewSectionConfig):PreviewElements {
  const {handlers}=config; const textarea=config.parent.createEl('textarea',{cls:'qhf-preview qhf-preview-scroll'}); textarea.value=config.value;
  if(config.placeholder!==undefined) textarea.placeholder=config.placeholder; textarea.readOnly=false; textarea.rows=config.rows; textarea.spellcheck=false;
  textarea.addEventListener('input',()=>config.onInput(textarea)); const renderedEl=config.parent.createDiv({cls:'qhf-preview-rendered markdown-rendered qhf-hidden'});
  const controls=config.parent.createDiv({cls:'qhf-preview-controls'}); const goToRow=controls.createDiv({cls:'qhf-preview-goto'});
  goToRow.createSpan({text:'Go to:'}); const goToInput=goToRow.createEl('input',{type:'text',cls:'qhf-preview-goto-input'}); goToInput.placeholder='e.g. 2:255 or 1000-1010';
  if(config.goToValue!==undefined) goToInput.value=config.goToValue; const submitGo=():void=>{ const value=goToInput.value.trim(); if(value) handlers.onGoTo(value); };
  createButton(goToRow,'Go','arrow-right',submitGo); goToInput.addEventListener('keydown',event=>{ if(event.key==='Enter'){ event.preventDefault(); submitGo(); } });
  const rangeActions=controls.createDiv({cls:'qhf-preview-range-actions'});
  const decreaseRangeButton=createIconSpanButton(rangeActions,'Decrease Range','minus',()=>handlers.onDecreaseRange(),
    {cls:'qhf-preview-range-button',title:'Decrease Range by 1. Right-click to decrease by 5.'});
  decreaseRangeButton.oncontextmenu=event=>secondaryAction(event,handlers.getDecreaseBy5);
  const increaseRangeButton=createIconSpanButton(rangeActions,'Increase Range','plus',()=>handlers.onIncreaseRange(),
    {cls:'qhf-preview-range-button',title:'Increase Range by 1. Right-click to increase by 5.'});
  increaseRangeButton.oncontextmenu=event=>secondaryAction(event,handlers.getIncreaseBy5); const row=config.parent.createDiv({cls:config.actionsClass ?? 'qhf-modal-actions'});
  const nav=row.createDiv({cls:'qhf-preview-nav'});
  const previousButton=createIconSpanButton(nav,'Previous','chevron-left',()=>handlers.onPrevious(),
    {cls:'qhf-preview-nav-button',title:'Previous. Right-click to shift the whole range one step back.'});
  previousButton.oncontextmenu=event=>secondaryAction(event,handlers.getShiftPrevious);
  const nextButton=createIconSpanButton(nav,'Next','chevron-right',()=>handlers.onNext(), {cls:'qhf-preview-nav-button',title:'Next. Right-click to shift the whole range one step forward.'});
  nextButton.oncontextmenu=event=>secondaryAction(event,handlers.getShiftNext); let backButton:HTMLButtonElement|undefined;
  if(handlers.onBack || handlers.alwaysBackButton) backButton=createButton(row,'Back','arrow-left',()=>handlers.onBack?.());
  const behavior=handlers.getCopyBehavior?.() ?? 'default';
  const normalCopyClean=behavior==='without-callout';
  const copyButton=createButton(row,'Copy','copy',()=>handlers.onCopy({clean:normalCopyClean,fromContextMenu:false}));
  copyButton.setAttribute('title',handlers.copyTitle);
  copyButton.oncontextmenu=event=>{ event.preventDefault(); handlers.onCopy({clean:behavior==='without-callout' || behavior==='right-click-clean',fromContextMenu:true}); };
  const copyCleanButton=createButton(row,'Copy (clean)','copy',()=>handlers.onCopy({clean:true,fromContextMenu:false}),
    {title:'Copy without callouts or Markdown formatting. Right-click to copy without closing.'});
  copyCleanButton.oncontextmenu=event=>{ event.preventDefault(); handlers.onCopy({clean:true,fromContextMenu:true}); };
  const insertButton=createButton(row,'Insert','check',()=>handlers.onInsert(),{cta:true});
  const elements={textarea,renderedEl,goToRow,goToInput,rangeActions,decreaseRangeButton,increaseRangeButton,previousButton,nextButton,backButton,copyButton,copyCleanButton,insertButton};
  syncPreviewCopyControls(elements,behavior);
  return elements; }
export function syncPreviewNavigation(elements:PreviewElements, navigation:PreviewNavigationState, includeBack=false):void {
  elements.previousButton.toggleClass('qhf-hidden',!navigation.onPrevious); elements.nextButton.toggleClass('qhf-hidden',!navigation.onNext);
  elements.rangeActions.toggleClass('qhf-hidden',!navigation.onDecreaseRange && !navigation.onIncreaseRange);
  elements.decreaseRangeButton.toggleClass('qhf-hidden',!navigation.onDecreaseRange); elements.increaseRangeButton.toggleClass('qhf-hidden',!navigation.onIncreaseRange);
  elements.goToRow.toggleClass('qhf-hidden',!navigation.onGoTo);
  if(includeBack) elements.backButton?.toggleClass('qhf-hidden',!navigation.onBack); }
