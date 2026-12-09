# Preview and navigation

The editable preview modal and the All-in-one view are where a user reviews fetched text and moves through references before inserting.

## Sub-features

- Rendered Markdown / raw Markdown toggle (tab above the textarea).
- Copy, Insert, and back-to-options.
- Previous/Next moves by a range-aware step; right-click shifts the whole range by one.
- Decrease/Increase Range, and five-step variants on right-click.
- *Go to* reference jump, seeded with the current reference.
- Copy link / copy all links by right-clicking in the rendered view.
- Keyboard access keys (Alt/Option) and arrow/Ctrl+J/K/Alt+J/K list navigation.
- All-in-one fetcher: same controls plus provider/reference inputs, in a dialog or a workspace tab.

## How to get to it (user POV)

1. Run **Fetch Quran** or **Fetch Hadith**, choose a reference and options.
2. The preview modal opens with the formatted result.
3. Use Next/Previous, range buttons, or *Go to* to inspect neighbours.
4. Copy (stays open on right-click) or Insert into the note.

All-in-one: run **All-in-one fetcher** (dialog) or **Open All-in-one fetcher in a new tab** (workspace tab).

## Driving it with the Node fetch probe

Not drivable. This feature lives entirely in `src/obsidian/modals.ts` and `src/obsidian/all-in-one-view.ts` and needs a running Obsidian window. The probe covers the text that feeds the preview, not the controls.

What the probe can prove about the same code path, from `src/main.ts`:

- `quranNavigationStep` and `quranReferenceLabel` are in `src/core/reference-navigation.ts` and are unit-tested.
- `shiftQuranReference` and `clampQuranReference` are private to `src/main.ts`; `clampQuranReference` is what keeps Next at the end of a surah from producing an out-of-range reference.

To extend coverage, add a DOM-level harness against the built `main.js` inside an Obsidian test vault, or extract `shiftQuranReference` / `clampQuranReference` into `src/core/reference-navigation.ts` so they can be driven from Node. Until then, treat every navigation claim as unproven by this harness.

```bash
npm run clean:test && npx tsc -p tsconfig.test.json && node --test "dist-test/tests/**/reference-navigation.test.js" "dist-test/tests/**/list-navigation.test.js" "dist-test/tests/**/preview-*.test.js"
```

## Gotchas

- `shiftQuranReference` shifts ayah numbers inside the current surah only; `fetchAndInsertQuran` clamps the result, so Next on the last ayah of a surah stays put instead of crossing into the next surah. Confirm the intended behavior before "fixing" a wrap.
- Navigation step is `endAyah - startAyah`, not the range length: `2:2-3` steps by one to `2:3-4`. Preserve that when touching the math.
- The preview is editable; the inserted text is the edited Markdown, not the fetched Markdown. A probe-only proof cannot see edits.
