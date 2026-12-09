import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runPreflight, checkAllowlist, DEMO_ALLOWLIST } from '../src/config-guard.js';

// @doppel:begin block=config-guard req=R105,R107,R109,R111 design=phase-advisor-test-env/run-control
const SITE = 'https://one-atlas-ibep.atlassian.net';
const config = (over = {}) => ({
  siteUrl: SITE, allowlist: [...DEMO_ALLOWLIST], twgProfile: 'default', spaceKey: 'PATEST',
  projectKeys: { scrum: 'PAS', kanban: 'PAK', vmodel: 'PAV', hybrid: 'PAH', adhoc: 'PAA' },
  domainSpaceKeys: { scrum: 'PASD', kanban: 'PAKD', vmodel: 'PAVD', hybrid: 'PAHD', adhoc: 'PAAD' },
  graphWaitSeconds: 300, pollTimeoutSeconds: 600, resultsDir: 'test-env/results', reportSource: 'action',
  ...over,
});

// Local stub answering the real command paths used by runPreflight.
function stub({ connected = true, projects = [], users = [{ id: 'u' }], types, links, statuses } = {}) {
  const calls = [];
  return {
    calls,
    async run(op, flags) {
      calls.push(op);
      switch (op) {
        case 'doctor': return { connectivity: { ok: connected } };
        case 'jira space query': return projects;
        case 'user search': return users;
        case 'jira workitem types query':
          return types ?? ['Requirement', 'Safety Goal', 'Test Case', 'Change Request'].map((name) => ({ name }));
        case 'jira workitem link-types query':
          return links ?? ['is tested by', 'implements', 'derived from', 'depends on'].map((name) => ({ name }));
        case 'jira space status query':
          return statuses ?? [{ name: 'Gate Review' }, { name: 'Verified' }];
        default: throw new Error(`unexpected ${op} ${JSON.stringify(flags)}`);
      }
    },
  };
}

// @doppel:req R109 -- twg wraps answers in { data }; the session and issue-type reads see through it
test('reads the twg { data } envelope and asks issue types of the V-model project', async () => {
  const flagsSeen = {};
  const inner = stub();
  const adapter = {
    async run(op, flags) {
      flagsSeen[op] = flags;
      return { apiVersion: 'v2', data: await inner.run(op, flags) };
    },
  };
  const r = await runPreflight(config(), adapter);
  assert.equal(r.ok, true);
  assert.equal(flagsSeen['jira workitem types query'].project, 'PAV');
  assert.deepEqual(r.fallbacks.issueTypes, {});
});

// @doppel:req R108,R109 -- fallbacks are decided per project, with the project's own spelling
test('an existing project decides its own issue type fallbacks, case-insensitively', async () => {
  const pav = ['Requirement', 'Safety Goal', 'Test Case', 'Change request', 'Story', 'Task'].map((name) => ({ name, hierarchyLevel: 0 }));
  const pas = [{ name: 'Task', hierarchyLevel: 0 }, { name: 'Bug', hierarchyLevel: 0 }];
  const base = stub({ projects: [{ key: 'PAV', description: 'PA-TEST' }, { key: 'PAS', description: 'PA-TEST' }] });
  const adapter = {
    async run(op, flags) {
      if (op === 'jira workitem types query') return flags.project === 'PAS' ? pas : pav;
      return base.run(op, flags);
    },
  };
  const r = await runPreflight(config(), adapter);
  assert.equal(r.ok, true);
  assert.equal(r.fallbacks.projects.PAV.issueTypes['Change Request'], 'Change request');
  assert.equal(r.fallbacks.projects.PAV.issueTypes.Requirement, 'Requirement');
  assert.equal(r.fallbacks.projects.PAS.issueTypes.Requirement, 'Task'); // Story is not in PAS
  assert.equal(r.fallbacks.projects.PAS.issueTypes['Test Case'], 'Bug'); // the fallback exists in PAS
  assert.ok(r.limitations.some((l) => l.startsWith('PAS:') && l.includes('"Requirement"')));
  assert.ok(!r.limitations.some((l) => l.startsWith('PAV:')));
  assert.deepEqual(r.fallbacks.issueTypes, {}); // the existing V-model project decided for itself
});

// @doppel:req R109 -- an expired session says to run `twg login`
test('expired session message tells the user to run twg login', async () => {
  const r = await runPreflight(config(), stub({ connected: false }));
  assert.equal(r.ok, false);
  assert.ok(r.failures.some((m) => m.includes('run `twg login`')));
  assert.equal(r.exitCode, 2);
});

// @doppel:req R109 -- a failing doctor call is treated as no session
test('doctor failure also says to run twg login', async () => {
  const adapter = { async run() { throw Object.assign(new Error('x'), { operation: 'doctor', exitStatus: 1 }); } };
  const r = await runPreflight(config(), adapter);
  assert.ok(r.failures.some((m) => m.includes('run `twg login`')));
});

// @doppel:req R109,R111 -- every failed check is listed, not only the first
test('lists every failed check', async () => {
  const bad = config({ allowlist: ['https://other.atlassian.net'] });
  const r = await runPreflight(bad, stub({ connected: false }));
  assert.equal(r.failures.length, 2);
  assert.ok(r.failures.some((m) => m.includes('twg login')));
  assert.ok(r.failures.some((m) => m.includes(SITE) && m.includes('allowlist')));

  const r2 = await runPreflight(config({ dummyAccounts: ['a@example.com'] }), stub({
    projects: [{ key: 'PAK', name: 'Real project' }], users: [],
  }));
  assert.equal(r2.failures.length, 2);
  assert.ok(r2.failures.some((m) => m.includes('PAK')));
  assert.ok(r2.failures.some((m) => m.includes('a@example.com')));
  assert.deepEqual(r2.checks.filter((c) => !c.ok).map((c) => c.id), ['project-keys', 'dummy-accounts']);
});

// @doppel:req R111 -- a refusal maps to exit 2, success to 0
test('refusal maps to exit 2 and a clean site to 0', async () => {
  const refused = await runPreflight(config({ allowlist: [] }), stub());
  assert.equal(refused.exitCode, 2);
  assert.equal(checkAllowlist(config({ allowlist: [] })).ok, false);

  const ok = await runPreflight(config(), stub());
  assert.equal(ok.ok, true);
  assert.equal(ok.exitCode, 0);
  assert.deepEqual(ok.failures, []);
});

// @doppel:req R109 -- a refused preflight sends no read beyond doctor
test('allowlist refusal stops before project reads', async () => {
  const adapter = stub();
  await runPreflight(config({ allowlist: [] }), adapter);
  assert.deepEqual(adapter.calls, ['doctor']);
});
// @doppel:end block=config-guard
