import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { findGaps } from '../src/gaps.js';
import { loadModel, DEFAULT_MODEL } from '../src/lifecycle.js';

// @doppel:begin block=phase-gap-checker req=R19 design=codegeist-phase-advisor/evidence
const RUNS = { numRuns: 100 };
const model = loadModel(DEFAULT_MODEL, null, null);
const PHASES = model.phases.map((p) => p.phase);
const evidenceOf = (phase) => (model.phases.find((p) => p.phase === phase)?.actions ?? []);

const allEvidence = model.phases.flatMap((p) => p.actions.flatMap((a) => a.evidence ?? []));
const baseName = (n) => (String(n).lastIndexOf(':') > 0 ? String(n).slice(0, String(n).lastIndexOf(':')) : String(n));

const itemArb = fc.record({
  kind: fc.oneof(fc.constantFrom(...allEvidence.map((e) => e.kind)), fc.constantFrom('page', 'link', 'field', 'graph', 'dev')),
  name: fc.oneof(
    fc.constantFrom(...allEvidence.map((e) => baseName(e.name))),
    fc.constantFrom('approved', 'unrelated'),
  ),
  done: fc.boolean(),
  open: fc.boolean(),
  value: fc.constantFrom('done', 'approved', 'x'),
  values: fc.array(fc.constantFrom('done', 'approved', 'x'), { maxLength: 3 }),
});
const foundArb = fc.array(itemArb, { maxLength: 12 });
const phaseArb = fc.constantFrom(...PHASES);

// @doppel:req R19 -- Property 29: every gap cites a missing action of the current phase (R19.3, R19.5)
test('Feature: codegeist-phase-advisor, Property 29: Every phase-action gap cites a missing action of the current phase', () => {
  // **Validates: Requirements 19.3, 19.5**
  fc.assert(
    fc.property(phaseArb, foundArb, (phase, found) => {
      const gaps = findGaps(model, phase, found);
      const actions = evidenceOf(phase);
      const seen = new Set();
      for (const gap of gaps) {
        const action = actions.find((a) => a.id === gap.actionId);
        assert.ok(action, `gap ${gap.actionId} is not an action of phase ${phase}`);
        assert.equal(gap.phase, phase);
        assert.ok(!seen.has(gap.actionId), 'one gap per action');
        seen.add(gap.actionId);
        assert.ok(gap.missingEvidence.length > 0);
        assert.deepEqual(
          gap.missingEvidence,
          (action.evidence ?? []).map((e) => ({ kind: e.kind, name: e.name })),
        );
      }
      // gaps follow model order and are deterministic
      const order = actions.map((a) => a.id);
      const idx = gaps.map((g) => order.indexOf(g.actionId));
      assert.deepEqual(idx, [...idx].sort((a, b) => a - b));
      assert.deepEqual(findGaps(model, phase, found), gaps);
    }),
    RUNS,
  );
});

// @doppel:req R19 -- Property 29: with no evidence every action of the phase is a gap; unknown phase has none
test('Feature: codegeist-phase-advisor, Property 29: Every phase-action gap cites a missing action of the current phase (no evidence, unknown phase)', () => {
  // **Validates: Requirements 19.3, 19.5**
  fc.assert(
    fc.property(phaseArb, fc.string({ minLength: 1, maxLength: 8 }), (phase, junk) => {
      const noneNeeded = evidenceOf(phase).filter((a) => (a.evidence ?? []).some((e) => !String(e.name).endsWith(':none-open')));
      const gaps = findGaps(model, phase, []);
      for (const a of noneNeeded) assert.ok(gaps.some((g) => g.actionId === a.id));
      assert.deepEqual(findGaps(model, `unknown-${junk}`, []), []);
    }),
    RUNS,
  );
});
// @doppel:end block=phase-gap-checker
