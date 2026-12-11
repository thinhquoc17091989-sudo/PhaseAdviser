import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideHistory, commitLinkOf, MARK_NEW, MARK_GONE, MARK_UNCHANGED } from '../src/analysis-history.js';
import { createReviewState } from '../src/review-state.js';

// @doppel:begin block=analysis-history req=R44,R45 design=codegeist-phase-advisor/evidence/analysis

function fakeKvs() {
  const data = new Map();
  return {
    get: async (k) => data.get(k),
    set: async (k, v) => void data.set(k, v),
    delete: async (k) => void data.delete(k),
  };
}

const risks = (...ids) => ids.map((id) => ({ id }));
const stored = (version, ids) => ({
  modelPageId: 'p1',
  modelPageVersion: version,
  approved: { commit: 'abcdef1234567', at: 'x', by: 'ana' },
  risks: risks(...ids),
});

// @doppel:req R45 -- a done issue is frozen: stored analysis shown, no marks, even when the model is newer
test('a done issue is frozen with a later model', () => {
  const h = decideHistory({
    statusCategory: 'done',
    stored: stored(2, ['a']),
    current: { pageId: 'p1', version: 5 },
    risks: risks('b'),
  });
  assert.equal(h.frozen, true);
  assert.equal(h.line, 'analysed against v2, commit abcdef1');
  assert.equal(h.notice, null);
  assert.deepEqual(h.marks, {});
  assert.deepEqual(h.gone, []);
  assert.ok(h.historyUrl);
});

// @doppel:req R45 -- a newer page version marks risks new, no longer applies or unchanged and adds the notice
test('a newer version marks risks new, no longer applies and unchanged', () => {
  const h = decideHistory({
    statusCategory: 'indeterminate',
    stored: stored(2, ['a', 'b']),
    current: { pageId: 'p1', version: 3 },
    risks: risks('b', 'c'),
  });
  assert.equal(h.frozen, false);
  assert.equal(h.notice, 'Architecture updated since last analysis (v2 -> v3)');
  assert.equal(h.marks.b, MARK_UNCHANGED);
  assert.equal(h.marks.c, MARK_NEW);
  assert.deepEqual(h.gone, [{ id: 'a' }]);
  assert.equal(MARK_GONE, 'no longer applies');
});

// @doppel:req R45 -- the same version gives neither notice nor marks
test('the same version adds no notice and no marks', () => {
  const h = decideHistory({
    statusCategory: 'indeterminate',
    stored: stored(3, ['a']),
    current: { pageId: 'p1', version: 3 },
    risks: risks('a', 'z'),
  });
  assert.equal(h.notice, null);
  assert.deepEqual(h.marks, {});
  assert.deepEqual(h.gone, []);
});

// @doppel:req R44 -- a handled mark is kept by risk id when the analysis is stored again after a new version
test('a handled mark is kept through review-state after a newer analysis', async () => {
  const state = createReviewState({ kvs: fakeKvs() });
  await state.saveAnalysis('CR-1', stored(2, ['a', 'b']));
  await state.markHandled('CR-1', 'b', { by: 'u1', at: 9, note: 'done' });
  const h = decideHistory({
    statusCategory: 'indeterminate',
    stored: await state.getAnalysis('CR-1'),
    current: { pageId: 'p1', version: 3 },
    risks: risks('b', 'c'),
  });
  assert.equal(h.marks.b, MARK_UNCHANGED);
  await state.saveAnalysis('CR-1', stored(3, ['b', 'c']));
  assert.equal((await state.getHandled('CR-1', 'b')).by, 'u1');
});

// @doppel:req R45 -- the commit link is shown only when the model gives an https one
test('commit link only when the model gives an https link', () => {
  assert.equal(commitLinkOf({ approved: { commit: 'a', commitUrl: 'https://git.example/c/a' } }), 'https://git.example/c/a');
  assert.equal(commitLinkOf({ approved: { commit: 'a', commitUrl: 'http://git.example/c/a' } }), null);
  assert.equal(commitLinkOf({ approved: { commit: 'a', commitUrl: 'javascript:alert(1)' } }), null);
  assert.equal(commitLinkOf({ approved: { commit: 'a' } }), null);
  assert.equal(commitLinkOf({}), null);
});

// @doppel:end block=analysis-history
