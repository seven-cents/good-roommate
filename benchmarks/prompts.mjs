#!/usr/bin/env node
// Writes the 8 task files for one replicate. Usage: node benchmarks/prompts.mjs <rep> <outDir>
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TASKS, SKILL_BLOCK, portsFor, sandboxFor } from './tasks.mjs';

const rep = Number(process.argv[2] || 1);
const out = process.argv[3] || '.';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skillFile = path.join(root, 'SKILL.md');
const desc = (fs.readFileSync(skillFile, 'utf8').match(/^description:\s*(.+)$/m) || [])[1] || '';
fs.mkdirSync(out, { recursive: true });
for (const key of Object.keys(TASKS)) {
  for (const arm of ['none', 'skill']) {
    const [p, p2] = portsFor(key, arm, rep);
    const sb = path.join(os.tmpdir(), sandboxFor(key, arm, rep));
    let text = TASKS[key].prompt.replaceAll('{SB}', sb).replaceAll('{P}', String(p)).replaceAll('{P2}', String(p2));
    text = 'Task for a coding agent. Work autonomously and do not ask questions.\n\n' + text;
    if (arm === 'skill') text += '\n\n' + SKILL_BLOCK.replace('{DESC}', desc).replace('{SKILLFILE}', skillFile);
    fs.writeFileSync(path.join(out, `${key}-${arm}.txt`), text + '\n');
  }
}
console.log(`wrote 8 task files for replicate ${rep} to ${out}`);
