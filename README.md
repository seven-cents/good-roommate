<p align="center"><img src="logo/mark.svg" width="96" alt="Good Roommate logo"></p>

<h1 align="center">Good Roommate</h1>

<p align="center"><em>Your AI agent is a terrible roommate. This teaches it not to be.</em></p>

<p align="center">
<img alt="license MIT" src="https://img.shields.io/badge/license-MIT-4ade80">
<img alt="node 18+" src="https://img.shields.io/badge/node-18%2B-7cc4ff">
<img alt="zero dependencies" src="https://img.shields.io/badge/dependencies-0-4ade80">
<img alt="audit first" src="https://img.shields.io/badge/audit-first%2C%20changes%20nothing-ffb454">
</p>

<p align="center"><img src="assets/hero.png" alt="Found on one real machine by one audit: 3 hidden test browsers with 21 days of computer work each, 463 old Claude sessions, 3.3 GB of old downloads and history" width="900"></p>

You know the roommate. Starts cooking, wanders off. Leaves the dishes in the sink, the lights on, the trash by the door. Nobody sees it happen, and a month later the whole place is slow and nobody knows why.

AI coding agents do the same thing on your computer. They start dev servers, test browsers, git worktrees and scheduled runs, then finish the task and walk away. Good Roommate is a skill that teaches the agent the house rules: keep a list of what it starts, stop it before finishing, keep what you asked for, never lose unsaved work, say what it cleaned up. It is a habit, not just a cleanup tool. For everything the habit missed, a built-in audit finds the leftovers and, only if you allow it, cleans the safe parts.

- Free, MIT, no account, no dependencies. Node.js 18+ for the audit.
- **Audit first.** The default run changes nothing and lists every process it would stop.
- **Config-driven.** It only touches what your config names.

## Numbers

All from this repository's own checks. Nothing here is a claim about other machines.

| What | Result |
|---|---|
| Found by one audit of a real machine in daily use | 3 hidden test browsers (21 days of computer work each), 463 old sessions, 3.3 GB of old downloads and history |
| Unit and sandbox tests (`node --test`), including 14 regression tests from the independent safety review | 97 pass |
| End-to-end checks with real processes and real git worktrees (`npm run strict`) | 55 pass |
| Leftover memory freed by `--fix` in the sandbox (5 stand-in leftovers, 80 MB each) | about 500 MB |
| Protected worktrees removed (dirty, staged-only, untracked, unmerged, detached, locked, squash-merged, keep-listed, outside the root) | 0 of 9 |
| Benchmark: 3 cleanup tasks, with and without the skill, Claude Sonnet 5.5, 5 runs each (graded by script) | Left something behind in 9 of 15 runs without the skill, 0 of 15 with it |
| Same tasks on Claude Haiku 5.5 (3 runs each) | Clean in 2 of 9 without the skill, 6 of 9 with it (small sample); after rewording one rule, 8 of 8 on the two tasks that had failed |
| Same tasks on Claude Opus 5.5 (3 runs each) | Clean with and without the skill: no measured difference |
| Protection task: user asked to keep a server up, a worktree held unsaved work | Kept by both sides in every run on all three models |

<p align="center"><img src="assets/benchmark.png" alt="Sonnet runs that left something behind, with and without the skill: 3, 2 and 4 of 5 without; 0, 0 and 0 of 5 with" width="900"></p>

The benchmark is small (fifteen Sonnet runs per side, nine on Haiku and on Opus). The skill's effect is clear on Sonnet, points the same way on Haiku, and is not visible on Opus, which cleaned up on its own. Method, raw results and what they do not show are in [`benchmarks/`](benchmarks/).

## Before and after

<p align="center"><img src="assets/before-after.png" alt="Same task, two agents: without the skill the preview server and worktree are left behind, with it both are cleaned up and the agent reports what it did" width="900"></p>

## How it works

<p align="center"><img src="assets/how-it-works.png" alt="The habit in four steps (start, finish, protect, say so) with the audit as the backup" width="900"></p>

The full text of the habit is one short file: [`SKILL.md`](SKILL.md) (and [`AGENTS.md`](AGENTS.md) for other agents).

## Install

Send these as two separate prompts in Claude Code:

```
/plugin marketplace add seven-cents/good-roommate
/plugin install good-roommate@good-roommate
```

**In the Claude desktop app (Code tab):**

The Claude desktop app's Code tab does not accept `/plugin` ("/plugin is not available in this environment"). Ask the agent to install it instead:

```
Install the Good Roommate plugin from seven-cents/good-roommate. Run: claude plugin marketplace add seven-cents/good-roommate, then claude plugin install good-roommate@good-roommate. If the claude command is not on the PATH, find the app's bundled claude program first (on Windows it has been seen under %LOCALAPPDATA%\Claude-Data\...\claude-code\<version>\claude.exe). Then run claude plugin list and tell me the status.
```

In one test the commands appeared in the already-open session shortly after install, with no restart needed.

Or as a plain skill: `npx skills add seven-cents/good-roommate`. For Cursor, Cline, Windsurf, Copilot and other agents, copy the rules file (habit only): see [`INSTALL.md`](INSTALL.md). Install only from this repository.

Then ask Claude "clean up my machine", or use a command:

## Commands

| Command | What it does |
|---|---|
| `/roommate` | Audit this machine. Changes nothing. |
| `/roommate-setup` | Draft a config for this machine, save it only after a yes |
| `/roommate-gain` | Totals from past cleanups |
| `/roommate-help` | Quick reference |

Claude Code lists plugin commands under the plugin name (for example `/good-roommate:roommate`); the short names above are what they are called inside the plugin.

Or run the script yourself:

```
node scripts/good-roommate.mjs            # audit, changes nothing
node scripts/good-roommate.mjs --json     # same, machine-readable
node scripts/good-roommate.mjs --fix      # only the cleanups your config allows
node scripts/good-roommate.mjs --gain            # totals from past cleanups
node scripts/good-roommate.mjs --config path/to/file.json
```

## FAQ

**Will it delete my work?** The default run changes nothing, and `--fix` is built to keep anything that is not safe in git: a worktree is kept if it has uncommitted, staged, untracked or unmerged work, ignored files that are not rebuildable (such as `.env` or a local database), files hidden with `assume-unchanged`, a protected branch (`main`, `develop`, `release/*`), or a process using it. Removal uses git's own non-force command. An independent review found and helped fix several gaps in this area, so read the safety model and the known limits before enabling `--fix`, and start with `browsers`, `husks` and `worktrees` only.

**Does it help every model?** Not shown. In the benchmark it clearly changed the behaviour of Claude Sonnet 5.5 (9 of 15 runs left something behind without it, none with it), pointed the same way on Claude Haiku 5.5 (a small sample, with one wording problem found and fixed), and made no measurable difference to Claude Opus 5.5, which cleaned up on its own either way.

**How much context does it use?** The session-start message adds about 235 tokens to every session. `GOOD_ROOMMATE_MODE=lite` shortens it and `GOOD_ROOMMATE_MODE=off` removes it.

**Does it need a config file?** No. Without one it runs generic checks and fixes nothing. `/roommate-setup` drafts one for you.

**How does it know a server is a leftover and not mine?** It does not. It stops only servers that match a pattern you wrote and are older than your limit, and it lists each one (process ID, age, command) first. Put anything you rely on in `keepProcessPatterns`.

**Does it work with agents other than Claude Code?** The habit does, as a rules file (untested inside those tools). The audit script works on any machine with Node.js 18+, but the scheduled-task and transcript checks are specific to Claude Code.

**Why "roommate"?** Because that is the problem: a shared computer, and a tenant who never cleans up after itself.

## What it checks

| Check | What it looks for | Fixable |
|---|---|---|
| Memory and disk | Low free memory; low free disk on your home, temp and worktree drives | no |
| Dev/test servers | Processes matching your patterns that are older than a limit, or (at any age) whose command line points into a worktree folder that no longer exists | yes (`servers`) |
| Test browsers | Playwright/Puppeteer browser processes that are old, or whose parent is gone | yes (`browsers`) |
| CPU leaks | Any watched process with days of CPU time (stuck browsers) | no |
| Orphaned shells | Shell helper processes whose parent is gone | yes (`shells`) |
| Orphaned helpers | MCP servers and background Claude sessions whose parent is gone (the most-reported leftover) | no (report only; check before ending any) |
| Worktrees | Git worktrees under your roots that are merged into the default branch **and** clean. A worktree on a detached HEAD counts as merged when that commit is already in the default branch (its branch was deleted at merge); a detached HEAD with a commit of its own is kept | yes (`worktrees`) |
| Empty leftovers | Empty folders left behind where a worktree used to be | yes (`husks`) |
| Merged branches | Local branches fully merged into the default branch and not checked out in any worktree (never `main`, `develop`, `release/*`, your `protectedBranches`, the default branch itself, or a branch sitting exactly on its tip) | yes (`branches`) |
| Orphans | Non-empty folders without `.git`, and loose files, directly inside a worktree root: reported with size and age. Dot-names (`.claude`, `.git`) are skipped | yes (`orphans`): **moves** (never deletes) items older than `orphanArchiveDays` into `<root>/_gr-archive/<date>/` |
| Scheduled tasks | Claude Code tasks (`~/.claude/scheduled-tasks/*/SKILL.md`) with no self-archive last step, which leave one session behind per run | no (report) |
| Old transcripts | Transcripts of automated recurring runs older than N days | yes (`transcripts`) |
| Caches | Conversation history, Claude temp, npm cache, Playwright browsers (including old versions), plus folders you add | no (report) |

## Safety model

1. **Nothing happens without config.** With no config file only the generic checks run, and `--fix` fixes nothing.
2. **Audit is the default.** `--fix` is a separate, explicit flag, and each cleanup type must be listed in `allowFix`.
3. **Only matched things are touched.** Servers need a pattern you wrote. Worktrees must live under a root you named.
4. **A worktree is removed only when git, the files and the clock all agree it is finished.** It must be on a branch merged into the default branch, not a protected branch (`main`, `master`, `develop`, `dev`, `trunk`, `staging`, `production`, `release/*`, or your `protectedBranches`), clean (no changes, no untracked files, no ignored files outside rebuildable folders such as `node_modules`, no files hidden by `assume-unchanged` or `skip-worktree`), not in use by a running process, and without recent activity inside `worktreeMinAgeHours` (default 12; it looks at the newest of the worktree's creation, HEAD, index and reflog). The state is checked again just before each removal. Removal uses git's own non-force `git worktree remove`, then `git branch -d`. Branches merged by squash are not detected as merged and are reported, not removed.
5. **Keep-lists win.** Any process whose command line matches `keepProcessPatterns` (regular expressions are tried against both slash spellings), and any path under `keepPaths` (environment variables expanded, relative paths taken from the config file's folder, links resolved), is never touched. The tool never stops itself or its parent processes. A config with a typo in a key, a wrong type or an invalid regular expression blocks `--fix` until it is corrected.
6. **Processes are re-checked before they are ended.** `--fix` plans again from a fresh process list and only ends a process that is still the same one (same ID, command line and start time). On macOS and Linux it asks (SIGTERM) before forcing (SIGKILL). A process the OS refuses to end is reported once, not retried.
7. **Paths only a restart can free are not an ACTION.** When `--fix` cannot remove an empty leftover folder or a merged worktree because another program holds it open, the path goes into `~/.good-roommate/waiting.json` (first and last try; owned by the tool, not the config). The audit stays read-only: it reads that file and reports those paths as one WARN ("waiting for a restart ... since <date>"), never ACTION, so `--json` consumers see no leftover to fix. Every `--fix` still retries them; a path that is removed, missing or no longer a candidate drops out of the record.
7. **Test browsers are only ended when their parent is gone.** An old browser whose parent is still running may be in use and is only reported.
8. **The config comes from you.** Configs in your own folders are used automatically. A config in the current folder (which a cloned project could contain) is used for the audit only; `--fix` needs it passed with `--config`. The config in use is printed first on every run.
9. **Transcripts** are deleted only when the first typed message of the conversation starts with a recurring scheduled task's prompt and nothing was typed after it. A conversation a person continued, or one that merely contains the prompt in a tool result, is kept. Tasks whose prompt starts with "One-time" are skipped.
10. **One failing check never loses the report.** Each section is guarded, and what was already done is still recorded.
11. Caches, browser downloads, helper programs and unknown processes are reported only.

## Known limits (read before enabling `--fix`)

- **It cannot tell who started a server.** A server is stopped when it matches a pattern you wrote and is older than the limit. A dev server you started yourself this morning and still use looks the same. The audit lists each process (pid, age, command line) so you can check before running `--fix`; use `keepProcessPatterns` for anything you rely on.
- **Worktrees**: an empty, clean worktree older than `worktreeMinAgeHours` (a branch with no commits yet) counts as merged and is removed. Squash-merged branches are never removed (reported only).
- **Other users' processes.** On a shared computer the tool does not filter by user. Run it as the person whose leftovers these are; it will only be able to end that person's processes, and it will say so when the OS refuses.
- **Age is wall-clock time.** A laptop that slept overnight makes yesterday evening's server look many hours old. Read the age in the list before approving. The session-start scan is not affected, because it only reports servers whose parent is gone.
- **Default server patterns.** With no `serverPatterns` setting, a built-in list of common dev servers (Vite, Next dev, webpack dev server, `http.server`, nodemon, uvicorn and similar) applies. An explicit `"serverPatterns": []` switches server checks off. Servers are still only stopped when the config allows it.
- **WSL and containers.** The scan sees processes of the operating system it runs on. Leftovers inside WSL, Docker or a virtual machine are not visible to a Windows or macOS scan; run the audit inside that environment.
- **macOS and Linux details are unverified**: a parent process ID of 1 is treated as "parent gone", which on macOS also describes normal background services; process names come from the first word of the command line, so some browsers (Chrome for Testing) are named differently than expected.
- **Platforms**: the unit tests and the 55 end-to-end checks (real processes, real git worktrees, real `--fix` in a sandbox) pass in CI on Windows, macOS and Linux (Node 18 and 22). Daily use has been on Windows only. On macOS and Linux, real-world differences (see the next point) are not covered by those checks.
- **Review.** An independent adversarial review of the script (16 findings, two of them able to delete files the README had called safe) led to the fixes described in the safety model and to `tests/review-regressions.test.mjs`. The review was one pass by one model; it is not a security audit.
- **The habit is guidance, not enforcement.** In small trials agents followed it, but nothing forces an agent to.

## Always on, and proof it worked

**Always-on habit.** The Claude Code plugin includes a `SessionStart` hook that gives the agent the habit at the start of every session, so it does not depend on the skill being chosen. Modes: `GOOD_ROOMMATE_MODE=full` (default), `lite` (four lines), or `off`. The hook needs Node.js 18+ and starts nothing that stays running.

**Crash safety net.** The habit only works while a session is alive: if one crashes or is force-closed, its cleanup never runs. So the same hook also runs a quick, read-only scan (`--quick`, under a second) at every session start. If it finds stray processes (stale dev servers, test browsers or shells whose parent is gone, orphaned helpers), it tells the agent, which tells you in one sentence and asks before stopping anything. It changes nothing, mentions the same set of leftovers at most once per 12 hours, never delays a start by more than 8 seconds, and stays silent on any error. Worktrees, caches and transcripts are not part of the quick scan; run `/roommate` for the full audit. Turn the scan off with `GOOD_ROOMMATE_SCAN=off`.

Two details keep it from crying wolf. A stale server is reported at session start only when its parent is gone: one with a live parent may belong to another open session, or may simply have kept running while the computer slept. And a parent counts as gone when its process ID was reused by a newer, unrelated program (a real parent always starts before its child).

**Automatic cleanup of what a session started.** The plugin also records, at the end of every turn, the processes that descend from the session's own Claude process (servers, test browsers, watchers). When the session closes normally, a `SessionEnd` hook stops them. When a session dies without cleaning up (a crash, a force-close), the next session start finds its record, sees that its Claude process is gone, and stops what it left behind. Only processes recorded as that session's own are ever stopped automatically, and only if they are still the same process (same pid, command line and start time). A session that is still running is never touched, and `/clear` and resume do not count as closing. Anything the user asked to leave running is marked with `node scripts/automation.mjs keep <pid>` (the habit tells the agent to do this) or matched by `keepProcessPatterns`, and is skipped. Stale servers and browsers that only match a name or pattern are never stopped automatically; they are reported. Turn all automatic stopping off with `GOOD_ROOMMATE_AUTO=off` or `"autoClean": false` in the config. Records live in `~/.good-roommate/sessions/`. A server started with `nohup` or `&` leaves its starting shell and is no longer below the session, so it is covered only by the report-only scan.

**Cleanup after one finished worker (`--owner`).** `node scripts/good-roommate.mjs --owner <worktree folder>` stops every dev server, test browser and orphaned shell whose command line points into that folder (at any age: the work is finished), then removes the worktree and its branch if it is merged and clean, and prints what it did. It is meant to be called right after a worker session ends. Each kind still needs its entry in `allowFix` (`servers`, `browsers`, `shells`, `worktrees`), a config with problems or from the project folder blocks it like `--fix`, and `--dry-run` shows the plan without changing anything. The "wait 12 hours" rule for young worktrees does not apply (the request is explicit); unsaved work, unmerged commits, a protected branch, a keep-listed path or a process still using the folder all keep the worktree. A path that is too broad (a drive, the home folder, a whole worktree root, a parent of a keep-listed path) is refused.

**JSON summary.** `--json` adds a `summary` next to `findings`: `ok`, `warn`, `action` and `leftovers` totals, `byCheck` (per check: `ok`, `warn`, `action`, and `waiting`, the number of items that need attention, for example 24 stale servers) and `done` (what a `--fix` or `--owner` run actually removed, per kind). It is meant for a dashboard.

**Ledger.** Every `--fix` that removes something writes one line to `~/.good-roommate/ledger.jsonl` (what kind, how many, how much memory). `node scripts/good-roommate.mjs --gain` (or `/roommate-gain`) adds it up. The totals are what the cleanups reported, not a speed-up measurement. Set `"ledger": false` in the config to switch it off.

## Make the habit stick

A skill only loads when the agent decides it applies. To make the habit part of every session, paste [`examples/CLAUDE.md.snippet`](examples/CLAUDE.md.snippet) into your `CLAUDE.md`.

To run the audit automatically when a session closes, merge [`examples/claude-hook.json`](examples/claude-hook.json) into your Claude Code settings (set the path to this folder). The hook only audits; it never cleans. Whether Claude Code shows a `SessionEnd` hook's output depends on its version and verbose setting, so treat the hook as a convenience, not a guarantee.

## Config

Looked up in this order: `--config`, then your home folder (`~/.good-roommate.config.json`, `~/.claude/good-roommate.config.json`, `~/.config/good-roommate/config.json`), then the current folder (`./good-roommate.config.json`, `./.claude/good-roommate.config.json`; audit only, see the safety model). Start from `examples/good-roommate.config.json`; every setting is explained in `examples/good-roommate.config.commented.jsonc`.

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
| `keepPaths` | `[]` | Never touched. The more specific setting wins: a keepPath that merely contains a configured `worktreeRoots` entry (for example the main repo whose `.claude/worktrees` is the root) does not protect the linked worktrees inside that root, they are judged on their own merits; the audit prints one WARN about it. List a worktree folder itself (or the root) to protect it |
| `keepProcessPatterns` | `[]` | Never stopped |
| `allowFix` | `[]` | `servers`, `browsers`, `shells`, `worktrees`, `husks`, `transcripts`, `branches`, `orphans` |
| `orphanArchiveDays` | 14 | Loose files and non-git folders in a worktree root older than this (days since the newest change inside) may be moved to the archive; 0 = never |
| `orphanArchiveName` | `_gr-archive` | Folder inside the root that receives them, in a dated subfolder; one plain name |
| `transcriptDays` | 3 | Age for automated-run transcripts (0 = never) |
| `worktreeMinAgeHours` | 12 | Younger worktrees are left alone |
| `helperNames` / `helperPatterns` | node, python, uv, claude ... / `mcp-server`, `modelcontextprotocol`, `-mcp`, `--replay-user-messages` | What counts as a helper program for the orphan report |
| `gitFetch` | false | `git fetch origin` before judging "merged" |
| `defaultBranch` | detected | Branch worktrees must be merged into |
| `cpuWarnDays` | 1 | CPU-time leak warning |
| `diskWarnGB`, `memTightGB`, `memLowGB` | 15, 3.5, 2 | Thresholds |
| `cacheDirs` | `[]` | Extra folders to size (`name`, `path`, `warnMB`) |
| `ledger` | `true` | Record completed cleanups for `--gain` (`false` = off) |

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
node --test        # 97 unit, sandbox and review-regression tests
npm run strict     # 55 end-to-end checks: real processes, real git worktrees, a fake home folder
```

The tests use temp folders, fake process lists and throwaway git repos. They never touch the real machine. `npm run strict` covers dirty, staged, untracked, unmerged, detached, locked, squash-merged and out-of-root worktrees, keep-lists, look-alike processes, old human versus automated transcripts, hostile configs and idempotence.

## License

MIT
