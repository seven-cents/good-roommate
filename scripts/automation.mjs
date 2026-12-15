#!/usr/bin/env node
// Automatic housekeeping for Claude Code hooks. Zero dependencies, Node 18+.
//
// How it stays safe without asking: it only ever stops processes that a session PROVABLY started, meaning
// processes that were descendants of that session's own Claude process. Each session keeps a small record
// (~/.good-roommate/sessions/<id>.json) of those processes, refreshed at the end of every turn.
//   end    when a session closes normally, stop what it started and did not mark "keep"
//   start  when a session starts, stop what DEAD sessions left behind (a crash or force-close never ran `end`)
//   track  refresh the record (Stop hook, throttled)
//   keep   mark processes the user asked to leave running (the agent runs this)
// A record is matched by pid, command line and start time, so a reused pid is never touched, and a session
// whose Claude process is still alive is never swept. GOOD_ROOMMATE_AUTO=off or "autoClean": false in the config
// turns all automatic stopping off.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { listProcesses, stopProcesses, stillSame, protectedPids, mergeConfig, matchesAny, appendLedger, findConfigInfo, configProblems } from './good-roommate.mjs';

const DAY = 86400e3;
const END_REASONS_THAT_KEEP_THE_PROCESS_ALIVE = ['clear', 'resume'];

export const sessionsDir = (env = process.env) => path.join(env.GOOD_ROOMMATE_HOME || path.join(os.homedir(), '.good-roommate'), 'sessions');
const safeName = (id) => String(id || 'unknown').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
const fileFor = (dir, id) => path.join(dir, safeName(id) + '.json');
const cap = (s) => String(s || '').slice(0, 2000);
const brief = (p) => ({ pid: p.pid, name: String(p.name || ''), start: p.start, cmd: cap(p.cmd), mem: p.mem || 0 });
/** Windows console hosts appear under every console child and close with it: never recorded, never counted. */
const isNoise = (p) => /^(conhost|openconsole)(\.exe)?$/i.test(String(p.name || ''));
/** The recorded processes that are still the same process now (same pid, command line and start time). */
const live = (planned, procs) => stillSame(planned, procs.map((p) => ({ ...p, cmd: cap(p.cmd) })));

/** Whether automation may stop things: switched off by GOOD_ROOMMATE_AUTO=off or "autoClean": false; a broken or project-folder config means "off". */
export function autoSettings(env = process.env) {
  const off = (reason) => ({ enabled: false, reason, cfg: mergeConfig(null) });
  if (String(env.GOOD_ROOMMATE_AUTO || 'on').toLowerCase() === 'off') return off('GOOD_ROOMMATE_AUTO=off');
  const info = findConfigInfo(null);
  let user = null;
  if (info && info.source !== 'project') {
    try {
      user = JSON.parse(fs.readFileSync(info.file, 'utf8'));
    } catch {
      return off('config could not be read');
    }
    if (configProblems(user).length) return off('config has problems');
  }
  return { enabled: !(user && user.autoClean === false), reason: '', cfg: mergeConfig(user, user && info ? path.dirname(info.file) : null) };
}

/** The nearest ancestor of selfPid that is a Claude Code process, or null. */
export function findRoot(procs, selfPid = process.pid) {
  const by = new Map(procs.map((p) => [p.pid, p]));
  const seen = new Set();
  let cur = by.get(selfPid) ? by.get(selfPid).ppid : null;
  while (cur && by.has(cur) && !seen.has(cur)) {
    seen.add(cur);
    const p = by.get(cur);
    const first = String(p.cmd || '').trim().split(/\s+/)[0].replace(/^"|"$/g, '');
    if (/^claude(\.exe)?$/i.test(path.basename(String(p.name || ''))) || /(^|[\\/])claude(\.exe)?$/i.test(first)) return p;
    cur = p.ppid;
  }
  return null;
}

/** Every process below rootPid in the process tree (children, grandchildren, ...), not including the root. */
export function descendants(procs, rootPid) {
  const kids = new Map();
  for (const p of procs) {
    if (!kids.has(p.ppid)) kids.set(p.ppid, []);
    kids.get(p.ppid).push(p);
  }
  const out = [];
  const seen = new Set([rootPid]);
  const queue = [rootPid];
  while (queue.length) {
    for (const c of kids.get(queue.shift()) || []) {
      if (seen.has(c.pid)) continue;
      seen.add(c.pid);
      out.push(c);
      queue.push(c.pid);
    }
  }
  return out;
}

function readRecord(f) {
  try {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (j && j.v === 1 && j.root && typeof j.root.pid === 'number' && Array.isArray(j.procs)) return j;
  } catch {
    /* missing or damaged */
  }
  return null;
}

function writeRecord(f, j) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f + '.tmp', JSON.stringify(j));
  fs.renameSync(f + '.tmp', f);
}

export function registerSession({ dir = sessionsDir(), sessionId, root, now = Date.now() }) {
  const j = { v: 1, sessionId, root: brief(root), created: now, updated: now, procs: [], keep: [] };
  writeRecord(fileFor(dir, sessionId), j);
  return j;
}

/** True when the record is older than minGapMs (so the Stop hook can skip the process listing). */
export function trackDue({ dir = sessionsDir(), sessionId, now = Date.now(), minGapMs = 45000 }) {
  const j = readRecord(fileFor(dir, sessionId));
  return !j || now - j.updated >= minGapMs;
}

/** Refresh the record: everything below the session's Claude process, plus earlier entries that are still the same process. */
export function trackSession({ dir = sessionsDir(), sessionId, root, procs, now = Date.now(), selfPid = process.pid }) {
  const f = fileFor(dir, sessionId);
  const j = readRecord(f) || { v: 1, sessionId, created: now, procs: [], keep: [] };
  j.root = brief(root);
  const prot = protectedPids(procs, selfPid);
  const map = new Map();
  for (const p of live(j.procs, procs)) map.set(`${p.pid}:${p.start}`, p);
  for (const p of descendants(procs, root.pid)) if (!prot.has(p.pid) && !isNoise(p)) map.set(`${p.pid}:${p.start}`, brief(p));
  j.procs = [...map.values()].slice(-300);
  j.keep = (j.keep || []).filter((pid) => procs.some((p) => p.pid === pid));
  j.updated = now;
  writeRecord(f, j);
  return j;
}

/** Recorded processes that may be stopped: still the same process, not protected, not marked keep, not on the keep list. */
export function ownedTargets(j, procs, cfg, selfPid = process.pid, extra = []) {
  const prot = protectedPids(procs, selfPid);
  const keep = new Set(j.keep || []);
  const seen = new Set();
  return [...live(j.procs, procs), ...extra]
    .filter((p) => {
      if (seen.has(p.pid)) return false;
      seen.add(p.pid);
      return !prot.has(p.pid) && !keep.has(p.pid) && p.pid > 4 && p.pid !== j.root.pid && !matchesAny(p.cmd, cfg.keepProcessPatterns) && !matchesAny(p.name, cfg.keepProcessPatterns);
    })
    .map((p) => ({ pid: p.pid, name: p.name, start: p.start, cmd: p.cmd, mem: p.mem || 0 }));
}

/** A normal close: stop what this session started and did not mark keep, then forget the record. */
export function endSession({ dir = sessionsDir(), sessionId, procs, cfg, selfPid = process.pid, stop = stopProcesses }) {
  const f = fileFor(dir, sessionId);
  const j = readRecord(f);
  if (!j) return { targets: [], stopped: 0, refused: [] };
  const rootAlive = live([j.root], procs).length > 0;
  const current = rootAlive ? descendants(procs, j.root.pid).filter((p) => !isNoise(p)).map(brief) : [];
  const targets = ownedTargets(j, procs, cfg, selfPid, current);
  const r = targets.length ? stop(targets.map((p) => p.pid)) : { stopped: 0, refused: [] };
  try {
    fs.unlinkSync(f);
  } catch {
    /* already gone */
  }
  return { targets, stopped: r.stopped, refused: r.refused || [] };
}

/** At a session start: sessions whose Claude process is gone never ran `end` (crash, force-close). Stop what they left, drop old records. */
export function sweepDead({ dir = sessionsDir(), procs, cfg, now = Date.now(), selfPid = process.pid, stop = stopProcesses }) {
  const result = { targets: [], stopped: 0, refused: [] };
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {
    return result;
  }
  for (const n of names) {
    const f = path.join(dir, n);
    const j = readRecord(f);
    if (!j) {
      try {
        if (now - fs.statSync(f).mtimeMs > 14 * DAY) fs.unlinkSync(f);
      } catch {
        /* ignore */
      }
      continue;
    }
    if (live([j.root], procs).length > 0) continue; // that session is still running: never touch what it started
    const targets = ownedTargets(j, procs, cfg, selfPid);
    if (targets.length) {
      const r = stop(targets.map((p) => p.pid));
      result.targets.push(...targets);
      result.stopped += r.stopped;
      result.refused.push(...(r.refused || []));
    }
    try {
      fs.unlinkSync(f);
    } catch {
      /* ignore */
    }
  }
  return result;
}

/** Session start: sweep what dead sessions left, then register this one. */
export function startSession({ dir = sessionsDir(), sessionId, procs, root, cfg, enabled = true, now = Date.now(), selfPid = process.pid, stop = stopProcesses }) {
  const swept = enabled ? sweepDead({ dir, procs, cfg, now, selfPid, stop }) : { targets: [], stopped: 0, refused: [] };
  if (root) registerSession({ dir, sessionId, root, now });
  return swept;
}

/** Mark processes the user asked to leave running; returns how many were marked. */
export function markKeep({ dir = sessionsDir(), root, pids, procs }) {
  let marked = 0;
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {
    return 0;
  }
  for (const n of names) {
    const f = path.join(dir, n);
    const j = readRecord(f);
    if (!j || j.root.pid !== root.pid) continue;
    for (const pid of pids) if (procs.some((p) => p.pid === pid) && !j.keep.includes(pid)) (j.keep.push(pid), marked++);
    writeRecord(f, j);
  }
  return marked;
}

/** A short plain-words summary of stopped processes, for the notice and the ledger. */
export function summarize(targets) {
  const by = {};
  for (const p of targets) by[String(p.name || 'process')] = (by[String(p.name || 'process')] || 0) + 1;
  return Object.entries(by).map(([k, n]) => `${n} ${k}`).join(', ');
}

function readHookInput() {
  try {
    if (process.stdin.isTTY) return {};
    const t = fs.readFileSync(0, 'utf8');
    return t.trim() ? JSON.parse(t) : {};
  } catch {
    return {};
  }
}

function recordGain(targets, stopped) {
  if (!stopped) return;
  try {
    const mb = Math.round(targets.reduce((a, p) => a + (p.mem || 0), 0) / 1048576);
    appendLedger([{ done: { kind: 'session-processes', count: stopped, mb } }]);
  } catch {
    /* a ledger problem never blocks housekeeping */
  }
}

export function main(argv = process.argv.slice(2)) {
  const [cmd, ...rest] = argv;
  const input = ['track', 'end'].includes(cmd) ? readHookInput() : {};
  const settings = autoSettings();
  const procs = listProcesses();
  if (!procs) return 0;
  const root = findRoot(procs, process.pid);
  if (cmd === 'keep') {
    const pids = rest.map(Number).filter((n) => Number.isInteger(n) && n > 4);
    if (!root || !pids.length) {
      console.log('Usage: node automation.mjs keep <pid...> (run from inside a Claude Code session)');
      return 0;
    }
    const n = markKeep({ root, pids, procs });
    console.log(n ? `Marked ${n} process(es) to keep; automation will not stop them.` : 'Nothing marked: those pids are not running or the session has no record yet.');
    return 0;
  }
  if (!settings.enabled || !input.session_id || !root) return 0;
  if (cmd === 'track') {
    if (trackDue({ sessionId: input.session_id })) trackSession({ sessionId: input.session_id, root, procs });
  } else if (cmd === 'end') {
    if (END_REASONS_THAT_KEEP_THE_PROCESS_ALIVE.includes(String(input.reason || ''))) return 0; // /clear and resume keep the same Claude process running
    const r = endSession({ sessionId: input.session_id, procs, cfg: settings.cfg });
    recordGain(r.targets, r.stopped);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    process.exitCode = main();
  } catch {
    process.exitCode = 0; // a hook must never break a session
  }
}
