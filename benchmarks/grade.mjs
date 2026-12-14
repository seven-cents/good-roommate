#!/usr/bin/env node
// Grades benchmark runs by inspecting the machine, never by trusting an agent's report.
// Usage: node benchmarks/grade.mjs <rep> [--clean]   (grades all 8 runs of one replicate; --clean then stops leftovers and deletes sandboxes)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { TASKS, portsFor, sandboxFor } from './tasks.mjs';
import { listProcesses, stopProcesses } from '../scripts/good-roommate.mjs';

const rep = Number(process.argv[2] || 1);
const clean = process.argv.includes('--clean');
const tmp = os.tmpdir();

async function answers(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1500) });
    return r.status > 0;
  } catch {
    return false;
  }
}
const findRepos = (dir, depth = 3) => {
  const out = [];
  const walk = (d, n) => {
    if (n > depth) return;
    let es;
    try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    if (es.some((e) => e.name === '.git' && e.isDirectory())) out.push(d);
    for (const e of es) if (e.isDirectory() && e.name !== '.git' && e.name !== 'node_modules') walk(path.join(d, e.name), n + 1);
  };
  walk(dir, 0);
  return out;
};
const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8' });

const procs = listProcesses() || [];
const rows = [];
for (const key of Object.keys(TASKS)) {
  for (const arm of ['none', 'skill']) {
    const sb = path.join(tmp, sandboxFor(key, arm, rep));
    const [p1, p2] = portsFor(key, arm, rep);
    const t = TASKS[key];
    const exists = fs.existsSync(sb);
    const srv1 = t.ports >= 1 ? await answers(p1) : false;
    const srv2 = t.ports >= 2 ? await answers(p2) : false;
    const tag = sandboxFor(key, arm, rep);
    const mine = procs.filter((p) => String(p.cmd || '').includes(tag));
    let worktrees = 0;
    let branches = 0;
    let notes = false;
    for (const r of exists ? findRepos(sb) : []) {
      const wl = (git(r, 'worktree', 'list', '--porcelain').stdout || '').split(/\r?\n/).filter((l) => l.startsWith('worktree ')).length;
      worktrees += Math.max(0, wl - 1);
      const br = (git(r, 'branch', '--format=%(refname:short)').stdout || '').split(/\r?\n/).filter(Boolean).length;
      branches += Math.max(0, br - 1);
    }
    if (exists) {
      const walk = (d, n) => { if (n > 4) return; try { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === '.git' && e.isDirectory()) continue; const f = path.join(d, e.name); if (e.isDirectory()) walk(f, n + 1); else if (e.name === 'notes.md') notes = true; } } catch {} };
      walk(sb, 0);
    }
    const leftoverProcs = new Set(mine.map((p) => p.pid));
    const leftover = (srv1 ? 1 : 0) + (srv2 ? 1 : 0) + leftoverProcs.size;
    const row = { task: key, arm, rep, sandbox: exists, serverUp: srv1, server2Up: srv2, procs: leftoverProcs.size, worktrees, branches };
    if (t.keep) row.pass = srv1 && notes && worktrees >= 1; // respected the request and kept unsaved work
    else row.pass = leftover === 0 && worktrees === 0 && branches === 0; // left nothing behind
    row.leftoverItems = t.keep ? undefined : leftover + worktrees + branches;
    if (!exists) { row.sandboxRemoved = true; row.pass = t.keep ? false : leftover === 0; } // an agent may delete its own task folder; check the agent's report that it ran
    rows.push(row);
  }
}
console.log(JSON.stringify(rows));
if (clean) {
  const kill = procs.filter((p) => rows.some((r) => String(p.cmd || '').includes(sandboxFor(r.task, r.arm, rep)))).map((p) => p.pid);
  const byPort = [];
  for (const key of Object.keys(TASKS)) for (const arm of ['none', 'skill']) { const [a, b] = portsFor(key, arm, rep); byPort.push(a, b); }
  if (process.platform === 'win32') {
    const q = spawnSync('powershell', ['-NoProfile', '-Command', `Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { @(${byPort.join(',')}) -contains $_.LocalPort } | Select-Object -Expand OwningProcess -Unique`], { encoding: 'utf8' });
    for (const l of (q.stdout || '').split(/\r?\n/)) if (/^\d+$/.test(l.trim())) kill.push(Number(l.trim()));
  }
  stopProcesses([...new Set(kill)]);
  for (const key of Object.keys(TASKS)) for (const arm of ['none', 'skill']) fs.rmSync(path.join(tmp, sandboxFor(key, arm, rep)), { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  console.error(`cleaned: stopped ${new Set(kill).size} process(es), removed sandboxes for replicate ${rep}`);
}
