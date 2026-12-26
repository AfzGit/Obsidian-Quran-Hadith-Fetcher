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
