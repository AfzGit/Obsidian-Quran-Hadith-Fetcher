import type { FetchContext, ProviderHealth, QuranProvider } from '../../domain/provider';
import type { OfflineDatabaseDefinition, OfflineDatabaseStore } from '../../domain/offline';
import type { Ayah, ProviderCapabilities, ProviderMetadata, QuranFootnote, QuranReference, QuranResult, TranslationDefinition } from '../../domain/models';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort } from '../../core/cache';
import { languageName, normalizeLanguageCode } from '../../core/languages';
import { parseCsv } from '../../core/csv';
import { querySqlite } from '../../core/sqlite';

const BASE='https://quranenc.com/api/v1';
const DOWNLOADS='https://quranenc.com/downloads';
const CATALOG=`${BASE}/translations/list/`;
const ARABIC_ZIP=`${DOWNLOADS}/assets/Hafs_20.zip`;
const TRANSLATIONS:Array<{id:string;language:string;name:string}>=[
  {id:'english_hilali_khan',language:'en',name:'Hilali and Khan'},
  {id:'english_saheeh',language:'en',name:'Noor International Center'},
  {id:'english_rwwad',language:'en',name:'Rowwad Translation Center'},
  {id:'english_waleed',language:'en',name:'Dr. Waleed Bleyhesh Al-Amri'},
];

interface CatalogTranslation {
  key?:unknown;
  language_iso_code?:unknown;
  title?:unknown;
  version?:unknown;
  database_url?:unknown;
  database_uncompressed_url?:unknown;
}

interface EncAyah { aya?:unknown; arabic_text?:unknown; translation?:unknown; footnotes?:unknown; }
function isCatalogTranslation(value:unknown):value is CatalogTranslation {
  return Boolean(value&&typeof value==='object'&&typeof (value as {key?:unknown}).key==='string');
}
function str(value:unknown):string|undefined { return typeof value==='string'&&value.trim()?value.trim():undefined; }
function clean(value:string):string { return value.replace(/<br\s*\/?>/giu,' ').replace(/<[^>]+>/gu,' ').replace(/\s+/gu,' ').trim(); }
function parseFootnotes(value:unknown):QuranFootnote[] {
  const text=str(value);
  if(!text) return [];
  const notes:QuranFootnote[]=[];
  for(const match of text.matchAll(/\[(\d+)\]\s*([\s\S]*?)(?=\n?\s*\[\d+\]|$)/gu)){
    const number=Number(match[1]);
    const body=clean(match[2] ?? '');
    if(Number.isInteger(number)&&body) notes.push({number,text:body});
  }
  return notes;
}

interface OfflineTranslationRow {
  text?: string;
  footnotes?: unknown;
}

function isRecord(value:unknown):value is Record<string,unknown> {
  return typeof value==='object'&&value!==null&&!Array.isArray(value);
}

/** Installed bundles store JSON text even when the part was originally SQLite. */
function isSqliteDatabase(bytes:Uint8Array):boolean {
  const magic='SQLite format 3\0';
  if(bytes.length<magic.length) return false;
  for(let index=0;index<magic.length;index++){
    if(bytes[index]!==magic.charCodeAt(index)) return false;
  }
  return true;
}

/** Read the rows array from a JSON mirror, accepting an optional format marker. */
function mirrorRows(value:unknown,format:string):unknown[]|null {
  if(!isRecord(value)) return null;
  if(typeof value.format==='string'&&value.format!==format) return null;
  return Array.isArray(value.rows)?value.rows:null;
}

export class QuranEncProvider implements QuranProvider {
  readonly metadata:ProviderMetadata={id:'quranenc',name:'QuranEnc',kind:'quran',baseUrl:BASE,projectUrl:'https://quranenc.com/en/home'};
  readonly capabilities:ProviderCapabilities={arabicText:true,englishTranslation:true,multipleTranslations:true,collectionListing:false,rangeRetrieval:true,grading:false,metadata:true,directSourceUrls:true,search:false,quranFootnotes:true};
  private readonly cache=new MemoryCacheStore();
  private readonly loads=new SingleFlight<QuranResult>();
  private catalog:Promise<CatalogTranslation[]>|null=null;

  constructor(private readonly http:HttpClient,private readonly cacheEnabled:()=>boolean=()=>true,private readonly offline?:OfflineDatabaseStore){}

  private async loadCatalog(ctx:FetchContext):Promise<CatalogTranslation[]>{
    if(!this.catalog) this.catalog=(async()=>{
      const raw=(await this.http.getJson<unknown>(CATALOG,ctx.signal)).json;
      const list=raw&&typeof raw==='object'?(raw as {translations?:unknown}).translations:undefined;
      return Array.isArray(list)?list.filter(isCatalogTranslation):[];
    })().catch(error=>{this.catalog=null;throw error;});
    return this.catalog;
  }

  async listTranslations(ctx:FetchContext):Promise<TranslationDefinition[]>{
    try{
      const catalog=await this.loadCatalog(ctx);
      if(catalog.length){
        return catalog.map(item=>({
          id:String(item.key),
          language:normalizeLanguageCode(typeof item.language_iso_code==='string'?item.language_iso_code:'en'),
          name:typeof item.title==='string'&&item.title.trim()?item.title.trim():String(item.key),
          providerId:this.metadata.id,
        })).sort((a,b)=>a.language.localeCompare(b.language)||a.name.localeCompare(b.name));
      }
    }catch{
      // Fall back to the built-in English catalog below.
    }
    return TRANSLATIONS.map(item=>({...item,providerId:this.metadata.id}));
  }
  async listOfflineDatabases(ctx:FetchContext):Promise<OfflineDatabaseDefinition[]>{
    const definitions:OfflineDatabaseDefinition[]=[{
      id:'quranenc:arabic',providerId:this.metadata.id,kind:'quran',category:'quran',categories:['quran'],
      label:'QuranEnc — Arabic Quran (Hafs)',description:'Official QuranEnc Hafs Arabic text and font package.',languages:['ar'],
      parts:[{id:'archive',label:'Hafs_20.zip',url:ARABIC_ZIP,fileName:'Hafs_20.zip',format:'zip'}],
    }];
    let catalog:CatalogTranslation[]=[];
    try{catalog=await this.loadCatalog(ctx);}catch{catalog=[];}
    for(const item of catalog){
      const key=typeof item.key==='string'?item.key:undefined;
      const title=typeof item.title==='string'&&item.title.trim()?item.title.trim():key;
      const language=normalizeLanguageCode(typeof item.language_iso_code==='string'?item.language_iso_code:'en');
      const zip=typeof item.database_url==='string'?item.database_url:undefined;
      const sqlite=typeof item.database_uncompressed_url==='string'?item.database_uncompressed_url:undefined;
      if(!key||!title||(!zip&&!sqlite)) continue;
      const entryName=sqlite ? decodeURIComponent(new URL(sqlite).pathname.split('/').pop() ?? `${key}.sqlite`) : `${key}.sqlite`;
      const version=typeof item.version==='string'?item.version:undefined;
      definitions.push({
        id:`quranenc:${key}`,providerId:this.metadata.id,kind:'quran',category:'quran-translation',categories:['quran-translation'],
        label:`${title} — ${languageName(language)}`,
        description:`Official QuranEnc SQLite translation${version?` version ${version}`:''}.`,
        languages:[language],
        parts:[zip
          ? {id:'database',label:title,url:zip,fileName:'database.sqlite',format:'zip',archiveEntry:entryName}
          : {id:'database',label:title,url:sqlite!,fileName:'database.sqlite',format:'binary'}],
      });
    }
    return definitions;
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

  async fetchQuran(reference:QuranReference,translation:TranslationDefinition,ctx:FetchContext):Promise<QuranResult>{
    if(translation.providerId!==this.metadata.id) throw new AppError('Translation belongs to a different provider.','validation');
    const offline=await this.fetchOffline(reference,translation);
    if(offline) return offline;
    const key=makeCacheKey({provider:this.metadata.id,surah:reference.surah,translation:translation.id});
    return this.loads.run(key,async()=>{
      if(this.cacheEnabled()){
        const cached=await this.cache.get<QuranResult>(key);
        if(cached) return this.sliceResult(structuredClone(cached.value),reference);
      }
      const url=`${BASE}/translation/sura/${encodeURIComponent(translation.id)}/${reference.surah}`;
      const raw=(await this.http.getJson<unknown>(url,ctx.signal)).json as {result?:unknown};
      const rows=(Array.isArray(raw.result)?raw.result:[]) as EncAyah[];
      const ayahs:Ayah[]=[];
      for(const row of rows){
        const number=typeof row.aya==='number'?row.aya:Number(row.aya);
        if(!Number.isInteger(number)) continue;
        const arabic=str(row.arabic_text);
        const text=str(row.translation);
        const footnotes=parseFootnotes(row.footnotes);
        ayahs.push({
          reference:{kind:'quran',surah:reference.surah,startAyah:number,endAyah:number},
          ...(arabic?{arabic}:{}),
          ...(text?{translation:{id:translation.id,language:translation.language,name:translation.name,text:clean(text),providerId:this.metadata.id}}:{}),
          ...(footnotes.length?{footnotes}:{}),
        });
      }
      if(!ayahs.length) throw new AppError(`Surah ${reference.surah} was not found in QuranEnc.`,'parse');
      const result:QuranResult={
        kind:'quran',reference:{kind:'quran',surah:reference.surah,startAyah:1,endAyah:ayahs.length},surahName:`Surah ${reference.surah}`,ayahs,
        source:{providerId:this.metadata.id,providerName:this.metadata.name,sourceUrl:url,retrievedAt:new Date().toISOString(),translationId:translation.id,translationName:translation.name},
      };
      if(this.cacheEnabled()) await setCacheBestEffort(this.cache,{version:1,key,storedAt:Date.now(),value:result});
      return this.sliceResult(structuredClone(result),reference);
    });
  }

  private async fetchOffline(reference:QuranReference,translation:TranslationDefinition):Promise<QuranResult|null>{
    if(!this.offline) return null;
    const [translationRows,arabic]=await Promise.all([
      this.readOfflineTranslation(reference,translation.id),
      this.readOfflineArabic(),
    ]);
    if(!translationRows&&!arabic) return null;
    const ayahs:Ayah[]=[];
    for(let number=reference.startAyah;number<=reference.endAyah;number++){
      const row=translationRows?.get(number);
      const text=row?.text;
      const footnotes=parseFootnotes(row?.footnotes);
      const arabicText=arabic?.get(`${reference.surah}:${number}`);
      if(!text&&!arabicText) continue;
      ayahs.push({
        reference:{kind:'quran',surah:reference.surah,startAyah:number,endAyah:number},
        ...(arabicText?{arabic:arabicText}:{}),
        ...(text?{translation:{id:translation.id,language:translation.language,name:translation.name,text:clean(text),providerId:this.metadata.id}}:{}),
        ...(footnotes.length?{footnotes}:{}),
      });
    }
    if(!ayahs.length) return null;
    return {
      kind:'quran',reference,surahName:`Surah ${reference.surah}`,ayahs,
      source:{providerId:this.metadata.id,providerName:this.metadata.name,sourceUrl:'https://quranenc.com',retrievedAt:new Date().toISOString(),translationId:translation.id,translationName:translation.name},
    };
  }

  /** SQLite is the primary translation source; installed JSON mirrors are the fallback. */
  private async readOfflineTranslation(reference:QuranReference,translationId:string):Promise<Map<number,OfflineTranslationRow>|null>{
    const databaseId=`quranenc:${translationId}`;
    const database=await this.offline?.getBinary?.(databaseId,'database').catch(()=>null);
    if(database&&isSqliteDatabase(database)){
      try{
        const result=await querySqlite(database,`select sura,aya,translation,footnotes from translations where sura = ${Math.floor(reference.surah)} order by aya`);
        const rows=new Map<number,OfflineTranslationRow>();
        for(const row of result[0]?.values??[]){
          const number=Number(row[1]);
          if(!Number.isInteger(number)) continue;
          const text=typeof row[2]==='string'?row[2]:undefined;
          rows.set(number,{...(text?{text}:{}),...(row[3]!==undefined?{footnotes:row[3]}:{})});
        }
        if(rows.size) return rows;
      }catch{
        // A damaged or mislabeled SQLite part falls through to the JSON mirror.
      }
    }
    const raw=await this.offline?.getJson<unknown>(databaseId,'database').catch(()=>null);
    return this.parseOfflineTranslationJson(raw,reference);
  }

  private parseOfflineTranslationJson(raw:unknown,reference:QuranReference):Map<number,OfflineTranslationRow>|null{
    const rows=mirrorRows(raw,'quranenc-rows-v1');
    if(!rows) return null;
    const byAyah=new Map<number,OfflineTranslationRow>();
    for(const value of rows){
      if(!isRecord(value)||Number(value.sura)!==reference.surah) continue;
      const number=Number(value.aya);
      if(!Number.isInteger(number)||number<reference.startAyah||number>reference.endAyah) continue;
      const text=str(value.translation);
      const footnotes=value.footnotes;
      if(!text&&footnotes===undefined) continue;
      byAyah.set(number,{...(text?{text}:{}),...(footnotes!==undefined?{footnotes}:{})});
    }
    return byAyah.size?byAyah:null;
  }

  /** CSV is the primary Arabic source; the JSON mirror carries the same uthmani text. */
  private async readOfflineArabic():Promise<Map<string,string>|null>{
    const bytes=await this.offline?.getBinary?.('quranenc:arabic','Quran_text.csv').catch(()=>null);
    const csv=bytes?this.parseOfflineArabicCsv(bytes):null;
    if(csv?.size) return csv;
    const raw=await this.offline?.getJson<unknown>('quranenc:arabic','Quran_text.csv').catch(()=>null);
    return this.parseOfflineArabicJson(raw);
  }

  private parseOfflineArabicCsv(bytes:Uint8Array):Map<string,string>|null{
    let text:string;
    try{text=new TextDecoder().decode(bytes);}catch{return null;}
    const trimmed=text.trimStart();
    if(!trimmed||trimmed.startsWith('{')||trimmed.startsWith('[')) return null;
    const rows=parseCsv(trimmed);
    const header=rows.shift()?.map(value=>value.trim().toLowerCase()) ?? [];
    const suraIndex=header.indexOf('sura');
    const ayaIndex=header.indexOf('aya');
    const textIndex=header.indexOf('uthmani');
    if(suraIndex<0||ayaIndex<0||textIndex<0) return null;
    const arabic=new Map<string,string>();
    for(const row of rows){
      const sura=Number(row[suraIndex]);
      const aya=Number(row[ayaIndex]);
      const value=row[textIndex];
      if(Number.isInteger(sura)&&Number.isInteger(aya)&&value) arabic.set(`${sura}:${aya}`,value);
    }
    return arabic.size?arabic:null;
  }

  private parseOfflineArabicJson(raw:unknown):Map<string,string>|null{
    const rows=mirrorRows(raw,'quranenc-csv-v1');
    if(!rows) return null;
    const arabic=new Map<string,string>();
    for(const value of rows){
      if(!isRecord(value)) continue;
      const sura=Number(value.sura);
      const aya=Number(value.aya);
      const text=str(value.uthmani);
      if(Number.isInteger(sura)&&Number.isInteger(aya)&&text) arabic.set(`${sura}:${aya}`,text);
    }
    return arabic.size?arabic:null;
  }

  private sliceResult(result:QuranResult,reference:QuranReference):QuranResult{
    return {...result,reference:{kind:'quran',surah:reference.surah,startAyah:reference.startAyah,endAyah:reference.endAyah},ayahs:result.ayahs.filter(ayah=>ayah.reference.startAyah>=reference.startAyah&&ayah.reference.startAyah<=reference.endAyah)};
  }

  async healthCheck(ctx:FetchContext):Promise<ProviderHealth>{
    const started=performance.now();
    try{
      const result=await this.http.getJson<unknown>(`${BASE}/translation/sura/english_hilali_khan/1`,ctx.signal);
      return {providerId:this.metadata.id,ok:true,status:result.status,latencyMs:Math.round(performance.now()-started)};
    }catch(error){
      const err=error as AppError;
      return {providerId:this.metadata.id,ok:false,status:err.status,latencyMs:Math.round(performance.now()-started),errorKind:['network','http','timeout','parse','unknown'].includes(err.kind)?err.kind as ProviderHealth['errorKind']:'unknown',message:err.userMessage};
    }
  }
}
