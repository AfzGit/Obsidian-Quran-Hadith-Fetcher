import type { ProviderKind } from '../domain/models';

export function offlineKindLabel(kind: ProviderKind): string {
  if (kind === 'hadith') return 'Hadith';
  if (kind === 'tafsir') return 'Tafsir';
  return 'Quran';
}

export function offlineProviderText(providerId: string, kind: ProviderKind): string {
  return `${providerId} (${offlineKindLabel(kind)})`;
}

/** Search only the visible label and provider text, never the description. */
export function offlineSearchText(parts: {
  label: string;
  providerId: string;
  providerName?: string;
  kind: ProviderKind;
}): string {
  return [
    parts.label,
    parts.providerName,
    parts.providerId,
    offlineKindLabel(parts.kind),
  ].filter(Boolean).join(' ').toLocaleLowerCase('en-US');
}

function isSubsequence(needle: string, haystack: string): boolean {
  let index = -1;
  for (const character of needle) {
    index = haystack.indexOf(character, index + 1);
    if (index === -1) return false;
  }
  return true;
}

/**
 * Every whitespace-separated token must match somewhere in the text, in any
 * order. This lets "hilali quran" match "Hilali-Khan ... Quran" even though the
 * words appear in the opposite order.
 */
export function offlineSearchMatches(text: string, query: string): boolean {
  const tokens = query.trim().toLocaleLowerCase('en-US').split(/\s+/u).filter(Boolean);
  if (!tokens.length) return true;
  const haystack = text.toLocaleLowerCase('en-US');
  return tokens.every(token => haystack.includes(token) || isSubsequence(token, haystack));
}
