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

test('install notices distinguish the download size from the installed size', () => {
  const installed: InstalledOfflineDatabase = {
    id: 'quranpedia:core',
    providerId: 'quranpedia',
    kind: 'quran',
    label: 'Quranpedia — Core Database',
    description: 'Quran',
    installedAt: Date.now(),
    sizeBytes: 8 * 1024 * 1024,
    parts: ['dataset'],
  };
  assert.equal(
    installSuccessMessage(installed, 'github.com', 1.6 * 1024 * 1024),
    'Downloaded and installed Quranpedia — Core Database from github.com. 1.6 MB download, 8 MB installed across 1 part.',
  );
  // Equal or unknown download sizes keep the original concise message.
  assert.equal(
    installSuccessMessage(installed, 'github.com', 8 * 1024 * 1024),
    'Downloaded and installed Quranpedia — Core Database from github.com. 8 MB across 1 part.',
  );
  assert.equal(
    installSuccessMessage(installed, 'github.com'),
    'Downloaded and installed Quranpedia — Core Database from github.com. 8 MB across 1 part.',
  );
});

test('only provider-availability failures offer a book download', () => {
  assert.equal(shouldOfferOfflineBookDownload('network', undefined, true), true);
  assert.equal(shouldOfferOfflineBookDownload('timeout', undefined, true), true);
  assert.equal(shouldOfferOfflineBookDownload('http', 429, true), true);
  assert.equal(shouldOfferOfflineBookDownload('http', 500, true), true);
  assert.equal(shouldOfferOfflineBookDownload('http', 503, true), true);
  assert.equal(shouldOfferOfflineBookDownload('http', 408, true), true);
  assert.equal(shouldOfferOfflineBookDownload('http', 403, true), true);
  assert.equal(shouldOfferOfflineBookDownload('http', undefined, true), true);
  assert.equal(shouldOfferOfflineBookDownload('http', 404, true), false);
  assert.equal(shouldOfferOfflineBookDownload('http', 400, true), false);
  assert.equal(shouldOfferOfflineBookDownload('parse', undefined, true), false);
  assert.equal(shouldOfferOfflineBookDownload('parse', 404, true), false);
  assert.equal(shouldOfferOfflineBookDownload('unknown', undefined, true), false);
  assert.equal(shouldOfferOfflineBookDownload('cancelled', undefined, true), false);
  assert.equal(shouldOfferOfflineBookDownload('validation', undefined, true), false);
  assert.equal(shouldOfferOfflineBookDownload('http', 429, false), false);
});
