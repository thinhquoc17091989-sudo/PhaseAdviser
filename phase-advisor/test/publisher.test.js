import test from 'node:test';
import assert from 'node:assert/strict';
import { createRunLedger } from '../src/ledger.js';
import { createSettingsStore } from '../src/settings.js';
import {
  decidePost, renderComment, createPublisher, FOOTER, HEADER_PREFIX, sourcesOf,
} from '../src/publisher.js';

// @doppel:begin block=publisher req=R14,R15,R18 design=codegeist-phase-advisor/auto-advice

const memKvs = () => {
  const m = new Map();
  return { m, get: async (k) => m.get(k), set: async (k, v) => { m.set(k, structuredClone(v)); } };
};

const finding = (o = {}) => ({
  concernKey: 'c', severity: 'high', title: 'Check the safety case', recommendedAction: 'Consider a review',
  origin: 'org-specific', contributors: ['safety-compliance'], weight: 4,
  evidence: [{ kind: 'issue', ref: 'SAF-1' }, { kind: 'page', ref: 'Safety plan' }], openConflict: null, ...o,
});
const report = (o = {}) => ({
  issueKey: 'P-1', phase: 'implementation', transitionKey: 't1', panelDepth: 'Deep',
  specialistDepths: [{ specialist: 'safety-compliance', level: 'Deep', missing: [] }],
  findings: [finding()], genericChecks: [], notShownCount: 0, rounds: 1, fingerprint: 'fp1', ...o,
});
const cfg = { enabled: true, mode: 'post', postGeneric: false, cooldownMinutes: 30, maxPostsPerHour: 20, maxPostsPerDay: 100, autoAdviceEnabled: true };
const st = (o = {}) => ({ lastPost: null, lastPostAt: null, counters: { hour: 0, day: 0 }, ...o });

// @doppel:req R15 -- each skip reason, post and update
test('decidePost posts, updates and skips with a reason', () => {
  const now = 10_000_000;
  assert.deepEqual(decidePost(report(), st(), cfg, now), { action: 'post' });
  const last = { commentId: '9', fingerprint: 'old' };
  assert.equal(decidePost(report(), st({ lastPost: last, lastPostAt: now - 3_600_000 }), cfg, now).action, 'update');
  assert.equal(decidePost(report(), st({ lastPost: { ...last, fingerprint: 'fp1' } }), cfg, now).reason, 'same-fingerprint');
  assert.equal(decidePost(report(), st({ lastPostAt: now - 60_000 }), cfg, now).reason, 'cooldown');
  assert.equal(decidePost(report(), st({ counters: { hour: 20, day: 0 } }), cfg, now).reason, 'hourly-cap');
  assert.equal(decidePost(report(), st({ counters: { hour: 0, day: 100 } }), cfg, now).reason, 'daily-cap');
  assert.equal(decidePost(report(), st(), { ...cfg, enabled: false }, now).reason, 'disabled');
  assert.equal(decidePost(report(), st(), { ...cfg, autoAdviceEnabled: false }, now).reason, 'disabled');
  assert.equal(decidePost(report(), st(), { ...cfg, mode: 'dry-run' }, now).reason, 'dry-run');
});

// @doppel:req R14 -- generic-only reports are not posted unless postGeneric is on
test('an all-generic report is skipped unless postGeneric is set', () => {
  const generic = report({ panelDepth: 'Generic', findings: [], genericChecks: [finding({ origin: 'generic', evidence: [] })] });
  assert.equal(decidePost(generic, st(), cfg, 0).reason, 'all-generic');
  assert.equal(decidePost(generic, st(), { ...cfg, postGeneric: true }, 0).action, 'post');
});

// @doppel:req R16,R18 -- template: header, depth, collapsed generic section, conflicts, unavailable, footer, sources only
test('the comment uses the fixed template and cites sources only', () => {
  const r = report({
    genericChecks: [finding({ origin: 'generic', evidence: [], title: 'Generic check' })],
    findings: [finding({ openConflict: { positions: ['a', 'b'] } }), finding({ evidence: [{ kind: 'graph', ref: 'graph-ref-xyz' }] })],
    notShownCount: 2,
  });
  const doc = renderComment(r, { unavailable: [{ specialist: 'testing', reason: 'timeout' }] });
  const json = JSON.stringify(doc);
  assert.equal(doc.version, 1);
  assert.match(json, new RegExp(HEADER_PREFIX + 'implementation'));
  assert.match(json, /safety-compliance: Deep/);
  assert.match(json, /"type":"expand"/);
  assert.match(json, /Open conflicts/);
  assert.match(json, /Unavailable specialists: testing/);
  assert.match(json, /SAF-1, Safety plan/);
  assert.doesNotMatch(json, /graph-ref-xyz/);
  assert.match(json, /2 more checks/);
  const last = doc.content.at(-1);
  assert.equal(last.content[0].text, FOOTER);
  assert.doesNotMatch(json.replace(FOOTER, ''), /compliant|certified/i);
  assert.deepEqual(sourcesOf(r.findings[1]), []);
});

// @doppel:req R15 -- an assignee mention only for a critical finding
test('the assignee is mentioned only for a critical finding', () => {
  const m = { id: 'acc1', text: '@Ann' };
  assert.doesNotMatch(JSON.stringify(renderComment(report(), { mention: m })), /"mention"/);
  const crit = report({ findings: [finding({ severity: 'critical' })] });
  assert.match(JSON.stringify(renderComment(crit, { mention: m })), /"type":"mention".*acc1/);
});

function setup({ jira, settings = {} } = {}) {
  const kvs = memKvs();
  const ledger = createRunLedger({ kvs });
  const store = createSettingsStore({ kvs });
  const calls = [];
  const client = {
    jira: async (path, init = {}) => {
      calls.push({ path, init });
      if (jira) { const r = jira(path, init, calls.length); if (r) return r; }
      if (path.includes('fields=assignee')) return { ok: true, status: 200, json: async () => ({ fields: { assignee: { accountId: 'acc1', displayName: 'Ann' } } }) };
      if ((init.method ?? 'GET') === 'POST') return { ok: true, status: 201, json: async () => ({ id: '100' }) };
      return { ok: true, status: 200, json: async () => ({}) };
    },
  };
  let t = 1_000_000_000_000;
  const pub = createPublisher({ ledger, settings: store, client, now: () => t });
  return { kvs, ledger, store, calls, pub, advance: (ms) => { t += ms; }, settings };
}

// @doppel:req R15,R16 -- create once, update in place, skip the same fingerprint, store no duplicate
test('publish creates one comment, then updates it in place', async () => {
  const s = setup();
  await s.ledger.claim('t1', 'P-1');
  const a = await s.pub.publish(report(), { job: { transitionKey: 't1', projectKey: 'P' }, unavailable: [] });
  assert.equal(a.status, 'posted');
  assert.equal((await s.ledger.getPost('P-1', 'implementation')).commentId, '100');
  assert.equal(s.calls.filter((c) => c.init.method === 'POST').length, 1);

  s.advance(31 * 60000);
  await s.ledger.claim('t2', 'P-1');
  const b = await s.pub.publish(report({ transitionKey: 't2', fingerprint: 'fp2' }), { job: { transitionKey: 't2', projectKey: 'P' } });
  assert.equal(b.action, 'update');
  const put = s.calls.find((c) => c.init.method === 'PUT');
  assert.match(put.path, /comment\/100$/);

  s.advance(31 * 60000);
  await s.ledger.claim('t3', 'P-1');
  const c = await s.pub.publish(report({ transitionKey: 't3', fingerprint: 'fp2' }), { job: { transitionKey: 't3', projectKey: 'P' } });
  assert.deepEqual([c.status, c.reason], ['skipped', 'same-fingerprint']);
  assert.equal(s.calls.filter((x) => x.init.method === 'PUT').length, 1);
});

// @doppel:req R15 -- dry-run stores the report and posts nothing; the report can be read back
test('dry-run stores the latest report and writes nothing to Jira', async () => {
  const s = setup();
  await s.store.saveProjectSettings('P', { mode: 'dry-run' });
  await s.ledger.claim('t1', 'P-1');
  const r = await s.pub.publish(report(), { job: { transitionKey: 't1', projectKey: 'P' } });
  assert.deepEqual([r.status, r.reason], ['skipped', 'dry-run']);
  assert.equal(s.calls.length, 0);
  assert.equal((await s.pub.getLatestReport('P-1')).report.fingerprint, 'fp1');
  assert.equal(await s.pub.getLatestReport('P-2'), null);
  assert.equal(await s.ledger.getPost('P-1', 'implementation'), null);
});

// @doppel:req R15 -- a failed write fails the run and stores no fingerprint
test('a failed comment write marks the run failed with no fingerprint', async () => {
  const s = setup({ jira: (p, init) => ((init.method === 'POST') ? { ok: false, status: 500, json: async () => ({ secret: 'body' }) } : null) });
  await s.ledger.claim('t1', 'P-1');
  const r = await s.pub.publish(report(), { job: { transitionKey: 't1', projectKey: 'P' } });
  assert.equal(r.status, 'failed');
  assert.match(r.reason, /status 500/);
  assert.doesNotMatch(r.reason, /secret/);
  const run = await s.ledger.getRun('t1');
  assert.deepEqual([run.status, run.fingerprint], ['failed', null]);
  assert.equal(await s.ledger.getPost('P-1', 'implementation'), null);
});

// @doppel:req R15 -- the hourly cap records the run as rate-limited
test('the hourly cap skips and records rate-limited', async () => {
  const s = setup();
  await s.store.saveProjectSettings('P', { maxPostsPerHour: 1 });
  await s.ledger.claim('t1', 'P-1');
  await s.pub.publish(report(), { job: { transitionKey: 't1', projectKey: 'P' } });
  await s.ledger.claim('t2', 'P-2');
  const r = await s.pub.publish(report({ issueKey: 'P-2', transitionKey: 't2' }), { job: { transitionKey: 't2', projectKey: 'P' } });
  assert.equal(r.reason, 'hourly-cap');
  assert.match((await s.ledger.getRun('t2')).reason, /rate-limited/);
});

// @doppel:req R15 -- a deleted comment is created again on update
test('updating a deleted comment creates a new one', async () => {
  const s = setup({ jira: (p, init) => (init.method === 'PUT' ? { ok: false, status: 404, json: async () => ({}) } : null) });
  await s.ledger.recordPost('P-1', 'implementation', { commentId: '5', fingerprint: 'old', postedAt: 0 });
  await s.ledger.claim('t1', 'P-1');
  const r = await s.pub.publish(report(), { job: { transitionKey: 't1', projectKey: 'P' } });
  assert.equal(r.status, 'posted');
  assert.equal((await s.ledger.getPost('P-1', 'implementation')).commentId, '100');
});

// @doppel:end block=publisher

