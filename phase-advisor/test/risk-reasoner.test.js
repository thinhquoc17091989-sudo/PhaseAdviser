import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reasonRisks } from '../src/risk-reasoner.js';

// @doppel:begin block=risk-reasoner req=R41,R45 design=codegeist-phase-advisor/evidence/analysis

const model = {
  blocks: [
    { id: 'a', name: 'A', requirements: [{ id: 'R1' }] },
    { id: 'b', name: 'B', requirements: [] },
  ],
  edges: [{ from: 'a', to: 'b', verb: 'calls' }],
};
const ruleRisks = [{ id: 'r1:a', pack: 'core', rule: 'r1', tags: [], severity: 'low', blocks: ['a'], edges: [], facts: [], focus: 'x', checks: [] }];
const cr = { summary: 'Change A timeout', description: 'plain text' };
const base = { model, risks: ruleRisks, cr, enabled: true, issueKey: 'K-1', pageId: 'p', version: 1 };

const llmRisk = (over = {}) => ({
  rule: 'extra', severity: 'medium', blocks: ['a'], edges: [], focus: 'look',
  facts: [{ text: 'a is touched', source: { kind: 'model', element: 'a' } }],
  ...over,
});

function fakeLlm(risks) {
  const calls = [];
  return {
    calls,
    list: async () => ['claude-3-5-haiku'],
    chat: async (req) => {
      calls.push(req);
      return { choices: [{ message: { content: JSON.stringify({ risks }) } }] };
    },
  };
}

// @doppel:req R41 -- an LLM risk citing an unknown element is dropped; a valid one is added
test('drops an LLM risk citing an unknown block, edge or fact source; keeps valid ones', async () => {
  const llm = fakeLlm([
    llmRisk({ rule: 'bad-block', blocks: ['zzz'] }),
    llmRisk({ rule: 'bad-edge', blocks: [], edges: [{ from: 'b', to: 'a' }] }),
    llmRisk({ rule: 'bad-fact', facts: [{ text: 'x', source: { kind: 'model', element: 'nope' } }] }),
    llmRisk({ rule: 'bad-quote', facts: [{ text: 'not in the CR', source: { kind: 'cr', field: 'summary' } }] }),
    llmRisk({ rule: 'good' }),
  ]);
  const out = await reasonRisks(base, { llm });
  assert.equal(out[0], ruleRisks[0]);
  assert.deepEqual(out.slice(1).map((r) => r.rule), ['good']);
  assert.equal(llm.calls.length, 1);
});

// @doppel:req R41 -- a verbatim CR quote is an acceptable citation
test('keeps an LLM risk that quotes the CR verbatim', async () => {
  const llm = fakeLlm([llmRisk({ facts: [{ text: 'Change A timeout', source: { kind: 'cr', field: 'summary' } }] })]);
  const out = await reasonRisks(base, { llm });
  assert.equal(out.length, 2);
  assert.equal(out[1].facts[0].source.field, 'summary');
});

// @doppel:req R41 -- without an LLM the rule risks pass through unchanged
test('returns the rule risks unchanged when the LLM is absent or fails', async () => {
  const failing = { chat: async () => { throw new Error('no llm'); } };
  assert.deepEqual(await reasonRisks(base, { llm: failing }), ruleRisks);
  const garbage = { chat: async () => 'not json' };
  assert.deepEqual(await reasonRisks(base, { llm: garbage }), ruleRisks);
});

// @doppel:req R41 -- the layer is off by default and never calls the LLM then
test('is off by default: no LLM call and rule risks returned as is', async () => {
  const llm = fakeLlm([llmRisk()]);
  const { enabled, ...rest } = base;
  assert.equal(await reasonRisks(rest, { llm }), ruleRisks);
  assert.equal(await reasonRisks({ ...base, enabled: false }, { llm }), ruleRisks);
  assert.equal(llm.calls.length, 0);
});

// @doppel:req R41 -- a slow LLM leaves the rule risks unchanged
test('returns the rule risks when the LLM exceeds the timeout', async () => {
  const slow = { chat: () => new Promise(() => {}) };
  const out = await reasonRisks(base, { llm: slow, timeoutMs: 20 });
  assert.equal(out, ruleRisks);
});

// @doppel:req R45 -- an LLM risk id is <pack>:<rule>:<cited element ids, sorted>, independent of the order the LLM gives
test('builds the LLM risk id from pack, rule and the sorted cited elements', async () => {
  const out = await reasonRisks(base, { llm: fakeLlm([llmRisk({ blocks: ['b', 'a'] })]) });
  assert.equal(out[1].id, 'llm:extra:a,b');
  const again = await reasonRisks(base, { llm: fakeLlm([llmRisk({ blocks: ['a', 'b'] })]) });
  assert.equal(again[1].id, out[1].id);
});

// @doppel:end block=risk-reasoner
