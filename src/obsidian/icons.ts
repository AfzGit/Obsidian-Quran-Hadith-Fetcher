import { setIcon, type IconName, type Setting } from 'obsidian';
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
