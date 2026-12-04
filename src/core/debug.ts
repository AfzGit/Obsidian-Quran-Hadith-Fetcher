/**
 * Put fetch diagnostics above the formatted result as a top-level Bug callout.
 * Any existing debug block is removed first so preview range changes replace it
 * instead of stacking another copy.
 */
export function prependDebugCallout(markdown: string, lines: readonly string[]): string {
  const cleaned = stripDebugBlocks(markdown);
  if (!lines.length) return cleaned;
  return `> [!Bug] Debug\n${lines.map(line => `> - ${line}`).join('\n')}\n\n${cleaned}`.trimEnd();
}

const DEBUG_TITLE = '> [!Bug] Debug';

function stripDebugBlocks(markdown: string): string {
  let text = markdown;
  if (text.startsWith(`${DEBUG_TITLE}\n`)) {
    const lines = text.split('\n');
    let index = 1;
    while (index < lines.length && lines[index]!.startsWith('>')) index++;
    while (index < lines.length && lines[index]!.trim() === '') index++;
    text = lines.slice(index).join('\n');
  }
  // Remove debug output produced by 1.9.8–1.9.10 at the end of the preview.
  return text.replace(/\n?>\n> > \[!Bug\] Debug[\s\S]*$/u, '').trimEnd();
}
