import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createJiraSeeder, SeedStopError, COMMANDS } from '../src/jira-seeder.js';
import { createLedger } from '../src/ledger.js';
import { loadScenarios } from '../src/scenario-files.js';

// @doppel:begin block=jira-seeder req=R101,R102,R105,R108,R110,R111 design=phase-advisor-test-env/seeding
// Small recording stub that answers the twg commands the seeder uses.
function stubAdapter({ rejectProjectCreate = false, rejectFields = [], rejectIssueCreateAfter = Infinity, rejectVersions = false, boardSprints = [] } = {}) {
  const calls = [];
  const issues = [];
  let n = 0;
  return {
    calls,
    async run(op, flags = {}) {
      calls.push({ op, flags });
      switch (op) {
        case COMMANDS.whoami: return { data: { accountId: 'acc-1' } };
        case COMMANDS.projectQuery: return { data: [] };
        case COMMANDS.projectCreate:
          if (rejectProjectCreate) { const e = new Error('x'); e.operation = op; e.exitStatus = 1; throw e; }
          return { data: { key: flags.key } };
        case COMMANDS.versionCreate:
          if (rejectVersions) { const e = new Error('x'); e.operation = op; e.exitStatus = 1; throw e; }
          return { data: {} };
        case COMMANDS.boardQuery: return { data: [{ id: 7, name: 'b', type: 'scrum' }] };
        case COMMANDS.sprintQuery: return { sprints: boardSprints };
        case COMMANDS.sprintCreate: return { data: { id: 100 + calls.length } };
        case COMMANDS.issueQuery: return { data: { issues } };
        case COMMANDS.issueUpdate:
          if (rejectFields.some((f) => f in flags)) { const e = new Error('x'); e.operation = op; e.exitStatus = 1; throw e; }
          return { data: {} };
        case COMMANDS.issueCreate: {
          if (n >= rejectIssueCreateAfter) { const e = new Error('x'); e.operation = op; e.exitStatus = 1; throw e; }
          n += 1;
          const key = `${flags.space}-${n}`;
          issues.push({ key, summary: flags.summary });
          return { data: { key } };
        }
        default: return { data: {} };
      }
    },
  };
}

const newLedger = () => createLedger({ path: join(mkdtempSync(join(tmpdir(), 'pa-')), 'l.json'), siteUrl: 'https://x.atlassian.net' });

// @doppel:req R101,R110 -- company-managed for Scrum, team-managed only for Ad hoc, labelled issues
test('scrum is company-managed, adhoc is team-managed, every issue carries PA-TEST', async () => {
  const { styles } = await loadScenarios('test-env/scenarios', { styles: ['scrum', 'adhoc'] });
  const adapter = stubAdapter();
  const seeder = createJiraSeeder({ adapter, ledger: newLedger(), now: () => new Date('2026-01-01T00:00:00Z') });
  const out = await seeder.seedAll([styles.scrum, styles.adhoc]);
  assert.equal(out.ok, true);
  const creates = adapter.calls.filter((c) => c.op === COMMANDS.projectCreate);
  assert.match(creates[0].flags.projectTemplateKey, /scrum-classic/);
  assert.match(creates[1].flags.projectTemplateKey, /agility/);
  const issueCreates = adapter.calls.filter((c) => c.op === COMMANDS.issueCreate);
  assert.equal(issueCreates.length, styles.scrum.issues.length + styles.adhoc.issues.length);
  assert.ok(issueCreates.every((c) => c.flags.labels === 'PA-TEST'));
});

// @doppel:req R105 -- a second run creates nothing
test('a second run creates no project, sprint or issue', async () => {
  const { styles } = await loadScenarios('test-env/scenarios', { styles: ['scrum'] });
  const adapter = stubAdapter();
  const ledger = newLedger();
  const seeder = createJiraSeeder({ adapter, ledger });
  await seeder.seedStyle(styles.scrum);
  const before = adapter.calls.length;
  const again = await seeder.seedStyle(styles.scrum);
  assert.equal(again.created.issues + again.created.projects + again.created.sprints, 0);
  assert.equal(adapter.calls.slice(before).filter((c) => /create|start|complete/.test(c.op)).length, 0);
});

// @doppel:req R101,R111 -- sprints are adopted by name, issues go in by numeric id while open, a refusal is a limitation
test('existing sprints are adopted, assignment uses the sprint id and a refusal does not stop', async () => {
  const { styles } = await loadScenarios('test-env/scenarios', { styles: ['scrum'] });
  const names = styles.scrum.board.sprints;
  const boardSprints = [
    { id: 900, name: names[0].name, state: 'active' },
    { id: 901, name: names[0].name, state: 'active' }, // duplicate name: lowest id wins
    { id: 902, name: names[1].name, state: 'future' },
  ];
  const adapter = stubAdapter({ boardSprints });
  const out = await createJiraSeeder({ adapter, ledger: newLedger(), now: () => new Date('2026-01-01T00:00:00Z') }).seedAll([styles.scrum]);
  assert.equal(out.ok, true);
  assert.equal(adapter.calls.filter((c) => c.op === COMMANDS.sprintCreate).length, 1, 'only the missing sprint is created');
  const assigns = adapter.calls.filter((c) => c.op === COMMANDS.issueUpdate && c.flags.sprint !== undefined);
  assert.ok(assigns.length > 0 && assigns.every((c) => /^\d+$/.test(c.flags.sprint)));
  assert.deepEqual(adapter.calls.filter((c) => c.op === COMMANDS.sprintComplete).map((c) => c.flags.id), [900]);
  assert.ok(adapter.calls.filter((c) => c.op === COMMANDS.sprintStart).every((c) => c.flags.id !== 900));

  const refusing = stubAdapter({ boardSprints, rejectFields: ['sprint'] });
  const bad = await createJiraSeeder({ adapter: refusing, ledger: newLedger() }).seedAll([styles.scrum]);
  assert.equal(bad.ok, true);
  assert.ok(bad.results[0].limitations.some((l) => /rejected assigning/.test(l)));
});

// @doppel:req R111 -- a rejected project names the capability and the project
test('a rejected project creation stops and names capability and project', async () => {
  const { styles } = await loadScenarios('test-env/scenarios', { styles: ['kanban'] });
  const seeder = createJiraSeeder({ adapter: stubAdapter({ rejectProjectCreate: true }), ledger: newLedger() });
  const out = await seeder.seedAll([styles.kanban]);
  assert.equal(out.ok, false);
  assert.equal(out.stopped.capability, 'team-managed project creation');
  assert.equal(out.stopped.project, 'PAK');
  assert.ok(new SeedStopError('c', 'p') instanceof Error);
});

// @doppel:req R108 -- a fallback issue type replaces a missing admin type
test('fallback issue types from preflight are used', async () => {
  const { styles } = await loadScenarios('test-env/scenarios', { styles: ['vmodel'] });
  const adapter = stubAdapter();
  const seeder = createJiraSeeder({ adapter, ledger: newLedger(), fallbacks: { issueTypes: { Requirement: 'Story', 'Test Case': 'Bug', 'Safety Goal': 'Story', 'Change Request': 'Task' } } });
  await seeder.seedStyle(styles.vmodel);
  const types = new Set(adapter.calls.filter((c) => c.op === COMMANDS.issueCreate).map((c) => c.flags.type));
  assert.ok(!types.has('Requirement') && !types.has('Test Case'));
});

// @doppel:req R101,R111 -- a rejected issue field is a limitation, the run goes on
test('a field the site rejects becomes a limitation and seeding continues', async () => {
  const { styles } = await loadScenarios('test-env/scenarios', { styles: ['kanban'] });
  const ledger = newLedger();
  const adapter = stubAdapter({ rejectFields: ['fixVersions', 'components', 'storyPoints'] });
  const out = await createJiraSeeder({ adapter, ledger }).seedAll([styles.kanban]);
  assert.equal(out.ok, true);
  assert.equal(out.results[0].created.issues, styles.kanban.issues.length);
  assert.ok(out.results[0].limitations.some((l) => l.startsWith('PAK:') && /fix versions/.test(l)));
  assert.ok(ledger.limitations.some((l) => /components/.test(l)));
});

// @doppel:req R110 -- an adopted issue without the label gets it added
test('an issue recorded in the ledger without the PA-TEST label is repaired', async () => {
  const { styles } = await loadScenarios('test-env/scenarios', { styles: ['kanban'] });
  const ledger = newLedger();
  ledger.record('projects', 'PAK', 'PAK');
  const first = styles.kanban.issues[0];
  ledger.record('issues', first.ref, 'PAK-1');
  const adapter = stubAdapter();
  await createJiraSeeder({ adapter, ledger }).seedStyle({ ...styles.kanban, issues: [first], board: undefined });
  const repair = adapter.calls.find((c) => c.op === COMMANDS.issueUpdate && c.flags.addLabels === 'PA-TEST');
  assert.equal(repair?.flags.id, 'PAK-1');
});

// @doppel:req R111 -- a stop in issue creation still reports what was created before it
test('a stop returns the partial summary with the created project', async () => {
  const { styles } = await loadScenarios('test-env/scenarios', { styles: ['kanban'] });
  const out = await createJiraSeeder({ adapter: stubAdapter({ rejectIssueCreateAfter: 1 }), ledger: newLedger() }).seedAll([styles.kanban]);
  assert.equal(out.ok, false);
  assert.equal(out.partial.created.projects, 1);
  assert.equal(out.partial.created.issues, 1);
  assert.equal(Object.keys(out.partial.issueKeys).length, 1);
});

// @doppel:req R101,R111 -- a version the site refuses (already there) does not stop the run
test('a rejected version creation is a limitation and seeding continues', async () => {
  const { styles } = await loadScenarios('test-env/scenarios', { styles: ['kanban'] });
  const out = await createJiraSeeder({ adapter: stubAdapter({ rejectVersions: true }), ledger: newLedger() }).seedAll([styles.kanban]);
  assert.equal(out.ok, true);
  assert.ok(out.results[0].limitations.some((l) => /PAK: could not create version/.test(l)));
});
// @doppel:end block=jira-seeder
