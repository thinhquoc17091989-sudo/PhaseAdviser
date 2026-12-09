import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { classifyStyle } from '../src/profile.js';
import weights from '../src/data/style-weights.json' with { type: 'json' };

// @doppel:begin block=profile-builder req=R10,R21,R23 design=codegeist-phase-advisor/evidence
const RUNS = { numRuns: 100 };
const STYLES = ['scrum', 'kanban', 'v-model-regulated', 'hybrid', 'ad-hoc', 'unknown'];
const ADMIN_STYLES = ['scrum', 'kanban', 'v-model-regulated', 'hybrid', 'ad-hoc'];
const NAMES = [...new Set(Object.keys(weights.signals).map((k) => k.split('=')[0]))];

const valueFor = (name) => {
  const values = Object.keys(weights.signals)
    .filter((k) => k.split('=')[0] === name)
    .map((k) => (k.includes('=') ? k.split('=')[1] : true));
  return fc.oneof(fc.constantFrom(...values), fc.boolean(), fc.nat(5), fc.string({ maxLength: 6 }));
};
const signalArb = fc.constantFrom(...NAMES).chain((name) =>
  fc.record({ name: fc.constant(name), value: valueFor(name), present: fc.boolean() }),
);
const signalsArb = fc.uniqueArray(signalArb, { selector: (s) => s.name, maxLength: NAMES.length });
const adminArb = fc.constantFrom(...ADMIN_STYLES);

// @doppel:req R21 -- Property 31: classification is deterministic (R21.2)
test('Feature: codegeist-phase-advisor, Property 31: Style classification is deterministic and the admin value wins (deterministic)', () => {
  // **Validates: Requirements 21.2**
  fc.assert(
    fc.property(signalsArb, fc.nat(), (signals, seed) => {
      const a = classifyStyle(signals, undefined);
      const b = classifyStyle(JSON.parse(JSON.stringify(signals)), undefined);
      assert.deepEqual(a, b);
      // signal order does not change the outcome
      const shuffled = [...signals].sort((x, y) => ((x.name.length + seed) % 3) - ((y.name.length + seed) % 3) || y.name.localeCompare(x.name));
      assert.deepEqual(classifyStyle(shuffled, undefined), a);
      assert.ok(STYLES.includes(a.style));
      assert.ok(a.confidence >= 0 && a.confidence <= 1);
      for (const v of Object.values(a.scores)) assert.ok(v >= 0 && v <= 1);
      assert.equal(a.source, 'derived');
    }),
    RUNS,
  );
});

// @doppel:req R21 -- Property 31: the admin style wins with confidence 1 (R21.5)
test('Feature: codegeist-phase-advisor, Property 31: Style classification is deterministic and the admin value wins (admin wins)', () => {
  // **Validates: Requirements 21.5**
  fc.assert(
    fc.property(signalsArb, adminArb, (signals, admin) => {
      const r = classifyStyle(signals, admin);
      assert.equal(r.style, admin);
      assert.equal(r.confidence, 1);
      assert.equal(r.source, 'admin');
      assert.deepEqual(r, classifyStyle([], admin));
    }),
    RUNS,
  );
});
// @doppel:end block=profile-builder
