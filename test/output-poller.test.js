import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOutputPoller, TIMEOUT_MESSAGE } from '../src/output-poller.js';

// @doppel:begin block=output-poller req=R109,R111 design=phase-advisor-test-env/verification
function fakeClock() {
  let t = 0;
  return { now: () => t, sleep: async (ms) => { t += ms; } };
}

// @doppel:req R109 -- output found after a few rounds
test('poller finds a comment', async () => {
  const calls = {};
  const adapter = { run: async (op, f) => { calls[f.issueId] = (calls[f.issueId] ?? 0) + 1; return { comments: calls[f.issueId] >= 2 ? [{ body: 'advice' }] : [] }; } };
  const poller = createOutputPoller({ adapter, pollTimeoutSeconds: 100, intervalSeconds: 10, ...fakeClock() });
  const r = await poller.poll([{ issueKey: 'PAS-1' }]);
  assert.deepEqual(r, [{ scenario: 'PAS-1', issueKey: 'PAS-1', found: true, source: 'comment' }]);
});

// @doppel:req R109 -- one scenario times out while the others pass
test('one timeout does not stop the others', async () => {
  const adapter = { run: async (op, f) => ({ comments: f.issueId === 'PAK-2' ? [] : [{ body: 'x' }] }) };
  const poller = createOutputPoller({ adapter, pollTimeoutSeconds: 30, intervalSeconds: 10, ...fakeClock() });
  const r = await poller.poll([{ issueKey: 'PAS-1' }, { issueKey: 'PAK-2' }, { issueKey: 'PAV-3' }]);
  assert.deepEqual(r.map((x) => x.found), [true, false, true]);
  assert.equal(r[1].reason, TIMEOUT_MESSAGE);
  assert.equal(TIMEOUT_MESSAGE, 'no output within timeout');
});

// @doppel:req R109 -- the panel report counts as output
test('panel report is accepted when no comment exists', async () => {
  const adapter = { run: async () => ({ comments: [] }) };
  const poller = createOutputPoller({ adapter, pollTimeoutSeconds: 10, readPanelReport: async () => ({ ok: true }), ...fakeClock() });
  const r = await poller.poll([{ issueKey: 'PAS-1' }]);
  assert.equal(r[0].source, 'panel-report');
});

// @doppel:req R111 -- only the comment read command is sent
test('poller sends only read commands', async () => {
  const ops = [];
  const adapter = { run: async (op) => { ops.push(op); return []; } };
  await createOutputPoller({ adapter, pollTimeoutSeconds: 1, ...fakeClock() }).poll([{ issueKey: 'PAS-1' }]);
  assert.ok(ops.length > 0 && ops.every((o) => o === 'jira workitem comment query'));
});
// @doppel:end block=output-poller
