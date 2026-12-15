import type { HadithReference } from '../domain/models';
export interface MissingHadithCallout { collectionName: string; reference: HadithReference; details: string; resourceUrl?: string; }
export function formatMissingHadithCallout({ collectionName, reference, details, resourceUrl }: MissingHadithCallout): string {
  const resourceLines = resourceUrl ? [`> Resource: ${resourceUrl}`] : [];
  const detailLines = (details || 'The selected provider does not have this Hadith.').split(/\r?\n/u).map(line => `> ${line}`);
  return [`> [!Error] ERROR: ${collectionName} ${reference.hadithNumber} Not Found!`, ...resourceLines, ...detailLines].join('\n');
}
export function formatMissingHadithCallouts(callouts: readonly MissingHadithCallout[]): string {
  return callouts.map(formatMissingHadithCallout).join('\n\n');
}
export function formatHadithFetchPlaceholder({ collectionName, referenceLabel, url }: { collectionName: string; referenceLabel: string; url: string; }): string {
  const number = referenceLabel.trim().replace(/^#+/u, '');
  return [`> [!info] Fetching ${collectionName} #${number}…`, `> - 🔗 URL: [${url}](${url})`].join('\n');
}
export function formatHadithFailureCallout({ collectionName, referenceLabel, details, resourceUrl }: {
  collectionName: string; referenceLabel: string; details: string; resourceUrl?: string;
}): string {
  const title = [collectionName, referenceLabel].filter(Boolean).join(' ');
  const resourceLines = resourceUrl ? [`> Resource: ${resourceUrl}`] : [];
  const detailLines = (details || 'The selected provider could not be reached.').split(/\r?\n/u).map(line => `> ${line}`);
  return [`> [!Error] ERROR: ${title ? `${title} ` : ''}Fetch Failed!`, ...resourceLines, ...detailLines].join('\n');
}
