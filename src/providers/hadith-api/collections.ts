import type { CollectionDefinition } from '../../domain/models';
const collection = (id: string, name: string, author: string): CollectionDefinition =>
  ({ id, name, providerId: 'hadith-api', author, arabicEdition: `ara-${id}`, englishEdition: `eng-${id}` });
export const HADITH_API_COLLECTIONS: readonly CollectionDefinition[] = [
  collection('abudawud', 'Sunan Abi Dawud', 'Abu Dawud Sulayman Ibn Al-Ashath Al-Sijistani'), collection('bukhari', 'Sahih Al-Bukhari', 'Muhammad Ibn Ismail Al-Bukhari'),
  collection('dehlawi', 'Forty Hadith of Shah Waliullah Dehlawi', 'Shah Waliullah Al-Dihlawi'), collection('ibnmajah', 'Sunan Ibn Majah', 'Muhammad Ibn Yazid Ibn Majah Al-Qazwini'),
  collection('malik', 'Muwatta Malik', 'Malik Ibn Anas'), collection('muslim', 'Sahih Al-Muslim', 'Muslim Ibn Al-Hajjaj Al-Naysaburi'),
  collection('nasai', "Sunan An-Nasa'i", 'Ahmad Ibn Shuayb Al-Nasai'), collection('nawawi', 'Forty Hadith of an-Nawawi', 'Yahya Ibn Sharaf Al-Nawawi'),
  collection('qudsi', 'Forty Hadith Qudsi', 'Ezzeddin Ibrahim'), collection('tirmidhi', 'Sunan At-Tirmidhi', 'Abu Isa Muhammad Ibn Isa Al-Tirmidhi'), ];
