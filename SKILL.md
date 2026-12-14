---
name: good-roommate
description: Finds and safely cleans what AI coding tools leave behind (stale dev servers, stuck test browsers, merged git worktrees, orphaned shells, old scheduled-run transcripts, big caches). Use when the machine feels slow or low on memory or disk, after a batch of agent work, or when asked to clean up, tidy, or free resources.
---

# Good Roommate

Keeps the machine tidy after AI agents have worked on it. Audit first, fix only what the config allows.

## Steps

1. Run the audit. It changes nothing:
   ```
   node scripts/good-roommate.mjs
   ```
   (path relative to this skill's folder; add `--json` for machine output)
2. Tell the user only the `WARN` and `ACTION` lines, in plain words. Skip every `OK` line.
   - `ACTION` = a cleanup the config allows is waiting (it would be done by `--fix`).
   - `WARN` = needs a person: a worktree with unsaved or unmerged work, a process the OS refuses to end, a cleanup the config does not allow, a scheduled task without a self-archive step, a big cache.
3. If there are `ACTION` lines, show the list and ask before fixing. Only after a yes:
   ```
   node scripts/good-roommate.mjs --fix
   ```
   Then report what was done and any `WARN` lines it printed.
4. Never delete or stop anything by hand that the tool did not list. Caches, other worktrees and unknown processes are reported, never touched.

## Config

`good-roommate.config.json` in the project root, `.claude/`, or the home folder. Without one the tool runs generic checks and fixes nothing. See `examples/` and the README for every setting. To create one, copy `examples/good-roommate.config.json` and set the worktree roots and server patterns for this machine.

## Safety rules (built in)

- Only things matched by the config are ever changed.
- A worktree with uncommitted or unmerged work is never removed; removal uses git's non-force `worktree remove`.
- Processes matching the keep-list are never stopped; the tool never stops itself or its parents.
- A process the OS refuses to end is reported once, not retried.
