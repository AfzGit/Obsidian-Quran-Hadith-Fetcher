import type { FetchContext, ProviderHealth, TafsirProvider } from '../../domain/provider';
import type { OfflineDatabaseDefinition, OfflineDatabaseStore } from '../../domain/offline';
import type { ProviderCapabilities, ProviderMetadata, QuranReference, TafsirDefinition, TafsirResult } from '../../domain/models';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort } from '../../core/cache';
import { languageName, normalizeLanguageCode } from '../../core/languages';
import { assertRangeSize } from '../../core/fetch';
import { isOfflineDatabaseInstalled } from '../../core/offline-access';
import { tafsirGroupKey } from '../../core/tafsir';

const VERSION='v1.2.3';
const RAW_BASE='https://raw.githubusercontent.com/spa5k/tafsir_api/main/tafsir';
const CDN_BASE=`https://cdn.jsdelivr.net/gh/spa5k/tafsir_api@${VERSION}/tafsir`;
const BASE=RAW_BASE;
const TOTAL_SURAHS=114;

interface EditionRecord {
  id?: unknown;
  slug?: unknown;
  name?: unknown;
  author_name?: unknown;
  language_name?: unknown;
  source?: unknown;
}

function text(value:unknown):string|undefined { return typeof value==='string' && value.trim() ? value.trim() : undefined; }
function scalar(value:unknown):string|undefined {
  if(typeof value==='string') return text(value);
  if(typeof value==='number' && Number.isFinite(value)) return String(value);
  return undefined;
}
function decodeEntities(value:string):string {
  return value
    .replace(/&#39;|&#x27;|&apos;/gi,"'")
    .replace(/&quot;|&#x22;/gi,'"')
    .replace(/&amp;/gi,'&')
    .replace(/&lt;/gi,'<')
    .replace(/&gt;/gi,'>')
    .replace(/&#(\d+);/g,(_,n:string)=>String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi,(_,n:string)=>String.fromCodePoint(parseInt(n,16)));
}
function cleanTafsirText(value:string):string {
  return decodeEntities(value.replace(/\r\n?/gu,'\n')).trim();
}

/**
 * spa5k editions use two shapes: a plain array of ayah rows, or an object with
 * an `ayahs` array whose rows carry their own `ayah` number. Normalize both to
 * a 1-based ayah map so the fetch path stays identical.
 */
function tafsirRows(raw:unknown):Map<number,unknown> {
  const rows=new Map<number,unknown>();
  if(Array.isArray(raw)){
    raw.forEach((row,index)=>rows.set(index+1,row));
    return rows;
  }
  if(raw&&typeof raw==='object'&&!Array.isArray(raw)){
    const list=(raw as {ayahs?:unknown}).ayahs;
    if(Array.isArray(list)){
      list.forEach((row,index)=>{
        const ayah=row&&typeof row==='object'?(row as {ayah?:unknown}).ayah:undefined;
        rows.set(typeof ayah==='number'?ayah:index+1,row);
      });
    }
  }
  return rows;
}

export class Spa5kTafsirProvider implements TafsirProvider {
  readonly metadata:ProviderMetadata={
    id:'tafsir-spa5k',
    name:'Tafsir API (spa5k)',
    kind:'tafsir',
    baseUrl:`https://cdn.jsdelivr.net/gh/spa5k/tafsir_api@${VERSION}`,
    projectUrl:'https://github.com/spa5k/tafsir_api',
  };
  readonly capabilities:ProviderCapabilities={
    arabicText:true,englishTranslation:true,multipleTranslations:true,
    collectionListing:false,rangeRetrieval:true,grading:false,metadata:true,
    directSourceUrls:true,search:false,
  };
  private readonly cache=new MemoryCacheStore();
  private readonly loads=new SingleFlight<TafsirResult>();
  private editions:Promise<TafsirDefinition[]>|null=null;

  constructor(private readonly http:HttpClient,private readonly cacheEnabled:()=>boolean=()=>true,private readonly offline?:OfflineDatabaseStore){}

  async listTafsirs(ctx:FetchContext):Promise<TafsirDefinition[]>{
    if(!this.editions){
      this.editions=this.loadEditions(ctx).catch(error=>{this.editions=null;throw error;});
    }
    return (await this.editions).map(definition=>({...definition}));
  }

  private async loadJson(path:string,ctx:FetchContext):Promise<unknown>{
    let lastError:unknown;
    for(const base of [RAW_BASE,CDN_BASE]){
      if(ctx.signal.aborted) throw new AppError('Operation cancelled.','cancelled');
      try{ return (await this.http.getJson<unknown>(`${base}/${path}`,ctx.signal)).json; }
      catch(error){
        lastError=error;
        if(ctx.signal.aborted) throw error;
      }
    }
    throw lastError instanceof Error ? lastError : new AppError('The Tafsir API is unavailable.','network');
  }

  private async loadEditions(ctx:FetchContext):Promise<TafsirDefinition[]>{
    const raw=await this.loadJson('editions.json',ctx);
    if(!Array.isArray(raw)) throw new AppError('The Tafsir API returned an unexpected editions response.','parse');
    const definitions:TafsirDefinition[]=[];
    for(const value of raw){
      if(!value||typeof value!=='object') continue;
      const item=value as EditionRecord;
      const slug=scalar(item.slug);
      const rawName=scalar(item.name);
      const rawLanguage=scalar(item.language_name);
      if(!slug||!rawName) continue;
      const name=rawLanguage
        ? rawName.replace(new RegExp(`\\s+-\\s+${rawLanguage.replace(/[.*+?^${}()|[\]\\]/gu,'\\$&')}\\s*$`,'iu'),'').trim() || rawName
        : rawName;
      const author=scalar(item.author_name);
      const language=normalizeLanguageCode(rawLanguage??'en');
      const groupId=tafsirGroupKey({name,author});
      definitions.push({id:slug,name,author,language,providerId:this.metadata.id,groupId,groupName:name});
    }
    return definitions.sort((a,b)=>a.name.localeCompare(b.name)||a.language.localeCompare(b.language));
  }

  async listOfflineDatabases(ctx:FetchContext):Promise<OfflineDatabaseDefinition[]>{
    const tafsirs=await this.listTafsirs(ctx);
    return tafsirs.map(tafsir=>({
      id:`${this.metadata.id}:${tafsir.id}`,
      providerId:this.metadata.id,
      kind:'tafsir',
      category:'tafsir',
      label:`${tafsir.name} — ${languageName(tafsir.language)}`,
      description:`Complete ${tafsir.name} tafsir for offline use.`,
      languages:[tafsir.language],
      parts:Array.from({length:TOTAL_SURAHS},(_,index)=>{
        const surah=index+1;
        return {id:`surah-${surah}`,label:`Surah ${surah}`,url:`${BASE}/${encodeURIComponent(tafsir.id)}/${surah}.json`,fileName:`surah-${surah}.json`};
      }),
    }));
  }

  /** True when the whole surah payload is already in the runtime cache. */
  async isRangeCached(reference:QuranReference,tafsirId:string):Promise<boolean>{
    if(!this.cacheEnabled()) return false;
    const key=makeCacheKey({provider:this.metadata.id,tafsir:tafsirId,surah:reference.surah});
    return (await this.cache.get(key))!==null;
  }

  async fetchTafsir(reference:QuranReference,tafsir:TafsirDefinition,ctx:FetchContext):Promise<TafsirResult>{    if(tafsir.providerId!==this.metadata.id) throw new AppError('Tafsir edition belongs to a different provider.','validation');
    if(!(await this.isRangeCached(reference,tafsir.id)) && !(await isOfflineDatabaseInstalled(this.offline,`${this.metadata.id}:${tafsir.id}`))) {
      assertRangeSize(reference.startAyah,reference.endAyah,300,'Tafsir range');
    }
    const key=makeCacheKey({provider:this.metadata.id,tafsir:tafsir.id,surah:reference.surah,start:reference.startAyah,end:reference.endAyah});
    return this.loads.run(key,async()=>{
      const raw=await this.loadSurah(reference.surah,tafsir,ctx);
      const rows=tafsirRows(raw);
      const ayahs=[] as TafsirResult['ayahs'];
      for(let ayah=reference.startAyah;ayah<=reference.endAyah;ayah++){
        const row=rows.get(ayah);
        if(!row||typeof row!=='object') continue;
        const value=cleanTafsirText(text((row as {text?:unknown}).text)??'');
        if(value) ayahs.push({reference:{kind:'quran',surah:reference.surah,startAyah:ayah,endAyah:ayah},text:value});
      }
      const sourceUrl=`${BASE}/${encodeURIComponent(tafsir.id)}/${reference.surah}.json`;
      return {
        kind:'tafsir',reference,name:tafsir.name,language:tafsir.language,ayahs,
        source:{providerId:this.metadata.id,providerName:this.metadata.name,sourceUrl,retrievedAt:new Date().toISOString()},
      };
    });
  }

  private async loadSurah(surah:number,tafsir:TafsirDefinition,ctx:FetchContext):Promise<unknown>{
    const offlineId=`${this.metadata.id}:${tafsir.id}`;
    const offline=await this.offline?.getJson<unknown>(offlineId,`surah-${surah}`);
    if(offline!==null&&offline!==undefined) return offline;
    const key=makeCacheKey({provider:this.metadata.id,tafsir:tafsir.id,surah});
    if(this.cacheEnabled()){
      const cached=await this.cache.get<unknown>(key);
      if(cached) return structuredClone(cached.value);
    }
    const raw=await this.loadJson(`${encodeURIComponent(tafsir.id)}/${surah}.json`,ctx);
    if(this.cacheEnabled()) await setCacheBestEffort(this.cache,{version:1,key,storedAt:Date.now(),value:raw});
    return raw;
  }

  async healthCheck(ctx:FetchContext):Promise<ProviderHealth>{
    const started=performance.now();
    try{
      const result=await this.http.getJson<unknown>(`${RAW_BASE}/editions.json`,ctx.signal);
      return {providerId:this.metadata.id,ok:true,status:result.status,latencyMs:Math.round(performance.now()-started)};
    }catch(error){
      const err=error as AppError;
      return {providerId:this.metadata.id,ok:false,status:err.status,latencyMs:Math.round(performance.now()-started),errorKind:['network','http','timeout','parse','unknown'].includes(err.kind)?err.kind as ProviderHealth['errorKind']:'unknown',message:err.userMessage};
    }
  }
}
