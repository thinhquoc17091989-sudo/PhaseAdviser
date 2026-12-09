import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { loadModel, mapPhaseName, DEFAULT_MODEL, STYLE_PROFILES, LIFECYCLE_PHASES } from '../src/lifecycle.js';

// @doppel:begin block=lifecycle-model req=R1,R19,R21,R22,R24 design=codegeist-phase-advisor/evidence
const OLD_MAP = {
  'change-request': 'requirements',
  development: 'implementation',
  testing: 'test',
  review: 'review',
  done: 'done',
};
const STYLES = Object.keys(STYLE_PROFILES);
const SPECIALISTS = [
  'safety-compliance',
  'requirements-traceability',
  'quality-testing',
  'delivery-readiness',
  'dependencies-integration',
];
const RUNS = { numRuns: 100 };

// @doppel:req R1,R19 -- old and new phase names map to the seven lifecycle phases
test('Feature: codegeist-phase-advisor, Property 33: Old phase names map to the lifecycle phases', () => {
  const names = fc.constantFrom(...Object.keys(OLD_MAP), ...LIFECYCLE_PHASES);
  const decorate = fc.record({ name: names, upper: fc.boolean(), pad: fc.boolean() });
  fc.assert(
    fc.property(decorate, ({ name, upper, pad }) => {
      const input = `${pad ? ' ' : ''}${upper ? name.toUpperCase() : name}${pad ? ' ' : ''}`;
      const expected = Object.hasOwn(OLD_MAP, name) ? OLD_MAP[name] : name;
      const mapped = mapPhaseName(input, DEFAULT_MODEL);
      assert.equal(mapped, expected);
      assert.ok(LIFECYCLE_PHASES.includes(mapped));
    }),
    RUNS,
  );
});

// @doppel:req R24 -- the style selects exactly its phases, specialists and triggers
test('Feature: codegeist-phase-advisor, Property 37: The style selects exactly its phases and specialists', () => {
  fc.assert(
    fc.property(fc.constantFrom(...STYLES), (style) => {
      const profile = STYLE_PROFILES[style];
      const model = loadModel(DEFAULT_MODEL, undefined, style);
      assert.deepEqual(model.phases.map((p) => p.phase), LIFECYCLE_PHASES.filter((p) => profile.phases.includes(p)));
      assert.deepEqual(model.triggers, profile.triggers);
      assert.equal(model.strictness, profile.strictness);
      const allowed = new Set([...profile.specialists, ...(profile.alwaysOn ?? [])]);
      const used = new Set();
      for (const p of model.phases) {
        for (const s of p.specialists) {
          assert.ok(allowed.has(s), `extra specialist ${s}`);
          used.add(s);
        }
      }
      const defaultDef = Object.fromEntries(DEFAULT_MODEL.phases.map((d) => [d.phase, d]));
      for (const p of model.phases) {
        const expected = defaultDef[p.phase].specialists.filter((s) => allowed.has(s));
        assert.deepEqual(p.specialists, expected, `missing specialist in ${p.phase}`);
      }
    }),
    RUNS,
  );

  // Admin specialist toggles: the returned specialists equal the enabled set.
  fc.assert(
    fc.property(
      fc.constantFrom(...STYLES),
      fc.constantFrom(...LIFECYCLE_PHASES),
      fc.uniqueArray(fc.constantFrom(...SPECIALISTS)),
      (style, phase, enabled) => {
        const override = { phases: { [phase]: { specialists: enabled } } };
        const model = loadModel(DEFAULT_MODEL, override, style);
        const found = model.phases.find((p) => p.phase === phase);
        if (found) assert.deepEqual(found.specialists, enabled);
        else assert.ok(!STYLE_PROFILES[style].phases.includes(phase));
      },
    ),
    RUNS,
  );
});
// @doppel:end block=lifecycle-model
