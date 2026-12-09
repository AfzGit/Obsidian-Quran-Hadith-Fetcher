---
name: verify-quran-hadith-fetcher
description: Prove changes to the Quran and Hadith Fetcher Obsidian plugin by driving its real fetch pipeline (provider HTTP -> parser -> formatter) under Node, and by deploying the built plugin into a vault. Use after changing providers, parsing, validation, formatting, settings, or the build, when you need evidence a fetch still works end to end.
---

# Verify Quran and Hadith Fetcher

This repo is an Obsidian plugin. Its user-visible surface is a command palette and settings UI inside Obsidian, backed by a pure TypeScript fetch pipeline in `src/` (`providers/` -> `parsing/` -> `core/formatting.ts`).

This harness drives that pipeline for real: real public provider APIs, real provider adapters, real parsers, real formatter. Only Obsidian's `requestUrl` is replaced, by `scripts/obsidian-shim.ts` (a `fetch` wrapper). The UI itself is not driven by this harness; see Gotchas.

Harness name: **the Node fetch probe**.

## Launch

Build the plugin and prove the pipeline can start:

```bash
npm run build
node .opencode/skills/verify-quran-hadith-fetcher/scripts/run-probe.mjs --reference 2:255
```

The probe prints `PASS:` and the formatted Markdown when it reaches a usable result. `npm run build` writes `main.js`; the probe compiles its own entry with esbuild into `.verify-artifacts/build/probe.mjs` on every run, so source edits are picked up without a rebuild.

To deploy the built plugin into a vault (Obsidian already opened that vault once):

```bash
npm run build
node .opencode/skills/verify-quran-hadith-fetcher/scripts/deploy.mjs --vault /path/to/vault
```

Then reload Obsidian (`Ctrl/Cmd+R`) and enable the plugin under Settings -> Community plugins. Set `QHF_VAULT` to make deploys one argument shorter.

## Doctor

One read-only check: Node version, source tree, `node_modules/esbuild`, `main.js` freshness, evidence-directory write access, and reachability of the default provider host.

```bash
node .opencode/skills/verify-quran-hadith-fetcher/scripts/doctor.mjs
```

`OK: harness can run.` means the Node pipeline is worth driving. Warnings about a missing display or `QHF_VAULT` are expected on a headless machine.

## Drive

Single ayah, default provider (`quran-api`, jsDelivr CDN):

```bash
node .opencode/skills/verify-quran-hadith-fetcher/scripts/run-probe.mjs --reference 2:255
```

Range and alternate provider/translation:

```bash
node .opencode/skills/verify-quran-hadith-fetcher/scripts/run-probe.mjs --reference 2:255-257 --provider alquran-cloud
node .opencode/skills/verify-quran-hadith-fetcher/scripts/run-probe.mjs --reference 1:1 --translation eng-muhammadtaqiudd
```

The probe fails (exit 1) when the reference grammar or semantic validation rejects input, when the provider returns the wrong ayah count, when any ayah lacks Arabic or translated text, or when the formatted output drops the ayah number or source link. `scripts/probe.ts` holds the exact assertions.

To drive a feature the probe does not cover, import the module under `@src/*` from a new entry and run it through `run-probe.mjs`'s esbuild alias setup.

## Evidence

Every successful run writes a Markdown transcript to `.verify-artifacts/evidence/<timestamp>-<provider>-<reference>.md` containing the metadata and the exact formatted output, and prints the same Markdown to stdout.

Standards for a proof:

- Exercise the real user path: provider HTTP call, not a fixture; `parseQuranReference` and `validateQuranReference`, not direct construction.
- Capture both the action and the result: the provider/translation/reference metadata plus the formatted note text.
- Verify side effects: the evidence file must exist after the run.
- Never accept a `PASS` from a run whose provider was stubbed or whose network call was skipped.

`.verify-artifacts/evidence/` is the proof location. Cleanup must never delete it.

## Cleanup

Delete the scratch build bundle and the temporary vault, keep the evidence:

```bash
rm -rf .verify-artifacts/build /tmp/opencode/qhf-vault
```

Kill only processes this harness started; the probe spawns a single `node` child and exits with it, so no cleanup is normally needed. Deploys copy files and start nothing.

## Feature map

Read `features/README.md` before claiming a feature is verified. One file per feature records how to reach it, how to drive it, and what proves it works.

## Helpers

- `scripts/run-probe.mjs` — bundles `scripts/probe.ts` with esbuild and runs it. Resolves the repo root from its own location, or `QHF_ROOT`.
- `scripts/probe.ts` — the driven path and its assertions.
- `scripts/obsidian-shim.ts` — `requestUrl` over `fetch`; also sets `window = globalThis`.
- `scripts/doctor.mjs` — the read-only check above.
- `scripts/deploy.mjs` — copies `main.js`, `manifest.json`, `styles.css` into `<vault>/.obsidian/plugins/quran-hadith-fetcher/`.

All helpers are executable with `node`; none needs a build step of its own.
