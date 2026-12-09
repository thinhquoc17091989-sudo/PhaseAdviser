import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
// @doppel:begin block=run-log req=R109 design=phase-advisor-test-env/run-control
// Run log: one line per step (timestamp, step, outcome) in test-env/results/<run-id>/run.log.
// The console uses the same writer. The tool reads no credential, so no entry can hold one.

// @doppel:req R109 -- run id is a UTC timestamp plus a short random suffix, e.g. 20260112T091500Z-a3f9
export function createRunId({ clock = () => new Date(), random = Math.random } = {}) {
  const stamp = clock().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const suffix = Math.floor(random() * 0x10000).toString(16).padStart(4, '0').slice(-4);
  return `${stamp}-${suffix}`;
}

function oneLine(value) {
  return String(value ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
}

// @doppel:req R109 -- one line per step to run.log, echoed to the console through the same writer
export function createRunLog({
  resultsDir,
  runId,
  clock = () => new Date(),
  random = Math.random,
  console: out = globalThis.console,
} = {}) {
  if (!resultsDir) throw new Error('run-log: resultsDir is required');
  const id = runId ?? createRunId({ clock, random });
  const dir = join(resultsDir, id);
  const path = join(dir, 'run.log');
  let ready = false;

  function write(step, outcome) {
    const line = `${clock().toISOString()}\t${oneLine(step)}\t${oneLine(outcome)}`;
    if (!ready) {
      mkdirSync(dir, { recursive: true });
      ready = true;
    }
    appendFileSync(path, `${line}\n`, 'utf8');
    out.log(line);
    return line;
  }

  return { runId: id, dir, path, write };
}
// @doppel:end block=run-log
