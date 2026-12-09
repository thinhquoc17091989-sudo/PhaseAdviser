import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareReports, MANUAL_CHECKLIST } from '../src/report-comparer.js';

// @doppel:begin block=report-comparer req=R106 design=phase-advisor-test-env/verification
const expected = {
  styles: [{ style: 'scrum', projectKey: 'PAS', expectedStyle: 'Scrum', expectedDepth: 'Deep' }],
  problems: [{ problemId: 'missing-ac', style: 'scrum', projectKey: 'PAS', issueKey: 'PAS-3',
    finding: 'Story in the active sprint has no acceptance criteria', phase: 'requirements', depth: 'Deep' }],
  limitations: [], crossDomainLinks: [],
};
const good = { issueKey: 'PAS-3', panelDepth: 'Deep', style: 'scrum',
  findings: [{ title: 'Story has no acceptance criteria in the active sprint', concernKey: 'missing-ac' }] };

// @doppel:req R106 -- action report matches findings, style and depth
test('report read through the action matches', async () => {
  const r = await compareReports(expected, { reader: async () => good });
  assert.equal(r.status, 'compared');
  assert.equal(r.source, 'action');
  assert.equal(r.mismatched, 0);
  assert.equal(r.matched, 3);
});

// @doppel:req R106 -- a differing depth and style are reported as mismatches
test('mismatch is reported', async () => {
  const bad = { ...good, panelDepth: 'Generic', style: 'kanban', findings: [] };
  const r = await compareReports(expected, { stored: { 'PAS-3': bad }, reportSource: 'stored' });
  assert.equal(r.source, 'stored');
  assert.equal(r.mismatched, 3);
});

// @doppel:req R106 -- unreachable action falls back to the stored report
test('failing reader falls back to stored report', async () => {
  const r = await compareReports(expected, { reader: async () => { throw new Error('down'); }, stored: [good] });
  assert.equal(r.status, 'compared');
  assert.equal(r.source, 'stored');
});

// @doppel:req R106 -- no report points to the manual checklist
test('no report points to the manual checklist', async () => {
  const r = await compareReports(expected, {});
  assert.equal(r.status, 'unavailable');
  assert.equal(r.manualChecklist, MANUAL_CHECKLIST);
  assert.match(r.message, /manual checklist/);
});
// @doppel:end block=report-comparer
