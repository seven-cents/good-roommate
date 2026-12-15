// Leftovers from a session that crashed (no cleanup ran) must be noticed at the next session start.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { mergeConfig, runAudit } from '../scripts/good-roommate.mjs';
import { noticeFor, alreadyShown, scanNotice } from '../hooks/session-start.mjs';

const H = 3600e3;
const now = Date.UTC(2026, 0, 1, 12);
const proc = (o) => ({ pid: 100, ppid: 50, name: 'node', cmd: '', start: now, cpu: 0, mem: 1e6, ...o });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gr-scan-'));
const hookFile = new URL('../hooks/session-start.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

test('quick scan: looks only at processes (no memory, disk, worktree or cache checks) and marks leftovers', () => {
  const cfg = mergeConfig({ serverPatterns: ['my-dev-app'], serverMaxAgeHours: 4 });
  const procs = [proc({ pid: 3000, cmd: 'node C:\\work\\my-dev-app\\server.js', start: now - 6 * H })];
  const f = runAudit({ cfg, fix: false, now, procs, hasConfig: true, quick: true });
  assert.deepEqual([...new Set(f.map((x) => x.check))].sort(), ['browsers', 'helpers', 'servers', 'shells']);
  assert.ok(f.some((x) => x.check === 'servers' && x.leftover === true && x.level !== 'OK'));
  assert.ok(f.filter((x) => x.leftover).every((x) => x.level !== 'OK'));
  assert.ok(runAudit({ cfg, fix: false, now, procs, hasConfig: true }).some((x) => x.check === 'memory')); // the full audit still has them
});

test('quick scan: a browser whose parent is still running is not called a leftover', () => {
  const cfg = mergeConfig({ browserMaxAgeHours: 2 });
  const pw = (o) => proc({ name: 'chrome.exe', cmd: 'x\\ms-playwright\\chromium', ...o });
  const procs = [proc({ pid: 60, ppid: 1, name: 'claude.exe', cmd: 'claude' }), pw({ pid: 61, ppid: 60, start: now - 5 * H })];
  assert.equal(noticeFor(runAudit({ cfg, fix: false, now, procs, hasConfig: true, quick: true })), '');
});

test('quick scan: a browser whose parent is gone is reported', () => {
  const cfg = mergeConfig({});
  const procs = [proc({ pid: 61, ppid: 9999, name: 'chrome.exe', cmd: 'x\\ms-playwright\\chromium', start: now - 5 * H })];
  const n = noticeFor(runAudit({ cfg, fix: false, now, procs, hasConfig: true, quick: true }));
  assert.match(n, /read-only, nothing was changed/);
  assert.match(n, /leftover test-browser/);
  assert.match(n, /ask before stopping/);
});

test('notice: empty when nothing is left over, and unknown input never throws', () => {
  assert.equal(noticeFor([]), '');
  assert.equal(noticeFor([{ level: 'OK', check: 'servers', msg: 'none', leftover: true }]), '');
  assert.equal(noticeFor([{ level: 'WARN', check: 'memory', msg: 'tight' }]), '');
  assert.equal(noticeFor(null), '');
  assert.equal(noticeFor('x'), '');
});

test('notice: the same leftovers are mentioned once per 12 hours, a changed set right away', () => {
  const stamp = path.join(tmp(), 'stamp.json');
  assert.equal(alreadyShown(stamp, 'A', now), false);
  assert.equal(alreadyShown(stamp, 'A', now + 1 * H), true);
  assert.equal(alreadyShown(stamp, 'B', now + 2 * H), false);
  assert.equal(alreadyShown(stamp, 'B', now + 2 * H + 13 * H), false);
  assert.equal(alreadyShown(path.join(tmp(), 'no', 'such', 'dir', 'x.json'), 'A', now), false); // an unwritable stamp never throws
});

test('hook: a scan that fails, times out or prints junk gives no notice and never throws', () => {
  const d = tmp();
  const stamp = path.join(d, 's.json');
  const mk = (name, body) => {
    const f = path.join(d, name);
    fs.writeFileSync(f, body);
    return f;
  };
  assert.equal(scanNotice({ script: path.join(d, 'missing.mjs'), stampFile: stamp }), '');
  assert.equal(scanNotice({ script: mk('junk.mjs', 'console.log("not json")'), stampFile: stamp }), '');
  assert.equal(scanNotice({ script: mk('fail.mjs', 'process.exit(3)'), stampFile: stamp }), '');
  assert.equal(scanNotice({ script: mk('slow.mjs', 'setTimeout(() => {}, 60000)'), timeoutMs: 500, stampFile: stamp }), '');
  const good = mk('good.mjs', 'console.log(JSON.stringify({ findings: [{ level: "WARN", check: "shells", msg: "1 orphaned shell processes", leftover: true }] }))');
  assert.match(scanNotice({ script: good, stampFile: stamp }), /orphaned shell/);
  assert.equal(scanNotice({ script: good, stampFile: stamp }), ''); // already shown
});

test('hook: the real command prints the habit, and GOOD_ROOMMATE_SCAN=off / MODE=off silence the scan and the habit', () => {
  const run = (env) => spawnSync(process.execPath, [hookFile], { encoding: 'utf8', env: { ...process.env, ...env } });
  const on = run({ GOOD_ROOMMATE_MODE: 'lite', GOOD_ROOMMATE_SCAN: 'off' });
  assert.equal(on.status, 0);
  assert.match(on.stdout, /Good Roommate \(lite\)/);
  assert.doesNotMatch(on.stdout, /scan at session start/);
  assert.equal(run({ GOOD_ROOMMATE_MODE: 'off' }).stdout, '');
});

test('quick scan from the command line prints findings in under a few seconds and changes nothing', () => {
  const script = new URL('../scripts/good-roommate.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  const t = Date.now();
  const r = spawnSync(process.execPath, [script, '--quick', '--json'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  const j = JSON.parse(r.stdout);
  assert.equal(j.mode, 'audit');
  assert.ok(!j.findings.some((x) => ['memory', 'disk', 'caches', 'worktrees', 'transcripts'].includes(x.check)));
  assert.ok(Date.now() - t < 15000);
});
