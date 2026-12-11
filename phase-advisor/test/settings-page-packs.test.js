import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSettingsResolvers } from '../src/settings-resolvers.js';
import { createSettingsStore } from '../src/settings.js';
import { CORE_PACKS, registerCheck } from '../src/rule-engine.js';

// @doppel:begin block=settings-page req=R15,R23,R25,R51 design=codegeist-phase-advisor/evidence

registerCheck('settingsPagePacksTestCheck', () => []);

function setup() {
  const data = new Map();
  const kvs = { get: async (k) => data.get(k), set: async (k, v) => void data.set(k, v) };
  return { data, resolvers: createSettingsResolvers({ settingsStore: createSettingsStore({ kvs }), kvs }) };
}

const req = (payload) => ({ context: { extension: { project: { key: 'ABC' } } }, payload });
const rule = (over = {}) => ({
  id: 'C-1', pack: 'mine', title: 't', check: 'settingsPagePacksTestCheck', params: {}, needs: [], tags: ['S'],
  severity: 'low', focus: '{block} changes.', checks: ['Check {block}.'], ...over,
});
const customPack = (over = {}) => ({ pack: 'mine', on: true, rules: [rule()], ...over });

// @doppel:req R51 -- core packs are shown always on, security is off by default (R51.1, R51.2)
test('getPackSettings lists the core packs and has security off by default', async () => {
  const { resolvers } = setup();
  const r = await resolvers.getPackSettings(req({}));
  assert.equal(r.ok, true);
  assert.deepEqual(r.corePacks, CORE_PACKS);
  assert.equal(r.packs.security, false);
  assert.deepEqual(r.packs.custom, []);
});

// @doppel:req R51 -- the security switch and a custom pack are saved and read back (R51.2, R51.3)
test('savePackSettings stores the security switch and a custom pack', async () => {
  const { resolvers } = setup();
  const saved = await resolvers.savePackSettings(req({ packs: { security: true, custom: [customPack()] } }));
  assert.equal(saved.ok, true);
  const r = await resolvers.getPackSettings(req({}));
  assert.equal(r.packs.security, true);
  assert.equal(r.packs.custom[0].pack, 'mine');
});

// @doppel:req R51 -- an invalid custom pack is refused naming its first invalid field, and nothing is stored (R51.4)
test('savePackSettings rejects an invalid custom pack and stores nothing', async () => {
  const { data, resolvers } = setup();
  const r = await resolvers.savePackSettings(req({ packs: { security: true, custom: [customPack({ rules: [rule({ severity: 'huge' })] })] } }));
  assert.equal(r.ok, false);
  assert.match(r.error, /custom\[0\]: rules\[0\]: severity/);
  assert.equal(data.size, 0);
  assert.equal((await resolvers.savePackSettings(req({ packs: 'x' }))).ok, false);
});

// @doppel:end block=settings-page
