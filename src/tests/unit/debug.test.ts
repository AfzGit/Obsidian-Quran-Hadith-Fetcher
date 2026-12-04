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
    '  - ✅ Sahih Al-Bukhari 12: online',
    '  - ❌ Sahih Al-Bukhari 13: failed',
  ]);
  assert.equal(
    out,
    '> [!Bug] Debug\n'
      + '> - 🧩 Provider: hadith-api (hadith-api)\n'
      + '> - 📚 Sources:\n'
      + '>   - ✅ Sahih Al-Bukhari 12: online\n'
      + '>   - ❌ Sahih Al-Bukhari 13: failed\n'
      + '\n'
      + '> [!Quote] Title',
  );
});

test('per-item sources report mixed origins in input order', () => {
  assert.deepEqual(
    debugSourceLines([
      { order: 2, label: 'Sahih Al-Bukhari 13', source: 'cache' },
      { order: 1, label: 'Sahih Al-Bukhari 12', source: 'online' },
      { order: 3, label: 'Sahih Muslim 204a', source: 'offline (hadith-api:muslim:eng)' },
      { order: 4, label: 'Sahih Al-Bukhari 14', source: 'online', error: 'ERROR: HTTP Code 404' },
    ]),
    [
      '  - ✅ Sahih Al-Bukhari 12: 🌐 online',
      '  - ✅ Sahih Al-Bukhari 13: ⚡ cache',
      '  - ✅ Sahih Muslim 204a: 💾 offline (hadith-api:muslim:eng)',
      '  - ❌ Sahih Al-Bukhari 14: 🌐 online — ERROR: HTTP Code 404',
    ],
  );
});

test('per-ayah Quran sources preserve reference labels and mixed origins', () => {
  assert.deepEqual(
    debugSourceLines([
      { order: 2, label: '2:256', source: 'cache' },
      { order: 1, label: '2:255', source: 'online' },
      { order: 3, label: '2:257', source: 'offline (quranpedia:translation-1948)' },
      { order: 4, label: '2:258', source: 'online', error: 'ERROR: No Quran text was returned for 2:258.' },
    ]),
    [
      '  - ✅ 2:255: 🌐 online',
      '  - ✅ 2:256: ⚡ cache',
      '  - ✅ 2:257: 💾 offline (quranpedia:translation-1948)',
      '  - ❌ 2:258: 🌐 online — ERROR: No Quran text was returned for 2:258.',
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
