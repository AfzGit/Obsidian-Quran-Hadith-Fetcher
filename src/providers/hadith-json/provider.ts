import type { FetchContext, HadithProvider, ProviderHealth } from '../../domain/provider';
import type { CollectionDefinition, HadithReference, HadithResult, ProviderCapabilities, ProviderMetadata, TranslationDefinition } from '../../domain/models';
import type { OfflineDatabaseStore } from '../../domain/offline';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { normalizeHadithCollectionMetadata } from '../../core/catalog';
import { setPersistentCacheBestEffort, type PersistentJsonStore } from '../../core/cache';
import { assertRangeSize } from '../../core/fetch';
import { isOfflineDatabaseInstalled } from '../../core/offline-access';
import type { SmartDownloadHandler } from '../../core/smart-download';
import { estimatedBookBytes, idleTtlMs, isIdleSince, type ProviderIdleOptions } from '../../core/idle';

const BASE='https://raw.githubusercontent.com/AhmedBaset/hadith-json/v1.2.0';
const DATASET_VERSION='v1.2.0';
const HADITH_API_CANONICAL_EDITIONS:Readonly<Record<string,string>>={
  bukhari:'https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/eng-bukhari.min.json',
  muslim:'https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/eng-muslim.min.json',
};
const TRANSLATION:TranslationDefinition={id:'en',language:'en',name:'English',providerId:'hadith-json'};
const COLLECTIONS:readonly CollectionDefinition[]=[
  {id:'bukhari',name:'Sahih Al-Bukhari',providerId:'hadith-json',author:'Imam Muhammad Ibn Ismail Al-Bukhari'},
  {id:'muslim',name:'Sahih Muslim',providerId:'hadith-json',author:'Imam Muslim Ibn Al-Hajjaj Al-Naysaburi'},
  {id:'abudawud',name:'Sunan Abi Dawud',providerId:'hadith-json',author:'Imam Sulayman Ibn Al-Ashath Abu Dawud Al-Sijistani'},
  {id:'tirmidhi',name:"Jami' At-Tirmidhi",providerId:'hadith-json',author:'Imam Abu Isa Muhammad Ibn Isa At-Tirmidhi'},
  {id:'nasai',name:"Sunan An-Nasa'i",providerId:'hadith-json',author:"Imam Ahmad Ibn Shu'ayb An-Nasa'i"},
  {id:'ibnmajah',name:'Sunan Ibn Majah',providerId:'hadith-json',author:'Imam Muhammad Ibn Yazid Ibn Majah Al-Qazwini'},
  {id:'malik',name:'Muwatta Malik',providerId:'hadith-json',author:'Imam Malik Ibn Anas'},
  {id:'ahmad',name:'Musnad Ahmad Ibn Hanbal',providerId:'hadith-json',author:'Imam Ahmad Ibn Hanbal'},
  {id:'darimi',name:'Sunan Ad-Darimi',providerId:'hadith-json',author:'Imam Abu Muhammad Abd Al-Rahman Ibn Abd Allah Al-Darimi'},
  {id:'nawawi40',name:'The Forty Hadith of Imam Nawawi',providerId:'hadith-json',author:'Imam Yahya Ibn Sharaf Al-Nawawi'},
  {id:'qudsi40',name:'The Forty Hadith Qudsi',providerId:'hadith-json'},
  {id:'shahwaliullah40',name:'The Forty Hadith of Shah Waliullah',providerId:'hadith-json',author:'Shah Waliullah Dahlawi'},
  {id:'riyadussalihin',name:'Riyad As-Salihin',providerId:'hadith-json',author:'Imam Yahya Ibn Sharaf Al-Nawawi'},
  {id:'mishkat_almasabih',name:'Mishkat Al-Masabih',providerId:'hadith-json',author:'Al-Khatib Al-Tabrizi'},
  {id:'aladab_almufrad',name:'Al-Adab Al-Mufrad',providerId:'hadith-json',author:'Imam Muhammad Ibn Ismail Al-Bukhari'},
  {id:'shamail_muhammadiyah',name:"Shama'il Muhammadiyah",providerId:'hadith-json',author:'Imam Tirmidhi'},
  {id:'bulugh_almaram',name:'Bulugh Al-Maram',providerId:'hadith-json',author:'Ibn Hajar Al-Asqalani'},
];
const BOOK_PATHS:Readonly<Record<string,string>>={
  bukhari:'the_9_books/bukhari',muslim:'the_9_books/muslim',abudawud:'the_9_books/abudawud',tirmidhi:'the_9_books/tirmidhi',nasai:'the_9_books/nasai',ibnmajah:'the_9_books/ibnmajah',malik:'the_9_books/malik',ahmad:'the_9_books/ahmed',darimi:'the_9_books/darimi',
  nawawi40:'forties/nawawi40',qudsi40:'forties/qudsi40',shahwaliullah40:'forties/shahwaliullah40',
  riyadussalihin:'other_books/riyad_assalihin',mishkat_almasabih:'other_books/mishkat_almasabih',aladab_almufrad:'other_books/aladab_almufrad',shamail_muhammadiyah:'other_books/shamail_muhammadiyah',bulugh_almaram:'other_books/bulugh_almaram',
};

function asRecord(value:unknown):Record<string,unknown>|undefined{return typeof value==='object'&&value!==null?value as Record<string,unknown>:undefined;}
function cleanText(value:string):string{
  const normalized=value.replace(/\\n/gu,' ').replace(/\r?\n/gu,' ').replace(/\s+/gu,' ').trim();
  return normalized.replace(/:/gu,(colon:string,index:number,text:string)=>{
    const before=text[index-1]??'';
    const after=text[index+1]??'';
    if(/\d/u.test(before)&&/\d/u.test(after))return colon;
    return after&&!/\s/u.test(after)?`${colon} `:colon;
  });
}
function asText(value:unknown):string|undefined{if(typeof value!=='string')return undefined;const cleaned=cleanText(value);return cleaned||undefined;}
/** Normalize Sunnah canonical numbers (including 204a/204.01 forms) for crosswalks. */
function normalizeCanonicalReference(value:unknown):string|undefined{
  if(typeof value!=='string'&&typeof value!=='number')return undefined;
  const text=String(value).trim().toLowerCase();
  if(!text)return undefined;
  const match=/^(\d+)(?:\.(\d+))?$/u.exec(text);
  if(!match)return /^\d+[a-z]$/u.test(text)?text:undefined;
  const suffix=match[2]?String.fromCharCode(96+Number(match[2])):'';
  if(suffix&&(suffix<'a'||suffix>'z'))return undefined;
  return `${match[1]}${suffix}`;
}
function pickBookData(raw:unknown):unknown[]{if(Array.isArray(raw))return raw;const r=asRecord(raw);if(!r)return [];for(const key of ['data','hadiths','items'])if(Array.isArray(r[key]))return r[key] as unknown[];return [];}
// This provider deliberately caches the complete downloaded book. The source format
// is book-oriented, so caching only one extracted Hadith would force an expensive
// whole-book download again for the next number. Book caching also naturally makes
// range extraction local once the initial book download succeeds.
export class HadithJsonProvider implements HadithProvider{
  readonly metadata:ProviderMetadata={id:'hadith-json',name:'HadithJSON (not recommended)',kind:'hadith',baseUrl:BASE,projectUrl:'https://github.com/AhmedBaset/hadith-json'};
  readonly capabilities:ProviderCapabilities={arabicText:true,englishTranslation:true,multipleTranslations:false,collectionListing:true,rangeRetrieval:true,grading:false,metadata:true,directSourceUrls:true,search:false,wholeBookDownload:true};
  private readonly bookMemoryCache=new Map<string,unknown>();
  private readonly bookIndexCache=new Map<string,{source:unknown;index:Map<string,unknown>}>();
  // Whole books are large; two hot books keep navigation responsive without
  // letting a long session hold several complete datasets in RAM.
  private readonly maxMemoryBooks=2;
  private readonly bookLoads=new Map<string,Promise<unknown>>();
  private readonly canonicalIndexes=new Map<string,Promise<Map<string,string>>>();
  private readonly idle:ProviderIdleOptions;
  private readonly bookLastUsed=new Map<string,number>();
  private readonly bookEstimatedBytes=new Map<string,number>();
  constructor(private readonly http:HttpClient,private readonly cacheEnabled:()=>boolean=()=>true,private readonly offline?:OfflineDatabaseStore,private readonly persistentCache?:PersistentJsonStore,private readonly smartDownload?:SmartDownloadHandler,idle?:ProviderIdleOptions){this.idle=idle??{};}
  async listCollections(_ctx:FetchContext):Promise<CollectionDefinition[]>{return COLLECTIONS.map(x=>normalizeHadithCollectionMetadata(x));}
  async listTranslations(_ctx:FetchContext):Promise<TranslationDefinition[]>{return [{...TRANSLATION}];}

  /**
   * A book read from installed data or from either book cache costs no network
   * request, so it must not consume the user's online fetch allowance.
   */
  async isRangeCached(references:readonly HadithReference[],_translationId:string):Promise<boolean>{
    for(const collectionId of new Set(references.map(reference=>reference.collectionId))){
      if(await isOfflineDatabaseInstalled(this.offline,`hadith-json:${collectionId}`)) continue;
      if(!this.cacheEnabled()) return false;
      if(this.bookMemoryCache.has(collectionId)) continue;
      const persistent=await this.persistentCache?.get<unknown>(this.persistentKey(collectionId));
      if(persistent===null||persistent===undefined) return false;
    }
    return true;
  }

  /** Whole-book JSON resource requested for this collection. */
  hadithResourceUrl(reference:HadithReference,_translationId?:string):string|undefined{
    const path=BOOK_PATHS[reference.collectionId];
    return path ? `${BASE}/db/by_book/${path}.json` : undefined;
  }

  async fetchHadith(reference:HadithReference,translation:TranslationDefinition,ctx:FetchContext):Promise<HadithResult>{
    const collection=this.getCollection(reference.collectionId);
    this.validateTranslation(translation);
    const data=await this.loadBook(collection.id,ctx);
    const providerNumber=await this.resolveProviderReference(reference,data,ctx);
    return this.parseFromBook(reference,collection,translation,data,providerNumber);
  }
  async fetchHadithRange(reference:HadithReference,translation:TranslationDefinition,ctx:FetchContext):Promise<HadithResult[]>{
    const collection=this.getCollection(reference.collectionId);
    this.validateTranslation(translation);
    const end=reference.endHadithNumber??reference.hadithNumber;
    if(end===reference.hadithNumber){
      const data=await this.loadBook(collection.id,ctx);
      const providerNumber=await this.resolveProviderReference(reference,data,ctx);
      return [this.parseFromBook(reference,collection,translation,data,providerNumber)];
    }
    if(typeof reference.hadithNumber!=='number'||typeof end!=='number')throw new AppError('Alphabetic Hadith ranges are not supported.','validation');
    if(end<reference.hadithNumber)throw new AppError('Hadith range end must not be before its start.','validation');
    if(!(await this.isRangeCached([reference],translation.id))) assertRangeSize(reference.hadithNumber,end,200,'Hadith range');
    const data=await this.loadBook(collection.id,ctx);
    const results:HadithResult[]=[];
    for(let number=reference.hadithNumber;number<=end;number++){
      const item:HadithReference={kind:'hadith',collectionId:collection.id,hadithNumber:number,...(reference.referenceSystem?{referenceSystem:reference.referenceSystem}:{})};
      const providerNumber=await this.resolveProviderReference(item,data,ctx);
      results.push(this.parseFromBook(item,collection,translation,data,providerNumber));
    }
    return results;
  }
  private getCollection(id:string):CollectionDefinition{const collection=COLLECTIONS.find(c=>c.id===id);if(!collection)throw new AppError('Unknown collection.','validation');return collection;}
  private validateTranslation(translation:TranslationDefinition):void{if(translation.providerId!==this.metadata.id||translation.id!=='en')throw new AppError('Translation is not supported by Hadith JSON.','validation');}
  private persistentKey(collectionId:string):string{return `hadith-json:${DATASET_VERSION}:${collectionId}:book`;}

  private rememberBook(collectionId:string,data:unknown):void{
    // A full Hadith JSON book can be much larger than an individual Hadith.
    // Keep only a few hot books in RAM while retaining all downloaded books on disk.
    this.bookMemoryCache.delete(collectionId);
    this.bookMemoryCache.set(collectionId,data);
    this.touchBook(collectionId);
    while(this.bookMemoryCache.size>this.maxMemoryBooks){
      const oldest=this.bookMemoryCache.keys().next().value;
      if(oldest===undefined)break;
      this.bookMemoryCache.delete(oldest);
      this.bookIndexCache.delete(oldest);
      this.bookLastUsed.delete(oldest);
      this.bookEstimatedBytes.delete(oldest);
    }
  }

  private touchBook(collectionId:string):void{
    this.bookLastUsed.set(collectionId,this.idle.now?.()??Date.now());
  }

  private releaseBook(collectionId:string):void{
    this.bookMemoryCache.delete(collectionId);
    this.bookIndexCache.delete(collectionId);
    this.bookLastUsed.delete(collectionId);
    this.bookEstimatedBytes.delete(collectionId);
    this.offline?.releaseCachedPart?.(`hadith-json:${collectionId}`,'book');
  }

  /** Drop books idle past the configured time; in-flight fetches keep their own refs. */
  sweepIdleBooks(now=this.idle.now?.()??Date.now()):number{
    const ttl=idleTtlMs(this.idle);
    if(!(ttl>0))return 0;
    const minBytes=Math.max(0,this.idle.minEstimatedBytes??0);
    let freed=0;
    for(const [collectionId,lastUsed] of this.bookLastUsed){
      if(!isIdleSince(lastUsed,now,ttl))continue;
      if((this.bookEstimatedBytes.get(collectionId)??0)<minBytes)continue;
      this.releaseBook(collectionId);
      freed++;
    }
    return freed;
  }

  /**
   * Build a number -> raw-record index once per cached book object. Hadith JSON is
   * book-oriented, so repeated Array.find() calls would rescan the whole book for
   * every lookup. One O(book-size) pass followed by O(1) lookups is cheaper for
   * ranges/repeated requests; source identity prevents stale indexes.
   */
  private indexBook(collectionId:string,data:unknown):Map<string,unknown>{
    const existing=this.bookIndexCache.get(collectionId);
    if(existing && existing.source===data){
      const cachedIndex=existing.index;
      this.bookIndexCache.delete(collectionId);
      this.bookIndexCache.set(collectionId,existing);
      this.touchBook(collectionId);
      return cachedIndex;
    }
    const index=new Map<string,unknown>();
    const items=pickBookData(data);
    const chapterOrdinals=new Map<string,number>();
    items.forEach((value,position)=>{
      // The one-based array position remains the stable fallback for numeric
      // references. When the source record exposes an explicit Hadith identifier,
      // index that too so references such as Muslim's 202a can resolve directly.
      const positionKey=String(position+1);
      if(!index.has(positionKey)) index.set(positionKey,value);
      const record=asRecord(value);
      if(typeof record?.chapterId==='string'||typeof record?.chapterId==='number'){
        const chapterKey=String(record.chapterId);
        const ordinal=(chapterOrdinals.get(chapterKey)??0)+1;
        chapterOrdinals.set(chapterKey,ordinal);
        // Canonical crosswalks resolve to a chapter/position pair rather than the
        // dataset's continuous idInBook sequence. Both providers number chapters
        // the same way, but Hadith JSON's idInBook is offset by omitted narrations.
        index.set(`chapter:${chapterKey}:${ordinal}`,value);
      }
      for(const candidate of [record?.idInBook,record?.hadithnumber,record?.hadithNumber,record?.num,record?.ref]){
        if(typeof candidate!=='string'&&typeof candidate!=='number') continue;
        const raw=String(candidate).trim();
        if(!raw) continue;
        const key=raw.includes(':') ? raw.slice(raw.lastIndexOf(':')+1).toLowerCase() : raw.toLowerCase();
        if(!key) continue;
        if(!index.has(key)) index.set(key,value);
      }
    });
    this.bookIndexCache.set(collectionId,{source:data,index});
    this.bookEstimatedBytes.set(collectionId,estimatedBookBytes(index.size));
    this.touchBook(collectionId);
    while(this.bookIndexCache.size>this.maxMemoryBooks){
      const oldest=this.bookIndexCache.keys().next().value;
      if(oldest===undefined)break;
      this.bookIndexCache.delete(oldest);
    }
    return index;
  }

  private async resolveProviderReference(reference:HadithReference,data:unknown,ctx:FetchContext):Promise<HadithReference['hadithNumber']>{
    // Explicit in-book references always use Hadith JSON's own numbering. Bare
    // references are canonical sunnah.com numbers, which do not match Hadith JSON's
    // continuous idInBook sequence for Bukhari or Muslim.
    if(reference.referenceSystem==='provider') return reference.hadithNumber;
    if(!HADITH_API_CANONICAL_EDITIONS[reference.collectionId]) return reference.hadithNumber;
    const canonical=normalizeCanonicalReference(reference.hadithNumber);
    if(!canonical) return reference.hadithNumber;
    // Crosswalks are an optional correction layer. Offline users may not be able
    // to download the metadata edition, in which case the direct number remains
    // the only available fallback.
    const crosswalk=await this.getCanonicalIndex(reference.collectionId,ctx).catch(()=>null);
    if(!crosswalk||!crosswalk.size) return reference.hadithNumber;
    const providerKey=crosswalk.get(canonical);
    if(providerKey&&this.indexBook(reference.collectionId,data).has(providerKey)) return providerKey;
    return reference.hadithNumber;
  }

  private getCanonicalIndex(collectionId:string,ctx:FetchContext):Promise<Map<string,string>>{
    let index=this.canonicalIndexes.get(collectionId);
    if(!index){
      index=this.loadCanonicalIndex(collectionId,ctx);
      this.canonicalIndexes.set(collectionId,index);
      void index.catch(()=>{ if(this.canonicalIndexes.get(collectionId)===index) this.canonicalIndexes.delete(collectionId); });
    }
    return index;
  }

  private async loadCanonicalIndex(collectionId:string,ctx:FetchContext):Promise<Map<string,string>>{
    const url=HADITH_API_CANONICAL_EDITIONS[collectionId];
    if(!url) return new Map();
    const raw=(await this.http.getJson<unknown>(url,ctx.signal)).json;
    const hadiths=raw&&typeof raw==='object'&&Array.isArray((raw as {hadiths?:unknown[]}).hadiths) ? (raw as {hadiths:unknown[]}).hadiths : [];
    const index=new Map<string,string>();
    for(const value of hadiths){
      if(!value||typeof value!=='object')continue;
      const item=value as {arabicnumber?:unknown;reference?:{book?:unknown;hadith?:unknown}};
      const canonical=normalizeCanonicalReference(item.arabicnumber);
      const book=Number(item.reference?.book);
      const hadith=Number(item.reference?.hadith);
      if(!canonical||!Number.isInteger(book)||!Number.isInteger(hadith))continue;
      // Fawaz's book/hadith pair is the stable crosswalk. Hadith JSON uses the
      // same chapter identifiers, so a chapter/position key avoids relying on
      // its offset idInBook sequence.
      if(!index.has(canonical)) index.set(canonical,`chapter:${book}:${hadith}`);
    }
    return index;
  }

  /**
   * A single Hadith would otherwise download the whole book. When Smart Download
   * is enabled and the published dataset is in the saved catalog, install it first
   * and serve the request locally. `undefined` means "continue with the online path".
   */
  private async trySmartDownload(collectionId:string,ctx:FetchContext):Promise<unknown>{
    if(!this.smartDownload)return undefined;
    const databaseId=`hadith-json:${collectionId}`;
    const installed=await this.smartDownload(databaseId,ctx.signal).catch(()=>false);
    if(!installed)return undefined;
    const data=await this.offline?.getJson<unknown>(databaseId,'book');
    return data ?? undefined;
  }

  /**
   * Resolve a complete book through the layered offline/memory/persistent/network
   * strategy. `bookLoads` is the single-flight guard that prevents concurrent calls
   * for the same collection from downloading the same large JSON file twice.
   */
  private async loadBook(collectionId:string,ctx:FetchContext):Promise<unknown>{
    // Installed database is authoritative and is deliberately checked first.
    const offline=await this.offline?.getJson<unknown>(`hadith-json:${collectionId}`,'book');
    if(offline!==null&&offline!==undefined){
      // Warm the provider's hot-book cache after a reinstall or a fresh session;
      // the next navigation then reuses both the parsed book and its index.
      if(this.cacheEnabled())this.rememberBook(collectionId,offline);
      return offline;
    }

    // Single-flight the whole load so concurrent requests cannot all miss the same
    // cache and re-download (or reinstall) the book.
    const existingLoad=this.bookLoads.get(collectionId);
    if(existingLoad)return existingLoad;

    const load=(async():Promise<unknown>=>{
      // Run Smart Download before the generic caches. A whole-book download should
      // become a first-class installed database (picker badge and manager entry),
      // not just an invisible persistent-cache entry. A declined or failed install
      // falls through to the existing cache/network path.
      const installed=await this.trySmartDownload(collectionId,ctx);
      if(installed!==undefined){
        if(this.cacheEnabled())this.rememberBook(collectionId,installed);
        return installed;
      }

      if(this.cacheEnabled()){
        const memory=this.bookMemoryCache.get(collectionId);
        if(memory!==undefined){
          if(isIdleSince(this.bookLastUsed.get(collectionId),this.idle.now?.()??Date.now(),idleTtlMs(this.idle))){
            this.releaseBook(collectionId);
          }else{
            // Touch the book so the small in-memory book cache behaves as LRU.
            this.bookMemoryCache.delete(collectionId);
            this.bookMemoryCache.set(collectionId,memory);
            this.touchBook(collectionId);
            return memory;
          }
        }
      }

      if(this.cacheEnabled()){
        const persistent=await this.persistentCache?.get<unknown>(this.persistentKey(collectionId));
        if(persistent!==null&&persistent!==undefined){this.rememberBook(collectionId,persistent);return persistent;}
      }

      const path=BOOK_PATHS[collectionId];
      if(!path)throw new AppError('Unknown collection.','validation');
      const raw=await this.http.getJson<unknown>(`${BASE}/db/by_book/${path}.json`,ctx.signal);
      const data=raw.json;
      if(this.cacheEnabled()){
        this.rememberBook(collectionId,data);
        await setPersistentCacheBestEffort(this.persistentCache, this.persistentKey(collectionId), data);
      }
      return data;
    })();
    this.bookLoads.set(collectionId,load);
    try{return await load;}finally{if(this.bookLoads.get(collectionId)===load)this.bookLoads.delete(collectionId);}
  }

  private parseFromBook(reference:HadithReference,collection:CollectionDefinition,translation:TranslationDefinition,data:unknown,providerNumber:HadithReference['hadithNumber']=reference.hadithNumber):HadithResult{
    // Build the numeric index once per hot book. A range request can otherwise scan
    // the complete book once for every Hadith, turning a 15-Hadith range into many
    // repeated O(book-size) searches. The bounded index is evicted with the book.
    const item=this.indexBook(collection.id,data).get(String(providerNumber).trim().toLowerCase());
    if(!item)throw new AppError(`Hadith ${reference.hadithNumber} was not found in ${collection.name}.`,'parse');
    const record=asRecord(item);const english=asRecord(record?.english);
    const arabic=asText(record?.arabic);const englishText=asText(english?.text);const narrator=asText(english?.narrator);
    const sourceUrl=`${BASE}/db/by_book/${BOOK_PATHS[collection.id]}.json`;
    return {kind:'hadith',reference,collectionName:collection.name,title:undefined,arabic,english:englishText,englishIsnad:narrator,grades:[],source:{providerId:this.metadata.id,providerName:this.metadata.name,sourceUrl,retrievedAt:new Date().toISOString(),collectionId:collection.id,collectionName:collection.name,translationId:translation.id,translationName:translation.name}};
  }

  // Health checks must stay lightweight: downloading a complete Bukhari file just to
  // prove GitHub reachability would be an unnecessary multi-megabyte operation.
  async healthCheck(ctx:FetchContext):Promise<ProviderHealth>{const started=performance.now();try{const r=await this.http.getText(`${BASE}/README.md`,ctx.signal);return{providerId:this.metadata.id,ok:true,status:r.status,latencyMs:Math.round(performance.now()-started)};}catch(e){const err=e as AppError;return{providerId:this.metadata.id,ok:false,status:err.status,latencyMs:Math.round(performance.now()-started),errorKind:['network','http','timeout','parse','unknown'].includes(err.kind)?err.kind as ProviderHealth['errorKind']:'unknown',message:err.userMessage};}}
}
