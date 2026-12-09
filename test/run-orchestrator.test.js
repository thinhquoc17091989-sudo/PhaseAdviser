import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fc from 'fast-check';
import { seedingSetup, CONFLUENCE_CONFIG, SITE_URL } from './support/seeding-site.js';
import { fullSite, snapshot } from './support/full-site.js';
import { createSeedRunner } from '../src/seed-runner.js';
import { createVerifyRunner } from '../src/verify-runner.js';
import { runAll, EXIT_PASS, EXIT_REFUSED, EXIT_REQUEST_FAILED, EXIT_CHECK_FAILED } from '../src/run-orchestrator.js';

// @doppel:begin block=run-orchestrator req=R109 design=phase-advisor-test-env/run-control
// Properties 14 and 15 run 100 times each with injected collaborators (no site, no clock, no disk).
// Property 17 seeds a whole in-memory site twice per run, so it runs 20 times.
const RUNS = 100;
const WHOLE_SITE_RUNS = 20;
const STYLES = ['scrum', 'kanban', 'vmodel', 'hybrid', 'adhoc'];
const tmp = mkdtempSync(join(tmpdir(), 'pa-run-orchestrator-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

const quiet = { log() {}, error() {} };
const fakeLog = () => ({ runId: 'run-1', write() {} });
const fakeWriter = () => ({ write: async () => ({ paths: { latestMarkdown: 'latest.md' } }) });
const okPreflight = async () => ({ ok: true, failures: [], fallbacks: {}, limitations: [] });

// ---------------------------------------------------------------- Property 14

// One scenario per planted problem, on distinct issues.
const caseArb = fc.record({
  preflightOk: fc.boolean(),
  failedChecks: fc.integer({ min: 1, max: 4 }),
  seedOk: fc.boolean(),
  triggers: fc.array(fc.boolean(), { maxLength: 3 }),
  polls: fc.array(fc.boolean(), { maxLength: 4 }), // found, or timed out
  objectsOk: fc.boolean(),
  graph: fc.constantFrom('passed', 'skipped', 'failed'),
  report: fc.constantFrom('match', 'mismatch', 'unavailable'),
});

function depsFor(c, calls) {
  const expected = { problems: c.polls.map((_, i) => ({ issueKey: `PAS-${i + 1}`, projectKey: 'PAS', style: 'scrum' })) };
  return {
    createRunLog: fakeLog,
    createReportWriter: fakeWriter,
    readExpected: async () => expected,
    runPreflight: async () => (c.preflightOk
      ? { ok: true, failures: [], fallbacks: {}, limitations: [] }
      : { ok: false, failures: Array.from({ length: c.failedChecks }, (_, i) => `check ${i}`) }),
    createSeedRunner: () => ({
      seed: async () => { calls.push('seed'); return c.seedOk ? { ok: true, created: {}, limitations: [] } : { ok: false, stopped: { step: 'projects-issues', message: 'rejected' } }; },
      trigger: async () => { calls.push('trigger'); return { ok: c.triggers.every(Boolean), results: c.triggers.map((ok, i) => ({ ok, key: `PAS-${i}` })) }; },
      reset: async () => ({ ok: true }),
    }),
    createOutputPoller: () => ({
      poll: async (scenarios) => scenarios.map((s, i) => (c.polls[i]
        ? { scenario: s.id, issueKey: s.issueKey, found: true }
        : { scenario: s.id, issueKey: s.issueKey, found: false, reason: 'no output within timeout' })),
    }),
    createVerifyRunner: (args) => createVerifyRunner({
      ...args,
      objectChecker: { check: async () => (c.objectsOk ? { ok: true, checked: 1, missing: [], names: [] } : { ok: false, checked: 1, missing: [{}], names: ['missing issue'] }) },
      graphCheck: async () => ({
        status: c.graph, skipped: c.graph === 'skipped',
        results: c.graph === 'failed' ? [{ status: 'not visible', type: 'tests', fromKey: 'A-1', toKey: 'B-1' }] : [],
      }),
      comparer: {
        compare: async () => (c.report === 'unavailable'
          ? { status: 'unavailable', results: [], message: 'none' }
          : { status: 'compared', results: [{ result: c.report === 'match' ? 'match' : 'mismatch', problemId: 'p', check: 'finding' }] }),
      },
    }),
  };
}

// Feature: phase-advisor-test-env, Property 14: Exit status is zero exactly when all required checks pass
// Validates: Requirements 9.2, 9.4, 9.10
// @doppel:req R109 -- exit 0 iff preflight, seed, triggers, every poll, objects, graph and report checks all passed
test('Feature: phase-advisor-test-env, Property 14: Exit status is zero exactly when all required checks pass', async () => {
  await fc.assert(fc.asyncProperty(caseArb, async (c) => {
    const calls = [];
    const exit = await runAll({
      config: { resultsDir: tmp, pollTimeoutSeconds: 1 }, adapter: {}, ledger: {}, scenarios: {}, styles: undefined,
      options: {}, guarded: { site: SITE_URL }, console: quiet, deps: depsFor(c, calls),
    });
    const allPassed = c.preflightOk && c.seedOk && c.triggers.every(Boolean) && c.polls.every(Boolean)
      && c.objectsOk && c.graph !== 'failed' && c.report !== 'mismatch';
    assert.equal(exit === EXIT_PASS, allPassed, `exit ${exit}`);
    if (!c.preflightOk) {
      assert.equal(exit, EXIT_REFUSED);
      assert.deepEqual(calls, [], 'a failed preflight stops before any write');
    } else if (!c.seedOk) {
      assert.equal(exit, EXIT_REQUEST_FAILED);
    } else if (!allPassed) {
      assert.equal(exit, EXIT_CHECK_FAILED);
    }
  }), { numRuns: RUNS });
});

// ---------------------------------------------------------------- Properties 15 and 17

// Real seed runner on the in-memory site; the trigger and the later checks are injected, so only the
// seed and reset behaviour of the orchestrator is measured.
async function wholeSiteRun() {
  const ctx = await seedingSetup(fullSite());
  const expectedPath = join(tmp, 'expected-results.json');
  const config = { ...CONFLUENCE_CONFIG, resultsDir: tmp, pollTimeoutSeconds: 1 };
  const seeds = [];
  const resets = [];
  const deps = {
    createRunLog: fakeLog,
    createReportWriter: fakeWriter,
    runPreflight: okPreflight,
    readExpected: async () => ({ problems: [] }),
    createVerifyRunner: (args) => createVerifyRunner({
      ...args,
      objectChecker: { check: async () => ({ ok: true, checked: 0, missing: [], names: [] }) },
      graphCheck: async () => ({ status: 'passed', skipped: false, results: [] }),
      comparer: { compare: async () => ({ status: 'unavailable', results: [], message: 'none' }) },
    }),
    createSeedRunner: (args) => {
      const real = createSeedRunner({ ...args, expectedPath });
      return {
        seed: async (o) => { const r = await real.seed(o); seeds.push(r); return r; },
        reset: async (o) => { const r = await real.reset(o); resets.push(r); return r; },
        trigger: async () => ({ ok: true, results: [] }),
      };
    },
  };
  const run = (styles, options = {}) => runAll({
    config, adapter: ctx.site, ledger: ctx.ledger, scenarios: ctx.scenarios, styles, options,
    guarded: { site: SITE_URL }, console: quiet, deps,
  });
  return { ...ctx, run, seeds, resets };
}

const DELETE_OP = /delete$/;
// The object a delete command names: issue key, project key or space key.
const deleteTarget = (c) => c.flags.args?.[0] ?? c.flags.idOrKey ?? c.flags.key;
const isOurs = (target) => !/^OTH/.test(String(target));

// Feature: phase-advisor-test-env, Property 15: No delete without `--reset`
// Validates: Requirements 9.12, 9.13
// @doppel:req R109 -- run-all deletes nothing without --reset; with --reset it deletes only marked objects
test('Feature: phase-advisor-test-env, Property 15: No delete without `--reset`', async () => {
  await fc.assert(fc.asyncProperty(
    fc.record({ prior: fc.subarray(STYLES), styles: fc.subarray(STYLES, { minLength: 1 }), reset: fc.boolean() }),
    async ({ prior, styles, reset }) => {
      const { site, run } = await wholeSiteRun();
      if (prior.length > 0) assert.equal(await run(prior), EXIT_PASS);
      const before = site.commands.length;

      assert.equal(await run(styles, { reset }), EXIT_PASS);
      const deletes = site.commands.slice(before).filter((c) => DELETE_OP.test(c.op));
      if (!reset) {
        assert.deepEqual(deletes.map((c) => c.op), [], 'no delete command without --reset');
      } else {
        for (const d of deletes) assert.ok(isOurs(deleteTarget(d)), `${d.op} targeted ${deleteTarget(d)}`);
        if (prior.length > 0) assert.ok(deletes.length > 0, 'reset removed the earlier seed');
      }
      // Objects that are not ours survive either way.
      assert.ok(site.projects.has('OTH') && site.spaces.has('OTHS'));
      assert.ok(site.issues.some((i) => i.key === 'OTH-1'));
    },
  ), { numRuns: RUNS });
});

// Feature: phase-advisor-test-env, Property 17: Run-all is idempotent on an unchanged site
// Validates: Requirements 9.14
// @doppel:req R109 -- a second run-all on an unchanged site creates zero objects (20 runs: each seeds a whole site twice)
test('Feature: phase-advisor-test-env, Property 17: Run-all is idempotent on an unchanged site', async () => {
  await fc.assert(fc.asyncProperty(fc.subarray(STYLES, { minLength: 1 }), async (styles) => {
    const { site, ledger, run, seeds } = await wholeSiteRun();
    assert.equal(await run(styles), EXIT_PASS);
    const siteAfterFirst = snapshot(site);
    const countsAfterFirst = JSON.stringify(ledger.counts());
    const commandsBefore = site.commands.length;

    assert.equal(await run(styles), EXIT_PASS);
    assert.equal(seeds.length, 2);
    assert.deepEqual(seeds[1].created, { projects: 0, issues: 0, spaces: 0, pages: 0, links: 0, transitions: 0 });
    assert.equal(snapshot(site), siteAfterFirst);
    assert.equal(JSON.stringify(ledger.counts()), countsAfterFirst);
    const writes = site.commands.slice(commandsBefore).filter((c) => /create|start|complete|labels add|link|update|transition|delete/.test(c.op) && !/query/.test(c.op));
    assert.deepEqual(writes.map((c) => c.op), []);
  }), { numRuns: WHOLE_SITE_RUNS });
});
// @doppel:end block=run-orchestrator
