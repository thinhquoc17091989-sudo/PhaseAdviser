import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSettingsResolvers } from '../src/settings-resolvers.js';
import { createProfileStore } from '../src/profile-store.js';
import { createSettingsStore } from '../src/settings.js';

// @doppel:begin block=settings-page req=R15,R23,R25 design=codegeist-phase-advisor/auto-advice

function fakeKvs(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    get: async (k) => data.get(k),
    set: async (k, v) => void data.set(k, v),
  };
}

// Reads succeed with an empty body; any write method throws, so a Jira write fails the test.
function readOnlyClient() {
  const calls = [];
  const ok = { ok: true, status: 200, json: async () => ({}) };
  return {
    calls,
    jira: async (path, init = {}) => {
      const method = String(init.method ?? 'GET').toUpperCase();
      calls.push(method);
      if (method !== 'GET') throw new Error(`Jira write attempted: ${method} ${path}`);
      return ok;
    },
    confluence: async () => ok,
  };
}

const req = (payload) => ({ context: { extension: { project: { key: 'ABC' } } }, payload });

const goodSetup = () => ({
  style: 'scrum',
  phaseMap: { statuses: { 'In Review': 'review' }, issueTypes: {} },
  specialists: { 'quality-testing': true },
  strictness: 'moderate',
});

function setup() {
  const kvs = fakeKvs();
  const client = readOnlyClient();
  const resolvers = createSettingsResolvers({
    client,
    kvs,
    profileStore: createProfileStore({ kvs }),
    settingsStore: createSettingsStore({ kvs }),
    now: () => 1700000000000,
  });
  return { kvs, client, resolvers };
}

// @doppel:req R23 -- first install returns a pre-filled SetupView with the prompt (R23.1)
test('first install: getSetupView returns a pre-filled SetupView that requires setup', async () => {
  const { resolvers } = setup();
  const r = await resolvers.getSetupView(req({}));
  assert.equal(r.ok, true);
  assert.equal(r.projectKey, 'ABC');
  const v = r.view;
  assert.ok(v.detected && typeof v.detected.style === 'string');
  assert.ok(v.suggestedPhaseMap && v.suggestedPhaseMap.statuses && v.suggestedPhaseMap.issueTypes);
  assert.ok(Array.isArray(v.suggestedSpecialists));
  assert.ok(['soft', 'moderate', 'strict'].includes(v.suggestedStrictness));
  assert.equal(v.setupRequired, true);
  assert.equal(typeof v.setupPrompt, 'string');
});

// @doppel:req R23 -- saving stores the admin override and hides the prompt (R23.3, R23.6)
test('saveSetup stores the override as admin and the next SetupView hides the prompt', async () => {
  const { kvs, resolvers } = setup();
  const saved = await resolvers.saveSetup(req({ setup: goodSetup() }));
  assert.equal(saved.ok, true);
  assert.equal(saved.setup.source, 'admin');
  assert.equal(saved.setup.completed, true);
  assert.equal(saved.setup.completedAt, 1700000000000);
  assert.deepEqual(saved.warnings, []);
  assert.equal(kvs.data.get('setup:ABC').style, 'scrum');

  const after = await resolvers.getSetupView(req({}));
  assert.equal(after.ok, true);
  assert.equal(after.view.setupRequired, false);
  assert.equal(after.view.setupPrompt, null);
  assert.equal(after.view.effective.style.value, 'scrum');
  assert.equal(after.view.effective.phaseMap.statuses['In Review'], 'review');
});

// @doppel:req R23 -- a malformed save is rejected and nothing is stored (R23.3)
test('saveSetup rejects malformed input and stores nothing', async () => {
  const { kvs, resolvers } = setup();
  const bad = [
    undefined,
    'text',
    { ...goodSetup(), style: 'waterfall' },
    { ...goodSetup(), strictness: 'harsh' },
    { ...goodSetup(), phaseMap: { statuses: { X: 'nonsense' }, issueTypes: {} } },
    { ...goodSetup(), specialists: { 'no-such-specialist': true } },
    { ...goodSetup(), specialists: { 'quality-testing': 'yes' } },
  ];
  for (const setup of bad) {
    const r = await resolvers.saveSetup(req({ setup }));
    assert.equal(r.ok, false);
    assert.equal(typeof r.error, 'string');
  }
  assert.equal(kvs.data.has('setup:ABC'), false);
  assert.equal((await resolvers.saveSetup({ payload: { setup: goodSetup() } })).ok, false);
});

// @doppel:req R15 -- the settings resolvers never write to Jira (R15.14)
test('no Jira write happens while reading, refreshing or saving', async () => {
  const { client, resolvers } = setup();
  await resolvers.getSetupView(req({ refresh: true }));
  await resolvers.saveSetup(req({ setup: goodSetup() }));
  await resolvers.saveSetup(req({ setup: { style: 'bogus' } }));
  await resolvers.getSettings(req({}));
  const s = await resolvers.saveSettings(req({ settings: { enabled: true, mode: 'dry-run' } }));
  assert.equal(s.ok, true);
  assert.ok(client.calls.length > 0, 'the scan read Jira');
  assert.ok(client.calls.every((m) => m === 'GET'));
});

// @doppel:end block=settings-page
