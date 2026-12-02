import type { HttpClient } from '../../core/http';
import type { OfflineDatabaseDefinition } from '../../domain/offline';
import { languageName, normalizeLanguageCode } from '../../core/languages';
import { AppError } from '../../core/errors';

const DUMPS = 'https://api.quranpedia.net/dumps';
const TRANSLATION_BASE = 'https://api.quranpedia.net/translation-books';

interface ManifestFile {
  name: string;
  dataset: string;
  section: string;
  title?: string;
  bytes: number;
  sha256: string;
}
interface ManifestBundle {
  name: string;
  bytes: number;
  built_at?: string;
}
interface ManifestArchive {
  name: string;
  bytes: number;
  built_at?: string;
}
interface ManifestTranslationBook {
  name: string;
  title: string;
  language: string;
  bytes: number;
  url?: string;
}
interface RemovedBooks {
  books: number[];
  removed_at?: string;
  reason?: string;
}
export interface QuranpediaManifest {
  version: string;
  generated_at?: string;
  bundles: Record<string, ManifestBundle>;
  archives: Record<string, ManifestArchive>;
  files: ManifestFile[];
  translation_books: ManifestTranslationBook[];
  removed_books?: RemovedBooks[];
}

export async function loadQuranpediaManifest(
  http: HttpClient,
  signal: AbortSignal,
): Promise<QuranpediaManifest> {
  const raw = (await http.getJson<unknown>(`${DUMPS}/manifest.json`, signal)).json;
  if (!raw || typeof raw !== 'object') throw new AppError('Quranpedia returned an invalid dump manifest.', 'parse');
  const manifest = raw as Partial<QuranpediaManifest>;
  return {
    version: typeof manifest.version === 'string' ? manifest.version : 'unknown',
    generated_at: manifest.generated_at,
    bundles: manifest.bundles && typeof manifest.bundles === 'object' ? manifest.bundles : {},
    archives: manifest.archives && typeof manifest.archives === 'object' ? manifest.archives : {},
    files: Array.isArray(manifest.files) ? manifest.files.filter((file): file is ManifestFile => Boolean(file && typeof file.name === 'string' && typeof file.sha256 === 'string')) : [],
    translation_books: Array.isArray(manifest.translation_books) ? manifest.translation_books.filter((book): book is ManifestTranslationBook => Boolean(book && typeof book.name === 'string')) : [],
    removed_books: Array.isArray(manifest.removed_books) ? manifest.removed_books : [],
  };
}

function removedIds(manifest: QuranpediaManifest): Set<string> {
  const ids = new Set<string>();
  for (const group of manifest.removed_books ?? []) {
    for (const id of group.books ?? []) ids.add(String(id));
  }
  return ids;
}

function datasetBookId(dataset: string): string | undefined {
  const match = /-(\d+)$/u.exec(dataset);
  return match?.[1];
}

function sectionKind(section: string): 'quran' | 'tafsir' {
  return section === 'tafsir_books' ? 'tafsir' : 'quran';
}

function sectionLabel(section: string): string {
  return section
    .replace(/_/gu, ' ')
    .replace(/\b\w/gu, character => character.toUpperCase());
}

function entryHashes(files: readonly ManifestFile[]): Record<string, string> {
  return Object.fromEntries(files.filter(file => file.name && file.sha256).map(file => [file.name, file.sha256]));
}

export function quranpediaOfflineDefinitions(manifest: QuranpediaManifest): OfflineDatabaseDefinition[] {
  const definitions: OfflineDatabaseDefinition[] = [];
  const removed = removedIds(manifest);
  const allHashes = entryHashes(manifest.files);

  for (const [key, bundle] of Object.entries(manifest.bundles)) {
    if (!bundle?.name) continue;
    const label = key === 'complete' ? 'Quranpedia — Complete Database' : key === 'core' ? 'Quranpedia — Core Database' : `Quranpedia — ${key} Database`;
    definitions.push({
      id: `quranpedia:${key}`,
      providerId: 'quranpedia',
      kind: 'quran',
      category: 'quran',
      categories: ['quran', 'quran-translation'],
      label,
      description: `Official Quranpedia ${key} dump ${manifest.version}. Downloads ${bundle.name} directly and extracts its JSON datasets.`,
      languages: ['ar'],
      parts: [{
        id: 'archive',
        label: bundle.name,
        url: `${DUMPS}/${bundle.name}`,
        fileName: bundle.name,
        format: 'zip',
        entryHashes: allHashes,
      }],
    });
  }

  for (const file of manifest.files) {
    if (!file.name || !file.dataset) continue;
    const bookId = datasetBookId(file.dataset);
    if (bookId && removed.has(bookId)) continue;
    const kind = sectionKind(file.section);
    definitions.push({
      id: `quranpedia:${file.dataset}`,
      providerId: 'quranpedia',
      kind,
      category: kind === 'tafsir' ? 'tafsir' : 'quran',
      categories: kind === 'tafsir' ? ['tafsir'] : ['quran'],
      label: file.title?.trim() || file.dataset,
      description: `Official Quranpedia ${file.section.replace(/_/gu, ' ')} dataset ${file.dataset} from dump ${manifest.version}.`,
      languages: ['ar'],
      parts: [{
        id: 'file',
        label: file.name,
        url: `${DUMPS}/${file.name}`,
        fileName: file.name,
        format: 'json',
        encoding: 'gzip',
        sha256: file.sha256,
      }],
    });
  }

  for (const [section, archive] of Object.entries(manifest.archives)) {
    if (!archive?.name) continue;
    const kind = sectionKind(section);
    const hashes = entryHashes(manifest.files.filter(file => file.section === section));
    definitions.push({
      id: `quranpedia:archive-${section}`,
      providerId: 'quranpedia',
      kind,
      category: kind === 'tafsir' ? 'tafsir' : 'quran',
      categories: kind === 'tafsir' ? ['tafsir'] : ['quran'],
      label: `Quranpedia — ${sectionLabel(section)} Archive`,
      description: `Official Quranpedia ${sectionLabel(section)} archive from dump ${manifest.version}.`,
      languages: ['ar'],
      parts: [{
        id: 'archive',
        label: archive.name,
        url: `${DUMPS}/${archive.name}`,
        fileName: archive.name,
        format: 'zip',
        entryHashes: hashes,
      }],
    });
  }

  for (const book of manifest.translation_books) {
    const id = /^(\d+)\.json$/u.exec(book.name)?.[1];
    if (!id || removed.has(id)) continue;
    const language = normalizeLanguageCode(book.language || 'en');
    definitions.push({
      id: `quranpedia:translation-${id}`,
      providerId: 'quranpedia',
      kind: 'quran',
      category: 'quran-translation',
      categories: ['quran-translation'],
      label: `${book.title || `Translation ${id}`} — ${languageName(language)}`,
      description: `Official Quranpedia translation book ${id} from dump ${manifest.version}.`,
      languages: [language],
      parts: [{
        id: 'file',
        label: book.title || id,
        url: `${TRANSLATION_BASE}/${id}.json`,
        fileName: `${id}.json`,
      }],
    });
  }

  return definitions;
}

export interface QuranpediaMushafData {
  surahs: Map<number, Map<number, string>>;
}

export function parseQuranpediaMushaf(raw: unknown): QuranpediaMushafData | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = (raw as { data?: unknown }).data;
  if (!data || typeof data !== 'object') return null;
  const surahsRaw = (data as { surahs?: unknown }).surahs;
  if (!Array.isArray(surahsRaw)) return null;
  const surahs = new Map<number, Map<number, string>>();
  for (const surahRaw of surahsRaw) {
    if (!surahRaw || typeof surahRaw !== 'object') continue;
    const surahId = Number((surahRaw as { id?: unknown }).id);
    const ayahsRaw = (surahRaw as { ayahs?: unknown }).ayahs;
    if (!Number.isInteger(surahId) || !Array.isArray(ayahsRaw)) continue;
    const ayahs = new Map<number, string>();
    for (const ayahRaw of ayahsRaw) {
      if (!ayahRaw || typeof ayahRaw !== 'object') continue;
      const number = Number((ayahRaw as { number?: unknown }).number);
      const text = (ayahRaw as { text?: unknown }).text;
      if (Number.isInteger(number) && typeof text === 'string' && text.trim()) ayahs.set(number, text.trim());
    }
    if (ayahs.size) surahs.set(surahId, ayahs);
  }
  return surahs.size ? { surahs } : null;
}

export function parseQuranpediaTranslation(raw: unknown): Map<string, string> {
  if (!raw || typeof raw !== 'object') return new Map();
  const ayahsRaw = (raw as { ayahs?: unknown }).ayahs;
  if (!Array.isArray(ayahsRaw)) return new Map();
  const ayahs = new Map<string, string>();
  for (const row of ayahsRaw) {
    if (!row || typeof row !== 'object') continue;
    const number = Number((row as { ayah_number?: unknown }).ayah_number);
    const surah = Number((row as { surah_number?: unknown }).surah_number);
    const text = (row as { translated_text?: unknown }).translated_text;
    if (surah && Number.isInteger(number) && typeof text === 'string' && text.trim()) ayahs.set(`${surah}:${number}`, text);
  }
  return ayahs;
}
