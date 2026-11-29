import type { FetchContext, HadithProvider, ProviderHealth } from '../../domain/provider';
import type { CollectionDefinition, HadithReference, HadithResult, ProviderCapabilities, ProviderMetadata, TranslationDefinition } from '../../domain/models';
import type { OfflineDatabaseDefinition, OfflineDatabaseStore } from '../../domain/offline';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { normalizeHadithCollectionMetadata } from '../../core/catalog';

const BASE='https://api.kafela.net/v1';
const TRANSLATION:TranslationDefinition={id:'en',language:'en',name:'English',providerId:'kafela'};
const COLLECTIONS:readonly CollectionDefinition[]=[
  {id:'bukhari',name:'Sahih Al-Bukhari',providerId:'kafela',author:'Imam Muhammad Ibn Ismail Al-Bukhari'},
  {id:'muslim',name:'Sahih Muslim',providerId:'kafela',author:'Imam Muslim Ibn Al-Hajjaj Al-Naysaburi'},
  {id:'tirmidhi',name:"Jami' At-Tirmidhi",providerId:'kafela',author:'Imam Abu Isa Muhammad Ibn Isa At-Tirmidhi'},
  {id:'abudawud',name:'Sunan Abi Dawud',providerId:'kafela',author:'Imam Sulayman Ibn Al-Ashath Abu Dawud Al-Sijistani'},
  {id:'nasai',name:"Sunan An-Nasa'i",providerId:'kafela',author:"Imam Ahmad Ibn Shu'ayb An-Nasa'i"},
  {id:'ibnmajah',name:'Sunan Ibn Majah',providerId:'kafela',author:'Imam Muhammad Ibn Yazid Ibn Majah Al-Qazwini'},
  {id:'malik',name:'Muwatta Malik',providerId:'kafela',author:'Imam Malik Ibn Anas'},
  {id:'ahmad',name:'Musnad Ahmad Ibn Hanbal',providerId:'kafela',author:'Imam Ahmad Ibn Hanbal'},
  {id:'darimi',name:'Sunan Ad-Darimi',providerId:'kafela',author:'Imam Abu Muhammad Abd Al-Rahman Ibn Abd Allah Al-Darimi'},
];

interface KafelaTranslation { lang?:unknown; body?:unknown; grades?:unknown; }
interface KafelaHadith { hadithNumber?:unknown; hadith?:unknown; chapterTitle?:unknown; reference?:unknown; }

function str(value:unknown):string|undefined { return typeof value==='string'&&value.trim()?value.trim():undefined; }
function clean(value:string):string { return value.replace(/\s+/gu,' ').trim(); }

export class KafelaProvider implements HadithProvider {
  readonly metadata:ProviderMetadata={id:'kafela',name:'Kafela API',kind:'hadith',baseUrl:BASE,projectUrl:'https://api.kafela.net/docs'};
  readonly capabilities:ProviderCapabilities={arabicText:true,englishTranslation:true,multipleTranslations:false,collectionListing:true,rangeRetrieval:true,grading:true,metadata:true,directSourceUrls:true,search:false};
  constructor(private readonly http:HttpClient,private readonly cacheEnabled:()=>boolean=()=>true,private readonly _offline?:OfflineDatabaseStore){}
  async listCollections(_ctx:FetchContext):Promise<CollectionDefinition[]>{ return COLLECTIONS.map(item=>normalizeHadithCollectionMetadata(item)); }
  async listTranslations(_ctx:FetchContext):Promise<TranslationDefinition[]>{ return [{...TRANSLATION}]; }
  async listOfflineDatabases(_ctx:FetchContext):Promise<OfflineDatabaseDefinition[]>{ return []; }

  async fetchHadith(reference:HadithReference,translation:TranslationDefinition,ctx:FetchContext):Promise<HadithResult>{
    if(translation.providerId!==this.metadata.id) throw new AppError('Translation belongs to a different provider.','validation');
    if(!COLLECTIONS.some(item=>item.id===reference.collectionId)) throw new AppError('Unknown collection.','validation');
    const url=`${BASE}/collections/${encodeURIComponent(reference.collectionId)}/hadiths/${encodeURIComponent(String(reference.hadithNumber))}`;
    const raw=(await this.http.getJson<unknown>(url,ctx.signal)).json;
    const data=(raw&&typeof raw==='object'&&'data' in raw)?(raw as {data:unknown}).data:raw;
    const item=(Array.isArray(data)?data[0]:data) as KafelaHadith|undefined;
    if(!item||typeof item!=='object') throw new AppError(`Hadith ${reference.hadithNumber} was not found in Kafela.`,'parse');
    const translations=(Array.isArray(item.hadith)?item.hadith:[]) as KafelaTranslation[];
    const english=clean(str(translations.find(value=>value.lang==='en')?.body)??'');
    const arabic=clean(str(translations.find(value=>value.lang==='ar')?.body)??'');
    if(!english&&!arabic) throw new AppError(`Hadith ${reference.hadithNumber} was not found in Kafela.`,'parse');
    const collection=COLLECTIONS.find(value=>value.id===reference.collectionId)!;
    const grades=translations.flatMap(value=>Array.isArray(value.grades)?value.grades:[]).flatMap(value=>{
      if(!value||typeof value!=='object') return [];
      const grade=str((value as {grade?:unknown}).grade); const grader=str((value as {grader?:unknown}).grader);
      return grade?[{id:`grade:${grade}`,text:grade,...(grader?{author:grader}:{})}]:[];
    });
    return {kind:'hadith',reference,collectionName:collection.name,...(english?{english}:{}),...(arabic?{arabic}:{}),grades,source:{providerId:this.metadata.id,providerName:this.metadata.name,sourceUrl:url,retrievedAt:new Date().toISOString(),collectionId:collection.id,collectionName:collection.name,translationId:TRANSLATION.id,translationName:TRANSLATION.name}};
  }

  async fetchHadithRange(reference:HadithReference,translation:TranslationDefinition,ctx:FetchContext):Promise<HadithResult[]>{
    const end=reference.endHadithNumber??reference.hadithNumber;
    if(end===reference.hadithNumber) return [await this.fetchHadith(reference,translation,ctx)];
    if(typeof reference.hadithNumber!=='number'||typeof end!=='number') throw new AppError('Alphabetic Hadith ranges are not supported.','validation');
    const results:HadithResult[]=[];
    for(let number=reference.hadithNumber;number<=end;number++) results.push(await this.fetchHadith({kind:'hadith',collectionId:reference.collectionId,hadithNumber:number},translation,ctx));
    return results;
  }

  async healthCheck(ctx:FetchContext):Promise<ProviderHealth>{
    const started=performance.now();
    try{
      const result=await this.http.getJson<unknown>(`${BASE}/collections`,ctx.signal);
      return {providerId:this.metadata.id,ok:true,status:result.status,latencyMs:Math.round(performance.now()-started)};
    }catch(error){
      const err=error as AppError;
      return {providerId:this.metadata.id,ok:false,status:err.status,latencyMs:Math.round(performance.now()-started),errorKind:['network','http','timeout','parse','unknown'].includes(err.kind)?err.kind as ProviderHealth['errorKind']:'unknown',message:err.userMessage};
    }
  }
}
