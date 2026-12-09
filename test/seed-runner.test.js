import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fc from 'fast-check';
import { memorySite, seedingSetup, CONFLUENCE_CONFIG } from './support/seeding-site.js';
import { createSeedRunner } from '../src/seed-runner.js';
import { COMMANDS as RESET } from '../src/reset-tool.js';
import { COMMANDS as JIRA } from '../src/jira-seeder.js';
import { MARKER } from '../src/ledger.js';

// @doppel:begin block=seed-runner req=R101,R102,R105,R111 design=phase-advisor-test-env/seeding
// Whole-site runs (all five styles seeded into an in-memory site) take a fraction of a second each, so the
// properties run 100 times each, the default of this project.
const RUNS = 100;
const STYLES = ['scrum', 'kanban', 'vmodel', 'hybrid', 'adhoc'];
const tmp = mkdtempSync(join(tmpdir(), 'pa-seed-runner-'));
after(() => rmSync(tmp, { recursive: true, force: true }));
const expectedPath = join(tmp, 'expected-results.json');

// The seeding-site helper answers create and link commands. This wrapper adds what seed-runner also
// needs: issue labels, marker searches, transitions and the reset tool's list and delete commands.
function fullSite() {
  const base = memorySite();
  const transitions = [];
  const site = Object.assign(Object.create(base), base, { transitions });
  // Links, page links and status moves live on their issues and pages: they go when those go.
  const dropDangling = () => {
    const keys = new Set(base.issues.map((i) => i.key));
    const ids = new Set(base.pages.map((p) => p.id));
    const keep = (arr, fn) => { for (let i = arr.length - 1; i >= 0; i -= 1) if (!fn(arr[i])) arr.splice(i, 1); };
    keep(base.issueLinks, (l) => keys.has(l.id) && keys.has(l.targetId));
    keep(base.pageLinks, (l) => keys.has(l.issue) && ids.has(l.page));
    keep(transitions, (t) => keys.has(t.split('>')[0]));
  };
  site.run = async (op, flags = {}) => {
    const res = await dispatch(op, flags);
    if (/delete$/.test(op)) dropDangling();
    return res;
  };
  const dispatch = async (op, flags = {}) => {
    if (op === JIRA.issueCreate) {
      const res = await base.run(op, flags);
      base.issues[base.issues.length - 1].labels = String(flags.labels ?? '').split(',').filter(Boolean);
      return res;
    }
    if (op === RESET.issueQuery && /^labels = /.test(flags.jql)) {
      return { data: { issues: base.issues.filter((i) => i.labels?.includes(MARKER)).map((i) => ({ key: i.key })) } };
    }
    if (op === RESET.issueQuery && /^key in \(/.test(flags.jql)) {
      const wanted = [...flags.jql.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
      return { data: { issues: base.issues.filter((i) => wanted.includes(i.key)).map((i) => ({ key: i.key })) } };
    }
    if (op === RESET.projectQuery && !flags.key) {
      return { data: { projects: [...base.projects].map(([key, f]) => ({ key, name: f.name, description: f.description })) } };
    }
    if (op === RESET.spaceList) {
      return { data: { spaces: [...base.spaces].map(([key, name]) => ({ key, name })) } };
    }
    if (op === RESET.issueDelete) {
      const key = flags.args[0];
      const at = base.issues.findIndex((i) => i.key === key);
      if (at < 0) throw Object.assign(new Error('gone'), { operation: op, exitStatus: 1 });
      base.issues.splice(at, 1);
      return { data: {} };
    }
    if (op === RESET.projectDelete) {
      if (!base.projects.delete(flags.idOrKey)) throw Object.assign(new Error('gone'), { operation: op, exitStatus: 1 });
      for (let i = base.issues.length - 1; i >= 0; i -= 1) if (base.issues[i].project === flags.idOrKey) base.issues.splice(i, 1);
      return { data: {} };
    }
    if (op === RESET.spaceDelete) {
      if (!base.spaces.delete(flags.key)) throw Object.assign(new Error('gone'), { operation: op, exitStatus: 1 });
      for (let i = base.pages.length - 1; i >= 0; i -= 1) if (base.pages[i].space === flags.key) base.pages.splice(i, 1);
      return { data: {} };
    }
    if (op === 'jira workitem transition') {
      base.commands.push({ op, flags });
      transitions.push(`${flags.id}>${flags.transitionId}`);
      return { data: {} };
    }
    return base.run(op, flags);
  };
  // Objects of the site that are not ours: never marked, never touched.
  base.projects.set('OTH', { key: 'OTH', name: 'Other project', description: 'not ours' });
  base.issues.push({ key: 'OTH-1', project: 'OTH', summary: 'keep me', labels: ['keep'] });
  base.spaces.set('OTHS', 'Other space');
  base.pages.push({ id: '1', space: 'OTHS', title: 'Other page', body: '' });
  return site;
}

// Everything on the site that a seed or a reset can change, in a stable order.
function snapshot(site) {
  return JSON.stringify({
    projects: [...site.projects.keys()].sort(),
    issues: site.issues.map((i) => `${i.key}|${i.summary}|${(i.labels ?? []).join(',')}`).sort(),
    spaces: [...site.spaces].sort(),
    pages: site.pages.map((p) => `${p.id}|${p.space}|${p.title}`).sort(),
    issueLinks: site.issueLinks.map((l) => `${l.id}>${l.targetId}|${l.type}`).sort(),
    pageLinks: site.pageLinks.map((l) => `${l.issue}>${l.page}`).sort(),
    transitions: [...site.transitions].sort(),
  });
}

async function setup() {
  const ctx = await seedingSetup(fullSite());
  const runner = createSeedRunner({
    adapter: ctx.site, ledger: ctx.ledger, config: CONFLUENCE_CONFIG, scenarios: ctx.scenarios, expectedPath,
  });
  return { ...ctx, runner };
}

// A starting state: styles an earlier run already seeded (possibly none), then the styles to seed now.
const startArb = fc.record({
  prior: fc.subarray(STYLES),
  styles: fc.subarray(STYLES, { minLength: 1 }),
});

async function seedPrior(runner, prior) {
  if (prior.length > 0) assert.equal((await runner.seed({ styles: prior })).ok, true);
}

// Feature: phase-advisor-test-env, Property 1: Seed is idempotent
// Validates: Requirements 5.1
// @doppel:req R105 -- a repeated seed creates nothing and leaves the site and the ledger as they were
test('Feature: phase-advisor-test-env, Property 1: Seed is idempotent', async () => {
  await fc.assert(fc.asyncProperty(startArb, async ({ prior, styles }) => {
    const { site, ledger, runner } = await setup();
    await seedPrior(runner, prior);
    const first = await runner.seed({ styles });
    assert.equal(first.ok, true, JSON.stringify(first.stopped));
    const siteAfterFirst = snapshot(site);
    const countsAfterFirst = JSON.stringify(ledger.counts());
    const commandsBefore = site.commands.length;

    const second = await runner.seed({ styles });
    assert.equal(second.ok, true, JSON.stringify(second.stopped));
    assert.deepEqual(second.created, { projects: 0, issues: 0, spaces: 0, pages: 0, links: 0, transitions: 0 });
    assert.equal(snapshot(site), siteAfterFirst);
    assert.equal(JSON.stringify(ledger.counts()), countsAfterFirst);
    const rewrites = site.commands.slice(commandsBefore).filter((c) => /create|sprint start|sprint complete|labels add|link|update|transition|delete/.test(c.op) && c.op !== JIRA.issueQuery);
    assert.deepEqual(rewrites.map((c) => c.op), []);
  }), { numRuns: RUNS });
});

// Feature: phase-advisor-test-env, Property 2: Every created object carries the marker
// Validates: Requirements 5.2
// @doppel:req R105 -- every project, issue, space and page the run creates carries the PA-TEST marker
test('Feature: phase-advisor-test-env, Property 2: Every created object carries the marker', async () => {
  await fc.assert(fc.asyncProperty(startArb, async ({ prior, styles }) => {
    const { site, runner } = await setup();
    await seedPrior(runner, prior);
    const run = await runner.seed({ styles });
    assert.equal(run.ok, true, JSON.stringify(run.stopped));

    const ours = (x) => !/^OTH/.test(x);
    const projects = [...site.projects].filter(([key]) => ours(key));
    const issues = site.issues.filter((i) => ours(i.key));
    const spaces = [...site.spaces].filter(([key]) => ours(key));
    const pages = site.pages.filter((p) => ours(p.space));
    assert.ok(projects.length > 0 && issues.length > 0 && spaces.length > 0 && pages.length > 0);
    for (const [key, flags] of projects) assert.ok(String(flags.description).includes(MARKER), `project ${key}`);
    for (const i of issues) assert.ok(i.labels.includes(MARKER), `issue ${i.key}`);
    for (const [key, name] of spaces) assert.ok(String(name).startsWith(MARKER), `space ${key}`);
    for (const p of pages) assert.ok(String(p.title).startsWith(MARKER), `page ${p.id}`);
  }), { numRuns: RUNS });
});

// Feature: phase-advisor-test-env, Property 4: Seed then reset restores the site
// Validates: Requirements 5.3
// @doppel:req R105 -- reset after any seed leaves exactly the objects that were there before, and an empty ledger
test('Feature: phase-advisor-test-env, Property 4: Seed then reset restores the site', async () => {
  await fc.assert(fc.asyncProperty(startArb, async ({ prior, styles }) => {
    const { site, ledger, runner } = await setup();
    const before = snapshot(site);
    await seedPrior(runner, prior);
    const run = await runner.seed({ styles });
    assert.equal(run.ok, true, JSON.stringify(run.stopped));
    assert.notEqual(snapshot(site), before);

    const reset = await runner.reset();
    assert.equal(reset.ok, true, JSON.stringify(reset.failed));
    assert.equal(snapshot(site), before);
    assert.deepEqual(Object.values(ledger.counts()), [0, 0, 0, 0, 0]);
  }), { numRuns: RUNS });
});
// @doppel:req R111 -- objects created before a stop are counted in the run result
test('a run stopped by a rejected issue creation still counts the project and issues created before it', async () => {
  const ctx = await seedingSetup(fullSite());
  let creates = 0;
  const adapter = { ...ctx.site, run: async (op, flags) => {
    if (op === JIRA.issueCreate && (creates += 1) > 2) { const e = new Error('x'); e.operation = op; e.exitStatus = 1; throw e; }
    return ctx.site.run(op, flags);
  } };
  const runner = createSeedRunner({ adapter, ledger: ctx.ledger, config: CONFLUENCE_CONFIG, scenarios: ctx.scenarios, expectedPath });
  const run = await runner.seed({ styles: ['kanban'] });
  assert.equal(run.ok, false);
  assert.equal(run.stopped.capability, 'issue creation');
  assert.equal(run.created.projects, 1);
  assert.equal(run.created.issues, 2);
});// @doppel:end block=seed-runner
