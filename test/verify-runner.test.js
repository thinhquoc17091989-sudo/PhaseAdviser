import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fc from 'fast-check';
import { createVerifyRunner } from '../src/verify-runner.js';

// @doppel:begin block=verify-runner req=R104,R106,R109 design=phase-advisor-test-env/verification
const MARKER = 'PA-TEST';
const bools = (max) => fc.array(fc.boolean(), { minLength: 0, maxLength: max });

// A site: how many of each object kind exist, and for each one whether it has been removed.
const siteArb = fc.record({
  projects: fc.array(fc.boolean(), { minLength: 1, maxLength: 4 }),
  issues: bools(6),
  spaces: bools(3),
  pages: bools(3),
});

// Build the expected results, the ledger state and an in-memory stub site from the generated shape.
// The stub answers the read command paths object-checker sends; removed objects are simply absent.
function build(site) {
  const projectKeys = site.projects.map((_, i) => `PA${'SKVH'[i]}`);
  const issueKeys = site.issues.map((_, i) => `${projectKeys[i % projectKeys.length]}-${i + 1}`);
  const spaceKeys = site.spaces.map((_, i) => `PASP${i}`);
  const pageIds = site.pages.map((_, i) => String(1000 + i));
  const alive = (flags, i) => !flags[i];

  const expected = {
    styles: projectKeys.map((k) => ({ style: 's', projectKey: k, expectedStyle: 's', expectedDepth: 'd' })),
    problems: issueKeys.map((k, i) => ({
      problemId: `p${i}`, style: 's', projectKey: k.split('-')[0], issueRef: `i${i}`, issueKey: k,
      finding: 'f', phase: 'p', depth: 'd',
    })),
    limitations: [],
    crossDomainLinks: [],
  };
  const state = {
    spaces: Object.fromEntries(spaceKeys.map((k, i) => [`sp${i}`, k])),
    pages: Object.fromEntries(pageIds.map((id, i) => [`pg${i}`, id])),
  };

  const removed = new Set();
  projectKeys.forEach((k, i) => { if (site.projects[i]) removed.add(`project ${k}`); });
  issueKeys.forEach((k, i) => { if (site.issues[i]) removed.add(`issue ${k}`); });
  spaceKeys.forEach((k, i) => { if (site.spaces[i]) removed.add(`space ${k}`); });
  pageIds.forEach((id, i) => { if (site.pages[i]) removed.add(`page pg${i} (${id})`); });

  const adapter = {
    async run(op, flags = {}) {
      if (op === 'jira space query') {
        const key = flags.key[0];
        const i = projectKeys.indexOf(key);
        return { values: i >= 0 && alive(site.projects, i) ? [{ key, description: `${MARKER} dummy` }] : [] };
      }
      if (op === 'jira workitem query') {
        const asked = [...flags.jql.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
        return {
          issues: asked
            .filter((k) => alive(site.issues, issueKeys.indexOf(k)))
            .map((k) => ({ key: k, fields: { labels: [MARKER] } })),
        };
      }
      if (op === 'confluence space list') {
        return {
          results: flags.keys.split(',')
            .filter((k) => alive(site.spaces, spaceKeys.indexOf(k)))
            .map((k) => ({ key: k, name: `${MARKER} ${k}` })),
        };
      }
      if (op === 'confluence content get') {
        const i = pageIds.indexOf(flags.args[0]);
        return i >= 0 && alive(site.pages, i) ? { title: `${MARKER} page ${i}` } : {};
      }
      throw new Error(`unexpected read ${op}`);
    },
  };
  return { expected, state, adapter, removed };
}

// Poller, graph and report parts are stubbed as passing so only the object check can fail the run.
const passingParts = {
  poller: { poll: async (scenarios) => scenarios.map((s) => ({ scenario: s.id, issueKey: s.issueKey, found: true })) },
  graphCheck: async () => ({ status: 'skipped', skipped: true, results: [] }),
  comparer: { compare: async () => ({ status: 'unavailable', source: null, results: [], matched: 0, mismatched: 0, skipped: 0, message: 'none' }) },
};

// @doppel:req R106 -- Feature: phase-advisor-test-env, Property 9: Verify reports every missing object and fails
test('Feature: phase-advisor-test-env, Property 9: Verify reports every missing object and fails', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-verify-'));
  try {
    await fc.assert(
      fc.asyncProperty(siteArb, async (site) => {
        const { expected, state, adapter, removed } = build(site);
        const ledgerPath = join(dir, 'ledger.json');
        writeFileSync(ledgerPath, JSON.stringify(state));
        const runner = createVerifyRunner({
          adapter,
          ledger: { path: ledgerPath },
          readExpected: async () => expected,
          ...passingParts,
        });
        const result = await runner.verify();

        const reported = new Set(result.report.objects.missing.map((m) => `${m.kind} ${m.name}`));
        assert.deepEqual([...reported].sort(), [...removed].sort());
        assert.equal(result.report.objects.missing.length, removed.size);
        const failedObjects = result.report.failures.filter((f) => f.check === 'objects');
        assert.equal(failedObjects.length, removed.size);
        assert.equal(result.passed, removed.size === 0);
        assert.equal(result.exitStatus, removed.size > 0 ? 1 : 0);
      }),
      { numRuns: 100 },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
// @doppel:end block=verify-runner
