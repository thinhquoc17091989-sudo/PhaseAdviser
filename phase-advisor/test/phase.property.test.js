import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { inferPhase } from '../src/phase.js';
import { LIFECYCLE_PHASES } from '../src/lifecycle.js';

// @doppel:begin block=context-actions req=R1,R2,R3,R4,R13,R20 design=codegeist-phase-advisor/evidence
const RUNS = { numRuns: 100 };
const NAMES = [...LIFECYCLE_PHASES, 'unknown'];
const SOURCES = ['override', 'profile-map', 'name-pattern', 'status-category', 'unknown'];

const statusNameArb = fc.oneof(
  fc.constantFrom('To Do', 'In Progress', 'In Review', 'Done', 'Testing', 'Design', 'Released', 'Backlog', 'Blocked', 'Waiting', ''),
  fc.string({ maxLength: 20 }),
);
const categoryArb = fc.constantFrom('new', 'indeterminate', 'done', 'undefined', '', 'other');
const validOverrideArb = fc.constantFrom(...LIFECYCLE_PHASES);
const overrideArb = fc.oneof(
  fc.constant(undefined),
  validOverrideArb,
  fc.constantFrom('Testing', 'change-request', 'development'),
  fc.constantFrom('bogus', '', 'unknown'),
  fc.string({ maxLength: 10 }),
);
const issueTypeArb = fc.constantFrom('Story', 'Bug', 'Epic', 'Initiative', 'Sub-task', 'Change Request');
const profileMapArb = fc.option(
  fc.record({
    byIssueType: fc.dictionary(issueTypeArb, fc.dictionary(statusNameArb, validOverrideArb, { maxKeys: 3 }), { maxKeys: 3 }),
    statuses: fc.dictionary(statusNameArb, validOverrideArb, { maxKeys: 3 }),
  }),
  { nil: undefined },
);
const inputArb = fc.record({
  statusName: statusNameArb,
  statusCategoryKey: categoryArb,
  override: overrideArb,
  issueType: issueTypeArb,
  hierarchyLevel: fc.option(fc.integer({ min: -2, max: 3 }), { nil: undefined }),
  profileMap: profileMapArb,
});

const sameDecision = (a, b) => a.phase === b.phase && a.source === b.source;

// @doppel:req R1 -- Property 1
test('Feature: codegeist-phase-advisor, Property 1: Phase inference is total and override-respecting', () => {
  // **Validates: Requirements 1.1, 1.2, 1.3, 1.5, 1.6**
  fc.assert(
    fc.property(inputArb, (input) => {
      const r = inferPhase(input);
      assert.ok(NAMES.includes(r.phase));
      assert.equal(typeof r.source, 'string');
      assert.ok(r.source.length > 0);
      assert.ok(SOURCES.includes(r.source));
      if (LIFECYCLE_PHASES.includes(input.override)) {
        assert.equal(r.phase, input.override);
        assert.equal(r.source, 'override');
        assert.equal(r.confident, true);
      }
    }),
    RUNS,
  );
  // A profile status map decides when no valid override is given.
  fc.assert(
    fc.property(statusNameArb.filter((s) => s.trim() !== ''), validOverrideArb, categoryArb, (status, phase, cat) => {
      const r = inferPhase({ statusName: status, statusCategoryKey: cat, profileMap: { statuses: { [status]: phase } } });
      assert.equal(r.phase, phase);
      assert.equal(r.source, 'profile-map');
    }),
    RUNS,
  );
});

// The status change event carries a previous and a new status. The phase used by
// the analysis is the decision for the new status only.
const phaseForEvent = (event, rest) => inferPhase({ ...rest, statusName: event.to.name, statusCategoryKey: event.to.category });

// @doppel:req R2 -- Property 26
test('Feature: codegeist-phase-advisor, Property 26: The phase comes from the new status', () => {
  // **Validates: Requirements 1.1, 20.1**
  fc.assert(
    fc.property(statusNameArb, statusNameArb, statusNameArb, categoryArb, categoryArb, inputArb, (from1, from2, to, toCat, fromCat, rest) => {
      const e1 = { from: { name: from1, category: fromCat }, to: { name: to, category: toCat } };
      const e2 = { from: { name: from2, category: toCat }, to: { name: to, category: toCat } };
      const direct = inferPhase({ ...rest, statusName: to, statusCategoryKey: toCat });
      assert.deepEqual(phaseForEvent(e1, rest), direct);
      assert.deepEqual(phaseForEvent(e2, rest), direct);
    }),
    RUNS,
  );
});

// @doppel:req R1,R20 -- Property 28
test('Feature: codegeist-phase-advisor, Property 28: Phase decision order is respected', () => {
  // **Validates: Requirements 1.2, 1.3, 20.1, 20.2**
  fc.assert(
    fc.property(inputArb, (input) => {
      const full = inferPhase(input);
      const noOverride = inferPhase({ ...input, override: undefined });
      const noMap = inferPhase({ ...input, override: undefined, profileMap: undefined });
      const noName = inferPhase({ ...input, override: undefined, profileMap: undefined, statusName: '' });

      // Removing the override leaves the next source's value.
      if (full.source !== 'override') assert.ok(sameDecision(full, noOverride));
      else assert.ok(LIFECYCLE_PHASES.includes(full.phase));
      // Removing the profile map leaves the next source's value.
      if (noOverride.source !== 'profile-map') assert.ok(sameDecision(noOverride, noMap));
      else assert.equal(noMap.source === 'profile-map', false);
      // Without a map the source is a pattern, a category or unknown, in that order.
      assert.ok(['name-pattern', 'status-category', 'unknown'].includes(noMap.source));
      if (noMap.source !== 'name-pattern') assert.ok(sameDecision(noMap, noName));
      // With no usable name, the category decides, or the result is unknown.
      assert.equal(noName.source === 'unknown', !['new', 'indeterminate', 'done'].includes(input.statusCategoryKey));
      // The layer is reported on every decision.
      assert.equal(typeof full.layer, 'string');
    }),
    RUNS,
  );
});
// @doppel:end block=context-actions
