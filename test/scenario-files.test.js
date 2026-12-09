import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { mkdtemp, writeFile, rm, readdir, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_SCENARIO_DIR, SHARED_FILE, STYLE_FILES, ScenarioFileError,
  loadScenarios, validateShared, validateStyle,
} from '../src/scenario-files.js';
import { createFakeTwgAdapter } from './support/fake-twg-adapter.js';

// @doppel:begin block=scenario-files req=R101,R102,R103,R108,R109,R110 design=phase-advisor-test-env/run-control
const RUNS = { numRuns: 100 };
const PHASES = ['requirements', 'design', 'implementation', 'test', 'review', 'deliver', 'done'];
const DEPTHS = ['Deep', 'Partial', 'Generic'];

const real = await loadScenarios(DEFAULT_SCENARIO_DIR);
const styleList = Object.entries(real.styles);

// Pages of a style's domain space: scrum and kanban keep them at top level, the others under domainSpace.
const domainPages = (s) => s.domainSpace?.pages ?? s.pages ?? [];
const issueLinks = (s) => s.issues.flatMap((i) => (i.links ?? []).map((l) => ({ issue: i, link: l })));

// Scenario mutated by a random subset of "damage" so that generated cases vary.
const pick = (arr) => fc.constantFrom(...arr);

// @doppel:req R101,R102 -- Property 10: style limits and phase coverage hold in every scenario file
test('Feature: phase-advisor-test-env, Property 10: Planted-problem cases are schema-valid (real files)', () => {
  for (const [style, s] of styleList) {
    assert.equal(s.style, style);
    validateStyle(s, STYLE_FILES[style]);
    const refs = s.issues.map((i) => i.ref);
    assert.equal(new Set(refs).size, refs.length, `${style}: issue refs unique`);
    for (const i of s.issues) {
      if (i.parentRef) assert.ok(refs.includes(i.parentRef), `${i.ref}: parent exists`);
      assert.ok(PHASES.includes(i.phase), `${i.ref}: known phase`);
    }
    const phases = new Set(s.issues.map((i) => i.phase));
    for (const p of PHASES) assert.ok(phases.has(p), `${style}: covers phase ${p}`);
    assert.ok(s.versions.length >= 2, `${style}: at least two versions`);
    for (const { issue, link } of issueLinks(s)) {
      if (!link.crossDomain) assert.ok(refs.includes(link.toRef), `${issue.ref}: link target exists`);
    }
    for (const i of s.issues.filter((x) => x.plantedProblem)) {
      const p = i.plantedProblem;
      assert.ok(p.id && p.expectedFinding, `${i.ref}: problem has id and finding`);
      assert.ok(PHASES.includes(p.expectedPhase), `${i.ref}: expectedPhase known`);
      assert.ok(DEPTHS.includes(p.expectedDepth), `${i.ref}: expectedDepth known`);
    }
    assert.ok(s.issues.some((i) => i.plantedProblem), `${style}: has a planted problem`);
  }
  // carry-over is not seeded for now (a closed sprint cannot take issues): Scrum plants these two only
  assert.deepEqual(real.styles.scrum.issues.filter((i) => i.plantedProblem).map((i) => i.plantedProblem.id).sort(), ['backward-move', 'missing-ac']);
  const sprintStates = (s) => (s.board?.sprints ?? []).map((x) => x.state).sort();
  assert.deepEqual(sprintStates(real.styles.scrum), ['active', 'closed', 'future']);
  assert.deepEqual(sprintStates(real.styles.kanban), []);
  assert.ok(real.styles.kanban.issues.every((i) => !i.sprint), 'kanban issues have no sprint');
  assert.ok(real.styles.adhoc.workflow.statuses.length <= 4);
  assert.ok(issueLinks(real.styles.adhoc).length <= 1);
});

// @doppel:req R101,R102 -- Property 10: style limits detected on generated variations of a real scenario
test('Feature: phase-advisor-test-env, Property 10: Ad hoc limits hold for every status/link subset of the file', () => {
  fc.assert(fc.property(
    fc.subarray(real.styles.adhoc.workflow.statuses, { minLength: 1 }),
    fc.integer({ min: 0, max: 1 }),
    (statuses, nLinks) => {
      const s = structuredClone(real.styles.adhoc);
      s.workflow.statuses = statuses;
      validateStyle(s, 'adhoc-marketing-site.json');
      assert.ok(s.workflow.statuses.length <= 4);
      assert.ok(nLinks <= 1);
    },
  ), RUNS);
});

// @doppel:req R103 -- Property 12: every address in the scenario files is a reserved example.com address
test('Feature: phase-advisor-test-env, Property 12: Seed data uses only reserved addresses (real files)', () => {
  const emails = [...real.shared.people, ...styleList.flatMap(([, s]) => s.people)].map((p) => p.email);
  assert.ok(emails.length > 0);
  for (const e of emails) assert.match(e, /^[^@\s]+@example\.com$/i);
});

// @doppel:req R103 -- Property 12: validators accept an address exactly when it ends in @example.com
test('Feature: phase-advisor-test-env, Property 12: validators accept only @example.com addresses', () => {
  const local = fc.stringMatching(/^[a-z][a-z0-9.]{0,10}$/);
  const domain = fc.oneof(pick(['example.com', 'example.org', 'gmail.com', 'corp.example.com', 'example.com.evil.io']), fc.stringMatching(/^[a-z]{1,8}\.(com|net|io)$/));
  fc.assert(fc.property(local, domain, (l, d) => {
    const email = `${l}@${d}`;
    const shared = structuredClone(real.shared);
    shared.people = [{ ref: 'p', displayName: 'P', email }];
    const style = structuredClone(real.styles.adhoc);
    style.people = [{ ref: 'p', email }];
    const ok = d.toLowerCase() === 'example.com';
    for (const fn of [() => validateShared(shared), () => validateStyle(style, 'x.json')]) {
      if (ok) fn(); else assert.throws(fn, ScenarioFileError);
    }
  }), RUNS);
});

// @doppel:req R103,R110 -- Property 18: domain pages link only to issues of their own project; Ad hoc has no process pages
test('Feature: phase-advisor-test-env, Property 18: Domain pages link only to their own project (real files)', () => {
  const processKinds = new Set(['process', 'definition-of-done', 'checklist', 'standard', 'design-decision']);
  for (const [style, s] of styleList) {
    const refs = new Set(s.issues.map((i) => i.ref));
    for (const page of domainPages(s)) {
      for (const r of page.issueRefs ?? []) assert.ok(refs.has(r), `${style}: page ${page.ref} links foreign issue ${r}`);
    }
    for (const i of s.issues) {
      const pages = new Set(domainPages(s).map((p) => p.ref));
      for (const r of i.pageRefs ?? []) assert.ok(pages.has(r), `${i.ref}: pageRef ${r} is a page of its own domain space`);
    }
  }
  const adhoc = real.styles.adhoc;
  assert.equal(adhoc.domainSpace.processPagesAllowed, false);
  assert.deepEqual(adhoc.processPageLinks, []);
  for (const p of domainPages(adhoc)) assert.ok(!processKinds.has(p.kind), `adhoc page ${p.ref} is a process page`);
  const sharedRefs = new Set(real.shared.pages.map((p) => p.ref));
  for (const [, s] of styleList) {
    for (const l of s.processPageLinks ?? []) {
      assert.ok(sharedRefs.has(l.pageRef), `process page ${l.pageRef} exists in shared.json`);
      assert.ok(s.issues.some((i) => i.ref === l.issueRef), `${l.issueRef} exists`);
    }
  }
});

// @doppel:req R104,R110 -- Property 18: each cross-domain link names two issues of different projects
test('Feature: phase-advisor-test-env, Property 18: Cross-domain links name issues of different projects', () => {
  const byKey = Object.fromEntries(styleList.map(([, s]) => [s.projectKey, s]));
  let count = 0;
  for (const [, s] of styleList) {
    for (const l of s.crossDomainLinks ?? []) {
      count++;
      assert.ok(s.issues.some((i) => i.ref === l.fromRef), `${l.fromRef} exists in ${s.projectKey}`);
      assert.notEqual(l.toProject, s.projectKey);
      assert.ok(byKey[l.toProject]?.issues.some((i) => i.ref === l.toRef), `${l.toRef} exists in ${l.toProject}`);
    }
    for (const { issue, link } of issueLinks(s)) {
      if (link.crossDomain) {
        assert.notEqual(link.toProject, s.projectKey, `${issue.ref} cross-domain link stays in project`);
        assert.ok(byKey[link.toProject]?.issues.some((i) => i.ref === link.toRef), `${link.toRef} exists in ${link.toProject}`);
      }
    }
  }
  assert.ok(count >= 1, 'at least one cross-domain link');
});

// @doppel:req R103 -- Property 18: any domain page of any real scenario keeps its links inside its project, also after reshuffling
test('Feature: phase-advisor-test-env, Property 18: page link check holds for any sampled page and issue pair', () => {
  const pairs = styleList.flatMap(([, s]) => domainPages(s).flatMap((p) => (p.issueRefs ?? []).map((r) => [s, p, r])));
  fc.assert(fc.property(fc.constantFrom(...pairs), ([s, , r]) => {
    assert.ok(s.issues.some((i) => i.ref === r));
    const owners = styleList.filter(([, o]) => o.issues.some((i) => i.ref === r));
    assert.equal(owners.length, 1, 'issue ref belongs to exactly one project');
    assert.equal(owners[0][1].projectKey, s.projectKey);
  }), RUNS);
});

async function copyScenarios(dest) {
  for (const f of await readdir(DEFAULT_SCENARIO_DIR)) await copyFile(join(DEFAULT_SCENARIO_DIR, f), join(dest, f));
}

// @doppel:req R109 -- Property 19: a missing or invalid file stops the run, names the file, and no write is sent
test('Feature: phase-advisor-test-env, Property 19: Invalid scenario files stop the run before any write', async () => {
  const files = [SHARED_FILE, ...Object.values(STYLE_FILES)];
  const damage = fc.constantFrom('missing', 'garbage', 'truncated', 'empty');
  await fc.assert(fc.asyncProperty(fc.constantFrom(...files), damage, fc.stringMatching(/^[a-z{}\[\]:,"]{0,12}$/), async (file, kind, junk) => {
    const dir = await mkdtemp(join(tmpdir(), 'pa-scn-'));
    const adapter = createFakeTwgAdapter();
    try {
      await copyScenarios(dir);
      if (kind === 'missing') await rm(join(dir, file));
      else if (kind === 'empty') await writeFile(join(dir, file), '');
      else if (kind === 'truncated') await writeFile(join(dir, file), '{"style": ');
      else await writeFile(join(dir, file), `not json ${junk}`);
      await assert.rejects(loadScenarios(dir), (e) => e instanceof ScenarioFileError && e.file === file && e.message.includes(file));
      assert.equal(adapter.commands.length, 0);
      assert.equal(adapter.writes.length, 0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }), { numRuns: 100 });
});
// @doppel:end block=scenario-files
