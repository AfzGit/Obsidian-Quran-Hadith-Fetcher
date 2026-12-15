export type ProviderKind = 'quran' | 'hadith' | 'tafsir';

export interface ProviderCapabilities {
  arabicText: boolean; englishTranslation: boolean; multipleTranslations: boolean; collectionListing: boolean; rangeRetrieval: boolean;
  grading: boolean; metadata: boolean; directSourceUrls: boolean; search: boolean;
  /** True when fetched Quran responses include translation footnotes. */
  quranFootnotes?: boolean;
  /** True when one Hadith request normally downloads the provider's whole book. */
  wholeBookDownload?: boolean;
}

export interface ProviderMetadata { id: string; name: string; kind: ProviderKind; baseUrl: string; projectUrl: string; }

export interface SourceMetadata {
  providerId: string; providerName: string; sourceUrl: string; retrievedAt: string;
  translationId?: string; translationName?: string; collectionId?: string; collectionName?: string;
}

export interface QuranReference { kind: 'quran'; surah: number; startAyah: number; endAyah: number; }

export interface HadithReference {
  kind: 'hadith'; collectionId: string; hadithNumber: number | string; endHadithNumber?: number | string;
  /** Muslim's provider-local sequence rather than the canonical Sunnah-style reference. */
  referenceSystem?: 'canonical' | 'provider';
}

export interface Ayah { reference: QuranReference & { startAyah: number; endAyah: number }; arabic?: string; translation?: Translation; footnotes?: QuranFootnote[]; }
export interface QuranFootnote { number: number; text: string; }
export interface Translation { id: string; language: string; name: string; text: string; providerId: string; }
export interface QuranResult { kind: 'quran'; reference: QuranReference; surahName: string; ayahs: Ayah[]; tafsir?: TafsirResult; source: SourceMetadata; }

export interface TafsirDefinition { id: string; name: string; author?: string; language: string; providerId: string; groupId: string; groupName: string; }
export interface TafsirAyah { reference: QuranReference; text?: string; }
export interface TafsirResult { kind: 'tafsir'; reference: QuranReference; name: string; language: string; ayahs: TafsirAyah[]; source: SourceMetadata; }
export interface HadithGrade { id: string; text: string; author?: string; }

export interface HadithResult {
  kind: 'hadith'; reference: HadithReference; collectionName: string; title?: string;
  arabicIsnad?: string; arabic?: string; englishIsnad?: string; english?: string;
  grades: HadithGrade[]; source: SourceMetadata;
}

/** Base Quran range layout chosen per fetch; sub-settings below are per-base. */
export type QuranRangeBase = 'line-by-line' | 'merge-ayahs' | 'side-by-side-table';
/** Merge-mode ayah numbering: 'off' none; 'arabic'/'english' both blocks; 'both' Arabic block Arabic-Indic and translation block Western. */
export type QuranMergeNumbering = 'off' | 'arabic' | 'english' | 'both';
/** Table-mode numbering: 'off' no '#' column; 'arabic' last with Arabic-Indic digits; 'english' first with Western digits. */
export type QuranTableNumbering = 'off' | 'arabic' | 'english';

export interface OutputOptions {
  arabic: boolean; english: boolean; grading: boolean; link: boolean;
  quranRangeBase: QuranRangeBase; quranLineByLineAlternate: boolean; quranLineByLineNumbering: boolean;
  quranMergeMushafLike: boolean; quranMergeNumbering: QuranMergeNumbering; quranTableNumbering: QuranTableNumbering;
  quranFootnotes: boolean; tafsir: boolean; hadithSeparateIsnad: boolean; debugText: boolean;
}

export interface TranslationDefinition { id: string; language: string; name: string; author?: string; providerId: string; }
export interface CollectionDefinition { id: string; name: string; providerId: string; author?: string; arabicEdition?: string; englishEdition?: string; }
export type CacheKey = string;
export interface CacheEntry<T> { version: 1; key: CacheKey; storedAt: number; value: T; }
