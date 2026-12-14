// A cleanup step that cannot finish must say why, and what to do next.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { explainFsError, explainKill, cleanHusks, removeEmptyTree } from '../scripts/good-roommate.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'grtr-reason-'));
const script = new URL('../scripts/good-roommate.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

test('explainFsError: a busy folder says it is in use and that a restart frees it', () => {
  const r = explainFsError(Object.assign(new Error('EBUSY: resource busy or locked, rmdir'), { code: 'EBUSY' }));
  assert.match(r.reason, /in use by another program/);
  assert.match(r.hint, /restart/);
  assert.match(r.hint, /next --fix removes it/);
});

test('explainFsError: permission, not-empty, already-gone and unknown errors each get their own words', () => {
  assert.match(explainFsError({ code: 'EPERM' }).reason, /permission denied/);
  assert.match(explainFsError({ code: 'EACCES' }).reason, /permission denied/);
  assert.match(explainFsError({ code: 'ENOTEMPTY' }).reason, /no longer empty/);
  assert.match(explainFsError(new Error('not empty')).reason, /no longer empty/);
  assert.match(explainFsError({ code: 'ENOENT' }).reason, /already gone/);
  assert.match(explainFsError(new Error('weird failure\nsecond line')).reason, /^weird failure$/);
  assert.ok(explainFsError(null).hint.length > 0);
});

test('explainKill: a refused process names rights as the cause; one that will not end says so', () => {
  assert.match(explainKill('EPERM').reason, /administrator rights|another user/);
  assert.match(explainKill('STILL_RUNNING').reason, /still running/);
  assert.ok(explainKill('').hint.length > 0);
});

test('cleanHusks: reports each folder it kept, with the reason and the hint', () => {
  const calls = [];
  const remover = (d) => {
    calls.push(d);
    if (d === 'locked-a' || d === 'locked-b') throw Object.assign(new Error('EBUSY: resource busy or locked, rmdir'), { code: 'EBUSY' });
  };
  const r = cleanHusks(['ok-1', 'locked-a', 'locked-b'], remover);
  assert.equal(r.removed, 1);
  assert.deepEqual(r.kept.map((k) => k.dir), ['locked-a', 'locked-b']);
  for (const k of r.kept) {
    assert.match(k.reason, /in use by another program/);
    assert.match(k.hint, /restart/);
  }
  assert.equal(calls.length, 3, 'every folder was tried; one failure does not stop the rest');
});

test('cleanHusks: a folder that filled up after the scan is kept and explained', () => {
  const d = tmp();
  try {
    const husk = path.join(d, 'husk');
    fs.mkdirSync(path.join(husk, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(husk, 'sub', 'late.txt'), 'x');
    const r = cleanHusks([husk], removeEmptyTree);
    assert.equal(r.removed, 0);
    assert.match(r.kept[0].reason, /no longer empty/);
    assert.ok(fs.existsSync(path.join(husk, 'sub', 'late.txt')), 'the file survives');
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

// On Windows a program whose working folder is the husk really does lock it ("Device or resource busy"), the case seen on a real PC.
test('--fix names each empty folder it could not remove and why (a folder held open by another program)', { skip: process.platform !== 'win32' }, async () => {
  const d = tmp();
  let holder;
  try {
    const home = path.join(d, 'home');
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    const roots = path.join(d, 'wt');
    const free = path.join(roots, 'wt-free');
    const locked = path.join(roots, 'wt-locked');
    fs.mkdirSync(free, { recursive: true });
    fs.mkdirSync(locked, { recursive: true });
    const cfg = path.join(d, 'cfg.json');
    fs.writeFileSync(cfg, JSON.stringify({ worktreeRoots: [roots], allowFix: ['husks'], serverPatterns: [], browserPatterns: ['zzz-none'] }));
    holder = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)', 'grtr-holder'], { cwd: locked, stdio: 'ignore', windowsHide: true });
    await new Promise((r) => setTimeout(r, 800));
    const env = { ...process.env, USERPROFILE: home, HOME: home, GOOD_ROOMMATE_HOME: path.join(d, 'gr') };
    const r = spawnSync(process.execPath, [script, '--config', cfg, '--fix'], { encoding: 'utf8', env, timeout: 120000 });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /removed 1 of 2 empty worktree folders/);
    assert.match(r.stdout, /not removed: .*wt-locked is (in use by another program|the OS refused)/);
    assert.match(r.stdout, /restart|close programs/);
    assert.ok(!fs.existsSync(free), 'the free folder was removed');
    assert.ok(fs.existsSync(locked), 'the locked folder stays');
  } finally {
    if (holder) holder.kill();
    await new Promise((r) => setTimeout(r, 500));
    fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
});
