# Benchmarks and checks

Two kinds of evidence, kept apart on purpose.

## 1. Does the tool itself behave safely? (deterministic, reproducible)

```
node --test        # 23 unit and sandbox tests
npm run strict     # 37 end-to-end checks in a throwaway sandbox
```

`npm run strict` creates real idle processes (with unique markers, so real processes can never match), real git worktrees of every awkward kind, a fake home folder with scheduled-task transcripts, and hostile configs. It runs the audit and `--fix` through the real command line and verifies the machine afterwards. It cleans up after itself.

## 2. Does the habit change what an agent leaves behind? (small trials)

See `results/2026-12-14-habit-trials.md`. Method: the same task given to two agents, with and without the skill described in the prompt; the machine is inspected afterwards by script, not by the agent's own report. These are small (one run per cell) and are not a benchmark in the statistical sense. A larger run (several tasks, several runs per arm, a safety score) is planned and would be published here with the raw results.
