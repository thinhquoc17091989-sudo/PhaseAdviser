import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { getCrRisks } from '../src/context.js';
import { createIssuePanelResolvers } from '../src/issue-panel-resolvers.js';
import { createReviewState } from '../src/review-state.js';
import { createSettingsStore } from '../src/settings.js';

// @doppel:begin block=issue-panel req=R35,R43,R53 design=codegeist-phase-advisor/evidence/analysis

const fixture = (name) => readFileSync(new URL(`./fixtures/bike-share/${name}`, import.meta.url), 'utf8');
const MODEL_TEXT = fixture('published-v1/model.json');
const SVG_TEXT = fixture('published-v1/bike-share.svg');
const CRS = JSON.parse(fixture('crs.json')).issues;

const ok = (data) => ({ ok: true, status: 200, json: async () => data });
const fail = (status) => ({ ok: false, status, json: async () => ({}) });
const code = (body) => `<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[${body}]]></ac:plain-text-body></ac:structured-macro>`;

function fakeKvs() {
  const data = new Map();
  return { get: async (k) => data.get(k), set: async (k, v) => void data.set(k, v), delete: async (k) => void data.delete(k) };
}

function stubClient({ pages = true } = {}) {
  const jira = async (path) => {
    const issue = CRS.find((i) => i.key === /\/issue\/([A-Z]+-\d+)\?/.exec(path)?.[1]);
    if (!issue) return fail(404);
    return ok({ key: issue.key, fields: {
      summary: issue.summary, description: issue.description, labels: issue.labels,
      components: issue.labels.filter((l) => l.startsWith('block:')).map((l) => ({ name: l.slice(6) })), project: { key: 'BIKE' },
    } });
  };
  const confluence = async (path) => {
    const p = decodeURIComponent(path);
    if (p.includes('/content/search')) return ok({ results: pages ? [{ id: '10', title: 'BIKE architecture', version: { number: 1 } }] : [] });
    if (p.includes('/content/10/child/page')) return ok({ results: [{ id: '11', title: 'bike-share', version: { number: 1 } }] });
    if (p.includes('/content/10?')) return ok({ version: { number: 1 }, body: { storage: { value: code(MODEL_TEXT) } } });
    if (p.includes('/content/11?')) return ok({ version: { number: 1 }, body: { storage: { value: code(SVG_TEXT) } } });
    return fail(404);
  };
  return { jira, confluence };
}

function setup(options) {
  const kvs = fakeKvs();
  const reviewState = createReviewState({ kvs });
  const settingsStore = createSettingsStore({ kvs });
  const client = stubClient(options);
  const resolvers = createIssuePanelResolvers({
    client, reviewState, now: () => 777,
    getCrRisks: (key, deps) => getCrRisks(key, { ...deps, settingsStore }),
  });
  return { resolvers, reviewState };
}

const req = (key, extra = {}) => ({ context: { extension: { issue: { key } }, accountId: 'acc-1' }, ...extra });

// ---------------------------------------------------------------- resolvers

// @doppel:req R43 -- getPanel runs the analysis as the viewing user and returns the panel with the overlay data URI
test('getPanel returns the panel JSON with the overlay image for BIKE-4', async () => {
  const { resolvers } = setup();
  const r = await resolvers.getPanel(req('BIKE-4'));
  assert.equal(r.ok, true);
  assert.equal(r.panel.status, 'ok');
  assert.match(r.panel.view.image, /^data:image\/svg\+xml;base64,/);
  assert.ok(r.panel.risks.length > 0);
});

// @doppel:req R43 -- a context without a valid issue and a failing read are errors, not panels
test('getPanel rejects a missing issue and reports a failing analysis', async () => {
  const { resolvers } = setup();
  assert.deepEqual(await resolvers.getPanel({ context: {} }), { ok: false, error: 'No valid Jira issue in this context.' });
  const r = await resolvers.getPanel(req('BIKE-99'));
  assert.equal(r.ok, false);
  assert.match(r.error, /read change request BIKE-99/);
});

// @doppel:req R43,R44 -- markHandled stores the account id, the time and the note, and the next panel shows the risk handled
test('markHandled writes the mark with the account id and time; the panel then shows the risk handled', async () => {
  const { resolvers } = setup();
  const first = await resolvers.getPanel(req('BIKE-4'));
  const target = first.panel.risks[0];
  const m = await resolvers.markHandled(req('BIKE-4', { payload: { riskId: target.id, note: '  checked  ' } }));
  assert.equal(m.ok, true);
  assert.equal(m.mark.by, 'acc-1');
  assert.equal(m.mark.at, 777);
  assert.equal(m.mark.note, 'checked');
  const second = await resolvers.getPanel(req('BIKE-4'));
  const marked = second.panel.risks.find((x) => x.id === target.id);
  assert.equal(marked.status, 'handled');
  assert.equal(marked.handled.by, 'acc-1');
});

// @doppel:req R44 -- a mark needs a known risk, a known user and a bounded note
test('markHandled rejects an unknown risk, a missing user and an oversized note', async () => {
  const { resolvers } = setup();
  const first = await resolvers.getPanel(req('BIKE-4'));
  const id = first.panel.risks[0].id;
  assert.equal((await resolvers.markHandled(req('BIKE-4', { payload: { riskId: 'nope' } }))).ok, false);
  assert.equal((await resolvers.markHandled(req('BIKE-4', { payload: { note: 'x' } }))).ok, false);
  const noUser = { context: { extension: { issue: { key: 'BIKE-4' } } }, payload: { riskId: id } };
  assert.match((await resolvers.markHandled(noUser)).error, /viewing user/);
  assert.match((await resolvers.markHandled(req('BIKE-4', { payload: { riskId: id, note: 'x'.repeat(2001) } }))).error, /2000/);
});

// ---------------------------------------------------------------- render of the JSX tree

/** Bundles issue-panel.jsx with plain-string stand-ins for the Forge components, so the tree can be inspected under Node. */
async function loadPanelModule() {
  const stubs = {
    '@forge/react': `
      ${['Button', 'Checkbox', 'Heading', 'Image', 'Inline', 'Link', 'Lozenge', 'Modal', 'ModalBody', 'ModalFooter', 'ModalHeader', 'ModalTitle', 'ModalTransition', 'SectionMessage', 'Stack', 'Text', 'TextArea'].map((n) => `export const ${n} = '${n}';`).join('\n')}
      export default { render() {} };`,
    '@forge/bridge': 'export const invoke = async () => ({});',
  };
  const result = await build({
    entryPoints: [new URL('../src/issue-panel.jsx', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')],
    bundle: true, write: false, format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"test"' },
    plugins: [{
      name: 'forge-stubs',
      setup(b) {
        b.onResolve({ filter: /^@forge\/(react|bridge)$/ }, (a) => ({ path: a.path, namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({ contents: stubs[a.path], loader: 'js' }));
      },
    }],
  });
  const text = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(text).toString('base64')}`);
}

/** Expands function components and flattens the tree into `{ type, props, children }` nodes. */
function expand(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return [];
  if (Array.isArray(node)) return node.flatMap(expand);
  if (typeof node === 'string' || typeof node === 'number') return [{ type: '#text', text: String(node) }];
  if (typeof node.type === 'function') return expand(node.type(node.props));
  const { children, ...props } = node.props ?? {};
  return [{ type: node.type, props, children: expand(children) }];
}
const walk = (nodes, fn) => nodes.forEach((n) => { fn(n); if (n.children) walk(n.children, fn); });
const textOf = (nodes) => { const out = []; walk(nodes, (n) => { if (n.type === '#text') out.push(n.text); }); return out.join(' | '); };
const find = (nodes, type) => { const out = []; walk(nodes, (n) => { if (n.type === type) out.push(n); }); return out; };

// @doppel:req R43 -- the panel shows the headline, the image, the freshness line, the risk list and one Details button per risk
test('the BIKE-4 panel renders headline, image, freshness line, unknown label and a risk row with Details per risk', async () => {
  const { PanelView } = await loadPanelModule();
  const { resolvers } = setup();
  const { panel } = await resolvers.getPanel(req('BIKE-4'));
  // BIKE-4 has no unknown label of its own; add the one BIKE-2 reports to check the warning.
  const withUnknown = { ...panel, unknownLabels: ['terminal-auth'] };
  const tree = expand(PanelView({ panel: withUnknown }));
  const text = textOf(tree);
  assert.ok(text.includes(panel.headline));
  assert.equal(find(tree, 'Image')[0].props.src, panel.view.image);
  assert.ok(text.includes(panel.freshness));
  assert.match(text, /terminal-auth.*not in the published architecture/);
  const details = find(tree, 'Button').filter((b) => textOf(b.children) === 'Details');
  assert.equal(details.length, panel.risks.length);
  for (const r of panel.risks) assert.ok(text.includes(r.focus));
  assert.equal(find(tree, 'Modal').length, 0);
});

// @doppel:req R43 -- the modal lists facts with source links, checks, files, tests and Mark handled with a note
test('the modal of a risk shows facts with links, checks, files, tests, a note field and Mark handled', async () => {
  const { PanelView } = await loadPanelModule();
  const { resolvers } = setup();
  const { panel } = await resolvers.getPanel(req('BIKE-4'));
  const risk = panel.risks.find((r) => r.files.length > 0 && r.tests.length > 0 && r.facts.some((f) => f.source?.kind === 'model'));
  assert.ok(risk, 'a risk with files, tests and a model fact exists');
  const tree = expand(PanelView({ panel, openId: risk.id }));
  const modal = find(tree, 'Modal');
  assert.equal(modal.length, 1);
  const text = textOf(modal);
  for (const f of risk.facts) assert.ok(text.includes(f.text));
  for (const f of [...risk.files, ...risk.tests]) assert.ok(text.includes(f));
  assert.ok(find(modal, 'Link').some((l) => /viewpage\.action\?pageId=10/.test(l.props.href)));
  assert.equal(find(modal, 'TextArea').length, 1);
  assert.ok(find(modal, 'Button').some((b) => textOf(b.children) === 'Mark handled'));
});

// @doppel:req R43 -- a handled risk shows who and when instead of the note field and the Mark handled button
test('a handled risk shows the mark and offers no Mark handled', async () => {
  const { PanelView } = await loadPanelModule();
  const { resolvers } = setup();
  const first = await resolvers.getPanel(req('BIKE-4'));
  const id = first.panel.risks[0].id;
  await resolvers.markHandled(req('BIKE-4', { payload: { riskId: id, note: 'done it' } }));
  const { panel } = await resolvers.getPanel(req('BIKE-4'));
  const modal = find(expand(PanelView({ panel, openId: id })), 'Modal');
  assert.match(textOf(modal), /Marked handled by acc-1.*Note: done it/);
  assert.equal(find(modal, 'TextArea').length, 0);
  assert.ok(!find(modal, 'Button').some((b) => textOf(b.children) === 'Mark handled'));
});

// @doppel:req R43,R38 -- messages for no pages and an invalid model; the format document is named by path, not linked
test('no-pages and invalid-model panels show their message; the format document is a path, not a link', async () => {
  const { PanelView } = await loadPanelModule();
  const noPages = expand(PanelView({ panel: { status: 'no-pages', message: 'No architecture pages found for this project.', risks: [] } }));
  assert.match(textOf(noPages), /No architecture pages found/);
  assert.match(textOf(noPages), /docs\/architecture-format\.md/);
  assert.equal(find(noPages, 'Link').length, 0);
  const invalid = expand(PanelView({ panel: { status: 'invalid-model', message: 'Unable to validate model.', risks: [] } }));
  assert.match(find(invalid, 'SectionMessage')[0].props.title, /could not be read/);
  assert.match(textOf(invalid), /Unable to validate model/);
});

// @doppel:req R43 -- a source link: model facts open the architecture page, change request facts the issue
test('sourceLink builds page and issue links and falls back to text', async () => {
  const { sourceLink } = await loadPanelModule();
  assert.match(sourceLink({ kind: 'model', pageId: '10', element: 'billing', version: 1 }).href, /pageId=10$/);
  assert.equal(sourceLink({ kind: 'cr', issueKey: 'BIKE-4', field: 'summary' }).href, '/browse/BIKE-4');
  assert.equal(sourceLink({ kind: 'model', element: 'x' }).href, null);
});

// @doppel:req R43,R53 -- insufficient input: "Not enough to judge impact", depth, what is missing, the block checklist, the four kinds, notRead list and a Save button
test('an insufficient panel renders the message, depth, missing, checklist with names, kinds, notRead list, description and Save', async () => {
  const { PanelView } = await loadPanelModule();
  const panel = {
    status: 'insufficient', message: 'Not enough to judge impact', depth: 'Generic',
    missing: ['blocks of the published architecture the change touches', 'kind of change (behaviour, data, interface or UI)'],
    suggestions: [{ id: 'billing', name: 'Billing', quote: 'money handling' }],
    checklist: [{ id: 'billing', name: 'Billing' }, { id: 'http-api', name: 'HTTP API' }],
    changeKinds: ['data'], description: 'saved text',
    notRead: [{ id: '1', filename: 'spec.pdf', reason: 'unsupported type' }], risks: [],
  };
  const tree = expand(PanelView({ panel }));
  const text = textOf(tree);
  assert.equal(find(tree, 'SectionMessage')[0].props.title, 'Not enough to judge impact');
  assert.match(text, /Depth: Generic/);
  assert.match(text, /Missing: blocks of the published architecture the change touches/);
  assert.match(text, /Missing: kind of change/);
  assert.match(text, /Possible block \(low confidence\): Billing.*money handling/);
  assert.match(text, /spec\.pdf: unsupported type/);
  const labels = find(tree, 'Checkbox').map((c) => c.props.label);
  assert.deepEqual(labels, ['Billing (billing)', 'HTTP API (http-api)', 'behaviour', 'data', 'interface', 'UI']);
  assert.equal(find(tree, 'Checkbox').find((c) => c.props.label === 'data').props.isChecked, true);
  assert.equal(find(tree, 'Checkbox').find((c) => c.props.label === 'behaviour').props.isChecked, false);
  assert.equal(find(tree, 'TextArea')[0].props.value, 'saved text');
  const save = find(tree, 'Button').filter((b) => /Save/.test(textOf(b.children)));
  assert.equal(save.length, 1);
  assert.equal(save[0].props.isDisabled, false);
  assert.equal(find(tree, 'Image').length, 0);
  assert.equal(find(tree, 'Modal').length, 0);
});

// @doppel:req R53 -- Save stays disabled until a block or a kind is picked; ticking calls the handlers
test('the insufficient form disables Save with nothing picked and passes toggles to its handlers', async () => {
  const { PanelView } = await loadPanelModule();
  const calls = [];
  const panel = { status: 'insufficient', checklist: [{ id: 'billing', name: 'Billing' }], changeKinds: [], risks: [] };
  const tree = expand(PanelView({ panel, onToggleBlock: (id) => calls.push(['block', id]), onToggleKind: (k) => calls.push(['kind', k]), onSave: () => calls.push(['save']) }));
  assert.equal(find(tree, 'Button').find((b) => /Save/.test(textOf(b.children))).props.isDisabled, true);
  find(tree, 'Checkbox')[0].props.onChange();
  find(tree, 'Checkbox').find((c) => c.props.label === 'UI').props.onChange();
  assert.deepEqual(calls, [['block', 'billing'], ['kind', 'UI']]);
});

// @doppel:end block=issue-panel
