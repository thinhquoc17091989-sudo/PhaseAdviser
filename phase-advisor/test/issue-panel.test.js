import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { decideStage, getCrRisks } from '../src/context.js';
import { createIssuePanelResolvers } from '../src/issue-panel-resolvers.js';
import { createReviewState } from '../src/review-state.js';
import { createSettingsStore } from '../src/settings.js';
import { plainText } from '../src/marks.js';

// @doppel:begin block=issue-panel req=R35,R43,R53 design=codegeist-phase-advisor/evidence/analysis

const fixture = (name) => readFileSync(new URL(`./fixtures/bike-share/${name}`, import.meta.url), 'utf8');
const MODEL_TEXT = fixture('published-v1/model.json');
const SVG_TEXT = fixture('published-v1/bike-share.svg');
const RIDING_SVG = fixture('published-v1/bike-share/riding.svg');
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
    if (p.includes('/pages/10/children')) {
      return ok({ results: [{ id: '11', title: 'bike-share', version: { number: 1 } }, { id: '12', title: 'BIKE architecture · bike-share/riding', version: { number: 1 } }] });
    }
    if (p.includes('/pages/10?')) return ok({ version: { number: 1 }, body: { storage: { value: code(MODEL_TEXT) } } });
    if (p.includes('/pages/11?')) return ok({ version: { number: 1 }, body: { storage: { value: code(SVG_TEXT) } } });
    if (p.includes('/pages/12?')) return ok({ version: { number: 1 }, body: { storage: { value: code(RIDING_SVG) } } });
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
      ${['Box', 'Button', 'Checkbox', 'Code', 'DynamicTable', 'Em', 'Frame', 'Heading', 'Inline', 'Link', 'Lozenge', 'Modal', 'ModalBody', 'ModalFooter', 'ModalHeader', 'ModalTitle', 'ModalTransition', 'Pressable', 'ProgressBar', 'RadioGroup', 'SectionMessage', 'Select', 'Spinner', 'Stack', 'Strong', 'Tab', 'TabList', 'TabPanel', 'Tabs', 'Text', 'TextArea', 'Textfield', 'Tooltip', 'User'].map((n) => `export const ${n} = '${n}';`).join('\n')}
      export const xcss = (s) => s;
      export default { render() {} };`,
    '@forge/bridge': `export const invoke = async () => ({});
      export const events = { on: async () => ({ unsubscribe() {} }), emit: async () => {} };
      export const rovo = { isEnabled: async () => true, open: async () => {} };
      export const router = { open: async () => {} };`,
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
// the drawn text with nothing between pieces: a marked name is a symbol and a styled word, drawn as two pieces
const flatText = (nodes) => { const out = []; walk(nodes, (n) => { if (n.type === '#text') out.push(n.text); }); return out.join(''); };
/** A row's title as the panel draws it: its names with their symbols. */
// a row draws interfaces as a code chip (no quotes); a heading, text only, keeps the quotes
const shown = (row, full = false) => plainText((full ? row.fullTitleMarks : row.titleMarks) ?? row.title, { symbols: true, quotes: full });
const find = (nodes, type) => { const out = []; walk(nodes, (n) => { if (n.type === type) out.push(n); }); return out; };
// the risk rows drawn
const riskRows = (nodes) => find(nodes, 'Pressable').filter((p) => p.props.padding === 'space.075');
// the phase tabs: their labels, and the panel of one tab by its index
const tabLabels = (nodes) => find(find(nodes, 'Tabs').find((t) => t.props.id === 'phase-tabs')?.children ?? [], 'Tab').map((t) => textOf(t.children));
const tabPanel = (nodes, i) => find(find(nodes, 'Tabs').find((t) => t.props.id === 'phase-tabs').children, 'TabPanel')[i].children;

// @doppel:req R43 -- the panel shows the summary, the diagram frame, the approval line and one pressable row per open row, high first
test('the BIKE-4 panel renders summary, diagram frame, approval line, unknown label and one row per open row', async () => {
  const { PanelView, DIAGRAM_FRAME } = await loadPanelModule();
  const { resolvers } = setup();
  const { panel } = await resolvers.getPanel(req('BIKE-4'));
  // BIKE-4 has no unknown label of its own; add the one BIKE-2 reports to check the warning.
  const withUnknown = { ...panel, unknownLabels: ['terminal-auth'] };
  const tree = expand(PanelView({ panel: withUnknown }));
  const text = textOf(tree);
  assert.match(text, /^Touches /);
  const frames = find(tree, 'Frame');
  assert.equal(frames.length, 1);
  assert.equal(frames[0].props.resource, DIAGRAM_FRAME);
  // the architecture box: "Approved … by …", the version, what was checked, the commit
  assert.ok(text.includes(panel.freshness.replace(/^Architecture approved/, 'Approved').replace(/ · commit \S+$/, '')), text);
  assert.match(text, /\d+ views?, \d+ parts checked/);
  assert.match(text, /Commit [0-9a-f]{7}/);
  assert.match(text, /terminal-auth" names a part that is not in the approved architecture/);
  const open = panel.rows.filter((r) => r.state === 'open');
  assert.ok(open.length > 0 && open.length < panel.risks.length, 'rows merge the risks of one rule');
  // low questions of now fold into "Show N low" under the others
  const nowOpen = open.filter((r) => !r.later && !r.suggestion);
  const folded = nowOpen.some((r) => r.severity !== 'low') ? nowOpen.filter((r) => r.severity === 'low') : [];
  assert.equal(riskRows(tree).length, open.length - folded.length);
  for (const r of open.filter((x) => !folded.includes(x))) assert.ok(flatText(tree).includes(shown(r)), shown(r));
  if (folded.length) {
    assert.ok(find(tree, 'Button').some((b) => textOf(b.children) === `Show ${folded.length} low`));
    let asked = null;
    const unfolded = expand(PanelView({ panel: withUnknown, showLow: true, onShowLow: (v) => { asked = v; } }));
    assert.equal(riskRows(unfolded).length, open.length);
    find(unfolded, 'Button').find((b) => textOf(b.children) === `Hide ${folded.length} low`).props.onClick();
    assert.equal(asked, false);
  }
  // one tab per phase: design and code, now, selected; verify next to it
  assert.deepEqual(tabLabels(tree).map((l) => l.replace(/ \(\d+\)$/, '')), ['Design & code', 'Verify', 'Timeline']);
  assert.equal(find(tree, 'Tabs').find((t) => t.props.id === 'phase-tabs').props.selected, 0);
  const levels = riskRows(tree).map((p) => textOf(find(p.children, 'Lozenge')[0].children));
  assert.deepEqual(levels, [...levels].sort((x, y) => ['high', 'medium', 'low'].indexOf(x) - ['high', 'medium', 'low'].indexOf(y)));
  assert.equal(find(tree, 'Modal').length, 0);
});

// @doppel:req R43 -- a row without an evidence table lists the facts of all its risks with source links
test('the details of a row without an evidence table show facts with links, code, tests, a note field and Mark handled', async () => {
  const { PanelView } = await loadPanelModule();
  const { resolvers } = setup();
  const loaded = (await resolvers.getPanel(req('BIKE-4'))).panel;
  const found = loaded.rows.find((r) => r.state === 'open' && r.files.length > 0 && r.facts.some((f) => f.source?.kind === 'model'));
  assert.ok(found, 'an open row with files and a model fact exists');
  // Rules of custom packs have no evidence table: the same row without one
  const row = { ...found, evidence: null };
  const panel = { ...loaded, rows: loaded.rows.map((r) => (r.id === row.id ? row : r)) };
  const tree = expand(PanelView({ panel, openId: row.id }));
  const modal = find(tree, 'Modal');
  assert.equal(modal.length, 1);
  const text = textOf(modal);
  for (const id of row.riskIds) {
    for (const f of panel.risks.find((r) => r.id === id).facts) assert.ok(text.includes(f.text));
  }
  assert.match(text, /Code: .* · Tests: /);
  assert.equal(find(modal, 'DynamicTable').length, 0);
  for (const f of [...row.files, ...row.tests]) assert.ok(text.includes(f));
  assert.ok(find(modal, 'Link').some((l) => /viewpage\.action\?pageId=10/.test(l.props.href)));
  assert.equal(find(modal, 'TextArea').length, 1);
  assert.ok(find(modal, 'Button').some((b) => textOf(b.children) === 'Mark handled'));
});

// @doppel:req R43 -- with places, the details show where in the code: lines on the repository's site, how sure, the editor links
test('the details of a row with code places show the lines, how sure, and links to open them', async () => {
  const { PanelView } = await loadPanelModule();
  const { resolvers } = setup();
  const loaded = (await resolvers.getPanel(req('BIKE-4'))).panel;
  const found = loaded.rows.find((r) => r.state === 'open' && r.files.length > 0);
  const place = (over) => ({
    kind: 'part', block: 'billing', req: null, about: 'Billing', file: 'src/billing.js', from: 1, to: 50, lines: 'lines 1–50',
    label: 'src/billing.js lines 1–50', how: 'marker', note: null, link: 'https://github.com/t/r/blob/abc1234/src/billing.js#L1-L50',
    dev: 'https://github.dev/t/r/blob/abc1234/src/billing.js', ...over,
  });
  const row = {
    ...found,
    places: [place({}), place({ kind: 'requirement', req: 'R6', about: '"Charge the card when the ride ends"', from: 40, to: 40, label: 'src/billing.js line 40', how: 'phrase', note: 'best guess from the requirement' })],
    morePlaces: 3,
    links: [{ file: 'test/billing.test.js', link: 'https://github.com/t/r/blob/abc1234/test/billing.test.js' }],
  };
  const panel = { ...loaded, rows: loaded.rows.map((r) => (r.id === row.id ? row : r)) };
  const modal = find(expand(PanelView({ panel, openId: row.id })), 'Modal');
  const text = textOf(modal);
  // the Code tab: a table of part, file and lines, how sure, and github.dev
  const tabs = find(modal, 'Tab').map((t) => textOf(t.children));
  assert.deepEqual(tabs.map((t) => t.replace(/ \(\d+\)$/, '')), ['What to do', 'Evidence', 'Code', 'Comments']);
  assert.equal(tabs[2], 'Code (2)');
  const table = find(modal, 'DynamicTable').find((t) => t.props.head.cells.map((c) => c.content).join('|') === 'Part|Where|Open in');
  assert.ok(table, 'the code table');
  const cells = (i) => table.props.rows[i].cells.map((c) => textOf(expand(c.content)));
  assert.deepEqual(cells(0), ['Billing', 'src/billing.js | lines 1–50', 'github.dev']);
  assert.deepEqual(cells(1), ['"Charge the card when the ride ends"', 'src/billing.js | lines 1–50 | best guess from the requirement', 'github.dev']);
  assert.match(text, /and 3 more places/);
  assert.match(text, /Other files:/);
  assert.ok(!/Code: .* · Tests: /.test(text), 'the file list gives way to the places');
  const hrefs = [...find(modal, 'Link'), ...table.props.rows.flatMap((r) => r.cells.flatMap((c) => find(expand(c.content), 'Link')))].map((l) => l.props.href);
  for (const h of [row.places[0].link, row.places[0].dev, row.links[0].link]) assert.ok(hrefs.includes(h), h);
  assert.doesNotMatch(text, /Open in Kiro|VS Code/);
});

// @doppel:req R43 -- details: why it matters, one checkbox per check, the evidence table, one architecture link, the rule in small print
test('the details of a row show why, checkboxes per check, the evidence table and one architecture link', async () => {
  const { PanelView } = await loadPanelModule();
  const { resolvers } = setup();
  const { panel } = await resolvers.getPanel(req('BIKE-1'));
  const row = panel.rows.find((r) => r.rule === 'INT-1');
  assert.ok(row.why && row.evidence && row.checks.length > 1 && row.architecture?.pageId);
  const ticked = [];
  const modal = find(expand(PanelView({ panel, openId: row.id, checked: [row.checks[0]], onCheck: (c) => ticked.push(c) })), 'Modal');
  const text = textOf(modal);
  // why it matters: one line under the title, not a section of its own
  assert.ok(text.includes(row.why));
  assert.ok(!text.includes('Why it matters'));
  const boxes = find(modal, 'Checkbox');
  assert.deepEqual(boxes.map((b) => b.props.label), row.checks);
  assert.equal(boxes[0].props.isChecked, true);
  assert.equal(boxes[1].props.isChecked, false);
  boxes[1].props.onChange();
  assert.deepEqual(ticked, [row.checks[1]]);
  const [table] = find(modal, 'DynamicTable');
  assert.deepEqual(table.props.head.cells.map((c) => c.content), ['Between', 'What they exchange', 'In the CR']);
  assert.equal(table.props.rows.length, row.evidence.rows.length);
  // a cell with a source links to the change request
  const cells = table.props.rows.flatMap((r) => r.cells.flatMap((c) => expand(c.content)));
  assert.ok(cells.some((c) => c.type === 'Link' && /\/browse\/BIKE-1/.test(c.props.href)));
  const arch = find(modal, 'Link').filter((l) => /^Open the architecture/.test(textOf(l.children)));
  assert.equal(arch.length, 1);
  assert.match(text, /Rule INT-1 · interfaces/);
});

// @doppel:req R43,R44 -- the ticked checks go into the note stored with Mark handled
test('noteWithChecks appends the ticked checks to the note, within the note limit', async () => {
  const { noteWithChecks } = await loadPanelModule();
  assert.equal(noteWithChecks('looked at it', ['A', 'B']), 'looked at it\nChecked: A; B');
  assert.equal(noteWithChecks('  ', ['A']), 'Checked: A');
  assert.equal(noteWithChecks('only note', []), 'only note');
  assert.ok(noteWithChecks('', ['x'.repeat(3000)]).length <= 2000);
});

// @doppel:req R43,R44 -- Mark handled on a row marks all its risks; the row moves to the handled list and shows who and when
test('a handled row shows the mark, offers no Mark handled and sits in the handled list', async () => {
  const { PanelView } = await loadPanelModule();
  const { resolvers } = setup();
  const first = await resolvers.getPanel(req('BIKE-4'));
  const row = first.panel.rows.find((r) => !r.later && r.riskIds.length > 1);
  const m = await resolvers.markHandled(req('BIKE-4', { payload: { riskIds: row.riskIds, note: 'done it' } }));
  assert.equal(m.ok, true);
  assert.deepEqual(m.riskIds, row.riskIds);
  const { panel } = await resolvers.getPanel(req('BIKE-4'));
  const done = panel.rows.find((r) => r.state === 'handled' && r.rule === row.rule);
  assert.deepEqual(done.riskIds, row.riskIds);
  assert.ok(!panel.rows.some((r) => r.state === 'open' && r.rule === row.rule));
  const modal = find(expand(PanelView({ panel, openId: done.id })), 'Modal');
  assert.match(textOf(modal), /Marked handled by acc-1.*Note: done it/);
  assert.equal(find(modal, 'TextArea').length, 0);
  assert.ok(!find(modal, 'Button').some((b) => textOf(b.children) === 'Mark handled'));
  // the handled row stays in its phase, under the open ones; its card shows who answered and the note
  const tree = expand(PanelView({ panel }));
  assert.ok(flatText(tree).includes(shown(done)));
  assert.match(textOf(tabPanel(tree, 0)), /\d+ open · 1 handled/);
  const drawn = riskRows(tree).find((p) => flatText(p.children).includes(shown(done)));
  assert.equal(textOf(find(drawn.children, 'Lozenge')[0].children), 'Handled');
  assert.equal(riskRows(tabPanel(tree, 0)).at(-1), drawn, 'after the open rows');
  const card = expand(PanelView({ panel, rowOpenId: done.id }));
  assert.match(textOf(card), /Answer \| ✓ \| acc-1 \| .*done it/);
  assert.ok(find(card, 'Button').some((b) => textOf(b.children) === 'Open details'));
  assert.ok(!find(card, 'Button').some((b) => /Mark handled/.test(textOf(b.children))));
});

// @doppel:req R43,R44 -- Skip: one click, no note; the row is set aside as skipped and the timeline says who skipped it
test('Skip sets a question aside without a note, shows who skipped it and logs it', async () => {
  const { PanelView } = await loadPanelModule();
  const { resolvers } = setup();
  const first = await resolvers.getPanel(req('BIKE-4'));
  const row = first.panel.rows.find((r) => r.state === 'open' && !r.later);
  const skipped = [];
  const card = expand(PanelView({ panel: first.panel, rowOpenId: row.id, onSkip: (r) => skipped.push(r.id) }));
  find(card, 'Button').find((b) => textOf(b.children) === 'Skip').props.onClick();
  assert.deepEqual(skipped, [row.id]);
  const m = await resolvers.markHandled(req('BIKE-4', { payload: { riskIds: row.riskIds, note: '', skipped: true, question: row.fullTitleMarks } }));
  assert.equal(m.ok, true);
  assert.equal(m.mark.skipped, true);
  const { panel } = await resolvers.getPanel(req('BIKE-4'));
  const done = panel.rows.find((r) => r.state === 'handled' && r.rule === row.rule);
  assert.equal(done.handled.skipped, true);
  const doneCard = expand(PanelView({ panel, rowOpenId: done.id }));
  assert.match(textOf(doneCard), /Answer \| Skipped by \| acc-1/);
  assert.ok(!find(doneCard, 'Button').some((b) => textOf(b.children) === 'Skip'), 'a handled row offers no Skip');
  assert.equal(panel.timeline[0].what[0], `Skipped: ${row.fullTitle}`);
});

// @doppel:req R43 -- the stage moves only with the button, for everyone; opening a tab only looks
test('Start verifying moves the stage for everyone; a tab only looks; Back to design & code moves it back', async () => {
  const { PanelView } = await loadPanelModule();
  const { resolvers } = setup();
  assert.equal((await resolvers.setStage(req('BIKE-4', { payload: { stage: 'verify' } }))).ok, false, 'no analysis yet');
  const first = await resolvers.getPanel(req('BIKE-4'));
  assert.equal(first.panel.stage, 'build');
  assert.equal(first.panel.stageMove, null);
  const moves = [];
  const tree = expand(PanelView({ panel: first.panel, tab: 'verify', onStage: (s) => moves.push(s) }));
  const start = find(tree, 'Button').find((b) => textOf(b.children) === 'Start verifying');
  assert.ok(start, 'the Verify tab offers Start verifying');
  assert.ok(!find(tree, 'Button').some((b) => textOf(b.children) === 'Back to design & code'));
  assert.equal((await resolvers.getPanel(req('BIKE-4'))).panel.stage, 'build', 'looking at the tab moved nothing');
  start.props.onClick();
  assert.deepEqual(moves, ['verify']);

  assert.equal((await resolvers.setStage(req('BIKE-4', { payload: { stage: 'review' } }))).ok, false);
  const moved = await resolvers.setStage(req('BIKE-4', { payload: { stage: 'verify' } }));
  assert.deepEqual(moved.move, { stage: 'verify', by: 'acc-1', at: 777, reason: 'button' });
  assert.equal((await resolvers.setStage(req('BIKE-4', { payload: { stage: 'verify' } }))).unchanged, true);
  const { panel } = await resolvers.getPanel(req('BIKE-4', { context: { extension: { issue: { key: 'BIKE-4' } }, accountId: 'acc-2' } }));
  assert.equal(panel.stage, 'verify', 'another person sees the same stage');
  assert.deepEqual(panel.stageMove, { by: 'acc-1', at: 777, reason: 'button' });
  assert.ok(panel.timeline[0].what.includes('Verify started'));
  const after = expand(PanelView({ panel, onStage: (s) => moves.push(s) }));
  assert.match(textOf(after), /Verify started by \| acc-1 \| on /);
  find(after, 'Button').find((b) => textOf(b.children) === 'Back to design & code').props.onClick();
  assert.deepEqual(moves, ['verify', 'build']);
  // an answer now is a verify answer
  const row = panel.rows.find((r) => r.state === 'open' && !r.later && !r.suggestion);
  const m = await resolvers.markHandled(req('BIKE-4', { payload: { riskIds: row.riskIds, note: 'tested', question: row.fullTitleMarks } }));
  assert.equal(m.mark.stage, 'verify');
  // a done ticket offers no button
  const frozen = expand(PanelView({ panel: { ...panel, history: { ...panel.history, frozen: true } }, onStage: () => {} }));
  assert.ok(!find(frozen, 'Button').some((b) => /Start verifying|Back to design/.test(textOf(b.children))));
});

// @doppel:req R43 -- a new ticket is in design and code; one analysed in verify before the button existed stays there
test('the stage starts in design and code; a ticket analysed in verify before keeps verify', async () => {
  const reviewState = createReviewState({ kvs: fakeKvs() });
  const cr = { issueKey: 'BIKE-9' };
  assert.deepEqual(await decideStage(cr, { reviewState }), { stage: 'build', by: null, at: null, reason: null });
  assert.deepEqual(await decideStage(cr, { reviewState, previous: { stage: 'verify', analysedAt: 5 } }), { stage: 'verify', by: null, at: 5, reason: 'kept' });
  assert.equal((await reviewState.getStage('BIKE-9')).reason, 'kept', 'kept once, then it is a stage like any other');
});

// @doppel:req R43 -- a block clicked in the diagram filters the rows to that block; Show all clears it
test('a block filter lists only the rows of that block and offers Show all', async () => {
  const { PanelView } = await loadPanelModule();
  const { resolvers } = setup();
  const { panel } = await resolvers.getPanel(req('BIKE-4'));
  const block = 'dock-terminals';
  const tree = expand(PanelView({ panel, filter: block }));
  const text = textOf(tree);
  const mine = panel.rows.filter((r) => r.state === 'open' && !r.later && r.blocks.includes(block));
  assert.ok(mine.length > 0);
  assert.match(text, new RegExp(`Risks on ${panel.blockNames[block]} \\(${mine.length} open\\)`));
  assert.equal(riskRows(tabPanel(tree, 0)).length, mine.length);
  let cleared = false;
  find(expand(PanelView({ panel, filter: block, onShowAll: () => { cleared = true; } })), 'Button')
    .find((b) => textOf(b.children) === 'Show all').props.onClick();
  assert.equal(cleared, true);
});

// @doppel:req R43 -- full screen moves the one Frame into a wide modal; the panel keeps a line to close it
test('full screen shows the diagram frame in a wide modal and not in the panel', async () => {
  const { PanelView, DIAGRAM_FRAME } = await loadPanelModule();
  const { resolvers } = setup();
  const { panel } = await resolvers.getPanel(req('BIKE-4'));
  const tree = expand(PanelView({ panel, expanded: true, filter: 'http-api' }));
  const frames = find(tree, 'Frame');
  assert.equal(frames.length, 1, 'a module renders one Frame at a time');
  const modal = find(tree, 'Modal');
  assert.equal(modal.length, 1);
  assert.equal(modal[0].props.width, '95%');
  assert.equal(find(modal, 'Frame')[0].props.resource, DIAGRAM_FRAME);
  assert.match(textOf(modal), /Risks on HTTP API/);
  assert.match(textOf(tree), /The diagram is open in full screen/);
});

// @doppel:req R43 -- a risk opened in full screen shows its details under the diagram, not in a second modal
test('in full screen a risk opens its details under the diagram with Back and Mark handled', async () => {
  const { PanelView } = await loadPanelModule();
  const { resolvers } = setup();
  const { panel } = await resolvers.getPanel(req('BIKE-4'));
  const row = panel.rows.find((r) => r.state === 'open' && r.blocks.includes('http-api'));
  const calls = [];
  const tree = expand(PanelView({
    panel, expanded: true, filter: 'http-api', openId: row.id, selectedId: row.id,
    onClose: () => calls.push('back'), onMark: (r) => calls.push(['mark', r.id]),
  }));
  const modals = find(tree, 'Modal');
  assert.equal(modals.length, 1, 'only the full screen modal');
  assert.equal(modals[0].props.width, '95%');
  assert.equal(find(tree, 'Frame').length, 1);
  const text = textOf(modals);
  assert.ok(flatText(modals).includes(shown(row, true)));
  assert.deepEqual(find(modals, 'Checkbox').map((c) => c.props.label), row.checks);
  assert.equal(find(modals, 'TextArea').length, 1);
  assert.equal(find(modals, 'Pressable').length, 0, 'the list gives way to the details');
  find(modals, 'Button').find((b) => /Back to the list/.test(textOf(b.children))).props.onClick();
  find(modals, 'Button').find((b) => textOf(b.children) === 'Mark handled').props.onClick();
  assert.deepEqual(calls, ['back', ['mark', row.id]]);
});

// @doppel:req R43 -- row text starts at the left: the row is a button, whose text would be centred
test('row title and evidence are aligned to the start', async () => {
  const { RiskRow } = await loadPanelModule();
  const row = { id: 'open:X', state: 'open', severity: 'high', title: 'T', detail: 'D', chip: 'C' };
  const texts = find(expand(RiskRow({ row, onOpen: () => {} })), 'Text');
  assert.deepEqual(texts.map((t) => t.props.align), ['start']);
});

// @doppel:req R43 -- the frame gets the image, the direct blocks, the rows and the focus
test('diagramPayload carries what the frame draws', async () => {
  const { diagramPayload } = await loadPanelModule();
  const { resolvers } = setup();
  const { panel } = await resolvers.getPanel(req('BIKE-4'));
  const p = diagramPayload(panel, { selectedId: panel.rows[0].id, filter: null, expanded: true });
  assert.equal(p.issueKey, 'BIKE-4');
  assert.equal(p.image, panel.view.image);
  assert.deepEqual(p.direct, panel.directBlocks);
  assert.equal(p.rows.length, panel.rows.length);
  assert.deepEqual(Object.keys(p.rows[0]).sort(), ['blocks', 'edges', 'id', 'severity', 'state']);
  assert.equal(p.selected, panel.rows[0].id);
  assert.equal(p.expanded, true);
});

// @doppel:req R43,R38 -- messages for no pages and an invalid model; no architecture: the example in Settings, or the guide
test('no-pages and invalid-model panels show their message; no architecture offers the example and the guide', async () => {
  const { PanelView } = await loadPanelModule();
  const opened = [];
  const noPages = expand(PanelView({ panel: { status: 'no-pages', issueKey: 'BIKE-9', message: 'No architecture page was found for this project in Confluence.', risks: [] }, onSources: () => opened.push(1) }));
  assert.equal(find(noPages, 'SectionMessage')[0].props.title, 'No architecture for BIKE yet');
  assert.match(textOf(noPages), /checks each change against the project's architecture in Confluence, and none was found for BIKE/);
  assert.match(textOf(noPages), /label phase-advisor-architecture, and bike as a second label, or BIKE in its title or as its space key/);
  assert.doesNotMatch(textOf(noPages), /in the repository/);
  find(noPages, 'Button').find((b) => textOf(b.children) === 'Load the example in Settings').props.onClick();
  assert.deepEqual(opened, [1]);
  assert.match(find(noPages, 'Link')[0].props.href, /^https:\/\/github\.com\/.*docs\/architecture-format\.md$/);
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

// A picker outline as context.js builds it: the overview, and Riding opening from the overview.
const PICK = {
  start: 'bike-share',
  views: [
    { id: 'bike-share', title: 'Overview', parent: null, own: ['http-api', 'riding'], opens: [{ block: 'riding', view: 'bike-share/riding' }] },
    { id: 'bike-share/riding', title: 'riding', parent: 'bike-share', own: ['billing'], opens: [] },
  ],
};
const PICK_PANEL = {
  status: 'insufficient', issueKey: 'BIKE-5', message: 'Not enough to judge impact', depth: 'Generic',
  missing: ['blocks of the published architecture the change touches', 'kind of change (behaviour, data, interface or UI)'],
  suggestions: [{ id: 'billing', name: 'Billing', quote: 'money handling' }, { id: 'http-api', name: 'HTTP API', quote: 'API-error.png', why: 'file name' }],
  checklist: [{ id: 'billing', name: 'Billing', view: 'bike-share/riding' }, { id: 'http-api', name: 'HTTP API', view: 'bike-share' }, { id: 'riding', name: 'Riding', view: 'bike-share' }],
  pick: PICK, changeKinds: ['data'], description: 'saved text',
  notRead: [{ id: '1', filename: 'spec.pdf', reason: 'file type not read' }, { id: '2', filename: 'BIKE-5-terminal-screen.png', reason: 'picture, not read', picture: true }],
  risks: [],
};

// @doppel:req R43,R53 -- insufficient input: the message, what is missing, the likely parts, the diagram picker, the kinds, the not-read list and Save
test('an insufficient panel shows the likely parts, the diagram to pick on, the picked parts, kinds, not-read list and Save', async () => {
  const { PanelView, DIAGRAM_FRAME } = await loadPanelModule();
  const tree = expand(PanelView({ panel: PICK_PANEL, form: { blocks: ['billing'], changeKinds: ['data'], description: 'saved text' }, pick: { viewId: 'bike-share', image: '<svg/>' } }));
  const text = textOf(tree);
  assert.equal(find(tree, 'SectionMessage')[0].props.title, 'Not enough to judge impact');
  assert.match(text, /Depth: Generic/);
  assert.match(text, /Missing: kind of change/);
  assert.match(text, /Which parts does the change affect\?/);
  // likely parts: a button each, ticked when picked, with the reason in plain words
  assert.match(text, /✓ Billing \| "money handling"/);
  assert.match(text, /\+ HTTP API \| the file name API-error\.png/);
  // pictures apart, with what to do; other files with their reason
  assert.match(text, /A picture is not read: BIKE-5-terminal-screen\.png\. If it shows something the change depends on, write what it shows/);
  assert.match(text, /spec\.pdf: file type not read/);
  assert.equal(find(tree, 'SectionMessage').find((s) => s.props.title === 'Not read') !== undefined, true);
  // the diagram of the view, and a button into the part that opens
  assert.deepEqual(find(tree, 'Frame').map((f) => f.props.resource), [DIAGRAM_FRAME]);
  assert.ok(find(tree, 'Button').some((b) => textOf(b.children) === 'Open Riding ›'));
  // no id in any label; the picked parts are a searchable multi-select
  const select = find(tree, 'Select')[0];
  assert.equal(select.props.isMulti, true);
  assert.equal(select.props.isSearchable, true);
  assert.deepEqual(select.props.value, [{ label: 'Billing · riding', value: 'billing' }]);
  assert.deepEqual(select.props.options.map((o) => o.label), ['HTTP API · Overview', 'Riding · Overview', 'Billing · riding']);
  assert.deepEqual(find(tree, 'Checkbox').map((c) => c.props.label), ['behaviour', 'data', 'interface', 'UI']);
  assert.equal(find(tree, 'TextArea')[0].props.value, 'saved text');
  assert.equal(find(tree, 'Button').find((b) => /Save/.test(textOf(b.children))).props.isDisabled, false);
});

// @doppel:req R53 -- inside a sub view: the trail back up; while loading or on error no frame, the search stays
test('the picker shows the trail inside a sub view and no frame while the diagram loads or fails', async () => {
  const { PanelView } = await loadPanelModule();
  const calls = [];
  const inside = expand(PanelView({ panel: PICK_PANEL, form: { blocks: [] }, pick: { viewId: 'bike-share/riding', image: '<svg/>' }, onPickView: (id) => calls.push(id) }));
  const up = find(inside, 'Button').find((b) => textOf(b.children) === 'Overview ›');
  up.props.onClick();
  assert.deepEqual(calls, ['bike-share']);
  assert.match(textOf(inside), /Overview › \| riding/);
  const loading = expand(PanelView({ panel: PICK_PANEL, form: { blocks: [] }, pick: { viewId: 'bike-share', loading: true } }));
  assert.equal(find(loading, 'Frame').length, 0);
  assert.match(textOf(loading), /Loading the diagram/);
  const failed = expand(PanelView({ panel: PICK_PANEL, form: { blocks: [] }, pick: { viewId: 'bike-share', error: 'status 404' } }));
  assert.equal(find(failed, 'Frame').length, 0);
  assert.match(textOf(failed), /could not be shown: status 404\. Find the parts by name below/);
  assert.equal(find(failed, 'Select').length, 1);
});

// @doppel:req R53 -- Save stays disabled until a part or a kind is picked; the buttons and the search call their handlers
test('the insufficient form disables Save with nothing picked and passes picks to its handlers', async () => {
  const { PanelView } = await loadPanelModule();
  const calls = [];
  const tree = expand(PanelView({
    panel: { ...PICK_PANEL, changeKinds: [] }, form: { blocks: [], changeKinds: [] }, pick: { viewId: 'bike-share', image: '<svg/>' },
    onTogglePart: (id) => calls.push(['part', id]), onSetParts: (ids) => calls.push(['set', ids]), onPickView: (id) => calls.push(['view', id]),
    onToggleKind: (k) => calls.push(['kind', k]), onSave: () => calls.push(['save']),
  }));
  assert.equal(find(tree, 'Button').find((b) => /Save/.test(textOf(b.children))).props.isDisabled, true);
  find(tree, 'Button').find((b) => textOf(b.children) === '+ Billing').props.onClick();
  find(tree, 'Button').find((b) => textOf(b.children) === 'Open Riding ›').props.onClick();
  find(tree, 'Select')[0].props.onChange([{ label: 'HTTP API · Overview', value: 'http-api' }]);
  find(tree, 'Select')[0].props.onChange(null);
  find(tree, 'Checkbox').find((c) => c.props.label === 'UI').props.onChange();
  assert.deepEqual(calls, [['part', 'billing'], ['view', 'bike-share/riding'], ['set', ['http-api']], ['set', []], ['kind', 'UI']]);
});

// @doppel:req R53 -- the frame gets pick mode: the view's image, the picked parts and the parts that open
test('pickPayload and pickPath give the frame and the trail what they need', async () => {
  const { pickPayload, pickPath } = await loadPanelModule();
  assert.deepEqual(pickPayload(PICK_PANEL, { images: { 'bike-share': '<svg/>' }, picked: ['riding'] }), {
    mode: 'pick', issueKey: 'BIKE-5', viewId: 'bike-share', image: '<svg/>', picked: ['riding'], opens: ['riding'],
  });
  assert.equal(pickPayload(PICK_PANEL, { viewId: 'bike-share/riding' }).image, null);
  assert.deepEqual(pickPath(PICK, 'bike-share/riding').map((v) => v.id), ['bike-share', 'bike-share/riding']);
  assert.deepEqual(pickPath(PICK, 'nope'), []);
});

// ---------------------------------------------------------------- stages and AI suggestions

// @doppel:req R43 -- the rows for now are in the tab of now; what verify will ask is in the Verify tab; AI suggestions apart
test('the panel lists the rows for now in their tab, what verify will ask in the next tab and AI suggestions apart', async () => {
  const { PanelView } = await loadPanelModule();
  const { resolvers } = setup();
  const { panel } = await resolvers.getPanel(req('BIKE-1'));
  assert.equal(panel.stage, 'build');
  const [first, second] = panel.rows.filter((r) => r.state === 'open' && !r.later && r.severity !== 'low');
  const later = { ...first, id: 'open:later:X', later: true, stage: 'verify', title: 'Later row', titleMarks: 'Later row' };
  const ai = { ...second, id: 'open:AI-1', suggestion: true, chip: 'AI suggestion', title: 'AI row', titleMarks: 'AI row' };
  const p = { ...panel, statusName: 'In Progress', rows: [...panel.rows, later, ai] };
  const tabs = [];
  const tree = expand(PanelView({ panel: p, onTab: (t) => tabs.push(t) }));
  // the tab of now: the Jira status and the counts on top, the rule rows, then the AI suggestions
  const now = tabPanel(tree, 0);
  assert.match(textOf(now), /^Now · In Progress · \d+ open/);
  assert.ok(textOf(now).includes('AI row') && textOf(now).includes('AI suggestion'));
  assert.ok(flatText(now).indexOf('AI row') > flatText(now).indexOf(shown(first)), 'suggestions come after the rule rows');
  assert.ok(!textOf(now).includes('Later row'));
  // the verify questions of the rows, and the row only verify asks, are in the Verify tab
  const coming = panel.rows.filter((r) => r.state === 'open' && (r.later || r.next)).length + 1;
  assert.deepEqual(tabLabels(tree), ['Design & code', `Verify (${coming})`, 'Timeline']);
  const next = tabPanel(tree, 1);
  assert.ok(textOf(next).includes('Later row'));
  assert.ok(flatText(next).includes(plainText(first.next.titleMarks, { symbols: true, quotes: false })), 'the verify question of a row is shown');
  // switching tabs goes through onTab; a tab picked stays selected
  find(tree, 'Tabs').find((t) => t.props.id === 'phase-tabs').props.onChange(1);
  assert.deepEqual(tabs, ['verify']);
  assert.equal(find(expand(PanelView({ panel: p, tab: 'verify' })), 'Tabs').find((t) => t.props.id === 'phase-tabs').props.selected, 1);
});

// @doppel:req R43 -- a row opens a card under it: what to do with ticks, the facts, the code, one main button
test('a clicked row opens its card: checks with progress, facts, two code places and Mark handled', async () => {
  const { PanelView, progressOf } = await loadPanelModule();
  const { resolvers } = setup();
  const { panel } = await resolvers.getPanel(req('BIKE-1'));
  const found = panel.rows.find((r) => r.rule === 'INT-1');
  const place = (file, from) => ({ kind: 'part', block: 'x', file, from, to: from + 9, lines: `lines ${from}–${from + 9}`, link: `https://github.com/t/r/blob/abc/${file}#L${from}`, dev: null, about: 'X', how: 'marker' });
  const row = { ...found, places: [place('src/a.js', 1), place('src/b.js', 20), place('src/c.js', 40)], morePlaces: 1 };
  const p = { ...panel, rows: panel.rows.map((r) => (r.id === row.id ? row : r)) };
  const toggled = [];
  find(expand(PanelView({ panel: p, onToggleRow: (id) => toggled.push(id) })), 'Pressable').find((x) => flatText(x.children).includes(shown(row))).props.onClick();
  assert.deepEqual(toggled, [row.id]);
  const calls = [];
  const ticks = { [row.id]: [row.checks[0]] };
  const tree = expand(PanelView({
    panel: p, rowOpenId: row.id, checkedOf: (id) => ticks[id] ?? [],
    onCheck: (c, id) => calls.push(['check', c, id]), onOpen: (id, how) => calls.push(['details', id, how]),
  }));
  assert.equal(find(tree, 'Modal').length, 0, 'the card opens in the list, not as a window');
  const text = textOf(tree);
  assert.ok(text.includes(`What to do · 1 of ${row.checks.length} done`), text);
  const boxes = find(tree, 'Checkbox');
  assert.deepEqual(boxes.map((b) => b.props.label), row.checks);
  boxes[1].props.onChange();
  assert.deepEqual(calls[0], ['check', row.checks[1], row.id]);
  // the row shows the progress; the facts: why, the code with two places and "All code (4)" for the Code tab
  const drawn = riskRows(tree).find((x) => flatText(x.children).includes(shown(row)));
  assert.ok(textOf(drawn.children).includes(`1/${row.checks.length}`));
  assert.equal(progressOf(row, []), null);
  assert.ok(text.includes(`Why | ${row.why}`));
  const hrefs = find(tree, 'Link').map((l) => l.props.href);
  assert.ok(hrefs.includes(row.places[0].link) && hrefs.includes(row.places[1].link) && !hrefs.includes(row.places[2].link));
  find(tree, 'Button').find((b) => textOf(b.children) === 'All code (4)').props.onClick();
  find(tree, 'Button').find((b) => textOf(b.children) === 'Mark handled…').props.onClick();
  assert.deepEqual(calls.slice(1), [['details', row.id, { tab: 'code' }], ['details', row.id, undefined]]);
  // the details window opens on the tab asked for
  const onCode = find(expand(PanelView({ panel: p, openId: row.id, detailTab: 'code' })), 'Modal');
  assert.equal(find(onCode, 'Tabs')[0].props.defaultSelected, 2);
});

// @doppel:req R43,R44 -- in verify, the Design & code tab lists what was asked then and the answers; a card offers the answer
test('in verify the design-and-code tab lists the questions and answers, and a card offers the earlier answer', async () => {
  const { PanelView, RowDetails, withEarlierAnswer } = await loadPanelModule();
  const { resolvers } = setup();
  const { panel } = await resolvers.getPanel(req('BIKE-1'));
  const [a, b] = panel.rows.filter((r) => r.state === 'open' && !r.later && r.severity !== 'low');
  const earlierA = { stage: 'build', title: 'Was it planned?', titleMarks: 'Was it planned?', handled: { by: 'Anna', at: Date.UTC(2026, 11, 4), note: 'Firmware 2.3' } };
  const earlierB = { stage: 'build', title: 'Was it changed?', titleMarks: 'Was it changed?', handled: null };
  const rows = [{ ...a, earlier: earlierA, next: null }, { ...b, earlier: earlierB, next: null }];
  const p = { ...panel, stage: 'verify', rows };
  // design and code comes first, verify is now and selected
  const tree = expand(PanelView({ panel: p }));
  assert.deepEqual(tabLabels(tree), ['Design & code (1/2)', 'Verify', 'Timeline']);
  assert.equal(find(tree, 'Tabs').find((t) => t.props.id === 'phase-tabs').props.selected, 1);
  const earlier = textOf(tabPanel(tree, 0));
  assert.ok(earlier.includes('Was it planned?') && earlier.includes('Anna | 4 Dec 2026: Firmware 2.3') && earlier.includes('Not answered'));
  // the rows stay short; the card shows the earlier answer and offers it as the main button
  assert.ok(!textOf(riskRows(tree).find((x) => flatText(x.children).includes(shown(a))).children).includes('Firmware'));
  const calls = [];
  const card = expand(PanelView({ panel: p, rowOpenId: rows[0].id, onOpen: (id, how) => calls.push([id, how]) }));
  assert.ok(textOf(card).includes('Design & code | ✓ | Anna | 4 Dec 2026: Firmware 2.3'), textOf(card));
  find(card, 'Button').find((x) => textOf(x.children) === 'Use Design & code answer…').props.onClick();
  assert.deepEqual(calls, [[rows[0].id, { fill: 'earlier' }]]);
  const cardB = expand(PanelView({ panel: p, rowOpenId: rows[1].id }));
  assert.ok(textOf(cardB).includes('Design & code | Not answered'));
  assert.ok(!find(cardB, 'Button').some((x) => /^Use /.test(textOf(x.children))));
  // the details offer the earlier answer too; Use as evidence adds it to the note once
  let note = 'Tested on staging';
  const details = expand(RowDetails({ row: rows[0], note, onNote: (v) => { note = v; } }));
  assert.ok(find(details, 'SectionMessage').some((m) => m.props.title === 'Answered in Design & code'));
  find(details, 'Button').find((x) => textOf(x.children) === 'Use as evidence').props.onClick();
  assert.equal(note, 'Tested on staging\nFrom Design & code: Firmware 2.3');
  assert.equal(withEarlierAnswer(note, earlierA), note, 'added once');
  assert.equal(withEarlierAnswer('', earlierA), 'From Design & code: Firmware 2.3');
});

// @doppel:req R43,R45 -- the timeline tab: what happened to the ticket and what it did; new since the last visit marked
test('the timeline tab lists the changes newest first, marks what is new since the last visit and the rows it touched', async () => {
  const { PanelView } = await loadPanelModule();
  const kvs = fakeKvs();
  const reviewState = createReviewState({ kvs });
  const settingsStore = createSettingsStore({ kvs });
  const issue = structuredClone(CRS.find((i) => i.key === 'BIKE-4'));
  const client = stubClient();
  const jira = client.jira;
  client.jira = async (path) => {
    const r = await jira(path);
    if (!r.ok) return r;
    const body = await r.json();
    return ok({ ...body, fields: { ...body.fields, labels: issue.labels, components: issue.labels.filter((l) => l.startsWith('block:')).map((l) => ({ name: l.slice(6) })) } });
  };
  let at = Date.UTC(2026, 11, 13, 8, 0);
  const resolvers = createIssuePanelResolvers({ client, reviewState, now: () => (at += 60e3), getCrRisks: (key, deps) => getCrRisks(key, { ...deps, settingsStore }) });
  const first = (await resolvers.getPanel(req('BIKE-4'))).panel;
  assert.equal(first.timeline.length, 1);
  assert.deepEqual(first.timeline[0].what, ['First analysis']);
  assert.equal(first.freshCount, 0, 'the first visit: nothing is new yet');
  // a label added; the same person opens again
  issue.labels = [...issue.labels, 'block:ride-service'];
  const second = (await resolvers.getPanel(req('BIKE-4'))).panel;
  assert.deepEqual(second.timeline[0].what, ['Label Ride service added']);
  assert.ok(second.timeline[0].effects.some((x) => /^(New|Changed): .*Ride service/.test(x)), second.timeline[0].effects.join());
  assert.equal(second.timeline[0].fresh, true);
  assert.equal(second.freshCount, 1);
  const touched = second.rows.filter((r) => r.change?.fresh);
  assert.ok(touched.length > 0 && touched.every((r) => r.change.what === 'Label Ride service added'));
  // the panel: a third tab with the new count, its list, a dot on the touched rows, the change in the card
  const tabs = [];
  const tree = expand(PanelView({ panel: second, onTab: (t) => tabs.push(t) }));
  assert.equal(tabLabels(tree)[2], 'Timeline (1 new)');
  const list = textOf(tabPanel(tree, 2));
  assert.ok(list.indexOf('● Label Ride service added') < list.indexOf('First analysis'), list);
  const dotted = riskRows(tree).filter((x) => find(x.children, 'Tooltip').length);
  assert.equal(dotted.length, touched.length);
  const card = expand(PanelView({ panel: second, rowOpenId: touched[0].id, onTab: (t) => tabs.push(t) }));
  assert.match(textOf(card), /Changed \| .* · Label Ride service added/);
  find(card, 'Button').find((b) => textOf(b.children) === 'See timeline').props.onClick();
  assert.deepEqual(tabs, ['timeline']);
  // seen now: the next open marks nothing new
  const third = (await resolvers.getPanel(req('BIKE-4'))).panel;
  assert.equal(third.freshCount, 0);
  assert.equal(tabLabels(expand(PanelView({ panel: third })))[2], 'Timeline');
  // an answer is in the timeline with the question and the note
  const row = third.rows.find((r) => r.state === 'open');
  await resolvers.markHandled(req('BIKE-4', { payload: { riskIds: row.openIds, note: 'Checked with the dock team', question: row.fullTitleMarks } }));
  const fourth = (await resolvers.getPanel(req('BIKE-4'))).panel;
  assert.equal(fourth.timeline[0].what[0], `Answered: ${plainText(row.fullTitleMarks)}`);
  assert.deepEqual(fourth.timeline[0].effects, ['“Checked with the dock team”']);
});

// ---------------------------------------------------------------- views of the snapshot

// @doppel:req R35,R43 -- every touched view gets its diagram; the risks come from the whole snapshot
test('BIKE-1 shows the overview and the Riding view, each with its own diagram and open risks', async () => {
  const { resolvers } = setup();
  const { panel } = await resolvers.getPanel(req('BIKE-1'));
  assert.deepEqual(panel.views.map((v) => v.id), ['bike-share', 'bike-share/riding']);
  assert.deepEqual(panel.views.map((v) => v.title), ['Overview', 'Riding']);
  for (const v of panel.views) assert.match(v.image, /^data:image\/svg\+xml;base64,/);
  assert.notEqual(panel.views[0].image, panel.views[1].image);
  assert.equal(panel.view.id, 'bike-share');
  assert.ok(panel.views[0].open > 0);
  assert.equal(panel.views[1].detailOf, 'riding');
  assert.equal(panel.snapshot.line, 'Risks checked against the whole approved architecture (2 views, 13 parts).');
  assert.equal(panel.snapshot.checked, '2 views, 13 parts checked');
  assert.deepEqual(panel.snapshot.warnings, []);
  assert.match(panel.freshness, /^Architecture approved 3 Dec 2026 by Thinh Lam · commit 022b69b/);
});

// @doppel:req R43 -- the switcher shows one button per view; the payload carries the chosen view's image
test('the view switcher picks the diagram the frame shows', async () => {
  const { PanelView, diagramPayload } = await loadPanelModule();
  const { resolvers } = setup();
  const { panel } = await resolvers.getPanel(req('BIKE-1'));
  const picked = [];
  const tree = expand(PanelView({ panel, onView: (id) => picked.push(id) }));
  const buttons = find(tree, 'Button').filter((b) => /^(Overview|Riding)/.test(textOf(b.children)));
  assert.equal(buttons.length, 2);
  assert.equal(buttons[0].props.appearance, 'primary');
  assert.match(textOf(tree), /2 views touched/);
  assert.match(textOf(tree), /2 views, 13 parts checked/);
  assert.doesNotMatch(textOf(tree), /Risks checked against the whole approved architecture/, 'the short line replaces the long one');
  buttons[1].props.onClick();
  assert.deepEqual(picked, ['bike-share/riding']);
  assert.equal(diagramPayload(panel, {}).image, panel.views[0].image);
  const riding = diagramPayload(panel, { viewId: 'bike-share/riding' });
  assert.equal(riding.viewId, 'bike-share/riding');
  assert.equal(riding.image, panel.views[1].image);
  // the Riding part on the overview offers its inside view
  const opened = [];
  const filtered = expand(PanelView({ panel, filter: 'riding', onView: (id) => opened.push(id) }));
  find(filtered, 'Button').find((b) => textOf(b.children) === 'Open Riding ›').props.onClick();
  assert.deepEqual(opened, ['bike-share/riding']);
  // one view: no switcher
  const single = { ...panel, views: [panel.views[0]] };
  assert.doesNotMatch(textOf(expand(PanelView({ panel: single }))), /views touched/);
});

// @doppel:req R45 -- a diagram that does not match the approved architecture gives a warning; the risks stay
test('a snapshot warning is shown above the risks', async () => {
  const { PanelView } = await loadPanelModule();
  const { resolvers } = setup();
  const { panel } = await resolvers.getPanel(req('BIKE-1'));
  const warned = { ...panel, snapshot: { ...panel.snapshot, warnings: ['The diagram of Riding was not found.'] } };
  const sections = find(expand(PanelView({ panel: warned })), 'SectionMessage');
  const w = sections.find((s) => s.props.title === 'The diagrams may not match the approved architecture');
  assert.ok(w);
  assert.match(textOf(w.children), /The diagram of Riding was not found/);
});

// @doppel:req R2,R43 -- one click asks: the chat opens first with the agent only, the question follows once it is up
test('askRovo opens the chat, waits for it, then sends the question; a failure stops it', async () => {
  const { askRovo, ROVO_AGENT, ROVO_CHAT_UP_MS } = await loadPanelModule();
  const calls = [];
  await askRovo(async (p) => calls.push(['open', p]), 'Explain the risk "x" on BIKE-4', async (ms) => calls.push(['wait', ms]));
  assert.deepEqual(calls, [
    ['open', { ...ROVO_AGENT }],
    ['wait', ROVO_CHAT_UP_MS],
    ['open', { ...ROVO_AGENT, prompt: 'Explain the risk "x" on BIKE-4' }],
  ]);
  const sent = [];
  await assert.rejects(askRovo(async (p) => { sent.push(p); throw new Error('no Rovo'); }, 'q', async () => {}), /no Rovo/);
  assert.equal(sent.length, 1, 'no question after a failed open');
});

// @doppel:req R2,R43 -- the risk details offer "Ask Phase Advisor" when Rovo is on; it opens the agent with the risk's title
test('the risk details offer Ask Phase Advisor, which opens the agent with the risk in the question', async () => {
  const { PanelView, askPrompt, ROVO_AGENT } = await loadPanelModule();
  const { resolvers } = setup();
  const { panel } = await resolvers.getPanel(req('BIKE-4'));
  const row = panel.rows.find((r) => r.state === 'open');
  const asked = [];
  // the risk's Ask button is the one in the details' footer
  const askButton = (tree) => find(find(tree, 'ModalFooter'), 'Button').find((b) => textOf(b.children) === 'Ask Phase Advisor');
  const withAsk = expand(PanelView({ panel, openId: row.id, onAsk: (r) => asked.push(r.id) }));
  askButton(withAsk).props.onClick();
  assert.deepEqual(asked, [row.id]);
  // without Rovo there is no button
  assert.equal(askButton(expand(PanelView({ panel, openId: row.id }))), undefined);
  const prompt = askPrompt('BIKE-4', { title: `  ${row.title}\n` });
  assert.ok(prompt.startsWith(`Explain the risk "${row.title}" on BIKE-4:`));
  assert.match(prompt, /what we learnt before/);
  assert.deepEqual({ ...ROVO_AGENT }, { type: 'forge', agentKey: 'phase-advisor-agent', agentName: 'Phase Advisor' });
  // the general question at the top of the panel
  const top = expand(PanelView({ panel, onAsk: (r) => asked.push(r) }));
  find(top, 'Button').find((b) => textOf(b.children) === 'Ask Phase Advisor').props.onClick();
  assert.equal(asked.at(-1), null);
  assert.match(askPrompt('BIKE-4', null), /^Explain the risks on BIKE-4 in plain words/);
  assert.match(askPrompt('BIKE-4', null), /what our lessons learnt say about this change/);
  assert.equal(find(expand(PanelView({ panel })), 'Button').find((b) => textOf(b.children) === 'Ask Phase Advisor'), undefined);
  // below the diagram, not above it: the button comes after the Frame
  const order = [];
  walk(top, (n) => { if (n.type === 'Frame') order.push('diagram'); if (n.type === 'Button' && textOf(n.children) === 'Ask Phase Advisor') order.push('ask'); });
  assert.deepEqual(order, ['diagram', 'ask']);
  // the sources the expert uses, and the button to the settings page
  const opened = [];
  const withSources = expand(PanelView({ panel, onAsk: () => {}, onSources: () => opened.push('settings') }));
  find(withSources, 'Button').find((b) => textOf(b.children) === 'Settings').props.onClick();
  assert.equal(find(withSources, 'Button').find((b) => textOf(b.children) === 'Settings').props.iconBefore, 'settings');
  assert.deepEqual(opened, ['settings']);
  // what the expert uses shows on hover over Settings, not as a line; only a missing repository gets a line
  const [tip] = find(withSources, 'Tooltip');
  assert.ok(tip.props.content.includes('Uses Architecture: Confluence (approved page) · Lessons learnt: Confluence (all spaces), Jira · Code: no repository set, Jira development information'), tip.props.content);
  assert.match(tip.props.content, /Teamwork Graph: not connected. Click to change them, or how often they are read again.$/);
  const line = textOf(withSources);
  assert.doesNotMatch(line, /Uses Architecture/);
  assert.match(line, /No repository set, so code lines cannot be opened. Add it under Settings./);
  // the Ask button of a risk sits in the modal's footer, with Close and Mark handled
  const footer = find(expand(PanelView({ panel, openId: row.id, onAsk: () => {} })), 'ModalFooter')[0];
  assert.deepEqual(find(footer.children, 'Button').map((b) => textOf(b.children)), ['Ask Phase Advisor', 'Close', 'Mark handled']);
  assert.match(textOf(footer.children), /^Rule /, 'the rule sits on the footer\'s left');
  // an architecture newer than the last check: "v3" and "updated from v2" labels in the box, no blue box
  const updated = expand(PanelView({ panel: { ...panel, architectureVersion: 3, history: { ...panel.history, notice: 'Architecture updated since last analysis (v2 -> v3)', update: { from: 2, to: 3 } } } }));
  const labels = find(updated, 'Lozenge').map((l) => textOf(l.children));
  assert.ok(labels.includes('v3') && labels.includes('updated from v2'), labels.join(','));
  assert.ok(!find(updated, 'SectionMessage').some((m) => /updated since last analysis/.test(textOf(m.children))));
  // a selected risk: a strip names it, with one button to show all again
  const selected = textOf(expand(PanelView({ panel, selectedId: row.id })));
  assert.ok(selected.includes('On the diagram: '), selected);
  assert.ok(selected.includes('Show all risks'));
});

// @doppel:req R43 -- with the project's repository set, the files of a risk open at the approved commit
test('the risk details link the files to the repository at the approved commit', async () => {
  const { PanelView } = await loadPanelModule();
  const { createKnowledgeStore } = await import('../src/knowledge.js');
  const kvs = fakeKvs();
  const knowledgeStore = createKnowledgeStore({ kvs });
  await knowledgeStore.saveKnowledge('BIKE', { code: { repoUrl: 'https://github.com/team/repo' } });
  const reviewState = createReviewState({ kvs });
  const settingsStore = createSettingsStore({ kvs });
  const resolvers = createIssuePanelResolvers({
    client: stubClient(), reviewState, now: () => 777,
    getCrRisks: (key, deps) => getCrRisks(key, { ...deps, settingsStore, knowledgeStore }),
  });
  const { panel } = await resolvers.getPanel(req('BIKE-4'));
  const row = panel.rows.find((r) => r.state === 'open' && r.files.length > 0);
  assert.ok(row.links.length > 0);
  assert.match(row.links[0].link, /^https:\/\/github\.com\/team\/repo\/blob\/[0-9a-f]{7,40}\//);
  const links = find(expand(PanelView({ panel, openId: row.id })), 'Link').map((l) => l.props.href);
  assert.ok(links.includes(row.links[0].link));
  // without a repository: names only
  const plain = (await setup().resolvers.getPanel(req('BIKE-4'))).panel.rows.find((r) => r.id === row.id);
  assert.deepEqual(plain.links, []);
});

// @doppel:req R43,R45 -- the code linked in Jira is one line; code newer than the approval gives a warning above it
test('the panel shows the code linked in Jira and warns when it moved on after the approved architecture', async () => {
  const { PanelView } = await loadPanelModule();
  const kvs = fakeKvs();
  const settingsStore = createSettingsStore({ kvs });
  const summary = {
    commits: { count: 1, lastUpdated: '2099-01-02T08:00:00.000Z' }, branches: { count: 1, lastUpdated: null },
    pullRequests: { count: 1, state: 'OPEN', open: true, lastUpdated: null }, builds: { count: 1, failed: 1, passed: 0, lastUpdated: null },
    deployments: { count: 0, lastUpdated: null },
  };
  const resolvers = createIssuePanelResolvers({
    client: stubClient(), reviewState: createReviewState({ kvs }), now: () => 777,
    getCrRisks: (key, deps) => getCrRisks(key, { ...deps, settingsStore, readDevSummary: async () => summary }),
  });
  const { panel } = await resolvers.getPanel(req('BIKE-4'));
  assert.deepEqual(panel.code.lines, ['Commits in 1 repository, last on 2 Jan 2099.', '1 pull request, open.', 'Last builds: 1 failing of 1.']);
  assert.match(panel.code.stale, /after the architecture was approved/);
  const tree = expand(PanelView({ panel }));
  const warn = find(tree, 'SectionMessage').find((s) => s.props.title === 'The code moved on after the approved architecture');
  assert.ok(warn);
  assert.match(textOf(tree), /Code in Jira: Commits in 1 repository/);
  // no code app on the site: nothing is shown
  const quiet = expand(PanelView({ panel: { ...panel, code: { lines: [], stale: null, none: true } } }));
  assert.doesNotMatch(textOf(quiet), /Code in Jira/);
});

// ---------------------------------------------------------------- docs/ai-strategy.html: concerns, new part, Add a lesson

const CONCERN = {
  id: '500', title: 'Dock count wrong after a terminal reboot', points: 6, link: '/wiki/spaces/BIKE/pages/500', example: true,
  reasons: ['About Dock network, a part this change touches.', 'Same situation: “per dock”.'],
  when: 'A dock reports a value it has not read yet', cause: 'The network took it as the truth', check: 'Reboot a terminal during a status poll',
};

test('lessons sit above the tabs, one line each under a header line; all closed; a click opens one; Add a lesson is a discovery button', async () => {
  const { PanelView } = await loadPanelModule();
  const { resolvers } = setup();
  const { panel } = await resolvers.getPanel(req('BIKE-4'));
  const second = { ...CONCERN, id: '501', title: 'Bike unlocked without a stored ride', quote: undefined, when: 'A device acts before the ride is stored', cause: 'Order never reviewed', check: 'Fail the ride write after unlock', reasons: ['About Dock terminals, a part this change touches.'], blocks: [{ id: 'dock-terminals', name: 'Dock terminals', how: 'direct' }] };
  const withLessons = { ...panel, concerns: [{ ...CONCERN, foundIn: 'field', quote: 'per dock', blocks: [{ id: 'dock-network', name: 'Dock network', how: 'direct' }] }, { ...second, foundIn: 'test' }], path: [{ id: 'maintenance', name: 'Maintenance' }], lessonCount: 5 };
  let opened = null;
  let added = false;
  const tree = expand(PanelView({ panel: withLessons, onLessonOpen: (id) => { opened = id; }, onAddLesson: () => { added = true; } }));
  const text = textOf(tree);
  assert.match(text, /Lessons learnt/);
  assert.match(text, /· 2 match this change/);
  assert.match(text, /Likely path \(AI sketch\): Maintenance/);
  // one line per lesson: where it was found, the title on one line, the part and the reason
  const rows = find(tree, 'Pressable').filter((p) => find(p.children, 'Lozenge').some((l) => ['Field', 'Test', 'Review', 'Lesson'].includes(textOf(l.children))));
  assert.equal(rows.length, 2);
  const tagOf = (row) => { const l = find(row.children, 'Lozenge')[0]; return [l.props.appearance, textOf(l.children)]; };
  assert.deepEqual([tagOf(rows[0]), tagOf(rows[1])], [['removed', 'Field'], ['moved', 'Test']]);
  assert.equal(rows[0].props.padding, 'space.050', 'tighter than a question row');
  assert.ok(rows[0].props.xcss[':hover'], 'a soft background under the pointer');
  assert.equal(find(rows[0].children, 'Text').find((t) => t.props.maxLines === 1) != null, true);
  assert.match(textOf(rows[0].children), /▣ Dock network · same situation/);
  assert.match(textOf(rows[1].children), /▣ Dock terminals · changed part/);
  // all cards start closed
  for (const s of [CONCERN.when, CONCERN.cause, CONCERN.check, second.reasons[0], 'Open the lesson ↗']) assert.ok(!text.includes(s), `closed: ${s}`);
  // the line under the header: 2 px, between the heading and the first row
  const order = [];
  walk(tree, (n) => {
    if (n.type === 'Heading' && textOf(n.children) === 'Lessons learnt') order.push('heading');
    else if (n.type === 'Box' && n.props.xcss?.height === '1px') order.push('underline');
    else if (n === rows[0]) order.push('row');
  });
  assert.deepEqual(order.slice(0, 3), ['heading', 'underline', 'row']);
  // a clicked card: why, watch for, cause, check, the page; only one is open
  const first = textOf(expand(PanelView({ panel: withLessons, lessonOpenId: CONCERN.id })));
  for (const s of [CONCERN.reasons[0], CONCERN.when, CONCERN.cause, CONCERN.check, 'Open the lesson ↗']) assert.ok(first.includes(s), s);
  assert.ok(!first.includes(second.reasons[0]), 'only one card is open');
  rows[1].props.onClick();
  assert.equal(opened, '501');
  const other = textOf(expand(PanelView({ panel: withLessons, lessonOpenId: '501' })));
  assert.ok(other.includes(second.reasons[0]) && !other.includes(CONCERN.when));
  // the lessons come before the phase tabs
  assert.ok(text.indexOf('Lessons learnt') < text.indexOf('Design & code'));
  const add = find(tree, 'Button').find((b) => textOf(b.children) === 'Add a lesson');
  assert.deepEqual([add.props.appearance, add.props.iconBefore], ['discovery', 'add']);
  add.props.onClick();
  assert.equal(added, true);
  assert.match(textOf(expand(PanelView({ panel: { ...panel, concerns: [], lessonCount: 0 } }))), /No lessons learnt yet for this project/);
  const frozen = expand(PanelView({ panel: { ...withLessons, history: { ...panel.history, frozen: true } }, onAddLesson: () => {} }));
  assert.ok(!find(frozen, 'Button').some((b) => textOf(b.children) === 'Add a lesson'), 'a done ticket takes no new lesson from the panel');
});

// @doppel:req R2,R43 -- a lesson card ends like a question card: Ask Phase Advisor on the left, the page on the right
test('an opened lesson offers Ask Phase Advisor, which asks about that lesson by its title', async () => {
  const { PanelView, askPrompt } = await loadPanelModule();
  const { resolvers } = setup();
  const { panel } = await resolvers.getPanel(req('BIKE-4'));
  const withLessons = { ...panel, concerns: [{ ...CONCERN, foundIn: 'field', blocks: [{ id: 'dock-network', name: 'Dock network', how: 'direct' }] }] };
  const asked = [];
  const tree = expand(PanelView({ panel: withLessons, lessonOpenId: CONCERN.id, onAsk: (t) => asked.push(t) }));
  const asks = find(tree, 'Button').filter((b) => textOf(b.children) === 'Ask Phase Advisor');
  // the one at the top of the panel, and the one in the lesson card, styled as on a question card
  assert.equal(asks.length, 2);
  const inCard = asks.at(-1);
  assert.deepEqual([inCard.props.appearance, inCard.props.spacing], ['subtle', 'compact']);
  inCard.props.onClick();
  assert.equal(asked.at(-1).lesson.id, CONCERN.id);
  const prompt = askPrompt('BIKE-4', { lesson: { title: `  ${CONCERN.title}\n` } });
  assert.ok(prompt.startsWith(`Explain the lesson learnt "${CONCERN.title}" on BIKE-4:`), prompt);
  assert.match(prompt, /whether it really applies here/);
  assert.match(prompt, /what the team said/);
  // the page link stays, in the same footer
  assert.match(textOf(tree), /Open the lesson ↗/);
  // without Rovo: no Ask in the card, the page link still there
  const quiet = expand(PanelView({ panel: withLessons, lessonOpenId: CONCERN.id }));
  assert.equal(find(quiet, 'Button').filter((b) => textOf(b.children) === 'Ask Phase Advisor').length, 0);
  assert.match(textOf(quiet), /Open the lesson ↗/);
});

test('the new-part card: an AI suggestion with Yes and No; a confirmed part with Clear and its notes', async () => {
  const { NewPartCard } = await loadPanelModule();
  const answers = [];
  const suggested = expand(NewPartCard({ card: { state: 'suggested', name: 'Battery monitor', quote: 'how many bikes have a low battery', connectsTo: [{ id: 'dock-network', name: 'Dock network' }] }, onDecide: (c, n) => answers.push([c, n]) }));
  const t = textOf(suggested);
  assert.equal(find(suggested, 'SectionMessage')[0].props.title, 'This may need a new part: Battery monitor');
  assert.match(t, /AI suggestion\. The change request asks: “how many bikes have a low battery”/);
  assert.match(t, /It would connect to: Dock network\./);
  find(suggested, 'Button').find((b) => textOf(b.children) === 'Yes, it is new').props.onClick();
  find(suggested, 'Button').find((b) => textOf(b.children) === 'No').props.onClick();
  const confirmed = expand(NewPartCard({ card: { state: 'confirmed', name: 'Battery monitor', changed: true, inArchitecture: true }, onDecide: (c, n) => answers.push([c, n]) }));
  assert.match(textOf(confirmed), /Now in the architecture/);
  assert.match(textOf(confirmed), /The change request changed since this was confirmed/);
  find(confirmed, 'Button').find((b) => textOf(b.children) === 'Clear').props.onClick();
  assert.deepEqual(answers, [['yes', 'Battery monitor'], ['no', 'Battery monitor'], ['clear', 'Battery monitor']]);
  assert.deepEqual(expand(NewPartCard({ card: null })), []);
});

test('Add a lesson: one form with every field and the 5-why helper; AI-filled fields are tagged; Save waits for the 7 needed fields', async () => {
  const { LessonModal, LESSON_NEEDED, emptyLesson, lessonMissing, lessonPayload } = await loadPanelModule();
  const blocks = [{ id: 'dock-network', name: 'Dock network' }, { id: 'status-page', name: 'Status page' }];
  const calls = [];
  const on = { onMode: (m) => calls.push(['mode', m]), onDraft: () => calls.push(['draft']), onAsk: () => calls.push(['ask']), onField: (k, v) => calls.push([k, v]) };
  const empty = { mode: 'paste', fiveWhy: '', fields: emptyLesson('BIKE-4', ['dock-network']), ai: [] };
  const start = expand(LessonModal({ wizard: empty, blocks, ...on }));
  const st = textOf(start);
  assert.match(st, /✦ 5-why helper/);
  assert.match(st, /From BIKE-4 · saved as a page in Confluence/);
  for (const label of ['Title *', 'What went wrong *', 'Found in *', 'Kind of change', 'Parts of the architecture *', 'Why did it happen *', 'When could it happen again *', 'What would have found it earlier *', 'Source', 'Reviewed by']) assert.ok(st.includes(label), label);
  assert.equal(find(start, 'Textfield').filter((t) => /^lesson-why-/.test(t.props.id)).length, 5);
  assert.deepEqual(find(start, 'Select')[0].props.value.map((o) => o.value), ['dock-network'], 'the touched parts are ticked');
  assert.equal(find(start, 'Button').find((b) => textOf(b.children) === '✦ Fill the form').props.isDisabled, true, 'nothing pasted yet');
  const paste = find(start, 'TextArea').find((t) => t.props.label === '5-why text');
  assert.ok(paste.props.minimumRows >= 12 && paste.props.resize === 'vertical', 'room to read the pasted 5-why, and it can grow');
  assert.equal(find(start, 'Button').find((b) => textOf(b.children) === 'Save lesson').props.isDisabled, true);
  assert.match(st, /1 of 7 needed fields · missing: Title, What went wrong, Found in, A why, When it could happen again, The check/);
  find(start, 'Button').find((b) => textOf(b.children) === 'Ask me').props.onClick();
  find(start, 'RadioGroup')[0].props.onChange({ target: { value: 'test' } });
  assert.deepEqual(calls, [['mode', 'ask'], ['foundIn', 'test']]);

  const fields = { ...emptyLesson('BIKE-4', ['dock-network']), title: 'T', happened: 'H', foundIn: 'field', whys: ['w1', 'w2', '', '', ''], when: 'W', check: 'C' };
  const full = expand(LessonModal({ wizard: { mode: 'ask', fields, ai: ['title', 'whys'], question: 'Why were the values kept?' }, blocks, ...on }));
  const ft = textOf(full);
  assert.match(ft, /A good lesson: all 7 needed fields/);
  assert.equal(find(full, 'Button').find((b) => textOf(b.children) === 'Save lesson').props.isDisabled, false);
  assert.equal(find(full, 'Lozenge').filter((l) => textOf(l.children) === 'AI').length, 2, 'only the fields the AI filled and nobody edited');
  assert.match(ft, /Next: Why were the values kept\?/);
  assert.equal(find(full, 'Textfield').find((t) => t.props.id === 'lesson-why-3').props.placeholder, 'Why were the values kept?', 'the question waits in the next empty why');
  // the last why filled is the cause, marked green
  assert.equal(find(full, 'Lozenge').find((l) => textOf(l.children) === '2').props.appearance, 'success');
  find(full, 'Button').find((b) => textOf(b.children) === '✦ Ask the next why').props.onClick();
  assert.deepEqual(calls.at(-1), ['ask']);

  assert.equal(LESSON_NEEDED.length, 7);
  assert.deepEqual(lessonMissing(fields), []);
  assert.deepEqual(lessonMissing({ ...fields, foundIn: 'dream', whys: [' '] }), ['Found in', 'A why']);
  assert.deepEqual(lessonPayload(fields).whys, ['w1', 'w2']);
  const saved = expand(LessonModal({ wizard: { ...empty, fields, page: { title: 'Lesson: T', link: '/wiki/x' } }, blocks }));
  assert.match(textOf(saved), /Saved as "Lesson: T"/);
  assert.equal(find(saved, 'Link')[0].props.href, '/wiki/x');
});

// the panel keeps its Confluence lookups for the time the project chose: the line says how old they are
test('the refresh line shows only when held lookups were used, and Refresh now calls back', async () => {
  const { RefreshLine, PanelView, lessonTag } = await loadPanelModule();
  assert.deepEqual(lessonTag({ foundIn: 'review' }), ['inprogress', 'Review']);
  assert.deepEqual(lessonTag({}), ['new', 'Lesson'], 'no known "found in": the plain tag');
  assert.deepEqual(expand(RefreshLine({ lookups: null })), []);
  const calls = [];
  const line = expand(RefreshLine({ lookups: { readAgo: '12 minutes', everyMinutes: 60 }, onRefresh: () => calls.push('refresh') }));
  assert.match(textOf(line), /Architecture and lessons read 12 minutes ago\./);
  const button = find(line, 'Button').find((b) => textOf(b.children) === 'Refresh now');
  button.props.onClick();
  assert.deepEqual(calls, ['refresh']);
  assert.equal(find(expand(RefreshLine({ lookups: { readAgo: '1 hour' }, onRefresh: () => {}, busy: true })), 'Button')[0].props.isDisabled, true, 'not while a read is running');

  const { resolvers } = setup();
  const { panel } = await resolvers.getPanel(req('BIKE-4'));
  assert.doesNotMatch(textOf(expand(PanelView({ panel }))), /Refresh now/);
  // on a normal panel the age sits at the end of the Ask row: "Read 3 hours ago" and a small Refresh button
  const refreshed = [];
  const held = expand(PanelView({ panel: { ...panel, lookups: { readAgo: '3 hours', everyMinutes: 1440 } }, onAsk: () => {}, onSources: () => {}, onRefresh: () => refreshed.push(1) }));
  assert.match(textOf(held), /Read 3 hours ago/);
  assert.doesNotMatch(textOf(held), /Architecture and lessons read/, 'no separate line');
  const small = find(held, 'Button').find((b) => textOf(b.children) === 'Refresh');
  assert.equal(small.props.iconBefore, 'refresh');
  small.props.onClick();
  assert.deepEqual(refreshed, [1]);
  const askRow = find(held, 'Inline').find((i) => i.props.spread === 'space-between' && textOf(i.children).includes('Ask Phase Advisor'));
  assert.ok(askRow && textOf(askRow.children).includes('Read 3 hours ago'), 'on the same row as Ask and Settings');
  // a panel that could not find the architecture also says it, so a page published a moment ago can be read at once
  const none = { status: 'no-pages', issueKey: 'BIKE-4', projectKey: 'BIKE', message: 'No architecture pages found for this project.', lookups: { readAgo: '4 minutes', everyMinutes: 15 } };
  assert.match(textOf(expand(PanelView({ panel: none, onRefresh: () => {} }))), /Refresh now/);
  // right after a fresh read: "Read just now", and Refresh stays
  const fresh = expand(PanelView({ panel: { ...panel, lookups: { readAgo: null, everyMinutes: 15 } }, onAsk: () => {}, onSources: () => {}, onRefresh: () => {} }));
  assert.match(textOf(fresh), /Read just now/);
  assert.ok(find(fresh, 'Button').some((b) => textOf(b.children) === 'Refresh'));
  // while it runs, the press is seen: a spinner, what is read, and the button says so and waits
  const running = expand(PanelView({ panel: { ...panel, lookups: { readAgo: '3 hours', everyMinutes: 1440 } }, onAsk: () => {}, onSources: () => {}, onRefresh: () => {}, refreshing: true }));
  assert.match(textOf(running), /Reading the architecture and lessons again/);
  assert.doesNotMatch(textOf(running), /Read 3 hours ago/);
  assert.equal(find(running, 'Spinner').length, 1);
  const wait = find(running, 'Button').find((b) => textOf(b.children) === 'Refreshing...');
  assert.equal(wait.props.isDisabled, true);
  assert.match(textOf(expand(PanelView({ panel: none, onRefresh: () => {}, refreshing: true }))), /Reading the architecture and lessons again[\s\S]*Refreshing/);
});

// one thin line under the Lessons learnt header; none right before the tabs, which draw their own
test('the lessons header has a thin line under it, and no extra line sits before the tabs', async () => {
  const { PanelView } = await loadPanelModule();
  const { resolvers } = setup();
  const { panel } = await resolvers.getPanel(req('BIKE-4'));
  const order = [];
  walk(expand(PanelView({ panel })), (n) => {
    if (n.type === 'Heading' && textOf(n.children) === 'Lessons learnt') order.push('lessons');
    else if (n.type === 'Box' && n.props.backgroundColor === 'color.background.neutral.hovered') order.push('line');
    else if (n.type === 'Tabs' && n.props.id === 'phase-tabs') order.push('tabs');
  });
  const lessons = order.indexOf('lessons');
  const tabs = order.indexOf('tabs');
  assert.ok(lessons >= 0 && tabs > lessons, 'the lessons come before the tabs');
  assert.equal(order[lessons + 1], 'line', 'a line under the header');
  assert.equal(order.slice(lessons, tabs).filter((x) => x === 'line').length, 1, 'only the header line: no extra line before the tabs');
});

// the question rows of Design & code and Verify get the same soft background under the pointer as the lessons
test('question rows and lesson rows share the hover background; a selected row keeps its blue', async () => {
  const { PanelView } = await loadPanelModule();
  const { resolvers } = setup();
  const { panel } = await resolvers.getPanel(req('BIKE-4'));
  const rows = riskRows(expand(PanelView({ panel })));
  assert.ok(rows.length > 0);
  for (const r of rows) assert.equal(r.props.xcss[':hover'].backgroundColor, 'color.background.neutral.subtle.hovered');
  const picked = riskRows(expand(PanelView({ panel, selectedId: rows[0].key ?? panel.rows[0].id })));
  const blue = picked.find((r) => r.props.backgroundColor === 'color.background.selected');
  assert.ok(blue, 'the selected row is blue');
  assert.equal(blue.props.xcss[':hover'].backgroundColor, 'color.background.selected.hovered');
});

// @doppel:end block=issue-panel
