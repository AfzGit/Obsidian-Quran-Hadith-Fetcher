import { setIcon, type IconName, type Setting } from 'obsidian';
/** Shared SVG icons for the per-fetch output options. */
export const OUTPUT_OPTION_ICONS = {
  arabic:'type', english:'languages', grading:'award', link:'link', quranFootnotes:'file-text', tafsir:'book-open', debugText:'bug',
} as const;
export type OutputOptionIconKey = keyof typeof OUTPUT_OPTION_ICONS;
/** Replace a button's label with a leading icon and the same text. */
export function setButtonIcon(button:HTMLButtonElement, icon:IconName, text?:string):void {
  const previousAria=button.getAttribute('aria-label'), previousText=(button.textContent ?? '').trim();
  const label=(text ?? previousText).trim(); button.empty(); button.addClass('qhf-icon-button'); setIcon(button, icon);
  if(label){
    button.createSpan({text:label});
    if(!previousAria || previousAria===previousText) button.setAttribute('aria-label',label);
  } }
/** Add a leading icon to a Setting's name without disturbing its label. */
export function setSettingNameIcon(setting:Setting, icon:IconName):void {
  const iconEl=setting.nameEl.createSpan({cls:'qhf-setting-icon'}); setIcon(iconEl, icon); setting.nameEl.prepend(iconEl); }
/** Replace a Setting's visible name while keeping its leading icon. */
export function updateSettingName(setting:Setting, name:string):void {
  const icon=Array.from(setting.nameEl.children).find(element=>element.classList.contains('qhf-setting-icon')) ?? null;
  setting.nameEl.textContent=name; if(icon) setting.nameEl.prepend(icon); }
