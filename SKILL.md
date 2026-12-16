---
name: good-roommate
description: Makes Claude a good roommate on a shared computer. A habit for the agent (stop what it started, share memory and CPU, never touch what is not its own) plus an audit that finds and safely cleans what AI coding tools leave behind (stale dev servers, stuck test browsers, merged git worktrees, orphaned shells, old scheduled-run transcripts, big caches). Use at the start of any session that will start servers, browsers or worktrees, before finishing a task that started any, when the machine feels slow or low on memory or disk, or when asked to clean up, tidy, or free resources.
---

# Good Roommate

A good roommate leaves a shared space the way they found it. This skill makes that a habit for the agent, then backs the habit up with an audit.

## The habit (follow this while working, no script needed)

1. **Keep a list of what you start.** Every dev server, test browser, background process, worktree or scheduled task you launch goes on a running list in your own notes for this task. Write down how to find it again the moment it starts: its process ID, or its port, or its folder. A process cannot always be found later by its command line. For anything that must survive a crash, also write the list to a small file in the task's temp folder. If a port was recorded, confirm which process owns it (for example `Get-NetTCPConnection -LocalPort <port>` on Windows, `lsof -i :<port>` elsewhere) before stopping that process. On Windows, stop a process with `Stop-Process -Id <pid>` or `taskkill /PID <pid> /F`: a plain `kill` from Git Bash often does not reach the Windows process and fails silently, so check the port again afterwards.
2. **Stop what you started before you finish.** Before saying a task is done, stop everything on the list, and remove worktrees, the branches made for them, and temp folders you created once they hold nothing worth keeping (rule 4 is the test: clean status and no unmerged commits). Never stop or delete anything that is not on the list, and never remove the folder or worktree you are currently working in.
3. **What the user asks for wins, but only when they ask.** If the user explicitly asked for something to stay running ("leave it running", "keep it up so I can look at it"), leave it running, and say what it is, its address, and how to stop it. Also mark it so the automatic cleanup skips it: `node "<this skill's folder>/scripts/automation.mjs" keep <pid>` (Claude Code plugin only). Starting a server or watcher "in the background" to test or check something is not that request: it is a tool for the task, so stop it when the check is done. When the wording is unclear, ask.
4. **Never lose work.** A worktree or branch with uncommitted changes or unmerged commits is left in place and reported, not removed.
5. **Never touch what is not yours.** Processes, folders and worktrees you did not start are someone else's: leave them, even if they look idle. Report them instead.
6. **Share the machine.** Prefer one server over many. Use your own test browser (its own window or profile), reuse it for the whole task and close it when done; never reuse or close one another session opened, because you cannot know which tabs it still needs. Work in a temp folder you remove afterwards, and avoid long CPU-heavy loops while other work is running.
7. **Start things so they can be found.** Give a server a fixed port and tell the user which one. Name temp folders and worktrees with a clear prefix (for example `gr-`) so a later audit can tell them apart from the user's own.
8. **When unsure, ask.** If it is unclear whether something should stay up, ask before leaving it running or before stopping it.
9. **Say what you cleaned up** in one line at the end of the task.

The audit below is the backup for when the habit was not followed (a crash, an earlier session, another tool). When a session starts with a "Good Roommate scan at session start" notice, tell the user in one short sentence and ask before stopping anything on it: it was found by a read-only scan and may be in use.

To make the habit apply in every session, not only when this skill loads, the user can paste `examples/CLAUDE.md.snippet` into their `CLAUDE.md`. Offer this once, never edit their `CLAUDE.md` without a yes.

## Steps (audit and clean up)

1. Run the audit. It changes nothing:
   ```
   node scripts/good-roommate.mjs
   ```
   (path relative to this skill's folder; add `--json` for machine output)
2. Tell the user only the `WARN` and `ACTION` lines, in plain words. Skip every `OK` line.
   - `ACTION` = a cleanup the config allows is waiting (it would be done by `--fix`).
   - `helpers` WARN lines (orphaned MCP servers or background Claude sessions) are report only. Never stop one without asking, because it may belong to a session that is still in use.
   - `WARN` = needs a person: a worktree with unsaved or unmerged work, a process the OS refuses to end, a cleanup the config does not allow, a scheduled task without a self-archive step, a big cache.
3. If there are `ACTION` lines, show the list, including the process lines under each (pid, age, command), and ask before fixing. Ask in particular whether any listed server is one the user started and still uses: the tool cannot tell. Only after a yes:
   ```
   node scripts/good-roommate.mjs --fix
   ```
   Then report what was done and any `WARN` lines it printed.
4. Never delete or stop anything by hand that the tool did not list. Caches, other worktrees and unknown processes are reported, never touched.
5. Other kinds of leftover the audit lists: merged local branches (`branches`) and loose files or non-git folders in a worktree root (`orphans`, which only ever MOVES them into a dated archive folder). Both need their entry in `allowFix`.
6. When a worker session that used its own worktree has just finished, `node scripts/good-roommate.mjs --owner <worktree folder>` (add `--dry-run` to preview) stops that folder's servers, test browsers and orphaned shells and removes the worktree if it is merged and clean. It never touches anything that does not point into that folder.

## First run (no config yet)

If the audit prints `no config found`, it can look but fix nothing. Offer to set it up:

1. From what the audit and the user's folders show, draft a config: the folder that holds their git worktrees as `worktreeRoots`, the command-line fragments of the dev servers they actually run as `serverPatterns` (for example `vite`, `next dev`), and anything that must never be stopped as `keepProcessPatterns` or `keepPaths`.
2. Show the draft in plain words. Start `allowFix` with the safest kinds only (`browsers`, `husks`, `worktrees`); add `servers`, `shells` and `transcripts` only if the user asks.
3. Save it as `~/.claude/good-roommate.config.json` only after a yes, then run the audit again.

Never invent a pattern for a process the user did not mention or the audit did not show.

## Optional: audit at the end of every session

A Claude Code `SessionEnd` hook can run the audit (audit only, it changes nothing) when a session closes. See `examples/claude-hook.json`; change the path to this skill's folder. Offer it, never add it to the user's settings without a yes.

## Config

`good-roommate.config.json` in the home folder (`~/.claude/`, `~/.good-roommate.config.json` or `~/.config/good-roommate/`), or passed with `--config`. A config in the current project folder is used for the audit only: `--fix` refuses it unless it is passed with `--config`, because a cloned project could carry one. Without a config the tool runs generic checks and fixes nothing. The config in use is printed on the first line of every run; read it back to the user before any `--fix`. A config with a typo or a wrong value blocks `--fix` until corrected. See `examples/` and the README for every setting. To create one, copy `examples/good-roommate.config.json` and set the worktree roots and server patterns for this machine.

## Safety rules (built in)

- Only things matched by the config are ever changed.
- A worktree with uncommitted or unmerged work is never removed; removal uses git's non-force `worktree remove`.
- Processes matching the keep-list are never stopped; the tool never stops itself or its parents.
- A process the OS refuses to end is reported once, not retried.
