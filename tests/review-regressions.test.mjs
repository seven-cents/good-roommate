// Regression tests for the findings of the independent adversarial safety review (2026-12-14).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  runAudit, mergeConfig, configProblems, matchesPattern, transcriptIsAutomated, removeEmptyTree, stillSame,
  worktreeDirtReason, isProtectedBranch, resolveConfigured,
} from '../scripts/good-roommate.mjs';

const hasGit = spawnSync('git', ['--version']).status === 0;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gr-rev-'));
const g = (cwd, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'core.autocrlf=false', ...a], { cwd, encoding: 'utf8' });
const H = 3600e3;

/** A repo on branch main with one commit, a folder of worktrees, and an audit helper. */
function sandbox() {
  const dir = tmp();
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  g(repo, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'base\n');
  fs.writeFileSync(path.join(repo, '.gitignore'), '.env\nlocal.db\nnode_modules/\n');
  g(repo, 'add', '-A');
  g(repo, 'commit', '-q', '-m', 'base');
  const roots = path.join(dir, 'wt');
  fs.mkdirSync(roots);
  const add = (name, branch) => {
    const p = path.join(roots, name);
    g(repo, 'worktree', 'add', '-q', '-b', branch, p);
    const old = new Date(Date.now() - 3 * 24 * H);
    fs.utimesSync(path.join(p, '.git'), old, old);
    for (const f of ['HEAD', 'index']) {
      const gd = g(p, 'rev-parse', '--absolute-git-dir').stdout.trim();
      try {
        fs.utimesSync(path.join(gd, f), old, old);
      } catch {
        /* absent */
      }
    }
    try {
      const gd = g(p, 'rev-parse', '--absolute-git-dir').stdout.trim();
      fs.utimesSync(path.join(gd, 'logs', 'HEAD'), old, old);
    } catch {
      /* absent */
    }
    return p;
  };
  const audit = (extra = {}, procs = [], fix = false) =>
    runAudit({
      cfg: mergeConfig({ worktreeRoots: [roots], allowFix: ['worktrees', 'husks'], worktreeMinAgeHours: 1, defaultBranch: 'main', scheduledTasksDir: path.join(dir, 'none'), transcriptRoots: [], ...extra }),
      fix,
      procs,
      hasConfig: true,
    });
  return { dir, repo, roots, add, audit };
}
const removed = (findings) => findings.some((f) => /merged\+clean worktrees/.test(f.msg) && f.level === 'ACTION');

test('finding 1: ignored local files (.env, a database) keep a merged worktree; rebuildable folders do not', { skip: !hasGit }, () => {
  const s = sandbox();
  try {
    const env = s.add('has-env', 'b-env');
    fs.writeFileSync(path.join(env, '.env'), 'SECRET=1\n');
    const nm = s.add('only-node-modules', 'b-nm');
    fs.mkdirSync(path.join(nm, 'node_modules'));
    fs.writeFileSync(path.join(nm, 'node_modules', 'x.js'), '1');
    const f = s.audit({ allowFix: ['worktrees'] }, [], true);
    assert.ok(fs.existsSync(path.join(env, '.env')), '.env must survive --fix');
    assert.ok(!fs.existsSync(nm), 'a worktree with only node_modules is removed');
    assert.ok(f.some((x) => /not safe in git \(kept\): has-env/.test(x.msg)));
  } finally {
    fs.rmSync(s.dir, { recursive: true, force: true });
  }
});

test('finding 1: an edit hidden by assume-unchanged keeps the worktree', { skip: !hasGit }, () => {
  const s = sandbox();
  try {
    const w = s.add('hidden-edit', 'b-hidden');
    g(w, 'update-index', '--assume-unchanged', 'a.txt');
    fs.writeFileSync(path.join(w, 'a.txt'), 'MY HIDDEN EDIT\n');
    s.audit({ allowFix: ['worktrees'] }, [], true);
    assert.equal(fs.readFileSync(path.join(w, 'a.txt'), 'utf8'), 'MY HIDDEN EDIT\n');
  } finally {
    fs.rmSync(s.dir, { recursive: true, force: true });
  }
});

test('finding 2: a worktree on a protected branch (develop, release/x, the default branch) is never removed and its branch survives', { skip: !hasGit }, () => {
  const s = sandbox();
  try {
    const dev = s.add('develop-tree', 'develop');
    const rel = s.add('release-tree', 'release/1.0');
    s.audit({ allowFix: ['worktrees'] }, [], true);
    assert.ok(fs.existsSync(dev) && fs.existsSync(rel));
    assert.ok(g(s.repo, 'branch', '--list', 'develop').stdout.includes('develop'));
    assert.equal(isProtectedBranch('main'), true);
    assert.equal(isProtectedBranch('feature-x'), false);
    assert.equal(isProtectedBranch('feature-x', ['feature-x']), true);
  } finally {
    fs.rmSync(s.dir, { recursive: true, force: true });
  }
});

test('finding 7: a worktree that a running process uses is kept', { skip: !hasGit }, () => {
  const s = sandbox();
  try {
    const w = s.add('busy', 'b-busy');
    const procs = [{ pid: 4242, ppid: 1, name: 'node', cmd: `node ${path.join(w, 'server.js')}`, start: Date.now() - 5 * H, cpu: 0, mem: 1e6 }];
    const f = s.audit({ allowFix: ['worktrees'] }, procs, true);
    assert.ok(fs.existsSync(w));
    assert.ok(f.some((x) => /in use by a running process \(kept\): busy/.test(x.msg)));
  } finally {
    fs.rmSync(s.dir, { recursive: true, force: true });
  }
});

test('finding 8: recent activity inside an old worktree (a fresh git switch) protects it', { skip: !hasGit }, () => {
  const s = sandbox();
  try {
    const w = s.add('old-but-active', 'b-active');
    const gd = g(w, 'rev-parse', '--absolute-git-dir').stdout.trim();
    const now = new Date();
    fs.utimesSync(path.join(gd, 'HEAD'), now, now); // HEAD just changed
    s.audit({ allowFix: ['worktrees'], worktreeMinAgeHours: 12 }, [], true);
    assert.ok(fs.existsSync(w));
  } finally {
    fs.rmSync(s.dir, { recursive: true, force: true });
  }
});

test('finding 8 and 11: wrong-typed numbers fall back to safe defaults', () => {
  const cfg = mergeConfig({ worktreeMinAgeHours: '12h', serverMaxAgeHours: null, transcriptDays: -3, browserMaxAgeHours: NaN });
  assert.equal(cfg.worktreeMinAgeHours, 12);
  assert.equal(cfg.serverMaxAgeHours, 4);
  assert.equal(cfg.transcriptDays, 3);
  assert.equal(cfg.browserMaxAgeHours, 2);
});

test('finding 9: regex keep patterns match both slash spellings; bad patterns and typos are reported', () => {
  assert.ok(matchesPattern('"C:\\work\\my-app\\server.js"', 're:my-app/server'));
  assert.ok(matchesPattern('node C:/work/my-app/server.js', 're:my-app.server'));
  const p = configProblems({ keepProcessPattern: ['x'], keepProcessPatterns: ['re:*keep*'], serverMaxAgeHours: '4' });
  assert.ok(p.some((m) => /unknown setting "keepProcessPattern"/.test(m)));
  assert.ok(p.some((m) => /invalid regular expression/.test(m)));
  assert.ok(p.some((m) => /serverMaxAgeHours/.test(m)));
  assert.deepEqual(configProblems({ allowFix: ['servers'], serverPatterns: ['re:vite( |$)'] }), []);
});

test('finding 9: configured paths expand environment variables and resolve relative to the config folder', () => {
  process.env.GR_TEST_DIR = path.join(os.tmpdir(), 'gr-env-test');
  assert.equal(resolveConfigured('$GR_TEST_DIR/x', null), path.resolve(process.env.GR_TEST_DIR, 'x'));
  const winStyle = process.platform === 'win32' ? '%GR_TEST_DIR%\\y' : '%GR_TEST_DIR%/y';
  assert.equal(resolveConfigured(winStyle, null), path.resolve(process.env.GR_TEST_DIR, 'y'));
  const base = path.join(os.tmpdir(), 'gr-base');
  assert.equal(resolveConfigured('sub/z', base), path.resolve(base, 'sub', 'z'));
});

test('finding 4 and 9: --fix is refused for a project-folder config and for a config with problems; --config opts in', () => {
  const dir = tmp();
  try {
    const home = path.join(dir, 'home');
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    const proj = path.join(dir, 'proj');
    fs.mkdirSync(path.join(proj, '.claude'), { recursive: true });
    const husks = path.join(dir, 'wt');
    fs.mkdirSync(path.join(husks, 'empty'), { recursive: true });
    const cfgText = JSON.stringify({ worktreeRoots: [husks], allowFix: ['husks'] });
    fs.writeFileSync(path.join(proj, '.claude', 'good-roommate.config.json'), cfgText);
    const script = new URL('../scripts/good-roommate.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
    const env = { ...process.env, USERPROFILE: home, HOME: home, GOOD_ROOMMATE_HOME: path.join(dir, 'gr') };
    const run = (cwd, ...a) => spawnSync(process.execPath, [script, ...a], { cwd, encoding: 'utf8', env, timeout: 90000 });
    let r = run(proj, '--fix');
    assert.match(r.stdout, /config: .*\(project\)/, 'the config in use is named');
    assert.match(r.stdout, /--fix was refused: the config .* comes from the current folder/);
    assert.ok(fs.existsSync(path.join(husks, 'empty')), 'nothing changed');
    const explicit = path.join(proj, '.claude', 'good-roommate.config.json');
    r = run(proj, '--fix', '--config', explicit);
    assert.match(r.stdout, /\(explicit\)/);
    assert.ok(!fs.existsSync(path.join(husks, 'empty')), 'an explicit --config is trusted');
    // typo in a key blocks --fix
    fs.mkdirSync(path.join(husks, 'empty2'));
    const bad = path.join(dir, 'bad.json');
    fs.writeFileSync(bad, JSON.stringify({ worktreeRoots: [husks], allowFix: ['husks'], keepProcessPattern: ['x'] }));
    r = run(dir, '--fix', '--config', bad);
    assert.match(r.stdout, /unknown setting "keepProcessPattern"/);
    assert.match(r.stdout, /--fix was refused: correct the config problems/);
    assert.ok(fs.existsSync(path.join(husks, 'empty2')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('finding 6: only a run whose single typed message is the task prompt counts as automated', () => {
  const PROMPT = 'Check the staging site every hour and report anything broken.';
  const sig = PROMPT.slice(0, 40);
  const line = (o) => JSON.stringify(o) + '\n';
  const user = (t) => line({ type: 'user', message: { role: 'user', content: t } });
  const toolResult = line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: PROMPT }] } });
  assert.equal(transcriptIsAutomated(user(PROMPT) + toolResult, [sig]), true);
  assert.equal(transcriptIsAutomated(user('Can you look at my scheduled task?') + toolResult, [sig]), false, 'the prompt only appears in a tool result');
  assert.equal(transcriptIsAutomated(user(PROMPT) + user('actually, also check the blog'), [sig]), false, 'a person kept typing');
  assert.equal(transcriptIsAutomated(user(PROMPT) + 'not json\n', [sig]), false, 'unreadable: left alone');
  assert.equal(transcriptIsAutomated(line({ type: 'user', isMeta: true, message: { role: 'user', content: 'meta' } }) + user(PROMPT), [sig]), true);
});

test('finding 15: removeEmptyTree removes empty folders bottom-up and refuses anything that holds a file', () => {
  const dir = tmp();
  try {
    fs.mkdirSync(path.join(dir, 'a', 'b'), { recursive: true });
    removeEmptyTree(path.join(dir, 'a'));
    assert.ok(!fs.existsSync(path.join(dir, 'a')));
    fs.mkdirSync(path.join(dir, 'c', 'd'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'c', 'd', 'new.txt'), 'filled in meanwhile');
    assert.throws(() => removeEmptyTree(path.join(dir, 'c')));
    assert.ok(fs.existsSync(path.join(dir, 'c', 'd', 'new.txt')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('finding 5: a process is only ended if it is still the same process (pid, command, start time)', () => {
  const planned = [
    { pid: 1, cmd: 'node a.js', start: 1000000 },
    { pid: 2, cmd: 'node b.js', start: 1000000 },
    { pid: 3, cmd: 'node c.js', start: 1000000 },
  ];
  const fresh = [
    { pid: 1, cmd: 'node a.js', start: 1000500 }, // same
    { pid: 2, cmd: 'python other.py', start: 5000000 }, // pid reused by something else
    { pid: 3, cmd: 'node c.js', start: 9000000 }, // same command, different start: a new process
  ];
  assert.deepEqual(stillSame(planned, fresh).map((p) => p.pid), [1]);
  assert.deepEqual(stillSame(planned, null), []);
});

test('finding 11: a failing section is reported and the rest of the report survives', () => {
  const dir = tmp();
  try {
    const file = path.join(dir, 'not-a-folder.txt');
    fs.writeFileSync(file, 'x');
    const f = runAudit({ cfg: mergeConfig({ scheduledTasksDir: file, cacheDirs: [{ name: 'x' }, 5, { name: 'real', path: dir }] }), fix: false, procs: [], hasConfig: true });
    assert.ok(f.some((x) => x.check === 'transcripts' && /failed and was skipped/.test(x.msg)), 'the failing section is named');
    assert.ok(f.some((x) => x.check === 'memory'), 'earlier results are still there');
    assert.ok(f.some((x) => x.check === 'caches'), 'later results are still there');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('worktreeDirtReason: rebuildable ignored folders are fine, anything else ignored is not', () => {
  assert.equal(worktreeDirtReason('!! node_modules/\n!! dist/\n'), '');
  assert.match(worktreeDirtReason('!! .env\n'), /not rebuildable/);
  assert.match(worktreeDirtReason(' M a.txt\n'), /uncommitted/);
  assert.match(worktreeDirtReason('', 'H a.txt\nh b.txt\n'), /assume-unchanged/);
  assert.match(worktreeDirtReason('', 'S c.txt\n'), /skip-worktree/);
  assert.equal(worktreeDirtReason('', 'H a.txt\nH b.txt\n'), '');
});
