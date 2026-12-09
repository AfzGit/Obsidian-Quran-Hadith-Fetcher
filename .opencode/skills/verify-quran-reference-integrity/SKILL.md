---
name: verify-quran-reference-integrity
description: Exhaustively check that every Quran reference the plugin accepts is real and every reference it formats round-trips through the parser. Use after changing surah/ayah counts, reference parsing or validation, or reference labels; catches a wrong ayah count or an off-by-one that would make the plugin fetch or cite the wrong verse.
---

# Verify Quran reference integrity

**Property:** for every reference inside the Quran's real domain, `validateQuranReference` accepts it and `parseQuranReference(quranReferenceLabel(ref))` returns the same reference; for every reference outside the domain, validation rejects it with a message.

**Harm if it breaks:** the plugin silently rejects a real verse, accepts a verse that does not exist, or labels a fetched passage with a reference that points somewhere else. A wrong surah/ayah count is invisible until a user asks for that exact verse.

**Why this target:** the domain is finite (114 surahs, 6236 ayahs), the table in `src/core/quran.ts` is the single source both validation and clamping trust, and a wrong entry is a one-token edit that unit tests sample around rather than exhaust.

## Run it

```bash
node .opencode/skills/verify-quran-reference-integrity/scripts/run-check.mjs
```

A pass prints:

```text
PASS: 30157 in-domain references and 688 out-of-domain references hold P0-P5.
```

A failure prints up to 20 counterexamples and exits 1, for example:

```text
FAIL: 3 broken case(s) across 30152 in-domain and 688 out-of-domain references.
- P0 table: surah 2: expected 286 ayahs, table says 285
- P0 table: 2:286 (last ayah of Al-Baqarah) is rejected
- P0 table: expected 6236 ayahs, got 6235
```

Read a counterexample in the code's terms: the canonical count for surah 2 disagrees with `AYAH_COUNTS`, and the last ayah of Al-Baqarah no longer validates. Nothing about network or formatting is involved.

## Tool and why

No practical verifier runs on this TypeScript tree, so the check enumerates the real code's full domain instead of modelling it. That is stronger than sampling and cheap here: about 30k references, well under a second. The canonical count list lives inside `scripts/check.ts` on purpose. A check that derived its bounds only from `AYAH_COUNTS` would use a wrong count as its own loop bound and miss the bug it exists to catch.

## What is verified

| Property | Function under test | Source |
| --- | --- | --- |
| P0 | Domain table matches a canonical copy, total is 6236, known anchors 1:7/1:8 and 2:286/2:287 hold | `src/core/quran.ts` |
| P1 | Every in-domain single ayah and range of length 2-5 at every start validates | `src/parsing/validation.ts` `validateQuranReference` |
| P2 | Every full-surah range validates | same |
| P3 | `label -> parse` round-trips exactly, including spaces around `:` and `-` | `src/core/reference-navigation.ts` `quranReferenceLabel`, `src/parsing/references.ts` `parseQuranReference` |
| P4 | Out-of-domain surah, ayah 0, ayah past end, inverted range, fractional ayah are rejected with a non-empty message | `src/parsing/validation.ts` |
| P5 | `maxRange` never rejects a single ayah, and rejects a whole surah under `maxRange: 1` | `src/parsing/validation.ts` |

Bounds and assumptions:

- Ranges are enumerated exhaustively for lengths 2-5 at every valid start, plus every full-surah range. Longer arbitrary ranges are not enumerated; validation treats `startAyah` and `endAyah` independently, which the enumerated cases exercise at every boundary. If validation gains range-length logic beyond `maxRange`, extend the enumeration before trusting it.
- `parseQuranReference` is checked through labels produced by `quranReferenceLabel`, not through free-form user input beyond the space variants above.
- Not covered: `shiftQuranReference`/`clampQuranReference` (private to `src/main.ts`), provider fetches, formatting, tafsir, and all Hadith references.

## Coverage record

- Covered files: `src/core/quran.ts`, `src/parsing/references.ts`, `src/parsing/validation.ts`, `src/core/reference-navigation.ts`.
- Last confirmed against code at commit `4f06208` (release 2.0.2), plus the uncommitted `.opencode/skills/` files that introduce this check.
- Before moving that commit forward, open the four covered files and confirm the checked behavior still describes them. If the reference model or domain table changed, update `scripts/check.ts` first.

## Prove the check can fail

The check was confirmed to fail on a one-token break to the real table: changing surah 2 from 286 to 285 produced three counterexamples above. To repeat, edit `src/core/quran.ts`, run the check, expect a non-zero exit, then revert. Never commit the break.

## After a change

- New provider that changes reference handling: confirm P3 still uses the shared parser and label, then rerun.
- New surah/ayah data source: P0's canonical list must be updated deliberately, with a cited source, not copied from the table under test.
- Intended invalidation of an anchor (for example a corrected count): update the canonical list and the anchors together, and say why in the commit.

Point the next agent at `/maintain-formal-verification-skill` when the covered files change without this check being rerun.
