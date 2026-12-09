import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLinkSeeder } from '../src/link-seeder.js';
import { createLedger } from '../src/ledger.js';
import { loadScenarios } from '../src/scenario-files.js';

// @doppel:begin block=link-seeder req=R103,R104,R105,R110,R111 design=phase-advisor-test-env/seeding
async function setup() {
  const scenarios = await loadScenarios();
  const ledger = createLedger({ path: join(mkdtempSync(join(tmpdir(), 'ls-')), 'l.json'), siteUrl: 'https://x.atlassian.net' });
  for (const s of Object.values(scenarios.styles)) {
    for (const i of s.issues) ledger.record('issues', i.ref, `${s.projectKey}-${i.ref}`);
    for (const p of s.domainSpace?.pages ?? []) ledger.record('pages', p.ref, `id-${p.ref}`);
  }
  for (const p of scenarios.shared.pages) ledger.record('pages', p.ref, `id-${p.ref}`);
  const calls = [];
  const adapter = { run: async (op, flags) => { calls.push({ op, flags }); return {}; } };
  return { scenarios, ledger, calls, seeder: createLinkSeeder({ adapter, ledger }) };
}

// @doppel:req R104 -- cross-domain depends-on link carries both keys
test('creates the cross-domain link from the infotainment to the brake ECU issue', async () => {
  const { scenarios, calls, seeder } = await setup();
  await seeder.seed(scenarios);
  const cross = calls.filter((c) => c.op === 'link' && c.flags.id === 'PAH-pah-story-1' && c.flags.targetId[0] === 'PAV-pav-if-1');
  assert.equal(cross.length, 1);
});

// @doppel:req R103,R110 -- Ad hoc has no issue links and no process page links; the generic-only issue is untouched
test('leaves Ad hoc and the generic-only issue unlinked', async () => {
  const { scenarios, calls, seeder } = await setup();
  await seeder.seed(scenarios);
  const adhoc = calls.filter((c) => JSON.stringify(c.flags).includes('PAA-'));
  assert.ok(adhoc.every((c) => c.op === 'jira workitem link page'));
  assert.ok(!calls.some((c) => JSON.stringify(c.flags).includes('paa-bug-2')));
});

// @doppel:req R105 -- a second run creates nothing
test('a second run creates zero links', async () => {
  const { scenarios, calls, seeder } = await setup();
  const first = await seeder.seed(scenarios);
  assert.ok(first.created > 0);
  const n = calls.length;
  const second = await seeder.seed(scenarios);
  assert.equal(second.created, 0);
  assert.equal(calls.length, n);
});
// @doppel:req R105 -- a page link the site already has is adopted; another failure still stops
test('an existing page link is adopted, a real failure is thrown', async () => {
  const scenarios = await loadScenarios(undefined, { styles: ['vmodel'] });
  const mk = (remote) => {
    const ledger = createLedger({ path: join(mkdtempSync(join(tmpdir(), 'ls-')), 'l.json'), siteUrl: 'https://x.atlassian.net' });
    for (const i of scenarios.styles.vmodel.issues) ledger.record('issues', i.ref, `PAV-${i.ref}`);
    for (const p of [...scenarios.shared.pages, ...(scenarios.styles.vmodel.domainSpace?.pages ?? [])]) ledger.record('pages', p.ref, `id-${p.ref}`);
    const adapter = {
      run: async (op, flags) => {
        if (op === 'jira workitem link page') throw new Error('409');
        if (op === 'jira workitem get') return remote(flags);
        return {};
      },
    };
    return { ledger, seeder: createLinkSeeder({ adapter, ledger }) };
  };
  const all = mk(() => ({ remoteLinks: scenarios.shared.pages.concat(scenarios.styles.vmodel.domainSpace?.pages ?? []).map((p) => ({ url: `/pages/id-${p.ref}` })) }));
  await all.seeder.seed(scenarios);
  assert.ok(all.ledger.hasLink({ kind: 'page-link', page: 'page-iso-26262', issue: 'pav-sg-1' }));
  const none = mk(() => ({ remoteLinks: [] }));
  await assert.rejects(() => none.seeder.seed(scenarios));
});
// @doppel:end block=link-seeder
