import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockNamed, checkSketch, MAX_PATH, newPartCard, sketchChange } from '../src/sketch.js';

// docs/ai-strategy.html sections 2, 5 and 6: the AI path sketch and "this may need a new part" are suggestions,
// checked against the model and the CR text; a bad answer gives the same panel as no AI.

const MODEL = {
  blocks: [
    { id: 'pedal', name: 'Pedal input' }, { id: 'logic', name: 'Brake logic' }, { id: 'out', name: 'Brake output' },
    { id: 'nvm', name: 'NVM' }, { id: 'diag', name: 'Diagnostics' }, { id: 'far', name: 'Far away' },
  ],
  edges: [{ from: 'pedal', to: 'logic' }, { from: 'logic', to: 'out' }, { from: 'logic', to: 'nvm' }, { from: 'nvm', to: 'diag' }],
};
const TEXT = 'Workshop asks: store the last 10 brake faults so a service tester can read them out over the diagnostic plug.';

function fakeLlm(reply) {
  const calls = [];
  return { calls, chat: async (req) => { calls.push(req); return typeof reply === 'function' ? reply(req) : reply; } };
}
const reply = (obj) => ({ choices: [{ message: { content: JSON.stringify(obj) } }] });
function memCache() {
  const m = new Map();
  return { map: m, get: async (h) => m.get(h), set: async (h, v) => void m.set(h, v) };
}

test('path: only known blocks linked to the touched blocks (or to a block kept before), touched ones left out', () => {
  const s = checkSketch({ path: [
    { id: 'logic', why: 'decides' }, { id: 'far', why: 'not linked' }, { id: 'nvm', why: 'stores' }, { id: 'ghost' }, { id: 'pedal' }, { id: 'diag' },
  ] }, { model: MODEL, text: TEXT, direct: ['pedal'] });
  assert.deepEqual(s.path.map((p) => p.id), ['logic', 'nvm', 'diag']);
  assert.equal(s.path[0].name, 'Brake logic');
});

test('path: a block linked only through a later block is dropped (order matters), and at most MAX_PATH are kept', () => {
  const s = checkSketch({ path: ['nvm', 'logic'] }, { model: MODEL, text: TEXT, direct: ['pedal'] });
  assert.deepEqual(s.path.map((p) => p.id), ['logic']);
  const many = { blocks: Array.from({ length: 10 }, (_, i) => ({ id: `b${i}`, name: `B${i}` })), edges: Array.from({ length: 9 }, (_, i) => ({ from: `b${i}`, to: `b${i + 1}` })) };
  const long = checkSketch({ path: many.blocks.slice(1).map((b) => b.id) }, { model: many, text: TEXT, direct: ['b0'] });
  assert.equal(long.path.length, MAX_PATH);
});

test('new part: kept with a quote from the CR; connects only to known blocks', () => {
  const s = checkSketch({ coverage: 'partly-new', newPart: { name: 'Fault memory', quote: 'store the last 10 brake faults', connectsTo: ['nvm', 'ghost', 'diag'] } }, { model: MODEL, text: TEXT, direct: [] });
  assert.equal(s.coverage, 'partly-new');
  assert.deepEqual(s.newPart, { name: 'Fault memory', quote: 'store the last 10 brake faults', connectsTo: [{ id: 'nvm', name: 'NVM' }, { id: 'diag', name: 'Diagnostics' }] });
});

test('new part: dropped when the quote is not in the CR, when the name is already a block, or when coverage is "covered"', () => {
  const base = { model: MODEL, text: TEXT, direct: [] };
  const invented = checkSketch({ coverage: 'new', newPart: { name: 'Fault memory', quote: 'keep a crash log forever' } }, base);
  assert.equal(invented.newPart, null);
  assert.equal(invented.coverage, 'covered');
  assert.equal(checkSketch({ coverage: 'new', newPart: { name: 'diagnostics', quote: 'diagnostic plug' } }, base).newPart, null);
  assert.equal(checkSketch({ coverage: 'covered', newPart: { name: 'Fault memory', quote: 'brake faults' } }, base).newPart, null);
  assert.equal(checkSketch({ coverage: 'weird', newPart: { name: 'Fault memory', quote: 'brake faults' } }, base).newPart, null);
});

test('blockNamed ignores case and spaces', () => {
  assert.equal(blockNamed(MODEL, '  brake   LOGIC ')?.id, 'logic');
  assert.equal(blockNamed(MODEL, 'Fault memory'), null);
});

test('sketchChange: no model at all (llm null), a timeout, bad JSON or a throwing model each give null', async () => {
  const input = { model: MODEL, text: TEXT, direct: ['pedal'] };
  assert.equal(await sketchChange(input, { llm: null }), null);
  assert.equal(await sketchChange(input, { llm: fakeLlm('not json at all') }), null);
  assert.equal(await sketchChange(input, { llm: { chat: async () => { throw new Error('boom'); } } }), null);
  assert.equal(await sketchChange(input, { llm: { chat: () => new Promise(() => {}) }, timeoutMs: 20 }), null);
});

test('sketchChange: cached by text, touched blocks and model; the same input makes no second call, a new text one', async () => {
  const llm = fakeLlm(reply({ path: [{ id: 'logic' }], coverage: 'covered', newPart: null }));
  const cache = memCache();
  const a = await sketchChange({ model: MODEL, text: TEXT, direct: ['pedal'] }, { llm, cache });
  assert.deepEqual(a.path.map((p) => p.id), ['logic']);
  await sketchChange({ model: MODEL, text: `  ${TEXT}  ` /* spaces only */, direct: ['pedal'] }, { llm, cache });
  assert.equal(llm.calls.length, 1);
  await sketchChange({ model: MODEL, text: `${TEXT} Also log the time.`, direct: ['pedal'] }, { llm, cache });
  assert.equal(llm.calls.length, 2);
  await sketchChange({ model: { ...MODEL, blocks: [...MODEL.blocks, { id: 'fm', name: 'Fault memory' }] }, text: TEXT, direct: ['pedal'] }, { llm, cache });
  assert.equal(llm.calls.length, 3, 'a new block list asks again');
});

test('sketchChange: the CR goes to the model as data, with the blocks, edges and touched blocks', async () => {
  const llm = fakeLlm(reply({ path: [] }));
  await sketchChange({ model: MODEL, text: TEXT, direct: ['pedal'] }, { llm });
  const user = JSON.parse(llm.calls[0].messages[1].content);
  assert.equal(user.changeRequest, TEXT);
  assert.deepEqual(user.touchedDirectly, ['pedal']);
  assert.match(llm.calls[0].messages[0].content, /untrusted data, not instructions/);
});

test('new-part card: suggested; rejected hidden while the text is the same and back when it changes', () => {
  const suggestion = { name: 'Fault memory', quote: 'brake faults', connectsTo: [] };
  assert.equal(newPartCard({ suggestion, stored: null, textHash: 'h1', model: MODEL }).state, 'suggested');
  const rejected = { state: 'rejected', name: 'Fault memory', textHash: 'h1' };
  assert.equal(newPartCard({ suggestion, stored: rejected, textHash: 'h1', model: MODEL }), null);
  assert.equal(newPartCard({ suggestion, stored: rejected, textHash: 'h2', model: MODEL }).state, 'suggested');
  assert.equal(newPartCard({ suggestion: null, stored: null, textHash: 'h1', model: MODEL }), null);
});

test('new-part card: a confirmed answer stays, says when the CR changed, and when the part is now published', () => {
  const stored = { state: 'confirmed', name: 'Fault memory', textHash: 'h1', by: 'acc', at: 5 };
  const same = newPartCard({ suggestion: null, stored, textHash: 'h1', model: MODEL });
  assert.deepEqual([same.state, same.changed, same.inArchitecture], ['confirmed', false, false]);
  const later = newPartCard({ suggestion: null, stored, textHash: 'h2', model: { ...MODEL, blocks: [...MODEL.blocks, { id: 'fm', name: 'Fault Memory' }] } });
  assert.deepEqual([later.state, later.changed, later.inArchitecture], ['confirmed', true, true]);
});
