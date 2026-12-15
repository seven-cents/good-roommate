#!/usr/bin/env node
// Prints the Good Roommate habit at session start so it applies without the skill having to load, then does the
// automatic housekeeping for leftovers of sessions that crashed or were force-closed (when no cleanup could run):
//   1. stops what DEAD sessions provably started (their own recorded processes) and registers this session;
//   2. reports other possible leftovers found by a quick scan, read-only (a guess by name or pattern is never stopped automatically).
// Mode: GOOD_ROOMMATE_MODE = full (default) | lite | off (prints nothing at all).
// GOOD_ROOMMATE_SCAN=off turns the scan and the housekeeping off. GOOD_ROOMMATE_AUTO=off (or "autoClean": false in the
// config) keeps the scan report but stops nothing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { listProcesses, appendLedger } from '../scripts/good-roommate.mjs';
import { autoSettings, findRoot, startSession, summarize } from '../scripts/automation.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPEAT_HOURS = 12; // the same set of leftovers is mentioned at most once per this many hours

/** Turns the scan's report-only findings into a short notice, or '' when there is nothing to tell. */
export function noticeFor(findings) {
  const left = (Array.isArray(findings) ? findings : []).filter((f) => f && f.leftover === true && f.level !== 'OK');
  if (!left.length) return '';
  const lines = left.map((f) => `- ${String(f.msg).replace(/\s+/g, ' ').slice(0, 220)}`);
  return [
    'Good Roommate scan at session start (read-only, nothing was changed): possible leftovers from an earlier session, for example one that crashed before it could clean up.',
    ...lines,
    'Tell the user in one short sentence, and ask before stopping anything: it may be in use. They can run /roommate for the full list.',
  ].join('\n');
}

/** True when this exact notice was already shown recently (so a deliberately left-running item is not repeated every session). */
export function alreadyShown(stampFile, notice, now = Date.now()) {
  const hash = crypto.createHash('sha256').update(notice).digest('hex');
  try {
    const s = JSON.parse(fs.readFileSync(stampFile, 'utf8'));
    if (s.hash === hash && now - s.t < REPEAT_HOURS * 3600e3) return true;
  } catch {
    /* no stamp yet */
  }
  try {
    fs.writeFileSync(stampFile, JSON.stringify({ hash, t: now }));
  } catch {
    /* a stamp problem only means the notice may repeat */
  }
  return false;
}

/** Runs the quick read-only scan. A failure, a missing Node feature or a timeout means no notice: this hook never blocks a session. */
export function scanNotice({ script = path.join(root, 'scripts', 'good-roommate.mjs'), timeoutMs = 8000, stampFile = path.join(os.tmpdir(), 'good-roommate-notice.json'), extraArgs = [] } = {}) {
  try {
    const r = spawnSync(process.execPath, [script, '--quick', '--json', ...extraArgs], { encoding: 'utf8', timeout: timeoutMs, windowsHide: true });
    if (r.status !== 0 || !r.stdout) return '';
    const notice = noticeFor(JSON.parse(r.stdout).findings);
    return notice && !alreadyShown(stampFile, notice) ? notice : '';
  } catch {
    return '';
  }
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

/** Stop what dead sessions provably started, register this session. Returns a notice or ''. Never throws. */
export function sessionHousekeeping({ sessionId, settings = autoSettings() }) {
  try {
    if (!settings.enabled || !sessionId) return '';
    const procs = listProcesses();
    if (!procs) return '';
    const r = startSession({ sessionId, procs, root: findRoot(procs, process.pid), cfg: settings.cfg });
    if (!r.stopped) return '';
    try {
      appendLedger([{ done: { kind: 'session-processes', count: r.stopped, mb: Math.round(r.targets.reduce((a, p) => a + (p.mem || 0), 0) / 1048576) } }]);
    } catch {
      /* a ledger problem never blocks housekeeping */
    }
    return `Good Roommate stopped ${summarize(r.targets)} automatically: ${r.stopped === 1 ? 'it was' : 'they were'} started by an earlier session that ended without cleaning up, so nobody was using ${r.stopped === 1 ? 'it' : 'them'}. Tell the user in one short sentence what was stopped.`;
  } catch {
    return '';
  }
}

function main() {
  const mode = String(process.env.GOOD_ROOMMATE_MODE || 'full').toLowerCase();
  if (mode === 'off') return;
  let text = '';
  try {
    text = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
  } catch {
    text = '';
  }
  const lite = [
    'Good Roommate (lite): stop what you start before finishing; never stop or delete what you did not start;',
    'keep only what the user explicitly asked to keep running (a server started to test something is not that; if they did ask, mark it with node scripts/automation.mjs keep <pid> from this skill\'s folder); never lose unsaved work; when unsure, ask.',
  ].join(' ');
  console.log(mode === 'lite' || !text ? lite : text.trim());
  if (String(process.env.GOOD_ROOMMATE_SCAN || 'on').toLowerCase() === 'off') return;
  const input = readHookInput();
  const settings = autoSettings();
  const parts = [sessionHousekeeping({ sessionId: input.session_id, settings }), scanNotice()];
  const out = parts.filter(Boolean).join('\n\n');
  if (out) console.log('\n' + out);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
