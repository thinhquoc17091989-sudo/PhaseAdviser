import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { checkAllowlist, normalizeSite, runPreflight } from '../src/config-guard.js';
import { createFakeTwgAdapter } from './support/fake-twg-adapter.js';

// @doppel:begin block=config-guard req=R105,R107,R109,R111 design=phase-advisor-test-env/run-control

const host = fc.stringMatching(/^[a-z][a-z0-9-]{0,12}[a-z0-9]$/);
const siteUrl = host.map((h) => `https://${h}.atlassian.net`);

// A site and an allowlist that does not contain it (after the guard's normalisation).
const unknownSiteCase = fc
  .record({ site: siteUrl, list: fc.array(siteUrl, { maxLength: 5 }) })
  .filter(({ site, list }) => !list.map(normalizeSite).includes(normalizeSite(site)));

// An allowlist that is empty or missing, for any site.
const noAllowlistCase = fc.record({
  site: siteUrl,
  allowlist: fc.constantFrom(undefined, null, []),
});

const baseConfig = (site, allowlist) => ({ siteUrl: site, ...(allowlist === undefined ? {} : { allowlist }) });

// Feature: phase-advisor-test-env, Property 5: Guard refuses unknown sites before any write
// @doppel:req R105,R111 -- unknown site is refused, names the URL, adapter records zero writes
test('Property 5: a site not on the allowlist is refused by name and nothing is written', async () => {
  await fc.assert(
    fc.asyncProperty(unknownSiteCase, fc.boolean(), async ({ site, list }, dryRun) => {
      const config = baseConfig(site, list);
      const verdict = checkAllowlist(config, { dryRun });
      assert.equal(verdict.ok, false);
      assert.ok(verdict.refusal.includes(site));
      assert.equal(verdict.writeAllowed, undefined);

      const adapter = createFakeTwgAdapter({ site });
      const pre = await runPreflight(config, adapter, { dryRun });
      assert.equal(pre.ok, false);
      assert.equal(pre.exitCode, 2);
      assert.ok(pre.failures.some((m) => m.includes(site)));
      assert.equal(adapter.writes.length, 0);
    }),
    { numRuns: 100 },
  );
});

// Feature: phase-advisor-test-env, Property 5: Guard refuses unknown sites before any write
// @doppel:req R105,R111 -- empty or missing allowlist is refused, names the URL, adapter records zero writes
test('Property 5: an empty or missing allowlist refuses every site and nothing is written', async () => {
  await fc.assert(
    fc.asyncProperty(noAllowlistCase, fc.boolean(), async ({ site, allowlist }, dryRun) => {
      const config = baseConfig(site, allowlist);
      const verdict = checkAllowlist(config, { dryRun });
      assert.equal(verdict.ok, false);
      assert.ok(verdict.refusal.includes(site));

      const adapter = createFakeTwgAdapter({ site });
      const pre = await runPreflight(config, adapter, { dryRun });
      assert.equal(pre.ok, false);
      assert.equal(pre.exitCode, 2);
      assert.ok(pre.failures.some((m) => m.includes(site)));
      assert.equal(adapter.writes.length, 0);
    }),
    { numRuns: 100 },
  );
});

// @doppel:end block=config-guard
