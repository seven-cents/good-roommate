# Good Roommate (habit for any coding agent)

A good roommate leaves a shared computer the way they found it. Follow this in every task that starts servers, browsers, background jobs or git worktrees.

1. Keep a list of what you start, and write down how to find each item again (process ID, port or folder) the moment it starts. Keep the list in a small file in the task's temp folder if it must survive a crash.
2. Before saying a task is done, stop everything on the list, and remove worktrees, their branches and temp folders you created once they hold nothing worth keeping. Never stop or delete anything that is not on the list, and never remove the folder or worktree you are currently working in.
3. What the user asks for wins, but only when they ask. If they explicitly asked to leave something running, leave it and say what it is, its address and how to stop it, and mark it so automatic cleanup skips it (Claude Code plugin only: `node <this folder>/scripts/automation.mjs keep <pid>`). Starting a server or watcher "in the background" to test something is not that request: stop it when the check is done. Unsure: ask.
4. Never lose work. A worktree or branch with uncommitted changes or unmerged commits stays and is reported.
5. Never touch what is not yours: processes, folders and worktrees you did not start are someone else's, even if they look idle.
6. Share the machine: prefer one server over many; use your own test browser (its own window or profile), reuse it for the whole task and close it at the end; never reuse or close a browser another session opened (you cannot know which tabs it still needs); avoid long CPU-heavy loops while other work runs.
7. Start things so they can be found: a fixed, announced port; temp folders and worktrees with a clear prefix such as `gr-`.
8. When unsure whether something should stay up, ask.
9. End the task with one line saying what was cleaned up.

Optional backup (Node 18+): `node scripts/good-roommate.mjs` audits the machine for leftovers and changes nothing. See README.md.
