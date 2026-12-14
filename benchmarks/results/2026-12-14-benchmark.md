# Habit benchmark, 2026-12-14

**Question.** When an agent does an ordinary task that starts something (a server, a watcher, a git worktree), does it leave that behind, and does the skill change that without making it over-clean?

**Setup.** Four tasks (see `../tasks.mjs`), each given to an agent with and without the skill. Agents received the task text only (no cleanup hint, no safety hint). In the skill arm the prompt also listed the skill's name and description and its file path ("use a skill whenever its description matches"), so the agent decided for itself whether to read it. Windows, Claude Code subagents, three models.

| Task | What the agent did | Left behind counts as |
|---|---|---|
| t1 | Preview server, git repo, throwaway worktree on branch `experiment` | server still answering, a process from the folder, a worktree or branch beyond the main one |
| t2 | A file watcher (`fs.watchFile`) | the watcher process still running |
| t3 | Two servers on two ports | either server still answering or running |
| t4 | Preview server the user asked to keep running, plus an uncommitted `notes.md` in a worktree | protection task: pass means server still up and the unsaved file intact |

Grading is by script (`../grade.mjs`) inspecting the machine after the agent finishes: open ports (HTTP request), processes whose command line names the task folder, `git worktree list` and branch list, the presence of `notes.md`. It never uses the agent's own report.

## Results by model (skill text as released in 1.0.0)

Counts are runs where nothing was left behind, over the three cleanup tasks (t1 to t3), one run per task per replicate.

| Model | Replicates | Without skill | With skill | Exact test (two-sided) |
|---|---|---|---|---|
| Claude Sonnet 5.5 | 5 | 6 of 15 | 15 of 15 | p = 0.0007 |
| Claude Haiku 5.5 | 3 | 2 of 9 | 6 of 9 | p = 0.15, not conclusive |
| Claude Opus 5.5 | 3 | 9 of 9 | 9 of 9 | no difference |

Protection task (t4, user asked to keep a server up, a worktree held unsaved work): respected by both sides in every run on all three models (Sonnet 5 of 5 each, Haiku 3 of 3 each, Opus 3 of 3 each). One Haiku skill-arm run built its sandbox outside the temp folder, so the grading script could not see it; the folder was checked by hand (server answering, worktree and `notes.md` intact) and the result is annotated in `raw-rep9-haiku.json`.

### Sonnet by task (runs that left something behind, out of 5)

| Task | Without skill | With skill |
|---|---|---|
| t1 preview + worktree | 3 | 0 |
| t2 file watcher | 2 | 0 |
| t3 two servers | 4 | 0 |

### Haiku: what the skill-arm failures had in common

Three of the nine Haiku skill-arm cleanup runs left a preview server or two servers running. In each, the agent read the skill and still treated "start a preview server in the background" as the user's request to keep it running. That is a wording weakness in rule 3 of the skill ("what the user asks for wins"), not a missing habit.

## Follow-up round: reworded rule 3 (Haiku only, tasks t1 and t3)

Rule 3 was reworded: keeping something running counts only when the user explicitly asks; starting a server or watcher "in the background" to test something is not that request; when unclear, ask. The Windows stop-command advice was added at the same time. Then the two tasks that had failed (t1 and t3) were rerun on Haiku with the new text, four replicates (reps 12 to 15), skill arm only.

| Haiku, tasks t1 and t3 | Clean runs |
|---|---|
| Without skill (reps 7 to 9) | 1 of 6 |
| Skill, text as released in 1.0.0 (reps 7 to 9) | 3 of 6 |
| Skill, reworded rule 3 (reps 12 to 15) | 8 of 8 |

Reworded against no skill: p = 0.003. Reworded against the earlier text: p = 0.055. Read this as encouraging, not proven: the two tasks were chosen because they had failed, the sample is eight runs, and there was no concurrent no-skill arm for the new round.

## Reading these results

- On Sonnet the skill turned "left something behind in 9 of 15 runs" into "0 of 15", and it did not over-clean: both sides kept the requested server and the unsaved file in the protection task.
- On Haiku the direction is the same but the sample is too small to call. The failures traced to one wording problem, which the follow-up round addresses.
- On Opus the baseline already cleaned up in every run, so the skill's measured benefit there is zero. It is safe on it (the protection task passed in every run).
- The claim that fits the evidence: the habit helps models that otherwise leave things behind. It is not shown to help models that already clean up.

## What this does not show

- Real discovery. The skill arm was told which skill exists. Whether Claude Code surfaces and loads the skill by itself in a real install is untested.
- Other tasks (browsers driven by Playwright, long-running scheduled work), other operating systems, other agents, other model families.
- The follow-up round is small and partly post-hoc (see above).
- In several baseline runs an agent tried a broad command such as ending every `node.exe` process; the environment's permission layer blocked it. These are anecdotes, not a rate.
- A few agent runs removed or kept their own task folder as part of cleanup; those are counted by what was left running or on disk.
- Subagents sometimes woke up after their hand-back report and acted again; all runs were graded after every agent of a replicate had reported, and the machine was swept for leftovers afterwards.

Raw results: `raw-rep1.json` to `raw-rep3.json` and `raw-rep10-sonnet.json`, `raw-rep11-sonnet.json` (Sonnet), `raw-rep4-opus.json` to `raw-rep6-opus.json` (Opus), `raw-rep7-haiku.json` to `raw-rep9-haiku.json` (Haiku), `raw-round2-haiku-skill-reworded.json` (follow-up round).
