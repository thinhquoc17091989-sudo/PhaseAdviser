import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_EVENTS, advanceTimeline, answerEvent, causeLines, changeOfRow, compareFacts, compareRows, effectLines, flatChanges,
  labelNamer, rowSummaries, ticketFacts, timelineView, withEvent,
} from '../src/timeline.js';

// @doppel:begin block=timeline req=R43,R44,R45 design=codegeist-phase-advisor/evidence/analysis

const cr = (over = {}) => ({
  summary: 'Battery on the status page', description: 'Show low battery per dock', labels: ['block:status-page', 'change-request'],
  attachmentsRead: [], notRead: [], comments: [], statusName: 'In Progress', ...over,
});
const facts = (over = {}, opts = {}) => ticketFacts(cr(over), { version: 3, stage: 'build', ...opts });

// @doppel:req R43,R45 -- the facts keep hashes, names and ids only; each kind of change becomes its cause
test('compareFacts names each change to the ticket', () => {
  const a = facts();
  assert.equal(a.description.length, 16, 'a hash, not the text');
  assert.deepEqual(compareFacts(null, a), [{ cause: 'first' }]);
  assert.deepEqual(compareFacts(a, facts()), []);
  const b = facts({
    description: 'Show low battery and a van flag', labels: ['block:status-page', 'block:ride-service'],
    attachmentsRead: [{ id: 'a1', filename: 'notes.txt' }], comments: ['c1', 'c2'], statusName: 'In Review',
  }, { version: 4, stage: 'verify', code: { pullRequests: 1, prState: 'OPEN', commits: 2 } });
  assert.deepEqual(compareFacts(a, b), [
    { cause: 'architecture', from: 3, to: 4 },
    { cause: 'label', added: ['block:ride-service'], removed: ['change-request'] },
    { cause: 'description' },
    { cause: 'attachment', added: ['notes.txt'], removed: [] },
    { cause: 'comment', added: 2 },
    { cause: 'status', from: 'In Progress', to: 'In Review' },
    { cause: 'stage', to: 'verify' },
    { cause: 'code', pullRequests: 1, from: null, to: 'OPEN' },
  ]);
  const names = new Map([['ride-service', 'Ride service']]);
  assert.deepEqual(causeLines(compareFacts(a, b), { nameOf: labelNamer(names) }), [
    'Architecture v3 → v4', 'Label Ride service added', 'Label change-request removed', 'Description edited',
    'Attachment notes.txt added', '2 comments added', 'Moved to In Review', 'Verify started', '1 pull request, open',
  ]);
  // the stage moves on its own line: by the button, or back by a reopen
  assert.deepEqual(causeLines([{ cause: 'stage', to: 'build' }]), ['Back to Design & code']);
  assert.deepEqual(causeLines([{ cause: 'stage', to: 'build', reason: 'reopened' }]), ['Reopened: back to Design & code']);
  assert.deepEqual(compareFacts(facts({}, { stage: 'verify' }), facts({}, { stage: 'build', stageReason: 'reopened' })), [{ cause: 'stage', to: 'build', reason: 'reopened' }]);
});

const row = (rule, title, riskIds, over = {}) => ({ rule, title, riskIds, state: 'open', ...over });

// @doppel:req R43,R45 -- a row of only new risks is new, of only gone risks gone, with some of both changed
test('compareRows tells new, gone and changed questions apart; a new phase rewords without counting', () => {
  const before = [row('INT-1', 'Are A and B updated?', ['i1', 'i2']), row('IMP-3', 'Retest 4 requirements?', ['m1'], { note: 'done' }), row('INT-3', 'Terminals?', ['t1'])];
  const now = [row('INT-1', 'Are A, B and C updated?', ['i1', 'i2', 'i3']), row('IMP-3', 'Retest 4 requirements?', ['m1']), row('SEC-1', 'Signed?', ['s1'])];
  assert.deepEqual(compareRows(before, now).map((x) => [x.kind, x.rule]), [['changed', 'INT-1'], ['new', 'SEC-1'], ['gone', 'INT-3']]);
  // same risks, other words: changed in the same phase, nothing in a new phase
  const reworded = [row('IMP-3', 'Retest 5 requirements?', ['m1'])];
  assert.deepEqual(compareRows([before[1]], reworded), [{ kind: 'changed', rule: 'IMP-3', title: 'Retest 5 requirements?', riskIds: ['m1'], was: 'Retest 4 requirements?' }]);
  assert.deepEqual(compareRows([before[1]], reworded, { samePhase: false }), []);
  // a gone question keeps its answer
  assert.deepEqual(compareRows([before[1]], []), [{ kind: 'gone', rule: 'IMP-3', title: 'Retest 4 requirements?', riskIds: ['m1'], note: 'done' }]);
  assert.deepEqual(effectLines({ causes: [{ cause: 'label' }], effects: compareRows([before[1]], []) }), ['Gone: Retest 4 requirements? (answered: “done”)']);
});

// @doppel:req R43,R45 -- one event per analysis that saw a change; answers are events too; the log is bounded
test('advanceTimeline adds an event only when something changed, and keeps the last events', () => {
  const rows = [row('INT-1', 'Are A and B updated?', ['i1'])];
  const one = advanceTimeline(null, { facts: facts(), rows, at: 1 });
  assert.deepEqual(one.event, { at: 1, causes: [{ cause: 'first' }], effects: [], count: 1 });
  assert.deepEqual(effectLines(one.event), ['1 open question']);
  const same = advanceTimeline(one.timeline, { facts: facts(), rows, at: 2 });
  assert.equal(same.event, null);
  assert.equal(same.timeline.events.length, 1);
  const moved = advanceTimeline(one.timeline, { facts: facts({ statusName: 'In Review' }, { stage: 'verify' }), rows: [row('INT-1', 'Was it tested?', ['i1'])], at: 3 });
  assert.deepEqual(moved.event.effects, [], 'a new phase rewords; nothing came or went');
  assert.deepEqual(effectLines(moved.event), ['The questions are now for Verify.']);
  const answered = withEvent(moved.timeline, answerEvent({ at: 4, by: 'acc-1', title: 'Was it tested?', note: 'Yes, on staging', stage: 'verify' }));
  const view = timelineView(answered.events, { seen: 2 });
  assert.deepEqual(view.map((e) => [e.what[0], e.fresh]), [['Answered: Was it tested?', true], ['Moved to In Review', true], ['First analysis', false]]);
  assert.deepEqual(flatChanges(answered.events).map((c) => [c.kind, c.cause]), [['note', 'answer'], ['note', 'stage'], ['note', 'first']]);
  let t = answered;
  for (let i = 0; i < MAX_EVENTS + 5; i += 1) t = withEvent(t, answerEvent({ at: 10 + i, title: 'q' }));
  assert.equal(t.events.length, MAX_EVENTS);
  assert.equal(t.events.at(-1).at, 10 + MAX_EVENTS + 4);
});

// @doppel:req R43 -- a row shows the latest change that touched its risks
test('changeOfRow finds the latest event that touched a row; rowSummaries keep what the log needs', () => {
  const events = [
    { at: 1, causes: [{ cause: 'first' }], effects: [] },
    { at: 2, causes: [{ cause: 'label', added: ['block:ride-service'], removed: [] }], effects: [{ kind: 'changed', rule: 'INT-1', title: 'x', riskIds: ['i1', 'i3'] }] },
    { at: 3, causes: [{ cause: 'comment', added: 1 }], effects: [] },
  ];
  const nameOf = labelNamer(new Map([['ride-service', 'Ride service']]));
  assert.deepEqual(changeOfRow({ riskIds: ['i3'] }, events, { nameOf }), { at: 2, kind: 'changed', what: 'Label Ride service added' });
  assert.equal(changeOfRow({ riskIds: ['zz'] }, events, { nameOf }), null);
  const s = rowSummaries([
    { rule: 'INT-1', fullTitle: 'Full', title: 'Short', riskIds: ['b', 'a', 'a'], state: 'handled', handled: { note: 'ok' } },
    { rule: 'AI-1', suggestion: true, title: 'AI', riskIds: ['x'] },
  ]);
  assert.deepEqual(s, [{ rule: 'INT-1', title: 'Full', riskIds: ['a', 'b'], state: 'handled', note: 'ok' }]);
});

// @doppel:end block=timeline
