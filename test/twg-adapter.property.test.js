import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { createTwgAdapter, TwgError, OP_ALIASES } from '../src/twg-adapter.js';

// @doppel:begin block=twg-adapter req=R105,R109,R111 design=phase-advisor-test-env
const RUNS = { numRuns: 100 };
const noWait = async () => {};

const opArb = fc.oneof(
  fc.constantFrom(...Object.keys(OP_ALIASES)),
  fc.constantFrom('jira workitem create-bulk', 'confluence content create', 'jira space create', 'jira workitem get'),
);
const flagsArb = fc.dictionary(
  fc.constantFrom('project', 'jql', 'summary', 'labels', 'issueKey', 'limit'),
  fc.oneof(fc.string({ maxLength: 20 }), fc.integer(), fc.boolean()),
);
const siteArb = fc.webUrl({ validSchemes: ['https'], withFragments: false, withQueryParameters: false });

// @doppel:req R109 -- a failed call reports the operation name and exit status, never the output body
test('Feature: phase-advisor-test-env, Property 11: Failures report the operation and status only', async () => {
  await fc.assert(
    fc.asyncProperty(
      opArb,
      fc.integer({ min: 1, max: 255 }),
      fc.stringMatching(/^[A-Za-z0-9 ]{6,40}$/),
      fc.stringMatching(/^[A-Za-z0-9 ]{6,40}$/),
      async (op, status, outBody, errBody) => {
        const stdout = `ZQXOUT ${outBody}`;
        const stderr = `ZQXERR ${errBody}`;
        const adapter = createTwgAdapter({
          site: 'https://one-atlas-ibep.atlassian.net',
          spawn: async () => ({ status, stdout, stderr }),
          sleep: noWait,
        });
        await assert.rejects(adapter.run(op, {}), (err) => {
          assert.ok(err instanceof TwgError);
          assert.equal(err.operation, op);
          assert.equal(err.exitStatus, status);
          assert.ok(err.message.includes(op));
          assert.ok(err.message.includes(String(status)));
          assert.ok(!err.message.includes('ZQX'));
          assert.ok(!err.message.includes(outBody));
          assert.ok(!err.message.includes(errBody));
          return true;
        });
      },
    ),
    RUNS,
  );
});

// @doppel:req R109 -- unparsable output on exit 0 is an error without the body
test('Feature: phase-advisor-test-env, Property 11: Unparsable output reports the operation only', async () => {
  await fc.assert(
    fc.asyncProperty(opArb, fc.stringMatching(/^[A-Za-z]{8,30}$/), async (op, body) => {
      const stdout = `ZQX not json ${body}`;
      const adapter = createTwgAdapter({
        site: 'https://one-atlas-ibep.atlassian.net',
        spawn: async () => ({ status: 0, stdout, stderr: '' }),
        sleep: noWait,
      });
      await assert.rejects(adapter.run(op, {}), (err) => {
        assert.ok(err instanceof TwgError);
        assert.ok(err.message.includes(op));
        assert.ok(!err.message.includes('ZQX'));
        assert.ok(!err.message.includes(body));
        return true;
      });
    }),
    RUNS,
  );
});

// @doppel:req R111 -- every twg invocation carries --site with an allowlisted value
test('Feature: phase-advisor-test-env, Property 20: Every twg call carries --site from the allowlist', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.uniqueArray(siteArb, { minLength: 1, maxLength: 4 }),
      fc.nat(),
      fc.array(fc.tuple(opArb, flagsArb), { minLength: 1, maxLength: 8 }),
      fc.boolean(),
      async (allowlist, pick, calls, withProfile) => {
        const site = allowlist[pick % allowlist.length];
        const seen = [];
        const adapter = createTwgAdapter({
          site,
          allowlist,
          profile: withProfile ? 'demo' : undefined,
          spawn: async (_cmd, args) => {
            seen.push(args);
            return { status: 0, stdout: '{}', stderr: '' };
          },
          sleep: noWait,
        });
        for (const [op, flags] of calls) await adapter.run(op, flags);
        assert.equal(seen.length, calls.length);
        for (const args of seen) {
          const i = args.indexOf('--site');
          assert.equal(i, 0);
          assert.ok(allowlist.includes(args[i + 1]));
          assert.equal(args[i + 1], site);
          assert.equal(args.filter((a) => a === '--site').length, 1);
        }
        for (const c of adapter.commands) assert.ok(allowlist.includes(c.site));
      },
    ),
    RUNS,
  );
});

// @doppel:req R111 -- a site outside the allowlist is refused before any spawn
test('Feature: phase-advisor-test-env, Property 20: A site off the allowlist never spawns', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.uniqueArray(siteArb, { minLength: 2, maxLength: 4 }),
      opArb,
      async (urls, op) => {
        const [site, ...allowlist] = urls;
        let spawned = 0;
        const spawn = async () => {
          spawned += 1;
          return { status: 0, stdout: '{}', stderr: '' };
        };
        try {
          const adapter = createTwgAdapter({ site, allowlist, spawn, sleep: noWait });
          await adapter.run(op, {});
          assert.fail('expected refusal');
        } catch (err) {
          assert.ok(err instanceof TwgError);
        }
        assert.equal(spawned, 0);
      },
    ),
    RUNS,
  );
});
// @doppel:end block=twg-adapter
