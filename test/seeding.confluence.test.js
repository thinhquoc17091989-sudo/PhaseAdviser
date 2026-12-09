import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seedingSetup, CONFLUENCE_CONFIG, WRITE_OPS } from './support/seeding-site.js';

// @doppel:begin block=confluence-seeder req=R103,R105,R108,R110,R111 design=phase-advisor-test-env/seeding
// @doppel:req R103,R110 -- five domain spaces plus the process space; the process pages sit only in the process space
test('seeding creates six spaces and puts every shared process page in the process space only', async () => {
  const { site, scenarios, confluence } = await seedingSetup();
  const res = await confluence().seed();
  assert.deepEqual(res.spaces, { process: 'PATEST', ...CONFLUENCE_CONFIG.domainSpaceKeys });
  assert.equal(site.spaces.size, 6);
  const processTitles = scenarios.shared.pages.map((p) => `PA-TEST ${p.title}`.replace('PA-TEST PA-TEST', 'PA-TEST'));
  for (const title of processTitles) {
    const where = site.pages.filter((p) => p.title === title).map((p) => p.space);
    assert.deepEqual(where, ['PATEST'], title);
  }
  assert.ok(!site.pages.some((p) => p.space === 'PAAD' && /definition of done|checklist|ISO|ASPICE/i.test(p.title)));
});

// @doppel:req R105 -- a second run over the same site and ledger sends no Confluence write
test('a second run creates zero spaces and pages', async () => {
  const { site, confluence } = await seedingSetup();
  await confluence().seed();
  const before = site.commands.length;
  const again = await confluence().seed();
  assert.equal(site.commands.slice(before).filter((c) => WRITE_OPS.test(c.op)).length, 0);
  assert.equal(again.spacesCreated + again.pagesCreated, 0);
});
// @doppel:end block=confluence-seeder
