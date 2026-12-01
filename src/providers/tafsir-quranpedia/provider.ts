import type { FetchContext, ProviderHealth, TafsirProvider } from '../../domain/provider';
import type { OfflineDatabaseDefinition, OfflineDatabaseStore } from '../../domain/offline';
import type { ProviderCapabilities, ProviderMetadata, QuranReference, TafsirDefinition, TafsirResult } from '../../domain/models';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort } from '../../core/cache';
import { mapWithConcurrency } from '../../core/fetch';

const BASE='https://api.quranpedia.net/v1';

// Quranpedia's catalogue contains many books whose per-ayah content endpoint is
// empty. These are the curated works that actually return text, with stable book IDs.
const CURATED_TAFSIRS: ReadonlyArray<{id:string;arabic:string;english:string;author:string}> = [
  {id:'542',arabic:'النكت والعيون',english:'Al-Nukat wa al-Uyun',author:'Al-Mawardi'},
  {id:'468',arabic:'تأويلات أهل السنة',english:'Tawilat Ahl al-Sunnah',author:'Al-Maturidi'},
  {id:'475',arabic:'التفسير البسيط',english:'Al-Tafsir al-Basit',author:'Al-Wahidi'},
  {id:'507',arabic:'لباب التأويل في معاني التنزيل',english:'Lubab al-Tawil',author:'Al-Khazin'},
  {id:'521',arabic:'مختصر تفسير ابن كثير',english:'Mukhtasar Tafsir Ibn Kathir',author:'Al-Sabuni'},
  {id:'1575',arabic:'تيسير العلي القدير لاختصار تفسير ابن كثير',english:'Taysir al-Ali al-Qadir',author:"Muhammad Nasib al-Rifa'i"},
  {id:'160',arabic:'صفوة التفاسير',english:'Safwat al-Tafasir',author:'Al-Sabuni'},
  {id:'54',arabic:'أيسر التفاسير',english:'Aysar al-Tafasir',author:"Abu Bakr al-Jaza'iri"},
  {id:'134',arabic:'تفسير السمعاني',english:'Tafsir al-Samani',author:"Al-Sam'ani"},
  {id:'108',arabic:'تفسير العز بن عبد السلام',english:"Tafsir al-Izz ibn Abd al-Salam",author:'Al-Izz ibn Abd al-Salam'},
  {id:'400',arabic:'فتح البيان في مقاصد القرآن',english:'Fath al-Bayan',author:'Siddiq Hasan Khan'},
  {id:'393',arabic:'زهرة التفاسير',english:'Zahrat al-Tafasir',author:'Muhammad Abu Zahra'},
  {id:'547',arabic:'تفسير الراغب الأصفهاني',english:'Tafsir al-Raghib al-Isfahani',author:'Al-Raghib al-Isfahani'},
  {id:'6',arabic:'تفسير ابن عرفة',english:'Tafsir Ibn Arafa',author:'Ibn Arafa'},
  {id:'70',arabic:'التفسير الوسيط',english:'Al-Tafsir al-Wasit',author:'Multiple works/catalogue editions'},
];

function str(value:unknown):string|undefined { return typeof value==='string'&&value.trim()?value.trim():undefined; }
function clean(value:string):string { return value.replace(/<br\s*\/?>/giu,' ').replace(/<[^>]+>/gu,' ').replace(/\s+/gu,' ').trim(); }

export class QuranpediaTafsirProvider implements TafsirProvider {
  readonly metadata:ProviderMetadata={id:'tafsir-quranpedia',name:'Quranpedia Tafsir',kind:'tafsir',baseUrl:BASE,projectUrl:'https://api.quranpedia.net/'};
  readonly capabilities:ProviderCapabilities={arabicText:true,englishTranslation:false,multipleTranslations:false,collectionListing:false,rangeRetrieval:true,grading:false,metadata:true,directSourceUrls:true,search:false};
  private readonly cache=new MemoryCacheStore();
  private readonly loads=new SingleFlight<string|undefined>();
  constructor(private readonly http:HttpClient,private readonly cacheEnabled:()=>boolean=()=>true,private readonly _offline?:OfflineDatabaseStore){}

  async listTafsirs(_ctx:FetchContext):Promise<TafsirDefinition[]>{
    return CURATED_TAFSIRS.map(item=>({
      id:item.id,
      name:`${item.arabic} (${item.english})`,
      author:item.author,
      language:'ar',
      providerId:this.metadata.id,
      groupId:`quranpedia:${item.id}`,
      groupName:`${item.arabic} (${item.english})`,
    }));
  }
  async listOfflineDatabases(_ctx:FetchContext):Promise<OfflineDatabaseDefinition[]>{ return []; }

  async fetchTafsir(reference:QuranReference,tafsir:TafsirDefinition,ctx:FetchContext):Promise<TafsirResult>{
    if(tafsir.providerId!==this.metadata.id) throw new AppError('Tafsir edition belongs to a different provider.','validation');
    const numbers=Array.from({length:reference.endAyah-reference.startAyah+1},(_,index)=>reference.startAyah+index);
    // This API only exposes one ayah per request. Fetch a range concurrently and
    // cache every ayah so repeated previews do not re-request the same text.
    const texts=await mapWithConcurrency(numbers,4,ayah=>this.loadAyah(reference.surah,ayah,tafsir,ctx));
    const ayahs:TafsirResult['ayahs']=[];
    texts.forEach((text,index)=>{
      if(!text) return;
      ayahs.push({reference:{kind:'quran',surah:reference.surah,startAyah:numbers[index]!,endAyah:numbers[index]!},text});
    });
    if(!ayahs.length) throw new AppError(`Quranpedia has no Tafsir text for ${tafsir.name} at this reference.`,'parse');
    return {kind:'tafsir',reference,name:tafsir.name,language:tafsir.language,ayahs,source:{providerId:this.metadata.id,providerName:this.metadata.name,sourceUrl:`${BASE}/ayah/${reference.surah}/${reference.startAyah}/book/${encodeURIComponent(tafsir.id)}`,retrievedAt:new Date().toISOString()}};
  }

  private loadAyah(surah:number,ayah:number,tafsir:TafsirDefinition,ctx:FetchContext):Promise<string|undefined>{
    const key=makeCacheKey({provider:this.metadata.id,tafsir:tafsir.id,surah,ayah});
    return this.loads.run(key,async()=>{
      if(this.cacheEnabled()){
        const cached=await this.cache.get<string>(key);
        if(cached?.value) return cached.value;
      }
      const url=`${BASE}/ayah/${surah}/${ayah}/book/${encodeURIComponent(tafsir.id)}`;
      const raw=(await this.http.getJson<unknown>(url,ctx.signal)).json as {content?:unknown};
      const content=Array.isArray(raw.content)?raw.content:[];
      const text=clean(content.flatMap(value=>{
        if(!value||typeof value!=='object') return [];
        const part=str((value as {text?:unknown}).text);
        return part?[part]:[];
      }).join('\n'));
      if(!text) return undefined;
      if(this.cacheEnabled()) await setCacheBestEffort(this.cache,{version:1,key,storedAt:Date.now(),value:text});
      return text;
    });
  }

  async healthCheck(ctx:FetchContext):Promise<ProviderHealth>{
    const started=performance.now();
    try{
      const result=await this.http.getJson<unknown>(`${BASE}/book/521`,ctx.signal);
      return {providerId:this.metadata.id,ok:true,status:result.status,latencyMs:Math.round(performance.now()-started)};
    }catch(error){
      const err=error as AppError;
      return {providerId:this.metadata.id,ok:false,status:err.status,latencyMs:Math.round(performance.now()-started),errorKind:['network','http','timeout','parse','unknown'].includes(err.kind)?err.kind as ProviderHealth['errorKind']:'unknown',message:err.userMessage};
    }
  }
}
