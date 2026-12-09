import test from 'node:test';
import assert from 'node:assert/strict';
import {
  weightOf, planChallenges, buildReport, createCoordinator, applyReplies, membersOf,
  capSeverity, guardClaims, asksJiraWrite,
} from '../src/coordinator.js';
import { createRunLedger } from '../src/ledger.js';

// @doppel:begin block=coordinator req=R13,R14,R18,R24 design=codegeist-phase-advisor/auto-advice

const SAF = 'safety-compliance';
const REQ = 'requirements-traceability';
const TST = 'quality-testing';
const DEL = 'delivery-readiness';

const finding = (specialist, n, o = {}) => {
  const origin = o.origin ?? 'org-specific';
  return {
    id: `${specialist}-${n}`, specialist, concernKey: o.concernKey ?? `concern-${n}`,
    actionKey: o.actionKey ?? `action-${specialist}-${n}`, severity: o.severity ?? 'medium',
    title: o.title ?? `t ${specialist} ${n}`, rationale: 'r', recommendedAction: o.recommendedAction ?? `do ${specialist} ${n}`,
    origin, evidence: origin === 'generic' ? [] : (o.evidence ?? [{ kind: 'issue', ref: `K-${specialist}-${n}` }]),
  };
};
const set = (specialist, level, findings, abstain = null) => ({ specialist, depth: { level, missing: [] }, abstain, findings });
const base = { issueKey: 'P-1', phase: 'test', transitionKey: 't1' };

// @doppel:req R14 -- weight is severity x depth x origin
test('weight multiplies severity, depth and origin factors', () => {
  assert.equal(weightOf('critical', 'Deep', 'org-specific'), 8);
  assert.equal(weightOf('high', 'Partial', 'generic'), 1.2);
});

// @doppel:req R14 -- shared concern key merges: highest severity, union of evidence, every contributor
test('findings with one concern key merge without losing evidence or severity', () => {
  const sets = [
    set(SAF, 'Deep', [finding(SAF, 1, { concernKey: 'c', severity: 'high', evidence: [{ kind: 'issue', ref: 'A-1' }] })]),
    set(TST, 'Partial', [finding(TST, 1, { concernKey: 'c', severity: 'medium', evidence: [{ kind: 'page', ref: 'Page' }] })]),
  ];
  const r = buildReport({ ...base, sets });
  assert.equal(r.findings.length, 1);
  assert.equal(r.findings[0].severity, 'high');
  assert.deepEqual(r.findings[0].contributors, [SAF, TST]);
  assert.deepEqual(r.findings[0].evidence.map((e) => e.ref).sort(), ['A-1', 'Page']);
});

test('a shared evidence reference with the same action key merges', () => {
  const ev = [{ kind: 'issue', ref: 'X-9' }];
  const sets = [
    set(SAF, 'Deep', [finding(SAF, 1, { actionKey: 'same', evidence: ev })]),
    set(REQ, 'Deep', [finding(REQ, 1, { actionKey: 'same', evidence: ev })]),
  ];
  assert.equal(buildReport({ ...base, sets }).findings.length, 1);
});

// @doppel:req R14 -- challenges: at most 3 per specialist and 8 in total
test('challenges are limited to 3 per specialist and 8 in total', () => {
  const sets = [set(SAF, 'Deep', []), set(REQ, 'Deep', [])];
  const low = []; const high = [];
  for (let i = 1; i <= 3; i++) {
    high.push(finding(SAF, i, { concernKey: `k${i}`, severity: 'critical' }));
    low.push(finding(REQ, i, { concernKey: `k${i}`, severity: 'low' }));
  }
  sets[0].findings = high;
  sets[1].findings = low;
  const ch = planChallenges(sets);
  assert.ok(ch.length <= 3 && ch.every((c) => c.to === REQ && c.kind === 'conflict'));
  // five specialists, many needs-evidence challenges
  const many = [SAF, REQ, TST, DEL, 'dependencies-integration'].map((s) => set(s, 'Partial', [
    finding(s, 1, { origin: 'generic', severity: 'critical' }), finding(s, 2, { origin: 'generic', severity: 'critical' }),
    finding(s, 3, { origin: 'generic', severity: 'critical' }),
  ]));
  const ch2 = planChallenges(many);
  assert.equal(ch2.length, 8);
  assert.ok(ch2.every((c) => c.kind === 'needs-evidence'));
});

// @doppel:req R14 -- Deep critical safeguard: never withdrawn, downgraded or cut
test('a Deep critical finding survives a withdraw reply and a downgrade', () => {
  const sets = [set(SAF, 'Deep', [finding(SAF, 1, { severity: 'critical', concernKey: 'c' })]),
    set(TST, 'Partial', [finding(TST, 1, { severity: 'low', concernKey: 'c' })])];
  const challenges = [{ id: 'c1', to: SAF, findingId: `${SAF}-1`, kind: 'conflict', counterpartFindingId: `${TST}-1` }];
  const replies = [{ challengeId: 'c1', from: SAF, stance: 'withdraw', newSeverity: null, newText: null, mergeInto: null, reason: '', extraEvidence: [] }];
  const r = buildReport({ ...base, sets, challenges, replies });
  assert.equal(r.findings[0].severity, 'critical');
  const down = [{ ...replies[0], stance: 'revise', newSeverity: 'low' }];
  assert.equal(buildReport({ ...base, sets, challenges, replies: down }).findings[0].severity, 'critical');
});

test('a withdraw reply removes an ordinary finding; a reply from the wrong specialist is ignored', () => {
  const sets = [set(SAF, 'Deep', [finding(SAF, 1, { severity: 'high' })])];
  const challenges = [{ id: 'c1', to: SAF, findingId: `${SAF}-1`, kind: 'needs-evidence', counterpartFindingId: null }];
  const w = { challengeId: 'c1', stance: 'withdraw', newSeverity: null, newText: null, mergeInto: null, reason: '', extraEvidence: [] };
  assert.equal(buildReport({ ...base, sets, challenges, replies: [{ ...w, from: SAF }] }).findings.length, 0);
  assert.equal(buildReport({ ...base, sets, challenges, replies: [{ ...w, from: REQ }] }).findings.length, 1);
});

// @doppel:req R14 -- generic findings are labelled, capped at medium and shown in their own section
test('a Generic specialist finding is capped at medium and listed as generic check', () => {
  const sets = [set(SAF, 'Generic', [finding(SAF, 1, { origin: 'generic', severity: 'critical', concernKey: 'g' })]),
    set(TST, 'Partial', [finding(TST, 1, { severity: 'low', concernKey: 'o' })])];
  const r = buildReport({ ...base, sets });
  assert.equal(r.genericChecks.length, 1);
  assert.equal(r.genericChecks[0].severity, 'medium');
  assert.equal(r.genericChecks[0].origin, 'generic');
  assert.equal(r.findings.length, 1);
});

test('an org-specific finding of another specialist with the same concern lifts the cap', () => {
  const sets = [set(SAF, 'Generic', [finding(SAF, 1, { origin: 'generic', severity: 'high', concernKey: 'c' })]),
    set(TST, 'Partial', [finding(TST, 1, { severity: 'high', concernKey: 'c' })])];
  const r = buildReport({ ...base, sets });
  assert.equal(r.findings[0].severity, 'high');
  assert.equal(r.genericChecks.length, 0);
});

// @doppel:req R14 -- conflicts: org-specific beats generic; near-equal weights stay open, stricter first
test('a conflict is won by the org-specific finding', () => {
  const sets = [set(SAF, 'Partial', [finding(SAF, 1, { origin: 'generic', severity: 'critical', concernKey: 'c' })]),
    set(TST, 'Partial', [finding(TST, 1, { severity: 'low', concernKey: 'c' })])];
  const r = buildReport({ ...base, sets });
  assert.equal(r.findings[0].severity, 'low');
  assert.equal(r.findings[0].openConflict, null);
});

test('mutually exclusive actions with equal weights give one finding with an open conflict', () => {
  const sets = [set(SAF, 'Deep', [finding(SAF, 1, { severity: 'high', concernKey: 'a', actionKey: 'hold-for-safety-case' })]),
    set(DEL, 'Deep', [finding(DEL, 1, { severity: 'high', concernKey: 'b', actionKey: 'release-now' })])];
  const r = buildReport({ ...base, sets });
  assert.equal(r.findings.length, 1);
  assert.equal(r.findings[0].openConflict.positions.length, 2);
});

// @doppel:req R2,R14 -- output cap of 7, Deep critical first, count of what is not shown
test('the report holds at most 7 findings, Deep critical first, with notShownCount', () => {
  const mk = (s, level, sev, n, off = 0) => Array.from({ length: n }, (_, i) => finding(s, i + 1 + off, { severity: sev, concernKey: `${s}-${i + off}` }));
  const sets = [set(SAF, 'Deep', [...mk(SAF, 'Deep', 'critical', 1), ...mk(SAF, 'Deep', 'low', 2, 10)]),
    set(REQ, 'Partial', mk(REQ, 'Partial', 'high', 3)),
    set(TST, 'Partial', mk(TST, 'Partial', 'high', 3)),
    set(DEL, 'Deep', mk(DEL, 'Deep', 'medium', 3))];
  const r = buildReport({ ...base, sets });
  const all = [...r.findings, ...r.genericChecks];
  assert.equal(all.length, 7);
  assert.equal(r.notShownCount, 12 - 7);
  assert.equal(r.findings[0].severity, 'critical');
  const w = r.findings.slice(1).map((f) => f.weight);
  assert.deepEqual(w, [...w].sort((a, b) => b - a));
});

// @doppel:req R14 -- same inputs, same report
test('reconciliation is deterministic and independent of set order', () => {
  const sets = [set(SAF, 'Deep', [finding(SAF, 1, { severity: 'high' })]), set(TST, 'Partial', [finding(TST, 1, { severity: 'medium' })])];
  const a = buildReport({ ...base, sets });
  const b = buildReport({ ...base, sets: [...sets].reverse() });
  assert.deepEqual(a, b);
  assert.match(a.fingerprint, /^[0-9a-f]{64}$/);
});

test('an abstaining specialist is listed as Abstained and does not set the panel depth', () => {
  const sets = [set(SAF, 'Deep', [], { reason: 'no evidence' }), set(TST, 'Partial', [finding(TST, 1)])];
  const r = buildReport({ ...base, sets });
  assert.equal(r.panelDepth, 'Partial');
  assert.equal(r.specialistDepths.find((d) => d.specialist === SAF).level, 'Abstained');
  assert.equal(r.rounds, 1);
});

test('extra evidence in a reply makes a generic finding org-specific', () => {
  const sets = [set(SAF, 'Deep', [finding(SAF, 1, { origin: 'generic', severity: 'critical' })])];
  const ch = planChallenges(sets);
  assert.equal(ch[0].kind, 'needs-evidence');
  const { members } = applyReplies(membersOf(sets), ch, [{
    challengeId: ch[0].id, from: SAF, stance: 'maintain', newSeverity: null, newText: null, mergeInto: null, reason: '',
    extraEvidence: [{ kind: 'issue', ref: 'Z-1' }],
  }]);
  assert.equal(members[0].origin, 'org-specific');
});

// ---------------------------------------------------------------- queue consumer

const memKvs = () => {
  const m = new Map();
  return { get: async (k) => m.get(k), set: async (k, v) => { m.set(k, structuredClone(v)); } };
};
const defs = [{ topic: SAF }, { topic: TST }];

async function setup(overrides = {}) {
  const ledger = createRunLedger({ kvs: memKvs() });
  await ledger.claim('t1', 'P-1', 1);
  const calls = { r0: 0, r1: 0, published: [] };
  const sets = overrides.sets ?? [
    set(SAF, 'Deep', [finding(SAF, 1, { severity: 'critical', concernKey: 'c' })]),
    set(TST, 'Partial', [finding(TST, 1, { severity: 'low', concernKey: 'c' })]),
  ];
  const co = createCoordinator({
    ledger, defs, now: () => 5,
    prepare: async () => ({ phase: 'test', context: async () => ({}) }),
    runSpecialists: async () => { calls.r0++; return { sets, failed: overrides.failed ?? [], contexts: new Map() }; },
    answerChallenges: async ({ challenges }) => { calls.r1++; return { replies: challenges.map((c) => ({ challengeId: c.id, from: c.to, stance: 'maintain', newSeverity: null, newText: null, mergeInto: null, reason: '', extraEvidence: [] })), failed: [] }; },
    publish: async (report, ctx) => { calls.published.push({ report, ctx }); return { status: 'posted' }; },
    ...overrides.deps,
  });
  return { ledger, co, calls };
}

const job = { trigger: 'status', transitionKey: 't1', issueKey: 'P-1' };

test('the consumer runs round 0, one reply round and publishes once', async () => {
  const { co, calls, ledger } = await setup();
  const r = await co.handle(job);
  assert.equal(r.status, 'posted');
  assert.equal(calls.r0, 1);
  assert.equal(calls.r1, 1);
  assert.equal(calls.published[0].report.rounds, 2);
  assert.equal((await ledger.getCheckpoint('t1')).stage, 'round1');
});

test('a retry resumes from the stored checkpoint without calling the model again', async () => {
  const { co, calls, ledger } = await setup();
  await co.handle(job);
  await ledger.setStatus('t1', 'running');
  const r = await co.handle(job);
  assert.equal(r.status, 'posted');
  assert.equal(calls.r0, 1);
  assert.equal(calls.r1, 1);
});

test('when every specialist fails nothing is published and the run is failed', async () => {
  const { co, calls, ledger } = await setup({ sets: [], failed: [{ specialist: SAF, reason: 'x' }] });
  const r = await co.handle(job);
  assert.equal(r.status, 'failed');
  assert.equal(calls.published.length, 0);
  assert.equal((await ledger.getRun('t1')).status, 'failed');
});

test('failed specialists are handed on as unavailable; unknown or finished runs are ignored', async () => {
  const { co, calls } = await setup({ failed: [{ specialist: REQ, reason: 'deadline exceeded' }] });
  await co.handle(job);
  assert.deepEqual(calls.published[0].ctx.unavailable, [{ specialist: REQ, reason: 'deadline exceeded' }]);
  assert.equal((await co.handle({ ...job, transitionKey: 'nope' })).status, 'ignored');
});

// @doppel:req R24 -- severity is capped by the Strictness of the style, by layer for hybrid
test('capSeverity lowers findings above the Strictness maximum and leaves the rest', () => {
  const fs = [{ severity: 'critical', origin: 'org-specific', depthLevel: 'Deep', weight: 8 },
    { severity: 'high', origin: 'org-specific', depthLevel: 'Deep', weight: 4 },
    { severity: 'low', origin: 'org-specific', depthLevel: 'Deep', weight: 1 }];
  assert.deepEqual(capSeverity(fs, 'soft').map((f) => f.severity), ['low', 'low', 'low']);
  assert.deepEqual(capSeverity(fs, 'moderate').map((f) => f.severity), ['high', 'high', 'low']);
  assert.equal(capSeverity(fs, 'moderate')[0].weight, 4);
  assert.deepEqual(capSeverity(fs, 'strict').map((f) => f.severity), ['critical', 'high', 'low']);
  assert.equal(capSeverity(fs, 'hybrid', 'epic')[0].severity, 'critical');
  assert.equal(capSeverity(fs, 'hybrid', 'work-item')[0].severity, 'high');
});

test('buildReport caps by style and layer but keeps a Deep critical finding in the report', () => {
  const sets = [set(SAF, 'Deep', [finding(SAF, 1, { severity: 'critical' })])];
  const kanban = buildReport({ ...base, sets, style: 'kanban' });
  assert.equal(kanban.findings.length, 1);
  assert.equal(kanban.findings[0].severity, 'high');
  assert.equal(buildReport({ ...base, sets, style: 'hybrid', layer: 'epic' }).findings[0].severity, 'critical');
  assert.equal(buildReport({ ...base, sets, style: 'hybrid', layer: 'work-item' }).findings[0].severity, 'high');
  assert.equal(buildReport({ ...base, sets, style: 'ad-hoc' }).findings[0].severity, 'low');
});

// @doppel:req R18 -- claim phrases are neutralised
test('claim phrases about compliance or enforcement are neutralised', () => {
  assert.doesNotMatch(guardClaims('This guarantees compliance and the gate is enforced'), /guarantee|enforce/i);
  assert.doesNotMatch(guardClaims('The release is fully compliant and certified'), /compliant|certified/i);
  assert.equal(guardClaims('Add the missing test evidence'), 'Add the missing test evidence');
  const sets = [set(SAF, 'Deep', [finding(SAF, 1, { severity: 'high', title: 'Certified release', recommendedAction: 'Ensure compliance with ISO 26262' })])];
  const r = buildReport({ ...base, sets });
  assert.doesNotMatch(`${r.findings[0].title} ${r.findings[0].recommendedAction}`, /certified|ensure compliance/i);
});

// @doppel:req R14 -- an action that asks the app to change Jira data drops the finding
test('a finding whose action asks the app to change Jira data is dropped', () => {
  assert.equal(asksJiraWrite('The app should automatically transition the issue to Done'), true);
  assert.equal(asksJiraWrite('Ask the advisor to assign the ticket'), true);
  assert.equal(asksJiraWrite('Link the test case to the requirement'), false);
  const sets = [set(SAF, 'Deep', [
    finding(SAF, 1, { severity: 'high', concernKey: 'a', recommendedAction: 'The app should set the status to Done' }),
    finding(SAF, 2, { severity: 'high', concernKey: 'b', recommendedAction: 'Attach the safety case' })])];
  const r = buildReport({ ...base, sets });
  assert.equal(r.findings.length, 1);
  assert.equal(r.findings[0].recommendedAction, 'Attach the safety case');
});

// @doppel:req R15 -- a failed run reports whether another attempt is left (up to 3)
test('a failing run is marked failed and reports retryable until 3 attempts are used', async () => {
  const { co, ledger } = await setup({ deps: { publish: async () => { throw new Error('write failed'); } } });
  const first = await co.handle(job);
  assert.equal(first.status, 'failed');
  assert.equal(first.retryable, true);
  await ledger.claim('t1', 'P-1', 2);
  await ledger.markFailed('t1', 'x', 3);
  await ledger.claim('t1', 'P-1', 4);
  const third = await co.handle(job);
  assert.equal(third.status, 'failed');
  assert.equal(third.retryable, false);
});

// @doppel:end block=coordinator
