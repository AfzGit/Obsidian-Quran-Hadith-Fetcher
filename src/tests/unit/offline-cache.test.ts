import assert from 'node:assert/strict';
import test from 'node:test';
import { OfflineDatabaseMemoryCache } from '../../core/offline-cache.js';

test('offline cache reuses parsed manifests and parts until invalidated',()=>{
  const cache=new OfflineDatabaseMemoryCache({maxBytes:1024,maxParts:4});
  cache.setManifest('hadith-json:bukhari',{installedAt:1,sizeBytes:100},'1:100');

  const first=cache.getManifest<{installedAt:number}>('hadith-json:bukhari');
  assert.deepEqual(first,{manifest:{installedAt:1,sizeBytes:100},revision:'1:100'});
  assert.equal(cache.getManifest('hadith-json:bukhari')?.revision,'1:100');

  const book={hadiths:[{id:1}]};
  cache.setPart('hadith-json:bukhari','book','1:100',book,100);
  assert.equal(cache.getPart('hadith-json:bukhari','book','1:100'),book);
  assert.equal(cache.bytes,100);
  assert.equal(cache.partCount,1);

  // An install replaces the manifest revision and invalidates that database only.
  cache.setManifest('hadith-json:muslim',{installedAt:2,sizeBytes:50},'2:50');
  cache.invalidate('hadith-json:bukhari');
  assert.equal(cache.getManifest('hadith-json:bukhari'),undefined);
  assert.equal(cache.getPart('hadith-json:bukhari','book','1:100'),undefined);
  assert.equal(cache.getManifest('hadith-json:muslim')?.revision,'2:50');
  assert.equal(cache.bytes,0);
});

test('offline cache treats a changed revision as a miss and drops stale data',()=>{
  const cache=new OfflineDatabaseMemoryCache({maxBytes:1024});
  cache.setPart('quran-api:arabic','arabic','1:100',{text:'old'},100);
  assert.equal(cache.getPart('quran-api:arabic','arabic','2:100'),undefined);
  assert.equal(cache.partCount,0);
  assert.equal(cache.bytes,0);
  cache.setPart('quran-api:arabic','arabic','2:100',{text:'new'},100);
  assert.deepEqual(cache.getPart('quran-api:arabic','arabic','2:100'),{text:'new'});
});

test('offline cache clear removes manifests and parts',()=>{
  const cache=new OfflineDatabaseMemoryCache({maxBytes:1024});
  cache.setManifest('sunnahcom:bukhari',{},'1:10');
  cache.setPart('sunnahcom:bukhari','book','1:10',[1,2,3],10);
  cache.clear();
  assert.equal(cache.manifestCount,0);
  assert.equal(cache.partCount,0);
  assert.equal(cache.bytes,0);
});

test('offline cache evicts the least recently used part when the byte budget is exceeded',()=>{
  const cache=new OfflineDatabaseMemoryCache({maxBytes:250,maxParts:10});
  cache.setPart('a','book','r',['A'],100);
  cache.setPart('b','book','r',['B'],100);
  // Touch A so B becomes the least recently used entry.
  assert.deepEqual(cache.getPart('a','book','r'),['A']);
  cache.setPart('c','book','r',['C'],100);
  assert.equal(cache.getPart('b','book','r'),undefined);
  assert.deepEqual(cache.getPart('a','book','r'),['A']);
  assert.deepEqual(cache.getPart('c','book','r'),['C']);
  assert.equal(cache.bytes,200);
});

test('offline cache never exceeds its configured entry bound',()=>{
  const cache=new OfflineDatabaseMemoryCache({maxBytes:10_000,maxParts:3});
  for(let i=0;i<10;i++) cache.setPart(`db-${i}`,'book','r',[i],1);
  assert.equal(cache.partCount,3);
  assert.deepEqual(cache.getPart('db-9','book','r'),[9]);
  assert.equal(cache.getPart('db-0','book','r'),undefined);
});

test('offline cache rejects a part larger than the whole budget',()=>{
  const cache=new OfflineDatabaseMemoryCache({maxBytes:100});
  cache.setPart('big','book','r',['huge'],101);
  assert.equal(cache.partCount,0);
  assert.equal(cache.getPart('big','book','r'),undefined);
});

test('offline cache bounds the manifest index independently of part data',()=>{
  const cache=new OfflineDatabaseMemoryCache({maxBytes:1000,maxManifests:2});
  cache.setManifest('a',{},'1');
  cache.setManifest('b',{},'1');
  cache.setManifest('c',{},'1');
  assert.equal(cache.manifestCount,2);
  assert.equal(cache.getManifest('a'),undefined);
  assert.equal(cache.getManifest('c')?.revision,'1');
});
