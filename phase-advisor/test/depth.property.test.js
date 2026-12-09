import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { assessDepth, labelRisks, renderDepth } from '../src/depth.js';

// @doppel:begin block=depth-scorer req=R9,R11,R13,R21,R23,R24 design=codegeist-phase-advisor/evidence
const RUNS = { numRuns: 100 };
const RANK = { Generic: 0, Partial: 1, Deep: 2 };

const evidenceArb = fc.record({
  similarIssues: fc.nat(6),
  processPages: fc.nat(6),
  graphRelations: fc.nat(6),
  workflowKnown: fc.boolean(),
  gatesKnown: fc.boolean(),
});
const deepEvidenceArb = fc.record({
  similarIssues: fc.integer({ min: 1, max: 6 }),
  processPages: fc.nat(6),
  graphRelations: fc.integer({ min: 2, max: 6 }),
  workflowKnown: fc.constant(true),
  gatesKnown: fc.boolean(),
});
const unsureStyleArb = fc.oneof(
  fc.record({ style: fc.constantFrom('scrum', 'kanban', 'safe', 'waterfall'), confidence: fc.double({ min: 0, max: 0.49, noNaN: true }) }),
  fc.record({ style: fc.constant('unknown'), confidence: fc.double({ min: 0, max: 1, noNaN: true }) }),
);

// @doppel:req R9 -- Property 6
test('Feature: codegeist-phase-advisor, Property 6: Depth is monotonic in evidence', () => {
  // **Validates: Requirements 9.1, 9.2**
  const bumpArb = fc.record({
    similarIssues: fc.nat(3),
    processPages: fc.nat(3),
    graphRelations: fc.nat(3),
    workflowKnown: fc.boolean(),
    gatesKnown: fc.boolean(),
  });
  fc.assert(
    fc.property(evidenceArb, bumpArb, (e, b) => {
      const more = {
        similarIssues: e.similarIssues + b.similarIssues,
        processPages: e.processPages + b.processPages,
        graphRelations: e.graphRelations + b.graphRelations,
        workflowKnown: e.workflowKnown || b.workflowKnown,
        gatesKnown: e.gatesKnown || b.gatesKnown,
      };
      assert.ok(RANK[assessDepth(more).level] >= RANK[assessDepth(e).level]);
    }),
    RUNS,
  );
});

// @doppel:req R9 -- Property 7
test('Feature: codegeist-phase-advisor, Property 7: No organization evidence means Generic', () => {
  // **Validates: Requirements 9.3, 9.4**
  fc.assert(
    fc.property(fc.boolean(), fc.boolean(), (workflowKnown, gatesKnown) => {
      const r = assessDepth({ similarIssues: 0, processPages: 0, graphRelations: 0, workflowKnown, gatesKnown });
      assert.equal(r.level, 'Generic');
      assert.ok(r.missing.length > 0);
    }),
    RUNS,
  );
});

// @doppel:req R9 -- Property 8
test('Feature: codegeist-phase-advisor, Property 8: Deep requires organization-specific sources', () => {
  // **Validates: Requirements 9.2, 9.5**
  fc.assert(
    fc.property(evidenceArb, (e) => {
      if (assessDepth(e).level === 'Deep') {
        assert.equal(e.workflowKnown, true);
        assert.ok(e.similarIssues + e.processPages + e.graphRelations >= 3);
        assert.ok(e.similarIssues > 0 || e.processPages > 0);
      }
    }),
    RUNS,
  );
});

// @doppel:req R9 -- Property 9
test('Feature: codegeist-phase-advisor, Property 9: Depth output is complete and honest', () => {
  // **Validates: Requirements 9.4, 9.6**
  fc.assert(
    fc.property(evidenceArb, (e) => {
      const r = assessDepth(e);
      assert.ok(renderDepth(r).includes(r.level));
      const anyAbsent = e.similarIssues === 0 || e.processPages === 0 || e.graphRelations === 0 || !e.workflowKnown || !e.gatesKnown;
      assert.equal(r.missing.length === 0, !anyAbsent);
    }),
    RUNS,
  );
});

// @doppel:req R9,R11 -- Property 10
test('Feature: codegeist-phase-advisor, Property 10: Generic risks are never labelled organization-specific', () => {
  // **Validates: Requirements 9.6, 9.7**
  const refArb = fc.stringMatching(/^[A-Z]{2,4}-[0-9]{1,3}$/);
  const genericArb = fc.stringMatching(/^[a-z ]{1,20}$/);
  fc.assert(
    fc.property(
      fc.uniqueArray(refArb, { minLength: 0, maxLength: 5 }),
      fc.array(genericArb, { maxLength: 4 }),
      fc.nat(4),
      (refs, genericTexts, pick) => {
        const evidence = refs.map((ref) => ({ ref }));
        const matching = refs.length ? [`risk about ${refs[pick % refs.length]} here`] : [];
        const labelled = labelRisks([...genericTexts, ...matching], evidence);
        assert.equal(labelled.length, genericTexts.length + matching.length);
        labelled.forEach((l, i) => {
          if (i < genericTexts.length) {
            assert.equal(l.origin, 'generic');
            assert.equal(l.citation, null);
          } else {
            assert.equal(l.origin, 'org-specific');
            assert.ok(l.citation !== null && refs.includes(l.citation));
          }
        });
      },
    ),
    RUNS,
  );
});

// @doppel:req R21,R23,R24 -- Property 32
test('Feature: codegeist-phase-advisor, Property 32: A low-confidence or unknown style never yields Deep', () => {
  // **Validates: Requirements 21.7, 24.5**
  fc.assert(
    fc.property(deepEvidenceArb, unsureStyleArb, (e, style) => {
      assert.equal(assessDepth(e).level, 'Deep');
      const r = assessDepth(e, { style, setup: { completed: false } });
      assert.ok(RANK[r.level] <= RANK.Partial);
      assert.ok(r.missing.includes('management style'));
    }),
    RUNS,
  );
});

// @doppel:req R23,R24 -- Property 36
test('Feature: codegeist-phase-advisor, Property 36: Until setup is done, a low-confidence project shows the prompt and is capped', () => {
  // **Validates: Requirements 23.1, 23.7, 24.5**
  fc.assert(
    fc.property(deepEvidenceArb, unsureStyleArb, (e, style) => {
      const pending = assessDepth(e, { style, setup: { completed: false } });
      assert.ok(RANK[pending.level] <= RANK.Partial);
      assert.ok(pending.missing.includes('management style'));
      assert.ok(pending.setupPrompt);
      assert.ok(renderDepth(pending).includes(pending.setupPrompt));

      const done = assessDepth(e, { style, setup: { completed: true } });
      assert.equal(done.setupPrompt, null);
      assert.ok(!renderDepth(done).includes(pending.setupPrompt));
      assert.equal(done.level, 'Deep');
    }),
    RUNS,
  );
  fc.assert(
    fc.property(deepEvidenceArb, fc.boolean(), fc.double({ min: 0, max: 1, noNaN: true }), (e, completed, confidence) => {
      const r = assessDepth(e, { style: { style: 'ad-hoc', confidence }, setup: { completed } });
      assert.ok(RANK[r.level] <= RANK.Partial);
    }),
    RUNS,
  );
});
// @doppel:end block=depth-scorer
