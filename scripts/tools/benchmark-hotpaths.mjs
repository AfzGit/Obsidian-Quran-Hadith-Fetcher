#!/usr/bin/env node
/*
 * Deterministic microbenchmarks for provider-neutral hot paths.
 *
 * Requires compiled test sources in dist-test/ (`npm test` or `npm run benchmark` compiles them).
 * Usage: node scripts/tools/benchmark-hotpaths.mjs [--json] [--iterations N]
 */
import { performance } from 'node:perf_hooks';
import { scanSelectedReferences } from '../../dist-test/parsing/selection-references.js';
import { quickLensSpansForLine } from '../../dist-test/core/quick-lens.js';
import { normalizeBlessing, applyEnglishReplacements, DEFAULT_REPLACEMENT_RULES } from '../../dist-test/core/normalization.js';
import { parseHadithReferences } from '../../dist-test/parsing/references.js';
import { formatHadith } from '../../dist-test/core/formatting.js';

const json = process.argv.includes('--json');
const iterationArg = process.argv.indexOf('--iterations');
const scale = iterationArg >= 0 ? Math.max(1, Number(process.argv[iterationArg + 1]) || 1) : 1;

const collections = [
  { id: 'bukhari', name: 'Sahih Al-Bukhari', providerId: 'benchmark' },
  { id: 'muslim', name: 'Sahih Muslim', providerId: 'benchmark' },
];
const words = Array.from({ length: 400 }, (_, index) => index % 10 === 0 ? 'bukhari:1' : index % 7 === 0 ? 'note: something' : 'word');
const longLine = words.join(' ');
const referenceText = 'This is a long paragraph with many words and bukhari:1 reference and Quran 2:255 and more text repeated '.repeat(20);
const prose = 'The Prophet (peace be upon him) said, may Allah bless him and grant him peace. '.repeat(20);
const ruleText = 'The Lord said to the Apostle about the Verse. '.repeat(20);
const hadith = {
  kind: 'hadith', reference: { kind: 'hadith', collectionId: 'bukhari', hadithNumber: 1 }, collectionName: 'Sahih Al-Bukhari',
  arabic: 'AR '.repeat(100), english: 'EN '.repeat(100), grades: [],
  source: { providerId: 'benchmark', providerName: 'Benchmark', sourceUrl: 'https://example.test', retrievedAt: '' },
};
const formatting = {
  callout: 'quote', entirePrefix: '', entireSuffix: '', linePrefix: '> ', lineSuffix: '', contentPrefix: '', showLink: true,
  traditionalHadithTerms: true, arabicAyahNumbers: false, codeSyntaxMode: 'none', quranAyahOpen: '{', quranAyahClose: '}',
  quranAyahStyle: 'curly', footnoteCallout: 'note', footnoteCustomCalloutType: '', tafsirCallout: 'abstract', tafsirCustomCalloutType: '', customCalloutType: '',
};
const options = {
  arabic: true, english: true, grading: true, link: true, quranRangeBase: 'line-by-line', quranLineByLineAlternate: false,
  quranLineByLineNumbering: false, quranMergeMushafLike: false, quranMergeNumbering: 'both', quranTableNumbering: 'off',
  quranFootnotes: false, tafsir: false, hadithSeparateIsnad: true, debugText: false,
};

const cases = [
  { name: 'scan long line (uncached)', iterations: 500, run: index => scanSelectedReferences(`${longLine} ${index}`, collections) },
  { name: 'quick lens long line (uncached)', iterations: 500, run: index => quickLensSpansForLine(`${longLine} ${index}`, collections) },
  { name: 'scan reference paragraph (cached)', iterations: 1000, run: () => scanSelectedReferences(referenceText, collections) },
  { name: 'quick lens reference paragraph (cached)', iterations: 1000, run: () => quickLensSpansForLine(referenceText, collections) },
  { name: 'normalize blessing prose', iterations: 500, run: () => normalizeBlessing(prose) },
  { name: 'apply replacement rules', iterations: 1000, run: () => applyEnglishReplacements(ruleText, DEFAULT_REPLACEMENT_RULES) },
  { name: 'parse hadith references', iterations: 5000, run: () => parseHadithReferences('bukhari:1,2,3,4-10,muslim:1a,2b,3') },
  { name: 'format hadith', iterations: 5000, run: () => formatHadith(hadith, formatting, options) },
];

const results = [];
for (let caseIndex = 0; caseIndex < cases.length; caseIndex++) {
  const item = cases[caseIndex];
  const iterations = Math.max(1, Math.round(item.iterations * scale));
  const base = 10_000_000 * (caseIndex + 1);
  for (let warmup = 0; warmup < Math.min(100, iterations); warmup++) item.run(base + warmup);
  const started = performance.now();
  for (let index = 0; index < iterations; index++) item.run(base + 100_000 + index);
  const elapsedMs = performance.now() - started;
  results.push({ name: item.name, iterations, totalMs: Number(elapsedMs.toFixed(3)), microsecondsPerOp: Number((elapsedMs / iterations * 1000).toFixed(3)) });
}

if (json) console.log(JSON.stringify({ node: process.version, results }, null, 2));
else {
  console.log(`Node ${process.version}`);
  for (const item of results) console.log(`${item.name.padEnd(32)} ${String(item.microsecondsPerOp).padStart(9)} µs/op  (${item.iterations} ops in ${item.totalMs}ms)`);
}
