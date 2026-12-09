import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateConfig } from '../src/config-guard.js';
import { limitToStyles } from '../src/verify-runner.js';
import { main } from '../src/cli.js';
import { createObjectChecker } from '../src/object-checker.js';

// @doppel:begin block=config-guard req=R105,R107,R109,R111 design=phase-advisor-test-env/run-control
const base = () => ({
  siteUrl: 'https://x.example', twgProfile: 'default', spaceKey: 'S', graphWaitSeconds: 1, pollTimeoutSeconds: 1,
  resultsDir: 'r', reportSource: 'action',
  projectKeys: { scrum: 'A', kanban: 'B', vmodel: 'C', hybrid: 'D', adhoc: 'E' },
  domainSpaceKeys: { scrum: 'A', kanban: 'B', vmodel: 'C', hybrid: 'D', adhoc: 'E' },
});
// @doppel:req R109 -- the optional styles field is checked
test('config styles: optional, must be a non-empty list of known styles', () => {
  const ok = validateConfig({ ...base(), styles: ['kanban', 'vmodel'] });
  assert.ok(!ok.some((p) => p.includes('styles')));
  assert.ok(!validateConfig(base()).some((p) => p.includes('styles')));
  assert.ok(validateConfig({ ...base(), styles: ['nope'] }).some((p) => p.includes('styles')));
  assert.ok(validateConfig({ ...base(), styles: [] }).some((p) => p.includes('styles')));
});
// @doppel:end block=config-guard

// @doppel:begin block=verify-runner req=R104,R106,R109 design=phase-advisor-test-env/verification
// @doppel:req R106 -- verify expects only the configured styles
test('limitToStyles keeps only configured styles, their problems and links', () => {
  const expected = {
    styles: [{ style: 'kanban', projectKey: 'PAK' }, { style: 'hybrid', projectKey: 'PAH' }],
    problems: [{ style: 'kanban' }, { style: 'hybrid' }],
    crossDomainLinks: [{ fromProject: 'PAH', toProject: 'PAK' }, { fromProject: 'PAK', toProject: 'PAK' }],
  };
  const r = limitToStyles(expected, { styles: ['kanban'] });
  assert.equal(r.styles.length, 1);
  assert.equal(r.problems.length, 1);
  assert.equal(r.crossDomainLinks.length, 1);
  assert.equal(limitToStyles(expected, {}), expected);
});
// @doppel:end block=verify-runner

// @doppel:begin block=cli req=R105,R106,R109 design=phase-advisor-test-env/run-control
// @doppel:req R106 -- seed without --style uses the config styles; --style wins
test('seed uses config.styles unless --style is given', async () => {
  const seen = [];
  const make = () => ({
    console: { log() {}, error() {} },
    guard: async () => ({ ok: true, site: 'https://x.example', config: { allowlist: [], styles: ['kanban', 'vmodel'] } }),
    runPreflight: async () => ({ ok: true, fallbacks: {}, limitations: [] }),
    createAdapter: () => ({}), createLedger: () => ({}),
    loadScenarios: async (_d, o) => { seen.push(o?.styles); return {}; },
    createSeedRunner: () => ({ seed: async (o) => { seen.push(o.styles); return { ok: true, created: {}, limitations: [] }; } }),
  });
  await main(['seed', '--config', 'c.json'], make());
  await main(['seed', '--config', 'c.json', '--style', 'scrum'], make());
  assert.deepEqual(seen, [['kanban', 'vmodel'], ['kanban', 'vmodel'], ['scrum'], ['scrum']]);
});
// @doppel:end block=cli

// @doppel:begin block=object-checker req=R106,R110,R111 design=phase-advisor-test-env/verification
// @doppel:req R106 -- a parent replaced by a trace link is expected as that link
test('object checker expects the trace link of a parent fallback', async () => {
  const calls = [];
  const adapter = {
    run: async (op, flags) => {
      calls.push(op);
      if (op === 'jira workitem link query') return flags.issueId === 'PAV-7' ? [{ outwardIssue: { key: 'PAV-1' } }] : [];
      return {};
    },
  };
  const state = { issues: { a: 'PAV-7', b: 'PAV-1' }, links: [{ kind: 'parent-fallback', child: 'a', parent: 'b', linkType: 'derived from' }] };
  const ok = await createObjectChecker({ adapter, state }).check({});
  assert.ok(!ok.missing.some((m) => m.kind === 'link'), JSON.stringify(ok.missing));
  const bad = await createObjectChecker({ adapter: { run: async () => [] }, state }).check({});
  assert.ok(bad.missing.some((m) => m.kind === 'link' && m.name.includes('derived from a -> b')));
});
// @doppel:end block=object-checker
