import test from 'node:test';
import assert from 'node:assert/strict';
import { createRunLedger, MAX_ATTEMPTS } from '../src/ledger.js';
import { createSettingsStore, DEFAULT_PROJECT_SETTINGS, DEFAULT_SITE_SETTINGS } from '../src/settings.js';

// @doppel:begin block=run-ledger req=R15 design=codegeist-phase-advisor/auto-advice

const memKvs = (extra = {}) => {
  const m = new Map();
  return { m, get: async (k) => m.get(k), set: async (k, v) => { m.set(k, structuredClone(v)); }, ...extra };
};

// @doppel:req R15 -- set-if-absent claim: concurrent claims of one key give exactly one winner
test('concurrent claims of one transition key yield one winner', async () => {
  const l = createRunLedger({ kvs: memKvs() });
  const r = await Promise.all([1, 2, 3, 4].map(() => l.claim('t1', 'P-1', 1)));
  assert.equal(r.filter((x) => x.claimed).length, 1);
});

test('a native setIfAbsent is used when the client has one', async () => {
  const k = memKvs({ setIfAbsent: async (key, v) => { if (k.m.has(key)) return false; k.m.set(key, v); return true; } });
  const l = createRunLedger({ kvs: k });
  assert.equal((await l.claim('t', 'P-1')).claimed, true);
  assert.equal((await l.claim('t', 'P-1')).claimed, false);
});

// @doppel:req R15 -- a failed run is retried up to 3 attempts, then no more
test('failed runs can be claimed again up to three attempts', async () => {
  const l = createRunLedger({ kvs: memKvs() });
  for (let i = 1; i <= MAX_ATTEMPTS; i++) {
    const c = await l.claim('t', 'P-1', i);
    assert.equal(c.claimed, true);
    assert.equal(c.record.attempts, i);
    await l.markFailed('t', 'jira write failed', i);
  }
  assert.equal(await l.canRetry('t'), false);
  assert.equal((await l.claim('t', 'P-1')).claimed, false);
});

test('running and posted runs are not claimable', async () => {
  const l = createRunLedger({ kvs: memKvs() });
  await l.claim('t', 'P-1');
  await l.setStatus('t', 'running');
  assert.equal((await l.claim('t', 'P-1')).claimed, false);
  await l.setStatus('t', 'posted');
  assert.equal((await l.claim('t', 'P-1')).claimed, false);
});

// @doppel:req R15 -- failure stores no fingerprint
test('markFailed clears the fingerprint', async () => {
  const l = createRunLedger({ kvs: memKvs() });
  await l.claim('t', 'P-1');
  await l.markFailed('t', 'x');
  assert.equal((await l.getRun('t')).fingerprint, null);
  assert.equal((await l.getRun('t')).reason, 'x');
});

// @doppel:req R15 -- checkpoint survives for a retry
test('checkpoint is stored and read back', async () => {
  const l = createRunLedger({ kvs: memKvs() });
  await l.claim('t', 'P-1');
  const cp = { round: 0, findingSets: [{ a: 1 }] };
  await l.saveCheckpoint('t', cp);
  assert.deepEqual(await l.getCheckpoint('t'), cp);
});

test('post record per issue and phase, and hourly and daily counters', async () => {
  const l = createRunLedger({ kvs: memKvs() });
  await l.recordPost('P-1', 'design', { commentId: '10', fingerprint: 'f', postedAt: 5 });
  assert.equal((await l.getPost('P-1', 'design')).commentId, '10');
  assert.equal(await l.getPost('P-1', 'test'), null);
  const t = Date.UTC(2026, 0, 1, 10, 5);
  await Promise.all([l.incrementPosts('P', t), l.incrementPosts('P', t + 1000)]);
  await l.incrementPosts('P', t + 3600_000);
  assert.deepEqual(await l.getCounters('P', t), { hour: 2, day: 3 });
  assert.deepEqual(await l.getCounters('Q', t), { hour: 0, day: 3 });
});

// @doppel:end block=run-ledger

// @doppel:begin block=settings-store req=R15,R16,R25 design=codegeist-phase-advisor/auto-advice

// @doppel:req R15,R16,R25 -- defaults
test('absent settings give the defaults', async () => {
  const s = createSettingsStore({ kvs: memKvs() });
  const p = await s.getProjectSettings('P');
  assert.deepEqual(p, DEFAULT_PROJECT_SETTINGS);
  assert.equal(p.evidenceScope, 'project');
  assert.equal(p.cooldownMinutes, 30);
  assert.equal(p.maxPostsPerHour, 20);
  assert.deepEqual(await s.getSiteSettings(), DEFAULT_SITE_SETTINGS);
  assert.equal(DEFAULT_SITE_SETTINGS.maxPostsPerDay, 100);
  assert.equal(DEFAULT_SITE_SETTINGS.scanBatchLimit, 25);
});

test('save round-trips and rejects malformed values; malformed stored value gives defaults', async () => {
  const k = memKvs();
  const s = createSettingsStore({ kvs: k });
  await s.saveProjectSettings('P', { mode: 'dry-run', agingThresholds: { 3: 48 } });
  assert.equal((await s.getProjectSettings('P')).mode, 'dry-run');
  assert.equal(await s.getAgingThreshold('P', '3'), 48);
  assert.equal(await s.getAgingThreshold('P', '4'), undefined);
  await assert.rejects(s.saveProjectSettings('P', { mode: 'loud' }));
  await assert.rejects(s.saveProjectSettings('P', { agingThresholds: { 3: -1 } }));
  k.m.set('project-settings:Z', { mode: 'loud' });
  assert.deepEqual(await s.getProjectSettings('Z'), DEFAULT_PROJECT_SETTINGS);
});

// @doppel:req R15 -- the site switch is checked first
test('site kill switch wins over project settings', async () => {
  const s = createSettingsStore({ kvs: memKvs() });
  assert.deepEqual(await s.isAutoAdviceOn('P'), { on: true, mode: 'post', reason: null });
  await s.saveProjectSettings('P', { enabled: false });
  assert.equal((await s.isAutoAdviceOn('P')).reason, 'opted-out');
  await s.saveSiteSettings({ autoAdviceEnabled: false });
  assert.equal((await s.isAutoAdviceOn('P')).reason, 'site-disabled');
});

// @doppel:end block=settings-store
