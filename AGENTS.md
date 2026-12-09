# AGENTS.md

Obsidian community plugin (TypeScript + esbuild). Architecture: `docs/architecture.md`; offline data: `docs/offline-database-architecture.md`; publishing: `docs/PUBLISHING.md`.

## Commands

Node 22+ (CI uses 22), npm.

- `npm ci` — install.
- `npm run check` — `tsc --noEmit`. The only typecheck that covers `src/main.ts` and `src/obsidian/`.
- `npm test` — wipes `dist-test/`, compiles `tsconfig.test.json`, runs `node --test "dist-test/tests/**/*.test.js"` plus `scripts/tools/data-manifest-builder.test.mjs`.
- `npm run build` — esbuild `src/main.ts` → `main.js` (CommonJS, `obsidian` external). `main.js` is gitignored and must be rebuilt after source changes.
- `npm run release:check` — validates release metadata; `release:package` fills `release/`; `release:prepare` runs check, test, build, check, package.
- One test file: `npm run clean:test && npx tsc -p tsconfig.test.json && node --test dist-test/tests/unit/references.test.js` (compiled path).

CI order: `check` → `test` → `build` → `release:check`. Run that before handing off. There is no lint or format script; do not invent one.

## Non-obvious constraints

- `tsconfig.test.json` excludes `src/main.ts` and `src/obsidian/**`, so a green `npm test` says nothing about UI or orchestration types. Always run `npm run check` after touching them.
- Runtime code must not import `node:*` or `electron`, and must not use regex lookbehind. `src/tests/unit/mobile-compatibility.test.ts` enforces both because the manifest advertises mobile support.
- Outside `src/obsidian/` and `src/main.ts`, only `src/core/http.ts` imports from `obsidian`. Tests run in plain Node with no `obsidian` module; they inject fake `HttpClient`s and in-memory stores.
- Provider code uses `HttpClient` (never `requestUrl` directly), returns domain models only, and never formats Markdown, mutates settings, or touches the editor. Providers are registered explicitly in `src/main.ts`; there is no auto-discovery.
- `main.js` must not contain a Node `fs` require; `scripts/check-release.mjs` fails the release on it.
- Version bumps touch four files: `manifest.json`, `package.json`, `package-lock.json` (both `version` and `packages[""].version`), and `versions.json` (`version` → `minAppVersion`). `release:check` enforces all of them, and a release tag must equal the version.
- Persisted settings need a default, validation, and a `migrateSettings()` path when renamed or repurposed. Migration is a pure transform: no network, no filesystem.
- Offline database installs are transactional; never write over an installed database or bypass `recoverInterruptedInstalls()`.

## Layout and flow

`src/main.ts` is the composition root and holds all command orchestration; most behavior changes start there. `core/` provider-neutral services, `domain/` contracts and models, `parsing/` reference grammar and bounds, `providers/<id>/` adapter + parser pairs, `obsidian/` UI and vault adapters, `settings/` defaults and migration.

Quran ranges are constrained to a single surah; cross-surah fetching is not modeled. Hadith ranges expand to one request per number, so limits apply to the expanded count.

## Verification skills

`.opencode/skills/` carries two project-local skills:

- `verify-quran-hadith-fetcher` — doctor, live provider probe (`scripts/run-probe.mjs`, needs network), and vault deploy. Its feature map records what is UI-only and therefore not drivable here.
- `verify-quran-reference-integrity` — exhaustive check that `validateQuranReference` accepts exactly the real domain and that labels round-trip through `parseQuranReference`.

## Git

`origin` is GitHub; `forgejo` is the self-hosted mirror. `main` tracks `forgejo/main`, so a bare `git push` skips GitHub. When the user asks to push, push to both `origin` and `forgejo` (branches and tags) unless they specify otherwise.
