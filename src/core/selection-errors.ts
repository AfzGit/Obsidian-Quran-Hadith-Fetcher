/** Error callout for a selected reference that could not be fetched or validated. */
export function formatReferenceErrorCallout(title: string, details: string): string {
  const lines = (details || 'The selected reference could not be fetched.')
    .split(/\r?\n/u).map(line => `> ${line}`);
  return [`> [!Error] ERROR: ${title}`, ...lines].join('\n');
}
