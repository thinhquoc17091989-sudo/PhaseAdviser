import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { buildProcessProfile, resolveEffective } from '../src/profile.js';
import { LIFECYCLE_PHASES, STYLE_PROFILES, getStyleProfile, strictnessFor } from '../src/lifecycle.js';
import weights from '../src/data/style-weights.json' with { type: 'json' };

// @doppel:begin block=profile-builder req=R10,R21,R23 design=codegeist-phase-advisor/evidence
const RUNS = { numRuns: 100 };
const STYLES = ['scrum', 'kanban', 'v-model-regulated', 'hybrid', 'ad-hoc', 'unknown'];
const SETUP_STYLES = Object.keys(STYLE_PROFILES);
const SPECIALISTS = [
  'safety-compliance', 'requirements-traceability', 'quality-testing', 'delivery-readiness', 'dependencies-integration',
];
const NAMES = [...new Set(Object.keys(weights.signals).map((k) => k.split('=')[0]))];

const word = fc.stringMatching(/^[a-z][a-z ]{0,8}$/);
const phase = fc.constantFrom(...LIFECYCLE_PHASES);
const phaseRecord = fc.dictionary(word, phase, { maxKeys: 6 });
const wordList = fc.array(word, { maxLength: 6 });

const derivedArb = fc.record({
  statusMap: phaseRecord,
  issueTypeMap: phaseRecord,
  components: wordList,
  linkTypes: wordList,
  processPages: wordList,
  relationTypes: wordList,
  missing: wordList,
});
const adminProfileArb = fc.record(
  {
    statusMap: phaseRecord,
    issueTypeMap: phaseRecord,
    components: wordList,
    linkTypes: wordList,
    processPages: wordList,
    relationTypes: wordList,
    style: fc.constantFrom(...SETUP_STYLES),
  },
  { requiredKeys: [] },
);
const signalsArb = fc.option(
  fc.uniqueArray(
    fc.record({ name: fc.constantFrom(...NAMES), value: fc.oneof(fc.boolean(), fc.nat(5)), present: fc.boolean() }),
    { selector: (s) => s.name, maxLength: 6 },
  ),
  { nil: undefined },
);

// @doppel:req R10 -- Property 11: merge is deterministic, admin first, source on every field, JSON round trip (R10.1, R10.2, R10.3, R10.8)
test('Feature: codegeist-phase-advisor, Property 11: Process profile merge is deterministic and admin-first', () => {
  // **Validates: Requirements 10.1, 10.2, 10.3, 10.8**
  fc.assert(
    fc.property(derivedArb, fc.option(adminProfileArb, { nil: null }), signalsArb, (derived, admin, signals) => {
      const input = { derived, admin, signals };
      const a = buildProcessProfile(input);
      assert.deepEqual(a, buildProcessProfile(input));
      assert.deepEqual(a, buildProcessProfile(JSON.parse(JSON.stringify(input))));

      // admin-mapped statuses and issue types carry the admin phase and source
      for (const f of ['statusMap', 'issueTypeMap']) {
        for (const [k, v] of Object.entries(admin?.[f] ?? {})) {
          assert.deepEqual(a[f][k], { value: v, source: 'admin' });
        }
        for (const [k, v] of Object.entries(a[f])) {
          assert.ok(v.source === 'admin' || v.source === 'derived');
          if (!(k in (admin?.[f] ?? {}))) assert.deepEqual(v, { value: derived[f][k], source: 'derived' });
        }
      }
      // every list and the style records a source; admin lists replace derived ones
      for (const f of ['components', 'linkTypes', 'processPages', 'relationTypes']) {
        assert.ok(['admin', 'derived'].includes(a[f].source));
        assert.equal(a[f].source, admin && f in admin ? 'admin' : 'derived');
      }
      assert.ok(['admin', 'derived'].includes(a.style.source));
      if (admin?.style) {
        assert.equal(a.style.style, admin.style);
        assert.equal(a.style.source, 'admin');
      }
      // JSON round trip gives an equal profile
      assert.deepEqual(JSON.parse(JSON.stringify(a)), a);
    }),
    RUNS,
  );
});

const scanArb = fc.record({
  style: fc.record({
    style: fc.constantFrom(...STYLES),
    confidence: fc.double({ min: 0, max: 1, noNaN: true }),
    source: fc.constantFrom('derived', 'admin'),
  }),
  suggestedPhaseMap: fc.record({ statuses: phaseRecord, issueTypes: phaseRecord }),
});
const setupArb = fc.record({
  completed: fc.constant(true),
  completedAt: fc.option(fc.nat(), { nil: null }),
  style: fc.option(fc.constantFrom(...SETUP_STYLES), { nil: null }),
  phaseMap: fc.record({ statuses: phaseRecord, issueTypes: phaseRecord }),
  specialists: fc.dictionary(fc.constantFrom(...SPECIALISTS), fc.boolean()),
  strictness: fc.constantFrom('soft', 'moderate', 'strict'),
});
const malformedArb = fc.oneof(
  fc.constant({}),
  fc.constant({ completed: 'yes' }),
  fc.constantFrom('x', 5, true, [], null),
  setupArb.map((s) => ({ ...s, strictness: 'extreme' })),
  setupArb.map((s) => ({ ...s, style: 'no-such-style' })),
  setupArb.map((s) => ({ ...s, phaseMap: { statuses: { a: 'not-a-phase' }, issueTypes: {} } })),
  setupArb.map((s) => ({ ...s, specialists: { 'safety-compliance': 'on' } })),
);
const sorted = (list) => [...new Set(list)].sort();

// @doppel:req R23 -- Property 34: completed setup wins with source admin; unset fields fall back to the scan (R23.6)
test('Feature: codegeist-phase-advisor, Property 34: The admin override wins (completed setup)', () => {
  // **Validates: Requirements 21.5, 23.6**
  fc.assert(
    fc.property(scanArb, setupArb, (scan, setup) => {
      const e = resolveEffective(scan, setup);
      assert.deepEqual(e.setup, { completed: true, missing: false });
      assert.equal(e.strictness.value, setup.strictness);
      assert.equal(e.strictness.source, 'admin');
      assert.equal(e.phaseMapSource, 'admin');
      assert.equal(e.specialists.source, 'admin');
      assert.deepEqual(e.phaseMap.statuses, Object.fromEntries(Object.entries({ ...scan.suggestedPhaseMap.statuses, ...setup.phaseMap.statuses }).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))));
      for (const [k, v] of Object.entries(setup.phaseMap.issueTypes)) assert.equal(e.phaseMap.issueTypes[k], v);
      for (const [k, v] of Object.entries(setup.phaseMap.statuses)) assert.equal(e.phaseMap.statuses[k], v);

      // style: the setup value wins, an unset one falls back to the scan
      const styleName = setup.style ?? scan.style.style;
      assert.equal(e.style.value, styleName);
      if (setup.style) {
        assert.equal(e.style.source, 'admin');
        assert.equal(e.confidence, 1);
      } else {
        assert.equal(e.confidence, scan.style.confidence);
      }
      // specialists: base set of the effective style with the admin toggles applied
      const on = new Set(getStyleProfile(styleName)?.specialists ?? []);
      for (const [id, v] of Object.entries(setup.specialists)) (v ? on.add(id) : on.delete(id));
      assert.deepEqual(e.specialists.value, sorted([...on]));
    }),
    RUNS,
  );
});

// @doppel:req R23 -- Property 34: a malformed or absent setup gives the scan result and reports setup missing (R23.6)
test('Feature: codegeist-phase-advisor, Property 34: The admin override wins (malformed setup)', () => {
  // **Validates: Requirements 23.6**
  fc.assert(
    fc.property(scanArb, fc.oneof(malformedArb, fc.constant(null)), (scan, bad) => {
      const e = resolveEffective(scan, bad);
      assert.equal(e.setup.missing, true);
      assert.equal(e.setup.completed, false);
      assert.equal(e.style.value, scan.style.style);
      assert.equal(e.confidence, scan.style.confidence);
      assert.equal(e.phaseMapSource, 'derived');
      assert.deepEqual(e.phaseMap.statuses, Object.fromEntries(Object.entries(scan.suggestedPhaseMap.statuses).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))));
      assert.equal(e.strictness.value, strictnessFor(scan.style.style));
      assert.equal(e.strictness.source, 'derived');
      assert.equal(e.specialists.source, 'derived');
      // the store answer shape for a missing value behaves the same
      assert.deepEqual(resolveEffective(scan, { value: null, missing: true, reason: 'malformed' }), resolveEffective(scan, null));
    }),
    RUNS,
  );
});
// @doppel:end block=profile-builder
