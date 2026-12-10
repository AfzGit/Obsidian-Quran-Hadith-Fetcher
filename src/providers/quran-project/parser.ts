import type { QuranReference, TranslationDefinition } from '../../domain/models';
import { SURAH_NAMES } from '../../core/quran';

export interface QuranProjectChapter {
  surahName?: unknown;
  surahNameArabic?: unknown;
  surahNo?: unknown;
  totalAyah?: unknown;
  english?: unknown;
  arabic1?: unknown;
  arabic2?: unknown;
  bengali?: unknown;
  urdu?: unknown;
}

function strings(value:unknown):(string|undefined)[]{
  // Keep the array position: filtering out blanks would shift every later ayah number.
  return Array.isArray(value)?value.map(item=>typeof item==='string'&&item.trim()?item.trim():undefined):[];
}
function text(value:unknown):string|undefined{return typeof value==='string'&&value.trim()?value.trim():undefined;}

export function parseQuranProjectChapter(raw:unknown,reference:QuranReference):{
  surahName:string;arabic:Map<number,string>;translations:Map<string,Map<number,string>>;
}{
  const root=typeof raw==='object'&&raw!==null?raw as QuranProjectChapter:{};
  const arabic=strings(root.arabic1);const translations=new Map<string,Map<number,string>>();
  const add=(language:string,values:(string|undefined)[])=>{const map=new Map<number,string>();values.forEach((value,index)=>{if(value!==undefined)map.set(index+1,value);});translations.set(language,map);};
  add('en',strings(root.english));add('bn',strings(root.bengali));add('ur',strings(root.urdu));
  const arabicByAyah=new Map<number,string>();
  arabic.forEach((value,index)=>{if(value!==undefined)arabicByAyah.set(index+1,value);});
  return {surahName:typeof root.surahName==='string'&&root.surahName.trim()?root.surahName.trim():SURAH_NAMES[reference.surah-1]??`Surah ${reference.surah}`,arabic:arabicByAyah,translations};
}

export function parseQuranProjectVerse(raw:unknown,reference:QuranReference,translation:TranslationDefinition):{
  surahName:string;arabic?:string;translation?:string;
}{
  const root=typeof raw==='object'&&raw!==null?raw as Record<string,unknown>:{};
  const languageKey=translation.language==='bn'?'bengali':translation.language==='ur'?'urdu':'english';
  const surahName=text(root.surahName)??SURAH_NAMES[reference.surah-1]??`Surah ${reference.surah}`;
  return {surahName,arabic:text(root.arabic1),translation:text(root[languageKey])};
}

