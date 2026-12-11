import type { FetchContext, HadithProvider, ProviderHealth } from '../../domain/provider';
import type { CollectionDefinition, HadithGrade, HadithReference, HadithResult, ProviderCapabilities, ProviderMetadata, TranslationDefinition } from '../../domain/models';
import type { OfflineDatabaseStore } from '../../domain/offline';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { normalizeHadithCollectionMetadata } from '../../core/catalog';
import { setPersistentCacheBestEffort, type PersistentJsonStore } from '../../core/cache';
import { assertRangeSize } from '../../core/fetch';
import { isOfflineDatabaseInstalled } from '../../core/offline-access';
import type { SmartDownloadHandler } from '../../core/smart-download';
import { estimatedBookBytes, idleTtlMs, isIdleSince, type ProviderIdleOptions } from '../../core/idle';

const BASE='https://huggingface.co/datasets/meeAtif/hadith_datasets/resolve';
/** Pin the dataset revision so upstream edits cannot silently change references or text. */
const REVISION='cd62605e4fef3c46968a5f9fdcccbbbffdf631b5';
const DATASET_VERSION='2026-02-09';
const TRANSLATION:TranslationDefinition={id:'en',language:'en',name:'English',providerId:'hadith-datasets'};
const COLLECTIONS:readonly (CollectionDefinition & {file:string})[]=[
  {id:'bukhari',name:'Sahih Al-Bukhari',providerId:'hadith-datasets',author:'Imam Muhammad Ibn Ismail Al-Bukhari',file:'Sahih al-Bukhari.json'},
  {id:'muslim',name:'Sahih Muslim',providerId:'hadith-datasets',author:'Imam Muslim Ibn Al-Hajjaj Al-Naysaburi',file:'Sahih Muslim.json'},
  {id:'abudawud',name:'Sunan Abi Dawud',providerId:'hadith-datasets',author:'Imam Sulayman Ibn Al-Ashath Abu Dawud Al-Sijistani',file:'Sunan Abi Dawud.json'},
  {id:'tirmidhi',name:"Jami' At-Tirmidhi",providerId:'hadith-datasets',author:'Imam Abu Isa Muhammad Ibn Isa At-Tirmidhi',file:'Jami` at-Tirmidhi.json'},
  {id:'nasai',name:"Sunan An-Nasa'i",providerId:'hadith-datasets',author:"Imam Ahmad Ibn Shu'ayb An-Nasa'i",file:"Sunan an-Nasa'i.json"},
  {id:'ibnmajah',name:'Sunan Ibn Majah',providerId:'hadith-datasets',author:'Imam Muhammad Ibn Yazid Ibn Majah Al-Qazwini',file:'Sunan Ibn Majah.json'},
];

interface DatasetRow {
  Book?: unknown;
  Chapter_Number?: unknown;
  Chapter_Title_Arabic?: unknown;
  Chapter_Title_English?: unknown;
  Arabic_Text?: unknown;
  English_Text?: unknown;
  Grade?: unknown;
  Reference?: unknown;
  'In-book reference'?: unknown;
}

function asRecord(value:unknown):Record<string,unknown>|undefined{return typeof value==='object'&&value!==null?value as Record<string,unknown>:undefined;}
function str(value:unknown):string|undefined{return typeof value==='string'&&value.trim()?value.trim():undefined;}
function cleanText(value:unknown):string|undefined{
  const text=str(value);
  if(!text)return undefined;
  const cleaned=text.replace(/\\n/gu,' ').replace(/\r?\n/gu,' ').replace(/\s+/gu,' ').trim();
  return cleaned||undefined;
}
/** Read the canonical Sunnah.com number from the row's own Reference URL. */
function referenceKey(value:unknown):string|undefined{
  const text=str(value);
  if(!text)return undefined;
  const match=/(?:^|[/:])(\d+[a-z]?)\/?$/iu.exec(text);
  return match?.[1]?.toLowerCase();
}
function pickRows(raw:unknown):unknown[]{
  if(Array.isArray(raw))return raw;
  const record=asRecord(raw);
  if(!record)return [];
  for(const key of ['data','hadiths','rows','items'])if(Array.isArray(record[key]))return record[key] as unknown[];
  return [];
}
/** Split "Sahih (Darussalam)" into text and grader without losing other grade wording. */
function parseGrade(value:unknown):HadithGrade|undefined{
  const text=cleanText(value);
  if(!text)return undefined;
  const match=/^(.*?)\s*\(([^()]*)\)\s*$/u.exec(text);
  if(match?.[1]?.trim()&&match[2]?.trim()){
    const grade=match[1].trim();
    const author=match[2].trim();
    return {id:`${grade}\u0000${author}`.toLowerCase(),text:grade,author};
  }
  return {id:text.toLowerCase(),text};
}

export class HadithDatasetsProvider implements HadithProvider {
  readonly metadata:ProviderMetadata={id:'hadith-datasets',name:'Hadith Datasets (Hugging Face)',kind:'hadith',baseUrl:BASE,projectUrl:'https://huggingface.co/datasets/meeAtif/hadith_datasets'};
  readonly capabilities:ProviderCapabilities={arabicText:true,englishTranslation:true,multipleTranslations:false,collectionListing:true,rangeRetrieval:true,grading:true,metadata:true,directSourceUrls:true,search:false,wholeBookDownload:true};
  private readonly bookMemoryCache=new Map<string,unknown>();
  private readonly bookIndexCache=new Map<string,{source:unknown;index:Map<string,unknown>}>();
  // Whole books are large; two hot books keep navigation responsive without
  // letting a long session hold several complete datasets in RAM.
  private readonly maxMemoryBooks=2;
  private readonly bookLoads=new Map<string,Promise<unknown>>();
  private readonly idle:ProviderIdleOptions;
  private readonly bookLastUsed=new Map<string,number>();
  private readonly bookEstimatedBytes=new Map<string,number>();
  constructor(private readonly http:HttpClient,private readonly cacheEnabled:()=>boolean=()=>true,private readonly offline?:OfflineDatabaseStore,private readonly persistentCache?:PersistentJsonStore,private readonly smartDownload?:SmartDownloadHandler,idle?:ProviderIdleOptions){this.idle=idle??{};}

  private bookUrl(collectionId:string):string{
    const collection=this.getCollection(collectionId);
    return `${BASE}/${REVISION}/${encodeURIComponent(collection.file)}`;
  }

  async listCollections(_ctx:FetchContext):Promise<CollectionDefinition[]>{
    return COLLECTIONS.map(({id,name,providerId,author})=>normalizeHadithCollectionMetadata({id,name,providerId,author}));
  }
  async listTranslations(_ctx:FetchContext):Promise<TranslationDefinition[]>{return [{...TRANSLATION}];}

  /** Whole-book cache hits (installed, memory, or persistent) never touch the network. */
  async isRangeCached(references:readonly HadithReference[],_translationId:string):Promise<boolean>{
    for(const collectionId of new Set(references.map(reference=>reference.collectionId))){
      if(await isOfflineDatabaseInstalled(this.offline,`hadith-datasets:${collectionId}`)) continue;
      if(!this.cacheEnabled()) return false;
      if(this.bookMemoryCache.has(collectionId)) continue;
      const persistent=await this.persistentCache?.get<unknown>(this.persistentKey(collectionId));
      if(persistent===null||persistent===undefined) return false;
    }
    return true;
  }

  /** Whole-book dataset resource requested for this collection. */
  hadithResourceUrl(reference:HadithReference,_translationId?:string):string|undefined{
    const collection=COLLECTIONS.find(item=>item.id===reference.collectionId);
    return collection ? `${BASE}/${REVISION}/${encodeURIComponent(collection.file)}` : undefined;
  }

  async fetchHadith(reference:HadithReference,translation:TranslationDefinition,ctx:FetchContext):Promise<HadithResult>{
    const collection=this.getCollection(reference.collectionId);
    this.validateTranslation(translation);
    const data=await this.loadBook(collection.id,ctx);
    return this.parseFromBook(reference,collection,translation,data);
  }

  async fetchHadithRange(reference:HadithReference,translation:TranslationDefinition,ctx:FetchContext):Promise<HadithResult[]>{
    const end=reference.endHadithNumber??reference.hadithNumber;
    if(end===reference.hadithNumber)return [await this.fetchHadith(reference,translation,ctx)];
    if(typeof reference.hadithNumber!=='number'||typeof end!=='number')throw new AppError('Alphabetic Hadith ranges are not supported.','validation');
    if(end<reference.hadithNumber)throw new AppError('Hadith range end must not be before its start.','validation');
    const collection=this.getCollection(reference.collectionId);
    this.validateTranslation(translation);
    if(!(await this.isRangeCached([reference],translation.id))) assertRangeSize(reference.hadithNumber,end,200,'Hadith range');
    const data=await this.loadBook(collection.id,ctx);
    const results:HadithResult[]=[];
    for(let number=reference.hadithNumber;number<=end;number++){
      results.push(this.parseFromBook({kind:'hadith',collectionId:collection.id,hadithNumber:number},collection,translation,data));
    }
    return results;
  }

  private getCollection(id:string):CollectionDefinition&{file:string}{
    const collection=COLLECTIONS.find(item=>item.id===id);
    if(!collection)throw new AppError('Unknown collection.','validation');
    return collection;
  }
  private validateTranslation(translation:TranslationDefinition):void{
    if(translation.providerId!==this.metadata.id||translation.id!=='en')throw new AppError('Translation is not supported by Hadith Datasets.','validation');
  }
  private persistentKey(collectionId:string):string{return `hadith-datasets:${DATASET_VERSION}:${collectionId}:book`;}

  private rememberBook(collectionId:string,data:unknown):void{
    this.bookMemoryCache.delete(collectionId);
    this.bookMemoryCache.set(collectionId,data);
    this.touchBook(collectionId);
    while(this.bookMemoryCache.size>this.maxMemoryBooks){
      const oldest=this.bookMemoryCache.keys().next().value;
      if(oldest===undefined)break;
      this.bookMemoryCache.delete(oldest);
      this.bookIndexCache.delete(oldest);
      this.bookLastUsed.delete(oldest);
      this.bookEstimatedBytes.delete(oldest);
    }
  }

  private touchBook(collectionId:string):void{
    this.bookLastUsed.set(collectionId,this.idle.now?.()??Date.now());
  }

  private releaseBook(collectionId:string):void{
    this.bookMemoryCache.delete(collectionId);
    this.bookIndexCache.delete(collectionId);
    this.bookLastUsed.delete(collectionId);
    this.bookEstimatedBytes.delete(collectionId);
    this.offline?.releaseCachedPart?.(`hadith-datasets:${collectionId}`,'book');
  }

  /** Drop books idle past the configured time; in-flight fetches keep their own refs. */
  sweepIdleBooks(now=this.idle.now?.()??Date.now()):number{
    const ttl=idleTtlMs(this.idle);
    if(!(ttl>0))return 0;
    const minBytes=Math.max(0,this.idle.minEstimatedBytes??0);
    let freed=0;
    for(const [collectionId,lastUsed] of this.bookLastUsed){
      if(!isIdleSince(lastUsed,now,ttl))continue;
      if((this.bookEstimatedBytes.get(collectionId)??0)<minBytes)continue;
      this.releaseBook(collectionId);
      freed++;
    }
    return freed;
  }

  /** Build one canonical-number index per hot book so range requests stay O(1) per Hadith. */
  private indexBook(collectionId:string,data:unknown):Map<string,unknown>{
    const existing=this.bookIndexCache.get(collectionId);
    if(existing&&existing.source===data){
      this.bookIndexCache.delete(collectionId);
      this.bookIndexCache.set(collectionId,existing);
      this.touchBook(collectionId);
      return existing.index;
    }
    const index=new Map<string,unknown>();
    for(const value of pickRows(data)){
      const record=asRecord(value);
      if(!record)continue;
      const key=referenceKey(record.Reference);
      // Some rows share a canonical reference. The dataset is ordered by chapter,
      // so keep the first occurrence as the primary narration for that reference.
      if(key&&!index.has(key))index.set(key,value);
    }
    this.bookIndexCache.set(collectionId,{source:data,index});
    this.bookEstimatedBytes.set(collectionId,estimatedBookBytes(index.size));
    this.touchBook(collectionId);
    while(this.bookIndexCache.size>this.maxMemoryBooks){
      const oldest=this.bookIndexCache.keys().next().value;
      if(oldest===undefined)break;
      this.bookIndexCache.delete(oldest);
    }
    return index;
  }

  /**
   * A single Hadith would otherwise download the whole book. When Smart Download
   * is enabled and the published dataset is in the saved catalog, install it first
   * and serve the request locally. `undefined` means "continue with the online path".
   */
  private async trySmartDownload(collectionId:string,ctx:FetchContext):Promise<unknown>{
    if(!this.smartDownload)return undefined;
    const databaseId=`hadith-datasets:${collectionId}`;
    const installed=await this.smartDownload(databaseId,ctx.signal).catch(()=>false);
    if(!installed)return undefined;
    const data=await this.offline?.getJson<unknown>(databaseId,'book');
    return data ?? undefined;
  }

  private async loadBook(collectionId:string,ctx:FetchContext):Promise<unknown>{
    const offline=await this.offline?.getJson<unknown>(`hadith-datasets:${collectionId}`,'book');
    if(offline!==null&&offline!==undefined){
      if(this.cacheEnabled())this.rememberBook(collectionId,offline);
      return offline;
    }

    const existingLoad=this.bookLoads.get(collectionId);
    if(existingLoad)return existingLoad;

    const load=(async():Promise<unknown>=>{
      // Install the published dataset before consulting the generic caches, so the
      // first whole-book download is visible as a real installed database.
      const installed=await this.trySmartDownload(collectionId,ctx);
      if(installed!==undefined){
        if(this.cacheEnabled())this.rememberBook(collectionId,installed);
        return installed;
      }

      if(this.cacheEnabled()){
        const memory=this.bookMemoryCache.get(collectionId);
        if(memory!==undefined){
          if(isIdleSince(this.bookLastUsed.get(collectionId),this.idle.now?.()??Date.now(),idleTtlMs(this.idle))){
            this.releaseBook(collectionId);
          }else{
            // Touch the book so the small in-memory book cache behaves as LRU.
            this.bookMemoryCache.delete(collectionId);
            this.bookMemoryCache.set(collectionId,memory);
            this.touchBook(collectionId);
            return memory;
          }
        }
      }

      if(this.cacheEnabled()){
        const persistent=await this.persistentCache?.get<unknown>(this.persistentKey(collectionId));
        if(persistent!==null&&persistent!==undefined){this.rememberBook(collectionId,persistent);return persistent;}
      }

      const raw=await this.http.getJson<unknown>(this.bookUrl(collectionId),ctx.signal);
      const data=raw.json;
      if(this.cacheEnabled()){
        this.rememberBook(collectionId,data);
        await setPersistentCacheBestEffort(this.persistentCache,this.persistentKey(collectionId),data);
      }
      return data;
    })();
    this.bookLoads.set(collectionId,load);
    try{return await load;}finally{if(this.bookLoads.get(collectionId)===load)this.bookLoads.delete(collectionId);}
  }

  private parseFromBook(reference:HadithReference,collection:CollectionDefinition,translation:TranslationDefinition,data:unknown):HadithResult{
    const key=String(reference.hadithNumber).trim().toLowerCase();
    const item=this.indexBook(collection.id,data).get(key);
    if(!item)throw new AppError(`Hadith ${reference.hadithNumber} was not found in ${collection.name}.`,'parse');
    const record=asRecord(item) as DatasetRow|undefined;
    if(!record)throw new AppError(`Hadith ${reference.hadithNumber} was not found in ${collection.name}.`,'parse');
    const grade=parseGrade(record.Grade);
    const sourceUrl=str(record.Reference)??`https://sunnah.com/${collection.id}:${encodeURIComponent(String(reference.hadithNumber))}`;
    return {
      kind:'hadith',
      reference,
      collectionName:collection.name,
      title:cleanText(record.Chapter_Title_English),
      arabic:cleanText(record.Arabic_Text),
      english:cleanText(record.English_Text),
      grades:grade?[grade]:[],
      source:{
        providerId:this.metadata.id,
        providerName:this.metadata.name,
        sourceUrl,
        retrievedAt:new Date().toISOString(),
        collectionId:collection.id,
        collectionName:collection.name,
        translationId:translation.id,
        translationName:translation.name,
      },
    };
  }

  async healthCheck(ctx:FetchContext):Promise<ProviderHealth>{
    const started=performance.now();
    try{
      const response=await this.http.getText('https://huggingface.co/api/datasets/meeAtif/hadith_datasets',ctx.signal);
      return {providerId:this.metadata.id,ok:true,status:response.status,latencyMs:Math.round(performance.now()-started)};
    }catch(error){
      const err=error as AppError;
      return {providerId:this.metadata.id,ok:false,status:err.status,latencyMs:Math.round(performance.now()-started),errorKind:['network','http','timeout','parse','unknown'].includes(err.kind)?err.kind as ProviderHealth['errorKind']:'unknown',message:err.userMessage};
    }
  }
}
