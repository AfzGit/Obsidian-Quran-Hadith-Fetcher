import type { FetchContext, ProviderHealth, TafsirProvider } from '../../domain/provider';
import type { OfflineDatabaseDefinition, OfflineDatabaseStore } from '../../domain/offline';
import type { ProviderCapabilities, ProviderMetadata, QuranReference, TafsirDefinition, TafsirResult } from '../../domain/models';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { normalizeLanguageCode } from '../../core/languages';
import { tafsirGroupKey } from '../../core/tafsir';

const BASE='https://api.quranpedia.net/v1';
interface BookRecord { id?:unknown; name?:unknown; author?:unknown; language?:unknown; }
function str(value:unknown):string|undefined { return typeof value==='string'&&value.trim()?value.trim():undefined; }
function clean(value:string):string { return value.replace(/<br\s*\/?>/giu,' ').replace(/<[^>]+>/gu,' ').replace(/\s+/gu,' ').trim(); }

export class QuranpediaTafsirProvider implements TafsirProvider {
  readonly metadata:ProviderMetadata={id:'tafsir-quranpedia',name:'Quranpedia Tafsir',kind:'tafsir',baseUrl:BASE,projectUrl:'https://api.quranpedia.net/'};
  readonly capabilities:ProviderCapabilities={arabicText:true,englishTranslation:true,multipleTranslations:true,collectionListing:false,rangeRetrieval:true,grading:false,metadata:true,directSourceUrls:true,search:false};
  private books:Promise<TafsirDefinition[]>|null=null;
  constructor(private readonly http:HttpClient,private readonly _cacheEnabled:()=>boolean=()=>true,private readonly _offline?:OfflineDatabaseStore){}

  async listTafsirs(ctx:FetchContext):Promise<TafsirDefinition[]>{
    if(!this.books) this.books=this.loadBooks(ctx).catch(error=>{this.books=null;throw error;});
    return (await this.books).map(item=>({...item}));
  }
  async listOfflineDatabases(_ctx:FetchContext):Promise<OfflineDatabaseDefinition[]>{ return []; }

  private async loadBooks(ctx:FetchContext):Promise<TafsirDefinition[]>{
    const raw=(await this.http.getJson<unknown>(`${BASE}/category/2/books`,ctx.signal)).json;
    if(!Array.isArray(raw)) throw new AppError('Quranpedia returned an unexpected tafsir list.','parse');
    return raw.flatMap(value=>{
      if(!value||typeof value!=='object') return [];
      const item=value as BookRecord;
      const id=typeof item.id==='number'?String(item.id):str(item.id);
      const name=str(item.name);
      if(!id||!name) return [];
      const languageValue=item.language;
      const languageCode=typeof languageValue==='object'&&languageValue
        ? str((languageValue as {code?:unknown}).code)
        : str(languageValue);
      const authorValue=item.author;
      const author=typeof authorValue==='object'&&authorValue
        ? (str((authorValue as {full_name?:unknown}).full_name) ?? str((authorValue as {ar_name?:unknown}).ar_name))
        : str(authorValue);
      const language=normalizeLanguageCode(languageCode??'ar');
      return [{id,name,author,language,providerId:this.metadata.id,groupId:tafsirGroupKey({name,author}),groupName:name}];
    }).sort((a,b)=>a.name.localeCompare(b.name)||a.language.localeCompare(b.language));
  }

  async fetchTafsir(reference:QuranReference,tafsir:TafsirDefinition,ctx:FetchContext):Promise<TafsirResult>{
    if(tafsir.providerId!==this.metadata.id) throw new AppError('Tafsir edition belongs to a different provider.','validation');
    const ayahs:TafsirResult['ayahs']=[];
    for(let ayah=reference.startAyah;ayah<=reference.endAyah;ayah++){
      const url=`${BASE}/ayah/${reference.surah}/${ayah}/book/${encodeURIComponent(tafsir.id)}`;
      const raw=(await this.http.getJson<unknown>(url,ctx.signal)).json as {content?:unknown};
      const content=Array.isArray(raw.content)?raw.content:[];
      const text=clean(content.flatMap(value=>{
        if(!value||typeof value!=='object') return [];
        const part=str((value as {text?:unknown}).text);
        return part?[part]:[];
      }).join('\n'));
      if(text) ayahs.push({reference:{kind:'quran',surah:reference.surah,startAyah:ayah,endAyah:ayah},text});
    }
    return {kind:'tafsir',reference,name:tafsir.name,language:tafsir.language,ayahs,source:{providerId:this.metadata.id,providerName:this.metadata.name,sourceUrl:`${BASE}/ayah/${reference.surah}/${reference.startAyah}/book/${encodeURIComponent(tafsir.id)}`,retrievedAt:new Date().toISOString()}};
  }

  async healthCheck(ctx:FetchContext):Promise<ProviderHealth>{
    const started=performance.now();
    try{
      const result=await this.http.getJson<unknown>(`${BASE}/book/1`,ctx.signal);
      return {providerId:this.metadata.id,ok:true,status:result.status,latencyMs:Math.round(performance.now()-started)};
    }catch(error){
      const err=error as AppError;
      return {providerId:this.metadata.id,ok:false,status:err.status,latencyMs:Math.round(performance.now()-started),errorKind:['network','http','timeout','parse','unknown'].includes(err.kind)?err.kind as ProviderHealth['errorKind']:'unknown',message:err.userMessage};
    }
  }
}
