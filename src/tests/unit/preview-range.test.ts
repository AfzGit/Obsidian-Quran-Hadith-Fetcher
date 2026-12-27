import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decrementHadithEndReference, decrementHadithStartReference, decrementQuranEnd, decrementQuranStart,
  incrementHadithEndReference, incrementHadithStartReference, incrementQuranEnd, incrementQuranStart,
  isHadithRangeReference, isQuranRangeReference, shiftHadithValue,
} from '../../core/preview-range';
import type { HadithReference } from '../../domain/models';

test('Quran boundary commands adjust only start or end and clamp at Surah edges', () => {
  const range = { kind: 'quran' as const, surah: 2, startAyah: 2, endAyah: 4 };
  assert.equal(decrementQuranStart(range).startAyah, 1);
  assert.equal(decrementQuranStart(range).endAyah, 4);
  assert.equal(incrementQuranStart(range).startAyah, 3);
  assert.equal(incrementQuranStart(range).endAyah, 4);
  assert.equal(decrementQuranEnd(range).endAyah, 3);
  assert.equal(decrementQuranEnd(range).startAyah, 2);
  assert.equal(incrementQuranEnd(range).endAyah, 5);
  assert.equal(isQuranRangeReference(range), true);
  assert.equal(isQuranRangeReference({ ...range, endAyah: 2 }), false);
  assert.equal(incrementQuranStart({ ...range, startAyah: 4, endAyah: 4 }).startAyah, 4);
  assert.equal(decrementQuranStart({ ...range, startAyah: 1 }).startAyah, 1);
  const last = { kind: 'quran' as const, surah: 1, startAyah: 1, endAyah: 7 };
  assert.equal(incrementQuranEnd(last).endAyah, 7);
  assert.equal(incrementQuranStart({ ...range, startAyah: 3, endAyah: 4 }).startAyah, 4);
});

test('Hadith boundary commands adjust only start or end and collapse a single-ayah range', () => {
  const range: HadithReference = { kind: 'hadith', collectionId: 'bukhari', hadithNumber: 2, endHadithNumber: 4 };
  assert.equal(decrementHadithStartReference(range).hadithNumber, 1);
  assert.equal(decrementHadithStartReference(range).endHadithNumber, 4);
  assert.equal(incrementHadithStartReference(range).hadithNumber, 3);
  assert.equal(incrementHadithStartReference(range).endHadithNumber, 4);
  assert.equal(decrementHadithEndReference(range).endHadithNumber, 3);
  assert.equal(decrementHadithEndReference(range).hadithNumber, 2);
  assert.equal(incrementHadithEndReference(range).endHadithNumber, 5);
  assert.equal(isHadithRangeReference(range), true);
  const nearStart: HadithReference = { kind: 'hadith', collectionId: 'bukhari', hadithNumber: 2, endHadithNumber: 3 };
  assert.deepEqual(incrementHadithStartReference(nearStart), { kind: 'hadith', collectionId: 'bukhari', hadithNumber: 3 });
  const nearEnd: HadithReference = { kind: 'hadith', collectionId: 'bukhari', hadithNumber: 2, endHadithNumber: 3 };
  assert.deepEqual(decrementHadithEndReference(nearEnd), { kind: 'hadith', collectionId: 'bukhari', hadithNumber: 2 });
  assert.equal(isHadithRangeReference({ kind: 'hadith', collectionId: 'bukhari', hadithNumber: 3 }), false);
  assert.equal(shiftHadithValue('204a', -1, 1), '203a');
});

test('Hadith boundary commands step lettered suffixes without inverting ranges', () => {
  const range: HadithReference = { kind: 'hadith', collectionId: 'muslim', hadithNumber: '204a', endHadithNumber: '204c' };
  assert.deepEqual(incrementHadithStartReference(range), { ...range, hadithNumber: '204b' });
  assert.deepEqual(decrementHadithStartReference(range), range);
  assert.deepEqual(decrementHadithEndReference(range), { ...range, endHadithNumber: '204b' });
  assert.deepEqual(incrementHadithEndReference(range), { ...range, endHadithNumber: '204d' });
  const nearStart: HadithReference = { kind: 'hadith', collectionId: 'muslim', hadithNumber: '204b', endHadithNumber: '204c' };
  assert.deepEqual(incrementHadithStartReference(nearStart), { kind: 'hadith', collectionId: 'muslim', hadithNumber: '204c' });
  assert.deepEqual(decrementHadithEndReference(nearStart), { kind: 'hadith', collectionId: 'muslim', hadithNumber: '204b' });
  const atZ: HadithReference = { kind: 'hadith', collectionId: 'muslim', hadithNumber: '204z', endHadithNumber: '205a' };
  assert.deepEqual(incrementHadithStartReference(atZ), atZ);
});
