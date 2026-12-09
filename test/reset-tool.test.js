import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fc from 'fast-check';
import { createLedger, MARKER } from '../src/ledger.js';
import { createResetTool, COMMANDS } from '../src/reset-tool.js';

const SITE = 'https://one-atlas-ibep.atlassian.net';

// @doppel:begin block=reset-tool req=R105,R111 design=phase-advisor-test-env/seeding

// In-memory site that answers the command paths reset-tool uses. Local to this file.
function createStubSite({ issues = [], projects = [], spaces = [], failOn = new Set() } = {}) {
  const site = {
    issues: new Map(issues.map((i) => [i.key, i])),
    projects: new Map(projects.map((p) => [p.key, p])),
    spaces: new Map(spaces.map((s) => [s.key, s])),
    failOn,
    calls: [],
    deletes: [],
  };
  const fail = (op, id) => Object.assign(new Error(`${op} failed`), { operation: op, exitStatus: 1, id });
  site.adapter = {
    async run(op, flags = {}) {
      site.calls.push({ op, flags });
      switch (op) {
        case COMMANDS.issueQuery: {
          const jql = String(flags.jql);
          const label = /^labels = "(.*)"$/.exec(jql);
          if (label) {
            return { data: { issues: [...site.issues.values()].filter((i) => i.labels.includes(label[1])) } };
          }
          const keys = /^key in \((.*)\)$/.exec(jql);
          if (keys) {
            const wanted = [...keys[1].matchAll(/"([^"]*)"/g)].map((m) => m[1]);
            return { data: { issues: wanted.filter((k) => site.issues.has(k)).map((k) => site.issues.get(k)) } };
          }
          throw new Error(`stub: unexpected jql ${jql}`);
        }
        case COMMANDS.issueDelete: {
          const id = flags.args[0];
          if (site.failOn.has(id)) throw fail(op, id);
          if (!site.issues.delete(id)) throw fail(op, id);
          site.deletes.push({ kind: 'issues', id });
          return { data: {} };
        }
        case COMMANDS.projectQuery:
          return { data: { projects: [...site.projects.values()] } };
        case COMMANDS.projectDelete: {
          const id = flags.idOrKey;
          if (site.failOn.has(id)) throw fail(op, id);
          if (!site.projects.delete(id)) throw fail(op, id);
          site.deletes.push({ kind: 'projects', id });
          return { data: {} };
        }
        case COMMANDS.spaceList:
          return { data: { spaces: [...site.spaces.values()] } };
        case COMMANDS.spaceDelete: {
          const id = flags.key;
          if (site.failOn.has(id)) throw fail(op, id);
          if (!site.spaces.delete(id)) throw fail(op, id);
          site.deletes.push({ kind: 'spaces', id });
          return { data: {} };
        }
        default:
          throw new Error(`stub: unexpected command ${op}`);
      }
    },
  };
  return site;
}

async function withLedger(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pa-reset-'));
  try {
    return await fn(createLedger({ path: join(dir, 'ledger.json'), siteUrl: SITE }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const count = fc.integer({ min: 0, max: 6 });
const siteArb = fc.record({
  markedIssues: count, otherIssues: count,
  markedProjects: count, otherProjects: count,
  markedSpaces: count, otherSpaces: count,
  ledgerMask: fc.array(fc.boolean(), { minLength: 20, maxLength: 20 }),
});

function build(p) {
  const issues = [];
  const projects = [];
  const spaces = [];
  for (let n = 0; n < p.markedIssues; n++) issues.push({ key: `PAS-${n + 1}`, labels: [MARKER, 'x'] });
  for (let n = 0; n < p.otherIssues; n++) issues.push({ key: `REAL-${n + 1}`, labels: ['x'] });
  for (let n = 0; n < p.markedProjects; n++) projects.push({ key: `PM${n}`, name: `${MARKER} project ${n}` });
  for (let n = 0; n < p.otherProjects; n++) projects.push({ key: `RP${n}`, name: `Real project ${n}` });
  for (let n = 0; n < p.markedSpaces; n++) spaces.push({ key: `SM${n}`, name: `${MARKER} space ${n}` });
  for (let n = 0; n < p.otherSpaces; n++) spaces.push({ key: `RS${n}`, name: `Real space ${n}` });
  return { issues, projects, spaces };
}

// @doppel:req R105 -- Property 3: reset removes only marked objects
test('Feature: phase-advisor-test-env, Property 3: Reset removes only marked objects', async () => {
  await fc.assert(
    fc.asyncProperty(siteArb, async (p) => {
      const data = build(p);
      const site = createStubSite(data);
      await withLedger(async (ledger) => {
        // Ledger holds a random subset of the marked ids; unmarked ids are never recorded.
        let m = 0;
        for (const i of data.issues.filter((x) => x.labels.includes(MARKER))) if (p.ledgerMask[m++ % 20]) ledger.record('issues', i.key, i.key);
        for (const x of data.projects.filter((y) => y.name.startsWith(MARKER))) if (p.ledgerMask[m++ % 20]) ledger.record('projects', x.key, x.key);
        for (const x of data.spaces.filter((y) => y.name.startsWith(MARKER))) if (p.ledgerMask[m++ % 20]) ledger.record('spaces', x.key, x.key);

        const result = await createResetTool({ adapter: site.adapter, ledger }).reset();

        assert.equal(result.ok, true);
        assert.deepEqual([...site.issues.keys()].sort(), data.issues.filter((i) => !i.labels.includes(MARKER)).map((i) => i.key).sort());
        assert.deepEqual([...site.projects.keys()].sort(), data.projects.filter((x) => !x.name.startsWith(MARKER)).map((x) => x.key).sort());
        assert.deepEqual([...site.spaces.keys()].sort(), data.spaces.filter((x) => !x.name.startsWith(MARKER)).map((x) => x.key).sort());
        assert.deepEqual(ledger.counts(), { projects: 0, spaces: 0, issues: 0, pages: 0, links: 0 });
        // Projects and spaces last: no issue delete after the first project or space delete.
        const firstContainer = site.deletes.findIndex((d) => d.kind !== 'issues');
        if (firstContainer >= 0) assert.ok(site.deletes.slice(firstContainer).every((d) => d.kind !== 'issues'));
      });
    }),
    { numRuns: 100 },
  );
});

// @doppel:req R105 -- a failed delete keeps the ledger; a repeat finishes the reset
test('a failed delete keeps the ledger and a repeated reset succeeds', async () => {
  const site = createStubSite({
    issues: [{ key: 'PAS-1', labels: [MARKER] }, { key: 'PAS-2', labels: [MARKER] }, { key: 'REAL-1', labels: [] }],
    projects: [{ key: 'PAS', name: `${MARKER} Scrum` }],
    spaces: [{ key: 'PAD', name: `${MARKER} Domain` }],
    failOn: new Set(['PAS-2']),
  });
  await withLedger(async (ledger) => {
    ledger.record('issues', 'PAS-1', 'PAS-1');
    ledger.record('issues', 'PAS-2', 'PAS-2');
    ledger.record('projects', 'PAS', 'PAS');
    ledger.record('spaces', 'PAD', 'PAD');
    const tool = createResetTool({ adapter: site.adapter, ledger });

    const first = await tool.reset();
    assert.equal(first.ok, false);
    assert.equal(first.failed.length, 1);
    assert.equal(first.failed[0].id, 'PAS-2');
    assert.equal(first.failed[0].exitStatus, 1);
    assert.ok(existsSync(ledger.path), 'ledger file is kept');
    assert.equal(ledger.counts().issues, 2);
    assert.ok(site.issues.has('PAS-2'));

    site.failOn.clear();
    const second = await tool.reset();
    assert.equal(second.ok, true);
    assert.deepEqual([...site.issues.keys()], ['REAL-1']);
    assert.equal(site.projects.size, 0);
    assert.equal(site.spaces.size, 0);
    assert.equal(existsSync(ledger.path), false);
    assert.equal(ledger.counts().issues, 0);
  });
});

// @doppel:req R111 -- --recreate seeds again only after a complete reset
test('recreate runs the seed function only after a complete reset', async () => {
  const site = createStubSite({ issues: [{ key: 'PAS-1', labels: [MARKER] }], failOn: new Set(['PAS-1']) });
  await withLedger(async (ledger) => {
    let seeded = 0;
    const tool = createResetTool({ adapter: site.adapter, ledger });
    const failed = await tool.reset({ recreate: true, seed: async () => { seeded++; } });
    assert.equal(failed.recreated, false);
    assert.equal(seeded, 0);
    site.failOn.clear();
    const done = await tool.reset({ recreate: true, seed: async () => { seeded++; } });
    assert.equal(done.recreated, true);
    assert.equal(seeded, 1);
  });
});
// @doppel:end block=reset-tool
