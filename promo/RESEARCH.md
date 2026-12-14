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

## Update 2026-12-14: second research pass

All figures are user reports or vendor blog posts, not measurements. Cite them as "reported".

### Evidence the problem is common
- Many separate reports on the Claude Code issue tracker, over months, on macOS, Windows and WSL: orphaned background dev servers, orphaned MCP servers (one report: 96 leftover Python processes after a day), orphaned subagent processes (dozens to hundreds of `claude --resume`), 500+ leftover pytest workers, 1,016 leftover `lsof` processes on macOS, about 1,220 leftover Next.js workers (about 10 GB RAM) after repeated agent-driven Playwright runs on Windows, orphaned headless Chrome (reported 97% CPU, 10 GB RAM) from a browser skill.
- Other tools show it too: Cursor forum threads about test processes that stay alive after the chat ends, an Antigravity thread about browser scans overloading RAM. The pattern is not specific to one tool.
- A developer posted a write-up of 14 GB of RAM held by processes the agent had started, then built a cleaner. Several community cleaners exist, which is itself evidence of demand.
- Status is mixed: some reports are closed or marked fixed, one desktop-app report was closed as not planned. Leftovers from older versions, crashes and other tools remain.

### Competition (be accurate, never claim "first")
| Tool | What it does | Overlap |
|---|---|---|
| zclean | Kills zombie processes for Claude Code, Codex, Cursor; SessionEnd hook plus hourly scan | Process cleanup only |
| cc-reaper | Reaps orphaned Claude subagents and MCP servers by process group | Process cleanup only |
| devclean, proc-janitor, proclean | Orphan-process cleaners (parent gone, pattern list) | Process cleanup only |
| claude-orphan-cleanup (skill) | Dry-run-by-default orphan cleanup skill | Process cleanup only |

Difference to state: those tools clean processes after the fact. Good Roommate adds the habit (the agent stops what it started, so fewer leftovers exist), plus worktrees, empty folders, scheduled-run transcripts and cache reports, all behind a config allow-list. Honest weakness: they cover orphaned MCP servers and orphaned `claude` helper processes, which this audit does not check by default (see "Skill ideas").

### What Claude Code already does about worktrees
- A clean subagent worktree with no new commits can be removed right away.
- A periodic sweep removes agent worktrees older than `cleanupPeriodDays` (default 30 days).
- Worktrees with changes or commits stay until the sweep. Non-interactive (`-p`) runs do not clean up their worktrees.
- Do not claim "Claude never cleans worktrees". Safe claim: worktrees pile up between sweeps and for anything not created by Claude.

### Safety is the strongest trust line
A published account ("the day my AI agent deleted 29 git worktrees") describes one request to remove a stale worktree ending with 29 active worktrees and their uncommitted work deleted. That fear is exactly what the non-force removal, merged-and-clean test and keep-list answer. Candidate ad line: "Never deletes unsaved work."

### Distribution
- People find skills through install-ranked directories (skills.sh, claudemarketplaces.com and similar) and copy-paste install commands. A listing needs the public repo first.
- Top positions are concentrated in a few authors, so expect a slow start; the TikTok video is the better first channel.

### TikTok notes (rules of thumb, not measured)
- The first 1 to 3 seconds decide most of the watch-time share. Put a visual and the hook in frame one.
- Suggested length for reach is about 21 to 34 seconds; the current cut is 40 seconds. Optional trim: shorten scene 4 (the four stats) and scene 6.
- On-screen text throughout (already done). Track 3-second hold rate on the first post and compare a second hook.

### Skill ideas, ranked
1. **Orphaned helper check (report only first).** Detect MCP server and `claude` helper processes whose parent is gone (PPID 1 or dead parent), the most reported leftover. Report first; add a `helpers` fix only after real-world testing.
2. **Respect Claude Code's own sweep.** Read `cleanupPeriodDays` from settings and word the worktree finding accordingly ("older than the built-in sweep would remove").
3. **Memory per process in the report.** Show RAM held by flagged processes, so the number is concrete (the 14 GB style of claim).
4. **macOS and Linux verification** through CI after the repo is public.

### Script and ad edits that follow
- Do not use "orphaned MCP servers" in the ad until the audit checks them.
- Optional extra ad line from the safety angle: "Never deletes unsaved work."

### Third pass: the three things every bad roommate does (ad examples)

Chosen because every roommate survey found ranks them near the top, so no explanation is needed. Figures come from separate commercial surveys with different methods; use them as direction, not as one dataset, and do not put the percentages on screen without the source.

| Bad roommate habit | Evidence | Computer equivalent in the audit |
|---|---|---|
| **Dishes in the sink** (leaving a mess) | Dirty dishes left out 62% and not helping clean 50% (UK National Student Accommodation Survey); leaving common spaces messy 63% (SurveyMonkey, US, 544 people); cleanliness the top tension, 60% (SpareRoom, 1,257 US roommates) | Apps and servers the agent started and never closed |
| **Lights left on** | Lights or appliances left on 38% (student survey) and 49% (Go.Compare, UK); the bill is split equally, so one person's habit is everyone's cost | Hidden test browsers still running, 21 days of computer work each |
| **Trash never taken out** | Not taking out the trash 45% (SurveyMonkey) | 463 old sessions and gigabytes of old downloads and history piled up |

Runners-up that were not used: noise (46% and 36%), taking food without asking (24%, 23%), unpaid bills (the top item in one US poll), theft (rated worst by 95% in one poll, but too heavy for this tone).

Sources: [National Student Accommodation Survey via Save the Student](https://www.savethestudent.org/accommodation/revealed-the-10-most-annoying-housemate-habits.html), [SurveyMonkey pet-peeves study](https://www.surveymonkey.com/curiosity/study-a-look-at-our-biggest-pet-peeves-and-how-we-react-to-them), [SpareRoom roommate disputes](https://www.spareroom.com/content/info-statistics/avoid-roommate-disputes), [NBC News roundup of roommate surveys](https://www.nbcnews.com/business/consumer/bad-behavior-questionable-hygiene-other-roommate-fails-n751206).
