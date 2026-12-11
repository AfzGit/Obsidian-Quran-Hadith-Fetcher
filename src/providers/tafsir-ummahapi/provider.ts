import type { FetchContext, ProviderHealth, TafsirProvider } from '../../domain/provider';
import type { ProviderCapabilities, ProviderMetadata, QuranReference, TafsirDefinition, TafsirResult } from '../../domain/models';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { normalizeLanguageCode } from '../../core/languages';
import { tafsirGroupKey } from '../../core/tafsir';

const BASE='https://ummahapi.com/api/tafsir';

interface SourceRecord { key?:unknown; name?:unknown; language?:unknown; author?:unknown; }
function str(value:unknown):string|undefined { return typeof value==='string'&&value.trim()?value.trim():undefined; }
function isRecord(value:unknown):value is Record<string,unknown> { return typeof value==='object'&&value!==null&&!Array.isArray(value); }
function cleanTafsirText(value:string):string { return value.replace(/\r\n?/gu,'\n').trim(); }

export class UmmahApiTafsirProvider implements TafsirProvider {
  readonly metadata:ProviderMetadata={id:'tafsir-ummahapi',name:'UmmahAPI Tafsir',kind:'tafsir',baseUrl:BASE,projectUrl:'https://ummahapi.com/api/docs'};
  readonly capabilities:ProviderCapabilities={arabicText:true,englishTranslation:true,multipleTranslations:true,collectionListing:false,rangeRetrieval:true,grading:false,metadata:true,directSourceUrls:true,search:false};
  private readonly cache: CacheStore;
  private readonly loads=new SingleFlight<TafsirResult>();
  private sources:Promise<TafsirDefinition[]>|null=null;

  constructor(private readonly http:HttpClient,private readonly cacheEnabled:()=>boolean=()=>true, cacheStore?:CacheStore){ this.cache=cacheStore??new MemoryCacheStore(); }

  async listTafsirs(ctx:FetchContext):Promise<TafsirDefinition[]>{
    if(!this.sources) this.sources=this.loadSources(ctx).catch(error=>{this.sources=null;throw error;});
    return (await this.sources).map(item=>({...item}));
  }

  /** True when this exact surah/range is already in the runtime cache. */
  async isRangeCached(reference:QuranReference,tafsirId:string):Promise<boolean>{
    if(!this.cacheEnabled()) return false;
    const key=makeCacheKey({provider:this.metadata.id,tafsir:tafsirId,surah:reference.surah,start:reference.startAyah,end:reference.endAyah});
    return (await this.cache.get(key))!==null;
  }

  private async loadSources(ctx:FetchContext):Promise<TafsirDefinition[]>{
    const json=(await this.http.getJson<unknown>(BASE,ctx.signal)).json;
    if(!isRecord(json)) throw new AppError('UmmahAPI Tafsir returned an unexpected source list.','parse');
    const raw=json as {data?:{tafasir?:unknown[]}};
    const list=Array.isArray(raw.data?.tafasir)?raw.data.tafasir:[];
    return list.flatMap(value=>{
      if(!value||typeof value!=='object') return [];
      const item=value as SourceRecord;
      const id=str(item.key); const name=str(item.name);
      if(!id||!name) return [];
      const author=str(item.author);
      const language=normalizeLanguageCode(str(item.language)??'en');
      return [{id,name,author,language,providerId:this.metadata.id,groupId:tafsirGroupKey({name,author}),groupName:name}];
    }).sort((a,b)=>a.name.localeCompare(b.name)||a.language.localeCompare(b.language));
  }

  async fetchTafsir(reference:QuranReference,tafsir:TafsirDefinition,ctx:FetchContext):Promise<TafsirResult>{
    if(tafsir.providerId!==this.metadata.id) throw new AppError('Tafsir edition belongs to a different provider.','validation');
    const key=makeCacheKey({provider:this.metadata.id,tafsir:tafsir.id,surah:reference.surah,start:reference.startAyah,end:reference.endAyah});
    return this.loads.run(key,async()=>{
      const url=`${BASE}/${encodeURIComponent(tafsir.id)}/surah/${reference.surah}`;
      let raw:unknown;
      let source:'cache'|'online'='online';
      if(this.cacheEnabled()){
        const cached=await this.cache.get<unknown>(key);
        if(cached) {
          raw=structuredClone(cached.value);
          source='cache';
        }
      }
      if(raw===undefined){
        const json=(await this.http.getJson<unknown>(url,ctx.signal)).json;
        if(!isRecord(json)) throw new AppError(`UmmahAPI Tafsir returned an unexpected response for surah ${reference.surah}.`,'parse');
        raw=json;
        if(this.cacheEnabled()) await setCacheBestEffort(this.cache,{version:1,key,storedAt:Date.now(),value:raw});
      }
      if(!isRecord(raw)) throw new AppError(`UmmahAPI Tafsir returned an unexpected response for surah ${reference.surah}.`,'parse');
      const data=(raw as {data?:{verses?:unknown[]}}).data;
      const verses=Array.isArray(data?.verses)?data.verses:[];
      const ayahs:TafsirResult['ayahs']=[];
      for(const value of verses){
        if(!value||typeof value!=='object') continue;
        const item=value as {ayah?:unknown;text?:unknown};
        const number=typeof item.ayah==='number'?item.ayah:Number(item.ayah);
        if(!Number.isInteger(number)||number<reference.startAyah||number>reference.endAyah) continue;
        const text=str(item.text);
        if(text) ayahs.push({reference:{kind:'quran',surah:reference.surah,startAyah:number,endAyah:number},text:cleanTafsirText(text)});
      }
      for(const ayah of ayahs) ctx.reportSource?.({kind:'tafsir',surah:reference.surah,ayah:ayah.reference.startAyah,source});
      return {kind:'tafsir',reference,name:tafsir.name,language:tafsir.language,ayahs,source:{providerId:this.metadata.id,providerName:this.metadata.name,sourceUrl:url,retrievedAt:new Date().toISOString()}};
    });
  }

  async healthCheck(ctx:FetchContext):Promise<ProviderHealth>{
    const started=performance.now();
    try{
      const result=await this.http.getJson<unknown>(BASE,ctx.signal);
      return {providerId:this.metadata.id,ok:true,status:result.status,latencyMs:Math.round(performance.now()-started)};
    }catch(error){
      const err=error as AppError;
      return {providerId:this.metadata.id,ok:false,status:err.status,latencyMs:Math.round(performance.now()-started),errorKind:['network','http','timeout','parse','unknown'].includes(err.kind)?err.kind as ProviderHealth['errorKind']:'unknown',message:err.userMessage};
    }
  }
}
