// Automatic housekeeping: only what a session provably started is stopped, and never while that session is alive.
// Every test here uses fake process lists and a recording stand-in for the stop step: no real process is touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mergeConfig } from '../scripts/good-roommate.mjs';
import { findRoot, descendants, registerSession, trackSession, trackDue, endSession, sweepDead, startSession, markKeep, summarize } from '../scripts/automation.mjs';

const H = 3600e3;
const now = Date.UTC(2026, 0, 1, 12);
const proc = (o) => ({ pid: 100, ppid: 50, name: 'node', cmd: 'node x.js', start: now - H, cpu: 0, mem: 5 * 1048576, ...o });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gr-auto-'));
const cfg = mergeConfig({});
/** A fake stop that records what it was asked to end. */
const recorder = () => {
  const asked = [];
  return { asked, stop: (pids) => (asked.push(...pids), { stopped: pids.length, refused: [] }) };
};

// a session: claude (pid 10) -> shell (11) -> server (12); test browser (13); the hook runs below claude too (pid 90)
const claude = proc({ pid: 10, ppid: 1, name: 'claude.exe', cmd: 'claude --resume', start: now - 5 * H });
const world = (extra = []) => [
  claude,
  proc({ pid: 11, ppid: 10, name: 'bash.exe', cmd: 'bash -c run', start: now - 4 * H }),
  proc({ pid: 12, ppid: 11, cmd: 'node server.js', start: now - 4 * H }),
  proc({ pid: 13, ppid: 10, name: 'chrome.exe', cmd: 'chrome --test', start: now - 3 * H }),
  proc({ pid: 90, ppid: 10, cmd: 'node hook.mjs', start: now - 1000 }),
  proc({ pid: 500, ppid: 1, name: 'notepad.exe', cmd: 'notepad', start: now - 9 * H }), // unrelated
  ...extra,
];

test('findRoot: the nearest Claude ancestor of the hook, or null', () => {
  assert.equal(findRoot(world(), 90).pid, 10);
  assert.equal(findRoot(world(), 12).pid, 10);
  assert.equal(findRoot(world(), 500), null);
  assert.equal(findRoot([proc({ pid: 90, ppid: 7 })], 90), null);
  const unixClaude = proc({ pid: 20, ppid: 1, name: 'node', cmd: '/home/u/.local/bin/claude --flag' });
  assert.equal(findRoot([unixClaude, proc({ pid: 91, ppid: 20 })], 91).pid, 20);
});

test('descendants: children, grandchildren, never the root or unrelated processes', () => {
  assert.deepEqual(descendants(world(), 10).map((p) => p.pid).sort((a, b) => a - b), [11, 12, 13, 90]);
});

test('track: records what the session started (without the hook itself); earlier entries survive a reparenting', () => {
  const dir = tmp();
  registerSession({ dir, sessionId: 's1', root: claude, now });
  let j = trackSession({ dir, sessionId: 's1', root: claude, procs: world(), now, selfPid: 90 });
  assert.deepEqual(j.procs.map((p) => p.pid).sort((a, b) => a - b), [11, 12, 13]);
  // the shell exits, the server is now an orphan (parent gone): it stays on the record
  const later = world().filter((p) => p.pid !== 11).map((p) => (p.pid === 12 ? { ...p, ppid: 1 } : p));
  j = trackSession({ dir, sessionId: 's1', root: claude, procs: later, now: now + 60000, selfPid: 90 });
  assert.ok(j.procs.some((p) => p.pid === 12));
  assert.ok(!j.procs.some((p) => p.pid === 11)); // gone
  assert.equal(trackDue({ dir, sessionId: 's1', now: now + 70000, minGapMs: 45000 }), false);
  assert.equal(trackDue({ dir, sessionId: 's1', now: now + 200000, minGapMs: 45000 }), true);
  assert.equal(trackDue({ dir, sessionId: 'never-seen', now }), true);
});

test('track: Windows console hosts (conhost) are not recorded', () => {
  const dir = tmp();
  const procs = world([proc({ pid: 14, ppid: 12, name: 'conhost.exe', cmd: 'conhost 0x4', start: now - 4 * H }), proc({ pid: 15, ppid: 13, name: 'OpenConsole.exe', cmd: 'OpenConsole', start: now - 3 * H })]);
  const j = trackSession({ dir, sessionId: 'n1', root: claude, procs, now, selfPid: 90 });
  assert.deepEqual(j.procs.map((p) => p.pid).sort((a, b) => a - b), [11, 12, 13]);
});

test('end: stops what the session started, keeps marked pids and keep-listed patterns, leaves the rest of the machine alone', () => {
  const dir = tmp();
  registerSession({ dir, sessionId: 's2', root: claude, now });
  trackSession({ dir, sessionId: 's2', root: claude, procs: world(), now, selfPid: 90 });
  assert.equal(markKeep({ dir, root: claude, pids: [13], procs: world() }), 1);
  const rec = recorder();
  const r = endSession({ dir, sessionId: 's2', procs: world(), cfg, selfPid: 90, stop: rec.stop });
  assert.deepEqual(rec.asked.sort((a, b) => a - b), [11, 12]); // 13 is marked keep; 10 (root), 90 (hook), 500 (unrelated) untouched
  assert.equal(r.stopped, 2);
  assert.equal(fs.readdirSync(dir).length, 0); // record removed
  registerSession({ dir, sessionId: 's3', root: claude, now });
  trackSession({ dir, sessionId: 's3', root: claude, procs: world(), now, selfPid: 90 });
  const rec2 = recorder();
  endSession({ dir, sessionId: 's3', procs: world(), cfg: mergeConfig({ keepProcessPatterns: ['server.js'] }), selfPid: 90, stop: rec2.stop });
  assert.ok(!rec2.asked.includes(12));
});

test('end: a process started after the last record is still found through the live process tree', () => {
  const dir = tmp();
  registerSession({ dir, sessionId: 's4', root: claude, now });
  const rec = recorder();
  endSession({ dir, sessionId: 's4', procs: world(), cfg, selfPid: 90, stop: rec.stop });
  assert.deepEqual(rec.asked.sort((a, b) => a - b), [11, 12, 13]);
});

test('end: nothing recorded means nothing stopped, and a missing record never throws', () => {
  const rec = recorder();
  assert.equal(endSession({ dir: tmp(), sessionId: 'none', procs: world(), cfg, stop: rec.stop }).stopped, 0);
  assert.deepEqual(rec.asked, []);
});

test("sweep: a dead session's leftovers are stopped; a live session's are never touched", () => {
  const dir = tmp();
  registerSession({ dir, sessionId: 'dead', root: claude, now });
  trackSession({ dir, sessionId: 'dead', root: claude, procs: world(), now, selfPid: 90 });
  const otherClaude = proc({ pid: 30, ppid: 1, name: 'claude.exe', cmd: 'claude', start: now - 2 * H });
  registerSession({ dir, sessionId: 'alive', root: otherClaude, now });
  const aliveProcs = [otherClaude, proc({ pid: 31, ppid: 30, cmd: 'node other-session-server.js', start: now - H })];
  trackSession({ dir, sessionId: 'alive', root: otherClaude, procs: [...world(), ...aliveProcs], now, selfPid: 90 });
  // the first session crashed: its claude process (pid 10) is gone, its server (12) and browser (13) survive as orphans
  const after = [...world().filter((p) => ![10, 11, 90].includes(p.pid)).map((p) => ({ ...p, ppid: 1 })), ...aliveProcs, proc({ pid: 777, ppid: 1, cmd: 'node new-hook.mjs', start: now })];
  const rec = recorder();
  const r = sweepDead({ dir, procs: after, cfg, selfPid: 777, stop: rec.stop });
  assert.deepEqual(rec.asked.sort((a, b) => a - b), [12, 13]);
  assert.equal(r.stopped, 2);
  assert.deepEqual(fs.readdirSync(dir), ['alive.json']); // the live session's record stays
});

test('sweep: a pid reused by a different process is never stopped (command line and start time must match)', () => {
  const dir = tmp();
  registerSession({ dir, sessionId: 'dead2', root: claude, now });
  trackSession({ dir, sessionId: 'dead2', root: claude, procs: world(), now, selfPid: 90 });
  const reused = [proc({ pid: 12, ppid: 1, name: 'node', cmd: 'node my-new-work.js', start: now - 60000 }), proc({ pid: 13, ppid: 1, name: 'chrome.exe', cmd: 'chrome --test', start: now - 30000 })];
  const rec = recorder();
  sweepDead({ dir, procs: reused, cfg, selfPid: 777, stop: rec.stop });
  assert.deepEqual(rec.asked, []);
});

test('sweep: damaged records are ignored, old damaged ones removed; a root pid reused by a new process still counts as dead', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'junk.json'), '{ not json');
  fs.writeFileSync(path.join(dir, 'old.json'), 'also junk');
  const longAgo = new Date(now - 30 * 86400e3);
  fs.utimesSync(path.join(dir, 'old.json'), longAgo, longAgo);
  registerSession({ dir, sessionId: 'dead3', root: claude, now });
  trackSession({ dir, sessionId: 'dead3', root: claude, procs: world(), now, selfPid: 90 });
  const reusedRoot = [proc({ pid: 10, ppid: 1, name: 'claude.exe', cmd: 'claude --other', start: now - 10 * 60000 }), proc({ pid: 12, ppid: 1, cmd: 'node server.js', start: now - 4 * H })];
  const rec = recorder();
  sweepDead({ dir, procs: reusedRoot, cfg, selfPid: 777, now: now + 60000, stop: rec.stop });
  assert.deepEqual(rec.asked, [12]);
  assert.ok(fs.existsSync(path.join(dir, 'junk.json')));
  assert.ok(!fs.existsSync(path.join(dir, 'old.json')));
});

test('start: sweeps dead sessions and registers this one; stops nothing when automation is off', () => {
  const dir = tmp();
  registerSession({ dir, sessionId: 'dead4', root: claude, now });
  trackSession({ dir, sessionId: 'dead4', root: claude, procs: world(), now, selfPid: 90 });
  const orphans = world().filter((p) => ![10, 11, 90].includes(p.pid)).map((p) => ({ ...p, ppid: 1 }));
  const newClaude = proc({ pid: 60, ppid: 1, name: 'claude.exe', cmd: 'claude', start: now });
  const off = recorder();
  startSession({ dir, sessionId: 'new', procs: orphans, root: newClaude, cfg, enabled: false, stop: off.stop });
  assert.deepEqual(off.asked, []);
  assert.ok(fs.existsSync(path.join(dir, 'new.json')));
  assert.ok(fs.existsSync(path.join(dir, 'dead4.json'))); // untouched while off
  const on = recorder();
  const r = startSession({ dir, sessionId: 'new', procs: orphans, root: newClaude, cfg, enabled: true, now, stop: on.stop });
  assert.deepEqual(on.asked.sort((a, b) => a - b), [12, 13]);
  assert.match(summarize(r.targets), /node/);
});
