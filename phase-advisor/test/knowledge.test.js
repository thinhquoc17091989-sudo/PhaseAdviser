import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  checkSources, createKnowledgeStore, describeSources, DEFAULT_KNOWLEDGE, knowledgeFrom, LESSON_LABELS, lessonIssuesJql,
  lessonPagesCql, listSpaces, normaliseRepoUrl, repoCommitLink, repoFileLink, repoOf, validateKnowledge,
} from '../src/knowledge.js';
import { buildKnowledgeCql } from '../src/query.js';
import { sourceSummary } from '../src/knowledge-cards.js';
import { validateModel } from '../src/model-reader.js';
import { createSettingsResolvers } from '../src/settings-resolvers.js';
import { createSettingsStore } from '../src/settings.js';

// @doppel:begin block=settings-store req=R15,R16,R25,R51 design=codegeist-phase-advisor/auto-advice

const MODEL = JSON.parse(readFileSync(new URL('./fixtures/bike-share/published-v1/model.json', import.meta.url), 'utf8'));
const COMMIT = 'e8bfdd095682095aa251d7d5d2e7b2aaf4c74f9a';
const ok = (data) => ({ ok: true, status: 200, json: async () => data });
const fail = (status) => ({ ok: false, status, json: async () => ({}) });

function fakeKvs() {
  const data = new Map();
  return { data, get: async (k) => data.get(k), set: async (k, v) => void data.set(k, v), delete: async (k) => void data.delete(k) };
}

/** Confluence and Jira as seen by the person on the settings page. */
function site({ lessonPages = 2, lessonIssues = 1, withCode = 3, failJira = false } = {}) {
  const calls = [];
  const confluence = async (path) => {
    const p = decodeURIComponent(path);
    calls.push(p);
    if (p.includes('cql=type = space')) {
      return ok({ results: [{ space: { key: 'BS', name: 'Bike Share' } }, { space: { key: 'ENG', name: 'Engineering' } }, { space: { key: 'BS', name: 'Bike Share' } }] });
    }
    if (p.includes('label in (')) {
      return ok({ totalSize: lessonPages, results: Array.from({ length: lessonPages }, (_, i) => ({ content: { title: `Lesson ${i + 1}` } })) });
    }
    return fail(404);
  };
  const jira = async (path, init = {}) => {
    calls.push(`${path} ${init.body ?? ''}`);
    if (failJira) return fail(403);
    if (path === '/rest/api/3/search/approximate-count') {
      const { jql } = JSON.parse(init.body);
      return ok({ count: jql.includes('development[') ? withCode : lessonIssues });
    }
    return fail(404);
  };
  return { client: { confluence, jira }, calls };
}
const readModel = async () => ({ pageId: '10', version: 4, title: 'BIKE architecture', model: MODEL, approved: { commit: COMMIT, at: '2026-12-12T07:12:17Z', by: 'A. Reviewer' } });

// @doppel:req R15 -- the settings are validated strictly; the repository link only to the three hosts
test('validateKnowledge keeps valid spaces, labels and a repository link, and refuses the rest', () => {
  const v = validateKnowledge({
    lessons: { spaces: ['BS', 'ENG', 'BS'], labels: 'Lessons-Learnt, post-mortem', jira: false },
    knowledge: { spaces: 'ENG' },
    code: { repoUrl: 'https://github.com/team/bike-share.git/' },
    extra: 'dropped',
  });
  assert.deepEqual(v.value.lessons, { spaces: ['BS', 'ENG'], labels: ['lessons-learnt', 'post-mortem'], jira: false });
  assert.deepEqual(v.value.knowledge.spaces, ['ENG']);
  assert.equal(v.value.code.repoUrl, 'https://github.com/team/bike-share');
  assert.equal(v.value.extra, undefined);
  assert.match(validateKnowledge({ code: { repoUrl: 'http://github.com/a/b' } }).error, /https link/);
  assert.match(validateKnowledge({ code: { repoUrl: 'https://evil.example/a/b' } }).error, /https link/);
  assert.match(validateKnowledge({ lessons: { spaces: ['bad key!'] } }).error, /not a valid space key/);
  assert.match(validateKnowledge({ lessons: { labels: ' , ' } }).error, /at least one/);
  assert.match(validateKnowledge({ lessons: { spaces: Array.from({ length: 11 }, (_, i) => `S${i}`) } }).error, /At most 10/);
  assert.match(validateKnowledge('x').error, /object/);
  // a stored value with a bad part keeps the defaults for that part only
  const read = knowledgeFrom({ lessons: { labels: ['UPPER CASE!'] }, code: { repoUrl: 'https://gitlab.com/g/sub/r' } });
  assert.deepEqual(read.lessons.labels, [...LESSON_LABELS]);
  assert.equal(read.code.repoUrl, 'https://gitlab.com/g/sub/r');
  assert.deepEqual(knowledgeFrom(null), JSON.parse(JSON.stringify(DEFAULT_KNOWLEDGE)));
});

// @doppel:req R43 -- a file opens at the approved commit on GitHub, GitLab and Bitbucket; nothing without a commit
test('repository links open a file or a commit at the approved commit', () => {
  assert.equal(repoFileLink('https://github.com/team/repo', COMMIT, 'src/dock-network.js'), `https://github.com/team/repo/blob/${COMMIT}/src/dock-network.js`);
  assert.equal(repoFileLink('https://gitlab.com/g/repo', 'abc1234', './src/a b.js'), 'https://gitlab.com/g/repo/-/blob/abc1234/src/a%20b.js');
  assert.equal(repoFileLink('https://bitbucket.org/w/repo', 'abc1234', 'src/a.js'), 'https://bitbucket.org/w/repo/src/abc1234/src/a.js');
  assert.equal(repoFileLink('https://github.com/team/repo', null, 'src/a.js'), null);
  assert.equal(repoFileLink('https://github.com/team/repo', 'main', 'src/a.js'), null);
  assert.equal(repoFileLink('https://github.com/team/repo', COMMIT, '../secret'), null);
  assert.equal(repoFileLink('', COMMIT, 'src/a.js'), null);
  assert.equal(repoCommitLink('https://github.com/team/repo', COMMIT), `https://github.com/team/repo/commit/${COMMIT}`);
  assert.equal(normaliseRepoUrl('https://github.com/team'), null);
});

// @doppel:req R8 -- lesson queries: the project's labels and spaces, escaped terms
test('lesson and knowledge queries use the chosen spaces and labels', () => {
  const cql = lessonPagesCql({ labels: ['post-mortem'], spaces: ['BS'], terms: ['Dock network'] });
  assert.equal(cql, 'type = page AND label in ("post-mortem") AND space in ("BS") AND ((title ~ "Dock network" OR text ~ "Dock network")) ORDER BY lastmodified DESC');
  assert.equal(lessonPagesCql({ labels: [] }), null);
  assert.match(lessonIssuesJql({ projectKey: 'bike' }), /^statusCategory = Done AND labels in \(.*\) AND project = "BIKE" ORDER BY/);
  assert.match(buildKnowledgeCql(['brake'], ['ENG', 'bad key!']), /^type = page AND space in \("ENG"\) AND \(/);
  assert.match(buildKnowledgeCql(['brake']), /^type = page AND \(/);
});

// @doppel:req R43,R45 -- the check shows each source and what was found there
test('checkSources reports the architecture, lessons, code and knowledge, and describeSources words it', async () => {
  const { client } = site();
  const knowledge = validateKnowledge({ lessons: { spaces: ['BS'] }, code: { repoUrl: 'https://github.com/team/repo' } }).value;
  const s = await checkSources('BIKE', { client, readModel, knowledge });
  assert.equal(s.architecture.connected, true);
  assert.equal(s.architecture.parts, MODEL.blocks.length);
  assert.equal(s.architecture.approved.commit, COMMIT);
  assert.equal(s.lessons.pages, 2);
  assert.equal(s.lessons.issues, 1);
  assert.equal(s.code.issuesWithCode, 3);
  assert.ok(s.code.files > 0);
  assert.match(s.code.example.link, new RegExp(`^https://github.com/team/repo/blob/${COMMIT}/`));
  const cards = describeSources(s);
  assert.deepEqual(cards.map((c) => [c.id, c.state]), [['architecture', 'connected'], ['lessons', 'connected'], ['code', 'connected'], ['knowledge', 'connected']]);
  assert.match(cards[0].lines.join(' '), /Approved by A\. Reviewer on 2026-12-12 at commit e8bfdd0/);
  assert.match(cards[1].lines.join(' '), /2 pages in spaces BS labelled lessons-learnt/);
  assert.match(cards[2].lines.join(' '), /3 issues of this project with linked commits/);
  assert.equal(cards[2].links[0].href, `https://github.com/team/repo/commit/${COMMIT}`);
  assert.match(cards[3].lines[0], /All Confluence spaces/);
  // where each piece comes from
  const from = Object.fromEntries(cards.map((c) => [c.id, c.via.map((v) => `${v.from}:${v.on ? 'on' : 'off'}`)]));
  assert.deepEqual(from, {
    architecture: ['Confluence:on'],
    lessons: ['Confluence:on', 'Jira:on'],
    code: ['Confluence:on', 'Repository:on', 'Jira:on', 'Teamwork Graph:off'],
    knowledge: ['Confluence:on'],
  });
  assert.match(cards[2].via[3].what, /not connected yet/);
});

test('checkSources says what is missing and never throws', async () => {
  const { client } = site({ lessonPages: 0, lessonIssues: 0, failJira: true });
  const s = await checkSources('BIKE', { client, readModel: async () => null });
  const cards = describeSources(s);
  assert.equal(cards[0].state, 'missing');
  assert.match(cards[0].lines[0], /No page labelled phase-advisor-architecture/);
  assert.equal(cards[1].state, 'missing');
  assert.match(cards[1].lines.join(' '), /Nothing recorded yet/);
  assert.match(cards[1].lines.join(' '), /Jira: Jira count failed \(status 403\)/);
  assert.equal(cards[2].state, 'missing');
  assert.match(cards[2].lines.join(' '), /No repository set/);
  const broken = await checkSources('BIKE', { client, readModel: async () => { throw new Error('read parent page failed (status 500)'); } });
  assert.equal(describeSources(broken)[0].state, 'error');
});

// @doppel:req R43 -- the repository: the setting first, else the one the architecture names; nothing to set for a project Doppelgeist publishes
test('the repository comes from the settings, else from the architecture', async () => {
  const named = { ...MODEL, repository: 'https://github.com/team/bike-share' };
  assert.equal(validateModel(named), null);
  assert.match(validateModel({ ...MODEL, repository: 42 }), /repository must be a string/);
  assert.deepEqual(repoOf({ code: { repoUrl: 'https://gitlab.com/g/r' } }, named), { url: 'https://gitlab.com/g/r', from: 'settings' });
  assert.deepEqual(repoOf({ code: { repoUrl: '' } }, named), { url: 'https://github.com/team/bike-share', from: 'architecture' });
  assert.deepEqual(repoOf(null, { repository: 'https://evil.example/a/b' }), { url: null, from: null });
  assert.deepEqual(repoOf(null, null), { url: null, from: null });
  // the check and its card
  const { client } = site();
  const s = await checkSources('BIKE', { client, readModel: async () => ({ pageId: '10', version: 4, title: 'BIKE architecture', model: named, approved: { commit: COMMIT } }) });
  assert.equal(s.code.connected, true);
  assert.equal(s.code.repoFrom, 'architecture');
  assert.match(s.code.example.link, new RegExp(`^https://github.com/team/bike-share/blob/${COMMIT}/`));
  assert.ok(describeSources(s)[2].lines[0].startsWith('Repository https://github.com/team/bike-share, named by the architecture'));
  // the panel's summary
  const code = (k, o) => sourceSummary(k, o).find((x) => x.source === 'Code');
  assert.deepEqual(code({}, { repoUrl: 'https://github.com/team/bike-share' }), { source: 'Code', from: 'GitHub bike-share, Jira development information', on: true });
  assert.equal(code({}, {}).on, false);
});

test('listSpaces lists each space once', async () => {
  assert.deepEqual(await listSpaces(site().client), [{ key: 'BS', name: 'Bike Share' }, { key: 'ENG', name: 'Engineering' }]);
});

// @doppel:req R15,R43 -- the settings page reads, saves and checks the sources of the project in its context
test('the settings resolvers read, save and check the expert sources', async () => {
  const kvs = fakeKvs();
  const { client } = site();
  const resolvers = createSettingsResolvers({ settingsStore: createSettingsStore({ kvs }), kvs, viewerClient: client, readModel });
  const req = (payload) => ({ context: { extension: { project: { key: 'BIKE' } } }, payload });
  const first = await resolvers.getKnowledge(req({}));
  assert.equal(first.ok, true);
  assert.deepEqual(first.knowledge.lessons.labels, [...LESSON_LABELS]);
  assert.equal(first.spaces.length, 2);
  const saved = await resolvers.saveKnowledge(req({ knowledge: { lessons: { spaces: ['BS'], labels: 'post-mortem' }, code: { repoUrl: 'https://github.com/team/repo' } } }));
  assert.equal(saved.ok, true);
  assert.deepEqual(kvs.data.get('knowledge:BIKE').lessons.labels, ['post-mortem']);
  const bad = await resolvers.saveKnowledge(req({ knowledge: { code: { repoUrl: 'ftp://x' } } }));
  assert.equal(bad.ok, false);
  const check = await resolvers.checkKnowledge(req({}));
  assert.equal(check.ok, true);
  assert.equal(check.sources.code.repoUrl, 'https://github.com/team/repo');
  assert.equal((await resolvers.getKnowledge({ context: {}, payload: {} })).ok, false);
  assert.deepEqual((await createKnowledgeStore({ kvs }).getKnowledge('BIKE')).lessons.spaces, ['BS']);
});
// @doppel:end block=settings-store
