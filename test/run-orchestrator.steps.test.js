import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runAll, STEP_ORDER, EXIT_PASS, EXIT_CHECK_FAILED, EXIT_REFUSED } from '../src/run-orchestrator.js';
import { createRunLog } from '../src/run-log.js';
import { createReportWriter } from '../src/report-writer.js';

// @doppel:begin block=run-orchestrator req=R109 design=phase-advisor-test-env/run-control
// Step order, poll timeout isolation, preflight stop and latest report, with every collaborator injected.

const EXPECTED = {
  styles: [],
  problems: [
    { problemId: 'p1', issueKey: 'PAS-1', projectKey: 'PAS' },
    { problemId: 'p2', issueKey: 'PAS-2', projectKey: 'PAS' },
  ],
};

function silent() {
  const lines = [];
  return { lines, log: (l) => lines.push(l), error: (l) => lines.push(l) };
}

function build({ preflight, pollFound = () => true, dir } = {}) {
  const calls = [];
  const resultsDir = dir ?? mkdtempSync(join(tmpdir(), 'orch-steps-'));
  const deps = {
    runPreflight: async () => {
      calls.push('preflight');
      return preflight ?? { ok: true, fallbacks: {}, limitations: [] };
    },
    createSeedRunner: () => ({
      reset: async () => ({ ok: true }),
      seed: async () => { calls.push('seed'); return { ok: true, created: { issues: 2 }, limitations: [] }; },
      trigger: async () => { calls.push('trigger'); return { ok: true, results: [{ ok: true, key: 'PAS-1' }] }; },
    }),
    readExpected: async () => EXPECTED,
    createOutputPoller: () => ({
      poll: async (list) => {
        calls.push('poll');
        return list.map((s) => pollFound(s.issueKey)
          ? { issueKey: s.issueKey, found: true }
          : { issueKey: s.issueKey, found: false, reason: 'no output within timeout' });
      },
    }),
    createVerifyRunner: ({ poller }) => ({
      verify: async () => {
        calls.push('verify');
        const polled = await poller.poll();
        const failures = polled.filter((r) => !r.found).map((r) => ({ check: `poll ${r.issueKey}`, detail: r.reason }));
        return { passed: failures.length === 0, exitStatus: failures.length ? 1 : 0, pollResults: polled, report: { failures, expected: EXPECTED } };
      },
    }),
    createReportWriter: (o) => {
      const real = createReportWriter({ resultsDir: o.resultsDir });
      return { write: async (run) => { calls.push('report'); return real.write(run); } };
    },
    createRunLog: (o) => createRunLog({ ...o, console: silent() }),
    createRunId: () => 'run-1',
  };
  const out = silent();
  const ctx = {
    config: { resultsDir, pollTimeoutSeconds: 1 },
    adapter: {}, ledger: {}, scenarios: {}, styles: [], options: {}, guarded: { site: 'https://x.atlassian.net' },
    console: out, runId: 'run-1', deps,
  };
  const logLines = () => {
    const p = join(resultsDir, 'run-1', 'run.log');
    return existsSync(p) ? readFileSync(p, 'utf8').trim().split('\n').map((l) => l.split('\t')) : [];
  };
  return { ctx, calls, resultsDir, logLines };
}

// @doppel:req R109 -- steps run as preflight, seed, trigger, poll, verify, report, one run-log entry each
test('steps run in fixed order with one run-log entry each', async () => {
  const t = build();
  const code = await runAll(t.ctx);
  assert.equal(code, EXIT_PASS);
  assert.deepEqual(STEP_ORDER, ['preflight', 'seed', 'trigger', 'poll', 'verify', 'report']);
  assert.deepEqual(t.calls, STEP_ORDER);
  assert.deepEqual(t.logLines().map((l) => l[1]), STEP_ORDER);
});

// @doppel:req R109 -- a poll timeout fails only that scenario with the timeout message
test('poll timeout fails only the scenario that timed out', async () => {
  const t = build({ pollFound: (k) => k !== 'PAS-2' });
  const code = await runAll(t.ctx);
  assert.equal(code, EXIT_CHECK_FAILED);
  const entries = t.logLines();
  const poll = entries.find((l) => l[1] === 'poll')[2];
  assert.match(poll, /1 of 2 scenario\(s\) have output/);
  assert.ok(poll.includes('PAS-2: no output within timeout'));
  assert.ok(!poll.includes('PAS-1:'));
  const failed = entries.filter((l) => l[1] === 'verify' && l[2].startsWith('failed '));
  assert.ok(failed.some((l) => l[2].includes('PAS-2') && l[2].includes('no output within timeout')));
  assert.ok(!failed.some((l) => l[2].includes('PAS-1')));
  assert.deepEqual(t.calls, STEP_ORDER);
});

// @doppel:req R109 -- a failed preflight logs every failed check and stops before seed
test('preflight failure logs every failed check and stops before seed', async () => {
  const t = build({ preflight: { ok: false, failures: ['run `twg login`', 'project PAK exists', 'site not allowed'] } });
  const code = await runAll(t.ctx);
  assert.equal(code, EXIT_REFUSED);
  assert.deepEqual(t.calls, ['preflight']);
  const entries = t.logLines();
  assert.ok(entries.every((l) => l[1] === 'preflight'));
  const text = entries.map((l) => l[2]).join('\n');
  for (const f of ['run `twg login`', 'project PAK exists', 'site not allowed']) assert.ok(text.includes(f), f);
});

// @doppel:req R109 -- the latest report is written after the run
test('latest report is written to the results directory', async () => {
  const t = build();
  await runAll(t.ctx);
  const shown = t.ctx.console.lines.find((l) => String(l).startsWith('report: '));
  assert.ok(shown, 'report path printed');
  const path = shown.slice('report: '.length);
  assert.ok(existsSync(path), path);
  assert.match(readFileSync(path, 'utf8'), /run run-1/);
});
// @doppel:end block=run-orchestrator
