#!/usr/bin/env node
/**
 * Runs one of Doppelgeist's scripts for a project: `node .kiro/doppel/run.mjs mcp/update-trace.mjs <id>`.
 *
 * Setup copies this file into the project as .kiro/doppel/run.mjs, so the project's hooks, MCP
 * settings and CLI agent name it, not the folder Doppelgeist is installed in. That folder is under
 * the person's home folder, with their login in its path, and Kiro copied it from the hooks into
 * the spec tasks it wrote: there for anyone reading the repository or watching a screen recording.
 * It also names the version, which an update deletes.
 *
 * Where Doppelgeist is comes from where.json beside it (written by setup; `~` for the home folder),
 * or, when that version is gone, the newest one installed in Kiro.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const home = (p) => p.replace(/^~(?=[\\/]|$)/, homedir());
const version = (n) => n.replace(/^doppel\.doppel-/, '').split(/[.-]/).map((x) => Number(x) || 0);
const newestFirst = (a, b) => {
  const x = version(a), y = version(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
  return 0;
};

function packageDir() {
  let said = '';
  try { said = home(String(JSON.parse(readFileSync(join(here, 'where.json'), 'utf8')).dir ?? '')); } catch { /* not written */ }
  if (said && existsSync(said)) return said;
  const exts = join(homedir(), '.kiro', 'extensions');
  let installed = [];
  try { installed = readdirSync(exts).filter((n) => /^doppel\.doppel-\d/.test(n)).sort(newestFirst); } catch { /* no extensions folder */ }
  for (const n of installed) { const d = join(exts, n, 'doppel'); if (existsSync(d)) return d; }
  return said;
}

const [script, ...args] = process.argv.slice(2);
if (!/^(mcp|bin)\/[\w.-]+\.mjs$/.test(script ?? '')) {
  console.error(`Doppelgeist: which script? Expected mcp/<name>.mjs or bin/<name>.mjs, got ${script ?? 'nothing'}.`);
  process.exit(2);
}
const dir = packageDir();
if (!dir || !existsSync(join(dir, script))) {
  console.error('Doppelgeist: it is not installed on this machine, so this hook does nothing. Install the Doppelgeist extension in Kiro.');
  process.exit(2);
}
const run = spawnSync(process.execPath, [join(dir, script), ...args], { stdio: 'inherit' });
process.exit(run.status ?? 1);
