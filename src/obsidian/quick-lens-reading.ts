import type { MarkdownPostProcessorContext, MarkdownSectionInformation } from 'obsidian';
import type { CollectionDefinition } from '../domain/models';
import type { ReferenceMatcherConfig } from '../core/reference-matcher';
import { scanSelectedReferences, selectedReferenceIdentity, type ScannedReferenceToken } from '../parsing/selection-references';
import {
  isQuickLensActive,
  quickLensEffectiveAction,
  quickLensHighlightAppearance,
  quickLensSegmentSpans,
  quickLensTooltip,
  type QuickLensSegmentSpan,
  type QuickLensAction,
  type QuickLensEventModifiers,
} from '../core/quick-lens';
import { setQuickLensLoading, type QuickLensHost } from './quick-lens-extension';

/** Optional source location of a clicked rendered reference, used to insert below the exact occurrence. */
export interface ReadingLookupLocation {
  occurrence?: number;
  line?: number;
  offset?: number;
}

interface ReadingSectionInfo {
  text: string;
  lineStart: number;
  lineEnd: number;
}

interface PendingReadingRoot {
  sourcePath: string | undefined;
  section: ReadingSectionInfo | undefined;
}

interface ReadingSpanEntry {
  span: HTMLSpanElement;
  token: ScannedReferenceToken;
  sourcePath: string | undefined;
  occurrence: number;
}

interface ReadingRootState {
  root: HTMLElement;
  sourcePath: string | undefined;
  section: ReadingSectionInfo | undefined;
  entries: ReadingSpanEntry[];
  occurrenceCounts: Map<string, number>;
  decorated: boolean;
  appearanceStale: boolean;
  contentStale: boolean;
  matcher: ReferenceMatcherConfig | undefined;
  collections: readonly CollectionDefinition[] | undefined;
}

interface ReadingSpanTarget {
  token: ScannedReferenceToken;
  sourcePath: string | undefined;
  occurrence: number;
  state: ReadingRootState;
}

function tokenLookupKey(token: ScannedReferenceToken): string {
  return `${token.raw}\u0000${token.references.map(selectedReferenceIdentity).join('\u0000')}`;
}

interface ReadingTextSegment {
  node: Text;
  start: number;
  end: number;
}

interface ReadingTextRun {
  text: string;
  segments: ReadingTextSegment[];
}

const READING_BLOCK_ELEMENTS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'CAPTION', 'DD', 'DETAILS', 'DIALOG', 'DIV', 'DL', 'DT',
  'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HGROUP',
  'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'SUMMARY', 'TABLE', 'TBODY', 'TD', 'TFOOT', 'TH',
  'THEAD', 'TR', 'UL',
]);

function isReadingPreviewRoot(el: HTMLElement): boolean {
  if (el.closest('.qhf-preview-rendered, .qhf-aio-view, .qhf-quick-lens-hover, .modal')) return false;
  return Boolean(el.closest('.markdown-preview-view, .markdown-source-view, .markdown-embed, .callout, .cm-embed-block'));
}

/** Decorates rendered reading-view text with Quick Lens spans and handles activation/clicks. */
class QuickLensReadingManager {
  private readonly roots = new Map<HTMLElement, ReadingRootState>();
  private readonly spanTargets = new WeakMap<HTMLElement, ReadingSpanTarget>();
  private readonly documents = new Map<Document, ReadingDocumentBinding>();
  private readonly pendingRoots = new Map<HTMLElement, PendingReadingRoot>();
  private readonly pendingObservers = new Map<Document, MutationObserver>();
  private readonly pendingCleanupTimers = new Map<Document, number>();
  private readonly rootObservers = new Map<Document, MutationObserver>();
  private readonly unsubscribe: () => void;

  constructor(readonly host: QuickLensHost) {
    this.unsubscribe = host.subscribe(() => this.refreshAll());
  }

  process(el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
    this.scan(el, ctx.sourcePath, this.readSectionInfo(el, ctx));
  }

  private readSectionInfo(el: HTMLElement, ctx: MarkdownPostProcessorContext): ReadingSectionInfo | undefined {
    try {
      const info: MarkdownSectionInformation | null = ctx.getSectionInfo(el);
      if (!info || typeof info.text !== 'string') return undefined;
      return { text: info.text, lineStart: info.lineStart, lineEnd: info.lineEnd };
    } catch { return undefined; }
  }

  scan(el: HTMLElement, sourcePath: string | undefined, section?: ReadingSectionInfo): void {
    // Markdown post processors receive detached elements in Reading view. Wait
    // until Obsidian inserts the element so nearest preview-container checks work.
    if (!el.isConnected) {
      this.pendingRoots.set(el, { sourcePath, section });
      this.observePending(el.ownerDocument);
      return;
    }
    this.untrackPending(el);
    if (!isReadingPreviewRoot(el)) return;
    this.registerRoot(el, sourcePath, section);
  }

  private registerRoot(el: HTMLElement, sourcePath: string | undefined, section?: ReadingSectionInfo): void {
    const binding = this.ensureBinding(el.ownerDocument);
    this.observeRootChanges(el.ownerDocument);
    let state = this.roots.get(el);
    if (state) {
      this.restoreEntries(state);
      if (section) state.section = section;
    } else {
      state = { root: el, sourcePath, section, entries: [], occurrenceCounts: new Map(), decorated: false, appearanceStale: false, contentStale: false, matcher: undefined, collections: undefined };
      this.roots.set(el, state);
    }
    state.sourcePath = sourcePath;
    this.reclaimNestedEntries(state);
    // Reading render stays O(1) until Quick Lens is actually active. Decoration
    // is built on first activation and reused (hidden) for later activations.
    binding.syncActive();
    if (binding.isActive()) this.ensureDecorated(state, this.host.getConfig());
  }

  /** Move highlighting ownership when a nested rendered root (callout/embed) registers. */
  private reclaimNestedEntries(state: ReadingRootState): void {
    const parents = new Set<Node>();
    for (const owner of this.roots.values()) {
      if (owner === state || owner.root.ownerDocument !== state.root.ownerDocument || !owner.root.contains(state.root)) continue;
      const keep: ReadingSpanEntry[] = [];
      for (const entry of owner.entries) {
        if (!state.root.contains(entry.span)) { keep.push(entry); continue; }
        this.spanTargets.delete(entry.span);
        const parent = entry.span.parentNode;
        if (!parent) continue;
        parent.replaceChild(entry.span.ownerDocument.createTextNode(entry.span.textContent ?? ''), entry.span);
        parents.add(parent);
      }
      owner.entries = keep;
      owner.occurrenceCounts.clear();
      for (const entry of keep) {
        const key = tokenLookupKey(entry.token);
        const next = owner.occurrenceCounts.get(key) ?? 0;
        if (entry.occurrence + 1 > next) owner.occurrenceCounts.set(key, entry.occurrence + 1);
      }
    }
    for (const parent of parents) parent.normalize();
    state.entries = [];
    state.occurrenceCounts.clear();
    state.decorated = false;
  }

  private observeRootChanges(document: Document): void {
    if (this.rootObservers.has(document)) return;
    const observer = new MutationObserver(records => this.handleRootMutations(document, records));
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    this.rootObservers.set(document, observer);
  }

  private rootForNode(node: Node, document: Document): ReadingRootState | undefined {
    const element = node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement;
    if (!element) return undefined;
    let best: ReadingRootState | undefined;
    for (const state of this.roots.values()) {
      if (state.root.ownerDocument !== document || !state.root.isConnected || !state.root.contains(element)) continue;
      if (!best || best.root.contains(state.root)) best = state;
    }
    return best;
  }

  private handleRootMutations(document: Document, records: readonly MutationRecord[]): void {
    this.pruneDisconnectedRoots();
    const config = this.host.getConfig();
    if (!config.enabled) return;
    const active = this.documents.get(document)?.isActive() === true;
    const scanContainer = (state: ReadingRootState, container: Node): void => {
      if (!active) { state.contentStale = true; return; }
      if (!state.decorated || state.matcher !== config.matcher || state.collections !== config.collections) {
        state.contentStale = true;
        this.ensureDecorated(state, config);
        return;
      }
      this.decorateContainer(state, config, container);
    };
    for (const record of records) {
      if (record.type === 'characterData') {
        const target = record.target;
        if (target.parentElement?.closest('.qhf-quick-lens-reading-span, .qhf-quick-lens-highlight')) continue;
        const state = this.rootForNode(target, document);
        if (!state) continue;
        const container = target.parentElement && state.root.contains(target.parentElement) ? target.parentElement : target;
        scanContainer(state, container);
        continue;
      }
      if (record.type !== 'childList') continue;
      const target = record.target;
      const targetElement = target.nodeType === Node.ELEMENT_NODE ? target as Element : document.body;
      if (targetElement?.closest('.qhf-quick-lens-reading-span, .qhf-quick-lens-highlight')) continue;
      const added = Array.from(record.addedNodes).filter(node =>
        node.nodeType !== Node.ELEMENT_NODE
        || (!(node as Element).classList.contains('qhf-quick-lens-reading-span') && !(node as Element).classList.contains('qhf-quick-lens-highlight')));
      if (!added.length) continue;
      const owner = (targetElement && targetElement !== document.body ? this.rootForNode(targetElement, document) : undefined)
        ?? this.rootForNode(added[0]!, document);
      if (!owner) continue;
      const container = targetElement && targetElement !== document.body && owner.root.contains(targetElement) ? targetElement : added[0]!;
      scanContainer(owner, container);
    }
  }

  private observePending(document: Document): void {
    if (this.pendingObservers.has(document)) return;
    const observer = new MutationObserver(() => this.flushPending(document));
    observer.observe(document.documentElement, { childList: true, subtree: true });
    this.pendingObservers.set(document, observer);
    const win = document.defaultView ?? window;
    const timer = win.setTimeout(() => {
      this.pendingCleanupTimers.delete(document);
      this.flushPending(document, true);
    }, 5_000);
    this.pendingCleanupTimers.set(document, timer);
  }

  private flushPending(document: Document, dropDisconnected = false): void {
    for (const [el, pending] of [...this.pendingRoots]) {
      if (el.ownerDocument !== document) continue;
      if (!el.isConnected) {
        if (dropDisconnected) this.pendingRoots.delete(el);
        continue;
      }
      this.pendingRoots.delete(el);
      if (isReadingPreviewRoot(el)) this.registerRoot(el, pending.sourcePath, pending.section);
    }
    let hasPending = false;
    for (const el of this.pendingRoots.keys()) {
      if (el.ownerDocument === document) { hasPending = true; break; }
    }
    if (!hasPending) {
      this.stopPendingObserver(document);
      this.releaseDocumentIfUnused(document);
    }
  }

  private untrackPending(el: HTMLElement): void {
    if (!this.pendingRoots.delete(el)) return;
    const document = el.ownerDocument;
    let hasPending = false;
    for (const pending of this.pendingRoots.keys()) {
      if (pending.ownerDocument === document) { hasPending = true; break; }
    }
    if (!hasPending) this.stopPendingObserver(document);
  }

  private stopPendingObserver(document: Document): void {
    const observer = this.pendingObservers.get(document);
    if (observer) {
      observer.disconnect();
      this.pendingObservers.delete(document);
    }
    const timer = this.pendingCleanupTimers.get(document);
    if (timer !== undefined) {
      (document.defaultView ?? window).clearTimeout(timer);
      this.pendingCleanupTimers.delete(document);
    }
  }

  getSpanTarget(span: HTMLElement): ReadingSpanTarget | undefined {
    return this.spanTargets.get(span);
  }

  getLookupLocation(span: HTMLElement): ReadingLookupLocation | undefined {
    const target = this.spanTargets.get(span);
    if (!target) return undefined;
    const location: ReadingLookupLocation = { occurrence: target.occurrence };
    const section = target.state.section;
    if (!section) return location;
    const config = this.host.getConfig();
    const key = tokenLookupKey(target.token);
    const lines = section.text.split(/\r?\n/u);
    const first = Math.max(0, section.lineStart);
    const last = Math.min(lines.length - 1, section.lineEnd);
    let seen = -1;
    for (let lineIndex = first; lineIndex <= last; lineIndex++) {
      const text = lines[lineIndex] ?? '';
      if (!text.includes(':')) continue;
      for (const candidate of scanSelectedReferences(text, config.collections, config.matcher)) {
        if (tokenLookupKey(candidate) !== key) continue;
        seen++;
        if (seen === target.occurrence) {
          location.line = lineIndex;
          location.offset = candidate.start;
          return location;
        }
      }
    }
    return location;
  }

  refreshAll(): void {
    const config = this.host.getConfig();
    const staleDocuments = new Set<Document>();
    for (const [root, state] of [...this.roots]) {
      if (!root.isConnected) {
        this.roots.delete(root);
        state.entries = [];
        state.occurrenceCounts.clear();
        staleDocuments.add(root.ownerDocument);
        continue;
      }
      if (!config.enabled) {
        if (state.decorated) this.restoreEntries(state);
        continue;
      }
      if (!state.decorated) continue;
      if (state.matcher !== config.matcher || state.collections !== config.collections) {
        this.restoreEntries(state);
        continue;
      }
      if (this.documents.get(root.ownerDocument)?.isActive() === true) this.updateEntries(state, config);
      else state.appearanceStale = true;
    }
    for (const document of staleDocuments) this.releaseDocumentIfUnused(document);
    for (const binding of this.documents.values()) binding.syncActive();
    for (const [document, binding] of this.documents) {
      if (binding.isActive()) this.activateDocument(document, config);
    }
  }

  private pruneDisconnectedRoots(): void {
    const staleDocuments = new Set<Document>();
    for (const [root, state] of [...this.roots]) {
      if (root.isConnected) continue;
      this.roots.delete(root);
      state.entries = [];
      state.occurrenceCounts.clear();
      staleDocuments.add(root.ownerDocument);
    }
    for (const document of staleDocuments) this.releaseDocumentIfUnused(document);
  }

  private releaseDocumentIfUnused(document: Document): void {
    for (const state of this.roots.values()) {
      if (state.root.ownerDocument === document) return;
    }
    for (const root of this.pendingRoots.keys()) {
      if (root.ownerDocument === document) return;
    }
    this.stopPendingObserver(document);
    const rootObserver = this.rootObservers.get(document);
    if (rootObserver) {
      rootObserver.disconnect();
      this.rootObservers.delete(document);
    }
    const binding = this.documents.get(document);
    if (binding) {
      this.documents.delete(document);
      binding.dispose();
    }
  }

  /** Release all reading-view hooks for a document when its window closes. */
  releaseDocument(document: Document): void {
    for (const root of [...this.roots.keys()]) {
      if (root.ownerDocument === document) this.roots.delete(root);
    }
    for (const root of [...this.pendingRoots.keys()]) {
      if (root.ownerDocument === document) this.pendingRoots.delete(root);
    }
    this.stopPendingObserver(document);
    const rootObserver = this.rootObservers.get(document);
    if (rootObserver) {
      rootObserver.disconnect();
      this.rootObservers.delete(document);
    }
    const binding = this.documents.get(document);
    if (binding) {
      this.documents.delete(document);
      binding.dispose();
    }
  }

  activateDocument(document: Document, config: QuickLensHostConfig): void {
    if (!config.enabled) return;
    for (const state of this.roots.values()) {
      if (!state.root.isConnected || state.root.ownerDocument !== document) continue;
      this.ensureDecorated(state, config);
    }
  }

  dispose(): void {
    this.unsubscribe();
    for (const state of this.roots.values()) this.restoreEntries(state);
    this.roots.clear();
    for (const observer of this.pendingObservers.values()) observer.disconnect();
    this.pendingObservers.clear();
    for (const observer of this.rootObservers.values()) observer.disconnect();
    this.rootObservers.clear();
    for (const [document, timer] of this.pendingCleanupTimers) (document.defaultView ?? window).clearTimeout(timer);
    this.pendingCleanupTimers.clear();
    this.pendingRoots.clear();
    for (const binding of [...this.documents.values()]) binding.dispose();
    this.documents.clear();
  }

  private ensureBinding(document: Document): ReadingDocumentBinding {
    let binding = this.documents.get(document);
    if (!binding) {
      binding = new ReadingDocumentBinding(this, document);
      this.documents.set(document, binding);
    }
    return binding;
  }

  private ensureDecorated(state: ReadingRootState, config: QuickLensHostConfig): void {
    if (!config.enabled) return;
    if (!state.decorated || state.matcher !== config.matcher || state.collections !== config.collections) {
      if (state.decorated) this.restoreEntries(state);
      this.decorateEntries(state, config);
      return;
    }
    if (state.contentStale) {
      this.decorateContainer(state, config, state.root);
      state.contentStale = false;
    }
    if (state.appearanceStale) this.updateEntries(state, config);
  }

  private isSkippedElement(element: Element): boolean {
    const tag = element.tagName;
    if (tag === 'A') return !this.isReferenceLikeAnchor(element);
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA' || tag === 'INPUT'
      || tag === 'SELECT' || tag === 'BUTTON' || tag === 'SVG' || tag === 'MJX-CONTAINER' || tag === 'MJX-MATH') return true;
    const classes = element.classList;
    return classes.contains('qhf-quick-lens-highlight') || classes.contains('qhf-quick-lens-reading-span')
      || classes.contains('math') || classes.contains('mjx-container');
  }

  private isReferenceLikeAnchor(element: Element): boolean {
    const text = (element.textContent ?? '').trim();
    if (!text || !text.includes(':')) return false;
    const lowerText = text.toLowerCase();
    for (const attribute of ['href', 'data-href']) {
      const value = element.getAttribute(attribute)?.trim();
      if (!value) continue;
      if (value.toLowerCase() === lowerText) return true;
      try {
        const decoded = decodeURIComponent(value).toLowerCase();
        if (decoded === lowerText) return true;
      } catch { /* keep the raw comparison */ }
    }
    return false;
  }

  private collectTextRuns(root: Node): ReadingTextRun[] {
    const runs: ReadingTextRun[] = [];
    let pending: Text[] = [];
    const flush = (): void => {
      if (!pending.length) return;
      const segments: ReadingTextSegment[] = [];
      let text = '';
      for (const node of pending) {
        const value = node.nodeValue ?? '';
        if (!value) continue;
        const start = text.length;
        text += value;
        segments.push({ node, start, end: text.length });
      }
      if (segments.length) runs.push({ text, segments });
      pending = [];
    };
    const visit = (node: Node): void => {
      if (node.nodeType === Node.TEXT_NODE) {
        if (node.nodeValue) pending.push(node as Text);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const element = node as Element;
      const tag = element.tagName;
      if (this.isSkippedElement(element)) {
        flush();
        return;
      }
      if (tag === 'BR' || tag === 'IMG') {
        flush();
        return;
      }
      if (READING_BLOCK_ELEMENTS.has(tag)) {
        flush();
        for (let child = element.firstChild; child; child = child.nextSibling) visit(child);
        flush();
        return;
      }
      for (let child = element.firstChild; child; child = child.nextSibling) visit(child);
    };
    visit(root);
    flush();
    return runs;
  }

  private decorateEntries(state: ReadingRootState, config: QuickLensHostConfig): void {
    state.decorated = true;
    state.appearanceStale = false;
    state.contentStale = false;
    state.matcher = config.matcher;
    state.collections = config.collections;
    state.entries = [];
    state.occurrenceCounts.clear();
    this.decorateContainer(state, config, state.root);
  }

  private decorateContainer(state: ReadingRootState, config: QuickLensHostConfig, container: Node): void {
    const action = quickLensEffectiveAction(config.modifier, config.action);
    for (const run of this.collectTextRuns(container)) {
      if (!run.text.includes(':')) continue;
      const pieces = quickLensSegmentSpans(
        run.segments.map(segment => segment.node.nodeValue ?? ''),
        config.collections,
        config.matcher,
      );
      if (!pieces.length) continue;
      const ordinals = new Map<ScannedReferenceToken, number>();
      for (const piece of pieces) {
        if (ordinals.has(piece.token)) continue;
        const key = tokenLookupKey(piece.token);
        const occurrence = state.occurrenceCounts.get(key) ?? 0;
        state.occurrenceCounts.set(key, occurrence + 1);
        ordinals.set(piece.token, occurrence);
      }
      const bySegment = new Map<number, QuickLensSegmentSpan[]>();
      for (const piece of pieces) {
        const list = bySegment.get(piece.segmentIndex);
        if (list) list.push(piece);
        else bySegment.set(piece.segmentIndex, [piece]);
      }
      for (const [segmentIndex, segmentPieces] of bySegment) {
        const segment = run.segments[segmentIndex];
        if (segment) this.decorateTextNode(segment.node, segmentPieces, state, config, action, ordinals);
      }
    }
  }

  private decorateTextNode(
    textNode: Text,
    pieces: readonly QuickLensSegmentSpan[],
    state: ReadingRootState,
    config: QuickLensHostConfig,
    action: QuickLensAction,
    ordinals: ReadonlyMap<ScannedReferenceToken, number>,
  ): void {
    const text = textNode.nodeValue;
    if (!text || !pieces.length || !textNode.parentNode || !state.root.contains(textNode)) return;
    const document = state.root.ownerDocument;
    const fragment = createFragment();
    let cursor = 0;
    let wrapped = false;
    for (const piece of pieces) {
      const start = Math.max(cursor, Math.min(text.length, piece.start));
      const end = Math.min(text.length, Math.max(start, piece.end));
      if (start > cursor) fragment.append(document.createTextNode(text.slice(cursor, start)));
      if (end <= start) continue;
      const span = createSpan();
      const occurrence = ordinals.get(piece.token) ?? 0;
      const entry: ReadingSpanEntry = { span, token: piece.token, sourcePath: state.sourcePath, occurrence };
      this.applyEntryAppearance(entry, config, action);
      span.textContent = text.slice(start, end);
      fragment.append(span);
      state.entries.push(entry);
      this.spanTargets.set(span, { token: piece.token, sourcePath: state.sourcePath, occurrence, state });
      cursor = end;
      wrapped = true;
    }
    if (!wrapped) return;
    if (cursor < text.length) fragment.append(document.createTextNode(text.slice(cursor)));
    textNode.parentNode?.replaceChild(fragment, textNode);
  }

  private updateEntries(state: ReadingRootState, config: QuickLensHostConfig): void {
    const action = quickLensEffectiveAction(config.modifier, config.action);
    for (const entry of state.entries) {
      if (entry.span.isConnected) this.applyEntryAppearance(entry, config, action);
    }
    state.matcher = config.matcher;
    state.collections = config.collections;
    state.appearanceStale = false;
  }

  private applyEntryAppearance(entry: ReadingSpanEntry, config: QuickLensHostConfig, action: QuickLensAction): void {
    const tooltip = quickLensTooltip(entry.token.references, action, config.matcher, config.collections);
    const appearance = quickLensHighlightAppearance(config.style, tooltip);
    entry.span.className = `${appearance.className} qhf-quick-lens-reading-span`;
    const title = config.hoverPreview ? undefined : appearance.attributes.title;
    if (title === undefined) entry.span.removeAttribute('title');
    else entry.span.setAttribute('title', title);
    const style = appearance.attributes.style;
    if (style === undefined) entry.span.removeAttribute('style');
    else entry.span.setAttribute('style', style);
  }

  private restoreEntries(state: ReadingRootState): void {
    const parents = new Set<Node>();
    for (const entry of state.entries) {
      this.spanTargets.delete(entry.span);
      const parent = entry.span.parentNode;
      if (!parent || !entry.span.isConnected) continue;
      parent.replaceChild(entry.span.ownerDocument.createTextNode(entry.span.textContent ?? ''), entry.span);
      parents.add(parent);
    }
    for (const parent of parents) parent.normalize();
    state.entries = [];
    state.occurrenceCounts.clear();
    state.decorated = false;
    state.appearanceStale = false;
    state.contentStale = false;
  }
}

type QuickLensHostConfig = ReturnType<QuickLensHost['getConfig']>;

class ReadingDocumentBinding {
  private readonly modifiers: Required<QuickLensEventModifiers> = { ctrlKey: false, altKey: false, metaKey: false };
  private hoveredSpan: HTMLElement | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private readonly window: Window;
  private readonly keyTarget: Window | Document;
  private active = false;
  private readonly onKeyDown: (event: KeyboardEvent) => void;
  private readonly onKeyUp: (event: KeyboardEvent) => void;
  private readonly onBlur: () => void;
  private readonly onMouseMove: (event: MouseEvent) => void;
  private readonly onDocumentMouseLeave: () => void;
  private readonly onDocumentMouseOver: (event: MouseEvent) => void;
  private readonly onDocumentMouseOut: (event: MouseEvent) => void;
  private readonly onMouseDown: (event: MouseEvent) => void;
  private readonly onContextMenu: (event: MouseEvent) => void;
  private readonly onPageHide: () => void;

  constructor(private readonly manager: QuickLensReadingManager, private readonly document: Document) {
    this.window = document.defaultView ?? window;
    this.keyTarget = this.window;
    this.onPageHide = () => this.manager.releaseDocument(this.document);
    this.onKeyDown = event => this.updateModifiersFromKey(event, true);
    this.onKeyUp = event => this.updateModifiersFromKey(event, false);
    this.onBlur = () => {
      const changed = this.modifiers.ctrlKey || this.modifiers.altKey || this.modifiers.metaKey;
      this.modifiers.ctrlKey = false;
      this.modifiers.altKey = false;
      this.modifiers.metaKey = false;
      if (changed) this.syncActive();
    };
    this.onMouseMove = event => {
      this.lastPointerX = event.clientX;
      this.lastPointerY = event.clientY;
      this.updateModifiersFromMouse(event);
    };
    this.onDocumentMouseLeave = () => this.endHover();
    this.onDocumentMouseOver = event => this.handleDocumentMouseOver(event);
    this.onDocumentMouseOut = event => this.handleDocumentMouseOut(event);
    this.onMouseDown = event => this.handleMouseDown(event);
    this.onContextMenu = event => this.handleContextMenu(event);
    this.keyTarget.addEventListener('keydown', this.onKeyDown as EventListener, true);
    this.keyTarget.addEventListener('keyup', this.onKeyUp as EventListener, true);
    this.keyTarget.addEventListener('blur', this.onBlur);
    this.window.addEventListener('pagehide', this.onPageHide);
    document.addEventListener('mousemove', this.onMouseMove, true);
    document.addEventListener('mousedown', this.onMouseDown, true);
    document.addEventListener('contextmenu', this.onContextMenu, true);
    document.addEventListener('mouseover', this.onDocumentMouseOver, true);
    document.addEventListener('mouseout', this.onDocumentMouseOut, true);
    document.documentElement.addEventListener('mouseleave', this.onDocumentMouseLeave);
  }

  isActive(): boolean {
    return this.active;
  }

  syncActive(): void {
    const config = this.manager.host.getConfig();
    const active = config.enabled && isQuickLensActive(config.modifier, this.modifiers, config.toggled);
    if (active && !this.active) {
      this.active = true;
      this.manager.activateDocument(this.document, config);
      this.manager.host.onActiveChange(this, true);
      this.syncHoverAtPointer(config);
    } else if (!active && this.active) {
      this.endHover();
      this.active = false;
      this.manager.host.onActiveChange(this, false);
    } else if (active && config.hoverPreview && this.hoveredSpan?.isConnected) {
      const target = this.manager.getSpanTarget(this.hoveredSpan);
      if (target) this.manager.host.onHoverPreview?.(this.hoveredSpan, target.token.references);
    }
    this.document.body?.classList.toggle('qhf-quick-lens-reading-active', active);
  }

  dispose(): void {
    this.endHover();
    this.keyTarget.removeEventListener('keydown', this.onKeyDown as EventListener, true);
    this.keyTarget.removeEventListener('keyup', this.onKeyUp as EventListener, true);
    this.keyTarget.removeEventListener('blur', this.onBlur);
    this.window.removeEventListener('pagehide', this.onPageHide);
    this.document.removeEventListener('mousemove', this.onMouseMove, true);
    this.document.removeEventListener('mousedown', this.onMouseDown, true);
    this.document.removeEventListener('contextmenu', this.onContextMenu, true);
    this.document.removeEventListener('mouseover', this.onDocumentMouseOver, true);
    this.document.removeEventListener('mouseout', this.onDocumentMouseOut, true);
    this.document.documentElement.removeEventListener('mouseleave', this.onDocumentMouseLeave);
    this.document.body?.classList.remove('qhf-quick-lens-reading-active');
    if (this.active) {
      this.active = false;
      this.manager.host.onActiveChange(this, false);
    }
  }

  private readingSpanFromTarget(target: EventTarget | null): HTMLElement | null {
    const element = target && typeof (target as Element).closest === 'function'
      ? target as Element
      : (target as Node | null)?.parentElement ?? null;
    return element?.closest<HTMLElement>('.qhf-quick-lens-reading-span') ?? null;
  }

  private endHover(): void {
    if (!this.hoveredSpan) return;
    this.manager.host.onHoverPreviewEnd?.(this.hoveredSpan);
    this.hoveredSpan = null;
  }

  private handleDocumentMouseOver(event: MouseEvent): void {
    if (event.buttons !== 0) return;
    const span = this.readingSpanFromTarget(event.target);
    if (!span || span === this.hoveredSpan) return;
    if (this.hoveredSpan) this.manager.host.onHoverPreviewEnd?.(this.hoveredSpan);
    this.hoveredSpan = span;
    if (!this.active) return;
    const config = this.manager.host.getConfig();
    if (!config.enabled || !config.hoverPreview) return;
    const target = this.manager.getSpanTarget(span);
    if (target) this.manager.host.onHoverPreview?.(span, target.token.references);
  }

  private handleDocumentMouseOut(event: MouseEvent): void {
    if (!this.hoveredSpan) return;
    const related = event.relatedTarget;
    if (related && typeof (related as Node).nodeType === 'number' && this.hoveredSpan.contains(related as Node)) return;
    this.endHover();
  }

  private syncHoverAtPointer(config: QuickLensHostConfig): void {
    if (!this.active || !config.enabled || !config.hoverPreview) return;
    let span = this.readingSpanFromTarget(this.document.elementFromPoint(this.lastPointerX, this.lastPointerY));
    if (!span && this.hoveredSpan?.isConnected) span = this.hoveredSpan;
    if (!span) return;
    if (span !== this.hoveredSpan) {
      if (this.hoveredSpan) this.manager.host.onHoverPreviewEnd?.(this.hoveredSpan);
      this.hoveredSpan = span;
    }
    const target = this.manager.getSpanTarget(span);
    if (target) this.manager.host.onHoverPreview?.(span, target.token.references);
  }

  private updateModifiersFromKey(event: KeyboardEvent, down: boolean): void {
    let changed = false;
    if (event.key === 'Control') {
      if (this.modifiers.ctrlKey !== down) { this.modifiers.ctrlKey = down; changed = true; }
    } else if (event.key === 'Alt') {
      if (this.modifiers.altKey !== down) { this.modifiers.altKey = down; changed = true; }
    } else if (event.key === 'Meta') {
      if (this.modifiers.metaKey !== down) { this.modifiers.metaKey = down; changed = true; }
    }
    if (changed) this.syncActive();
  }

  private updateModifiersFromMouse(event: MouseEvent): void {
    const ctrl = Boolean(event.ctrlKey), alt = Boolean(event.altKey), meta = Boolean(event.metaKey);
    if (this.modifiers.ctrlKey === ctrl && this.modifiers.altKey === alt && this.modifiers.metaKey === meta) return;
    this.modifiers.ctrlKey = ctrl;
    this.modifiers.altKey = alt;
    this.modifiers.metaKey = meta;
    this.syncActive();
  }

  private highlightFromEvent(event: MouseEvent): HTMLElement | null {
    const target = event.target;
    const element = target && typeof (target as Element).closest === 'function'
      ? target as Element
      : (target as Node | null)?.parentElement ?? null;
    return element?.closest<HTMLElement>('.qhf-quick-lens-reading-span') ?? null;
  }

  private handleMouseDown(event: MouseEvent): void {
    if (event.button !== 0) return;
    const span = this.highlightFromEvent(event);
    if (!span) return;
    const target = this.manager.getSpanTarget(span);
    if (!target) return;
    const config = this.manager.host.getConfig();
    if (!config.enabled || !isQuickLensActive(config.modifier, this.modifiers, config.toggled)) return;
    type ReadingLookup = (
      sourcePath: string | undefined,
      token: ScannedReferenceToken,
      action: QuickLensAction,
      location?: ReadingLookupLocation,
    ) => void | Promise<void>;
    const lookup: ReadingLookup | undefined = this.manager.host.onReadingLookup;
    if (!lookup) return;
    event.preventDefault();
    event.stopPropagation();
    this.endHover();
    try { this.manager.host.onHoverPreviewEnd?.(span); } catch { /* hover cleanup must not block lookup */ }
    const action: QuickLensAction = quickLensEffectiveAction(config.modifier, config.action);
    const location = this.manager.getLookupLocation(span);
    setQuickLensLoading(this.document, true);
    try {
      void Promise.resolve(lookup(target.sourcePath, target.token, action, location))
        .finally(() => setQuickLensLoading(this.document, false));
    } catch {
      setQuickLensLoading(this.document, false);
    }
  }

  private handleContextMenu(event: MouseEvent): void {
    if (!this.active) return;
    const span = this.highlightFromEvent(event);
    if (!span || !this.manager.getSpanTarget(span)) return;
    event.preventDefault();
  }
}

export interface QuickLensReadingHandle {
  process: (el: HTMLElement, ctx: MarkdownPostProcessorContext) => void;
  dispose: () => void;
}

/** Registers Quick Lens highlighting and click handling for Obsidian Reading view. */
export function createQuickLensReading(host: QuickLensHost): QuickLensReadingHandle {
  const manager = new QuickLensReadingManager(host);
  return {
    process: (el, ctx) => manager.process(el, ctx),
    dispose: () => manager.dispose(),
  };
}
