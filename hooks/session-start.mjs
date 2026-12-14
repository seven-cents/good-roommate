#!/usr/bin/env node
// Prints the Good Roommate habit at session start so it applies without the skill having to load.
// Mode: GOOD_ROOMMATE_MODE = full (default) | lite | off. Prints nothing when off.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const mode = String(process.env.GOOD_ROOMMATE_MODE || 'full').toLowerCase();
if (mode === 'off') process.exit(0);

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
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
if (mode === 'lite' || !text) console.log(lite);
else console.log(text.trim());
