import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { checkState } from '../src/state.js';
import { loadModel, DEFAULT_MODEL, LIFECYCLE_PHASES } from '../src/lifecycle.js';

// @doppel:begin block=state-checker req=R20 design=codegeist-phase-advisor/evidence
const RUNS = { numRuns: 100 };
const model = loadModel(DEFAULT_MODEL);
const phaseArb = fc.constantFrom(...LIFECYCLE_PHASES);
const categoryArb = fc.constantFrom('new', 'indeterminate', 'done');
const keyArb = fc.integer({ min: 1, max: 999 }).map((n) => `P-${n}`);

// Arbitrary state: any combination, including missing inputs (undefined or null).
const maybe = (arb) => fc.oneof(arb, fc.constant(undefined), fc.constant(null));
const moveArb = fc.record({ from: phaseArb, to: phaseArb });
const childArb = fc.record({ key: keyArb, phase: phaseArb, statusCategoryKey: categoryArb });
const linkArb = fc.record({
  type: fc.constantFrom('is blocked by', 'is tested by', 'relates to', 'blocks'),
  key: keyArb,
  statusCategoryKey: categoryArb,
});
const anyStateArb = fc.record({
  issue: fc.record({
    key: keyArb,
    phase: phaseArb,
    statusCategoryKey: categoryArb,
    resolution: fc.constantFrom(null, 'Done', "Won't Do"),
  }),
  changelog: maybe(fc.array(moveArb, { maxLength: 6 })),
  parent: maybe(fc.record({ key: keyArb, phase: phaseArb })),
  children: maybe(fc.array(childArb, { maxLength: 4 })),
  links: maybe(fc.array(linkArb, { maxLength: 4 })),
});

// State with none of the six conditions: consistent category and resolution, single forward steps,
// parent not ahead of any open child, no open blocker or test link in a closing phase.
const cleanStateArb = phaseArb.chain((phase) => {
  const i = LIFECYCLE_PHASES.indexOf(phase);
  const isDone = phase === 'done';
  const forward = fc.array(fc.integer({ min: 0, max: LIFECYCLE_PHASES.length - 2 }), { maxLength: 5 })
    .map((starts) => starts.map((s) => ({ from: LIFECYCLE_PHASES[s], to: LIFECYCLE_PHASES[s + 1] })));
  const openPhases = LIFECYCLE_PHASES.slice(i, LIFECYCLE_PHASES.length - 1);
  const doneChild = fc.record({ key: keyArb, phase: fc.constant('done'), statusCategoryKey: fc.constant('done') });
  const openChild = openPhases.length === 0
    ? doneChild
    : fc.record({ key: keyArb, phase: fc.constantFrom(...openPhases), statusCategoryKey: fc.constant('indeterminate') });
  const closing = ['review', 'deliver', 'done'].includes(phase);
  return fc.record({
    issue: fc.constant({ key: 'A-1', phase, statusCategoryKey: isDone ? 'done' : 'indeterminate', resolution: isDone ? 'Done' : null }),
    changelog: forward,
    parent: fc.constant({ key: 'E-1', phase }),
    children: fc.array(fc.oneof(openChild, doneChild), { maxLength: 4 }),
    links: fc.array(
      closing
        ? fc.record({ type: fc.constantFrom('is blocked by', 'is tested by'), key: keyArb, statusCategoryKey: fc.constant('done') })
        : linkArb,
      { maxLength: 4 },
    ),
  });
});

const call = (s) => checkState(s.issue, s.changelog, s.parent, s.children, s.links, model);

// @doppel:req R20 -- Property 30: same input gives the same result, and every finding has evidence (R20.3, R20.4)
test('Feature: codegeist-phase-advisor, Property 30: State checks are deterministic and evidenced (deterministic, evidenced)', () => {
  // **Validates: Requirements 20.3, 20.4**
  fc.assert(
    fc.property(anyStateArb, (s) => {
      const before = JSON.stringify(s);
      const a = call(s);
      const b = call(s);
      assert.deepEqual(a, b);
      assert.equal(JSON.stringify(s), before, 'input is not modified');
      for (const f of a.findings) {
        assert.ok(Array.isArray(f.evidence) && f.evidence.length > 0, `finding ${f.check} has evidence`);
        assert.ok(f.evidence.every((e) => e.ref), 'every evidence item has a reference');
      }
    }),
    RUNS,
  );
});

// @doppel:req R20 -- Property 30: a state with none of the six conditions returns no findings (R20.3)
test('Feature: codegeist-phase-advisor, Property 30: State checks are deterministic and evidenced (clean state)', () => {
  // **Validates: Requirements 20.3, 20.4**
  fc.assert(
    fc.property(cleanStateArb, (s) => {
      const r = call(s);
      assert.deepEqual(r.findings, []);
    }),
    RUNS,
  );
});

// @doppel:req R20 -- a check with missing input is skipped and listed as not run (R20.4)
test('Feature: codegeist-phase-advisor, Property 30: State checks are deterministic and evidenced (missing input)', () => {
  // **Validates: Requirements 20.3, 20.4**
  fc.assert(
    fc.property(anyStateArb, (s) => {
      const r = call({ ...s, changelog: undefined, links: null });
      const notRun = r.notRun.map((n) => n.check);
      assert.ok(notRun.includes('skipped-phase') && notRun.includes('backward-move') && notRun.includes('linked-open'));
      assert.ok(!r.findings.some((f) => ['skipped-phase', 'backward-move', 'linked-open'].includes(f.check)));
    }),
    RUNS,
  );
});
// @doppel:end block=state-checker
