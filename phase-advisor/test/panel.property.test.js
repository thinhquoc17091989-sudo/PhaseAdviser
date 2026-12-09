import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { selectSpecialists, runSpecialists, loadDefinitions } from '../src/panel.js';
import {
  parseMessage, validateFindingSet, SPECIALIST_IDS, SEVERITIES,
} from '../src/schemas.js';
import { LIFECYCLE_PHASES } from '../src/lifecycle.js';

// @doppel:begin block=specialist-panel req=R9,R11,R13 design=codegeist-phase-advisor/auto-advice
const RUNS = { numRuns: 100 };

const phaseArb = fc.constantFrom(...LIFECYCLE_PHASES, 'unknown-phase');
const defsArb = fc.uniqueArray(fc.nat(30), { maxLength: 10 }).chain((ids) => fc.tuple(
  ...ids.map((n) => fc.record({
    id: fc.constant(`def-${n}`),
    topic: fc.constant(`topic-${n}`),
    phases: fc.subarray([...LIFECYCLE_PHASES], { minLength: 0 }),
  })),
));

// @doppel:req R13 -- Property 13
test('Feature: codegeist-phase-advisor, Property 13: Only the specialists configured for the phase run', () => {
  fc.assert(fc.property(phaseArb, defsArb, (phase, defs) => {
    const got = selectSpecialists(phase, defs);
    assert.deepEqual(got, defs.filter((d) => d.phases.includes(phase)));
    assert.equal(new Set(got.map((d) => d.id)).size, got.length);
  }), RUNS);
});

// @doppel:req R13 -- Property 13 (specialists actually run are the selected ones)
test('Feature: codegeist-phase-advisor, Property 13: Only the specialists configured for the phase run (runSpecialists)', async () => {
  const defs = loadDefinitions();
  await fc.assert(fc.asyncProperty(fc.constantFrom(...LIFECYCLE_PHASES), async (phase) => {
    const asked = [];
    const llm = { chat: async (req) => { asked.push(req.messages[0].content); return '{"findings":[]}'; } };
    const context = async () => ({ issue: { key: 'A-1' }, evidence: {}, depth: { level: 'Generic', missing: [] } });
    const r = await runSpecialists({ phase, defs, context, llm });
    const expected = selectSpecialists(phase, defs).map((d) => d.topic).sort();
    assert.equal(asked.length, expected.length);
    assert.deepEqual([...r.sets.map((s) => s.specialist), ...r.failed.map((f) => f.specialist)].sort(), expected);
  }), RUNS);
});

const word = fc.stringMatching(/^[a-z][a-z0-9-]{0,11}$/);
const specialistArb = fc.constantFrom(...SPECIALIST_IDS);
const severityArb = fc.constantFrom(...SEVERITIES);
const evidenceArb = fc.record({ kind: fc.constantFrom('issue', 'page', 'graph', 'profile'), ref: word });
const depthArb = fc.record({
  level: fc.constantFrom('Deep', 'Partial', 'Generic'),
  missing: fc.array(word, { maxLength: 3 }),
});
const findingArb = (specialist) => fc.oneof(
  fc.array(evidenceArb, { minLength: 1, maxLength: 3 }).map((evidence) => ({ origin: 'org-specific', evidence })),
  fc.constant({ origin: 'generic', evidence: [] }),
).chain((o) => fc.record({
  id: word, specialist: fc.constant(specialist), concernKey: word, actionKey: word, severity: severityArb,
  title: word, rationale: word, recommendedAction: word, origin: fc.constant(o.origin), evidence: fc.constant(o.evidence),
}));
const findingSetArb = specialistArb.chain((specialist) => fc.oneof(
  fc.record({
    specialist: fc.constant(specialist), depth: depthArb, abstain: fc.constant(null),
    findings: fc.array(findingArb(specialist), { maxLength: 3 }),
  }),
  fc.record({
    specialist: fc.constant(specialist), depth: depthArb,
    abstain: fc.record({ reason: word }), findings: fc.constant([]),
  }),
));
const challengeArb = fc.oneof(
  fc.record({ id: word, to: specialistArb, findingId: word, kind: fc.constant('conflict'), counterpartFindingId: word }),
  fc.record({ id: word, to: specialistArb, findingId: word, kind: fc.constant('needs-evidence'), counterpartFindingId: fc.option(word, { nil: null }) }),
);
const replyArb = fc.record({
  challengeId: word, from: specialistArb, stance: fc.constant('maintain'), newSeverity: fc.option(severityArb, { nil: null }),
  newText: fc.option(word, { nil: null }), mergeInto: fc.option(word, { nil: null }), reason: word,
  extraEvidence: fc.array(evidenceArb, { maxLength: 2 }),
});
const reportFindingArb = fc.oneof(
  fc.array(evidenceArb, { minLength: 1, maxLength: 2 }).map((evidence) => ({ origin: 'org-specific', evidence })),
  fc.constant({ origin: 'generic', evidence: [] }),
).chain((o) => fc.record({
  concernKey: word, severity: severityArb, title: word, recommendedAction: word,
  origin: fc.constant(o.origin), evidence: fc.constant(o.evidence),
  contributors: fc.array(specialistArb, { minLength: 1, maxLength: 3 }),
  weight: fc.double({ min: 0, max: 100, noNaN: true, noDefaultInfinity: true }).map((w) => (Object.is(w, -0) ? 0 : w)),
  openConflict: fc.option(fc.record({ positions: fc.array(word, { maxLength: 3 }) }), { nil: null }),
}));
const reportArb = fc.record({
  issueKey: word, phase: fc.constantFrom(...LIFECYCLE_PHASES), transitionKey: word,
  panelDepth: fc.constantFrom('Deep', 'Partial', 'Generic'),
  specialistDepths: fc.array(fc.record({
    specialist: specialistArb, level: fc.constantFrom('Deep', 'Partial', 'Generic', 'Abstained'), missing: fc.array(word, { maxLength: 2 }),
  }), { maxLength: 5 }),
  findings: fc.array(reportFindingArb, { maxLength: 7 }),
  genericChecks: fc.array(reportFindingArb.map((f) => ({ ...f, origin: 'generic', evidence: [] })), { maxLength: 3 }),
  notShownCount: fc.nat(20), rounds: fc.constantFrom(1, 2), fingerprint: word,
});

// @doppel:req R13,R14 -- Property 20
test('Feature: codegeist-phase-advisor, Property 20: Messages round-trip and invalid messages are rejected (round trip)', () => {
  const cases = [
    ['FindingSet', findingSetArb], ['Challenge', challengeArb], ['Reply', replyArb], ['ConsolidatedReport', reportArb],
  ];
  for (const [type, arb] of cases) {
    fc.assert(fc.property(arb, (msg) => {
      const text = JSON.stringify(msg);
      const r = parseMessage(type, text);
      assert.equal(r.ok, true, JSON.stringify(r.errors));
      // compare with plain-prototype objects (generated records may have a null prototype)
      assert.deepEqual(r.value, JSON.parse(text));
    }), RUNS);
  }
});

// @doppel:req R13,R14 -- Property 20
test('Feature: codegeist-phase-advisor, Property 20: Messages round-trip and invalid messages are rejected (invalid values)', () => {
  const nonEmptySet = findingSetArb.filter((s) => s.findings.length > 0);
  const mutations = [
    // unknown severity
    nonEmptySet.chain((s) => word.map((bad) => ({ ...s, findings: [{ ...s.findings[0], severity: `x-${bad}` }, ...s.findings.slice(1)] }))),
    // more than maxFindings findings
    fc.tuple(specialistArb, depthArb).chain(([sp, depth]) => fc.array(findingArb(sp), { minLength: 4, maxLength: 6 })
      .map((findings) => ({ specialist: sp, depth, abstain: null, findings }))),
    // evidence on a generic finding
    nonEmptySet.chain((s) => evidenceArb.map((e) => ({ ...s, findings: [{ ...s.findings[0], origin: 'generic', evidence: [e] }, ...s.findings.slice(1)] }))),
    // missing field
    nonEmptySet.chain((s) => fc.constantFrom('id', 'concernKey', 'actionKey', 'title', 'rationale', 'recommendedAction', 'severity', 'evidence')
      .map((k) => {
        const f = { ...s.findings[0] };
        delete f[k];
        return { ...s, findings: [f, ...s.findings.slice(1)] };
      })),
    findingSetArb.map((s) => { const c = { ...s }; delete c.depth; return c; }),
  ];
  for (const arb of mutations) {
    fc.assert(fc.property(arb, (bad) => {
      assert.equal(validateFindingSet(bad).ok, false);
      assert.equal(parseMessage('FindingSet', JSON.stringify(bad)).ok, false);
    }), RUNS);
  }
  fc.assert(fc.property(reportArb, fc.constantFrom('phase', 'issueKey', 'rounds', 'fingerprint', 'findings'), (rep, k) => {
    const bad = { ...rep };
    delete bad[k];
    assert.equal(parseMessage('ConsolidatedReport', JSON.stringify(bad)).ok, false);
  }), RUNS);
});

// @doppel:req R13,R14 -- Property 20 (the panel treats the specialist as failed, never uses the value)
test('Feature: codegeist-phase-advisor, Property 20: Messages round-trip and invalid messages are rejected (specialist fails)', async () => {
  const defs = loadDefinitions();
  const context = async () => ({ issue: { key: 'A-1' }, evidence: {}, depth: { level: 'Generic', missing: [] } });
  await fc.assert(fc.asyncProperty(word, fc.constantFrom('done', 'review'), async (bad, phase) => {
    const llm = { chat: async () => JSON.stringify({ findings: [{ severity: `bad-${bad}`, check: 'Check x', evidence: [], origin: 'generic' }] }) };
    const r = await runSpecialists({ phase, defs, context, llm });
    assert.equal(r.sets.length, 0);
    assert.ok(r.failed.length >= 1);
    assert.ok(r.failed.every((f) => /invalid FindingSet/.test(f.reason)));
  }), RUNS);
});
// @doppel:end block=specialist-panel
