# Fetch Ahadith

Fetch one or more hadith references, or a hadith range, from the configured hadith provider and insert them as formatted callouts.

## Sub-features

- One reference, e.g. `bukhari:1`.
- Comma-separated references with order and repeats preserved, e.g. `bukhari:1, muslim:2`.
- Numeric ranges, e.g. `bukhari:1-5`.
- Alphabetic hadith numbers for collections that use them (Muslim); alphabetic ranges are rejected.
- Collection aliases (`sahih bukhari`, `sunan abu dawud`, ...) resolved by `HADITH_ALIASES`.
- Per-reference success/failure callouts when one reference in a batch fails.

## How to get to it (user POV)

1. Open a note in Obsidian.
2. Run **Fetch Hadith** from the command palette.
3. Optionally select hadith references first; the plugin parses them and asks for options.
4. Enter references such as `bukhari:1-3`, choose provider/translation, review, insert.

## Driving it with the Node fetch probe

Not driven yet. The probe only covers Quran. To extend it, add a `--kind hadith --collection bukhari --number 1` branch to `scripts/probe.ts` that instantiates a hadith provider from `@src/providers/*` and calls `fetchHadith` / `fetchHadithRange`, then `formatHadith` or `formatHadithRange`.

Until then, the reliable signal is the parser/validation suite:

```bash
npm run clean:test && npx tsc -p tsconfig.test.json && node --test "dist-test/tests/**/hadith*.test.js" "dist-test/tests/**/provider-parser.test.js"
```

**Proves (unit level only):** reference expansion, aliases, validation, provider response parsing, and failure callouts.

**Does not prove:** a live provider round trip, range formatting with a real response, or the modal flow.

## Gotchas

- Hadith providers differ in capabilities (grading, translation availability, ranges). A response valid for one provider may be invalid for another; pick the provider explicitly when adding the probe.
- `sunnahcom` accepts extended numbers (`bukhari:1a`) and its own resource URLs; do not generalize Muslim's alphabetic rule to other collections.
- A missing book can trigger the offline "download this book" prompt in `main.ts`; the probe bypasses that path entirely.
