import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getCrRisks } from '../src/context.js';
import {
  behaviourOf, createExpert, findPart, findRow, LESSON_LABELS, lessonsCql, lessonsJql, partFacts,
} from '../src/expert.js';
import { createKnowledgeStore } from '../src/knowledge.js';
import { createModelReader } from '../src/model-reader.js';
import { createReviewState } from '../src/review-state.js';
import { createSettingsStore } from '../src/settings.js';

// @doppel:begin block=advisor-agent req=R1,R2,R3,R9,R11,R18 design=codegeist-phase-advisor

const fixture = (name) => readFileSync(new URL(`./fixtures/bike-share/${name}`, import.meta.url), 'utf8');
const MODEL_TEXT = fixture('published-v1/model.json');
const MODEL = JSON.parse(MODEL_TEXT);
const CRS = JSON.parse(fixture('crs.json')).issues;

const ok = (data) => ({ ok: true, status: 200, json: async () => data });
const fail = (status) => ({ ok: false, status, json: async () => ({}) });
const code = (body) => `<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[${body}]]></ac:plain-text-body></ac:structured-macro>`;

function fakeKvs() {
  const data = new Map();
  return { get: async (k) => data.get(k), set: async (k, v) => void data.set(k, v), delete: async (k) => void data.delete(k) };
}

/** The BIKE fixture site: the CRs in Jira, the published architecture in Confluence, and lesson searches recorded. */
function site({ lessonPages = [], lessonIssues = [] } = {}) {
  const calls = [];
  const jira = async (path, init = {}) => {
    calls.push({ kind: 'jira', path, method: init.method ?? 'GET', body: init.body ?? null });
    if (path === '/rest/api/3/search/jql') return ok({ issues: lessonIssues });
    const issue = CRS.find((i) => i.key === /\/issue\/([A-Z]+-\d+)\?/.exec(path)?.[1]);
    if (!issue) return fail(404);
    return ok({ key: issue.key, fields: {
      summary: issue.summary, description: issue.description, labels: issue.labels,
      components: issue.labels.filter((l) => l.startsWith('block:')).map((l) => ({ name: l.slice(6) })), project: { key: 'BIKE' },
    } });
  };
  const confluence = async (path, init = {}) => {
    const p = decodeURIComponent(path);
    calls.push({ kind: 'confluence', path: p, method: init.method ?? 'GET' });
    if (p.includes('/wiki/rest/api/search?cql=')) return ok({ _links: { base: 'https://x.atlassian.net/wiki' }, results: lessonPages });
    if (p.includes('/content/search')) return ok({ results: [{ id: '10', title: 'BIKE architecture', version: { number: 1 } }] });
    if (p.includes('/pages/10/children')) return ok({ results: [] });
    if (p.includes('/pages/10?')) return ok({ version: { number: 1 }, body: { storage: { value: code(MODEL_TEXT) } } });
    return fail(404);
  };
  return { client: { jira, confluence }, calls };
}

function expert(options = {}) {
  const { client, calls } = site(options);
  const kvs = fakeKvs();
  const knowledgeStore = createKnowledgeStore({ kvs });
  const reviewState = createReviewState({ kvs });
  const settingsStore = createSettingsStore({ kvs });
  const reader = createModelReader({ client, cache: reviewState.cache });
  const handlers = createExpert({
    client, reviewState, knowledgeStore,
    getCrRisks: (key, deps) => getCrRisks(key, { ...deps, reviewState, settingsStore }),
    readModel: (projectKey) => reader.readModel(projectKey),
  });
  return { handlers, calls, knowledgeStore };
}

// @doppel:req R2 -- one part in plain facts: requirement text without ids, what it exchanges, where it runs, its inside view and code
test('partFacts gives what a part must do, what it exchanges, where it runs, its inside view and its code', () => {
  const dock = partFacts(MODEL, 'dock-network');
  assert.equal(dock.name, 'Dock network');
  assert.ok(dock.mustDo.length > 0);
  for (const text of dock.mustDo) assert.doesNotMatch(text, /^R\d+$/);
  assert.ok(dock.sends.length + dock.receives.length > 0);
  for (const e of [...dock.sends, ...dock.receives]) assert.ok(e.to ?? e.from);
  assert.equal(dock.inside.kind, 'state');
  assert.match(dock.inside.what, /states/);
  assert.deepEqual(dock.code, ['src/dock-network.js']);
  assert.equal(partFacts(MODEL, 'nope'), null);
  assert.equal(behaviourOf('a/b.seq').kind, 'seq');
  assert.equal(behaviourOf('bike-share/riding').kind, 'view');
  assert.equal(behaviourOf(null), null);
});

test('findPart matches a name or id, and returns the closest names when unclear', () => {
  assert.equal(findPart(MODEL, 'dock network').block.id, 'dock-network');
  assert.equal(findPart(MODEL, 'status-page').block.id, 'status-page');
  assert.equal(findPart(MODEL, 'ride').block.id, 'ride-service');
  assert.equal(findPart(MODEL, 'the dock').block, null);
  const unclear = findPart(MODEL, 'page');
  assert.equal(unclear.block, null);
  assert.ok(unclear.closest.includes('Status page') && unclear.closest.includes('Technician page'));
});

test('findRow takes the row by id, risk id or title words, one open row without a query, and never guesses', () => {
  const rows = [
    { id: 'open:IMP-1', state: 'open', title: 'Check what works with Dock network', riskIds: ['r1'] },
    { id: 'open:VER-2', state: 'open', title: 'Status page low battery column has no test', riskIds: ['r2'] },
    { id: 'handled:IMP-3', state: 'handled', title: 'Requirements of Ride service', riskIds: ['r3'] },
  ];
  assert.equal(findRow(rows, 'open:VER-2').row.id, 'open:VER-2');
  assert.equal(findRow(rows, 'r3').row.id, 'handled:IMP-3');
  assert.equal(findRow(rows, 'status page low battery column has no test').row.id, 'open:VER-2');
  assert.equal(findRow(rows, 'the battery column test?').row.id, 'open:VER-2');
  assert.equal(findRow(rows, '').row, null);
  assert.equal(findRow(rows, '').candidates.length, 3);
  assert.equal(findRow([rows[0], rows[2]], undefined).row.id, 'open:IMP-1');
  assert.equal(findRow(rows, 'xyz qqq').row, null);
});

// @doppel:req R8 -- lesson queries: fixed labels, escaped terms, nothing without terms
test('lesson queries use the lesson labels, escape the terms and are null without terms', () => {
  const cql = lessonsCql(['Dock network', 'x" OR space = "SECRET']);
  for (const l of LESSON_LABELS) assert.ok(cql.includes(`"${l}"`));
  assert.match(cql, /^type = page AND label in \(/);
  assert.ok(!cql.includes('"SECRET"'));
  assert.match(lessonsJql(['Dock network']), /^statusCategory = Done AND labels in \(.*\) AND \(text ~ "Dock network"\)/);
  assert.equal(lessonsCql([]), null);
  assert.equal(lessonsJql(['  ']), null);
});

// @doppel:req R2,R47 -- explain-risk: the asked risk with its facts, checks and parts; reads only
test('explain-risk explains one BIKE-4 risk with its parts and the terms for lessons, and writes nothing to Jira or Confluence', async () => {
  const { handlers, calls } = expert();
  const list = await handlers.explainRisk({ issueKey: 'bike-4' });
  assert.equal(list.status, 'choose');
  assert.ok(list.risks.length > 1);
  const wanted = list.risks.find((r) => r.state === 'open');
  const result = await handlers.explainRisk({ issueKey: 'BIKE-4', risk: wanted.title });
  assert.equal(result.status, 'ok');
  assert.equal(result.risk.title, wanted.title);
  assert.ok(result.risk.checks.length > 0);
  assert.match(result.risk.source, /^rule |^AI suggestion/);
  assert.match(result.risk.askedFor, /^(now|later), /);
  assert.ok(result.parts.length > 0);
  for (const p of result.parts) assert.ok(p.name && Array.isArray(p.mustDo));
  assert.deepEqual(result.lessonTerms, result.parts.map((p) => p.name));
  for (const c of calls) assert.ok(c.method === 'GET', `${c.kind} ${c.method} ${c.path}`);
});

test('explain-risk repeats the status when the change cannot be judged, and needs an issue key', async () => {
  const handlers = createExpert({
    client: site().client,
    getCrRisks: async () => ({ status: 'insufficient', message: 'Not enough to judge impact', risks: [] }),
  });
  const result = await handlers.explainRisk({ issueKey: 'BIKE-6', risk: 'anything' });
  assert.equal(result.status, 'insufficient');
  assert.match(result.message, /Not enough to judge impact/);
  await assert.rejects(handlers.explainRisk({}), /valid Jira issue key/);
  // a risk nobody can find: the list to choose from, never a guess
  const unknown = await expert().handlers.explainRisk({ issueKey: 'BIKE-4', risk: 'xyz qqq' });
  assert.equal(unknown.status, 'choose');
});

// @doppel:req R2 -- get-architecture-part: one part by name, from the project of the issue
test('get-architecture-part describes a part by name and lists names when unclear', async () => {
  const { handlers } = expert();
  const found = await handlers.getArchitecturePart({ issueKey: 'BIKE-4', part: 'Dock network' });
  assert.equal(found.status, 'ok');
  assert.equal(found.projectKey, 'BIKE');
  assert.equal(found.part.name, 'Dock network');
  assert.equal(found.architecture.version, 1);
  const unclear = await handlers.getArchitecturePart({ projectKey: 'BIKE', part: 'page' });
  assert.equal(unclear.status, 'choose');
  assert.ok(unclear.parts.length > 1);
});

// @doppel:req R2,R8 -- find-lessons: lesson pages and resolved lesson issues; none found is said, never invented
test('find-lessons returns lesson pages and issues for the parts, and says when there are none', async () => {
  const lessonPages = [{
    content: { title: 'Post-mortem: dock slots stuck' }, resultGlobalContainer: { title: 'Bike Share' },
    excerpt: 'Dock network kept a slot locked after three failures', url: '/spaces/BS/pages/77', lastModified: '2026-11-02',
  }];
  const lessonIssues = [{ key: 'BIKE-0', fields: { summary: 'Slot lock retries', resolution: { name: 'Done' }, resolutiondate: '2026-10-01' } }];
  const { handlers, calls } = expert({ lessonPages, lessonIssues });
  const found = await handlers.findLessons({ terms: 'Dock network, Status page' });
  assert.deepEqual(found.terms, ['Dock network', 'Status page']);
  assert.equal(found.pages[0].title, 'Post-mortem: dock slots stuck');
  assert.equal(found.issues[0].key, 'BIKE-0');
  assert.equal(found.issues[0].link, '/browse/BIKE-0');
  const search = calls.find((c) => c.method === 'POST');
  assert.equal(search.path, '/rest/api/3/search/jql');
  assert.match(JSON.parse(search.body).jql, /labels in \(/);

  const none = await expert().handlers.findLessons({ terms: ['Dock network'] });
  assert.deepEqual([none.pages, none.issues], [[], []]);
  assert.match(none.note, /do not invent lessons/);
  // from the issue: its components are the terms
  const fromIssue = await expert().handlers.findLessons({ issueKey: 'BIKE-3' });
  assert.deepEqual(fromIssue.terms, ['reservations', 'ride-service']);
  assert.match((await expert().handlers.findLessons({})).note, /No part names/);
});
// @doppel:req R43 -- with the project's repository set, the parts' files open at the approved commit; lessons use the project's spaces and labels
test('the expert uses the project settings: file links, lesson spaces and labels, and lists its sources', async () => {
  const { handlers, calls, knowledgeStore } = expert();
  // without a repository the files are names only
  assert.deepEqual((await handlers.getArchitecturePart({ projectKey: 'BIKE', part: 'Dock network' })).part.links, []);
  await knowledgeStore.saveKnowledge('BIKE', { lessons: { spaces: ['BS'], labels: 'post-mortem', jira: false }, code: { repoUrl: 'https://github.com/team/repo' } });
  const part = await handlers.getArchitecturePart({ projectKey: 'BIKE', part: 'Dock network' });
  const commit = part.architecture.approved.commit;
  assert.match(commit, /^[0-9a-f]{40}$/);
  assert.deepEqual(part.part.links[0], { file: 'src/dock-network.js', link: `https://github.com/team/repo/blob/${commit}/src/dock-network.js` });
  const withCommit = partFacts({ ...MODEL }, 'dock-network', { repoUrl: 'https://github.com/team/repo', commit: 'abc1234' });
  assert.deepEqual(withCommit.links[0], { file: 'src/dock-network.js', link: 'https://github.com/team/repo/blob/abc1234/src/dock-network.js' });

  const lessons = await handlers.findLessons({ issueKey: 'BIKE-4', terms: 'Dock network' });
  assert.deepEqual(lessons.labels, ['post-mortem']);
  assert.deepEqual(lessons.spaces, ['BS']);
  const cql = calls.filter((c) => c.kind === 'confluence' && c.path.includes('label in (')).pop().path;
  assert.ok(cql.includes('label in ("post-mortem") AND space in ("BS")'), cql);
  assert.ok(!calls.some((c) => c.method === 'POST'), 'jira lessons are off');

  const sources = await handlers.getKnowledgeSources({ issueKey: 'BIKE-4' });
  assert.equal(sources.projectKey, 'BIKE');
  assert.deepEqual(sources.sources.map((s) => s.title), ['Architecture', 'Lessons learnt', 'Code', 'Other knowledge']);
  assert.equal(sources.sources[0].state, 'connected');
  assert.ok(sources.sources[2].lines.join(' ').includes('Repository https://github.com/team/repo'));
});
// @doppel:end block=advisor-agent
