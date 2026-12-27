import { Component, MarkdownRenderer, type App } from 'obsidian';
import type { SelectedReference } from '../parsing/selection-references';
import { setQuickLensLoading } from './quick-lens-extension';

const SHOW_DELAY_MS = 300;
const HIDE_DELAY_MS = 180;
const VIEWPORT_MARGIN = 8;
const ANCHOR_GAP = 6;

type QuickLensHoverFetcher = (references: readonly SelectedReference[], signal: AbortSignal) => Promise<readonly string[]>;

interface HoverTarget {
  anchor: HTMLElement;
  references: readonly SelectedReference[];
  shown: boolean;
}

/** Native-looking hover preview popover for recognized references. */
export class QuickLensHoverPreview {
  private current: HoverTarget | null = null;
  private showTimer: number | null = null;
  private hideTimer: number | null = null;
  private popoverEl: HTMLElement | null = null;
  private contentEl: HTMLElement | null = null;
  private renderComponent: Component | null = null;
  private fetchController: AbortController | null = null;
  private popoverHovered = false;
  private loadingDocument: Document | null = null;
  private loadingOwner: HoverTarget | null = null;
  private activeDocument: Document | null = null;
  private readonly onPopoverMouseEnter = (): void => {
    this.popoverHovered = true;
    this.clearHideTimer();
  };
  private readonly onPopoverMouseLeave = (): void => {
    this.popoverHovered = false;
    this.scheduleHide();
  };
  private readonly onDocumentKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || !this.current?.shown) return;
    event.preventDefault();
    event.stopPropagation();
    this.dismiss();
  };
  private readonly onDocumentMouseDown = (event: MouseEvent): void => {
    if (!this.current?.shown) return;
    const target = event.target;
    if (target && typeof (target as Node).nodeType === 'number' && this.popoverEl?.contains(target as Node)) return;
    this.dismiss();
  };
  private readonly onDocumentScroll = (event: Event): void => {
    if (!this.current?.shown) return;
    const target = event.target;
    if (target && typeof (target as Node).nodeType === 'number' && this.popoverEl?.contains(target as Node)) return;
    this.dismiss();
  };
  private readonly onWindowResize = (): void => {
    if (this.current?.shown) this.position();
  };

  constructor(private readonly app: App, private readonly fetchPreview: QuickLensHoverFetcher) {}

  schedule(anchor: HTMLElement, references: readonly SelectedReference[]): void {
    if (!anchor.isConnected || !references.length) return;
    if (this.current?.anchor === anchor) {
      this.clearHideTimer();
      if (!this.current.shown && this.showTimer === null) this.startShowTimer();
      return;
    }
    this.dismiss();
    this.current = { anchor, references, shown: false };
    this.popoverHovered = false;
    this.startShowTimer();
  }

  end(anchor: HTMLElement): void {
    if (this.current?.anchor !== anchor) return;
    if (this.showTimer !== null) {
      this.clearShowTimer();
      this.current = null;
      return;
    }
    if (!this.popoverHovered) this.scheduleHide();
  }

  dismiss(): void {
    this.clearShowTimer();
    this.clearHideTimer();
    this.clearLoading();
    this.fetchController?.abort();
    this.fetchController = null;
    this.renderComponent?.unload();
    this.renderComponent = null;
    this.current = null;
    this.popoverHovered = false;
    this.detachDocumentListeners();
    this.popoverEl?.remove();
    this.popoverEl = null;
    this.contentEl = null;
  }

  /** Cancel a hover preview that is still waiting to appear, e.g. when a click starts a lookup. */
  cancelPending(): void {
    if (this.showTimer !== null) {
      this.clearShowTimer();
      if (this.current && !this.current.shown) {
        this.current = null;
        this.popoverHovered = false;
      }
    }
  }

  /** Close any pending or visible hover preview before a lookup opens. */
  endHover(): void {
    this.dismiss();
  }

  dispose(): void {
    this.dismiss();
  }

  private startShowTimer(): void {
    const target = this.current;
    if (!target) return;
    this.showTimer = window.setTimeout(() => {
      this.showTimer = null;
      if (this.current === target) void this.show(target);
    }, SHOW_DELAY_MS);
  }

  private scheduleHide(): void {
    if (this.hideTimer !== null) return;
    this.hideTimer = window.setTimeout(() => {
      this.hideTimer = null;
      if (!this.popoverHovered) this.dismiss();
    }, HIDE_DELAY_MS);
  }

  private clearShowTimer(): void {
    if (this.showTimer === null) return;
    window.clearTimeout(this.showTimer);
    this.showTimer = null;
  }

  private clearHideTimer(): void {
    if (this.hideTimer === null) return;
    window.clearTimeout(this.hideTimer);
    this.hideTimer = null;
  }

  private async show(target: HoverTarget): Promise<void> {
    if (this.current !== target || !target.anchor.isConnected) {
      if (this.current === target) this.dismiss();
      return;
    }
    const doc = target.anchor.ownerDocument;
    this.createPopover(doc);
    const content = this.contentEl;
    const popover = this.popoverEl;
    if (!content || !popover) return;
    target.shown = true;
    this.renderComponent = new Component();
    this.renderComponent.load();
    content.replaceChildren();
    content.createDiv({ cls: 'qhf-quick-lens-hover-message', text: 'Loading preview…' });
    this.position();
    this.attachDocumentListeners(doc);

    const controller = new AbortController();
    this.fetchController = controller;
    this.startLoading(doc, target);
    try {
      const blocks = (await this.fetchPreview(target.references, controller.signal)).filter(markdown => markdown.trim().length > 0);
      if (this.current !== target || controller.signal.aborted || !this.contentEl) { this.clearLoading(target); return; }
      const component = this.renderComponent;
      if (!component) { this.clearLoading(target); return; }
      this.contentEl.replaceChildren();
      if (blocks.length) {
        for (const markdown of blocks) {
          if (this.current !== target || controller.signal.aborted || !this.contentEl) { this.clearLoading(target); return; }
          const blockEl = this.contentEl.createDiv({ cls: 'qhf-quick-lens-hover-block' });
          await MarkdownRenderer.render(this.app, markdown, blockEl, '', component);
        }
      } else {
        this.contentEl.createDiv({ cls: 'qhf-quick-lens-hover-message', text: 'No preview is available for this reference.' });
      }
      this.clearLoading(target);
      if (this.current !== target || controller.signal.aborted) return;
      this.position();
    } catch (error) {
      this.clearLoading(target);
      if (this.current !== target || controller.signal.aborted || !this.contentEl) return;
      this.contentEl.replaceChildren();
      this.contentEl.createDiv({
        cls: 'qhf-quick-lens-hover-message qhf-quick-lens-hover-error',
        text: error instanceof Error && error.message ? error.message : 'Could not load this reference preview.',
      });
      this.position();
    }
  }

  private startLoading(doc: Document, owner: HoverTarget): void {
    this.clearLoading();
    this.loadingDocument = doc;
    this.loadingOwner = owner;
    setQuickLensLoading(doc, true);
  }

  private clearLoading(owner?: HoverTarget): void {
    if (owner && this.loadingOwner !== owner) return;
    const doc = this.loadingDocument;
    this.loadingDocument = null;
    this.loadingOwner = null;
    if (doc) setQuickLensLoading(doc, false);
  }

  private createPopover(doc: Document): void {
    const popover = doc.body.createDiv({ cls: 'popover hover-popover qhf-quick-lens-hover' });
    const content = popover.createDiv({ cls: 'qhf-quick-lens-hover-content markdown-rendered' });
    popover.addEventListener('mouseenter', this.onPopoverMouseEnter);
    popover.addEventListener('mouseleave', this.onPopoverMouseLeave);
    this.popoverEl = popover;
    this.contentEl = content;
  }

  private position(): void {
    const target = this.current;
    const popover = this.popoverEl;
    if (!target?.shown || !popover) return;
    const anchorRect = target.anchor.getBoundingClientRect();
    const doc = target.anchor.ownerDocument;
    const win = doc.defaultView;
    const viewportWidth = win?.innerWidth ?? doc.documentElement.clientWidth;
    const viewportHeight = win?.innerHeight ?? doc.documentElement.clientHeight;
    const width = popover.offsetWidth;
    const height = popover.offsetHeight;
    let left = anchorRect.left;
    if (left + width > viewportWidth - VIEWPORT_MARGIN) left = viewportWidth - VIEWPORT_MARGIN - width;
    if (left < VIEWPORT_MARGIN) left = VIEWPORT_MARGIN;
    let top = anchorRect.bottom + ANCHOR_GAP;
    if (top + height > viewportHeight - VIEWPORT_MARGIN && anchorRect.top - ANCHOR_GAP - height >= VIEWPORT_MARGIN) {
      top = anchorRect.top - ANCHOR_GAP - height;
    }
    if (top + height > viewportHeight - VIEWPORT_MARGIN) top = Math.max(VIEWPORT_MARGIN, viewportHeight - VIEWPORT_MARGIN - height);
    if (top < VIEWPORT_MARGIN) top = VIEWPORT_MARGIN;
    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
  }

  private attachDocumentListeners(doc: Document): void {
    if (this.activeDocument === doc) return;
    this.detachDocumentListeners();
    this.activeDocument = doc;
    doc.addEventListener('keydown', this.onDocumentKeyDown, true);
    doc.addEventListener('mousedown', this.onDocumentMouseDown, true);
    doc.addEventListener('scroll', this.onDocumentScroll, true);
    doc.defaultView?.addEventListener('resize', this.onWindowResize);
  }

  private detachDocumentListeners(): void {
    const doc = this.activeDocument;
    if (!doc) return;
    doc.removeEventListener('keydown', this.onDocumentKeyDown, true);
    doc.removeEventListener('mousedown', this.onDocumentMouseDown, true);
    doc.removeEventListener('scroll', this.onDocumentScroll, true);
    doc.defaultView?.removeEventListener('resize', this.onWindowResize);
    this.activeDocument = null;
  }
}
