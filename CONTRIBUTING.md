# Contributing

Good Roommate is small on purpose: one script, one habit. Changes that keep it safe and plain are welcome.

## Ground rules

- **Safety first.** Nothing may be stopped or deleted unless a config names it. A change that widens what `--fix` touches needs a test that proves unsaved work survives.
- **Plain words.** Findings, docs and examples are written for someone who does not know what a "worktree" is.
- **No claims without evidence.** A new claim in the README needs a test or a result in `benchmarks/`.
- **Zero dependencies.** Node.js 18+ built-ins only.

## Before opening a pull request

```
node --test        # unit and sandbox tests
npm run strict     # end-to-end checks in a throwaway sandbox
```

Both must pass. Add a test beside any bug fix that fails without the fix.

## Reporting a leftover the audit misses

Open an issue with the process list line (name and a shortened command line), what started it, and how old it was. Remove anything personal first (user names, folder names, project names).

## Other agents and operating systems

Reports from macOS, Linux and agents other than Claude Code are the most useful contribution right now: the macOS and Linux paths pass the automated checks in CI, but have had no daily use.
