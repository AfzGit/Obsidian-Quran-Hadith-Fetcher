import type { FetchContext, HadithProvider, ProviderHealth } from '../../domain/provider';
import type { CollectionDefinition, HadithReference, HadithResult, ProviderCapabilities, ProviderMetadata, TranslationDefinition } from '../../domain/models';
import type { OfflineDatabaseDefinition, OfflineDatabaseStore } from '../../domain/offline';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort } from '../../core/cache';
import { normalizeHadithCollectionMetadata } from '../../core/catalog';

const BASE='https://hadithapi.pages.dev/api';
const TRANSLATION:TranslationDefinition={id:'en',language:'en',name:'English',providerId:'hadith-pages'};
const COLLECTIONS:readonly CollectionDefinition[]=[
  {id:'bukhari',name:'Sahih Al-Bukhari',providerId:'hadith-pages',author:'Imam Muhammad Ibn Ismail Al-Bukhari'},
  {id:'muslim',name:'Sahih Muslim',providerId:'hadith-pages',author:'Imam Muslim Ibn Al-Hajjaj Al-Naysaburi'},
  {id:'abudawud',name:'Sunan Abi Dawud',providerId:'hadith-pages',author:'Imam Sulayman Ibn Al-Ashath Abu Dawud Al-Sijistani'},
  {id:'tirmidhi',name:"Jami' At-Tirmidhi",providerId:'hadith-pages',author:'Imam Abu Isa Muhammad Ibn Isa At-Tirmidhi'},
  {id:'ibnmajah',name:'Sunan Ibn Majah',providerId:'hadith-pages',author:'Imam Muhammad Ibn Yazid Ibn Majah Al-Qazwini'},
];

interface PagesRecord {
  id?: unknown;
  header?: unknown;
  hadith_english?: unknown;
  refno?: unknown;
  book?: unknown;
  bookName?: unknown;
  chapterName?: unknown;
}
function str(value:unknown):string|undefined { return typeof value==='string' && value.trim() ? value.trim() : undefined; }
function clean(value:unknown):string|undefined {
  const text=str(value);
  return text ? text.replace(/\s+/gu,' ').trim() : undefined;
}
function referenceNumber(value:unknown):number|string|undefined {
  if(typeof value==='number' && Number.isFinite(value)) return value;
  if(typeof value==='string' && value.trim()) return /^\d+$/u.test(value.trim()) ? Number(value.trim()) : value.trim();
  return undefined;
}

export class HadithPagesProvider implements HadithProvider {
  readonly metadata:ProviderMetadata={id:'hadith-pages',name:'Hadith API (pages.dev)',kind:'hadith',baseUrl:BASE,projectUrl:'https://hadithapi.pages.dev'};
  readonly capabilities:ProviderCapabilities={arabicText:false,englishTranslation:true,multipleTranslations:false,collectionListing:true,rangeRetrieval:true,grading:false,metadata:true,directSourceUrls:true,search:true};
  private readonly cache=new MemoryCacheStore();
  private readonly loads=new SingleFlight<HadithResult>();

  constructor(private readonly http:HttpClient,private readonly cacheEnabled:()=>boolean=()=>true,private readonly _offline?:OfflineDatabaseStore){}

  async listCollections(_ctx:FetchContext):Promise<CollectionDefinition[]>{
    return COLLECTIONS.map(item=>normalizeHadithCollectionMetadata(item));
  }
  async listTranslations(_ctx:FetchContext):Promise<TranslationDefinition[]>{ return [{...TRANSLATION}]; }
  async listOfflineDatabases(_ctx:FetchContext):Promise<OfflineDatabaseDefinition[]>{ return []; }

  async fetchHadith(reference:HadithReference,translation:TranslationDefinition,ctx:FetchContext):Promise<HadithResult>{
    this.validate(reference,translation);
    const key=makeCacheKey({provider:this.metadata.id,collection:reference.collectionId,hadith:reference.hadithNumber});
    return this.loads.run(key,async()=>{
      if(this.cacheEnabled()){
        const cached=await this.cache.get<HadithResult>(key);
        if(cached) return structuredClone(cached.value);
      }
      const url=`${BASE}/${encodeURIComponent(reference.collectionId)}/${encodeURIComponent(String(reference.hadithNumber))}`;
      const raw=(await this.http.getJson<unknown>(url,ctx.signal)).json;
      const result=this.parse(raw,reference);
      if(this.cacheEnabled()) await setCacheBestEffort(this.cache,{version:1,key,storedAt:Date.now(),value:result});
      return result;
    });
  }

  async fetchHadithRange(reference:HadithReference,translation:TranslationDefinition,ctx:FetchContext):Promise<HadithResult[]>{
    const end=reference.endHadithNumber??reference.hadithNumber;
    if(end===reference.hadithNumber) return [await this.fetchHadith(reference,translation,ctx)];
    if(typeof reference.hadithNumber!=='number'||typeof end!=='number') throw new AppError('Alphabetic Hadith ranges are not supported.','validation');
    if(end<reference.hadithNumber) throw new AppError('Hadith range end must not be before its start.','validation');
    const results:HadithResult[]=[];
    const concurrency=4;
    for(let start=reference.hadithNumber;start<=end;start+=concurrency){
      const batch=Array.from({length:Math.min(concurrency,end-start+1)},(_,index)=>start+index);
      results.push(...await Promise.all(batch.map(hadithNumber=>this.fetchHadith({kind:'hadith',collectionId:reference.collectionId,hadithNumber},translation,ctx))));
    }
    return results;
  }

  private validate(reference:HadithReference,translation:TranslationDefinition):void{
    if(translation.providerId!==this.metadata.id||translation.id!=='en') throw new AppError('Translation is not supported by Hadith API (pages.dev).','validation');
    if(!COLLECTIONS.some(item=>item.id===reference.collectionId)) throw new AppError('Unknown collection.','validation');
  }

  private parse(raw:unknown,reference:HadithReference):HadithResult{
    if(!raw||typeof raw!=='object') throw new AppError(`Hadith ${reference.hadithNumber} was not found.`,'parse');
    const item=raw as PagesRecord;
    const collection=COLLECTIONS.find(value=>value.id===reference.collectionId)!;
    const resolved=referenceNumber(item.id);
    const resolvedReference=resolved===undefined ? reference : {...reference,hadithNumber:resolved};
    const english=clean(item.hadith_english);
    if(!english) throw new AppError(`Hadith ${reference.hadithNumber} was not found in ${collection.name}.`,'parse');
    return {
      kind:'hadith',
      reference:resolvedReference,
      collectionName:collection.name,
      title:clean(item.chapterName),
      englishIsnad:clean(item.header),
      english,
      grades:[],
      source:{
        providerId:this.metadata.id,
        providerName:this.metadata.name,
        sourceUrl:`${BASE}/${encodeURIComponent(reference.collectionId)}/${encodeURIComponent(String(reference.hadithNumber))}`,
        retrievedAt:new Date().toISOString(),
        collectionId:collection.id,
        collectionName:collection.name,
        translationId:TRANSLATION.id,
        translationName:TRANSLATION.name,
      },
    };
  }

  async healthCheck(ctx:FetchContext):Promise<ProviderHealth>{
    const started=performance.now();
    try{
      const result=await this.http.getJson<unknown>(`${BASE}/bukhari/1`,ctx.signal);
      return {providerId:this.metadata.id,ok:true,status:result.status,latencyMs:Math.round(performance.now()-started)};
    }catch(error){
      const err=error as AppError;
      return {providerId:this.metadata.id,ok:false,status:err.status,latencyMs:Math.round(performance.now()-started),errorKind:['network','http','timeout','parse','unknown'].includes(err.kind)?err.kind as ProviderHealth['errorKind']:'unknown',message:err.userMessage};
    }
  }
}
