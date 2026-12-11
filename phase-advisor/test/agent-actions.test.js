import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createAgentActions, loadSpecialistPrompts, AGENT_ACTIONS } from '../src/agent-actions.js';

// @doppel:begin block=advisor-agent req=R1,R2,R3,R9,R11,R18 design=codegeist-phase-advisor
const ok = { ok: true, status: 200 };
const report = { issueKey: 'ABC-1', phase: 'design', panelDepth: 'Partial', findings: [], genericChecks: [] };

// @doppel:req R11,R18 -- the latest report is returned, read-only, after a read as the invoking user
test('get-panel-report returns the stored report and only reads', async () => {
  const calls = [];
  const actions = createAgentActions({
    client: { jira: async (path, init) => { calls.push({ path, init }); return ok; } },
    getLatestReport: async (key) => (key === 'ABC-1' ? report : null),
  });
  const out = await actions.getPanelReport({ issueKey: 'abc-1' });
  assert.deepEqual(out, { issueKey: 'ABC-1', report });
  assert.equal(calls.length, 1);
  assert.ok(!calls[0].init?.method || calls[0].init.method === 'GET');
});

// @doppel:req R11 -- no report is said plainly
test('get-panel-report says so when no report exists, and takes the key from context', async () => {
  const actions = createAgentActions({ client: { jira: async () => ok }, getLatestReport: async () => null });
  const out = await actions.getPanelReport({ context: { jira: { issueKey: 'ABC-2' } } });
  assert.equal(out.report, null);
  assert.match(out.note, /do not invent/);
});

// @doppel:req R18 -- a user who cannot read the issue gets no report
test('get-panel-report refuses when the user cannot read the issue', async () => {
  let asked = false;
  const actions = createAgentActions({
    client: { jira: async () => ({ ok: false, status: 404 }) },
    getLatestReport: async () => { asked = true; return report; },
  });
  await assert.rejects(actions.getPanelReport({ issueKey: 'ABC-1' }), /Cannot read ABC-1/);
  assert.equal(asked, false);
  await assert.rejects(actions.getPanelReport({ issueKey: 'nope' }), /valid Jira issue key/);
});

test('the action is registered', () => {
  assert.deepEqual(AGENT_ACTIONS, { 'get-panel-report': 'getPanelReport' });
});

// @doppel:req R2,R3 -- the agent shares the specialist prompts with the unattended run
test('specialist prompts are the shared files, without marker lines', () => {
  const prompts = loadSpecialistPrompts();
  const files = readdirSync(new URL('../src/specialists/', import.meta.url)).filter((f) => f.endsWith('.prompt.md'));
  assert.equal(prompts.length, files.length);
  for (const p of prompts) {
    assert.ok(p.prompt.length > 100);
    assert.doesNotMatch(p.prompt, /@doppel/);
  }
});

// @doppel:req R1,R9,R11,R18 -- skill text: seven phases, labels, no generic-as-fact, no enforcement claim
test('skill and agent prompt carry the required rules', () => {
  const skill = readFileSync(new URL('../skills/phase-advice/SKILL.md', import.meta.url), 'utf8');
  const prompt = readFileSync(new URL('../src/agent-prompt.md', import.meta.url), 'utf8');
  for (const text of [skill, prompt]) {
    for (const phase of ['requirements', 'design', 'implementation', 'test', 'review', 'deliver', 'done']) {
      assert.match(text, new RegExp(phase));
    }
    assert.match(text, /org-specific/);
    assert.match(text, /generic/);
    assert.match(text, /enforces|enforce/);
  }
  assert.match(skill, /get-panel-report/);
  assert.match(skill, /setup prompt/);
  assert.match(skill, /Never state a generic check as a fact/);
});

// @doppel:req R47 -- the agent explains CR risks from get-cr-risks, STRIDE only for security, advice only
test('skill and agent prompt explain get-cr-risks results as advice', () => {
  const skill = readFileSync(new URL('../skills/phase-advice/SKILL.md', import.meta.url), 'utf8');
  const prompt = readFileSync(new URL('../src/agent-prompt.md', import.meta.url), 'utf8');
  for (const text of [skill, prompt]) {
    assert.match(text, /get-cr-risks/);
    assert.match(text, /touched blocks/);
    assert.match(text, /pack, rule, tags, citations and checks/);
    assert.match(text, /STRIDE only for/i);
    assert.match(text, /never (claim|say)[^.]*(enforce|compliance)/i);
  }
});

// @doppel:req R53 -- with insufficient input the agent asks for blocks and the kind of change and never guesses
test('skill and agent prompt ask for blocks and the kind of change and never guess', () => {
  const skill = readFileSync(new URL('../skills/phase-advice/SKILL.md', import.meta.url), 'utf8');
  const prompt = readFileSync(new URL('../src/agent-prompt.md', import.meta.url), 'utf8');
  for (const text of [skill, prompt]) {
    assert.match(text, /insufficient/);
    assert.match(text, /Not enough to judge impact/);
    assert.match(text, /blocks the change touches and the kind of change/);
    assert.match(text, /behaviour, data, interface or UI/);
    assert.match(text, /Never guess/);
  }
});
// @doppel:end block=advisor-agent
