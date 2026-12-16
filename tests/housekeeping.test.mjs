// Housekeeping that used to slip through: detached worktrees, merged branches, loose leftovers in a worktree root,
// servers of removed worktrees, the --owner mode and the JSON summary. Temp folders, fake process lists and throwaway repos only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  runAudit, runOwner, mergeConfig, configProblems, decideWorktree, planProcesses, planOwnerProcesses, planOrphans, pickBranches,
  moveToArchive, worktreeKept, readWaiting, archiveName, dateStamp, cmdPointsInto, deadFolderInCmd, ownerPathProblem, summarizeFindings, treeInfo,
} from '../scripts/good-roommate.mjs';

const hasGit = spawnSync('git', ['--version']).status === 0;
const H = 3600e3;
const D = 24 * H;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gr-hk-'));
const g = (cwd, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'core.autocrlf=false', ...a], { cwd, encoding: 'utf8' });
const fwd = (s) => s.split(path.sep).join('/');
const rm = (d) => fs.rmSync(d, { recursive: true, force: true });
const age = (p, days) => {
  const t = new Date(Date.now() - days * D);
  fs.utimesSync(p, t, t);
};
const ageTree = (p, days) => {
  const st = fs.lstatSync(p);
  if (st.isDirectory()) for (const n of fs.readdirSync(p)) ageTree(path.join(p, n), days);
  age(p, days);
};
const proc = (o) => ({ pid: 100, ppid: 1, name: 'node', cmd: 'node x.js', start: Date.now() - 20 * H, cpu: 0, mem: 5 * 1048576, ...o });

/** A repo on `main`, a worktree root `wt`, and helpers that make worktrees look old (so the 'young' wait does not apply). */
function sandbox() {
  const dir = tmp();
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  g(repo, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'base\n');
  g(repo, 'add', '-A');
  g(repo, 'commit', '-q', '-m', 'base');
  const roots = path.join(dir, 'wt');
  fs.mkdirSync(roots);
  const old = (p) => {
    const t = new Date(Date.now() - 3 * D);
    const gd = g(p, 'rev-parse', '--absolute-git-dir').stdout.trim();
    for (const f of [path.join(p, '.git'), path.join(gd, 'HEAD'), path.join(gd, 'index'), path.join(gd, 'logs', 'HEAD')]) {
      try {
        fs.utimesSync(f, t, t);
      } catch {
        /* absent */
      }
    }
  };
  const addBranch = (name, branch) => {
    const p = path.join(roots, name);
    const exists = g(repo, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`).status === 0;
    g(repo, 'worktree', 'add', '-q', ...(exists ? [p, branch] : ['-b', branch, p]));
    old(p);
    return p;
  };
  const addDetached = (name, rev = 'HEAD') => {
    const p = path.join(roots, name);
    g(repo, 'worktree', 'add', '-q', '--detach', p, rev);
    old(p);
    return p;
  };
  const commitIn = (p, file) => {
    fs.writeFileSync(path.join(p, file), 'x\n');
    g(p, 'add', '-A');
    g(p, 'commit', '-q', '-m', file);
    old(p);
  };
  const audit = (extra = {}, procs = [], fix = false) =>
    runAudit({
      cfg: mergeConfig({ worktreeRoots: [roots], allowFix: ['worktrees', 'husks'], worktreeMinAgeHours: 1, defaultBranch: 'main', scheduledTasksDir: path.join(dir, 'none'), transcriptRoots: [], ...extra }),
      fix,
      procs,
      hasConfig: true,
    });
  return { dir, repo, roots, addBranch, addDetached, commitIn, audit, old };
}

// ---------------------------------------------------------------- 1. detached worktrees

test('decideWorktree: a detached HEAD already in the base is merged; any other detached HEAD is kept', () => {
  const base = { kept: false, young: false, branch: '', merged: false, dirty: false, protectedBranch: false, busy: false };
  assert.equal(decideWorktree({ ...base, detached: true, merged: true }), 'remove');
  assert.equal(decideWorktree({ ...base, detached: true, merged: false }), 'keep-detached');
  assert.equal(decideWorktree({ ...base, detached: false, merged: true }), 'keep-detached'); // no readable HEAD at all
  assert.equal(decideWorktree({ ...base, detached: true, merged: true, dirty: true }), 'keep-dirty');
  assert.equal(decideWorktree({ ...base, detached: true, merged: true, busy: true }), 'keep-busy');
  assert.equal(decideWorktree({ ...base, detached: true, merged: true, young: true }), 'keep-young');
  assert.equal(decideWorktree({ ...base, detached: true, merged: true, kept: true }), 'keep-config');
});

test('detached worktree: removed when its commit is in the base and it is clean; kept when it has its own commit or unsaved work', { skip: !hasGit }, () => {
  const s = sandbox();
  try {
    const merged = s.addDetached('detached-merged');
    const ahead = s.addDetached('detached-ahead');
    s.commitIn(ahead, 'mine.txt'); // a commit no branch points to
    const dirty = s.addDetached('detached-dirty');
    fs.writeFileSync(path.join(dirty, 'unsaved.txt'), 'x');
    const audit = s.audit({}, [], false);
    assert.ok(audit.some((f) => f.level === 'ACTION' && /1 merged\+clean worktrees would be cleaned/.test(f.msg) && f.items.some((i) => /detached HEAD/.test(i))), JSON.stringify(audit));
    s.audit({}, [], true);
    assert.ok(!fs.existsSync(merged), 'merged detached worktree is removed');
    assert.ok(fs.existsSync(path.join(ahead, 'mine.txt')), 'a detached commit that is not in the base stays');
    assert.ok(fs.existsSync(path.join(dirty, 'unsaved.txt')), 'unsaved work stays');
  } finally {
    rm(s.dir);
  }
});

test('detached worktree: a commit added between the audit and the removal is noticed and the worktree stays', { skip: !hasGit }, () => {
  const s = sandbox();
  try {
    const w = s.addDetached('detached-race');
    const first = s.audit({}, [], false);
    assert.ok(first.some((f) => f.level === 'ACTION'));
    s.commitIn(w, 'late.txt'); // after the scan, before --fix
    s.audit({}, [], true);
    assert.ok(fs.existsSync(path.join(w, 'late.txt')));
  } finally {
    rm(s.dir);
  }
});

// ---------------------------------------------------------------- 2. branches

test('pickBranches: never a protected, base, checked-out or base-tip branch', () => {
  const merged = [
    { name: 'main', sha: 'a' }, { name: 'develop', sha: 'b' }, { name: 'release/1', sha: 'c' }, { name: 'feature-done', sha: 'd' },
    { name: 'feature-open', sha: 'e' }, { name: 'fresh', sha: 'tip' }, { name: 'mine', sha: 'f' },
  ];
  const r = pickBranches(merged, { checkedOut: new Set(['feature-open']), baseBranch: 'main', baseSha: 'tip', extra: ['mine'] });
  assert.deepEqual(r.del, ['feature-done']);
  assert.deepEqual(r.kept.checkedOut, ['feature-open']);
  assert.deepEqual(r.kept.atBaseTip, ['fresh']);
  assert.ok(r.kept.protectedOrBase.includes('main') && r.kept.protectedOrBase.includes('release/1') && r.kept.protectedOrBase.includes('mine'));
});

test('branches: merged local branches are deleted only with the cleanup enabled; unmerged, checked-out and protected ones survive', { skip: !hasGit }, () => {
  const s = sandbox();
  try {
    g(s.repo, 'branch', 'develop');
    // merged: a branch with a commit that main then merged
    g(s.repo, 'switch', '-q', '-c', 'feature-merged');
    fs.writeFileSync(path.join(s.repo, 'm.txt'), 'm');
    g(s.repo, 'add', '-A');
    g(s.repo, 'commit', '-q', '-m', 'm');
    g(s.repo, 'switch', '-q', 'main');
    g(s.repo, 'merge', '-q', '--no-ff', '-m', 'merge', 'feature-merged');
    // unmerged
    g(s.repo, 'switch', '-q', '-c', 'feature-unmerged');
    fs.writeFileSync(path.join(s.repo, 'u.txt'), 'u');
    g(s.repo, 'add', '-A');
    g(s.repo, 'commit', '-q', '-m', 'u');
    g(s.repo, 'switch', '-q', 'main');
    // merged but checked out in a worktree (the worktree itself is young enough to stay, with a recent change)
    g(s.repo, 'branch', 'feature-in-use');
    const inUse = s.addBranch('wt-in-use', 'feature-in-use');
    fs.writeFileSync(path.join(inUse, 'wip.txt'), 'x');
    const names = () => g(s.repo, 'branch', '--format=%(refname:short)').stdout.split(/\r?\n/).filter(Boolean).sort();
    const before = names();
    const noFix = s.audit({ allowFix: [] }, [], true);
    assert.deepEqual(names(), before, 'not enabled: nothing changes');
    assert.ok(noFix.some((f) => f.check === 'branches' && f.level === 'WARN' && /not enabled/.test(f.msg)), JSON.stringify(noFix.filter((f) => f.check === 'branches')));
    const dry = s.audit({ allowFix: ['branches'] }, [], false);
    assert.ok(dry.some((f) => f.check === 'branches' && f.level === 'ACTION' && /would be cleaned/.test(f.msg)));
    assert.deepEqual(names(), before, 'audit only: nothing changes');
    const done = s.audit({ allowFix: ['branches'] }, [], true);
    const after = names();
    assert.ok(!after.includes('feature-merged'), 'merged branch deleted');
    for (const keep of ['main', 'develop', 'feature-unmerged', 'feature-in-use']) assert.ok(after.includes(keep), `${keep} must survive`);
    assert.ok(done.some((f) => f.done && f.done.kind === 'branches' && f.done.count >= 1));
    assert.ok(fs.existsSync(path.join(inUse, 'wip.txt')));
  } finally {
    rm(s.dir);
  }
});

test('branches: nothing happens when no repo is under a worktree root, and a branch at the base tip is not touched', { skip: !hasGit }, () => {
  const s = sandbox();
  try {
    g(s.repo, 'branch', 'just-created'); // same commit as main: someone may be about to use it
    s.addBranch('some-tree', 'other-branch'); // makes the repo visible
    s.audit({ allowFix: ['branches'] }, [], true);
    assert.ok(g(s.repo, 'branch', '--list', 'just-created').stdout.includes('just-created'));
  } finally {
    rm(s.dir);
  }
});

// ---------------------------------------------------------------- 3. orphans

test('planOrphans: old, new, kept and in-use entries are separated; a huge folder is never judged old', () => {
  const now = Date.now();
  const e = (name, days, extra = {}) => ({ name, dir: `/root/${name}`, root: '/root', isDir: true, bytes: 100, newest: now - days * D, partial: false, ...extra });
  const r = planOrphans([e('old', 40), e('new', 2), e('kept', 90), e('busy', 90), e('huge', 90, { partial: true })], {
    now, minDays: 14, isKept: (d) => d.endsWith('kept'), busy: (d) => d.endsWith('busy'),
  });
  assert.deepEqual(r.movable.map((x) => x.name), ['old']);
  assert.deepEqual(r.recent.map((x) => x.name).sort(), ['huge', 'new']);
  assert.deepEqual(r.kept.map((x) => x.name), ['kept']);
  assert.deepEqual(r.inUse.map((x) => x.name), ['busy']);
  assert.equal(r.movable[0].ageDays, 40);
  assert.deepEqual(planOrphans([e('x', 400)], { now, minDays: 0 }).movable, [], 'zero days switches moving off');
});

test('archive: names never collide, dates are local, a move that fails is reported not hidden', () => {
  assert.equal(dateStamp(new Date(2026, 11, 16, 12).getTime()), '2026-12-16');
  const taken = new Set([path.join('d', 'a.txt'), path.join('d', 'a (2).txt')]);
  assert.equal(archiveName('d', 'a.txt', (p) => taken.has(p)), 'a (3).txt');
  assert.equal(archiveName('d', 'b', (p) => taken.has(p)), 'b');
  const calls = [];
  const r = moveToArchive([{ dir: path.join('r', 'one'), bytes: 1 }, { dir: path.join('r', 'two'), bytes: 1 }], 'r', '_gr-archive', new Date(2026, 11, 16, 12).getTime(), {
    mkdir: () => {},
    exists: () => false,
    rename: (a, b) => {
      calls.push([a, b]);
      if (a.endsWith('two')) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    },
  });
  assert.equal(r.moved.length, 1);
  assert.equal(r.failed.length, 1);
  assert.match(r.failed[0].reason, /in use/);
  assert.equal(calls[0][1], path.join('r', '_gr-archive', '2026-12-16', 'one'));
});

test('orphans: reported always; --fix moves only old items into the dated archive, never deletes, never touches keepPaths or new items', { skip: !hasGit }, () => {
  const s = sandbox();
  try {
    const mk = (name, days, isDir = true) => {
      const p = path.join(s.roots, name);
      if (isDir) {
        fs.mkdirSync(path.join(p, 'sub'), { recursive: true });
        fs.writeFileSync(path.join(p, 'sub', 'data.txt'), 'important\n');
      } else fs.writeFileSync(p, 'loose\n');
      ageTree(p, days);
      return p;
    };
    const oldDir = mk('old-copy', 40);
    const oldFile = mk('scratch.txt', 40, false);
    const newDir = mk('new-copy', 1);
    const keepDir = mk('tools', 400);
    const dotDir = mk('.hidden-tool', 400);
    fs.mkdirSync(path.join(s.roots, 'empty-husk'));
    const cfg = { allowFix: ['orphans', 'husks'], keepPaths: [keepDir], orphanArchiveDays: 14 };
    const dry = s.audit(cfg, [], false);
    const line = dry.find((f) => f.check === 'orphans' && f.level === 'ACTION');
    assert.ok(line, JSON.stringify(dry.filter((f) => f.check === 'orphans')));
    assert.ok(line.items.some((i) => /old-copy/.test(i) && /folder/.test(i) && /40 days/.test(i)));
    assert.ok(line.items.some((i) => /scratch\.txt/.test(i) && /file/.test(i)));
    assert.ok(!line.items.some((i) => /new-copy|tools|\.hidden-tool|empty-husk/.test(i)));
    assert.ok(dry.some((f) => f.check === 'orphans' && f.level === 'WARN' && /not moved/.test(f.msg) && f.items.some((i) => /new-copy/.test(i))));
    assert.ok(fs.existsSync(oldDir), 'audit alone moves nothing');
    const notEnabled = s.audit({ ...cfg, allowFix: ['husks'] }, [], true);
    assert.ok(notEnabled.some((f) => f.check === 'orphans' && f.level === 'WARN' && /not enabled/.test(f.msg)));
    assert.ok(fs.existsSync(oldDir));
    const fixed = s.audit(cfg, [], true);
    assert.ok(!fs.existsSync(oldDir) && !fs.existsSync(oldFile), 'old items left the root');
    for (const keep of [newDir, keepDir, dotDir]) assert.ok(fs.existsSync(keep), `${keep} must stay`);
    const archive = path.join(s.roots, '_gr-archive');
    const day = fs.readdirSync(archive);
    assert.equal(day.length, 1);
    assert.equal(fs.readFileSync(path.join(archive, day[0], 'old-copy', 'sub', 'data.txt'), 'utf8'), 'important\n', 'content survives the move');
    assert.equal(fs.readFileSync(path.join(archive, day[0], 'scratch.txt'), 'utf8'), 'loose\n');
    assert.ok(fixed.some((f) => f.done && f.done.kind === 'orphans' && f.done.count === 2));
    // the archive is not itself reported as an orphan on the next run, and a second run has nothing to do
    const again = s.audit(cfg, [], true);
    assert.ok(!again.some((f) => f.check === 'orphans' && /_gr-archive/.test(JSON.stringify(f))));
    assert.ok(!again.some((f) => f.done && f.done.kind === 'orphans'));
  } finally {
    rm(s.dir);
  }
});

test('orphans: an item a running process points into is not moved', { skip: !hasGit }, () => {
  const s = sandbox();
  try {
    const p = path.join(s.roots, 'in-use-copy');
    fs.mkdirSync(p);
    fs.writeFileSync(path.join(p, 'f.txt'), 'x');
    ageTree(p, 60);
    s.audit({ allowFix: ['orphans'] }, [proc({ pid: 4242, cmd: `node ${p}${path.sep}server.js` })], true);
    assert.ok(fs.existsSync(p));
  } finally {
    rm(s.dir);
  }
});

test('treeInfo: size and newest change of a folder; stops early on a huge one and says so', () => {
  const d = tmp();
  try {
    fs.mkdirSync(path.join(d, 'a'));
    fs.writeFileSync(path.join(d, 'a', 'f'), '12345');
    fs.writeFileSync(path.join(d, 'g'), '123');
    ageTree(d, 50);
    const t = treeInfo(d);
    assert.equal(t.bytes, 8);
    assert.equal(t.partial, false);
    assert.ok(Date.now() - t.newest > 49 * D);
    assert.equal(treeInfo(d, 1).partial, true);
  } finally {
    rm(d);
  }
});

test('config: the new settings are known; a bad archive name blocks --fix', () => {
  assert.deepEqual(configProblems({ allowFix: ['branches', 'orphans'], orphanArchiveDays: 30, orphanArchiveName: '_old' }), []);
  assert.ok(configProblems({ orphanArchiveName: '../escape' }).length);
  assert.ok(configProblems({ orphanArchiveName: '.git' }).length);
  assert.ok(configProblems({ orphanArchiveDays: -1 }).length);
  assert.equal(mergeConfig({ orphanArchiveName: 'a/b' }).orphanArchiveName, '_gr-archive');
  assert.equal(mergeConfig({}).orphanArchiveDays, 14);
});

// ---------------------------------------------------------------- 4. servers of removed worktrees

test('cmdPointsInto: whole folder names only, either slash style, any case', () => {
  assert.ok(cmdPointsInto('node C:\\work\\wt1\\server.js', 'C:/work/wt1'));
  assert.ok(cmdPointsInto('node "c:/WORK/wt1"', 'C:\\work\\wt1'));
  assert.ok(!cmdPointsInto('node C:/work/wt10/server.js', 'C:/work/wt1'));
  assert.ok(cmdPointsInto('vite --root C:/work/wt1', 'C:/work/wt1/'));
  assert.ok(!cmdPointsInto('', 'C:/x') && !cmdPointsInto('node x', ''));
});

test('deadFolderInCmd: finds a missing folder under a root; a missing file, an existing path or another root is not dead', () => {
  const root = 'C:/Users/kevin/.appsuite';
  const exists = (p) => !/gone-worktree/.test(p) && !/missing\.js$/.test(p);
  const cmd = (rest) => `node C:\\Users\\kevin\\.appsuite\\${rest}`;
  assert.match(deadFolderInCmd(cmd('repo\\.claude\\worktrees\\gone-worktree\\node_modules\\vite\\bin\\vite.js'), [root], exists), /gone-worktree$/);
  assert.equal(deadFolderInCmd(cmd('repo\\.claude\\worktrees\\alive\\node_modules\\vite\\bin\\vite.js'), [root], exists), null);
  assert.equal(deadFolderInCmd(cmd('repo\\missing.js'), [root], exists), null, 'a missing file is not a missing worktree');
  assert.equal(deadFolderInCmd('node D:/elsewhere/gone-worktree/x.js', [root], exists), null);
  assert.match(deadFolderInCmd('vite --root C:/Users/kevin/.appsuite/repo/gone-worktree', [root], exists), /gone-worktree$/);
});

test('servers: one whose worktree folder is gone is stopped at any age; a young server in an existing folder is not', () => {
  const dir = tmp();
  try {
    const roots = path.join(dir, 'wt');
    fs.mkdirSync(path.join(roots, 'alive', 'node_modules', 'vite', 'bin'), { recursive: true });
    const live = proc({ pid: 301, cmd: `node ${path.join(roots, 'alive', 'node_modules', 'vite', 'bin', 'vite.js')}`, start: Date.now() - 1 * H });
    const dead = proc({ pid: 302, cmd: `node ${path.join(roots, 'removed', 'node_modules', 'vite', 'bin', 'vite.js')}`, start: Date.now() - 1 * H });
    const cfg = mergeConfig({ worktreeRoots: [roots], allowFix: ['servers'], serverMaxAgeHours: 6, serverPatterns: ['vite'], scheduledTasksDir: path.join(dir, 'none'), transcriptRoots: [] });
    const plan = planProcesses([live, dead], cfg, Date.now(), 999999, { roots: [roots] });
    assert.deepEqual(plan.serversDeadPath.map((p) => p.pid), [302]);
    assert.deepEqual(plan.serversOld, []);
    const audit = runAudit({ cfg, fix: false, procs: [live, dead], hasConfig: true });
    const line = audit.find((f) => f.check === 'servers' && f.level === 'ACTION');
    assert.ok(line && /no longer exists/.test(line.msg) && line.count === 1, JSON.stringify(audit.filter((f) => f.check === 'servers')));
    const quick = runAudit({ cfg, fix: false, procs: [live, dead], hasConfig: true, quick: true });
    assert.ok(quick.some((f) => f.check === 'servers' && /no longer exists/.test(f.msg)), 'the session-start scan sees it too');
  } finally {
    rm(dir);
  }
});

// ---------------------------------------------------------------- 5. --owner

test('planOwnerProcesses: servers, browsers and orphaned shells of one folder; not its neighbours, not a live-parent shell, not the keep-list', () => {
  const owner = 'C:/work/wt/feat-a';
  const cfg = mergeConfig({ serverPatterns: ['vite'], keepProcessPatterns: ['keepme'], shellNames: ['bash.exe'] });
  const procs = [
    proc({ pid: 10, ppid: 1, name: 'node.exe', cmd: `node ${owner}/node_modules/vite/bin/vite.js`, start: Date.now() - 1 * H }), // young: age does not matter here
    proc({ pid: 11, ppid: 1, name: 'node.exe', cmd: 'node C:/work/wt/feat-ab/node_modules/vite/bin/vite.js' }), // neighbour
    proc({ pid: 12, ppid: 1, name: 'chrome.exe', cmd: `chrome --user-data-dir=C:/tmp/ms-playwright --app=${owner}/index.html` }),
    proc({ pid: 13, ppid: 1, name: 'bash.exe', cmd: `bash -c "cd ${owner} && npm run dev"` }),
    proc({ pid: 14, ppid: 50, name: 'bash.exe', cmd: `bash -c "cd ${owner}"` }), // parent 50 exists below: still in use
    proc({ pid: 50, ppid: 1, name: 'claude.exe', cmd: 'claude', start: Date.now() - 30 * H }),
    proc({ pid: 15, ppid: 1, name: 'node.exe', cmd: `node ${owner}/node_modules/vite/bin/vite.js keepme` }),
    proc({ pid: 16, ppid: 1, name: 'notepad.exe', cmd: `notepad ${owner}/notes.txt` }),
  ];
  const r = planOwnerProcesses(procs, cfg, owner, 999999);
  assert.deepEqual(r.servers.map((p) => p.pid), [10]);
  assert.deepEqual(r.browsers.map((p) => p.pid), [12]);
  assert.deepEqual(r.shells.map((p) => p.pid), [13]);
});

test('ownerPathProblem: refuses a drive root, a top folder, the home folder, a whole root or a keep-listed parent', () => {
  const cfg = mergeConfig({ worktreeRoots: [path.join(os.tmpdir(), 'gr-roots-x')], keepPaths: [path.join(os.tmpdir(), 'gr-keep-x', 'inner')] });
  assert.ok(ownerPathProblem(path.parse(os.tmpdir()).root, cfg));
  assert.ok(ownerPathProblem(os.homedir(), cfg));
  assert.ok(ownerPathProblem(path.dirname(os.homedir()), cfg));
  assert.ok(ownerPathProblem(path.join(os.tmpdir(), 'gr-roots-x'), cfg), 'the whole root');
  assert.ok(ownerPathProblem(path.join(os.tmpdir(), 'gr-keep-x'), cfg), 'a parent of a keep-listed path');
  assert.equal(ownerPathProblem(path.join(os.tmpdir(), 'gr-roots-x', 'one-worktree'), cfg), '');
});

test('runOwner: stops that folder\'s processes (each kind needs allowFix), removes the merged clean worktree, leaves the rest', { skip: !hasGit }, () => {
  const s = sandbox();
  try {
    const w = s.addBranch('feat-done', 'feat-done');
    const other = s.addBranch('feat-other', 'feat-other');
    const cfgBase = { worktreeRoots: [s.roots], worktreeMinAgeHours: 48, defaultBranch: 'main', serverPatterns: ['vite'], scheduledTasksDir: path.join(s.dir, 'none') };
    const procs = [proc({ pid: 2000000, cmd: `node ${w}/node_modules/vite/bin/vite.js`, name: 'node' })];
    // not enabled: reported, nothing changed
    const off = runOwner({ cfg: mergeConfig({ ...cfgBase, allowFix: [] }), ownerPath: w, dryRun: false, hasConfig: true, procs, relist: () => procs });
    assert.ok(off.some((f) => f.check === 'servers' && f.level === 'WARN' && /not enabled/.test(f.msg)));
    assert.ok(off.some((f) => f.check === 'worktrees' && f.level === 'WARN' && /still uses it/.test(f.msg)), 'the server was not stopped, so the worktree is still in use');
    assert.ok(fs.existsSync(w));
    const offClean = runOwner({ cfg: mergeConfig({ ...cfgBase, allowFix: [] }), ownerPath: w, dryRun: false, hasConfig: true, procs: [], relist: () => [] });
    assert.ok(offClean.some((f) => f.check === 'worktrees' && f.level === 'WARN' && /not enabled/.test(f.msg)));
    assert.ok(fs.existsSync(w));
    // dry run: says what it would do, changes nothing (the young wait is skipped on purpose: worktreeMinAgeHours is 48 and the worktree was made today)
    const dry = runOwner({ cfg: mergeConfig({ ...cfgBase, allowFix: ['servers', 'worktrees'] }), ownerPath: w, dryRun: true, hasConfig: true, procs });
    assert.ok(dry.some((f) => f.check === 'servers' && f.level === 'ACTION' && /would be stopped/.test(f.msg)));
    assert.ok(dry.some((f) => f.check === 'worktrees' && f.level === 'ACTION' && /would be removed/.test(f.msg)), JSON.stringify(dry));
    assert.ok(fs.existsSync(w));
    // real run (no process with that fake pid exists, so the stop step skips it as "ended since listed")
    const real = runOwner({ cfg: mergeConfig({ ...cfgBase, allowFix: ['servers', 'worktrees'] }), ownerPath: w, dryRun: false, hasConfig: true, procs, relist: () => [] });
    assert.ok(!fs.existsSync(w), 'worktree removed');
    assert.ok(fs.existsSync(other), 'the neighbour stays');
    assert.ok(!g(s.repo, 'branch', '--list', 'feat-done').stdout.includes('feat-done'), 'its merged branch is deleted with it');
    assert.ok(real.some((f) => f.done && f.done.kind === 'worktrees'));
  } finally {
    rm(s.dir);
  }
});

test('runOwner: unsaved work, unmerged commits and a process still using the folder keep the worktree', { skip: !hasGit }, () => {
  const s = sandbox();
  try {
    const cfg = mergeConfig({ worktreeRoots: [s.roots], allowFix: ['worktrees', 'servers'], defaultBranch: 'main', serverPatterns: ['vite'], scheduledTasksDir: path.join(s.dir, 'none') });
    const dirty = s.addBranch('dirty', 'dirty');
    fs.writeFileSync(path.join(dirty, 'unsaved.txt'), 'x');
    const ahead = s.addBranch('ahead', 'ahead');
    s.commitIn(ahead, 'work.txt');
    const detAhead = s.addDetached('det-ahead');
    s.commitIn(detAhead, 'w2.txt');
    const busy = s.addBranch('busy', 'busy');
    for (const [w, expect] of [[dirty, /not safe in git/], [ahead, /not in the base/], [detAhead, /not in the base/]]) {
      const r = runOwner({ cfg, ownerPath: w, dryRun: false, hasConfig: true, procs: [] });
      assert.ok(fs.existsSync(w), `${w} must stay`);
      assert.ok(r.some((f) => f.check === 'worktrees' && f.level === 'WARN' && expect.test(f.msg)), JSON.stringify(r));
    }
    // a process that the cleanup does not stop (not a dev server) still points at the folder: kept
    const notepad = [proc({ pid: 2000001, name: 'notepad.exe', cmd: `notepad ${busy}${path.sep}notes.txt` })];
    const r2 = runOwner({ cfg, ownerPath: busy, dryRun: false, hasConfig: true, procs: notepad, relist: () => notepad });
    assert.ok(fs.existsSync(busy));
    assert.ok(r2.some((f) => f.check === 'worktrees' && /still uses it/.test(f.msg)), JSON.stringify(r2));
  } finally {
    rm(s.dir);
  }
});

test('runOwner: a main checkout and a folder that is not a worktree are left alone; a broad path is refused', { skip: !hasGit }, () => {
  const s = sandbox();
  try {
    const cfg = mergeConfig({ worktreeRoots: [s.roots], allowFix: ['worktrees', 'servers', 'browsers', 'shells'], defaultBranch: 'main', scheduledTasksDir: path.join(s.dir, 'none') });
    const main = runOwner({ cfg, ownerPath: s.repo, dryRun: false, hasConfig: true, procs: [] });
    assert.ok(fs.existsSync(path.join(s.repo, '.git')));
    assert.ok(main.some((f) => /main checkout/.test(f.msg)));
    const plain = path.join(s.roots, 'plain');
    fs.mkdirSync(plain);
    const p = runOwner({ cfg, ownerPath: plain, dryRun: false, hasConfig: true, procs: [] });
    assert.ok(fs.existsSync(plain) && p.some((f) => /not a git worktree/.test(f.msg)));
    const broad = runOwner({ cfg, ownerPath: s.roots, dryRun: false, hasConfig: true, procs: [] });
    assert.ok(broad.some((f) => /--owner refused/.test(f.msg)));
    const gone = runOwner({ cfg, ownerPath: path.join(s.roots, 'never-existed'), dryRun: false, hasConfig: true, procs: [] });
    assert.ok(gone.some((f) => /already gone/.test(f.msg)));
  } finally {
    rm(s.dir);
  }
});

test('--owner on the command line: refuses without a path, is gated by the config, and --dry-run changes nothing', { skip: !hasGit }, () => {
  const s = sandbox();
  try {
    const w = s.addBranch('cli-done', 'cli-done');
    const home = path.join(s.dir, 'home');
    fs.mkdirSync(home);
    const cfgFile = path.join(s.dir, 'cfg.json');
    const run = (args, cfg) => {
      fs.writeFileSync(cfgFile, JSON.stringify(cfg));
      return spawnSync(process.execPath, [path.resolve('scripts/good-roommate.mjs'), ...args, '--config', cfgFile], { encoding: 'utf8', env: { ...process.env, USERPROFILE: home, HOME: home, GOOD_ROOMMATE_HOME: path.join(s.dir, 'gr') } });
    };
    const base = { worktreeRoots: [s.roots], defaultBranch: 'main', scheduledTasksDir: path.join(s.dir, 'none'), worktreeMinAgeHours: 1, serverPatterns: [] };
    const none = spawnSync(process.execPath, [path.resolve('scripts/good-roommate.mjs'), '--owner'], { encoding: 'utf8' });
    assert.equal(none.status, 2);
    const dry = run(['--owner', w, '--dry-run', '--json'], { ...base, allowFix: ['worktrees'] });
    const dj = JSON.parse(dry.stdout);
    assert.equal(dj.mode, 'owner');
    assert.ok(fs.existsSync(w));
    assert.ok(dj.summary.byCheck.worktrees.action >= 1);
    const typo = run(['--owner', w, '--json'], { ...base, allowFix: ['worktrees'], allowFx: [] });
    assert.ok(fs.existsSync(w), 'a config problem blocks the removal');
    assert.ok(JSON.parse(typo.stdout).findings.some((f) => /--owner was refused/.test(f.msg)));
    const real = run(['--owner', w], { ...base, allowFix: ['worktrees'] });
    assert.match(real.stdout, /removed merged\+clean worktree/);
    assert.ok(!fs.existsSync(w));
  } finally {
    rm(s.dir);
  }
});

// ---------------------------------------------------------------- 6. JSON summary

test('summarizeFindings: counts per check, items waiting, what a fix did', () => {
  const s = summarizeFindings([
    { level: 'OK', check: 'memory', msg: 'a' },
    { level: 'ACTION', check: 'servers', msg: 'b', leftover: true, count: 24 },
    { level: 'WARN', check: 'servers', msg: 'c', count: 3 },
    { level: 'ACTION', check: 'branches', msg: 'd', done: { kind: 'branches', count: 187 } },
    { level: 'WARN', check: 'orphans', msg: 'e', leftover: true, count: 5 },
  ]);
  assert.equal(s.byCheck.servers.action, 1);
  assert.equal(s.byCheck.servers.warn, 1);
  assert.equal(s.byCheck.servers.waiting, 27);
  assert.equal(s.byCheck.branches.waiting, 0);
  assert.deepEqual(s.done, { branches: 187 });
  assert.deepEqual([s.ok, s.warn, s.action, s.leftovers], [1, 2, 2, 2]);
});

test('--json output carries the summary next to the findings', () => {
  const home = tmp();
  try {
    const r = spawnSync(process.execPath, [path.resolve('scripts/good-roommate.mjs'), '--json', '--quick'], { encoding: 'utf8', env: { ...process.env, USERPROFILE: home, HOME: home } });
    const j = JSON.parse(r.stdout);
    assert.equal(typeof j.summary.ok, 'number');
    assert.ok(j.summary.byCheck && typeof j.summary.byCheck === 'object');
    assert.ok(Array.isArray(j.findings));
  } finally {
    rm(home);
  }
});

// ---------------------------------------------------------------- keepPaths that contain a worktree root (1.3.1)

test('worktreeKept: the more specific setting wins, a keepPath equal to or inside the root still protects', () => {
  const main = path.resolve('/gr-kp/repo');
  const root = path.join(main, '.claude', 'worktrees');
  const wt = path.join(root, 'a');
  assert.equal(worktreeKept(wt, [main], [root]), false, 'main repo in keepPaths does not hide the worktrees in its own root');
  assert.equal(worktreeKept(wt, [main], []), true, 'without a configured root the keepPath applies as before');
  assert.equal(worktreeKept(wt, [root], [root]), true, 'a keepPath equal to the root protects the whole root');
  assert.equal(worktreeKept(wt, [wt], [root]), true, 'a keepPath on the worktree itself protects it');
  assert.equal(worktreeKept(wt, [path.join(root, 'a', 'sub')], [root]), false);
  assert.equal(worktreeKept(path.join(main, 'other'), [main], [root]), true, 'folders outside the root stay protected');
});

test('keepPaths containing the worktree root: merged clean worktrees are cleaned, an explicitly kept one stays, one WARN says what wins', { skip: !hasGit }, () => {
  const s = sandbox();
  try {
    const merged = s.addDetached('merged-one');
    const explicit = s.addDetached('explicit-keep');
    const unmerged = s.addBranch('unmerged-one', 'feat-x');
    s.commitIn(unmerged, 'work.txt');
    const cfg = { keepPaths: [s.dir, explicit] };
    const first = s.audit(cfg, [], false);
    assert.ok(first.some((f) => f.level === 'WARN' && /sits inside keepPaths/.test(f.msg) && /more specific/.test(f.msg)), JSON.stringify(first));
    assert.ok(first.some((f) => f.level === 'ACTION' && /1 merged\+clean worktrees would be cleaned/.test(f.msg)), JSON.stringify(first));
    s.audit(cfg, [], true);
    assert.ok(!fs.existsSync(merged), 'merged worktree is removed although a keepPath contains its root');
    assert.ok(fs.existsSync(explicit), 'a worktree listed in keepPaths stays');
    assert.ok(fs.existsSync(path.join(unmerged, 'work.txt')), 'unmerged work stays');
    assert.ok(fs.existsSync(path.join(s.repo, 'a.txt')), 'the main checkout is never touched');
    // no keepPath around the root: no WARN
    assert.ok(!s.audit({}, [], false).some((f) => /sits inside keepPaths/.test(f.msg)));
  } finally {
    rm(s.dir);
  }
});

test('--owner on a worktree inside a keepPath-contained root: judged on its own merits', { skip: !hasGit }, () => {
  const s = sandbox();
  try {
    const w = s.addDetached('owner-one');
    const cfg = mergeConfig({ worktreeRoots: [s.roots], keepPaths: [s.dir], allowFix: ['worktrees'], defaultBranch: 'main', scheduledTasksDir: path.join(s.dir, 'none') });
    const dry = runOwner({ cfg, ownerPath: w, dryRun: true, procs: [], relist: () => [] });
    assert.ok(!dry.some((f) => /keep-list/.test(f.msg)), JSON.stringify(dry));
    assert.ok(dry.some((f) => f.check === 'worktrees' && /would be removed/.test(f.msg)), JSON.stringify(dry));
  } finally {
    rm(s.dir);
  }
});

// ---------------------------------------------------------------- paths that only a restart can free (1.3.2)

test('waiting record: a seeded empty folder is a WARN (no ACTION) in the audit, and --fix retries and clears it', { skip: !hasGit }, () => {
  const s = sandbox();
  try {
    const husk = path.join(s.roots, 'wt-empty');
    fs.mkdirSync(husk);
    const state = path.join(s.dir, 'state', 'waiting.json');
    fs.mkdirSync(path.dirname(state));
    fs.writeFileSync(state, JSON.stringify({ paths: { [husk]: { kind: 'husk', first: '2026-12-10T10:00:00.000Z', last: '2026-12-16T10:00:00.000Z' } } }));
    const cfg = mergeConfig({ worktreeRoots: [s.roots], allowFix: ['worktrees', 'husks'], defaultBranch: 'main', scheduledTasksDir: path.join(s.dir, 'none'), transcriptRoots: [] });
    const run = (fix) => runAudit({ cfg, fix, procs: [], hasConfig: true, stateFile: state });
    const a = run(false);
    assert.ok(!a.some((f) => f.level === 'ACTION'), JSON.stringify(a));
    const w = a.find((f) => f.level === 'WARN' && /waiting for a restart: 1 empty/.test(f.msg));
    assert.ok(w && /since 2026-12-10/.test(w.msg), JSON.stringify(a));
    assert.equal(summarizeFindings(a).action, 0);
    assert.ok(fs.existsSync(husk), 'the audit changes nothing');
    run(true);
    assert.ok(!fs.existsSync(husk), '--fix retries the recorded folder');
    assert.deepEqual(readWaiting(state), {}, 'a removed path drops out of the record');
  } finally {
    rm(s.dir);
  }
});

test('waiting record: a worktree git refuses to remove is recorded by --fix, then reported as WARN; once free, --fix removes it and clears the record', { skip: !hasGit }, () => {
  const s = sandbox();
  try {
    const w = s.addDetached('stuck');
    assert.equal(g(s.repo, 'worktree', 'lock', w).status, 0);
    const state = path.join(s.dir, 'state', 'waiting.json');
    const cfg = mergeConfig({ worktreeRoots: [s.roots], allowFix: ['worktrees'], worktreeMinAgeHours: 1, defaultBranch: 'main', scheduledTasksDir: path.join(s.dir, 'none'), transcriptRoots: [] });
    const run = (fix) => runAudit({ cfg, fix, procs: [], hasConfig: true, stateFile: state });
    const before = run(false);
    assert.ok(before.some((f) => f.level === 'ACTION'), JSON.stringify(before));
    {
      run(true); // git refuses the locked worktree: recorded
      assert.ok(fs.existsSync(w));
      assert.ok(readWaiting(state)[w], 'the refused path is recorded');
      const after = run(false);
      assert.ok(!after.some((f) => f.level === 'ACTION'), JSON.stringify(after));
      assert.ok(after.some((f) => f.level === 'WARN' && /waiting for a restart: 1 merged\+clean/.test(f.msg)), JSON.stringify(after));
      g(s.repo, 'worktree', 'unlock', w);
      run(true);
      assert.ok(!fs.existsSync(w));
      assert.deepEqual(readWaiting(state), {});
    }
  } finally {
    rm(s.dir);
  }
});

test('waiting record: a damaged state file is ignored', () => {
  const f = path.join(tmp(), 'waiting.json');
  fs.writeFileSync(f, '{nope');
  assert.deepEqual(readWaiting(f), {});
  assert.deepEqual(readWaiting(path.join(os.tmpdir(), 'gr-no-such-file.json')), {});
  rm(path.dirname(f));
});
