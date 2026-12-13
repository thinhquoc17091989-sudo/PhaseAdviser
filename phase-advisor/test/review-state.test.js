import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReviewState, MAX_VALUE_BYTES } from '../src/review-state.js';

// @doppel:begin block=review-state req=R44,R53 design=codegeist-phase-advisor/evidence/analysis

function fakeKvs() {
  const data = new Map();
  return {
    data,
    get: async (k) => data.get(k),
    set: async (k, v) => void data.set(k, v),
    delete: async (k) => void data.delete(k),
  };
}

const analysis = (ids) => ({ modelPageId: 'p1', version: 3, risks: ids.map((id) => ({ id })) });

// @doppel:req R44 -- a chunked value reads back equal
test('a value above the size limit is chunked and reads back equal', async () => {
  const kvs = fakeKvs();
  const state = createReviewState({ kvs });
  const big = { text: 'é€😀'.repeat(MAX_VALUE_BYTES / 4), risks: [] };
  await state.saveAnalysis('CR-1', big);
  assert.ok(kvs.data.has('analysis:CR-1:meta'));
  assert.ok(!kvs.data.has('analysis:CR-1'));
  assert.deepEqual(await state.getAnalysis('CR-1'), big);
  const small = analysis(['a']);
  await state.saveAnalysis('CR-1', small);
  assert.ok(!kvs.data.has('analysis:CR-1:meta'));
  assert.deepEqual(await state.getAnalysis('CR-1'), small);
});

// @doppel:req R44 -- handled marks survive a re-analysis with the same risk id
test('handled marks survive a re-analysis with the same risk id', async () => {
  const state = createReviewState({ kvs: fakeKvs() });
  await state.saveAnalysis('CR-1', analysis(['a', 'b']));
  await state.markHandled('CR-1', 'a', { by: 'u1', at: 5, note: 'ok' });
  await state.saveAnalysis('CR-1', analysis(['a', 'c']));
  assert.deepEqual(await state.getHandled('CR-1', 'a'), { by: 'u1', at: 5, note: 'ok', evidence: null });
  assert.equal(await state.getHandled('CR-1', 'c'), null);
});

// @doppel:req R44 -- a handled mark is per stage: the design-and-code answer does not answer verify; a mark from
// before stages were apart counts as the design-and-code answer
test('handled marks are kept per stage, and an old mark counts for design and code', async () => {
  const kvs = fakeKvs();
  const state = createReviewState({ kvs });
  await state.markHandled('CR-1', 'a', { by: 'u1', at: 5, note: 'planned', stage: 'build', question: 'Is it planned?' });
  assert.equal((await state.getHandled('CR-1', 'a', 'build')).question, 'Is it planned?');
  assert.equal(await state.getHandled('CR-1', 'a', 'verify'), null);
  await state.markHandled('CR-1', 'a', { by: 'u2', at: 9, note: 'tested', stage: 'verify' });
  assert.equal((await state.getHandled('CR-1', 'a', 'verify')).note, 'tested');
  assert.equal((await state.getHandled('CR-1', 'a', 'build')).note, 'planned');
  await state.markHandled('CR-1', 'old', { by: 'u1', at: 1, note: 'before' });
  assert.equal((await state.getHandled('CR-1', 'old', 'build')).stage, 'build');
  assert.equal(await state.getHandled('CR-1', 'old', 'verify'), null);
  // the open count is for the stage of the stored analysis
  await state.saveAnalysis('CR-1', { ...analysis(['a', 'old']), stage: 'verify' });
  assert.equal(await state.openRiskCount('CR-1'), 1);
  await state.clearHandled('CR-1', 'a', 'verify');
  assert.equal(await state.openRiskCount('CR-1'), 2);
});

// @doppel:req R44 -- the stored analysis has page id, version, approval, blocks, risks and the frozen SVG
test('stores the analysis with page id, version, approval, blocks, risks and SVG', async () => {
  const state = createReviewState({ kvs: fakeKvs() });
  await state.saveAnalysis('CR-1', {
    model: { pageId: 'p1', version: 4, approved: { commit: 'abc', at: '2026-12-03', by: 'ana', extra: 1 } },
    impacted: [{ block: 'a', how: 'direct' }, { block: 'b', how: 'indirect' }, { block: 'a', how: 'indirect' }],
    analysedAt: 7,
    risks: [{ id: 'impact:IMP-1:a>b' }],
    svg: 'data:image/svg+xml;base64,PHN2Zy8+',
  });
  const got = await state.getAnalysis('CR-1');
  assert.equal(got.modelPageId, 'p1');
  assert.equal(got.modelPageVersion, 4);
  assert.deepEqual(got.approved, { commit: 'abc', at: '2026-12-03', by: 'ana' });
  assert.deepEqual(got.blocks, ['a', 'b']);
  assert.equal(got.analysedAt, 7);
  assert.equal(got.svg, 'data:image/svg+xml;base64,PHN2Zy8+');
  await state.markHandled('CR-1', 'impact:IMP-1:a>b', { by: 'u1' });
  assert.equal(await state.openRiskCount('CR-1'), 0);
});

// @doppel:req R44 -- open count is the risks without a handled mark
test('open risk count excludes handled risks', async () => {
  const state = createReviewState({ kvs: fakeKvs() });
  assert.equal(await state.openRiskCount('CR-1'), 0);
  await state.saveAnalysis('CR-1', analysis(['a', 'b', 'c']));
  assert.equal(await state.openRiskCount('CR-1'), 3);
  await state.markHandled('CR-1', 'b', { by: 'u1' });
  assert.equal(await state.openRiskCount('CR-1'), 2);
  await state.clearHandled('CR-1', 'b');
  assert.equal(await state.openRiskCount('CR-1'), 3);
});

// @doppel:req R44 -- the cache adapter has the shape model-reader expects
test('cache adapter returns undefined on a miss and the value after set', async () => {
  const state = createReviewState({ kvs: fakeKvs() });
  assert.equal(await state.cache.get('p1', 2), undefined);
  await state.cache.set('p1', 2, { blocks: [] });
  assert.deepEqual(await state.cache.get('p1', 2), { blocks: [] });
  assert.equal(await state.cache.get('p1', 3), undefined);
});

// @doppel:req R44 -- the hash-keyed cache adapter impact-mapper expects
test('hashCache is keyed by hash alone, misses are undefined, and it stays apart from the model cache', async () => {
  const kvs = fakeKvs();
  const state = createReviewState({ kvs });
  assert.equal(await state.hashCache.get('abc'), undefined);
  await state.hashCache.set('abc', [{ id: 'billing', quote: 'invoice' }]);
  assert.deepEqual(await state.hashCache.get('abc'), [{ id: 'billing', quote: 'invoice' }]);
  assert.ok(kvs.data.has('impact:abc'));
  assert.equal(await state.hashCache.get('abd'), undefined);
  assert.equal(await state.cache.get('abc', 1), undefined);
});

// @doppel:end block=review-state
