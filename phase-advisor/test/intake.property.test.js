import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { createEventIntake, createRunQueue, agingBucket, TRIGGERS } from '../src/intake.js';
import { createRunLedger } from '../src/ledger.js';
import { createSettingsStore } from '../src/settings.js';

const RUNS = { numRuns: 100 };
const NOW = Date.parse('2026-01-10T00:00:00Z');

const memKvs = () => {
  const m = new Map();
  return { m, get: async (k) => m.get(k), set: async (k, v) => { m.set(k, structuredClone(v)); } };
};
const json = (body) => ({ ok: true, status: 200, json: async () => body });

function setup({ style = 'kanban', jira = () => { throw new Error('unexpected Jira call'); } } = {}) {
  const kvs = memKvs();
  const pushed = [];
  const settings = createSettingsStore({ kvs });
  const ledger = createRunLedger({ kvs });
  const queue = createRunQueue({ queue: { push: async (j) => { pushed.push(j); } } });
  const intake = createEventIntake({
    ledger, settings, kvs, queue, now: () => NOW, client: { jira: async (p) => jira(p) }, getStyle: async () => style,
  });
  return { kvs, pushed, settings, ledger, intake };
}

const statusEvent = ({ changelog, labels = [], self = false } = {}) => ({
  issue: { id: '10', key: 'P-1', fields: { project: { key: 'P' }, labels } },
  ...(changelog === undefined ? {} : { changelog }),
  ...(self ? { selfGenerated: true } : {}),
});

// @doppel:begin block=event-intake req=R12,R15,R17,R25 design=codegeist-phase-advisor/auto-advice

const FIELDS = ['summary', 'status', 'assignee', 'labels', 'priority'];
const itemsArb = fc.array(
  fc.record({ field: fc.constantFrom(...FIELDS), to: fc.constantFrom('1', '2', '3') }),
  { maxLength: 5 },
);

// @doppel:req R12 -- Property 12
test('Feature: codegeist-phase-advisor, Property 12: Only real status changes start an analysis', async () => {
  // **Validates: Requirements 12.1, 12.2, 12.3**
  await fc.assert(
    fc.asyncProperty(itemsArb, fc.boolean(), fc.boolean(), fc.boolean(), async (items, self, labelled, projectOn) => {
      const s = setup();
      if (!projectOn) await s.settings.saveProjectSettings('P', { enabled: false });
      const ev = statusEvent({ changelog: { id: 'c1', items }, labels: labelled ? ['no-phase-advice'] : [], self });
      await s.intake.handleStatusChange(ev);
      const hasStatus = items.some((i) => i.field === 'status');
      const expected = hasStatus && !self && !labelled && projectOn;
      assert.equal(s.pushed.length, expected ? 1 : 0);
      if (expected) {
        assert.equal(s.pushed[0].trigger, 'status');
        assert.equal(s.pushed[0].issueKey, 'P-1');
      }
    }),
    RUNS,
  );
  // An unreadable changelog reads the current status instead (Requirement 12.4 fallback of 12.1).
  await fc.assert(
    fc.asyncProperty(fc.constantFrom(undefined, null, 'bad', { items: 'x' }), fc.boolean(), async (bad, labelled) => {
      const s = setup({ jira: () => json({ id: '10', fields: { status: { id: '7' }, labels: labelled ? ['no-phase-advice'] : [], statuscategorychangedate: '2026-01-09T00:00:00Z' } }) });
      const ev = statusEvent({ labels: [] });
      if (bad !== undefined) ev.changelog = bad;
      await s.intake.handleStatusChange(ev);
      assert.equal(s.pushed.length, labelled ? 0 : 1);
    }),
    RUNS,
  );
});

// @doppel:req R15 -- Property 21
test('Feature: codegeist-phase-advisor, Property 21: A transition is analysed once', async () => {
  // **Validates: Requirements 15.1, 15.7**
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: 1, max: 6 }), fc.boolean(), async (deliveries, parallel) => {
      const s = setup();
      const ev = statusEvent({ changelog: { id: 'c1', items: [{ field: 'status', to: '3' }] } });
      if (parallel) await Promise.all(Array.from({ length: deliveries }, () => s.intake.handleStatusChange(ev)));
      else for (let i = 0; i < deliveries; i++) await s.intake.handleStatusChange(ev);
      assert.equal(s.pushed.length, 1);
      assert.equal(s.pushed[0].transitionKey, '10|3|c1');
    }),
    RUNS,
  );
  // Different transitions of the same issue are different analyses.
  await fc.assert(
    fc.asyncProperty(fc.uniqueArray(fc.integer({ min: 1, max: 50 }), { minLength: 1, maxLength: 6 }), async (ids) => {
      const s = setup();
      for (const id of ids) await s.intake.handleStatusChange(statusEvent({ changelog: { id: `c${id}`, items: [{ field: 'status', to: '3' }] } }));
      assert.equal(s.pushed.length, ids.length);
      assert.equal(new Set(s.pushed.map((j) => j.transitionKey)).size, ids.length);
    }),
    RUNS,
  );
});

// Daily scan fixture: `ids` are the issues in the project; changelog gives each its own latest transition.
function scanJira(ids) {
  const issues = ids.map((n) => ({ id: String(n), key: `P-${n}`, fields: { project: { key: 'P' }, labels: [], status: { id: '3' } } }));
  return (p) => {
    if (p.startsWith('/rest/api/3/project/search')) return json({ values: [{ key: 'P' }], isLast: true });
    if (p.startsWith('/rest/api/3/search/jql')) return json({ issues, isLast: true });
    if (p.includes('/changelog')) return json({ values: [{ id: 'h1', created: new Date(NOW - 3600000).toISOString(), items: [{ field: 'status', to: '3' }] }], isLast: true });
    if (p.startsWith('/rest/agile/1.0/board?')) return json({ values: [] });
    throw new Error(`unexpected ${p}`);
  };
}

// @doppel:req R17,R25 -- Property 25
test('Feature: codegeist-phase-advisor, Property 25: The scan queues only unclaimed transitions within the batch limit', async () => {
  // **Validates: Requirements 17.2, 17.3, 25.1, 25.2**
  const stateArb = fc.constantFrom('none', 'posted', 'running', 'deferred', 'skipped');
  await fc.assert(
    fc.asyncProperty(
      fc.uniqueArray(fc.integer({ min: 1, max: 99 }), { minLength: 0, maxLength: 12 }),
      fc.array(stateArb, { minLength: 12, maxLength: 12 }),
      fc.integer({ min: 1, max: 15 }),
      async (ids, states, limit) => {
        const s = setup({ jira: scanJira(ids) });
        await s.settings.saveSiteSettings({ scanBatchLimit: limit });
        const eligible = [];
        for (const [i, n] of ids.entries()) {
          const key = `${n}|3|h1`;
          const st = states[i];
          if (st !== 'none') {
            await s.ledger.claim(key, `P-${n}`, NOW);
            await s.ledger.setStatus(key, st, null, NOW);
          }
          if (st === 'none' || st === 'deferred') eligible.push(key);
        }
        const r = await s.intake.handleDailyScan();
        assert.ok(s.pushed.length <= limit);
        assert.equal(s.pushed.length, Math.min(limit, eligible.length));
        assert.equal(r.queued, s.pushed.length);
        const keys = s.pushed.map((j) => j.transitionKey);
        assert.equal(new Set(keys).size, keys.length);
        for (const k of keys) assert.ok(eligible.includes(k), `${k} was already claimed`);
      },
    ),
    RUNS,
  );
  // selectScanCandidates: each key once, no claimed key, never more than the limit.
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f'), { maxLength: 15 }),
      fc.uniqueArray(fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f'), { maxLength: 6 }),
      fc.integer({ min: 0, max: 8 }),
      async (cands, claimed, limit) => {
        const s = setup();
        for (const k of claimed) { await s.ledger.claim(k, 'P-1', NOW); await s.ledger.setStatus(k, 'posted', null, NOW); }
        const picked = (await s.intake.selectScanCandidates(cands.map((k) => ({ transitionKey: k, issueKey: 'P-1' })), limit)).map((c) => c.transitionKey);
        assert.ok(picked.length <= limit);
        assert.equal(new Set(picked).size, picked.length);
        for (const k of picked) assert.ok(!claimed.includes(k));
      },
    ),
    RUNS,
  );
});

// @doppel:req R25 -- Property 38
test('Feature: codegeist-phase-advisor, Property 38: Sprint and aging triggers are idempotent', async () => {
  // **Validates: Requirements 15.9, 15.10, 17.5, 25.3, 25.4**
  await fc.assert(
    fc.asyncProperty(
      fc.uniqueArray(fc.integer({ min: 1, max: 99 }), { minLength: 1, maxLength: 8 }),
      fc.constantFrom('start', 'close'),
      fc.integer({ min: 1, max: 4 }),
      async (ids, kind, repeats) => {
        const issues = ids.map((n) => ({ id: String(n), key: `P-${n}`, fields: { project: { key: 'P' }, labels: [] } }));
        const s = setup({ style: 'scrum', jira: () => json({ total: issues.length, issues }) });
        const handle = kind === 'start' ? s.intake.handleSprintStart : s.intake.handleSprintClose;
        for (let i = 0; i < repeats; i++) await handle({ sprint: { id: 5 } });
        assert.equal(s.pushed.length, ids.length);
        assert.equal(new Set(s.pushed.map((j) => j.key)).size, ids.length);
        for (const j of s.pushed) assert.equal(j.trigger, `sprint-${kind}`);
      },
    ),
    RUNS,
  );
  // An aging job is keyed by its bucket: repeated scans in the same bucket queue nothing new.
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: 1, max: 5 }), fc.integer({ min: 1, max: 4 }), async (issueCount, repeats) => {
      const ids = Array.from({ length: issueCount }, (_, i) => i + 1);
      const s = setup({ jira: scanJira(ids) });
      await s.settings.saveProjectSettings('P', { agingThresholds: { 3: 0.5 } });
      await s.intake.handleDailyScan();
      const after = s.pushed.length;
      const aging = s.pushed.filter((j) => j.trigger === 'aging');
      assert.equal(aging.length, issueCount);
      for (let i = 0; i < repeats; i++) await s.intake.handleDailyScan();
      assert.equal(s.pushed.length, after);
    }),
    RUNS,
  );
  // The bucket is constant inside one threshold step and grows by one at each step.
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 100 }), fc.integer({ min: 0, max: 20 }), fc.double({ min: 0, max: 0.999, noNaN: true }), (hours, steps, frac) => {
      const h = 3600000;
      const t0 = 1e12;
      const at = (steps + frac) * hours * h;
      assert.equal(agingBucket(t0, t0 + at, hours), steps);
      assert.equal(agingBucket(t0, t0 + (steps + 1) * hours * h, hours), steps + 1);
    }),
    RUNS,
  );
});

// @doppel:end block=event-intake

// @doppel:begin block=run-queue req=R12,R15 design=codegeist-phase-advisor/auto-advice

// @doppel:req R12,R15 -- the queue forwards only well-formed jobs, one push per job
test('Feature: codegeist-phase-advisor, Property 21: A transition is analysed once (queue accepts only keyed jobs)', async () => {
  // **Validates: Requirements 15.1, 12.3**
  await fc.assert(
    fc.asyncProperty(fc.oneof(fc.constantFrom(...TRIGGERS), fc.string({ maxLength: 6 })), fc.oneof(fc.string({ maxLength: 8 }), fc.constant(undefined)), async (trigger, key) => {
      const sent = [];
      const q = createRunQueue({ queue: { push: async (j) => { sent.push(j); } } });
      const valid = TRIGGERS.includes(trigger) && typeof key === 'string' && key !== '';
      const job = { trigger, transitionKey: key };
      if (valid) {
        await q.push(job);
        assert.deepEqual(sent, [job]);
      } else {
        await assert.rejects(q.push(job));
        assert.equal(sent.length, 0);
      }
    }),
    RUNS,
  );
});

// @doppel:end block=run-queue
