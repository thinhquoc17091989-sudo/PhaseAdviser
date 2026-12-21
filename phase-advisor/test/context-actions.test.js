import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeChangeRequest, buildPanel, getCrRisks, readChangeRequest } from '../src/context.js';
import { createReviewState } from '../src/review-state.js';
import { createSettingsStore } from '../src/settings.js';

// @doppel:begin block=context-actions req=R2,R5,R35,R47 design=codegeist-phase-advisor/evidence

const fixture = (name) => readFileSync(new URL(`./fixtures/bike-share/${name}`, import.meta.url), 'utf8');
const MODEL_TEXT = fixture('published-v1/model.json');
const SVG_TEXT = fixture('published-v1/bike-share.svg');
const CRS = JSON.parse(fixture('crs.json')).issues;
const expected = JSON.parse(fixture('expected.json')).cases;

const ok = (data) => ({ ok: true, status: 200, json: async () => data });
const fail = (status) => ({ ok: false, status, json: async () => ({ secret: 'response body' }) });
const code = (body) => `<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[${body}]]></ac:plain-text-body></ac:structured-macro>`;

function fakeKvs() {
  const data = new Map();
  return { get: async (k) => data.get(k), set: async (k, v) => void data.set(k, v), delete: async (k) => void data.delete(k) };
}

/** Stub clients over the frozen bike-share data. `jira` and `confluence` record every call. */
function stubs({ pages = true, modelBody = code(MODEL_TEXT), jiraStatus = 200 } = {}) {
  const jiraCalls = [];
  const confluenceCalls = [];
  const jira = async (path, init = {}) => {
    jiraCalls.push({ path, method: init.method ?? 'GET' });
    if (jiraStatus !== 200) return fail(jiraStatus);
    const m = /\/issue\/([A-Z]+-\d+)\?/.exec(path);
    const issue = CRS.find((i) => i.key === m?.[1]);
    if (!issue) return fail(404);
    return ok({
      key: issue.key,
      fields: {
        summary: issue.summary,
        description: issue.description,
        labels: issue.labels,
        components: issue.labels.filter((l) => l.startsWith('block:')).map((l) => ({ name: l.slice(6) })),
        project: { key: 'BIKE' },
      },
    });
  };
  const confluence = async (path) => {
    confluenceCalls.push(path);
    const p = decodeURIComponent(path);
    if (p.includes('/content/search')) {
      return ok({ results: pages ? [{ id: '10', title: 'BIKE architecture', version: { number: 1 } }] : [] });
    }
    if (p.includes('/pages/10/children')) return ok({ results: [{ id: '11', title: 'bike-share', version: { number: 1 } }] });
    if (p.includes('/pages/10?')) return ok({ version: { number: 1 }, body: { storage: { value: modelBody } } });
    if (p.includes('/pages/11?')) return ok({ version: { number: 1 }, body: { storage: { value: code(SVG_TEXT) } } });
    return fail(404);
  };
  return { client: { jira, confluence }, jiraCalls, confluenceCalls };
}

function deps(options) {
  const kvs = fakeKvs();
  const s = stubs(options);
  return { ...s, kvs, reviewState: createReviewState({ kvs }), settingsStore: createSettingsStore({ kvs }), now: () => 1234 };
}

const directIds = (a) => a.impacted.filter((i) => i.how === 'direct').map((i) => i.block).sort();
const indirectIds = (a) => a.impacted.filter((i) => i.how === 'indirect').map((i) => i.block);

// @doppel:req R35 -- the CR is read as the invoking user: plain-text description, labels, components, project key
test('readChangeRequest returns summary, plain-text description, labels, components and project key', async () => {
  const { client, jiraCalls } = stubs();
  const cr = await readChangeRequest('bike-1', { client });
  assert.equal(cr.issueKey, 'BIKE-1');
  assert.equal(cr.projectKey, 'BIKE');
  assert.match(cr.summary, /Technician login/);
  assert.match(cr.description, /Only signed-in technicians may reset an out-of-order slot/);
  assert.doesNotMatch(cr.description, /"type"/);
  assert.deepEqual(cr.components.sort(), ['http-api', 'maintenance', 'technician-page']);
  assert.ok(cr.labels.includes('change-request'));
  assert.equal(jiraCalls.length, 1);
  assert.equal(jiraCalls[0].method, 'GET');
});

// @doppel:req R35 -- a bad key or a failed read is an error naming the operation and status, never the body
test('readChangeRequest rejects an invalid key and reports a failed read without the response body', async () => {
  await assert.rejects(() => readChangeRequest('not a key', { client: stubs().client }), /valid Jira issue key/);
  await assert.rejects(
    () => readChangeRequest('BIKE-1', { client: stubs({ jiraStatus: 403 }).client }),
    (e) => e.status === 403 && /read change request BIKE-1/.test(e.message) && !/response body/.test(e.message),
  );
});

// @doppel:req R35,R47 -- fixture CRs run through the whole pipeline and match the acceptance targets
for (const key of ['BIKE-1', 'BIKE-2', 'BIKE-3', 'BIKE-4']) {
  test(`${key} goes through the pipeline: direct blocks, indirect blocks and unknown labels match expected.json`, async () => {
    const want = expected.find((c) => c.key === key);
    const d = deps();
    const analysis = await analyzeChangeRequest(key, d);
    assert.equal(analysis.status, 'ok');
    assert.equal(analysis.projectKey, 'BIKE');
    assert.deepEqual(directIds(analysis), [...want.direct].filter((id) => id !== 'terminal-auth').sort());
    for (const id of want.indirect) assert.ok(indirectIds(analysis).includes(id), `${key}: ${id} should be indirect`);
    assert.deepEqual(analysis.unknownLabels.map((u) => u.id ?? u), want.unknownLabels);
    assert.ok(analysis.risks.length > 0 || key === 'BIKE-3');
    const { history, ...record } = analysis;
    assert.equal(history.frozen, false);
    assert.deepEqual(await d.reviewState.getAnalysis(key), record);
  });
}

// @doppel:req R35 -- the first analysis records the page version; the core packs always run, the security pack only when switched on
test('first analysis records the model version and the security pack follows the project settings', async () => {
  const d = deps();
  const off = await analyzeChangeRequest('BIKE-1', d);
  assert.deepEqual(off.firstModel, { pageId: '10', version: 1 });
  assert.equal(off.model.pageId, '10');
  assert.equal(off.model.version, 1);
  assert.equal(off.model.viewId, 'bike-share');
  assert.ok(!off.packs.includes('security'));
  assert.ok(!off.risks.some((r) => r.pack === 'security'));

  await d.settingsStore.savePackSettings('BIKE', { security: true, custom: [] });
  const on = await analyzeChangeRequest('BIKE-1', d);
  assert.ok(on.packs.includes('security'));
  assert.ok(on.risks.some((r) => r.pack === 'security'));
  assert.deepEqual(on.firstModel, off.firstModel);
});

// @doppel:req R35 -- the same input gives the same analysis hash, so a repeat run can be recognised
test('analysing the same CR twice gives the same input hash and risk ids', async () => {
  const d = deps();
  const a = await analyzeChangeRequest('BIKE-2', d);
  const b = await analyzeChangeRequest('BIKE-2', d);
  assert.equal(a.inputHash, b.inputHash);
  assert.deepEqual(a.risks.map((r) => r.id), b.risks.map((r) => r.id));
});

// @doppel:req R35 -- no architecture pages and an invalid model give a status, not an error, and nothing is stored
test('no architecture pages and an invalid model are reported and not stored', async () => {
  const none = deps({ pages: false });
  const r1 = await analyzeChangeRequest('BIKE-1', none);
  assert.equal(r1.status, 'no-pages');
  assert.match(r1.message, /No architecture page was found for this project in Confluence. Load the example from the project settings/);
  assert.ok(!(await none.reviewState.getAnalysis('BIKE-1')));

  const bad = deps({ modelBody: code('{"schemaVersion":2,"views":[],"blocks":[],"edges":[]}') });
  const r2 = await analyzeChangeRequest('BIKE-1', bad);
  assert.equal(r2.status, 'invalid-model');
  assert.match(r2.message, /validate model/);
});

// @doppel:req R47 -- get-cr-risks returns the panel JSON: headline, view, freshness, impacted blocks with via, unknown labels, risks, skipped, diff
test('getCrRisks returns the panel JSON for BIKE-2', async () => {
  const d = deps();
  const panel = await getCrRisks('BIKE-2', d);
  assert.equal(panel.status, 'ok');
  assert.equal(panel.issueKey, 'BIKE-2');
  assert.match(panel.headline, /open risk/);
  assert.equal(panel.view.id, 'bike-share');
  assert.match(panel.view.image, /^data:image\/svg\+xml;base64,/);
  assert.match(panel.freshness, /Architecture approved 3 Dec 2026/);
  assert.ok(panel.impacted.every((i) => i.name && i.how && 'via' in i));
  assert.ok(panel.impacted.some((i) => i.block === 'dock-terminals' && i.how === 'direct'));
  assert.deepEqual(panel.unknownLabels.map((u) => u.id ?? u), ['terminal-auth']);
  assert.ok(panel.risks.length > 0 && panel.risks.every((r) => r.status === 'open'));
  assert.ok(Array.isArray(panel.skipped));
  assert.ok(!('diff' in panel));
});

// @doppel:req R47 -- the panel is read-only toward Jira and the handled marks: a mark turns a risk handled and lowers the open count
test('get-cr-risks never writes to Jira; a handled mark changes only the risk status in the panel', async () => {
  const d = deps();
  const first = await getCrRisks('BIKE-1', d);
  assert.ok(d.jiraCalls.every((c) => c.method === 'GET'));
  const target = first.risks[0];
  await d.reviewState.markHandled('BIKE-1', target.id, { by: 'u1', at: 5, note: 'covered' });

  const analysis = await d.reviewState.getAnalysis('BIKE-1');
  const second = await buildPanel(analysis, d);
  const marked = second.risks.find((r) => r.id === target.id);
  assert.equal(marked.status, 'handled');
  assert.deepEqual(marked.handled, { by: 'u1', at: 5, note: 'covered' });
  assert.equal(second.risks.filter((r) => r.status === 'open').length, first.risks.length - 1);
  assert.ok(d.jiraCalls.every((c) => c.method === 'GET'));
});

// @doppel:req R43 -- each risk carries the code files and tests of its blocks from the model
test('buildPanel copies code and tests of the risk blocks into risk.files and risk.tests', async () => {
  const panel = await getCrRisks('BIKE-1', deps());
  const model = JSON.parse(MODEL_TEXT);
  assert.ok(panel.risks.length > 0);
  for (const r of panel.risks) {
    const mine = (r.blocks ?? []).map((id) => model.blocks.find((b) => b.id === id)).filter(Boolean);
    const code = mine.flatMap((b) => b.code ?? []);
    const tests = mine.flatMap((b) => b.tests ?? []);
    assert.deepEqual(r.files, [...new Set(code)]);
    assert.deepEqual(r.tests, [...new Set(tests)]);
  }
  assert.ok(panel.risks.some((r) => r.files.length > 0 && r.tests.length > 0));
});

// @doppel:req R47 -- a CR with no matching block says so in the headline and lists no risk
test('getCrRisks without an architecture returns the message, a headline and no risks', async () => {
  const panel = await getCrRisks('BIKE-1', deps({ pages: false }));
  assert.equal(panel.status, 'no-pages');
  assert.equal(panel.headline, panel.message);
  assert.deepEqual(panel.risks, []);
});

// @doppel:end block=context-actions
