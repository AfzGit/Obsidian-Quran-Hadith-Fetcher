import { editorInfoField, type Editor } from 'obsidian';
import { StateEffect, type Range } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import type { CollectionDefinition } from '../domain/models';
import type { ReferenceMatcherConfig } from '../core/reference-matcher';
import type { ScannedReferenceToken } from '../parsing/selection-references';
import {
  isQuickLensActive,
  quickLensEffectiveAction,
  quickLensHighlightAppearance,
  quickLensSpanAt,
  quickLensSpansForLine,
  quickLensTooltip,
  type QuickLensAction,
  type QuickLensEventModifiers,
  type QuickLensModifier,
  type QuickLensStyle,
} from '../core/quick-lens';

export interface QuickLensConfig {
  enabled: boolean;
  matcher: ReferenceMatcherConfig;
  modifier: QuickLensModifier;
  action: QuickLensAction;
  style: QuickLensStyle;
  toggled: boolean;
  collections: readonly CollectionDefinition[];
}

export interface QuickLensHost {
  getConfig(): QuickLensConfig;
  onActiveChange(source: object, active: boolean): void;
  onLookup(editor: Editor, lineIndex: number, token: ScannedReferenceToken, action: QuickLensAction): void | Promise<void>;
  onReadingLookup?: (sourcePath: string | undefined, token: ScannedReferenceToken, action: QuickLensAction) => void | Promise<void>;
  subscribe(listener: () => void): () => void;
}

const refreshEffect = StateEffect.define<null>();
const loadingCounts = new WeakMap<Document, number>();

export function setQuickLensLoading(document: Document, active: boolean): void {
  const count = loadingCounts.get(document) ?? 0;
  const next = active ? count + 1 : Math.max(0, count - 1);
  if (next) loadingCounts.set(document, next);
  else loadingCounts.delete(document);
  document.body.classList.toggle('qhf-quick-lens-loading', next > 0);
}

class QuickLensPlugin {
  decorations: DecorationSet = Decoration.none;
  private active = false;
  private readonly modifiers: Required<QuickLensEventModifiers> = { ctrlKey: false, altKey: false, metaKey: false };
  private readonly unsubscribe: () => void;
  private readonly root: Window;
  private readonly onKeyDown: (event: KeyboardEvent) => void;
  private readonly onKeyUp: (event: KeyboardEvent) => void;
  private readonly onBlur: () => void;

  constructor(private readonly view: EditorView, private readonly host: QuickLensHost) {
    this.root = view.dom.ownerDocument.defaultView ?? window;
    this.unsubscribe = host.subscribe(() => this.refreshFromHost());
    this.onKeyDown = event => this.updateModifiersFromKey(event, true);
    this.onKeyUp = event => this.updateModifiersFromKey(event, false);
    this.onBlur = () => {
      const changed = this.modifiers.ctrlKey || this.modifiers.altKey || this.modifiers.metaKey;
      this.modifiers.ctrlKey = false; this.modifiers.altKey = false; this.modifiers.metaKey = false;
      if (changed) this.syncActive();
    };
    this.root.addEventListener('keydown', this.onKeyDown, true);
    this.root.addEventListener('keyup', this.onKeyUp, true);
    this.root.addEventListener('blur', this.onBlur);
    this.active = this.computeActive();
    if (this.active) this.host.onActiveChange(this, true);
    this.decorations = this.active ? this.buildDecorations() : Decoration.none;
  }

  destroy(): void {
    this.unsubscribe();
    this.root.removeEventListener('keydown', this.onKeyDown, true);
    this.root.removeEventListener('keyup', this.onKeyUp, true);
    this.root.removeEventListener('blur', this.onBlur);
    this.host.onActiveChange(this, false);
  }

  update(update: ViewUpdate): void {
    if (!this.active) {
      if (this.decorations !== Decoration.none) this.decorations = Decoration.none;
      return;
    }
    if (update.docChanged || update.viewportChanged || update.transactions.some(transaction => transaction.effects.some(effect => effect.is(refreshEffect)))) {
      this.decorations = this.buildDecorations();
    }
  }

  private computeActive(eventModifiers: QuickLensEventModifiers = this.modifiers): boolean {
    const config = this.host.getConfig();
    return config.enabled && isQuickLensActive(config.modifier, eventModifiers, config.toggled);
  }

  private updateModifiersFromKey(event: KeyboardEvent, down: boolean): void {
    let changed = false;
    if (event.key === 'Control') { changed = this.modifiers.ctrlKey !== down; this.modifiers.ctrlKey = down; }
    else if (event.key === 'Alt') { changed = this.modifiers.altKey !== down; this.modifiers.altKey = down; }
    else if (event.key === 'Meta') { changed = this.modifiers.metaKey !== down; this.modifiers.metaKey = down; }
    if (changed) this.syncActive();
  }

  private updateModifiersFromMouse(event: MouseEvent): void {
    const ctrl = Boolean(event.ctrlKey), alt = Boolean(event.altKey), meta = Boolean(event.metaKey);
    if (this.modifiers.ctrlKey === ctrl && this.modifiers.altKey === alt && this.modifiers.metaKey === meta) return;
    this.modifiers.ctrlKey = ctrl; this.modifiers.altKey = alt; this.modifiers.metaKey = meta;
    this.syncActive();
  }

  private syncActive(): void {
    const active = this.computeActive();
    if (active === this.active) return;
    this.active = active;
    this.host.onActiveChange(this, active);
    this.requestRefresh();
  }

  private refreshFromHost(): void {
    const active = this.computeActive();
    if (active !== this.active) {
      this.active = active;
      this.host.onActiveChange(this, active);
    }
    this.requestRefresh();
  }

  private requestRefresh(): void {
    try { this.view.dispatch({ effects: refreshEffect.of(null) }); }
    catch { /* the editor may already be destroyed */ }
  }

  private buildDecorations(): DecorationSet {
    const config = this.host.getConfig();
    if (!this.active) return Decoration.none;
    const action = quickLensEffectiveAction(config.modifier, config.action);
    const ranges: Range<Decoration>[] = [];
    const visitedLines = new Set<number>();
    for (const visible of this.view.visibleRanges) {
      const startLine = this.view.state.doc.lineAt(visible.from).number;
      const endLine = this.view.state.doc.lineAt(visible.to).number;
      for (let lineNumber = startLine; lineNumber <= endLine; lineNumber++) {
        if (visitedLines.has(lineNumber)) continue;
        visitedLines.add(lineNumber);
        const line = this.view.state.doc.line(lineNumber);
        for (const span of quickLensSpansForLine(line.text, config.collections, config.matcher)) {
          const from = line.from + span.start, to = line.from + span.end;
          if (to <= from) continue;
          const tooltip = quickLensTooltip(span.token.references, action, config.matcher, config.collections);
          const appearance = quickLensHighlightAppearance(config.style, tooltip);
          ranges.push(Decoration.mark({ class: appearance.className, attributes: appearance.attributes }).range(from, to));
        }
      }
    }
    return ranges.length ? Decoration.set(ranges, true) : Decoration.none;
  }

  private hitTest(event: MouseEvent, view: EditorView): { lineIndex: number; token: ScannedReferenceToken } | null {
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
    if (pos === null) return null;
    const line = view.state.doc.lineAt(pos);
    const config = this.host.getConfig();
    const spans = quickLensSpansForLine(line.text, config.collections, config.matcher);
    const span = quickLensSpanAt(spans, pos - line.from, line.length);
    return span ? { lineIndex: line.number - 1, token: span.token } : null;
  }

  private clickedHighlight(event: MouseEvent): boolean {
    const target = event.target;
    const element = target && typeof (target as Element).closest === 'function'
      ? target as Element
      : (target as Node | null)?.parentElement ?? null;
    return Boolean(element?.closest('.qhf-quick-lens-highlight'));
  }

  handleMouseDown(event: MouseEvent, view: EditorView): boolean {
    if (event.button !== 0) return false;
    if (!this.clickedHighlight(event)) return false;
    const config = this.host.getConfig();
    const eventModifiers: QuickLensEventModifiers = { ctrlKey: event.ctrlKey, altKey: event.altKey, metaKey: event.metaKey };
    if (!config.enabled || !isQuickLensActive(config.modifier, eventModifiers, config.toggled)) return false;
    const hit = this.hitTest(event, view);
    if (!hit) return false;
    const editor = view.state.field(editorInfoField, false)?.editor;
    if (!editor) return false;
    event.preventDefault();
    event.stopPropagation();
    const document = view.dom.ownerDocument;
    setQuickLensLoading(document, true);
    void Promise.resolve(this.host.onLookup(editor, hit.lineIndex, hit.token, quickLensEffectiveAction(config.modifier, config.action)))
      .finally(() => setQuickLensLoading(document, false));
    return true;
  }

  handleMouseMove(event: MouseEvent): void {
    this.updateModifiersFromMouse(event);
  }

  handleContextMenu(event: MouseEvent, view: EditorView): boolean {
    if (!this.active || !this.clickedHighlight(event)) return false;
    const hit = this.hitTest(event, view);
    if (!hit) return false;
    event.preventDefault();
    return true;
  }
}

/** CodeMirror extension that highlights references and triggers Quick Lens lookups. */
export function createQuickLensExtension(host: QuickLensHost) {
  return ViewPlugin.fromClass(
    class extends QuickLensPlugin {
      constructor(view: EditorView) { super(view, host); }
    },
    {
      decorations: plugin => plugin.decorations,
      eventHandlers: {
        mousedown(event, view) { return this.handleMouseDown(event, view); },
        mousemove(event) { this.handleMouseMove(event); return false; },
        contextmenu(event, view) { return this.handleContextMenu(event, view); },
      },
    },
  );
}
