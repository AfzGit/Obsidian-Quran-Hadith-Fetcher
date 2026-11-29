import type { FetchContext, HadithProvider, ProviderHealth } from '../../domain/provider';
import type { CollectionDefinition, HadithReference, HadithResult, ProviderCapabilities, ProviderMetadata, TranslationDefinition } from '../../domain/models';
import type { OfflineDatabaseDefinition, OfflineDatabaseStore } from '../../domain/offline';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort } from '../../core/cache';
import { normalizeHadithCollectionMetadata } from '../../core/catalog';

const BASE='https://sahih-al-bukhari.com/api/v1';
const TRANSLATION:TranslationDefinition={id:'ar',language:'ar',name:'Arabic',providerId:'sahih-al-bukhari'};
const COLLECTIONS:readonly CollectionDefinition[]=[
  {id:'bukhari',name:'Sahih Al-Bukhari',providerId:'sahih-al-bukhari',author:'Imam Muhammad Ibn Ismail Al-Bukhari'},
  {id:'muslim',name:'Sahih Muslim',providerId:'sahih-al-bukhari',author:'Imam Muslim Ibn Al-Hajjaj Al-Naysaburi'},
  {id:'abudawud',name:'Sunan Abi Dawud',providerId:'sahih-al-bukhari',author:'Imam Sulayman Ibn Al-Ashath Abu Dawud Al-Sijistani'},
  {id:'tirmidhi',name:"Jami' At-Tirmidhi",providerId:'sahih-al-bukhari',author:'Imam Abu Isa Muhammad Ibn Isa At-Tirmidhi'},
  {id:'nasai',name:"Sunan An-Nasa'i",providerId:'sahih-al-bukhari',author:"Imam Ahmad Ibn Shu'ayb An-Nasa'i"},
  {id:'ibnmajah',name:'Sunan Ibn Majah',providerId:'sahih-al-bukhari',author:'Imam Muhammad Ibn Yazid Ibn Majah Al-Qazwini'},
];

interface ApiHadith {
  book?:unknown;
  number?:unknown;
  reference?:unknown;
  arabic?:unknown;
  english?:unknown;
  grade?:{label?:unknown;grader?:unknown};
  canonical?:unknown;
}

function str(value:unknown):string|undefined { return typeof value==='string'&&value.trim()?value.trim():undefined; }

export class SahihAlBukhariProvider implements HadithProvider {
  readonly metadata:ProviderMetadata={id:'sahih-al-bukhari',name:'Sahih al-Bukhari API',kind:'hadith',baseUrl:BASE,projectUrl:'https://sahih-al-bukhari.com/api/'};
  readonly capabilities:ProviderCapabilities={arabicText:true,englishTranslation:false,multipleTranslations:false,collectionListing:true,rangeRetrieval:true,grading:true,metadata:true,directSourceUrls:true,search:false};
  private readonly cache=new MemoryCacheStore();
  private readonly loads=new SingleFlight<HadithResult>();

  constructor(private readonly http:HttpClient,private readonly cacheEnabled:()=>boolean=()=>true,private readonly _offline?:OfflineDatabaseStore){}

  async listCollections(_ctx:FetchContext):Promise<CollectionDefinition[]>{ return COLLECTIONS.map(item=>normalizeHadithCollectionMetadata(item)); }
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
      const url=`${BASE}/hadith/${encodeURIComponent(reference.collectionId)}/${encodeURIComponent(String(reference.hadithNumber))}`;
      const raw=(await this.http.getJson<unknown>(url,ctx.signal)).json as ApiHadith;
      const collection=COLLECTIONS.find(item=>item.id===reference.collectionId)!;
      const arabic=str(raw.arabic);
      if(!arabic) throw new AppError(`Hadith ${reference.hadithNumber} was not found in ${collection.name}.`,'parse');
      const gradeLabel=str(raw.grade?.label);
      const grader=str(raw.grade?.grader);
      const result:HadithResult={
        kind:'hadith',reference,collectionName:collection.name,arabic,grades:gradeLabel?[{id:`grade:${gradeLabel}`,text:gradeLabel,...(grader?{author:grader}:{})}]:[],
        source:{providerId:this.metadata.id,providerName:this.metadata.name,sourceUrl:str(raw.canonical)??url,retrievedAt:new Date().toISOString(),collectionId:collection.id,collectionName:collection.name,translationId:TRANSLATION.id,translationName:TRANSLATION.name},
      };
      if(this.cacheEnabled()) await setCacheBestEffort(this.cache,{version:1,key,storedAt:Date.now(),value:result});
      return result;
    });
  }

  async fetchHadithRange(reference:HadithReference,translation:TranslationDefinition,ctx:FetchContext):Promise<HadithResult[]>{
    const end=reference.endHadithNumber??reference.hadithNumber;
    if(end===reference.hadithNumber) return [await this.fetchHadith(reference,translation,ctx)];
    if(typeof reference.hadithNumber!=='number'||typeof end!=='number') throw new AppError('Alphabetic Hadith ranges are not supported.','validation');
    const results:HadithResult[]=[];
    const concurrency=4;
    for(let start=reference.hadithNumber;start<=end;start+=concurrency){
      const batch=Array.from({length:Math.min(concurrency,end-start+1)},(_,index)=>start+index);
      results.push(...await Promise.all(batch.map(hadithNumber=>this.fetchHadith({kind:'hadith',collectionId:reference.collectionId,hadithNumber},translation,ctx))));
    }
    return results;
  }

  private validate(reference:HadithReference,translation:TranslationDefinition):void{
    if(translation.providerId!==this.metadata.id) throw new AppError('Translation belongs to a different provider.','validation');
    if(!COLLECTIONS.some(item=>item.id===reference.collectionId)) throw new AppError('Unknown collection.','validation');
  }

  async healthCheck(ctx:FetchContext):Promise<ProviderHealth>{
    const started=performance.now();
    try{
      const result=await this.http.getJson<unknown>(`${BASE}/health`,ctx.signal);
      return {providerId:this.metadata.id,ok:true,status:result.status,latencyMs:Math.round(performance.now()-started)};
    }catch(error){
      const err=error as AppError;
      return {providerId:this.metadata.id,ok:false,status:err.status,latencyMs:Math.round(performance.now()-started),errorKind:['network','http','timeout','parse','unknown'].includes(err.kind)?err.kind as ProviderHealth['errorKind']:'unknown',message:err.userMessage};
    }
  }
}
