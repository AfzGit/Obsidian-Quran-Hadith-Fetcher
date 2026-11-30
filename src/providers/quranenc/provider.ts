import type { FetchContext, ProviderHealth, QuranProvider } from '../../domain/provider';
import type { OfflineDatabaseDefinition, OfflineDatabaseStore } from '../../domain/offline';
import type { Ayah, ProviderCapabilities, ProviderMetadata, QuranFootnote, QuranReference, QuranResult, TranslationDefinition } from '../../domain/models';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort } from '../../core/cache';

const BASE='https://quranenc.com/api/v1';
const TRANSLATIONS:Array<{id:string;language:string;name:string}>=[
  {id:'english_hilali_khan',language:'en',name:'Hilali and Khan'},
  {id:'english_saheeh',language:'en',name:'Noor International Center'},
  {id:'english_rwwad',language:'en',name:'Rowwad Translation Center'},
  {id:'english_waleed',language:'en',name:'Dr. Waleed Bleyhesh Al-Amri'},
];

interface EncAyah { aya?:unknown; arabic_text?:unknown; translation?:unknown; footnotes?:unknown; }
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

export class QuranEncProvider implements QuranProvider {
  readonly metadata:ProviderMetadata={id:'quranenc',name:'QuranEnc',kind:'quran',baseUrl:BASE,projectUrl:'https://quranenc.com/en/home'};
  readonly capabilities:ProviderCapabilities={arabicText:true,englishTranslation:true,multipleTranslations:true,collectionListing:false,rangeRetrieval:true,grading:false,metadata:true,directSourceUrls:true,search:false,quranFootnotes:true};
  private readonly cache=new MemoryCacheStore();
  private readonly loads=new SingleFlight<QuranResult>();

  constructor(private readonly http:HttpClient,private readonly cacheEnabled:()=>boolean=()=>true,private readonly _offline?:OfflineDatabaseStore){}

  async listTranslations(_ctx:FetchContext):Promise<TranslationDefinition[]>{
    return TRANSLATIONS.map(item=>({...item,providerId:this.metadata.id}));
  }
  async listOfflineDatabases(_ctx:FetchContext):Promise<OfflineDatabaseDefinition[]>{ return []; }

  async fetchQuran(reference:QuranReference,translation:TranslationDefinition,ctx:FetchContext):Promise<QuranResult>{
    if(translation.providerId!==this.metadata.id) throw new AppError('Translation belongs to a different provider.','validation');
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
