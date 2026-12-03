import type { FetchContext, ProviderHealth, QuranProvider } from '../../domain/provider';
import type { OfflineDatabaseDefinition, OfflineDatabaseStore } from '../../domain/offline';
import type { Ayah, ProviderCapabilities, ProviderMetadata, QuranFootnote, QuranReference, QuranResult, TranslationDefinition } from '../../domain/models';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort } from '../../core/cache';
import { normalizeLanguageCode } from '../../core/languages';
import { assertRangeSize } from '../../core/fetch';
import { loadQuranpediaManifest, parseQuranpediaMushaf, parseQuranpediaTranslation, quranpediaOfflineDefinitions } from './offline';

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

function str(value:unknown):string|undefined { return typeof value==='string'&&value.trim()?value.trim():undefined; }
function cleanTranslation(value:string):string {
  return value
    .replace(/<br\s*\/?>/giu,' ')
    .replace(/<[^>]+>/gu,' ')
    .replace(/\s+/gu,' ')
    .trim();
}
function cleanFootnoteText(value:string):string {
  return value
    .replace(/^\(V\.\s*\d+\s*:\s*\d+\s*\)\.?\s*/iu,'')
    .replace(/^\[?\d+\]?\s*[:.)-]\s*/u,'')
    .replace(/^[-–—:]\s*/u,'')
    .replace(/^[::]\s*/u,'')
    .replace(/\s+/gu,' ')
    .trim();
}
function parseFootnotes(value:string):QuranFootnote[] {
  const text=value.replace(/<br\s*\/?>/giu,'\n').replace(/<[^>]+>/gu,' ').replace(/[ \t]+/gu,' ');
  const notes:QuranFootnote[]=[];
  for(const match of text.matchAll(/\[(\d+)\]\s*([\s\S]*?)(?=\n?\s*\[\d+\]|$)/gu)){
    const number=Number(match[1]);
    const body=cleanFootnoteText(match[2] ?? '');
    if(Number.isInteger(number)&&body) notes.push({number,text:body});
  }
  return notes;
}
function parseTranslation(value:string):{text:string;footnotes:QuranFootnote[]} {
  const noteBlock=/<div[^>]*class="foot-notes"[^>]*>([\s\S]*?)<\/div>/iu.exec(value);
  if(noteBlock) return {text:cleanTranslation(value.slice(0,noteBlock.index)),footnotes:parseFootnotes(noteBlock[1] ?? '')};
  const separator=/_{5,}/u.exec(value);
  if(separator) return {text:cleanTranslation(value.slice(0,separator.index)),footnotes:parseFootnotes(value.slice(separator.index))};
  return {text:cleanTranslation(value),footnotes:[]};
}

export class QuranpediaProvider implements QuranProvider {
  readonly metadata:ProviderMetadata={id:'quranpedia',name:'Quranpedia',kind:'quran',baseUrl:BASE,projectUrl:'https://api.quranpedia.net/'};
  readonly capabilities:ProviderCapabilities={arabicText:true,englishTranslation:true,multipleTranslations:true,collectionListing:false,rangeRetrieval:true,grading:false,metadata:true,directSourceUrls:true,search:false,quranFootnotes:true};
  private readonly cache=new MemoryCacheStore();
  private readonly loads=new SingleFlight<QuranResult>();
  private books:Promise<TranslationDefinition[]>|null=null;

  constructor(private readonly http:HttpClient,private readonly cacheEnabled:()=>boolean=()=>true,private readonly offline?:OfflineDatabaseStore){}

  async listTranslations(ctx:FetchContext):Promise<TranslationDefinition[]>{
    if(!this.books) this.books=this.loadTranslations(ctx).catch(error=>{this.books=null;throw error;});
    try{
      return (await this.books).map(item=>({...item}));
    }catch(error){
      console.warn('[Quran Hadith Fetcher] Quranpedia translation catalog unavailable; using fallback.',error);
      return FALLBACK_TRANSLATIONS.map(item=>({...item}));
    }
  }
  async listOfflineDatabases(ctx:FetchContext):Promise<OfflineDatabaseDefinition[]>{
    try{
      return quranpediaOfflineDefinitions(await loadQuranpediaManifest(this.http,ctx.signal));
    }catch{
      return [];
    }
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
    const offline=await this.fetchOffline(reference,translation);
    if(offline) return offline;
    // Installed data was already tried above; this cap protects online requests only.
    assertRangeSize(reference.startAyah,reference.endAyah,300,'Quran range');
    const key=makeCacheKey({provider:this.metadata.id,surah:reference.surah,translation:translation.id});
    return this.loads.run(key,async()=>{
      if(this.cacheEnabled()){
        const cached=await this.cache.get<QuranResult>(key);
        if(cached) return this.sliceResult(structuredClone(cached.value),reference);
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
        if(Number.isInteger(number)&&raw) translationByAyah.set(number,parseTranslation(raw));
      }
      const ayahs:Ayah[]=[];
      for(const item of arabic){
        const number=typeof item.number==='number'?item.number:Number(item.number);
        if(!Number.isInteger(number)) continue;
        const arabicText=str(item.text);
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
        surahName:`Surah ${reference.surah}`,ayahs,
        source:{providerId:this.metadata.id,providerName:this.metadata.name,sourceUrl:translationRaw.json?`${BASE}/translation/${encodeURIComponent(translation.id)}/${reference.surah}`:`${BASE}/mushafs/${MUSHAF_ID}/${reference.surah}`,retrievedAt:new Date().toISOString(),translationId:translation.id,translationName:translation.name},
      };
      if(this.cacheEnabled()) await setCacheBestEffort(this.cache,{version:1,key,storedAt:Date.now(),value:result});
      return this.sliceResult(structuredClone(result),reference);
    });
  }

  private sliceResult(result:QuranResult,reference:QuranReference):QuranResult{
    return {...result,reference:{kind:'quran',surah:reference.surah,startAyah:reference.startAyah,endAyah:reference.endAyah},ayahs:result.ayahs.filter(ayah=>ayah.reference.startAyah>=reference.startAyah&&ayah.reference.startAyah<=reference.endAyah)};
  }

  private async fetchOffline(reference:QuranReference,translation:TranslationDefinition):Promise<QuranResult|null>{
    if(!this.offline) return null;
    let mushaf:ReturnType<typeof parseQuranpediaMushaf>=null;
    for(const databaseId of ['quranpedia:core','quranpedia:complete']){
      const raw=await this.offline.getJson<unknown>(databaseId,'mushafs-1').catch(()=>null);
      if(raw){mushaf=parseQuranpediaMushaf(raw);if(mushaf)break;}
    }
    const translationRaw=await this.offline.getJson<unknown>(`quranpedia:translation-${translation.id}`,'file').catch(()=>null);
    const translations=translationRaw?parseQuranpediaTranslation(translationRaw):new Map<string,string>();
    if(!mushaf&&!translations.size) return null;
    const surahAyahs=mushaf?.surahs.get(reference.surah);
    const ayahs:Ayah[]=[];
    for(let number=reference.startAyah;number<=reference.endAyah;number++){
      const arabic=surahAyahs?.get(number);
      const rawText=translations.get(`${reference.surah}:${number}`);
      const parsed=rawText?parseTranslation(rawText):undefined;
      if(!arabic&&!parsed?.text) continue;
      ayahs.push({
        reference:{kind:'quran',surah:reference.surah,startAyah:number,endAyah:number},
        ...(arabic?{arabic}:{}),
        ...(parsed?.text?{translation:{id:translation.id,language:translation.language,name:translation.name,text:parsed.text,providerId:this.metadata.id}}:{}),
        ...(parsed?.footnotes.length?{footnotes:parsed.footnotes}:{}),
      });
    }
    if(!ayahs.length) return null;
    return {
      kind:'quran',reference,surahName:`Surah ${reference.surah}`,ayahs,
      source:{providerId:this.metadata.id,providerName:this.metadata.name,sourceUrl:'https://quranpedia.net',retrievedAt:new Date().toISOString(),translationId:translation.id,translationName:translation.name},
    };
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
