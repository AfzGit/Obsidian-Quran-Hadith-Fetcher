import type { OfflineDatabaseDefinition } from '../domain/offline';
import { debugLog } from './debug';
import { languageName, sanitizeLanguageCode } from './languages';
import { TANZIL_QURAN_TEXT_IDS } from '../providers/tanzil/catalog';
/** Provider IDs retained only for legacy installed databases; hidden from new catalog downloads. */
export const RETIRED_OFFLINE_PROVIDER_IDS: readonly string[] = ['hadith-json', 'hadith-datasets'];
export function withoutRetiredOfflineProviders(definitions: readonly OfflineDatabaseDefinition[]): OfflineDatabaseDefinition[] {
  return definitions.filter(definition => !RETIRED_OFFLINE_PROVIDER_IDS.includes(definition.providerId));
}
const HADITH_LANGUAGES = ['ar', 'en'];
const QURAN_PROJECT_LANGUAGES = ['ar', 'en', 'bn', 'ur'];
const loggedInvalidLanguages = new Set<string>();
function debugDroppedLanguage(definitionId: string, value: string): void {
  const key = `${definitionId}\u0000${value}`;
  if (loggedInvalidLanguages.has(key)) return; loggedInvalidLanguages.add(key);
  debugLog(`Ignoring invalid language "${value}" on offline database "${definitionId}".`);
}
function uniqueLanguageCodes(values: readonly string[], definitionId: string): string[] {
  const codes: string[] = []; for (const value of values) {
    const code = sanitizeLanguageCode(value);
    if (code) { if (!codes.includes(code)) codes.push(code); }
    else if (value.trim()) debugDroppedLanguage(definitionId, value);
  } return codes;
} function trailingLanguageCode(label: string): string | undefined {
  const separator = label.lastIndexOf(' — ');
  if (separator < 0) return undefined;
  return sanitizeLanguageCode(label.slice(separator + 3).trim());
}
export function offlineDefinitionLanguages(definition: OfflineDatabaseDefinition): string[] {
  const declared = definition.languages ? uniqueLanguageCodes(definition.languages, definition.id) : [];
  if (declared.length) return declared;
  const fromLabel = trailingLanguageCode(definition.label);
  if (fromLabel) return [fromLabel];
  if (definition.id === 'quran-api:arabic') return ['ar'];
  if (definition.providerId === 'tanzil') {
    if (TANZIL_QURAN_TEXT_IDS.some(id => definition.id === `tanzil:${id}`)) return ['ar'];
    const code = sanitizeLanguageCode(definition.id.slice('tanzil:'.length).split('.')[0] ?? '');
    return code ? [code] : [];
  }
  if (definition.providerId === 'quran-project') return [...QURAN_PROJECT_LANGUAGES];
  if (definition.kind === 'hadith') return [...HADITH_LANGUAGES]; return [];
} export function normalizeOfflineLabel(label: string): string {
  const separator = label.lastIndexOf(' — '); if (separator < 0) return label;
  const code = trailingLanguageCode(label);
  return code ? `${label.slice(0, separator)} — ${languageName(code)}` : label;
} function editionTag(databaseId: string): string {
  const separator = databaseId.indexOf(':');
  return separator >= 0 ? databaseId.slice(separator + 1) : databaseId;
}
function databaseSignature(definition: OfflineDatabaseDefinition): string | undefined {
  if (!definition.parts.length) return undefined;
  return `${definition.kind}|${definition.parts.map(part => part.sha256 ?? part.url).sort().join('|')}`;
}
export function prepareOfflineDefinitions(definitions: readonly OfflineDatabaseDefinition[]): OfflineDatabaseDefinition[] {
  const prepared: OfflineDatabaseDefinition[] = [];
  const seenIds = new Set<string>(); const seenSignatures = new Set<string>();
  for (const definition of definitions) {
    if (seenIds.has(definition.id)) continue;
    const signature = databaseSignature(definition);
    if (signature && seenSignatures.has(signature)) continue;
    seenIds.add(definition.id); if (signature) seenSignatures.add(signature);
    prepared.push({
      ...definition, label: normalizeOfflineLabel(definition.label),
      languages: offlineDefinitionLanguages(definition), parts: definition.parts.map(part => ({ ...part })),
    });
  } const labelCounts = new Map<string, number>();
  for (const definition of prepared) labelCounts.set(definition.label, (labelCounts.get(definition.label) ?? 0) + 1);
  const usedLabels = new Set<string>();
  for (const definition of prepared) {
    if ((labelCounts.get(definition.label) ?? 0) < 2) usedLabels.add(definition.label);
  }
  const labels = prepared.map(definition => definition.label);
  const groups = new Map<string, number[]>();
  prepared.forEach((definition, index) => {
    if ((labelCounts.get(definition.label) ?? 0) < 2) return;
    const group = groups.get(definition.label);
    if (group) group.push(index); else groups.set(definition.label, [index]);
  });
  for (const [base, indices] of groups) {
    const definitions = indices.map(index => prepared[index]!);
    const tagCandidates = definitions.map(definition => {
      const tag = editionTag(definition.id);
      return tag && !base.endsWith(` (${tag})`) ? `${base} (${tag})` : undefined;
    });
    const tagSet = new Set(tagCandidates);
    const useFullId = tagSet.size !== definitions.length
      || tagCandidates.some(candidate => !candidate || usedLabels.has(candidate));
    definitions.forEach((definition, offset) => {
      let candidate = useFullId ? `${base} (${definition.id})` : tagCandidates[offset]!;
      if (usedLabels.has(candidate)) candidate = `${base} (${definition.id})`;
      if (usedLabels.has(candidate) && definition.providerId) {
        const providerCandidate = `${base} (${definition.providerId})`;
        if (!usedLabels.has(providerCandidate)) candidate = providerCandidate;
      }
      let unique = candidate;
      let suffix = 2;
      while (usedLabels.has(unique)) unique = `${candidate} ${suffix++}`;
      usedLabels.add(unique);
      labels[indices[offset]!] = unique;
    });
  }
  return prepared.map((definition, index) => labels[index] === definition.label
    ? definition : { ...definition, label: labels[index]! });
}
