# Write the changelog section for a new version

Shared by `increment-version`, `commit-push-increment`, and `commit-push-increment-deploy`. Relative path from a skill directory: `../references/changelog.md`.

The section must cover **every notable change since the previous release**, whether it is already committed, still uncommitted, or committed but never published. A version bump alone does not reset the range; only a release tag does.

## 1. Find the previous release

Use the newest version tag reachable from `HEAD`, ignoring non-version tags such as `data`, `sunnahcom-*`, and `database-backup-*`:

```bash
git describe --tags --abbrev=0 --match "*.*.*"
```

If that fails, there is no previous release; use the full history instead of a range.

## 2. Collect everything since that release

Committed work:

```bash
git log --oneline <previous-tag>..HEAD
git diff --stat <previous-tag>..HEAD
```

Uncommitted work (all of it belongs to this release):

```bash
git status --porcelain
git diff --cached
git diff
```

Read the actual diffs where the commit subjects are unclear. The range starts at the previous release tag, so commits made after an earlier unreleased version bump are included too.

If `CHANGELOG.md` already has an `## Unreleased` section, fold its bullets into the new version section and remove the empty `Unreleased` heading.

## 3. Write the section

Insert it immediately under `# Changelog`, above the newest existing section:

```markdown
## <new-version>

- <user-facing change>
- <user-facing change>
```

Rules:

- Describe what changed for users, not commit subjects, file names, or refactors with no visible effect.
- Group related changes into one bullet; do not list every commit.
- Cover new features, behavior changes, fixes, removals, and user-visible performance work.
- Prefer the user's wording when they supplied notes; otherwise derive it from the diffs.
- Never leave the section empty, even for a maintenance release; one short bullet is enough.
- Do not renumber or rewrite older sections.

## 4. Verify

```bash
node -e "const v=require('./manifest.json').version;const t=require('fs').readFileSync('CHANGELOG.md','utf8');process.exit(t.includes('## '+v+'\n')?0:1)"
```

The release workflow extracts notes by this exact heading and fails when it is missing or empty.
