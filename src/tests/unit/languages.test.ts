import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isValidLanguageCode,
  languageName,
  languageTextLabel,
  normalizeLanguageCode,
  sanitizeLanguageCode,
} from '../../core/languages.js';

test('language names and native names normalize to ISO codes', () => {
  assert.equal(normalizeLanguageCode('English'), 'en');
  assert.equal(normalizeLanguageCode('thai'), 'th');
  assert.equal(normalizeLanguageCode('Pashto'), 'ps');
  assert.equal(normalizeLanguageCode('central khmer'), 'km');
  assert.equal(normalizeLanguageCode('Kurdî \\/ كوردی'), 'ku');
  assert.equal(normalizeLanguageCode('Norsk (bokmål \\/ riksmål)'), 'no');
});

test('language code validation accepts codes and script/region tags only', () => {
  assert.equal(sanitizeLanguageCode(' EN '), 'en');
  assert.equal(sanitizeLanguageCode('aa'), 'aa');
  assert.equal(sanitizeLanguageCode('zh-hant'), 'zh-hant');
  assert.equal(sanitizeLanguageCode('en-gb'), 'en-gb');
  assert.equal(sanitizeLanguageCode('not-a-language'), undefined);
  assert.equal(sanitizeLanguageCode('abcdef'), undefined);
  assert.equal(sanitizeLanguageCode(''), undefined);
  assert.equal(isValidLanguageCode('English'), true);
  assert.equal(isValidLanguageCode('Klingon-ish'), false);
});

test('display names replace raw codes, including obscure but valid ones', () => {
  assert.equal(languageName('aa'), 'Afar');
  assert.equal(languageName('th'), 'Thai');
  assert.equal(languageName('ps'), 'Pashto');
  assert.equal(languageName('yau'), 'Yau');
});

test('translation labels use the configured language display name', () => {
  assert.equal(languageTextLabel('en'), 'English Text');
  assert.equal(languageTextLabel('fr'), 'French Text');
  assert.equal(languageTextLabel('Arabic'), 'Arabic Text');
});

test('prototype property names are handled as unknown languages', () => {
  for (const value of ['constructor', '__proto__', 'toString', 'valueOf', 'hasOwnProperty']) {
    assert.doesNotThrow(() => normalizeLanguageCode(value));
    assert.equal(typeof normalizeLanguageCode(value), 'string');
    assert.equal(sanitizeLanguageCode(value), undefined);
    assert.equal(typeof languageName(value), 'string');
    assert.doesNotThrow(() => languageTextLabel(value));
  }
});

test('unknown language normalization is not sticky across casing', () => {
  assert.equal(normalizeLanguageCode('Klingon'), 'klingon');
  assert.equal(normalizeLanguageCode('klingon'), 'klingon');
  assert.equal(normalizeLanguageCode('Elvish'), 'elvish');
  assert.equal(normalizeLanguageCode('elvish'), 'elvish');
  assert.equal(sanitizeLanguageCode('Klingon'), undefined);
});

test('Chinese aliases accept common spaced spellings', () => {
  assert.equal(normalizeLanguageCode('Chinese (Traditional)'), 'zh-hant');
  assert.equal(normalizeLanguageCode('chinese (simplified)'), 'zh-hans');
  assert.match(languageName('zh-hant'), /Chinese/u);
  assert.match(languageName('zh-hans'), /Chinese/u);
});
