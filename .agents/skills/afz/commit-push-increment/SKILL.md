---
name: commit-push-increment
description: Bump the plugin's patch version (x.y.Z), update CHANGELOG.md, verify release metadata, commit all changes, and push to both remotes (GitHub `origin` and `forgejo`). Use for "release a patch", "bump the version and push", or "increment and commit".
---

# Commit, push, increment

Bump the patch version, write its changelog section, prove the release metadata is consistent, commit, and push to both remotes. Never force-push.

## 1. Bump the patch version

From the repo root:

```bash
node .agents/skills/afz/commit-push-increment/scripts/bump-patch.mjs
```

The script bumps `manifest.json`, `package.json`, `package-lock.json` (both `version` and `packages[""].version`), and adds `<new-version>: <minAppVersion>` to `versions.json`. It refuses to run if those four files are already out of sync. Note the printed old and new versions; the changelog heading must use the new one exactly.

Use `--dry-run` first if the user wants to see the version before it changes.

## 2. Update the changelog

Follow [../references/changelog.md](../references/changelog.md). It covers every notable change since the previous release, including committed but unreleased work and the current uncommitted changes.

Key points:

- Range starts at the previous version tag (`git describe --tags --abbrev=0 --match "*.*.*"`), not at the last commit or version bump.
- Include uncommitted work from `git status`, `git diff --cached`, and `git diff`.
- If `CHANGELOG.md` has an `## Unreleased` section, fold it into the new version section.
- Insert `## <new-version>` immediately under `# Changelog`, using the exact version from step 1.
- Never leave the section empty; the release workflow extracts it by exact heading.

## 3. Verify

```bash
npm run release:check
node -e "const v=require('./manifest.json').version;const t=require('fs').readFileSync('CHANGELOG.md','utf8');process.exit(t.includes('## '+v+'\n')?0:1)"
```

This enforces the four-file rule, the `versions.json` mapping, and the matching changelog heading. Fix any failure before committing; never commit a bump that fails this check.

## 4. Commit

```bash
git add -A
git diff --cached --stat
git commit -m "chore: release <new-version>"
```

This commits the bump, the changelog section, and any other pending changes. If unrelated changes are present and the user wanted a clean release commit, stop and ask.

## 5. Push and verify

Follow the push and verification steps in [../commit-push/SKILL.md](../commit-push/SKILL.md):

- Ensure the `forgejo` remote exists (`https://forgejo.home.arpa/afz/Obsidian-Quran-Hadith-Fetcher.git`) with `http.https://forgejo.home.arpa/.sslBackend=schannel`.
- Push the branch to `origin` and `forgejo`.
- Confirm both `ls-remote` SHAs equal `HEAD`.

## 6. Report

State the old and new version, the changelog bullets added, the commit hash, and the result for each remote. Note that no tag or GitHub Release is created; this skill only bumps, documents, and pushes.
