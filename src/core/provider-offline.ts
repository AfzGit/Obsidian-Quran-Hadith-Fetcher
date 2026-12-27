import type { InstalledOfflineDatabase, OfflineDatabaseDefinition } from '../domain/offline';
import type { ProviderKind } from '../domain/models';
import {
  DEFAULT_TANZIL_QURAN_TEXT, isTanzilQuranTextId, tanzilQuranTextDefinition,
} from '../providers/tanzil/catalog';

export interface ProviderOfflineItem {
  readonly id: string;
  readonly label: string;
  readonly installed: boolean;
  readonly definition?: OfflineDatabaseDefinition;
}

export interface ProviderOfflineTarget {
  readonly kind: ProviderKind;
  readonly providerId: string;
  /** Translation book, Hadith language, or Tafsir name used in the setting title/description. */
  readonly selectionLabel: string;
  /** True when the provider has any published offline dataset or installed copy. */
  readonly providerHasDatasets: boolean;
  readonly items: readonly ProviderOfflineItem[];
  readonly missing: readonly ProviderOfflineItem[];
  readonly installed: readonly ProviderOfflineItem[];
  /** True when at least one item is missing and every missing item can be downloaded. */
  readonly canDownloadMissing: boolean;
  readonly allInstalled: boolean;
}

export interface QuranOfflineTargetSelection {
  readonly providerId: string;
  readonly translationId: string;
  readonly translationLabel: string;
  readonly tanzilQuranText?: string;
}

export interface HadithOfflineTargetSelection {
  readonly providerId: string;
  readonly translationId: string;
  readonly languageLabel: string;
}

export interface TafsirOfflineTargetSelection {
  readonly providerId: string;
  readonly tafsirId: string;
  readonly tafsirLabel: string;
}

interface RequiredItem { readonly id: string; readonly fallbackLabel: string; readonly alternativeIds?: readonly string[]; }

function buildTarget(
  kind: ProviderKind, providerId: string, selectionLabel: string, required: readonly RequiredItem[],
  providerHasDatasets: boolean, catalog: readonly OfflineDatabaseDefinition[], installed: readonly InstalledOfflineDatabase[],
): ProviderOfflineTarget {
  const definitions = new Map(catalog
    .filter(definition => definition.providerId === providerId && definition.kind === kind && !definition.dataset?.removed)
    .map(definition => [definition.id, definition]));
  const installedMap = new Map(installed
    .filter(definition => definition.providerId === providerId && definition.kind === kind)
    .map(definition => [definition.id, definition]));
  const seen = new Set<string>();
  const items: ProviderOfflineItem[] = [];
  for (const requirement of required) {
    const ids = [requirement.id, ...(requirement.alternativeIds ?? [])]
      .filter((id, index, all) => Boolean(id) && all.indexOf(id) === index);
    const installedRecord = ids.map(id => installedMap.get(id)).find((item): item is InstalledOfflineDatabase => item !== undefined);
    const definition = installedRecord
      ? definitions.get(installedRecord.id)
      : ids.map(id => definitions.get(id)).find((item): item is OfflineDatabaseDefinition => item !== undefined);
    const itemId = installedRecord?.id ?? definition?.id ?? requirement.id;
    if (seen.has(itemId)) continue;
    seen.add(itemId);
    const downloadable = definition && definition.parts.length > 0 ? definition : undefined;
    items.push({
      id: itemId,
      label: definition?.label ?? installedRecord?.label ?? requirement.fallbackLabel,
      installed: Boolean(installedRecord),
      ...(downloadable ? { definition: downloadable } : {}),
    });
  }
  const missing = items.filter(item => !item.installed);
  const installedItems = items.filter(item => item.installed);
  return {
    kind, providerId, selectionLabel, providerHasDatasets, items, missing, installed: installedItems,
    canDownloadMissing: missing.length > 0 && missing.every(item => item.definition !== undefined),
    allInstalled: items.length > 0 && missing.length === 0,
  };
}

function providerDefinitionCount(kind: ProviderKind, providerId: string, catalog: readonly OfflineDatabaseDefinition[], installed: readonly InstalledOfflineDatabase[]): boolean {
  return catalog.some(definition => definition.providerId === providerId && definition.kind === kind && !definition.dataset?.removed)
    || installed.some(definition => definition.providerId === providerId && definition.kind === kind);
}

export function buildQuranProviderOfflineTarget(
  selection: QuranOfflineTargetSelection, catalog: readonly OfflineDatabaseDefinition[], installed: readonly InstalledOfflineDatabase[],
): ProviderOfflineTarget {
  const translation: RequiredItem = { id: '', fallbackLabel: selection.translationLabel };
  let required: RequiredItem[] = [];
  switch (selection.providerId) {
    case 'quran-api':
      required = [{ id: 'quran-api:arabic', fallbackLabel: 'Quran Arabic database' }, { ...translation, id: `quran-api:${selection.translationId}` }];
      break;
    case 'quran-project':
      required = [{ id: 'quran-project:complete', fallbackLabel: 'Quran Project — Complete Quran' }];
      break;
    case 'quranenc':
      required = [{ ...translation, id: `quranenc:${selection.translationId}` }, { id: 'quranenc:arabic', fallbackLabel: 'Quran Arabic database' }];
      break;
    case 'quranpedia':
      required = [
        { ...translation, id: `quranpedia:translation-${selection.translationId}` },
        { id: 'quranpedia:core', alternativeIds: ['quranpedia:complete'], fallbackLabel: 'Quranpedia — Core Database' },
      ];
      break;
    case 'tanzil': {
      const style = isTanzilQuranTextId(selection.tanzilQuranText) ? selection.tanzilQuranText : DEFAULT_TANZIL_QURAN_TEXT;
      required = [
        { id: `tanzil:${style}`, fallbackLabel: `Tanzil Quran Text — ${tanzilQuranTextDefinition(style).name}` },
        { ...translation, id: `tanzil:${selection.translationId}` },
      ];
      break;
    }
    default: break;
  }
  return buildTarget('quran', selection.providerId, selection.translationLabel, required,
    providerDefinitionCount('quran', selection.providerId, catalog, installed), catalog, installed);
}

export function buildHadithProviderOfflineTarget(
  selection: HadithOfflineTargetSelection, catalog: readonly OfflineDatabaseDefinition[], installed: readonly InstalledOfflineDatabase[],
): ProviderOfflineTarget {
  const providerDefinitions = catalog.filter(definition =>
    definition.providerId === selection.providerId && definition.kind === 'hadith' && !definition.dataset?.removed);
  const providerInstalled = installed.filter(definition => definition.providerId === selection.providerId && definition.kind === 'hadith');
  const matchesTranslation = (id: string): boolean => selection.providerId !== 'hadith-api' || id.endsWith(`:${selection.translationId}`);
  const requiredDefinitions = providerDefinitions.filter(definition => matchesTranslation(definition.id));
  const requiredIds = new Set(requiredDefinitions.map(definition => definition.id));
  const installedOnly = providerInstalled.filter(definition => !requiredIds.has(definition.id) && matchesTranslation(definition.id));
  const required: RequiredItem[] = [
    ...requiredDefinitions.map(definition => ({ id: definition.id, fallbackLabel: definition.label })),
    ...installedOnly.map(definition => ({ id: definition.id, fallbackLabel: definition.label })),
  ];
  return buildTarget('hadith', selection.providerId, selection.languageLabel, required,
    providerDefinitions.length > 0 || providerInstalled.length > 0, catalog, installed);
}

export function buildTafsirProviderOfflineTarget(
  selection: TafsirOfflineTargetSelection, catalog: readonly OfflineDatabaseDefinition[], installed: readonly InstalledOfflineDatabase[],
): ProviderOfflineTarget {
  const providerDefinitions = catalog.filter(definition =>
    definition.providerId === selection.providerId && definition.kind === 'tafsir' && !definition.dataset?.removed);
  const providerInstalled = installed.filter(definition => definition.providerId === selection.providerId && definition.kind === 'tafsir');
  const targetId = `${selection.providerId}:${selection.tafsirId}`;
  const exists = providerDefinitions.some(definition => definition.id === targetId) || providerInstalled.some(definition => definition.id === targetId);
  const required: RequiredItem[] = selection.tafsirId && (exists || selection.providerId === 'tafsir-spa5k')
    ? [{ id: targetId, fallbackLabel: selection.tafsirLabel }]
    : [];
  return buildTarget('tafsir', selection.providerId, selection.tafsirLabel, required,
    providerDefinitions.length > 0 || providerInstalled.length > 0, catalog, installed);
}

export function providerOfflineSettingTitle(target: Pick<ProviderOfflineTarget, 'kind' | 'selectionLabel'>): string {
  switch (target.kind) {
    case 'quran':
      return `Download Selected Quran provider's Quran and translation (${target.selectionLabel}) for offline use`;
    case 'hadith':
      return `Download complete Hadith catalog of selected provider in ${target.selectionLabel} for offline use`;
    case 'tafsir':
      return 'Download selected tafsir for offline use:';
  }
}

export function providerOfflineSettingDescription(target: ProviderOfflineTarget): string {
  const notes: string[] = [];
  if (target.kind === 'tafsir' && target.selectionLabel) notes.push(`Selected: ${target.selectionLabel}.`);
  if (!target.providerHasDatasets && target.items.length === 0) {
    notes.push('No offline database is available for this provider.');
    return notes.join(' ');
  }
  if (target.items.length === 0) {
    if (target.kind === 'hadith') notes.push(`No offline Hadith catalog is available for ${target.selectionLabel}.`);
    else if (target.kind === 'tafsir') notes.push(`No offline Tafsir database is available for ${target.selectionLabel}.`);
    else notes.push(`No offline Quran database is available for ${target.selectionLabel}.`);
    return notes.join(' ');
  }
  if (target.installed.length) notes.push(`Downloaded: ${target.installed.map(item => item.label).join(', ')}.`);
  if (target.missing.length) {
    notes.push(`Missing: ${target.missing.map(item => item.label).join(', ')}.`);
    const unavailable = target.missing.filter(item => !item.definition);
    if (unavailable.length) notes.push(`Not available offline: ${unavailable.map(item => item.label).join(', ')}.`);
  } else {
    notes.push('All selected databases are downloaded.');
  }
  return notes.join(' ');
}
