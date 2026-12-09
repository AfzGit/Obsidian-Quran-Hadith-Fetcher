# Fetch Quran

Fetch one ayah or an ayah range from the configured Quran provider and insert it into the active note as a callout.

## Sub-features

- Single ayah, e.g. `2:255`.
- Inclusive range, e.g. `2:255-257`.
- Translation selection by language and translation id.
- Optional Arabic, translation, tafsir, footnotes, and link output, controlled by `OutputOptions` and `FormattingConfig`.
- Text normalization (salutations, RA variants) applied after fetch.
- Selection shortcut: if the editor selection already parses as a Quran reference, the plugin fetches it directly.

## How to get to it (user POV)

1. Open a note in Obsidian.
2. Run **Fetch Quran** from the command palette (or bind a hotkey).
3. Optionally select `2:255` in the note first; the plugin uses the selection.
4. Enter the reference in the modal, confirm options, review the preview, click Insert.

## Driving it with the Node fetch probe

```bash
npm run build
node .opencode/skills/verify-quran-hadith-fetcher/scripts/run-probe.mjs --reference 2:255
```

Range and a second provider:

```bash
node .opencode/skills/verify-quran-hadith-fetcher/scripts/run-probe.mjs --reference 2:255-257
node .opencode/skills/verify-quran-hadith-fetcher/scripts/run-probe.mjs --reference 1:1 --provider alquran-cloud
```

The probe calls the real provider over HTTPS, parses the response, clamps nothing, validates the reference, and formats with `DEFAULT_FORMATTING`. It asserts the ayah count, Arabic text presence, translation text presence, the ayah number, and the source link.

**Proves:** provider request, parser mapping, semantic validation, `formatQuran`, and evidence capture for the chosen translation.

**Does not prove:** the modal flow, settings-derived `FormattingConfig`, link rewriting to the configured website (done in `src/main.ts`), or editor insertion.

## Gotchas

- The probe uses `DEFAULT_FORMATTING`, while the plugin rewrites `result.source.sourceUrl` to the configured Quran website in `main.ts` before formatting. A real note can therefore show a quran.com (or custom) link where the probe shows the provider resource URL.
- `run-probe.mjs` bundles current `src/` with esbuild, so it does not need `main.js`, but `main.js` is what Obsidian actually loads. Run `npm run build` as part of a full proof.
- `quran-api` serves editions from jsDelivr; a 403 there is a package-size refusal, not a missing ayah. The error text names the condition.
- Network access is required. A sandbox without egress cannot run this journey; that is a harness failure, not an app failure.
