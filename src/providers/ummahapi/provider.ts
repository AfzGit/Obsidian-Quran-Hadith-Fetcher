import type { FetchContext, ProviderHealth, QuranProvider } from '../../domain/provider';
import type { Ayah, ProviderCapabilities, ProviderMetadata, QuranReference, QuranResult, TranslationDefinition } from '../../domain/models';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort, type CacheStore } from '../../core/cache';

const BASE='https://ummahapi.com/api/quran';
const TRANSLATIONS:Array<{id:string;language:string;name:string}>= [
  {id:'sahih_international',language:'en',name:'Saheeh International'},
  {id:'pickthall',language:'en',name:'Pickthall'},
  {id:'yusuf_ali',language:'en',name:'Yusuf Ali'},
  {id:'urdu',language:'ur',name:'Urdu'},
  {id:'turkish',language:'tr',name:'Turkish'},
  {id:'indonesian',language:'id',name:'Indonesian'},
  {id:'french',language:'fr',name:'French'},
  {id:'german',language:'de',name:'German'},
  {id:'bengali',language:'bn',name:'Bengali'},
  {id:'spanish',language:'es',name:'Spanish'},
  {id:'malay',language:'ms',name:'Malay'},
  {id:'bosnian',language:'bs',name:'Bosnian'},
];

interface UmmahVerse { ayah?:unknown; arabic?:unknown; translation?:unknown; }
interface UmmahSurahResponse { data?: { surah?: { name_english?:unknown }; verses?:unknown }; }

function str(value:unknown):string|undefined { return typeof value==='string' && value.trim() ? value.trim() : undefined; }
function isRecord(value:unknown):value is Record<string,unknown> { return typeof value==='object' && value!==null && !Array.isArray(value); }

export class UmmahApiQuranProvider implements QuranProvider {
  readonly metadata:ProviderMetadata={id:'ummahapi',name:'UmmahAPI',kind:'quran',baseUrl:BASE,projectUrl:'https://ummahapi.com/api/docs'};
  readonly capabilities:ProviderCapabilities={arabicText:true,englishTranslation:true,multipleTranslations:true,collectionListing:false,rangeRetrieval:true,grading:false,metadata:true,directSourceUrls:true,search:false};
  private readonly cache: CacheStore;
  private readonly loads=new SingleFlight<QuranResult>();

  constructor(private readonly http:HttpClient,private readonly cacheEnabled:()=>boolean=()=>true, cacheStore?:CacheStore){ this.cache=cacheStore??new MemoryCacheStore(); }

  async listTranslations(_ctx:FetchContext):Promise<TranslationDefinition[]>{
    return TRANSLATIONS.map(item=>({...item,providerId:this.metadata.id}));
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
    const key=makeCacheKey({provider:this.metadata.id,surah:reference.surah,translation:translation.id});
    return this.loads.run(key,async()=>{
      if(this.cacheEnabled()){
        const cached=await this.cache.get<QuranResult>(key);
        if(cached) {
          const result=this.sliceResult(structuredClone(cached.value),reference);
          for(const ayah of result.ayahs) ctx.reportSource?.({kind:'quran',surah:reference.surah,ayah:ayah.reference.startAyah,source:'cache'});
          return result;
        }
      }
      const url=`${BASE}/surah/${reference.surah}?translation=${encodeURIComponent(translation.id)}`;
      const json=(await this.http.getJson<unknown>(url,ctx.signal)).json;
      if(!isRecord(json)) throw new AppError(`UmmahAPI returned an unexpected response for surah ${reference.surah}.`,'parse');
      const raw=json as UmmahSurahResponse;
      const verses=Array.isArray(raw.data?.verses) ? raw.data.verses as UmmahVerse[] : [];
      if(!verses.length) throw new AppError(`Surah ${reference.surah} was not found in UmmahAPI.`,'parse');
      const ayahs:Ayah[]=[];
      for(const verse of verses){
        const number=typeof verse.ayah==='number' ? verse.ayah : Number(verse.ayah);
        if(!Number.isInteger(number)) continue;
        const arabic=str(verse.arabic);
        const text=str(verse.translation);
        ayahs.push({
          reference:{kind:'quran',surah:reference.surah,startAyah:number,endAyah:number},
          ...(arabic?{arabic}:{}),
          ...(text?{translation:{id:translation.id,language:translation.language,name:translation.name,text,providerId:this.metadata.id}}:{}),
        });
      }
      const result:QuranResult={
        kind:'quran',
        reference:{kind:'quran',surah:reference.surah,startAyah:1,endAyah:ayahs.length},
        surahName:str(raw.data?.surah?.name_english) ?? `Surah ${reference.surah}`,
        ayahs,
        source:{providerId:this.metadata.id,providerName:this.metadata.name,sourceUrl:url,retrievedAt:new Date().toISOString(),translationId:translation.id,translationName:translation.name},
      };
      if(this.cacheEnabled()) await setCacheBestEffort(this.cache,{version:1,key,storedAt:Date.now(),value:result});
      const sliced=this.sliceResult(structuredClone(result),reference);
      for(const ayah of sliced.ayahs) ctx.reportSource?.({kind:'quran',surah:reference.surah,ayah:ayah.reference.startAyah,source:'online'});
      return sliced;
    });
  }

  private sliceResult(result:QuranResult,reference:QuranReference):QuranResult{
    const ayahs=result.ayahs.filter(ayah=>ayah.reference.startAyah>=reference.startAyah&&ayah.reference.startAyah<=reference.endAyah);
    return {...result,reference:{kind:'quran',surah:reference.surah,startAyah:reference.startAyah,endAyah:reference.endAyah},ayahs};
  }

  async healthCheck(ctx:FetchContext):Promise<ProviderHealth>{
    const started=performance.now();
    try{
      const result=await this.http.getJson<unknown>(`${BASE}/surah/1?translation=sahih_international`,ctx.signal);
      return {providerId:this.metadata.id,ok:true,status:result.status,latencyMs:Math.round(performance.now()-started)};
    }catch(error){
      const err=error as AppError;
      return {providerId:this.metadata.id,ok:false,status:err.status,latencyMs:Math.round(performance.now()-started),errorKind:['network','http','timeout','parse','unknown'].includes(err.kind)?err.kind as ProviderHealth['errorKind']:'unknown',message:err.userMessage};
    }
  }
}
