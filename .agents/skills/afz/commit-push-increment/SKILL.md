---
name: commit-push-increment
description: Bump the plugin's patch version (x.y.Z), verify release metadata, commit all changes, and push to both remotes (GitHub `origin` and `forgejo`). Use for "release a patch", "bump the version and push", or "increment and commit".
---

# Commit, push, increment

Bump the patch version, prove the release metadata is consistent, commit, and push to both remotes. Never force-push.

## 1. Bump the patch version

From the repo root:

```bash
node .agents/skills/afz/commit-push-increment/scripts/bump-patch.mjs
```

The script bumps `manifest.json`, `package.json`, `package-lock.json` (both `version` and `packages[""].version`), and adds `<new-version>: <minAppVersion>` to `versions.json`. It refuses to run if those four files are already out of sync or the target version already exists.

Use `--dry-run` first if the user wants to see the version before it changes.

## 2. Verify

```bash
npm run release:check
```

This enforces the four-file rule and the `versions.json` mapping. If it fails, fix the metadata and rerun before committing; never commit a bump that fails this check.

## 3. Commit

```bash
git add -A
git diff --cached --stat
git commit -m "chore: release <new-version>"
```

This commits the bump together with any other pending changes, matching "commit all changes". If unrelated changes are present and the user wanted a clean release commit, stop and ask.

## 4. Push and verify

Follow the push and verification steps in [../commit-push/SKILL.md](../commit-push/SKILL.md):

- Ensure the `forgejo` remote exists (`https://forgejo.home.arpa/afz/Obsidian-Quran-Hadith-Fetcher.git`) with `http.https://forgejo.home.arpa/.sslBackend=schannel`.
- Push the branch to `origin` and `forgejo`.
- Confirm both `ls-remote` SHAs equal `HEAD`.

## 5. Report

State the old and new version, the commit hash, and the result for each remote. Note that no tag or GitHub release is created; this skill only bumps and pushes.
