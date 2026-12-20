import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getCrRisks } from '../src/context.js';
import { createIssuePanelResolvers } from '../src/issue-panel-resolvers.js';
import { createReviewState } from '../src/review-state.js';
import { createSettingsStore } from '../src/settings.js';
import { createKnowledgeStore } from '../src/knowledge.js';
import { lessonPageBody, validateLesson } from '../src/lessons.js';

// docs/ai-strategy.html sections 4 to 8 on one ticket (BIKE-4), with a fake AI that counts its calls: when the AI is
// asked and when not, what a person's answer does, the top concerns, and saving a lesson.

const fixture = (name) => readFileSync(new URL(`./fixtures/bike-share/${name}`, import.meta.url), 'utf8');
const MODEL_V1 = JSON.parse(fixture('published-v1/model.json'));
const SVG = fixture('published-v1/bike-share.svg');
const RIDING_SVG = fixture('published-v1/bike-share/riding.svg');
const BIKE4 = JSON.parse(fixture('crs.json')).issues.find((i) => i.key === 'BIKE-4');

const ok = (data) => ({ ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) });
const fail = (status) => ({ ok: false, status, json: async () => ({}), text: async () => '' });
const code = (body) => `<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[${body}]]></ac:plain-text-body></ac:structured-macro>`;
const reply = (obj) => ({ choices: [{ message: { content: JSON.stringify(obj) } }] });
const STATUS = {
  progress: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
  review: { name: 'In Review', statusCategory: { key: 'indeterminate' } },
  done: { name: 'Done', statusCategory: { key: 'done' } },
};

// one lesson on the dock network, as a page in Confluence
const DOCK_LESSON = validateLesson({
  title: 'Dock count wrong after a terminal reboot', happened: 'The status page showed 0 bikes at a full dock.', foundIn: 'field',
  blocks: ['dock-network'], whys: ['The terminal sent an empty list on boot', 'The network took it as the truth'],
  when: 'A dock reports a value per bike that it has not read yet', check: 'Reboot a terminal during a status poll', kinds: ['data'],
}, { model: MODEL_V1 }).lesson;

/** The fake AI: what it is asked decides the answer; every call is counted by kind. */
function fakeAi() {
  const calls = [];
  const kindOf = (sys) => (sys.startsWith('You compare') ? 'match' : sys.startsWith('You turn a 5-why') ? 'draft' : sys.startsWith('You help a team find the cause') ? 'why' : 'sketch');
  return {
    calls,
    count: (k) => calls.filter((c) => c === k).length,
    chat: async ({ messages }) => {
      const kind = kindOf(messages[0].content);
      calls.push(kind);
      if (kind === 'sketch') {
        return reply({
          path: [{ id: 'maintenance', why: 'gets the dock data' }, { id: 'ghost' }],
          coverage: 'partly-new',
          newPart: { name: 'Battery monitor', quote: 'how many bikes have a low battery', connectsTo: ['dock-network'] },
        });
      }
      if (kind === 'why') return reply({ question: 'Why was the old value kept?' });
      if (kind === 'match') return reply({ matches: [{ id: '500', quote: 'per dock, how many bikes', confidence: 'high' }] });
      return reply({ title: 'From the 5-why', happened: 'x', foundIn: 'test', parts: [{ id: 'status-page', quote: 'status page' }], whys: ['w'], when: 'w', check: 'c' });
    },
  };
}

function world({ lessons = true } = {}) {
  const kvs = new Map();
  const store = { get: async (k) => kvs.get(k), set: async (k, v) => void kvs.set(k, v), delete: async (k) => void kvs.delete(k) };
  const reviewState = createReviewState({ kvs: store });
  const settingsStore = createSettingsStore({ kvs: store });
  const knowledgeStore = createKnowledgeStore({ kvs: store });
  const issue = { ...structuredClone(BIKE4), status: STATUS.progress, attachment: [], comments: [], changelog: [] };
  const arch = { version: 1, model: MODEL_V1 };
  const writes = [];
  const lessonPages = lessons ? [{ id: '500', version: 1, body: lessonPageBody(DOCK_LESSON) }] : [];
  const client = {
    jira: async (path) => {
      if (path.includes(`/issue/${issue.key}/changelog`)) return ok({ values: issue.changelog, isLast: true });
      const status = /\/status\/([^/?]+)$/.exec(path)?.[1];
      if (status) return ok({ id: status, statusCategory: { key: status === '3' ? 'done' : 'indeterminate' } });
      if (!path.includes(`/issue/${issue.key}?`)) return fail(404);
      return ok({ key: issue.key, fields: {
        summary: issue.summary, description: issue.description, labels: issue.labels, status: issue.status,
        attachment: issue.attachment, comment: { comments: issue.comments },
        components: issue.labels.filter((l) => l.startsWith('block:')).map((l) => ({ name: l.slice(6) })), project: { key: 'BIKE' },
      } });
    },
    confluence: async (path, init = {}) => {
      const p = decodeURIComponent(path);
      if (init.method === 'POST') {
        writes.push({ path: p, body: JSON.parse(init.body) });
        if (p === '/wiki/api/v2/pages') return ok({ id: '900', title: JSON.parse(init.body).title, _links: { webui: '/spaces/BIKE/pages/900' } });
        if (p.endsWith('/label')) return ok({ results: [] });
        return fail(404);
      }
      if (p.includes('/content/search') && p.includes('phase-advisor-lesson')) {
        return ok({ results: lessonPages.map((l) => ({ id: l.id, version: { number: l.version } })) });
      }
      if (p.includes('/content/search')) return ok({ results: [{ id: '10', title: 'BIKE architecture', version: { number: arch.version } }] });
      if (p.includes('/pages/10/children')) {
        return ok({ results: [{ id: '11', title: 'bike-share', version: { number: 1 } }, { id: '12', title: 'BIKE architecture · bike-share/riding', version: { number: 1 } }] });
      }
      if (p === '/wiki/api/v2/pages/10') return ok({ id: '10', spaceId: '4242' });
      if (p.includes('/pages/10?')) return ok({ version: { number: arch.version }, body: { storage: { value: code(JSON.stringify(arch.model)) } } });
      if (p.includes('/pages/11?')) return ok({ version: { number: 1 }, body: { storage: { value: code(SVG) } } });
      if (p.includes('/pages/12?')) return ok({ version: { number: 1 }, body: { storage: { value: code(RIDING_SVG) } } });
      const lesson = lessonPages.find((l) => p.includes(`/pages/${l.id}?`));
      if (lesson) return ok({ id: lesson.id, title: 'Lesson: dock', version: { number: lesson.version }, body: { storage: { value: lesson.body } }, _links: { webui: `/spaces/BIKE/pages/${lesson.id}` } });
      return fail(404);
    },
  };
  const ai = fakeAi();
  let at = Date.UTC(2026, 11, 3);
  const resolvers = createIssuePanelResolvers({
    client, writer: client, reviewState, knowledgeStore, llm: ai, now: () => (at += 3600e3),
    getCrRisks: (key, deps) => getCrRisks(key, { ...deps, settingsStore, knowledgeStore, readDevSummary: async () => null }),
  });
  const req = (payload, accountId = 'acc-thinh') => ({ context: { extension: { issue: { key: issue.key } }, accountId }, payload });
  return {
    issue, ai, writes, reviewState, resolvers, req,
    publish(model) { arch.version += 1; arch.model = model; },
    async open() {
      const r = await resolvers.getPanel(req());
      assert.equal(r.ok, true, r.error);
      return r.panel;
    },
    setDescription(text) {
      issue.description = { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] };
    },
  };
}

// ---------------------------------------------------------------- section 4: when the AI is asked

test('first open: the AI sketches and matches lessons; opening again with nothing changed asks nothing', async () => {
  const w = world();
  await w.open();
  assert.equal(w.ai.count('sketch'), 1);
  assert.equal(w.ai.count('match'), 1);
  await w.open();
  await w.open();
  assert.equal(w.ai.calls.length, 2, 'the answers come from the cache');
});

test('a comment, a status move and a stage move ask the AI nothing', async () => {
  const w = world();
  await w.open();
  const before = w.ai.calls.length;
  w.issue.comments.push({ id: 'c1', body: 'also add trip sharing' });
  await w.open();
  w.issue.status = STATUS.review;
  await w.open();
  assert.equal((await w.resolvers.setStage(w.req({ stage: 'verify' }))).ok, true);
  await w.open();
  assert.equal(w.ai.calls.length, before);
});

test('a new description asks again; a label change asks again (the touched parts changed)', async () => {
  const w = world();
  await w.open();
  w.setDescription('The status page shows, per dock, how many bikes have a low battery, and the van route too.');
  await w.open();
  assert.equal(w.ai.count('sketch'), 2);
  w.issue.labels = w.issue.labels.filter((l) => l !== 'block:status-page');
  await w.open();
  assert.equal(w.ai.count('sketch'), 3);
});

test('a new architecture version with a new block asks again; Done freezes: no AI and no new-part card', async () => {
  const w = world();
  await w.open();
  w.publish({ ...MODEL_V1, blocks: [...MODEL_V1.blocks, { ...MODEL_V1.blocks.find((b) => b.id === 'status-page'), id: 'battery', name: 'Battery monitor', requirements: [] }] });
  const p = await w.open();
  assert.equal(w.ai.count('sketch'), 2);
  assert.equal(p.newPart, null, 'the suggested part is now a block, so the AI suggestion is dropped');
  const calls = w.ai.calls.length;
  w.issue.status = STATUS.done;
  const done = await w.open();
  assert.equal(w.ai.calls.length, calls);
  assert.equal(done.newPart, null);
  assert.equal(done.history.frozen, true);
});

// ---------------------------------------------------------------- what the panel shows

test('the panel: the sketched path (unknown blocks dropped), the new-part card and the top concern with its reasons', async () => {
  const w = world();
  const p = await w.open();
  assert.deepEqual(p.path.map((x) => x.id), ['maintenance']);
  assert.deepEqual(p.newPart, { state: 'suggested', name: 'Battery monitor', quote: 'how many bikes have a low battery', connectsTo: [{ id: 'dock-network', name: 'Dock network' }] });
  assert.equal(p.concerns.length, 1);
  const c = p.concerns[0];
  assert.equal(c.title, DOCK_LESSON.title);
  assert.equal(c.points, 6);
  assert.deepEqual(c.reasons, ['About Dock network, a part this change touches.', 'Same situation: “per dock, how many bikes”.']);
  assert.equal(c.check, DOCK_LESSON.check);
  assert.equal(c.link, '/wiki/spaces/BIKE/pages/500');
  assert.equal(p.lessonCount, 1);
});

test('priority: AI suggestions never change the impacted blocks or the risks', async () => {
  const withAi = await world().open();
  // the same ticket with the AI failing on every call
  const off = world();
  off.ai.chat = async () => { throw new Error('off'); };
  const plain = await off.open();
  assert.deepEqual(withAi.impacted, plain.impacted);
  assert.deepEqual(withAi.risks.map((r) => r.id), plain.risks.map((r) => r.id));
  assert.deepEqual(plain.path, []);
  assert.equal(plain.newPart, null);
  // without AI the lesson on a touched part still shows, with only its part points
  assert.deepEqual(plain.concerns.map((c) => c.points), [3]);
});

test('no lessons in Confluence: no concerns, no match call, and the panel says there are none yet', async () => {
  const w = world({ lessons: false });
  const p = await w.open();
  assert.deepEqual(p.concerns, []);
  assert.equal(p.lessonCount, 0);
  assert.equal(w.ai.count('match'), 0);
});

// ---------------------------------------------------------------- section 5: the person's answer

test('new part: "no" hides it until the CR text changes; "yes" stays; clear removes it; each is a Timeline line', async () => {
  const w = world();
  await w.open();
  assert.equal((await w.resolvers.decideNewPart(w.req({ choice: 'no', name: 'Battery monitor' }))).ok, true);
  let p = await w.open();
  assert.equal(p.newPart, null);
  w.setDescription('The status page shows, per dock, how many bikes have a low battery (below 15 %).');
  p = await w.open();
  assert.equal(p.newPart?.state, 'suggested', 'the text changed: the AI may offer it again');
  assert.equal((await w.resolvers.decideNewPart(w.req({ choice: 'yes', name: 'Battery monitor' }))).ok, true);
  p = await w.open();
  assert.deepEqual([p.newPart.state, p.newPart.changed, p.newPart.inArchitecture], ['confirmed', false, false]);
  w.setDescription('Something else entirely about the status page.');
  p = await w.open();
  assert.equal(p.newPart.changed, true);
  assert.equal((await w.resolvers.decideNewPart(w.req({ choice: 'clear' }))).ok, true);
  p = await w.open();
  const lines = p.timeline.flatMap((e) => e.what);
  assert.ok(lines.includes('New part suggestion rejected: Battery monitor'), lines.join(' | '));
  assert.ok(lines.includes('New part confirmed: Battery monitor'));
  assert.ok(lines.includes('New part cleared: Battery monitor'));
});

test('new part: bad answers are refused', async () => {
  const w = world();
  assert.match((await w.resolvers.decideNewPart(w.req({ choice: 'maybe', name: 'x' }))).error, /yes, no or clear/);
  assert.match((await w.resolvers.decideNewPart(w.req({ choice: 'yes', name: ' ' }))).error, /name of the new part/);
  assert.match((await w.resolvers.decideNewPart({ context: { extension: { issue: { key: 'BIKE-4' } } }, payload: { choice: 'no', name: 'x' } })).error, /viewing user/);
});

// ---------------------------------------------------------------- section 8: adding a lesson

test('save a lesson: one page in the architecture space with both labels and the data block, then a Timeline line', async () => {
  const w = world();
  await w.open();
  const lesson = {
    title: 'Battery level stale after dock reboot', happened: 'Operators sent the van to a full dock.', foundIn: 'field',
    blocks: ['dock-network', 'status-page'], whys: ['Old value kept', 'No age on the value', ''], when: 'A value is shown without its age', check: 'Show the age of each value', kinds: ['data'],
  };
  const r = await w.resolvers.saveLesson(w.req({ lesson }));
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.page, { id: '900', title: 'Lesson: Battery level stale after dock reboot', link: '/wiki/spaces/BIKE/pages/900', labelled: true });
  const page = w.writes.find((x) => x.path === '/wiki/api/v2/pages');
  assert.equal(page.body.spaceId, '4242');
  assert.match(page.body.body.value, /phase-advisor-lesson\/1/);
  assert.match(page.body.body.value, /<li>No age on the value<\/li>/);
  assert.deepEqual(w.writes.find((x) => x.path.endsWith('/label')).body.map((l) => l.name), ['lessons-learnt', 'phase-advisor-lesson']);
  assert.equal(r.lesson.source, 'BIKE-4', 'the ticket is the source unless the form says otherwise');
  const p = await w.open();
  assert.ok(p.timeline.flatMap((e) => e.what).includes('Lesson added: Battery level stale after dock reboot'));
});

test('save a lesson: a missing field is named and nothing is written', async () => {
  const w = world();
  const r = await w.resolvers.saveLesson(w.req({ lesson: { title: 'x', happened: 'y', foundIn: 'test', blocks: ['dock-network'], whys: [], when: 'z', check: 'c' } }));
  assert.equal(r.ok, false);
  assert.equal(r.error, 'Why it happened is needed.');
  assert.equal(w.writes.length, 0);
  const unknown = await w.resolvers.saveLesson(w.req({ lesson: { ...DOCK_LESSON, blocks: ['ghost'] } }));
  assert.match(unknown.error, /"ghost" is not in the published architecture/);
});

test('save a lesson: a title taken in the space gets the ticket key; a refused write says why', async () => {
  const w = world();
  let first = true;
  const baseClient = {
      jira: async () => ok({ fields: { project: { key: 'BIKE' } } }),
      confluence: async (path, init = {}) => {
        if (init.method === 'POST' && path === '/wiki/api/v2/pages') {
          if (first) { first = false; return fail(400); }
          return ok({ id: '901', title: JSON.parse(init.body).title });
        }
        if (init.method === 'POST') return ok({});
        return ok({ spaceId: '1' });
      },
  };
  const base = createIssuePanelResolvers({
    client: baseClient, writer: baseClient,
    reviewState: w.reviewState,
    knowledgeStore: createKnowledgeStore({ kvs: { get: async () => undefined, set: async () => {} } }),
    readModel: async () => ({ projectKey: 'BIKE', current: { pageId: '10', model: MODEL_V1 } }),
    now: () => 1,
  });
  const r = await base.saveLesson(w.req({ lesson: { ...DOCK_LESSON, blocks: ['dock-network'] } }));
  assert.equal(r.page.title, `Lesson: ${DOCK_LESSON.title} (BIKE-4)`);
  const refused = createIssuePanelResolvers({
    client: { jira: async () => ok({}), confluence: async () => fail(403) },
    writer: { confluence: async () => fail(403) },
    reviewState: w.reviewState,
    knowledgeStore: createKnowledgeStore({ kvs: { get: async () => undefined, set: async () => {} } }),
    readModel: async () => ({ projectKey: 'BIKE', current: { pageId: '10', model: MODEL_V1 } }),
  });
  assert.match((await refused.saveLesson(w.req({ lesson: { ...DOCK_LESSON, blocks: ['dock-network'] } }))).error, /you may not add pages there/);
});

test('save a lesson: the page is written as the app; a lesson space the person cannot see is refused; Forge may ask for access', async () => {
  const { createKnowledgeStore: ks } = await import('../src/knowledge.js');
  const writes = [];
  const writer = { confluence: async (path, init = {}) => { writes.push(path); if (init.method === 'POST' && path === '/wiki/api/v2/pages') return ok({ id: '7', title: JSON.parse(init.body).title }); if (init.method === 'POST') return ok({}); return ok({ results: [{ id: '55' }] }); } };
  const seen = [];
  const viewer = (visible) => ({ jira: async () => ok({}), confluence: async (path) => { seen.push(path); return ok({ results: visible ? [{ space: { key: 'LL' } }] : [] }); } });
  const store = ks({ kvs: { get: async () => ({ lessons: { spaces: ['LL'] } }), set: async () => {} } });
  const make = (client, w = writer) => createIssuePanelResolvers({ client, writer: w, reviewState: world().reviewState, knowledgeStore: store,
    readModel: async () => ({ projectKey: 'BIKE', current: { pageId: '10', model: MODEL_V1 } }), now: () => 1 });
  const lesson = { ...DOCK_LESSON, blocks: ['dock-network'] };
  const r = await make(viewer(true)).saveLesson(world().req({ lesson }));
  assert.equal(r.ok, true, r.error);
  assert.ok(writes.includes('/wiki/api/v2/pages'), 'written through the app writer');
  assert.match(seen[0], /search\?cql=.*space/, 'the space checked as the person');
  writes.length = 0;
  const hidden = await make(viewer(false)).saveLesson(world().req({ lesson }));
  assert.match(hidden.error, /cannot see the lesson space LL/);
  assert.equal(writes.length, 0, 'nothing written');
  const consent = Object.assign(new Error('Authentication Required'), { name: 'NEEDS_AUTHENTICATION_ERR' });
  await assert.rejects(make({ jira: async () => ok({}), confluence: async () => { throw consent; } }).saveLesson(world().req({ lesson })), (e) => e === consent);
});

test('read a 5-why: the AI fills the form, with the ticket as source; without AI the person answers the questions', async () => {
  const w = world();
  const r = await w.resolvers.draftLesson(w.req({ text: 'Why 1: the status page showed a stale value.' }));
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.draft.blocks, ['status-page']);
  assert.equal(r.draft.source, 'BIKE-4');
  w.ai.chat = async () => 'no json';
  assert.match((await w.resolvers.draftLesson(w.req({ text: 'Why 1: x' }))).error, /Answer the questions instead/);
  assert.match((await w.resolvers.draftLesson(w.req({ text: ' ' }))).error, /Paste the 5-why first/);
  assert.match((await w.resolvers.draftLesson(w.req({ text: 'x'.repeat(8001) }))).error, /at most 8000/);
});

test('Ask me: the AI asks the next why; nothing written yet is refused; a failed AI says to ask why yourself', async () => {
  const w = world();
  const r = await w.resolvers.nextWhy(w.req({ happened: 'The page showed 0 bikes.', whys: ['The old value was kept.'] }));
  assert.deepEqual([r.ok, r.question], [true, 'Why was the old value kept?']);
  assert.match((await w.resolvers.nextWhy(w.req({ happened: ' ', whys: [] }))).error, /Write what went wrong first/);
  assert.match((await w.resolvers.nextWhy(w.req({ happened: 'x', whys: ['a', 'b', 'c', 'd', 'e', 'f'] }))).error, /up to 5/);
  w.ai.chat = async () => 'no json';
  assert.match((await w.resolvers.nextWhy(w.req({ happened: 'x' }))).error, /why did that happen\?/);
});
