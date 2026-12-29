import assert from 'node:assert/strict';
import test from 'node:test';
import type { CollectionDefinition, HadithReference, QuranReference } from '../../domain/models';
import { SURAH_ARABIC_NAMES, SURAH_NAMES } from '../../core/quran';
import { createHadithCollectionMatcher, normalizeAliasKey } from '../../core/catalog';
import {
  aliasConflictLabels,
  aliasMatchesTestWord,
  buildReferenceAliasIndex,
  compileAliasRegex,
  formatAliasList,
  getDefaultReferenceMatcherConfig,
  normalizeReferenceMatcherConfig,
  parseAliasesInput,
  parseReferenceMatcherJson,
  regexConflictLabels,
  regexMatchesSurahToken,
  regexPatternError,
  resetReferenceMatcherKind,
  referenceMatcherEntries,
  restoreReferenceMatcherConfig,
  serializeReferenceMatcherJson,
  withReferenceEntryAliases,
  type ReferenceMatcherConfig,
} from '../../core/reference-matcher';
import { createSurahMatcher } from '../../core/surah-matcher';
import { scanSelectedReferences } from '../../parsing/selection-references';
import { migrateSettings } from '../../settings/model';

const collection = (id: string, name: string): CollectionDefinition => ({ id, name, providerId: 'test' });
const TEST_COLLECTIONS: readonly CollectionDefinition[] = [
  collection('bukhari', 'Sahih Al-Bukhari'),
  collection('muslim', 'Sahih Muslim'),
  collection('nasai', "Sunan An-Nasa'i"),
  collection('abudawud', 'Sunan Abi Dawud'),
  collection('malik', 'Muwatta Malik'),
  collection('nawawi40', 'The Forty Hadith of Imam Nawawi'),
  collection('riyadussalihin', 'Riyad As-Salihin'),
  collection('bulugh_almaram', 'Bulugh Al-Maram'),
  collection('shuab', 'Shuab al-Iman'),
];

const q = (surah: number, startAyah: number, endAyah = startAyah): QuranReference =>
  ({ kind: 'quran', surah, startAyah, endAyah });
const h = (collectionId: string, hadithNumber: number): HadithReference =>
  ({ kind: 'hadith', collectionId, hadithNumber });
const refsOf = (text: string, collections: readonly CollectionDefinition[] = TEST_COLLECTIONS, config?: ReferenceMatcherConfig) =>
  scanSelectedReferences(text, collections, config).flatMap(token => token.references);
const soleRef = (text: string, collections: readonly CollectionDefinition[] = TEST_COLLECTIONS, config?: ReferenceMatcherConfig) => {
  const refs = refsOf(text, collections, config);
  assert.ok(refs.length <= 1, `expected at most one reference for ${text}, got ${refs.length}`);
  return refs[0] ?? null;
};

test('reference matching preserves the bqr/bkr distinction and reference numbers', () => {
  assert.deepEqual(soleRef('bqr:1'), q(2, 1));
  assert.deepEqual(soleRef('bqr:255'), q(2, 255));
  assert.deepEqual(soleRef('bkr:1'), h('bukhari', 1));
  assert.deepEqual(soleRef('bkr:255'), h('bukhari', 255));
  assert.deepEqual(soleRef('nisa:1-2'), q(4, 1, 2));
});

test('default matcher alias table supports vowel-free shorthand and rejects unlisted roots', () => {
  assert.deepEqual(soleRef('anbya:1'), q(21, 1));
  assert.deepEqual(soleRef('anbiya:1'), q(21, 1));
  assert.deepEqual(soleRef('fthh:1'), q(1, 1));
  assert.deepEqual(soleRef('mdh:1'), q(5, 1));
  assert.deepEqual(soleRef('ns:1'), null);
  assert.deepEqual(soleRef('ddh:1'), null);
});

test('reference matching resolves the accepted Latin Surah and Hadith aliases', () => {
  const cases: readonly [string, QuranReference | HadithReference | null][] = [
    ['ns:1', null],
    ['nis:1', q(4, 1)],
    ['nisa:1', q(4, 1)],
    ['nas:1', q(114, 1)],
    ['naas:1', q(114, 1)],
    ['nsi:1', h('nasai', 1)],
    ['nh:1', null],
    ['nuh:1', q(71, 1)],
    ['nooh:1', q(71, 1)],
    ['nawawi:1', h('nawawi40', 1)],
    ['rd:1', null],
    ['rad:1', q(13, 1)],
    ['riyadassalihin:1', h('riyadussalihin', 1)],
    ['rydslhn:1', h('riyadussalihin', 1)],
    ['sb:1', null],
    ['saba:1', q(34, 1)],
    ['seba:1', q(34, 1)],
    ['shuab:1', h('shuab', 1)],
    ['shuabaliman:1', h('shuab', 1)],
    ['mrym:1', q(19, 1)],
    ['maryam:1', q(19, 1)],
    ['bam:1', h('bulugh_almaram', 1)],
    ['bm:1', h('bulugh_almaram', 1)],
    ['blgm:1', h('bulugh_almaram', 1)],
    ['blghmrm:1', h('bulugh_almaram', 1)],
    ['bulughalmaram:1', h('bulugh_almaram', 1)],
    ['mlk:1', q(67, 1)],
    ['mulk:1', q(67, 1)],
    ['muwatta:1', h('malik', 1)],
    ['muwattamalik:1', h('malik', 1)],
    ['abdwd:1', h('abudawud', 1)],
    ['abwd:1', h('abudawud', 1)],
    ['dwod:1', h('abudawud', 1)],
    ['dwd:1', h('abudawud', 1)],
    ['duha:1', q(93, 1)],
    ['duhaa:1', q(93, 1)],
    ['adduha:1', q(93, 1)],
    ['ad-duha:1', q(93, 1)],
    ['dha:1', q(93, 1)],
    ['dd:1', null],
    ['ddh:1', null],
  ];
  for (const [input, expected] of cases) assert.deepEqual(soleRef(input), expected, input);
});

test('Ad-Duha resolves by alias table without a double-d root collision', () => {
  const surahMatcher = createSurahMatcher();
  const hadithMatcher = createHadithCollectionMatcher(TEST_COLLECTIONS);
  assert.equal(surahMatcher.resolve('duha'), 93);
  assert.equal(surahMatcher.resolve('dha'), 93);
  assert.equal(surahMatcher.resolve('dd'), null);
  assert.equal(surahMatcher.resolve('ddh'), null);
  assert.equal(hadithMatcher.resolve('dd'), null);
  assert.equal(hadithMatcher.resolve('ddh'), null);
});

test('reference matching handles Arabic Surah names with and without diacritics', () => {
  const names: readonly [string, string, number][] = [
    ['النساء', 'النِّسَاء', 4],
    ['يونس', 'يُونُس', 10],
    ['الرعد', 'الرَّعْد', 13],
    ['مريم', 'مَرْيَم', 19],
    ['سبأ', 'سَبَأ', 34],
    ['الملك', 'الْمُلْك', 67],
    ['نوح', 'نُوح', 71],
    ['الناس', 'النَّاس', 114],
    ['الضحى', 'الضُّحَى', 93],
  ];
  for (const [plain, vocalized, surah] of names) {
    assert.deepEqual(soleRef(`${plain}:1`), q(surah, 1), plain);
    assert.deepEqual(soleRef(`${vocalized}:1`), q(surah, 1), vocalized);
  }
});

test('alias normalization ignores case, punctuation, diacritics, and articles', () => {
  for (const [withArticle, withoutArticle] of [
    ['النساء', 'نساء'],
    ['الرعد', 'رعد'],
    ['الملك', 'ملك'],
    ['الناس', 'ناس'],
    ['الضحى', 'ضحى'],
    ['Al-Baqarah', 'Baqarah'],
  ] as const) {
    assert.equal(normalizeAliasKey(withArticle), normalizeAliasKey(withoutArticle), withArticle);
  }
});

test('all canonical English and Arabic Surah names resolve from the default JSON table', () => {
  const surahMatcher = createSurahMatcher();
  for (let surah = 1; surah <= SURAH_NAMES.length; surah++) {
    assert.equal(surahMatcher.resolveExact(SURAH_NAMES[surah - 1]!), surah, SURAH_NAMES[surah - 1]);
    assert.equal(surahMatcher.resolveExact(SURAH_ARABIC_NAMES[surah - 1]!), surah, SURAH_ARABIC_NAMES[surah - 1]);
  }
});

test('matcher rules use only configured aliases and protect Hadith from Surah alias conflicts', () => {
  const surahMatcher = createSurahMatcher();
  const hadithMatcher = createHadithCollectionMatcher(TEST_COLLECTIONS);
  for (const token of ['ns', 'nh', 'rd', 'sb', 'dd', 'ddh']) {
    assert.equal(surahMatcher.resolve(token), null, `surah ${token}`);
    assert.equal(hadithMatcher.resolve(token), null, `hadith ${token}`);
  }
  assert.equal(surahMatcher.resolve('mlk'), 67);
  assert.equal(surahMatcher.resolve('mulk'), 67);
  assert.equal(surahMatcher.resolve('mrym'), 19);
  assert.equal(hadithMatcher.resolve('mlk'), null);
  assert.equal(hadithMatcher.resolve('mulk'), null);
  assert.deepEqual(hadithMatcher.resolve('bkr'), ['bukhari']);
  assert.deepEqual(hadithMatcher.resolve('nsi'), ['nasai']);
  assert.deepEqual(hadithMatcher.resolve('bm'), ['bulugh_almaram']);
  assert.deepEqual(hadithMatcher.resolve('dwd'), ['abudawud']);
  assert.equal(surahMatcher.resolve('bqr'), 2);
});

test('alias input formatting handles comma-separated values and empty entries', () => {
  const aliases = parseAliasesInput(' , bkr,bukhari, bkri,bokari,,,');
  assert.deepEqual(aliases, ['bkr', 'bukhari', 'bkri', 'bokari']);
  assert.equal(formatAliasList(aliases), 'bkr, bukhari, bkri, bokari');
  assert.deepEqual(parseAliasesInput('bkr, BKR, bkr'), ['bkr']);
  assert.equal(formatAliasList(['  foo  ', '', 'bar']), 'foo, bar');
});

test('default JSON matcher config is valid and custom aliases change matching', () => {
  const config = getDefaultReferenceMatcherConfig();
  assert.equal(config.surahs.length, 114);
  assert.equal(config.hadith.length, 49);
  assert.equal(referenceMatcherEntries(config).length, 163);
  assert.equal(JSON.parse(serializeReferenceMatcherJson(config)).version, 1);
  const custom = withReferenceEntryAliases(config, 'surah', 1, 'zzz, custom-baqarah');
  assert.deepEqual(soleRef('zzz:1', TEST_COLLECTIONS, custom), q(2, 1));
  assert.deepEqual(soleRef('custom-baqarah:1', TEST_COLLECTIONS, custom), q(2, 1));
  assert.deepEqual(soleRef('custom-baqarah:1'), null);
});

test('JSON matcher import/export validates configs', () => {
  const config = getDefaultReferenceMatcherConfig();
  const custom = withReferenceEntryAliases(config, 'hadith', 4, 'my-bukhari, bkr');
  const parsed = parseReferenceMatcherJson(serializeReferenceMatcherJson(custom));
  assert.deepEqual(parsed.hadith[4]?.aliases, ['my-bukhari', 'bkr']);
  assert.throws(() => parseReferenceMatcherJson('{bad json'), /Invalid JSON/);
  assert.throws(() => parseReferenceMatcherJson('{"surahs":[],"hadith":[{"id":"x"}]}'), /Invalid matcher JSON/);
  assert.equal(normalizeReferenceMatcherConfig({ surahs: [{ number: 1, name: 'X', aliases: 'a,b' }], hadith: [] })?.surahs[0]?.aliases.join(','), 'a,b');
  assert.equal(normalizeReferenceMatcherConfig({ surahs: [{ number: 115, name: 'X' }], hadith: [] }), null);
});

test('alias conflicts identify every other entry sharing the same normalized alias', () => {
  const config = getDefaultReferenceMatcherConfig();
  const withConflict = withReferenceEntryAliases(config, 'surah', 1, ['shared-alias']);
  const withOther = withReferenceEntryAliases(withConflict, 'hadith', 0, ['shared-alias']);
  const owners = buildReferenceAliasIndex(withOther);
  const conflict = aliasConflictLabels(owners, 'surah', 2, 'shared-alias');
  assert.equal(conflict.length, 1);
  assert.match(conflict[0]!, /abudawud|Sahih Al-Bukhari/);
  assert.deepEqual(aliasConflictLabels(owners, 'surah', 2, 'unique-alias'), []);
});

test('regex aliases match full clean words only and do not split commas', () => {
  const base = getDefaultReferenceMatcherConfig();
  const surah2 = base.surahs.findIndex(entry => entry.number === 2);
  const surahRegex = withReferenceEntryAliases(base, 'surah', surah2, [], ['^mybaq.*rah$']);
  assert.deepEqual(soleRef('mybaqurrah:1', TEST_COLLECTIONS, surahRegex), q(2, 1));
  assert.deepEqual(soleRef('my-baq-rah:1', TEST_COLLECTIONS, surahRegex), null);
  assert.deepEqual(soleRef('Bk"r:1', TEST_COLLECTIONS, surahRegex), null);
  const hadithIndex = base.hadith.findIndex(entry => entry.id === 'bukhari');
  const hadithRegex = withReferenceEntryAliases(base, 'hadith', hadithIndex, [], ['^bkr[a-z]$']);
  assert.deepEqual(soleRef('bkrx:1', TEST_COLLECTIONS, hadithRegex), h('bukhari', 1));
  assert.deepEqual(soleRef('bkrxy:1', TEST_COLLECTIONS, hadithRegex), null);
  assert.deepEqual(soleRef('Bk"r:1', TEST_COLLECTIONS, hadithRegex), null);
  const quantifier = withReferenceEntryAliases(base, 'surah', surah2, [], ['^b{1,3}r$']);
  assert.equal(quantifier.surahs[surah2]?.regexAliases.length, 1);
  assert.deepEqual(soleRef('bbr:1', TEST_COLLECTIONS, quantifier), q(2, 1));
  assert.deepEqual(soleRef('bbbrr:1', TEST_COLLECTIONS, quantifier), null);
  assert.equal(regexPatternError('[')?.length! > 0, true);
  assert.equal(regexPatternError('^bkr$'), null);
  const roundTrip = parseReferenceMatcherJson(serializeReferenceMatcherJson(surahRegex));
  assert.deepEqual(roundTrip.surahs[surah2]?.regexAliases, ['^mybaq.*rah$']);
});

test('regex and exact alias conflicts report the conflicting entry', () => {
  const base = getDefaultReferenceMatcherConfig();
  const surah2 = base.surahs.findIndex(entry => entry.number === 2);
  const hadithIndex = base.hadith.findIndex(entry => entry.id === 'bukhari');
  const configured = withReferenceEntryAliases(base, 'surah', surah2, [], ['^bkr$']);
  const withConflict = withReferenceEntryAliases(configured, 'hadith', hadithIndex, ['bkr'], []);
  const index = buildReferenceAliasIndex(withConflict);
  assert.ok(aliasConflictLabels(index, 'hadith', 'bukhari', 'bkr').some(label => /Surah 2/.test(label)));
  assert.ok(regexConflictLabels(index, 'surah', 2, '^bkr$').some(label => /bukhari/i.test(label)));
});

test('default JSON has regex quick aliases for every entry, symbol-free Surah aliases, and Baqarah root variants', () => {
  const config = getDefaultReferenceMatcherConfig();
  for (const entry of config.surahs) {
    assert.ok(entry.regexAliases.length > 0, `Surah ${entry.number} needs regex aliases`);
    for (const alias of entry.aliases) assert.match(alias, /^[\p{L}\p{N}]+$/u, `Surah ${entry.number} alias ${alias}`);
  }
  for (const entry of config.hadith) {
    assert.ok(entry.regexAliases.length > 0, `Hadith ${entry.id} needs regex aliases`);
    for (const alias of entry.aliases) assert.match(alias, /^[\p{L}\p{N}]+$/u, `Hadith ${entry.id} alias ${alias}`);
  }
  for (const variant of ['baqara', 'baqarah', 'baqrah', 'baqra', 'bqr', 'bqrh']) {
    assert.deepEqual(soleRef(`${variant}:1`), q(2, 1), variant);
  }
  const baqarah = config.surahs.find(entry => entry.number === 2)!;
  assert.ok(baqarah.aliases.includes('Baqarah'));
  assert.deepEqual(config.surahs.find(entry => entry.number === 4)?.aliases, ['Nisa']);
  assert.ok(config.surahs.find(entry => entry.number === 8)?.aliases.includes('Anfal'));
  assert.ok(config.surahs.find(entry => entry.number === 9)?.aliases.includes('Tawbah'));
  assert.ok(config.surahs.find(entry => entry.number === 10)?.aliases.includes('Yunus'));
  assert.ok(config.hadith.find(entry => entry.id === 'bukhari')?.aliases.includes('bukhari'));
});

test('Al-Mulk regex does not match Malik and the Mulk/Malik regex conflict is gone', () => {
  const config = getDefaultReferenceMatcherConfig();
  const mulk = config.surahs.find(entry => entry.number === 67)!;
  for (const pattern of mulk.regexAliases) {
    assert.equal(aliasMatchesTestWord('surah', pattern, true, 'malik', config), false);
    assert.equal(aliasMatchesTestWord('surah', pattern, true, 'mulk', config), true);
    assert.equal(aliasMatchesTestWord('surah', pattern, true, 'mlk', config), true);
  }
  assert.deepEqual(soleRef('mulk:1'), q(67, 1));
  assert.deepEqual(soleRef('mlk:1'), q(67, 1));
  assert.deepEqual(soleRef('malik:1'), h('malik', 1));
  assert.ok(mulk.regexAliases.every(pattern => !/[ai]/.test(pattern)));
  assert.equal(config.surahs.every(entry => entry.number !== 67 || !/[ai]/u.test(entry.regexAliases.join(''))), true);
});

test('regex priority selects Surah first, then the six books, then the first ten Hadith books', () => {
  const base = getDefaultReferenceMatcherConfig();
  const surah2 = base.surahs.findIndex(entry => entry.number === 2);
  const bukhari = base.hadith.findIndex(entry => entry.id === 'bukhari');
  const muslim = base.hadith.findIndex(entry => entry.id === 'muslim');
  const malik = base.hadith.findIndex(entry => entry.id === 'malik');
  const nawawi = base.hadith.findIndex(entry => entry.id === 'nawawi40');
  const riyad = base.hadith.findIndex(entry => entry.id === 'riyadussalihin');
  let config = withReferenceEntryAliases(base, 'surah', surah2, [], ['^priorityword$']);
  config = withReferenceEntryAliases(config, 'hadith', bukhari, [], ['^priorityword$']);
  assert.deepEqual(soleRef('priorityword:1', TEST_COLLECTIONS, config), q(2, 1));
  config = withReferenceEntryAliases(base, 'hadith', bukhari, [], ['^sixpriority$']);
  config = withReferenceEntryAliases(config, 'hadith', malik, [], ['^sixpriority$']);
  assert.deepEqual(soleRef('sixpriority:1', TEST_COLLECTIONS, config), h('bukhari', 1));
  config = withReferenceEntryAliases(base, 'hadith', nawawi, [], ['^tenpriority$']);
  config = withReferenceEntryAliases(config, 'hadith', riyad, [], ['^tenpriority$']);
  assert.deepEqual(soleRef('tenpriority:1', TEST_COLLECTIONS, config), h('nawawi40', 1));
  config = withReferenceEntryAliases(base, 'hadith', bukhari, [], ['^tiepriority$']);
  config = withReferenceEntryAliases(config, 'hadith', muslim, [], ['^tiepriority$']);
  assert.deepEqual(soleRef('tiepriority:1', TEST_COLLECTIONS, config), null);
});

test('regex accepts Surah names and Arabic names, and test words match literals/regexes', () => {
  const config = getDefaultReferenceMatcherConfig();
  assert.equal(regexMatchesSurahToken(compileAliasRegex('^Al-Baqarah$')!, 'Al-Baqarah', config), true);
  assert.equal(regexMatchesSurahToken(compileAliasRegex('^Al-Baqarah$')!, 'al-baqarah', config), true);
  assert.equal(regexMatchesSurahToken(compileAliasRegex('^آل عمران$')!, 'آل عمران', config), true);
  assert.equal(regexMatchesSurahToken(compileAliasRegex('^baqarah$')!, 'Al-Baqarah', config), true);
  assert.equal(aliasMatchesTestWord('surah', 'AlBaqarah', false, 'al-baqarah', config), true);
  assert.equal(aliasMatchesTestWord('surah', '^Al-Baqarah$', true, 'al-baqarah', config), true);
  assert.equal(aliasMatchesTestWord('surah', '^baq.*$', true, 'baqrah', config), true);
  assert.equal(aliasMatchesTestWord('surah', '^baq.*$', true, 'not-a-match', config), false);
  assert.equal(aliasMatchesTestWord('hadith', '^bkr[a-z]$', true, 'bkrx', config), true);
  assert.equal(aliasMatchesTestWord('hadith', '^bkr[a-z]$', true, 'Bk"r', config), false);
});

test('regex prefilter falls back for backreferences and exact H indexes and ramz still resolve', () => {
  const base = getDefaultReferenceMatcherConfig();
  const surah2 = base.surahs.findIndex(entry => entry.number === 2);
  const backref = withReferenceEntryAliases(base, 'surah', surah2, [], ['^(a)\\1$']);
  assert.deepEqual(soleRef('aa:1', TEST_COLLECTIONS, backref), q(2, 1));
  assert.deepEqual(soleRef('ab:1', TEST_COLLECTIONS, backref), null);
  const hadithMatcher = createHadithCollectionMatcher(TEST_COLLECTIONS);
  assert.deepEqual(hadithMatcher.resolve('H1'), ['bukhari']);
  assert.deepEqual(hadithMatcher.resolve('h01'), ['bukhari']);
  assert.deepEqual(hadithMatcher.resolve('H2'), ['muslim']);
  assert.equal(hadithMatcher.resolve('H999'), null);
  assert.deepEqual(hadithMatcher.resolve('خ'), ['bukhari']);
  assert.deepEqual(hadithMatcher.resolve('ن'), ['nasai']);
});

test('ASCII alias normalization matches full normalization for articles, case, and punctuation', () => {
  assert.equal(normalizeAliasKey('BKR'), 'bkr');
  assert.equal(normalizeAliasKey('AlBaqarah'), 'baqarah');
  assert.equal(normalizeAliasKey('AL-ANFAL'), 'anfal');
  assert.equal(normalizeAliasKey('alaq'), 'alaq');
  assert.equal(normalizeAliasKey('al'), '');
  assert.equal(normalizeAliasKey('an'), '');
});

test('alias normalization strips articles per word without over-stripping Ali Imran', () => {
  assert.equal(normalizeAliasKey('Ali Imran'), normalizeAliasKey('Al Imran'));
  assert.equal(normalizeAliasKey('Ali Imran'), normalizeAliasKey('Imran'));
  assert.equal(normalizeAliasKey('Ali Imran'), 'imran');
});

test('resetting one matcher kind restores defaults without touching the other kind', () => {
  const base = getDefaultReferenceMatcherConfig();
  const customSurah = withReferenceEntryAliases(base, 'surah', 1, 'custom-surah', ['^custom$']);
  const customHadith = withReferenceEntryAliases(customSurah, 'hadith', 0, 'custom-hadith', ['^custom-h$']);
  const resetSurah = resetReferenceMatcherKind(customHadith, 'surah');
  assert.deepEqual(resetSurah.surahs, base.surahs);
  assert.deepEqual(resetSurah.hadith, customHadith.hadith);
  const resetHadith = resetReferenceMatcherKind(customHadith, 'hadith');
  assert.deepEqual(resetHadith.surahs, customHadith.surahs);
  assert.deepEqual(resetHadith.hadith, base.hadith);
  assert.notEqual(resetSurah.surahs, base.surahs);
});

test('settings migration keeps custom matcher configs and falls back for invalid ones', () => {
  const migrated = migrateSettings({});
  assert.equal(migrated.referenceMatcher.surahs.length, 114);
  const custom = getDefaultReferenceMatcherConfig();
  custom.surahs[1]!.aliases.push('my-custom-alias');
  const preserved = migrateSettings({ referenceMatcher: custom });
  assert.ok(preserved.referenceMatcher.surahs[1]!.aliases.includes('my-custom-alias'));
  const invalid = migrateSettings({ referenceMatcher: { surahs: 'bad' } });
  assert.equal(invalid.referenceMatcher.surahs.length, 114);
});

test('canonical matcher restore skips full normalization and falls back for legacy shapes', () => {
  const canonical = JSON.parse(JSON.stringify(getDefaultReferenceMatcherConfig())) as unknown;
  const restored = restoreReferenceMatcherConfig(canonical);
  assert.deepEqual(restored, normalizeReferenceMatcherConfig(canonical));
  assert.notEqual(restored?.surahs, (canonical as { surahs: unknown[] }).surahs);
  const legacy = { version: 1, surahs: [{ number: 1, name: ' X ', aliases: 'a,b', regexAliases: 'x\ny' }], hadith: [] };
  assert.deepEqual(restoreReferenceMatcherConfig(legacy), normalizeReferenceMatcherConfig(legacy));
  assert.equal(restoreReferenceMatcherConfig({ surahs: 'bad' }), null);
});
