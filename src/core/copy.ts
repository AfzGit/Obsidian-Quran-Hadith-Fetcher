export type CopyBehavior = 'default' | 'without-callout' | 'clean-button' | 'right-click-clean';
export const DEFAULT_COPY_BEHAVIOR: CopyBehavior = 'default';
export const COPY_BEHAVIOR_OPTIONS: Record<CopyBehavior, string> = {
  default: 'Default (Copy with Callout)',
  'without-callout': 'Copy without callout',
  'right-click-clean': 'Right-click to copy without callout',
  'clean-button': 'Add new Copy (clean) button to copy without callout',
};
export function isCopyBehavior(value: unknown): value is CopyBehavior {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(COPY_BEHAVIOR_OPTIONS, value);
}
const TABLE_SEPARATOR = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/u;
const CALLOUT_HEADER = /^\[!([^\]]+)\][+-]?\s*(.*)$/u;
const CALLOUT_HAS_TITLE = /^\[!([^\]]+)\][+-]?\s+/u;
const BLOCKQUOTE_PREFIX = /^ {0,3}> ?/u;
function stripBlockquotes(line: string): string {
  let value = line;
  while (BLOCKQUOTE_PREFIX.test(value)) value = value.replace(BLOCKQUOTE_PREFIX, '');
  return value;
}
function blockquoteDepth(line: string): number {
  let depth = 0;
  let value = line;
  while (BLOCKQUOTE_PREFIX.test(value)) {
    value = value.replace(BLOCKQUOTE_PREFIX, '');
    depth++;
  }
  return depth;
}
function stripBlockquoteWrapper(line: string, depth: number): string {
  let value = line;
  for (let index = 0; index < depth && BLOCKQUOTE_PREFIX.test(value); index++) {
    value = value.replace(BLOCKQUOTE_PREFIX, '');
  }
  return value;
}
function stripInlineMarkdown(line: string): string {
  let value = line;
  const footnoteMarkers: string[] = [];
  // Numeric inline footnote markers must survive Markdown link stripping.
  value = value.replace(/!?\[\d+\]/gu, match => {
    if (match.startsWith('!')) return match;
    const token = `\uE000${footnoteMarkers.length}\uE001`;
    footnoteMarkers.push(match);
    return token;
  });
  // Images and embeds keep their alt/label rather than their target or URL.
  value = value.replace(/!\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/gu, (_match, target: string, label: string | undefined) => (label ?? target).trim());
  value = value.replace(/!\[([^\]]*)\]\([^)]*\)/gu, (_match, label: string) => label.trim());
  value = value.replace(/!\[([^\]]*)\]\[[^\]]*\]/gu, (_match, label: string) => label.trim());
  value = value.replace(/!\[([^\]]*)\]/gu, (_match, label: string) => label.trim());
  // Markdown links and wiki links keep only their display text.
  value = value.replace(/\[([^\]]+)\]\(\s*(?:<[^>]*>|[^)]*)\)/gu, '$1');
  value = value.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/gu, (_match, target: string, label: string | undefined) => (label ?? target).trim());
  value = value.replace(/\[([^\]]+)\]\[[^\]]*\]/gu, '$1');
  // Inline HTML such as <br> used by the formatter becomes plain text or a line break.
  value = value.replace(/<br\s*\/?>/giu, '\n').replace(/<\/?[a-z][^>]*>/giu, '');
  // Code spans and emphasis markers are removed while their text is kept.
  value = value.replace(/`+([^`]*)`+/gu, '$1');
  value = value.replace(/\*\*\*([^*]+)\*\*\*/gu, '$1')
    .replace(/\*\*([^*]+)\*\*/gu, '$1')
    .replace(/__([^_]+)__/gu, '$1')
    .replace(/~~([^~]+)~~/gu, '$1')
    .replace(/\*([^*\n]+)\*/gu, '$1')
    .replace(/(^|[^\w])_([^_\n]+)_(?=[^\w]|$)/gu, '$1$2');
  // Undo Markdown escapes after syntax characters have been processed.
  value = value.replace(/\\([\\`*_{}[\]()#+\-.!|>~])/gu, '$1');
  value = value.replace(/\uE000(\d+)\uE001/gu, (_match, index: string) => footnoteMarkers[Number(index)] ?? '');
  return value;
}
function splitTableCells(row: string): string[] {
  const cells: string[] = [];
  let current = '';
  for (let index = 0; index < row.length; index++) {
    const char = row[index]!;
    if (char === '\\' && row[index + 1] === '|') { current += '|'; index++; continue; }
    if (char === '|') { cells.push(current); current = ''; continue; }
    current += char;
  }
  cells.push(current);
  return cells;
}
function stripTableRow(line: string): string | undefined {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return undefined;
  if (TABLE_SEPARATOR.test(trimmed)) return '';
  if (!trimmed.startsWith('|') && !trimmed.endsWith('|')) return undefined;
  const row = trimmed.replace(/^\|/u, '').replace(/\|$/u, '');
  return splitTableCells(row).map(cell => cell.trim()).join('\t');
}
interface PlainOutputLine { text: string; fenced: boolean; }
/** Convert formatted plugin Markdown into plain text without Obsidian markup or callouts. */
export function markdownToPlainText(markdown: string): string {
  const lines = markdown.replace(/\r\n?/gu, '\n').split('\n');
  const output: PlainOutputLine[] = [];
  let fence: { char: string; length: number; wrapperDepth: number } | undefined;
  for (const rawLine of lines) {
    if (fence) {
      const content = stripBlockquoteWrapper(rawLine, fence.wrapperDepth);
      const close = /^\s*(`{3,}|~{3,})\s*$/u.exec(content);
      if (close && close[1]![0] === fence.char && close[1]!.length >= fence.length) {
        fence = undefined;
        continue;
      }
      output.push({ text: content, fenced: true });
      continue;
    }
    const unquoted = stripBlockquotes(rawLine);
    const open = /^\s*(`{3,}|~{3,})/u.exec(unquoted);
    if (open) {
      fence = { char: open[1]![0]!, length: open[1]!.length, wrapperDepth: blockquoteDepth(rawLine) };
      continue;
    }
    let line = unquoted;
    const callout = CALLOUT_HEADER.exec(line.trim());
    if (callout) {
      const title = CALLOUT_HAS_TITLE.test(line.trim()) ? (callout[2] ?? '') : '';
      if (!title.trim()) continue;
      output.push({ text: stripInlineMarkdown(title).trim(), fenced: false }, { text: '', fenced: false });
      continue;
    }
    line = line.replace(/^\s{0,3}#{1,6}\s+/u, '').replace(/\s+#+\s*$/u, '');
    if (/^\s*(?:[-*_]\s*){3,}$/u.test(line)) continue;
    const tableRow = stripTableRow(line);
    if (tableRow !== undefined) {
      if (tableRow) output.push({ text: stripInlineMarkdown(tableRow), fenced: false });
      continue;
    }
    line = line.replace(/^\s{0,3}(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/u, '');
    line = stripInlineMarkdown(line).replace(/[ \t]+$/u, '');
    for (const part of line.split('\n')) {
      output.push({ text: part.trim().replace(/[ \t]+$/u, ''), fenced: false });
    }
  }
  const collapsed: PlainOutputLine[] = [];
  for (const line of output) {
    if (!line.fenced && line.text === '') {
      const previous = collapsed[collapsed.length - 1];
      if (previous && !previous.fenced && previous.text === '') continue;
    }
    collapsed.push(line);
  }
  let start = 0;
  let end = collapsed.length;
  while (start < end && !collapsed[start]!.fenced && collapsed[start]!.text === '') start++;
  while (end > start && !collapsed[end - 1]!.fenced && collapsed[end - 1]!.text === '') end--;
  return collapsed.slice(start, end).map(line => line.text).join('\n');
}
