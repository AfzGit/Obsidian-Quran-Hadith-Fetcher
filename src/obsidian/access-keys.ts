import { Platform, type Modal } from 'obsidian';
import { accessKeyLetter, isAccessKeyModifier, selectAccessKey } from '../core/access-keys';
import { listNavigationDirection } from '../core/list-navigation';

interface AccessKeyEntry {
  key: string;
  label: HTMLElement;
  target: HTMLElement;
}

interface AccessKeyControllerOptions {
  /** Re-checked on every key event so setting changes apply without reopening. */
  enabled?: () => boolean;
  /**
   * Views own the whole keyboard surface, so while access keys are visible they
   * also stop unrelated Alt+letter chords from reaching Obsidian keybindings.
   */
  suppressOtherKeybinds?: boolean;
  /**
   * Workspace views listen on the window capture phase so the chord is handled
   * before Obsidian's global keymap sees it.
   */
  captureWindow?: boolean;
}

let accessKeysEnabled: () => boolean = () => true;

/** Wire the global "Keyboard access keys" setting into modal/view controllers. */
export function setAccessKeysEnabled(predicate: () => boolean): void {
  accessKeysEnabled = predicate;
}

const controllers = new WeakMap<Modal, AccessKeyController>();

/**
 * Start Alt/Option access-key handling for one plugin modal. Controllers are
 * installed when the modal opens and destroyed when it closes, so they never
 * affect Obsidian's own modals or detached DOM.
 */
export function installModalAccessKeys(modal: Modal): void {
  if (Platform.isMobile || controllers.has(modal)) return;
  const controller = new AccessKeyController(modal.modalEl, { enabled: () => accessKeysEnabled() });
  controllers.set(modal, controller);
  controller.attach();
}

export function destroyModalAccessKeys(modal: Modal): void {
  controllers.get(modal)?.destroy();
  controllers.delete(modal);
}

/**
 * Install access keys inside a workspace view. The caller owns the returned
 * cleanup function and must call it from `onClose`.
 */
export function installViewAccessKeys(root: HTMLElement, options: AccessKeyControllerOptions = {}): () => void {
  if (Platform.isMobile) return () => undefined;
  const controller = new AccessKeyController(root, {
    enabled: () => accessKeysEnabled() && (options.enabled?.() ?? true),
    suppressOtherKeybinds: options.suppressOtherKeybinds === true,
    captureWindow: true,
  });
  controller.attach();
  return () => controller.destroy();
}

/**
 * Alt/Option access keys for the interactive controls inside a modal.
 *
 * Underlines are created only while the modifier is held. Each label gets the
 * first unused letter, and Alt+J/K stay reserved for preview/list navigation.
 */
class AccessKeyController {
  private visible = false;
  private entries: AccessKeyEntry[] = [];
  private showTimer?: number;
  private readonly decorations = new Set<HTMLElement>();
  private expandedSelect?: {
    select: HTMLSelectElement;
    size: string | null;
    style: string | null;
    hadClass: boolean;
    cleanup: () => void;
  };
  /**
   * macOS uses Option+letter for special characters, so a brief hold is
   * required before the access keys take over. Windows and Linux show the
   * underlines immediately, matching their native menu behavior.
   */
  private readonly showDelay = Platform.isMacOS ? 250 : 0;

  private readonly keydown = (event: KeyboardEvent): void => {
    if (!this.isEnabled()) {
      this.clear();
      return;
    }
    if (this.options.captureWindow && !event.composedPath().includes(this.root)) return;
    const activeSelect = this.selectForEvent(event);
    if (activeSelect) {
      const direction = listNavigationDirection(event);
      if (direction) {
        event.preventDefault();
        event.stopImmediatePropagation();
        event.stopPropagation();
        this.moveSelect(activeSelect, direction);
        return;
      }
    }
    if (isAccessKeyModifier(event)) {
      if (this.visible || this.showTimer !== undefined) return;
      if (this.showDelay === 0) this.show();
      else {
        this.showTimer = this.ownerWindow.setTimeout(() => {
          this.showTimer = undefined;
          this.show();
        }, this.showDelay);
      }
      return;
    }
    if (event.defaultPrevented && this.options.suppressOtherKeybinds !== true) return;
    if (!this.visible && this.showDelay > 0) {
      // On macOS, a quick Option+letter is a character, not an access key.
      return;
    }
    const letter = accessKeyLetter(event);
    if (!letter) {
      if (this.shouldSuppress(event)) this.suppress(event);
      return;
    }
    if (!this.visible) this.show();
    const entry = this.entries.find((item) => item.key === letter);
    if (!entry) {
      if (this.shouldSuppress(event)) this.suppress(event);
      return;
    }
    this.suppress(event);
    this.activate(entry.target);
  };

  private readonly keyup = (event: KeyboardEvent): void => {
    if (event.key === 'Alt' || !event.altKey) {
      this.cancelShowTimer();
      this.hide();
    }
  };

  private readonly hide = (): void => this.clear();

  constructor(
    private readonly root: HTMLElement,
    private readonly options: AccessKeyControllerOptions = {},
  ) {}

  private get keydownTarget(): Window | HTMLElement {
    return this.options.captureWindow ? this.root.ownerDocument.defaultView ?? window : this.root;
  }

  private get ownerWindow(): Window {
    return this.root.ownerDocument.defaultView ?? window;
  }

  private isEnabled(): boolean {
    return this.options.enabled?.() ?? true;
  }

  private shouldSuppress(event: KeyboardEvent): boolean {
    return (
      this.options.suppressOtherKeybinds === true &&
      this.visible &&
      event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      !event.isComposing
    );
  }

  private suppress(event: KeyboardEvent): void {
    event.preventDefault();
    event.stopImmediatePropagation();
    event.stopPropagation();
  }

  private selectForEvent(event: KeyboardEvent): HTMLSelectElement | undefined {
    const active = this.root.ownerDocument.activeElement;
    if (active?.instanceOf(HTMLSelectElement) && this.root.contains(active)) return active;
    const target = event.composedPath()[0] as HTMLElement | undefined;
    return target?.instanceOf(HTMLSelectElement) && this.root.contains(target) ? target : undefined;
  }

  /** Ctrl/Alt+J/K move a focused native select while its picker is open. */
  private moveSelect(select: HTMLSelectElement, direction: 'up' | 'down'): void {
    const next = Math.max(0, Math.min(select.options.length - 1, select.selectedIndex + (direction === 'down' ? 1 : -1)));
    if (next === select.selectedIndex) return;
    select.selectedIndex = next;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  attach(): void {
    this.keydownTarget.addEventListener('keydown', this.keydown as EventListener, true);
    this.root.ownerDocument.addEventListener('keyup', this.keyup, true);
    this.root.ownerDocument.addEventListener('visibilitychange', this.hide);
    this.ownerWindow.addEventListener('blur', this.hide);
  }

  destroy(): void {
    this.clear();
    this.closeSelect();
    this.keydownTarget.removeEventListener('keydown', this.keydown as EventListener, true);
    this.root.ownerDocument.removeEventListener('keyup', this.keyup, true);
    this.root.ownerDocument.removeEventListener('visibilitychange', this.hide);
    this.ownerWindow.removeEventListener('blur', this.hide);
  }

  private show(): void {
    if (this.visible) return;
    const entries = this.buildEntries();
    if (!entries.length) return;
    this.entries = entries;
    this.root.addClass('qhf-access-keys-visible');
    this.visible = true;
  }

  private cancelShowTimer(): void {
    if (this.showTimer === undefined) return;
    this.ownerWindow.clearTimeout(this.showTimer);
    this.showTimer = undefined;
  }

  private clear(): void {
    this.cancelShowTimer();
    if (!this.visible) return;
    this.visible = false;
    this.root.removeClass('qhf-access-keys-visible');
    for (const decoration of this.decorations) {
      const parent = decoration.parentNode;
      if (!parent) continue;
      parent.replaceChild(this.root.ownerDocument.createTextNode(decoration.textContent ?? ''), decoration);
      parent.normalize();
    }
    this.decorations.clear();
    this.entries = [];
  }

  private buildEntries(): AccessKeyEntry[] {
    const used = new Set<string>();
    const labels = new Set<string>();
    const entries: AccessKeyEntry[] = [];
    const candidates = Array.from(this.root.querySelectorAll<HTMLElement>('button,input,select'));
    // Reserve intuitive letters for modal actions before long lists of settings
    // consume the alphabet.
    const ordered = [
      ...candidates.filter((target) => target.instanceOf(HTMLButtonElement)),
      ...candidates.filter((target) => !target.instanceOf(HTMLButtonElement)),
    ];

    for (const target of ordered) {
      if (!this.isEligible(target)) continue;
      const label = this.labelFor(target);
      if (!label) continue;
      const text = (label.textContent ?? '').replace(/\s+/gu, ' ').trim();
      if (!text) continue;
      const normalized = text.toLocaleLowerCase('en-US');
      if (labels.has(normalized)) continue;
      const key = selectAccessKey(text, used);
      if (!key || !this.decorate(label, key)) continue;
      used.add(key);
      labels.add(normalized);
      target.setAttribute('aria-keyshortcuts', `Alt+${key.toUpperCase()}`);
      entries.push({ key, label, target });
    }
    return entries;
  }

  private isEligible(target: HTMLElement): boolean {
    if (target.hasAttribute('disabled') || target.getAttribute('aria-disabled') === 'true') return false;
    if (target.getAttribute('aria-hidden') === 'true') return false;
    if (target.closest('.qhf-offline-list,.prompt-results,.suggestion-item,[data-qhf-no-access-key]')) return false;
    if (target.closest('.setting-item')?.classList.contains('is-disabled')) return false;
    if (
      target.instanceOf(HTMLInputElement) &&
      ['hidden', 'file', 'range', 'color', 'date', 'datetime-local', 'month', 'week', 'time'].includes(target.type)
    ) {
      return false;
    }
    const box =
      target.instanceOf(HTMLInputElement) && (target.type === 'checkbox' || target.type === 'radio')
        ? target.closest('.checkbox-container') ?? target
        : target;
    const rect = box.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = this.ownerWindow.getComputedStyle(box);
    return style.display !== 'none' && style.visibility !== 'hidden';
  }

  private labelFor(target: HTMLElement): HTMLElement | undefined {
    if (target.matches('button')) return target;
    const settingName = target.closest('.setting-item')?.querySelector<HTMLElement>('.setting-item-name');
    if (settingName) return settingName;
    if (target.instanceOf(HTMLInputElement) || target.instanceOf(HTMLSelectElement)) {
      const label = target.closest('label');
      if (label) return label;
    }
    const previous = target.previousElementSibling;
    if (previous?.instanceOf(HTMLElement) && (previous.textContent ?? '').trim() && !previous.matches('button,input,select')) {
      return previous;
    }
    return undefined;
  }

  private decorate(label: HTMLElement, key: string): boolean {
    const walker = this.root.ownerDocument.createTreeWalker(label, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      if (!node.parentElement?.closest('svg')) {
        const text = node.nodeValue ?? '';
        const index = text.toLocaleLowerCase('en-US').indexOf(key);
        if (index >= 0) {
          const parent = node.parentNode;
          if (!parent) return false;
          const decoration = createSpan({ cls: 'qhf-access-key-letter' });
          decoration.textContent = text.slice(index, index + 1);
          node.nodeValue = text.slice(0, index);
          parent.insertBefore(decoration, node.nextSibling);
          const rest = text.slice(index + 1);
          if (rest) parent.insertBefore(this.root.ownerDocument.createTextNode(rest), decoration.nextSibling);
          this.decorations.add(decoration);
          return true;
        }
      }
      node = walker.nextNode();
    }
    return false;
  }

  private activate(target: HTMLElement): void {
    target.focus({ preventScroll: true });
    if (target.instanceOf(HTMLSelectElement)) {
      this.openSelect(target);
      return;
    }
    if (
      target.instanceOf(HTMLButtonElement) ||
      (target.instanceOf(HTMLInputElement) && (target.type === 'checkbox' || target.type === 'radio'))
    ) {
      target.click();
      return;
    }
    if (target.instanceOf(HTMLInputElement) && target.type !== 'checkbox' && target.type !== 'radio') {
      target.select();
    }
  }

  /**
   * Expand the select into a floating listbox instead of opening the platform
   * picker. Native pickers consume Ctrl/Alt+J/K before the page sees them.
   */
  private openSelect(select: HTMLSelectElement): void {
    if (this.expandedSelect?.select === select) {
      select.focus({ preventScroll: true });
      return;
    }
    this.closeSelect();
    const size = select.getAttribute('size');
    const style = select.getAttribute('style');
    const hadClass = select.hasClass('qhf-select-expanded');
    const rect = select.getBoundingClientRect();
    const rows = Math.min(Math.max(select.options.length, 2), 12);
    const estimatedHeight = rows * 24 + 12;
    const top = this.ownerWindow.innerHeight - rect.bottom >= estimatedHeight
      ? rect.bottom
      : Math.max(8, rect.top - estimatedHeight);

    select.addClass('qhf-select-expanded');
    select.setAttribute('size', String(rows));
    select.style.position = 'fixed';
    select.style.left = `${Math.max(8, rect.left)}px`;
    select.style.top = `${top}px`;
    select.style.width = `${Math.max(rect.width, 200)}px`;
    select.style.zIndex = '1000';

    const onPointerDown = (event: PointerEvent): void => {
      if (!event.composedPath().includes(select)) this.closeSelect();
    };
    const onKeydown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' || event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        this.closeSelect();
      }
    };
    const onBlur = (): void => this.closeSelect();
    this.root.ownerDocument.addEventListener('pointerdown', onPointerDown, true);
    select.addEventListener('keydown', onKeydown, true);
    select.addEventListener('blur', onBlur);
    this.expandedSelect = {
      select,
      size,
      style,
      hadClass,
      cleanup: () => {
        this.root.ownerDocument.removeEventListener('pointerdown', onPointerDown, true);
        select.removeEventListener('keydown', onKeydown, true);
        select.removeEventListener('blur', onBlur);
      },
    };
    select.focus({ preventScroll: true });
  }

  private closeSelect(): void {
    const state = this.expandedSelect;
    if (!state) return;
    this.expandedSelect = undefined;
    state.cleanup();
    const { select } = state;
    if (!state.hadClass) select.removeClass('qhf-select-expanded');
    if (state.size === null) select.removeAttribute('size');
    else select.setAttribute('size', state.size);
    if (state.style === null) select.removeAttribute('style');
    else select.setAttribute('style', state.style);
  }
}
