import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mapImpact, mapImpactWithFallback, nameForms } from '../src/impact-mapper.js';
import { createReviewState } from '../src/review-state.js';

// @doppel:begin block=impact-mapper req=R39 design=codegeist-phase-advisor/evidence/analysis

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/bike-share/${name}`, import.meta.url), 'utf8'));
const model = fixture('model.json');
const cr = (key) => fixture('crs.json').issues.find((i) => i.key === key);
const ids = (list) => list.map((d) => d.id);

const adf = (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

function fakeLlm(reply) {
  const calls = [];
  return {
    calls,
    list: async () => ['claude-3-5-haiku'],
    chat: async (req) => {
      calls.push(req);
      return { choices: [{ message: { content: typeof reply === 'string' ? reply : JSON.stringify(reply) } }] };
    },
  };
}

function fakeKvs() {
  const data = new Map();
  return { get: async (k) => data.get(k), set: async (k, v) => void data.set(k, v), delete: async (k) => void data.delete(k) };
}

// @doppel:req R39 -- block:<id> labels are matched exactly against model ids
test('block labels map to the blocks they name, in model order', () => {
  const issue = cr('BIKE-1');
  const out = mapImpact({ model, labels: issue.labels, summary: issue.summary, description: issue.description });
  assert.deepEqual(ids(out.direct), ['http-api', 'maintenance', 'technician-page']);
  assert.deepEqual(out.direct[0].via, [{ kind: 'label', label: 'block:http-api' }]);
  assert.deepEqual(out.unknownLabels, []);
  assert.equal(out.matched, true);
});

// @doppel:req R39 -- a block: label whose id is not in the model is reported, not matched
test('an unknown block label is reported and does not become a block', () => {
  const issue = cr('BIKE-2');
  const out = mapImpact({ model, labels: issue.labels, summary: issue.summary, description: issue.description });
  assert.deepEqual(out.unknownLabels, ['terminal-auth']);
  assert.deepEqual(ids(out.direct), ['dock-terminals', 'http-api']);
});

// @doppel:req R39 -- a component named like a block maps to it
test('a Jira component equal to a block name matches that block, case-insensitively', () => {
  const out = mapImpact({ model, components: [{ name: 'dock TERMINALS' }, 'Pricing'], summary: 'x' });
  assert.deepEqual(ids(out.direct), ['dock-terminals', 'pricing']);
  assert.deepEqual(out.direct[1].via, [{ kind: 'component', component: 'Pricing' }]);
});

// @doppel:req R39 -- block names in summary and description match as whole words
test('a block name in the summary or the description matches, a longer word does not', () => {
  const hit = mapImpact({ model, summary: 'Cap the Pricing per day', description: adf('The Status page shows it') });
  assert.deepEqual(ids(hit.direct), ['pricing', 'status-page']);
  assert.deepEqual(hit.direct[0].via, [{ kind: 'name', name: 'Pricing', field: 'summary' }]);
  assert.deepEqual(hit.direct[1].via, [{ kind: 'name', name: 'Status page', field: 'description' }]);
  const miss = mapImpact({ model, summary: 'Repricing and billings', description: null });
  assert.equal(miss.matched, false);
});

// @doppel:req R39 -- model requirement ids in the text map to the blocks that carry them
test('an R-id in the text maps to the blocks that serve it, whole id only', () => {
  const out = mapImpact({ model, summary: 'Change for R5', description: null });
  assert.deepEqual(ids(out.direct), ['billing', 'pricing', 'riding']);
  assert.deepEqual(out.requirements, ['R5']);
  const longer = mapImpact({ model, summary: 'Change for R50', description: null });
  assert.equal(longer.matched, false);
  const r11 = mapImpact({ model, summary: 'R11 only', description: null });
  assert.ok(!r11.requirements.includes('R1'));
});

// @doppel:req R39 -- labels win: with a block: label the text steps are skipped
test('with a block label present, names and R-ids in the text are ignored', () => {
  const out = mapImpact({ model, labels: ['block:billing'], summary: 'Pricing and R7', description: null });
  assert.deepEqual(ids(out.direct), ['billing']);
  assert.deepEqual(out.requirements, []);
});

// @doppel:req R39 -- one-edge neighbours of a direct block are indirect
test('neighbours across one edge are indirect and carry the edge', () => {
  const out = mapImpact({ model, components: ['Pricing'] });
  assert.deepEqual(ids(out.indirect), ['billing']);
  assert.equal(out.indirect[0].via[0].kind, 'edge');
  assert.equal(out.indirect[0].via[0].neighbour, 'pricing');
});

// @doppel:req R39 -- nothing matched: no blocks, matched false
test('text that names nothing gives no blocks', () => {
  const out = mapImpact({ model, labels: ['security'], summary: 'Update the logo', description: adf('Make it blue') });
  assert.deepEqual(out, { direct: [], indirect: [], unknownLabels: [], requirements: [], matched: false });
});

// @doppel:req R39 -- the LLM is not called when steps 1 to 3 matched
test('the fallback makes no model call when a deterministic step matched', async () => {
  const llm = fakeLlm({ blocks: [] });
  const out = await mapImpactWithFallback({ model, labels: ['block:billing'], summary: 'x' }, { llm });
  assert.deepEqual(ids(out.direct), ['billing']);
  assert.equal(llm.calls.length, 0);
});

// @doppel:req R39 -- grounded: a made-up quote or unknown id is dropped
test('an LLM block is kept only with a real quote and a model id', async () => {
  const llm = fakeLlm({
    blocks: [
      { id: 'billing', quote: 'charge the   card', confidence: 'high' },
      { id: 'pricing', quote: 'a sentence nobody wrote' },
      { id: 'no-such-block', quote: 'charge the card' },
    ],
  });
  const out = await mapImpactWithFallback(
    { model, summary: 'Please charge the card later', description: null },
    { llm },
  );
  assert.equal(llm.calls.length, 1);
  assert.deepEqual(ids(out.direct), ['billing']);
  assert.deepEqual(out.direct[0].via, [{ kind: 'llm-quote', quote: 'charge the card' }]);
  assert.equal(out.matched, true);
});

// @doppel:req R39 -- a CR in the asker's words: the model sees what each block does, not only its name
test('the model is told what each block does, so a CR that names no block can still reach the right one', async () => {
  const ecu = {
    blocks: [
      { id: 'output', name: 'Output stage', requirements: [{ id: 'R2', text: 'The output stage drives the valve and switches the brake light on above 5 % pedal and off below 3 %.' }] },
      { id: 'pedal-monitor', name: 'Pedal monitor', requirements: [{ id: 'R1', text: 'Every 10 ms the application reads both pedal channels.' }] },
      { id: 'sched', name: 'Scheduler' },
    ],
    edges: [],
  };
  const llm = fakeLlm({ blocks: [{ id: 'output', quote: 'the brake light flashes', confidence: 'medium' }] });
  const out = await mapImpactWithFallback({ model: ecu, summary: 'Flash the brake light on emergency braking', description: adf('When the driver brakes hard, the brake light flashes.') }, { llm });
  const asked = JSON.parse(llm.calls[0].messages[1].content);
  assert.deepEqual(asked.blocks.map((b) => [b.id, b.does ?? null]), [
    ['output', 'The output stage drives the valve and switches the brake light on above 5 % pedal and off below 3 %.'],
    ['pedal-monitor', 'Every 10 ms the application reads both pedal channels.'],
    ['sched', null],
  ]);
  assert.match(llm.calls[0].messages[0].content, /rarely uses the block names/);
  assert.deepEqual(ids(out.direct), ['output']);
  assert.equal(out.matched, true);
});

// @doppel:req R39 -- only invented quotes: no blocks
test('an LLM reply with only made-up quotes gives no blocks', async () => {
  const llm = fakeLlm({ blocks: [{ id: 'billing', quote: 'invented words' }] });
  const out = await mapImpactWithFallback({ model, summary: 'Something vague', description: null }, { llm });
  assert.deepEqual(out.direct, []);
  assert.equal(out.matched, false);
});

// @doppel:req R39 -- without a working LLM, no blocks
test('a failing LLM gives no blocks', async () => {
  const llm = { list: async () => ['m'], chat: async () => { throw new Error('down'); } };
  const out = await mapImpactWithFallback({ model, summary: 'Something vague', description: null }, { llm });
  assert.equal(out.matched, false);
});

// @doppel:req R39 -- cached by CR content hash: a hit makes no model call
test('a second identical CR is answered from the ReviewState hash cache', async () => {
  const llm = fakeLlm({ blocks: [{ id: 'billing', quote: 'charge the card', confidence: 'high' }] });
  const cache = createReviewState({ kvs: fakeKvs() }).hashCache;
  const input = { model, summary: 'Please charge the card later', description: null };
  const first = await mapImpactWithFallback(input, { llm, cache });
  const second = await mapImpactWithFallback(input, { llm, cache });
  assert.equal(llm.calls.length, 1);
  assert.deepEqual(ids(second.direct), ['billing']);
  assert.deepEqual(second.direct, first.direct);
});

// @doppel:req R39 -- a part name counts in singular and plural of its last word; acronyms and short words stay as written
test('nameForms gives the singular or plural of the last word', () => {
  assert.deepEqual(nameForms('Reservations'), ['Reservations', 'Reservation']);
  assert.deepEqual(nameForms('Dock terminals'), ['Dock terminals', 'Dock terminal']);
  assert.deepEqual(nameForms('Status page'), ['Status page', 'Status pages']);
  assert.deepEqual(nameForms('HTTP API'), ['HTTP API']);
  assert.deepEqual(nameForms('Access'), ['Access']);
  assert.deepEqual(nameForms('Billing'), ['Billing']);
  assert.deepEqual(nameForms(''), []);
});

// @doppel:req R39 -- CRs as people write them: no block labels, no requirement ids, side remarks
test('the unstructured BIKE-5 and BIKE-6 map by the names people use', () => {
  const crs = JSON.parse(readFileSync(new URL('./fixtures/bike-share/crs.json', import.meta.url), 'utf8')).issues;
  const model = JSON.parse(readFileSync(new URL('./fixtures/bike-share/model.json', import.meta.url), 'utf8'));
  const run = (key) => {
    const i = crs.find((c) => c.key === key);
    return mapImpact({ model, labels: i.labels, summary: i.summary, description: i.description });
  };
  assert.deepEqual(run('BIKE-5').direct.map((d) => d.id), ['status-page']);
  // "reservation time" names Reservations; "Billing should not charge" names Billing
  assert.deepEqual(run('BIKE-6').direct.map((d) => d.id).sort(), ['billing', 'reservations']);
  assert.deepEqual(run('BIKE-6').requirements, []);
});

// @doppel:end block=impact-mapper
