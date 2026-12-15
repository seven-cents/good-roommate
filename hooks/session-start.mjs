#!/usr/bin/env node
// Prints the Good Roommate habit at session start so it applies without the skill having to load.
// Mode: GOOD_ROOMMATE_MODE = full (default) | lite | off. Prints nothing when off.
// It then runs a quick read-only scan for stray processes, so leftovers from a session that crashed or was
// force-closed (when no cleanup could run) are noticed at the next start. GOOD_ROOMMATE_SCAN=off turns the scan off.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPEAT_HOURS = 12; // the same set of leftovers is mentioned at most once per this many hours

/** Turns the quick scan's findings into a short notice, or '' when there is nothing to tell. */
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

/** Runs the quick scan. Any failure, a missing Node feature or a timeout means no notice: this hook never blocks a session. */
export function scanNotice({ script = path.join(root, 'scripts', 'good-roommate.mjs'), timeoutMs = 8000, stampFile = path.join(os.tmpdir(), 'good-roommate-notice.json'), extraArgs = [] } = {}) {
  try {
    const r = spawnSync(process.execPath, [script, '--quick', '--json', ...extraArgs], { encoding: 'utf8', timeout: timeoutMs, windowsHide: true });
    if (r.status !== 0 || !r.stdout) return '';
    const notice = noticeFor(JSON.parse(r.stdout).findings);
    if (!notice || alreadyShown(stampFile, notice)) return '';
    return notice;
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
    'keep only what the user explicitly asked to keep running (a server started to test something is not that); never lose unsaved work; when unsure, ask.',
  ].join(' ');
  console.log(mode === 'lite' || !text ? lite : text.trim());
  if (String(process.env.GOOD_ROOMMATE_SCAN || 'on').toLowerCase() !== 'off') {
    const n = scanNotice();
    if (n) console.log('\n' + n);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
