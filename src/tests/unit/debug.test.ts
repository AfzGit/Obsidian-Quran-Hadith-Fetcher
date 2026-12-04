import assert from 'node:assert/strict';
import test from 'node:test';
import { debugSourceLines, prependDebugCallout } from '../../core/debug.js';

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

test('debug output supports nested list lines', () => {
  const out = prependDebugCallout('> [!Quote] Title', [
    '🧩 Provider: hadith-api (hadith-api)',
    '📚 Sources:',
    '  - ✅ 1: online',
    '  - ❌ 2: failed',
  ]);
  assert.equal(
    out,
    '> [!Bug] Debug\n'
      + '> - 🧩 Provider: hadith-api (hadith-api)\n'
      + '> - 📚 Sources:\n'
      + '>   - ✅ 1: online\n'
      + '>   - ❌ 2: failed\n'
      + '\n'
      + '> [!Quote] Title',
  );
});

test('per-item sources report mixed origins in input order', () => {
  assert.deepEqual(
    debugSourceLines([
      { position: 2, source: 'cache' },
      { position: 1, source: 'online' },
      { position: 3, source: 'offline (hadith-api:bukhari:eng)' },
      { position: 4, source: 'online', error: 'ERROR: HTTP Code 404' },
    ]),
    [
      '  - ✅ 1: 🌐 online',
      '  - ✅ 2: ⚡ cache',
      '  - ✅ 3: 💾 offline (hadith-api:bukhari:eng)',
      '  - ❌ 4: 🌐 online — ERROR: HTTP Code 404',
    ],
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
