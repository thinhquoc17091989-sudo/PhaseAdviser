import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, checkAllowlist, guard, ConfigError, DEMO_ALLOWLIST } from '../src/config-guard.js';

// @doppel:begin block=config-guard req=R105,R107,R109,R111 design=phase-advisor-test-env/run-control
const SITE = 'https://one-atlas-ibep.atlassian.net';
const good = () => ({
  siteUrl: SITE, allowlist: [...DEMO_ALLOWLIST], twgProfile: 'default', spaceKey: 'PATEST',
  projectKeys: { scrum: 'PAS', kanban: 'PAK', vmodel: 'PAV', hybrid: 'PAH', adhoc: 'PAA' },
  domainSpaceKeys: { scrum: 'PASD', kanban: 'PAKD', vmodel: 'PAVD', hybrid: 'PAHD', adhoc: 'PAAD' },
  graphWaitSeconds: 300, pollTimeoutSeconds: 600, resultsDir: 'test-env/results', reportSource: 'action',
});
async function write(obj) {
  const dir = await mkdtemp(join(tmpdir(), 'cg-'));
  const p = join(dir, 'config.json');
  await writeFile(p, typeof obj === 'string' ? obj : JSON.stringify(obj));
  return p;
}

// @doppel:req R109 -- a valid config loads
test('loads a valid config', async () => {
  const c = await loadConfig(await write(good()));
  assert.equal(c.siteUrl, SITE);
});

// @doppel:req R109 -- a missing field is rejected before any request
test('rejects a missing field and names it', async () => {
  const c = good();
  delete c.twgProfile;
  delete c.projectKeys.adhoc;
  await assert.rejects(loadConfig(await write(c)), (e) =>
    e instanceof ConfigError && e.fields.includes('missing field: twgProfile') &&
    e.fields.includes('missing field: projectKeys.adhoc'));
});

// @doppel:req R109 -- invalid JSON is rejected
test('rejects invalid JSON', async () => {
  await assert.rejects(loadConfig(await write('{nope')), ConfigError);
});

// @doppel:req R105,R111 -- allowlisted site gets write permission; dry-run withholds it
test('allows the demo site', () => {
  assert.deepEqual(checkAllowlist(good()), { ok: true, writeAllowed: true, site: SITE });
  assert.equal(checkAllowlist(good(), { dryRun: true }).writeAllowed, false);
  assert.equal(checkAllowlist({ ...good(), siteUrl: SITE.toUpperCase() + '/' }).ok, true);
});

// @doppel:req R105,R111 -- refuse unknown site, empty or missing allowlist, naming the URL
test('refuses unknown site and empty or missing allowlist', () => {
  const other = checkAllowlist({ ...good(), siteUrl: 'https://evil.atlassian.net' });
  assert.equal(other.ok, false);
  assert.match(other.refusal, /https:\/\/evil\.atlassian\.net/);
  for (const allowlist of [[], undefined, [''], 'x']) {
    const r = checkAllowlist({ ...good(), allowlist });
    assert.equal(r.ok, false);
    assert.match(r.refusal, new RegExp(SITE.replace(/\./g, '\\.')));
  }
});

// @doppel:req R107 -- guard loads then checks
test('guard returns config and refusal', async () => {
  const c = { ...good(), allowlist: [] };
  const r = await guard(await write(c));
  assert.equal(r.ok, false);
  assert.equal(r.config.siteUrl, SITE);
});
// @doppel:end block=config-guard
