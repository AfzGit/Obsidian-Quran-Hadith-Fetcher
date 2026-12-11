import type { FetchContext, ProviderHealth, QuranProvider } from '../../domain/provider';
import type { OfflineDatabaseStore } from '../../domain/offline';
import type { Ayah, ProviderCapabilities, ProviderMetadata, QuranFootnote, QuranReference, QuranResult, TranslationDefinition } from '../../domain/models';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { normalizeLanguageCode, sanitizeLanguageCode } from '../../core/languages';
import { SURAH_NAMES } from '../../core/quran';
import { assertRangeSize } from '../../core/fetch';
import { decodeHtmlEntities } from '../../core/html-entities';
import { parseQuranpediaMushaf, parseQuranpediaTranslation } from './offline';

const BASE='https://api.quranpedia.net/v1';
const MUSHAF_ID=1;

/**
 * Minimal catalog used when the translation list cannot be fetched. It mirrors the
 * well-known IDs already special-cased below so a temporary catalog outage does
 * not make the whole provider unusable.
 */
const FALLBACK_TRANSLATIONS: readonly TranslationDefinition[] = [
  {id:'1947',language:'en',name:'Saheeh International',providerId:'quranpedia'},
  {id:'1948',language:'en',name:'Hilali-Khan',providerId:'quranpedia'},
  {id:'13625',language:'en',name:'Muhammad Junagirhi',providerId:'quranpedia'},
];

interface TranslationBook {
  id?:unknown;
  name?:unknown;
  short_name?:unknown;
  language?:{code?:unknown;en_name?:unknown;local_name?:unknown};
}
interface ArabicAyah { number?:unknown; text?:unknown; }
interface TranslationAyah { ayah_number?:unknown; translation_text?:unknown; }
interface OfflineQuranData {
  arabic: Map<number,string>;
  translations: Map<number,string>;
}

function str(value:unknown):string|undefined { return typeof value==='string'&&value.trim()?value.trim():undefined; }
function cleanTranslation(value:string):string {
  // Strip markup before decoding so escaped text such as `&lt;b&gt;` survives as
  // literal characters instead of turning into a tag that the next pass removes.
  return decodeHtmlEntities(value
    .replace(/<br\s*\/?>/giu,' ')
    .replace(/<[^>]+>/gu,' '))
    .replace(/\s+/gu,' ')
    .trim();
}
function cleanFootnoteText(value:string):string {
  return value
    .trimStart()
    .replace(/^\(V\.\s*\d+\s*:\s*\d+\s*\)\.?\s*/iu,'')
    .replace(/^\[?\d+\]?\s*[:.)-]\s*/u,'')
    .replace(/^[-–—:]\s*/u,'')
    .replace(/^[::]\s*/u,'')
    .replace(/\s+/gu,' ')
    .trim()
    .replace(/^[_\s]+/u,'')
    .replace(/[_\s]+$/u,'');
}
function parseFootnotes(value:string,fallbackNumbers:readonly number[]=[]):QuranFootnote[] {
  const text=decodeHtmlEntities(value.replace(/<br\s*\/?>/giu,'\n').replace(/<[^>]+>/gu,' ')).replace(/[ \t]+/gu,' ');
  const notes:QuranFootnote[]=[];
  for(const match of text.matchAll(/\[(\d+)\]\s*([\s\S]*?)(?=\n?\s*\[\d+\]|$)/gu)){
    const number=Number(match[1]);
    const body=cleanFootnoteText(match[2] ?? '');
    if(Number.isInteger(number)&&body) notes.push({number,text:body});
  }
  if(notes.length) return notes;
  // Some Quranpedia books omit the `[n]` prefix from a single footnote block.
  // The matching inline marker in the translation body supplies its number.
  const body=cleanFootnoteText(text);
  if(body) notes.push({number:fallbackNumbers[0] ?? 1,text:body});
  return notes;
}

function inlineFootnoteNumbers(value:string):number[] {
  return [...value.matchAll(/\[(\d+)\]/gu)]
    .map(match=>Number(match[1]))
    .filter(number=>Number.isInteger(number));
}

/**
 * Quranpedia prefixes translation text with the Ayah number in several forms,
 * e.g. `255. Text`, `(255) Text`, or `[255] Text`. Strip only the marker that
 * matches the requested Ayah so real content that begins with a number is kept.
 */
function stripAyahNumberPrefix(value:string,ayahNumber?:number):string {
  const match=/^\s*(?:\(\s*([\d٠-٩]+)\s*\)|\[\s*([\d٠-٩]+)\s*\]|\{\s*([\d٠-٩]+)\s*\}|([\d٠-٩]+)\s*[.:)-])\s*/u.exec(value);
  if(!match) return value;
  const digits=match[1]??match[2]??match[3]??match[4]??'';
  const normalized=digits.replace(/[٠-٩]/gu,digit=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
  if(ayahNumber!==undefined&&Number(normalized)!==ayahNumber) return value;
  return value.slice(match[0].length);
}

function parseTranslation(value:string,ayahNumber?:number):{text:string;footnotes:QuranFootnote[]} {
  const noteBlock=/<div[^>]*class="foot-notes"[^>]*>([\s\S]*?)<\/div>/iu.exec(value);
  if(noteBlock){
    const body=value.slice(0,noteBlock.index);
    return {text:cleanTranslation(stripAyahNumberPrefix(body,ayahNumber)),footnotes:parseFootnotes(noteBlock[1] ?? '',inlineFootnoteNumbers(body))};
  }
  const separator=/_{5,}/u.exec(value);
  if(separator){
    const body=value.slice(0,separator.index);
    return {text:cleanTranslation(stripAyahNumberPrefix(body,ayahNumber)),footnotes:parseFootnotes(value.slice(separator.index),inlineFootnoteNumbers(body))};
  }
  return {text:cleanTranslation(stripAyahNumberPrefix(value,ayahNumber)),footnotes:[]};
}

export class QuranpediaProvider implements QuranProvider {
  readonly metadata:ProviderMetadata={id:'quranpedia',name:'Quranpedia',kind:'quran',baseUrl:BASE,projectUrl:'https://api.quranpedia.net/'};
  readonly capabilities:ProviderCapabilities={arabicText:true,englishTranslation:true,multipleTranslations:true,collectionListing:false,rangeRetrieval:true,grading:false,metadata:true,directSourceUrls:true,search:false,quranFootnotes:true};
  private readonly cache: CacheStore;
  private readonly loads=new SingleFlight<{result:QuranResult;source:'online'|'cache'}>();
  private books:Promise<TranslationDefinition[]>|null=null;

  constructor(private readonly http:HttpClient,private readonly cacheEnabled:()=>boolean=()=>true,private readonly offline?:OfflineDatabaseStore, cacheStore?:CacheStore){ this.cache=cacheStore??new MemoryCacheStore(); }

  async listTranslations(ctx:FetchContext):Promise<TranslationDefinition[]>{
    let catalog:TranslationDefinition[];
    try{
      if(!this.books) this.books=this.loadTranslations(ctx).catch(error=>{this.books=null;throw error;});
      catalog=(await this.books).map(item=>({...item}));
    }catch(error){
      console.warn('[Quran Hadith Fetcher] Quranpedia translation catalog unavailable; using fallback.',error);
      catalog=FALLBACK_TRANSLATIONS.map(item=>({...item}));
    }
    // Installed translations stay selectable even when the online catalog is
    // unavailable or no longer lists them. Without this, an offline install can
    // resolve to a different (uninstalled) English translation and fall back to
    // Arabic-only results.
    const installed=await this.installedTranslations();
    if(!installed.length) return catalog;
    const merged=new Map(catalog.map(item=>[item.id,item]));
    for(const item of installed) if(!merged.has(item.id)) merged.set(item.id,item);
    return [...merged.values()].sort((a,b)=>a.language.localeCompare(b.language)||a.name.localeCompare(b.name));
  }

  private async installedTranslations():Promise<TranslationDefinition[]>{
    if(!this.offline) return [];
    let installed;
    try{installed=await this.offline.listInstalled();}catch{return [];}
    return installed.flatMap(item=>{
      const prefix='quranpedia:translation-';
      if(item.providerId!==this.metadata.id||!item.id.startsWith(prefix)) return [];
      const id=item.id.slice(prefix.length);
      if(!id) return [];
      const separator=item.label.lastIndexOf(' — ');
      const language=sanitizeLanguageCode(separator>0?item.label.slice(separator+3):'') ?? 'en';
      const name=(separator>0?item.label.slice(0,separator):item.label).trim()||`Translation ${id}`;
      return [{id,language,name,providerId:this.metadata.id}];
    });
  }

  /** True when the cached surah response already covers the requested range. */
  async isRangeCached(reference:QuranReference,translationId:string):Promise<boolean>{
    if(!this.cacheEnabled()) return false;
    const key=makeCacheKey({provider:this.metadata.id,surah:reference.surah,translation:translationId});
    const cached=await this.cache.get<QuranResult>(key);
    if(!cached?.value) return false;
    for(let number=reference.startAyah;number<=reference.endAyah;number++){
      if(!cached.value.ayahs.some(ayah=>ayah.reference.startAyah===number)) return false;
    }
    return true;
  }

  private async loadTranslations(ctx:FetchContext):Promise<TranslationDefinition[]>{
    const raw=(await this.http.getJson<unknown>(`${BASE}/translation-books`,ctx.signal)).json;
    if(!Array.isArray(raw)) throw new AppError('Quranpedia returned an unexpected translation list.','parse');
    const seen=new Set<string>();
    return raw.flatMap(value=>{
      if(!value||typeof value!=='object') return [];
      const item=value as TranslationBook;
      const id=typeof item.id==='number'?String(item.id):str(item.id);
      if(!id||seen.has(id)) return [];
      seen.add(id);
      const language=normalizeLanguageCode(str(item.language?.code)??str(item.language?.en_name)??'en');
      const knownName=id==='1947'?'Saheeh International':id==='1948'?'Hilali-Khan':id==='13625'?'Muhammad Junagirhi':undefined;
      const name=knownName??str(item.short_name)??str(item.name)??str(item.language?.en_name)??`Translation ${id}`;
      return [{id,language,name,providerId:this.metadata.id}];
    }).sort((a,b)=>a.language.localeCompare(b.language)||a.name.localeCompare(b.name));
  }

  async fetchQuran(reference:QuranReference,translation:TranslationDefinition,ctx:FetchContext):Promise<QuranResult>{
    if(translation.providerId!==this.metadata.id) throw new AppError('Translation belongs to a different provider.','validation');
    const offline=await this.readOffline(reference,translation);
    if(this.hasCompleteTranslation(reference,offline)){
      const result=this.buildResult(reference,translation,offline.arabic,offline.translations);
      if(result) {
        for(const ayah of result.ayahs) ctx.reportSource?.({kind:'quran',surah:reference.surah,ayah:ayah.reference.startAyah,source:'offline',databaseId:`quranpedia:translation-${translation.id}`});
        return result;
      }
    }
    // A partial offline copy cannot satisfy the selected translation. Fetch the
    // remaining text online and overlay the installed data over the response.
    assertRangeSize(reference.startAyah,reference.endAyah,300,'Quran range');
    try{
      const online=await this.fetchOnline(reference,translation,ctx);
      return this.mergeOffline(online.result,reference,translation,offline,online.source,ctx);
    }catch(error){
      // A cancellation is not a provider outage; never turn it into an offline
      // fallback that the user did not ask for.
      if(error instanceof AppError&&error.kind==='cancelled') throw error;
      if(ctx.signal.aborted) throw error;
      if(typeof error==='object'&&error!==null&&'name' in error&&(error as {name?:unknown}).name==='AbortError') throw error;
      const fallback=this.buildResult(reference,translation,offline.arabic,offline.translations);
      if(fallback) {
        for(const ayah of fallback.ayahs) ctx.reportSource?.({kind:'quran',surah:reference.surah,ayah:ayah.reference.startAyah,source:'offline',databaseId:`quranpedia:translation-${translation.id}`});
        return fallback;
      }
      throw error;
    }
  }

  private async fetchOnline(reference:QuranReference,translation:TranslationDefinition,ctx:FetchContext):Promise<{result:QuranResult;source:'online'|'cache'}>{
    const key=makeCacheKey({provider:this.metadata.id,surah:reference.surah,translation:translation.id});
    return this.loads.run(key,async()=>{
      if(this.cacheEnabled()){
        const cached=await this.cache.get<QuranResult>(key);
        if(cached) return {result:this.sliceResult(structuredClone(cached.value),reference),source:'cache'};
      }
      const [arabicRaw,translationRaw]=await Promise.all([
        this.http.getJson<unknown>(`${BASE}/mushafs/${MUSHAF_ID}/${reference.surah}`,ctx.signal),
        this.http.getJson<unknown>(`${BASE}/translation/${encodeURIComponent(translation.id)}/${reference.surah}`,ctx.signal),
      ]);
      const arabic=(Array.isArray(arabicRaw.json)?arabicRaw.json:[]) as ArabicAyah[];
      const translated=(Array.isArray(translationRaw.json)?translationRaw.json:[]) as TranslationAyah[];
      const translationByAyah=new Map<number,{text:string;footnotes:QuranFootnote[]}>();
      for(const item of translated){
        const number=typeof item.ayah_number==='number'?item.ayah_number:Number(item.ayah_number);
        const raw=str(item.translation_text);
        if(Number.isInteger(number)&&raw) translationByAyah.set(number,parseTranslation(raw,number));
      }
      const arabicByAyah=new Map<number,string>();
      for(const item of arabic){
        const number=typeof item.number==='number'?item.number:Number(item.number);
        const arabicText=str(item.text);
        if(Number.isInteger(number)&&arabicText) arabicByAyah.set(number,arabicText);
      }
      // Build the Ayah set from Arabic and translation together: a missing or
      // partial Arabic array must not drop the translations that did arrive.
      const numbers=new Set<number>([...arabicByAyah.keys(),...translationByAyah.keys()]);
      const ayahs:Ayah[]=[];
      for(const number of [...numbers].sort((a,b)=>a-b)){
        const arabicText=arabicByAyah.get(number);
        const parsed=translationByAyah.get(number);
        ayahs.push({
          reference:{kind:'quran',surah:reference.surah,startAyah:number,endAyah:number},
          ...(arabicText?{arabic:arabicText}:{}),
          ...(parsed?{translation:{id:translation.id,language:translation.language,name:translation.name,text:parsed.text,providerId:this.metadata.id}}:{}),
          ...(parsed?.footnotes.length?{footnotes:parsed.footnotes}:{}),
        });
      }
      const result:QuranResult={
        kind:'quran',reference:{kind:'quran',surah:reference.surah,startAyah:1,endAyah:ayahs.length},
        surahName:SURAH_NAMES[reference.surah-1] ?? `Surah ${reference.surah}`,ayahs,
        source:{providerId:this.metadata.id,providerName:this.metadata.name,sourceUrl:translationRaw.json?`${BASE}/translation/${encodeURIComponent(translation.id)}/${reference.surah}`:`${BASE}/mushafs/${MUSHAF_ID}/${reference.surah}`,retrievedAt:new Date().toISOString(),translationId:translation.id,translationName:translation.name},
      };
      if(this.cacheEnabled()) await setCacheBestEffort(this.cache,{version:1,key,storedAt:Date.now(),value:result});
      return {result:this.sliceResult(structuredClone(result),reference),source:'online'};
    });
  }

  private sliceResult(result:QuranResult,reference:QuranReference):QuranResult{
    return {...result,reference:{kind:'quran',surah:reference.surah,startAyah:reference.startAyah,endAyah:reference.endAyah},ayahs:result.ayahs.filter(ayah=>ayah.reference.startAyah>=reference.startAyah&&ayah.reference.startAyah<=reference.endAyah)};
  }

  /**
   * Read the Arabic mushaf and the selected translation as independent offline
   * sources. A missing translation must not stop the provider from using the
   * online translation, and a missing Arabic database must not hide an installed
   * translation.
   */
  private async readOffline(reference:QuranReference,translation:TranslationDefinition):Promise<OfflineQuranData>{
    const arabic=new Map<number,string>();
    const translations=new Map<number,string>();
    if(!this.offline) return {arabic,translations};
    for(const databaseId of ['quranpedia:core','quranpedia:complete']){
      const raw=await this.offline.getJson<unknown>(databaseId,'mushafs-1').catch(()=>null);
      if(!raw) continue;
      const surah=parseQuranpediaMushaf(raw)?.surahs.get(reference.surah);
      if(!surah) continue;
      for(let number=reference.startAyah;number<=reference.endAyah;number++){
        const text=surah.get(number);
        if(text) arabic.set(number,text);
      }
      if(arabic.size) break;
    }
    const translationRaw=await this.offline.getJson<unknown>(`quranpedia:translation-${translation.id}`,'file').catch(()=>null);
    if(translationRaw){
      const all=parseQuranpediaTranslation(translationRaw);
      for(let number=reference.startAyah;number<=reference.endAyah;number++){
        const text=all.get(`${reference.surah}:${number}`);
        if(text) translations.set(number,text);
      }
    }
    return {arabic,translations};
  }

  /** The selected translation is the required offline source; Arabic is optional. */
  private hasCompleteTranslation(reference:QuranReference,offline:OfflineQuranData):boolean{
    for(let number=reference.startAyah;number<=reference.endAyah;number++){
      if(!offline.translations.has(number)) return false;
    }
    return true;
  }

  private buildResult(reference:QuranReference,translation:TranslationDefinition,arabic:Map<number,string>,translations:Map<number,string>):QuranResult|null{
    const ayahs:Ayah[]=[];
    for(let number=reference.startAyah;number<=reference.endAyah;number++){
      const arabicText=arabic.get(number);
      const rawText=translations.get(number);
      const parsed=rawText?parseTranslation(rawText,number):undefined;
      if(!arabicText&&!parsed?.text) continue;
      ayahs.push({
        reference:{kind:'quran',surah:reference.surah,startAyah:number,endAyah:number},
        ...(arabicText?{arabic:arabicText}:{}),
        ...(parsed?.text?{translation:{id:translation.id,language:translation.language,name:translation.name,text:parsed.text,providerId:this.metadata.id}}:{}),
        ...(parsed?.footnotes.length?{footnotes:parsed.footnotes}:{}),
      });
    }
    if(!ayahs.length) return null;
    return {
      kind:'quran',reference,surahName:SURAH_NAMES[reference.surah-1] ?? `Surah ${reference.surah}`,ayahs,
      source:{providerId:this.metadata.id,providerName:this.metadata.name,sourceUrl:'https://quranpedia.net',retrievedAt:new Date().toISOString(),translationId:translation.id,translationName:translation.name},
    };
  }

  /** Installed values win; online fills any text the offline source does not have. */
  private mergeOffline(online:QuranResult,reference:QuranReference,translation:TranslationDefinition,offline:OfflineQuranData,onlineSource:'online'|'cache',ctx:FetchContext):QuranResult{
    if(!offline.arabic.size&&!offline.translations.size) {
      for(const ayah of online.ayahs) ctx.reportSource?.({kind:'quran',surah:reference.surah,ayah:ayah.reference.startAyah,source:onlineSource});
      return online;
    }
    const ayahs=new Map<number,Ayah>();
    for(const ayah of online.ayahs) ayahs.set(ayah.reference.startAyah,{...ayah});
    for(let number=reference.startAyah;number<=reference.endAyah;number++){
      const arabicText=offline.arabic.get(number);
      const rawText=offline.translations.get(number);
      if(!arabicText&&rawText===undefined) continue;
      const parsed=rawText?parseTranslation(rawText,number):undefined;
      const next:Ayah=ayahs.get(number) ?? {reference:{kind:'quran',surah:reference.surah,startAyah:number,endAyah:number}};
      if(arabicText) next.arabic=arabicText;
      if(parsed?.text){
        next.translation={id:translation.id,language:translation.language,name:translation.name,text:parsed.text,providerId:this.metadata.id};
        if(parsed.footnotes.length) next.footnotes=parsed.footnotes;
        else delete next.footnotes;
      }
      ayahs.set(number,next);
    }
    const merged={...online,reference,ayahs:[...ayahs.values()].sort((a,b)=>a.reference.startAyah-b.reference.startAyah)};
    for(const ayah of merged.ayahs){
      const offlineTranslation=offline.translations.has(ayah.reference.startAyah);
      ctx.reportSource?.({kind:'quran',surah:reference.surah,ayah:ayah.reference.startAyah,source:offlineTranslation?'offline':onlineSource,...(offlineTranslation?{databaseId:`quranpedia:translation-${translation.id}`}:{})});
    }
    return merged;
  }

  async healthCheck(ctx:FetchContext):Promise<ProviderHealth>{
    const started=performance.now();
    try{
      const result=await this.http.getJson<unknown>(`${BASE}/mushafs/${MUSHAF_ID}/1`,ctx.signal);
      return {providerId:this.metadata.id,ok:true,status:result.status,latencyMs:Math.round(performance.now()-started)};
    }catch(error){
      const err=error as AppError;
      return {providerId:this.metadata.id,ok:false,status:err.status,latencyMs:Math.round(performance.now()-started),errorKind:['network','http','timeout','parse','unknown'].includes(err.kind)?err.kind as ProviderHealth['errorKind']:'unknown',message:err.userMessage};
    }
  }
}
