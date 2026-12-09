---
name: commit
description: Commit all current changes in the Quran and Hadith Fetcher repo without pushing or bumping the version. Use when the user says "commit", "commit this", or wants a local commit only.
---

# Commit

Make one local commit of everything pending. Do not push, do not bump the version, do not tag, and never force anything.

## 1. Inspect

From the repo root:

```bash
git status --short --branch
git diff --stat
```

- If there is nothing to commit, say so and stop.
- Ignored data folders (`Databases/`, `release-sunnahcom/`, `tmp/`, `main.js`, `dist-test/`) stay out of the commit. `git add -A` respects `.gitignore`; do not force-add them.

## 2. Stage and review

```bash
git add -A
git diff --cached --stat
```

If staging picked up something unexpected (secrets, large generated files, unrelated work), unstage it and ask before committing.

## 3. Commit

Use a message that describes the change:

- Imperative subject, 72 characters or less (`docs: ...`, `fix: ...`, `feat: ...`).
- Body only when the reason is not obvious.
- Use the user's message verbatim when they provided one.

```bash
git commit -m "<message>"
```

## 4. Report

State the commit hash and subject, and confirm the branch is now ahead of both remotes and still unpushed. Do not push unless the user also asks for it.
