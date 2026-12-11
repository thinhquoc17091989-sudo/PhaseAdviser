import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSettingsStore, settingsKey, validatePackSettings } from '../src/settings.js';
import { registerCheck } from '../src/rule-engine.js';

// @doppel:begin block=settings-store req=R15,R16,R25,R51 design=codegeist-phase-advisor/auto-advice

registerCheck('settingsPacksTestCheck', () => []);

function fakeKvs(initial = {}) {
  const data = new Map(Object.entries(initial));
  return { data, get: async (k) => data.get(k), set: async (k, v) => void data.set(k, v) };
}

const rule = (over = {}) => ({
  id: 'C-1', pack: 'mine', title: 't', check: 'settingsPacksTestCheck', params: {}, needs: [], tags: ['S'],
  severity: 'low', focus: '{block} changes.', checks: ['Check {block}.'], ...over,
});
const customPack = (over = {}) => ({ pack: 'mine', on: true, rules: [rule()], ...over });

// @doppel:req R51 -- security is off and there are no custom packs until the project sets them (R51.2)
test('pack settings default to security off and no custom packs', async () => {
  const store = createSettingsStore({ kvs: fakeKvs() });
  assert.deepEqual(await store.getPackSettings('ABC'), { projectKey: 'ABC', security: false, custom: [] });
});

// @doppel:req R51 -- the security switch toggles on and off and is kept per project (R51.2)
test('security toggles on and off, per project', async () => {
  const store = createSettingsStore({ kvs: fakeKvs() });
  assert.equal((await store.savePackSettings('ABC', { security: true })).security, true);
  assert.equal((await store.getPackSettings('ABC')).security, true);
  assert.equal((await store.getPackSettings('XYZ')).security, false);
  assert.equal((await store.savePackSettings('ABC', { security: false })).security, false);
});

// @doppel:req R51 -- a valid custom pack is stored and can be switched off (R51.3)
test('a valid custom pack is stored and its switch toggles', async () => {
  const store = createSettingsStore({ kvs: fakeKvs() });
  await store.savePackSettings('ABC', { custom: [customPack()] });
  const saved = await store.savePackSettings('ABC', { custom: [customPack({ on: false })] });
  assert.equal(saved.custom.length, 1);
  assert.equal(saved.custom[0].on, false);
});

// @doppel:req R51 -- an invalid custom pack is rejected with its first invalid field and nothing is stored (R51.3)
test('an invalid custom pack is rejected and nothing is stored', async () => {
  const kvs = fakeKvs();
  const store = createSettingsStore({ kvs });
  await assert.rejects(
    store.savePackSettings('ABC', { custom: [customPack({ rules: [rule({ check: 'nope' })] })] }),
    /custom\[0\]: rules\[0\]: unknown check/,
  );
  assert.equal(kvs.data.has(settingsKey('ABC')), false);
  assert.match(validatePackSettings({ custom: [customPack({ pack: 'security' })] }), /reserved/);
});

// @doppel:req R51 -- saving packs keeps the earlier settings fields (R51.3)
test('saving packs keeps the earlier settings fields', async () => {
  const store = createSettingsStore({ kvs: fakeKvs() });
  await store.saveProjectSettings('ABC', { mode: 'dry-run' });
  await store.savePackSettings('ABC', { security: true });
  assert.equal((await store.getProjectSettings('ABC')).mode, 'dry-run');
});

// @doppel:end block=settings-store
