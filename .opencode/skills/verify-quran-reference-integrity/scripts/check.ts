/**
 * Exhaustive check of the Quran reference domain.
 *
 * Scope: every surah/ayah pair in the authoritative table, every range up to
 * five ayahs at every valid start, every full-surah range, and generated
 * out-of-domain references. No sampling inside the domain.
 */
import {
  AYAH_COUNTS,
} from '@src/parsing/validation';
import { parseQuranReference } from '@src/parsing/references';
import { validateQuranReference } from '@src/parsing/validation';
import { quranReferenceLabel } from '@src/core/reference-navigation';

interface Failure { property: string; detail: string }
const failures: Failure[] = [];
const MAX_REPORTED = 20;

function record(property: string, detail: string): void {
  if (failures.length < MAX_REPORTED) failures.push({ property, detail });
}

function same(a: number, b: number): boolean { return a === b; }

// P0 — the table itself is the domain both validation and clamping trust.
// This canonical copy is deliberately independent: a check that reads only the
// table under test cannot notice a wrong count, because it uses that wrong count
// as its own loop bound. Keep this list in the check, never imported from src/.
const CANONICAL_COUNTS = [
  7, 286, 200, 176, 120, 165, 206, 75, 129, 109, 123, 111, 43, 52, 99, 128, 111, 110, 98, 135,
  112, 78, 118, 64, 77, 227, 93, 88, 69, 60, 34, 30, 73, 54, 45, 83, 182, 88, 75, 85,
  54, 53, 89, 59, 37, 35, 38, 29, 18, 45, 60, 49, 62, 55, 78, 96, 29, 22, 24, 13,
  14, 11, 11, 18, 12, 12, 30, 52, 52, 44, 28, 28, 20, 56, 40, 31, 50, 40, 46, 42,
  29, 19, 36, 25, 22, 17, 19, 26, 30, 20, 15, 21, 11, 8, 8, 19, 5, 8, 8, 11,
  11, 8, 3, 9, 5, 4, 7, 3, 6, 3, 5, 4, 5, 6,
];
CANONICAL_COUNTS.forEach((expected, index) => {
  const actual = AYAH_COUNTS[index];
  if (actual !== expected) record('P0 table', `surah ${index + 1}: expected ${expected} ayahs, table says ${actual}`);
});
// Anchors a reader can check by eye, independent of either array.
if (validateQuranReference({ kind: 'quran', surah: 2, startAyah: 286, endAyah: 286 }) !== null) {
  record('P0 table', '2:286 (last ayah of Al-Baqarah) is rejected');
}
if (validateQuranReference({ kind: 'quran', surah: 2, startAyah: 287, endAyah: 287 }) === null) {
  record('P0 table', '2:287 is accepted but Al-Baqarah ends at 286');
}
if (validateQuranReference({ kind: 'quran', surah: 1, startAyah: 8, endAyah: 8 }) === null) {
  record('P0 table', '1:8 is accepted but Al-Fatihah ends at 7');
}

if (AYAH_COUNTS.length !== 114) record('P0 table', `expected 114 surahs, got ${AYAH_COUNTS.length}`);
const total = AYAH_COUNTS.reduce((sum, count) => sum + count, 0);
if (total !== 6236) record('P0 table', `expected 6236 ayahs, got ${total}`);
AYAH_COUNTS.forEach((count, index) => {
  if (!Number.isInteger(count) || count < 1) record('P0 table', `surah ${index + 1} has non-positive count ${count}`);
});

let inDomain = 0;
let outDomain = 0;

// P1/P3 — every real ayah validates, and its label round-trips through the parser.
for (let surah = 1; surah <= 114; surah++) {
  const max = AYAH_COUNTS[surah - 1]!;
  for (let ayah = 1; ayah <= max; ayah++) {
    inDomain++;
    const reference = { kind: 'quran' as const, surah, startAyah: ayah, endAyah: ayah };
    const error = validateQuranReference(reference);
    if (error) record('P1 soundness', `valid ${surah}:${ayah} rejected: ${error}`);

    const label = quranReferenceLabel(reference);
    const parsed = parseQuranReference(label);
    if (!parsed || !same(parsed.surah, surah) || !same(parsed.startAyah, ayah) || !same(parsed.endAyah, ayah)) {
      record('P3 round-trip', `${label} parsed as ${JSON.stringify(parsed)}`);
    }
  }
}

// P2 — ranges of length 2..5 at every valid start, plus every full surah.
for (let surah = 1; surah <= 114; surah++) {
  const max = AYAH_COUNTS[surah - 1]!;
  for (let length = 2; length <= 5; length++) {
    for (let start = 1; start + length - 1 <= max; start++) {
      inDomain++;
      const reference = { kind: 'quran' as const, surah, startAyah: start, endAyah: start + length - 1 };
      const error = validateQuranReference(reference);
      if (error) record('P1 soundness', `valid ${surah}:${start}-${start + length - 1} rejected: ${error}`);

      const label = quranReferenceLabel(reference);
      const parsed = parseQuranReference(label);
      if (!parsed || !same(parsed.startAyah, start) || !same(parsed.endAyah, start + length - 1)) {
        record('P3 round-trip', `${label} parsed as ${JSON.stringify(parsed)}`);
      }
    }
  }
  inDomain++;
  const wholeSurah = { kind: 'quran' as const, surah, startAyah: 1, endAyah: max };
  if (validateQuranReference(wholeSurah)) record('P1 soundness', `whole surah ${surah} rejected`);
  if (parseQuranReference(` ${surah} : 1 - ${max} `)?.endAyah !== max) record('P3 round-trip', `spaced whole surah ${surah} failed to parse`);
}

// P4 — every out-of-domain reference is rejected, with a non-empty message.
function expectRejected(reference: { kind: 'quran'; surah: number; startAyah: number; endAyah: number }, why: string): void {
  outDomain++;
  const message = validateQuranReference(reference);
  if (!message) record('P4 completeness', `accepted invalid reference ${JSON.stringify(reference)} (${why})`);
  else if (!message.trim()) record('P4 completeness', `empty rejection message for ${JSON.stringify(reference)} (${why})`);
}

for (const surah of [0, 115, -1, 1.5]) {
  expectRejected({ kind: 'quran', surah, startAyah: 1, endAyah: 1 }, 'surah out of range');
}
for (let surah = 1; surah <= 114; surah++) {
  const max = AYAH_COUNTS[surah - 1]!;
  expectRejected({ kind: 'quran', surah, startAyah: 0, endAyah: 1 }, 'start ayah zero');
  expectRejected({ kind: 'quran', surah, startAyah: max + 1, endAyah: max + 1 }, 'start ayah past end of surah');
  expectRejected({ kind: 'quran', surah, startAyah: 1, endAyah: max + 1 }, 'end ayah past end of surah');
  expectRejected({ kind: 'quran', surah, startAyah: 2, endAyah: 1 }, 'start after end');
  expectRejected({ kind: 'quran', surah, startAyah: 1.5, endAyah: 2 }, 'fractional ayah');
  outDomain++;
  if (validateQuranReference({ kind: 'quran', surah, startAyah: 1, endAyah: max }, 1) === null) {
    record('P5 limit', `maxRange 1 accepted whole surah ${surah} (${max} ayahs)`);
  }
}
// maxRange is the user's online fetch limit; it must never reject a single ayah.
for (let surah = 1; surah <= 114; surah++) {
  const reference = { kind: 'quran' as const, surah, startAyah: 1, endAyah: 1 };
  if (validateQuranReference(reference, 1)) record('P5 limit', `single ayah ${surah}:1 rejected under maxRange 1`);
}

if (failures.length) {
  console.error(`FAIL: ${failures.length}${failures.length >= MAX_REPORTED ? '+' : ''} broken case(s) across ${inDomain} in-domain and ${outDomain} out-of-domain references.`);
  for (const failure of failures) console.error(`- ${failure.property}: ${failure.detail}`);
  process.exit(1);
}
console.log(`PASS: ${inDomain} in-domain references and ${outDomain} out-of-domain references hold P0-P5.`);
console.log(`domain: 114 surahs, 6236 ayahs; ranges of length 2-5 at every start; criterion: validateQuranReference + parse/label round-trip.`);
