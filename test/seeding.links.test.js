import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seedingSetup, CONFLUENCE_CONFIG, WRITE_OPS } from './support/seeding-site.js';

// @doppel:begin block=link-seeder req=R103,R104,R105,R110,R111 design=phase-advisor-test-env/seeding
// Jira and Confluence are seeded first, so the ledger holds the keys and ids the site really returned.
async function seeded() {
  const ctx = await seedingSetup();
  await ctx.jira.seedAll(ctx.all);
  await ctx.confluence().seed();
  return ctx;
}

// @doppel:req R104 -- the cross-domain depends-on link joins an infotainment issue and a brake ECU issue by real keys
test('cross-domain link has a PAH key on one end and a PAV key on the other, exactly once', async () => {
  const { site, links, scenarios } = await seeded();
  await links.seed(scenarios);
  const cross = site.issueLinks.filter((l) => /^PAH-/.test(l.id) !== /^PAH-/.test(l.targetId) && /^(PAH|PAV)-/.test(l.id) && /^(PAH|PAV)-/.test(l.targetId));
  assert.equal(cross.length, scenarios.styles.hybrid.crossDomainLinks.length);
  const knownKeys = new Set(site.issues.map((i) => i.key));
  for (const l of cross) {
    assert.ok(knownKeys.has(l.id) && knownKeys.has(l.targetId));
    assert.deepEqual([l.id, l.targetId].map((k) => k.split('-')[0]).sort(), ['PAH', 'PAV']);
  }
});

// @doppel:req R103,R110 -- a page is linked only to issues of its own project; no link touches Ad hoc process pages
test('page links never cross a project boundary', async () => {
  const { site, links, scenarios } = await seeded();
  await links.seed(scenarios);
  assert.ok(site.pageLinks.length > 0);
  const spaceOfPage = new Map(site.pages.map((p) => [p.id, p.space]));
  const projectOfDomainSpace = Object.fromEntries(
    Object.entries(CONFLUENCE_CONFIG.domainSpaceKeys).map(([style, space]) => [space, scenarios.styles[style].projectKey]));
  for (const { issue, page } of site.pageLinks) {
    const space = spaceOfPage.get(page);
    assert.ok(space, `page ${page} exists`);
    if (projectOfDomainSpace[space]) assert.equal(issue.split('-')[0], projectOfDomainSpace[space], `${page} in ${space}`);
  }
  const adhocProcess = site.pageLinks.filter((l) => l.issue.startsWith('PAA-') && spaceOfPage.get(l.page) === 'PATEST');
  assert.equal(adhocProcess.length, 0);
});

// @doppel:req R105 -- a second link run over the real site sends no write
test('a second run creates zero links', async () => {
  const { site, links, scenarios } = await seeded();
  const first = await links.seed(scenarios);
  assert.ok(first.created > 0);
  const before = site.commands.length;
  const second = await links.seed(scenarios);
  assert.equal(second.created, 0);
  assert.equal(site.commands.slice(before).filter((c) => WRITE_OPS.test(c.op)).length, 0);
});
// @doppel:end block=link-seeder
