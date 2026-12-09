import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkGraph, expectedRelations } from '../src/graph-checker.js';

// @doppel:begin block=graph-checker req=R104,R107,R110,R111 design=phase-advisor-test-env/verification
function fakeClock() {
  let t = 0;
  return { now: () => t, sleep: async (ms) => { t += ms; } };
}
const expected = { crossDomainLinks: [{ type: 'depends on', fromKey: 'PAH-4', toKey: 'PAV-9', fromProject: 'PAH', toProject: 'PAV' }] };

// @doppel:req R104 -- a relation that appears after a retry is reported visible
test('relation visible after retry', async () => {
  const clock = fakeClock();
  let calls = 0;
  const adapter = { site: 'https://x.atlassian.net', run: async () => (++calls < 3 ? { nodes: [] } : { nodes: [{ key: 'PAV-9' }] }) };
  const r = await checkGraph({ adapter, relations: expectedRelations(expected), graphWaitSeconds: 300, pollSeconds: 15, ...clock });
  assert.equal(r.status, 'passed');
  assert.equal(r.results[0].status, 'visible');
  assert.equal(calls, 3);
});

// @doppel:req R104 -- a relation never seen is reported not visible with type and both ids
test('relation not visible after the wait', async () => {
  const clock = fakeClock();
  const adapter = { site: 'https://x.atlassian.net', run: async () => ({ nodes: [{ key: 'PAV-90' }] }) };
  const r = await checkGraph({ adapter, relations: expectedRelations(expected), graphWaitSeconds: 60, pollSeconds: 15, ...clock });
  assert.equal(r.status, 'failed');
  assert.equal(r.results[0].status, 'not visible');
  assert.match(r.results[0].reason, /depends on PAH-4 -> PAV-9/);
});

// @doppel:req R107 -- without graph access every check is skipped and nothing is queried
test('skipped without graph access', async () => {
  let calls = 0;
  const adapter = { site: 's', run: async () => { calls += 1; return {}; } };
  const r = await checkGraph({ adapter, relations: expectedRelations(expected), graphAccess: false });
  assert.equal(r.status, 'skipped');
  assert.equal(r.skipped, true);
  assert.equal(r.results[0].status, 'skipped');
  assert.equal(calls, 0);
});

// @doppel:req R107 -- an unreadable graph is skipped, not failed
test('unreadable graph is skipped', async () => {
  const adapter = { site: 's', run: async () => { throw new Error('refused'); } };
  const r = await checkGraph({ adapter, relations: expectedRelations(expected), ...fakeClock() });
  assert.equal(r.status, 'skipped');
});
// @doppel:end block=graph-checker
