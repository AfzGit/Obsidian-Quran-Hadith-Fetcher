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
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/u;
const CALLOUT_HEADER = /^\[!([^\]]+)\][+-]?\s*(.*)$/u;
const CALLOUT_HAS_TITLE = /^\[!([^\]]+)\][+-]?\s+/u;
function stripBlockquotes(line: string): string {
  let value = line;
  while (/^ {0,3}> ?/u.test(value)) value = value.replace(/^ {0,3}> ?/u, '');
  return value;
}
function stripInlineMarkdown(line: string): string {
  let value = line;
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
/** Convert formatted plugin Markdown into plain text without Obsidian markup or callouts. */
export function markdownToPlainText(markdown: string): string {
  const lines = markdown.replace(/\r\n?/gu, '\n').split('\n');
  const output: string[] = [];
  let fenced = false;
  for (const rawLine of lines) {
    const unquoted = stripBlockquotes(rawLine);
    if (/^\s*(?:```|~~~)/u.test(unquoted)) { fenced = !fenced; continue; }
    if (fenced) { output.push(unquoted); continue; }
    let line = unquoted;
    const callout = CALLOUT_HEADER.exec(line.trim());
    if (callout) {
      const title = CALLOUT_HAS_TITLE.test(line.trim()) ? (callout[2] ?? '') : '';
      if (!title.trim()) continue;
      output.push(stripInlineMarkdown(title).trim(), '');
      continue;
    }
    line = line.replace(/^\s{0,3}#{1,6}\s+/u, '').replace(/\s+#+\s*$/u, '');
    if (/^\s*(?:[-*_]\s*){3,}$/u.test(line)) continue;
    const tableRow = stripTableRow(line);
    if (tableRow !== undefined) { if (tableRow) output.push(stripInlineMarkdown(tableRow)); continue; }
    line = line.replace(/^\s{0,3}(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/u, '');
    line = stripInlineMarkdown(line).replace(/[ \t]+$/u, '');
    for (const part of line.split('\n')) output.push(part.trim().replace(/[ \t]+$/u, ''));
  }
  return output.join('\n').replace(/\n{3,}/gu, '\n\n').replace(/^\n+|\n+$/gu, '');
}
