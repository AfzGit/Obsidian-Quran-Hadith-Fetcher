---
name: commit-copy
description: Commit all current changes, build the plugin, and copy the build into the local Obsidian vault. Use for "commit and copy", "commit and deploy locally", or "save and load it in Obsidian" without pushing or publishing.
---

# Commit and copy to the local vault

Commit everything locally, then build and copy into the local Obsidian vault. No push, no version bump, no tag, and no GitHub Release.

## 1. Commit

Follow [../commit/SKILL.md](../commit/SKILL.md): inspect, stage everything, review the staged diff, and commit with a descriptive message. Stop before any push.

## 2. Build and copy into the local vault

Follow [../references/vault-copy.md](../references/vault-copy.md). This is a local copy, not a release:

- Resolve the vault: explicit path, then `QHF_VAULT`, then the Windows default `C:\Users\malan\OneDrive\Documents\Obsidian\Islam`. On Linux/Ubuntu there is no default, so ask.
- Run `npm run build`.
- Run the copy script and verify the installed version matches `manifest.json`.

## 3. Report

State the commit hash and subject, the local vault path, and the installed version. Confirm that nothing was pushed and nothing was published to GitHub Releases; the commit and the build exist only on this machine.
