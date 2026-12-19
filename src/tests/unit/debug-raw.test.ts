import assert from 'node:assert/strict';
import test from 'node:test';
import { rawHadithCallout, rawQuranCallout } from '../../core/debug-raw.js';
import { DEFAULT_HADITH_OPTIONS, DEFAULT_QURAN_OPTIONS } from '../../settings/model.js';
import type { HadithResult, QuranResult, TafsirResult } from '../../domain/models.js';

const quranResult: QuranResult = {
  kind: 'quran',
  reference: { kind: 'quran', surah: 2, startAyah: 255, endAyah: 255 },
  surahName: 'Al-Baqarah',
  ayahs: [{
    reference: { kind: 'quran', surah: 2, startAyah: 255, endAyah: 255 },
    arabic: 'اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ',
    translation: { id: 'en.hilali', language: 'en', name: 'English', providerId: 'test', text: 'Allah! La ilaha illa Huwa (SAW) — Ayât' },
    footnotes: [{ number: 1, text: 'Raw footnote SAW' }],
  }],
  source: { providerId: 'test', providerName: 'Test', sourceUrl: 'https://example.test/2/255', retrievedAt: '2026-01-01T00:00:00.000Z' },
};
const tafsirResult: TafsirResult = {
  kind: 'tafsir',
  reference: quranResult.reference,
  name: 'Test Tafsir',
  language: 'en',
  ayahs: [{ reference: quranResult.reference, text: 'Raw tafsir SAW' }],
  source: { providerId: 'tafsir', providerName: 'Tafsir', sourceUrl: 'https://example.test/tafsir', retrievedAt: '2026-01-01T00:00:00.000Z' },
};
const hadithResult: HadithResult = {
  kind: 'hadith',
  reference: { kind: 'hadith', collectionId: 'bukhari', hadithNumber: 1 },
  collectionName: 'Sahih Al-Bukhari',
  arabicIsnad: 'Raw Arabic isnad',
  arabic: 'Raw Arabic text',
  englishIsnad: 'Raw English isnad SAW',
  english: 'Raw English text SAW — Ayât',
  grades: [{ id: 'sahih', text: 'Sahih SAW', author: 'Raw Author' }],
  source: { providerId: 'test', providerName: 'Test', sourceUrl: 'https://example.test/hadith/1', retrievedAt: '2026-01-01T00:00:00.000Z' },
};

test('raw Quran debug text keeps unconverted provider text and has no callout markup', () => {
  const raw = rawQuranCallout(quranResult, tafsirResult, { ...DEFAULT_QURAN_OPTIONS, quranFootnotes: true, tafsir: true });
  assert.match(raw, /Al-Baqarah 2:255/);
  assert.match(raw, /اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ/);
  assert.match(raw, /Allah! La ilaha illa Huwa \(SAW\) — Ayât/);
  assert.match(raw, /Raw footnote SAW/);
  assert.match(raw, /Raw tafsir SAW/);
  assert.equal(raw.includes('> [!' ), false);
  assert.equal(raw.includes('ﷺ'), false);
  assert.equal(raw.includes('Ayah'), false);
});

test('raw Hadith debug text keeps unconverted provider text and grading', () => {
  const raw = rawHadithCallout(hadithResult, { ...DEFAULT_HADITH_OPTIONS });
  assert.match(raw, /Sahih Al-Bukhari 1/);
  assert.match(raw, /Raw Arabic isnad/);
  assert.match(raw, /Raw Arabic text/);
  assert.match(raw, /Raw English isnad SAW/);
  assert.match(raw, /Raw English text SAW — Ayât/);
  assert.match(raw, /Sahih SAW — Raw Author/);
  assert.equal(raw.includes('> [!' ), false);
  assert.equal(raw.includes('ﷺ'), false);
});
