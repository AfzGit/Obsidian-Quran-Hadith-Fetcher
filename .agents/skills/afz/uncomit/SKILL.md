---
name: uncomit
description: Stop committing changes for the rest of the session. Use when the user says "uncommit", "do not commit", "stop committing", or wants every further edit left in the working tree.
---

# Do not commit

From this point on in the session, leave every change uncommitted.

## Rules

- Do not run `git add`, `git commit`, `git push`, `git tag`, or any version bump (`bump-patch`, `npm version`).
- Keep edits in the working tree only, and keep them building: run the normal checks and builds the task needs, but do not stage their output.
- Do not revert or amend commits that already exist. This changes future behavior only.
- If an earlier skill in this session said to commit, this instruction overrides it until the user explicitly asks to commit again.
- When a task ends, report changed files as uncommitted and note that they are not saved in git.

## When the user asks to commit again

An explicit later request such as "commit now" or "push" cancels this mode. Resume with the appropriate `commit`, `commit-copy`, `commit-push`, or increment skill.
