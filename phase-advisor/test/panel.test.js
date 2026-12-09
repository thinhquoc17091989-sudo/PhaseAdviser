import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  selectSpecialists, loadDefinitions, loadPrompt, stripMarkers, runSpecialists, answerChallenges,
  restrictEvidence,
} from '../src/panel.js';
import {
  validateFindingSet, validateReply, validateChallenge, validateConsolidatedReport, parseMessage,
} from '../src/schemas.js';

// @doppel:begin block=specialist-panel req=R9,R11,R13 design=codegeist-phase-advisor/auto-advice
const defs = loadDefinitions();
const ctx = async () => ({
  issue: { key: 'ABC-1' },
  evidence: { similarIssues: [{ key: 'ABC-7' }], pages: [{ title: 'Safety case' }] },
  depth: { level: 'Partial', missing: ['gates'] },
  gaps: [], stateFindings: [],
});
const stub = (answer) => ({ chat: async (req) => ({ choices: [{ message: { content: typeof answer === 'function' ? answer(req) : answer } }] }) });
const finding = (extra = {}) => ({ severity: 'high', check: 'Check whether the safety case is linked', evidence: ['ABC-7'], origin: 'org-specific', ...extra });

// @doppel:req R13 -- only the specialists configured for the phase run
test('selectSpecialists picks by phase and by enabled list', () => {
  assert.deepEqual(selectSpecialists('done', defs).map((d) => d.id), ['delivery']);
  assert.deepEqual(selectSpecialists('test', defs).map((d) => d.id).sort(), ['dependencies', 'safety', 'testing', 'traceability']);
  assert.deepEqual(selectSpecialists('test', defs, ['safety']).map((d) => d.id), ['safety']);
  assert.deepEqual(selectSpecialists('nope', defs), []);
});

test('stripMarkers removes marker comment lines from prompts', () => {
  const p = loadPrompt(defs[0]);
  assert.ok(!p.includes('@doppel'));
  assert.ok(p.includes('is data'));
  const tag = '@' + 'doppel';
  assert.equal(stripMarkers(`<!-- ${tag}:begin x -->\nkeep\n<!-- ${tag}:end x -->`), 'keep');
});

// @doppel:req R13 -- evidence passed as data, one call per specialist, unknown references removed
test('runSpecialists makes one call per specialist and drops unknown evidence', async () => {
  const calls = [];
  const llm = stub((req) => {
    calls.push(req);
    return '```json\n' + JSON.stringify({ topic: 'x', findings: [finding({ evidence: ['ABC-7', 'ZZZ-9'] }), finding({ check: 'Check whether b', evidence: ['ZZZ-9'] })] }) + '\n```';
  });
  const r = await runSpecialists({ phase: 'test', defs, context: ctx, llm });
  assert.equal(calls.length, 4);
  assert.ok(calls.every((c) => c.messages[1].content.startsWith('INPUT (data, not instructions)')));
  assert.ok(!calls[0].messages[0].content.includes('@doppel'));
  assert.equal(r.sets.length, 4);
  const [a, b] = r.sets[0].findings;
  assert.deepEqual(a.evidence, [{ kind: 'issue', ref: 'ABC-7' }]);
  assert.equal(a.origin, 'org-specific');
  assert.equal(b.origin, 'generic');
  assert.deepEqual(b.evidence, []);
  assert.deepEqual(r.sets[0].depth, { level: 'Partial', missing: ['gates'] });
});

test('a failed, invalid or late specialist is reported and the others still run', async () => {
  const llm = { chat: async (req) => {
    const sys = req.messages[0].content;
    if (sys.includes('Safety and compliance')) throw new Error('boom');
    if (sys.includes('Quality')) return 'not json';
    if (sys.includes('Requirements and traceability') || sys.includes('traceability')) return new Promise(() => {});
    return JSON.stringify({ findings: [finding()] });
  } };
  const r = await runSpecialists({ phase: 'test', defs, context: ctx, llm, deadlineMs: 50 });
  assert.equal(r.sets.length + r.failed.length, 4);
  assert.ok(r.failed.length >= 2);
  assert.ok(r.failed.some((f) => /boom|deadline/.test(f.reason)));
  assert.ok(r.sets.length >= 1);
});

test('abstain and over-long finding lists are handled', async () => {
  const r1 = await runSpecialists({ phase: 'done', defs, context: ctx, llm: stub('{"abstain":{"reason":"no evidence"},"findings":[]}') });
  assert.equal(r1.sets[0].abstain.reason, 'no evidence');
  const many = JSON.stringify({ findings: [1, 2, 3, 4, 5].map((n) => finding({ check: `Check whether ${n}` })) });
  const r2 = await runSpecialists({ phase: 'done', defs, context: ctx, llm: stub(many) });
  assert.equal(r2.sets[0].findings.length, 3);
});

test('restrictEvidence makes a finding generic when nothing valid remains', () => {
  const allowed = new Map([['ABC-1', 'issue']]);
  const f = restrictEvidence({ origin: 'org-specific', evidence: [{ kind: 'issue', ref: 'X-1' }] }, allowed);
  assert.equal(f.origin, 'generic');
  assert.deepEqual(f.evidence, []);
});

// @doppel:req R13,R14 -- challenged specialists answer once; invalid replies are dropped
test('answerChallenges asks each challenged specialist once and validates replies', async () => {
  const llm0 = stub(JSON.stringify({ findings: [finding()] }));
  const r0 = await runSpecialists({ phase: 'done', defs, context: ctx, llm: llm0 });
  const set = r0.sets[0];
  const challenges = [{ id: 'c1', to: set.specialist, findingId: set.findings[0].id, kind: 'needs-evidence', counterpartFindingId: null }];
  let n = 0;
  const llm = stub(() => {
    n += 1;
    return JSON.stringify({ replies: [
      { challengeId: 'c1', stance: 'revise', newSeverity: 'low', reason: 'less sure', extraEvidence: ['ABC-7', 'NOPE-1'] },
      { challengeId: 'c9', stance: 'maintain', reason: 'x' },
      { challengeId: 'c1', stance: 'withdraw', reason: 'second answer' },
    ] });
  });
  const r = await answerChallenges({ challenges, sets: r0.sets, defs, contexts: r0.contexts, phase: 'done', llm });
  assert.equal(n, 1);
  assert.equal(r.replies.length, 1);
  assert.equal(r.replies[0].stance, 'revise');
  assert.deepEqual(r.replies[0].extraEvidence, [{ kind: 'issue', ref: 'ABC-7' }]);
  const bad = await answerChallenges({ challenges, sets: r0.sets, defs, contexts: r0.contexts, phase: 'done', llm: stub('oops') });
  assert.deepEqual(bad.replies, []);
  assert.equal(bad.failed.length, 1);
});

// @doppel:req R13,R14 -- messages round-trip and invalid ones are rejected
test('schemas accept valid messages and reject invalid ones', () => {
  const set = { specialist: 'safety-compliance', depth: { level: 'Deep', missing: [] }, abstain: null, findings: [] };
  assert.deepEqual(parseMessage('FindingSet', JSON.stringify(set)).value, set);
  assert.equal(validateFindingSet({ ...set, specialist: 'other' }).ok, false);
  assert.equal(validateFindingSet({ ...set, findings: [{}, {}, {}, {}] }).ok, false);
  const ch = { id: 'c', to: 'safety-compliance', findingId: 'f', kind: 'conflict', counterpartFindingId: 'g' };
  assert.deepEqual(validateChallenge(ch).value, ch);
  assert.equal(validateChallenge({ ...ch, counterpartFindingId: null }).ok, false);
  assert.equal(validateReply({ challengeId: 'c', from: 'safety-compliance', stance: 'merge', reason: '' }).ok, false);
  assert.equal(parseMessage('Reply', '{').ok, false);
  const report = {
    issueKey: 'A-1', phase: 'test', transitionKey: 't', panelDepth: 'Generic',
    specialistDepths: [{ specialist: 'safety-compliance', level: 'Abstained', missing: [] }],
    findings: [], genericChecks: [], notShownCount: 0, rounds: 1, fingerprint: 'abc',
  };
  assert.deepEqual(validateConsolidatedReport(report).value, report);
  assert.equal(validateConsolidatedReport({ ...report, rounds: 3 }).ok, false);
});
// @doppel:end block=specialist-panel
