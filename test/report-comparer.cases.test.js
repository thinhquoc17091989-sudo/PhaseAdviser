import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareReports, createReportComparer } from '../src/report-comparer.js';

// @doppel:begin block=report-comparer req=R106 design=phase-advisor-test-env/verification
const expected = {
  styles: [],
  problems: [{ problemId: 'dep', style: 'kanban', projectKey: 'PAK', issueKey: 'PAK-2', finding: 'Blocked card has no owner', depth: 'Generic' }],
};

// @doppel:req R106 -- one wrong depth with a matching finding gives one match and one mismatch
test('partial mismatch is counted per check', async () => {
  const report = { issueKey: 'PAK-2', panelDepth: 'Deep', findings: [{ title: 'Blocked card has no owner' }] };
  const r = await compareReports(expected, { reader: async () => report });
  assert.equal(r.matched, 1);
  assert.equal(r.mismatched, 1);
});

// @doppel:req R106 -- the bound comparer is unavailable when nothing is readable
test('bound comparer without sources is unavailable', async () => {
  const r = await createReportComparer({}).compare(expected);
  assert.equal(r.status, 'unavailable');
  assert.equal(r.skipped, 2);
});
// @doppel:end block=report-comparer
