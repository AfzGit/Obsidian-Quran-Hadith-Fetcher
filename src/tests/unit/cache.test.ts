/**
 * Cache regression tests protect the generic cache primitives used by every provider.
 *
 * Keep tests focused on externally useful guarantees: bounded runtime memory,
 * duplicate-request suppression, and the fact that cache failures never become
 * fetch failures when a provider has already obtained valid source data.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { MemoryCacheStore, SingleFlight, setCacheBestEffort, makeCacheKey, ProviderFairCacheStore, type CacheStore } from '../../core/cache.js';
import type { CacheEntry } from '../../domain/models.js';

function entry(key:string,value:string):CacheEntry<string>{
  return {version:1,key,storedAt:Date.now(),value};
}

test('MemoryCacheStore evicts the least recently used entry when full',async()=>{
  const cache=new MemoryCacheStore(2);
  await cache.set(entry('a','A'));
  await cache.set(entry('b','B'));
  await cache.get<string>('a'); // A becomes most recently used.
  await cache.set(entry('c','C'));
  assert.equal(await cache.get<string>('a') !== null,true);
  assert.equal(await cache.get<string>('b'),null);
  assert.equal(await cache.get<string>('c') !== null,true);
  assert.equal(cache.size,2);
});

test('MemoryCacheStore never exceeds its configured bound',async()=>{
  const cache=new MemoryCacheStore(3);
  for(let i=0;i<20;i++) await cache.set(entry(`key-${i}`,String(i)));
  assert.equal(cache.size,3);
});

test('SingleFlight shares one in-flight operation among concurrent callers',async()=>{
  const flight=new SingleFlight<string>();
  let executions=0;
  const task=async()=>{
    executions++;
    await new Promise(resolve=>setTimeout(resolve,10));
    return 'value';
  };
  const results=await Promise.all([
    flight.run('same',task),
    flight.run('same',task),
    flight.run('same',task),
  ]);
  assert.deepEqual(results,['value','value','value']);
  assert.equal(executions,1);
  assert.equal(flight.size,0);
});

test('SingleFlight removes a rejected task so a later attempt can retry',async()=>{
  const flight=new SingleFlight<number>();
  let attempts=0;
  await assert.rejects(flight.run('retry',async()=>{attempts++;throw new Error('first failure');}));
  const value=await flight.run('retry',async()=>{attempts++;return 42;});
  assert.equal(value,42);
  assert.equal(attempts,2);
  assert.equal(flight.size,0);
});

test('cache write failures can be isolated without changing CacheStore semantics',async()=>{
  class FailingCache implements CacheStore {
    async get<T>():Promise<CacheEntry<T>|null>{return null;}
    async set():Promise<void>{throw new Error('disk full');}
    async delete():Promise<void>{}
    async clear():Promise<void>{}
  }
  const cache=new FailingCache();
  await setCacheBestEffort(cache,entry('x','X'));
  // The helper swallows the storage failure, allowing the already-fetched value
  // to be returned to the user. The underlying CacheStore contract remains strict.
  assert.equal(typeof cache.set,'function');
});

test('shared provider cache keeps identical lookups isolated by provider',async()=>{
  const cache=new ProviderFairCacheStore();
  const a=makeCacheKey({provider:'hadith-unlocked',collection:'bukhari',hadith:1,translation:'en'});
  const b=makeCacheKey({provider:'hadith-api',collection:'bukhari',hadith:1,translation:'en'});
  await cache.set(entry(a,'HU'));
  await cache.set(entry(b,'API'));
  assert.equal((await cache.get<string>(a))?.value,'HU');
  assert.equal((await cache.get<string>(b))?.value,'API');
  assert.equal(cache.size,2);
});

test('shared provider cache caps each provider without evicting quiet providers',async()=>{
  const cache=new ProviderFairCacheStore({maxEntries:100,maxPerProvider:2});
  for(let i=0;i<3;i++) await cache.set(entry(makeCacheKey({provider:'busy',n:i}),`busy-${i}`));
  for(let i=0;i<2;i++) await cache.set(entry(makeCacheKey({provider:'quiet',n:i}),`quiet-${i}`));
  assert.equal(await cache.get<string>(makeCacheKey({provider:'busy',n:0})),null);
  assert.equal((await cache.get<string>(makeCacheKey({provider:'busy',n:2})))?.value,'busy-2');
  assert.equal((await cache.get<string>(makeCacheKey({provider:'quiet',n:0})))?.value,'quiet-0');
  assert.equal((await cache.get<string>(makeCacheKey({provider:'quiet',n:1})))?.value,'quiet-1');
  assert.equal(cache.size,4);
});

test('shared provider cache keeps the global entry bound',async()=>{
  const cache=new ProviderFairCacheStore({maxEntries:3,maxPerProvider:3});
  for(let i=0;i<2;i++) await cache.set(entry(makeCacheKey({provider:'a',n:i}),`a-${i}`));
  for(let i=0;i<2;i++) await cache.set(entry(makeCacheKey({provider:'b',n:i}),`b-${i}`));
  assert.equal(cache.size,3);
  assert.equal(await cache.get<string>(makeCacheKey({provider:'a',n:0})),null);
});

test('shared provider cache touches entries on read for LRU ordering',async()=>{
  const cache=new ProviderFairCacheStore({maxEntries:10,maxPerProvider:2});
  const first=makeCacheKey({provider:'a',n:1});
  await cache.set(entry(first,'one'));
  await cache.set(entry(makeCacheKey({provider:'a',n:2}),'two'));
  await cache.get<string>(first);
  await cache.set(entry(makeCacheKey({provider:'a',n:3}),'three'));
  assert.equal((await cache.get<string>(first))?.value,'one');
  assert.equal(await cache.get<string>(makeCacheKey({provider:'a',n:2})),null);
});

test('shared provider cache survives encoded provider ids and missing provider segments',async()=>{
  const cache=new ProviderFairCacheStore({maxEntries:10,maxPerProvider:2});
  const encoded=makeCacheKey({provider:'weird & provider',n:1});
  await cache.set(entry(encoded,'encoded'));
  await cache.set(entry('plain-key','plain'));
  assert.equal((await cache.get<string>(encoded))?.value,'encoded');
  assert.equal((await cache.get<string>('plain-key'))?.value,'plain');
});

test('shared provider cache treats non-finite bounds as finite defaults',async()=>{
  const cache=new ProviderFairCacheStore({maxEntries:Number.NaN,maxPerProvider:Number.POSITIVE_INFINITY});
  await cache.set(entry(makeCacheKey({provider:'p',n:0}),'zero'));
  for(let i=1;i<70;i++) await cache.set(entry(makeCacheKey({provider:'p',n:i}),`v-${i}`));
  assert.ok(cache.size<=64);
  assert.equal(await cache.get<string>(makeCacheKey({provider:'p',n:0})),null);
  const infiniteGlobal=new ProviderFairCacheStore({maxEntries:Number.POSITIVE_INFINITY,maxPerProvider:1000});
  for(let i=0;i<520;i++) await infiniteGlobal.set(entry(makeCacheKey({provider:`p${i}`,n:i}),String(i)));
  assert.equal(infiniteGlobal.size,512);
});

test('SingleFlight.runWithSignal shares one task but races each caller signal independently',async()=>{
  const flight=new SingleFlight<string>();
  let executions=0;
  let sharedSignal:AbortSignal|undefined;
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const firstController=new AbortController();
  const secondController=new AbortController();
  const task=async(signal:AbortSignal)=>{
    executions++;
    sharedSignal=signal;
    await gate;
    return 'shared';
  };
  const first=flight.runWithSignal('same',firstController.signal,task);
  const second=flight.runWithSignal('same',secondController.signal,task);
  assert.equal(executions,0);
  firstController.abort();
  await assert.rejects(()=>first,(error:unknown)=>error instanceof Error&&(error as {kind?:string}).kind==='cancelled');
  assert.equal(sharedSignal?.aborted,false);
  assert.equal(flight.size,1);
  release();
  assert.equal(await second,'shared');
  assert.equal(executions,1);
  assert.equal(flight.size,0);
  assert.notEqual(sharedSignal,firstController.signal);
  assert.notEqual(sharedSignal,secondController.signal);
});

test('SingleFlight.runWithSignal aborts the shared task and clears pending when the last waiter aborts',async()=>{
  const flight=new SingleFlight<string>();
  let executions=0;
  let sharedSignal:AbortSignal|undefined;
  const controllers=[new AbortController(),new AbortController()];
  const task=async(signal:AbortSignal)=>{
    executions++;
    sharedSignal=signal;
    return new Promise<string>((_resolve,reject)=>{
      signal.addEventListener('abort',()=>reject(new Error('task aborted')),{once:true});
    });
  };
  const first=flight.runWithSignal('key',controllers[0]!.signal,task);
  const second=flight.runWithSignal('key',controllers[1]!.signal,task);
  controllers[0]!.abort();
  await assert.rejects(()=>first);
  assert.equal(sharedSignal?.aborted,false);
  controllers[1]!.abort();
  await assert.rejects(()=>second);
  assert.equal(sharedSignal?.aborted,true);
  assert.equal(flight.size,0);
  const retry=await flight.runWithSignal('key',new AbortController().signal,async()=>{executions++;return 'fresh';});
  assert.equal(retry,'fresh');
  assert.equal(executions,2);
});

test('SingleFlight.runWithSignal rejects an already-aborted signal without starting the task',async()=>{
  const flight=new SingleFlight<number>();
  const controller=new AbortController();
  controller.abort();
  let executions=0;
  await assert.rejects(
    ()=>flight.runWithSignal('key',controller.signal,async()=>{executions++;return 1;}),
    (error:unknown)=>error instanceof Error&&(error as {kind?:string}).kind==='cancelled',
  );
  assert.equal(executions,0);
  assert.equal(flight.size,0);
});

test('SingleFlight.run still returns the same promise and coexists with runWithSignal',async()=>{
  const flight=new SingleFlight<string>();
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  let executions=0;
  const first=flight.run('key',async()=>{executions++;await gate;return 'value';});
  const second=flight.run('key',async()=>{executions++;return 'other';});
  assert.equal(first,second);
  const controller=new AbortController();
  const queued=flight.runWithSignal('key',controller.signal,async()=>{executions++;return 'other';});
  controller.abort();
  await assert.rejects(()=>queued);
  release();
  assert.equal(await first,'value');
  assert.equal(executions,1);
  assert.equal(flight.size,0);
});
