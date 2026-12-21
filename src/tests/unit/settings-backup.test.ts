import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SETTINGS } from '../../settings/model';
import {
  SETTINGS_BACKUP_TYPE,
  SETTINGS_RESET_SECTIONS,
  applySettingsValues,
  parseSettingsBackup,
  resetSettingsSection,
  serializeSettingsBackup,
} from '../../core/settings-backup';

test('settings backups round-trip all sections', () => {
  const custom = structuredClone(DEFAULT_SETTINGS);
  custom.quranProvider = 'alquran-cloud';
  custom.formatting.callout = 'note';
  custom.replacementRules.push({
    id: 'custom-test', language: 'en', title: 'Custom', description: '', from: 'Foo', to: 'Bar', enabled: true, caseSensitive: false,
  });
  custom.quickLensStyle.bold = true;
  custom.quranFetchLimit = 12;
  custom.commandVisibility['toggle-quick-lens'] = false;
  custom.lastQuranOptions.english = false;
  const raw = serializeSettingsBackup(custom, new Date('2026-01-02T03:04:05.000Z'));
  const envelope = JSON.parse(raw) as { type: string; exportedAt: string };
  assert.equal(envelope.type, SETTINGS_BACKUP_TYPE);
  assert.equal(envelope.exportedAt, '2026-01-02T03:04:05.000Z');
  const parsed = parseSettingsBackup(raw);
  assert.equal(parsed.quranProvider, 'alquran-cloud');
  assert.equal(parsed.formatting.callout, 'note');
  assert.equal(parsed.replacementRules.some(rule => rule.id === 'custom-test'), true);
  assert.equal(parsed.quickLensStyle.bold, true);
  assert.equal(parsed.quranFetchLimit, 12);
  assert.equal(parsed.commandVisibility['toggle-quick-lens'], false);
  assert.equal(parsed.lastQuranOptions.english, false);
});

test('settings backup parsing validates files and migrates older settings', () => {
  assert.throws(() => parseSettingsBackup('{'), /valid JSON/u);
  assert.throws(() => parseSettingsBackup('[]'), /not a settings backup/u);
  assert.throws(() => parseSettingsBackup('{"hello":"world"}'), /not a settings backup/u);
  assert.throws(() => parseSettingsBackup(JSON.stringify({ type: SETTINGS_BACKUP_TYPE })), /missing its settings/u);
  const migrated = parseSettingsBackup(JSON.stringify({ schemaVersion: 13, quranFetchLimit: 9999, formatting: { callout: 'warning' } }));
  assert.equal(migrated.schemaVersion, DEFAULT_SETTINGS.schemaVersion);
  assert.equal(migrated.quranFetchLimit, 500);
  assert.equal(migrated.formatting.callout, 'warning');
});

test('resetSettingsSection resets only the selected section', () => {
  const settings = structuredClone(DEFAULT_SETTINGS);
  settings.quranProvider = 'alquran-cloud';
  settings.formatting.callout = 'warning';
  settings.replacementRules.push({
    id: 'custom-test', language: 'en', title: 'Custom', description: '', from: 'Foo', to: 'Bar', enabled: true, caseSensitive: false,
  });
  settings.quickLensStyle.bold = true;
  settings.quranFetchLimit = 11;
  settings.debugMode = true;
  settings.commandVisibility['toggle-quick-lens'] = false;
  resetSettingsSection(settings, 'formatting');
  assert.equal(settings.formatting.callout, DEFAULT_SETTINGS.formatting.callout);
  assert.equal(settings.quranProvider, 'alquran-cloud');
  assert.equal(settings.quranFetchLimit, 11);
  resetSettingsSection(settings, 'providers');
  assert.equal(settings.quranProvider, DEFAULT_SETTINGS.quranProvider);
  assert.equal(settings.quranFetchLimit, 11);
  resetSettingsSection(settings, 'quick-lens');
  assert.equal(settings.quickLensStyle.bold, DEFAULT_SETTINGS.quickLensStyle.bold);
  resetSettingsSection(settings, 'text-conversions');
  assert.deepEqual(settings.replacementRules, DEFAULT_SETTINGS.replacementRules);
  assert.equal(settings.quranFetchLimit, 11);
  resetSettingsSection(settings, 'general');
  assert.equal(settings.quranFetchLimit, DEFAULT_SETTINGS.quranFetchLimit);
  assert.equal(settings.debugMode, false);
  assert.equal(settings.commandVisibility['toggle-quick-lens'], true);
  assert.deepEqual(SETTINGS_RESET_SECTIONS.map(section => section.id), ['providers', 'formatting', 'text-conversions', 'quick-lens', 'general', 'all']);
});

test('applySettingsValues keeps the target identity and reset all restores defaults', () => {
  const settings = structuredClone(DEFAULT_SETTINGS), reference = settings;
  const imported = structuredClone(DEFAULT_SETTINGS);
  imported.quranProvider = 'ummahapi'; imported.quickLensEnabled = false;
  applySettingsValues(settings, imported);
  assert.equal(settings, reference);
  assert.equal(settings.quranProvider, 'ummahapi');
  assert.equal(settings.quickLensEnabled, false);
  resetSettingsSection(settings, 'all');
  assert.deepEqual(settings, DEFAULT_SETTINGS);
});
