import assert from 'node:assert/strict';
import test from 'node:test';
import { formatHealthReport, healthErrorCode } from '../../core/health.js';

test('provider health report lists each failed provider with its code',()=>{
  const report=formatHealthReport([
    {providerId:'alquran-cloud',providerName:'Al Quran Cloud',ok:true},
    {providerId:'hadith-api',providerName:'hadith-api',ok:false,status:503,errorKind:'http',message:'Service unavailable'},
    {providerId:'quranpedia',ok:false,errorKind:'network',message:'Network failed'},
  ]);
  assert.match(report,/2 of 3 providers failed:/u);
  assert.match(report,/hadith-api: HTTP 503 — Service unavailable/u);
  assert.match(report,/quranpedia: network — Network failed/u);
});

test('provider health report handles an all-clear result',()=>{
  assert.equal(
    formatHealthReport([
      {providerId:'one',ok:true},
      {providerId:'two',ok:true},
    ]),
    'All 2 providers are reachable.',
  );
});

test('provider health code prefers HTTP status and falls back to the error kind',()=>{
  assert.equal(healthErrorCode({providerId:'a',ok:false,status:404,errorKind:'http'}),'HTTP 404');
  assert.equal(healthErrorCode({providerId:'a',ok:false,errorKind:'timeout'}),'timeout');
  assert.equal(healthErrorCode({providerId:'a',ok:false}),'unknown');
});
