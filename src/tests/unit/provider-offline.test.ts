import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildHadithProviderOfflineTarget, buildQuranProviderOfflineTarget, buildTafsirProviderOfflineTarget,
  providerOfflineSettingDescription, providerOfflineSettingTitle,
} from '../../core/provider-offline.js';
import type { InstalledOfflineDatabase, OfflineDatabaseDefinition } from '../../domain/offline.js';

function definition(id: string, providerId: string, kind: 'quran' | 'hadith' | 'tafsir', label: string): OfflineDatabaseDefinition {
  return {
    id, providerId, kind, label, description: '',
    ...(kind === 'quran' ? { category: 'quran' as const } : {}),
    parts: [{ id: 'dataset', label, url: `https://example.com/${id}.json.gz`, fileName: 'data.json.gz', encoding: 'gzip', bundle: true }],
  };
}

function installed(item: OfflineDatabaseDefinition): InstalledOfflineDatabase {
  return {
    id: item.id, providerId: item.providerId, kind: item.kind, label: item.label, description: '',
    installedAt: 1, sizeBytes: 100, parts: ['text'],
  };
}

const quranApiArabic = definition('quran-api:arabic', 'quran-api', 'quran', 'Quran Arabic — Quran Academy');
const quranApiHilali = definition('quran-api:eng-hilali', 'quran-api', 'quran', 'Hilali & Khan — English');
const quranProject = definition('quran-project:complete', 'quran-project', 'quran', 'Quran Project — Complete Quran');
const quranEncArabic = definition('quranenc:arabic', 'quranenc', 'quran', 'QuranEnc — Arabic Quran (Hafs)');
const quranEncSpanish = definition('quranenc:spanish_garcia', 'quranenc', 'quran', 'Spanish Translation — Spanish');
const quranpediaCore = definition('quranpedia:core', 'quranpedia', 'quran', 'Quranpedia — Core Database');
const quranpediaComplete = definition('quranpedia:complete', 'quranpedia', 'quran', 'Quranpedia — Complete Database');
const quranpediaHilali = definition('quranpedia:translation-1948', 'quranpedia', 'quran', 'Hilali-Khan — English');
const tanzilUthmani = definition('tanzil:quran-uthmani', 'tanzil', 'quran', 'Tanzil Quran Text — Uthmani (Recommended)');
const tanzilSimple = definition('tanzil:quran-simple', 'tanzil', 'quran', 'Tanzil Quran Text — Simple');
const tanzilHilali = definition('tanzil:en.hilali', 'tanzil', 'quran', 'Hilali & Khan — English');
const hadithApiBukhari = definition('hadith-api:bukhari:eng', 'hadith-api', 'hadith', 'Sahih Al-Bukhari — English');
const hadithApiMuslim = definition('hadith-api:muslim:eng', 'hadith-api', 'hadith', 'Sahih Muslim — English');
const hadithApiBengali = definition('hadith-api:bukhari:ben', 'hadith-api', 'hadith', 'Sahih Al-Bukhari — Bengali');
const hadithUnlockedBukhari = definition('hadith-unlocked:bukhari', 'hadith-unlocked', 'hadith', 'Sahih Al-Bukhari');
const tafsirIbnKathir = definition('tafsir-spa5k:en-tafisr-ibn-kathir', 'tafsir-spa5k', 'tafsir', 'Tafsir Ibn Kathir — en');

const catalog = [
  quranApiArabic, quranApiHilali, quranProject, quranEncArabic, quranEncSpanish, quranpediaCore, quranpediaHilali,
  tanzilUthmani, tanzilSimple, tanzilHilali, hadithApiBukhari, hadithApiMuslim, hadithApiBengali,
  hadithUnlockedBukhari, tafsirIbnKathir,
];

test('Quran targets map each provider to its Arabic and selected translation datasets', () => {
  const quranApi = buildQuranProviderOfflineTarget({ providerId: 'quran-api', translationId: 'eng-hilali', translationLabel: 'Hilali & Khan' }, catalog, []);
  assert.deepEqual(quranApi.items.map(item => item.id), ['quran-api:arabic', 'quran-api:eng-hilali']);
  assert.equal(quranApi.canDownloadMissing, true);
  assert.equal(quranApi.allInstalled, false);
  assert.equal(providerOfflineSettingTitle(quranApi), "Download Selected Quran provider's Quran and translation (Hilali & Khan) for offline use");
  assert.equal(providerOfflineSettingDescription(quranApi), 'Missing: Quran Arabic — Quran Academy, Hilali & Khan — English.');

  const quranProjectTarget = buildQuranProviderOfflineTarget({ providerId: 'quran-project', translationId: 'en', translationLabel: 'The Clear Quran' }, catalog, []);
  assert.deepEqual(quranProjectTarget.items.map(item => item.id), ['quran-project:complete']);
  const quranEncTarget = buildQuranProviderOfflineTarget({ providerId: 'quranenc', translationId: 'spanish_garcia', translationLabel: 'Spanish' }, catalog, []);
  assert.deepEqual(quranEncTarget.items.map(item => item.id), ['quranenc:spanish_garcia', 'quranenc:arabic']);
  const quranpediaTarget = buildQuranProviderOfflineTarget({ providerId: 'quranpedia', translationId: '1948', translationLabel: 'Hilali-Khan' }, catalog, []);
  assert.deepEqual(quranpediaTarget.items.map(item => item.id), ['quranpedia:translation-1948', 'quranpedia:core']);
  const tanzilTarget = buildQuranProviderOfflineTarget({ providerId: 'tanzil', translationId: 'en.hilali', translationLabel: 'Hilali & Khan', tanzilQuranText: 'quran-simple' }, catalog, []);
  assert.deepEqual(tanzilTarget.items.map(item => item.id), ['tanzil:quran-simple', 'tanzil:en.hilali']);

  const unavailable = buildQuranProviderOfflineTarget({ providerId: 'alquran-cloud', translationId: 'en.sahih', translationLabel: 'Saheeh International' }, catalog, []);
  assert.equal(unavailable.providerHasDatasets, false);
  assert.deepEqual(unavailable.items, []);
  assert.equal(providerOfflineSettingDescription(unavailable), 'No offline database is available for this provider.');
});

test('Quran statuses show both downloaded and missing databases and tolerate unpublished selections', () => {
  const target = buildQuranProviderOfflineTarget({ providerId: 'quran-api', translationId: 'eng-hilali', translationLabel: 'Hilali & Khan' }, catalog, [installed(quranApiArabic)]);
  assert.deepEqual(target.installed.map(item => item.id), ['quran-api:arabic']);
  assert.deepEqual(target.missing.map(item => item.id), ['quran-api:eng-hilali']);
  assert.equal(providerOfflineSettingDescription(target), 'Downloaded: Quran Arabic — Quran Academy. Missing: Hilali & Khan — English.');

  const complete = buildQuranProviderOfflineTarget({ providerId: 'quran-api', translationId: 'eng-hilali', translationLabel: 'Hilali & Khan' }, catalog, [installed(quranApiArabic), installed(quranApiHilali)]);
  assert.equal(complete.allInstalled, true);
  assert.equal(providerOfflineSettingDescription(complete), 'Downloaded: Quran Arabic — Quran Academy, Hilali & Khan — English. All selected databases are downloaded.');

  const missingTranslation = buildQuranProviderOfflineTarget({ providerId: 'quran-api', translationId: 'missing', translationLabel: 'Missing Translation' }, catalog, []);
  assert.equal(missingTranslation.canDownloadMissing, false);
  assert.equal(providerOfflineSettingDescription(missingTranslation), 'Missing: Quran Arabic — Quran Academy, Missing Translation. Not available offline: Missing Translation.');
});

test('Quranpedia complete database satisfies the core Arabic requirement', () => {
  const selection = { providerId: 'quranpedia', translationId: '1948', translationLabel: 'Hilali-Khan' } as const;
  const withComplete = [...catalog, quranpediaComplete];
  const installedComplete = buildQuranProviderOfflineTarget(
    selection, withComplete, [installed(quranpediaComplete), installed(quranpediaHilali)],
  );
  assert.equal(installedComplete.allInstalled, true);
  assert.deepEqual(installedComplete.missing, []);
  assert.ok(installedComplete.installed.some(item => item.id === 'quranpedia:complete'));
  const downloadableComplete = buildQuranProviderOfflineTarget(
    selection, withComplete.filter(item => item.id !== 'quranpedia:core'), [installed(quranpediaHilali)],
  );
  assert.equal(downloadableComplete.allInstalled, false);
  assert.equal(downloadableComplete.canDownloadMissing, true);
  assert.deepEqual(downloadableComplete.missing.map(item => item.id), ['quranpedia:complete']);
});

test('Hadith targets download the complete provider catalog in the selected language', () => {
  const english = buildHadithProviderOfflineTarget({ providerId: 'hadith-api', translationId: 'eng', languageLabel: 'English' }, catalog, []);
  assert.deepEqual(english.items.map(item => item.id), ['hadith-api:bukhari:eng', 'hadith-api:muslim:eng']);
  assert.equal(providerOfflineSettingTitle(english), 'Download complete Hadith catalog of selected provider in English for offline use');
  assert.equal(providerOfflineSettingDescription(english), 'Missing: Sahih Al-Bukhari — English, Sahih Muslim — English.');

  const bengali = buildHadithProviderOfflineTarget({ providerId: 'hadith-api', translationId: 'ben', languageLabel: 'Bengali' }, catalog, []);
  assert.deepEqual(bengali.items.map(item => item.id), ['hadith-api:bukhari:ben']);
  const missingBengali = buildHadithProviderOfflineTarget({ providerId: 'hadith-api', translationId: 'urd', languageLabel: 'Urdu' }, catalog, []);
  assert.equal(missingBengali.providerHasDatasets, true);
  assert.equal(providerOfflineSettingDescription(missingBengali), 'No offline Hadith catalog is available for Urdu.');

  const unlocked = buildHadithProviderOfflineTarget({ providerId: 'hadith-unlocked', translationId: 'en', languageLabel: 'English' }, catalog, [installed(hadithUnlockedBukhari)]);
  assert.equal(unlocked.allInstalled, true);
  assert.equal(providerOfflineSettingDescription(unlocked), 'Downloaded: Sahih Al-Bukhari. All selected databases are downloaded.');

  const unavailable = buildHadithProviderOfflineTarget({ providerId: 'hadith-pages', translationId: 'en', languageLabel: 'English' }, catalog, []);
  assert.equal(unavailable.providerHasDatasets, false);
  assert.equal(providerOfflineSettingDescription(unavailable), 'No offline database is available for this provider.');
});

test('Hadith status keeps installed-only books visible for removal', () => {
  const legacy = definition('hadith-json:legacy', 'hadith-json', 'hadith', 'Legacy Book');
  const target = buildHadithProviderOfflineTarget({ providerId: 'hadith-json', translationId: 'en', languageLabel: 'English' }, catalog, [installed(legacy)]);
  assert.deepEqual(target.installed.map(item => item.id), ['hadith-json:legacy']);
  assert.equal(target.installed[0]?.definition, undefined);
  assert.equal(target.canDownloadMissing, false);
});

test('Tafsir targets the selected work and reports downloaded or missing state', () => {
  const missing = buildTafsirProviderOfflineTarget({ providerId: 'tafsir-spa5k', tafsirId: 'en-tafisr-ibn-kathir', tafsirLabel: 'Tafsir Ibn Kathir (English)' }, catalog, []);
  assert.deepEqual(missing.items.map(item => item.id), ['tafsir-spa5k:en-tafisr-ibn-kathir']);
  assert.equal(providerOfflineSettingTitle(missing), 'Download selected tafsir for offline use:');
  assert.equal(providerOfflineSettingDescription(missing), 'Selected: Tafsir Ibn Kathir (English). Missing: Tafsir Ibn Kathir — en.');

  const done = buildTafsirProviderOfflineTarget({ providerId: 'tafsir-spa5k', tafsirId: 'en-tafisr-ibn-kathir', tafsirLabel: 'Tafsir Ibn Kathir (English)' }, catalog, [installed(tafsirIbnKathir)]);
  assert.equal(done.allInstalled, true);
  assert.equal(providerOfflineSettingDescription(done), 'Selected: Tafsir Ibn Kathir (English). Downloaded: Tafsir Ibn Kathir — en. All selected databases are downloaded.');

  const unavailable = buildTafsirProviderOfflineTarget({ providerId: 'tafsir-ummahapi', tafsirId: 'some-tafsir', tafsirLabel: 'Some Tafsir' }, catalog, []);
  assert.equal(unavailable.providerHasDatasets, false);
  assert.equal(providerOfflineSettingDescription(unavailable), 'Selected: Some Tafsir. No offline database is available for this provider.');
});
