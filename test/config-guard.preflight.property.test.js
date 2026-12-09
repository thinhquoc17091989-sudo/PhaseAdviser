import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import {
  runPreflight, DEMO_ALLOWLIST, PROJECT_KEYS, SEED_MARKER, REQUIRED_ISSUE_TYPES,
  REQUIRED_LINK_TYPES, DEFAULT_GATED_STATUSES, ISSUE_TYPE_FALLBACKS, WORKFLOW_FALLBACK,
} from '../src/config-guard.js';
// @doppel:begin block=config-guard req=R105,R107,R109,R111 design=phase-advisor-test-env/run-control

const RUNS = { numRuns: 100 };
const READ_OPS = new Set([
  'doctor', 'jira space query', 'jira workitem types query',
  'jira workitem link-types query', 'jira space status query', 'user search',
]);

const config = () => ({
  siteUrl: DEMO_ALLOWLIST[0], allowlist: [...DEMO_ALLOWLIST], dummyAccounts: ['a@example.com'],
});

// Local stub answering the command paths runPreflight uses. Records every call.
function stub({ projects = [], issueTypes = [], linkTypes = [], statuses = [] } = {}) {
  const calls = [];
  return {
    calls,
    async run(op, flags) {
      calls.push({ op, flags });
      switch (op) {
        case 'doctor': return { connectivity: { ok: true } };
        case 'jira space query': return { values: projects };
        case 'jira workitem types query': return issueTypes.map((name) => ({ name }));
        case 'jira workitem link-types query': return linkTypes.map((name) => ({ name }));
        case 'jira space status query': return statuses.map((name) => ({ name }));
        case 'user search': return [{ email: flags.email }];
        default: throw new Error(`unexpected command ${op}`);
      }
    },
  };
}

const subsetOf = (arr) => fc.array(fc.boolean(), { minLength: arr.length, maxLength: arr.length })
  .map((bits) => arr.filter((_, i) => bits[i]));

// @doppel:req R111 -- missing admin setup selects a fallback and is listed as a limitation
test('Feature: phase-advisor-test-env, Property 22: Missing admin setup selects a fallback and is reported', async () => {
  await fc.assert(fc.asyncProperty(
    subsetOf(REQUIRED_ISSUE_TYPES), subsetOf(REQUIRED_LINK_TYPES), fc.boolean(),
    async (types, links, gated) => {
      const adapter = stub({
        issueTypes: types, linkTypes: links, statuses: gated ? DEFAULT_GATED_STATUSES : [],
      });
      const r = await runPreflight(config(), adapter);
      assert.equal(r.ok, true); // missing admin setup is not a failure
      assert.equal(r.exitCode, 0);
      const missingTypes = REQUIRED_ISSUE_TYPES.filter((t) => !types.includes(t));
      const missingLinks = REQUIRED_LINK_TYPES.filter((l) => !links.includes(l));
      assert.deepEqual(Object.keys(r.fallbacks.issueTypes).sort(), [...missingTypes].sort());
      assert.deepEqual(Object.keys(r.fallbacks.linkTypes).sort(), [...missingLinks].sort());
      for (const t of missingTypes) {
        assert.equal(r.fallbacks.issueTypes[t], ISSUE_TYPE_FALLBACKS[t]);
        assert.ok(r.limitations.some((l) => l.includes(`"${t}"`)));
      }
      for (const l of missingLinks) {
        assert.ok(r.fallbacks.linkTypes[l]);
        assert.ok(r.limitations.some((x) => x.includes(`"${l}"`)));
      }
      assert.equal(r.fallbacks.workflow, gated ? null : WORKFLOW_FALLBACK);
      assert.equal(r.limitations.length, missingTypes.length + missingLinks.length + (gated ? 0 : 1));
      for (const t of types) assert.equal(r.adminSetup.issueTypes[t], true);
    },
  ), RUNS);
});

// @doppel:req R105,R111 -- no write is sent, and an unmarked existing project key stops the run
test('Feature: phase-advisor-test-env, Property 21: No write touches an object without the seed marker', async () => {
  const state = fc.constantFrom('absent', 'marked', 'unmarked');
  await fc.assert(fc.asyncProperty(
    fc.array(state, { minLength: PROJECT_KEYS.length, maxLength: PROJECT_KEYS.length }),
    async (states) => {
      const projects = [];
      PROJECT_KEYS.forEach((key, i) => {
        if (states[i] === 'marked') projects.push({ key, description: `${SEED_MARKER} seed` });
        if (states[i] === 'unmarked') projects.push({ key, description: 'a real project' });
      });
      const adapter = stub({ projects });
      const r = await runPreflight(config(), adapter, { dryRun: false });
      const unmarked = PROJECT_KEYS.filter((_, i) => states[i] === 'unmarked');
      // Only read commands were sent, so nothing was written.
      for (const c of adapter.calls) assert.ok(READ_OPS.has(c.op), `non-read command ${c.op}`);
      if (unmarked.length > 0) {
        assert.equal(r.ok, false);
        assert.equal(r.exitCode, 2);
        const check = r.checks.find((c) => c.id === 'project-keys');
        assert.equal(check.ok, false);
        for (const k of unmarked) assert.ok(check.message.includes(k));
      } else {
        assert.equal(r.checks.find((c) => c.id === 'project-keys').ok, true);
        assert.equal(r.ok, true);
      }
    },
  ), RUNS);
});
// @doppel:end block=config-guard
