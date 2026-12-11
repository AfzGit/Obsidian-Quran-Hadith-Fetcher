import type { FetchContext, HadithProvider, ProviderHealth } from '../../domain/provider';
import type { CollectionDefinition, HadithGrade, HadithReference, HadithResult, ProviderCapabilities, ProviderMetadata, TranslationDefinition } from '../../domain/models';
import type { OfflineDatabaseStore } from '../../domain/offline';
import { OfflineDatabaseRequiredError } from '../../domain/offline';
import type { HttpClient } from '../../core/http';
import { AppError } from '../../core/errors';
import { normalizeHadithCollectionMetadata } from '../../core/catalog';
import type { SmartDownloadHandler } from '../../core/smart-download';
import { decodeHtmlEntities } from '../../core/html-entities';
import { estimatedBookBytes, idleTtlMs, isIdleSince, type ProviderIdleOptions } from '../../core/idle';
import { resolveLatestSunnahSnapshot, SUNNAHCOM_FALLBACK_DATE, SUNNAHCOM_FALLBACK_TAG } from './release';

/** Fallback snapshot date; downloads resolve the newest published `sunnahcom-*` release. */
export const SUNNAHCOM_DATASET_DATE=SUNNAHCOM_FALLBACK_DATE;
const RELEASE_BASE='https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases/download';
const RELEASE_TAG_BASE='https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases/tag';

/**
 * A translated language in the Sunnah.com export. The export names columns by
 * language (`englishText`, `urduText`, …). The December snapshot only contains
 * English, but the reader exposes every language column actually present in the
 * installed data. Arabic stays on `arabicText` and is always returned as the
 * separate `arabic` result field.
 */
interface SunnahLanguage {
  id:string;
  language:string;
  name:string;
  textField:string;
  babField:string;
  gradeField:string;
}

/** Friendly metadata for language prefixes used by current exports. */
const LANGUAGE_NAMES:Readonly<Record<string,{id:string;language:string;name:string}>>={
  english:{id:'en',language:'en',name:'English'},
  urdu:{id:'ur',language:'ur',name:'Urdu'},
  bengali:{id:'bn',language:'bn',name:'Bengali'},
  indonesian:{id:'id',language:'id',name:'Indonesian'},
  turkish:{id:'tr',language:'tr',name:'Turkish'},
  french:{id:'fr',language:'fr',name:'French'},
  spanish:{id:'es',language:'es',name:'Spanish'},
  russian:{id:'ru',language:'ru',name:'Russian'},
  hindi:{id:'hi',language:'hi',name:'Hindi'},
  malayalam:{id:'ml',language:'ml',name:'Malayalam'},
  tamil:{id:'ta',language:'ta',name:'Tamil'},
  pashto:{id:'ps',language:'ps',name:'Pashto'},
  persian:{id:'fa',language:'fa',name:'Persian'},
  german:{id:'de',language:'de',name:'German'},
  portuguese:{id:'pt',language:'pt',name:'Portuguese'},
  swahili:{id:'sw',language:'sw',name:'Swahili'},
  somali:{id:'so',language:'so',name:'Somali'},
  hausa:{id:'ha',language:'ha',name:'Hausa'},
};

/** Build a language definition from the export's `<language>Text` column prefix. */
function languageForPrefix(prefix:string):SunnahLanguage|undefined{
  if(!prefix||prefix==='arabic')return undefined;
  const known=LANGUAGE_NAMES[prefix];
  return {
    id:known?.id??prefix,
    language:known?.language??prefix,
    name:known?.name??`${prefix.charAt(0).toUpperCase()}${prefix.slice(1)}`,
    textField:`${prefix}Text`,
    babField:`${prefix}BabName`,
    gradeField:`${prefix}grade1`,
  };
}
const ENGLISH_LANGUAGE=languageForPrefix('english')!;

interface SunnahBook extends CollectionDefinition {
  /** File name published as a release asset. */
  file:string;
  /** Collection identifier used by sunnah.com links. */
  urlId:string;
}

const BOOKS:readonly SunnahBook[]=[
  {id:'bukhari',name:'Sahih Al-Bukhari',providerId:'sunnahcom',author:'Imam Muhammad Ibn Ismail Al-Bukhari',file:'bukhari.json',urlId:'bukhari'},
  {id:'muslim',name:'Sahih Muslim',providerId:'sunnahcom',author:'Imam Muslim Ibn Al-Hajjaj Al-Naysaburi',file:'muslim.json',urlId:'muslim'},
  {id:'nasai',name:"Sunan An-Nasa'i",providerId:'sunnahcom',author:"Imam Ahmad Ibn Shu'ayb An-Nasa'i",file:'nasai.json',urlId:'nasai'},
  {id:'abudawud',name:'Sunan Abi Dawud',providerId:'sunnahcom',author:'Imam Sulayman Ibn Al-Ashath Abu Dawud Al-Sijistani',file:'abudawud.json',urlId:'abudawud'},
  {id:'tirmidhi',name:"Jami' At-Tirmidhi",providerId:'sunnahcom',author:'Imam Abu Isa Muhammad Ibn Isa At-Tirmidhi',file:'tirmidhi.json',urlId:'tirmidhi'},
  {id:'ibnmajah',name:'Sunan Ibn Majah',providerId:'sunnahcom',author:'Imam Muhammad Ibn Yazid Ibn Majah Al-Qazwini',file:'ibnmajah.json',urlId:'ibnmajah'},
  {id:'ahmad',name:'Musnad Ahmad Ibn Hanbal',providerId:'sunnahcom',author:'Imam Ahmad Ibn Hanbal',file:'ahmad.json',urlId:'ahmad'},
  {id:'nawawi40',name:'The Forty Hadith of Imam Nawawi',providerId:'sunnahcom',author:'Imam Yahya Ibn Sharaf Al-Nawawi',file:'nawawi40.json',urlId:'nawawi40'},
  {id:'qudsi40',name:'The Forty Hadith Qudsi',providerId:'sunnahcom',file:'qudsi40.json',urlId:'qudsi40'},
  {id:'shahwaliullah40',name:'The Forty Hadith of Shah Waliullah',providerId:'sunnahcom',author:'Shah Waliullah Dahlawi',file:'shahwaliullah40.json',urlId:'shahwaliullah40'},
  {id:'riyadussalihin',name:'Riyad As-Salihin',providerId:'sunnahcom',author:'Imam Yahya Ibn Sharaf Al-Nawawi',file:'riyadussalihin.json',urlId:'riyadussalihin'},
  {id:'mishkat_almasabih',name:'Mishkat Al-Masabih',providerId:'sunnahcom',author:'Al-Khatib Al-Tabrizi',file:'mishkat.json',urlId:'mishkat'},
  {id:'aladab_almufrad',name:'Al-Adab Al-Mufrad',providerId:'sunnahcom',author:'Imam Muhammad Ibn Ismail Al-Bukhari',file:'adab.json',urlId:'adab'},
  {id:'shamail_muhammadiyah',name:"Shama'il Muhammadiyah",providerId:'sunnahcom',author:'Imam Tirmidhi',file:'shamail.json',urlId:'shamail'},
  {id:'bulugh_almaram',name:'Bulugh Al-Maram',providerId:'sunnahcom',author:'Ibn Hajar Al-Asqalani',file:'bulugh.json',urlId:'bulugh'},
  {id:'hisn',name:'Hisn al-Muslim (Fortress of the Muslim)',providerId:'sunnahcom',author:"Sa'id Ibn Ali Ibn Wahf Al-Qahtani",file:'hisn.json',urlId:'hisn'},
  {id:'virtues',name:"Special Virtues of the Qur'an's Chapters and Verses",providerId:'sunnahcom',author:'Shaykh Suleiman Hani',file:'virtues.json',urlId:'virtues'},
];

function asRecord(value:unknown):Record<string,unknown>|undefined{return typeof value==='object'&&value!==null?value as Record<string,unknown>:undefined;}
function str(value:unknown):string|undefined{return typeof value==='string'&&value.trim()?value.trim():undefined;}

/**
 * Sunnah.com's export keeps Arabic narrators inside tagged segments and uses
 * simple paragraph tags in English. Preserve the actual narration while removing
 * markup that would otherwise appear in an Obsidian note. Markup is stripped
 * before entity decoding so escaped text such as `&lt;p&gt;` stays literal
 * instead of being deleted as a tag.
 */
function cleanText(value:unknown):string|undefined{
  const raw=str(value);
  if(!raw)return undefined;
  const stripped=raw
    .replace(/\[\/?prematn\]/giu,' ')
    .replace(/\[\/?matn\]/giu,' ')
    .replace(/\[\/?narrator[^\]]*\]/giu,' ')
    .replace(/<br\s*\/?>/giu,' ')
    .replace(/<\/?p[^>]*>/giu,' ')
    .replace(/<[^>]+>/gu,' ')
    .replace(/\\n/gu,' ')
    .replace(/\r?\n/gu,' ');
  const text=decodeHtmlEntities(stripped)
    .replace(/\s+/gu,' ')
    .trim();
  return text||undefined;
}

/** Sunnah.com numbers may contain spaces or combined alternatives, e.g. "8 a" or "272, 273". */
function normalizeNumber(value:unknown):string|undefined{
  if(typeof value!=='string'&&typeof value!=='number')return undefined;
  const text=String(value).replace(/\s+/gu,'').toLowerCase();
  return text||undefined;
}

/** Index every alternative number in a combined Sunnah.com reference. */
function numberKeys(value:unknown):string[]{
  const text=normalizeNumber(value);
  if(!text)return [];
  const keys=new Set<string>();
  const add=(key:string)=>{ if(key) keys.add(key); };
  for(const rawPart of text.split(',')){
    for(const part of rawPart.split('/')){
      if(!part)continue;
      // Some rows cover a numeric or lettered range, e.g. 5709-5712 or 546b-d.
      const numericRange=/^(\d+)-(\d+)$/u.exec(part);
      if(numericRange){
        const start=Number(numericRange[1]);
        const end=Number(numericRange[2]);
        if(Number.isInteger(start)&&Number.isInteger(end)&&end>=start&&end-start<=1000){
          for(let number=start;number<=end;number++)add(String(number));
        }else add(part);
        continue;
      }
      const letterRange=/^(\d+)([a-z])-([a-z])$/u.exec(part);
      if(letterRange){
        const start=letterRange[2]!.charCodeAt(0);
        const end=letterRange[3]!.charCodeAt(0);
        if(end>=start){
          for(let code=start;code<=end;code++)add(`${letterRange[1]}${String.fromCharCode(code)}`);
        }else add(part);
        continue;
      }
      add(part);
    }
  }
  return [...keys];
}

function parsePlainGrade(value:string):HadithGrade|undefined{
  const match=/^(.*?)\s*\(([^()]*)\)\s*$/u.exec(value);
  if(match?.[1]?.trim()&&match[2]?.trim()){
    const grade=match[1].trim();
    const author=match[2].trim();
    return {id:`${grade}\u0000${author}`.toLowerCase(),text:grade,author};
  }
  return {id:value.toLowerCase(),text:value};
}

/** Mishkat and several other books store grade objects as a JSON string. */
function parseGrades(value:unknown):HadithGrade[]{
  const raw=str(value);
  if(!raw)return [];
  const decoded=(candidate:unknown):string|undefined=>{
    const text=str(candidate);
    return text?decodeHtmlEntities(text):undefined;
  };
  const grades:HadithGrade[]=[];
  const add=(grade:HadithGrade)=>{
    if(grades.some(existing=>existing.id===grade.id))return;
    grades.push(grade);
  };
  if(raw.startsWith('[')){
    try{
      const parsed=JSON.parse(raw) as unknown;
      if(Array.isArray(parsed)){
        for(const item of parsed){
          const record=asRecord(item);
          const grade=decoded(record?.grade);
          if(!grade)continue;
          const author=decoded(record?.graded_by);
          add({id:`${grade}\u0000${author??''}`.toLowerCase(),text:grade,...(author?{author}:{})});
        }
        return grades;
      }
    }catch{
      // Fall through to the plain-text parser for malformed metadata.
    }
  }
  const grade=parsePlainGrade(decodeHtmlEntities(raw));
  if(grade)add(grade);
  return grades;
}

/**
 * Grade columns exist for every language but are often empty. `??` keeps an
 * empty string, so each candidate is parsed and the first one that actually
 * yields grades wins. Arabic is the last resort, not a translation.
 */
function firstGrades(...candidates:unknown[]):HadithGrade[]{
  for(const candidate of candidates){
    const grades=parseGrades(candidate);
    if(grades.length)return grades;
  }
  return [];
}

function pickRows(raw:unknown):unknown[]{
  if(Array.isArray(raw))return raw;
  const record=asRecord(raw);
  if(!record)return [];
  for(const key of ['data','hadiths','rows','items'])if(Array.isArray(record[key]))return record[key] as unknown[];
  return [];
}

function encodeAssetPath(value:string):string{
  return encodeURIComponent(value).replace(/[!'()*]/gu,character=>`%${character.charCodeAt(0).toString(16).toUpperCase()}`);
}

function assetUrl(file:string,tag:string):string{
  return `${RELEASE_BASE}/${encodeAssetPath(tag)}/${encodeAssetPath(file)}`;
}

/**
 * Sunnah.com provider that deliberately never fetches from the network at read
 * time. Users download the published snapshot once, and subsequent lookups are
 * served entirely from the vault's offline database store.
 */
export class SunnahComProvider implements HadithProvider{
  readonly metadata:ProviderMetadata={id:'sunnahcom',name:'Sunnah.com (December dataset)',kind:'hadith',baseUrl:'https://sunnah.com',projectUrl:'https://sunnah.com'};
  readonly capabilities:ProviderCapabilities={arabicText:true,englishTranslation:true,multipleTranslations:true,collectionListing:true,rangeRetrieval:true,grading:true,metadata:true,directSourceUrls:true,search:false,wholeBookDownload:true};
  private readonly books=new Map<string,{revision:string|null|undefined;data:unknown}>();
  private readonly indexes=new Map<string,{source:unknown;index:Map<string,unknown>}>();
  private readonly loads=new Map<string,Promise<unknown>>();
  /** Languages discovered in this session's installed data. English is always available. */
  private languages:SunnahLanguage[]|null=null;
  // Whole books are large; two hot books keep navigation responsive without
  // letting a long session hold several complete datasets in RAM.
  private readonly maxMemoryBooks=2;
  private readonly idle:ProviderIdleOptions;
  private readonly bookLastUsed=new Map<string,number>();
  private readonly bookEstimatedBytes=new Map<string,number>();

  constructor(private readonly offline:OfflineDatabaseStore,private readonly http?:HttpClient,private readonly smartDownload?:SmartDownloadHandler,idle?:ProviderIdleOptions){
    this.idle=idle??{};
  }

  async listCollections(_ctx:FetchContext):Promise<CollectionDefinition[]>{
    return BOOKS.map(({id,name,providerId,author})=>normalizeHadithCollectionMetadata({id,name,providerId,...(author?{author}:{})}));
  }

  async listTranslations(ctx:FetchContext):Promise<TranslationDefinition[]>{
    const languages=await this.availableLanguages(ctx);
    return languages.map(language=>({id:language.id,language:language.language,name:language.name,providerId:this.metadata.id}));
  }

  /** Published snapshot asset requested for this collection. */
  hadithResourceUrl(reference:HadithReference,_translationId?:string):string|undefined{
    const book=BOOKS.find(item=>item.id===reference.collectionId);
    return book ? assetUrl(book.file,SUNNAHCOM_FALLBACK_TAG) : undefined;
  }

  async fetchHadith(reference:HadithReference,translation:TranslationDefinition,ctx:FetchContext):Promise<HadithResult>{
    const book=this.getBook(reference.collectionId);
    const data=await this.loadBook(book,ctx);
    return this.parseFromBook(reference,book,translation,data);
  }

  async fetchHadithRange(reference:HadithReference,translation:TranslationDefinition,ctx:FetchContext):Promise<HadithResult[]>{
    const end=reference.endHadithNumber??reference.hadithNumber;
    if(end===reference.hadithNumber)return [await this.fetchHadith(reference,translation,ctx)];
    if(typeof reference.hadithNumber!=='number'||typeof end!=='number')throw new AppError('Alphabetic Hadith ranges are not supported.','validation');
    if(end<reference.hadithNumber)throw new AppError('Hadith range end must not be before its start.','validation');
    const book=this.getBook(reference.collectionId);
    const data=await this.loadBook(book,ctx);
    const results:HadithResult[]=[];
    for(let number=reference.hadithNumber;number<=end;number++){
      results.push(this.parseFromBook({kind:'hadith',collectionId:book.id,hadithNumber:number},book,translation,data));
    }
    return results;
  }

  async healthCheck(ctx:FetchContext):Promise<ProviderHealth>{
    const started=performance.now();
    if(!this.http)return {providerId:this.metadata.id,ok:true,latencyMs:0};
    try{
      const snapshot=await resolveLatestSunnahSnapshot(this.http,ctx.signal);
      const response=await this.http.getText(`${RELEASE_TAG_BASE}/${encodeAssetPath(snapshot.tag)}`,ctx.signal);
      return {providerId:this.metadata.id,ok:true,status:response.status,latencyMs:Math.round(performance.now()-started)};
    }catch(error){
      const err=error as AppError;
      return {providerId:this.metadata.id,ok:false,status:err.status,latencyMs:Math.round(performance.now()-started),errorKind:['network','http','timeout','parse','unknown'].includes(err.kind)?err.kind as ProviderHealth['errorKind']:'unknown',message:err.userMessage};
    }
  }

  private databaseId(collectionId:string):string{return `${this.metadata.id}:${collectionId}`;}

  private getBook(id:string):SunnahBook{
    const book=BOOKS.find(item=>item.id===id);
    if(!book)throw new AppError('Unknown collection.','validation');
    return book;
  }

  /** Only languages whose columns actually exist in the loaded rows are exposed. */
  private detectLanguages(data:unknown):SunnahLanguage[]{
    const prefixes=new Set<string>();
    for(const value of pickRows(data).slice(0,25)){
      const record=asRecord(value);
      if(!record)continue;
      for(const key of Object.keys(record)){
        const match=/^([a-z]+)(?:Text|BabName|grade\d*)$/u.exec(key);
        if(match?.[1])prefixes.add(match[1]);
      }
    }
    const detected=[...prefixes]
      .sort()
      .map(languageForPrefix)
      .filter((language):language is SunnahLanguage=>Boolean(language));
    if(!detected.some(language=>language.id===ENGLISH_LANGUAGE.id))detected.unshift(ENGLISH_LANGUAGE);
    return detected;
  }

  private rememberLanguages(data:unknown):SunnahLanguage[]{
    const merged=new Map<string,SunnahLanguage>();
    for(const language of this.languages??[ENGLISH_LANGUAGE])merged.set(language.id,language);
    for(const language of this.detectLanguages(data))merged.set(language.id,language);
    const ordered=[ENGLISH_LANGUAGE,...[...merged.values()].filter(language=>language.id!==ENGLISH_LANGUAGE.id)];
    this.languages=ordered;
    return ordered;
  }

  /**
   * Discover the translation columns in an installed book. The settings picker
   * calls this before any fetch, so a book already on disk exposes its languages
   * without requiring an online request.
   */
  private async availableLanguages(_ctx:FetchContext):Promise<SunnahLanguage[]>{
    if(this.languages)return this.languages;
    try{
      const installed=await this.offline.listInstalled();
      const first=installed.find(database=>database.providerId===this.metadata.id);
      if(first){
        const data=await this.offline.getJson<unknown>(first.id,'book');
        if(data)return this.rememberLanguages(data);
      }
    }catch(error){
      if(error instanceof AppError&&error.kind==='cancelled')throw error;
      // Fall back to English; a broken cache read must not block the picker.
    }
    this.languages=[ENGLISH_LANGUAGE];
    return this.languages;
  }

  private validateTranslation(translation:TranslationDefinition,data?:unknown):SunnahLanguage{
    if(translation.providerId!==this.metadata.id)throw new AppError('Translation is not supported by Sunnah.com.','validation');
    const languages=data?this.detectLanguages(data):(this.languages??[ENGLISH_LANGUAGE]);
    const language=languages.find(item=>item.id===translation.id)
      ?? (translation.id===ENGLISH_LANGUAGE.id?ENGLISH_LANGUAGE:undefined);
    if(!language)throw new AppError('Translation is not supported by Sunnah.com.','validation');
    return language;
  }

  private rememberBook(collectionId:string,revision:string|null|undefined,data:unknown):void{
    this.books.delete(collectionId);
    this.books.set(collectionId,{revision,data});
    this.touchBook(collectionId);
    while(this.books.size>this.maxMemoryBooks){
      const oldest=this.books.keys().next().value;
      if(oldest===undefined)break;
      this.books.delete(oldest);
      this.indexes.delete(oldest);
      this.bookLastUsed.delete(oldest);
      this.bookEstimatedBytes.delete(oldest);
    }
  }

  private touchBook(collectionId:string):void{
    this.bookLastUsed.set(collectionId,this.idle.now?.()??Date.now());
  }

  private releaseBook(collectionId:string):void{
    this.books.delete(collectionId);
    this.indexes.delete(collectionId);
    this.bookLastUsed.delete(collectionId);
    this.bookEstimatedBytes.delete(collectionId);
    this.offline.releaseCachedPart?.(this.databaseId(collectionId),'book');
  }

  /**
   * Drop books idle past the configured time. An in-flight fetch holds its own
   * references, so removing cache pointers cannot break it.
   */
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

  private indexBook(collectionId:string,data:unknown):Map<string,unknown>{
    const existing=this.indexes.get(collectionId);
    if(existing&&existing.source===data){
      this.indexes.delete(collectionId);
      this.indexes.set(collectionId,existing);
      this.touchBook(collectionId);
      return existing.index;
    }
    const index=new Map<string,unknown>();
    for(const value of pickRows(data)){
      const record=asRecord(value);
      // A few books contain combined numbers such as "272, 273". Index each
      // alternative so either Sunnah.com reference resolves to the narration.
      for(const key of numberKeys(record?.hadithNumber)){
        // The export is ordered by chapter, so keep the first narration when a
        // canonical number genuinely repeats.
        if(!index.has(key))index.set(key,value);
      }
    }
    this.indexes.set(collectionId,{source:data,index});
    this.bookEstimatedBytes.set(collectionId,estimatedBookBytes(index.size));
    this.touchBook(collectionId);
    while(this.indexes.size>this.maxMemoryBooks){
      const oldest=this.indexes.keys().next().value;
      if(oldest===undefined)break;
      this.indexes.delete(oldest);
    }
    return index;
  }

  /**
   * A first read of a missing book can install the published December dataset
   * through the same Smart Download path as the whole-book JSON providers.
   * `undefined` means "fall back to the existing download prompt".
   */
  private async trySmartDownload(collectionId:string,ctx:FetchContext):Promise<unknown>{
    if(!this.smartDownload)return undefined;
    const databaseId=this.databaseId(collectionId);
    const installed=await this.smartDownload(databaseId,ctx.signal).catch(()=>false);
    if(!installed)return undefined;
    const data=await this.offline.getJson<unknown>(databaseId,'book');
    return data ?? undefined;
  }

  private async installedRevision(databaseId:string):Promise<string|null|undefined>{
    // `undefined` means the store cannot report a revision, so the session cache
    // stays valid. `null` means the installed database is gone.
    return this.offline.revision ? this.offline.revision(databaseId).catch(()=>null) : undefined;
  }

  private async loadBook(book:SunnahBook,ctx:FetchContext):Promise<unknown>{
    const databaseId=this.databaseId(book.id);
    const revision=await this.installedRevision(databaseId);
    const cached=this.books.get(book.id);
    if(cached&&(revision===undefined||(revision!==null&&revision===cached.revision))){
      if(isIdleSince(this.bookLastUsed.get(book.id),this.idle.now?.()??Date.now(),idleTtlMs(this.idle))){
        this.releaseBook(book.id);
      }else{
        this.books.delete(book.id);
        this.books.set(book.id,cached);
        this.touchBook(book.id);
        return cached.data;
      }
    }
    if(cached&&revision===null){
      // The book was removed after it was cached. Never serve the stale copy.
      this.books.delete(book.id);
      this.indexes.delete(book.id);
      return null;
    }

    const existingLoad=this.loads.get(book.id);
    if(existingLoad)return existingLoad;

    const load=(async():Promise<unknown>=>{
      let data=await this.offline.getJson<unknown>(databaseId,'book');
      // An installed read is authoritative. Only a missing book is offered to
      // Smart Download, so an existing install never triggers a reinstall.
      if(data===null||data===undefined) data=await this.trySmartDownload(book.id,ctx);
      if(data===null||data===undefined){
        const snapshot=await resolveLatestSunnahSnapshot(this.http,ctx.signal);
        throw new OfflineDatabaseRequiredError(this.metadata.id,databaseId,book.name,snapshot.date,snapshot.tag);
      }
      if(ctx.signal.aborted)throw new AppError('Operation cancelled.','cancelled');
      // Re-read the revision after a possible install so the hot-book cache is
      // invalidated correctly if the dataset is replaced later.
      this.rememberBook(book.id,await this.installedRevision(databaseId),data);
      this.rememberLanguages(data);
      return data;
    })();
    this.loads.set(book.id,load);
    try{return await load;}finally{if(this.loads.get(book.id)===load)this.loads.delete(book.id);}
  }

  private parseFromBook(reference:HadithReference,book:SunnahBook,translation:TranslationDefinition,data:unknown):HadithResult{
    const key=normalizeNumber(reference.hadithNumber);
    const item=key?this.indexBook(book.id,data).get(key):undefined;
    if(!item)throw new AppError(`Hadith ${reference.hadithNumber} was not found in ${book.name}.`,'parse');
    const record=asRecord(item);
    if(!record)throw new AppError(`Hadith ${reference.hadithNumber} was not found in ${book.name}.`,'parse');
    const language=this.validateTranslation(translation,data);
    const rowNumber=numberKeys(record.hadithNumber)[0] ?? (key ? key : '');
    const sourceUrl=`https://sunnah.com/${book.urlId}:${encodeURIComponent(rowNumber)}`;
    return {
      kind:'hadith',
      reference,
      collectionName:book.name,
      title:cleanText(record[language.babField]) ?? cleanText(record.englishBabName),
      arabic:cleanText(record.arabicText),
      english:cleanText(record[language.textField]) ?? cleanText(record.englishText),
      grades:firstGrades(record[language.gradeField],record.englishgrade1,record.arabicgrade1),
      source:{
        providerId:this.metadata.id,
        providerName:this.metadata.name,
        sourceUrl,
        retrievedAt:new Date().toISOString(),
        collectionId:book.id,
        collectionName:book.name,
        translationId:language.id,
        translationName:language.name,
      },
    };
  }
}
