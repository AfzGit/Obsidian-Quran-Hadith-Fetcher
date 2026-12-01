import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';

/**
 * Stage the dated Sunnah.com export under the stable release asset names used by
 * src/providers/sunnahcom/provider.ts. GitHub sanitizes spaces and apostrophes in
 * uploaded asset names, so the provider must not depend on the source file names.
 *
 * Usage: node scripts/stage-sunnahcom.mjs SunnahCom-2026-12-01 [outputDir]
 */
const sourceDirectory=process.argv[2] ?? 'SunnahCom-2026-12-01';
const outputDirectory=process.argv[3] ?? 'release-sunnahcom';

const FILES=new Map([
  ['bukhari.json','Sahih al-Bukhari - Imam Muhammad ibn Ismail al-Bukhari.json'],
  ['muslim.json','Sahih Muslim - Imam Muslim ibn al-Hajjaj al-Naysaburi.json'],
  ['nasai.json',"Sunan an-Nasa'i - Imam Ahmad ibn Shu'ayb an-Nasa'i.json"],
  ['abudawud.json',"Sunan Abi Dawud - Imam Abu Dawud Sulayman ibn al-Ash'ath as-Sijistani.json"],
  ['tirmidhi.json',"Jami' at-Tirmidhi - Imam Abu Isa Muhammad ibn Isa at-Tirmidhi.json"],
  ['ibnmajah.json','Sunan Ibn Majah - Imam Muhammad ibn Yazid Ibn Majah al-Qazwini.json'],
  ['ahmad.json','Musnad Ahmad - Imam Ahmad ibn Hanbal.json'],
  ['nawawi40.json',"An-Nawawi's 40 Hadith - Imam Yahya ibn Sharaf an-Nawawi.json"],
  ['qudsi40.json','Forty Hadith Qudsi - translated by Ezzeddin Ibrahim and Denys Johnson-Davies.json'],
  ['shahwaliullah40.json','Forty Hadith of Shah Waliullah Dehlawi - Shah Waliullah Dehlawi.json'],
  ['riyadussalihin.json','Riyad as-Salihin - Imam Yahya ibn Sharaf an-Nawawi.json'],
  ['mishkat.json','Mishkat al-Masabih - Wali al-Din Muhammad ibn Abd Allah al-Khatib al-Tabrizi.json'],
  ['adab.json','Al-Adab al-Mufrad - Imam Muhammad ibn Ismail al-Bukhari.json'],
  ['shamail.json',"Ash-Shama'il al-Muhammadiyah - Imam Abu Isa Muhammad ibn Isa at-Tirmidhi.json"],
  ['bulugh.json','Bulugh al-Maram - Al-Hafiz Ahmad ibn Ali ibn Hajar al-Asqalani.json'],
  ['hisn.json',"Hisn al-Muslim (Fortress of the Muslim) - Sa'id ibn Ali ibn Wahf al-Qahtani.json"],
  ['virtues.json',"Special Virtues of the Qur'an's Chapters and Verses - Shaykh Suleiman Hani.json"],
]);

if(!existsSync(sourceDirectory)) throw new Error(`Source directory not found: ${sourceDirectory}`);
rmSync(outputDirectory,{recursive:true,force:true});
mkdirSync(outputDirectory,{recursive:true});
for(const [target,source] of FILES){
  const sourcePath=join(sourceDirectory,source);
  if(!existsSync(sourcePath)) throw new Error(`Missing source file: ${sourcePath}`);
  const targetPath=join(outputDirectory,target);
  try{ linkSync(sourcePath,targetPath); }
  catch{ copyFileSync(sourcePath,targetPath); }
  console.log(`${basename(targetPath)} <- ${source}`);
}

// Publish every other asset in the snapshot folder as-is (for example convert.py
// and HadithTable.sql). The known JSON books above use stable provider names, so
// they are intentionally not duplicated under their original file names.
const mappedSources=new Set(FILES.values());
for(const entry of readdirSync(sourceDirectory,{withFileTypes:true})){
  if(!entry.isFile()||mappedSources.has(entry.name)) continue;
  const sourcePath=join(sourceDirectory,entry.name);
  const targetPath=join(outputDirectory,entry.name);
  try{ linkSync(sourcePath,targetPath); }
  catch{ copyFileSync(sourcePath,targetPath); }
  console.log(`${entry.name} <- ${entry.name}`);
}
