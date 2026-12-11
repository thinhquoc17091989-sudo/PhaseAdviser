import test from 'node:test';
import assert from 'node:assert/strict';
import { createEventIntake, createRunQueue, shouldAnalyse, transitionKey, agingBucket } from '../src/intake.js';
import { createRunLedger } from '../src/ledger.js';
import { createSettingsStore } from '../src/settings.js';

// @doppel:begin block=event-intake req=R12,R15,R17,R25 design=codegeist-phase-advisor/auto-advice

const memKvs = () => {
  const m = new Map();
  return { m, get: async (k) => m.get(k), set: async (k, v) => { m.set(k, structuredClone(v)); } };
};
const json = (body) => ({ ok: true, status: 200, json: async () => body });

function setup({ style = 'scrum', jira, site, project, queue } = {}) {
  const kvs = memKvs();
  const pushed = [];
  const q = queue ?? { push: async (j) => { pushed.push(j); } };
  const settings = createSettingsStore({ kvs });
  const ledger = createRunLedger({ kvs });
  const intake = createEventIntake({
    ledger, settings, kvs, queue: createRunQueue({ queue: q }), now: () => Date.parse('2026-01-10T00:00:00Z'),
    client: { jira: async (p) => jira(p) }, getStyle: async () => style,
  });
  return { kvs, pushed, settings, ledger, intake, ready: async () => {
    if (site) await settings.saveSiteSettings(site);
    if (project) await settings.saveProjectSettings('P', project);
  } };
}

const statusEvent = (over = {}) => ({
  issue: { id: '10', key: 'P-1', fields: { project: { key: 'P' }, labels: [] } },
  changelog: { id: 'c1', items: [{ field: 'status', to: '3' }] },
  ...over,
});

// @doppel:req R12 -- only a status item of a non-self event starts an analysis
test('shouldAnalyse accepts status items and rejects the rest', () => {
  assert.equal(shouldAnalyse(statusEvent()).analyse, true);
  assert.equal(shouldAnalyse(statusEvent({ changelog: { items: [{ field: 'summary' }] } })).analyse, false);
  assert.equal(shouldAnalyse(statusEvent({ selfGenerated: true })).reason, 'self-generated');
  assert.equal(shouldAnalyse(statusEvent(), { labels: ['no-phase-advice'] }).reason, 'label');
  assert.equal(shouldAnalyse(statusEvent(), { projectOn: false }).reason, 'opted-out');
  assert.equal(shouldAnalyse(statusEvent({ changelog: undefined })).readable, false);
});

// @doppel:req R46 -- a user change into a review status is recorded as transition:<issue>; others are not
test('transitions into a review status are recorded, others are not', async () => {
  const s = setup();
  const ev = (toString, extra = {}) => statusEvent({ changelog: { id: 'c1', items: [{ field: 'status', to: '3', toString }] }, ...extra });
  await s.intake.handleStatusChange(ev('In Review'));
  assert.equal((await s.kvs.get('transition:P-1')).toStatus, 'In Review');
  assert.equal((await s.kvs.get('transition:P-1')).transitionKey, '10|3|c1');
  s.kvs.m.delete('transition:P-1');
  await s.intake.handleStatusChange(ev('Code REVIEW', { selfGenerated: true }));
  await s.intake.handleStatusChange(ev('Done'));
  assert.equal(s.kvs.m.has('transition:P-1'), false);
  await s.intake.handleStatusChange(ev('code review'));
  assert.ok(s.kvs.m.has('transition:P-1'));
});

// @doppel:req R15 -- transition key with timestamp fallback
test('transitionKey uses the changelog id, else the timestamp', () => {
  assert.equal(transitionKey('10', '3', 'c1', 99), '10|3|c1');
  assert.equal(transitionKey('10', '3', undefined, 99), '10|3|99');
});

// @doppel:req R12,R15 -- claim then one job with its trigger; a redelivery adds nothing
test('a status change queues one job once', async () => {
  const s = setup();
  await s.intake.handleStatusChange(statusEvent());
  const again = await s.intake.handleStatusChange(statusEvent());
  assert.equal(s.pushed.length, 1);
  assert.equal(s.pushed[0].trigger, 'status');
  assert.equal(s.pushed[0].transitionKey, '10|3|c1');
  assert.equal(again.reason, 'already-claimed');
});

// @doppel:req R15 -- a push failure marks the run failed
test('a queue push failure marks the run failed', async () => {
  const s = setup({ queue: { push: async () => { throw new Error('boom'); } } });
  const r = await s.intake.handleStatusChange(statusEvent());
  assert.equal(r.reason, 'push-failed');
  assert.equal((await s.ledger.getRun('10|3|c1')).status, 'failed');
});

// @doppel:req R15 -- site kill switch first, then project opt-out, then the label
test('kill switch, opt-out and label stop the handler', async () => {
  let s = setup({ site: { autoAdviceEnabled: false } });
  await s.ready();
  assert.equal((await s.intake.handleStatusChange(statusEvent())).reason, 'site-disabled');
  s = setup({ project: { enabled: false } });
  await s.ready();
  assert.equal((await s.intake.handleStatusChange(statusEvent())).reason, 'opted-out');
  s = setup();
  const ev = statusEvent();
  ev.issue.fields.labels = ['no-phase-advice'];
  assert.equal((await s.intake.handleStatusChange(ev)).reason, 'label');
  assert.equal(s.pushed.length, 0);
});

// @doppel:req R12 -- unreadable changelog: read the current status and use the timestamp key
test('an unreadable changelog falls back to the current status', async () => {
  const s = setup({ jira: () => json({ id: '10', fields: { status: { id: '7' }, labels: [], statuscategorychangedate: '2026-01-09T00:00:00Z' } }) });
  await s.intake.handleStatusChange(statusEvent({ changelog: undefined }));
  assert.equal(s.pushed.length, 1);
  assert.equal(s.pushed[0].transitionKey, `10|7|${Date.parse('2026-01-09T00:00:00Z')}`);
});

// @doppel:req R25 -- a style without the sprint trigger queues nothing; one with it queues per sprint issue
test('sprint start queues one job per sprint issue, only when the style has the trigger', async () => {
  const issues = { total: 2, issues: [
    { id: '1', key: 'P-1', fields: { project: { key: 'P' }, labels: [] } },
    { id: '2', key: 'P-2', fields: { project: { key: 'P' }, labels: [] } },
  ] };
  let s = setup({ jira: () => json(issues) });
  const r = await s.intake.handleSprintStart({ sprint: { id: 5 } });
  assert.equal(r.queued, 2);
  assert.deepEqual(s.pushed.map((j) => j.key), ['5|sprint-start|1', '5|sprint-start|2']);
  await s.intake.handleSprintStart({ sprint: { id: 5 } });
  assert.equal(s.pushed.length, 2);
  s = setup({ style: 'vmodel-regulated', jira: () => json(issues) });
  assert.equal((await s.intake.handleSprintClose({ sprint: { id: 5 } })).queued, 0);
});

test('agingBucket counts whole thresholds', () => {
  const h = 3600000;
  assert.equal(agingBucket(0, 5 * h, 2), 2);
  assert.equal(agingBucket(0, 1 * h, 2), 0);
});

// @doppel:req R17,R25 -- daily scan: batch limit, aging key, each transition once
test('the daily scan queues missed transitions and aging jobs up to the batch limit', async () => {
  const t0 = Date.parse('2026-01-08T00:00:00Z');
  const search = { issues: [1, 2, 3].map((n) => ({ id: String(n), key: `P-${n}`, fields: { project: { key: 'P' }, labels: [], status: { id: '3' } } })), isLast: true };
  const jira = (p) => {
    if (p.startsWith('/rest/api/3/project/search')) return json({ values: [{ key: 'P' }], isLast: true });
    if (p.startsWith('/rest/api/3/search/jql')) return json(search);
    if (p.includes('/changelog')) return json({ values: [{ id: 'h1', created: new Date(t0).toISOString(), items: [{ field: 'status', to: '3' }] }], isLast: true });
    if (p.startsWith('/rest/agile/1.0/board?')) return json({ values: [] });
    throw new Error(`unexpected ${p}`);
  };
  const s = setup({ style: 'kanban', jira, site: { scanBatchLimit: 4 }, project: { agingThresholds: { 3: 24 } } });
  await s.ready();
  const r = await s.intake.handleDailyScan();
  assert.equal(r.queued, 4);
  assert.ok(s.pushed.some((j) => j.trigger === 'aging' && j.key === '1|3|2'));
  const again = await s.intake.handleDailyScan();
  assert.equal(s.pushed.length, 6);
  assert.equal(new Set(s.pushed.map((j) => j.transitionKey)).size, 6);
  assert.ok(again.queued <= 4);
});

// @doppel:req R17 -- a deferred run is retried by the scan, a posted one is not
test('selectScanCandidates picks missing and deferred runs, each key once', async () => {
  const s = setup();
  await s.ledger.claim('a', 'P-1');
  await s.ledger.setStatus('a', 'deferred');
  await s.ledger.claim('b', 'P-2');
  await s.ledger.setStatus('b', 'posted');
  const c = (k) => ({ transitionKey: k, issueKey: 'P-x' });
  const picked = await s.intake.selectScanCandidates([c('a'), c('a'), c('b'), c('c'), c('d')], 2);
  assert.deepEqual(picked.map((x) => x.transitionKey), ['a', 'c']);
});

test('the weekly refresh scans opted-in projects', async () => {
  const seen = [];
  const kvs = memKvs();
  const intake = createEventIntake({
    kvs, ledger: createRunLedger({ kvs }), settings: createSettingsStore({ kvs }), queue: createRunQueue({ queue: { push: async () => {} } }),
    client: { jira: async () => json({ values: [{ key: 'P' }, { key: 'Q' }], isLast: true }) },
    refreshStyles: async (keys) => { seen.push(...keys); return keys.map((k) => ({ projectKey: k })); },
  });
  const r = await intake.handleWeeklyStyleRefresh();
  assert.deepEqual(seen, ['P', 'Q']);
  assert.equal(r.refreshed.length, 2);
});

test('the queue refuses a job without a valid trigger', async () => {
  await assert.rejects(createRunQueue({ queue: { push: async () => {} } }).push({ trigger: 'x', transitionKey: 'k' }));
});

// @doppel:end block=event-intake
