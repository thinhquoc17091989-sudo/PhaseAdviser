import { runPreflight, ConfigError } from './config-guard.js';
import { TwgError } from './twg-adapter.js';
import { ScenarioFileError } from './scenario-files.js';
import { createSeedRunner } from './seed-runner.js';
import { createVerifyRunner, scenariosFrom } from './verify-runner.js';
import { createOutputPoller } from './output-poller.js';
import { createReportWriter } from './report-writer.js';
import { createRunLog, createRunId } from './run-log.js';
import { readExpectedResults, DEFAULT_EXPECTED_PATH } from './expected-results.js';
import { DEFAULT_RESULTS_DIR } from './results-store.js';

// @doppel:begin block=run-orchestrator req=R109 design=phase-advisor-test-env/run-control
// Run-all orchestrator: runs the fixed steps preflight, seed, trigger, poll, verify, report in this order
// and without any prompt, writing one run-log entry per step (start and outcome are one line: the outcome).
//   - preflight: read-only; any failed check stops the run before any write and every failed check is
//     listed (exit 2).
//   - seed: with --reset the marked objects are deleted first (seed runner reset); without it nothing is
//     deleted. A seed that stops, or any request failure, ends the run with exit 3.
//   - trigger: the transition driver performs the scenario-trigger transitions.
//   - poll: the output poller waits per scenario; a timeout fails only that scenario ("no output within
//     timeout"), the other scenarios and the later steps continue.
//   - verify: object, graph and report checks, reusing the poll results.
//   - report: report.md / report.json and latest through report-writer.
// Exit status: 0 only when every required check passed (verify passed and every trigger succeeded);
// 1 when a check failed; 2 for a preflight, configuration or safety refusal; 3 for a request failure.
// With --dry-run only preflight (reads) and the planned change list run; nothing is sent that writes.
// runAll(ctx) matches the call in cli.js: ctx = { config, adapter, ledger, scenarios, styles, options,
// guarded, console } and returns the exit code. Every collaborator can be injected through ctx.deps.

export const EXIT_PASS = 0;
export const EXIT_CHECK_FAILED = 1;
export const EXIT_REFUSED = 2;
export const EXIT_REQUEST_FAILED = 3;

export const STEP_ORDER = ['preflight', 'seed', 'trigger', 'poll', 'verify', 'report'];

function exitCodeFor(err) {
  if (err instanceof ConfigError || err instanceof ScenarioFileError) return EXIT_REFUSED;
  if (err instanceof TwgError) return err.operation === 'configure' ? EXIT_REFUSED : EXIT_REQUEST_FAILED;
  return EXIT_REQUEST_FAILED;
}

// Operation name and exit status only, never a body.
const errorText = (err) => (err instanceof TwgError
  ? `${err.operation} failed with exit status ${err.exitStatus}`
  : (err?.message ?? 'failed'));

function defaultDeps() {
  return {
    runPreflight,
    createSeedRunner,
    createVerifyRunner,
    createOutputPoller,
    createReportWriter,
    createRunLog,
    createRunId,
    readExpected: readExpectedResults,
    clock: () => new Date(),
    now: undefined,
    sleep: undefined,
  };
}

// @doppel:req R109 -- fixed order without prompts, one run-log entry per step, exit 0 only when all required checks passed
export async function runAll(ctx) {
  const { config, adapter, ledger, scenarios, styles, options = {}, guarded } = ctx;
  const d = { ...defaultDeps(), ...(ctx.deps ?? {}) };
  const out = ctx.console ?? globalThis.console;
  const dryRun = Boolean(options.dryRun);
  const startedAt = d.clock().toISOString();
  const resultsDir = config.resultsDir ?? DEFAULT_RESULTS_DIR;
  const expectedPath = config.expectedResultsPath ?? DEFAULT_EXPECTED_PATH;
  const log = d.createRunLog({ resultsDir, runId: ctx.runId ?? d.createRunId(), clock: d.clock, console: out });
  const steps = [];
  const step = (name, outcome) => { steps.push(name); log.write(name, outcome); };

  let current = 'preflight';
  try {
    // 1. preflight: reads only; stop before any write and list every failed check.
    const preflight = await d.runPreflight(config, adapter, { dryRun });
    if (!preflight.ok) {
      step('preflight', `failed: ${preflight.failures.length} check(s)`);
      for (const f of preflight.failures) log.write('preflight', `failed check: ${f}`);
      return EXIT_REFUSED;
    }
    step('preflight', `passed${preflight.limitations?.length ? `, ${preflight.limitations.length} limitation(s)` : ''}`);

    const runner = d.createSeedRunner({
      adapter, ledger, config, scenarios,
      fallbacks: preflight.fallbacks, limitations: preflight.limitations, dryRun,
    });

    // 2. seed: delete only after an explicit --reset.
    current = 'seed';
    if (options.reset) {
      const res = await runner.reset();
      if (!dryRun && res.ok === false) {
        step('seed', 'failed: reset incomplete');
        return EXIT_REQUEST_FAILED;
      }
    }
    const seeded = await runner.seed({ styles });
    if (dryRun) {
      step('seed', `dry run, nothing sent: ${JSON.stringify(seeded.plan?.summary ?? {})}`);
      return EXIT_PASS;
    }
    if (!seeded.ok) {
      const s = seeded.stopped ?? {};
      step('seed', `failed at ${s.step ?? '?'}: ${s.message ?? 'stopped'}`);
      await writeReport({ verify: undefined, exitStatus: EXIT_REQUEST_FAILED, notes: [`seed stopped: ${s.message ?? ''}`] });
      return EXIT_REQUEST_FAILED;
    }
    step('seed', `done, created ${JSON.stringify(seeded.created)}`);

    // 3. trigger: the scenario-trigger transitions.
    current = 'trigger';
    const trig = await runner.trigger({ runId: log.runId, styles });
    const triggerFailures = (trig.results ?? []).filter((r) => !r.ok);
    step('trigger', trig.ok === false || triggerFailures.length > 0
      ? `failed: ${triggerFailures.length} trigger(s)` : `done, ${(trig.results ?? []).length} trigger(s)`);

    // 4. poll: a timeout fails only its scenario.
    current = 'poll';
    const expected = await d.readExpected(expectedPath);
    const scenarioList = scenariosFrom(expected);
    const poller = d.createOutputPoller({
      adapter, pollTimeoutSeconds: config.pollTimeoutSeconds, now: d.now, sleep: d.sleep,
    });
    const pollResults = scenarioList.length === 0 ? [] : await poller.poll(scenarioList);
    const timedOut = pollResults.filter((r) => !r.found);
    step('poll', `${pollResults.length - timedOut.length} of ${pollResults.length} scenario(s) have output`
      + (timedOut.length > 0 ? `; ${timedOut.map((r) => `${r.issueKey}: ${r.reason}`).join('; ')}` : ''));

    // 5. verify: reuse the poll results, run the three checks.
    current = 'verify';
    const verifier = d.createVerifyRunner({
      adapter, ledger, config,
      readExpected: async () => expected,
      poller: { poll: async () => pollResults },
      now: d.now, sleep: d.sleep,
    });
    const verify = await verifier.verify();
    const failedChecks = verify.report?.failures ?? [];
    step('verify', verify.passed ? 'passed' : `failed: ${failedChecks.length} check(s)`);
    for (const f of failedChecks) log.write('verify', `failed ${f.check}: ${f.detail}`);

    // 6. report; exit 0 only when every required check passed.
    current = 'report';
    const exitStatus = verify.exitStatus === 0 && triggerFailures.length === 0 && trig.ok !== false
      ? EXIT_PASS : EXIT_CHECK_FAILED;
    const written = await writeReport({
      verify, exitStatus, limitations: seeded.limitations, fallbacks: preflight.fallbacks,
      notes: triggerFailures.map((t) => `trigger failed for ${t.key ?? t.ref}`),
    });
    step('report', `written, exit status ${exitStatus}`);
    out.log(`report: ${written.paths.latestMarkdown}`);
    return exitStatus;
  } catch (err) {
    const code = exitCodeFor(err);
    steps.push(current);
    log.write(current, `failed: ${errorText(err)}`);
    out.error(`pa-test-env: ${errorText(err)}`);
    return code;
  }

  async function writeReport({ verify, exitStatus, limitations = [], fallbacks, notes = [] }) {
    const writer = d.createReportWriter({ resultsDir });
    return writer.write({
      runId: log.runId, siteUrl: guarded?.site, startedAt, finishedAt: d.clock().toISOString(),
      verify, exitStatus, limitations, fallbacks, notes,
    });
  }
}
// @doppel:end block=run-orchestrator
