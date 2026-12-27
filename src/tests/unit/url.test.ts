import assert from 'node:assert/strict';
import test from 'node:test';
import { buildHadithSourceUrl, hadithLinkDestinationForReference, makeQuranUrl, providerDisplayLabel } from '../../core/url';


test('Quran Unlocked source URL can use a selected translation',()=>{
  assert.equal(makeQuranUrl('quran-unlocked','',2,1,1,'en-pickthall'),'https://quran.islamunlocked.com/quran/en-pickthall/quran:2:1');
});

test('Quran Unlocked source URL uses the Hilali-Khan translation route',()=>{
  assert.equal(makeQuranUrl('quran-unlocked','',16,24,24),'https://quran.islamunlocked.com/quran/en-hilali-khan/quran:16:24');
});


test('Quran Unlocked range URL includes the ending ayah',()=>{
  assert.equal(makeQuranUrl('quran-unlocked','',2,255,256),'https://quran.islamunlocked.com/quran/en-hilali-khan/quran:2:255-256');
});

test('Quran Unlocked range URL matches the public site route exactly',()=>{
  assert.equal(makeQuranUrl('quran-unlocked','',2,75,80,'hilali-khan'),'https://quran.islamunlocked.com/quran/en-hilali-khan/quran:2:75-80');
});

test('custom Quran URL templates require $surah and reject unknown placeholders',()=>{
  assert.equal(
    makeQuranUrl('custom','https://example.com/$surah/$ayah-$ayahlast',2,255,257),
    'https://example.com/2/255-257',
  );
  assert.throws(() => makeQuranUrl('custom','https://example.com/$ayah',2,255,255),/URL template must contain \$surah/u);
  assert.throws(() => makeQuranUrl('custom','https://example.com/$surah/$unknown',2,255,255),/Unknown URL placeholders: \$unknown/u);
});

test('provider picker labels show domains for sites and paths for repositories',()=>{
  assert.equal(providerDisplayLabel('hadith-api','https://github.com/fawazahmed0/hadith-api'),'hadith-api (github.com/fawazahmed0/hadith-api)');
  assert.equal(providerDisplayLabel('Al Quran Cloud','https://alquran.cloud'),'Al Quran Cloud (alquran.cloud)');
  assert.equal(providerDisplayLabel('Tanzil','https://tanzil.net/trans/'),'Tanzil (tanzil.net)');
  assert.equal(providerDisplayLabel('QuranEnc','https://quranenc.com/en/home'),'QuranEnc (quranenc.com)');
  assert.equal(providerDisplayLabel('Quranpedia','https://api.quranpedia.net/'),'Quranpedia (api.quranpedia.net)');
  assert.equal(providerDisplayLabel('UmmahAPI','https://ummahapi.com/api/docs'),'UmmahAPI (ummahapi.com)');
  assert.equal(providerDisplayLabel('Quran Unlocked','https://quran.islamunlocked.com/quran'),'Quran Unlocked (quran.islamunlocked.com)');
});

test('Hadith destination URLs use canonical references',()=>{
  assert.equal(buildHadithSourceUrl('sunnah','muslim','204a'),'https://sunnah.com/muslim:204a');
  assert.equal(buildHadithSourceUrl('hadithhub','bukhari',202),'https://hadithhub.com/bukhari:202');
});

test('canonical Sahih Muslim references default to Sunnah.com for API-backed providers',()=>{
  assert.equal(hadithLinkDestinationForReference('provider','hadith-api','muslim',false),'sunnah');
  assert.equal(hadithLinkDestinationForReference('provider','hadith-json','muslim',false),undefined);
  assert.equal(hadithLinkDestinationForReference('provider','hadith-api','muslim',true),undefined);
  assert.equal(hadithLinkDestinationForReference('hadithhub','hadith-api','muslim',false),'hadithhub');
  assert.equal(hadithLinkDestinationForReference('hadithhub','hadith-datasets','bukhari',false),'hadithhub');
  assert.equal(hadithLinkDestinationForReference('provider','hadith-datasets','bukhari',false),undefined);
});

