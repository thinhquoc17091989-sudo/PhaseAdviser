import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import { filterTopicEvidence, formatOperationError, shapeKnowledgePages, toDepthEvidence, toOperationError } from '../src/context.js';
import { buildKnowledgeCql, buildSimilarIssuesJql, buildTopicCql, buildTopicJql, sanitizeTerm } from '../src/query.js';
import { rankSimilarIssues } from '../src/rank.js';

// @doppel:begin block=context-actions req=R2,R6,R8,R13 design=codegeist-phase-advisor/evidence
const RUNS = { numRuns: 100 };

const word = fc.stringMatching(/^[a-z]{1,8}$/);
const nonBlank = fc.stringMatching(/^[A-Za-z0-9]{1,12}$/);
// Strings rich in JQL/CQL special characters.
const nastyArb = fc.string({ unit: fc.constantFrom('"', "'", '\\', '(', ')', '~', '=', '!', '&', '|', ',', ';', ' ', 'a', 'B', '7', '_', '-', 'é', '\n'), maxLength: 30 });
const quotesBalanced = (s) => (s.match(/"/g) ?? []).length % 2 === 0;

// @doppel:req R2,R8 -- Property 2
test('Feature: codegeist-phase-advisor, Property 2: Ranking is bounded, ordered and evidenced', () => {
  // **Validates: Requirements 2.1, 8.2**
  const candidateArb = fc.record({
    key: nonBlank,
    summary: fc.array(word, { maxLength: 5 }).map((w) => w.join(' ')),
    issueType: fc.constantFrom('Bug', 'Story', 'Task'),
    components: fc.array(fc.constantFrom('Alpha', 'beta', 'Gamma', 'delta'), { maxLength: 3 }),
    labels: fc.array(fc.constantFrom('x', 'Y', 'z', 'w'), { maxLength: 3 }),
  });
  const sourceArb = fc.record({
    components: fc.array(fc.constantFrom('alpha', 'BETA', 'gamma'), { maxLength: 3 }),
    labels: fc.array(fc.constantFrom('x', 'y', 'q'), { maxLength: 3 }),
    keywords: fc.array(word, { maxLength: 4 }),
    issueType: fc.constantFrom('Bug', 'Story', 'Task'),
  });
  fc.assert(
    fc.property(sourceArb, fc.array(candidateArb, { maxLength: 25 }), fc.integer({ min: 0, max: 12 }), (source, candidates, limit) => {
      const result = rankSimilarIssues(source, candidates, limit);
      assert.ok(result.length <= limit);
      for (let i = 1; i < result.length; i += 1) assert.ok(result[i - 1].score >= result[i].score);
      for (const r of result) assert.ok(Array.isArray(r.matchedOn) && r.matchedOn.length > 0);
      assert.deepEqual(rankSimilarIssues(source, candidates, limit), result);
    }),
    RUNS,
  );
});

// @doppel:req R2 -- Property 3
test('Feature: codegeist-phase-advisor, Property 3: Knowledge page shaping is bounded and complete', async () => {
  // **Validates: Requirements 2.2**
  const maybe = (arb) => fc.option(arb, { nil: undefined });
  const resultArb = fc.record({
    title: maybe(fc.string({ maxLength: 20 })),
    content: maybe(fc.record({ title: maybe(fc.string({ maxLength: 20 })) })),
    excerpt: maybe(fc.string({ maxLength: 600 })),
    url: maybe(fc.string({ maxLength: 30 })),
    lastModified: maybe(fc.string({ maxLength: 20 })),
    resultGlobalContainer: maybe(fc.record({ title: maybe(fc.string({ maxLength: 15 })) })),
  });
  const rawArb = fc.record({ results: maybe(fc.array(resultArb, { maxLength: 25 })), _links: maybe(fc.record({ base: maybe(fc.constant('https://x.atlassian.net/wiki')) })) });

  fc.assert(
    fc.property(rawArb, (raw) => {
      const pages = shapeKnowledgePages(raw);
      assert.ok(pages.length <= 10);
      for (const p of pages) {
        for (const field of ['title', 'space', 'excerpt', 'url']) {
          assert.equal(typeof p[field], 'string', field);
          assert.ok(p[field].length > 0, field);
        }
      }
    }),
    RUNS,
  );
});

// @doppel:req R6 -- Property 4
test('Feature: codegeist-phase-advisor, Property 4: Error messages name the operation and status, never the body', () => {
  // **Validates: Requirements 6.5**
  const opArb = fc.stringMatching(/^[a-z]{3,10}( [a-z]{3,10}){0,3}$/);
  // A body marker that cannot occur in the operation text or the template.
  const bodyArb = fc.stringMatching(/^[A-Z0-9]{8,24}$/).map((s) => `#${s}#`);
  fc.assert(
    fc.property(opArb, fc.integer({ min: 100, max: 599 }), bodyArb, (operation, status, body) => {
      const response = { ok: false, status, text: async () => body, json: async () => ({ message: body }), body };
      for (const message of [formatOperationError(operation, status), toOperationError(operation, response).message]) {
        assert.ok(message.includes(operation));
        assert.ok(message.includes(String(status)));
        assert.ok(!message.includes(body));
      }
    }),
    RUNS,
  );
});

// @doppel:req R8 -- Property 5
test('Feature: codegeist-phase-advisor, Property 5: Query sanitization prevents injection', () => {
  // **Validates: Requirements 8.2, 8.3**
  fc.assert(
    fc.property(
      nastyArb, fc.array(nastyArb, { maxLength: 4 }), fc.array(nastyArb, { maxLength: 3 }), fc.array(nastyArb, { maxLength: 3 }),
      (input, a, b, c) => {
        assert.match(sanitizeTerm(input), /^[\p{L}\p{N}\s_-]*$/u);
        const queries = [
          buildSimilarIssuesJql({ issueKey: 'PA-1', components: a, labels: b, keywords: c }),
          buildKnowledgeCql([input, ...a]),
          buildTopicJql({ issueKey: 'PA-1', components: a, labels: b, keywords: c }, { jqlTerms: [input, ...c], linkTypes: b }),
          buildTopicCql({ components: a }, { cqlTerms: [input, ...c] }, { terms: b }),
        ];
        for (const q of queries) if (q !== null) assert.ok(quotesBalanced(q), q);
      },
    ),
    RUNS,
  );
});

// @doppel:req R2,R13 -- Property 14
test('Feature: codegeist-phase-advisor, Property 14: Topic evidence never exceeds total evidence', () => {
  // **Validates: Requirements 13.3, 13.4**
  const termArb = fc.constantFrom('safety', 'hazard', 'gate', 'test', 'Release', 'x');
  const text = fc.array(fc.constantFrom('safety', 'hazard', 'gate', 'test', 'release', 'misc', 'plan'), { maxLength: 4 }).map((w) => w.join(' '));
  const evidenceArb = fc.record({
    similarIssues: fc.array(fc.record({ summary: text, labels: fc.array(termArb, { maxLength: 2 }), components: fc.array(termArb, { maxLength: 2 }) }), { maxLength: 10 }),
    processPages: fc.array(fc.record({ title: text, excerpt: text }), { maxLength: 10 }),
    graphRelations: fc.array(fc.record({ type: fc.constantFrom('is tested by', 'blocks', 'relates to', 'Impacts') }), { maxLength: 10 }),
    graphUnavailable: fc.boolean(),
  });
  const specArb = fc.record({
    jqlTerms: fc.array(termArb, { maxLength: 3 }),
    cqlTerms: fc.array(termArb, { maxLength: 3 }),
    linkTypes: fc.array(fc.constantFrom('is tested by', 'blocks', 'impacts', 'depends on'), { maxLength: 3 }),
  });
  fc.assert(
    fc.property(evidenceArb, specArb, (evidence, spec) => {
      const filtered = filterTopicEvidence(evidence, spec);
      for (const k of ['similarIssues', 'processPages', 'graphRelations']) {
        assert.ok(filtered[k].every((item) => evidence[k].includes(item)), k);
        assert.ok(filtered[k].length <= evidence[k].length, k);
      }
      const counts = toDepthEvidence(filtered, { topic: 't' });
      assert.ok(counts.similarIssues <= evidence.similarIssues.length);
      assert.ok(counts.processPages <= evidence.processPages.length);
      assert.ok(counts.graphRelations <= evidence.graphRelations.length);
    }),
    RUNS,
  );
});
// @doppel:end block=context-actions
