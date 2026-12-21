import assert from 'node:assert/strict';
import test from 'node:test';
import type { HttpClient } from '../../core/http.js';
import { AppError } from '../../core/errors.js';
import { HadithApiProvider } from '../../providers/hadith-api/provider.js';

const signal=():AbortSignal=>new AbortController().signal;
const translation={id:'eng',language:'en',name:'English',providerId:'hadith-api'};

function packageSizeError():AppError {
  const error=new AppError('HTTP Code 403 from jsDelivr (https://cdn.jsdelivr.net/x).','http',403);
  error.responseBody='Package size exceeded the configured limit of 150 MB.';
  return error;
}

test('hadith-api retries jsDelivr package-size failures through GitHub raw',async()=>{
  const calls:string[]=[];
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string)=>{
      calls.push(url);
      if(url.includes('cdn.jsdelivr.net') && url.includes('/eng-bukhari/1.min.json')) throw packageSizeError();
      if(url==='https://github.com/fawazahmed0/hadith-api/raw/1/editions/eng-bukhari/1.min.json'){
        return {status:200,json:{hadiths:[{hadithnumber:1,text:'EN'}]},headers:{}} as {status:number;json:T;headers:Record<string,string>};
      }
      if(url.includes('/ara-bukhari/1.min.json')){
        return {status:200,json:{hadiths:[{hadithnumber:1,text:'AR'}]},headers:{}} as {status:number;json:T;headers:Record<string,string>};
      }
      throw new Error(`unexpected URL: ${url}`);
    },
  };
  const provider=new HadithApiProvider(http,()=>false);
  const result=await provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},translation,{signal:signal()});
  assert.equal(result.arabic,'AR');
  assert.equal(result.english,'EN');
  assert.ok(calls.includes('https://github.com/fawazahmed0/hadith-api/raw/1/editions/eng-bukhari/1.min.json'));
  assert.equal(calls.some(url=>url.includes('/eng-bukhari/1.min.json') && url.includes('cdn.jsdelivr.net')),true);
});

test('hadith-api does not mirror a normal 403',async()=>{
  const calls:string[]=[];
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string)=>{
      calls.push(url);
      if(url.includes('/eng-bukhari/1.min.json')) throw new AppError('HTTP Code 403 from jsDelivr.','http',403);
      return {status:200,json:{hadiths:[{hadithnumber:1,text:'AR'}]},headers:{}} as {status:number;json:T;headers:Record<string,string>};
    },
  };
  const provider=new HadithApiProvider(http,()=>false);
  await assert.rejects(
    () => provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},translation,{signal:signal()}),
    (error:unknown)=>error instanceof AppError && error.kind==='http' && error.status===403,
  );
  assert.equal(calls.some(url=>url.startsWith('https://github.com/fawazahmed0/')),false);
});

test('hadith-api reports a size-limit failure without the raw jsDelivr error',async()=>{
  const http:HttpClient={
    getText:async()=>({status:200,text:'',headers:{}}),
    getJson:async<T>(url:string)=>{
      if(url.includes('/eng-bukhari/')) {
        if(url.includes('cdn.jsdelivr.net')) throw packageSizeError();
        throw new AppError('HTTP Code 404 from GitHub.','http',404);
      }
      return {status:200,json:{hadiths:[{hadithnumber:1,text:'AR'}]},headers:{}} as {status:number;json:T;headers:Record<string,string>};
    },
  };
  const provider=new HadithApiProvider(http,()=>false);
  await assert.rejects(
    () => provider.fetchHadith({kind:'hadith',collectionId:'bukhari',hadithNumber:1},translation,{signal:signal()}),
    (error:unknown)=>{
      assert.ok(error instanceof AppError);
      assert.equal(error.kind,'http');
      assert.equal(error.status,403);
      assert.match(error.userMessage,/150 MB package limit/u);
      assert.match(error.userMessage,/choose an offline database/iu);
      assert.match(error.userMessage,/switch provider/iu);
      assert.doesNotMatch(error.userMessage,/HTTP Code 403 from jsDelivr/u);
      return true;
    },
  );
});
