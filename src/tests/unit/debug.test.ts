import assert from 'node:assert/strict';
import test from 'node:test';
import { appendDebugCallout } from '../../core/debug.js';

test('debug callout appends a nested Bug callout with exact source lines', () => {
  const out = appendDebugCallout('> [!Quote] [Surah Al-Baqarah, 2:255]', [
    'Provider: Quranpedia (quranpedia)',
    'Resource: https://api.quranpedia.net/v1/translation/1948/2',
    'Fetched: GET https://api.quranpedia.net/v1/translation/1948/2',
  ]);
  assert.equal(
    out,
    '> [!Quote] [Surah Al-Baqarah, 2:255]\n'
      + '>\n'
      + '> > [!Bug] Debug\n'
      + '> > - Provider: Quranpedia (quranpedia)\n'
      + '> > - Resource: https://api.quranpedia.net/v1/translation/1948/2\n'
      + '> > - Fetched: GET https://api.quranpedia.net/v1/translation/1948/2',
  );
});

test('debug callout leaves markdown unchanged without lines', () => {
  assert.equal(appendDebugCallout('> [!Quote] Title', []), '> [!Quote] Title');
});
