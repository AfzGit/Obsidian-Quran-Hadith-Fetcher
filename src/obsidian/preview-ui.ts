import { Platform, setIcon } from 'obsidian';
import type { CopyBehavior } from '../core/copy';
import { createButton, createIconSpanButton } from './ui';
export interface PreviewNavigationState {
  onBack?:()=>void; onPrevious?:()=>void; onNext?:()=>void; onDecreaseRange?:()=>void; onIncreaseRange?:()=>void; onGoTo?:(reference:string)=>void; }
export interface PreviewCopyAction { clean:boolean; fromContextMenu:boolean; }
export interface PreviewElements {
  textarea:HTMLTextAreaElement; renderedEl:HTMLElement; goToRow:HTMLElement; goToInput:HTMLInputElement;
  rangeActions:HTMLElement; decreaseRangeButton:HTMLButtonElement; increaseRangeButton:HTMLButtonElement;
  previousButton:HTMLButtonElement; nextButton:HTMLButtonElement; backButton?:HTMLButtonElement;
  copyButton:HTMLButtonElement; copyCleanButton:HTMLButtonElement; insertButton:HTMLButtonElement;
  /** Re-read dynamic copy behavior/title; optional so callers can sync manually. */
  syncCopyControls?:()=>void;
  /** Detach window pointer listeners and pending timers for this preview. */
  dispose?:()=>void; }
export interface PreviewActionHandlers {
  onGoTo:(value:string)=>void; onPrevious:()=>void; onNext:()=>void; onDecreaseRange:()=>void; onIncreaseRange:()=>void;
  getShiftPrevious?:()=>(()=>void)|undefined; getShiftNext?:()=>(()=>void)|undefined; getDecreaseBy5?:()=>(()=>void)|undefined; getIncreaseBy5?:()=>(()=>void)|undefined;
  onBack?:()=>void; onCopy:(action:PreviewCopyAction)=>void; onInsert:()=>void; copyTitle:string; getCopyBehavior?:()=>CopyBehavior; getCopyTitle?:()=>string; alwaysBackButton?:boolean; }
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
/** Clear rendered preview content without dropping a mobile Go to box lifted into it. */
export function clearPreviewRendered(renderedEl:HTMLElement):void {
  const lifted=Array.from(renderedEl.children).find(child=>child.classList.contains('qhf-preview-goto-lifted'));
  renderedEl.empty();
  if(lifted) renderedEl.prepend(lifted);
}
function secondaryAction(event:MouseEvent, getAction?:()=>(()=>void)|undefined):void {
  const action=getAction?.();
  if(!action) return; event.preventDefault(); action(); }
export function createPreviewSection(config:PreviewSectionConfig):PreviewElements {
  const {handlers}=config; const textarea=config.parent.createEl('textarea',{cls:'qhf-preview qhf-preview-scroll'}); textarea.value=config.value;
  if(config.placeholder!==undefined) textarea.placeholder=config.placeholder; textarea.readOnly=false; textarea.rows=config.rows; textarea.spellcheck=false;
  textarea.addEventListener('input',()=>config.onInput(textarea)); const renderedEl=config.parent.createDiv({cls:'qhf-preview-rendered markdown-rendered qhf-hidden'});
  const controls=config.parent.createDiv({cls:'qhf-preview-controls'}); const goToRow=controls.createDiv({cls:'qhf-preview-goto'});
  goToRow.createSpan({text:'Go to:'}); const goToInput=goToRow.createEl('input',{type:'text',cls:'qhf-preview-goto-input'}); goToInput.placeholder='e.g. 2:255 or 1000-1010';
  if(config.goToValue!==undefined) goToInput.value=config.goToValue;
  const rangeActions=controls.createDiv({cls:'qhf-preview-range-actions'});
  let lifted=false, goPointerDown=false, goButton:HTMLButtonElement|undefined;
  let pointerFinish:(()=>void)|null=null, pointerRestoreTimer:number|null=null;
  const removeWindowPointerListeners=():void=>{
    if(!pointerFinish) return;
    window.removeEventListener('pointerup',pointerFinish); window.removeEventListener('pointercancel',pointerFinish);
    pointerFinish=null;
  };
  const clearPointerRestoreTimer=():void=>{
    if(pointerRestoreTimer===null) return;
    window.clearTimeout(pointerRestoreTimer); pointerRestoreTimer=null;
  };
  const restoreGoTo=():void=>{
    if(!lifted) return; lifted=false; goPointerDown=false;
    if(controls.isConnected) controls.insertBefore(goToRow,rangeActions);
    goToRow.removeClass('qhf-preview-goto-lifted');
  };
  const submitGo=():void=>{
    const value=goToInput.value.trim(), wasLifted=lifted;
    restoreGoTo();
    if(wasLifted){ goToInput.blur(); goButton?.blur(); }
    if(value) handlers.onGoTo(value);
  };
  goButton=createButton(goToRow,'Go','arrow-right',submitGo);
  goButton.addEventListener('pointerdown',()=>{
    goPointerDown=true;
    removeWindowPointerListeners(); clearPointerRestoreTimer();
    const finish=():void=>{
      removeWindowPointerListeners();
      pointerRestoreTimer=window.setTimeout(()=>{
        pointerRestoreTimer=null;
        if(!lifted || !goToRow.isConnected) return;
        const active=activeDocument.activeElement;
        if(active && goToRow.contains(active)){ goPointerDown=false; return; }
        goPointerDown=false; restoreGoTo();
      },0);
    };
    pointerFinish=finish;
    window.addEventListener('pointerup',finish); window.addEventListener('pointercancel',finish);
  });
  goToInput.addEventListener('focus',()=>{
    if(!Platform.isMobile || lifted || renderedEl.classList.contains('qhf-hidden')) return;
    const selectionStart=goToInput.selectionStart, selectionEnd=goToInput.selectionEnd;
    renderedEl.prepend(goToRow); goToRow.addClass('qhf-preview-goto-lifted'); lifted=true;
    // Moving the focused row in the DOM drops focus; restore it so the keyboard stays open.
    goToInput.focus({preventScroll:true});
    if(selectionStart!==null && selectionEnd!==null){
      try{ goToInput.setSelectionRange(selectionStart,selectionEnd); }catch{ /* selection may be unavailable */ }
    }
  });
  goToRow.addEventListener('focusout',event=>{
    if(!lifted || goPointerDown) return;
    const next=event.relatedTarget;
    if(next && goToRow.contains(next as Node)) return;
    restoreGoTo();
  });
  goToInput.addEventListener('keydown',event=>{ if(event.key==='Enter'){ event.preventDefault(); submitGo(); } });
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
  const currentCopyBehavior=():CopyBehavior=>handlers.getCopyBehavior?.() ?? 'default';
  const currentCopyTitle=():string=>handlers.getCopyTitle?.() ?? handlers.copyTitle;
  const copyButton=createButton(row,'Copy','copy',()=>handlers.onCopy({clean:currentCopyBehavior()==='without-callout',fromContextMenu:false}));
  copyButton.setAttribute('title',currentCopyTitle());
  copyButton.oncontextmenu=event=>{
    event.preventDefault();
    const behavior=currentCopyBehavior();
    handlers.onCopy({clean:behavior==='without-callout' || behavior==='right-click-clean',fromContextMenu:true});
  };
  const copyCleanButton=createButton(row,'Copy (clean)','copy',()=>handlers.onCopy({clean:true,fromContextMenu:false}),
    {title:'Copy without callouts or Markdown formatting. Right-click to copy without closing.'});
  copyCleanButton.oncontextmenu=event=>{ event.preventDefault(); handlers.onCopy({clean:true,fromContextMenu:true}); };
  const insertButton=createButton(row,'Insert','check',()=>handlers.onInsert(),{cta:true});
  const elements:PreviewElements={textarea,renderedEl,goToRow,goToInput,rangeActions,decreaseRangeButton,increaseRangeButton,previousButton,nextButton,backButton,copyButton,copyCleanButton,insertButton};
  const syncCopyControls=():void=>{
    copyButton.setAttribute('title',currentCopyTitle());
    syncPreviewCopyControls(elements,currentCopyBehavior());
  };
  elements.syncCopyControls=syncCopyControls;
  elements.dispose=():void=>{ removeWindowPointerListeners(); clearPointerRestoreTimer(); };
  syncCopyControls();
  return elements; }
export function syncPreviewNavigation(elements:PreviewElements, navigation:PreviewNavigationState, includeBack=false):void {
  elements.previousButton.toggleClass('qhf-hidden',!navigation.onPrevious); elements.nextButton.toggleClass('qhf-hidden',!navigation.onNext);
  elements.rangeActions.toggleClass('qhf-hidden',!navigation.onDecreaseRange && !navigation.onIncreaseRange);
  elements.decreaseRangeButton.toggleClass('qhf-hidden',!navigation.onDecreaseRange); elements.increaseRangeButton.toggleClass('qhf-hidden',!navigation.onIncreaseRange);
  elements.goToRow.toggleClass('qhf-hidden',!navigation.onGoTo);
  if(includeBack) elements.backButton?.toggleClass('qhf-hidden',!navigation.onBack); }
