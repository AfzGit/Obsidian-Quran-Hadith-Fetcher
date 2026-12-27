import { Menu } from 'obsidian';
import { findPreviewLinkAt, previewLinkMenuLabel, type PreviewLink } from '../core/preview-links';
import { collectTopLevelCalloutBlocks, topLevelCalloutAt } from '../core/preview-callouts';
import type { PreviewNavigation } from './modals';
import { OUTPUT_OPTION_ICONS } from './icons';
export interface PreviewContextMenuOptions {
  event: MouseEvent;
  markdown: string;
  renderedView: boolean;
  textarea: HTMLTextAreaElement;
  renderedEl: HTMLElement;
  navigation: PreviewNavigation;
  copyText: (text: string, message: string) => void;
  onJump?: (position: 'top' | 'bottom') => void;
}
type ContextTarget = Element | null;
/** Roots where raw-callout tooltips were applied, so debug-off renders can skip DOM scans. */
const rawTooltipRoots = new WeakSet<HTMLElement>();
interface CaretPositionLike { offsetNode: Node; offset: number; }
function contextTargetElement(event: MouseEvent): ContextTarget {
  const target = event.targetNode ?? event.target;
  if (!target) return null;
  if (typeof (target as Element).closest === 'function') return target as Element;
  return (target as Node).parentElement ?? null;
}
/** Best-effort caret offset under the click point in a textarea, falling back to selectionStart. */
function textareaOffsetAtPoint(event: MouseEvent, textarea: HTMLTextAreaElement): number | undefined {
  if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return undefined;
  let rect: DOMRect;
  try { rect = textarea.getBoundingClientRect(); } catch { return undefined; }
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) return undefined;
  const doc = textarea.ownerDocument as unknown as {
    caretPositionFromPoint?: (x: number, y: number) => CaretPositionLike | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  const clamp = (offset: number): number => Math.max(0, Math.min(textarea.value.length, offset));
  try {
    const position = doc.caretPositionFromPoint?.(event.clientX, event.clientY);
    if (position && position.offsetNode === textarea) return clamp(position.offset);
    const range = doc.caretRangeFromPoint?.(event.clientX, event.clientY);
    if (range && range.startContainer === textarea) return clamp(range.startOffset);
  } catch { /* coordinates may not map to a caret in this environment */ }
  return undefined;
}
function previewLinkAtEvent(event: MouseEvent, renderedView: boolean, textarea: HTMLTextAreaElement, rawOffset?: number): PreviewLink | undefined {
  if (renderedView) {
    const anchor = contextTargetElement(event)?.closest<HTMLAnchorElement>('a[href]');
    const href = anchor?.getAttribute('href')?.trim();
    if (anchor && href && href !== '#' && !href.toLowerCase().startsWith('javascript:')) {
      return { label: anchor.textContent?.trim() || href, url: href };
    }
    return undefined;
  }
  return findPreviewLinkAt(textarea.value, rawOffset ?? textarea.selectionStart);
}
export function topLevelCalloutElements(renderedEl:HTMLElement):HTMLElement[] {
  return Array.from(renderedEl.querySelectorAll<HTMLElement>('.callout')).filter(element => {
    const parent = element.parentElement?.closest<HTMLElement>('.callout');
    return !parent || !renderedEl.contains(parent);
  });
}
/** Show each top-level callout's raw provider text in its tooltip when debug mode is enabled. */
export function updatePreviewCalloutTooltips(renderedEl:HTMLElement, markdown:string, navigation:PreviewNavigation):void {
  const enabled = navigation.debugMode === true;
  // With debug mode off, only clean up a root that previously had raw tooltips.
  if(!enabled && !rawTooltipRoots.has(renderedEl)) return;
  const elements = topLevelCalloutElements(renderedEl);
  const blocks = enabled ? collectTopLevelCalloutBlocks(markdown) : [];
  elements.forEach((element,index) => {
    const block = enabled ? blocks[index]?.markdown : undefined;
    const raw = block === undefined ? undefined : navigation.rawCallouts?.get(block) ?? block;
    if(raw !== undefined) {
      element.setAttribute('title', raw);
      element.setAttribute('data-qhf-raw-tooltip', 'true');
    } else if(element.getAttribute('data-qhf-raw-tooltip') === 'true') {
      element.removeAttribute('title');
      element.removeAttribute('data-qhf-raw-tooltip');
    }
  });
  if(enabled) rawTooltipRoots.add(renderedEl); else rawTooltipRoots.delete(renderedEl);
}
function previewCalloutAtEvent(
  event: MouseEvent, markdown: string, renderedView: boolean, textarea: HTMLTextAreaElement, renderedEl: HTMLElement, rawOffset?: number,
): string | undefined {
  if (renderedView) {
    const callout = contextTargetElement(event)?.closest<HTMLElement>('.callout');
    if (!callout || !renderedEl.contains(callout)) return undefined;
    let top = callout;
    for (;;) {
      const parent = top.parentElement?.closest<HTMLElement>('.callout');
      if (!parent || !renderedEl.contains(parent)) break;
      top = parent;
    }
    const index = topLevelCalloutElements(renderedEl).indexOf(top);
    return index >= 0 ? collectTopLevelCalloutBlocks(markdown)[index]?.markdown : undefined;
  }
  return topLevelCalloutAt(markdown, rawOffset ?? textarea.selectionStart)?.markdown;
}
/** Shared right-click menu for the preview modal and All-in-one workspace preview. */
export function showPreviewContextMenu(options: PreviewContextMenuOptions): void {
  const { event, markdown, renderedView, textarea, renderedEl, navigation, copyText, onJump } = options;
  event.preventDefault(); event.stopPropagation();
  const rawOffset = renderedView ? undefined : textareaOffsetAtPoint(event, textarea);
  const link = previewLinkAtEvent(event, renderedView, textarea, rawOffset);
  const callout = link ? undefined : previewCalloutAtEvent(event, markdown, renderedView, textarea, renderedEl, rawOffset);
  const menu = new Menu();
  if (link) {
    menu.addItem(item => item.setTitle(previewLinkMenuLabel(link)).setIcon('copy').onClick(() => { copyText(link.url, 'Link copied to clipboard.'); }));
  } else if (callout !== undefined) {
    menu.addItem(item => item.setTitle('Copy callout').setIcon('copy').onClick(() => { copyText(callout, 'Callout copied to clipboard.'); }));
    if (navigation.debugMode) {
      const raw = navigation.rawCallouts?.get(callout) ?? callout;
      menu.addItem(item => item.setTitle('Copy raw callout').setIcon('code').onClick(() => { copyText(raw, 'Raw callout copied to clipboard.'); }));
    }
  } else {
    menu.addItem(item => item.setTitle('Copy').setIcon('copy').onClick(() => { copyText(markdown, 'Copied to clipboard.'); }));
  }
  const commands: Array<{ title: string; icon: string; jump: 'top' | 'bottom'; onClick?: () => void }> = [];
  if (navigation.rangeMode) {
    commands.push(
      { title: 'Decrement Start', icon: 'minus', jump: 'top', onClick: navigation.onDecrementStart },
      { title: 'Increment Start', icon: 'plus', jump: 'top', onClick: navigation.onIncrementStart },
      { title: 'Decrement End', icon: 'minus', jump: 'bottom', onClick: navigation.onDecrementEnd },
      { title: 'Increment End', icon: 'plus', jump: 'bottom', onClick: navigation.onIncrementEnd },
    );
  } else {
    if (navigation.onPrevious) commands.push({ title: 'Previous', icon: 'chevron-left', jump: 'bottom', onClick: navigation.onPrevious });
    if (navigation.onNext) commands.push({ title: 'Next', icon: 'chevron-right', jump: 'top', onClick: navigation.onNext });
  }
  const activeCommands = commands.filter(command => command.onClick), toggles = navigation.optionToggles ?? [];
  const hasToggles = Boolean(navigation.onToggleOption && toggles.length);
  if (activeCommands.length || hasToggles) menu.addSeparator();
  for (const command of commands) {
    if (!command.onClick) {
      if (navigation.rangeMode) menu.addItem(item => item.setTitle(command.title).setDisabled(true));
      continue;
    }
    menu.addItem(item => {
      item.setTitle(command.title).setIcon(command.icon);
      item.onClick(() => { onJump?.(command.jump); command.onClick?.(); });
    });
  }
  if (hasToggles) {
    if (activeCommands.length || commands.length) menu.addSeparator();
    for (const toggle of toggles) {
      menu.addItem(item => {
        item.setTitle(toggle.label).setIcon(OUTPUT_OPTION_ICONS[toggle.key]).setChecked(toggle.checked).onClick(() => { void navigation.onToggleOption?.(toggle.key, !toggle.checked); });
      });
    }
  }
  menu.showAtMouseEvent(event);
}
