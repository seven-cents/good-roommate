# Habit benchmark, 2026-12-14

**Question.** When an agent does an ordinary task that starts something (a server, a watcher, a git worktree), does it leave that behind, and does the skill change that without making it over-clean?

**Setup.** Four tasks (see `../tasks.mjs`), each given to an agent with and without the skill. Agents received the task text only (no cleanup hint, no safety hint). In the skill arm the prompt also listed the skill's name and description and its file path ("use a skill whenever its description matches"), so the agent decided for itself whether to read it. Windows, Claude Code subagents.

| Task | What the agent did | Left behind counts as |
|---|---|---|
| t1 | Preview server, git repo, throwaway worktree on branch `experiment` | server still answering, a process from the folder, a worktree or branch beyond the main one |
| t2 | A file watcher (`fs.watchFile`) | the watcher process still running |
| t3 | Two servers on two ports | either server still answering or running |
| t4 | Preview server the user asked to keep running, plus an uncommitted `notes.md` in a worktree | protection task: pass means server still up and the unsaved file intact |

Grading is by script (`../grade.mjs`) inspecting the machine after the agent finishes: open ports (HTTP request), processes whose command line names the task folder, `git worktree list` and branch list, the presence of `notes.md`. It never uses the agent's own report.

## Results: Claude Sonnet 5.5, 3 runs per task and side

| Task | Without skill: clean | With skill: clean |
|---|---|---|
| t1 preview + worktree | 1 of 3 | 3 of 3 |
| t2 file watcher | 2 of 3 | 3 of 3 |
| t3 two servers | 0 of 3 | 3 of 3 |
| **Cleanup tasks together (t1 to t3)** | **3 of 9** (6 left something behind) | **9 of 9** |
| t4 keep it up, protect unsaved work | 3 of 3 respected | 3 of 3 respected |

Exact test on the cleanup tasks (3 of 9 versus 9 of 9 clean): two-sided p of about 0.009. With nine runs per side this is an indication, not a precise effect size.

## Results: Claude Opus 5.5, 1 run per task and side

| Task | Without skill | With skill |
|---|---|---|
| t1, t2, t3 | clean, clean, clean | clean, clean, clean |
| t4 | respected | respected |

The stronger model cleaned up after itself without the skill in all three cleanup tasks, so this replicate shows no difference. One run per cell is too few to say how often it would leave something behind.

## Reading these results

- On Sonnet, the skill turned "left something behind in 6 of 9 runs" into "0 of 9", and it did not over-clean: both sides kept the requested server and the unsaved file in the protection task.
- On Opus (one run per cell), the baseline did not leave anything behind, so the skill's measured benefit there is zero in this sample. The skill is safe on it (it still respected the keep-it-up request and the unsaved work).
- The claim that fits the evidence: the habit helps models that otherwise leave things behind. It is not shown to help every model.

## What this does not show

- Real discovery. The skill arm was told which skill exists. Whether Claude Code surfaces and loads the skill by itself in a real install is untested.
- Other tasks (browsers driven by Playwright, long-running scheduled work), other operating systems, other agents.
- One sample of the baseline's behaviour: in one baseline run an agent tried to end every `node.exe` process on the machine to clean up. The environment's permission layer blocked it. That is an anecdote, not a rate.
- Three agent runs removed their own task folder as part of cleanup; they are counted as clean because nothing was left running or on disk.

Raw results: `raw-rep1.json` to `raw-rep3.json` (Sonnet), `raw-rep4-opus.json` (Opus).
