// Manifest smoke tests (tasks 17.2, 39.2). Requirements 49.1, 49.2, 47.1, 47.2.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const manifest = parse(readFileSync(here('../manifest.yml'), 'utf8'));
const mods = manifest.modules;
const fnKeys = new Set(mods.function.map((f) => f.key));

const MCP_TOOLS = [
  'get-issue-context',
  'find-similar-issues',
  'search-knowledge',
  'get-process-profile',
  'get-panel-report',
  'get-cr-risks',
  'analyze_change_request',
  'explain-risk',
  'get-architecture-part',
  'find-lessons',
  'get-knowledge-sources',
];

const ALLOWED_SCOPES = [
  'read:jira-work',
  'read:page:confluence',
  'search:confluence',
  'storage:app',
  // lessons learnt: a person saves a lesson as a Confluence page (docs/ai-strategy.html section 8)
  'read:space:confluence',
  'write:page:confluence',
  'read:label:confluence',
  'write:label:confluence',
];

test('declares the expected module types', () => {
  for (const type of [
    'trigger',
    'llm',
    'jira:projectSettingsPage',
    'jira:issuePanel',
    'jira:issueViewBackgroundScript',
    'rovo:agent',
    'rovo:skill',
    'rovo:mcp',
    'action',
    'function',
  ]) {
    assert.ok(Array.isArray(mods[type]) && mods[type].length > 0, `missing module ${type}`);
  }
});

test('deferred entries are not declared: sprint and scheduled triggers, queue consumer', () => {
  assert.equal(mods.scheduledTrigger, undefined);
  assert.equal(mods.consumer, undefined);
  const events = mods.trigger.flatMap((t) => t.events);
  assert.deepEqual(events, ['avi:jira:updated:issue']);
});

test("issue-updated trigger ignores the app's own changes", () => {
  const t = mods.trigger.find((x) => x.events.includes('avi:jira:updated:issue'));
  assert.ok(t);
  assert.equal(t.filter.ignoreSelf, true);
});

test('every module function reference resolves to a declared function', () => {
  const refs = [
    ...mods.trigger,
    ...mods.action,
    ...mods['jira:projectSettingsPage'],
    ...mods['jira:issuePanel'],
    ...mods['jira:issueViewBackgroundScript'],
  ].map((m) => m.function ?? m.resolver.function);
  for (const r of refs) assert.ok(fnKeys.has(r), `unknown function ${r}`);
});

test('every handler exists as an export of its source file', () => {
  for (const f of mods.function) {
    const [file, name] = f.handler.split('.');
    const path = here(`../src/${file}.js`);
    assert.ok(existsSync(path), `missing file src/${file}.js for ${f.key}`);
    const src = readFileSync(path, 'utf8');
    const re = new RegExp(`export\\s+(const|let|async\\s+function|function)\\s+${name}\\b`);
    assert.ok(re.test(src), `src/${file}.js does not export ${name} (${f.key})`);
  }
});

test('resources point at existing files', () => {
  for (const r of manifest.resources) {
    assert.ok(existsSync(here(`../${r.path}`)), `missing resource path ${r.path}`);
  }
  const keys = new Set(manifest.resources.map((r) => r.key));
  for (const m of [
    ...mods['jira:projectSettingsPage'],
    ...mods['jira:issuePanel'],
    ...mods['jira:issueViewBackgroundScript'],
  ]) {
    assert.ok(keys.has(m.resource), `unknown resource ${m.resource}`);
  }
});

test('rovo:mcp exposes only read-only actions, including analyze_change_request', () => {
  assert.equal(mods['rovo:mcp'].length, 1);
  assert.deepEqual([...mods['rovo:mcp'][0].tools].sort(), [...MCP_TOOLS].sort());
  const actionKeys = mods.action.map((a) => a.key);
  for (const t of mods['rovo:mcp'][0].tools) assert.ok(actionKeys.includes(t), `no action ${t}`);
  for (const a of mods.action) assert.equal(a.actionVerb, 'GET');
});

// The panel's "Ask Phase Advisor" opens this agent by key; the skill can call the expert actions.
test('the Rovo agent key matches the panel and its skill has the expert actions', async () => {
  assert.equal(mods['rovo:agent'][0].key, 'phase-advisor-agent');
  assert.equal(mods['rovo:agent'][0].name, 'Phase Advisor');
  const tools = mods['rovo:skill'][0].dependencies.tools;
  for (const t of ['explain-risk', 'get-architecture-part', 'find-lessons', 'get-knowledge-sources']) assert.ok(tools.includes(t), `skill misses ${t}`);
  const skill = readFileSync(here('../skills/phase-advice/SKILL.md'), 'utf8');
  for (const t of tools) assert.match(skill, new RegExp(`allowed-tools:.*\\b${t}\\b`));
});

test('app.rovo has tag phaseadv and short description and keywords', () => {
  const rovo = manifest.app.rovo;
  assert.equal(rovo.tag, 'phaseadv');
  assert.ok(rovo.description.length <= 50, 'description over 50 characters');
  assert.ok(rovo.keywords.length > 0);
  for (const k of rovo.keywords) assert.ok(k.length <= 50, `keyword over 50 characters: ${k}`);
});

test('scopes are limited to the listed set; the only writes are Confluence lesson pages, nothing in Jira', () => {
  const scopes = manifest.permissions.scopes;
  assert.equal(new Set(scopes).size, scopes.length, 'duplicate scopes');
  assert.deepEqual([...scopes].sort(), [...ALLOWED_SCOPES].sort());
  assert.deepEqual(scopes.filter((s) => s.startsWith('write:')).sort(), ['write:label:confluence', 'write:page:confluence']);
  assert.ok(!scopes.includes('write:jira-work'));
});
