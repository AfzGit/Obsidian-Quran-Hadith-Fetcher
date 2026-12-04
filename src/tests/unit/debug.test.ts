import assert from 'node:assert/strict';
import test from 'node:test';
import { prependDebugCallout } from '../../core/debug.js';

test('debug output is a top-level Bug callout before the result', () => {
  const out = prependDebugCallout('> [!Quote] [Surah Al-Baqarah, 2:255]', [
    'Provider: Quranpedia (quranpedia)',
    'Resource: https://api.quranpedia.net/v1/translation/1948/2',
    'Fetched: GET https://api.quranpedia.net/v1/translation/1948/2',
  ]);
  assert.equal(
    out,
    '> [!Bug] Debug\n'
      + '> - Provider: Quranpedia (quranpedia)\n'
      + '> - Resource: https://api.quranpedia.net/v1/translation/1948/2\n'
      + '> - Fetched: GET https://api.quranpedia.net/v1/translation/1948/2\n'
      + '\n'
      + '> [!Quote] [Surah Al-Baqarah, 2:255]',
  );
});

test('subsequent debug output replaces the existing top-level block', () => {
  const first = prependDebugCallout('> [!Quote] Title', ['Provider: First']);
  const second = prependDebugCallout(first, ['Provider: Second']);
  assert.equal(second, '> [!Bug] Debug\n> - Provider: Second\n\n> [!Quote] Title');
});

test('legacy nested debug output is removed', () => {
  const legacy = '> [!Quote] Title\n>\n> > [!Bug] Debug\n> > - Provider: Old';
  assert.equal(prependDebugCallout(legacy, ['Provider: New']), '> [!Bug] Debug\n> - Provider: New\n\n> [!Quote] Title');
});

test('debug output leaves markdown unchanged without lines', () => {
  assert.equal(prependDebugCallout('> [!Quote] Title', []), '> [!Quote] Title');
});
