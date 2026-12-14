<p align="center"><img src="logo/mark.svg" width="96" alt="Good Roommate logo"></p>

# Good Roommate

**Teach your AI coding agent to be a good roommate.**

Claude Code, Cursor and friends share your computer with everything else you run. They are great at starting things: dev servers, test browsers, git worktrees, scheduled runs. They are terrible at stopping them. Like a bad roommate, they leave dishes in the sink (servers), lights on (browsers burning CPU for weeks) and boxes in the hallway (old copies of your project). After a few weeks everything is slow and nobody knows why.

Good Roommate is a skill that is more than a cleanup tool: it is a habit. The agent keeps a list of what it starts, stops it before finishing, shares the machine and never touches what is not its own. For everything the habit missed, a built-in audit finds the leftovers and (only if you allow it) cleans the safe parts.

- Zero dependencies. Node.js 18+.
- **Audit first.** The default run changes nothing.
- **Config-driven.** It only touches what your config names.

## What it checks

| Check | What it looks for | Fixable |
|---|---|---|
| Memory and disk | Low free memory; low free disk on your home, temp and worktree drives | no |
| Dev/test servers | Processes matching your patterns that are older than a limit | yes (`servers`) |
| Test browsers | Playwright/Puppeteer browser processes that are old, or whose parent is gone | yes (`browsers`) |
| CPU leaks | Any watched process with days of CPU time (stuck browsers) | no |
| Orphaned shells | Shell helper processes whose parent is gone | yes (`shells`) |
| Orphaned helpers | MCP servers and background Claude sessions whose parent is gone (the most-reported leftover) | no (report only; check before ending any) |
| Worktrees | Git worktrees under your roots that are merged into the default branch **and** clean | yes (`worktrees`) |
| Empty leftovers | Empty folders left behind where a worktree used to be | yes (`husks`) |
| Scheduled tasks | Claude Code tasks (`~/.claude/scheduled-tasks/*/SKILL.md`) with no self-archive last step, which leave one session behind per run | no (report) |
| Old transcripts | Transcripts of automated recurring runs older than N days | yes (`transcripts`) |
| Caches | Conversation history, Claude temp, npm cache, Playwright browsers (including old versions), plus folders you add | no (report) |

## Safety model

1. **Nothing happens without config.** With no config file only the generic checks run, and `--fix` fixes nothing.
2. **Audit is the default.** `--fix` is a separate, explicit flag, and each cleanup type must be listed in `allowFix`.
3. **Only matched things are touched.** Servers need a pattern you wrote. Worktrees must live under a root you named.
4. **Worktrees with uncommitted or unmerged work are never removed.** Removal uses git's own non-force `git worktree remove`, then `git branch -d` (which refuses unmerged branches). A worktree younger than `worktreeMinAgeHours` (default 12) is left alone, because a brand-new branch looks "merged". Branches merged by squash are not detected as merged and are reported, not removed.
5. **Keep-lists win.** Any process whose command line matches `keepProcessPatterns`, and any path under `keepPaths`, is never touched. The tool never stops itself or its parent processes.
6. **No retries.** A process the OS refuses to end is reported once (a restart usually clears it).
7. **Transcripts** are deleted only when their first lines match a recurring scheduled task's prompt. Tasks whose prompt starts with "One-time" are skipped. Normal conversations are never matched.
8. Caches, browser downloads and unknown processes are reported only.

## Known limits (read before enabling `--fix`)

- **It cannot tell who started a server.** A server is stopped when it matches a pattern you wrote and is older than the limit. A dev server you started yourself this morning and still use looks the same. The audit lists each process (pid, age, command line) so you can check before running `--fix`; use `keepProcessPatterns` for anything you rely on.
- **Worktrees**: an empty, clean worktree older than `worktreeMinAgeHours` (a branch with no commits yet) counts as merged and is removed. Squash-merged branches are never removed (reported only).
- **Transcripts**: a conversation you started by hand with the same opening text as a scheduled task's prompt would be treated as an automated run once it is old enough.
- **Platforms**: tested on Windows only. The checks are written for macOS and Linux too, but that is unverified until CI runs there.
- **The habit is guidance, not enforcement.** In small trials agents followed it, but nothing forces an agent to.

## Install

As a skill:

```
npx skills add <owner>/good-roommate
```

As a Claude Code plugin:

```
/plugin marketplace add <owner>/good-roommate
/plugin install good-roommate@good-roommate
```

Or just clone it and run `node scripts/good-roommate.mjs`.

Then ask Claude "clean up my machine", or run it yourself:

```
node scripts/good-roommate.mjs            # audit, changes nothing
node scripts/good-roommate.mjs --json     # same, machine-readable
node scripts/good-roommate.mjs --fix      # only the cleanups your config allows
node scripts/good-roommate.mjs --config path/to/file.json
```

## Make the habit stick

A skill only loads when the agent decides it applies. To make the habit part of every session, paste [`examples/CLAUDE.md.snippet`](examples/CLAUDE.md.snippet) into your `CLAUDE.md`.

To run the audit automatically when a session closes, merge [`examples/claude-hook.json`](examples/claude-hook.json) into your Claude Code settings (set the path to this folder). The hook only audits; it never cleans. Whether Claude Code shows a `SessionEnd` hook's output depends on its version and verbose setting, so treat the hook as a convenience, not a guarantee.

## Config

Looked up in this order: `--config`, `./good-roommate.config.json`, `./.claude/good-roommate.config.json`, then the same names in your home folder (`~/.good-roommate.config.json`, `~/.claude/good-roommate.config.json`, `~/.config/good-roommate/config.json`). Start from `examples/good-roommate.config.json`; every setting is explained in `examples/good-roommate.config.commented.jsonc`.

| Setting | Default | Meaning |
|---|---|---|
| `worktreeRoots` | `[]` | Folders whose direct children are git worktrees |
| `serverPatterns` | `[]` | Command-line fragments of dev/test servers (`re:` prefix = regex) |
| `serverProcessNames` | node, python, ruby, bun, deno, php | Programs that may count as servers |
| `serverMaxAgeHours` | 4 | Older matching servers are stale |
| `browserPatterns` | ms-playwright, puppeteer, ... | Command-line fragments of test browsers |
| `browserMaxAgeHours` | 2 | Older test browsers are leftovers |
| `orphanGraceMinutes` | 10 | A browser with a dead parent is only a leftover after this long |
| `shellNames` / `shellMaxAgeHours` | Windows: bash.exe, conhost.exe / 1 | Orphaned shell helpers |
| `keepPaths` | `[]` | Never touched |
| `keepProcessPatterns` | `[]` | Never stopped |
| `allowFix` | `[]` | `servers`, `browsers`, `shells`, `worktrees`, `husks`, `transcripts` |
| `transcriptDays` | 3 | Age for automated-run transcripts (0 = never) |
| `worktreeMinAgeHours` | 12 | Younger worktrees are left alone |
| `helperNames` / `helperPatterns` | node, python, uv, claude ... / `mcp-server`, `modelcontextprotocol`, `-mcp`, `--replay-user-messages` | What counts as a helper program for the orphan report |
| `gitFetch` | false | `git fetch origin` before judging "merged" |
| `defaultBranch` | detected | Branch worktrees must be merged into |
| `cpuWarnDays` | 1 | CPU-time leak warning |
| `diskWarnGB`, `memTightGB`, `memLowGB` | 15, 3.5, 2 | Thresholds |
| `cacheDirs` | `[]` | Extra folders to size (`name`, `path`, `warnMB`) |

## Sample output

```
OK free memory 5.4 of 15.9 GB
OK disk C:\ 69 GB free
OK dev/test servers running: 2 (0 older than 4 h)
ACTION 3 leftover test-browser processes would be cleaned (run with --fix)
WARN WebKitNetworkProcess.exe (pid 28172) has used 21.4 days of CPU time
ACTION 12 merged+clean worktrees would be cleaned (run with --fix)
WARN worktrees with uncommitted changes (kept): feature-login
WARN worktrees with unmerged work (kept): spike-search
WARN scheduled task 'nightly-sweep' has no self-archive step (leaves a session per run)
ACTION 3 transcripts of automated runs older than 3 days (2 MB) would be cleaned (run with --fix)
WARN Playwright keeps old browser versions: chromium, webkit
```

`OK` = fine, `WARN` = a person should look, `ACTION` = a cleanup is waiting (or was done, when run with `--fix`).

## Tests

```
node --test        # 23 unit and sandbox tests
npm run strict     # 37 end-to-end checks: real processes, real git worktrees, a fake home folder
```

The tests use temp folders, fake process lists and throwaway git repos. They never touch the real machine. `npm run strict` covers dirty, staged, untracked, unmerged, detached, locked, squash-merged and out-of-root worktrees, keep-lists, look-alike processes, old human versus automated transcripts, hostile configs and idempotence.

## License

MIT
