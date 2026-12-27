import { gzipSync } from 'node:zlib';

/**
 * Sunnah.com's published collections. Keep this list in sync with
 * `src/providers/sunnahcom/provider.ts` (`BOOKS`) and the snapshot export file
 * names staged by `scripts/stage-sunnahcom.mjs`.
 *
 * `file` is both the staged snapshot asset name and the provider's release
 * asset name; `sourceFile` is the original dated export filename.
 */
export const SUNNAHCOM_COLLECTIONS = [
  { id: 'bukhari', name: 'Sahih Al-Bukhari', file: 'bukhari.json', sourceFile: 'Sahih al-Bukhari - Imam Muhammad ibn Ismail al-Bukhari.json' },
  { id: 'muslim', name: 'Sahih Muslim', file: 'muslim.json', sourceFile: 'Sahih Muslim - Imam Muslim ibn al-Hajjaj al-Naysaburi.json' },
  { id: 'nasai', name: "Sunan An-Nasa'i", file: 'nasai.json', sourceFile: "Sunan an-Nasa'i - Imam Ahmad ibn Shu'ayb an-Nasa'i.json" },
  { id: 'abudawud', name: 'Sunan Abi Dawud', file: 'abudawud.json', sourceFile: "Sunan Abi Dawud - Imam Abu Dawud Sulayman ibn al-Ash'ath as-Sijistani.json" },
  { id: 'tirmidhi', name: "Jami' At-Tirmidhi", file: 'tirmidhi.json', sourceFile: "Jami' at-Tirmidhi - Imam Abu Isa Muhammad ibn Isa at-Tirmidhi.json" },
  { id: 'ibnmajah', name: 'Sunan Ibn Majah', file: 'ibnmajah.json', sourceFile: 'Sunan Ibn Majah - Imam Muhammad ibn Yazid Ibn Majah al-Qazwini.json' },
  { id: 'ahmad', name: 'Musnad Ahmad Ibn Hanbal', file: 'ahmad.json', sourceFile: 'Musnad Ahmad - Imam Ahmad ibn Hanbal.json' },
  { id: 'nawawi40', name: 'The Forty Hadith of Imam Nawawi', file: 'nawawi40.json', sourceFile: "An-Nawawi's 40 Hadith - Imam Yahya ibn Sharaf an-Nawawi.json" },
  { id: 'qudsi40', name: 'The Forty Hadith Qudsi', file: 'qudsi40.json', sourceFile: 'Forty Hadith Qudsi - translated by Ezzeddin Ibrahim and Denys Johnson-Davies.json' },
  { id: 'shahwaliullah40', name: 'The Forty Hadith of Shah Waliullah', file: 'shahwaliullah40.json', sourceFile: 'Forty Hadith of Shah Waliullah Dehlawi - Shah Waliullah Dehlawi.json' },
  { id: 'riyadussalihin', name: 'Riyad As-Salihin', file: 'riyadussalihin.json', sourceFile: 'Riyad as-Salihin - Imam Yahya ibn Sharaf an-Nawawi.json' },
  { id: 'mishkat_almasabih', name: 'Mishkat Al-Masabih', file: 'mishkat.json', sourceFile: 'Mishkat al-Masabih - Wali al-Din Muhammad ibn Abd Allah al-Khatib al-Tabrizi.json' },
  { id: 'aladab_almufrad', name: 'Al-Adab Al-Mufrad', file: 'adab.json', sourceFile: 'Al-Adab al-Mufrad - Imam Muhammad ibn Ismail al-Bukhari.json' },
  { id: 'shamail_muhammadiyah', name: "Shama'il Muhammadiyah", file: 'shamail.json', sourceFile: "Ash-Shama'il al-Muhammadiyah - Imam Abu Isa Muhammad ibn Isa at-Tirmidhi.json" },
  { id: 'bulugh_almaram', name: 'Bulugh Al-Maram', file: 'bulugh.json', sourceFile: 'Bulugh al-Maram - Al-Hafiz Ahmad ibn Ali ibn Hajar al-Asqalani.json' },
  { id: 'hisn', name: 'Hisn al-Muslim (Fortress of the Muslim)', file: 'hisn.json', sourceFile: "Hisn al-Muslim (Fortress of the Muslim) - Sa'id ibn Ali ibn Wahf al-Qahtani.json" },
  { id: 'virtues', name: "Special Virtues of the Qur'an's Chapters and Verses", file: 'virtues.json', sourceFile: "Special Virtues of the Qur'an's Chapters and Verses - Shaykh Suleiman Hani.json" },
];

const BY_ID = new Map(SUNNAHCOM_COLLECTIONS.map(collection => [collection.id, collection]));

export function sunnahComCollection(collectionId) {
  const collection = BY_ID.get(collectionId);
  if (!collection) throw new Error(`Unknown Sunnah.com collection: ${collectionId}`);
  return collection;
}

export function datasetKeyForCollection(collectionId) {
  sunnahComCollection(collectionId);
  return `sunnahcom__${collectionId}`;
}

export function datasetMetadataForCollection(collectionOrId) {
  const collection = typeof collectionOrId === 'string' ? sunnahComCollection(collectionOrId) : collectionOrId;
  if (!collection || !BY_ID.has(collection.id)) throw new Error(`Unknown Sunnah.com collection: ${collectionOrId?.id ?? collectionOrId}`);
  return {
    providerId: 'sunnahcom',
    kind: 'hadith',
    label: collection.name,
    description: `Complete Arabic and English ${collection.name} database from the Sunnah.com snapshot.`,
    categories: ['hadith'],
    languages: ['ar', 'en'],
  };
}

/** Match the provider's accepted upstream shapes: an array or an object with a row array. */
export function extractSunnahComRows(collectionId, raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    for (const field of ['data', 'hadiths', 'rows', 'items']) {
      if (Array.isArray(raw[field])) return raw[field];
    }
  }
  throw new Error(`Sunnah.com book ${collectionId} is not an array or an object with a data/hadiths/rows/items array.`);
}

export function bundleSunnahComBook(collectionId, raw) {
  const collection = sunnahComCollection(collectionId);
  const rows = extractSunnahComRows(collection.id, raw);
  if (rows.length === 0) throw new Error(`Sunnah.com book ${collection.id} has no rows.`);
  if (!rows.every(row => row !== null && typeof row === 'object' && !Array.isArray(row))) {
    throw new Error(`Sunnah.com book ${collection.id} contains a non-object row.`);
  }
  return { version: 1, id: `sunnahcom:${collection.id}`, parts: { book: raw } };
}

export function gzipSunnahComBook(collectionId, raw) {
  return gzipSync(Buffer.from(JSON.stringify(bundleSunnahComBook(collectionId, raw))));
}

export function buildSunnahComMetadataEntries(collections = SUNNAHCOM_COLLECTIONS) {
  const entries = {};
  for (const collection of collections) {
    entries[datasetKeyForCollection(collection.id)] = datasetMetadataForCollection(collection);
  }
  return Object.fromEntries(Object.keys(entries).sort().map(key => [key, entries[key]]));
}
