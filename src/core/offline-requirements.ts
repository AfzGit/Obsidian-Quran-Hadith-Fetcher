import type { TafsirDefinition, TranslationDefinition } from '../domain/models';

/**
 * One piece of data a fetch needs from the offline store. More than one id means
 * any installed copy satisfies it, for example Quranpedia's core and complete
 * Arabic databases.
 */
export interface OfflineRequirement {
  readonly ids: readonly string[];
  /** What the database provides, used before the catalog label. */
  readonly label: string;
  /** Name shown when the catalog has no matching entry. */
  readonly fallbackName?: string;
}

export interface OfflineLimitMessageOptions {
  readonly kind: 'Quran' | 'Tafsir';
  readonly limit: number;
  readonly providerName: string;
  /** `undefined` means the provider publishes no offline databases at all. */
  readonly requirements: readonly OfflineRequirement[] | undefined;
  readonly installed: ReadonlySet<string>;
  readonly catalogLabels: ReadonlyMap<string, string>;
}

function translationName(translation: TranslationDefinition): string {
  return translation.author ? `${translation.name} — ${translation.author}` : translation.name;
}

function tafsirName(tafsir: TafsirDefinition): string {
  return tafsir.author ? `${tafsir.name} — ${tafsir.author}` : tafsir.name;
}

/**
 * Offline databases a Quran fetch reads, in provider-specific terms. A fetch is
 * local only when every requirement is installed, except that providers which
 * bundle both texts in one database list that database once.
 */
export function quranOfflineRequirements(
  providerId: string,
  translation: TranslationDefinition,
): OfflineRequirement[] | undefined {
  const selectedTranslation: OfflineRequirement = {
    ids: [],
    label: 'the selected Quran translation',
    fallbackName: translationName(translation),
  };
  switch (providerId) {
    case 'quran-api':
      return [
        { ids: ['quran-api:arabic'], label: 'the Arabic Quran database' },
        { ...selectedTranslation, ids: [`quran-api:${translation.id}`] },
      ];
    case 'quran-project':
      return [
        { ids: ['quran-project:complete'], label: 'the complete Quran database with Arabic and translation' },
      ];
    case 'quranenc':
      return [
        { ...selectedTranslation, ids: [`quranenc:${translation.id}`] },
        { ids: ['quranenc:arabic'], label: 'the Arabic Quran database' },
      ];
    case 'quranpedia':
      return [
        { ...selectedTranslation, ids: [`quranpedia:translation-${translation.id}`] },
        { ids: ['quranpedia:core', 'quranpedia:complete'], label: 'the Arabic Quran database' },
      ];
    default:
      return undefined;
  }
}

/** Offline database a Tafsir fetch reads; only Tafsir providers with published datasets return one. */
export function tafsirOfflineRequirement(
  providerId: string,
  tafsir: TafsirDefinition,
): OfflineRequirement | undefined {
  if (providerId !== 'tafsir-spa5k') return undefined;
  return {
    ids: [`${providerId}:${tafsir.id}`],
    label: 'the selected Tafsir',
    fallbackName: tafsirName(tafsir),
  };
}

export function missingOfflineRequirements(
  requirements: readonly OfflineRequirement[],
  installed: ReadonlySet<string>,
): OfflineRequirement[] {
  return requirements.filter(requirement => !requirement.ids.some(id => installed.has(id)));
}

/** Describe one requirement with its catalog label so the download is unambiguous. */
export function describeOfflineRequirement(
  requirement: OfflineRequirement,
  catalogLabels: ReadonlyMap<string, string>,
): string {
  const catalogLabel = requirement.ids
    .map(id => catalogLabels.get(id))
    .find((label): label is string => Boolean(label));
  const name = catalogLabel ?? requirement.fallbackName;
  return name ? `${requirement.label} (“${name}”)` : requirement.label;
}

/**
 * Explain a fetch-limit failure by naming the offline databases that would make
 * the same range local. This keeps the protection cap meaningful while telling
 * the user exactly what to download instead of leaving a bare "limit" message.
 */
export function offlineFetchLimitMessage(options: OfflineLimitMessageOptions): string {
  const { kind, limit, providerName, requirements, installed, catalogLabels } = options;
  if (!requirements) {
    return `${kind} fetch limit is ${limit} ayahs. ${providerName} has no offline databases to download; raise the ${kind} fetch limit to insert longer ranges.`;
  }
  const missing = missingOfflineRequirements(requirements, installed);
  if (!missing.length) return `${kind} fetch limit is ${limit} ayahs.`;
  const labels = missing.map(requirement => describeOfflineRequirement(requirement, catalogLabels));
  const pronoun = missing.length > 1 ? 'them' : 'it';
  return `${kind} fetch limit is ${limit} ayahs. Not downloaded: ${labels.join(' and ')}. Download ${pronoun} from Settings → General → Offline databases, or raise the ${kind} fetch limit.`;
}
