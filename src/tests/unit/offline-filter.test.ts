import assert from 'node:assert/strict';
import test from 'node:test';
import type { OfflineDatabaseDefinition } from '../../domain/offline.js';
import {
  ALL_OFFLINE_TYPES,
  filterOfflineDefinitions,
  findHadithOfflineDefinition,
  offlineCategoryRank,
  offlineDefinitionMatches,
  offlineInstallAction,
  offlineLanguageCodes,
  offlineTypeMatches,
  OFFLINE_PAGE_SIZE,
  paginateOfflineDefinitions,
  sortOfflineDefinitionsByType,
} from '../../core/offline-filter.js';
import { languageName } from '../../core/languages.js';
import { offlineDefinitionLanguages, prepareOfflineDefinitions } from '../../core/offline-catalog.js';

function definition(overrides: Partial<OfflineDatabaseDefinition> & Pick<OfflineDatabaseDefinition, 'id' | 'label' | 'kind'>): OfflineDatabaseDefinition {
  return {
    providerId: overrides.providerId ?? 'quran-api',
    description: '',
    parts: [{ id: 'file', label: 'File', url: `https://example.com/${overrides.id}.json`, fileName: 'file.json' }],
    ...overrides,
  };
}

const tafsirs = prepareOfflineDefinitions([
  definition({
    id: 'tafsir-spa5k:thai-mokhtasar',
    providerId: 'tafsir-spa5k',
    kind: 'tafsir',
    category: 'tafsir',
    categories: ['tafsir'],
    label: 'Thai Mokhtasar — thai',
  }),
  definition({
    id: 'tafsir-spa5k:pashto-mokhtasar',
    providerId: 'tafsir-spa5k',
    kind: 'tafsir',
    category: 'tafsir',
    categories: ['tafsir'],
    label: 'Pashto Mokhtasar — pashto',
  }),
  definition({
    id: 'tafsir-spa5k:en-al-jalalayn',
    providerId: 'tafsir-spa5k',
    kind: 'tafsir',
    category: 'tafsir',
    categories: ['tafsir'],
    label: 'Al-Jalalayn — en',
  }),
  definition({
    id: 'tafsir-spa5k:ur-tafseer-ibn-e-kaseer',
    providerId: 'tafsir-spa5k',
    kind: 'tafsir',
    category: 'tafsir',
    categories: ['tafsir'],
    label: 'Tafsir Ibn Kathir — Urdu',
  }),
]);

const translations = prepareOfflineDefinitions([
  definition({
    id: 'quranenc:english_saheeh',
    providerId: 'quranenc',
    kind: 'quran',
    category: 'quran-translation',
    categories: ['quran-translation'],
    label: 'Saheeh International — English',
    languages: ['en'],
  }),
  definition({
    id: 'quranenc:afar_hamza',
    providerId: 'quranenc',
    kind: 'quran',
    category: 'quran-translation',
    categories: ['quran-translation'],
    label: 'Afar Translation - Mahmoud Abdulqader Hamza — Afar',
    languages: ['aa'],
  }),
  definition({
    id: 'quranenc:thai_rwwad',
    providerId: 'quranenc',
    kind: 'quran',
    category: 'quran-translation',
    categories: ['quran-translation'],
    label: 'Thai Translation - Rowwad Translation Center — Thai',
    languages: ['th'],
  }),
]);

const allEditions = [...tafsirs, ...translations];

test('tafsir plus English returns only English tafsirs', () => {
  const filtered = filterOfflineDefinitions(allEditions, {
    types: { ...ALL_OFFLINE_TYPES, quran: false, quranTranslation: false, hadith: false },
    language: 'en',
  });
  assert.deepEqual(filtered.map(item => item.id), ['tafsir-spa5k:en-al-jalalayn']);
});

test('translation plus English still returns only English translations', () => {
  const filtered = filterOfflineDefinitions(allEditions, {
    types: { ...ALL_OFFLINE_TYPES, quran: false, quranTranslation: true, hadith: false, tafsir: false },
    language: 'en',
  });
  assert.deepEqual(filtered.map(item => item.id), ['quranenc:english_saheeh']);
});

test('tafsir language options never include the QuranEnc Afar code', () => {
  const codes = offlineLanguageCodes(tafsirs, {
    types: { ...ALL_OFFLINE_TYPES, quran: false, quranTranslation: false, hadith: false },
  });
  assert.deepEqual(codes, ['en', 'ps', 'th', 'ur']);
  assert.equal(codes.includes('aa'), false);
  assert.equal(languageName('aa'), 'Afar');
});

test('language options are derived from the selected type only', () => {
  const allCodes = offlineLanguageCodes(allEditions, { types: ALL_OFFLINE_TYPES });
  assert.equal(allCodes.includes('aa'), true);
  const tafsirCodes = offlineLanguageCodes(allEditions, {
    types: { ...ALL_OFFLINE_TYPES, quran: false, quranTranslation: false, hadith: false },
  });
  assert.equal(tafsirCodes.includes('aa'), false);
  assert.equal(tafsirCodes.includes('th'), true);
});

test('no match returns an empty list instead of falling back to all languages', () => {
  const filtered = filterOfflineDefinitions(allEditions, {
    types: ALL_OFFLINE_TYPES,
    language: 'ja',
  });
  assert.deepEqual(filtered, []);
});

test('missing and invalid language codes are dropped without crashing', () => {
  const unknown = prepareOfflineDefinitions([
    definition({ id: 'test:missing', label: 'No language here', kind: 'tafsir', categories: ['tafsir'] }),
    definition({ id: 'test:invalid', label: 'Broken — not-a-language', kind: 'tafsir', categories: ['tafsir'], languages: ['not-a-language'] }),
    definition({ id: 'test:valid', label: 'Valid — English', kind: 'tafsir', categories: ['tafsir'] }),
  ]);
  assert.deepEqual(offlineDefinitionLanguages(unknown[0]!), []);
  assert.deepEqual(offlineDefinitionLanguages(unknown[1]!), []);
  assert.deepEqual(offlineDefinitionLanguages(unknown[2]!), ['en']);
  const filtered = filterOfflineDefinitions(unknown, {
    types: { ...ALL_OFFLINE_TYPES, quran: false, quranTranslation: false, hadith: false },
    language: 'en',
  });
  assert.deepEqual(filtered.map(item => item.id), ['test:valid']);
});

test('type filters still allow definitions that belong to several categories', () => {
  const bundle = definition({
    id: 'quranpedia:core',
    providerId: 'quranpedia',
    kind: 'quran',
    categories: ['quran', 'quran-translation'],
    label: 'Quranpedia — Core Database',
    languages: ['ar'],
  });
  assert.equal(offlineTypeMatches(bundle, { ...ALL_OFFLINE_TYPES, quran: false, quranTranslation: true, hadith: false, tafsir: false }), true);
  assert.equal(offlineTypeMatches(bundle, { ...ALL_OFFLINE_TYPES, quran: false, quranTranslation: false, hadith: false, tafsir: false }), false);
  assert.equal(offlineDefinitionMatches(bundle, { language: 'ar' }), true);
  const quranOnly = definition({
    id: 'quran-api:arabic', providerId: 'quran-api', kind: 'quran', categories: ['quran'], label: 'Arabic',
  });
  assert.equal(offlineTypeMatches(quranOnly, { ...ALL_OFFLINE_TYPES, quran: false, quranTranslation: true, hadith: false, tafsir: false }), false);
  const mixed = definition({
    id: 'mixed:hadith-tafsir', providerId: 'mixed', kind: 'hadith', categories: ['hadith', 'tafsir'], label: 'Mixed',
  });
  assert.equal(offlineTypeMatches(mixed, { ...ALL_OFFLINE_TYPES, quran: false, quranTranslation: false, hadith: true, tafsir: false }), true);
  assert.equal(offlineTypeMatches(mixed, { ...ALL_OFFLINE_TYPES, quran: false, quranTranslation: false, hadith: false, tafsir: true }), true);
  assert.equal(offlineTypeMatches(mixed, { ...ALL_OFFLINE_TYPES, quran: false, quranTranslation: false, hadith: false, tafsir: false }), false);
});

test('Hadith lookup only searches the supplied published catalog', () => {
  const collection = definition({
    id: 'hadith-api:bukhari:eng',
    providerId: 'hadith-api',
    kind: 'hadith',
    categories: ['hadith'],
    label: 'Sahih Al-Bukhari — English',
  });
  const notHadith = definition({
    id: 'hadith-api:bukhari:eng-alt',
    providerId: 'hadith-api',
    kind: 'tafsir',
    categories: ['tafsir'],
    label: 'Not a hadith database',
  });
  assert.equal(findHadithOfflineDefinition([collection], 'hadith-api', 'bukhari')?.id, 'hadith-api:bukhari:eng');
  assert.equal(findHadithOfflineDefinition([], 'hadith-api', 'bukhari'), undefined);
  assert.equal(findHadithOfflineDefinition([collection], 'hadith-json', 'bukhari'), undefined);
  assert.equal(findHadithOfflineDefinition([notHadith], 'hadith-api', 'bukhari'), undefined);
  const removed = {
    ...collection,
    dataset: { key: 'hadith-api__bukhari__eng', version: 1, sha256: 'a'.repeat(64), size: 1, updatedAt: '2026-12-02T00:00:00Z', removed: true },
  };
  assert.equal(findHadithOfflineDefinition([removed], 'hadith-api', 'bukhari'), undefined);
});

test('Hadith lookup prefers exact, then English, then any prefix regardless of catalog order', () => {
  const arabic = definition({
    id: 'hadith-api:bukhari:ara',
    providerId: 'hadith-api',
    kind: 'hadith',
    categories: ['hadith'],
    label: 'Sahih Al-Bukhari — Arabic',
  });
  const english = definition({
    id: 'hadith-api:bukhari:eng',
    providerId: 'hadith-api',
    kind: 'hadith',
    categories: ['hadith'],
    label: 'Sahih Al-Bukhari — English',
  });
  const urdu = definition({
    id: 'hadith-api:bukhari:urd',
    providerId: 'hadith-api',
    kind: 'hadith',
    categories: ['hadith'],
    label: 'Sahih Al-Bukhari — Urdu',
  });
  assert.equal(findHadithOfflineDefinition([arabic, english, urdu], 'hadith-api', 'bukhari')?.id, 'hadith-api:bukhari:eng');
  assert.equal(findHadithOfflineDefinition([arabic, urdu], 'hadith-api', 'bukhari')?.id, 'hadith-api:bukhari:ara');
  const exact = definition({
    id: 'hadith-api:bukhari',
    providerId: 'hadith-api',
    kind: 'hadith',
    categories: ['hadith'],
    label: 'Sahih Al-Bukhari',
  });
  assert.equal(findHadithOfflineDefinition([arabic, english, exact], 'hadith-api', 'bukhari')?.id, 'hadith-api:bukhari');
  const removedEnglish = {
    ...english,
    dataset: { key: 'hadith-api__bukhari__eng', version: 1, sha256: 'a'.repeat(64), size: 1, updatedAt: '2026-12-02T00:00:00Z', removed: true },
  };
  assert.equal(findHadithOfflineDefinition([arabic, removedEnglish], 'hadith-api', 'bukhari')?.id, 'hadith-api:bukhari:ara');
});

test('install and update actions are disabled without usable parts', () => {
  assert.equal(offlineInstallAction('not-installed', true), 'install');
  assert.equal(offlineInstallAction('update-available', true), 'update');
  assert.equal(offlineInstallAction('up-to-date', true), 'reinstall');
  assert.equal(offlineInstallAction('differs', true), 'reinstall');
  assert.equal(offlineInstallAction('installed-unknown', true), 'reinstall');
  assert.equal(offlineInstallAction('removed', true), 'none');
  assert.equal(offlineInstallAction('not-installed', false), 'none');
  assert.equal(offlineInstallAction('update-available', false), 'none');
});

test('mixed editions sort quran, translation, hadith, then tafsir and keep catalog order', () => {
  const ordered = [
    definition({ id: 'tafsir-spa5k:one', providerId: 'tafsir-spa5k', kind: 'tafsir', categories: ['tafsir'], label: 'Tafsir one' }),
    definition({ id: 'hadith-api:bukhari:eng', providerId: 'hadith-api', kind: 'hadith', categories: ['hadith'], label: 'Bukhari' }),
    definition({ id: 'quranenc:english_saheeh', providerId: 'quranenc', kind: 'quran', categories: ['quran-translation'], label: 'Saheeh' }),
    definition({ id: 'quranpedia:core', providerId: 'quranpedia', kind: 'quran', categories: ['quran', 'quran-translation'], label: 'Core' }),
    definition({ id: 'quran-api:arabic', providerId: 'quran-api', kind: 'quran', categories: ['quran'], label: 'Arabic' }),
    definition({ id: 'quranenc:afar', providerId: 'quranenc', kind: 'quran', categories: ['quran-translation'], label: 'Afar' }),
    definition({ id: 'unknown:thing', providerId: 'unknown', kind: 'quran', categories: ['custom' as never], label: 'Unknown' }),
  ];
  assert.equal(offlineCategoryRank(ordered[3]!), 0);
  assert.equal(offlineCategoryRank(ordered[2]!), 1);
  assert.equal(offlineCategoryRank(ordered[1]!), 2);
  assert.equal(offlineCategoryRank(ordered[0]!), 3);
  assert.equal(offlineCategoryRank(ordered[6]!), 4);
  assert.deepEqual(
    sortOfflineDefinitionsByType(ordered).map(item => item.id),
    ['quranpedia:core', 'quran-api:arabic', 'quranenc:english_saheeh', 'quranenc:afar', 'hadith-api:bukhari:eng', 'tafsir-spa5k:one', 'unknown:thing'],
  );
});

test('pagination slices the filtered list and reports whether more rows remain', () => {
  const many = Array.from({ length: OFFLINE_PAGE_SIZE + 5 }, (_, index) => definition({
    id: `quranenc:item-${index}`,
    providerId: 'quranenc',
    kind: 'quran',
    categories: ['quran-translation'],
    label: `Item ${index}`,
  }));
  const first = paginateOfflineDefinitions(many);
  assert.equal(first.total, OFFLINE_PAGE_SIZE + 5);
  assert.equal(first.visible.length, OFFLINE_PAGE_SIZE);
  assert.equal(first.hasMore, true);
  const second = paginateOfflineDefinitions(many, OFFLINE_PAGE_SIZE * 2);
  assert.equal(second.visible.length, many.length);
  assert.equal(second.hasMore, false);
});
