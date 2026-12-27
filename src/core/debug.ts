export function prependDebugCallout(markdown: string, lines: readonly string[]): string {
  const cleaned = stripDebugBlocks(markdown); if (!lines.length) return cleaned;
  const body = lines.map(rawLine => {
    const line = rawLine.replace(/[\r\n]+/gu, ' ');
    return line.startsWith('  ') ? `> ${line}` : `> - ${line}`;
  }).join('\n');
  return `> [!Bug] Debug\n${body}\n\n${cleaned}`.trimEnd();
} const DEBUG_TITLE = '> [!Bug] Debug';
export interface DebugSourceStatus { order: number; label: string; source: string; error?: string; }
export function debugSourceLines(items: readonly DebugSourceStatus[]): string[] {
  return [...items].sort((a, b) => a.order - b.order).map(item => {
    const icon = item.source.startsWith('offline') ? '💾' : item.source === 'cache' ? '⚡' : '🌐';
    const status = item.error ? '❌' : '✅';
    const detail = item.error ? ` — ${item.error.replace(/\s*\n\s*/gu, ' ')}` : '';
    return `  - ${status} ${item.label}: ${icon} ${item.source}${detail}`;
  });
} function stripDebugBlocks(markdown: string): string { let text = markdown;
  if (text.startsWith(`${DEBUG_TITLE}\n`)) { const lines = text.split('\n');
    let index = 1;
    while (index < lines.length && lines[index]!.startsWith('>')) index++;
    while (index < lines.length && lines[index]!.trim() === '') index++;
    text = lines.slice(index).join('\n');
  } if (!text.includes('> > [!Bug] Debug')) return text.trimEnd();
  return text.replace(/\n?>\n> > \[!Bug\] Debug[\s\S]*$/u, '').trimEnd();
} let loggingEnabled = false;
export function setDebugLoggingEnabled(value: boolean): void { loggingEnabled = value; }
export function debugLog(message: string): void { if (!loggingEnabled) return;
  if (typeof console !== 'undefined' && typeof console.debug === 'function') console.debug(`[quran-hadith-fetcher] ${message}`);
}
