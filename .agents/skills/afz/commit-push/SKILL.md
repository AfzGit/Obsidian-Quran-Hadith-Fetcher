---
name: commit-push
description: Commit all current changes in the Quran and Hadith Fetcher repo, then push the current branch to both remotes (GitHub `origin` and the self-hosted `forgejo` mirror). Use when the user says "commit and push", "push both remotes", or asks to publish local changes without a version bump.
---

# Commit and push

Commit everything that is pending, push to both remotes, and verify both point at the new commit. Never force-push.

## 1. Inspect

From the repo root:

```bash
git status --short --branch
git diff --stat
git log --oneline -1
```

- If the working tree is clean but the branch is ahead of a remote, skip to step 3.
- If there is nothing to commit and nothing to push, say so and stop.
- Data folders (`Databases/`, `release-sunnahcom/`, `tmp/`, `main.js`, `dist-test/`) are gitignored. `git add -A` will not pick them up; do not force-add them.

## 2. Commit

Stage everything and check what will land:

```bash
git add -A
git diff --cached --stat
```

Commit with a message that describes the change, not the tooling:

- Subject in the imperative, 72 characters or less (`docs: ...`, `fix: ...`, `feat: ...`).
- Use a body only when the reason is not obvious from the subject.
- If the user supplied a message, use theirs verbatim.

```bash
git commit -m "<message>"
```

## 3. Push to both remotes

`origin` is GitHub. `forgejo` is the self-hosted mirror at `https://forgejo.home.arpa/afz/Obsidian-Quran-Hadith-Fetcher.git`.

Ensure the mirror is configured:

```bash
git remote get-url forgejo
```

If that fails, add it and trust the local certificate through the Windows store:

```bash
git remote add forgejo https://forgejo.home.arpa/afz/Obsidian-Quran-Hadith-Fetcher.git
git config "http.https://forgejo.home.arpa/.sslBackend" schannel
```

Push the current branch to both, then tags if any exist locally:

```bash
git push origin "$(git branch --show-current)"
git push forgejo "$(git branch --show-current)"
git tag          # if any tags are listed: git push origin --tags && git push forgejo --tags
```

If one remote fails, do not silently continue as if both succeeded. Push the other, then report which one failed and why (auth, certificate, non-fast-forward).

## 4. Verify

```bash
git status --short --branch
git ls-remote origin "$(git branch --show-current)"
git ls-remote forgejo "$(git branch --show-current)"
```

Both SHAs must equal `git rev-parse HEAD`. If they differ, the push did not complete.

## 5. Report

State the commit hash and subject, then the result for each remote. Keep it plain: what was committed, where it was pushed, and whether both remotes match.
