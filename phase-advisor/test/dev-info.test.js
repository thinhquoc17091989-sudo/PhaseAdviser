import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeFacts, DEV_SUMMARY_FIELD, parseDevSummary, readDevSummary, resetDevFieldCache } from '../src/dev-info.js';

// @doppel:begin block=context-actions req=R43,R45 design=codegeist-phase-advisor/evidence

// The Development field as Jira returns it: a summary string with the full JSON after `json=`.
const JSON_PART = {
  cachedValue: {
    errors: [],
    summary: {
      pullrequest: { overall: { count: 1, lastUpdated: '2026-12-13T09:00:00.000+0000', state: 'OPEN', open: true } },
      build: { overall: { count: 2, lastUpdated: '2026-12-13T10:00:00.000+0000', failedBuildCount: 1, successfulBuildCount: 1 } },
      repository: { overall: { count: 1, lastUpdated: '2026-12-13T08:00:00.000+0000' } },
      branch: { overall: { count: 1, lastUpdated: '2026-12-13T07:00:00.000+0000' } },
    },
  },
  isStale: false,
};
const FIELD_VALUE = `{pullrequest={dataType=pullrequest, state=OPEN, stateCount=1}, build={count=2, failedBuildCount=1}, json=${JSON.stringify(JSON_PART)}}`;

const ok = (data) => ({ ok: true, status: 200, json: async () => data });
function client({ withField = true, value = FIELD_VALUE } = {}) {
  const calls = [];
  return {
    calls,
    jira: async (path) => {
      calls.push(path);
      if (path === '/rest/api/3/field') return ok(withField ? [{ id: 'summary' }, { id: 'customfield_10000', schema: { custom: DEV_SUMMARY_FIELD } }] : [{ id: 'summary' }]);
      if (path.startsWith('/rest/api/3/issue/BIKE-6?fields=customfield_10000')) return ok({ fields: { customfield_10000: value } });
      return { ok: false, status: 404, json: async () => ({}) };
    },
  };
}

test('parseDevSummary reads commits, pull requests and builds from the Development field', () => {
  const s = parseDevSummary(FIELD_VALUE);
  assert.deepEqual(s.commits, { count: 1, lastUpdated: '2026-12-13T08:00:00.000+0000' });
  assert.deepEqual(s.pullRequests, { count: 1, state: 'OPEN', open: true, lastUpdated: '2026-12-13T09:00:00.000+0000' });
  assert.deepEqual(s.builds, { count: 2, failed: 1, passed: 1, lastUpdated: '2026-12-13T10:00:00.000+0000' });
  assert.equal(s.deployments.count, 0);
  assert.deepEqual(parseDevSummary(JSON_PART), s);
  assert.equal(parseDevSummary('{}'), null);
  assert.equal(parseDevSummary('json={broken'), null);
  assert.equal(parseDevSummary(null), null);
});

test('readDevSummary finds the field once, and gives null without a code app', async () => {
  resetDevFieldCache();
  const c = client();
  assert.equal((await readDevSummary(c, 'BIKE-6')).pullRequests.state, 'OPEN');
  await readDevSummary(c, 'BIKE-6');
  assert.equal(c.calls.filter((p) => p === '/rest/api/3/field').length, 1);
  resetDevFieldCache();
  assert.equal(await readDevSummary(client({ withField: false }), 'BIKE-6'), null);
  resetDevFieldCache();
  assert.equal(await readDevSummary({ jira: async () => { throw new Error('down'); } }, 'BIKE-6'), null);
  resetDevFieldCache();
});

// @doppel:req R45 -- code updated after the approval gives the warning; code before it does not
test('codeFacts words the linked code and warns when it moved on after the approved architecture', () => {
  const s = parseDevSummary(FIELD_VALUE);
  const after = codeFacts(s, { approvedAt: '2026-12-12T07:12:17.713Z', approvedCommit: 'e8bfdd095682' });
  assert.deepEqual(after.lines, [
    'Commits in 1 repository, last on 13 Dec 2026.',
    '1 pull request, open.',
    'Last builds: 1 failing of 2.',
  ]);
  assert.match(after.stale, /updated on 13 Dec 2026, after the architecture was approved on 12 Dec 2026 \(commit e8bfdd0\)/);
  assert.equal(codeFacts(s, { approvedAt: '2026-12-14T00:00:00Z' }).stale, null);
  assert.equal(codeFacts(s, {}).stale, null);
  const empty = codeFacts(parseDevSummary({ summary: {} }));
  assert.equal(empty.none, true);
  assert.match(empty.lines[0], /No commits, branches or pull requests/);
  assert.deepEqual(codeFacts(null), { lines: [], stale: null, none: true });
});
// @doppel:end block=context-actions
