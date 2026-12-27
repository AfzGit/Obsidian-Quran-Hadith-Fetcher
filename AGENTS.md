# AGENTS.md

Obsidian community plugin (TypeScript + esbuild). Architecture: `docs/architecture.md`; offline data: `docs/offline-database-architecture.md`; publishing: `docs/PUBLISHING.md`.

## Commands

Node 22+ (CI uses 22), npm.

- `npm ci` — install.
- `npm run lint` — ESLint with the official `eslint-plugin-obsidianmd` recommended rules.
- `npm run check` — `tsc --noEmit`. The only typecheck that covers `src/main.ts` and `src/obsidian/`.
- `npm test` — wipes `dist-test/`, compiles `tsconfig.test.json`, runs `node --test "dist-test/tests/**/*.test.js"` plus the `scripts/tools/*.test.mjs` suites.
- `npm run build` — esbuild `src/main.ts` → `main.js` (CommonJS, `obsidian` external). `main.js` is gitignored and must be rebuilt after source changes.
- `npm run release:check` — validates release metadata; `release:package` fills `release/`; `release:prepare` runs lint, check, test, build, check, package.
- `npm run benchmark` — compile test sources and run deterministic hot-path microbenchmarks.
- `node scripts/tools/agent-context-audit.mjs` — estimate token cost and contract coverage of agent-facing docs and project skills.
- One test file: `npm run clean:test && npx tsc -p tsconfig.test.json && node --test dist-test/tests/unit/references.test.js` (compiled path).

CI order: `lint` → `check` → `test` → `build` → `release:check`. Run that before handing off.

## Non-obvious constraints

- `tsconfig.test.json` excludes `src/main.ts` and `src/obsidian/**`, so a green `npm test` says nothing about UI or orchestration types. Always run `npm run check` after touching them.
- Runtime code must not import `node:*` or `electron`, and must not use regex lookbehind. `src/tests/unit/mobile-compatibility.test.ts` enforces both because the manifest advertises mobile support.
- Outside `src/obsidian/` and `src/main.ts`, only `src/core/http.ts` imports from `obsidian`. Tests run in plain Node with no `obsidian` module; they inject fake `HttpClient`s and in-memory stores.
- Provider code uses `HttpClient` (never `requestUrl` directly), returns domain models only, and never formats Markdown, mutates settings, or touches the editor. Providers are registered explicitly in `src/main.ts`; there is no auto-discovery.
- `main.js` must be present and must not access the Node filesystem; `scripts/check-release.mjs` fails the release when the bundle is missing or contains `fs`/`fs/promises` via require, import (including side-effect imports and template literals), dynamic import, or `process.getBuiltinModule`.
- Version bumps touch four files: `manifest.json`, `package.json`, `package-lock.json` (both `version` and `packages[""].version`), and `versions.json` (`version` → `minAppVersion`). `release:check` enforces all of them, and a release tag must equal the version.
- Persisted settings need a default, validation, and a `migrateSettings()` path when renamed or repurposed. Migration is a pure transform: no network, no filesystem.
- Offline database installs are transactional; never write over an installed database or bypass `recoverInterruptedInstalls()`.
- `src/tests/unit/agent-contracts.test.ts` turns documented commands, paths, provider registration/settings parity, provider collection counts, reference alias tables, CI/release order, and cache-budget claims into executable checks.

## Layout and flow

`src/main.ts` is the composition root and holds all command orchestration; most behavior changes start there. `core/` provider-neutral services, `domain/` contracts and models, `parsing/` reference grammar and bounds, `providers/<id>/` adapter + parser pairs, `obsidian/` UI and vault adapters, `settings/` defaults and migration. Shared helpers live in `providers/shared.ts`, `providers/books.ts`, `obsidian/ui.ts`, `obsidian/all-in-one-shared.ts`, and `obsidian/preview-ui.ts`.

Quran ranges are constrained to a single surah; cross-surah fetching is not modeled. Hadith ranges expand to one request per number, so limits apply to the expanded count.

## Verification skills

`.opencode/skills/` carries two project-local skills:

- `verify-quran-hadith-fetcher` — doctor, live provider probe (`.opencode/skills/verify-quran-hadith-fetcher/scripts/run-probe.mjs`, needs network), and vault deploy. Its feature map records what is UI-only and therefore not drivable here.
- `verify-quran-reference-integrity` — exhaustive check that `validateQuranReference` accepts exactly the real domain and that labels round-trip through `parseQuranReference`.

## Multi-Agent Orchestration

- **Main agent as coordinator:** The main agent is responsible for planning, delegating, coordinating subagents, tracking progress, reviewing their work, and integrating the final implementation.
- **Delegate implementation:** For substantial features or tasks that can be divided into independent workstreams, spawn specialized subagents to implement them.
- **Parallel execution:** When multiple independent features or tasks need implementation, delegate them to separate subagents and run them in parallel whenever possible.
- **Clear ownership:** Give each subagent a clearly defined scope, expected deliverables, relevant context, and file ownership. Avoid having multiple agents modify the same files simultaneously unless their changes are explicitly coordinated.
- **Subagent reports:** Every subagent must return a concise summary containing:
  - What it implemented or investigated.
  - Files created or modified.
  - Tests executed and their results.
  - Any outstanding issues, limitations, or decisions requiring the main agent's attention.
- **Main agent review:** The main agent must review subagent results and changes, resolve conflicts, and ensure everything integrates correctly. Do not blindly trust delegated implementations.
- **Testing is mandatory:** After implementing a feature, run the relevant tests. After integrating multiple features, run the appropriate integration tests and the project's relevant test suite. Fix failures before considering the work complete. Never claim tests passed if they were not executed.
- **Progress checklist:** At the beginning of substantial tasks, create a checklist of implementation steps. Keep it updated as work progresses, marking tasks as completed, in progress, or blocked. Include delegated tasks and their status.
- **Final report:** Before finishing, provide a summary of completed work, tests and their results, and any remaining issues.

### Delegation Guidelines

- Prefer subagents for independent, parallelizable tasks.
- Use specialized agents for research, implementation, code review, and testing when appropriate.
- Do not spawn subagents for trivial changes or tasks with tightly coupled dependencies.
- The main agent remains accountable for the overall quality and correctness of the final implementation.

### User-Friendly Final Main Agent Response

- **Plain language:** Write the Main Agent's final response in simple, non-technical language. Avoid unnecessary jargon, internal implementation details, and complicated explanations.
- **Emojis:** Start each section with a fitting emoji so the response is easy to scan at a glance (e.g. ✅ What changed, 👤 User impact, 🧪 Testing, 📝 To-do, 👉 Recommend, ⚠️ Warnings).
- **✅ What changed:** Briefly list what was implemented, fixed, or modified.
- **👤 User impact:** Explain what the changes mean for the end user, including how they improve the experience or solve the original problem.
- **🧪 Testing:** Briefly state what tests were run and whether they passed or failed.
- **📝 To-do:** Mention anything incomplete or requiring attention.
- **Be concise:** Focus on the important outcomes rather than describing every implementation detail.
- **👉 Recommend:** Concisely recommend the next step(s) forward
- **⚠️ Warnings:** Anything critical, urgent or in the future that the user should be made aware of

The final response should allow someone without programming knowledge to quickly understand:
1. What was done?
2. What changed for them?
3. Does everything work?
4. Is anything still on the To-do, and is there anything you recommend?

## Git

`origin` is GitHub; `forgejo` is the self-hosted mirror. `main` tracks `forgejo/main`, so a bare `git push` skips GitHub. When the user asks to push, push to both `origin` and `forgejo` (branches and tags) unless they specify otherwise.
