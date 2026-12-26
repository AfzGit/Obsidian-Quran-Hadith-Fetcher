import type { CollectionDefinition } from '../../domain/models';

export interface SunanCollectionDefinition extends CollectionDefinition {
  /** Numeric book id used by Sunan.io's query API. */
  readonly sunanBookId: number;
  /** Localized book slug used in reader URLs. */
  readonly slug: string;
}

const c = (
  id: string,
  name: string,
  author: string,
  sunanBookId: number,
  slug: string,
): SunanCollectionDefinition => ({ id, name, author, providerId: 'sunan-io', sunanBookId, slug });

export const SUNAN_IO_COLLECTIONS: readonly SunanCollectionDefinition[] = [
  c('bukhari', 'Sahih Al-Bukhari', 'Imam Muhammad Ibn Ismail Al-Bukhari', 1, 'sahih-al-bukhari'),
  c('muslim', 'Sahih Muslim', 'Imam Muslim Ibn Al-Hajjaj Al-Naysaburi', 2, 'sahih-muslim'),
  c('abudawud', 'Sunan Abi Dawud', 'Imam Sulayman Ibn Al-Ashath Abu Dawud Al-Sijistani', 3, 'sunan-abi-dawud'),
  c('tirmidhi', "Jami' At-Tirmidhi", 'Imam Abu Isa Muhammad Ibn Isa At-Tirmidhi', 4, 'jami-al-tirmidhi'),
  c('nasai', "Sunan An-Nasa'i", "Imam Ahmad Ibn Shu'ayb An-Nasa'i", 5, 'sunan-al-nasai'),
  c('ibnmajah', 'Sunan Ibn Majah', 'Imam Muhammad Ibn Yazid Ibn Majah Al-Qazwini', 6, 'sunan-ibn-majah'),
  c('malik', 'Muwatta Malik', 'Imam Malik Ibn Anas', 7, 'muwatta-malik'),
  c('ahmad', 'Musnad Ahmad Ibn Hanbal', 'Imam Ahmad Ibn Hanbal', 8, 'musnad-ahmad'),
  c('darimi', 'Sunan Ad-Darimi', 'Imam Abu Muhammad Abd Al-Rahman Ibn Abd Allah Al-Darimi', 9, 'musnad-al-darimi'),
  c('ibnhibban', 'Sahih Ibn Hibban', 'Imam Muhammad Ibn Hibban Al-Busti', 10, 'sahih-ibn-hibban'),
  c('ibnkhuzaymah', 'Sahih Ibn Khuzaymah', 'Imam Abu Bakr Muhammad Ibn Ishaq Ibn Khuzaymah', 11, 'sahih-ibn-khuzaymah'),
  c('tabarani', "Al-Mu'jam Al-Kabir", 'Imam Abu Al-Qasim Sulayman Ibn Ahmad Al-Tabarani', 12, 'al-mujam-al-kabir'),
  c('tabarani-awsat', "Al-Mu'jam Al-Awsat", 'Imam Abu Al-Qasim Sulayman Ibn Ahmad Al-Tabarani', 13, 'al-mujam-al-awsat'),
  c('tabarani-saghir', "Al-Mu'jam As-Saghir", 'Imam Abu Al-Qasim Sulayman Ibn Ahmad Al-Tabarani', 14, 'al-mujam-al-saghir'),
  c('ibnabishaybah', 'Musannaf Ibn Abi Shaybah', 'Imam Abu Bakr Abdullah Ibn Muhammad Ibn Abi Shaybah', 15, 'musannaf-ibn-abi-shaybah'),
  c('abdalrazzaq', 'Musannaf Abd Ar-Razzaq', 'Imam Abu Bakr Abd Ar-Razzaq Ibn Hammam As-Sanani', 16, 'musannaf-abd-al-razzaq'),
  c('bayhaqi', 'As-Sunan Al-Kubra (Al-Bayhaqi)', 'Imam Abu Bakr Ahmad Ibn Al-Husayn Al-Bayhaqi', 17, 'sunan-al-bayhaqi-al-kubra'),
  c('daraqutni', 'Sunan Ad-Daraqutni', 'Imam Abu Al-Hasan Ali Ibn Umar Ad-Daraqutni', 18, 'sunan-al-daraqutni'),
  c('bazzar', 'Musnad Al-Bazzar', 'Imam Abu Bakr Ahmad Ibn Amr Al-Bazzar', 19, 'musnad-al-bazzar'),
  c('humaydi', 'Musnad Al-Humaydi', 'Imam Abu Bakr Abdullah Ibn Az-Zubayr Al-Humaydi', 20, 'musnad-al-humaydi'),
  c('tayalisi', 'Musnad At-Tayalisi', 'Imam Abu Dawud Sulayman Ibn Dawud At-Tayalisi', 21, 'musnad-al-tayalisi'),
  c('nasai-kubra', "As-Sunan Al-Kubra (An-Nasa'i)", 'Imam Abu Abd Al-Rahman Ahmad Ibn Shuayb An-Nasai', 22, 'al-sunan-al-kubra'),
  c('abuyaala', "Musnad Abu Ya'la", 'Imam Abu Yaala Ahmad Ibn Ali Al-Mawsili', 23, 'musnad-abi-yala-al-mawsili'),
  c('hakim', 'Al-Mustadrak', 'Imam Abu Abdullah Muhammad Ibn Abdullah Al-Hakim An-Naysaburi', 24, 'al-mustadrak-ala-al-sahihayn'),
  c('mukhtara', 'Al-Ahadith Al-Mukhtarah', "Imam Diya' Ad-Din Al-Maqdisi", 25, 'al-ahadith-al-mukhtarah'),
  c('matalib', 'Al-Matalib Al-Aliya', 'Imam Ibn Hajar Al-Asqalani', 26, 'al-matalib-al-aliyah'),
  c('muntaqa', 'Al-Muntaqa', 'Imam Abu Muhammad Abdullah Ibn Ali Ibn Al-Jarud', 27, 'al-muntaqa'),
  c('tahawi', "Sharh Ma'ani Al-Athar", 'Imam Abu Jaafar Ahmad Ibn Muhammad At-Tahawi', 28, 'sharh-maani-al-athar'),
  c('abd-humayd', 'Musnad Abd Ibn Humayd', 'Imam Abu Muhammad Abd Ibn Humayd Ibn Nasr', 29, 'musnad-abd-ibn-humayd'),
  c('saeed-mansur', "Sunan Sa'id Ibn Mansur", "Imam Abu Uthman Sa'id Ibn Mansur Ibn Shu'bah", 30, 'sunan-said-ibn-mansur'),
  c('sharh-mushkil', "Sharh Mushkil Al-Athar", 'Imam Abu Jaafar Ahmad Ibn Muhammad At-Tahawi', 31, 'sharh-mushkil-al-athar'),
  c('marasil', "Al-Marasil (Abu Dawud)", 'Imam Abu Dawud Sulayman Ibn Al-Ashath As-Sijistani', 32, 'al-marasil-li-abi-dawud'),
  c('shamail_muhammadiyah', "Shama'il Muhammadiyah", 'Imam Tirmidhi', 33, 'al-shamail-al-muhammadiyyah'),
];

export const SUNAN_IO_COLLECTION_BY_ID: ReadonlyMap<string, SunanCollectionDefinition> =
  new Map(SUNAN_IO_COLLECTIONS.map(collection => [collection.id, collection]));
