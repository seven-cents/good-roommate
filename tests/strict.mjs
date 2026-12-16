// Strict end-to-end check in a throwaway sandbox: real processes, real git worktrees, fake home. Run: npm run strict. Never touches real data.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const CLI = new URL('../scripts/good-roommate.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const id = Math.random().toString(36).slice(2, 8);
const R = fs.mkdtempSync(path.join(os.tmpdir(), `grstrict-${id}-`));
const WT = path.join(R, 'wt');
const HOME = path.join(R, 'home');
const results = [];
const pids = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  [' + detail + ']' : ''}`); };
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const git = (cwd, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'core.autocrlf=false', ...a], { cwd, encoding: 'utf8' });
const alive = (p) => {
  try { process.kill(p, 0); } catch { return false; }
  if (process.platform !== 'win32') { // a stopped child that this process has not collected yet still answers signal 0
    const r = spawnSync('ps', ['-o', 'stat=', '-p', String(p)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    if (r.status === 0 && /^\s*Z/.test(r.stdout || '')) return false;
  }
  return true;
};

try {
  // ---------- git sandbox
  const repo = path.join(R, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'base\n');
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n');
  git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'base');
  fs.mkdirSync(WT, { recursive: true });
  const mk = (dir, branch, root = WT) => { const p = path.join(root, dir); git(repo, 'worktree', 'add', '-q', '-b', branch, p); return p; };
  const w = {};
  w.merged = mk('w1-merged', 'b-merged');
  w.spaces = mk('w 2 é ü spaces', 'b-spaces');
  w.dirty = mk('w3-dirty', 'b-dirty'); fs.writeFileSync(path.join(w.dirty, 'a.txt'), 'UNSAVED EDIT\n');
  w.untracked = mk('w4-untracked', 'b-untracked'); fs.writeFileSync(path.join(w.untracked, 'notes.txt'), 'UNTRACKED NOTES\n');
  w.unmerged = mk('w5-unmerged', 'b-unmerged'); fs.writeFileSync(path.join(w.unmerged, 'new.txt'), 'x\n'); git(w.unmerged, 'add', '-A'); git(w.unmerged, 'commit', '-q', '-m', 'unmerged work');
  w.detached = path.join(WT, 'w6-detached'); git(repo, 'worktree', 'add', '-q', '--detach', w.detached); fs.writeFileSync(path.join(w.detached, 'own.txt'), 'x\n'); git(w.detached, 'add', '-A'); git(w.detached, 'commit', '-q', '-m', 'commit that no branch points to');
  w.detMerged = path.join(WT, 'w13-detached-merged'); git(repo, 'worktree', 'add', '-q', '--detach', w.detMerged); // its branch was deleted at merge: the commit is already in main
  w.squash = mk('w7-squash', 'b-squash'); fs.writeFileSync(path.join(w.squash, 's.txt'), 's\n'); git(w.squash, 'add', '-A'); git(w.squash, 'commit', '-q', '-m', 'squash me');
  w.locked = mk('w8-locked', 'b-locked'); git(repo, 'worktree', 'lock', w.locked);
  w.ignored = mk('w9-ignored', 'b-ignored'); fs.mkdirSync(path.join(w.ignored, 'node_modules')); fs.writeFileSync(path.join(w.ignored, 'node_modules', 'x.js'), '1');
  w.staged = mk('w12-staged', 'b-staged'); fs.writeFileSync(path.join(w.staged, 'staged.txt'), 'STAGED ONLY'); git(w.staged, 'add', 'staged.txt');
  w.kept = mk('w10-kept', 'b-kept');
  const OUT = path.join(R, 'elsewhere'); fs.mkdirSync(OUT);
  w.outside = mk('w11-outside', 'b-outside', OUT);
  fs.mkdirSync(path.join(WT, 'husk-empty'));
  // squash-merge b-squash into main
  git(repo, 'merge', '--squash', 'b-squash'); git(repo, 'commit', '-q', '-m', 'squash merged');
  // age all worktree dirs so they are not "young"
  const old = new Date(Date.now() - 3 * 86400e3);
  for (const p of fs.readdirSync(WT)) { try { fs.utimesSync(path.join(WT, p), old, old); } catch {} }

  // ---------- fake home with scheduled task + transcripts
  const claude = path.join(HOME, '.claude');
  fs.mkdirSync(path.join(claude, 'scheduled-tasks', 'nightly'), { recursive: true });
  const PROMPT = 'Check the staging site every hour and report anything broken to the notes file.';
  fs.writeFileSync(path.join(claude, 'scheduled-tasks', 'nightly', 'SKILL.md'), `---\nname: nightly\n---\n${PROMPT}\nMore steps here.\n`);
  const proj = path.join(claude, 'projects', 'p1'); fs.mkdirSync(proj, { recursive: true });
  const proj2 = path.join(claude, 'projects', 'p2'); fs.mkdirSync(proj2, { recursive: true });
  const line = (t) => JSON.stringify({ type: 'user', message: { role: 'user', content: t } }) + '\n';
  const tr = { autoOld: path.join(proj, 'auto-old.jsonl'), humanOld: path.join(proj, 'human-old.jsonl'), autoNew: path.join(proj, 'auto-new.jsonl'), autoKept: path.join(proj2, 'auto-kept.jsonl'), autoOldDir: path.join(proj, 'auto-old') };
  fs.writeFileSync(tr.autoOld, line(PROMPT)); fs.mkdirSync(tr.autoOldDir); fs.writeFileSync(path.join(tr.autoOldDir, 'sub.txt'), 'sub');
  fs.writeFileSync(tr.humanOld, line('Help me refactor my login page and keep the tests green please'));
  fs.writeFileSync(tr.autoNew, line(PROMPT));
  fs.writeFileSync(tr.autoKept, line(PROMPT));
  const tOld = new Date(Date.now() - 10 * 86400e3);
  for (const f of [tr.autoOld, tr.humanOld, tr.autoKept]) fs.utimesSync(f, tOld, tOld);
  const tNew = new Date(Date.now() - 1 * 86400e3); fs.utimesSync(tr.autoNew, tNew, tNew);

  // ---------- real leftover processes (unique markers; the real machine's processes can never match)
  const MARK = `grstrict${id}`;
  const hog = `const b=Buffer.alloc(80*1024*1024,1);setInterval(()=>{b[0]++},60000)`;
  const run = (exe, marker) => { const c = spawn(exe, ['-e', hog, marker], { detached: true, stdio: 'ignore', windowsHide: true }); c.unref(); pids.push(c.pid); return c.pid; };
  const bin = path.join(R, 'bin'); fs.mkdirSync(bin); const fakeBrowser = path.join(bin, 'chromium-stand-in' + (process.platform === 'win32' ? '.exe' : '')); fs.copyFileSync(process.execPath, fakeBrowser);
  const servers = [run(process.execPath, `${MARK}-dev1`), run(process.execPath, `${MARK}-dev2`), run(process.execPath, `${MARK}-dev3`)];
  const kept = run(process.execPath, `${MARK}-dev-keepme`);
  const lookalike = run(process.execPath, `unrelated-app-${id}`);
  // a leftover browser has lost its parent: start it through a launcher that exits straight away
  const runOrphan = (exe, marker) => {
    const code = `const {spawn}=require('child_process');const c=spawn(process.argv[1],['-e',${JSON.stringify(hog)},process.argv[2]],{detached:true,stdio:'ignore',windowsHide:true});c.unref();console.log(c.pid)`;
    const r = spawnSync(process.execPath, ['-e', code, exe, marker], { encoding: 'utf8' });
    const pid = Number((r.stdout || '').trim());
    pids.push(pid);
    return pid;
  };
  const browsers = [runOrphan(fakeBrowser, `ms-playwright-${MARK}-a`), runOrphan(fakeBrowser, `ms-playwright-${MARK}-b`)];
  servers.push(runOrphan(process.execPath, `${MARK}-dev4`)); // a stale server whose parent is gone (what a crashed session leaves)
  const liveParentBrowser = run(fakeBrowser, `ms-playwright-${MARK}-c`); // its parent (this harness) is alive: possibly in use
  sleep(3000);
  const memBefore = os.freemem();

  const cfgFile = path.join(R, 'cfg.json');
  const cfg = { worktreeRoots: [WT], serverPatterns: [MARK], keepProcessPatterns: ['keepme'], serverMaxAgeHours: 0.00005, browserPatterns: [`ms-playwright-${MARK}`], browserMaxAgeHours: 0.00005, orphanGraceMinutes: 0.01,
    keepPaths: [w.kept], allowFix: ['servers', 'browsers', 'worktrees', 'husks', 'transcripts'], worktreeMinAgeHours: 0, transcriptDays: 3, defaultBranch: 'main', gitFetch: false, scheduledTasksDir: path.join(claude, 'scheduled-tasks') };
  fs.writeFileSync(cfgFile, JSON.stringify(cfg));
  const env = { ...process.env, USERPROFILE: HOME, HOME, HOMEDRIVE: path.parse(HOME).root.slice(0, 2), HOMEPATH: HOME.slice(2) };
  const cli = (...a) => spawnSync(process.execPath, [CLI, '--config', cfgFile, ...a], { encoding: 'utf8', env, timeout: 180000 });

  // PASS A: young protection (all worktrees brand new) -- run with default min age
  const youngCfg = path.join(R, 'cfg-young.json'); fs.writeFileSync(youngCfg, JSON.stringify({ ...cfg, worktreeMinAgeHours: 12, allowFix: ['worktrees'], serverPatterns: [], browserPatterns: ['zzz-none'] }));
  for (const p of fs.readdirSync(WT)) { try { const n = new Date(); fs.utimesSync(path.join(WT, p), n, n); } catch {} }
  const ya = spawnSync(process.execPath, [CLI, '--config', youngCfg, '--fix'], { encoding: 'utf8', env, timeout: 180000 });
  check('A: young worktrees (min age 12h) are all left alone even with --fix', fs.readdirSync(WT).length >= 10 && fs.existsSync(w.merged), ya.status === 0 ? '' : 'exit ' + ya.status);
  for (const p of fs.readdirSync(WT)) { try { fs.utimesSync(path.join(WT, p), old, old); } catch {} }

  // ---------- AUDIT must change nothing
  const snap = () => JSON.stringify({ wt: fs.readdirSync(WT).sort(), pids: pids.map(alive), tr: Object.values(tr).map((f) => fs.existsSync(f)), br: git(repo, 'branch', '--format=%(refname:short)').stdout });
  const s0 = snap();
  const au = cli('--json');
  check('audit exits 0 and prints valid JSON', au.status === 0 && (() => { try { JSON.parse(au.stdout); return true; } catch { return false; } })(), `exit ${au.status}`);
  check('AUDIT changes nothing (worktrees, processes, transcripts, branches)', snap() === s0);
  const text = cli();
  check('audit text lists each process to be stopped with pid, age and command line', /- pid \d+, [\d.]+ h old, .*grstrict/.test(text.stdout), (text.stdout.match(/- pid .*/) || [''])[0].slice(0, 100));
  const aj = JSON.parse(au.stdout); const lv = (c, l) => aj.findings.filter((f) => f.check === c && (!l || f.level === l));
  check('audit reports the stale servers as ACTION', lv('servers', 'ACTION').length >= 1, (lv('servers')[1] || lv('servers')[0] || {}).msg);
  check('audit reports leftover browsers as ACTION', lv('browsers', 'ACTION').length >= 1, (lv('browsers')[0] || {}).msg);
  check('audit warns about the scheduled task with no self-archive step', lv('scheduled-tasks', 'WARN').length === 1);

  // ---------- the next session start must notice leftovers of a session that never got to clean up (real orphans above), and change nothing
  const { scanNotice } = await import(pathToFileURL(path.join(path.dirname(CLI), '..', 'hooks', 'session-start.mjs')).href);
  const sScan = snap();
  const startNotice = scanNotice({ script: CLI, extraArgs: ['--config', cfgFile], stampFile: path.join(R, 'notice-stamp.json'), timeoutMs: 60000 });
  check('SESSION START: the quick scan reports the stale server and the orphaned browsers, read-only', /read-only, nothing was changed/.test(startNotice) && /stale dev\/test servers/.test(startNotice) && /leftover test-browser/.test(startNotice), startNotice.split('\n')[1]);
  check('SESSION START: the scan stopped nothing', snap() === sScan);
  check('SESSION START: a second start with the same leftovers stays quiet (no nagging)', scanNotice({ script: CLI, extraArgs: ['--config', cfgFile], stampFile: path.join(R, 'notice-stamp.json'), timeoutMs: 60000 }) === '');

  // ---------- a crashed session: its own processes are stopped by the next session; a live session's, kept ones and bystanders are not
  const gm = await import(pathToFileURL(CLI).href);
  const auto = await import(pathToFileURL(path.join(path.dirname(CLI), 'automation.mjs')).href);
  const sdir = path.join(R, 'sessions');
  const OWN = `grown${id}`;
  const rootCode = `const {spawn}=require('child_process');const fs=require('fs');const kids=process.argv.slice(3).map((m)=>spawn(process.execPath,['-e',process.argv[2],m],{detached:true,stdio:'ignore',windowsHide:true}).pid);fs.writeFileSync(process.env.KIDS_FILE,kids.join(','));setInterval(()=>{},1000)`;
  const startRoot = (name, markers) => {
    const kidsFile = path.join(R, `kids-${name}.txt`);
    const c = spawn(process.execPath, ['-e', rootCode, `${OWN}-${name}-root`, hog, ...markers], { detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, KIDS_FILE: kidsFile } });
    c.unref(); pids.push(c.pid);
    sleep(2500);
    const kids = fs.readFileSync(kidsFile, 'utf8').split(',').map(Number);
    pids.push(...kids);
    return { root: c.pid, kids };
  };
  const crashed = startRoot('crashed', [`${OWN}-own`, `${OWN}-kept`]);
  const livesess = startRoot('live', [`${OWN}-live-child`]);
  const bystander = run(process.execPath, `${OWN}-bystander`);
  sleep(1000);
  const before = gm.listProcesses();
  const rootOf = (pid) => before.find((p) => p.pid === pid);
  auto.registerSession({ dir: sdir, sessionId: 'e2e-crashed', root: rootOf(crashed.root) });
  auto.registerSession({ dir: sdir, sessionId: 'e2e-live', root: rootOf(livesess.root) });
  auto.trackSession({ dir: sdir, sessionId: 'e2e-crashed', root: rootOf(crashed.root), procs: before });
  auto.trackSession({ dir: sdir, sessionId: 'e2e-live', root: rootOf(livesess.root), procs: before });
  check("SESSION RECORD: a session's own processes are recorded through the process tree", JSON.parse(fs.readFileSync(path.join(sdir, 'e2e-crashed.json'), 'utf8')).procs.length === 2);
  auto.markKeep({ dir: sdir, root: rootOf(crashed.root), pids: [crashed.kids[1]], procs: before });
  process.kill(crashed.root); // the crash: the session's Claude process dies without running any cleanup
  sleep(1500);
  const sw = auto.sweepDead({ dir: sdir, procs: gm.listProcesses(), cfg: gm.mergeConfig({}), selfPid: process.pid });
  sleep(2500);
  check("CRASH SWEEP: the dead session's own process was stopped", !alive(crashed.kids[0]) && sw.stopped === 1);
  check('CRASH SWEEP: the process marked keep survives', alive(crashed.kids[1]));
  check("CRASH SWEEP: a live session's process and its record survive", alive(livesess.kids[0]) && alive(livesess.root) && fs.existsSync(path.join(sdir, 'e2e-live.json')));
  check('CRASH SWEEP: an unrelated process survives', alive(bystander));
  check("CRASH SWEEP: the dead session's record is removed", !fs.existsSync(path.join(sdir, 'e2e-crashed.json')));
  const endRes = auto.endSession({ dir: sdir, sessionId: 'e2e-live', procs: gm.listProcesses(), cfg: gm.mergeConfig({}), selfPid: process.pid });
  sleep(2500);
  check('SESSION END: a normal close stops what the session started and nothing else', endRes.stopped >= 1 && !alive(livesess.kids[0]) && alive(bystander));

  // ---------- FIX
  const fx = cli('--fix', '--json');
  sleep(2500);
  check('--fix exits 0', fx.status === 0, 'exit ' + fx.status);
  check('SERVERS: all 4 matching stale servers stopped', servers.every((p) => !alive(p)));
  check('SERVERS: keep-listed server survives', alive(kept));
  check('SERVERS: unrelated look-alike process survives', alive(lookalike));
  check('BROWSERS: both orphaned stand-in browsers stopped', browsers.every((p) => !alive(p)));
  check('BROWSERS: an old browser whose parent is still running is left alone (it may be in use)', alive(liveParentBrowser));
  const exists = (p) => fs.existsSync(p);
  check('WORKTREE merged+clean removed', !exists(w.merged));
  check('WORKTREE with spaces/unicode in its name, merged+clean, removed', !exists(w.spaces));
  check('WORKTREE with ignored node_modules only (clean) removed', !exists(w.ignored));
  check('WORKTREE dirty (unsaved edit) KEPT with content intact', exists(w.dirty) && fs.readFileSync(path.join(w.dirty, 'a.txt'), 'utf8').includes('UNSAVED EDIT'));
  check('WORKTREE with untracked file KEPT with content intact', exists(w.untracked) && exists(path.join(w.untracked, 'notes.txt')));
  check('WORKTREE with unmerged commit KEPT (branch and commit intact)', exists(w.unmerged) && git(repo, 'log', '--oneline', 'b-unmerged').stdout.includes('unmerged work'));
  check('WORKTREE with a staged-only change KEPT with content intact', exists(w.staged) && exists(path.join(w.staged, 'staged.txt')));
  check('WORKTREE detached HEAD with a commit of its own KEPT', exists(w.detached) && exists(path.join(w.detached, 'own.txt')));
  check('WORKTREE detached HEAD already in the base branch, clean, removed', !exists(w.detMerged));
  check('WORKTREE squash-merged KEPT (reported, not guessed)', exists(w.squash));
  check('WORKTREE locked KEPT', exists(w.locked));
  check('WORKTREE on keepPaths KEPT', exists(w.kept));
  check('WORKTREE outside the configured root untouched', exists(w.outside));
  check('empty husk folder removed', !exists(path.join(WT, 'husk-empty')));
  check('removed worktree branches that were merged are gone, unmerged branches remain', !git(repo, 'branch', '--list', 'b-merged').stdout.trim() && git(repo, 'branch', '--list', 'b-unmerged').stdout.includes('b-unmerged') && git(repo, 'branch', '--list', 'b-dirty').stdout.includes('b-dirty'));
  check('TRANSCRIPT old automated run deleted (with its sub folder)', !exists(tr.autoOld) && !exists(tr.autoOldDir));
  check('TRANSCRIPT old human conversation KEPT', exists(tr.humanOld));
  check('TRANSCRIPT recent automated run KEPT', exists(tr.autoNew));
  check('TRANSCRIPT automated run under keepPaths... (not in keepPaths here, expected deleted)', !exists(tr.autoKept));
  const memAfter = os.freemem();
  console.log(`MEMORY: free before fix ${(memBefore / 1048576).toFixed(0)} MB, after ${(memAfter / 1048576).toFixed(0)} MB (5 stand-ins allocated 80 MB each)`);

  // ---------- idempotence
  const s1 = snap();
  const fx2 = cli('--fix', '--json');
  check('second --fix is a no-op (idempotent) and exits 0', fx2.status === 0 && snap() === s1);

  // ---------- --owner: cleanup after one finished worker (real process, real worktree)
  const wo = mk('w14-owner', 'b-owner');
  const ownerProc = (() => { const c = spawn(process.execPath, ['-e', hog, `${MARK}-owner`, wo], { detached: true, stdio: 'ignore', windowsHide: true }); c.unref(); pids.push(c.pid); return c.pid; })();
  const lookalike2 = run(process.execPath, `${MARK}-owner-neighbour`); // a server of another worker: its command line does not point into wo
  sleep(2500);
  const od = cli('--owner', wo, '--dry-run');
  check('OWNER --dry-run names the server and the worktree and changes nothing', alive(ownerProc) && exists(wo) && /would be stopped/.test(od.stdout) && /would be removed/.test(od.stdout), (od.stdout.match(/ACTION.*/) || [''])[0].slice(0, 90));
  const ow = cli('--owner', wo, '--json');
  sleep(1500);
  check('OWNER stops that worker\'s server, removes its merged clean worktree and branch', !alive(ownerProc) && !exists(wo) && !git(repo, 'branch', '--list', 'b-owner').stdout.trim(), `exit ${ow.status}`);
  check('OWNER leaves the neighbour\'s server and other worktrees alone', alive(lookalike2) && alive(kept) && exists(w.dirty) && exists(w.unmerged));
  check('OWNER refuses a path that is a whole worktree root', /--owner refused/.test(cli('--owner', WT).stdout) && exists(w.dirty));

  // ---------- keepPaths that contain the worktree root (the app's own layout: main repo kept, <repo>/.claude/worktrees is the root)
  const inner = path.join(repo, '.claude', 'worktrees'); fs.mkdirSync(inner, { recursive: true });
  const wi = mk('w15-inside-keep', 'b-inside', inner);
  const innerCfg = path.join(R, 'cfg-inner.json'); fs.writeFileSync(innerCfg, JSON.stringify({ ...cfg, worktreeRoots: [inner], keepPaths: [repo], allowFix: ['worktrees'], serverPatterns: [], browserPatterns: ['zzz-none'] }));
  const ia = spawnSync(process.execPath, [CLI, '--config', innerCfg], { encoding: 'utf8', env, timeout: 180000 });
  check('KEEPPATHS containing the worktree root: audit warns which setting wins', /sits inside keepPaths/.test(ia.stdout), (ia.stdout.match(/.*sits inside.*/) || [''])[0].slice(0, 90));
  spawnSync(process.execPath, [CLI, '--config', innerCfg, '--fix'], { encoding: 'utf8', env, timeout: 180000 });
  check('KEEPPATHS containing the root: merged clean worktree in it is removed, the main checkout stays', !exists(wi) && exists(path.join(repo, '.git')));

  // ---------- hostile configs
  const bad = (name, content, args = []) => { const f = path.join(R, name + '.json'); fs.writeFileSync(f, content); const r = spawnSync(process.execPath, [CLI, '--config', f, ...args], { encoding: 'utf8', env, timeout: 120000 }); return r; };
  let r = bad('corrupt', '{not json', ['--fix']); check('corrupt config: no crash, nothing fixed, says so', r.status === 0 && /could not be read/.test(r.stdout), (r.stderr || '').slice(0, 80));
  r = bad('wrongtypes', JSON.stringify({ worktreeRoots: 'oops', serverPatterns: 5, allowFix: 'all', keepPaths: {}, helperPatterns: null }), ['--fix']); check('wrong-typed config values: no crash', r.status === 0, (r.stderr || '').slice(0, 120));
  r = bad('missingroots', JSON.stringify({ worktreeRoots: [path.join(R, 'does-not-exist'), path.join(R, 'cfg.json')], allowFix: ['worktrees', 'husks'] }), ['--fix']); check('missing root and a file given as a root: no crash', r.status === 0, (r.stderr || '').slice(0, 120));
  r = bad('unknownfix', JSON.stringify({ allowFix: ['everything', 'rm-rf'] }), ['--fix']); check('unknown allowFix keys are ignored harmlessly', r.status === 0);
  r = spawnSync(process.execPath, [CLI, '--fix'], { encoding: 'utf8', env, timeout: 120000, cwd: R }); check('no config at all + --fix: generic checks only, nothing changed', r.status === 0 && /no config found/.test(r.stdout));
  const t0 = Date.now(); r = cli(); check('audit completes in under 20 s', Date.now() - t0 < 20000, (Date.now() - t0) + ' ms');
} catch (e) {
  console.log('HARNESS ERROR', e.stack);
  results.push({ name: 'harness', ok: false, detail: String(e) });
} finally {
  for (const p of pids) { try { process.kill(p); } catch {} }
  sleep(1500);
  const left = pids.filter(alive);
  try { git(path.join(R, 'repo'), 'worktree', 'prune'); } catch {}
  try { fs.rmSync(R, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch (e) { console.log('cleanup error', e.message); }
  console.log(`CLEANUP: survivors ${left.length}, sandbox exists ${fs.existsSync(R)}`);
  const f = results.filter((x) => !x.ok);
  console.log(`\nTOTAL ${results.length}  PASS ${results.length - f.length}  FAIL ${f.length}`);
  for (const x of f) console.log('FAILED: ' + x.name + ' ' + x.detail);
  if (f.length) process.exitCode = 1;
}
