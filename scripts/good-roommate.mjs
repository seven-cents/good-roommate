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

export const FIX_KEYS = ['servers', 'browsers', 'shells', 'worktrees', 'husks', 'transcripts', 'branches', 'orphans'];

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
    orphanArchiveDays: 14,
    orphanArchiveName: '_gr-archive',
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
    autoClean: true,
  };
}

const LIST_KEYS = ['worktreeRoots', 'serverPatterns', 'serverProcessNames', 'keepPaths', 'keepProcessPatterns', 'allowFix', 'browserPatterns', 'helperNames', 'helperPatterns', 'cpuWatchNames', 'selfArchivePatterns', 'shellNames', 'protectedBranches'];
const NUMBER_KEYS = ['serverMaxAgeHours', 'browserMaxAgeHours', 'orphanGraceMinutes', 'shellMaxAgeHours', 'transcriptDays', 'worktreeMinAgeHours', 'orphanArchiveDays', 'cpuWarnDays', 'diskWarnGB', 'memTightGB', 'memLowGB'];
const PATTERN_KEYS = ['serverPatterns', 'keepProcessPatterns', 'browserPatterns', 'helperPatterns'];

/** Common dev servers, used only when the config has no `serverPatterns` setting at all (an explicit empty list switches server checks off). */
export const DEFAULT_SERVER_PATTERNS = [
  're:/node_modules/vite/bin/',
  're:next/dist/bin/next.*\\bdev\\b',
  'webpack-dev-server',
  're:webpack(\\.js)?\\s+serve',
  're:react-scripts/scripts/start',
  'live-server',
  'http-server',
  'http.server',
  'nodemon',
  'uvicorn',
  're:manage\\.py\\s+runserver',
  're:flask.*\\brun\\b',
];

/** A single folder name (no separators, not a dot name): where moved leftovers go inside a worktree root. */
const validArchiveName = (n) => typeof n === 'string' && /^[^\\/:*?"<>|\s.][^\\/:*?"<>|]*$/.test(n) && !n.endsWith('.') && !n.endsWith(' ');

export function mergeConfig(user, baseDir = null) {
  const cfg = { ...defaults(), ...(user && typeof user === 'object' && !Array.isArray(user) ? user : {}) };
  for (const k of LIST_KEYS) {
    cfg[k] = Array.isArray(cfg[k]) ? cfg[k].filter((x) => typeof x === 'string') : defaults()[k];
  }
  if (!(user && typeof user === 'object' && Array.isArray(user.serverPatterns))) cfg.serverPatterns = DEFAULT_SERVER_PATTERNS.slice();
  for (const k of NUMBER_KEYS) {
    if (typeof cfg[k] !== 'number' || !Number.isFinite(cfg[k]) || cfg[k] < 0) cfg[k] = defaults()[k];
  }
  if (cfg.transcriptRoots !== null) cfg.transcriptRoots = Array.isArray(cfg.transcriptRoots) ? cfg.transcriptRoots.filter((x) => typeof x === 'string') : null;
  if (cfg.scheduledTasksDir !== null && typeof cfg.scheduledTasksDir !== 'string') cfg.scheduledTasksDir = null;
  if (cfg.defaultBranch !== null && typeof cfg.defaultBranch !== 'string') cfg.defaultBranch = null;
  if (!validArchiveName(cfg.orphanArchiveName)) cfg.orphanArchiveName = defaults().orphanArchiveName;
  cfg.gitFetch = cfg.gitFetch === true;
  cfg.autoClean = cfg.autoClean !== false;
  cfg.cacheDirs = Array.isArray(cfg.cacheDirs) ? cfg.cacheDirs.filter((c) => c && typeof c === 'object' && typeof c.path === 'string') : [];
  cfg.baseDir = baseDir;
  return cfg;
}

/** Things wrong in a user config. Any problem blocks --fix (a typo in a keep-list must never silently unprotect something). */
export function configProblems(user) {
  const out = [];
  if (user === null || user === undefined) return out;
  if (typeof user !== 'object' || Array.isArray(user)) return ['the config must be a JSON object'];
  const known = new Set([...Object.keys(defaults()), 'ledger']);
  for (const k of Object.keys(user)) if (!known.has(k)) out.push(`unknown setting "${k}" (a typo here can silently remove a protection)`);
  for (const k of LIST_KEYS) {
    if (k in user && !(Array.isArray(user[k]) && user[k].every((x) => typeof x === 'string'))) out.push(`"${k}" must be a list of text values`);
  }
  for (const k of NUMBER_KEYS) {
    if (k in user && (typeof user[k] !== 'number' || !Number.isFinite(user[k]) || user[k] < 0)) out.push(`"${k}" must be a number of zero or more`);
  }
  for (const k of PATTERN_KEYS) {
    for (const pat of Array.isArray(user[k]) ? user[k] : []) {
      if (typeof pat === 'string' && pat.startsWith('re:')) {
        try {
          new RegExp(pat.slice(3), 'i');
        } catch {
          out.push(`"${k}" has an invalid regular expression: ${pat}`);
        }
      }
    }
  }
  if ('orphanArchiveName' in user && !validArchiveName(user.orphanArchiveName)) out.push('"orphanArchiveName" must be one plain folder name (no slashes, not starting with a dot)');
  if ('transcriptRoots' in user && user.transcriptRoots !== null && !(Array.isArray(user.transcriptRoots) && user.transcriptRoots.every((x) => typeof x === 'string'))) out.push('"transcriptRoots" must be a list of folders or null');
  if ('scheduledTasksDir' in user && user.scheduledTasksDir !== null && typeof user.scheduledTasksDir !== 'string') out.push('"scheduledTasksDir" must be a folder or null');
  if ('cacheDirs' in user && !(Array.isArray(user.cacheDirs) && user.cacheDirs.every((c) => c && typeof c === 'object' && typeof c.path === 'string'))) out.push('"cacheDirs" must be a list of objects with a "path"');
  return out;
}

// ---------------------------------------------------------------- pure helpers

const CASE_INSENSITIVE_FS = IS_WIN || process.platform === 'darwin';
const norm = (p) => {
  let r = path.resolve(p);
  try {
    r = fs.realpathSync.native(r);
  } catch {
    /* path does not exist (yet): compare as written */
  }
  return CASE_INSENSITIVE_FS ? r.toLowerCase() : r;
};
const slashes = (s) => s.replace(/\\/g, '/');

export function expandHome(p) {
  if (typeof p !== 'string') return p;
  let q = p.replace(/%([^%]+)%/g, (m, n) => process.env[n] ?? m).replace(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g, (m, n) => process.env[n] ?? m);
  if (q === '~') return os.homedir();
  if (q.startsWith('~/') || q.startsWith('~\\')) return path.join(os.homedir(), q.slice(2));
  return q;
}

/** A configured path as an absolute path: ~ and environment variables expanded, relative paths taken from the config file's folder. */
export function resolveConfigured(p, baseDir) {
  const e = expandHome(p);
  return path.isAbsolute(e) ? path.resolve(e) : path.resolve(baseDir || process.cwd(), e);
}

export function isUnder(child, base) {
  const c = norm(child);
  const b = norm(base);
  return c === b || c.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
}

/**
 * Is a linked worktree protected by keepPaths? The more specific setting wins: a keepPath that merely contains a
 * configured worktree root (the main repo whose .claude/worktrees is the root) does not protect the worktrees
 * inside that root; a keepPath equal to the root, or inside it, still does.
 */
export function worktreeKept(dir, keepPaths, roots) {
  return keepPaths.some((k) => isUnder(dir, k) && !roots.some((r) => isUnder(dir, r) && isUnder(r, k) && !isUnder(k, r)));
}

/** Pattern = case-insensitive substring (slashes ignored), or "re:<regex>" for a regular expression. */
export function matchesPattern(text, pattern) {
  if (!text || !pattern) return false;
  if (pattern.startsWith('re:')) {
    try {
      const re = new RegExp(pattern.slice(3), 'i');
      return re.test(text) || re.test(slashes(text)); // both spellings: C:\\work\\app and C:/work/app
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

const fwd = (s) => String(s || '').replace(/\\/g, '/');

/** True when a command line contains `dir` as a whole folder path (so `/work/wt1` does not match `/work/wt10`). */
export function cmdPointsInto(cmd, dir) {
  if (!cmd || !dir) return false;
  const d = fwd(dir).replace(/\/+$/, '').toLowerCase();
  if (!d) return false;
  const c = fwd(cmd).toLowerCase();
  let at = c.indexOf(d);
  while (at >= 0) {
    const next = c.charAt(at + d.length);
    if (!next || /[\s/"'`;,)]/.test(next)) return true;
    at = c.indexOf(d, at + 1);
  }
  return false;
}

/**
 * The first folder that no longer exists on a path in the command line that starts inside one of `roots`.
 * Only a folder counts (a missing last part with a file extension may just be a file that was moved). `exists` is injectable for tests.
 */
export function deadFolderInCmd(cmd, roots, exists = fs.existsSync) {
  const text = fwd(cmd);
  for (const root of roots) {
    const r = fwd(root).replace(/\/+$/, '');
    if (!r) continue;
    const re = new RegExp(r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '((?:/[^\\s"\'`/;,)]+)*)', 'gi');
    for (const m of text.matchAll(re)) {
      const parts = m[1].split('/').filter(Boolean);
      let cur = text.slice(m.index, m.index + r.length);
      for (let i = 0; i < parts.length; i++) {
        cur += '/' + parts[i];
        if (i === parts.length - 1 && /\.[a-z0-9]{1,8}$/i.test(parts[i])) break; // a last part with an extension is a file, not a folder
        if (!exists(cur)) return cur;
      }
    }
  }
  return null;
}

export function planProcesses(procs, cfg, now, selfPid = process.pid, opts = {}) {
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  /** The parent is gone, or its pid was reused by a newer, unrelated process (a real parent always started before its child). */
  const parentGone = (p) => {
    if (p.ppid === 1) return true;
    const parent = byPid.get(p.ppid);
    if (!parent) return true;
    return p.start > 0 && parent.start > 0 && parent.start > p.start + 5000;
  };
  const safe = protectedPids(procs, selfPid);
  const kept = (p) => matchesAny(p.cmd, cfg.keepProcessPatterns) || matchesAny(p.name, cfg.keepProcessPatterns);
  const ok = (p) => !safe.has(p.pid) && p.pid > 4 && !kept(p);

  const serverNames = cfg.serverProcessNames.map(baseName);
  const serversAll = procs.filter(
    (p) => ok(p) && cfg.serverPatterns.length && serverNames.includes(baseName(p.name)) && matchesAny(p.cmd, cfg.serverPatterns),
  );
  const serversOld = serversAll.filter((p) => ageMs(p.start, now) > cfg.serverMaxAgeHours * HOUR);
  // Old AND parentless: the session or shell that started it is gone (crashed, closed). An old server with a live parent may be in use by another open session, or have been running through a sleep.
  const serversOrphaned = serversOld.filter(parentGone);
  // A server whose command line points into a folder under a worktree root that no longer exists is stale whatever its age: the worktree it served was removed.
  const deadRoots = opts.roots || [];
  const serversDeadPath = deadRoots.length ? serversAll.filter((p) => deadFolderInCmd(p.cmd, deadRoots, opts.exists)) : [];

  const browserName = /chrom|firefox|webkit|msedge|playwright|pw_run|headless|browser/i;
  const browsersAll = procs.filter((p) => ok(p) && browserName.test(p.name) && matchesAny(p.cmd, cfg.browserPatterns));
  // Only a browser whose parent is gone is a leftover. An old browser whose parent is still running may be in use (a long automation, an agent session): report only.
  const browsersBad = browsersAll.filter((p) => parentGone(p) && ageMs(p.start, now) > cfg.orphanGraceMinutes * 60e3);
  const browsersOld = browsersAll.filter((p) => !parentGone(p) && ageMs(p.start, now) > cfg.browserMaxAgeHours * HOUR);

  const shellNames = cfg.shellNames.map((n) => n.toLowerCase());
  const shells = procs.filter(
    (p) =>
      ok(p) &&
      shellNames.includes(String(p.name).toLowerCase()) &&
      parentGone(p) &&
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
      parentGone(p) &&
      ageMs(p.start, now) > cfg.orphanGraceMinutes * 60e3,
  );
  return { serversAll, serversOld, serversOrphaned, serversDeadPath, browsersAll, browsersBad, browsersOld, shells, cpuHogs, helpers };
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
export function decideWorktree({ kept, young, branch, detached = false, merged, dirty, protectedBranch, busy }) {
  if (kept) return 'keep-config';
  if (young) return 'keep-young';
  // A detached HEAD is merged work when that commit is already in the base branch (its branch was deleted at merge); any other detached HEAD may hold commits nothing else points to.
  if (!branch && !(detached && merged)) return 'keep-detached';
  if (protectedBranch) return 'keep-protected';
  if (busy) return 'keep-busy';
  if (!merged) return 'keep-unmerged';
  if (dirty) return 'keep-dirty';
  return 'remove';
}

/**
 * Processes that belong to one finished piece of work: a command line that points into `ownerPath`.
 * Dev servers and test browsers of any age, and shells whose parent is gone. Never this tool or its parents, never the keep-list.
 */
export function planOwnerProcesses(procs, cfg, ownerPath, selfPid = process.pid) {
  const safe = protectedPids(procs, selfPid);
  const kept = (p) => matchesAny(p.cmd, cfg.keepProcessPatterns) || matchesAny(p.name, cfg.keepProcessPatterns);
  const mine = procs.filter((p) => !safe.has(p.pid) && p.pid > 4 && !kept(p) && cmdPointsInto(p.cmd, ownerPath));
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const parentGone = (p) => p.ppid === 1 || !byPid.has(p.ppid) || (p.start > 0 && byPid.get(p.ppid).start > p.start + 5000);
  const serverNames = cfg.serverProcessNames.map(baseName);
  const browserName = /chrom|firefox|webkit|msedge|playwright|pw_run|headless|browser/i;
  const shellNames = cfg.shellNames.map((n) => n.toLowerCase());
  return {
    servers: mine.filter((p) => cfg.serverPatterns.length && serverNames.includes(baseName(p.name)) && matchesAny(p.cmd, cfg.serverPatterns)),
    browsers: mine.filter((p) => browserName.test(p.name) && matchesAny(p.cmd, cfg.browserPatterns)),
    shells: mine.filter((p) => shellNames.includes(String(p.name).toLowerCase()) && parentGone(p)),
  };
}

/**
 * Loose files and non-git folders directly inside a worktree root, split into what may be moved to the archive
 * (older than `minDays`, not kept, not in use) and what is left alone (too new, kept, busy).
 * `entries`: [{name, dir, isDir, bytes, newest (ms of the newest file), partial (the scan stopped early)}].
 */
export function planOrphans(entries, { now, minDays, isKept = () => false, busy = () => false }) {
  const movable = [];
  const recent = [];
  const kept = [];
  const inUse = [];
  for (const e of entries) {
    const ageDays = e.newest > 0 ? Math.floor((now - e.newest) / DAY) : 0;
    const item = { ...e, ageDays };
    if (isKept(e.dir)) kept.push(item);
    else if (busy(e.dir)) inUse.push(item);
    else if (e.partial || !isOldEnough(e.newest, now, minDays)) recent.push(item);
    else movable.push(item);
  }
  return { movable, recent, kept, inUse };
}

/** `2026-12-16` for a timestamp, in local time. */
export function dateStamp(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Free name inside the archive folder: `name`, then `name (2)`, `name (3)` ... `exists` is injectable for tests. */
export function archiveName(dir, name, exists = fs.existsSync) {
  if (!exists(path.join(dir, name))) return name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let i = 2; i < 1000; i++) if (!exists(path.join(dir, `${stem} (${i})${ext}`))) return `${stem} (${i})${ext}`;
  throw new Error('no free name in the archive folder');
}

/** Moves (never deletes) items into `<root>/<archive>/<date>/`. `rename` and `mkdir` are injectable for tests. Returns what moved and what did not. */
export function moveToArchive(items, root, archive, now, { rename = fs.renameSync, mkdir = (d) => fs.mkdirSync(d, { recursive: true }), exists = fs.existsSync } = {}) {
  const dest = path.join(root, archive, dateStamp(now));
  const moved = [];
  const failed = [];
  for (const it of items) {
    try {
      mkdir(dest);
      const name = archiveName(dest, path.basename(it.dir), exists);
      rename(it.dir, path.join(dest, name));
      moved.push({ ...it, to: path.join(dest, name) });
    } catch (e) {
      failed.push({ dir: it.dir, ...explainFsError(e) });
    }
  }
  return { moved, failed, dest };
}

/**
 * Local branches that are safe to delete: fully merged into the base, not checked out anywhere, not protected,
 * not the base itself and not sitting on the base's tip (a branch someone has just created has no commits of its own yet).
 * `merged`: [{name, sha}] from `git for-each-ref --merged <base>`.
 */
export function pickBranches(merged, { checkedOut = new Set(), baseBranch = '', baseSha = '', extra = [] }) {
  const del = [];
  const kept = { checkedOut: [], protectedOrBase: [], atBaseTip: [] };
  for (const b of merged) {
    if (checkedOut.has(b.name)) kept.checkedOut.push(b.name);
    else if (isProtectedBranch(b.name, extra) || b.name === baseBranch) kept.protectedOrBase.push(b.name);
    else if (baseSha && b.sha === baseSha) kept.atBaseTip.push(b.name);
    else del.push(b.name);
  }
  return { del, kept };
}

/** Counts per check for a dashboard: how many OK / WARN / ACTION lines, the items waiting (`count`), and what a --fix just did. */
export function summarizeFindings(findings) {
  const byCheck = {};
  const done = {};
  const totals = { ok: 0, warn: 0, action: 0, leftovers: 0 };
  for (const f of findings) {
    const c = (byCheck[f.check] ||= { ok: 0, warn: 0, action: 0, waiting: 0 });
    const lvl = String(f.level).toLowerCase();
    if (lvl in c && lvl !== 'waiting') c[lvl]++;
    if (lvl in totals) totals[lvl]++;
    if (f.leftover) totals.leftovers++;
    if (f.done) done[f.done.kind] = (done[f.done.kind] || 0) + (f.done.count || 0);
    else if (typeof f.count === 'number' && (lvl === 'warn' || lvl === 'action')) c.waiting += f.count;
  }
  return { ...totals, byCheck, done };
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

/** Folders that are rebuilt from source; ignored files inside them do not make a worktree 'not clean'. */
const REBUILDABLE = new Set(['node_modules', 'dist', 'build', '.cache', '.venv', 'venv', '__pycache__', 'target', '.next', '.turbo', 'coverage', '.pytest_cache', '.gradle', '.parcel-cache']);

/** From `git status --porcelain --ignored=matching`: anything that is not safely rebuildable. */
export function worktreeDirtReason(statusOut, lsFilesV = '') {
  for (const line of String(statusOut).split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (line.startsWith('!!')) {
      const first = line.slice(3).replace(/^"|"$/g, '').split(/[\\/]/)[0];
      if (!REBUILDABLE.has(first)) return `ignored file or folder not rebuildable: ${line.slice(3)}`;
    } else return 'uncommitted changes';
  }
  for (const line of String(lsFilesV).split(/\r?\n/)) {
    const tag = line.charAt(0);
    if (tag === 'S' || (tag >= 'a' && tag <= 'z')) return 'files marked assume-unchanged or skip-worktree (edits there are invisible to git status)';
  }
  return '';
}

export function isProtectedBranch(branch, extra = []) {
  const b = String(branch || '');
  return ['main', 'master', 'develop', 'dev', 'trunk', 'staging', 'production', ...extra].includes(b) || /^release[/-]/.test(b);
}

/** Of the planned processes, those still the same process (same pid, command line and start time) in a fresh list. Guards against PID reuse. */
export function stillSame(planned, fresh) {
  const byPid = new Map((fresh || []).map((p) => [p.pid, p]));
  return planned.filter((p) => {
    const q = byPid.get(p.pid);
    return q && q.cmd === p.cmd && (!(p.start > 0) || !(q.start > 0) || Math.abs(q.start - p.start) < 5000);
  });
}

/** Text of a transcript line's user message when it is typed text (not a tool result), else null. */
function typedUserText(obj) {
  if (!obj || obj.type !== 'user' || !obj.message) return null;
  const c = obj.message.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c) && c.length && c.every((b) => b && b.type === 'text')) return c.map((b) => b.text || '').join('\n');
  return null;
}

/** True only for a run started by a recurring task: the FIRST typed message starts with the task's prompt and nobody typed anything after it. */
export function transcriptIsAutomated(fileText, sigs) {
  let first = null;
  let typed = 0;
  for (const line of String(fileText).split(/\r?\n/)) {
    if (!line.trim()) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      return false; // not understood: leave it
    }
    if (obj && obj.isMeta) continue;
    const t = typedUserText(obj);
    if (t === null) continue;
    typed++;
    if (typed === 1) first = t.trim();
    else return false; // a person kept typing: a real conversation
  }
  return typed === 1 && sigs.some((s) => first.startsWith(s));
}

/** Remove a folder tree only if it holds no files at all (fails on the first file, so a folder that filled up meanwhile survives). */
export function removeEmptyTree(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory() || e.isSymbolicLink()) throw Object.assign(new Error('not empty'), { code: 'ENOTEMPTY' });
    removeEmptyTree(path.join(dir, e.name));
  }
  fs.rmdirSync(dir);
}

/** Plain-words reason and next step for an operating-system error (code such as EBUSY), used when a cleanup step could not finish. */
export function explainFsError(err) {
  const code = (err && err.code) || '';
  const raw = String((err && err.message) || err || '').split('\n')[0];
  if (code === 'EBUSY' || /resource busy|being used by another process/i.test(raw))
    return { reason: 'in use by another program (the OS reports "resource busy")', hint: 'close whatever has it open (a terminal or editor sitting in that folder is the usual cause), or restart; the next --fix removes it' };
  if (code === 'EPERM' || code === 'EACCES')
    return { reason: 'the OS refused (permission denied)', hint: 'close programs using it, or run with more rights; it is left in place and reported again next time' };
  if (code === 'ENOTEMPTY' || /not empty/i.test(raw))
    return { reason: 'something was put there after the scan, so it is no longer empty', hint: 'left in place on purpose; nothing was lost' };
  if (code === 'ENOENT') return { reason: 'already gone', hint: 'nothing to do' };
  return { reason: raw || 'unknown error', hint: 'left in place and reported again next time' };
}

/** Why a process could not be ended, in plain words. */
export function explainKill(code) {
  if (code === 'EPERM' || code === 'EACCES')
    return { reason: 'the OS refused to end it (it may belong to another user, or need administrator rights)', hint: 'end it yourself, or run with more rights' };
  if (code === 'STILL_RUNNING') return { reason: 'it was asked to end but is still running', hint: 'it may be stuck or protected; a restart ends it' };
  return { reason: code ? `the OS reported ${code}` : 'it could not be ended', hint: 'left running and reported' };
}

/** Removes each empty folder; returns what was removed and, for each one kept, the reason and a hint. `remove` is injectable for tests. */
export function cleanHusks(husks, remove = removeEmptyTree) {
  let removed = 0;
  const kept = [];
  for (const h of husks) {
    try {
      remove(h); // fails if anything was put there since the scan
      removed++;
    } catch (e) {
      kept.push({ dir: h, code: (e && e.code) || '', ...explainFsError(e) });
    }
  }
  return { removed, kept };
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
        timeout: 45000,
      });
      const j = JSON.parse(raw);
      return (Array.isArray(j) ? j : [j]).map((p) => ({ ...p, cmd: p.cmd || '', name: p.name || '' }));
    }
    const raw = execFileSync('ps', ['-axo', 'pid=,ppid=,etime=,time=,rss=,args='], {
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 45000,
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
  } catch (e) {
    return e.code === 'EPERM';
  }
  if (!IS_WIN) {
    // a stopped process whose parent has not collected it yet (a zombie) still answers signal 0, but it is gone
    const r = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
    if (r.status === 0 && /^\s*Z/.test(r.stdout || '')) return false;
  }
  return true;
};

/** Ends processes once. Returns {stopped, refused}; refused ones are reported, never retried. */
export function stopProcesses(pids) {
  const codes = new Map(); // pid -> why the end request failed, when the OS said so
  for (const pid of pids) {
    try {
      process.kill(pid, IS_WIN ? undefined : 'SIGTERM'); // ask first
    } catch (e) {
      if (e.code && e.code !== 'ESRCH') codes.set(pid, e.code);
    }
  }
  sleepMs(1500);
  if (!IS_WIN) {
    for (const pid of pids.filter(pidAlive)) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch (e) {
        if (e.code && e.code !== 'ESRCH') codes.set(pid, e.code);
      }
    }
    sleepMs(500);
  }
  const refused = pids.filter(pidAlive);
  const why = {};
  for (const pid of refused) why[pid] = explainKill(codes.get(pid) || 'STILL_RUNNING');
  return { stopped: pids.length - refused.length, refused, why };
}

function git(args, cwd) {
  // no credential prompts, and no optional index locks (a read must not collide with a session that is committing)
  const r = spawnSync('git', ['--no-optional-locks', ...args], { cwd, encoding: 'utf8', timeout: 90000, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } });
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

/** Size and newest change inside a folder (or one file). Stops after `cap` entries and says so (`partial`), because a folder this big must not be judged old. */
export function treeInfo(target, cap = 60000) {
  let bytes = 0;
  let newest = 0;
  let seen = 0;
  const stack = [target];
  while (stack.length) {
    const p = stack.pop();
    let st;
    try {
      st = fs.lstatSync(p);
    } catch {
      continue;
    }
    if (st.isSymbolicLink()) continue;
    newest = Math.max(newest, st.mtimeMs);
    if (!st.isDirectory()) {
      bytes += st.size;
      continue;
    }
    let entries;
    try {
      entries = fs.readdirSync(p);
    } catch {
      continue;
    }
    for (const n of entries) {
      if (++seen > cap) return { bytes, newest, partial: true };
      stack.push(path.join(p, n));
    }
  }
  return { bytes, newest, partial: false };
}

const mb = (b) => Math.round(b / 1048576);
const sizeText = (b) => (b >= 1073741824 ? `${Math.round(b / 107374182.4) / 10} GB` : b >= 1048576 ? `${Math.round(b / 1048576)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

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

/** Where the config came from: 'explicit' (--config), 'home' (the user's own folders) or 'project' (the current folder: a cloned repo could carry one, so it never enables --fix). */
export function findConfigInfo(argvConfig, cwd = process.cwd()) {
  if (argvConfig) return fs.existsSync(argvConfig) ? { file: argvConfig, source: 'explicit' } : null;
  const candidates = [
    [path.join(os.homedir(), '.good-roommate.config.json'), 'home'],
    [path.join(os.homedir(), '.claude', 'good-roommate.config.json'), 'home'],
    [path.join(os.homedir(), '.config', 'good-roommate', 'config.json'), 'home'],
    [path.join(cwd, 'good-roommate.config.json'), 'project'],
    [path.join(cwd, '.claude', 'good-roommate.config.json'), 'project'],
  ];
  for (const [c, source] of candidates) {
    if (fs.existsSync(c)) return { file: c, source };
  }
  return null;
}

export function findConfig(argvConfig, cwd = process.cwd()) {
  const i = findConfigInfo(argvConfig, cwd);
  return i ? i.file : null;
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

/** Why a worktree is not clean ('' when it is): changes, untracked or non-rebuildable ignored files, files hidden from git status. */
function worktreeDirt(dir) {
  const st = git(['status', '--porcelain', '--untracked-files=all', '--ignored=matching'], dir);
  const lv = git(['ls-files', '-v'], dir);
  return !st.ok || !lv.ok ? 'git could not read the worktree state' : worktreeDirtReason(st.out, lv.out);
}

/** Checked again right before a removal: the worktree's branch (or, when detached, its HEAD commit) is still contained in the base. */
function stillMerged(w) {
  if (!w.ref) return false;
  const head = w.branch || git(['rev-parse', '--verify', '-q', 'HEAD'], w.dir).out;
  return !!head && git(['merge-base', '--is-ancestor', head, w.ref], w.repo).ok;
}

/** The branch worktrees of a repo must be merged into (config `defaultBranch`, else origin's HEAD, else main/master), found once per repo. */
function makeRepoRef(cfg, fetchAllowed) {
  const info = new Map();
  return (repo) => {
    if (info.has(repo)) return info.get(repo);
    if (cfg.gitFetch && fetchAllowed) git(['fetch', '-q', 'origin'], repo); // never fetch during an audit: an audit changes nothing
    let ref = cfg.defaultBranch;
    if (!ref) {
      const h = git(['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD'], repo);
      ref = h.ok ? h.out : ['origin/main', 'origin/master', 'main', 'master'].find((r) => git(['rev-parse', '--verify', '-q', r], repo).ok);
    }
    info.set(repo, ref || null);
    return ref || null;
  };
}

/**
 * Look at one folder that has a `.git`. Returns null when git cannot read it, {main: true, repo} for a main checkout,
 * or the worktree's state with the verdict from decideWorktree. `ignoreYoung` is for an explicit request about this one worktree.
 */
export function inspectWorktree(dir, { cfg, procs, now, repoRef, isKept = false, ignoreYoung = false }) {
  const gitFile = path.join(dir, '.git');
  const common = git(['rev-parse', '--git-common-dir'], dir);
  if (!common.ok) return null;
  const commonDir = path.resolve(dir, common.out);
  if (norm(commonDir) === norm(gitFile)) return { main: true, dir, repo: dir };
  const repo = path.basename(commonDir) === '.git' ? path.dirname(commonDir) : commonDir;
  const br = git(['symbolic-ref', '-q', '--short', 'HEAD'], dir);
  const ref = repoRef(repo);
  let merged = false;
  let detached = false;
  if (br.ok) {
    if (ref) merged = git(['merge-base', '--is-ancestor', br.out, ref], repo).ok;
  } else {
    const head = git(['rev-parse', '--verify', '-q', 'HEAD'], dir);
    detached = head.ok;
    if (head.ok && ref) merged = git(['merge-base', '--is-ancestor', head.out, ref], repo).ok;
  }
  const dirt = worktreeDirt(dir);
  let created = now;
  try {
    const gd = git(['rev-parse', '--absolute-git-dir'], dir);
    const times = [fs.statSync(gitFile).mtimeMs];
    if (gd.ok) for (const f of ['HEAD', 'index', path.join('logs', 'HEAD')]) {
      try {
        times.push(fs.statSync(path.join(gd.out, f)).mtimeMs);
      } catch {
        /* file absent */
      }
    }
    created = Math.max(...times); // the newest sign of activity, not just when the worktree was made
  } catch {
    /* treat as new */
  }
  const baseBranch = ref ? ref.replace(/^origin\//, '') : '';
  const busy = !!procs && procs.some((p) => p.cmd && matchesPattern(p.cmd, dir));
  const branch = br.ok ? br.out : '';
  const verdict = decideWorktree({
    kept: isKept,
    young: !ignoreYoung && now - created < cfg.worktreeMinAgeHours * HOUR,
    branch,
    detached,
    merged,
    dirty: !!dirt,
    protectedBranch: br.ok && (isProtectedBranch(br.out, cfg.protectedBranches) || br.out === baseBranch),
    busy,
  });
  return { dir, repo, branch, detached, merged, dirt, verdict, ref };
}

const capList = (list, n = 60) => (list.length > n ? [...list.slice(0, n), `... and ${list.length - n} more`] : list);
const sumMb = (list) => Math.round(list.reduce((a, p) => a + (p.mem || 0), 0) / 1048576);

/** Where Good Roommate remembers what --fix could not remove (held open by another program). Owned by the tool, never the config. */
export function waitingFile(env = process.env) {
  return path.join(env.GOOD_ROOMMATE_HOME || path.join(os.homedir(), '.good-roommate'), 'waiting.json');
}

/** { path: {kind, first, last} }; a missing or damaged file means nothing is waiting. */
export function readWaiting(file) {
  if (!file) return {};
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    const out = {};
    for (const [p, v] of Object.entries(j && j.paths && typeof j.paths === 'object' ? j.paths : {})) if (v && typeof v === 'object') out[p] = { kind: v.kind === 'worktree' ? 'worktree' : 'husk', first: typeof v.first === 'string' ? v.first : '', last: typeof v.last === 'string' ? v.last : '' };
    return out;
  } catch {
    return {};
  }
}

export function writeWaiting(file, rec) {
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ paths: rec }, null, 2) + '\n');
  } catch {
    /* the record is only a convenience; a failed write changes nothing else */
  }
}

export function runAudit({ cfg, fix, now = Date.now(), procs = listProcesses(now), hasConfig = true, quick = false, stateFile = null }) {
  const findings = [];
  const say = (level, check, msg, extra) => findings.push({ level, check, msg, ...extra });
  const allowed = (k) => hasConfig && cfg.allowFix.includes(k);
  const home = os.homedir();
  const claudeDir = path.join(home, '.claude');
  const roots = cfg.worktreeRoots.map((r) => resolveConfigured(r, cfg.baseDir));
  const keepPaths = cfg.keepPaths.map((p) => resolveConfigured(p, cfg.baseDir));
  const isKept = (p) => keepPaths.some((k) => isUnder(p, k));

  /** One reporting rule for every fixable finding. */
  const act = (key, check, n, what, doIt, items) => {
    if (!n) return;
    const extra = { leftover: true, count: n, ...(items && items.length ? { items } : {}) };
    if (!allowed(key)) return say('WARN', check, `${n} ${what} (cleanup "${key}" is not enabled in the config, nothing changed)`, extra);
    if (!fix) return say('ACTION', check, `${n} ${what} would be cleaned (run with --fix)`, extra);
    return doIt();
  };

  /** One line per process so the person can see exactly what would be stopped: pid, age, start of the command line. */
  const describe = (list) =>
    list.slice(0, 60).map((p) => `pid ${p.pid}, ${p.start > 0 ? Math.round(((now - p.start) / HOUR) * 10) / 10 + ' h old' : 'age unknown'}, ${String(p.cmd || p.name).replace(/\s+/g, ' ').slice(0, 110)}`).concat(list.length > 60 ? [`... and ${list.length - 60} more`] : []);

  /** One failing check must not lose the rest of the report (or the record of what was already done). */
  const guard = (check, fn) => {
    try {
      fn();
    } catch (e) {
      say('WARN', check, `the ${check} check failed and was skipped: ${String((e && e.message) || e).split('\n')[0]}`);
    }
  };

  // 1. memory and disk (the quick scan skips this: it only looks for stray processes)
  const { free, total } = quick ? { free: Infinity, total: Infinity } : freeMemory();
  const fg = Math.round((free / 1073741824) * 10) / 10;
  const tg = Math.round((total / 1073741824) * 10) / 10;
  if (quick) {
    /* skipped */
  } else if (fg < cfg.memLowGB) say('WARN', 'memory', `free memory ${fg} of ${tg} GB (low)`);
  else if (fg < cfg.memTightGB) say('WARN', 'memory', `free memory ${fg} of ${tg} GB (tight)`);
  else say('OK', 'memory', `free memory ${fg} of ${tg} GB`);

  const seenDev = new Set();
  for (const p of quick ? [] : [home, os.tmpdir(), ...roots]) {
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
  guard('processes', () => {
  if (!procs) {
    say('WARN', 'processes', 'could not read the process list, process checks skipped');
  } else {
    const plan = planProcesses(procs, cfg, now, process.pid, { roots });
    const stop =(list, key, check, what) =>
      act(key, check, list.length, what, () => {
        // plan again from a fresh process list: only processes that are still the same process (same pid, command line, start time) are ended
        const fresh = stillSame(list, listProcesses(Date.now()));
        const skipped = list.length - fresh.length;
        if (skipped) say('WARN', check, `${skipped} process(es) ended or changed since they were listed and were left alone`);
        if (!fresh.length) return;
        const r = stopProcesses(fresh.map((p) => p.pid));
        if (r.refused.length) {
          const byPid = new Map(fresh.map((p) => [p.pid, p]));
          const lines = r.refused.map((pid) => {
            const p = byPid.get(pid);
            const w = (r.why && r.why[pid]) || explainKill('');
            return `pid ${pid}${p && p.name ? ` (${p.name})` : ''}: ${w.reason}; ${w.hint}`;
          });
          say('WARN', check, `${r.refused.length} process(es) could not be ended: ${lines.join(' | ')}`);
        }
        say('ACTION', check, `stopped ${r.stopped} of ${fresh.length} ${what}`, { done: { kind: key, count: r.stopped, mb: Math.round((sumMb(fresh) * r.stopped) / fresh.length) } });
      }, describe(list));

    if (!cfg.serverPatterns.length) say('OK', 'servers', 'no server patterns configured, dev/test servers not checked');
    else {
      say('OK', 'servers', `dev/test servers running: ${plan.serversAll.length} (${plan.serversOld.length} older than ${cfg.serverMaxAgeHours} h)`);
      // The quick scan (session start) reports only servers whose parent is gone: one with a live parent may belong to another open session.
      if (quick) stop(plan.serversOrphaned, 'servers', 'servers', `stale dev/test servers whose parent is gone (${mb(plan.serversOrphaned.reduce((a, p) => a + (p.mem || 0), 0))} MB)`);
      else stop(plan.serversOld, 'servers', 'servers', `stale dev/test servers (${mb(plan.serversOld.reduce((a, p) => a + (p.mem || 0), 0))} MB)`);
      // Servers started from a worktree folder that has since been removed: stale at any age.
      const listed = new Set((quick ? plan.serversOrphaned : plan.serversOld).map((p) => p.pid));
      const dead = plan.serversDeadPath.filter((p) => !listed.has(p.pid));
      if (dead.length) stop(dead, 'servers', 'servers', `dev/test servers running from a worktree folder that no longer exists (${mb(dead.reduce((a, p) => a + (p.mem || 0), 0))} MB)`);
    }
    if (plan.browsersBad.length) stop(plan.browsersBad, 'browsers', 'browsers', `leftover test-browser processes (holding ${sumMb(plan.browsersBad)} MB of memory)`);
    else say('OK', 'browsers', 'no leftover test-browser processes');
    if (plan.browsersOld.length)
      say('WARN', 'browsers', `${plan.browsersOld.length} test-browser process(es) older than ${cfg.browserMaxAgeHours} h whose parent is still running (left alone: they may be in use; stop them yourself if not)`, { items: describe(plan.browsersOld) });
    for (const p of plan.cpuHogs)
      say('WARN', 'cpu', `${p.name} (pid ${p.pid}) has used ${Math.round((p.cpu / 86400) * 10) / 10} days of CPU time${sumMb([p]) >= 1 ? `, holding ${sumMb([p])} MB of memory` : ''}`);
    if (plan.shells.length) stop(plan.shells, 'shells', 'shells', 'orphaned shell processes');
    else say('OK', 'shells', 'no orphaned shells');
    if (plan.helpers.length) {
      say('WARN', 'helpers', `${plan.helpers.length} possible orphaned helper program(s) (MCP servers or background Claude sessions whose parent is gone), holding ${sumMb(plan.helpers)} MB. Report only, nothing was stopped; check them before ending any`, { leftover: true, items: describe(plan.helpers) });
    } else say('OK', 'helpers', 'no orphaned helper programs');
  }
  });

  if (quick) return findings;

  // 5. worktrees and husks
  const gitOk = spawnSync('git', ['--version'], { stdio: 'ignore' }).status === 0;
  const repos = new Set(); // every repo seen under the worktree roots (main checkouts and the repos behind linked worktrees)
  const repoRef = makeRepoRef(cfg, fix);
  if (!roots.length) say('OK', 'worktrees', 'no worktree roots configured, worktrees not checked');
  else if (!gitOk) say('WARN', 'worktrees', 'git not found, worktrees not checked');
  else guard('worktrees', () => {
    say('OK', 'worktrees', `note: Claude Code's own sweep removes the worktrees it created after ${builtInSweepDays(claudeDir)} days; this check covers the time in between and worktrees it did not create`);
    for (const root of roots) {
      const k = keepPaths.find((x) => isUnder(root, x) && !isUnder(x, root));
      if (k) say('WARN', 'worktrees', `worktree root ${root} sits inside keepPaths entry ${k}: the more specific setting wins, so linked worktrees in that root are judged on their own merits (merged, clean, unused, old enough); ${k} itself, its files and non-worktree folders stay protected. List a worktree's own folder in keepPaths to protect it.`);
    }
    const remove = [];
    const dirty = [];
    const unmerged = [];
    const busyList = [];
    const protectedList = [];
    const husks = [];
    const dirtReason = worktreeDirt;
    const orphanEntries = [];
    for (const root of roots) {
      let kids = [];
      try {
        kids = fs.readdirSync(root, { withFileTypes: true }).filter((e) => !e.isSymbolicLink());
      } catch {
        say('OK', 'worktrees', `worktree root ${root} does not exist`);
        continue;
      }
      for (const e of kids) {
        const dir = path.join(root, e.name);
        // loose files, and the archive folder this tool writes to, are never worktrees; dot names (.git, .claude) are tool folders and left alone
        if (!e.isDirectory()) {
          if (!e.name.startsWith('.')) orphanEntries.push({ root, name: e.name, dir, isDir: false });
          continue;
        }
        if (e.name === cfg.orphanArchiveName) continue;
        const gitFile = path.join(dir, '.git');
        if (!fs.existsSync(gitFile)) {
          if (isKept(dir)) continue;
          if (emptyTree(dir)) husks.push(dir);
          else if (!e.name.startsWith('.')) orphanEntries.push({ root, name: e.name, dir, isDir: true });
          continue;
        }
        const w = inspectWorktree(dir, { cfg, procs, now, repoRef, isKept: worktreeKept(dir, keepPaths, roots) });
        if (!w) continue;
        repos.add(w.repo);
        if (w.main) continue; // a main checkout, not a linked worktree
        if (w.verdict === 'remove') remove.push({ dir, repo: w.repo, branch: w.branch, ref: w.ref });
        else if (w.verdict === 'keep-dirty') dirty.push(`${e.name} (${w.dirt})`);
        else if (w.verdict === 'keep-unmerged') unmerged.push(e.name);
        else if (w.verdict === 'keep-busy') busyList.push(e.name);
        else if (w.verdict === 'keep-protected') protectedList.push(e.name);
      }
    }
    // paths a earlier --fix could not remove (held open by another program): the audit only reports them as WARN, every --fix retries them
    const rec = readWaiting(stateFile);
    const recOld = JSON.stringify(rec);
    const waiting0 = JSON.parse(recOld);
    const waitWt = [];
    const waitHusk = [];
    if (!fix) {
      for (let i = remove.length - 1; i >= 0; i--) if (rec[remove[i].dir]) waitWt.push(...remove.splice(i, 1));
      for (let i = husks.length - 1; i >= 0; i--) if (rec[husks[i]]) waitHusk.push(...husks.splice(i, 1));
    }
    for (const [list, what, key] of [[waitHusk, 'empty leftover worktree folder(s) held open by another program', (x) => x], [waitWt, 'merged+clean worktree(s) git could not remove (in use by another program)', (x) => x.dir]]) {
      if (!list.length) continue;
      const since = list.map((x) => (rec[key(x)] || {}).first).filter(Boolean).sort()[0];
      say('WARN', 'worktrees', `waiting for a restart: ${list.length} ${what}${since ? ` since ${since.slice(0, 10)}` : ''}; the next --fix after a restart (or after closing the program using them) removes them`, { count: list.length, items: list.map(key) });
    }
    if (!remove.length && !waitWt.length) say('OK', 'worktrees', 'no merged+clean worktrees waiting to be removed');
    else if (remove.length)
      act('worktrees', 'worktrees', remove.length, 'merged+clean worktrees', () => {
        let done = 0;
        const branchKept = [];
        const failed = [];
        for (const w of remove) {
          if (dirtReason(w.dir) || !stillMerged(w)) continue; // something changed since the audit: keep it
          const r = git(['worktree', 'remove', w.dir], w.repo); // never --force
          if (!r.ok) {
            failed.push(`${path.basename(w.dir)}: ${r.err.split('\n')[0]}`);
            rec[w.dir] = { kind: 'worktree', first: (rec[w.dir] || {}).first || new Date(now).toISOString(), last: new Date(now).toISOString() };
            continue;
          }
          delete rec[w.dir];
          done++;
          if (w.branch && !git(['branch', '-d', w.branch], w.repo).ok) branchKept.push(w.branch);
        }
        for (const repo of new Set(remove.map((w) => w.repo))) git(['worktree', 'prune'], repo);
        say('ACTION', 'worktrees', `${done} of ${remove.length} merged+clean worktrees removed`, { done: { kind: 'worktrees', count: done, mb: 0 } });
        if (branchKept.length) say('WARN', 'worktrees', `local branch kept (git refused to delete): ${branchKept.join(', ')}`);
        if (failed.length) say('WARN', 'worktrees', `not removed (git refused or the folder is in use): ${failed.join('; ')}`);
      }, remove.map((w) => `${w.dir} (${w.branch ? `branch ${w.branch}` : 'detached HEAD, already in the base branch'})`));
    if (dirty.length) say('WARN', 'worktrees', `worktrees with work that is not safe in git (kept): ${dirty.join(', ')}`);
    if (unmerged.length) say('WARN', 'worktrees', `worktrees with unmerged work (kept): ${unmerged.join(', ')}`);
    if (busyList.length) say('WARN', 'worktrees', `worktrees in use by a running process (kept): ${busyList.join(', ')}`);
    if (protectedList.length) say('WARN', 'worktrees', `worktrees on a protected branch such as main or develop (kept): ${protectedList.join(', ')}`);
    act('husks', 'worktrees', husks.length, 'empty leftover worktree folders', () => {
      const { removed: n, kept } = cleanHusks(husks);
      say('ACTION', 'worktrees', `removed ${n} of ${husks.length} empty worktree folders`, { done: { kind: 'husks', count: n, mb: 0 } });
      for (const h of husks) delete rec[h];
      for (const k of kept) {
        say('WARN', 'worktrees', `not removed: ${k.dir} is ${k.reason}; ${k.hint}`);
        if (k.code !== 'ENOTEMPTY' && k.code !== 'ENOENT') rec[k.dir] = { kind: 'husk', first: (waiting0[k.dir] || {}).first || new Date(now).toISOString(), last: new Date(now).toISOString() };
      }
    }, husks);
    if (fix) {
      for (const p of Object.keys(rec)) {
        const r = rec[p];
        // gone, or no longer something this check would remove: no longer waiting
        if (!fs.existsSync(p) || (r.kind === 'worktree' && !remove.some((w) => w.dir === p)) || (r.kind === 'husk' && !husks.includes(p))) delete rec[p];
      }
      if (JSON.stringify(rec) !== recOld) writeWaiting(stateFile, rec);
    }

    // 5b. loose files and non-git folders directly inside a worktree root: nothing here is a worktree, so nothing else looks at them
    const infoOf = (e) => ({ ...e, ...treeInfo(e.dir) });
    const inUse = (d) => !!procs && procs.some((p) => cmdPointsInto(p.cmd, d));
    const orph = planOrphans(orphanEntries.map(infoOf), { now, minDays: cfg.orphanArchiveDays, isKept, busy: inUse });
    const label = (o) => `${o.dir} (${o.isDir ? 'folder' : 'file'}, ${sizeText(o.bytes)}, ${o.partial ? 'very large, age not measured' : `${o.ageDays} days since last change`})`;
    const rest = [...orph.recent, ...orph.inUse];
    if (!orphanEntries.length) say('OK', 'orphans', 'no loose files or non-git folders in the worktree roots');
    if (rest.length)
      say('WARN', 'orphans', `${rest.length} loose file(s) or non-git folder(s) in the worktree roots not moved (changed in the last ${cfg.orphanArchiveDays} days, in use, or too big to measure), ${sizeText(rest.reduce((a, o) => a + o.bytes, 0))}`, { count: rest.length, items: capList(rest.map(label)) });
    act('orphans', 'orphans', orph.movable.length, `loose file(s) or non-git folder(s) older than ${cfg.orphanArchiveDays} days in the worktree roots (${sizeText(orph.movable.reduce((a, o) => a + o.bytes, 0))}); --fix MOVES them into ${cfg.orphanArchiveName}/<date>, nothing is deleted`, () => {
      let moved = 0;
      let bytes = 0;
      for (const root of new Set(orph.movable.map((o) => o.root))) {
        // measured again right before the move: anything touched or started since the scan stays where it is
        const now2 = Date.now();
        const still = orph.movable.filter((o) => o.root === root).filter((o) => {
          const t = treeInfo(o.dir);
          return !t.partial && isOldEnough(t.newest, now2, cfg.orphanArchiveDays) && !inUse(o.dir);
        });
        const r = moveToArchive(still, root, cfg.orphanArchiveName, now2);
        moved += r.moved.length;
        bytes += r.moved.reduce((a, o) => a + o.bytes, 0);
        for (const f of r.failed) say('WARN', 'orphans', `not moved: ${f.dir} is ${f.reason}; ${f.hint}`);
        if (r.moved.length) say('ACTION', 'orphans', `moved ${r.moved.length} item(s) from ${root} into ${r.dest} (${sizeText(r.moved.reduce((a, o) => a + o.bytes, 0))}); nothing was deleted`, { items: capList(r.moved.map((o) => `${o.dir} -> ${o.to}`)) });
      }
      say('ACTION', 'orphans', `${moved} of ${orph.movable.length} old loose file(s) and non-git folder(s) moved to the archive`, { done: { kind: 'orphans', count: moved, mb: mb(bytes) } });
    }, capList(orph.movable.map(label)));
  });

  // 5c. local branches already merged into the base branch
  guard('branches', () => {
    if (!roots.length || !gitOk) return;
    const plans = [];
    for (const repo of repos) {
      if (isKept(repo)) continue;
      const ref = repoRef(repo);
      if (!ref) continue;
      const m = git(['for-each-ref', '--merged', ref, '--format=%(refname:short)%09%(objectname)', 'refs/heads'], repo);
      if (!m.ok) continue;
      const list = m.out.split(/\r?\n/).filter(Boolean).map((l) => {
        const [name, sha] = l.split('\t');
        return { name, sha };
      });
      const wt = git(['worktree', 'list', '--porcelain'], repo);
      const checkedOut = new Set(wt.ok ? parseWorktreeList(wt.out).map((w) => w.branch).filter(Boolean) : list.map((b) => b.name)); // cannot read the worktree list: treat every branch as checked out
      const pick = pickBranches(list, { checkedOut, baseBranch: ref.replace(/^origin\//, ''), baseSha: git(['rev-parse', ref], repo).out, extra: cfg.protectedBranches });
      if (pick.del.length) plans.push({ repo, ref, names: pick.del });
    }
    const total = plans.reduce((a, p) => a + p.names.length, 0);
    if (!total) return say('OK', 'branches', 'no merged local branches waiting to be deleted');
    act('branches', 'branches', total, `local branches already merged into the base branch and not checked out anywhere (deleting a merged branch loses nothing: every commit is in the base)`, () => {
      let n = 0;
      const failed = [];
      for (const p of plans) {
        for (const name of p.names) {
          if (!git(['merge-base', '--is-ancestor', `refs/heads/${name}`, p.ref], p.repo).ok) continue; // moved since the scan: keep it
          if (git(['branch', '-d', name], p.repo).ok || git(['branch', '-D', name], p.repo).ok) n++; // -D only after the check above; git itself refuses a branch checked out in a worktree
          else failed.push(`${name}`);
        }
      }
      say('ACTION', 'branches', `${n} of ${total} merged local branches deleted`, { done: { kind: 'branches', count: n, mb: 0 } });
      if (failed.length) say('WARN', 'branches', `not deleted (git refused): ${capList(failed).join(', ')}`);
    }, capList(plans.flatMap((p) => p.names.map((b) => `${path.basename(p.repo)}: ${b}`))));
  });

  // 6. scheduled tasks and transcripts of automated runs
  guard('transcripts', () => {
  const taskDir = resolveConfigured(cfg.scheduledTasksDir || path.join(claudeDir, 'scheduled-tasks'), cfg.baseDir);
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
  const projRoots = (cfg.transcriptRoots || [path.join(claudeDir, 'projects')]).map((p) => resolveConfigured(p, cfg.baseDir));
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
          // cheap test on the head first; then the whole file must show ONE typed message (the task's prompt) and nothing typed after it
          if (matchesSignature(buf.toString('utf8', 0, n), sigs) && transcriptIsAutomated(fs.readFileSync(f, 'utf8'), sigs)) {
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
      let n = 0;
      for (const f of old) {
        try {
          fs.rmSync(f, { force: true });
          n++;
          const d = f.replace(/\.jsonl$/, '');
          if (!isKept(d) && fs.existsSync(d) && fs.statSync(d).isDirectory()) fs.rmSync(d, { recursive: true, force: true });
        } catch {
          /* ignore */
        }
      }
      say('ACTION', 'transcripts', `deleted ${n} of ${old.length} transcripts of automated runs older than ${cfg.transcriptDays} days (${mb(oldBytes)} MB)`, { done: { kind: 'transcripts', count: n, mb: Number(mb(oldBytes)) || 0 } });
    }, old);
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
    ...cfg.cacheDirs.map((c) => ({ name: c.name || c.path, path: resolveConfigured(c.path, cfg.baseDir), warnMB: c.warnMB || 2000, hint: c.hint || '' })),
  ];
  guard('caches', () => {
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
  });
  return findings;
}

// ---------------------------------------------------------------- one finished piece of work (--owner)

/** Why `--owner <path>` refuses a path: too broad to be one piece of work. Returns '' when the path is acceptable. */
export function ownerPathProblem(owner, cfg, home = os.homedir()) {
  const abs = path.resolve(owner);
  if (path.parse(abs).root === abs || abs.split(/[\\/]/).filter(Boolean).length < 3) return `${abs} is too broad (a drive root or a top-level folder); give the folder of one worktree or project`;
  if (isUnder(home, abs)) return `${abs} is or contains the home folder`;
  const roots = cfg.worktreeRoots.map((r) => resolveConfigured(r, cfg.baseDir));
  const keeps = cfg.keepPaths.map((p) => resolveConfigured(p, cfg.baseDir));
  if (roots.some((r) => isUnder(r, abs))) return `${abs} is or contains a whole worktree root; give the folder of one worktree`;
  if (keeps.some((k) => isUnder(k, abs))) return `${abs} contains a keep-listed path (keepPaths)`;
  return '';
}

/**
 * Cleanup after one finished worker: stop the dev servers, test browsers and orphaned shells whose command line
 * points into `ownerPath`, then remove that worktree if it is merged and clean (the "too young" wait does not apply:
 * the request is explicit). Each kind still needs its entry in `allowFix`. `dryRun` changes nothing.
 */
export function runOwner({ cfg, ownerPath, dryRun = false, hasConfig = true, now = Date.now(), procs = listProcesses(now), relist = () => listProcesses(Date.now()) }) {
  const findings = [];
  const say = (level, check, msg, extra) => findings.push({ level, check, msg, ...extra });
  const allowed = (k) => hasConfig && cfg.allowFix.includes(k);
  const owner = path.resolve(expandHome(ownerPath));
  const problem = ownerPathProblem(owner, cfg);
  if (problem) {
    say('WARN', 'owner', `--owner refused: ${problem} (nothing was changed)`);
    return findings;
  }
  const planned = procs ? planOwnerProcesses(procs, cfg, owner) : { servers: [], browsers: [], shells: [] };
  if (!procs) say('WARN', 'processes', 'could not read the process list, process checks skipped');
  else {
    const plan = planned;
    const describe = (list) => list.slice(0, 60).map((p) => `pid ${p.pid}, ${String(p.cmd || p.name).replace(/\s+/g, ' ').slice(0, 110)}`);
    const end = (list, key, what) => {
      if (!list.length) return say('OK', key, `no ${what} for ${owner}`);
      const extra = { leftover: true, count: list.length, items: describe(list) };
      if (!allowed(key)) return say('WARN', key, `${list.length} ${what} for ${owner} (cleanup "${key}" is not enabled in the config, nothing changed)`, extra);
      if (dryRun) return say('ACTION', key, `${list.length} ${what} for ${owner} would be stopped (dry run)`, extra);
      const fresh = stillSame(list, relist()); // same pid, command line and start time: a reused pid is never touched
      if (list.length > fresh.length) say('WARN', key, `${list.length - fresh.length} process(es) ended or changed since they were listed and were left alone`);
      if (!fresh.length) return;
      const r = stopProcesses(fresh.map((p) => p.pid));
      for (const pid of r.refused) {
        const w = (r.why && r.why[pid]) || explainKill('');
        say('WARN', key, `pid ${pid} could not be ended: ${w.reason}; ${w.hint}`);
      }
      say('ACTION', key, `stopped ${r.stopped} of ${fresh.length} ${what} for ${owner}`, { items: describe(fresh), done: { kind: key, count: r.stopped, mb: Math.round((sumMb(fresh) * r.stopped) / fresh.length) } });
    };
    end(plan.servers, 'servers', 'dev/test server process(es)');
    end(plan.browsers, 'browsers', 'test-browser process(es)');
    end(plan.shells, 'shells', 'orphaned shell process(es)');
  }

  // the worktree itself
  if (!fs.existsSync(path.join(owner, '.git'))) {
    say('OK', 'worktrees', fs.existsSync(owner) ? `${owner} is not a git worktree, left in place` : `${owner} is already gone`);
    return findings;
  }
  if (spawnSync('git', ['--version'], { stdio: 'ignore' }).status !== 0) return say('WARN', 'worktrees', 'git not found, worktree not checked'), findings;
  const keepPaths = cfg.keepPaths.map((p) => resolveConfigured(p, cfg.baseDir));
  const mine = new Set(protectedPids(listProcesses(Date.now()) || [], process.pid));
  const after = dryRun ? procs : relist(); // look again: what was just stopped no longer counts as "in use"
  const wouldStop = new Set(dryRun ? ['servers', 'browsers', 'shells'].filter(allowed).flatMap((k) => planned[k]).map((p) => p.pid) : []); // a dry run pretends they are already gone
  const others = after ? after.filter((p) => !mine.has(p.pid) && !wouldStop.has(p.pid)) : after;
  const w = inspectWorktree(owner, { cfg, procs: others, now, repoRef: makeRepoRef(cfg, false), isKept: worktreeKept(owner, keepPaths, cfg.worktreeRoots.map((r) => resolveConfigured(r, cfg.baseDir))), ignoreYoung: true });
  if (!w) return say('WARN', 'worktrees', `git could not read ${owner}; left in place`), findings;
  if (w.main) return say('OK', 'worktrees', `${owner} is a main checkout, not a linked worktree: left in place`), findings;
  const why = {
    'keep-config': 'it is on the keep-list',
    'keep-detached': 'its detached HEAD holds commits that are not in the base branch',
    'keep-protected': 'it is on a protected branch (main, develop, ...)',
    'keep-busy': 'a running process still uses it',
    'keep-unmerged': `its branch ${w.branch} has commits that are not in the base branch`,
    'keep-dirty': `it has work that is not safe in git (${w.dirt})`,
  };
  if (w.verdict !== 'remove') return say('WARN', 'worktrees', `worktree ${owner} kept: ${why[w.verdict] || w.verdict}`), findings;
  if (!allowed('worktrees')) return say('WARN', 'worktrees', `1 merged+clean worktree ${owner} (cleanup "worktrees" is not enabled in the config, nothing changed)`, { leftover: true, count: 1 }), findings;
  if (dryRun) return say('ACTION', 'worktrees', `worktree ${owner} is merged and clean and would be removed (dry run)`, { leftover: true, count: 1 }), findings;
  if (isUnder(process.cwd(), owner)) return say('WARN', 'worktrees', `worktree ${owner} kept: this command is running inside it`), findings;
  const item = { dir: owner, repo: w.repo, branch: w.branch, ref: w.ref };
  if (worktreeDirt(owner) || !stillMerged(item)) return say('WARN', 'worktrees', `worktree ${owner} kept: it changed while the cleanup ran`), findings;
  const r = git(['worktree', 'remove', owner], w.repo); // never --force
  if (!r.ok) return say('WARN', 'worktrees', `worktree ${owner} not removed (git refused or the folder is in use): ${r.err.split('\n')[0]}`), findings;
  const branchKept = w.branch && !git(['branch', '-d', w.branch], w.repo).ok;
  git(['worktree', 'prune'], w.repo);
  say('ACTION', 'worktrees', `removed merged+clean worktree ${owner}${w.branch ? ` and its branch ${w.branch}` : ' (detached HEAD, already in the base branch)'}`, { done: { kind: 'worktrees', count: 1, mb: 0 } });
  if (branchKept) say('WARN', 'worktrees', `local branch kept (git refused to delete): ${w.branch}`);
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
    console.log('Usage: good-roommate [--fix] [--json] [--quick] [--gain] [--config <file>] [--owner <folder> [--dry-run]]\nDefault is audit only. --quick checks stray processes only (a few seconds). --fix applies only the cleanups the config allows. --gain prints totals from past cleanups.\n--owner <folder> cleans up after one finished worker: stops the dev servers, test browsers and orphaned shells whose command line points into that folder, then removes that worktree if it is merged and clean (only kinds the config allows). --dry-run shows it without changing anything.');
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
  const oi = argv.indexOf('--owner');
  const ownerMode = oi >= 0;
  const ownerPath = ownerMode ? argv[oi + 1] : null;
  if (ownerMode && (!ownerPath || ownerPath.startsWith('--'))) {
    console.error('--owner needs the folder of the finished work, for example: --owner C:/work/worktrees/feature-login');
    return 2;
  }
  const what = ownerMode ? '--owner' : '--fix';
  const ci = argv.indexOf('--config');
  const info = findConfigInfo(ci >= 0 ? argv[ci + 1] : null);
  const cfgFile = info ? info.file : null;
  let user = null;
  const pre = [];
  if (cfgFile) {
    try {
      user = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    } catch (e) {
      pre.push({ level: 'WARN', check: 'config', msg: `config ${cfgFile} could not be read (${e.message}); running generic checks only` });
    }
  }
  const hasConfig = !!user && typeof user === 'object' && !Array.isArray(user);
  let fix = ownerMode ? !argv.includes('--dry-run') : argv.includes('--fix');
  if (user !== null && !hasConfig) pre.push({ level: 'WARN', check: 'config', msg: `config ${cfgFile} is not a JSON object; running generic checks only` });
  if (!cfgFile) pre.push({ level: 'WARN', check: 'config', msg: 'no config found: generic checks only, nothing will be fixed (to enable cleanups, copy examples/good-roommate.config.json from https://github.com/seven-cents/good-roommate to ~/.claude/, or ask the agent to run /roommate-setup)' });
  const problems = hasConfig ? configProblems(user) : [];
  for (const m of problems) pre.push({ level: 'WARN', check: 'config', msg: `config problem: ${m}` });
  if (fix && problems.length) {
    pre.push({ level: 'WARN', check: 'config', msg: `${what} was refused: correct the config problems above first (nothing was changed)` });
    fix = false;
  }
  if (fix && info && info.source === 'project') {
    pre.push({ level: 'WARN', check: 'config', msg: `${what} was refused: the config ${cfgFile} comes from the current folder, which could be a cloned project's file. Pass it with --config ${cfgFile} to use it on purpose (nothing was changed)` });
    fix = false;
  }
  const cfg = mergeConfig(hasConfig ? user : null, cfgFile ? path.dirname(path.resolve(cfgFile)) : null);
  const findings = [...pre, ...(ownerMode ? runOwner({ cfg, ownerPath, dryRun: !fix, hasConfig }) : runAudit({ cfg, fix, hasConfig, stateFile: waitingFile(), quick: argv.includes('--quick') && !fix }))];
  if (fix && !(user && user.ledger === false)) {
    try {
      appendLedger(findings);
    } catch {
      /* a ledger problem never blocks a cleanup */
    }
  }
  if (argv.includes('--json')) {
    console.log(JSON.stringify({ mode: ownerMode ? 'owner' : fix ? 'fix' : 'audit', config: hasConfig ? cfgFile : null, configSource: info ? info.source : null, summary: summarizeFindings(findings), findings }, null, 2));
  } else {
    console.log(cfgFile ? `config: ${cfgFile} (${info.source})` : 'config: none');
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
