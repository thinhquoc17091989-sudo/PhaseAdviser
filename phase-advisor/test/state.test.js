import test from 'node:test';
import assert from 'node:assert/strict';
import { checkState } from '../src/state.js';
import { loadModel, DEFAULT_MODEL } from '../src/lifecycle.js';

// @doppel:begin block=state-checker req=R20 design=codegeist-phase-advisor/evidence
const model = loadModel(DEFAULT_MODEL);
const clean = { key: 'A-1', phase: 'review', statusCategoryKey: 'indeterminate', resolution: null };
const run = (over = {}) => {
  const a = { issue: clean, changelog: [], parent: null, children: [], links: [], ...over };
  return checkState(a.issue, a.changelog, a.parent, a.children, a.links, model);
};
const checks = (r) => r.findings.map((f) => f.check);

// @doppel:req R20 -- a clean state has no findings; missing input is listed as not run
test('clean state gives no findings and missing input is listed as not run', () => {
  const r = run({ parent: { key: 'A-0', phase: 'review' } });
  assert.deepEqual(r.findings, []);
  assert.deepEqual(r.notRun, []);
  const m = run({ changelog: undefined, links: null, parent: { key: 'A-0', phase: 'review' } });
  assert.deepEqual(m.notRun.map((n) => n.check).sort(), ['backward-move', 'linked-open', 'skipped-phase'].sort());
});

// @doppel:req R20 -- category mismatch and resolution on a non-done phase
test('category mismatch and resolution before done', () => {
  const r = run({ issue: { ...clean, phase: 'design', statusCategoryKey: 'done', resolution: 'Done' } });
  assert.deepEqual(checks(r).sort(), ['category-mismatch', 'resolution-not-done']);
  assert.ok(r.findings.every((f) => f.evidence.length > 0));
});

// @doppel:req R20 -- skipped phase and backward moves with allowed-arrow severity
test('skipped phase and backward move severity', () => {
  const r = run({ changelog: [{ from: 'design', to: 'test' }, { from: 'test', to: 'implementation' }, { from: 'review', to: 'design' }] });
  assert.deepEqual(checks(r), ['skipped-phase', 'backward-move', 'backward-move']);
  const sev = r.findings.filter((f) => f.check === 'backward-move').map((f) => f.severity);
  assert.deepEqual(sev, ['low', 'medium']);
});

// @doppel:req R20 -- parent ahead of children and open linked tickets
test('parent ahead of children and open linked tickets', () => {
  const r = run({
    parent: { key: 'E-1', phase: 'review' },
    children: [{ key: 'A-2', phase: 'implementation', statusCategoryKey: 'indeterminate' }, { key: 'A-3', phase: 'done', statusCategoryKey: 'done' }],
    links: [{ type: 'is tested by', key: 'T-1', statusCategoryKey: 'new' }, { type: 'is blocked by', key: 'B-1', statusCategoryKey: 'done' }],
  });
  assert.deepEqual(checks(r), ['parent-ahead', 'linked-open']);
  assert.ok(r.findings.every((f) => f.evidence.length > 0));
});

// @doppel:req R20 -- deterministic
test('same input gives the same findings', () => {
  const over = { issue: { ...clean, resolution: 'x', phase: 'test' }, changelog: [{ from: 'requirements', to: 'test' }] };
  assert.deepEqual(run(over), run(over));
});
// @doppel:end block=state-checker
