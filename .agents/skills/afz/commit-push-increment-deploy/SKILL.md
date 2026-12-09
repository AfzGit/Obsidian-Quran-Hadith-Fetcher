---
name: commit-push-increment-deploy
description: Bump the plugin's patch version (x.y.Z), update the changelog, run the full release check, commit, push to both remotes (GitHub `origin` and `forgejo`), publish a public GitHub Release by pushing the version tag, and copy the build into the local Obsidian vault. Use for "release and deploy", "bump, push, and deploy", or "ship it".
---

# Commit, push, increment, publish, copy

Bump the patch version, commit and push it, publish the public GitHub Release, and separately copy the build into the local vault. Never force-push and never reuse a version or tag.

## Terms

These are two different things. Keep the words apart.

| Term | What it means |
|---|---|
| **Publish a GitHub Release** | Push the `x.y.z` tag. GitHub Actions builds the tagged commit and creates the public, versioned release with `main.js`, `manifest.json`, and `styles.css`. This is the release users download. |
| **Copy to the local vault** | Build on this machine and copy the files into `<vault>/.obsidian/plugins/quran-hadith-fetcher/`. Local only: not public, not versioned, not a release, and it can contain uncommitted code. It only affects the Obsidian on this machine. |

Do not say "deploy" when you mean publishing a release, and do not imply the local copy is published to users.

## 1. Bump the patch version

```bash
node .agents/skills/afz/commit-push-increment/scripts/bump-patch.mjs
```

It updates `manifest.json`, `package.json`, `package-lock.json` (both version fields), and `versions.json`. Use `--dry-run` to preview. It refuses to run when the four files are out of sync.

## 2. Add the changelog section

The release workflow extracts notes from `CHANGELOG.md` and fails when no section matches the tag, so this is required for publishing.

- Find the previous release: `git describe --tags --abbrev=0` (ignore failure when there are no tags).
- Review what changed: `git log --oneline <previous-tag>..HEAD`.
- Add a section immediately under `# Changelog`, matching the existing style:

```markdown
## <new-version>

- <user-facing change>
- <user-facing change>
```

Write bullets for users, not commit subjects. If the user supplied release notes, use them. If the release is maintenance only, keep a single short bullet; the section must not be empty.

## 3. Run the full release check

```bash
npm run release:prepare
```

This runs `check`, `test`, `build`, `release:check`, and `release:package`. Fix any failure before continuing; do not publish from a failing tree. `main.js` and `release/` are gitignored.

## 4. Commit

```bash
git add -A
git diff --cached --stat
git commit -m "chore: release <new-version>"
```

The commit includes the version bump and the changelog section.

## 5. Push the branch

Follow [../commit-push/SKILL.md](../commit-push/SKILL.md) for the push to `origin` and `forgejo`, including the `forgejo` remote/certificate setup and the `ls-remote` check. Both remotes must report the new commit before tagging.

## 6. Publish the GitHub Release

Publishing means pushing the tag. `.github/workflows/release.yml` builds the tagged commit and creates the release. Do not run `gh release create` yourself.

Stop if the version is already taken:

```bash
git tag --list "<new-version>"
gh release view "<new-version>"
```

The tag list must be empty, and `gh release view` must exit non-zero with "release not found". If either exists, stop and pick a new patch version. Then tag and push the tag to both remotes (only GitHub triggers the release workflow):

```bash
git tag <new-version>
git push origin <new-version>
git push forgejo <new-version>
```

Use the plain `x.y.z` form, no leading `v`. The workflow re-runs `release:prepare` on the tagged commit, attests the assets, and calls `gh release create` with `main.js`, `manifest.json`, and `styles.css`.

## 7. Copy into the local Obsidian vault

Follow [../references/vault-copy.md](../references/vault-copy.md) for vault resolution, `npm run build`, the copy command, and verification. This step never publishes anything. On Windows the default vault is `C:\Users\malan\OneDrive\Documents\Obsidian\Islam`; on Linux/Ubuntu there is no default, so ask.

## 8. Verify the GitHub Release

Wait for the tag workflow and check the published assets:

```bash
gh run list --workflow release.yml --limit 5 --json databaseId,headBranch,status,conclusion
gh run watch <run-id-of-the-tag-run> --exit-status
gh release view <new-version> --json tagName,isDraft,assets --jq '.tagName, (.assets[].name)'
```

Pick the run whose `headBranch` equals the tag name; do not watch an older run.

The release must not be a draft and must list exactly `main.js`, `manifest.json`, and `styles.css`. The version copied into the local vault in step 7 must equal the tag.

If the workflow failed, inspect it with `gh run view <run-id> --log-failed`, report the failing step, and do not claim the release is live. A failed tag cannot be reused; fix the cause and publish the next patch version.

## 9. Report

Report the two outcomes separately:

- **GitHub Release:** version, tag, workflow result, release URL, and the three assets.
- **Local vault copy:** vault path and the version now installed there.

Also state the commit hash and the result for each remote. A failure in one outcome must not be hidden by success in the other.
