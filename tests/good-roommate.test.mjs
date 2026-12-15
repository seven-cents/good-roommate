import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  matchesPattern, matchesAny, planProcesses, decideWorktree, parseWorktreeList, taskSignature,
  matchesSignature, hasSelfArchive, isOldEnough, parseClock, parsePs, mergeConfig, runAudit, emptyTree, skillBody, builtInSweepDays,
  appendLedger, summarizeLedger,
} from '../scripts/good-roommate.mjs';

const H = 3600e3;
const now = Date.UTC(2026, 0, 1, 12);
const proc = (o) => ({ pid: 100, ppid: 50, name: 'node', cmd: '', start: now, cpu: 0, mem: 1e6, ...o });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gr-test-'));

test('pattern matching: substring, case and slash insensitive, re: prefix', () => {
  assert.ok(matchesPattern('C:\\Work\\Preview.cjs --port 1', 'work/preview'));
  assert.ok(!matchesPattern('abc', 'xyz'));
  assert.ok(matchesPattern('vite --port 5173', 're:port \\d+'));
  assert.ok(!matchesPattern('abc', 're:(')); // bad regex never matches
  assert.ok(matchesAny('a b c', ['zzz', 'B']));
  assert.ok(!matchesAny('a', []));
});

test('helpers: orphaned MCP servers and background Claude sessions are reported, never stopped', () => {
  const cfg = mergeConfig({ allowFix: ['servers', 'browsers', 'shells', 'worktrees', 'husks', 'transcripts'] });
  const procs = [
    proc({ pid: 2000, ppid: 9999, name: 'node', cmd: 'node /x/notion-mcp-server/index.js', start: now - 3 * H, mem: 50 * 1048576 }), // parent gone
    proc({ pid: 2001, ppid: 2000, name: 'node', cmd: 'node /x/other-mcp-server/index.js', start: now - 3 * H }), // parent alive
    proc({ pid: 2002, ppid: 1, name: 'claude.exe', cmd: 'claude --replay-user-messages', start: now - 3 * H }), // orphaned session
    proc({ pid: 2003, ppid: 9999, name: 'node', cmd: 'node unrelated.js', start: now - 3 * H }), // not a helper
    proc({ pid: 2004, ppid: 9999, name: 'node', cmd: 'node a-mcp-server.js', start: now - 60e3 }), // too young
  ];
  const plan = planProcesses(procs, cfg, now, 1);
  assert.deepEqual(plan.helpers.map((p) => p.pid).sort(), [2000, 2002]);
  const kept = planProcesses(procs, mergeConfig({ keepProcessPatterns: ['notion'] }), now, 1);
  assert.deepEqual(kept.helpers.map((p) => p.pid), [2002]);
  const f = runAudit({ cfg, fix: true, now, procs, hasConfig: true }).find((x) => x.check === 'helpers');
  assert.equal(f.level, 'WARN');
  assert.match(f.msg, /2 possible orphaned helper/);
  assert.match(f.msg, /Report only/);
});

test('server and browser findings list each process (pid, age, command) so a person can confirm before --fix', () => {
  const cfg = mergeConfig({ serverPatterns: ['my-dev-app'], allowFix: ['servers'], serverMaxAgeHours: 4 });
  const procs = [proc({ pid: 3000, name: 'node', cmd: 'node   C:\\work\\my-dev-app\\server.js --port 5173', start: now - 6 * H })];
  const f = runAudit({ cfg, fix: false, now, procs, hasConfig: true }).find((x) => x.check === 'servers' && x.level === 'ACTION');
  assert.ok(f, 'server action finding exists');
  assert.equal(f.items.length, 1);
  assert.match(f.items[0], /^pid 3000, 6 h old, node C:\\work\\my-dev-app\\server\.js --port 5173$/);
  const notEnabled = runAudit({ cfg: mergeConfig({ serverPatterns: ['my-dev-app'], serverMaxAgeHours: 4 }), fix: false, now, procs, hasConfig: true }).find((x) => x.check === 'servers' && x.level === 'WARN');
  assert.ok(notEnabled && notEnabled.items.length === 1, 'items also shown when the cleanup is not enabled');
});

test('ledger: only completed cleanups are recorded; totals are summed; bad lines are skipped', () => {
  const dir = tmp();
  try {
    const file = path.join(dir, 'sub', 'ledger.jsonl');
    const findings = [
      { level: 'ACTION', msg: 'would', check: 'servers' }, // audit line, no done
      { level: 'ACTION', msg: 'stopped 2', check: 'servers', done: { kind: 'servers', count: 2, mb: 160 } },
      { level: 'ACTION', msg: 'removed 0', check: 'worktrees', done: { kind: 'worktrees', count: 0, mb: 0 } }, // nothing done
      { level: 'ACTION', msg: 'removed 3', check: 'worktrees', done: { kind: 'worktrees', count: 3, mb: 0 } },
    ];
    assert.equal(appendLedger(findings, file, 1700000000000), 2);
    assert.equal(appendLedger([], file), 0);
    fs.appendFileSync(file, 'not json\n{"kind":5}\n');
    const g = summarizeLedger(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(g.byKind, { servers: 2, worktrees: 3 });
    assert.equal(g.mb, 160);
    assert.equal(g.cleanups, 1);
    assert.equal(g.first, 1700000000000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('--fix writes the ledger and --gain reads it back; ledger:false switches it off', () => {
  const dir = tmp();
  try {
    const script = new URL('../scripts/good-roommate.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
    const env = { ...process.env, GOOD_ROOMMATE_HOME: path.join(dir, 'home') };
    const root = path.join(dir, 'wt');
    fs.mkdirSync(path.join(root, 'empty-husk'), { recursive: true });
    const cfg = path.join(dir, 'c.json');
    fs.writeFileSync(cfg, JSON.stringify({ worktreeRoots: [root], allowFix: ['husks'] }));
    const run = (...a) => spawnSync(process.execPath, [script, ...a], { encoding: 'utf8', env, timeout: 90000 });
    assert.match(run('--gain').stdout, /No cleanups recorded yet/);
    run('--config', cfg, '--fix');
    assert.match(run('--gain').stdout, /1 husks/);
    fs.mkdirSync(path.join(root, 'another-husk'));
    fs.writeFileSync(cfg, JSON.stringify({ worktreeRoots: [root], allowFix: ['husks'], ledger: false }));
    run('--config', cfg, '--fix');
    assert.match(run('--gain').stdout, /1 husks/, 'ledger:false must not add to the totals');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('session-start hook: full prints the habit, lite a short form, off nothing', () => {
  const hook = new URL('../hooks/session-start.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  const run = (mode) => spawnSync(process.execPath, [hook], { encoding: 'utf8', env: { ...process.env, GOOD_ROOMMATE_MODE: mode } });
  assert.match(run('full').stdout, /Keep a list of what you start/);
  const lite = run('lite').stdout;
  assert.match(lite, /Good Roommate \(lite\)/);
  assert.ok(lite.length < run('full').stdout.length);
  assert.equal(run('off').stdout, '');
  const cfg = JSON.parse(fs.readFileSync(new URL('../hooks/hooks.json', import.meta.url), 'utf8'));
  assert.match(cfg.hooks.SessionStart[0].hooks[0].command, /session-start\.mjs/);
});

test('built-in sweep days: reads cleanupPeriodDays, defaults to 30', () => {
  const dir = tmp();
  try {
    assert.equal(builtInSweepDays(dir), 30);
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ cleanupPeriodDays: 7 }));
    assert.equal(builtInSweepDays(dir), 7);
    fs.writeFileSync(path.join(dir, 'settings.json'), '{bad json');
    assert.equal(builtInSweepDays(dir), 30);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('servers: only configured patterns, old enough, never keep-listed or self', () => {
  const cfg = mergeConfig({ serverPatterns: ['dev-server'], keepProcessPatterns: ['keep-me'], serverMaxAgeHours: 4 });
  const procs = [
    proc({ pid: 1000, cmd: 'node dev-server.js', start: now - 5 * H }), // stale
    proc({ pid: 1001, cmd: 'node dev-server.js', start: now - 1 * H }), // young
    proc({ pid: 1002, cmd: 'node dev-server.js keep-me', start: now - 9 * H }), // kept
    proc({ pid: 1003, cmd: 'node other.js', start: now - 9 * H }), // not matched
    proc({ pid: 1004, name: 'bash', cmd: 'bash dev-server', start: now - 9 * H }), // wrong process name
    proc({ pid: 1005, cmd: 'node dev-server.js', start: now - 9 * H }), // is self
  ];
  const p = planProcesses(procs, cfg, now, 1005);
  assert.deepEqual(p.serversOld.map((x) => x.pid), [1000]);
  assert.equal(p.serversAll.length, 2);
});

test('servers: no patterns means nothing is matched', () => {
  const p = planProcesses([proc({ cmd: 'node anything', start: now - 99 * H })], mergeConfig({}), now, 1);
  assert.equal(p.serversAll.length, 0);
});

test('browsers: only parent-gone ones are leftovers; old ones with a live parent are report-only', () => {
  const cfg = mergeConfig({ browserMaxAgeHours: 2 });
  const pw = (o) => proc({ name: 'chrome.exe', cmd: 'x\\ms-playwright\\chromium', ...o });
  const procs = [
    proc({ pid: 50, name: 'parent', cmd: 'runner', start: now - 10 * H }),
    pw({ pid: 11, ppid: 50, start: now - 3 * H }), // too old
    pw({ pid: 12, ppid: 50, start: now - 0.5 * H }), // fine
    pw({ pid: 13, ppid: 999, start: now - 0.5 * H }), // parent gone
    pw({ pid: 14, ppid: 999, start: now - 60e3 }), // parent gone but brand new
    proc({ pid: 15, name: 'chrome.exe', cmd: 'chrome user browser', start: now - 99 * H }), // user's own, no pattern
  ];
  const plan = planProcesses(procs, cfg, now, 9999);
  assert.deepEqual(plan.browsersBad.map((x) => x.pid), [13]);
  assert.deepEqual(plan.browsersOld.map((x) => x.pid), [11]); // reported, never stopped: its parent is alive and it may be in use
});

test('browsers: keep-list wins', () => {
  const cfg = mergeConfig({ keepProcessPatterns: ['important'] });
  const procs = [proc({ name: 'chrome', cmd: 'ms-playwright important', start: now - 99 * H })];
  assert.equal(planProcesses(procs, cfg, now, 9999).browsersBad.length, 0);
});

test('shells: only configured names with a dead parent and enough age', () => {
  const cfg = mergeConfig({ shellNames: ['bash.exe'], shellMaxAgeHours: 1 });
  const procs = [
    proc({ pid: 10, name: 'bash.exe', ppid: 999, start: now - 6 * H }),
    proc({ pid: 11, name: 'bash.exe', ppid: 999, start: now - 0.2 * H }),
    proc({ pid: 12, name: 'bash.exe', ppid: 10, start: now - 5 * H }),
    proc({ pid: 13, name: 'zsh', ppid: 999, start: now - 5 * H }),
  ];
  assert.deepEqual(planProcesses(procs, cfg, now, 9999).shells.map((x) => x.pid), [10]);
});

test('own process and its parents are never selected', () => {
  const cfg = mergeConfig({ serverPatterns: ['x'] });
  const procs = [proc({ pid: 20, ppid: 21, cmd: 'node x', start: now - 99 * H }), proc({ pid: 21, ppid: 1, cmd: 'node x', start: now - 99 * H })];
  assert.equal(planProcesses(procs, cfg, now, 20).serversOld.length, 0);
});

test('cpu hogs reported by days of CPU', () => {
  const cfg = mergeConfig({ cpuWarnDays: 1 });
  const procs = [proc({ pid: 1, name: 'WebKitWebProcess.exe', cpu: 3 * 86400 }), proc({ pid: 2, name: 'node', cpu: 100 })];
  assert.deepEqual(planProcesses(procs, cfg, now, 9999).cpuHogs.map((x) => x.pid), [1]);
});

test('worktree decision: nothing unsafe is ever removed', () => {
  const base = { kept: false, young: false, branch: 'f', merged: true, dirty: false };
  assert.equal(decideWorktree(base), 'remove');
  assert.equal(decideWorktree({ ...base, dirty: true }), 'keep-dirty');
  assert.equal(decideWorktree({ ...base, merged: false }), 'keep-unmerged');
  assert.equal(decideWorktree({ ...base, merged: false, dirty: true }), 'keep-unmerged');
  assert.equal(decideWorktree({ ...base, branch: '' }), 'keep-detached');
  assert.equal(decideWorktree({ ...base, young: true }), 'keep-young');
  assert.equal(decideWorktree({ ...base, kept: true }), 'keep-config');
});

test('worktree list parsing', () => {
  const t = 'worktree /a\nHEAD abc\nbranch refs/heads/main\n\nworktree /b\nHEAD def\ndetached\n';
  assert.deepEqual(parseWorktreeList(t), [{ path: '/a', branch: 'main' }, { path: '/b', branch: '' }]);
});

test('age rule', () => {
  assert.ok(isOldEnough(now - 4 * 86400e3, now, 3));
  assert.ok(!isOldEnough(now - 2 * 86400e3, now, 3));
  assert.ok(!isOldEnough(0, now, 0)); // 0 days = disabled
});

test('task signature: recurring only, skips One-time and short lines', () => {
  const md = '---\nname: t\n---\n\nCheck the health feed and report anything unusual to the owner.\nmore';
  assert.equal(taskSignature(md), 'Check the health feed and report anythin');
  assert.equal(taskSignature('---\nname: t\n---\nOne-time: restart the server at midnight please ok'), null);
  assert.equal(taskSignature('---\nname: t\n---\nshort'), null);
  assert.equal(skillBody('no frontmatter\nline'), 'no frontmatter\nline');
});

test('signature matching, including JSON-escaped quotes', () => {
  const sig = 'Say "hello" to the nightly sweep and re';
  const head = JSON.stringify({ message: sig + 'port' });
  assert.ok(matchesSignature(head, [sig]));
  assert.ok(!matchesSignature('{"message":"something else entirely"}', [sig]));
});

test('self-archive detection', () => {
  assert.ok(hasSelfArchive('last step: archive_session self', ['archive_session']));
  assert.ok(!hasSelfArchive('nothing', ['archive_session']));
});

test('ps parsing and clock parsing', () => {
  assert.equal(parseClock('1-02:03:04'), 86400 + 7384);
  assert.equal(parseClock('05:10'), 310);
  const [p] = parsePs('  42     1  02:00:00  00:01:00  2048 /usr/bin/node server.js --x\n', now);
  assert.equal(p.pid, 42);
  assert.equal(p.name, 'node');
  assert.equal(p.start, now - 7200e3);
  assert.equal(p.mem, 2048 * 1024);
});

test('without a config nothing is fixable', () => {
  const dir = tmp();
  try {
    const cfg = mergeConfig({ worktreeRoots: [dir], allowFix: ['husks'] });
    fs.mkdirSync(path.join(dir, 'empty'));
    const f = runAudit({ cfg, fix: true, procs: [], hasConfig: false });
    assert.ok(fs.existsSync(path.join(dir, 'empty')));
    assert.ok(f.some((x) => x.level === 'WARN' && /not enabled/.test(x.msg)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('husk folders: audit reports, fix removes only empty ones inside the root', () => {
  const dir = tmp();
  try {
    fs.mkdirSync(path.join(dir, 'empty', 'sub'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'scratch'));
    fs.writeFileSync(path.join(dir, 'scratch', 'notes.txt'), 'keep');
    fs.mkdirSync(path.join(dir, 'kept'));
    const cfg = mergeConfig({ worktreeRoots: [dir], allowFix: ['husks'], keepPaths: [path.join(dir, 'kept')] });
    assert.ok(emptyTree(path.join(dir, 'empty')));
    const audit = runAudit({ cfg, fix: false, procs: [] });
    assert.ok(audit.some((x) => x.level === 'ACTION' && /would be cleaned/.test(x.msg)));
    assert.ok(fs.existsSync(path.join(dir, 'empty')));
    runAudit({ cfg, fix: true, procs: [] });
    assert.ok(!fs.existsSync(path.join(dir, 'empty')));
    assert.ok(fs.existsSync(path.join(dir, 'scratch', 'notes.txt')));
    assert.ok(fs.existsSync(path.join(dir, 'kept')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const pidAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

const hasGit = spawnSync('git', ['--version']).status === 0;
test('real git sandbox: merged+clean worktree removed, dirty and unmerged kept', { skip: !hasGit }, () => {
  const base = tmp();
  const g = (cwd, ...a) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  try {
    const repo = path.join(base, 'repo');
    const roots = path.join(base, 'wts');
    fs.mkdirSync(repo);
    fs.mkdirSync(roots);
    g(repo, 'init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(repo, 'a.txt'), '1');
    g(repo, 'add', '.');
    g(repo, 'commit', '-qm', 'one');
    g(repo, 'worktree', 'add', '-q', '-b', 'merged-clean', path.join(roots, 'merged-clean'));
    g(repo, 'worktree', 'add', '-q', '-b', 'merged-dirty', path.join(roots, 'merged-dirty'));
    g(repo, 'worktree', 'add', '-q', '-b', 'unmerged', path.join(roots, 'unmerged'));
    fs.writeFileSync(path.join(roots, 'merged-dirty', 'wip.txt'), 'x');
    fs.writeFileSync(path.join(roots, 'unmerged', 'b.txt'), '2');
    g(path.join(roots, 'unmerged'), 'add', '.');
    g(path.join(roots, 'unmerged'), 'commit', '-qm', 'two');
    const cfg = mergeConfig({ worktreeRoots: [roots], allowFix: ['worktrees'], worktreeMinAgeHours: 0, defaultBranch: 'main' });
    const audit = runAudit({ cfg, fix: false, procs: [] });
    assert.ok(audit.some((x) => /1 merged\+clean worktrees would be cleaned/.test(x.msg)), JSON.stringify(audit));
    assert.ok(audit.some((x) => /not safe in git \(kept\): merged-dirty/.test(x.msg)));
    assert.ok(audit.some((x) => /unmerged work \(kept\): unmerged/.test(x.msg)));
    assert.ok(fs.existsSync(path.join(roots, 'merged-clean')));
    runAudit({ cfg, fix: true, procs: [] });
    assert.ok(!fs.existsSync(path.join(roots, 'merged-clean')));
    assert.ok(fs.existsSync(path.join(roots, 'merged-dirty', 'wip.txt')));
    assert.ok(fs.existsSync(path.join(roots, 'unmerged', 'b.txt')));
    assert.ok(!g(repo, 'branch', '--list', 'merged-clean').trim());
    assert.ok(g(repo, 'branch', '--list', 'unmerged').trim());
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('live processes: audit stops nothing; --fix stops only the matched server, never a bystander or keep-listed one', () => {
  const id = Math.random().toString(16).slice(2, 10);
  const spawnIdle = (tag) =>
    spawnSync(process.execPath, ['-e', `const c=require('child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)','${tag}'],{detached:true,stdio:'ignore'});c.unref();console.log(c.pid)`], { encoding: 'utf8' }).stdout.trim();
  const dir = tmp();
  const pids = [];
  try {
    const srv = Number(spawnIdle(`gr-srv-${id}`));
    const kept = Number(spawnIdle(`gr-srv-${id}-keepme`));
    const other = Number(spawnIdle(`gr-other-${id}`));
    pids.push(srv, kept, other);
    sleepMs(2500);
    const cfgFile = path.join(dir, 'cfg.json');
    fs.writeFileSync(cfgFile, JSON.stringify({ serverPatterns: [`gr-srv-${id}`], keepProcessPatterns: ['keepme'], serverMaxAgeHours: 0.0001, allowFix: ['servers'] }));
    const script = new URL('../scripts/good-roommate.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
    const run = (...a) => spawnSync(process.execPath, [script, '--config', cfgFile, ...a], { encoding: 'utf8', timeout: 60000, env: { ...process.env, GOOD_ROOMMATE_HOME: path.join(dir, 'gr-home') } });
    const audit = run();
    assert.equal(audit.status === 0 || audit.status === 1, true, audit.stderr);
    assert.ok(pidAlive(srv) && pidAlive(kept) && pidAlive(other), 'audit must change nothing');
    run('--fix');
    assert.ok(!pidAlive(srv), 'matched server should be stopped');
    assert.ok(pidAlive(kept), 'keep-listed server must survive');
    assert.ok(pidAlive(other), 'unmatched process must survive');
  } finally {
    for (const p of pids) {
      try {
        process.kill(p);
      } catch {
        /* already gone */
      }
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('example hook and CLAUDE.md snippet are valid and the hook command runs', () => {
  const root = new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  const hook = JSON.parse(fs.readFileSync(path.join(root, 'examples', 'claude-hook.json'), 'utf8'));
  const cmd = hook.hooks.SessionEnd[0].hooks[0].command;
  assert.match(cmd, /good-roommate\.mjs/);
  const script = path.join(root, 'scripts', 'good-roommate.mjs');
  const run = spawnSync(process.execPath, [script], { encoding: 'utf8', timeout: 60000 });
  assert.equal(run.status, 0, run.stderr);
  const snippet = fs.readFileSync(path.join(root, 'examples', 'CLAUDE.md.snippet'), 'utf8');
  assert.match(snippet, /good-roommate habit/);
  const skill = fs.readFileSync(path.join(root, 'SKILL.md'), 'utf8');
  for (const s of ['process ID, or its port', 'First run (no config yet)', 'SessionEnd', 'CLAUDE.md.snippet']) assert.ok(skill.includes(s), s);
});
