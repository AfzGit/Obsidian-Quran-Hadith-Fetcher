import { Platform, type Modal } from 'obsidian';
import { ACCESS_KEY_RESERVED, accessKeyLetter, isAccessKeyModifier, selectAccessKey } from '../core/access-keys';
interface AccessKeyEntry { key:string; label:HTMLElement; target:HTMLElement; previousAriaShortcuts:string|null; }
interface AccessKeyControllerOptions {
  enabled?:()=>boolean; suppressOtherKeybinds?:boolean; captureWindow?:boolean; }
let accessKeysEnabled:()=>boolean=()=>true;
/** Wire the global "Keyboard access keys" setting into modal/view controllers. */
export function setAccessKeysEnabled(predicate:()=>boolean):void { accessKeysEnabled=predicate; }
/** Disable access keys when the plugin unloads so a stale closure cannot survive. */
export function resetAccessKeysEnabled():void { accessKeysEnabled=()=>false; }
const controllers=new WeakMap<Modal,AccessKeyController>();
/** Start Alt/Option access-key handling for one plugin modal. */
export function installModalAccessKeys(modal:Modal):void {
  if(Platform.isMobile || controllers.has(modal)) return; const controller=new AccessKeyController(modal.modalEl,{enabled:()=>accessKeysEnabled()});
  controllers.set(modal,controller); controller.attach(); }
export function destroyModalAccessKeys(modal:Modal):void {
  controllers.get(modal)?.destroy(); controllers.delete(modal); }
/** Install access keys inside a workspace view; caller calls the cleanup from onClose. */
export function installViewAccessKeys(root:HTMLElement, options:AccessKeyControllerOptions={}):()=>void {
  if(Platform.isMobile) return ()=>undefined;
  const controller=new AccessKeyController(root,{
    enabled:()=>accessKeysEnabled() && (options.enabled?.() ?? true), suppressOtherKeybinds:options.suppressOtherKeybinds===true,
    captureWindow:true, }); controller.attach(); return ()=>controller.destroy();
}
/**
 * Alt/Option access keys for interactive controls. Underlines appear only while
 * the modifier is held; Alt+J/K stay reserved for preview/list navigation.
 */
class AccessKeyController {
  private visible=false;
  private entries:AccessKeyEntry[]=[];
  private showTimer?:number;
  private readonly decorations=new Set<HTMLElement>();
  /** macOS Option+letter types special characters, so require a brief hold first. */
  private readonly showDelay=Platform.isMacOS ? 250 : 0;
  constructor(private readonly root:HTMLElement, private readonly options:AccessKeyControllerOptions={}) {}
  private get keydownTarget():Window|HTMLElement {
    return this.options.captureWindow ? this.root.ownerDocument.defaultView ?? window : this.root; }
  private get ownerWindow():Window { return this.root.ownerDocument.defaultView ?? window; }
  private isEnabled():boolean { return this.options.enabled?.() ?? true; }
  private isReservedLetter(event:KeyboardEvent):boolean {
    const codeLetter=/^Key([A-Z])$/u.exec(event.code ?? '')?.[1];
    return ACCESS_KEY_RESERVED.has((codeLetter ?? event.key).toLocaleLowerCase('en-US'));
  }
  private shouldSuppress(event:KeyboardEvent):boolean {
    return this.options.suppressOtherKeybinds===true && this.visible && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.isComposing && !this.isReservedLetter(event);
  }
  private suppress(event:KeyboardEvent):void {
    event.preventDefault(); event.stopImmediatePropagation(); event.stopPropagation(); }
  private readonly keydown=(event:KeyboardEvent):void=>{
    if(event.repeat) return;
    if(!this.isEnabled()){ this.clear(); return; }
    if(this.options.captureWindow && !event.composedPath().includes(this.root)) return;
    if(isAccessKeyModifier(event)){
      if(this.visible || this.showTimer!==undefined) return;
      if(this.showDelay===0) this.show();
      else {
        this.showTimer=this.ownerWindow.setTimeout(()=>{ this.showTimer=undefined; this.show(); }, this.showDelay); }
      return; }
    if(event.defaultPrevented && this.options.suppressOtherKeybinds!==true) return;
    // On macOS a quick Option+letter is a character, not an access key.
    if(!this.visible && this.showDelay>0) return; const letter=accessKeyLetter(event);
    if(!letter){ if(this.shouldSuppress(event)) this.suppress(event); return; }
    if(!this.visible) this.show(); const entry=this.entries.find(item=>item.key===letter);
    if(!entry){ if(this.shouldSuppress(event)) this.suppress(event); return; }
    this.suppress(event); this.activate(entry.target);
  };
  private readonly keyup=(event:KeyboardEvent):void=>{
    if(event.key==='Alt' || !event.altKey){ this.cancelShowTimer(); this.hide(); }
  };
  private readonly hide=():void=>this.clear();
  /** Restore focus to the modal panel when a non-interactive background is clicked. */
  private readonly refocusOnBackgroundClick=(event:MouseEvent):void=>{
    if(this.options.captureWindow) return; const target=event.target as Element|null;
    if(!target || typeof target.closest!=='function') return; const focusable=target.closest('button,input,select,textarea,a,label,summary,[contenteditable="true"],[tabindex]');
    if(focusable && focusable!==this.root) return;
    if(!this.root.isConnected) return;
    if(!this.root.hasAttribute('tabindex')) this.root.setAttribute('tabindex','-1'); this.root.focus({preventScroll:true});
  };
  attach():void {
    this.keydownTarget.addEventListener('keydown', this.keydown as EventListener, true); this.root.ownerDocument.addEventListener('keyup', this.keyup, true);
    this.root.ownerDocument.addEventListener('visibilitychange', this.hide); this.ownerWindow.addEventListener('blur', this.hide);
    if(!this.options.captureWindow) this.root.addEventListener('click', this.refocusOnBackgroundClick); }
  destroy():void {
    this.clear(); this.keydownTarget.removeEventListener('keydown', this.keydown as EventListener, true);
    this.root.ownerDocument.removeEventListener('keyup', this.keyup, true); this.root.ownerDocument.removeEventListener('visibilitychange', this.hide);
    this.ownerWindow.removeEventListener('blur', this.hide); this.root.removeEventListener('click', this.refocusOnBackgroundClick); }
  private show():void {
    if(this.visible) return; const entries=this.buildEntries();
    if(!entries.length) return; this.entries=entries; this.root.addClass('qhf-access-keys-visible'); this.visible=true; }
  private cancelShowTimer():void {
    if(this.showTimer===undefined) return; this.ownerWindow.clearTimeout(this.showTimer); this.showTimer=undefined; }
  private clear():void {
    this.cancelShowTimer();
    const entries=this.entries; this.entries=[];
    for(const entry of entries){
      if(entry.previousAriaShortcuts===null) entry.target.removeAttribute('aria-keyshortcuts');
      else entry.target.setAttribute('aria-keyshortcuts',entry.previousAriaShortcuts); }
    if(!this.visible) return; this.visible=false; this.root.removeClass('qhf-access-keys-visible'); const doc=this.root.ownerDocument;
    for(const decoration of this.decorations){
      const parent=decoration.parentNode;
      if(!parent) continue; parent.replaceChild(doc.createTextNode(decoration.textContent ?? ''), decoration); parent.normalize(); }
    this.decorations.clear(); }
  private buildEntries():AccessKeyEntry[] {
    const used=new Set<string>(); const labels=new Set<string>();
    const entries:AccessKeyEntry[]=[]; const candidates=Array.from(this.root.querySelectorAll<HTMLElement>('button,input,select'));
    // Buttons get intuitive letters before long settings lists consume the alphabet.
    const ordered=[
      ...candidates.filter(target=>target.instanceOf(HTMLButtonElement)), ...candidates.filter(target=>!target.instanceOf(HTMLButtonElement)),
    ];
    // Read eligibility/layout and labels first, then write decorations and ARIA
    // attributes, so the loop does not force a reflow after every decoration.
    const eligible:Array<{target:HTMLElement;label:HTMLElement;text:string;normalized:string}>=[];
    for(const target of ordered){
      if(!this.isEligible(target)) continue; const label=this.labelFor(target);
      if(!label) continue; const text=(label.textContent ?? '').replace(/\s+/gu,' ').trim();
      if(!text) continue; eligible.push({target,label,text,normalized:text.toLocaleLowerCase('en-US')}); }
    for(const {target,label,text,normalized} of eligible){
      if(labels.has(normalized)) continue; const key=selectAccessKey(text, used);
      if(!key || !this.decorate(label, key)) continue; used.add(key); labels.add(normalized);
      const previousAriaShortcuts=target.getAttribute('aria-keyshortcuts');
      target.setAttribute('aria-keyshortcuts',`Alt+${key.toUpperCase()}`);
      entries.push({key,label,target,previousAriaShortcuts}); }
    return entries; }
  private isEligible(target:HTMLElement):boolean {
    if(target.hasAttribute('disabled') || target.getAttribute('aria-disabled')==='true' || target.getAttribute('aria-hidden')==='true') return false;
    if(target.closest('.qhf-offline-list,.prompt-results,.suggestion-item,[data-qhf-no-access-key]')) return false;
    if(target.closest('.setting-item')?.classList.contains('is-disabled')) return false;
    if(target.instanceOf(HTMLInputElement) && ['hidden','file','range','color','date','datetime-local','month','week','time'].includes(target.type)) return false;
    const box=target.instanceOf(HTMLInputElement) && (target.type==='checkbox' || target.type==='radio') ? target.closest('.checkbox-container') ?? target : target;
    const rect=box.getBoundingClientRect();
    if(rect.width<=0 || rect.height<=0) return false; const style=this.ownerWindow.getComputedStyle(box); return style.display!=='none' && style.visibility!=='hidden'; }
  private labelFor(target:HTMLElement):HTMLElement|undefined {
    if(target.matches('button')) return target; const settingName=target.closest('.setting-item')?.querySelector<HTMLElement>('.setting-item-name');
    if(settingName) return settingName;
    if(target.instanceOf(HTMLInputElement) || target.instanceOf(HTMLSelectElement)){
      const label=target.closest('label');
      if(label) return label; }
    const previous=target.previousElementSibling;
    if(previous?.instanceOf(HTMLElement) && (previous.textContent ?? '').trim() && !previous.matches('button,input,select')) return previous; return undefined; }
  private decorate(label:HTMLElement, key:string):boolean {
    const doc=this.root.ownerDocument; const walker=doc.createTreeWalker(label, NodeFilter.SHOW_TEXT); let node=walker.nextNode();
    while(node){
      if(!node.parentElement?.closest('svg')){
        const text=node.nodeValue ?? ''; const index=text.toLocaleLowerCase('en-US').indexOf(key);
        if(index>=0){
          const parent=node.parentNode;
          if(!parent) return false; const decoration=createSpan({cls:'qhf-access-key-letter'}); decoration.textContent=text.slice(index,index+1); node.nodeValue=text.slice(0,index);
          parent.insertBefore(decoration, node.nextSibling); const rest=text.slice(index+1);
          if(rest) parent.insertBefore(doc.createTextNode(rest), decoration.nextSibling); this.decorations.add(decoration); return true; }
      }
      node=walker.nextNode(); }
    return false; }
  private activate(target:HTMLElement):void {
    target.focus({preventScroll:true});
    if(target.instanceOf(HTMLSelectElement)){ this.openSelect(target); return; }
    if(target.instanceOf(HTMLButtonElement) || (target.instanceOf(HTMLInputElement) && (target.type==='checkbox' || target.type==='radio'))){ target.click(); return; }
    if(target.instanceOf(HTMLInputElement)) target.select(); }
  /** Native select drop-downs do not open from focus alone; prefer showPicker, then click. */
  private openSelect(select:HTMLSelectElement):void {
    const picker=select as HTMLSelectElement & {showPicker?:()=>void};
    if(typeof picker.showPicker==='function'){
      try { picker.showPicker(); return; } catch { /* untrusted gesture; fall back to click */ }
    }
    select.click(); }
}
