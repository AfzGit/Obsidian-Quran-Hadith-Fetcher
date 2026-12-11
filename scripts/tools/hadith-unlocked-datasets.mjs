import { gzipSync } from 'node:zlib';

/**
 * Hadith Unlocked's downloadable collections. Keep this list in sync with
 * `src/providers/hadith-unlocked/collections.ts`; the provider only accepts
 * references to those IDs, so publishing an unknown book would install data
 * that can never be fetched.
 */
export const HADITH_UNLOCKED_COLLECTIONS = [
  { id: 'ibnrajab50', name: "Jami' Al-Ulum wal-Hikam", author: 'Abd Al-Rahman Ibn Ahmad Ibn Rajab Al-Hanbali' },
  { id: 'riyad', name: 'Riyad As-Salihin', author: 'Abu Zakariyya Yahya Ibn Sharaf Al-Nawawi' },
  { id: 'adab', name: 'Al-Adab Al-Mufrad', author: 'Abu Abdullah Muhammad Ibn Ismail Al-Bukhari' },
  { id: 'shamail', name: "Ash-Shama'il Al-Muhammadiyyah", author: 'Abu Isa Muhammad Ibn Isa Al-Tirmidhi' },
  { id: 'lulu-marjan', name: "Al-Lu'lu' wal-Marjan", author: 'Muhammad Fuad Abd Al-Baqi' },
  { id: 'bukhari', name: 'Sahih Al-Bukhari', author: 'Muhammad Ibn Ismail Al-Bukhari' },
  { id: 'muslim', name: 'Sahih Al-Muslim', author: 'Muslim Ibn Al-Hajjaj' },
  { id: 'abudawud', name: 'Sunan Abi Dawud', author: 'Abu Dawud Sulayman Ibn Ishaq Al-Sijistani' },
  { id: 'tirmidhi', name: 'Sunan At-Tirmidhi', author: 'Abu Isa Muhammad Ibn Isa Al-Tirmidhi' },
  { id: 'nasai', name: "Sunan An-Nasa'i", author: 'Abu Abd Al-Rahman Ahmad Al-Nasai' },
  { id: 'ibnmajah', name: 'Sunan Ibn Majah', author: 'Abu Abdullah Muhammad Ibn Yazid Ibn Majah Al-Qazwini' },
  { id: 'darimi', name: 'Sunan Ad-Darimi', author: 'Abu Muhammad Abdullah Ibn Abd Al-Rahman Al-Darimi Al-Samarqandi' },
  { id: 'ahmad', name: 'Musnad Ahmad', author: 'Abu Abdullah Ahmad Ibn Hanbal' },
  { id: 'malik', name: 'Muwatta Malik', author: 'Malik Ibn Anas' },
  { id: 'hakim', name: 'Al-Mustadrak', author: 'Abu Abdullah Muhammad Ibn Abdullah Al-Hakim Al-Naysaburi' },
  { id: 'ibnhibban', name: 'Sahih Ibn Hibban', author: 'Muhammad Ibn Hibban Al-Busti' },
  { id: 'ibnkhuzaymah', name: 'Sahih Ibn Khuzaymah', author: 'Abu Bakr Muhammad Ibn Ishaq Ibn Khuzaymah' },
  { id: 'bazzar', name: 'Musnad Al-Bazzar', author: 'Abu Bakr Ahmad Ibn Amr Al-Bazzar' },
  { id: 'daraqutni', name: 'Sunan Ad-Daraqutni', author: 'Abu Al-Hasan Ali Ibn Umar Al-Daraqutni' },
  { id: 'abdalrazzaq', name: 'Musannaf Abd Ar-Razzaq', author: 'Abu Bakr Abd Al-Razzaq Ibn Hammam Al-Sanani' },
  { id: 'ibnabishaybah', name: 'Musannaf Ibn Abi Shaybah', author: 'Abu Bakr Abdullah Ibn Muhammad Ibn Abu Shaybah' },
  { id: 'nasai-kubra', name: "As-Sunan Al-Kubra (An-Nasa'i)", author: 'Abu Abd Al-Rahman Ahmad Al-Nasai' },
  { id: 'bayhaqi', name: 'As-Sunan Al-Kubra (Al-Bayhaqi)', author: 'Abu Bakr Ahmad Ibn Al-Husayn Al-Bayhaqi' },
  { id: 'tayalisi', name: 'Musnad At-Tayalisi', author: 'Abu Dawud Sulayman Ibn Dawud Al-Tayalisi' },
  { id: 'abuyaala', name: "Musnad Abu Ya'la", author: 'Abu Yaala Ahmad Ibn Ali Al-Mawsili' },
  { id: 'matalib', name: 'Al-Matalib Al-Aliya', author: 'Ibn Hajar Al-Asqalani' },
  { id: 'tabarani-saghir', name: "Al-Mu'jam As-Saghir", author: 'Abu Al-Qasim Sulayman Ibn Ahmad Al-Tabarani' },
  { id: 'tabarani-awsat', name: "Al-Mu'jam Al-Awsat", author: 'Abu Al-Qasim Sulayman Ibn Ahmad Al-Tabarani' },
  { id: 'tabarani', name: "Al-Mu'jam Al-Kabir", author: 'Abu Al-Qasim Sulayman Ibn Ahmad Al-Tabarani' },
  { id: 'suyuti', name: 'Suyuti', author: 'Jalal Al-Din Abd Al-Rahman Ibn Abi Bakr Al-Suyuti' },
  { id: 'yawm-laylah', name: 'Morning and Evening Routines by Nasai', author: 'Abu Abd al-Rahman Ahmad al-Nasai' },
  { id: 'nawawi40', name: 'Forty Hadith of al-Nawawi', author: 'Abu Zakariyya Yahya b. Sharaf al-Nawawi' },
  { id: 'adhkar', name: 'Book of Adhkar by Nawawi', author: 'Abu Zakariyya Yahya b. Sharaf al-Nawawi' },
  { id: 'mujtaba', name: 'al-Mujtaba: Morning and Evening Daily Routines', author: 'Ali Hasan Faraj al-Rubi' },
  { id: 'mishkat', name: 'Mishkat al-Masabih', author: 'Muhammad b. Abdullah al-Khatib al-Tabrizi' },
  { id: 'shuab', name: 'Shuab al-Iman', author: 'Abu Bakr al-Bayhaqi' },
];

export function datasetKeyForCollection(collectionId) {
  return `hadith-unlocked__${collectionId}`;
}

export function datasetMetadataForCollection(collection) {
  return {
    providerId: 'hadith-unlocked',
    kind: 'hadith',
    label: collection.name,
    description: `Complete Arabic and English ${collection.name} database from Hadith Unlocked.`,
    categories: ['hadith'],
    languages: ['ar', 'en'],
  };
}

/**
 * The download endpoint returns `{ book, entries: [] }`. Store that payload as
 * the bundle's `book` part so the provider parser can read it directly; keeping
 * the upstream shape means a refresh only has to replace the file.
 */
export function bundleHadithUnlockedBook(collectionId, raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`Hadith Unlocked book ${collectionId} is not a JSON object.`);
  }
  if (!raw.book || typeof raw.book !== 'object' || Array.isArray(raw.book)) {
    throw new Error(`Hadith Unlocked book ${collectionId} has no book metadata.`);
  }
  if (!Array.isArray(raw.entries) || raw.entries.length === 0) {
    throw new Error(`Hadith Unlocked book ${collectionId} has no entries.`);
  }
  return { version: 1, id: `hadith-unlocked:${collectionId}`, parts: { book: raw } };
}

export function gzipHadithUnlockedBook(collectionId, raw) {
  return gzipSync(Buffer.from(JSON.stringify(bundleHadithUnlockedBook(collectionId, raw))));
}
