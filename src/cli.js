import { pathToFileURL } from 'node:url';
import { guard, runPreflight, ConfigError } from './config-guard.js';
import { createTwgAdapter, TwgError } from './twg-adapter.js';
import { createLedger, defaultLedgerPath } from './ledger.js';
import { loadScenarios, ScenarioFileError, STYLE_FILES } from './scenario-files.js';
import { createSeedRunner } from './seed-runner.js';
import { createVerifyRunner } from './verify-runner.js';
import { createReportWriter } from './report-writer.js';
import { createRunId } from './run-log.js';
import { runAll } from './run-orchestrator.js';

// @doppel:begin block=cli req=R105,R106,R109 design=phase-advisor-test-env/run-control
// Command line: parses seed, reset (--recreate), verify and run-all (--reset) with --dry-run, --config and
// --style, calls the guard before any write, the planner (through the seed runner) for the plan, Seeding
// for seed and reset, Verification for verify, prints the summary and the latest report path.
// Exit codes: 0 pass, 1 check failed, 2 configuration, preflight or safety refusal, 3 request failure.
// main(argv, deps) returns the exit code and never calls process.exit, so tests inject every dependency.
// run-all is a dependency (deps.runAll); by default it is the run-orchestrator's runAll.

export const EXIT_PASS = 0;
export const EXIT_CHECK_FAILED = 1;
export const EXIT_REFUSED = 2;
export const EXIT_REQUEST_FAILED = 3;

export const COMMANDS = ['seed', 'reset', 'verify', 'run-all'];
export const DEFAULT_CONFIG = 'test-env/config.json';

export const USAGE = `usage: node bin/pa-test-env.js <command> [--config <file>] [--dry-run] [--style <name>]

  seed      create missing objects; a second run creates none
  reset     delete marked objects only; --recreate seeds again afterwards
  verify    object, graph and report checks; non-zero exit on any failure
  run-all   preflight, seed, triggers, poll, verify, report; --reset deletes marked objects first
  --dry-run list planned changes; sends no write request
exit codes: 0 pass, 1 check failed, 2 configuration, preflight or safety refusal, 3 request failure`;

// Returns { ok: true, command, options } or { ok: false, message }. Pure.
export function parseArgs(argv) {
  const options = { config: DEFAULT_CONFIG, dryRun: false, style: null, recreate: false, reset: false };
  let command = null;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--dry-run') options.dryRun = true;
    else if (a === '--recreate') options.recreate = true;
    else if (a === '--reset') options.reset = true;
    else if (a === '--config' || a === '--style') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) return { ok: false, message: `${a} needs a value` };
      i += 1;
      if (a === '--config') options.config = value;
      else options.style = value;
    } else if (a.startsWith('--')) return { ok: false, message: `unknown option: ${a}` };
    else if (command === null) command = a;
    else return { ok: false, message: `unexpected argument: ${a}` };
  }
  if (command === null) return { ok: false, message: 'no command given' };
  if (!COMMANDS.includes(command)) return { ok: false, message: `unknown command: ${command}` };
  if (options.recreate && command !== 'reset') return { ok: false, message: '--recreate applies to reset only' };
  if (options.reset && command !== 'run-all') return { ok: false, message: '--reset applies to run-all only' };
  if (options.style !== null && !Object.hasOwn(STYLE_FILES, options.style)) {
    return { ok: false, message: `unknown style: ${options.style} (expected one of ${Object.keys(STYLE_FILES).join(', ')})` };
  }
  return { ok: true, command, options };
}

// Maps a thrown error to an exit code. Only operation names and exit statuses are printed, never a body.
export function exitCodeFor(err) {
  if (err instanceof ConfigError || err instanceof ScenarioFileError) return EXIT_REFUSED;
  if (err instanceof TwgError) return err.operation === 'configure' ? EXIT_REFUSED : EXIT_REQUEST_FAILED;
  return EXIT_REQUEST_FAILED;
}

function defaultDeps() {
  return {
    guard,
    runPreflight,
    createAdapter: createTwgAdapter,
    createLedger: (opts) => createLedger({ path: defaultLedgerPath(), ...opts }),
    loadScenarios,
    createSeedRunner,
    createVerifyRunner,
    createReportWriter,
    createRunId,
    clock: () => new Date(),
    console: globalThis.console,
    runAll,
  };
}

function printSummary(out, title, lines) {
  out.log(title);
  for (const l of lines) out.log(`  ${l}`);
}

/**
 * @param {string[]} argv  arguments after the script name
 * @param {object} [deps]  any of the defaults below can be replaced (adapter, config, fs, console)
 * @returns {Promise<number>} the exit code
 */
export async function main(argv, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  const out = d.console;

  const parsed = parseArgs(argv);
  if (!parsed.ok) {
    out.error(`pa-test-env: ${parsed.message}`);
    out.error(USAGE);
    return EXIT_REFUSED;
  }
  const { command, options } = parsed;

  try {
    // The guard runs first: no adapter exists and nothing is written before the site is accepted.
    const guarded = await d.guard(options.config, { dryRun: options.dryRun });
    if (!guarded.ok) {
      out.error(`pa-test-env: refused: ${guarded.refusal}`);
      return EXIT_REFUSED;
    }
    const config = guarded.config;

    const adapter = d.createAdapter({
      site: guarded.site,
      allowlist: config.allowlist,
      dryRun: options.dryRun,
      profile: config.twgProfile,
    });
    // @doppel:req R105 -- reload what earlier runs recorded (ids, links, transitions) before any step
    const ledger = d.createLedger({ siteUrl: guarded.site });
    ledger.load?.();
    // --style wins; otherwise the optional config field `styles`; otherwise every style.
    const styles = options.style ? [options.style] : (Array.isArray(config.styles) && config.styles.length > 0 ? config.styles : undefined);
    // Scenario files are read before any write; a missing or invalid file stops the run here.
    const scenarios = await d.loadScenarios(config.scenarioDir, styles ? { styles } : undefined);

    if (command === 'run-all') {
      const result = await d.runAll({ config, adapter, ledger, scenarios, styles, options, guarded, console: out });
      return typeof result === 'number' ? result : (result?.exitCode ?? EXIT_REQUEST_FAILED);
    }

    if (command === 'verify') return await runVerify({ d, out, config, adapter, ledger, guarded });

    // seed and reset need the preflight fallbacks; preflight only reads.
    const preflight = await d.runPreflight(config, adapter, { dryRun: options.dryRun });
    if (!preflight.ok) {
      out.error('pa-test-env: preflight failed:');
      for (const f of preflight.failures) out.error(`  - ${f}`);
      return EXIT_REFUSED;
    }
    const runner = d.createSeedRunner({
      adapter, ledger, config, scenarios,
      fallbacks: preflight.fallbacks, limitations: preflight.limitations, dryRun: options.dryRun,
    });

    if (command === 'seed') return runSeedResult(out, await runner.seed({ styles }), options);

    // reset
    const res = await runner.reset({ recreate: options.recreate });
    if (res.dryRun) {
      printSummary(out, 'reset (dry run): would delete', [
        `issues: ${res.found.issues.length}`, `projects: ${res.found.projects.length}`, `spaces: ${res.found.spaces.length}`,
      ]);
      return EXIT_PASS;
    }
    printSummary(out, res.ok ? 'reset done' : 'reset incomplete', [
      `issues deleted: ${res.deleted.issues.length}`,
      `projects deleted: ${res.deleted.projects.length}`,
      `spaces deleted: ${res.deleted.spaces.length}`,
      ...res.failed.map((f) => `failed: ${f.kind} ${f.id} (${f.operation} exit status ${f.exitStatus})`),
    ]);
    if (!res.ok) return EXIT_REQUEST_FAILED;
    if (res.recreated) out.log('recreated after reset');
    return EXIT_PASS;
  } catch (err) {
    const code = exitCodeFor(err);
    const text = err instanceof TwgError ? `${err.operation} failed with exit status ${err.exitStatus}` : err?.message ?? 'failed';
    out.error(`pa-test-env: ${text}`);
    return code;
  }
}

function runSeedResult(out, run, options) {
  if (run.dryRun) {
    const s = run.plan.summary;
    printSummary(out, 'seed (dry run): planned changes, nothing sent', [JSON.stringify(s)]);
    return EXIT_PASS;
  }
  printSummary(out, run.ok ? 'seed done' : 'seed stopped', [
    `created: ${JSON.stringify(run.created)}`,
    ...(run.stopped ? [`stopped at ${run.stopped.step}: ${run.stopped.message}`] : []),
    ...run.limitations.map((l) => `limitation: ${l}`),
  ]);
  return run.ok ? EXIT_PASS : EXIT_REQUEST_FAILED;
}

// @doppel:req R106 -- verify: run the checks, write the report, print the summary and the latest report path
async function runVerify({ d, out, config, adapter, ledger, guarded }) {
  const startedAt = d.clock().toISOString();
  const verifier = d.createVerifyRunner({ adapter, ledger, config });
  const verify = await verifier.verify();
  const runId = d.createRunId();
  const writer = d.createReportWriter({ resultsDir: config.resultsDir });
  const written = await writer.write({
    runId, siteUrl: guarded.site, startedAt, finishedAt: d.clock().toISOString(),
    verify, exitStatus: verify.exitStatus,
  });
  const total = written.report?.summary?.total;
  printSummary(out, verify.passed ? 'verify passed' : 'verify failed', [
    ...(total ? [`passed ${total.passed}, failed ${total.failed}, skipped ${total.skipped}`] : []),
    ...verify.report.failures.map((f) => `failed ${f.check}: ${f.detail}`),
    ...verify.report.notes.map((n) => `note: ${n}`),
  ]);
  out.log(`report: ${written.paths.latestMarkdown}`);
  return verify.exitStatus === 0 ? EXIT_PASS : EXIT_CHECK_FAILED;
}

// Entry used by bin/pa-test-env.js.
export async function runCli(argv = process.argv.slice(2), deps = {}) {
  return main(argv, deps);
}

export const isMain = (metaUrl, argv1 = process.argv[1]) => Boolean(argv1) && metaUrl === pathToFileURL(argv1).href;
// @doppel:end block=cli
