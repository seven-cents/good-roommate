# Good Roommate: who it is for

## The setup that creates the mess

Everything below happened together, which is why a cleanup tool was needed:

1. **A coding agent used daily, for weeks, without restarting the machine.** Agent sessions are started constantly and rarely closed one by one.
2. **Many tasks in parallel.** Each task got its own git worktree (a full second copy of the project), so several branches could be worked at once.
3. **Browser testing by the agent.** Playwright-style test browsers (Chromium/WebKit) were launched to look at the work. When a run is interrupted, the browser keeps going.
4. **Preview and dev servers started by the agent.** Started in the background, never stopped when the task ended.
5. **Scheduled, recurring agent runs.** A task that runs every N minutes leaves one finished session behind per run. Over weeks that is hundreds of idle sessions and transcripts.
6. **A long-lived desktop machine** (not a throwaway cloud box), where leftovers survive until someone looks.

Result on a real machine, found by the first audit: test-browser processes with about 21 days of CPU time each, hundreds of old session transcripts (over 1 GB of history), 2+ GB of old browser downloads, orphaned shell helpers, and a slow machine with no obvious cause.

## It is a known, widely reported problem (not one person's quirk)

Public bug reports on the Claude Code issue tracker describe the same pattern:

- Background processes and tool servers outliving their session: reports of dozens of orphans, 80 leftover processes after about 8 sessions, 1,200+ orphaned node processes after repeated browser test runs on Windows, and multi-GB RAM use from forgotten dev servers.
- Agent worktrees and stale branches that are never cleaned up: one report counts 48 folders, 46 branches and 11 GB.
- Scheduled runs in the desktop app piling up as loose sessions: about 40 sessions in under two days for an hourly task, and finished runs whose process never exits.

Sources: [orphaned dev servers](https://claudeissues.com/issue/16198-background-dev-servers-not-cleaned-up-when-session-transitions-to-new-tasks), [browser-test leak on Windows](https://claudeissues.com/issue/67163-windows-repeated-agent-driven-playwright-runs-leak-orphaned-next-js-turbopack-po), [background processes not cleaned up](https://claudeissues.com/issue/43944-background-processes-started-by-bash-tool-are-not-cleaned-up-on-session-exit), [stale worktrees](https://claudeissues.com/issue/26725-stale-worktrees-are-never-cleaned-up), [scheduled runs pile up](https://claudeissues.com/issue/94181-desktop-app-scheduled-task-runs-pile-up-as-dozens-of-loose-sessions-no-auto-grou), [finished runs never exit](https://claudeissues.com/issue/67803-claude-desktop-scheduled-tasks-completed-sessions-never-exit-unbounded-memory-ac). These are user reports, not official statements, and some are marked fixed.

## Who it fits (market to these)

| Audience | Why it fits | Signal they have the problem |
|---|---|---|
| **Heavy agent users on a desktop/laptop**, several sessions a day | Leftovers accumulate between reboots | "My laptop fan is always on", "everything got slow" |
| **People running parallel agents with worktrees** | Each task leaves a full copy | Many folders under a worktrees directory, low disk |
| **Anyone whose agent drives a browser** (UI checks, end-to-end tests, screenshots) | Test browsers outlive runs | Browser processes with days of CPU time |
| **People using scheduled / recurring agent tasks** | One leftover session per run | Sidebar full of near-identical sessions |
| **Windows users especially** | Orphaned child processes are most common there (reports skew to Windows) | Hundreds of node/shell processes |
| **Solo builders and small teams who run their own tools** (indie hackers, founders, "vibe coders" shipping real products) | Nobody else maintains their machine | They are also the person who pays for the slowdown |

## Who it does NOT fit (do not market to these)

- **People who only chat in the web or phone app.** Nothing is left on a machine.
- **Occasional users** (a few short sessions a week). Not enough accumulates; the audit would say all OK.
- **People who work only in disposable cloud environments or containers.** The environment is thrown away anyway.
- **Teams who need fleet or server management.** This cleans one personal machine, not a server estate.
- **Anyone who wants a one-click "clean everything" button.** It only touches what a config names; it is deliberately conservative, so it disappoints people who want aggressive cleanup.
- **Non-Claude-Code workflows.** Process and worktree checks work with any tool, but the scheduled-task and transcript checks are specific to Claude Code. Do not promise them for other tools.

## Honest limits to keep in the ad copy

- Free and audit-first: say "finds", "shows", "cleans only what you allow". Never say "speeds up your computer" as a guarantee.
- Cross-platform runs are untested outside Windows so far. Until macOS and Linux are verified, avoid claiming "works everywhere" in the video (the on-screen line should say Windows, macOS, Linux only after those runs pass).
- Do not claim it fixes the underlying tool bugs. It cleans up after them.

## How to make them want it (messaging angles, strongest first)

1. **The shock number.** "A test browser had used 21 days of CPU time." Concrete, a little scary, instantly relatable to anyone whose fan spins.
2. **The unseen cost.** Nobody sees idle sessions, old worktrees and orphaned browsers. Naming them is the hook: "you did not know this was happening."
3. **Safety.** The fear with any cleanup tool is that it deletes real work. The answer ("never touches unsaved work, changes nothing until you say so") is the second most important line.
4. **Zero effort.** It is a skill: the user asks their own agent, no install ritual, no account, free.
5. **Curiosity close.** The last frame asks them to ask their own agent. It borrows trust from a tool they already use.

## Open items before posting

- The on-screen name must match the real name. The request said "Good Neighbor"; the project is named **Good Roommate**. The video uses Good Roommate. Change it in one place (`NAME` in `ad.html`) if the name changes.
- A public GitHub repository must exist before the video drives anyone to look for it. The video links nowhere by design.
- Verify macOS and Linux runs before claiming them.
