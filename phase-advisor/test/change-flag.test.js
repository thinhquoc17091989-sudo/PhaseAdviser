import test from 'node:test';
import assert from 'node:assert/strict';
import { createChangeFlagResolvers, flagMessage } from '../src/change-flag-resolvers.js';
import { createReviewState } from '../src/review-state.js';

// @doppel:begin block=change-flag req=R15,R46 design=codegeist-phase-advisor/auto-advice

const memKvs = () => {
  const m = new Map();
  return { get: async (k) => m.get(k), set: async (k, v) => { m.set(k, structuredClone(v)); }, delete: async (k) => { m.delete(k); } };
};
const req = (key = 'P-1') => ({ context: { extension: { issue: { key } } } });

async function setup({ transition = true, risks = 2 } = {}) {
  const reviewState = createReviewState({ kvs: memKvs() });
  if (transition) await reviewState.setTransition('P-1', { transitionKey: '10|3|c1', toStatus: 'In Review' });
  if (risks) await reviewState.saveAnalysis('P-1', { risks: Array.from({ length: risks }, (_, i) => ({ id: `r${i}` })) });
  return { reviewState, resolvers: createChangeFlagResolvers({ reviewState }) };
}

// @doppel:req R46 -- open risks and an unflagged transition show one flag with the open-risk wording
test('shows the flag once and sets the marker', async () => {
  const { resolvers, reviewState } = await setup();
  const r = await resolvers.checkFlag(req());
  assert.deepEqual([r.show, r.count], [true, 2]);
  assert.equal(r.message, '2 open risks, see the Phase Advisor panel');
  assert.ok(await reviewState.getFlagged('P-1', '10|3|c1'));
});

test('the message is singular for one risk', () => {
  assert.equal(flagMessage(1), '1 open risk, see the Phase Advisor panel');
});

// @doppel:req R46 -- already flagged: no second flag
test('does not flag again for the same transition', async () => {
  const { resolvers } = await setup();
  await resolvers.checkFlag(req());
  assert.deepEqual(await resolvers.checkFlag(req()), { show: false, reason: 'already-flagged' });
});

// @doppel:req R46 -- zero open risks: no flag
test('does not flag when every risk is handled or there are none', async () => {
  let s = await setup({ risks: 0 });
  assert.equal((await s.resolvers.checkFlag(req())).reason, 'no-open-risk');
  s = await setup({ risks: 1 });
  await s.reviewState.markHandled('P-1', 'r0', { by: 'u' });
  assert.equal((await s.resolvers.checkFlag(req())).reason, 'no-open-risk');
});

// @doppel:req R46 -- no recorded review transition (non-review status): no flag
test('does not flag without a recorded transition into review', async () => {
  const { resolvers } = await setup({ transition: false });
  assert.deepEqual(await resolvers.checkFlag(req()), { show: false, reason: 'no-transition' });
  assert.equal((await resolvers.checkFlag({})).reason, 'no-issue');
});

// @doppel:end block=change-flag
