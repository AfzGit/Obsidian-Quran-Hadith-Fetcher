const CALLOUT_START = /^>\s*\[![A-Za-z0-9_-]+\]/u;
const BLOCKQUOTE_LINE = /^\s*>/u;

/**
 * Ensure each top-level callout block is followed by a blank line when one is missing.
 * A callout at the end of the string ends with one newline so line-based insertion
 * leaves an empty line after it.
 */
export function ensureBlankLineAfterCallouts(markdown: string): string {
  const lines = markdown.replace(/\r\n?/gu, '\n').split('\n');
  const output: string[] = [];
  let inCallout = false;
  for (const line of lines) {
    const trimmed = line.trimStart();
    if (CALLOUT_START.test(trimmed)) {
      if (inCallout && output[output.length - 1]?.trim() !== '') output.push('');
      inCallout = true;
      output.push(line);
      continue;
    }
    if (inCallout) {
      if (BLOCKQUOTE_LINE.test(trimmed)) { output.push(line); continue; }
      inCallout = false;
      if (line.trim() !== '' && output[output.length - 1]?.trim() !== '') output.push('');
    }
    output.push(line);
  }
  if (inCallout && output[output.length - 1]?.trim() !== '') output.push('');
  return output.join('\n');
}

/** Prepare callout Markdown for replacing/inserting on a line, preserving an existing blank line below. */
export function calloutMarkdownForLineInsertion(markdown: string, nextLineIsBlank: boolean): string {
  const prepared = ensureBlankLineAfterCallouts(markdown);
  return nextLineIsBlank && prepared.endsWith('\n') ? prepared.slice(0, -1) : prepared;
}
