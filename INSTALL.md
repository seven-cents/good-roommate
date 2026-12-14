# Install

Pick the line for the agent in use. Install only from this repository.

## Claude Code (skill, audit script and commands)

Send these as two separate prompts:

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

Or install as a plain skill:

```
npx skills add seven-cents/good-roommate
```

Then ask Claude "clean up my machine", or type `/roommate`.

## Any other agent (habit only)

Copy `AGENTS.md` into the project, or into the agent's rules location:

| Agent | File to add |
|---|---|
| Agents that read `AGENTS.md` | `AGENTS.md` at the project root |
| Cursor | `.cursor/rules/good-roommate.mdc` |
| Cline | `.clinerules/good-roommate.md` |
| Windsurf | `.windsurf/rules/good-roommate.md` |
| GitHub Copilot | `.github/copilot-instructions.md` |

These adapters are plain instruction files. They carry the habit only. The audit and the slash commands are Claude Code features and need Node.js 18+ to run the script (`node scripts/good-roommate.mjs`). The adapters have not been tested inside those tools.

## Make the habit apply to every session

Paste `examples/CLAUDE.md.snippet` into `CLAUDE.md`. See the README for the optional end-of-session audit hook.

## Uninstall

`/plugin uninstall good-roommate@good-roommate`, or delete the copied files. Nothing else is written to the machine, except the optional config file `good-roommate.config.json` you chose to create.
