/**
 * Put fetch diagnostics above the formatted result as a top-level Bug callout.
 * Any existing debug block is removed first so preview range changes replace it
 * instead of stacking another copy.
 */
export function prependDebugCallout(markdown: string, lines: readonly string[]): string {
  const cleaned = stripDebugBlocks(markdown);
  if (!lines.length) return cleaned;
  const body = lines
    .map(line => line.startsWith('  ') ? `> ${line}` : `> - ${line}`)
    .join('\n');
  return `> [!Bug] Debug\n${body}\n\n${cleaned}`.trimEnd();
}

const DEBUG_TITLE = '> [!Bug] Debug';

export interface DebugSourceStatus {
  order: number;
  label: string;
  source: string;
  error?: string;
}

/**
 * Format per-item source lines for a range. Success and failure use distinct
 * markers so a mixed online/offline/cache fetch is readable at a glance.
 */
export function debugSourceLines(items: readonly DebugSourceStatus[]): string[] {
  return [...items]
    .sort((a, b) => a.order - b.order)
    .map(item => {
      const icon = item.source.startsWith('offline') ? '💾' : item.source === 'cache' ? '⚡' : '🌐';
      const status = item.error ? '❌' : '✅';
      const detail = item.error ? ` — ${item.error.replace(/\s*\n\s*/gu, ' ')}` : '';
      return `  - ${status} ${item.label}: ${icon} ${item.source}${detail}`;
    });
}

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

let loggingEnabled = false;

/** Enable or disable diagnostic logging for the current session. */
export function setDebugLoggingEnabled(value: boolean): void {
  loggingEnabled = value;
}

/** Write a diagnostic message only while Debug mode is enabled. */
export function debugLog(message: string): void {
  if (!loggingEnabled) return;
  if (typeof console !== 'undefined' && typeof console.debug === 'function') {
    console.debug(`[quran-hadith-fetcher] ${message}`);
  }
}
