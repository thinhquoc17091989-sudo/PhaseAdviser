import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runRules, loadCorePackRules } from '../src/rule-engine.js';
import { buildRows } from '../src/panel-rows.js';
import { answerEvent, causeLines } from '../src/timeline.js';

// @doppel:begin block=rule-engine req=R40,R43 design=codegeist-phase-advisor/evidence/analysis

// A small shop: a page, the API, a database, a queue with a worker, and a payment gateway outside the repository.
const block = (id, type = 'component', over = {}) => ({ id, name: id[0].toUpperCase() + id.slice(1), view: 'v', type, role: 'internal', ...over });
const first = {
  schemaVersion: 1, views: [{ id: 'v' }],
  blocks: [
    block('web', 'ui', { owner: 'Ana' }), block('api', 'component', { owner: 'Shop team' }), block('db', 'store'), block('queue', 'queue'),
    block('worker'), block('gateway', 'external', { role: 'external' }),
  ],
  edges: [
    { from: 'web', to: 'api', verb: 'order list' },
    { from: 'api', to: 'db', verb: 'save order' },
    { from: 'api', to: 'queue', verb: 'order placed' },
    { from: 'queue', to: 'worker', verb: 'order placed' },
    { from: 'api', to: 'gateway', verb: 'charge · HTTPS' },
  ],
  platform: [{ id: 'server', name: 'Shop server', kind: 'runtime', runs: ['api', 'worker'] }],
  constraints: [{ id: 'C1', text: 'The API answers within 200 ms', applies: ['server'] }, { id: 'C2', text: 'No state outside the database', applies: ['db'] }],
};
// the CR adds a discount: every label of the API gets "discount", and the API now also tells the worker
const now = structuredClone(first);
for (const e of now.edges.filter((x) => x.from === 'api' || x.to === 'api')) e.verb = e.verb.replace(/( · HTTPS)?$/, ', discount$1');
now.edges.push({ from: 'api', to: 'worker', verb: 'cancel order' });
const impact = { direct: [{ id: 'api' }, { id: 'web' }], indirect: [] };
const cr = { summary: 'Add a discount to orders', description: 'Customers get a discount code.', assignee: 'Shop team' };
const run = (stage = 'build', over = {}) => runRules({ model: now, firstModel: first, impact, rules: loadCorePackRules(), cr, stage, ...over });
const byRule = (risks, rule) => risks.filter((r) => r.rule === rule);

// @doppel:req R40 -- each design check finds what the architecture shows, and only that
test('design checks: rollout, machines, queue, new connection, stored data, platform rules and owners', () => {
  const { risks } = run();
  // INT-4: the gateway is outside and updates on its own schedule
  assert.deepEqual(byRule(risks, 'INT-4').map((r) => r.edges[0].to), ['gateway']);
  // INT-5: the page runs in the browser, the gateway is outside; the database and the queue are on the server side
  assert.deepEqual(byRule(risks, 'INT-5').map((r) => `${r.edges[0].from}>${r.edges[0].to}`).sort(), ['api>gateway', 'web>api']);
  // INT-6: the changed message into the queue; the worker side did not change
  assert.deepEqual(byRule(risks, 'INT-6').map((r) => `${r.edges[0].from}>${r.edges[0].to}`), ['api>queue']);
  // IMP-4: a connection between two parts that were there at the first analysis
  assert.deepEqual(byRule(risks, 'IMP-4').map((r) => `${r.edges[0].from}>${r.edges[0].to}`), ['api>worker']);
  // IMP-5: what goes into the database changes
  assert.deepEqual(byRule(risks, 'IMP-5').map((r) => r.blocks[0]), ['db']);
  // IMP-6: the rule of the platform that runs the API; not the one of the database, which this CR does not change
  assert.deepEqual(byRule(risks, 'IMP-6').map((r) => r.facts.map((f) => f.text)), [['Platform rule C1 applies to Api: The API answers within 200 ms']]);
  // IMP-7: the page has another owner; the API is the assignee's own
  assert.deepEqual(byRule(risks, 'IMP-7').map((r) => r.blocks[0]), ['web']);
  // "do the neighbours still work" and "retest the other requirements" are Verify questions
  assert.ok(byRule(risks, 'IMP-1').every((r) => r.later && r.stage === 'verify'));
});

// @doppel:req R40 -- the design checks ask nothing when the architecture has nothing for them
test('design checks stay quiet without a first analysis, owners or platform rules', () => {
  const bare = structuredClone(now);
  for (const b of bare.blocks) delete b.owner;
  delete bare.constraints;
  const { risks, skipped } = runRules({ model: bare, firstModel: null, impact, rules: loadCorePackRules(), cr, stage: 'build' });
  assert.ok(!risks.some((r) => ['IMP-4', 'IMP-6', 'IMP-7'].includes(r.rule)));
  assert.ok(['IMP-6', 'IMP-7'].every((id) => skipped.some((s) => s.rule === id)), 'listed as skipped; the panel leaves design extras out of "not run"');
  // a new connection and an owner's OK are asked while designing only
  assert.ok(!run('verify').risks.some((r) => ['IMP-4', 'IMP-7'].includes(r.rule)));
});

// @doppel:req R43 -- a design check about an interface adds its lines to the question about that interface
test('rollout and errors join the interface question; a check with no question of its own stands alone', () => {
  const risks = run().risks.map((r) => ({ ...r, status: 'open' }));
  const rows = buildRows(risks, { model: now, direct: ['api', 'web'], stage: 'build' });
  const rule = (id) => rows.find((r) => r.rule === id);
  assert.ok(!rows.some((r) => ['INT-4', 'INT-5', 'INT-6'].includes(r.rule)), 'they joined INT-1 and INT-3');
  assert.ok(rule('INT-3').checks.includes('Decide what Api does with requests from Gateway still on the old version'));
  assert.ok(rule('INT-3').checks.includes('Decide what Api does when the answer from Gateway is slow, missing or unexpected'));
  assert.ok(rule('INT-1').checks.includes('Decide what Web shows when Api refuses or does not answer'));
  assert.ok(rule('INT-1').checks.includes('Decide what happens when "order placed, discount" arrives twice or out of order'));
  assert.ok(rule('INT-1').riskIds.some((id) => id.includes(':INT-5:')), 'Mark handled covers the joined risks');
  assert.match(rule('INT-1').why, /network/);
  // without the host question, the check asks its own
  const alone = buildRows(risks.filter((r) => r.rule === 'INT-5'), { model: now, direct: ['api', 'web'], stage: 'build' });
  assert.deepEqual(alone.map((r) => r.title), ['What happens on Web, Api and Gateway when the other side refuses or does not answer?']);
  const one = buildRows(risks.filter((r) => r.rule === 'INT-5' && r.edges[0].from === 'web'), { model: now, direct: ['api'], stage: 'build' });
  assert.equal(one[0].title, 'What does Web show when Api refuses or does not answer?');
  // the other design questions, in words
  assert.equal(rule('IMP-4').title, 'Api now also sends "cancel order" to Worker. Is that needed?');
  assert.equal(rule('IMP-5').title, 'Does data already in Db still work after the change to discount?');
  assert.deepEqual(rule('IMP-5').checks, ['Decide what data saved before the change shows for discount', 'If old data needs it, plan who fills it in, and when']);
  assert.equal(rule('IMP-6').title, 'Does the change to Api still meet "The API answers within 200 ms"?');
  assert.equal(rule('IMP-7').title, 'Has Ana, the owner of Web, agreed to the change?');
  assert.deepEqual(rule('IMP-7').checks, ['Get the OK of Ana for the change to Web']);
});

// @doppel:req R43,R44 -- a skipped question is logged as skipped
test('a skip is an answer without a note, logged as skipped', () => {
  const e = answerEvent({ at: 1, by: 'acc-1', title: 'Is that needed?', stage: 'build', skipped: true });
  assert.equal(e.causes[0].skipped, true);
  assert.deepEqual(causeLines(e.causes), ['Skipped: Is that needed?']);
  assert.deepEqual(causeLines(answerEvent({ at: 1, title: 'Q', note: 'ok' }).causes), ['Answered: Q']);
});

// @doppel:end block=rule-engine
