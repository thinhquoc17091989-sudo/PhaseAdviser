import { readExpectedResults, DEFAULT_EXPECTED_PATH } from './expected-results.js';
import { createObjectChecker } from './object-checker.js';
import { checkGraph, expectedRelations } from './graph-checker.js';
import { createOutputPoller } from './output-poller.js';
import { createReportComparer } from './report-comparer.js';

// @doppel:begin block=verify-runner req=R104,R106,R109 design=phase-advisor-test-env/verification
// Verify runner: reads the expected results, runs the output poller and the three checks (objects,
// graph relations, panel report), collects every result without stopping at the first failure, and
// returns the verify report, the per-scenario poll results and the exit status.
// Exit status: 0 when every required check passed, 1 otherwise. Required checks are the object
// check and the poll of every scenario. A skipped graph check is not required; a graph relation
// that is not visible fails. A report comparison that is unavailable is not a failed check but is
// reported; a mismatch fails. Every part can be injected, so tests need no twg and no clock.

export const EXIT_PASSED = 0;
export const EXIT_CHECK_FAILED = 1;

const errorText = (err) => `${err?.operation ?? 'check'} failed${err?.exitStatus != null ? ` (exit ${err.exitStatus})` : ''}: ${err?.message ?? err}`;

// Run one part; an exception becomes a failed entry so the other parts still run.
async function guarded(name, fn, onError) {
  try {
    return await fn();
  } catch (err) {
    return onError(errorText(err), name);
  }
}

// One scenario per issue that carries a planted problem (several problems may share an issue).
export function scenariosFrom(expected) {
  const seen = new Map();
  for (const p of expected?.problems ?? []) {
    if (p.issueKey && !seen.has(p.issueKey)) {
      seen.set(p.issueKey, { id: p.issueKey, issueKey: p.issueKey, projectKey: p.projectKey, style: p.style });
    }
  }
  return [...seen.values()];
}

// @doppel:req R106 -- the optional config field `styles` limits what verify expects (styles, problems, cross-domain links)
export function limitToStyles(expected, config = {}) {
  if (!Array.isArray(config.styles) || config.styles.length === 0 || !expected) return expected;
  const keep = new Set(config.styles);
  const keys = new Set((expected.styles ?? []).filter((s) => keep.has(s.style)).map((s) => s.projectKey));
  return {
    ...expected,
    styles: (expected.styles ?? []).filter((s) => keep.has(s.style)),
    problems: (expected.problems ?? []).filter((p) => keep.has(p.style)),
    crossDomainLinks: (expected.crossDomainLinks ?? []).filter((c) => keys.has(c.fromProject) && keys.has(c.toProject)),
  };
}

/**
 * @param {object} options
 * @param {{run: Function, site?: string}} [options.adapter]  twg-adapter (or the fake); used for default parts
 * @param {object} [options.ledger]            ledger, handed to the default object checker
 * @param {object} [options.config]            { graphWaitSeconds, pollTimeoutSeconds, graphAccess, expectedResultsPath, reportSource }
 * @param {Function} [options.readExpected]    async (path) => expected results
 * @param {{check: Function}} [options.objectChecker]
 * @param {Function} [options.graphCheck]      async ({adapter, relations, ...}) => graph result
 * @param {{poll: Function}} [options.poller]
 * @param {{compare: Function}} [options.comparer]
 * @param {() => number} [options.now]
 * @param {(ms:number)=>Promise} [options.sleep]
 */
export function createVerifyRunner(options = {}) {
  const config = options.config ?? {};
  const readExpected = options.readExpected ?? readExpectedResults;
  const graphCheck = options.graphCheck ?? checkGraph;

  // @doppel:req R106 -- read expectations, run poller and the three checks, collect everything
  // @doppel:req R104 -- graph relations are reported visible, not visible or skipped
  // @doppel:req R109 -- one poll result per scenario; a timeout fails only its scenario
  async function verify({ skipPoll = false } = {}) {
    const expected = limitToStyles(await readExpected(config.expectedResultsPath ?? DEFAULT_EXPECTED_PATH), config);
    const scenarios = scenariosFrom(expected);

    const poller = options.poller ?? createOutputPoller({
      adapter: options.adapter,
      pollTimeoutSeconds: config.pollTimeoutSeconds,
      now: options.now,
      sleep: options.sleep,
    });
    const objectChecker = options.objectChecker ?? createObjectChecker({ adapter: options.adapter, ledger: options.ledger });
    const comparer = options.comparer ?? createReportComparer({ reportSource: config.reportSource });

    const pollResults = skipPoll || scenarios.length === 0 ? [] : await guarded('poll',
      () => poller.poll(scenarios),
      (reason) => scenarios.map((s) => ({ scenario: s.id, issueKey: s.issueKey, found: false, reason })));

    const objects = await guarded('objects', () => objectChecker.check(expected),
      (reason) => ({ ok: false, checked: 0, missing: [{ kind: 'check', name: 'objects', reason }], names: [`check objects: ${reason}`] }));

    const graph = await guarded('graph', () => graphCheck({
      adapter: options.adapter,
      relations: expectedRelations(expected),
      graphWaitSeconds: config.graphWaitSeconds,
      graphAccess: config.graphAccess,
      now: options.now,
      sleep: options.sleep,
    }), (reason) => ({ status: 'failed', skipped: false, results: [], reason }));

    const report = await guarded('report', () => comparer.compare(expected),
      (reason) => ({ status: 'unavailable', source: null, results: [], matched: 0, mismatched: 0, skipped: 0, message: reason }));

    const failures = [];
    if (!objects.ok) for (const n of objects.names ?? []) failures.push({ check: 'objects', detail: n });
    for (const r of pollResults) if (!r.found) failures.push({ check: 'poll', detail: `${r.issueKey}: ${r.reason}` });
    if (graph.status === 'failed') {
      const bad = (graph.results ?? []).filter((r) => r.status === 'not visible');
      if (bad.length === 0) failures.push({ check: 'graph', detail: graph.reason ?? 'graph check failed' });
      for (const r of bad) failures.push({ check: 'graph', detail: `${r.type} ${r.fromKey} -> ${r.toKey}: ${r.reason ?? 'not visible'}` });
    }
    if (report.status === 'compared') {
      for (const r of report.results.filter((x) => x.result === 'mismatch')) {
        failures.push({ check: 'report', detail: `${r.problemId ?? r.projectKey} ${r.check}: ${r.reason ?? 'mismatch'}` });
      }
    }

    const notes = [];
    if (graph.skipped) notes.push('graph checks skipped (not required)');
    if (report.status === 'unavailable') notes.push(report.message ?? 'report comparison unavailable');

    const passed = failures.length === 0;
    return {
      passed,
      exitStatus: passed ? EXIT_PASSED : EXIT_CHECK_FAILED,
      report: { expected: { styles: expected.styles, problems: expected.problems }, objects, graph, comparison: report, failures, notes },
      pollResults,
    };
  }

  return { verify };
}
// @doppel:end block=verify-runner
