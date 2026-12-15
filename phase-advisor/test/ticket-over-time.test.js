import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getCrRisks } from '../src/context.js';
import { createIssuePanelResolvers } from '../src/issue-panel-resolvers.js';
import { createReviewState } from '../src/review-state.js';
import { createSettingsStore } from '../src/settings.js';

// @doppel:begin block=issue-panel req=R43,R44,R45,R54 design=codegeist-phase-advisor/evidence/analysis

// BIKE-4 over time: one ticket goes through the changes a real one sees (description, labels, attachment, comment,
// review, a new architecture version, a pull request, done). After each step the panel is opened again, as a person
// would. What the tool does today is asserted, the timeline included (what changed, with its cause); what it should
// do next (comments and attachments as answers, the parts a pull request changes, a gone risk's answer in the list)
// runs as todo: reported, never failing the run, until it is built. The steps match the strategy page "BIKE-4 over time".

const fixture = (name) => readFileSync(new URL(`./fixtures/bike-share/${name}`, import.meta.url), 'utf8');
const MODEL_V1 = JSON.parse(fixture('published-v1/model.json'));
const SVG = fixture('published-v1/bike-share.svg');
const RIDING_SVG = fixture('published-v1/bike-share/riding.svg');
const BIKE4 = JSON.parse(fixture('crs.json')).issues.find((i) => i.key === 'BIKE-4');

// The architecture published again: the status page now also gets the battery level from the HTTP API.
const MODEL_V2 = structuredClone(MODEL_V1);
MODEL_V2.edges.find((e) => e.from === 'http-api' && e.to === 'status-page').verb = 'dock status JSON with low battery count';

const ok = (data) => ({ ok: true, status: 200, json: async () => data, text: async () => (typeof data === 'string' ? data : JSON.stringify(data)) });
const fail = (status) => ({ ok: false, status, json: async () => ({}), text: async () => '' });
const code = (body) => `<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[${body}]]></ac:plain-text-body></ac:structured-macro>`;
const para = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const STATUS = {
  progress: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
  review: { name: 'In Review', statusCategory: { key: 'indeterminate' } },
  done: { name: 'Done', statusCategory: { key: 'done' } },
};

/** One Jira ticket, one architecture page and one pull request that the steps change; the panel reads them. */
function world() {
  const kvs = new Map();
  const store = { get: async (k) => kvs.get(k), set: async (k, v) => void kvs.set(k, v), delete: async (k) => void kvs.delete(k) };
  const reviewState = createReviewState({ kvs: store });
  const settingsStore = createSettingsStore({ kvs: store });
  const issue = { ...structuredClone(BIKE4), status: STATUS.progress, attachment: [], comments: [], changelog: [] };
  const statusCategories = { 1: 'indeterminate', 3: 'done' };
  const files = new Map();
  const arch = { version: 1, model: MODEL_V1 };
  let dev = null;
  const client = {
    jira: async (path) => {
      const file = /\/attachment\/content\/([^?]+)/.exec(path)?.[1];
      if (file) return files.has(file) ? ok(files.get(file)) : fail(404);
      if (path.includes(`/issue/${issue.key}/changelog`)) return ok({ values: issue.changelog, isLast: true });
      const status = /\/status\/([^/?]+)$/.exec(path)?.[1];
      if (status) return statusCategories[status] ? ok({ id: status, statusCategory: { key: statusCategories[status] } }) : fail(404);
      if (!path.includes(`/issue/${issue.key}?`)) return fail(404);
      return ok({ key: issue.key, fields: {
        summary: issue.summary, description: issue.description, labels: issue.labels, status: issue.status,
        attachment: issue.attachment, comment: { comments: issue.comments },
        components: issue.labels.filter((l) => l.startsWith('block:')).map((l) => ({ name: l.slice(6) })), project: { key: 'BIKE' },
      } });
    },
    confluence: async (path) => {
      const p = decodeURIComponent(path);
      if (p.includes('/content/search')) return ok({ results: [{ id: '10', title: 'BIKE architecture', version: { number: arch.version } }] });
      if (p.includes('/pages/10/children')) {
        return ok({ results: [{ id: '11', title: 'bike-share', version: { number: 1 } }, { id: '12', title: 'BIKE architecture · bike-share/riding', version: { number: 1 } }] });
      }
      if (p.includes('/pages/10?')) return ok({ version: { number: arch.version }, body: { storage: { value: code(JSON.stringify(arch.model)) } } });
      if (p.includes('/pages/11?')) return ok({ version: { number: 1 }, body: { storage: { value: code(SVG) } } });
      if (p.includes('/pages/12?')) return ok({ version: { number: 1 }, body: { storage: { value: code(RIDING_SVG) } } });
      return fail(404);
    },
  };
  let at = Date.UTC(2026, 11, 3);
  const resolvers = createIssuePanelResolvers({
    client, reviewState, now: () => (at += 3600e3),
    getCrRisks: (key, deps) => getCrRisks(key, { ...deps, settingsStore, readDevSummary: async () => dev }),
  });
  const req = (payload, accountId = 'acc-thinh') => ({ context: { extension: { issue: { key: issue.key } }, accountId }, payload });
  return {
    issue, files, reviewState,
    publish(model) { arch.version += 1; arch.model = model; },
    linkCode(summary) { dev = summary; },
    async open() {
      const r = await resolvers.getPanel(req());
      assert.equal(r.ok, true, r.error);
      return r.panel;
    },
    async move(stage) {
      const r = await resolvers.setStage(req({ stage }));
      assert.equal(r.ok, true, r.error);
      return r;
    },
    async answer(row, note) {
      const r = await resolvers.markHandled(req({ riskIds: row.openIds, note, question: row.fullTitleMarks }));
      assert.equal(r.ok, true, r.error);
    },
  };
}

const idsOf = (panel) => new Set(panel.risks.filter((r) => r.status !== 'closed').map((r) => r.id));
const diff = (a, b) => ({ added: [...idsOf(b)].filter((x) => !idsOf(a).has(x)), gone: [...idsOf(a)].filter((x) => !idsOf(b).has(x)) });
const rowOf = (panel, rule, pred = () => true) => panel.rows.find((r) => r.rule === rule && r.state === 'open' && pred(r));

// The timeline flat: one entry per question that came, went or changed, and one per change that touched none.
const changesOf = (panel) => (Array.isArray(panel.changes) ? panel.changes : null);
const TODO = {
  goneAnswer: 'changes log: a risk that is gone keeps its answer in sight',
  evidence: 'answers from the ticket: a text in an attachment or a comment is offered as evidence',
  prParts: 'pull requests: the panel says which parts the linked code changes',
};

// @doppel:req R43,R44,R45 -- BIKE-4 through nine changes; today's behaviour asserted, the planned behaviour as todo
test('BIKE-4 over time: the panel after each change to the ticket', async (t) => {
  const w = world();
  const p0 = await w.open();
  assert.equal(p0.stage, 'build');
  assert.ok(p0.rows.length > 0);
  // answers given in design and code: the interface reminder (it goes in step 1) and the retest question (it stays)
  const reminder = rowOf(p0, 'INT-1');
  const retest = rowOf(p0, 'IMP-3');
  assert.ok(reminder && retest, 'BIKE-4 asks about its interfaces and about retesting requirements');
  await w.answer(reminder, 'Interfaces stay as they are');
  await w.answer(retest, 'R5 and R6 retested in the dock suite');
  let before = await w.open();
  assert.equal(rowOf(before, 'IMP-3'), undefined, 'answered: no longer open');

  await t.test('step 1: description edited, the risks follow the new text', async () => {
    w.issue.description = { ...w.issue.description, content: [...w.issue.description.content, para('Riders also see the battery level of a bike in the Ride service before they unlock it.')] };
    const p = await w.open();
    const d = diff(before, p);
    assert.ok(d.added.length > 0, 'a risk for the Ride service interface');
    assert.ok(d.gone.length > 0, 'the interface reminders a surer question replaced');
    assert.ok(reminder.riskIds.every((id) => !idsOf(p).has(id)), 'the answered reminder is gone');
    assert.equal(p.history.notice, null, 'today nothing says why');
    before = p;
  });
  await t.test('step 1: the timeline says what changed and why', () => {
    const log = changesOf(before);
    assert.ok(log?.some((c) => c.kind === 'new' && c.cause === 'description'));
    assert.ok(log?.some((c) => c.kind === 'gone' && c.cause === 'description'));
  });
  await t.test('step 1 (planned): the answer of a gone risk stays in sight', { todo: TODO.goneAnswer }, () => {
    assert.ok(before.rows.some((r) => r.state === 'closed' && r.handled?.note === 'Interfaces stay as they are'));
  });

  await t.test('step 2: a label added brings the part in', async () => {
    w.issue.labels = [...w.issue.labels, 'block:ride-service'];
    const p = await w.open();
    assert.ok(p.directBlocks.includes('ride-service'));
    assert.ok(diff(before, p).added.some((id) => id.includes('ride-service')));
    before = p;
  });
  await t.test('step 2: the new question is in the timeline, with the label as cause', () => {
    assert.ok(changesOf(before)?.some((c) => c.kind === 'new' && c.cause === 'label'));
  });

  await t.test('step 3: a label removed takes the part out', async () => {
    w.issue.labels = w.issue.labels.filter((l) => l !== 'block:dock-terminals');
    const p = await w.open();
    assert.ok(!p.directBlocks.includes('dock-terminals'));
    assert.ok(diff(before, p).gone.length > 0);
    assert.ok(!p.rows.some((r) => r.state === 'closed'), 'today the gone risks are not shown');
    before = p;
  });
  await t.test('step 3: the questions that lost the part are in the timeline, with the label as cause', () => {
    // the part's risks went; the questions they were in stay, about fewer parts: changed, not gone
    assert.ok(changesOf(before)?.some((c) => ['gone', 'changed'].includes(c.kind) && c.cause === 'label'));
    assert.ok(before.timeline[0].what.includes('Label Dock terminals removed'), before.timeline[0].what.join());
  });

  await t.test('step 4: a text attachment is read as part of the change request', async () => {
    w.files.set('a1', 'Dock firmware 2.3 sends battery_level in every status message; the message is signed.');
    w.issue.attachment = [{ id: 'a1', filename: 'firmware-notes.txt', size: 90 }];
    const p = await w.open();
    assert.deepEqual(p.notRead, [], 'the file was read');
    assert.deepEqual(diff(before, p), { added: [], gone: [] }, 'it names no new part, so no risk changes');
    assert.deepEqual(p.timeline[0].what, ['Attachment firmware-notes.txt added']);
    assert.deepEqual(p.timeline[0].effects, ['No question changed.']);
    before = p;
  });
  await t.test('step 4 (planned): the attachment is offered as an answer', { todo: TODO.evidence }, () => {
    assert.ok(before.rows.some((r) => r.suggestedAnswers?.some((a) => a.source === 'attachment' && /firmware 2\.3/i.test(a.text))));
  });

  await t.test('step 5: a comment changes nothing (comments are not read)', async () => {
    w.issue.comments.push({ id: 'c1', author: { displayName: 'Minh T.' }, body: para('Tested with fleet-battery.test.js, all green on staging.') });
    const p = await w.open();
    assert.deepEqual(diff(before, p), { added: [], gone: [] });
    assert.deepEqual(p.timeline[0].what, ['Comment added']);
    before = p;
  });
  await t.test('step 5 (planned): the comment is offered as evidence for the test question', { todo: TODO.evidence }, () => {
    assert.ok(before.rows.some((r) => r.suggestedAnswers?.some((a) => a.source === 'comment' && /fleet-battery\.test\.js/.test(a.text))));
  });

  await t.test('step 6: moved to In Review, the stage stays: a status name never moves it', async () => {
    w.issue.status = STATUS.review;
    const p = await w.open();
    assert.equal(p.stage, 'build');
    assert.equal(p.stageMove, null);
    assert.deepEqual(p.timeline[0].what, ['Moved to In Review']);
  });

  await t.test('step 6: Start verifying, the questions are for verify and the design-and-code answers come along', async () => {
    await w.move('verify');
    const p = await w.open();
    assert.equal(p.stage, 'verify');
    assert.equal(p.stageMove.by, 'acc-thinh', 'who pressed the button');
    assert.equal(p.stageMove.reason, 'button');
    // answered in design and code: open again for verify, with the answer given then
    const again = rowOf(p, 'IMP-3');
    assert.ok(again, 'the verify question is open');
    assert.match(again.title, /^Were the \d+ other requirements/);
    assert.equal(again.earlier.stage, 'build');
    assert.equal(again.earlier.handled?.note, 'R5 and R6 retested in the dock suite');
    assert.equal(again.earlier.title, retest.fullTitle, 'the question as it was asked then');
    assert.ok(p.rows.some((r) => r.before), 'what must hold before release is asked');
    assert.ok(p.rows.every((r) => !r.next), 'nothing comes after verify');
    assert.deepEqual(p.timeline[0].what, ['Verify started']);
    // the answers given in design and code are in the timeline too, with the question
    assert.ok(p.timeline.some((e) => e.what[0]?.startsWith('Answered: ') && e.effects[0] === '“R5 and R6 retested in the dock suite”'));
    before = p;
  });

  await t.test('step 7: the architecture published again, the update is noticed once', async () => {
    w.publish(MODEL_V2);
    const p = await w.open();
    assert.match(p.history.notice ?? '', /v1 -> v2/);
    assert.ok(p.risks.some((r) => r.mark === 'new'), 'the risk of the changed interface is new');
    const again = await w.open();
    assert.equal(again.history.notice, null, 'today the next open shows nothing');
    before = again;
  });
  await t.test('step 7: the update stays in the timeline', () => {
    assert.ok(changesOf(before)?.some((c) => c.cause === 'architecture'));
    assert.ok(before.timeline.some((e) => e.what.includes('Architecture v1 → v2')));
  });

  await t.test('step 8: a linked pull request shows its counts and that the code moved on', async () => {
    w.linkCode({
      commits: { count: 3, lastUpdated: '2026-12-12T10:00:00Z' }, pullRequests: { count: 1, state: 'OPEN', lastUpdated: '2026-12-12T11:00:00Z' },
      builds: { count: 2, failed: 1 }, deployments: { count: 0 }, branches: { count: 1 },
    });
    const p = await w.open();
    assert.ok(p.code.lines.includes('1 pull request, open.'));
    assert.ok(p.code.lines.includes('Last builds: 1 failing of 2.'));
    assert.deepEqual(p.timeline[0].what, ['1 pull request, open']);
    before = p;
  });
  await t.test('step 8 (planned): the panel says which parts the pull request changes', { todo: TODO.prParts }, () => {
    assert.ok(Array.isArray(before.code.parts) && before.code.parts.includes('status-page'));
  });

  await t.test('step 9: done, the analysis is frozen; later edits change nothing', async () => {
    w.issue.status = STATUS.done;
    const p = await w.open();
    assert.equal(p.history.frozen, true);
    assert.equal(p.statusName, 'Done', 'the status as it is now, not as it was at the last analysis');
    assert.deepEqual(p.timeline[0].what, ['Moved to Done']);
    w.issue.labels = [...w.issue.labels, 'block:billing'];
    const later = await w.open();
    assert.deepEqual(diff(p, later), { added: [], gone: [] });
    assert.ok(!later.directBlocks.includes('billing'));
  });

  await t.test('step 10: reopened, back to design and code without a click', async () => {
    w.issue.status = STATUS.progress;
    w.issue.changelog.push({ id: '900', created: '2027-01-05T09:00:00.000+0000', items: [{ field: 'status', from: '3', fromString: 'Done', to: '1', toString: 'In Progress' }] });
    const p = await w.open();
    assert.equal(p.history.frozen, false);
    assert.equal(p.stage, 'build');
    assert.equal(p.stageMove.reason, 'reopened');
    assert.ok(p.timeline[0].what.includes('Reopened: back to Design & code'));
    assert.ok(p.timeline[0].what.includes('Moved to In Progress'));
  });
});

// @doppel:end block=issue-panel
