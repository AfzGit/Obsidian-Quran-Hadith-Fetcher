---
name: uncommitted-copy
description: Build the current uncommitted working tree and copy that build into the local Obsidian vault, without committing anything or publishing a release. Use for "copy my uncommitted changes", "test this in Obsidian first", or "copy without committing".
---

# Copy uncommitted changes to the local vault

Build from the working tree as-is and copy it into the local Obsidian vault. Nothing is staged, committed, pushed, version-bumped, or published to GitHub Releases.

## 1. Build and copy into the local vault

Follow [../references/vault-copy.md](../references/vault-copy.md). This is a local copy only:

- Resolve the vault: explicit path, then `QHF_VAULT`, then the Windows default `C:\Users\malan\OneDrive\Documents\Obsidian\Islam`. On Linux/Ubuntu there is no default, so ask.
- Run `npm run build` so the bundle reflects the current working tree.
- Run the copy script and verify the installed version matches `manifest.json`.

## 2. Sanity check

```bash
git status --short
```

The working tree must still show the same changes as before. If the build or copy touched tracked files, report it.

## 3. Report

State which uncommitted files were used for the build, the local vault path, and the installed version. Make clear that the vault is running local, uncommitted code: it is not in git, not pushed, and not a GitHub Release, so it can be lost. Offer to commit when the user is ready.

Do not run `git add` or `git commit`.
