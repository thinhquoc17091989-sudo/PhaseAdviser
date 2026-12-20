import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeChangeRequest, getCrRisks } from '../src/context.js';
import { createHandlers } from '../src/index.js';
import { createIssuePanelResolvers } from '../src/issue-panel-resolvers.js';
import { mapImpactWithFallback } from '../src/impact-mapper.js';
import { createReviewState } from '../src/review-state.js';
import { createSettingsStore } from '../src/settings.js';

// @doppel:begin block=impact-mapper req=R39,R53 design=codegeist-phase-advisor/evidence/analysis

const fixture = (name) => readFileSync(new URL(`./fixtures/bike-share/${name}`, import.meta.url), 'utf8');
const MODEL_TEXT = fixture('published-v1/model.json');
const SVG_TEXT = fixture('published-v1/bike-share.svg');
const MODEL = JSON.parse(MODEL_TEXT);

const ok = (data) => ({ ok: true, status: 200, json: async () => data });
const fail = (status) => ({ ok: false, status, json: async () => ({}) });
const code = (body) => `<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[${body}]]></ac:plain-text-body></ac:structured-macro>`;

function fakeKvs() {
  const data = new Map();
  return { get: async (k) => data.get(k), set: async (k, v) => void data.set(k, v), delete: async (k) => void data.delete(k) };
}

// CRs that name no block: a vague one, one the model can only hint at, one that names a block.
const ISSUES = {
  'BIKE-50': { summary: 'Make everything better', description: 'Please improve things soon.', labels: [] },
  'BIKE-51': { summary: 'Rework money handling', description: 'Something about money handling is off.', labels: [] },
  'BIKE-52': { summary: 'Rework the Ride service', description: 'Reservations stay open too long.', labels: [] },
};

function stubClient() {
  const jira = async (path) => {
    const key = /\/issue\/([A-Z]+-\d+)\?/.exec(path)?.[1];
    const issue = ISSUES[key];
    if (!issue) return fail(404);
    return ok({ key, fields: { ...issue, components: [], project: { key: 'BIKE' } } });
  };
  const confluence = async (path) => {
    const p = decodeURIComponent(path);
    if (p.includes('/content/search')) return ok({ results: [{ id: '10', title: 'BIKE architecture', version: { number: 1 } }] });
    if (p.includes('/pages/10/children')) return ok({ results: [{ id: '11', title: 'bike-share', version: { number: 1 } }] });
    if (p.includes('/pages/10?')) return ok({ version: { number: 1 }, body: { storage: { value: code(MODEL_TEXT) } } });
    if (p.includes('/pages/11?')) return ok({ version: { number: 1 }, body: { storage: { value: code(SVG_TEXT) } } });
    return fail(404);
  };
  return { jira, confluence };
}

/** An LLM stub that answers with the given block picks and counts its calls. */
function llmStub(blocks) {
  const stub = {
    calls: 0,
    list: async () => ['claude-3-5-haiku'],
    chat: async () => { stub.calls += 1; return { choices: [{ message: { content: JSON.stringify({ blocks }) } }] }; },
  };
  return stub;
}

function setup({ llm } = {}) {
  const kvs = fakeKvs();
  const reviewState = createReviewState({ kvs });
  const settingsStore = createSettingsStore({ kvs });
  let packReads = 0;
  const countingStore = { ...settingsStore, getPackSettings: async (p) => { packReads += 1; return settingsStore.getPackSettings(p); } };
  const client = stubClient();
  const deps = { client, reviewState, settingsStore: countingStore, llm, now: () => 4242 };
  const resolvers = createIssuePanelResolvers({
    client, reviewState, now: () => 4242,
    getCrRisks: (key, d) => getCrRisks(key, { ...d, settingsStore: countingStore, llm }),
  });
  return { deps, reviewState, resolvers, packReads: () => packReads, client };
}

const req = (key, payload, accountId = 'acc-1') => ({ context: { extension: { issue: { key } }, accountId }, payload });

// ---------------------------------------------------------------- mapper

// @doppel:req R39,R53 -- no block: status insufficient, depth Generic, what is missing, nothing mapped
test('a CR that names no block gives status insufficient, depth Generic and what is missing', async () => {
  const r = await mapImpactWithFallback({ model: MODEL, summary: 'Make everything better', description: 'Please improve things.' }, { llm: llmStub([]) });
  assert.equal(r.status, 'insufficient');
  assert.equal(r.depth, 'Generic');
  assert.equal(r.matched, false);
  assert.deepEqual(r.direct, []);
  assert.deepEqual(r.indirect, []);
  assert.equal(r.missing.length, 2);
  assert.match(r.missing[0], /blocks/);
  assert.match(r.missing[1], /kind of change/);
  assert.deepEqual(r.suggestions, []);
});

// @doppel:req R53 -- once the user gave a kind of change only the blocks are still missing
test('with change kinds given the missing list asks only for blocks', async () => {
  const r = await mapImpactWithFallback({ model: MODEL, summary: 'Make it better', description: '', confirmed: { blocks: [], changeKinds: ['data'] } }, { llm: llmStub([]) });
  assert.equal(r.status, 'insufficient');
  assert.equal(r.missing.length, 1);
});

// @doppel:req R39,R53 -- a low-confidence LLM block is not mapped; it is returned as a suggestion
test('a low-confidence LLM block is returned as a suggestion and not mapped', async () => {
  const llm = llmStub([{ id: 'billing', quote: 'money handling', confidence: 'low' }]);
  const r = await mapImpactWithFallback({ model: MODEL, summary: 'Rework money handling', description: 'Something about money handling is off.' }, { llm });
  assert.equal(llm.calls, 1);
  assert.equal(r.status, 'insufficient');
  assert.deepEqual(r.direct, []);
  assert.deepEqual(r.suggestions, [{ id: 'billing', name: 'Billing', quote: 'money handling' }]);
});

// @doppel:req R39 -- a missing confidence counts as low; a high one is mapped with its quote
test('a block without confidence is a suggestion; a high-confidence block is mapped', async () => {
  const text = { model: MODEL, summary: 'Rework money handling', description: '' };
  const none = await mapImpactWithFallback(text, { llm: llmStub([{ id: 'billing', quote: 'money handling' }]) });
  assert.equal(none.status, 'insufficient');
  assert.equal(none.suggestions.length, 1);
  const high = await mapImpactWithFallback(text, { llm: llmStub([{ id: 'billing', quote: 'money handling', confidence: 'high' }]) });
  assert.equal(high.status, undefined);
  assert.equal(high.matched, true);
  assert.deepEqual(high.direct.map((d) => [d.id, d.via[0].kind]), [['billing', 'llm-quote']]);
});

// @doppel:req R53 -- blocks the user picked are kept with reason user, also when the LLM only offers a low-confidence one
test('a user pick is kept on re-analysis with reason user and the LLM is not asked', async () => {
  const llm = llmStub([{ id: 'pricing', quote: 'money handling', confidence: 'low' }]);
  const r = await mapImpactWithFallback(
    { model: MODEL, summary: 'Rework money handling', description: '', confirmed: { blocks: ['billing', 'not-a-block'], changeKinds: ['data'] } },
    { llm },
  );
  assert.equal(r.status, undefined);
  assert.equal(r.matched, true);
  assert.deepEqual(r.direct.map((d) => [d.id, d.via]), [['billing', [{ kind: 'user' }]]]);
  assert.equal(llm.calls, 0);
  assert.ok(r.indirect.length > 0);
});

// ---------------------------------------------------------------- pipeline

// @doppel:req R39,R53 -- no block: no rule runs, no risk, nothing stored
test('analyzeChangeRequest with no block runs no rule, computes no risk and stores nothing', async () => {
  const { deps, reviewState, packReads } = setup({ llm: llmStub([]) });
  const a = await analyzeChangeRequest('BIKE-50', deps);
  assert.equal(a.status, 'insufficient');
  assert.equal(a.message, 'Not enough to judge impact');
  assert.equal(a.depth, 'Generic');
  assert.deepEqual(a.risks, []);
  assert.equal(packReads(), 0, 'the packs are never read, so no rule can run');
  assert.ok(!(await reviewState.getAnalysis('BIKE-50')));
  assert.deepEqual(a.checklist.find((b) => b.id === 'billing'), { id: 'billing', name: 'Billing', view: MODEL.blocks.find((b) => b.id === 'billing').view });
  assert.equal(a.checklist.length, MODEL.blocks.length);
  // the picker outline: every view, the start view on top, no SVG in the result
  assert.equal(a.pick.views.length, MODEL.views.length);
  assert.equal(a.pick.start, MODEL.views.find((v) => !v.parent).id);
  assert.ok(!JSON.stringify(a.pick).includes('<svg'));
  assert.deepEqual(a.changeKinds, []);
  assert.equal(a.description, '');
});

// @doppel:req R39,R53 -- the panel, get-cr-risks and analyze_change_request return the same status
test('get-cr-risks and analyze_change_request return the same insufficient status as the panel', async () => {
  const llm = llmStub([{ id: 'billing', quote: 'money handling', confidence: 'low' }]);
  const { deps, resolvers, client, reviewState } = setup({ llm });
  const direct = await getCrRisks('BIKE-51', deps);
  const mcp = await createHandlers(client, { reviewState, settingsStore: deps.settingsStore, llm }).analyzeChangeRequest({ issueKey: 'BIKE-51' });
  const panel = await resolvers.getPanel(req('BIKE-51'));
  for (const r of [direct, mcp, panel.panel]) {
    assert.equal(r.status, 'insufficient');
    assert.equal(r.depth, 'Generic');
    assert.deepEqual(r.risks, []);
    assert.deepEqual(r.suggestions, [{ id: 'billing', name: 'Billing', quote: 'money handling' }]);
  }
  assert.equal(direct.headline, 'Not enough to judge impact');
  assert.deepEqual(mcp, direct);
  // the panel adds only how long ago the architecture and lessons were read, for its Refresh line
  const { lookups, ...same } = panel.panel;
  assert.equal(lookups.readAgo, null);
  assert.deepEqual(same, direct);
});

// @doppel:req R53 -- the picker reads one view's diagram on request; an unknown view or a bad id is refused
test('getPickView returns the sanitized diagram of a known view and refuses others', async () => {
  const { resolvers } = setup({ llm: llmStub([]) });
  const top = MODEL.views.find((v) => !v.parent).id;
  const r = await resolvers.getPickView(req('BIKE-50', { viewId: top }));
  assert.equal(r.ok, true);
  assert.equal(r.view.id, top);
  assert.match(r.view.image, /^<svg/);
  assert.match((await resolvers.getPickView(req('BIKE-50', { viewId: 'nope' }))).error, /not in the published architecture/);
  assert.match((await resolvers.getPickView(req('BIKE-50', { viewId: 5 }))).error, /view id is required/);
  assert.match((await resolvers.getPickView({ context: {}, payload: { viewId: top } })).error, /No valid Jira issue/);
});

// ---------------------------------------------------------------- saveConfirmed

// @doppel:req R43,R53 -- saveConfirmed stores blocks, kinds, description, who and when; the next analysis uses them
test('saveConfirmed stores the pick and the next analysis maps the block, runs rules and gives user facts', async () => {
  const { deps, resolvers, reviewState } = setup({ llm: llmStub([]) });
  const saved = await resolvers.saveConfirmed(req('BIKE-50', { blocks: ['http-api', 'http-api'], changeKinds: ['interface', 'data'], description: '  new field  ' }));
  assert.equal(saved.ok, true);
  assert.deepEqual(saved.confirmed, { blocks: ['http-api'], changeKinds: ['interface', 'data'], description: 'new field', by: 'acc-1', at: 4242 });
  assert.deepEqual(await reviewState.getConfirmed('BIKE-50'), saved.confirmed);

  const a = await analyzeChangeRequest('BIKE-50', deps);
  assert.equal(a.status, 'ok');
  const direct = a.impacted.filter((i) => i.how === 'direct');
  assert.deepEqual(direct.map((i) => [i.block, i.via]), [['http-api', 'user']]);
  assert.ok(a.risks.length > 0, 'a mapped block gives risks');
  for (const risk of a.risks) {
    const fact = risk.facts.find((f) => f.source?.kind === 'user');
    assert.ok(fact, `risk ${risk.id} carries the user fact`);
    assert.match(fact.text, /interface, data/);
  }
});

// @doppel:req R53 -- kinds alone, without a block, still leave the status insufficient and show the saved kinds
test('kinds without a block keep the status insufficient and come back in the panel', async () => {
  const { resolvers } = setup({ llm: llmStub([]) });
  await resolvers.saveConfirmed(req('BIKE-50', { blocks: [], changeKinds: ['UI'], description: 'button' }));
  const { panel } = await resolvers.getPanel(req('BIKE-50'));
  assert.equal(panel.status, 'insufficient');
  assert.deepEqual(panel.changeKinds, ['UI']);
  assert.equal(panel.description, 'button');
  assert.equal(panel.missing.length, 1);
});

// @doppel:req R53 -- validation: unknown block, bad kind, long description, no account id, no issue
test('saveConfirmed rejects an unknown block, a bad kind, a long description, a missing user and a missing issue', async () => {
  const { resolvers, reviewState } = setup({ llm: llmStub([]) });
  const bad = async (r) => { const out = await r; assert.equal(out.ok, false); return out.error; };
  assert.match(await bad(resolvers.saveConfirmed(req('BIKE-50', { blocks: ['nope'] }))), /not in the published architecture/);
  assert.match(await bad(resolvers.saveConfirmed(req('BIKE-50', { blocks: [1] }))), /list of block ids/);
  assert.match(await bad(resolvers.saveConfirmed(req('BIKE-50', { blocks: 'billing' }))), /list of block ids/);
  assert.match(await bad(resolvers.saveConfirmed(req('BIKE-50', { changeKinds: ['performance'] }))), /behaviour, data, interface, UI/);
  assert.match(await bad(resolvers.saveConfirmed(req('BIKE-50', { changeKinds: 'data' }))), /kinds of change/);
  assert.match(await bad(resolvers.saveConfirmed(req('BIKE-50', { description: 'x'.repeat(2001) }))), /2000/);
  assert.match(await bad(resolvers.saveConfirmed(req('BIKE-50', { description: 5 }))), /2000/);
  assert.match(await bad(resolvers.saveConfirmed({ context: { extension: { issue: { key: 'BIKE-50' } } }, payload: { blocks: ['billing'] } })), /viewing user/);
  assert.match(await bad(resolvers.saveConfirmed({ context: {}, payload: {} })), /No valid Jira issue/);
  assert.ok(!(await reviewState.getConfirmed('BIKE-50')), 'a rejected save stores nothing');
  const edge = await resolvers.saveConfirmed(req('BIKE-50', { description: 'x'.repeat(2000) }));
  assert.equal(edge.ok, true);
});

// @doppel:req R53 -- a read failure while saving is reported, not thrown
test('saveConfirmed reports a failing checklist read as an error', async () => {
  const resolvers = createIssuePanelResolvers({
    client: stubClient(), reviewState: createReviewState({ kvs: fakeKvs() }),
    readChecklist: async () => { throw new Error('boom'); },
  });
  assert.deepEqual(await resolvers.saveConfirmed(req('BIKE-50', { blocks: ['billing'] })), { ok: false, error: 'boom' });
});

// @doppel:end block=impact-mapper
