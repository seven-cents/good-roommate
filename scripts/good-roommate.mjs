#!/usr/bin/env node
// Good Roommate: finds and safely cleans what AI coding tools leave behind.
// Default = audit only. --fix = only the cleanups the config allows. --json = machine output.
// Node 18+, no dependencies, Windows / macOS / Linux.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const IS_WIN = process.platform === 'win32';
const HOUR = 3600e3;
const DAY = 24 * HOUR;

// ---------------------------------------------------------------- defaults

export const FIX_KEYS = ['servers', 'browsers', 'shells', 'worktrees', 'husks', 'transcripts'];

export function defaults() {
  return {
    worktreeRoots: [],
    serverPatterns: [],
    serverProcessNames: ['node', 'python', 'python3', 'ruby', 'bun', 'deno', 'php'],
    serverMaxAgeHours: 4,
    browserPatterns: ['ms-playwright', 'puppeteer', 'playwright_chromiumdev_profile'],
    browserMaxAgeHours: 2,
    orphanGraceMinutes: 10,
    shellNames: IS_WIN ? ['bash.exe', 'conhost.exe'] : [],
    shellMaxAgeHours: 1,
    keepPaths: [],
    keepProcessPatterns: [],
    allowFix: [],
    transcriptDays: 3,
    transcriptRoots: null,
    scheduledTasksDir: null,
    selfArchivePatterns: ['archive_session'],
    worktreeMinAgeHours: 12,
    gitFetch: false,
    defaultBranch: null,
    cpuWarnDays: 1,
    cpuWatchNames: ['webkit', 'node', 'claude', 'chrom'],
    helperNames: ['node', 'python', 'python3', 'uv', 'uvx', 'bun', 'deno', 'npx', 'claude'],
    helperPatterns: ['mcp-server', 'modelcontextprotocol', '-mcp', 'mcp@', '--replay-user-messages'],
    diskWarnGB: 15,
    memTightGB: 3.5,
    memLowGB: 2,
    cacheDirs: [],
  };
}

export function mergeConfig(user) {
  const cfg = { ...defaults(), ...(user || {}) };
  for (const k of ['worktreeRoots', 'serverPatterns', 'keepPaths', 'keepProcessPatterns', 'allowFix', 'browserPatterns', 'helperNames', 'helperPatterns']) {
    if (!Array.isArray(cfg[k])) cfg[k] = defaults()[k];
  }
  return cfg;
}

// ---------------------------------------------------------------- pure helpers

const norm = (p) => {
  const r = path.resolve(p);
  return IS_WIN ? r.toLowerCase() : r;
};
const slashes = (s) => s.replace(/\\/g, '/');

export function expandHome(p) {
  if (typeof p !== 'string') return p;
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(os.homedir(), p.slice(2));
  return p;
}

export function isUnder(child, base) {
  const c = norm(child);
  const b = norm(base);
  return c === b || c.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
}

/** Pattern = case-insensitive substring (slashes ignored), or "re:<regex>" for a regular expression. */
export function matchesPattern(text, pattern) {
  if (!text || !pattern) return false;
  if (pattern.startsWith('re:')) {
    try {
      return new RegExp(pattern.slice(3), 'i').test(text);
    } catch {
      return false;
    }
  }
  return slashes(text).toLowerCase().includes(slashes(pattern).toLowerCase());
}

export const matchesAny = (text, patterns) => (patterns || []).some((p) => matchesPattern(text, p));

const baseName = (n) => String(n || '').toLowerCase().replace(/\.exe$/, '');

export function ageMs(start, now) {
  return start > 0 ? now - start : 0;
}

/** Process list item: {pid, ppid, name, cmd, start (ms), cpu (sec), mem (bytes)}. */
export function protectedPids(procs, selfPid) {
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const out = new Set();
  let cur = selfPid;
  while (cur && !out.has(cur)) {
    out.add(cur);
    cur = byPid.get(cur)?.ppid;
  }
  return out;
}

export function planProcesses(procs, cfg, now, selfPid = process.pid) {
  const alive = new Set(procs.map((p) => p.pid));
  const safe = protectedPids(procs, selfPid);
  const kept = (p) => matchesAny(p.cmd, cfg.keepProcessPatterns) || matchesAny(p.name, cfg.keepProcessPatterns);
  const ok = (p) => !safe.has(p.pid) && p.pid > 4 && !kept(p);

  const serverNames = cfg.serverProcessNames.map(baseName);
  const serversAll = procs.filter(
    (p) => ok(p) && cfg.serverPatterns.length && serverNames.includes(baseName(p.name)) && matchesAny(p.cmd, cfg.serverPatterns),
  );
  const serversOld = serversAll.filter((p) => ageMs(p.start, now) > cfg.serverMaxAgeHours * HOUR);

  const browserName = /chrom|firefox|webkit|msedge|playwright|pw_run|headless|browser/i;
  const browsersAll = procs.filter((p) => ok(p) && browserName.test(p.name) && matchesAny(p.cmd, cfg.browserPatterns));
  const browsersBad = browsersAll.filter((p) => {
    const age = ageMs(p.start, now);
    if (age > cfg.browserMaxAgeHours * HOUR) return true;
    const parentGone = !alive.has(p.ppid) || p.ppid === 1;
    return parentGone && age > cfg.orphanGraceMinutes * 60e3;
  });

  const shellNames = cfg.shellNames.map((n) => n.toLowerCase());
  const shells = procs.filter(
    (p) =>
      ok(p) &&
      shellNames.includes(String(p.name).toLowerCase()) &&
      (!alive.has(p.ppid) || p.ppid === 1) &&
      ageMs(p.start, now) > cfg.shellMaxAgeHours * HOUR,
  );

  const watch = cfg.cpuWatchNames.map((n) => n.toLowerCase());
  const cpuHogs = procs.filter(
    (p) => !safe.has(p.pid) && p.cpu > cfg.cpuWarnDays * 86400 && watch.some((w) => String(p.name).toLowerCase().includes(w)),
  );
  // Helper programs (MCP servers, background Claude sessions) whose parent is gone. Report only, never stopped.
  const helperNames = cfg.helperNames.map(baseName);
  const helpers = procs.filter(
    (p) =>
      ok(p) &&
      helperNames.includes(baseName(p.name)) &&
      matchesAny(p.cmd, cfg.helperPatterns) &&
      (!alive.has(p.ppid) || p.ppid === 1) &&
      ageMs(p.start, now) > cfg.orphanGraceMinutes * 60e3,
  );
  return { serversAll, serversOld, browsersAll, browsersBad, shells, cpuHogs, helpers };
}

/** Parse `git worktree list --porcelain`. */
export function parseWorktreeList(text) {
  const out = [];
  let cur = null;
  for (const line of String(text).split(/\r?\n/)) {
    if (line.startsWith('worktree ')) {
      cur = { path: line.slice(9), branch: '' };
      out.push(cur);
    } else if (line.startsWith('branch ') && cur) cur.branch = line.slice(7).replace(/^refs\/heads\//, '');
  }
  return out;
}

/** Decide what happens to one worktree. Order matters: nothing unsafe is ever 'remove'. */
export function decideWorktree({ kept, young, branch, merged, dirty }) {
  if (kept) return 'keep-config';
  if (young) return 'keep-young';
  if (!branch) return 'keep-detached';
  if (!merged) return 'keep-unmerged';
  if (dirty) return 'keep-dirty';
  return 'remove';
}

/** Body of a SKILL.md without its frontmatter. */
export function skillBody(text) {
  const t = String(text).replace(/^﻿/, '');
  const m = t.match(/^---\s*\r?\n[\s\S]*?\r?\n---\s*\r?\n?/);
  return m ? t.slice(m[0].length) : t;
}

/** Signature of a recurring task = first 40 chars of its first prompt line. One-time tasks have none. */
export function taskSignature(skillMd) {
  const first = skillBody(skillMd)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean);
  if (!first || first.length <= 30 || /^One-time/i.test(first)) return null;
  return first.slice(0, 40);
}

/** True when the head of a transcript starts a run of one of the recurring tasks. */
export function matchesSignature(head, sigs) {
  for (const s of sigs) {
    if (head.includes(s)) return true;
    const esc = JSON.stringify(s).slice(1, -1); // as it appears inside a JSON line
    if (esc !== s && head.includes(esc)) return true;
  }
  return false;
}

export function hasSelfArchive(skillMd, patterns) {
  return (patterns || []).some((p) => String(skillMd).includes(p));
}

export function isOldEnough(mtimeMs, now, days) {
  return days > 0 && now - mtimeMs > days * DAY;
}

/** Parse ps etime/time "[[dd-]hh:]mm:ss" to seconds. */
export function parseClock(s) {
  const m = String(s).trim().match(/^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/);
  if (!m) return 0;
  return (+(m[1] || 0)) * 86400 + (+(m[2] || 0)) * 3600 + (+m[3]) * 60 + +m[4];
}

/** Parse `ps -axo pid=,ppid=,etime=,time=,rss=,args=`. */
export function parsePs(text, now) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\d+)\s+(.*)$/);
    if (!m) continue;
    const cmd = m[6];
    out.push({
      pid: +m[1],
      ppid: +m[2],
      name: path.basename(cmd.split(/\s+/)[0]),
      cmd,
      start: now - parseClock(m[3]) * 1000,
      cpu: parseClock(m[4]),
      mem: +m[5] * 1024,
    });
  }
  return out;
}

export function emptyTree(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  return entries.every((e) => e.isDirectory() && !e.isSymbolicLink() && emptyTree(path.join(dir, e.name)));
}

// ---------------------------------------------------------------- system access

export function listProcesses(now = Date.now()) {
  try {
    if (IS_WIN) {
      const ps =
        '@(Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ pid=[int]$_.ProcessId; ppid=[int]$_.ParentProcessId; name=$_.Name; cmd=$_.CommandLine;' +
        ' start=$(if($_.CreationDate){([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds()}else{0});' +
        ' cpu=[double](($_.KernelModeTime+$_.UserModeTime)/1e7); mem=[double]$_.WorkingSetSize } }) | ConvertTo-Json -Compress';
      const raw = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], {
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const j = JSON.parse(raw);
      return (Array.isArray(j) ? j : [j]).map((p) => ({ ...p, cmd: p.cmd || '', name: p.name || '' }));
    }
    const raw = execFileSync('ps', ['-axo', 'pid=,ppid=,etime=,time=,rss=,args='], {
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return parsePs(raw, now);
  } catch {
    return null;
  }
}

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

const pidAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/** Ends processes once. Returns {stopped, refused}; refused ones are reported, never retried. */
export function stopProcesses(pids) {
  for (const pid of pids) {
    try {
      process.kill(pid, IS_WIN ? undefined : 'SIGKILL');
    } catch {
      /* checked below */
    }
  }
  sleepMs(1500);
  const refused = pids.filter(pidAlive);
  return { stopped: pids.length - refused.length, refused };
}

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 90000, stdio: ['ignore', 'pipe', 'pipe'] });
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}

function dirSizeBytes(dir) {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) stack.push(p);
      else {
        try {
          total += fs.statSync(p).size;
        } catch {
          /* ignore */
        }
      }
    }
  }
  return total;
}

const mb = (b) => Math.round(b / 1048576);

function freeMemory() {
  const total = os.totalmem();
  let free = os.freemem();
  try {
    if (process.platform === 'linux') {
      const m = fs.readFileSync('/proc/meminfo', 'utf8').match(/MemAvailable:\s+(\d+) kB/);
      if (m) free = +m[1] * 1024;
    } else if (process.platform === 'darwin') {
      const v = execFileSync('vm_stat', { encoding: 'utf8' });
      const page = +(v.match(/page size of (\d+)/) || [])[1] || 4096;
      const get = (k) => +(v.match(new RegExp(`${k}:\\s+(\\d+)`)) || [])[1] || 0;
      free = (get('Pages free') + get('Pages inactive') + get('Pages speculative')) * page;
    }
  } catch {
    /* fall back to os.freemem */
  }
  return { free, total };
}

function walkFiles(root, visit) {
  const stack = [root];
  while (stack.length) {
    const d = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) stack.push(p);
      else visit(p);
    }
  }
}

// ---------------------------------------------------------------- config loading

export function findConfig(argvConfig, cwd = process.cwd()) {
  const candidates = argvConfig
    ? [argvConfig]
    : [
        path.join(cwd, 'good-roommate.config.json'),
        path.join(cwd, '.claude', 'good-roommate.config.json'),
        path.join(os.homedir(), '.good-roommate.config.json'),
        path.join(os.homedir(), '.claude', 'good-roommate.config.json'),
        path.join(os.homedir(), '.config', 'good-roommate', 'config.json'),
      ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

// ---------------------------------------------------------------- the audit

/** Days after which Claude Code's own sweep removes agent worktrees (its `cleanupPeriodDays` setting, default 30). */
export function builtInSweepDays(claudeDir) {
  try {
    const n = JSON.parse(fs.readFileSync(path.join(claudeDir, 'settings.json'), 'utf8')).cleanupPeriodDays;
    if (Number.isFinite(n) && n >= 1) return n;
  } catch {
    /* no settings file */
  }
  return 30;
}

const sumMb = (list) => Math.round(list.reduce((a, p) => a + (p.mem || 0), 0) / 1048576);

export function runAudit({ cfg, fix, now = Date.now(), procs = listProcesses(now), hasConfig = true }) {
  const findings = [];
  const say = (level, check, msg, extra) => findings.push({ level, check, msg, ...extra });
  const allowed = (k) => hasConfig && cfg.allowFix.includes(k);
  const home = os.homedir();
  const claudeDir = path.join(home, '.claude');
  const roots = cfg.worktreeRoots.map((r) => path.resolve(expandHome(r)));
  const keepPaths = cfg.keepPaths.map((p) => path.resolve(expandHome(p)));
  const isKept = (p) => keepPaths.some((k) => isUnder(p, k));

  /** One reporting rule for every fixable finding. */
  const act = (key, check, n, what, doIt, items) => {
    if (!n) return;
    const extra = items && items.length ? { items } : undefined;
    if (!allowed(key)) return say('WARN', check, `${n} ${what} (cleanup "${key}" is not enabled in the config, nothing changed)`, extra);
    if (!fix) return say('ACTION', check, `${n} ${what} would be cleaned (run with --fix)`, extra);
    return doIt();
  };

  /** One line per process so the person can see exactly what would be stopped: pid, age, start of the command line. */
  const describe = (list) =>
    list.slice(0, 8).map((p) => `pid ${p.pid}, ${p.start > 0 ? Math.round(((now - p.start) / HOUR) * 10) / 10 + ' h old' : 'age unknown'}, ${String(p.cmd || p.name).replace(/\s+/g, ' ').slice(0, 110)}`).concat(list.length > 8 ? [`... and ${list.length - 8} more`] : []);

  // 1. memory and disk
  const { free, total } = freeMemory();
  const fg = Math.round((free / 1073741824) * 10) / 10;
  const tg = Math.round((total / 1073741824) * 10) / 10;
  if (fg < cfg.memLowGB) say('WARN', 'memory', `free memory ${fg} of ${tg} GB (low)`);
  else if (fg < cfg.memTightGB) say('WARN', 'memory', `free memory ${fg} of ${tg} GB (tight)`);
  else say('OK', 'memory', `free memory ${fg} of ${tg} GB`);

  const seenDev = new Set();
  for (const p of [home, os.tmpdir(), ...roots]) {
    try {
      const dev = fs.statSync(p).dev;
      if (seenDev.has(dev) || !fs.statfsSync) continue;
      seenDev.add(dev);
      const s = fs.statfsSync(p);
      const gb = Math.round(((s.bavail * s.bsize) / 1073741824) * 10) / 10;
      const label = IS_WIN ? path.parse(path.resolve(p)).root : p;
      say(gb < cfg.diskWarnGB ? 'WARN' : 'OK', 'disk', `disk ${label} ${gb < cfg.diskWarnGB ? 'only ' : ''}${gb} GB free`);
    } catch {
      /* path missing: skip */
    }
  }

  // 2-4. processes
  if (!procs) {
    say('WARN', 'processes', 'could not read the process list, process checks skipped');
  } else {
    const plan = planProcesses(procs, cfg, now);
    const stop = (list, key, check, what) =>
      act(key, check, list.length, what, () => {
        const r = stopProcesses(list.map((p) => p.pid));
        if (r.refused.length) say('WARN', check, `${r.refused.length} process(es) could not be ended by the OS (pids ${r.refused.join(', ')}); a restart of the machine clears them`);
        say('ACTION', check, `stopped ${r.stopped} of ${list.length} ${what}`, { done: { kind: key, count: r.stopped, mb: Math.round((sumMb(list) * r.stopped) / list.length) } });
      }, describe(list));

    if (!cfg.serverPatterns.length) say('OK', 'servers', 'no server patterns configured, dev/test servers not checked');
    else {
      say('OK', 'servers', `dev/test servers running: ${plan.serversAll.length} (${plan.serversOld.length} older than ${cfg.serverMaxAgeHours} h)`);
      stop(plan.serversOld, 'servers', 'servers', `stale dev/test servers (${mb(plan.serversOld.reduce((a, p) => a + (p.mem || 0), 0))} MB)`);
    }
    if (plan.browsersBad.length) stop(plan.browsersBad, 'browsers', 'browsers', `leftover test-browser processes (holding ${sumMb(plan.browsersBad)} MB of memory)`);
    else say('OK', 'browsers', 'no leftover test-browser processes');
    for (const p of plan.cpuHogs)
      say('WARN', 'cpu', `${p.name} (pid ${p.pid}) has used ${Math.round((p.cpu / 86400) * 10) / 10} days of CPU time${sumMb([p]) >= 1 ? `, holding ${sumMb([p])} MB of memory` : ''}`);
    if (plan.shells.length) stop(plan.shells, 'shells', 'shells', 'orphaned shell processes');
    else say('OK', 'shells', 'no orphaned shells');
    if (plan.helpers.length) {
      const ids = plan.helpers.slice(0, 8).map((p) => p.pid).join(', ');
      say('WARN', 'helpers', `${plan.helpers.length} possible orphaned helper program(s) (MCP servers or background Claude sessions whose parent is gone), holding ${sumMb(plan.helpers)} MB: pids ${ids}${plan.helpers.length > 8 ? ', ...' : ''}. Report only, nothing was stopped; check them before ending any`);
    } else say('OK', 'helpers', 'no orphaned helper programs');
  }

  // 5. worktrees and husks
  const gitOk = spawnSync('git', ['--version'], { stdio: 'ignore' }).status === 0;
  if (!roots.length) say('OK', 'worktrees', 'no worktree roots configured, worktrees not checked');
  else if (!gitOk) say('WARN', 'worktrees', 'git not found, worktrees not checked');
  else {
    say('OK', 'worktrees', `note: Claude Code's own sweep removes the worktrees it created after ${builtInSweepDays(claudeDir)} days; this check covers the time in between and worktrees it did not create`);
    const remove = [];
    const dirty = [];
    const unmerged = [];
    const husks = [];
    const repoInfo = new Map();
    const repoRef = (repo) => {
      if (repoInfo.has(repo)) return repoInfo.get(repo);
      if (cfg.gitFetch) git(['fetch', '-q', 'origin'], repo);
      let ref = cfg.defaultBranch;
      if (!ref) {
        const h = git(['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD'], repo);
        ref = h.ok ? h.out : ['origin/main', 'origin/master', 'main', 'master'].find((r) => git(['rev-parse', '--verify', '-q', r], repo).ok);
      }
      repoInfo.set(repo, ref || null);
      return ref || null;
    };
    for (const root of roots) {
      let kids = [];
      try {
        kids = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.isSymbolicLink());
      } catch {
        say('OK', 'worktrees', `worktree root ${root} does not exist`);
        continue;
      }
      for (const e of kids) {
        const dir = path.join(root, e.name);
        const gitFile = path.join(dir, '.git');
        if (!fs.existsSync(gitFile)) {
          if (!isKept(dir) && emptyTree(dir)) husks.push(dir);
          continue;
        }
        const common = git(['rev-parse', '--git-common-dir'], dir);
        if (!common.ok) continue;
        const commonDir = path.resolve(dir, common.out);
        if (norm(commonDir) === norm(gitFile)) continue; // a main checkout, not a linked worktree
        const repo = path.basename(commonDir) === '.git' ? path.dirname(commonDir) : commonDir;
        const br = git(['symbolic-ref', '-q', '--short', 'HEAD'], dir);
        const ref = repoRef(repo);
        let merged = false;
        if (br.ok && ref) merged = git(['merge-base', '--is-ancestor', br.out, ref], repo).ok;
        const st = git(['status', '--porcelain'], dir);
        let created = now;
        try {
          created = fs.statSync(gitFile).mtimeMs;
        } catch {
          /* treat as new */
        }
        const verdict = decideWorktree({
          kept: isKept(dir),
          young: now - created < cfg.worktreeMinAgeHours * HOUR,
          branch: br.ok ? br.out : '',
          merged,
          dirty: !st.ok || st.out.length > 0,
        });
        if (verdict === 'remove') remove.push({ dir, repo, branch: br.out });
        else if (verdict === 'keep-dirty') dirty.push(e.name);
        else if (verdict === 'keep-unmerged') unmerged.push(e.name);
      }
    }
    if (!remove.length) say('OK', 'worktrees', 'no merged+clean worktrees waiting to be removed');
    else
      act('worktrees', 'worktrees', remove.length, 'merged+clean worktrees', () => {
        let done = 0;
        const branchKept = [];
        for (const w of remove) {
          const r = git(['worktree', 'remove', w.dir], w.repo); // never --force
          if (!r.ok) continue;
          done++;
          if (!git(['branch', '-d', w.branch], w.repo).ok) branchKept.push(w.branch);
        }
        for (const repo of new Set(remove.map((w) => w.repo))) git(['worktree', 'prune'], repo);
        say('ACTION', 'worktrees', `${done} of ${remove.length} merged+clean worktrees removed`, { done: { kind: 'worktrees', count: done, mb: 0 } });
        if (branchKept.length) say('WARN', 'worktrees', `local branch kept (git refused to delete): ${branchKept.join(', ')}`);
      });
    if (dirty.length) say('WARN', 'worktrees', `worktrees with uncommitted changes (kept): ${dirty.join(', ')}`);
    if (unmerged.length) say('WARN', 'worktrees', `worktrees with unmerged work (kept): ${unmerged.join(', ')}`);
    act('husks', 'worktrees', husks.length, 'empty leftover worktree folders', () => {
      let n = 0;
      for (const h of husks) {
        try {
          fs.rmSync(h, { recursive: true, force: true });
          n++;
        } catch {
          /* report below */
        }
      }
      say('ACTION', 'worktrees', `removed ${n} of ${husks.length} empty worktree folders`, { done: { kind: 'husks', count: n, mb: 0 } });
    });
  }

  // 6. scheduled tasks and transcripts of automated runs
  const taskDir = path.resolve(expandHome(cfg.scheduledTasksDir || path.join(claudeDir, 'scheduled-tasks')));
  const sigs = [];
  if (fs.existsSync(taskDir)) {
    for (const e of fs.readdirSync(taskDir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      let text;
      try {
        text = fs.readFileSync(path.join(taskDir, e.name, 'SKILL.md'), 'utf8');
      } catch {
        continue;
      }
      if (!hasSelfArchive(text, cfg.selfArchivePatterns))
        say('WARN', 'scheduled-tasks', `scheduled task '${e.name}' has no self-archive step (leaves a session per run)`);
      const sig = taskSignature(text);
      if (sig) sigs.push(sig);
    }
  }
  const projRoots = (cfg.transcriptRoots || [path.join(claudeDir, 'projects')]).map((p) => path.resolve(expandHome(p)));
  const old = [];
  let oldBytes = 0;
  if (sigs.length) {
    for (const pr of projRoots) {
      walkFiles(pr, (f) => {
        if (!f.endsWith('.jsonl') || isKept(f)) return;
        let st;
        try {
          st = fs.statSync(f);
        } catch {
          return;
        }
        if (!isOldEnough(st.mtimeMs, now, cfg.transcriptDays) || st.size > 20 * 1048576) return;
        try {
          const fd = fs.openSync(f, 'r');
          const buf = Buffer.alloc(6000);
          const n = fs.readSync(fd, buf, 0, 6000, 0);
          fs.closeSync(fd);
          if (matchesSignature(buf.toString('utf8', 0, n), sigs)) {
            old.push(f);
            oldBytes += st.size;
          }
        } catch {
          /* unreadable: leave it */
        }
      });
    }
  }
  if (!old.length) say('OK', 'transcripts', 'no old transcripts of automated runs');
  else
    act('transcripts', 'transcripts', old.length, `transcripts of automated runs older than ${cfg.transcriptDays} days (${mb(oldBytes)} MB)`, () => {
      for (const f of old) {
        try {
          fs.rmSync(f, { force: true });
          const d = f.replace(/\.jsonl$/, '');
          if (fs.existsSync(d) && fs.statSync(d).isDirectory()) fs.rmSync(d, { recursive: true, force: true });
        } catch {
          /* ignore */
        }
      }
      say('ACTION', 'transcripts', `deleted ${old.length} transcripts of automated runs older than ${cfg.transcriptDays} days (${mb(oldBytes)} MB)`, { done: { kind: 'transcripts', count: old.length, mb: Number(mb(oldBytes)) || 0 } });
    });

  // 7. temp and caches (report only)
  const local = process.env.LOCALAPPDATA || '';
  const caches = [
    { name: 'conversation history', path: path.join(claudeDir, 'projects'), warnMB: 3000, hint: 'review old project folders' },
    { name: 'Claude temp folder', path: path.join(os.tmpdir(), 'claude'), warnMB: 2000, hint: 'safe to clear when no session is running' },
    {
      name: 'npm cache',
      path: IS_WIN ? path.join(local, 'npm-cache') : path.join(home, '.npm'),
      warnMB: 1500,
      hint: 'npm cache clean --force is safe',
    },
    {
      name: 'Playwright browsers',
      path: IS_WIN ? path.join(local, 'ms-playwright') : process.platform === 'darwin' ? path.join(home, 'Library', 'Caches', 'ms-playwright') : path.join(home, '.cache', 'ms-playwright'),
      warnMB: 4000,
      hint: 'old browser versions can be deleted',
    },
    ...cfg.cacheDirs.map((c) => ({ name: c.name || c.path, path: path.resolve(expandHome(c.path)), warnMB: c.warnMB || 2000, hint: c.hint || '' })),
  ];
  for (const c of caches) {
    if (!c.path || !fs.existsSync(c.path)) continue;
    const size = mb(dirSizeBytes(c.path));
    if (size > c.warnMB) say('WARN', 'caches', `${c.name} is ${size} MB${c.hint ? ` (${c.hint})` : ''}`);
    else say('OK', 'caches', `${c.name} ${size} MB`);
    if (c.name === 'Playwright browsers') {
      const groups = new Map();
      for (const e of fs.readdirSync(c.path, { withFileTypes: true })) {
        if (!e.isDirectory()) continue;
        const k = e.name.replace(/-\d+$/, '');
        groups.set(k, (groups.get(k) || 0) + 1);
      }
      const dup = [...groups].filter(([, n]) => n > 1).map(([k]) => k);
      if (dup.length) say('WARN', 'caches', `Playwright keeps old browser versions: ${dup.join(', ')}`);
    }
  }
  return findings;
}

// ---------------------------------------------------------------- ledger (what cleanups actually did)

export function ledgerFile(env = process.env) {
  return path.join(env.GOOD_ROOMMATE_HOME || path.join(os.homedir(), '.good-roommate'), 'ledger.jsonl');
}

export function appendLedger(findings, file = ledgerFile(), now = Date.now()) {
  const done = findings.filter((f) => f.done && f.done.count > 0);
  if (!done.length) return 0;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, done.map((f) => JSON.stringify({ t: now, kind: f.done.kind, count: f.done.count, mb: f.done.mb || 0 })).join('\n') + '\n');
  return done.length;
}

/** Totals over a ledger file's text: items per kind, memory/disk freed, number of cleanups, first date. */
export function summarizeLedger(text) {
  const out = { cleanups: new Set(), byKind: {}, mb: 0, first: null };
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim()) continue;
    let r;
    try {
      r = JSON.parse(line);
    } catch {
      continue;
    }
    if (!r || typeof r.kind !== 'string' || !(r.count > 0)) continue;
    out.byKind[r.kind] = (out.byKind[r.kind] || 0) + r.count;
    out.mb += r.mb > 0 ? r.mb : 0;
    out.cleanups.add(Math.floor(r.t / 60000));
    if (!out.first || r.t < out.first) out.first = r.t;
  }
  return { cleanups: out.cleanups.size, byKind: out.byKind, mb: Math.round(out.mb), first: out.first };
}

// ---------------------------------------------------------------- command line

export function main(argv = process.argv.slice(2)) {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log('Usage: good-roommate [--fix] [--json] [--gain] [--config <file>]\nDefault is audit only. --fix applies only the cleanups the config allows. --gain prints totals from past cleanups.');
    return 0;
  }
  if (argv.includes('--gain')) {
    let text = '';
    try {
      text = fs.readFileSync(ledgerFile(), 'utf8');
    } catch {
      /* no ledger yet */
    }
    const g = summarizeLedger(text);
    if (!g.cleanups) console.log('No cleanups recorded yet. Totals appear here after the first `--fix` that removes something.');
    else {
      const kinds = Object.entries(g.byKind).map(([k, n]) => `${n} ${k}`).join(', ');
      console.log(`Since ${new Date(g.first).toISOString().slice(0, 10)}: ${g.cleanups} cleanup run(s) removed ${kinds}, about ${g.mb} MB freed.`);
      console.log("Counts are what --fix reported at the time; memory is the leftovers' working set, disk is transcript size.");
    }
    return 0;
  }
  const ci = argv.indexOf('--config');
  const cfgFile = findConfig(ci >= 0 ? argv[ci + 1] : null);
  let user = null;
  const pre = [];
  if (cfgFile) {
    try {
      user = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    } catch (e) {
      pre.push({ level: 'WARN', check: 'config', msg: `config ${cfgFile} could not be read (${e.message}); running generic checks only` });
    }
  }
  const hasConfig = !!user;
  const fix = argv.includes('--fix');
  if (!hasConfig) pre.push({ level: 'WARN', check: 'config', msg: 'no config found: generic checks only, nothing will be fixed (see examples/)' });
  const findings = [...pre, ...runAudit({ cfg: mergeConfig(user), fix, hasConfig })];
  if (fix && !(user && user.ledger === false)) {
    try {
      appendLedger(findings);
    } catch {
      /* a ledger problem never blocks a cleanup */
    }
  }
  if (argv.includes('--json')) {
    console.log(JSON.stringify({ mode: fix ? 'fix' : 'audit', config: hasConfig ? cfgFile : null, findings }, null, 2));
  } else {
    for (const f of findings) {
      console.log(`${f.level} ${f.msg}`);
      for (const i of f.items || []) console.log(`    - ${i}`);
    }
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main();
}
