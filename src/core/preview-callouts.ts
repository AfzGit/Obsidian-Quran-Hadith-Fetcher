export interface TopLevelCalloutBlock {
  start: number;
  end: number;
  markdown: string;
}

const CALLOUT_START = /^[ \t]{0,3}>[ \t]?\[![^\]]+\]/u;
const QUOTE_LINE = /^[ \t]*>/u;

interface MarkdownLine {
  text: string;
  start: number;
  end: number;
  next: number;
}

function markdownLines(markdown: string): MarkdownLine[] {
  const lines: MarkdownLine[] = [];
  let offset = 0;
  while (offset <= markdown.length) {
    const newline = markdown.indexOf('\n', offset);
    const rawEnd = newline === -1 ? markdown.length : newline;
    const end = rawEnd > offset && markdown[rawEnd - 1] === '\r' ? rawEnd - 1 : rawEnd;
    lines.push({ text: markdown.slice(offset, end), start: offset, end, next: newline === -1 ? markdown.length + 1 : newline + 1 });
    if (newline === -1) break;
    offset = newline + 1;
  }
  return lines;
}

/** Top-level Markdown callout blocks in source order, ignoring nested callouts. */
export function collectTopLevelCalloutBlocks(markdown: string): TopLevelCalloutBlock[] {
  const lines = markdownLines(markdown);
  const blocks: TopLevelCalloutBlock[] = [];
  for (let index = 0; index < lines.length; index++) {
    const first = lines[index]!;
    if (!CALLOUT_START.test(first.text)) continue;
    let endIndex = index + 1;
    while (endIndex < lines.length && QUOTE_LINE.test(lines[endIndex]!.text)) endIndex++;
    const last = lines[endIndex - 1]!;
    blocks.push({ start: first.start, end: last.end, markdown: markdown.slice(first.start, last.end) });
    index = endIndex - 1;
  }
  return blocks;
}

/** Return the top-level callout block containing a source offset, if any. */
export function topLevelCalloutAt(markdown: string, offset: number): TopLevelCalloutBlock | undefined {
  return collectTopLevelCalloutBlocks(markdown).find(block => offset >= block.start && offset <= block.end);
}
