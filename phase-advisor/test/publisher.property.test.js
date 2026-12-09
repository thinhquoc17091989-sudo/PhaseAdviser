import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { createRunLedger, hourBucket } from '../src/ledger.js';
import { createSettingsStore } from '../src/settings.js';
import {
  decidePost, renderComment, createPublisher, sourcesOf, FOOTER,
} from '../src/publisher.js';
import { buildReport, CLAIM_PHRASES } from '../src/coordinator.js';
import { SPECIALIST_IDS } from '../src/schemas.js';

// @doppel:begin block=publisher req=R14,R15,R18 design=codegeist-phase-advisor/auto-advice
const RUNS = { numRuns: 100 };

const word = fc.stringMatching(/^[a-z][a-z0-9]{2,9}$/);
const memKvs = () => {
  const m = new Map();
  return { get: async (k) => m.get(k), set: async (k, v) => { m.set(k, structuredClone(v)); } };
};

const finding = (o = {}) => ({
  concernKey: 'c', severity: 'high', title: 'Check the safety case', recommendedAction: 'Consider a review',
  origin: 'org-specific', contributors: ['safety-compliance'], weight: 4,
  evidence: [{ kind: 'issue', ref: 'SAF-1' }], openConflict: null, ...o,
});
const report = (o = {}) => ({
  issueKey: 'P-1', phase: 'implementation', transitionKey: 't1', panelDepth: 'Deep',
  specialistDepths: [{ specialist: 'safety-compliance', level: 'Deep', missing: [] }],
  findings: [finding()], genericChecks: [], notShownCount: 0, rounds: 1, fingerprint: 'fp1', ...o,
});
const permissive = {
  enabled: true, mode: 'post', postGeneric: false, cooldownMinutes: 0, maxPostsPerHour: 1000, maxPostsPerDay: 1000, autoAdviceEnabled: true,
};

// ---------------------------------------------------------------- Property 18

const SEVERITIES = ['critical', 'high', 'medium', 'low'];
const specialistFinding = (specialist, i, origin, severity, concernKey) => ({
  id: `${specialist}-${i}`, specialist, concernKey, actionKey: `act-${specialist}-${i}`, severity,
  title: 'check this', rationale: 'because', recommendedAction: 'look at it', origin,
  evidence: origin === 'generic' ? [] : [{ kind: 'issue', ref: `ISS-${i + 1}` }],
});
const setOf = (specialist, level, findings) => ({
  specialist, depth: { level, missing: [] }, abstain: null, findings,
});

// @doppel:req R14 -- Property 18
test('Feature: codegeist-phase-advisor, Property 18: Generic findings are labelled, capped and never posted alone (labelling and cap)', () => {
  const arb = fc.record({
    specialists: fc.uniqueArray(fc.constantFrom(...SPECIALIST_IDS), { minLength: 1, maxLength: 4 }),
    severities: fc.array(fc.constantFrom(...SEVERITIES), { minLength: 4, maxLength: 4 }),
    level: fc.constantFrom('Partial', 'Generic'),
  });
  fc.assert(fc.property(arb, ({ specialists, severities, level }) => {
    const sets = specialists.map((s, i) => setOf(s, level, [specialistFinding(s, i, 'generic', severities[i], `concern-${i}`)]));
    const r = buildReport({ issueKey: 'P-1', phase: 'implementation', transitionKey: 't', sets });
    const all = [...r.findings, ...r.genericChecks];
    assert.equal(all.length, specialists.length);
    for (const f of all) {
      assert.equal(f.origin, 'generic');
      assert.ok(['medium', 'low'].includes(f.severity), `severity ${f.severity}`);
    }
  }), RUNS);
});

// @doppel:req R14 -- Property 18 (rescued by another specialist's org-specific finding)
test('Feature: codegeist-phase-advisor, Property 18: Generic findings are labelled, capped and never posted alone (same concern rescue)', () => {
  fc.assert(fc.property(fc.constantFrom('high', 'critical'), (severity) => {
    const [a, b] = SPECIALIST_IDS;
    const sets = [
      setOf(a, 'Partial', [specialistFinding(a, 0, 'generic', severity, 'shared-concern')]),
      setOf(b, 'Partial', [specialistFinding(b, 1, 'org-specific', 'high', 'shared-concern')]),
    ];
    const r = buildReport({ issueKey: 'P-1', phase: 'implementation', transitionKey: 't', sets });
    assert.equal(r.findings.length + r.genericChecks.length, 1);
    assert.equal(r.findings[0].origin, 'org-specific');
  }), RUNS);
});

// @doppel:req R14,R15 -- Property 18
test('Feature: codegeist-phase-advisor, Property 18: Generic findings are labelled, capped and never posted alone (never posted alone)', () => {
  const genericReport = fc.oneof(
    fc.constant({ panelDepth: 'Generic', findings: [finding()] }),
    fc.constantFrom('medium', 'low', 'high').map((severity) => ({
      panelDepth: 'Partial', findings: [finding({ origin: 'generic', evidence: [], severity })],
    })),
    fc.constant({ panelDepth: 'Generic', findings: [] }),
  );
  fc.assert(fc.property(genericReport, fc.string(), fc.nat(), (g, fingerprint, now) => {
    const rep = report({ ...g, genericChecks: [finding({ origin: 'generic', evidence: [] })], fingerprint });
    const d = decidePost(rep, { lastPost: null, lastPostAt: null, counters: { hour: 0, day: 0 } }, { ...permissive, postGeneric: false }, now);
    assert.deepEqual(d, { action: 'skip', reason: 'all-generic' });
  }), RUNS);
});

// ---------------------------------------------------------------- Property 22

// @doppel:req R15 -- Property 22
test('Feature: codegeist-phase-advisor, Property 22: No duplicate posts (decidePost)', () => {
  fc.assert(fc.property(fc.array(fc.constantFrom('a', 'b', 'c'), { minLength: 1, maxLength: 15 }), (fps) => {
    let state = { lastPost: null, lastPostAt: null, counters: { hour: 0, day: 0 } };
    let posts = 0;
    fps.forEach((fp, i) => {
      const d = decidePost(report({ fingerprint: fp }), state, permissive, i * 1000);
      if (state.lastPost && state.lastPost.fingerprint === fp) {
        assert.deepEqual(d, { action: 'skip', reason: 'same-fingerprint' });
      }
      if (d.action === 'post') { posts += 1; assert.equal(state.lastPost, null); }
      if (d.action === 'update') assert.notEqual(state.lastPost.fingerprint, fp);
      if (d.action !== 'skip') state = { ...state, lastPost: { commentId: '9', fingerprint: fp }, lastPostAt: i * 1000 };
    });
    assert.equal(posts, 1);
  }), RUNS);
});

function makeEnv(client, projectSettings = {}) {
  const kvs = memKvs();
  const ledger = createRunLedger({ kvs });
  const store = createSettingsStore({ kvs });
  let t = 1_000_000_000_000;
  const pub = createPublisher({ ledger, settings: store, client, now: () => t });
  return {
    ledger, store, pub, projectSettings, time: () => t, setTime: (v) => { t = v; },
  };
}
const recordingClient = (writes, getTime) => ({
  jira: async (path, init = {}) => {
    const method = init.method ?? 'GET';
    if (method === 'POST' || method === 'PUT') {
      writes.push({ method, issue: decodeURIComponent(path.split('/issue/')[1].split('/')[0]), at: getTime() });
    }
    if (method === 'POST') return { ok: true, status: 201, json: async () => ({ id: '100' }) };
    return { ok: true, status: 200, json: async () => ({}) };
  },
});

// @doppel:req R15 -- Property 22 (through the publisher)
test('Feature: codegeist-phase-advisor, Property 22: No duplicate posts (publisher)', async () => {
  await fc.assert(fc.asyncProperty(fc.array(fc.constantFrom('a', 'b', 'c'), { minLength: 1, maxLength: 10 }), async (fps) => {
    const writes = [];
    let env;
    const client = recordingClient(writes, () => env.time());
    env = makeEnv(client);
    await env.store.saveProjectSettings('P', { cooldownMinutes: 0, maxPostsPerHour: 1000 });
    let last = null;
    for (let i = 0; i < fps.length; i++) {
      env.setTime(env.time() + 1000);
      await env.ledger.claim(`t${i}`, 'P-1');
      const r = await env.pub.publish(report({ transitionKey: `t${i}`, fingerprint: fps[i] }), { job: { transitionKey: `t${i}`, projectKey: 'P' } });
      if (fps[i] === last) assert.deepEqual([r.status, r.reason], ['skipped', 'same-fingerprint']);
      else { assert.equal(r.status, 'posted'); last = fps[i]; }
    }
    assert.equal(writes.filter((w) => w.method === 'POST').length, 1);
  }), RUNS);
});

// ---------------------------------------------------------------- Property 23

// @doppel:req R15 -- Property 23
test('Feature: codegeist-phase-advisor, Property 23: Posting stays within limits and switches', async () => {
  const stepArb = fc.record({ issue: fc.constantFrom('P-1', 'P-2', 'P-3'), dtMin: fc.integer({ min: 0, max: 90 }) });
  const settingsArb = fc.record({
    enabled: fc.boolean(),
    mode: fc.constantFrom('post', 'dry-run'),
    cooldownMinutes: fc.integer({ min: 0, max: 120 }),
    maxPostsPerHour: fc.integer({ min: 0, max: 4 }),
  });
  await fc.assert(fc.asyncProperty(fc.array(stepArb, { minLength: 1, maxLength: 12 }), settingsArb, async (steps, cfg) => {
    const writes = [];
    let env;
    env = makeEnv(recordingClient(writes, () => env.time()));
    await env.store.saveProjectSettings('P', { ...cfg });
    for (let i = 0; i < steps.length; i++) {
      env.setTime(env.time() + steps[i].dtMin * 60000);
      await env.ledger.claim(`t${i}`, steps[i].issue);
      await env.pub.publish(
        report({ issueKey: steps[i].issue, transitionKey: `t${i}`, fingerprint: `fp${i}` }),
        { job: { transitionKey: `t${i}`, projectKey: 'P' } },
      );
    }
    if (!cfg.enabled || cfg.mode === 'dry-run') assert.equal(writes.length, 0);
    const byIssue = new Map();
    for (const w of writes) byIssue.set(w.issue, [...(byIssue.get(w.issue) ?? []), w.at]);
    for (const times of byIssue.values()) {
      for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= cfg.cooldownMinutes * 60000);
    }
    const perHour = new Map();
    for (const w of writes) perHour.set(hourBucket(w.at), (perHour.get(hourBucket(w.at)) ?? 0) + 1);
    for (const n of perHour.values()) assert.ok(n <= cfg.maxPostsPerHour);
  }), RUNS);
});

// ---------------------------------------------------------------- Property 24

// @doppel:req R16 -- Property 24
test('Feature: codegeist-phase-advisor, Property 24: Comments cite sources only and respect evidence scope (sources only)', () => {
  const evArb = fc.uniqueArray(fc.nat(500), { minLength: 1, maxLength: 6 }).chain((ids) => fc.tuple(
    ...ids.map((n) => fc.constantFrom('issue', 'page', 'graph', 'profile').map((kind) => ({
      kind,
      ref: kind === 'issue' ? `KEY-${n}` : kind === 'page' ? `Page title ${n}` : `${kind}-ref-${n}`,
      excerpt: `EXCERPT-SECRET-${n}`,
      description: `DESCRIPTION-SECRET-${n}`,
    }))),
  ));
  fc.assert(fc.property(evArb, (evidence) => {
    const f = finding({ evidence });
    const cited = sourcesOf(f);
    assert.deepEqual(cited, evidence.filter((e) => e.kind === 'issue' || e.kind === 'page').map((e) => e.ref));
    const json = JSON.stringify(renderComment(report({ findings: [f] })));
    for (const e of evidence) {
      assert.equal(json.includes(e.ref), e.kind === 'issue' || e.kind === 'page', e.ref);
    }
    assert.doesNotMatch(json, /EXCERPT-SECRET|DESCRIPTION-SECRET/);
  }), RUNS);
});

// ---------------------------------------------------------------- Property 27

// @doppel:req R18 -- Property 27
test('Feature: codegeist-phase-advisor, Property 27: Comments carry the advisory footer and no compliance claim', () => {
  const phrase = fc.constantFrom(
    'is compliant', 'fully compliant', 'is certified', 'guarantees compliance', 'ensures full compliance',
    'complies with ISO 26262', 'we certify this', 'will enforce the gate', 'certification is done',
  );
  const text = fc.tuple(word, phrase, word).map(([a, p, b]) => `${a} ${p} ${b}`);
  const levelArb = fc.constantFrom('Deep', 'Partial', 'Generic');
  const setArb = fc.uniqueArray(fc.constantFrom(...SPECIALIST_IDS), { minLength: 1, maxLength: 3 }).chain((ids) => fc.tuple(
    ...ids.map((s, i) => fc.record({ title: text, action: text, level: levelArb, origin: fc.constantFrom('generic', 'org-specific') })
      .map((x) => setOf(s, x.level, [{
        ...specialistFinding(s, i, x.origin, 'high', `concern-${i}`), title: x.title, recommendedAction: x.action,
      }]))),
  ));
  const claim = CLAIM_PHRASES.map(([re]) => new RegExp(re.source, re.flags.replace('g', '')));
  fc.assert(fc.property(setArb, (sets) => {
    const r = buildReport({ issueKey: 'P-1', phase: 'implementation', transitionKey: 't', sets });
    const json = JSON.stringify(renderComment(r));
    assert.ok(json.includes(FOOTER));
    for (const d of r.specialistDepths) assert.ok(json.includes(`${d.specialist}: ${d.level}`));
    const body = json.replace(FOOTER, '');
    for (const re of claim) assert.doesNotMatch(body, re);
  }), RUNS);
});

// @doppel:end block=publisher
