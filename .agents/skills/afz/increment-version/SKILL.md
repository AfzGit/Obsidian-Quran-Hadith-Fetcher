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

## 2. Gather what changed

Use the previous release as the starting point:

```bash
git describe --tags --abbrev=0
git log --oneline <previous-tag>..HEAD
git status --short
git diff CHANGELOG.md
```

- If there is no previous tag, use the full log instead of a range.
- Include uncommitted work from `git status`; it is part of this version.
- If the user described the change in the request, prefer their wording.

## 3. Add the changelog section

Insert immediately under `# Changelog`, above the newest existing section, matching the file's style:

```markdown
## <new-version>

- <user-facing change>
- <user-facing change>
```

Rules:

- Write what changed for users, not commit subjects or file names.
- Keep bullets short and specific; group related fixes.
- Cover every user-visible change in the range. Skip internal refactors with no user impact.
- If the user supplied notes, use them as the section body.
- A maintenance-only version still needs one short bullet; never leave the section empty, because the release workflow extracts it by exact heading.

Do not renumber or rewrite older changelog sections.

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
