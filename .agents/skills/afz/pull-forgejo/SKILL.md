---
name: pull-forgejo
description: Fetch the latest commits from the self-hosted Forgejo mirror (`forgejo`), summarize them, confirm before pulling, and handle uncommitted work first. Use for "pull from Forgejo", "get the latest from the mirror", or "update from forgejo".
---

# Pull from Forgejo

Bring the current branch up to date from the self-hosted mirror only. `origin` is GitHub; never fetch, pull, or push there in this skill. Never force anything.

## 1. Inspect the current state

```bash
git branch --show-current
git status --short
git log --oneline -1
git remote get-url forgejo
```

- If `git branch --show-current` is empty, the repo is in detached HEAD. Stop and ask which branch to check out.
- If the remote is missing, add it and trust the local certificate through the Windows store:
  ```bash
  git remote add forgejo https://forgejo.home.arpa/afz/Obsidian-Quran-Hadith-Fetcher.git
  git config "http.https://forgejo.home.arpa/.sslBackend" schannel
  ```
- Keep the working-tree status; it decides step 4.

## 2. Fetch from Forgejo

```bash
git fetch forgejo --prune --tags
```

Fetching changes nothing locally, so it is safe with uncommitted work.

## 3. Summarize the incoming changes

```bash
git rev-list --left-right --count HEAD...forgejo/<branch>
git log --oneline --no-merges HEAD..forgejo/<branch>
git diff --stat HEAD..forgejo/<branch>
```

The counts are `ahead<TAB>behind`.

- If `behind` is `0`, say the branch is already up to date and stop.
- If both counts are non-zero, the branch has diverged. A fast-forward pull is impossible; say so and do not merge or rebase without asking.
- Otherwise summarize `behind` commits in 3-6 short bullets: what changed, which areas or files are touched, and whether the pull can fast-forward. Do not dump the raw log.

## 4. Ask before changing anything

Use the question tool. Ask both questions together when the working tree is dirty, and wait for answers.

Question 1, always: proceed with the pull? Options: **Pull now** / **Cancel**.

Question 2, only when `git status --porcelain` is non-empty: how should the uncommitted changes be handled? Options:

1. **Commit** — keep the work in a local commit first.
2. **Stash** — set the work aside, pull, then restore it.
3. **Discard** — throw the work away.
4. **Cancel** — do nothing.

If either answer is Cancel, stop and report the untouched state.

## 5. Handle uncommitted changes

Do this before pulling. If the tree is clean, skip to step 6.

- **Commit**
  ```bash
  git add -A
  git commit -m "<descriptive message>"
  ```
  Review `git diff --cached --stat` first. Do not include ignored data folders; `git add -A` already respects `.gitignore`.

- **Stash**
  ```bash
  git stash push -u -m "pull-forgejo before <branch>"
  ```
  `-u` includes untracked files. Record the stash name so it can be restored.

- **Discard**
  This destroys work permanently. Confirm once more that the user really wants this, then:
  ```bash
  git reset --hard HEAD
  git clean -fd
  ```
  Ignored files are left alone (no `-x`). Never do this without an explicit answer.

- **Cancel**
  Stop here.

## 6. Pull

```bash
git pull --ff-only forgejo <branch>
```

Use `forgejo` explicitly even though the branch may already track it. If the fast-forward is refused, stop: the histories diverged. Report it and ask whether to merge or rebase; do not pick one silently and never force.

## 7. Verify and report

```bash
git log --oneline -1
git status --short
git rev-list --left-right --count HEAD...forgejo/<branch>
```

- `behind` must now be `0`.
- If a stash was created, remind the user to restore it with `git stash pop` once the pull is done.

Report what was pulled (commit count and one-line summary), how uncommitted work was handled, the final `HEAD`, and any stash left to restore.
