import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { createFakeTwgAdapter } from './support/fake-twg-adapter.js';
import { buildDesiredState, planFromScenarios, planFromFiles } from '../src/scenario-planner.js';

const RUNS = { numRuns: 100 };
const STYLES = ['scrum', 'kanban', 'vmodel', 'hybrid', 'adhoc'];
const KEYS = { scrum: 'PAS', kanban: 'PAK', vmodel: 'PAV', hybrid: 'PAH', adhoc: 'PAA' };
const text = fc.stringMatching(/^[A-Za-z][A-Za-z ]{2,12}$/);

// Synthetic scenario sets: the planner takes data only, so the data is generated here.
const issueArb = (style, n) =>
  fc.record({
    type: fc.constantFrom('Story', 'Task', 'Bug'),
    layer: fc.constantFrom('requirement', 'design', 'test'),
    phase: fc.constantFrom('Define', 'Build', 'Test', 'Release'),
    summary: text,
    problem: fc.option(
      fc.record({ finding: text, phase: fc.constantFrom('Define', 'Build', 'Test'), depth: fc.constantFrom('Generic', 'Linked', 'Deep') }),
      { nil: undefined },
    ),
    linkToPrev: fc.boolean(),
  }).map((r) => ({
    ref: `${KEYS[style]}-${n}`,
    type: r.type, layer: r.layer, phase: r.phase, summary: r.summary,
    links: r.linkToPrev && n > 1 ? [{ type: 'relates to', toRef: `${KEYS[style]}-${n - 1}` }] : [],
    plantedProblem: r.problem && { id: `p-${style}-${n}`, expectedFinding: r.problem.finding, expectedPhase: r.problem.phase, expectedDepth: r.problem.depth },
  }));

const styleArb = (style) =>
  fc.record({
    count: fc.integer({ min: 1, max: 5 }),
    expStyle: text,
    expDepth: fc.constantFrom('Generic', 'Linked', 'Deep'),
    pages: fc.array(fc.record({ ref: text, title: text }), { maxLength: 3 }),
  }).chain((s) =>
    fc.tuple(...Array.from({ length: s.count }, (_, i) => issueArb(style, i + 1))).map((issues) => ({
      style,
      projectKey: KEYS[style], projectName: `${style} project`, projectType: 'software',
      issues,
      domainSpace: { title: `${style} domain`, pages: s.pages.map((p, i) => ({ ref: `${p.ref}${i}`, title: p.title, issueRefs: [issues[0].ref] })) },
      expected: { style: s.expStyle, depth: s.expDepth },
    })),
  );

const scenariosArb = fc
  .subarray(STYLES, { minLength: 1 })
  .chain((names) => fc.tuple(...names.map(styleArb)).map((list) => ({
    shared: { processSpace: { title: 'PA-TEST Process_Space' }, pages: [{ ref: 'dod', title: 'Definition of done', kind: 'process', body: 'dummy' }] },
    styles: Object.fromEntries(list.map((s) => [s.style, s])),
  })));

const created = (changes) => changes.filter((c) => c.action === 'create');

// @doppel:begin block=scenario-planner req=R101,R102,R103,R105,R110 design=phase-advisor-test-env/run-control

// Feature: phase-advisor-test-env, Property 6: Dry-run sends no write
// Validates: Requirements 5.7
// @doppel:req R105 -- dry-run plans without a write; the change list is what a real run would create
test('Property 6: dry-run sends no write', async () => {
  await fc.assert(
    fc.asyncProperty(scenariosArb, async (scenarios) => {
      const adapter = createFakeTwgAdapter({ dryRun: true });
      const plan = planFromScenarios(scenarios, {});
      // The planner never touches the adapter, and the dry-run adapter rejects any write.
      await assert.rejects(adapter.run('create', { kind: 'issue' }), { name: 'TwgError' });
      assert.equal(adapter.writes.length, 0);
      assert.equal(adapter.commands.length, 0);
      // With an empty ledger every desired object is a create, and nothing else.
      const d = plan.desired;
      const changes = created(plan.changes);
      assert.equal(changes.length, plan.changes.length);
      const refs = (kind) => changes.filter((c) => c.kind === kind).map((c) => c.ref).sort();
      assert.deepEqual(refs('project'), d.projects.map((p) => p.ref).sort());
      assert.deepEqual(refs('space'), d.spaces.map((s) => s.ref).sort());
      assert.deepEqual(refs('issue'), d.issues.map((i) => i.ref).sort());
      assert.deepEqual(refs('page'), d.pages.map((p) => p.ref).sort());
      assert.equal(refs('link').length, d.links.length);
      assert.equal(plan.summary.create, changes.length);
    }),
    RUNS,
  );
});

// @doppel:req R105 -- objects the ledger already holds are skipped in the change list
test('dry-run change list skips objects the ledger already holds', () => {
  const scenarios = fc.sample(scenariosArb, { numRuns: 1, seed: 7 })[0];
  const desired = buildDesiredState(scenarios, {});
  const first = desired.issues[0].ref;
  const ledger = { lookup: (kind, ref) => (kind === 'issues' && ref === first ? 'id-1' : undefined), hasLink: () => false };
  const plan = planFromScenarios(scenarios, { ledger });
  assert.equal(plan.changes.find((c) => c.kind === 'issue' && c.ref === first).action, 'skip');
  assert.equal(plan.summary.skip, 1);
});

// Feature: phase-advisor-test-env, Property 7: Each planted problem has an expected result
// Validates: Requirements 2.2, 6.1
// @doppel:req R102,R110 -- one expected entry per planted problem and one expected style per style
test('Property 7: each planted problem has exactly one expected result', () => {
  fc.assert(
    fc.property(scenariosArb, (scenarios) => {
      const { expected } = buildDesiredState(scenarios, {});
      const planted = Object.values(scenarios.styles).flatMap((s) =>
        s.issues.filter((i) => i.plantedProblem).map((i) => ({ s, i })));
      assert.equal(expected.problems.length, planted.length);
      for (const { s, i } of planted) {
        const hits = expected.problems.filter((p) => p.issueRef === i.ref);
        assert.equal(hits.length, 1);
        const [e] = hits;
        assert.equal(e.style, s.style);
        assert.equal(e.finding, i.plantedProblem.expectedFinding);
        assert.equal(e.phase, i.plantedProblem.expectedPhase);
        assert.equal(e.depth, i.plantedProblem.expectedDepth);
      }
      for (const s of Object.values(scenarios.styles)) {
        const hits = expected.styles.filter((e) => e.style === s.style);
        assert.equal(hits.length, 1);
        assert.equal(hits[0].expectedStyle, s.expected.style);
        assert.equal(hits[0].expectedDepth, s.expected.depth);
      }
      assert.equal(expected.styles.length, Object.keys(scenarios.styles).length);
    }),
    RUNS,
  );
});

// @doppel:req R102,R110 -- the shipped scenario files give every planted problem a complete expected entry
test('shipped scenario files: every planted problem has issue ref, finding, phase and depth', async () => {
  const plan = await planFromFiles({});
  const { expected } = plan.desired;
  assert.ok(expected.problems.length > 0);
  for (const p of expected.problems) {
    for (const f of ['issueRef', 'finding', 'phase', 'depth']) assert.ok(p[f], `${p.problemId} lacks ${f}`);
  }
  for (const s of expected.styles) assert.ok(s.expectedStyle && s.expectedDepth, `${s.style} lacks expected style`);
});
// @doppel:end block=scenario-planner
