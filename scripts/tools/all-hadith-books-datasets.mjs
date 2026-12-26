import { gzipSync } from 'node:zlib';

/**
 * All Hadith Books' downloadable collections. Keep this list in sync with
 * `src/providers/all-hadith-books/collections.ts`; the provider only accepts
 * references to those IDs, so publishing an unknown book would install data
 * that can never be fetched.
 */
export const ALL_HADITH_BOOKS_COLLECTIONS = [
  { id: 'bukhari', name: 'Sahih Al-Bukhari', slug: 'bukhari', totalHadiths: 7277 },
  { id: 'muslim', name: 'Sahih Muslim', slug: 'muslim', totalHadiths: 7459 },
  { id: 'abudawud', name: 'Sunan Abi Dawud', slug: 'abudawud', totalHadiths: 5276 },
  { id: 'tirmidhi', name: "Jami' At-Tirmidhi", slug: 'tirmidhi', totalHadiths: 4053 },
  { id: 'nasai', name: "Sunan An-Nasa'i", slug: 'nasai', totalHadiths: 5768 },
  { id: 'ibnmajah', name: 'Sunan Ibn Majah', slug: 'ibnmajah', totalHadiths: 4345 },
  { id: 'malik', name: 'Muwatta Malik', slug: 'malik', totalHadiths: 1985 },
  { id: 'ahmad', name: 'Musnad Ahmad Ibn Hanbal', slug: 'ahmed', totalHadiths: 1374 },
  { id: 'darimi', name: 'Sunan Ad-Darimi', slug: 'darimi', totalHadiths: 3406 },
  { id: 'riyadussalihin', name: 'Riyad As-Salihin', slug: 'riyad-al-salihin', totalHadiths: 1896 },
  { id: 'shamail_muhammadiyah', name: "Shama'il Muhammadiyah", slug: 'shamail-al-muhammadiyah', totalHadiths: 402 },
  { id: 'bulugh_almaram', name: 'Bulugh Al-Maram', slug: 'bulugh-al-maram', totalHadiths: 1767 },
  { id: 'aladab_almufrad', name: 'Al-Adab Al-Mufrad', slug: 'al-adab-al-mufrad', totalHadiths: 1326 },
  { id: 'mishkat_almasabih', name: 'Mishkat Al-Masabih', slug: 'mishkat-al-masabih', totalHadiths: 4428 },
  { id: 'nawawi40', name: 'The Forty Hadith of Imam Nawawi', slug: 'nawawi-40', totalHadiths: 42 },
  { id: 'qudsi40', name: 'The Forty Hadith Qudsi', slug: 'qudsi-40', totalHadiths: 40 },
  { id: 'shahwaliullah40', name: 'The Forty Hadith of Shah Waliullah', slug: 'waliullah-40', totalHadiths: 40 },
];

export function datasetKeyForCollection(collectionId) {
  return `all-hadith-books__${collectionId}`;
}

export function datasetMetadataForCollection(collection) {
  return {
    providerId: 'all-hadith-books',
    kind: 'hadith',
    label: collection.name,
    description: `Complete Arabic and English ${collection.name} database from All Hadith Books.`,
    categories: ['hadith'],
    languages: ['ar', 'en'],
  };
}

/** Convert a canonical Muslim reference such as 204.01 or 204a into a crosswalk key. */
export function normalizeMuslimCanonicalNumber(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const text = String(value).trim().toLowerCase();
  if (!text) return undefined;
  const match = /^(\d+)(?:\.(\d+))?$/u.exec(text);
  if (!match) return /^\d+[a-z]$/u.test(text) ? text : undefined;
  const base = String(Number(match[1]));
  if (!/^\d+$/u.test(base) || Number(base) <= 0) return undefined;
  if (match[2] === undefined) return base;
  const part = Number(match[2]);
  if (!Number.isInteger(part) || part < 1 || part > 26) return undefined;
  return `${base}${String.fromCharCode(96 + part)}`;
}

/** Build the compact canonical Muslim reference -> (chapter, number-in-chapter) map. */
export function buildMuslimCrosswalk(rawEdition) {
  if (!rawEdition || typeof rawEdition !== 'object' || Array.isArray(rawEdition) || !Array.isArray(rawEdition.hadiths)) {
    throw new Error('Sahih Muslim reference metadata has no hadiths array.');
  }
  const index = {};
  for (const item of rawEdition.hadiths) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const canonical = normalizeMuslimCanonicalNumber(item.arabicnumber);
    const reference = item.reference;
    if (!canonical || Object.hasOwn(index, canonical)) continue;
    if (!reference || typeof reference !== 'object' || Array.isArray(reference)) continue;
    const chapterId = Number(reference.book);
    const localId = Number(reference.hadith);
    if (!Number.isInteger(chapterId) || chapterId < 1 || !Number.isInteger(localId) || localId < 1) continue;
    index[canonical] = { chapterId, localId };
  }
  if (!Object.keys(index).length) throw new Error('Sahih Muslim reference metadata produced an empty crosswalk.');
  return index;
}

export function bundleAllHadithBooks(collectionId, rawBook, crosswalk) {
  if (!Array.isArray(rawBook) || rawBook.length === 0) {
    throw new Error(`All Hadith Books book ${collectionId} is not a non-empty JSON array.`);
  }
  if (!rawBook.every(item => item && typeof item === 'object' && !Array.isArray(item))) {
    throw new Error(`All Hadith Books book ${collectionId} contains a non-object entry.`);
  }
  const parts = { book: rawBook };
  if (collectionId === 'muslim') {
    if (!crosswalk || typeof crosswalk !== 'object' || Array.isArray(crosswalk) || !Object.keys(crosswalk).length) {
      throw new Error('All Hadith Books Sahih Muslim needs a non-empty canonical crosswalk.');
    }
    parts.crosswalk = crosswalk;
  }
  return { version: 1, id: `all-hadith-books:${collectionId}`, parts };
}

export function gzipAllHadithBooks(collectionId, rawBook, crosswalk) {
  return gzipSync(Buffer.from(JSON.stringify(bundleAllHadithBooks(collectionId, rawBook, crosswalk))));
}
