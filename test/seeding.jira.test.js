import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMMANDS } from '../src/jira-seeder.js';
import { memorySite, seedingSetup, WRITE_OPS } from './support/seeding-site.js';

// @doppel:begin block=jira-seeder req=R101,R102,R105,R108,R110,R111 design=phase-advisor-test-env/seeding
// @doppel:req R101 -- each of the five styles gets its own project with the right managed type and board setup
test('each style project is created with its key, template and sprints', async () => {
  const { site, jira, all } = await seedingSetup();
  const out = await jira.seedAll(all);
  assert.equal(out.ok, true);
  assert.deepEqual([...site.projects.keys()].sort(), ['PAA', 'PAH', 'PAK', 'PAS', 'PAV']);
  for (const s of all) {
    const flags = site.projects.get(s.projectKey);
    assert.equal(flags.name, s.projectName);
    assert.match(flags.description, /PA-TEST/);
    // Team-managed (agility template) only for Kanban and Ad hoc.
    assert.equal(/agility/.test(flags.projectTemplateKey), s.projectType === 'team', s.style);
    assert.equal(s.projectType === 'team', ['kanban', 'adhoc'].includes(s.style), s.style);
    const wantSprints = s.board?.sprints?.length ?? 0;
    const sprints = site.commands.filter((c) => c.op === COMMANDS.sprintCreate && c.flags.name && (s.board?.sprints ?? []).some((x) => x.name === c.flags.name));
    assert.equal(sprints.length, wantSprints, s.style);
  }
  assert.ok(site.commands.filter((c) => c.op === COMMANDS.sprintStart).length >= 1);
  assert.ok(site.issues.length === all.reduce((n, s) => n + s.issues.length, 0));
});

// @doppel:req R111 -- a site that rejects a project type stops the run with capability and project in the message
test('capability-missing message names the managed type and project for every style', async () => {
  for (const [style, key, managed] of [['scrum', 'PAS', 'company-managed'], ['vmodel', 'PAV', 'company-managed'], ['hybrid', 'PAH', 'company-managed'], ['kanban', 'PAK', 'team-managed'], ['adhoc', 'PAA', 'team-managed']]) {
    const { jira, scenarios } = await seedingSetup(memorySite({ rejectProjectCreate: [key] }));
    const out = await jira.seedAll([scenarios.styles[style]]);
    assert.equal(out.ok, false, style);
    assert.equal(out.stopped.message, `site rejected ${managed} project creation for project ${key}; stopping`);
  }
});

// @doppel:req R111 -- a rejected issue creation stops after the project and names the capability
test('a rejected issue creation stops the run and names the project', async () => {
  const { jira, scenarios } = await seedingSetup(memorySite({ rejectIssueCreate: true }));
  const out = await jira.seedAll([scenarios.styles.scrum, scenarios.styles.kanban]);
  assert.equal(out.ok, false);
  assert.equal(out.stopped.capability, 'issue creation');
  assert.equal(out.stopped.project, 'PAS');
});

// @doppel:req R105 -- a second run over all five styles sends no write command
test('a second run over all five styles creates zero Jira objects', async () => {
  const { site, jira, all } = await seedingSetup();
  await jira.seedAll(all);
  const before = site.commands.length;
  const again = await jira.seedAll(all);
  assert.equal(again.ok, true);
  for (const r of again.results) assert.equal(Object.values(r.created).reduce((a, b) => a + b, 0), 0, r.style);
  assert.equal(site.commands.slice(before).filter((c) => WRITE_OPS.test(c.op)).length, 0);
});
// @doppel:end block=jira-seeder
