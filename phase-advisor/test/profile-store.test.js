import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProfileStore, isValidSetupState } from '../src/profile-store.js';

// @doppel:begin block=profile-store req=R10,R22,R23 design=codegeist-phase-advisor/evidence

function fakeKvs(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    get: async (k) => data.get(k),
    set: async (k, v) => void data.set(k, v),
  };
}

const goodSetup = () => ({
  completed: true,
  completedAt: 1700000000000,
  style: 'scrum',
  phaseMap: { statuses: { 'In Review': 'review' }, issueTypes: {} },
  specialists: { 'quality-testing': true },
  strictness: 'moderate',
  source: 'admin',
});

// @doppel:req R10 -- admin process profile read
test('admin profile: returns stored value, missing when absent or malformed', async () => {
  const kvs = fakeKvs({ 'profile:admin': { statusMap: {} } });
  const store = createProfileStore({ kvs });
  assert.deepEqual(await store.getAdminProfile(), { value: { statusMap: {} }, missing: false });
  kvs.data.set('profile:admin', 'oops');
  assert.equal((await store.getAdminProfile()).missing, true);
  kvs.data.delete('profile:admin');
  assert.equal((await createProfileStore({ kvs }).getAdminProfile()).missing, true);
});

// @doppel:req R22 -- lifecycle override per project
test('lifecycle override: valid read, malformed ignored and reported missing', async () => {
  const kvs = fakeKvs({
    'lifecycle:ABC': { phaseMap: { statuses: { Foo: 'review' } } },
    'lifecycle:BAD': { phaseMap: { statuses: { Foo: 'nonsense' } } },
  });
  const store = createProfileStore({ kvs });
  assert.equal((await store.getLifecycleOverride('ABC')).missing, false);
  const bad = await store.getLifecycleOverride('BAD');
  assert.equal(bad.missing, true);
  assert.equal(bad.value, null);
  assert.equal((await store.getLifecycleOverride('NONE')).missing, true);
});

// @doppel:req R22 -- style override
test('style override: only known styles are accepted', async () => {
  const kvs = fakeKvs({ 'style:A': 'kanban', 'style:B': 'waterfall' });
  const store = createProfileStore({ kvs });
  assert.deepEqual(await store.getStyleOverride('A'), { value: 'kanban', missing: false });
  assert.equal((await store.getStyleOverride('B')).missing, true);
});

// @doppel:req R23 -- setup state round trip and malformed handling
test('setup state: saved under setup:{projectKey} as admin and read back', async () => {
  const kvs = fakeKvs();
  const store = createProfileStore({ kvs });
  const saved = await store.saveSetupState('ABC', { ...goodSetup(), source: 'other' });
  assert.equal(saved.source, 'admin');
  assert.deepEqual(kvs.data.get('setup:ABC'), saved);
  assert.deepEqual((await store.getSetupState('ABC')).value, saved);
});

test('setup state: malformed values are reported as missing and not saved', async () => {
  const bad = [
    null,
    'x',
    { ...goodSetup(), completed: 'yes' },
    { ...goodSetup(), strictness: 'harsh' },
    { ...goodSetup(), style: 'chaos' },
    { ...goodSetup(), phaseMap: { statuses: { A: 'nope' }, issueTypes: {} } },
    { ...goodSetup(), specialists: { a: 'on' } },
  ];
  assert.equal(isValidSetupState(goodSetup()), true);
  const kvs = fakeKvs();
  const store = createProfileStore({ kvs });
  for (const b of bad) {
    assert.equal(isValidSetupState(b), false);
    kvs.data.set('setup:X', b);
    assert.equal((await store.getSetupState('X')).missing, true);
  }
  await assert.rejects(store.saveSetupState('X', { ...goodSetup(), strictness: 'harsh' }));
});

test('a failing kvs read is reported as missing, not thrown', async () => {
  const store = createProfileStore({ kvs: { get: async () => { throw new Error('down'); }, set: async () => {} } });
  const r = await store.getSetupState('ABC');
  assert.equal(r.missing, true);
  assert.match(r.reason, /down/);
});

// @doppel:end block=profile-store
