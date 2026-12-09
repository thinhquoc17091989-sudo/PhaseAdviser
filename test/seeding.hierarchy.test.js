import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createJiraSeeder, COMMANDS, traceLinkFor } from '../src/jira-seeder.js';
import { createLinkSeeder } from '../src/link-seeder.js';
import { planChanges, buildDesiredState } from '../src/scenario-planner.js';
import { createLedger } from '../src/ledger.js';
import { loadScenarios } from '../src/scenario-files.js';

// @doppel:begin block=jira-seeder req=R101,R102,R105,R108,R110,R111 design=phase-advisor-test-env/seeding
const TYPES = [
  ['Task', 0], ['Bug', 0], ['Story', 0], ['Requirement', 0], ['Safety Goal', 0], ['Test Case', 0],
  ['Change request', 0], ['Epic', 1], ['Sub-task', -1],
].map(([name, hierarchyLevel]) => ({ name, hierarchyLevel, subtask: name === 'Sub-task' }));

function site(types = TYPES) {
  const calls = [];
  let n = 0;
  return {
    calls,
    async run(op, flags = {}) {
      calls.push({ op, flags });
      switch (op) {
        case COMMANDS.whoami: return { data: { accountId: 'acc-1' } };
        case COMMANDS.projectQuery: return { data: [] };
        case 'jira workitem types query': return { data: types };
        case COMMANDS.issueQuery: return { data: { issues: [] } };
        case COMMANDS.issueCreate: n += 1; return { data: { key: `${flags.space}-${n}` } };
        default: return { data: {} };
      }
    },
  };
}
const newLedger = () => createLedger({ path: join(mkdtempSync(join(tmpdir(), 'pa-')), 'l.json'), siteUrl: 'https://x.atlassian.net' });

// @doppel:req R108 -- the project's own spelling is used, and the fallback is chosen per project
test('a wanted type that exists in the project is created with the project spelling', async () => {
  const { styles } = await loadScenarios('test-env/scenarios', { styles: ['vmodel'] });
  const adapter = site();
  await createJiraSeeder({ adapter, ledger: newLedger() }).seedStyle(styles.vmodel);
  const types = new Set(adapter.calls.filter((c) => c.op === COMMANDS.issueCreate).map((c) => c.flags.type));
  assert.ok(types.has('Change request') && !types.has('Change Request'));
  assert.ok(types.has('Requirement') && types.has('Safety Goal') && types.has('Test Case'));
});

// @doppel:req R108,R111 -- a type the project lacks falls back, and a missing fallback falls back to Task, with a limitation
test('missing types use the fallback, then Task, and are recorded as limitations', async () => {
  const { styles } = await loadScenarios('test-env/scenarios', { styles: ['vmodel'] });
  const adapter = site(TYPES.filter((t) => !['Requirement', 'Test Case', 'Story'].includes(t.name)));
  const out = await createJiraSeeder({ adapter, ledger: newLedger() }).seedStyle(styles.vmodel);
  const byType = (t) => adapter.calls.filter((c) => c.op === COMMANDS.issueCreate && c.flags.type === t).length;
  assert.equal(byType('Requirement'), 0);
  assert.equal(byType('Test Case'), 0);
  assert.ok(byType('Task') >= 1); // Story is missing too, so Requirement and Test Case end on Task
  assert.ok(out.limitations.some((l) => l.startsWith('PAV:') && l.includes('"Requirement"') && l.includes('Task')));
});

// @doppel:req R102 -- same-level and lower parents become trace links; real parents stay
test('a parent on the same or a lower level is dropped and a trace link is recorded', async () => {
  const { styles, shared } = await loadScenarios('test-env/scenarios', { styles: ['vmodel'] });
  const ledger = newLedger();
  const adapter = site();
  const out = await createJiraSeeder({ adapter, ledger }).seedStyle(styles.vmodel);
  const creates = adapter.calls.filter((c) => c.op === COMMANDS.issueCreate);
  const flagsOf = (ref) => creates.find((c) => c.flags.summary === styles.vmodel.issues.find((i) => i.ref === ref).summary).flags;
  assert.equal(flagsOf('pav-req-1').parent, undefined); // Requirement under Safety Goal: same level
  assert.equal(flagsOf('pav-story-1').parent, undefined); // Story under Requirement: same level
  assert.equal(flagsOf('pav-sub-1').parent, out.issueKeys['pav-story-1']); // Sub-task under standard: real parent
  const entries = ledger.listMarkedIds().links.filter((l) => l.kind === 'parent-fallback');
  assert.deepEqual(entries.find((l) => l.child === 'pav-req-1'), { kind: 'parent-fallback', child: 'pav-req-1', parent: 'pav-sg-1', linkType: 'derived from' });
  assert.equal(entries.find((l) => l.child === 'pav-story-1').linkType, 'implements');
  assert.ok(out.limitations.some((l) => l.includes('pav-req-1') && l.includes('pav-sg-1') && l.includes('derived from')));

  // The link seeder makes the trace link (with the preflight fallback type) and never tries the parent.
  const links = createLinkSeeder({ adapter, ledger, fallbacks: { linkTypes: { 'derived from': 'Relates' } } });
  const res = await links.seed({ shared, styles: { vmodel: styles.vmodel } });
  assert.equal(res.skipped.filter((s) => s.startsWith('parent link')).length, 0);
  const parentUpdates = adapter.calls.filter((c) => c.op === 'jira workitem update' && c.flags.parent);
  assert.deepEqual(parentUpdates.map((c) => c.flags.id), [out.issueKeys['pav-sub-1']]);
  const traces = adapter.calls.filter((c) => c.op === 'link' && c.flags.id === out.issueKeys['pav-req-1']);
  assert.ok(traces.some((c) => c.flags.targetId[0] === out.issueKeys['pav-sg-1'] && c.flags.linkTypeId === 'Relates'));
  assert.ok(ledger.hasLink({ kind: 'issue-link', type: 'implements', from: 'pav-story-1', to: 'pav-req-1' }));

  // The planner no longer plans the impossible parent link.
  const desired = buildDesiredState({ shared, styles: { vmodel: styles.vmodel } });
  const changes = planChanges(desired, ledger);
  assert.equal(changes.find((c) => c.ref === 'parent:pav-req-1->pav-sg-1').action, 'skip');
  assert.equal(changes.find((c) => c.ref === 'parent:pav-sub-1->pav-story-1').action, 'create');
});

// @doppel:req R102,R104 -- issues already in the ledger (a rerun) also get the trace-link fallback, never a parent retry
test('a rerun over known issues records the fallback and the link seeder skips the parent', async () => {
  const { styles, shared } = await loadScenarios('test-env/scenarios', { styles: ['vmodel'] });
  const ledger = newLedger();
  styles.vmodel.issues.forEach((i, n) => ledger.record('issues', i.ref, `PAV-${n + 1}`));
  const adapter = site();
  await createJiraSeeder({ adapter, ledger }).seedStyle(styles.vmodel);
  assert.equal(adapter.calls.filter((c) => c.op === COMMANDS.issueCreate).length, 0);
  assert.ok(ledger.listMarkedIds().links.some((l) => l.kind === 'parent-fallback' && l.child === 'pav-req-1'));
  await createLinkSeeder({ adapter, ledger }).seed({ shared, styles: { vmodel: styles.vmodel } });
  const parentUpdates = adapter.calls.filter((c) => c.op === 'jira workitem update' && c.flags.parent);
  assert.equal(parentUpdates.length, 1); // only the Sub-task
});
// @doppel:req R102 -- the trace link type follows the scenario's type names
test('trace link types: derived from, implements, else Relates', () => {
  assert.equal(traceLinkFor('Requirement', 'Safety Goal'), 'derived from');
  assert.equal(traceLinkFor('Story', 'Requirement'), 'implements');
  assert.equal(traceLinkFor('Epic', 'Requirement'), 'implements');
  assert.equal(traceLinkFor('Task', 'Task'), 'Relates');
});
// @doppel:end block=jira-seeder
