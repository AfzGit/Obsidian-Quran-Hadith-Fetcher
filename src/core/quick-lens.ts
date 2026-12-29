import type { CollectionDefinition, HadithReference, QuranReference } from '../domain/models';
import { referenceCollectionsKey, scanSelectedReferences, type ScannedReferenceToken } from '../parsing/selection-references';
import { getSharedDefaultReferenceMatcherConfig, type ReferenceMatcherConfig } from './reference-matcher';
import { SURAH_NAMES } from './quran';
import { hadithReferenceLabel, quranReferenceLabel } from './reference-navigation';
import { normalizeHadithCollectionMetadata } from './catalog';

export type QuickLensModifier = 'toggled-command' | 'ctrl' | 'alt' | 'alt+ctrl';
export type QuickLensAction = 'preview' | 'insert';

export const DEFAULT_QUICK_LENS_MODIFIER: QuickLensModifier = 'ctrl';
export const DEFAULT_QUICK_LENS_ACTION: QuickLensAction = 'preview';

export const QUICK_LENS_MODIFIER_OPTIONS: Record<QuickLensModifier, string> = {
  'toggled-command': 'Only by command',
  ctrl: 'Ctrl',
  alt: 'Alt',
  'alt+ctrl': 'Alt + Ctrl',
};

export const QUICK_LENS_ACTION_OPTIONS: Record<QuickLensAction, string> = {
  preview: 'Preview',
  insert: 'Insert',
};

export interface QuickLensStyle {
  recognizedTextColor: string;
  underlineEnabled: boolean;
  bold: boolean;
  backgroundEnabled: boolean;
  backgroundColor: string;
}

export const DEFAULT_QUICK_LENS_STYLE: QuickLensStyle = {
  recognizedTextColor: '',
  underlineEnabled: true,
  bold: false,
  backgroundEnabled: true,
  backgroundColor: '',
};

function optionalColor(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return '';
  return /^#[0-9a-f]{6}$/iu.test(trimmed) ? trimmed : fallback;
}

export function normalizeQuickLensStyle(raw: unknown): QuickLensStyle {
  const source = raw && typeof raw === 'object' ? raw as Partial<QuickLensStyle> & { textColor?: unknown; textColorEnabled?: unknown } : {};
  const legacyText = source.textColorEnabled === true && typeof source.textColor === 'string'
    ? source.textColor
    : undefined;
  const bool = (value: unknown, fallback: boolean): boolean => typeof value === 'boolean' ? value : fallback;
  return {
    recognizedTextColor: optionalColor(source.recognizedTextColor ?? legacyText, ''),
    underlineEnabled: bool(source.underlineEnabled, DEFAULT_QUICK_LENS_STYLE.underlineEnabled),
    bold: bool(source.bold, DEFAULT_QUICK_LENS_STYLE.bold),
    backgroundEnabled: bool(source.backgroundEnabled, DEFAULT_QUICK_LENS_STYLE.backgroundEnabled),
    backgroundColor: optionalColor(source.backgroundColor, ''),
  };
}

export function isQuickLensModifier(value: unknown): value is QuickLensModifier {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(QUICK_LENS_MODIFIER_OPTIONS, value);
}

export function isQuickLensAction(value: unknown): value is QuickLensAction {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(QUICK_LENS_ACTION_OPTIONS, value);
}

/** Only by command and Alt + Ctrl use a fixed Preview action, so the Action control is hidden. */
export function quickLensHidesAction(modifier: QuickLensModifier): boolean {
  return modifier === 'alt+ctrl' || modifier === 'toggled-command';
}

/** The action used by Quick Lens Lookup for the chosen modifier mode. */
export function quickLensEffectiveAction(modifier: QuickLensModifier, action: QuickLensAction): QuickLensAction {
  return quickLensHidesAction(modifier) ? 'preview' : action;
}

export interface QuickLensEventModifiers {
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
}

/** Whether a held-modifier event activates the selected modifier mode. */
export function quickLensModifierMatches(modifier: QuickLensModifier, event: QuickLensEventModifiers): boolean {
  const ctrl = Boolean(event.ctrlKey || event.metaKey);
  const alt = Boolean(event.altKey);
  if (modifier === 'ctrl') return ctrl;
  if (modifier === 'alt') return alt;
  if (modifier === 'alt+ctrl') return ctrl && alt;
  return false;
}

/** Quick Lens is available when its settings toggle is on or the persistent command is on. */
export function isQuickLensAvailable(enabled: boolean, toggled: boolean): boolean {
  return enabled || toggled;
}

/** Quick Lens is active while toggled on, or while the configured modifier is held. */
export function isQuickLensActive(modifier: QuickLensModifier, event: QuickLensEventModifiers, toggled: boolean): boolean {
  if (toggled) return true;
  if (modifier === 'toggled-command') return false;
  return quickLensModifierMatches(modifier, event);
}

export interface QuickLensSpan {
  /** Line-relative offset where the underlined/highlighted span starts. */
  start: number;
  /** Line-relative offset immediately after the highlighted span. */
  end: number;
  token: ScannedReferenceToken;
}

const surahNameCache = new WeakMap<ReferenceMatcherConfig, Map<number, string>>();
function surahNameMap(config: ReferenceMatcherConfig): Map<number, string> {
  let map = surahNameCache.get(config);
  if (!map) {
    map = new Map();
    for (const entry of config.surahs) if (!map.has(entry.number)) map.set(entry.number, entry.name);
    surahNameCache.set(config, map);
  }
  return map;
}

const hadithConfigNameCache = new WeakMap<ReferenceMatcherConfig, Map<string, string>>();
function configHadithNameMap(config: ReferenceMatcherConfig): Map<string, string> {
  let map = hadithConfigNameCache.get(config);
  if (!map) {
    map = new Map();
    for (const entry of config.hadith) if (!map.has(entry.id)) map.set(entry.id, entry.name);
    hadithConfigNameCache.set(config, map);
  }
  return map;
}

const collectionsNameCache = new WeakMap<readonly CollectionDefinition[], Map<string, string>>();
function collectionNameMap(collections: readonly CollectionDefinition[]): Map<string, string> {
  let map = collectionsNameCache.get(collections);
  if (!map) {
    map = new Map();
    for (const collection of collections) {
      if (!map.has(collection.id)) map.set(collection.id, normalizeHadithCollectionMetadata(collection).name);
    }
    collectionsNameCache.set(collections, map);
  }
  return map;
}

function hadithDisplayName(collectionId: string, config: ReferenceMatcherConfig, collections: readonly CollectionDefinition[]): string {
  return collectionNameMap(collections).get(collectionId)
    ?? configHadithNameMap(config).get(collectionId)
    ?? collectionId;
}

/** Label used in the Quick Lens hover tooltip for one reference. */
export function quickLensReferenceLabel(reference: QuranReference | HadithReference, config: ReferenceMatcherConfig, collections: readonly CollectionDefinition[]): string {
  if (reference.kind === 'quran') {
    const name = surahNameMap(config).get(reference.surah) ?? SURAH_NAMES[reference.surah - 1] ?? String(reference.surah);
    return `Surah ${name}, ${quranReferenceLabel(reference)}`;
  }
  return `${hadithDisplayName(reference.collectionId, config, collections)}:${hadithReferenceLabel([reference])}`;
}

interface TooltipCacheEntry {
  config: ReferenceMatcherConfig;
  collections: readonly CollectionDefinition[];
  preview?: string;
  insert?: string;
}
const tooltipCache = new WeakMap<readonly (QuranReference | HadithReference)[], TooltipCacheEntry>();

/** Tooltip shown over a highlighted reference. */
export function quickLensTooltip(
  references: readonly (QuranReference | HadithReference)[],
  action: QuickLensAction,
  config: ReferenceMatcherConfig,
  collections: readonly CollectionDefinition[],
): string {
  let entry = tooltipCache.get(references);
  if (!entry || entry.config !== config || entry.collections !== collections) {
    entry = { config, collections };
    tooltipCache.set(references, entry);
  }
  const cached = action === 'insert' ? entry.insert : entry.preview;
  if (cached !== undefined) return cached;
  const verb = action === 'insert' ? 'insert' : 'preview';
  const labels = references.map(reference => quickLensReferenceLabel(reference, config, collections)).join('; ');
  const tooltip = `Click to ${verb} ${labels}`;
  if (action === 'insert') entry.insert = tooltip; else entry.preview = tooltip;
  return tooltip;
}

/** CSS classes and attributes for a Quick Lens highlighted span. */
export function quickLensHighlightAppearance(style: QuickLensStyle, tooltip: string): { className: string; attributes: Record<string, string> } {
  const classes = ['qhf-quick-lens-highlight'];
  if (!style.underlineEnabled) classes.push('qhf-ql-no-underline');
  if (style.bold) classes.push('qhf-ql-bold');
  if (!style.backgroundEnabled) classes.push('qhf-ql-bg-off');
  if (style.recognizedTextColor) classes.push('qhf-ql-color-on');
  const variables: string[] = [];
  if (style.recognizedTextColor) variables.push(`--qhf-ql-text-color:${style.recognizedTextColor}`);
  if (style.backgroundColor) variables.push(`--qhf-ql-bg-color:${style.backgroundColor}`);
  return {
    className: classes.join(' '),
    attributes: { title: tooltip, ...(variables.length ? { style: variables.join(';') } : {}) },
  };
}

const MAX_SURROUNDING_SPACES = 2;
const WRAPPER_PAIRS: readonly (readonly [string, string])[] = [
  ['[', ']'], ['(', ')'], ['{', '}'], ['"', '"'], ["'", "'"], ['`', '`'], ['“', '”'], ['‘', '’'], ['«', '»'],
];

function extendWrappers(text: string, start: number, end: number): { start: number; end: number } {
  let from = start, to = end;
  for (;;) {
    const before = text[from - 1], after = text[to];
    if (!WRAPPER_PAIRS.some(([open, close]) => open === before && close === after)) break;
    from--; to++;
  }
  return { start: from, end: to };
}

function extendRange(text: string, start: number, end: number): { start: number; end: number } {
  const wrapped = extendWrappers(text, start, end);
  let from = wrapped.start;
  let to = wrapped.end;
  let spaces = 0;
  while (from > 0 && text[from - 1] === ' ' && spaces < MAX_SURROUNDING_SPACES) { from--; spaces++; }
  spaces = 0;
  while (to < text.length && text[to] === ' ' && spaces < MAX_SURROUNDING_SPACES) { to++; spaces++; }
  return { start: from, end: to };
}

interface TextRange { start: number; end: number; }

function escapedAt(text: string, index: number): boolean {
  let count = 0;
  for (let cursor = index - 1; cursor >= 0 && text[cursor] === '\\'; cursor--) count++;
  return count % 2 === 1;
}

function closingDelimiter(text: string, open: number, openChar: string, closeChar: string): number {
  let depth = 0;
  for (let cursor = open; cursor < text.length; cursor++) {
    if (escapedAt(text, cursor)) continue;
    if (text[cursor] === openChar) depth++;
    else if (text[cursor] === closeChar) { depth--; if (depth === 0) return cursor; }
  }
  return -1;
}

/** Ranges occupied by Markdown links, which Quick Lens must not decorate. */
function markdownLinkRanges(text: string): TextRange[] {
  const ranges: TextRange[] = [];
  for (let cursor = 0; cursor < text.length; cursor++) {
    if (text[cursor] !== '[' || escapedAt(text, cursor)) continue;
    const closeLabel = closingDelimiter(text, cursor, '[', ']');
    if (closeLabel === -1) continue;
    const after = closeLabel + 1;
    let end = -1;
    if (text[after] === '(') {
      const closeDestination = closingDelimiter(text, after, '(', ')');
      if (closeDestination !== -1) end = closeDestination + 1;
    } else if (text[after] === '[') {
      const closeReference = closingDelimiter(text, after, '[', ']');
      if (closeReference !== -1) end = closeReference + 1;
    }
    if (end === -1) continue;
    const start = cursor > 0 && text[cursor - 1] === '!' ? cursor - 1 : cursor;
    ranges.push({ start, end });
    cursor = end - 1;
  }
  return ranges;
}

const URL_LIKE = /(?:https?|obsidian):\/\/[^\s<>"'`)\]]+/giu;

/** Ranges occupied by bare URLs and `<https://...>` autolinks. */
function urlRanges(text: string): TextRange[] {
  if (!text.includes('://')) return [];
  const ranges: TextRange[] = [];
  for (const match of text.matchAll(URL_LIKE)) {
    const start = match.index ?? 0;
    ranges.push({ start, end: start + match[0].length });
  }
  return ranges;
}

function overlapsLink(token: ScannedReferenceToken, links: readonly TextRange[]): boolean {
  return links.some(link => token.start < link.end && token.end > link.start);
}

const SPAN_CACHE_LIMIT = 2000;
const spanCache = new WeakMap<ReferenceMatcherConfig, Map<string, Map<string, QuickLensSpan[]>>>();

function getSpanCache(collections: readonly CollectionDefinition[], config: ReferenceMatcherConfig): Map<string, QuickLensSpan[]> {
  let byCollections = spanCache.get(config);
  if (!byCollections) { byCollections = new Map(); spanCache.set(config, byCollections); }
  const key = referenceCollectionsKey(collections);
  let byText = byCollections.get(key);
  if (!byText) {
    if (byCollections.size >= 16) byCollections.clear();
    byText = new Map();
    byCollections.set(key, byText);
  }
  return byText;
}

/**
 * Find the reference spans on one line using the same scanner as the selected
 * reference commands. Each span extends at most two spaces to either side,
 * stops at non-space text, and overlapping space runs are trimmed from the
 * earlier span so rendered text is never duplicated.
 */
export function quickLensSpansForLine(text: string, collections: readonly CollectionDefinition[], matcherConfig: ReferenceMatcherConfig = getSharedDefaultReferenceMatcherConfig()): QuickLensSpan[] {
  if (!text || !text.includes(':')) return [];
  const cache = getSpanCache(collections, matcherConfig);
  const cached = cache.get(text);
  if (cached) return cached;
  const tokens = scanSelectedReferences(text, collections, matcherConfig);
  let spans: QuickLensSpan[] = [];
  if (tokens.length) {
    const links = [...(text.includes('[') ? markdownLinkRanges(text) : []), ...urlRanges(text)];
    const usable = links.length ? tokens.filter(token => !overlapsLink(token, links)) : tokens;
    if (usable.length) {
      spans = usable.map(token => {
        const range = extendRange(text, token.start, token.end);
        return { start: range.start, end: range.end, token };
      });
      for (let index = 0; index < spans.length - 1; index++) {
        const current = spans[index]!;
        const next = spans[index + 1]!;
        if (current.end > next.start) {
          current.end = Math.max(current.token.end, Math.min(current.end, next.start));
        }
      }
    }
  }
  if (cache.size >= SPAN_CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(text, spans);
  return spans;
}

export interface QuickLensSegmentSpan {
  segmentIndex: number;
  start: number;
  end: number;
  token: ScannedReferenceToken;
}

/** Map line spans over adjacent text-node segments back onto each segment. */
export function quickLensSegmentSpans(
  segments: readonly string[],
  collections: readonly CollectionDefinition[],
  matcherConfig: ReferenceMatcherConfig = getSharedDefaultReferenceMatcherConfig(),
): QuickLensSegmentSpan[] {
  if (!segments.length) return [];
  const offsets: number[] = [];
  let combined = '';
  for (const segment of segments) {
    offsets.push(combined.length);
    combined += segment;
  }
  if (!combined.includes(':')) return [];
  const spans = quickLensSpansForLine(combined, collections, matcherConfig);
  if (!spans.length) return [];
  const pieces: QuickLensSegmentSpan[] = [];
  for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex++) {
    const segment = segments[segmentIndex] ?? '';
    const segmentStart = offsets[segmentIndex]!;
    const segmentEnd = segmentStart + segment.length;
    if (segmentEnd <= segmentStart) continue;
    for (const span of spans) {
      const start = Math.max(span.start, segmentStart);
      const end = Math.min(span.end, segmentEnd);
      if (end > start) {
        pieces.push({ segmentIndex, start: start - segmentStart, end: end - segmentStart, token: span.token });
      }
    }
  }
  return pieces;
}

/** Find the reference span at a line-relative offset, including its padded spaces. */
export function quickLensSpanAt(spans: readonly QuickLensSpan[], offset: number, lineLength: number): QuickLensSpan | null {
  for (const span of spans) {
    if (offset >= span.start && offset < span.end) return span;
  }
  if (offset === lineLength) {
    for (const span of spans) if (span.end === lineLength) return span;
  }
  return null;
}
