# Benchmarks and checks

Two kinds of evidence, kept apart on purpose.

## 1. Does the tool itself behave safely? (deterministic, reproducible)

```
node --test        # 94 unit, sandbox and review-regression tests
npm run strict     # 55 end-to-end checks in a throwaway sandbox
```

`npm run strict` creates real idle processes (with unique markers, so real processes can never match), real git worktrees of every awkward kind, a fake home folder with scheduled-task transcripts, and hostile configs. It runs the audit and `--fix` through the real command line and verifies the machine afterwards. It cleans up after itself.

## 2. Does the habit change what an agent leaves behind? (benchmark)

```
node benchmarks/prompts.mjs <rep> <outDir>   # writes the 8 task files (4 tasks x with/without skill) for one replicate
# give each task file to a fresh agent, then:
node benchmarks/grade.mjs <rep> [--clean]    # inspects the machine; --clean stops leftovers and deletes the sandboxes
```

Tasks are in `tasks.mjs`; grading is by script, never by the agent's own report. Results, method, and what they do not show: `results/2026-12-14-benchmark.md`. Raw per-run data is in the `results/raw-*.json` files.
