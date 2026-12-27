import type { TafsirDefinition, TranslationDefinition } from '../domain/models';
import { DEFAULT_TANZIL_QURAN_TEXT, isTanzilQuranTextId, tanzilQuranTextDefinition } from '../providers/tanzil/catalog';
export interface OfflineRequirement { readonly ids: readonly string[]; readonly label: string; readonly fallbackName?: string; }
export interface OfflineLimitMessageOptions { readonly kind: 'Quran' | 'Tafsir'; readonly limit: number; readonly providerName: string; readonly requirements: readonly OfflineRequirement[] | undefined; readonly installed: ReadonlySet<string>; readonly catalogLabels: ReadonlyMap<string, string>; }
function translationName(translation: TranslationDefinition): string {
  return translation.author ? `${translation.name} — ${translation.author}` : translation.name;
} function tafsirName(tafsir: TafsirDefinition): string {
  return tafsir.author ? `${tafsir.name} — ${tafsir.author}` : tafsir.name;
}
export function quranOfflineRequirements(providerId: string, translation: TranslationDefinition, tanzilQuranText?: string): OfflineRequirement[] | undefined {
  const selectedTranslation: OfflineRequirement = { ids: [], label: 'the selected Quran translation', fallbackName: translationName(translation) };
  switch (providerId) {
    case 'quran-api':
      return [{ ids: ['quran-api:arabic'], label: 'the Arabic Quran database' }, { ...selectedTranslation, ids: [`quran-api:${translation.id}`] }];
    case 'quran-project':
      return [{ ids: ['quran-project:complete'], label: 'the complete Quran database with Arabic and translation' }];
    case 'quranenc':
      return [{ ...selectedTranslation, ids: [`quranenc:${translation.id}`] }, { ids: ['quranenc:arabic'], label: 'the Arabic Quran database' }];
    case 'quranpedia':
      return [{ ...selectedTranslation, ids: [`quranpedia:translation-${translation.id}`] }, { ids: ['quranpedia:core', 'quranpedia:complete'], label: 'the Arabic Quran database' }];
    case 'tanzil': {
      const style = isTanzilQuranTextId(tanzilQuranText) ? tanzilQuranText : DEFAULT_TANZIL_QURAN_TEXT;
      return [
        {
          ids: [`tanzil:${style}`], label: 'the selected Quran Arabic text',
          fallbackName: `Tanzil Quran Text — ${tanzilQuranTextDefinition(style).name}`,
        },
        { ...selectedTranslation, ids: [`tanzil:${translation.id}`] },
      ];
    }
    default: return undefined;
  }
}
export function tafsirOfflineRequirement(providerId: string, tafsir: TafsirDefinition): OfflineRequirement | undefined {
  if (providerId !== 'tafsir-spa5k') return undefined;
  return { ids: [`${providerId}:${tafsir.id}`], label: 'the selected Tafsir', fallbackName: tafsirName(tafsir) };
}
export function missingOfflineRequirements(requirements: readonly OfflineRequirement[], installed: ReadonlySet<string>): OfflineRequirement[] {
  return requirements.filter(requirement => !requirement.ids.some(id => installed.has(id)));
}
export function describeOfflineRequirement(requirement: OfflineRequirement, catalogLabels: ReadonlyMap<string, string>): string {
  const catalogLabel = requirement.ids.map(id => catalogLabels.get(id)).find((label): label is string => Boolean(label));
  const name = catalogLabel ?? requirement.fallbackName;
  return name ? `${requirement.label} (“${name}”)` : requirement.label;
}
export function offlineFetchLimitMessage(options: OfflineLimitMessageOptions): string {
  const { kind, limit, providerName, requirements, installed, catalogLabels } = options;
  if (!requirements) return `${kind} fetch limit is ${limit} ayahs. ${providerName} has no offline databases to download; raise the ${kind} fetch limit to insert longer ranges.`;
  const missing = missingOfflineRequirements(requirements, installed);
  if (!missing.length) return `${kind} fetch limit is ${limit} ayahs.`;
  const labels = missing.map(requirement => describeOfflineRequirement(requirement, catalogLabels));
  const pronoun = missing.length > 1 ? 'them' : 'it';
  return `${kind} fetch limit is ${limit} ayahs. Not downloaded: ${labels.join(' and ')}. Download ${pronoun} from Settings → General → Offline databases, or raise the ${kind} fetch limit.`;
}
