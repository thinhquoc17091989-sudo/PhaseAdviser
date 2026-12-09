import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyStyle, buildProcessProfile, collectStyleSignals, scanProject, refreshStyle, resolveEffective, depthContext, getSetupView,
} from '../src/profile.js';

// @doppel:begin block=profile-builder req=R10,R21,R23 design=codegeist-phase-advisor/evidence
const sig = (name, value) => ({ name, value, supports: [], weight: 0, present: true });

// @doppel:req R21 -- scrum signals classify as scrum with evidence
test('scrum board with sprints classifies as scrum', () => {
  const r = classifyStyle([sig('board_type', 'scrum'), sig('sprint_usage', 5), sig('issue_hierarchy_epic_story', true)]);
  assert.equal(r.style, 'scrum');
  assert.equal(r.source, 'derived');
  assert.ok(r.confidence > 0 && r.confidence <= 1);
  assert.ok(r.evidence.length >= 2);
});

// @doppel:req R21 -- regulated signals classify as v-model
test('requirement, test case and ASPICE signals classify as v-model', () => {
  const r = classifyStyle([
    sig('requirement_issue_type', true), sig('test_case_issue_type', true),
    sig('tested_by_links', true), sig('regulated_process_pages', true),
  ]);
  assert.equal(r.style, 'v-model-regulated');
});

// @doppel:req R21 -- no usable signals is unknown; weak signals are ad hoc
test('no signals is unknown, a weak signal is ad hoc', () => {
  assert.equal(classifyStyle([]).style, 'unknown');
  assert.equal(classifyStyle([sig('project_type', 'team-managed')]).style, 'ad-hoc');
});

// @doppel:req R21 -- two close strong styles are hybrid
test('close scrum and v-model scores give hybrid', () => {
  const r = classifyStyle([
    sig('board_type', 'scrum'), sig('sprint_usage', 4),
    sig('requirement_issue_type', true), sig('safety_issue_type', true),
    sig('test_case_issue_type', true), sig('tested_by_links', true),
  ]);
  assert.equal(r.style, 'hybrid');
});

// @doppel:req R21 -- same input gives the same output
test('classification is deterministic', () => {
  const s = [sig('board_type', 'kanban'), sig('sprint_usage', 0)];
  assert.deepEqual(classifyStyle(s), classifyStyle([...s]));
  assert.equal(classifyStyle(s).style, 'kanban');
});

// @doppel:req R21 -- admin style wins with confidence 1
test('admin style wins with confidence 1', () => {
  const r = classifyStyle([sig('board_type', 'scrum')], 'kanban');
  assert.deepEqual([r.style, r.confidence, r.source], ['kanban', 1, 'admin']);
});

const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const denied = { ok: false, status: 403, json: async () => ({ secret: 'x' }) };
function fakeClient(overrides = {}) {
  const routes = {
    '/rest/api/3/project/ABC': ok({ id: '10', style: 'classic' }),
    '/rest/agile/1.0/board': ok({ values: [{ id: 1, type: 'scrum' }] }),
    '/rest/agile/1.0/board/1/sprint': ok({ values: [{ id: 1 }, { id: 2 }] }),
    '/rest/api/3/project/ABC/statuses': ok([{ name: 'Task', statuses: [{ name: 'To Do', statusCategory: { key: 'new' } }, { name: 'In Review', statusCategory: { key: 'indeterminate' } }] }]),
    '/rest/api/3/issuetype/project': ok([{ name: 'Epic', hierarchyLevel: 1 }, { name: 'Story', hierarchyLevel: 0 }]),
    '/rest/api/3/issueLinkType': ok({ issueLinkTypes: [{ name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }] }),
    '/rest/api/3/project/ABC/versions': ok([{ id: '1' }]),
    ...overrides,
  };
  const pick = (path) => routes[Object.keys(routes).sort((a, b) => b.length - a.length).find((r) => path.startsWith(r))];
  return {
    jira: async (path) => pick(path) ?? denied,
    confluence: async () => ok({ results: [] }),
    graph: async () => [{ type: 'relates' }],
  };
}

// @doppel:req R10 -- admin first, source per field, deterministic, JSON safe (R10.2, R10.3, R10.8)
test('admin profile wins on conflict and every field records its source', () => {
  const input = {
    derived: { statusMap: { Review: 'review', Build: 'implementation' }, linkTypes: ['Blocks'] },
    admin: { statusMap: { Review: 'test' }, linkTypes: ['Verifies'] },
  };
  const p = buildProcessProfile(input);
  assert.deepEqual(p.statusMap.Review, { value: 'test', source: 'admin' });
  assert.deepEqual(p.statusMap.Build, { value: 'implementation', source: 'derived' });
  assert.deepEqual(p.linkTypes, { value: ['Verifies'], source: 'admin' });
  assert.equal(p.components.source, 'derived');
  assert.deepEqual(buildProcessProfile(input), p);
  assert.deepEqual(JSON.parse(JSON.stringify(p)), p);
});

// @doppel:req R10 -- a malformed admin profile is ignored and reported missing; a failed source is recorded (R10.4, R10.5)
test('malformed admin profile is ignored and failed sources are recorded missing', () => {
  const p = buildProcessProfile({ derived: { statusMap: { A: 'design' }, missing: ['confluence'] }, admin: { statusMap: { A: 'nonsense' } } });
  assert.equal(p.statusMap.A.source, 'derived');
  assert.deepEqual(p.missing, ['admin profile', 'confluence']);
  assert.ok(p.completeness < 1);
});

// @doppel:req R21 -- scanner reads the sources and classifies the style (R21.1, R21.2)
test('scan of a scrum project reads all sources and classifies scrum', async () => {
  const scan = await scanProject(fakeClient(), 'ABC', { now: 5 });
  assert.equal(scan.style.style, 'scrum');
  assert.equal(scan.missing.length, 0);
  assert.equal(scan.suggestedPhaseMap.statuses['In Review'], 'review');
  assert.equal(scan.scannedAt, 5);
});

// @doppel:req R21 -- a denied call records the signal as missing and lowers confidence (R10.4)
test('a denied call records the signal as missing and lowers confidence', async () => {
  const full = await scanProject(fakeClient(), 'ABC');
  const part = await scanProject(fakeClient({ '/rest/api/3/issueLinkType': denied, '/rest/api/3/project/ABC/versions': denied }), 'ABC');
  assert.deepEqual(part.missing, ['link type', 'version']);
  assert.ok(part.style.confidence < full.style.confidence);
  const { signals } = await collectStyleSignals(fakeClient({ '/rest/api/3/issueLinkType': denied }), 'ABC');
  assert.equal(signals.find((s) => s.name === 'tested_by_links').present, false);
});

// @doppel:req R21 -- refresh-style action stores the scan; bad key is refused (R21.4)
test('refresh-style stores the scan under the project key', async () => {
  const data = new Map();
  const kvs = { get: async (k) => data.get(k), set: async (k, v) => void data.set(k, v) };
  assert.ok((await refreshStyle({ projectKey: '../x' }, { client: fakeClient(), kvs })).error);
  const scan = await refreshStyle({ projectKey: 'ABC' }, { client: fakeClient(), kvs, now: 1 });
  assert.deepEqual(data.get('scan:ABC'), scan);
});

const setupState = (over = {}) => ({
  completed: true, completedAt: 1, style: 'kanban', phaseMap: { statuses: { 'To Do': 'design' }, issueTypes: {} },
  specialists: { 'delivery-readiness': false }, strictness: 'strict', source: 'admin', ...over,
});

// @doppel:req R23 -- a completed SetupState wins, then the scan (R23.6)
test('completed setup wins over the scan; incomplete or malformed setup falls back', async () => {
  const scan = await scanProject(fakeClient(), 'ABC');
  const eff = resolveEffective(scan, setupState());
  assert.deepEqual([eff.style.value, eff.style.source, eff.strictness.value], ['kanban', 'admin', 'strict']);
  assert.equal(eff.phaseMap.statuses['To Do'], 'design');
  assert.equal(eff.phaseMap.statuses['In Review'], 'review');
  assert.ok(!eff.specialists.value.includes('delivery-readiness'));
  const fallback = resolveEffective(scan, { value: { completed: 'yes' }, missing: false });
  assert.equal(fallback.style.value, 'scrum');
  assert.equal(fallback.setup.missing, true);
  assert.deepEqual(depthContext(fallback).setup, { completed: false });
});

// @doppel:req R23 -- SetupView carries the detected style and the setup prompt while setup is needed (R23.1, R23.2)
test('setup view requires setup on first install and not after completion', async () => {
  const kvs = { get: async () => undefined, set: async () => {} };
  const mk = (res) => ({ getSetupState: async () => res, getStyleOverride: async () => ({ value: null, missing: true }) });
  const first = await getSetupView('ABC', { client: fakeClient(), kvs, store: mk({ value: null, missing: true, reason: 'not set' }) });
  assert.equal(first.setupRequired, true);
  assert.ok(first.setupPrompt);
  assert.equal(first.detected.style, 'scrum');
  assert.ok(first.suggestedSpecialists.length > 0);
  const done = await getSetupView('ABC', { client: fakeClient(), kvs, store: mk({ value: setupState(), missing: false }) });
  assert.equal(done.setupRequired, false);
  assert.equal(done.setupPrompt, null);
});
// @doppel:end block=profile-builder
