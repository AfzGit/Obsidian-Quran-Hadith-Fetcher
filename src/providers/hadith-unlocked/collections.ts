import type { CollectionDefinition } from '../../domain/models';
const c = (id: string, name: string, author: string): CollectionDefinition => ({ id, name, providerId: 'hadith-unlocked', author });
export const HADITH_UNLOCKED_COLLECTIONS: readonly CollectionDefinition[] = [
  c('ibnrajab50', "Jami' Al-Ulum wal-Hikam", 'Abd Al-Rahman Ibn Ahmad Ibn Rajab Al-Hanbali'), c('riyad', 'Riyad As-Salihin', 'Abu Zakariyya Yahya Ibn Sharaf Al-Nawawi'),
  c('adab', 'Al-Adab Al-Mufrad', 'Abu Abdullah Muhammad Ibn Ismail Al-Bukhari'), c('shamail', "Ash-Shama'il Al-Muhammadiyyah", 'Abu Isa Muhammad Ibn Isa At-Tirmidhi'),
  c('lulu-marjan', "Al-Lu'lu' wal-Marjan", 'Muhammad Fuad Abd Al-Baqi'), c('bukhari', 'Sahih Al-Bukhari', 'Muhammad Ibn Ismail Al-Bukhari'),
  c('muslim', 'Sahih Al-Muslim', 'Muslim Ibn Al-Hajjaj'), c('abudawud', 'Sunan Abi Dawud', 'Abu Dawud Sulayman Ibn Ishaq Al-Sijistani'),
  c('tirmidhi', 'Sunan At-Tirmidhi', 'Abu Isa Muhammad Ibn Isa At-Tirmidhi'), c('nasai', "Sunan An-Nasa'i", 'Abu Abd Al-Rahman Ahmad Al-Nasai'),
  c('ibnmajah', 'Sunan Ibn Majah', 'Abu Abdullah Muhammad Ibn Yazid Ibn Majah Al-Qazwini'), c('darimi', 'Sunan Ad-Darimi', 'Abu Muhammad Abdullah Ibn Abd Al-Rahman Al-Darimi Al-Samarqandi'),
  c('ahmad', 'Musnad Ahmad', 'Abu Abdullah Ahmad Ibn Hanbal'), c('malik', 'Muwatta Malik', 'Malik Ibn Anas'),
  c('hakim', 'Al-Mustadrak', 'Abu Abdullah Muhammad Ibn Abdullah Al-Hakim Al-Naysaburi'), c('ibnhibban', 'Sahih Ibn Hibban', 'Muhammad Ibn Hibban Al-Busti'),
  c('ibnkhuzaymah', 'Sahih Ibn Khuzaymah', 'Abu Bakr Muhammad Ibn Ishaq Ibn Khuzaymah'), c('bazzar', 'Musnad Al-Bazzar', 'Abu Bakr Ahmad Ibn Amr Al-Bazzar'),
  c('daraqutni', 'Sunan Ad-Daraqutni', 'Abu Al-Hasan Ali Ibn Umar Al-Daraqutni'), c('abdalrazzaq', 'Musannaf Abd Ar-Razzaq', 'Abu Bakr Abd Ar-Razzaq Ibn Hammam Al-Sanani'),
  c('ibnabishaybah', 'Musannaf Ibn Abi Shaybah', 'Abu Bakr Abdullah Ibn Muhammad Ibn Abu Shaybah'), c('nasai-kubra', "As-Sunan Al-Kubra (An-Nasa'i)", 'Abu Abd Al-Rahman Ahmad Al-Nasai'),
  c('bayhaqi', 'As-Sunan Al-Kubra (Al-Bayhaqi)', 'Abu Bakr Ahmad Ibn Al-Husayn Al-Bayhaqi'), c('tayalisi', 'Musnad At-Tayalisi', 'Abu Dawud Sulayman Ibn Dawud Al-Tayalisi'),
  c('abuyaala', "Musnad Abu Ya'la", 'Abu Yaala Ahmad Ibn Ali Al-Mawsili'), c('matalib', 'Al-Matalib Al-Aliya', 'Ibn Hajar Al-Asqalani'),
  c('tabarani-saghir', "Al-Mu'jam As-Saghir", 'Abu Al-Qasim Sulayman Ibn Ahmad Al-Tabarani'), c('tabarani-awsat', "Al-Mu'jam Al-Awsat", 'Abu Al-Qasim Sulayman Ibn Ahmad Al-Tabarani'),
  c('tabarani', "Al-Mu'jam Al-Kabir", 'Abu Al-Qasim Sulayman Ibn Ahmad Al-Tabarani'), c('suyuti', 'Suyuti', 'Jalal Al-Din Abd Al-Rahman Ibn Abi Bakr Al-Suyuti'),
  c('yawm-laylah', 'Morning and Evening Routines by Nasai', 'Abu Abd al-Rahman Ahmad al-Nasai'), c('nawawi40', 'Forty Hadith of al-Nawawi', 'Abu Zakariyya Yahya b. Sharaf al-Nawawi'),
  c('adhkar', 'Book of Adhkar by Nawawi', 'Abu Zakariyya Yahya b. Sharaf al-Nawawi'), c('mujtaba', 'al-Mujtaba: Morning and Evening Daily Routines', 'Ali Hasan Faraj al-Rubi'),
  c('mishkat', 'Mishkat al-Masabih', 'Muhammad b. Abdullah al-Khatib al-Tabrizi'), c('shuab', 'Shuab al-Iman', 'Abu Bakr al-Bayhaqi'), ];
