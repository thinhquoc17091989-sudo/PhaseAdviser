import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildFoundEvidence, filterTopicEvidence, formatOperationError, readGraphRelations, readStateInputs,
  toDepthEvidence, toOperationError, wantedNamesFor,
} from '../src/context.js';
import { findGaps } from '../src/gaps.js';
import { buildTopicCql, buildTopicJql } from '../src/query.js';
import { checkState } from '../src/state.js';

// @doppel:begin block=context-actions req=R1,R2,R3,R4,R6,R8,R13,R20 design=codegeist-phase-advisor/evidence

const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const fail = (status) => ({ ok: false, status, json: async () => { throw new Error('body must not be read'); } });

// @doppel:req R8 -- escaped topic queries
test('buildTopicJql escapes terms and adds topic terms and link types', () => {
  const jql = buildTopicJql(
    { issueKey: 'PA-1', components: ['COM'] },
    { jqlTerms: ['safety" OR x = y', 'hazard'], linkTypes: ['is tested by'] },
  );
  assert.match(jql, /^statusCategory = Done AND key != "PA-1" AND \(component in \("COM"\)\) AND \(/);
  assert.match(jql, /summary ~ "hazard"/);
  assert.match(jql, /issueLinkType in \("is tested by"\)/);
  assert.ok(!jql.includes('safety"'));
  assert.equal(buildTopicJql({ issueKey: 'PA-1' }, {}), null);
});

test('buildTopicCql needs topic terms and merges profile terms', () => {
  const cql = buildTopicCql({ components: ['COM'] }, { cqlTerms: ['gate"x'] }, { terms: ['ASPICE'] });
  assert.match(cql, /^type = page AND /);
  assert.match(cql, /"gate x"/);
  assert.match(cql, /"ASPICE"/);
  assert.equal(buildTopicCql({ components: ['COM'] }, { cqlTerms: [] }, {}), null);
});

// @doppel:req R2,R13 -- topic evidence is a subset of total evidence
test('filterTopicEvidence returns a subset of the total evidence', () => {
  const total = {
    similarIssues: [{ summary: 'Hazard analysis gap' }, { summary: 'Button colour' }],
    processPages: [{ title: 'Safety gate', excerpt: '' }, { title: 'Lunch', excerpt: '' }],
    graphRelations: [{ type: 'is tested by' }, { type: 'relates to' }],
  };
  const topic = filterTopicEvidence(total, { jqlTerms: ['hazard'], cqlTerms: ['gate'], linkTypes: ['is tested by'] });
  assert.equal(topic.similarIssues.length, 1);
  assert.equal(topic.processPages.length, 1);
  assert.equal(topic.graphRelations.length, 1);
  const depth = toDepthEvidence(topic, { topic: 'safety' });
  assert.ok(depth.similarIssues <= total.similarIssues.length);
  assert.equal(depth.topic, 'safety');
});

// @doppel:req R6 -- no response body in errors
test('error formatting names the operation and status only', () => {
  assert.equal(formatOperationError('search Confluence', 503), 'Unable to search Confluence. The product returned status 503.');
  const err = toOperationError('read x', { status: 404, body: 'secret tenant data', text: () => 'secret' });
  assert.deepEqual(Object.keys(err).sort(), ['message', 'operation', 'status']);
  assert.ok(!JSON.stringify(err).includes('secret'));
});

// @doppel:req R4 -- graph fallback
test('graph read falls back to graphUnavailable on missing client, failure or empty result', async () => {
  assert.equal((await readGraphRelations({}, 'PA-1')).graphUnavailable, true);
  assert.equal((await readGraphRelations({ graph: async () => { throw new Error('x'); } }, 'PA-1')).graphUnavailable, true);
  assert.equal((await readGraphRelations({ graph: async () => [] }, 'PA-1')).graphUnavailable, true);
  const good = await readGraphRelations({ graph: async () => [{ type: 'impacts' }, { type: 'other' }] }, 'PA-1', { linkTypes: ['impacts'] });
  assert.equal(good.graphUnavailable, false);
  assert.deepEqual(good.relations, [{ type: 'impacts' }]);
});

// @doppel:req R20 -- reads feed checkState
test('readStateInputs produces the shapes checkState expects', async () => {
  const issue = {
    key: 'pa-2',
    fields: {
      status: { name: 'In Test', statusCategory: { key: 'indeterminate' } },
      resolution: null,
      parent: { key: 'PA-1', fields: { status: { name: 'Done', statusCategory: { key: 'done' } } } },
      issuelinks: [{ type: { inward: 'is blocked by', outward: 'blocks' }, inwardIssue: { key: 'A-9', fields: { status: { statusCategory: { key: 'new' } } } } }],
    },
  };
  const client = {
    jira: async (path) => {
      if (path.includes('/changelog')) {
        return ok({ values: [
          { created: '2026-01-02', items: [{ field: 'status', fromString: 'In Progress', toString: 'In Test' }] },
          { created: '2026-01-01', items: [{ field: 'status', fromString: 'To Do', toString: 'In Progress' }] },
        ] });
      }
      if (path.includes('/search/jql')) return ok({ issues: [{ key: 'A-3', fields: { status: { name: 'To Do', statusCategory: { key: 'new' } } } }] });
      return ok(issue);
    },
  };
  const inputs = await readStateInputs(client, 'pa-2');
  assert.deepEqual(inputs.changelog.map((m) => m.to), ['implementation', 'test']);
  assert.equal(inputs.parent.phase, 'done');
  assert.deepEqual(inputs.links, [{ type: 'is blocked by', key: 'A-9', statusCategoryKey: 'new' }]);
  const result = checkState(inputs.issue, inputs.changelog, inputs.parent, inputs.children, inputs.links, { allowedBackward: [] });
  assert.ok(result.findings.some((f) => f.check === 'parent-ahead'));
});

test('a failed read gives null input, is reported without a body, and checks are skipped', async () => {
  const client = { jira: async (path) => (path.includes('/changelog') ? fail(500) : ok({ key: 'pa-2', fields: { status: { name: 'To Do', statusCategory: { key: 'new' } } } })) };
  const inputs = await readStateInputs(client, 'pa-2');
  assert.equal(inputs.changelog, null);
  assert.equal(inputs.errors[0].status, 500);
  const result = checkState(inputs.issue, inputs.changelog, inputs.parent, inputs.children, inputs.links, {});
  assert.ok(result.notRun.some((n) => n.check === 'skipped-phase'));
});

// @doppel:req R20 -- issue facts in the found-item shape of findGaps
test('buildFoundEvidence yields items findGaps understands', () => {
  const model = { phases: [{ phase: 'test', actions: [
    { id: 'link-test-cases', evidence: [{ kind: 'link', name: 'is tested by' }] },
    { id: 'record-regression-result', evidence: [{ kind: 'page', name: 'test plan' }] },
    { id: 'approve', evidence: [{ kind: 'field', name: 'labels:approved' }] },
  ] }] };
  const issue = { fields: {
    labels: ['approved'],
    status: { statusCategory: { key: 'indeterminate' } },
    issuelinks: [{ type: { inward: 'is tested by', outward: 'tests' }, inwardIssue: { key: 'T-1', fields: { status: { statusCategory: { key: 'done' } } } } }],
  } };
  const wanted = wantedNamesFor(model, 'test');
  assert.deepEqual(wanted.page, ['test plan']);
  const found = buildFoundEvidence(issue, { pages: [], wantedNames: wanted });
  assert.deepEqual(findGaps(model, 'test', found).map((g) => g.actionId), ['record-regression-result']);
  const withPage = buildFoundEvidence(issue, { pages: [{ title: 'Release Test Plan' }], wantedNames: wanted });
  assert.deepEqual(findGaps(model, 'test', withPage), []);
});
// @doppel:end block=context-actions
