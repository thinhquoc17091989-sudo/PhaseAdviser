import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fc from 'fast-check';
import { writeExpectedResults, readExpectedResults } from '../src/expected-results.js';

// @doppel:begin block=expected-results req=R102,R106,R111 design=phase-advisor-test-env/verification
const str = fc.string({ maxLength: 20 });
const key = fc.stringMatching(/^PA[SKVHA]-[0-9]{1,3}$/);

const styleArb = fc.record({ style: str, projectKey: str, expectedStyle: str, expectedDepth: str });
const problemArb = fc.record({
  problemId: str, style: str, projectKey: str, issueRef: str,
  issueKey: fc.oneof(key, fc.constant(null)),
  finding: str, phase: str, depth: str,
});
const linkArb = fc.record({
  type: str, fromRef: str, toRef: str, fromProject: str, toProject: str,
  fromKey: fc.oneof(key, fc.constant(null)), toKey: fc.oneof(key, fc.constant(null)),
});
const expectedArb = fc.record({
  styles: fc.array(styleArb, { maxLength: 5 }),
  problems: fc.array(problemArb, { maxLength: 8 }),
  limitations: fc.array(str, { maxLength: 5 }),
  crossDomainLinks: fc.array(linkArb, { maxLength: 3 }),
}).chain((base) => fc.oneof(
  fc.constant(base),
  fc.dictionary(str.filter((k) => k.length > 0 && k !== '__proto__'), str, { maxKeys: 3 })
    .map((fallbacks) => ({ ...base, fallbacks })),
));

// @doppel:req R106 -- Feature: phase-advisor-test-env, Property 8: Expected-results round trip (write then read gives an equal value)
test('Feature: phase-advisor-test-env, Property 8: Expected-results round trip (file)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pa-expected-'));
  try {
    await fc.assert(
      fc.asyncProperty(expectedArb, async (value) => {
        const path = join(dir, 'nested', 'expected-results.json');
        await writeExpectedResults(value, path);
        assert.deepEqual(await readExpectedResults(path), value);
      }),
      { numRuns: 100 },
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// @doppel:req R106 -- Feature: phase-advisor-test-env, Property 8: Expected-results round trip (JSON serialise and parse)
test('Feature: phase-advisor-test-env, Property 8: Expected-results round trip (JSON)', () => {
  fc.assert(
    fc.property(expectedArb, (value) => {
      assert.deepEqual(JSON.parse(JSON.stringify(value, null, 2)), value);
    }),
    { numRuns: 100 },
  );
});
// @doppel:end block=expected-results
