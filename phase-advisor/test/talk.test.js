import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { addComment, judgedNotRelevant, lessonTalk, MAX_COMMENTS, rowTalk, setVerdict, talkLines, withTalk } from '../src/talk.js';
import { createIssuePanelResolvers } from '../src/issue-panel-resolvers.js';
import { createReviewState } from '../src/review-state.js';
import { createSettingsStore } from '../src/settings.js';
import { causeLines, effectLines } from '../src/timeline.js';

// @doppel:begin block=review-state req=R43,R44 design=codegeist-phase-advisor/evidence/analysis

function fakeKvs() {
  const data = new Map();
  return { get: async (k) => data.get(k), set: async (k, v) => void data.set(k, v), delete: async (k) => void data.delete(k) };
}

const LESSON = { id: '101', title: 'Reservation expired while the rider stood at the dock' };
const OTHER = { id: '102', title: 'Dock count wrong after a terminal reboot' };

// ---- the talk itself

test('a lesson comment carries its author and the answer they gave; the oldest go past the limit', () => {
  let t = setVerdict(null, { lessonId: '101', by: 'a', at: 1, v: 'relevant' });
  ({ talk: t } = addComment(t, { on: 'lesson', lessonId: '101', by: 'a', at: 2, text: '  Exactly our case.  ' }));
  ({ talk: t } = addComment(t, { on: 'lesson', lessonId: '101', by: 'b', at: 3, text: 'Check the dock too.' }));
  const lt = lessonTalk(t, '101', 'a');
  assert.deepEqual(lt.comments.map((c) => [c.by, c.text, c.verdict ?? null]), [['a', 'Exactly our case.', 'relevant'], ['b', 'Check the dock too.', null]]);
  assert.equal(lt.relevant, 1);
  assert.equal(lt.mine, 'relevant');
  assert.equal(lessonTalk(t, '101', 'b').mine, null);
  for (let i = 0; i < MAX_COMMENTS + 5; i += 1) ({ talk: t } = addComment(t, { on: 'lesson', lessonId: '101', by: 'c', at: 10 + i, text: `n${i}` }));
  assert.equal(t.comments.length, MAX_COMMENTS);
  assert.equal(t.comments.at(-1).text, `n${MAX_COMMENTS + 4}`);
});

test('one answer per person: a second answer replaces the first, null takes it back', () => {
  let t = setVerdict(null, { lessonId: '102', by: 'a', at: 1, v: 'relevant' });
  t = setVerdict(t, { lessonId: '102', by: 'a', at: 2, v: 'not' });
  t = setVerdict(t, { lessonId: '102', by: 'b', at: 3, v: 'not' });
  assert.deepEqual([lessonTalk(t, '102').relevant, lessonTalk(t, '102').notRelevant], [0, 2]);
  assert.equal(judgedNotRelevant(lessonTalk(t, '102')), true);
  t = setVerdict(t, { lessonId: '102', by: 'a', at: 4, v: null });
  t = setVerdict(t, { lessonId: '102', by: 'c', at: 5, v: 'relevant' });
  assert.equal(judgedNotRelevant(lessonTalk(t, '102')), false, 'one each is not "not relevant"');
});

test('a question thread is its comments by risk id plus its handled marks, oldest first', () => {
  let t = null;
  ({ talk: t } = addComment(t, { on: 'risk', riskIds: ['r1'], by: 'a', at: 5, text: 'Dock caches the end time.', stage: 'build' }));
  ({ talk: t } = addComment(t, { on: 'risk', riskIds: ['r9'], by: 'a', at: 6, text: 'Another question.' }));
  const row = { id: 'handled:IMP-1', riskIds: ['r1', 'r2'], handled: { by: 'b', at: 9, note: 'Done in PR #42.' }, earlier: null };
  const thread = rowTalk(t, row).comments;
  assert.deepEqual(thread.map((c) => [c.text, c.tag ?? null]), [['Dock caches the end time.', null], ['Done in PR #42.', 'handled']]);
  assert.equal(rowTalk(t, { riskIds: ['r1'], handled: { by: 'b', at: 9, note: '', skipped: true } }).comments[1].tag, 'skipped');
});

test('the panel gets the talk: lessons judged not relevant go to the end, rows get their threads', () => {
  let t = setVerdict(null, { lessonId: '101', by: 'a', at: 1, v: 'not' });
  ({ talk: t } = addComment(t, { on: 'risk', riskIds: ['r1'], by: 'a', at: 2, text: 'Why?' }));
  const panel = withTalk({ status: 'ok', concerns: [LESSON, OTHER], rows: [{ id: 'open:IMP-1', riskIds: ['r1'] }] }, t, 'a');
  assert.deepEqual(panel.concerns.map((c) => c.id), ['102', '101']);
  assert.equal(panel.concerns[1].talk.mine, 'not');
  assert.equal(panel.rows[0].talk.comments[0].text, 'Why?');
  const lines = talkLines(t, { lessons: [LESSON], rows: [{ riskIds: ['r1'], fullTitle: 'Does the change break Dock network?' }] });
  assert.deepEqual(lines, [
    'Lesson "Reservation expired while the rider stood at the dock": 0 found it relevant, 1 not relevant.',
    'Comment on question "Does the change break Dock network?": Why?',
  ]);
});

test('the timeline says who commented, answered or reopened, and quotes a comment', () => {
  assert.deepEqual(causeLines([{ cause: 'remark', on: 'lesson', title: LESSON.title }]), [`Comment on lesson: ${LESSON.title}`]);
  assert.deepEqual(causeLines([{ cause: 'relevance', choice: 'not', title: OTHER.title }]), [`Lesson found not relevant: ${OTHER.title}`]);
  assert.deepEqual(causeLines([{ cause: 'reopen', title: 'Q' }]), ['Reopened: Q']);
  assert.deepEqual(effectLines({ causes: [{ cause: 'remark', text: 'Check the dock.' }], effects: [] }), ['“Check the dock.”']);
  assert.deepEqual(effectLines({ causes: [{ cause: 'relevance', choice: 'relevant' }], effects: [] }), []);
});

// ---- the resolvers

async function setup(panel = null) {
  const kvs = fakeKvs();
  const reviewState = createReviewState({ kvs });
  await reviewState.saveAnalysis('BIKE-5', { stage: 'build', risks: [{ id: 'r1' }, { id: 'r2' }], concerns: [LESSON, OTHER] });
  const resolvers = createIssuePanelResolvers({
    client: { jira: async () => ({}), confluence: async () => ({}) }, reviewState, settingsStore: createSettingsStore({ kvs }),
    getCrRisks: async () => panel, now: () => 1000,
  });
  const req = (payload, accountId = 'acc-1') => ({ context: { accountId, extension: { issue: { key: 'BIKE-5' } } }, payload });
  return { resolvers, reviewState, req };
}

test('addComment saves a comment on a shown lesson or a question of the analysis, and refuses the rest', async () => {
  const { resolvers, reviewState, req } = await setup();
  assert.equal((await resolvers.addComment(req({ lessonId: '101', text: 'Exactly our case.' }))).ok, true);
  assert.equal((await resolvers.addComment(req({ riskIds: ['r1'], question: 'Does it break ⟦Dock network⟧?', text: 'Dock caches it.' }))).ok, true);
  const talk = await reviewState.getTalk('BIKE-5');
  assert.deepEqual(talk.comments.map((c) => [c.on, c.by, c.text, c.stage ?? null]), [['lesson', 'acc-1', 'Exactly our case.', null], ['risk', 'acc-1', 'Dock caches it.', 'build']]);
  const timeline = await reviewState.getTimeline('BIKE-5');
  assert.deepEqual(timeline.events.map((e) => e.causes[0].cause), ['remark', 'remark']);

  assert.match((await resolvers.addComment(req({ lessonId: '999', text: 'x' }))).error, /not shown/);
  assert.match((await resolvers.addComment(req({ riskIds: ['nope'], text: 'x' }))).error, /not in the analysis/);
  assert.match((await resolvers.addComment(req({ lessonId: '101', text: '   ' }))).error, /Write a comment/);
  assert.match((await resolvers.addComment(req({ lessonId: '101', text: 'x'.repeat(2001) }))).error, /2000/);
  assert.match((await resolvers.addComment(req({ lessonId: '101', riskIds: ['r1'], text: 'x' }))).error, /one lesson or on one question/);
  assert.match((await resolvers.addComment({ context: { extension: { issue: { key: 'BIKE-5' } } }, payload: { lessonId: '101', text: 'x' } })).error, /unknown/);
});

test('setRelevance keeps one answer per person and takes it back with null', async () => {
  const { resolvers, reviewState, req } = await setup();
  assert.equal((await resolvers.setRelevance(req({ lessonId: '102', choice: 'not' }))).ok, true);
  assert.equal((await resolvers.setRelevance(req({ lessonId: '102', choice: 'not' }, 'acc-2'))).ok, true);
  assert.equal(lessonTalk(await reviewState.getTalk('BIKE-5'), '102').notRelevant, 2);
  await resolvers.setRelevance(req({ lessonId: '102', choice: null }));
  assert.equal(lessonTalk(await reviewState.getTalk('BIKE-5'), '102').notRelevant, 1);
  assert.match((await resolvers.setRelevance(req({ lessonId: '102', choice: 'maybe' }))).error, /relevant/);
  assert.match((await resolvers.setRelevance(req({ lessonId: '999', choice: 'not' }))).error, /not shown/);
});

test('reopen takes the handled mark of this stage away; the comments stay', async () => {
  const { resolvers, reviewState, req } = await setup();
  await reviewState.markHandled('BIKE-5', 'r1', { by: 'acc-1', at: 5, note: 'Done', stage: 'build' });
  await reviewState.markHandled('BIKE-5', 'r1', { by: 'acc-1', at: 4, note: 'old, before stages' });
  await resolvers.addComment(req({ riskIds: ['r1'], text: 'Keep me.' }));
  const r = await resolvers.reopen(req({ riskIds: ['r1'], question: 'Does it break Dock network?' }));
  assert.equal(r.ok, true);
  assert.equal(await reviewState.getHandled('BIKE-5', 'r1', 'build'), null);
  assert.equal((await reviewState.getTalk('BIKE-5')).comments.length, 1);
  assert.equal((await reviewState.getTimeline('BIKE-5')).events.at(-1).causes[0].cause, 'reopen');
  assert.match((await resolvers.reopen(req({ riskIds: ['zzz'] }))).error, /not in the analysis/);
});

test('getPanel puts each lesson\'s and question\'s talk on the panel, with the viewer\'s own answer', async () => {
  const panel = { status: 'ok', concerns: [LESSON, OTHER], rows: [{ id: 'open:IMP-1', riskIds: ['r1'], state: 'open' }] };
  const { resolvers, req } = await setup(panel);
  await resolvers.setRelevance(req({ lessonId: '101', choice: 'not' }));
  await resolvers.addComment(req({ riskIds: ['r1'], text: 'Dock caches it.' }));
  const r = await resolvers.getPanel(req({}));
  assert.equal(r.ok, true);
  assert.deepEqual(r.panel.concerns.map((c) => c.id), ['102', '101'], 'not relevant goes last');
  assert.equal(r.panel.concerns[1].talk.mine, 'not');
  assert.equal(r.panel.rows[0].talk.comments[0].text, 'Dock caches it.');
  const other = await resolvers.getPanel(req({}, 'acc-2'));
  assert.equal(other.panel.concerns[1].talk.mine, null, 'another person sees their own answer');
});

// ---- the panel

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
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
}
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
const buttons = (nodes) => find(nodes, 'Button').map((b) => textOf(b.children));

const talked = (c, talk) => ({ ...c, reasons: ['About Reservations, a part this change changes.'], blocks: [{ id: 'reservations', name: 'Reservations', how: 'direct' }], foundIn: 'review', talk });

test('an opened lesson asks "Relevant to BIKE-5?", shows its comments and a box; a not-relevant one is tagged and counted', async () => {
  const { LessonsBlock } = await loadPanelModule();
  const calls = [];
  const talk = { issueKey: 'BIKE-5', drafts: { 'lesson:101': 'Also the dock.' }, busy: false, onDraft: () => {}, onComment: (k, t) => calls.push(['comment', k, t]), onRelevance: (id, v) => calls.push(['rel', id, v]) };
  const comments = [{ id: 'c1', by: 'Thinh', at: Date.UTC(2026, 11, 20), text: 'Exactly our case.', verdict: 'relevant' }];
  const tree = expand(LessonsBlock({
    concerns: [talked(LESSON, { comments, relevant: 1, notRelevant: 0, mine: 'relevant' }), talked(OTHER, { comments: [], relevant: 0, notRelevant: 1, mine: null })],
    openId: '101', talk,
  }));
  const text = textOf(tree);
  assert.match(text, /· 2 match this change · 1 not relevant/);
  assert.match(text, /Relevant to BIKE-5\?/);
  assert.deepEqual(buttons(tree).filter((b) => /relevant|Comment$/i.test(b)), ['✓ Relevant', 'Not relevant', 'Comment']);
  assert.match(text, /Thinh \| 20 Dec 2026 \| Relevant \| Exactly our case\./);
  assert.match(text, /Comments \(1\)/);
  assert.match(text, /1 comment/);
  assert.match(text, /Saved with BIKE-5, as you/);
  assert.equal(find(tree, 'TextArea')[0].props.value, 'Also the dock.');
  // the second lesson: tagged, and its title greyed
  assert.ok(find(tree, 'Lozenge').some((l) => textOf(l.children) === 'Not relevant'));
  // a click on the chosen answer takes it back
  find(tree, 'Button').find((b) => textOf(b.children) === '✓ Relevant').props.onClick();
  find(tree, 'Button').find((b) => textOf(b.children) === 'Comment').props.onClick();
  assert.deepEqual(calls, [['rel', '101', null], ['comment', 'lesson:101', { lessonId: '101' }]]);
});

test('a question\'s details have a Comments tab with its thread, and a handled one can be reopened', async () => {
  const { RowModal, RiskRow } = await loadPanelModule();
  const row = {
    id: 'handled:IMP-1', state: 'handled', severity: 'high', title: 'Does it break Dock network?', fullTitle: 'Does it break Dock network?', riskIds: ['r1'],
    facts: [], checks: [], handled: { by: 'b', at: 9, note: 'Done in PR #42.' },
    talk: { comments: [{ id: 'c1', by: 'a', at: 5, text: 'Dock caches it.', stage: 'build' }, { id: 'mark-build-9', by: 'b', at: 9, text: 'Done in PR #42.', tag: 'handled', stage: 'build' }] },
  };
  const reopened = [];
  const tree = expand(RowModal({ row, note: '', onNote: () => {}, onMark: () => {}, onClose: () => {}, talk: { issueKey: 'BIKE-5', drafts: {}, onDraft: () => {}, onComment: () => {}, onReopen: (r) => reopened.push(r.id) } }));
  const tabs = find(tree, 'Tab').map((t) => textOf(t.children));
  assert.equal(tabs[3], 'Comments (2)');
  const text = textOf(tree);
  assert.match(text, /Dock caches it\./);
  assert.match(text, /Marked handled \| Done in PR #42\./);
  assert.match(text, /Comments stay when the question is handled or comes back/);
  find(tree, 'Button').find((b) => textOf(b.children) === 'Reopen').props.onClick();
  assert.deepEqual(reopened, ['handled:IMP-1']);
  // no Reopen on an open question, and the row shows how many comments it has
  assert.ok(!buttons(expand(RowModal({ row: { ...row, state: 'open' }, note: '', onNote: () => {}, onMark: () => {}, onClose: () => {}, talk: { onReopen: () => {} } }))).includes('Reopen'));
  assert.match(textOf(expand(RiskRow({ row, onOpen: () => {} }))), /2 comments/);
});
// @doppel:end block=review-state
