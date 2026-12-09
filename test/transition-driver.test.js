import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTransitionDriver } from '../src/transition-driver.js';
import { createLedger } from '../src/ledger.js';

// @doppel:begin block=transition-driver req=R102,R109,R111 design=phase-advisor-test-env/seeding
// Local in-memory stub answering the real command path `jira workitem transition`. It keeps a changelog
// of status items per issue; `rejectResolution` makes a transition that carries a resolution field fail.
function setup({ rejectResolution = false } = {}) {
  const ledger = createLedger({ path: join(mkdtempSync(join(tmpdir(), 'td-')), 'l.json'), siteUrl: 'https://x.atlassian.net' });
  const calls = [];
  const changelog = {};
  const status = {};
  const adapter = {
    run: async (op, flags) => {
      if (op !== 'jira workitem transition') throw Object.assign(new Error('unknown command'), { operation: op, exitStatus: 2 });
      calls.push({ op, flags });
      if (rejectResolution && flags.field?.some((f) => f.startsWith('resolution='))) {
        throw Object.assign(new Error('rejected'), { operation: op, exitStatus: 1 });
      }
      const from = status[flags.id] ?? null;
      (changelog[flags.id] ??= []).push({ field: 'status', from, to: flags.transitionId });
      status[flags.id] = flags.transitionId;
      return {};
    },
  };
  return { ledger, calls, changelog, driver: createTransitionDriver({ adapter, ledger }) };
}

// @doppel:req R102 -- backward move and skipped phase show as status items in order
test('changelog shows status items in order for a backward move and a skipped phase', async () => {
  const { driver, changelog } = setup();
  const transitions = [
    { ref: 'back', statusPath: ['Implementation', 'Verification', 'Implementation'] },
    { ref: 'skip', statusPath: ['Requirements', 'Verification'] },
  ];
  const summary = await driver.driveStatusPaths(transitions, { back: 'PAV-1', skip: 'PAV-2' });
  assert.deepEqual(changelog['PAV-1'].map((i) => i.to), ['Verification', 'Implementation']);
  assert.deepEqual(changelog['PAV-2'].map((i) => i.to), ['Verification']);
  assert.equal(summary.done, 3);
  assert.equal(summary.ok, true);
});

// @doppel:req R102,R111 -- values that cannot be back-dated become limitations, only for driven issues
test('records limitations for aging and carry-over of driven issues only', async () => {
  const { driver, ledger } = setup();
  const problems = [
    { problemId: 'aging-1', issueRef: 'a', limitation: 'created date cannot be back-dated' },
    { problemId: 'carry-1', issueRef: 'b', limitation: 'sprint close date cannot be back-dated' },
    { problemId: 'other-1', issueRef: 'c', limitation: 'not driven here' },
  ];
  const summary = await driver.driveStatusPaths(
    [{ ref: 'a', statusPath: ['To Do', 'In Progress'] }, { ref: 'b', statusPath: ['To Do', 'In Progress'] }],
    { a: 'PAS-1', b: 'PAS-2' },
    problems,
  );
  assert.deepEqual(summary.limitations, [
    'aging-1: created date cannot be back-dated',
    'carry-1: sprint close date cannot be back-dated',
  ]);
  assert.deepEqual(ledger.limitations, summary.limitations);
});

// @doppel:req R102 -- resolution rides on the last transition; a rejection falls back to a plain move plus a limitation
test('resolution fallback records a limitation and still makes the move', async () => {
  const ok = setup();
  await ok.driver.driveStatusPaths([{ ref: 'r', statusPath: ['Open', 'Done'], resolution: 'Done' }], { r: 'PAK-1' });
  assert.deepEqual(ok.calls[0].flags.field, ['resolution={"name":"Done"}']);
  assert.equal(ok.ledger.limitations.length, 0);

  const bad = setup({ rejectResolution: true });
  const summary = await bad.driver.driveStatusPaths([{ ref: 'r', statusPath: ['Open', 'Done'], resolution: 'Done' }], { r: 'PAK-1' });
  assert.equal(bad.calls.length, 2);
  assert.equal(bad.calls[1].flags.field, undefined);
  assert.equal(bad.changelog['PAK-1'].at(-1).to, 'Done');
  assert.equal(summary.limitations.length, 1);
  assert.match(summary.limitations[0], /PAK-1: the project workflow rejected setting resolution "Done" before done/);
  assert.equal(summary.ok, true);
});

// @doppel:req R111 -- done steps are skipped on a rerun through the ledger
test('a rerun skips transitions already recorded in the ledger', async () => {
  const { driver, calls } = setup();
  const transitions = [{ ref: 'x', statusPath: ['A', 'B', 'C'] }];
  const first = await driver.driveStatusPaths(transitions, { x: 'PAH-1' });
  assert.equal(first.done, 2);
  const n = calls.length;
  const second = await driver.driveStatusPaths(transitions, { x: 'PAH-1' });
  assert.equal(second.done, 0);
  assert.equal(second.skipped, 2);
  assert.equal(calls.length, n);
});

// @doppel:req R111 -- a ledger entry never stands in for the real status: a one-step path is still driven
test('a stale ledger step does not stop a one-step issue from being moved', async () => {
  const { ledger, changelog } = setup();
  const status = { 'PAV-7': 'Requirements' };
  const adapter = {
    run: async (op, flags) => {
      if (op === 'jira workitem get') return { data: { key: flags.id, fields: { status: { name: status[flags.id] } } } };
      (changelog[flags.id] ??= []).push({ to: flags.transitionId });
      status[flags.id] = flags.transitionId;
      return {};
    },
  };
  const driver = createTransitionDriver({ adapter, ledger });
  // recorded by an earlier run, but the issue never left Requirements
  ledger.recordTransition({ kind: 'status', ref: 'r', key: 'PAV-7', index: 1, from: 'Requirements', to: 'Design' });
  const entry = [{ ref: 'r', statusPath: ['Requirements', 'Design'] }];
  const first = await driver.driveStatusPaths(entry, { r: 'PAV-7' });
  assert.equal(first.done, 1);
  assert.deepEqual(changelog['PAV-7'].map((i) => i.to), ['Design']);
  const again = await driver.driveStatusPaths(entry, { r: 'PAV-7' });
  assert.equal(again.done, 0);
  assert.equal(again.skipped, 1);
  assert.equal(changelog['PAV-7'].length, 1);
  // a one-entry path has no step and stays put
  const none = await driver.driveStatusPaths([{ ref: 'q', statusPath: ['Requirements'] }], { q: 'PAV-1' });
  assert.equal(none.done + none.skipped, 0);
});

// @doppel:req R109 -- a trigger transition happens once per run id
test('triggers fire once per run id and again for a new run id', async () => {
  const { driver, calls } = setup();
  const triggers = [{ ref: 't', toStatus: 'In Review' }];
  const first = await driver.trigger({ triggers, issueKeys: { t: 'PAS-9' }, runId: 'run-1' });
  assert.equal(first.ok, true);
  const again = await driver.trigger({ triggers, issueKeys: { t: 'PAS-9' }, runId: 'run-1' });
  assert.equal(again.results[0].skipped, true);
  assert.equal(calls.length, 1);
  await driver.trigger({ triggers, issueKeys: { t: 'PAS-9' }, runId: 'run-2' });
  assert.equal(calls.length, 2);
});
// @doppel:end block=transition-driver
