---
name: increment-version
description: Bump the plugin's patch version (x.y.Z) and add the matching user-facing section to CHANGELOG.md, without committing or pushing. Use for "increment the version", "bump the patch and update the changelog", or "prepare the next release notes".
---

# Increment the version

Raise the patch version and write its changelog entry. Leave everything uncommitted; this skill never stages, commits, pushes, tags, publishes, or copies to a vault.

## 1. Bump the patch version

From the repo root:

```bash
node .agents/skills/afz/commit-push-increment/scripts/bump-patch.mjs
```

It updates `manifest.json`, `package.json`, `package-lock.json` (both version fields), and adds `<new-version>: <minAppVersion>` to `versions.json`. Use `--dry-run` to preview. It refuses to run when the four files are out of sync.

Note the printed old and new versions; the changelog heading must use the new one exactly.

## 2. Add the changelog section

Follow [../references/changelog.md](../references/changelog.md). It covers every notable change since the previous release, including committed but unreleased work and the current uncommitted changes.

Key points:

- Range starts at the previous version tag (`git describe --tags --abbrev=0 --match "*.*.*"`), not at the last commit or version bump.
- Include uncommitted work from `git status`, `git diff --cached`, and `git diff`.
- If `CHANGELOG.md` has an `## Unreleased` section, fold it into the new version section.
- Insert `## <new-version>` immediately under `# Changelog`, using the exact version from step 1.
- A maintenance-only release still needs one short bullet; never leave the section empty.

## 4. Verify

```bash
npm run release:check
```

This confirms the four version files agree and that `versions.json` maps the new version to `minAppVersion`. Fix any failure.

Then check the heading matches the manifest exactly:

```bash
node -e "const v=require('./manifest.json').version;const t=require('fs').readFileSync('CHANGELOG.md','utf8');process.exit(t.includes('## '+v+'\n')?0:1)"
```

## 5. Report

State the old and new versions, the changelog bullets added, and the files touched (`manifest.json`, `package.json`, `package-lock.json`, `versions.json`, `CHANGELOG.md`). Confirm that nothing was committed, pushed, published, or copied to the vault.
