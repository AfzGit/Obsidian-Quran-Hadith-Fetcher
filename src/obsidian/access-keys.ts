import { Platform, type Modal } from 'obsidian';
import { accessKeyLetter, isAccessKeyModifier, selectAccessKey } from '../core/access-keys';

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
    if (isAccessKeyModifier(event)) {
      if (this.visible || this.showTimer !== undefined) return;
      if (this.showDelay === 0) this.show();
      else {
        this.showTimer = window.setTimeout(() => {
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

  attach(): void {
    this.root.addEventListener('keydown', this.keydown, true);
    document.addEventListener('keyup', this.keyup, true);
    document.addEventListener('visibilitychange', this.hide);
    window.addEventListener('blur', this.hide);
  }

  destroy(): void {
    this.clear();
    this.root.removeEventListener('keydown', this.keydown, true);
    document.removeEventListener('keyup', this.keyup, true);
    document.removeEventListener('visibilitychange', this.hide);
    window.removeEventListener('blur', this.hide);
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
    window.clearTimeout(this.showTimer);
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
      parent.replaceChild(document.createTextNode(decoration.textContent ?? ''), decoration);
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
      ...candidates.filter((target) => target instanceof HTMLButtonElement),
      ...candidates.filter((target) => !(target instanceof HTMLButtonElement)),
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
      target instanceof HTMLInputElement &&
      ['hidden', 'file', 'range', 'color', 'date', 'datetime-local', 'month', 'week', 'time'].includes(target.type)
    ) {
      return false;
    }
    const box =
      target instanceof HTMLInputElement && (target.type === 'checkbox' || target.type === 'radio')
        ? target.closest('.checkbox-container') ?? target
        : target;
    const rect = box.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = window.getComputedStyle(box);
    return style.display !== 'none' && style.visibility !== 'hidden';
  }

  private labelFor(target: HTMLElement): HTMLElement | undefined {
    if (target.matches('button')) return target;
    const settingName = target.closest('.setting-item')?.querySelector<HTMLElement>('.setting-item-name');
    if (settingName) return settingName;
    if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement) {
      const label = target.closest('label');
      if (label) return label as HTMLElement;
    }
    const previous = target.previousElementSibling;
    if (previous instanceof HTMLElement && (previous.textContent ?? '').trim() && !previous.matches('button,input,select')) {
      return previous;
    }
    return undefined;
  }

  private decorate(label: HTMLElement, key: string): boolean {
    const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      if (!node.parentElement?.closest('svg')) {
        const text = node.nodeValue ?? '';
        const index = text.toLocaleLowerCase('en-US').indexOf(key);
        if (index >= 0) {
          const parent = node.parentNode;
          if (!parent) return false;
          const decoration = document.createElement('span');
          decoration.className = 'qhf-access-key-letter';
          decoration.textContent = text.slice(index, index + 1);
          node.nodeValue = text.slice(0, index);
          parent.insertBefore(decoration, node.nextSibling);
          const rest = text.slice(index + 1);
          if (rest) parent.insertBefore(document.createTextNode(rest), decoration.nextSibling);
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
    if (target instanceof HTMLSelectElement) {
      this.openSelect(target);
      return;
    }
    if (
      target instanceof HTMLButtonElement ||
      (target instanceof HTMLInputElement && (target.type === 'checkbox' || target.type === 'radio'))
    ) {
      target.click();
      return;
    }
    if (target instanceof HTMLInputElement && target.type !== 'checkbox' && target.type !== 'radio') {
      target.select();
    }
  }

  /**
   * Native select drop-downs do not open from focus alone. Prefer the explicit
   * picker API and fall back to a click for hosts that do not expose it yet.
   */
  private openSelect(select: HTMLSelectElement): void {
    const picker = select as HTMLSelectElement & { showPicker?: () => void };
    if (typeof picker.showPicker === 'function') {
      try {
        picker.showPicker();
        return;
      } catch {
        // Some hosts reject showPicker outside a trusted gesture; try a click.
      }
    }
    select.click();
  }
}
