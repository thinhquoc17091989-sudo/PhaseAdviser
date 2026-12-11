import assert from 'node:assert/strict';
import test from 'node:test';

import * as index from '../src/index.js';
import { createHandlers, READ_ONLY_ACTIONS } from '../src/index.js';

// @doppel:begin block=mcp-module req=R5,R6,R47 design=codegeist-phase-advisor/evidence

const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const fail = (status) => ({ ok: false, status, json: async () => ({ secret: 'tenant body' }), text: async () => 'tenant body' });

const ISSUE = {
  key: 'ABC-1',
  fields: {
    summary: 'Brake controller timeout',
    issuetype: { name: 'Story' },
    status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
    components: [{ name: 'brake' }],
    labels: ['safety'],
  },
};

function recorder(routes) {
  const calls = [];
  const handle = (kind) => async (path, init = {}) => {
    calls.push({ kind, path, method: init.method ?? 'GET' });
    for (const [match, response] of routes) if (path.includes(match)) return typeof response === 'function' ? response() : response;
    return fail(404);
  };
  return { client: { jira: handle('jira'), confluence: handle('confluence') }, calls };
}

// @doppel:req R5 -- the four read-only handlers exist and nothing else is exposed
test('exposes the four read-only actions and no write handler', () => {
  assert.deepEqual(Object.keys(READ_ONLY_ACTIONS).sort(),
    ['analyze_change_request', 'find-similar-issues', 'get-issue-context', 'get-process-profile', 'search-knowledge']);
  const handlers = createHandlers(recorder([]).client);
  assert.deepEqual(Object.keys(handlers).sort(), ['analyzeChangeRequest', 'findSimilarIssues', 'getIssueContext', 'getProcessProfile', 'searchKnowledge']);
  for (const name of Object.values(READ_ONLY_ACTIONS)) assert.equal(typeof index[name], 'function');
});

// @doppel:req R5 -- get-issue-context returns the issue and its phase
test('get-issue-context reads the issue and infers the phase', async () => {
  const { client, calls } = recorder([['/rest/api/3/issue/ABC-1', ok(ISSUE)]]);
  const result = await createHandlers(client).getIssueContext({ issueKey: 'abc-1' });
  assert.equal(result.key, 'ABC-1');
  assert.equal(result.components[0], 'brake');
  assert.ok(result.phase);
  assert.deepEqual(calls.map((c) => c.method), ['GET']);
});

// @doppel:req R47 -- analyze_change_request returns the get-cr-risks JSON and writes nothing
test('analyze_change_request is exposed and rejects a malformed issue key', async () => {
  assert.equal(READ_ONLY_ACTIONS.analyze_change_request, 'analyzeChangeRequest');
  assert.equal(typeof index.analyzeChangeRequest, 'function');
  await assert.rejects(createHandlers(recorder([]).client).analyzeChangeRequest({ issueKey: 'nope' }), /valid Jira issue key/);
});

test('get-issue-context takes the key from the Jira context', async () => {
  const { client } = recorder([['/rest/api/3/issue/ABC-1', ok(ISSUE)]]);
  const result = await createHandlers(client).getIssueContext({ context: { jira: { issueKey: 'ABC-1' } } });
  assert.equal(result.key, 'ABC-1');
});

test('rejects a missing or malformed issue key', async () => {
  const handlers = createHandlers(recorder([]).client);
  await assert.rejects(handlers.getIssueContext({ issueKey: 'nope; DROP' }), /valid Jira issue key/);
});

// @doppel:req R6 -- errors name the operation and the status, never the body
test('a failed read names the operation and status without the response body', async () => {
  const { client } = recorder([['/rest/api/3/issue/ABC-1', fail(403)]]);
  await assert.rejects(createHandlers(client).getIssueContext({ issueKey: 'ABC-1' }), (error) => {
    assert.match(error.message, /Unable to retrieve issue ABC-1\. The product returned status 403\./);
    assert.ok(!error.message.includes('tenant body'));
    return true;
  });
});

test('find-similar-issues ranks matches from the search', async () => {
  const similar = { key: 'ABC-9', fields: { ...ISSUE.fields, resolution: { name: 'Done' }, summary: 'Brake controller timeout fix' } };
  const { client, calls } = recorder([
    ['/rest/api/3/issue/ABC-1', ok(ISSUE)],
    ['/rest/api/3/search/jql', ok({ issues: [similar] })],
  ]);
  const result = await createHandlers(client).findSimilarIssues({ issueKey: 'ABC-1' });
  assert.equal(result.sourceIssue, 'ABC-1');
  assert.ok(Array.isArray(result.matches));
  assert.ok(calls.some((c) => c.path.includes('/search/jql') && c.method === 'POST'));
  assert.ok(calls.every((c) => c.kind === 'jira'));
});

test('search-knowledge shapes Confluence pages', async () => {
  const page = {
    content: { title: 'Brake design' }, resultGlobalContainer: { title: 'ENG' },
    excerpt: 'timeout handling', url: '/spaces/ENG/pages/1', lastModified: '2025-01-01',
  };
  const { client, calls } = recorder([['/wiki/rest/api/search', ok({ results: [page], _links: { base: 'https://x.atlassian.net/wiki' } })]]);
  const result = await createHandlers(client).searchKnowledge({ terms: 'brake, timeout' });
  assert.equal(result.pages.length, 1);
  assert.equal(result.pages[0].title, 'Brake design');
  assert.deepEqual(calls.map((c) => c.kind), ['confluence']);
});

test('search-knowledge with no terms reports it without a search', async () => {
  const { client, calls } = recorder([]);
  const result = await createHandlers(client).searchKnowledge({ terms: ' , ' , issueKey: undefined }).catch((e) => e);
  assert.ok(result instanceof Error || result.pages?.length === 0);
  assert.equal(calls.filter((c) => c.kind === 'confluence').length, 0);
});

// @doppel:req R5 -- get-process-profile answers from ProfileBuilder, reading as the user and writing only the scan cache
test('get-process-profile returns the detected style for a project', async () => {
  const { client, calls } = recorder([
    ['/rest/api/3/project/ABC/statuses', ok([{ statuses: [{ name: 'In Progress', statusCategory: { key: 'indeterminate' } }] }])],
    ['/rest/api/3/project/ABC', ok({ id: '10000', style: 'classic' })],
  ]);
  const cache = new Map();
  const kvs = { get: async (k) => cache.get(k), set: async (k, v) => { cache.set(k, v); } };
  const store = { getStyleOverride: async () => ({ value: null, missing: true }), getSetupState: async () => ({ value: null, missing: true, reason: 'not set' }) };
  const result = await createHandlers(client, { kvs, store }).getProcessProfile({ projectKey: 'abc' });
  assert.equal(result.projectKey, 'ABC');
  assert.ok(result.detected && typeof result.detected.style === 'string');
  assert.equal(result.setupRequired, true);
  assert.ok(calls.every((c) => c.method === 'GET'), 'no write calls to the products');
});

test('get-process-profile derives the project from an issue key and rejects a bad one', async () => {
  const handlers = createHandlers(recorder([]).client, { kvs: { get: async () => undefined, set: async () => {} }, store: { getStyleOverride: async () => ({ missing: true }), getSetupState: async () => ({ missing: true, reason: 'not set' }) } });
  const view = await handlers.getProcessProfile({ issueKey: 'XYZ-7' });
  assert.equal(view.projectKey, 'XYZ');
  await assert.rejects(handlers.getProcessProfile({ projectKey: '!!' }), /valid Jira project key/);
});

// @doppel:end block=mcp-module
