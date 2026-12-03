import type { HadithReference } from '../domain/models';

export interface MissingHadithCallout {
  collectionName: string;
  reference: HadithReference;
  details: string;
}

/**
 * One preview-safe error callout for a reference the provider does not have.
 * Every detail line stays inside the callout so multi-line provider errors do
 * not break the rendered Markdown.
 */
export function formatMissingHadithCallout({
  collectionName,
  reference,
  details,
}: MissingHadithCallout): string {
  const detailLines = (details || 'The selected provider does not have this Hadith.')
    .split(/\r?\n/u)
    .map(line => `> ${line}`);
  return [
    `> [!Error] ERROR: ${collectionName} ${reference.hadithNumber} Not Found!`,
    ...detailLines,
  ].join('\n');
}

export function formatMissingHadithCallouts(callouts: readonly MissingHadithCallout[]): string {
  return callouts.map(formatMissingHadithCallout).join('\n\n');
}
