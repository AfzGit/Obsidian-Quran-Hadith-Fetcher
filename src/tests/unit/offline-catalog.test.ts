import assert from 'node:assert/strict';
import test from 'node:test';
import {
  normalizeOfflineLabel,
  offlineDefinitionLanguages,
  prepareOfflineDefinitions,
  withoutRetiredOfflineProviders,
} from '../../core/offline-catalog.js';
import type { OfflineDatabaseDefinition } from '../../domain/offline.js';

function definition(overrides: Partial<OfflineDatabaseDefinition> & Pick<OfflineDatabaseDefinition, 'id' | 'label'>): OfflineDatabaseDefinition {
  return {
    providerId: 'quran-api',
    kind: 'quran',
    description: '',
    parts: [{ id: 'translation', label: 'Translation', url: `https://example.com/${overrides.id}.json`, fileName: 'translation.json' }],
    ...overrides,
  };
}

test('offline labels replace short language codes with full names', () => {
  assert.equal(normalizeOfflineLabel('Author — EN'), 'Author — English');
  assert.equal(normalizeOfflineLabel('Author — MALAYALAM'), 'Author — Malayalam');
  assert.equal(normalizeOfflineLabel('Tafsir — ur'), 'Tafsir — Urdu');
  assert.equal(normalizeOfflineLabel('Sahih Al-Bukhari'), 'Sahih Al-Bukhari');
});

test('offline languages use declarations, labels, and provider defaults', () => {
  assert.deepEqual(offlineDefinitionLanguages(definition({ id: 'quran-api:a', label: 'A — EN', languages: ['en'] })), ['en']);
  assert.deepEqual(offlineDefinitionLanguages(definition({ id: 'quran-api:b', label: 'B — MALAYALAM' })), ['ml']);
  assert.deepEqual(offlineDefinitionLanguages(definition({ id: 'quran-api:arabic', label: 'Quran Arabic — Quran Academy' })), ['ar']);
  assert.deepEqual(offlineDefinitionLanguages(definition({ id: 'tanzil:quran-uthmani', label: 'Tanzil Quran Text — Uthmani', providerId: 'tanzil' })), ['ar']);
  assert.deepEqual(offlineDefinitionLanguages(definition({ id: 'tanzil:en.hilali', label: 'Hilali & Khan — English', providerId: 'tanzil' })), ['en']);
  assert.deepEqual(offlineDefinitionLanguages(definition({ id: 'hadith-json:bukhari', label: 'Sahih Al-Bukhari', providerId: 'hadith-json', kind: 'hadith' })), ['ar', 'en']);
});

test('offline languages understand full language names used by tafsir catalogs', () => {
  assert.deepEqual(offlineDefinitionLanguages(definition({ id: 'tafsir-spa5k:thai', label: 'Thai Mokhtasar — thai', kind: 'tafsir' })), ['th']);
  assert.deepEqual(offlineDefinitionLanguages(definition({ id: 'tafsir-spa5k:pashto', label: 'Pashto Mokhtasar — pashto', kind: 'tafsir' })), ['ps']);
  assert.deepEqual(offlineDefinitionLanguages(definition({ id: 'tafsir-spa5k:khmer', label: 'Khmer Abridged — central khmer', kind: 'tafsir' })), ['km']);
  assert.deepEqual(offlineDefinitionLanguages(definition({ id: 'tafsir-spa5k:tagalog', label: 'Filipino (Tagalog) — tagalog', kind: 'tafsir' })), ['tl']);
  assert.deepEqual(offlineDefinitionLanguages(definition({ id: 'quranpedia:translation-1', label: 'French Translation — Français', providerId: 'quranpedia' })), ['fr']);
  assert.deepEqual(offlineDefinitionLanguages(definition({ id: 'quranpedia:translation-2', label: 'Kurdish Translation — Kurdî \\/ كوردی', providerId: 'quranpedia' })), ['ku']);
});

test('offline languages drop unknown codes and names', () => {
  assert.deepEqual(offlineDefinitionLanguages(definition({ id: 'tafsir-spa5k:bad', label: 'Broken — not-a-language', kind: 'tafsir', languages: ['not-a-language'] })), []);
  assert.deepEqual(offlineDefinitionLanguages(definition({ id: 'tafsir-spa5k:blank', label: 'Broken — ', kind: 'tafsir', languages: ['  '] })), []);
});

test('distinct editions with the same label are disambiguated', () => {
  const prepared = prepareOfflineDefinitions([
    definition({ id: 'quran-api:mal-a', label: 'Author — MALAYALAM' }),
    definition({ id: 'quran-api:mal-b', label: 'Author — ml' }),
  ]);
  assert.deepEqual(prepared.map(item => item.label), [
    'Author — Malayalam (mal-a)',
    'Author — Malayalam (mal-b)',
  ]);
  assert.deepEqual(prepared[0]?.languages, ['ml']);
});

test('retired providers are hidden from new offline catalog downloads', () => {
  const definitions = [
    definition({ id: 'hadith-json:bukhari', label: 'Sahih Al-Bukhari', providerId: 'hadith-json', kind: 'hadith' }),
    definition({ id: 'hadith-datasets:bukhari', label: 'Sahih Al-Bukhari', providerId: 'hadith-datasets', kind: 'hadith' }),
    definition({ id: 'sunnahcom:bukhari', label: 'Sahih Al-Bukhari', providerId: 'sunnahcom', kind: 'hadith' }),
  ];
  assert.deepEqual(withoutRetiredOfflineProviders(definitions).map(item => item.id), ['sunnahcom:bukhari']);
});

test('identical files are removed as duplicates', () => {
  const prepared = prepareOfflineDefinitions([
    definition({ id: 'quran-api:a', label: 'Author — English', parts: [{ id: 'translation', label: 'Translation', url: 'https://example.com/same.json', fileName: 'translation.json' }] }),
    definition({ id: 'quran-api:b', label: 'Author — English', parts: [{ id: 'translation', label: 'Translation', url: 'https://example.com/same.json', fileName: 'translation.json' }] }),
  ]);
  assert.equal(prepared.length, 1);
  assert.equal(prepared[0]?.id, 'quran-api:a');
});

test('duplicate labels remain unique when edition suffixes collide', () => {
  const prepared = prepareOfflineDefinitions([
    definition({ id: 'provider-a:bukhari:eng', providerId: 'provider-a', kind: 'hadith', label: 'Sahih Al-Bukhari — English' }),
    definition({ id: 'provider-b:bukhari:eng', providerId: 'provider-b', kind: 'hadith', label: 'Sahih Al-Bukhari — English' }),
  ]);
  const labels = prepared.map(item => item.label);
  assert.equal(new Set(labels).size, 2);
  assert.ok(labels.every(label => label.includes('provider-a') || label.includes('provider-b')));
});

test('duplicate label disambiguation avoids existing labels', () => {
  const prepared = prepareOfflineDefinitions([
    definition({ id: 'quran-api:unique', label: 'Author — English (a)' }),
    definition({ id: 'quran-api:a', label: 'Author — English' }),
    definition({ id: 'quran-api:b', label: 'Author — English' }),
  ]);
  const labels = prepared.map(item => item.label);
  assert.equal(new Set(labels).size, 3);
  assert.equal(labels[0], 'Author — English (a)');
});
