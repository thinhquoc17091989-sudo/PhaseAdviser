import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FORGE_MODELS, chatWithModel, replyText, resetModelChoice } from '../src/llm-client.js';
import { askJson, mapImpactWithFallback } from '../src/impact-mapper.js';

const reply = (content) => ({ choices: [{ finish_reason: 'end_turn', message: { role: 'assistant', content } }] });

test('a reply is read as text whether its content is a string or a list of text parts (as Forge LLM sends it)', () => {
  assert.equal(replyText(reply('{"a":1}')), '{"a":1}');
  assert.equal(replyText(reply([{ type: 'text', text: '{"a":' }, { type: 'text', text: '1}' }])), '{"a":1}');
  assert.equal(replyText('plain'), 'plain');
  assert.equal(replyText(reply(null)), '');
});

test('without a model list, the known models are tried in order and the one that answered is used next time', async () => {
  resetModelChoice();
  const tried = [];
  const client = { chat: async ({ model }) => { tried.push(model); if (model !== FORGE_MODELS[2]) throw new Error(`unknown model ${model}`); return reply('ok'); } };
  assert.equal(replyText(await chatWithModel(client, { messages: [] })), 'ok');
  assert.deepEqual(tried, FORGE_MODELS.slice(0, 3));
  tried.length = 0;
  await chatWithModel(client, { messages: [] });
  assert.deepEqual(tried, [FORGE_MODELS[2]]);
  resetModelChoice();
});

test('when no model answers, one warning names them and the error is thrown for the caller to handle', async () => {
  resetModelChoice();
  const warned = [];
  const was = console.warn;
  console.warn = (m) => warned.push(m);
  try {
    await assert.rejects(chatWithModel({ chat: async () => { throw new Error('no LLM here'); } }, { messages: [] }), /no LLM here/);
  } finally { console.warn = was; }
  assert.equal(warned.length, 1);
  assert.match(warned[0], /no model answered .*claude-haiku-4-5.*no LLM here/);
});

test('the impact AI and askJson read a Forge-style reply made of text parts', async () => {
  resetModelChoice();
  const model = { blocks: [{ id: 'output', name: 'Output stage', requirements: [{ id: 'R2', text: 'Switches the brake light.' }] }], edges: [] };
  const parts = (obj) => reply([{ type: 'text', text: JSON.stringify(obj) }]);
  const llm = { chat: async () => parts({ blocks: [{ id: 'output', quote: 'brake light', confidence: 'medium' }] }) };
  const out = await mapImpactWithFallback({ model, summary: 'Flash the brake light on emergency braking' }, { llm });
  assert.deepEqual(out.direct.map((d) => d.id), ['output']);
  assert.deepEqual(await askJson({ system: 's', user: 'u' }, { llm: { chat: async () => parts({ ok: true }) } }), { ok: true });
  resetModelChoice();
});
