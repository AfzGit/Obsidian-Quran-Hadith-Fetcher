import type { CollectionDefinition } from '../../domain/models';

export interface AllHadithBooksCollection extends CollectionDefinition {
  readonly slug: string;
  readonly totalHadiths: number;
}

const c = (id: string, name: string, author: string, slug: string, totalHadiths: number): AllHadithBooksCollection =>
  ({ id, name, author, providerId: 'all-hadith-books', slug, totalHadiths });

export const ALL_HADITH_BOOKS_COLLECTIONS: readonly AllHadithBooksCollection[] = [
  c('bukhari', 'Sahih Al-Bukhari', 'Imam Muhammad Ibn Ismail Al-Bukhari', 'bukhari', 7277),
  c('muslim', 'Sahih Muslim', 'Imam Muslim Ibn Al-Hajjaj Al-Naysaburi', 'muslim', 7459),
  c('abudawud', 'Sunan Abi Dawud', 'Imam Sulayman Ibn Al-Ashath Abu Dawud Al-Sijistani', 'abudawud', 5276),
  c('tirmidhi', "Jami' At-Tirmidhi", 'Imam Abu Isa Muhammad Ibn Isa At-Tirmidhi', 'tirmidhi', 4053),
  c('nasai', "Sunan An-Nasa'i", "Imam Ahmad Ibn Shu'ayb An-Nasa'i", 'nasai', 5768),
  c('ibnmajah', 'Sunan Ibn Majah', 'Imam Muhammad Ibn Yazid Ibn Majah Al-Qazwini', 'ibnmajah', 4345),
  c('malik', 'Muwatta Malik', 'Imam Malik Ibn Anas', 'malik', 1985),
  c('ahmad', 'Musnad Ahmad Ibn Hanbal', 'Imam Ahmad Ibn Hanbal', 'ahmed', 1374),
  c('darimi', 'Sunan Ad-Darimi', 'Imam Abu Muhammad Abd Al-Rahman Ibn Abd Allah Al-Darimi', 'darimi', 3406),
  c('riyadussalihin', 'Riyad As-Salihin', 'Imam Yahya Ibn Sharaf Al-Nawawi', 'riyad-al-salihin', 1896),
  c('shamail_muhammadiyah', "Shama'il Muhammadiyah", 'Imam Tirmidhi', 'shamail-al-muhammadiyah', 402),
  c('bulugh_almaram', 'Bulugh Al-Maram', 'Ibn Hajar Al-Asqalani', 'bulugh-al-maram', 1767),
  c('aladab_almufrad', 'Al-Adab Al-Mufrad', 'Imam Muhammad Ibn Ismail Al-Bukhari', 'al-adab-al-mufrad', 1326),
  c('mishkat_almasabih', 'Mishkat Al-Masabih', 'Al-Khatib Al-Tabrizi', 'mishkat-al-masabih', 4428),
  c('nawawi40', 'The Forty Hadith of Imam Nawawi', 'Imam Yahya Ibn Sharaf Al-Nawawi', 'nawawi-40', 42),
  c('qudsi40', 'The Forty Hadith Qudsi', '', 'qudsi-40', 40),
  c('shahwaliullah40', 'The Forty Hadith of Shah Waliullah', 'Shah Waliullah Dahlawi', 'waliullah-40', 40),
];

export const ALL_HADITH_BOOKS_COLLECTION_BY_ID: ReadonlyMap<string, AllHadithBooksCollection> =
  new Map(ALL_HADITH_BOOKS_COLLECTIONS.map(collection => [collection.id, collection]));
