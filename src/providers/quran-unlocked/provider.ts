import type { FetchContext, ProviderHealth, QuranProvider } from '../../domain/provider';
import type { Ayah, ProviderCapabilities, ProviderMetadata, QuranFootnote, QuranReference, QuranResult, TranslationDefinition } from '../../domain/models';
import { AppError } from '../../core/errors';
import { MemoryCacheStore, SingleFlight, makeCacheKey, setCacheBestEffort, type CacheStore } from '../../core/cache';
import { normalizeQuranTranslationMetadata } from '../../core/catalog';
import type { HttpClient } from '../../core/http';
import { parseQuranUnlockedMcpAyah, parseQuranUnlockedMcpTranslation, quranUnlockedMcpErrorMessage } from './parser';
import { contiguousRanges, mapWithConcurrency } from '../../core/fetch';
import { QURAN_SURAH_AYAH_COUNTS } from '../../core/quran';

const TRANSLATIONS: TranslationDefinition[] = [
  { id: 'hilali-khan', language: 'en', name: "Interpretation of the Meanings of the Noble Quran", author: 'Muhammad Taqi-ud-Din Al-Hilali and Muhammad Muhsin Khan', providerId: 'quran-unlocked' },
  { id: 'en-khattab', language: 'en', name: 'The Clear Quran', author: 'Mustafa Khattab', providerId: 'quran-unlocked' },
  { id: 'en-saheeh-intl', language: 'en', name: "The Holy Quran (Saheeh International)", author: 'Saheeh International', providerId: 'quran-unlocked' },
  { id: 'en-bridges', language: 'en', name: "Bridges' Translation of the Ten Qira'at of the Noble Quran", author: 'Bridges Translation Center', providerId: 'quran-unlocked' },
  { id: 'en-taqi-usmani', language: 'en', name: "The Meanings of the Noble Quran with Explanatory Notes", author: 'Mufti Taqi Usmani', providerId: 'quran-unlocked' },
  { id: 'en-itani', language: 'en', name: 'Quran in English: Clear and Easy to Read', author: 'Talal Itani', providerId: 'quran-unlocked' },
  { id: 'en-bewley', language: 'en', name: "The Noble Quran: A New Rendering of Its Meaning in English", author: 'Aisha Bewley', providerId: 'quran-unlocked' },
  { id: 'en-study-quran', language: 'en', name: 'The Study Quran: A New Translation and Commentary', author: 'Seyyed Hossein Nasr et al.', providerId: 'quran-unlocked' },
  { id: 'en-ghali', language: 'en', name: "Towards Understanding the Ever-glorious Quran", author: 'Muhammad Mahmud Ghali', providerId: 'quran-unlocked' },
  { id: 'en-ahmedraza', language: 'en', name: 'The Holy Quran', author: 'Ahmed Raza Khan', providerId: 'quran-unlocked' },
  { id: 'en-wahiduddin', language: 'en', name: 'The Quran: Translation and Commentary with Parallel Arabic Text', author: 'Wahiduddin Khan', providerId: 'quran-unlocked' },
  { id: 'en-qaribullah', language: 'en', name: "The Holy Quran", author: 'Hasan Al-Fatih Qaribullah and Ahmad Darwish', providerId: 'quran-unlocked' },
  { id: 'en-busool', language: 'en', name: "The Wise Quran: These Are the Verses of the Wise Book", author: 'Busool', providerId: 'quran-unlocked' },
  { id: 'en-tahir-ul-qadri', language: 'en', name: 'Irfan-ul-Quran', author: 'Tahir-ul-Qadri', providerId: 'quran-unlocked' },
  { id: 'en-rowwad', language: 'en', name: 'Explanation of the Meanings of the Noble Quran', author: 'Rowwad Translation Center', providerId: 'quran-unlocked' },
  { id: 'en-asad', language: 'en', name: "The Message of the Quran", author: 'Muhammad Asad', providerId: 'quran-unlocked' },
  { id: 'en-sarwar', language: 'en', name: "The Holy Quran: The Arabic Text and English Translation", author: 'Muhammad Sarwar', providerId: 'quran-unlocked' },
  { id: 'en-daryabadi', language: 'en', name: 'Tafseer-e-Majidi', author: 'Abdul Majid Daryabadi', providerId: 'quran-unlocked' },
  { id: 'en-shakir', language: 'en', name: "The Quran", author: 'Mohammad Habib Shakir', providerId: 'quran-unlocked' },
  { id: 'en-pickthall', language: 'en', name: 'The Meaning of the Glorious Koran', author: 'Mohammed Marmaduke William Pickthall', providerId: 'quran-unlocked' },
  { id: 'en-qarai', language: 'en', name: "The Quran with an English Paraphrase", author: 'Ali Quli Qarai', providerId: 'quran-unlocked' },
  { id: 'yusuf-ali', language: 'en', name: "The Meaning of the Holy Quran", author: 'Abdullah Yusuf Ali', providerId: 'quran-unlocked' },
];

interface CachedAyah { surahName:string; ayah:Ayah; }

const MCP_ENDPOINT='https://hadithunlocked.com/mcp';
const DEFAULT_TRANSLATION_ID='en-saheeh-intl';
const MCP_HEADERS={Accept:'application/json, text/event-stream','MCP-Protocol-Version':'2025-11-25'};

/**
 * Quran Unlocked adapter. URL construction, request details, and response quirks are
 * deliberately kept here so provider-specific behavior cannot leak into the core.
 */
export class QuranUnlockedProvider implements QuranProvider {
  readonly metadata: ProviderMetadata = { id: 'quran-unlocked', name: 'Quran Unlocked', kind: 'quran', baseUrl: 'https://quran.islamunlocked.com', projectUrl: 'https://quran.islamunlocked.com/quran' };
  readonly capabilities: ProviderCapabilities = { arabicText: true, englishTranslation: true, multipleTranslations: true, collectionListing: false, rangeRetrieval: true, grading: false, metadata: true, directSourceUrls: true, search: false, quranFootnotes: true };
  private readonly cache: CacheStore;
  private readonly rangeLoads = new SingleFlight<QuranResult>();
  constructor(private readonly http: HttpClient, private readonly cacheEnabled: () => boolean = () => true, cacheStore?: CacheStore) { this.cache = cacheStore ?? new MemoryCacheStore(); }
  async listTranslations(_ctx: FetchContext): Promise<TranslationDefinition[]> { return TRANSLATIONS.map(normalizeQuranTranslationMetadata); }

  /** True when the whole surah or every requested ayah is already cached. */
  async isRangeCached(reference: QuranReference, translationId: string): Promise<boolean> {
    if (!this.cacheEnabled()) return false;
    const numbers = Array.from({length: reference.endAyah - reference.startAyah + 1}, (_, index) => reference.startAyah + index);
    const surah = await this.cache.get<QuranResult>(this.surahCacheKey(reference.surah, translationId));
    if (surah?.value && numbers.every(number => surah.value.ayahs.some(ayah => ayah.reference.startAyah === number))) return true;
    for (const number of numbers) {
      const entry = await this.cache.get<CachedAyah>(this.cacheKey(reference.surah, number, translationId));
      if (!entry?.value) return false;
    }
    return true;
  }

  async fetchQuran(reference: QuranReference, translation: TranslationDefinition, ctx: FetchContext): Promise<QuranResult> {
    if(translation.providerId!==this.metadata.id) throw new AppError('Translation belongs to a different provider.','validation');
    const numbers=Array.from({length:reference.endAyah-reference.startAyah+1},(_,i)=>reference.startAyah+i);
    if(this.cacheEnabled()){
      // A whole-surah entry avoids re-reading one cache record per ayah and is
      // written whenever a fetch happens to cover the complete surah.
      const surahEntry=await this.cache.get<QuranResult>(this.surahCacheKey(reference.surah,translation.id));
      if(surahEntry?.value){
        const ayahs=surahEntry.value.ayahs.filter(ayah=>numbers.includes(ayah.reference.startAyah));
        if(ayahs.length===numbers.length) {
          for(const ayah of ayahs) ctx.reportSource?.({kind:'quran',surah:reference.surah,ayah:ayah.reference.startAyah,source:'cache'});
          return this.withReference(surahEntry.value,reference,ayahs);
        }
      }
    }
    const cached=new Map<number,CachedAyah>();
    const sources=new Map<number,'online'|'cache'>();
    if(this.cacheEnabled()){
      const entries=await Promise.all(numbers.map(async number=>({number,entry:await this.cache.get<CachedAyah>(this.cacheKey(reference.surah,number,translation.id))})));
      for(const {number,entry} of entries) if(entry?.value) {
        cached.set(number,structuredClone(entry.value));
        sources.set(number,'cache');
      }
    }
    const missing=numbers.filter(number=>!cached.has(number));
    if(missing.length){
      const ranges=contiguousRanges(missing);
      const fetched=await mapWithConcurrency(ranges,4,range=>this.fetchRange(reference.surah,range.start,range.end,translation,ctx));
      const writes:Promise<void>[]=[];
      for(const result of fetched){
        for(const ayah of result.ayahs){
          const value={surahName:result.surahName,ayah};
          cached.set(ayah.reference.startAyah,value);
          sources.set(ayah.reference.startAyah,'online');
          if(this.cacheEnabled()) writes.push(setCacheBestEffort(this.cache,{version:1,key:this.cacheKey(reference.surah,ayah.reference.startAyah,translation.id),storedAt:Date.now(),value}));
        }
      }
      await Promise.all(writes);
      if(this.cacheEnabled() && this.coversWholeSurah(reference)){
        const surahAyahs=numbers.map(number=>cached.get(number)?.ayah).filter((ayah):ayah is Ayah=>Boolean(ayah));
        const surahResult:QuranResult={kind:'quran',reference,surahName:cached.get(1)?.surahName??`Surah ${reference.surah}`,ayahs:surahAyahs,source:{providerId:this.metadata.id,providerName:this.metadata.name,sourceUrl:this.makeSourceUrl(reference,translation.id),retrievedAt:new Date().toISOString(),translationId:translation.id,translationName:translation.name}};
        await setCacheBestEffort(this.cache,{version:1,key:this.surahCacheKey(reference.surah,translation.id),storedAt:Date.now(),value:surahResult});
      }
    }
    const ayahs=numbers.map(number=>cached.get(number)?.ayah).filter((ayah):ayah is Ayah=>Boolean(ayah));
    if(ayahs.length!==numbers.length) throw new AppError('No Quran text was found for the selected reference.','parse');
    for(const ayah of ayahs) ctx.reportSource?.({kind:'quran',surah:reference.surah,ayah:ayah.reference.startAyah,source:sources.get(ayah.reference.startAyah)??'online'});
    const first=cached.get(reference.startAyah);
    return {kind:'quran',reference,surahName:first?.surahName??`Surah ${reference.surah}`,ayahs,source:{providerId:this.metadata.id,providerName:this.metadata.name,sourceUrl:this.makeSourceUrl(reference,translation.id),retrievedAt:new Date().toISOString(),translationId:translation.id,translationName:translation.name}};
  }

  private withReference(result:QuranResult,reference:QuranReference,ayahs:Ayah[]):QuranResult{
    // Cached results are shared in-process; clone the ayahs so a caller cannot
    // mutate a value another fetch will read.
    return {...result,reference,ayahs:ayahs.map(ayah=>structuredClone(ayah))};
  }

  private coversWholeSurah(reference:QuranReference):boolean{
    const total=QURAN_SURAH_AYAH_COUNTS[reference.surah-1];
    return Boolean(total)&&reference.startAyah===1&&reference.endAyah===total;
  }

  private cacheKey(surah:number,ayah:number,translation:string):string{return makeCacheKey({provider:this.metadata.id,surah,ayah,translation});}

  private surahCacheKey(surah:number,translation:string):string{return makeCacheKey({provider:this.metadata.id,surah,translation,scope:'surah'});}

  private makeSourceUrl(reference:QuranReference,translationId:string):string{
    const routeId=translationId==='hilali-khan' ? 'en-hilali-khan' : translationId;
    return `${this.metadata.baseUrl}/quran/${routeId}/quran:${reference.surah}:${reference.startAyah}${reference.endAyah>reference.startAyah?`-${reference.endAyah}`:''}`;
  }

  private translationAlias(id:string):string{return id==='hilali-khan' ? 'en-hilali-khan' : id;}

  /**
   * Call one Quran Unlocked MCP tool. The site's legacy `?json` route now serves
   * its HTML reader, so the documented MCP endpoint is the supported machine
   * interface (the same interface Hadith Unlocked already uses).
   */
  private async callMcp(name:string,args:Record<string,unknown>,ctx:FetchContext):Promise<unknown>{
    if(!this.http.postJson) throw new AppError('Quran Unlocked now requires a JSON-RPC request, which this client cannot send.','network');
    let response;
    try{
      response=await this.http.postJson<unknown>(MCP_ENDPOINT,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}},ctx.signal,{headers:MCP_HEADERS});
    }catch(error){
      if(error instanceof AppError && error.kind==='parse'){
        throw new AppError('Quran Unlocked returned an unexpected response instead of Quran data. The provider may be temporarily unavailable; try another Quran provider.','parse',error.status,{cause:error});
      }
      throw error;
    }
    const message=quranUnlockedMcpErrorMessage(response.json);
    if(message) throw new AppError(message,'parse',response.status);
    return response.json;
  }

  private async requestAyah(surah:number,ayah:number,translation:TranslationDefinition,ctx:FetchContext):Promise<{arabic?:string;text?:string;footnotes:QuranFootnote[];surahName?:string}>{
    const payload=await this.callMcp('lookup_quran_ayah',{surah,ayah},ctx);
    const record=parseQuranUnlockedMcpAyah(payload,surah);
    if(!record||(!record.arabic&&!record.english)) throw new AppError(`Quran ${surah}:${ayah} was not found in Quran Unlocked.`,'parse');
    const base={...(record.arabic?{arabic:record.arabic}:{}),...(record.surahName?{surahName:record.surahName}:{})};
    if(this.translationAlias(translation.id)===DEFAULT_TRANSLATION_ID){
      return {...base,...(record.english?{text:record.english}:{}),footnotes:record.footnotes};
    }
    const translationPayload=await this.callMcp('lookup_quran_translation',{translation:this.translationAlias(translation.id),surah,ayah},ctx);
    const parsed=parseQuranUnlockedMcpTranslation(translationPayload,surah,ayah);
    if(!parsed?.text) throw new AppError(`The selected translation was not found for Quran ${surah}:${ayah}.`,'parse');
    return {...base,text:parsed.text,footnotes:parsed.footnotes};
  }

  private fetchRange(surah:number,startAyah:number,endAyah:number,translation:TranslationDefinition,ctx:FetchContext):Promise<QuranResult>{
    const sourceReference:QuranReference={kind:'quran',surah,startAyah,endAyah};
    const sourceUrl=this.makeSourceUrl(sourceReference,translation.id);
    const key=`${sourceUrl}#mcp`;
    return this.rangeLoads.run(key, async()=>{
      const numbers=Array.from({length:endAyah-startAyah+1},(_,index)=>startAyah+index);
      const records=await mapWithConcurrency(numbers,4,number=>this.requestAyah(surah,number,translation,ctx));
      const ayahs:Ayah[]=[];
      let surahName=`Surah ${surah}`;
      for(let index=0;index<numbers.length;index++){
        const number=numbers[index]!;
        const record=records[index]!;
        if(record.surahName) surahName=record.surahName;
        const ayah:Ayah={reference:{kind:'quran',surah,startAyah:number,endAyah:number}};
        if(record.arabic) ayah.arabic=record.arabic;
        if(record.text) ayah.translation={id:translation.id,language:translation.language,name:translation.name,text:record.text,providerId:translation.providerId};
        if(record.footnotes.length) ayah.footnotes=record.footnotes;
        if(ayah.arabic||ayah.translation) ayahs.push(ayah);
      }
      if(!ayahs.length) throw new AppError('No Quran text was found for the selected reference.','parse');
      return {kind:'quran',reference:sourceReference,surahName,ayahs,source:{providerId:this.metadata.id,providerName:this.metadata.name,sourceUrl,retrievedAt:new Date().toISOString(),translationId:translation.id,translationName:translation.name}};
    });
  }

  async healthCheck(ctx: FetchContext): Promise<ProviderHealth> {
    const started = performance.now();
    // Probe one compact MCP ayah response: the old ?json route now returns HTML.
    try {
      const payload=await this.callMcp('lookup_quran_ayah',{surah:1,ayah:1},ctx);
      const record=parseQuranUnlockedMcpAyah(payload,1);
      if(!record?.arabic&&!record?.english) throw new AppError('Quran Unlocked health probe returned no text.','parse');
      return { providerId: this.metadata.id, ok: true, status: 200, latencyMs: Math.round(performance.now() - started) };
    }
    catch (e) { const err = e as AppError; return { providerId: this.metadata.id, ok: false, status: err.status, latencyMs: Math.round(performance.now() - started), errorKind: ['network','http','timeout','parse','unknown'].includes(err.kind) ? err.kind as 'network'|'http'|'timeout'|'parse'|'unknown' : 'unknown', message: err.userMessage }; }
  }
}
