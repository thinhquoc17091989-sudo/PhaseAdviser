import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVerifyRunner } from '../src/verify-runner.js';

// @doppel:begin block=verify-runner req=R104,R106,R109 design=phase-advisor-test-env/verification
const expected = {
  styles: [], limitations: [], crossDomainLinks: [],
  problems: [{ problemId: 'p1', style: 'scrum', projectKey: 'PAS', issueKey: 'PAS-1', finding: 'f', depth: 'Deep' }],
};
const okParts = () => ({
  readExpected: async () => expected,
  objectChecker: { check: async () => ({ ok: true, checked: 1, missing: [], names: [] }) },
  poller: { poll: async (s) => s.map((x) => ({ scenario: x.id, issueKey: x.issueKey, found: true, source: 'comment' })) },
  graphCheck: async () => ({ status: 'passed', skipped: false, results: [] }),
  comparer: { compare: async () => ({ status: 'compared', results: [], matched: 2, mismatched: 0, skipped: 0 }) },
});
const run = (over) => createVerifyRunner({ ...okParts(), ...over }).verify();

// @doppel:req R106 -- every required check passes, exit status is 0
test('exit 0 when all required checks pass', async () => {
  const r = await run({});
  assert.equal(r.exitStatus, 0);
  assert.equal(r.passed, true);
});

// @doppel:req R106 -- a skipped graph check and an unavailable report are not required
test('skipped graph and unavailable report still give 0', async () => {
  const r = await run({
    graphCheck: async () => ({ status: 'skipped', skipped: true, results: [] }),
    comparer: { compare: async () => ({ status: 'unavailable', results: [], message: 'none' }) },
  });
  assert.equal(r.exitStatus, 0);
  assert.equal(r.report.notes.length, 2);
});

// @doppel:req R106 -- a missing object gives non-zero
test('missing object fails', async () => {
  const r = await run({ objectChecker: { check: async () => ({ ok: false, names: ['issue PAS-9'] }) } });
  assert.equal(r.exitStatus, 1);
});

// @doppel:req R109 -- a poll timeout fails the run
test('poll timeout fails', async () => {
  const r = await run({ poller: { poll: async () => [{ scenario: 'PAS-1', issueKey: 'PAS-1', found: false, reason: 'no output within timeout' }] } });
  assert.equal(r.exitStatus, 1);
  assert.match(r.report.failures[0].detail, /no output within timeout/);
});

// @doppel:req R104 -- a graph relation not visible fails
test('graph not visible fails', async () => {
  const r = await run({ graphCheck: async () => ({ status: 'failed', results: [{ status: 'not visible', type: 'depends on', fromKey: 'A-1', toKey: 'B-2' }] }) });
  assert.equal(r.exitStatus, 1);
});

// @doppel:req R106 -- a report mismatch fails
test('report mismatch fails', async () => {
  const r = await run({ comparer: { compare: async () => ({ status: 'compared', results: [{ result: 'mismatch', problemId: 'p1', check: 'depth' }] }) } });
  assert.equal(r.exitStatus, 1);
});

// @doppel:req R106 -- all failures are collected, none stops the others
test('collects every failure', async () => {
  const r = await run({
    objectChecker: { check: async () => { throw new Error('boom'); } },
    graphCheck: async () => ({ status: 'failed', results: [], reason: 'g' }),
  });
  assert.equal(r.exitStatus, 1);
  assert.deepEqual([...new Set(r.report.failures.map((f) => f.check))].sort(), ['graph', 'objects']);
});
// @doppel:end block=verify-runner
