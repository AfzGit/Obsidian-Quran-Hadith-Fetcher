import assert from 'node:assert/strict';
import test from 'node:test';
import {
  downloadDomain,
  downloadProgressTitle,
  formatByteSize,
  installSuccessMessage,
  removeSuccessMessage,
  shouldOfferOfflineBookDownload,
} from '../../core/offline-feedback.js';
import type { InstalledOfflineDatabase } from '../../domain/offline.js';

test('download notices show the actual source domain', () => {
  assert.equal(downloadDomain('https://github.com/AfzGit/repo/releases/download/tag/book.json'), 'github.com');
  assert.equal(downloadDomain('https://hadithunlocked.com/bukhari.json'), 'hadithunlocked.com');
  assert.equal(downloadDomain('https://cdn.jsdelivr.net/gh/example/data.json'), 'cdn.jsdelivr.net');
  assert.equal(downloadDomain(undefined), 'provider');
  assert.equal(downloadDomain('not a URL'), 'provider');
  assert.equal(downloadProgressTitle('Sahih Al-Bukhari', 'github.com'), 'Download Sahih Al-Bukhari from github.com');
});

test('download sizes are human readable', () => {
  assert.equal(formatByteSize(0), '0 B');
  assert.equal(formatByteSize(512), '512 B');
  assert.equal(formatByteSize(1024), '1 KB');
  assert.equal(formatByteSize(1536), '1.5 KB');
  assert.equal(formatByteSize(15 * 1024 * 1024), '15 MB');
});

test('install and removal success messages include useful details', () => {
  const installed: InstalledOfflineDatabase = {
    id: 'sunnahcom:bukhari',
    providerId: 'sunnahcom',
    kind: 'hadith',
    label: 'Sahih Al-Bukhari',
    description: 'Book',
    installedAt: Date.now(),
    sizeBytes: 15 * 1024 * 1024,
    parts: ['book'],
  };
  assert.equal(
    installSuccessMessage(installed, 'github.com'),
    'Downloaded and installed Sahih Al-Bukhari from github.com. 15 MB across 1 part.',
  );
  assert.equal(removeSuccessMessage('Sahih Al-Bukhari', 15 * 1024 * 1024), 'Removed Sahih Al-Bukhari. Freed 15 MB.');
  assert.equal(removeSuccessMessage('Sahih Al-Bukhari', 0), 'Removed Sahih Al-Bukhari.');
});

test('every remote fetch failure offers a book download except cancellation and validation', () => {
  for (const kind of ['network', 'http', 'timeout', 'parse', 'unknown'] as const) {
    assert.equal(shouldOfferOfflineBookDownload(kind, true), true, kind);
  }
  assert.equal(shouldOfferOfflineBookDownload('cancelled', true), false);
  assert.equal(shouldOfferOfflineBookDownload('validation', true), false);
  assert.equal(shouldOfferOfflineBookDownload('http', false), false);
});
