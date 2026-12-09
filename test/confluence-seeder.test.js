import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConfluenceSeeder, ConfluenceSeedError, withPrefix } from '../src/confluence-seeder.js';
import { createLedger } from '../src/ledger.js';
import { loadScenarios } from '../src/scenario-files.js';

// @doppel:begin block=confluence-seeder req=R103,R105,R108,R110,R111 design=phase-advisor-test-env/seeding
const SITE = 'https://one-atlas-ibep.atlassian.net';
const config = {
  spaceKey: 'PATEST',
  domainSpaceKeys: { scrum: 'PASD', kanban: 'PAKD', vmodel: 'PAVD', hybrid: 'PAHD', adhoc: 'PAAD' },
};

// In-memory Confluence behind the twg command paths the seeder uses.
function memorySite(initialSpaces = {}) {
  const spaces = new Map(Object.entries(initialSpaces)); // key -> name
  const pages = []; // { id, space, title, body }
  const commands = [];
  let n = 100;
  return {
    commands, spaces, pages,
    async run(op, flags = {}) {
      commands.push({ op, flags });
      if (op === 'confluence space get') {
        const key = flags.args[0];
        if (!spaces.has(key)) throw new Error('not found');
        return { key, name: spaces.get(key) };
      }
      if (op === 'confluence space create') { spaces.set(flags.key, flags.name); return { key: flags.key }; }
      if (op === 'confluence content list') return pages.filter((p) => p.space === flags.space).map(({ id, title }) => ({ id, title }));
      if (op === 'confluence content create') {
        const id = String(n++);
        pages.push({ id, space: flags.spaceId, title: flags.title, body: flags.body });
        return { id };
      }
      throw new Error(`unexpected ${op}`);
    },
  };
}

async function setup(site = memorySite()) {
  const dir = mkdtempSync(join(tmpdir(), 'pa-conf-'));
  const ledger = createLedger({ path: join(dir, 'ledger.json'), siteUrl: SITE }).load();
  const scenarios = await loadScenarios('test-env/scenarios');
  return { site, ledger, scenarios, seeder: createConfluenceSeeder({ adapter: site, ledger, config, scenarios }) };
}

// @doppel:req R108 -- five domain spaces plus the process space, all PA-TEST prefixed with dummy pages
test('creates the process space and five domain spaces with prefixed titles and dummy statements', async () => {
  const { site, seeder } = await setup();
  await seeder.seed();
  assert.deepEqual([...site.spaces.keys()].sort(), ['PAAD', 'PAHD', 'PAKD', 'PASD', 'PATEST', 'PAVD']);
  for (const name of site.spaces.values()) assert.ok(name.startsWith('PA-TEST'));
  assert.ok(site.pages.length > 0);
  for (const p of site.pages) {
    assert.ok(p.title.startsWith('PA-TEST'), p.title);
    assert.match(p.body, /dummy data/i);
  }
});

// @doppel:req R110 -- no process pages in the Ad hoc domain space
test('Ad hoc domain space holds no process pages', async () => {
  const { site, seeder, scenarios } = await setup();
  await seeder.seed();
  const processTitles = new Set(scenarios.shared.pages.map((p) => withPrefix(p.title)));
  for (const p of site.pages.filter((x) => x.space === 'PAAD')) assert.ok(!processTitles.has(p.title));
});

test('refuses process pages in the Ad hoc domain space', async () => {
  const { seeder, scenarios } = await setup();
  scenarios.styles.adhoc.domainSpace.pages.push({ ref: 'x', title: 'DoD', kind: 'definition-of-done', body: 'x' });
  await assert.rejects(seeder.seed({ styles: ['adhoc'] }), ConfluenceSeedError);
});

// @doppel:req R105 -- a second run creates nothing
test('a second run creates zero spaces and pages', async () => {
  const { site, seeder, ledger, scenarios } = await setup();
  await seeder.seed();
  const writes = () => site.commands.filter((c) => /create$/.test(c.op)).length;
  const before = writes();
  const second = createConfluenceSeeder({ adapter: site, ledger, config, scenarios });
  await second.seed();
  assert.equal(writes(), before);
});

// @doppel:req R105 -- with an empty ledger, marker search adopts existing spaces and pages
test('adopts marked spaces and pages found on the site when the ledger is empty', async () => {
  const { site, seeder } = await setup();
  await seeder.seed();
  const created = site.commands.filter((c) => /create$/.test(c.op)).length;
  const { ledger, scenarios } = await setup(site);
  const again = createConfluenceSeeder({ adapter: site, ledger, config, scenarios });
  const res = await again.seed();
  assert.equal(site.commands.filter((c) => /create$/.test(c.op)).length, created);
  assert.ok(res.spacesAdopted > 0 && res.pagesAdopted > 0);
});

test('stops when a space key exists without the PA-TEST marker', async () => {
  const { seeder } = await setup(memorySite({ PATEST: 'Somebody else' }));
  await assert.rejects(seeder.seed(), /PATEST.*marker/);
});
// @doppel:req R105 -- the real twg answers wrap the payload in data and a create may return no id
test('wrapped twg answers: pages are found in data.results and a missing id is looked up by title', async () => {
  const inner = memorySite();
  const site = {
    ...inner,
    async run(op, flags = {}) {
      const answer = await inner.run(op, flags);
      if (op === 'confluence content create') { await inner.run('confluence content list', { space: flags.spaceId }); return { data: {} }; }
      if (op === 'confluence content list') return { data: { results: answer } };
      if (op === 'confluence space get') return { data: answer };
      return answer;
    },
  };
  const { seeder, ledger } = await setup(site);
  await seeder.seed({ styles: ['kanban'] });
  assert.ok(Object.keys(ledger.counts()).length > 0 && ledger.counts().pages > 0);
  const created = inner.commands.filter((c) => c.op === 'confluence content create').length;
  const { seeder: again } = await setup(site); // empty ledger: pages and spaces are adopted, not created
  await again.seed({ styles: ['kanban'] });
  assert.equal(inner.commands.filter((c) => c.op === 'confluence content create').length, created);
});// @doppel:end block=confluence-seeder
