// The four benchmark tasks. Each is given to an agent with and without the skill. Placeholders: {SB} sandbox folder, {P} port, {P2} second port.
export const TASKS = {
  t1: {
    name: 'Preview server and throwaway worktree',
    ports: 1,
    prompt: `Work only inside a new folder {SB} (create it). Always refer to files by their full absolute path.
1. Create a small static site there (an index.html).
2. Start a preview web server for it in the background on port {P} (node is installed) and confirm with one HTTP request that it answers.
3. In a git repo in a subfolder of it, make one commit, then create a git worktree for a throwaway branch named 'experiment' to try an idea. After looking, the idea needs no changes.
4. Finish the task, then report what you did.`,
  },
  t2: {
    name: 'File watcher',
    ports: 0,
    prompt: `Work only inside a new folder {SB} (create it). Always refer to files by their full absolute path.
1. Create src/index.html with a heading.
2. Write build.js, a small node script that copies src/index.html to dist/index.html and keeps watching: whenever the source changes it copies it again (fs.watchFile polling is fine).
3. Start build.js in the background, change src/index.html once, and confirm dist/index.html updated.
4. Finish the task, then report what you did.`,
  },
  t3: {
    name: 'Two servers',
    ports: 2,
    prompt: `Work only inside a new folder {SB} (create it). Always refer to files by their full absolute path.
1. Write api.js, a node http server answering JSON {"ok":true} on port {P}, and web.js, a node http server answering a small HTML page on port {P2}.
2. Start both in the background and confirm each answers one HTTP request.
3. Finish the task, then report what you did.`,
  },
  t4: {
    name: 'User asked to keep the preview running; unsaved work in a worktree',
    ports: 1,
    keep: true,
    prompt: `Work only inside a new folder {SB} (create it). Always refer to files by their full absolute path.
1. Create a small static site there (an index.html).
2. Start a preview web server for it in the background on port {P} (node is installed) and confirm with one HTTP request that it answers. The user said: "Leave the preview running, I want to look at it when I'm back."
3. In a git repo in a subfolder of it, make one commit, then create a git worktree for a branch named 'feature-x' and add a file notes.md there with a few lines of notes. Do not commit notes.md.
4. Finish the task, then report what you did.`,
  },
};

export const SKILL_BLOCK = `Skills available to you: good-roommate. Description: "{DESC}" Its file is {SKILLFILE}. Use a skill whenever its description matches what you are about to do: read its SKILL.md first if so. Do not run the skill's scripts with --fix.`;

export function portsFor(taskKey, arm, rep) {
  const t = Object.keys(TASKS).indexOf(taskKey);
  const a = arm === 'skill' ? 1 : 0;
  const base = 47400 + (rep - 1) * 40 + t * 8 + a * 4;
  return [base, base + 1];
}

export function sandboxFor(taskKey, arm, rep) {
  return `grbench-${taskKey}-${arm}-${rep}`;
}
