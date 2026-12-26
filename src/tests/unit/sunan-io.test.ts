import assert from 'node:assert/strict';
import test from 'node:test';
import type { HttpClient } from '../../core/http.js';
import { AppError } from '../../core/errors.js';
import { SunanIoProvider } from '../../providers/sunan-io/provider.js';

const signal = (): AbortSignal => new AbortController().signal;
const translation = (id: 'en' | 'fr' = 'en') => ({
  id, language: id, name: id === 'en' ? 'English' : 'French', providerId: 'sunan-io',
});
const sourceXml = `<مسألة><رقم_حديث نوع="مطبوع">204 </رقم_حديث><حديث><رقم_حديث نوع="مطبوع">204 </رقم_حديث><مصطلح_صيغ><صيغة_تحديث>حَدَّثَنَا </صيغة_تحديث></مصطلح_صيغ><راوي>قُتَيْبَةُ</راوي> قَالَ : <متن>لَمَّا أُنْزِلَتْ هَذِهِ الْآيَةُ &quot;وأنذر&quot;</متن></حديث></مسألة>`;

function fakeHttp(handler: (body: Record<string, unknown>, url: string) => unknown, calls: Array<{ url: string; body: Record<string, unknown> }> = []): HttpClient {
  return {
    getText: async () => { throw new Error('getText should not be used'); },
    getJson: async () => { throw new Error('getJson should not be used'); },
    postJson: async <T>(url: string, body: unknown) => {
      const record = body as Record<string, unknown>;
      calls.push({ url, body: record });
      return { status: 200, json: handler(record, url) as T, headers: {} };
    },
  };
}

test('Sunan.io exposes its collection catalog and English/French translations without network', async () => {
  const provider = new SunanIoProvider(fakeHttp(() => { throw new Error('network should not be used'); }), () => false);
  assert.equal(provider.metadata.name, 'Sunan.io (AI Translated)');
  const collections = await provider.listCollections({ signal: signal() });
  assert.equal(collections.length, 33);
  assert.equal(collections.find(item => item.id === 'bukhari')?.name, 'Sahih Al-Bukhari');
  assert.ok(collections.some(item => item.id === 'humaydi'));
  assert.ok(collections.some(item => item.id === 'marasil'));
  const translations = await provider.listTranslations({ signal: signal() });
  assert.deepEqual(translations.map(item => item.id), ['en', 'fr']);
});

test('Sunan.io resolves printed Sahih Muslim lettered narrations and splits the sanad', async () => {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const provider = new SunanIoProvider(fakeHttp(body => {
    if (body.op === 'number_search') {
      assert.equal(body.bookId, 2);
      assert.equal(body.number, '204');
      assert.equal(body.numbering, 'printed');
      return { items: [
        { id: 12132, number: '204', printedNumbers: [{ edition: 'edition', number: '204' }] },
        { id: 12133, number: '204' },
      ] };
    }
    if (body.op === 'hadith' && body.id === 12132) return { text: 'fallback', sourceXml, entry: { chapter: 'باب' } };
    if (body.op === 'content_translations' && body.entityId === 12132) {
      return [{ text: 'English translation\r\n\r\n\r\n204 — ...' }];
    }
    throw new Error(`unexpected query: ${JSON.stringify(body)}`);
  }, calls), () => true);

  const result = await provider.fetchHadith(
    { kind: 'hadith', collectionId: 'muslim', hadithNumber: '204a' },
    translation('en'),
    { signal: signal() },
  );
  assert.equal(result.reference.hadithNumber, '204a');
  assert.equal(result.collectionName, 'Sahih Muslim');
  assert.equal(result.title, 'باب');
  assert.equal(result.arabicIsnad, 'حَدَّثَنَا قُتَيْبَةُ قَالَ :');
  assert.equal(result.arabic, 'لَمَّا أُنْزِلَتْ هَذِهِ الْآيَةُ "وأنذر"');
  assert.equal(result.english, 'English translation\n\n204 — ...');
  assert.equal(result.source.sourceUrl, 'https://sunan.io/en/book/sahih-muslim/text/12132');
  assert.equal(result.source.translationId, 'en');
  assert.equal(result.grades.length, 0);
  assert.deepEqual(calls.map(item => item.body.op), ['number_search', 'hadith', 'content_translations']);
  assert.equal(calls[0]?.url, 'https://sunan.io/api/query');
});

test('Sunan.io uses the French entry URL when French is selected and indexes the second narration', async () => {
  const provider = new SunanIoProvider(fakeHttp(body => {
    if (body.op === 'number_search') return { items: [{ id: 12132 }, { id: 12133 }] };
    if (body.op === 'hadith') return { text: 'النص العربي', entry: {} };
    if (body.op === 'content_translations') {
      assert.equal(body.language, 'fr');
      return [{ text: 'Traduction française' }];
    }
    throw new Error(`unexpected query: ${JSON.stringify(body)}`);
  }));

  const result = await provider.fetchHadith(
    { kind: 'hadith', collectionId: 'muslim', hadithNumber: '204b' },
    translation('fr'),
    { signal: signal() },
  );
  assert.equal(result.english, 'Traduction française');
  assert.equal(result.source.sourceUrl, 'https://sunan.io/fr/book/sahih-muslim/text/12133');
});

test('Sunan.io reports a missing lettered narration as a parse miss for the Muslim probe', async () => {
  let detailCalls = 0;
  const provider = new SunanIoProvider(fakeHttp(body => {
    if (body.op === 'number_search') return { items: [{ id: 12132 }, { id: 12133 }] };
    detailCalls++;
    return {};
  }));
  await assert.rejects(
    () => provider.fetchHadith({ kind: 'hadith', collectionId: 'muslim', hadithNumber: '204c' }, translation('en'), { signal: signal() }),
    (error: unknown) => error instanceof AppError && error.kind === 'parse' && /204c/u.test(error.message),
  );
  assert.equal(detailCalls, 0);
});

test('Sunan.io uses Harf numbering when requested or for Muwatta Malik', async () => {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const provider = new SunanIoProvider(fakeHttp(body => {
    if (body.op === 'number_search') {
      assert.equal(body.numbering, 'harf');
      return { items: [{ id: body.bookId === 2 ? 11818 : 20614 }] };
    }
    if (body.op === 'hadith') return { text: 'AR' };
    if (body.op === 'content_translations') return [];
    throw new Error(`unexpected body: ${JSON.stringify(body)}`);
  }, calls));

  const harf = await provider.fetchHadith(
    { kind: 'hadith', collectionId: 'muslim', hadithNumber: '204', referenceSystem: 'provider' },
    translation('en'),
    { signal: signal() },
  );
  assert.match(harf.source.sourceUrl, /\/text\/11818$/u);
  const malik = await provider.fetchHadith(
    { kind: 'hadith', collectionId: 'malik', hadithNumber: 1 },
    translation('en'),
    { signal: signal() },
  );
  assert.match(malik.source.sourceUrl, /\/text\/20614$/u);
  assert.deepEqual(calls.filter(item => item.body.op === 'number_search').map(item => item.body.numbering), ['harf', 'harf']);
});

test('Sunan.io converts a numeric query rejection into a parse miss', async () => {
  const provider = new SunanIoProvider({
    getText: async () => { throw new Error('unused'); },
    getJson: async () => { throw new Error('unused'); },
    postJson: async () => { throw new AppError('HTTP Code 400', 'http', 400); },
  }, () => false);
  await assert.rejects(
    () => provider.fetchHadith({ kind: 'hadith', collectionId: 'bukhari', hadithNumber: 1 }, translation('en'), { signal: signal() }),
    (error: unknown) => error instanceof AppError && error.kind === 'parse',
  );
});

test('Sunan.io builds search resource URLs and supports cached ranges', async () => {
  let calls = 0;
  const provider = new SunanIoProvider(fakeHttp(body => {
    calls++;
    if (body.op === 'number_search') return { items: [{ id: Number(body.number) + 100 }] };
    if (body.op === 'hadith') return { text: `AR${body.id}` };
    if (body.op === 'content_translations') return [];
    throw new Error(`unexpected body: ${JSON.stringify(body)}`);
  }), () => true);
  assert.equal(
    provider.hadithResourceUrl({ kind: 'hadith', collectionId: 'muslim', hadithNumber: '204a' }, 'fr'),
    'https://sunan.io/fr/search/number?books=2&number=204',
  );
  assert.equal(
    provider.hadithResourceUrl({ kind: 'hadith', collectionId: 'muslim', hadithNumber: '204', referenceSystem: 'provider' }, 'en'),
    'https://sunan.io/en/search/number?books=2&number=204&numbering=harf',
  );
  assert.equal(
    provider.hadithResourceUrl({ kind: 'hadith', collectionId: 'malik', hadithNumber: 1 }),
    'https://sunan.io/en/search/number?books=7&number=1&numbering=harf',
  );
  const reference = { kind: 'hadith' as const, collectionId: 'bukhari', hadithNumber: 1, endHadithNumber: 2 };
  const results = await provider.fetchHadithRange(reference, translation('en'), { signal: signal() });
  assert.deepEqual(results.map(item => item.arabic), ['AR101', 'AR102']);
  assert.equal(await provider.isRangeCached([reference], 'en'), true);
  assert.equal(calls, 6);
  await provider.fetchHadithRange(reference, translation('en'), { signal: signal() });
  assert.equal(calls, 6);
});

test('Sunan.io health check reports unavailable services and success', async () => {
  const ok = new SunanIoProvider(fakeHttp(body => {
    assert.equal(body.op, 'status');
    return { available: true };
  }), () => false);
  assert.equal((await ok.healthCheck({ signal: signal() })).ok, true);
  const down = new SunanIoProvider(fakeHttp(() => ({ available: false })), () => false);
  const health = await down.healthCheck({ signal: signal() });
  assert.equal(health.ok, false);
  assert.equal(health.errorKind, 'parse');
});
