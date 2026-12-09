// Manifest smoke tests (task 17.2). Requirements 6.1, 7.1, 5.3.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const manifest = parse(
  readFileSync(fileURLToPath(new URL('../manifest.yml', import.meta.url)), 'utf8'),
);
const mods = manifest.modules;
const fnKeys = new Set(mods.function.map((f) => f.key));

const READ_ONLY_ACTIONS = [
  'get-issue-context',
  'find-similar-issues',
  'search-knowledge',
  'get-process-profile',
  'get-panel-report',
];

const ALLOWED_SCOPES = [
  'read:jira-work',
  'write:jira-work',
  'read:confluence-content.summary',
  'search:confluence',
  'storage:app',
  'read:sprint:jira-software',
  'read:board-scope:jira-software',
  'read:workflow:jira',
  'read:status:jira',
  'read:graph:issue:jira',
  'read:graph:page:confluence',
];

test('declares the expected module types', () => {
  for (const type of [
    'trigger',
    'scheduledTrigger',
    'consumer',
    'llm',
    'jira:projectSettingsPage',
    'rovo:agent',
    'rovo:skill',
    'rovo:mcp',
    'action',
    'function',
  ]) {
    assert.ok(Array.isArray(mods[type]) && mods[type].length > 0, `missing module ${type}`);
  }
});

test('issue-updated trigger ignores the app\'s own changes', () => {
  const t = mods.trigger.find((x) => x.events.includes('avi:jira:updated:issue'));
  assert.ok(t);
  assert.equal(t.filter.ignoreSelf, true);
});

test('sprint start and close events are subscribed', () => {
  const events = mods.trigger.flatMap((t) => t.events);
  assert.ok(events.includes('avi:jira-software:started:sprint'));
  assert.ok(events.includes('avi:jira-software:closed:sprint'));
});

test('has two scheduled triggers: day and week', () => {
  assert.deepEqual(mods.scheduledTrigger.map((s) => s.interval).sort(), ['day', 'week']);
});

test('has the analysis queue consumer', () => {
  assert.equal(mods.consumer.length, 1);
  assert.equal(mods.consumer[0].queue, 'analysis-queue');
});

test('every module function reference resolves to a declared function', () => {
  const refs = [
    ...mods.trigger,
    ...mods.scheduledTrigger,
    ...mods.consumer,
    ...mods.action,
  ].map((m) => m.function);
  refs.push(mods['jira:projectSettingsPage'][0].resolver.function);
  for (const r of refs) assert.ok(fnKeys.has(r), `unknown function ${r}`);
});

test('rovo:mcp exposes only the five read-only actions', () => {
  assert.equal(mods['rovo:mcp'].length, 1);
  assert.deepEqual([...mods['rovo:mcp'][0].tools].sort(), [...READ_ONLY_ACTIONS].sort());
  const actionKeys = mods.action.map((a) => a.key);
  for (const t of mods['rovo:mcp'][0].tools) assert.ok(actionKeys.includes(t));
  for (const a of mods.action) assert.equal(a.actionVerb, 'GET');
});

test('scopes are limited to the listed set', () => {
  const scopes = manifest.permissions.scopes;
  assert.equal(new Set(scopes).size, scopes.length, 'duplicate scopes');
  assert.deepEqual([...scopes].sort(), [...ALLOWED_SCOPES].sort());
});
