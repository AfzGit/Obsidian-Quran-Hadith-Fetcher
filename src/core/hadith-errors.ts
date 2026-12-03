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

/**
 * Placeholder shown in the preview while one requested reference is fetched.
 * The book, reference label, and source host come from the active provider so
 * the line stays accurate for online and Smart Download installs.
 */
export function formatHadithFetchPlaceholder({
  collectionName,
  referenceLabel,
  domain,
}: {
  collectionName: string;
  referenceLabel: string;
  domain: string;
}): string {
  return `🔃 Fetching ${collectionName} ${referenceLabel} From ${domain}…`;
}

/**
 * A non-missing failure (network, timeout, provider error) still belongs inside
 * the open preview. Keeping every detail line quoted means multi-line errors do
 * not break the surrounding Markdown.
 */
export function formatHadithFailureCallout({
  collectionName,
  referenceLabel,
  details,
}: {
  collectionName: string;
  referenceLabel: string;
  details: string;
}): string {
  const title = [collectionName, referenceLabel].filter(Boolean).join(' ');
  const detailLines = (details || 'The selected provider could not be reached.')
    .split(/\r?\n/u)
    .map(line => `> ${line}`);
  return [
    `> [!Error] ERROR: ${title ? `${title} ` : ''}Fetch Failed!`,
    ...detailLines,
  ].join('\n');
}
