/**
 * Append fetch diagnostics as a nested Bug callout. The leading quoted separator
 * keeps the block inside an existing quote callout while still producing the
 * `> > [!Bug]` sub-callout users asked for.
 */
export function appendDebugCallout(markdown: string, lines: readonly string[]): string {
  if (!lines.length) return markdown;
  return `${markdown}\n>\n> > [!Bug] Debug\n${lines.map(line => `> > - ${line}`).join('\n')}`;
}
