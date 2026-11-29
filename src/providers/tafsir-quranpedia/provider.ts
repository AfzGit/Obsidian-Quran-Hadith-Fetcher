import type { FetchContext, ProviderHealth, TafsirProvider } from '../../domain/provider';
import type { OfflineDatabaseDefinition, OfflineDatabaseStore } from '../../domain/offline';
import type { ProviderCapabilities, ProviderMetadata, QuranReference, TafsirDefinition, TafsirResult } from '../../domain/models';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { normalizeLanguageCode } from '../../core/languages';
import { tafsirGroupKey } from '../../core/tafsir';

const BASE='https://api.quranpedia.net/v1';

// Quranpedia exposes hundreds of books. Keep only the well-known tafsir works
// requested by the plugin so the selector stays focused and comparable.
const CURATED_TAFSIRS: ReadonlyArray<{arabic:string;english:string;author:string}> = [
  {arabic:'جامع البيان في تأويل آي القرآن',english:'Jami al-Bayan',author:'Al-Tabari'},
  {arabic:'تفسير القرآن العظيم',english:'Tafsir al-Quran al-Azim',author:'Ibn Kathir'},
  {arabic:'تفسير ابن أبي حاتم',english:'Tafsir Ibn Abi Hatim',author:'Ibn Abi Hatim'},
  {arabic:'الدر المنثور في التأويل بالمأثور',english:'Al-Durr al-Manthur',author:'Al-Suyuti'},
  {arabic:'النكت والعيون',english:'Al-Nukat wa al-Uyun',author:'Al-Mawardi'},
  {arabic:'تأويلات أهل السنة',english:'Tawilat Ahl al-Sunnah',author:'Al-Maturidi'},
  {arabic:'التفسير البسيط',english:'Al-Tafsir al-Basit',author:'Al-Wahidi'},
  {arabic:'لباب التأويل في معاني التنزيل',english:'Lubab al-Tawil',author:'Al-Khazin'},
  {arabic:'مختصر تفسير ابن كثير',english:'Mukhtasar Tafsir Ibn Kathir',author:'Al-Sabuni'},
  {arabic:'تيسير العلي القدير لاختصار تفسير ابن كثير',english:'Taysir al-Ali al-Qadir',author:"Muhammad Nasib al-Rifa'i"},
  {arabic:'صفوة التفاسير',english:'Safwat al-Tafasir',author:'Al-Sabuni'},
  {arabic:'أيسر التفاسير',english:'Aysar al-Tafasir',author:"Abu Bakr al-Jaza'iri"},
  {arabic:'تفسير السمعاني',english:'Tafsir al-Samani',author:"Al-Sam'ani"},
  {arabic:'تفسير العز بن عبد السلام',english:"Tafsir al-Izz ibn Abd al-Salam",author:'Al-Izz ibn Abd al-Salam'},
  {arabic:'فتح البيان في مقاصد القرآن',english:'Fath al-Bayan',author:'Siddiq Hasan Khan'},
  {arabic:'زهرة التفاسير',english:'Zahrat al-Tafasir',author:'Muhammad Abu Zahra'},
  {arabic:'تفسير الراغب الأصفهاني',english:'Tafsir al-Raghib al-Isfahani',author:'Al-Raghib al-Isfahani'},
  {arabic:'تفسير ابن عرفة',english:'Tafsir Ibn Arafa',author:'Ibn Arafa'},
  {arabic:'تفسير القرآن العزيز',english:'Tafsir al-Quran al-Aziz',author:'Ibn Abi Zamanin'},
  {arabic:'التفسير الوسيط',english:'Al-Tafsir al-Wasit',author:'Multiple works/catalogue editions'},
];

interface BookRecord { id?:unknown; name?:unknown; author?:unknown; language?:unknown; }
function str(value:unknown):string|undefined { return typeof value==='string'&&value.trim()?value.trim():undefined; }
function clean(value:string):string { return value.replace(/<br\s*\/?>/giu,' ').replace(/<[^>]+>/gu,' ').replace(/\s+/gu,' ').trim(); }
function arabicKey(value:string):string {
  return value.normalize('NFKC').replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/gu,'').replace(/[^\p{L}\p{N}]+/gu,' ').replace(/\s+/gu,' ').trim();
}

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
      const key=arabicKey(name);
      const curated=CURATED_TAFSIRS.find(entry=>{
        const target=arabicKey(entry.arabic);
        return key===target || key.startsWith(target);
      });
      if(!curated) return [];
      const languageValue=item.language;
      const languageCode=typeof languageValue==='object'&&languageValue
        ? str((languageValue as {code?:unknown}).code)
        : str(languageValue);
      const language=normalizeLanguageCode(languageCode??'ar');
      const displayName=`${curated.arabic} (${curated.author})`;
      const groupId=`quranpedia:${curated.english.toLocaleLowerCase('en-US').replace(/[^a-z0-9]+/gu,'-').replace(/^-|-$/gu,'')}`;
      return [{id,name:displayName,author:curated.author,language,providerId:this.metadata.id,groupId,groupName:displayName}];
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
