# Feature map — Quran and Hadith Fetcher

One file per user-facing feature. The map tracks what the harness can prove today and where the proof has to come from a human with Obsidian. Never weaken a journey to make it pass; if a precondition is missing, record it under that feature's Gotchas.

| Feature | Surface | Drivable here |
| --- | --- | --- |
| [Fetch Quran](fetch-quran.md) | Command palette + preview modal | Yes — Node fetch probe |
| [Fetch Ahadith](fetch-hadith.md) | Command palette + preview modal | No — no probe yet; unit tests only |
| [Preview and navigation](preview-navigation.md) | Preview modal / All-in-one view | No — UI only |
| [Offline databases](offline-databases.md) | Settings + manage-databases modal | No — UI + store wiring only |

The provider HTTP layer, parsers, validation, and `formatQuran` are shared by every feature; a passing Quran probe proves those modules, not the modal wiring.

Harness: `Node fetch probe` — `.opencode/skills/verify-quran-hadith-fetcher/scripts/run-probe.mjs`.
