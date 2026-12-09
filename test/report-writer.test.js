import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { buildReport, renderMarkdown } from '../src/report-writer.js';
// @doppel:begin block=report-writer req=R109,R111 design=phase-advisor-test-env/run-control
const SITE = 'https://one-atlas-ibep.atlassian.net';
const PROJECTS = ['PAS', 'PAK', 'PAV', 'PAH', 'PAA'];

// Build a verify report: one planted problem per spec, results chosen by mode.
function runFor(specs) {
  const problems = specs.map((s, i) => ({
    problemId: `p${i}`, projectKey: s.project, issueKey: `${s.project}-${i + 1}`,
    style: 'scrum', phase: 'build', depth: 1, finding: `finding ${i}`,
  }));
  const results = [];
  specs.forEach((s, i) => {
    if (s.mode === 'pass') results.push({ problemId: `p${i}`, check: 'finding', result: 'match', actual: `finding ${i}` });
    if (s.mode === 'fail') results.push({ problemId: `p${i}`, check: 'finding', result: 'mismatch', reason: 'differs', actual: 'other' });
  });
  return {
    runId: 'r1', siteUrl: SITE,
    verify: { report: { expected: { styles: [], problems }, comparison: { status: 'compared', results } } },
  };
}

const specArb = fc.array(
  fc.record({ project: fc.constantFrom(...PROJECTS), mode: fc.constantFrom('pass', 'fail', 'skip') }),
  { maxLength: 30 },
);

// @doppel:req R109 -- Property 16: one report entry per planted problem, counts equal entries by result
test('Feature: phase-advisor-test-env, Property 16: One report entry per planted problem', () => {
  // **Validates: Requirements 9.7, 9.8**
  fc.assert(
    fc.property(specArb, (specs) => {
      const report = buildReport(runFor(specs));
      assert.equal(report.problems.length, specs.length);
      const ids = report.problems.map((p) => p.problemId);
      assert.equal(new Set(ids).size, specs.length);
      const want = { pass: 'passed', fail: 'failed', skip: 'skipped' };
      report.problems.forEach((p, i) => {
        assert.equal(p.issueKey, `${specs[i].project}-${i + 1}`);
        assert.ok(p.issueLink.includes(p.issueKey));
        assert.equal(p.expectedFinding, `finding ${i}`);
        assert.ok('actualFinding' in p);
        assert.equal(p.result, want[specs[i].mode]);
      });
      const by = (r) => report.problems.filter((p) => p.result === r).length;
      assert.deepEqual(report.summary.total, { passed: by('passed'), failed: by('failed'), skipped: by('skipped') });
      for (const proj of report.summary.perProject) {
        for (const r of ['passed', 'failed', 'skipped']) {
          assert.equal(proj[r], report.problems.filter((p) => p.projectKey === proj.projectKey && p.result === r).length);
        }
      }
      const md = renderMarkdown(report);
      for (const p of report.problems) assert.ok(md.includes(p.issueKey));
    }),
    { numRuns: 100 },
  );
});

// @doppel:req R111 -- fallback types are listed as limitations, not failures
test('fallback types appear as limitations and do not fail the run', () => {
  const report = buildReport({ ...runFor([{ project: 'PAS', mode: 'pass' }]), fallbacks: { 'Safety Goal': 'Story' } });
  assert.ok(report.limitations.some((l) => l.includes('Safety Goal') && l.includes('Story')));
  assert.equal(report.summary.total.failed, 0);
});
// @doppel:end block=report-writer
