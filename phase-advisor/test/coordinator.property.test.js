import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import {
  buildReport, planChallenges, membersOf, capSeverity, createCoordinator,
  MAX_CHALLENGES_PER_SPECIALIST, MAX_CHALLENGES_TOTAL,
} from '../src/coordinator.js';
import { createRunLedger } from '../src/ledger.js';
import { SEVERITIES, SPECIALIST_IDS } from '../src/schemas.js';
import { STYLE_PROFILES, strictnessFor } from '../src/lifecycle.js';

// @doppel:begin block=coordinator req=R2,R13,R14,R24 design=codegeist-phase-advisor/auto-advice
const RUNS = { numRuns: 100 };
const sevIdx = (s) => SEVERITIES.indexOf(s);
const base = { issueKey: 'P-1', phase: 'test', transitionKey: 't1' };
const CONCERN_KEYS = ['ck1', 'ck2', 'ck3', 'ck4', 'ck5', 'ck6', 'ck7'];
// Action keys outside the conflict table, so no action-conflict resolution interferes.
const FREE_ACTIONS = ['act-a', 'act-b', 'act-c'];
const ANY_ACTIONS = [...FREE_ACTIONS, 'release-now', 'hold-for-safety-case', 'complete-test-evidence', 'skip-review', 'complete-review'];
const EVIDENCE_POOL = ['E-1', 'E-2', 'E-3', 'E-4'];

/*
 * Generators. A finding set per specialist; ids are `${specialist}-${n}`.
 *  - restricted: every evidence ref is unique to its finding, so findings merge only by
 *    concernKey and the groups can be read off the input without re-implementing the merge.
 *  - otherwise refs come from a small shared pool, so evidence-based merging happens too.
 * A finding of a Generic-depth specialist is generic (no evidence), as the coordinator treats it.
 */
function setsArb({
  restricted = false, severities = SEVERITIES, depths = ['Deep', 'Partial', 'Generic'],
  actions = ANY_ACTIONS, genericOrigin = true, concernKeys = CONCERN_KEYS, maxPerSpecialist = 3,
} = {}) {
  const raw = fc.record({
    ck: fc.constantFrom(...concernKeys),
    sev: fc.constantFrom(...severities),
    generic: genericOrigin ? fc.boolean() : fc.constant(false),
    ak: fc.constantFrom(...actions),
    refs: fc.array(fc.nat(EVIDENCE_POOL.length - 1), { maxLength: 2 }),
  });
  const perSpecialist = fc.record({
    present: fc.boolean(),
    depth: fc.constantFrom(...depths),
    findings: fc.array(raw, { maxLength: maxPerSpecialist }),
  });
  return fc.tuple(...SPECIALIST_IDS.map(() => perSpecialist)).map((rows) => rows
    .map((row, i) => ({ row, specialist: SPECIALIST_IDS[i] }))
    .filter(({ row }) => row.present)
    .map(({ row, specialist }) => ({
      specialist,
      depth: { level: row.depth, missing: [] },
      abstain: null,
      findings: row.findings.map((f, n) => {
        const id = `${specialist}-${n + 1}`;
        const generic = f.generic || row.depth === 'Generic';
        const evidence = generic ? []
          : restricted ? f.refs.map((_, k) => ({ kind: 'issue', ref: `${id}-e${k}` }))
            : [...new Set(f.refs)].map((r) => ({ kind: 'issue', ref: EVIDENCE_POOL[r] }));
        return {
          id, specialist, concernKey: f.ck, actionKey: f.ak, severity: f.sev,
          title: `title ${id}`, rationale: 'r', recommendedAction: `do ${id}`,
          origin: generic ? 'generic' : 'org-specific', evidence,
        };
      }),
    })));
}

const recipeArb = fc.record({
  pick: fc.nat(50),
  stance: fc.constantFrom('maintain', 'revise', 'withdraw', 'merge'),
  newSeverity: fc.constantFrom(...SEVERITIES),
  wrongSender: fc.boolean(),
  mergeTarget: fc.nat(50),
  extra: fc.boolean(),
});
const recipesArb = fc.array(recipeArb, { maxLength: 10 });

/** Turns reply recipes into replies to the challenges the coordinator plans for these sets. */
function repliesFor(sets, recipes, stances) {
  const challenges = planChallenges(sets);
  const ids = membersOf(sets).map((m) => m.id);
  if (!challenges.length) return { challenges, replies: [] };
  const replies = recipes.filter((r) => stances.includes(r.stance)).map((r) => {
    const c = challenges[r.pick % challenges.length];
    return {
      challengeId: c.id,
      from: r.wrongSender ? SPECIALIST_IDS.find((s) => s !== c.to) : c.to,
      stance: r.stance,
      newSeverity: r.stance === 'revise' ? r.newSeverity : null,
      newText: null,
      mergeInto: r.stance === 'merge' && ids.length ? ids[r.mergeTarget % ids.length] : null,
      reason: '',
      extraEvidence: r.extra ? [{ kind: 'issue', ref: `EXTRA-${c.id}` }] : [],
    };
  });
  return { challenges, replies };
}

const isDeepCriticalInput = (f, set) => set.depth.level === 'Deep' && f.severity === 'critical';
const deepCriticals = (sets) => sets.flatMap((s) => s.findings.filter((f) => isDeepCriticalInput(f, s)).map((f) => ({ ...f, specialist: s.specialist })));
const shownAll = (r) => [...r.findings, ...r.genericChecks];

// ------------------------------------------------------------------ Property 15

const memKvs = () => {
  const m = new Map();
  return { get: async (k) => m.get(k), set: async (k, v) => { m.set(k, structuredClone(v)); } };
};

// @doppel:req R14 -- Property 15: the discussion ends after one reply round, within the challenge limits
test('Feature: codegeist-phase-advisor, Property 15: The discussion terminates within two rounds', async () => {
  // **Validates: Requirements 14.1**
  const behaviourArb = fc.constantFrom('maintain', 'withdraw', 'conflict');
  await fc.assert(
    fc.asyncProperty(setsArb(), behaviourArb, async (sets, behaviour) => {
      const ledger = createRunLedger({ kvs: memKvs() });
      await ledger.claim('t1', 'P-1', 1);
      const calls = { r0: 0, r1: 0, challengeBatches: [], published: [] };
      const co = createCoordinator({
        ledger, now: () => 5, defs: SPECIALIST_IDS.map((topic) => ({ topic })),
        prepare: async () => ({ phase: 'test', context: async () => ({}) }),
        runSpecialists: async () => { calls.r0++; return { sets, failed: [], contexts: new Map() }; },
        answerChallenges: async ({ challenges }) => {
          calls.r1++;
          calls.challengeBatches.push(challenges);
          return {
            failed: [],
            replies: challenges.map((c) => ({
              challengeId: c.id, from: c.to,
              stance: behaviour === 'conflict' ? 'revise' : behaviour,
              newSeverity: behaviour === 'conflict' ? 'critical' : null,
              newText: behaviour === 'conflict' ? 'a new, opposing recommendation' : null,
              mergeInto: null, reason: '', extraEvidence: [],
            })),
          };
        },
        publish: async (report) => { calls.published.push(report); return { status: 'posted' }; },
      });
      const job = { trigger: 'status', transitionKey: 't1', issueKey: 'P-1' };
      const out = await co.handle(job);
      if (sets.length === 0) {
        assert.equal(out.status, 'skipped');
        return;
      }
      assert.equal(out.status, 'posted');
      assert.equal(calls.r0, 1);
      assert.ok(calls.r1 <= 1, 'one reply round at most');
      assert.equal(calls.published.length, 1);
      assert.ok(calls.published[0].rounds <= 2);
      for (const batch of calls.challengeBatches) {
        assert.ok(batch.length >= 1 && batch.length <= MAX_CHALLENGES_TOTAL);
        const per = new Map();
        for (const c of batch) per.set(c.to, (per.get(c.to) ?? 0) + 1);
        for (const n of per.values()) assert.ok(n <= MAX_CHALLENGES_PER_SPECIALIST);
      }
      // A retry resumes from the checkpoint: no new round 0 and no second replies request.
      await ledger.setStatus('t1', 'running');
      await co.handle(job);
      assert.equal(calls.r0, 1);
      assert.ok(calls.r1 <= 1);
    }),
    RUNS,
  );
});

test('Feature: codegeist-phase-advisor, Property 15: the challenge plan stays within 3 per specialist and 8 in total', () => {
  // **Validates: Requirements 14.1**
  fc.assert(
    fc.property(setsArb({ maxPerSpecialist: 6 }), (sets) => {
      const ch = planChallenges(sets);
      assert.ok(ch.length <= MAX_CHALLENGES_TOTAL);
      const per = new Map();
      for (const c of ch) per.set(c.to, (per.get(c.to) ?? 0) + 1);
      for (const n of per.values()) assert.ok(n <= MAX_CHALLENGES_PER_SPECIALIST);
      assert.equal(new Set(ch.map((c) => c.id)).size, ch.length);
    }),
    RUNS,
  );
});

// ------------------------------------------------------------------ Property 16

// @doppel:req R14 -- Property 16: merged groups keep the maximum severity, every contributor and all evidence
test('Feature: codegeist-phase-advisor, Property 16: De-duplication merges without losing evidence or severity', () => {
  // **Validates: Requirements 14.2**
  // Scope: the merge rule in isolation. Severities of one run span two adjacent levels (no
  // severity conflict, rule 4), findings are org-specific (no generic cap), actions are outside
  // the conflict table and evidence refs are unique, so a group is exactly one concernKey.
  const arb = fc.integer({ min: 0, max: 2 }).chain((b) => setsArb({
    restricted: true, severities: [SEVERITIES[b], SEVERITIES[b + 1]], depths: ['Deep', 'Partial'],
    actions: FREE_ACTIONS, genericOrigin: false,
  }));
  fc.assert(
    fc.property(arb, (sets) => {
      const r = buildReport({ ...base, sets });
      const out = shownAll(r);
      const keys = out.map((f) => f.concernKey);
      assert.equal(new Set(keys).size, keys.length, 'no two entries share a concernKey');
      const inputs = sets.flatMap((s) => s.findings);
      assert.deepEqual([...new Set(inputs.map((f) => f.concernKey))].sort(), [...keys].sort());
      assert.equal(r.notShownCount, 0);
      for (const f of out) {
        const group = inputs.filter((i) => i.concernKey === f.concernKey);
        const max = group.map((g) => g.severity).sort((a, b) => sevIdx(a) - sevIdx(b))[0];
        assert.equal(f.severity, max);
        assert.deepEqual([...f.contributors].sort(), [...new Set(group.map((g) => g.specialist))].sort());
        assert.deepEqual(f.evidence.map((e) => e.ref).sort(), group.flatMap((g) => g.evidence.map((e) => e.ref)).sort());
      }
    }),
    RUNS,
  );
});

// ------------------------------------------------------------------ Property 17

/*
 * Known tension: capSeverity lowers a Deep critical finding to the maximum of the Strictness
 * (soft: low, moderate: high). So "a Deep critical finding keeps severity critical" can only hold
 * where the Strictness allows critical, which is strict. The two tests below split the property:
 *   - under strict (also hybrid for the initiative, epic and custom layers, where a requirement is a custom layer) the finding stays critical;
 *   - under soft and moderate it is still never dropped, never moved to genericChecks and never
 *     cut, and Property 35 decides its severity (the cap of the Strictness).
 */
// @doppel:req R14 -- Property 17: a Deep critical finding is never dropped or downgraded (strict)
test('Feature: codegeist-phase-advisor, Property 17: A Deep critical finding is never dropped or downgraded (Strictness strict)', () => {
  // **Validates: Requirements 14.6, 14.8**
  const strictArb = fc.constantFrom({ strictness: 'strict' }, { style: 'hybrid', layer: 'epic' }, { style: 'hybrid', layer: 'custom' });
  fc.assert(
    fc.property(setsArb(), recipesArb, strictArb, (sets, recipes, level) => {
      const dc = deepCriticals(sets);
      fc.pre(dc.length >= 1 && dc.length <= 7);
      const { challenges, replies } = repliesFor(sets, recipes, ['maintain', 'revise', 'withdraw', 'merge']);
      const r = buildReport({ ...base, sets, challenges, replies, ...level });
      assert.equal(r.notShownCount, 0);
      for (const f of dc) {
        const hit = r.findings.find((o) => o.severity === 'critical' && o.contributors.includes(f.specialist));
        assert.ok(hit, `Deep critical finding ${f.id} is in findings with severity critical`);
        assert.ok(!r.genericChecks.some((o) => o.contributors.includes(f.specialist) && o.concernKey === f.concernKey));
      }
    }),
    RUNS,
  );
});

// @doppel:req R14,R24 -- Property 17 under soft and moderate: kept in findings, severity set by the Strictness cap
test('Feature: codegeist-phase-advisor, Property 17: A Deep critical finding is never dropped (Strictness soft or moderate; severity per Property 35)', () => {
  // **Validates: Requirements 14.6, 24.6**
  const MAX = { soft: 'low', moderate: 'high' };
  fc.assert(
    fc.property(setsArb(), recipesArb, fc.constantFrom('soft', 'moderate'), (sets, recipes, strictness) => {
      const dc = deepCriticals(sets);
      fc.pre(dc.length >= 1 && dc.length <= 7);
      const { challenges, replies } = repliesFor(sets, recipes, ['maintain', 'revise', 'withdraw', 'merge']);
      const r = buildReport({ ...base, sets, challenges, replies, strictness });
      assert.equal(r.notShownCount, 0);
      for (const f of dc) {
        assert.ok(r.findings.some((o) => o.contributors.includes(f.specialist)), `${f.id} stays in findings`);
      }
      for (const o of shownAll(r)) assert.ok(sevIdx(o.severity) >= sevIdx(MAX[strictness]));
    }),
    RUNS,
  );
});

// ------------------------------------------------------------------ Property 19

// @doppel:req R2,R14 -- Property 19: at most 7 findings, deterministic
test('Feature: codegeist-phase-advisor, Property 19: Consolidated output is bounded and deterministic', () => {
  // **Validates: Requirements 2.6, 14.3, 14.9**
  fc.assert(
    fc.property(setsArb({ maxPerSpecialist: 5 }), recipesArb, (sets, recipes) => {
      const { challenges, replies } = repliesFor(sets, recipes, ['maintain', 'revise', 'withdraw', 'merge']);
      fc.pre(sets.length > 0);
      const input = { ...base, sets, challenges, replies };
      const a = buildReport(input);
      const b = buildReport(input);
      assert.deepEqual(a, b);
      assert.deepEqual(buildReport({ ...input, sets: [...sets].reverse() }), a);
      assert.ok(shownAll(a).length <= 7);
      assert.ok(a.findings.length <= 7);
      assert.ok(a.notShownCount >= 0);
    }),
    RUNS,
  );
});

// @doppel:req R14 -- Property 19: Deep critical first, then descending weight
test('Feature: codegeist-phase-advisor, Property 19: Consolidated output is ordered, Deep critical first, then by descending weight', () => {
  // **Validates: Requirements 14.3, 14.9**
  // Scope: groups are read off the input by concernKey (unique evidence refs, actions outside the
  // conflict table, no merge replies), so the Deep critical groups are known without
  // re-implementing the merge. The report does not carry the Deep critical flag.
  fc.assert(
    fc.property(setsArb({ restricted: true, actions: FREE_ACTIONS, maxPerSpecialist: 5 }), recipesArb, (sets, recipes) => {
      const { challenges, replies } = repliesFor(sets, recipes, ['maintain', 'revise', 'withdraw']);
      const deepKeys = new Set(deepCriticals(sets).map((f) => f.concernKey));
      const r = buildReport({ ...base, sets, challenges, replies });
      for (const list of [r.findings, r.genericChecks]) {
        const flags = list.map((f) => deepKeys.has(f.concernKey));
        const firstPlain = flags.indexOf(false);
        if (firstPlain >= 0) assert.ok(!flags.slice(firstPlain).includes(true), 'Deep critical findings come first');
        for (let i = 1; i < list.length; i++) {
          if (flags[i] === flags[i - 1]) assert.ok(list[i - 1].weight >= list[i].weight, 'weights descend');
        }
      }
      // A Deep critical finding is cut only when there are more than 7 of them.
      if (deepKeys.size <= 7) {
        const shownKeys = new Set(r.findings.map((f) => f.concernKey));
        for (const k of deepKeys) assert.ok(shownKeys.has(k));
      }
    }),
    RUNS,
  );
});

// ------------------------------------------------------------------ Property 35

// @doppel:req R24 -- Property 35: severity never exceeds the Strictness
test('Feature: codegeist-phase-advisor, Property 35: Severity never exceeds the Strictness', () => {
  // **Validates: Requirements 24.4, 24.6**
  const MAX = { soft: 'low', moderate: 'high', strict: 'critical' };
  const findingArb = fc.record({
    severity: fc.constantFrom(...SEVERITIES),
    origin: fc.constantFrom('org-specific', 'generic'),
    depthLevel: fc.constantFrom('Deep', 'Partial', 'Generic'),
    weight: fc.nat(8),
    concernKey: fc.constantFrom(...CONCERN_KEYS),
  });
  const styleArb = fc.constantFrom(...Object.keys(STYLE_PROFILES), 'unknown-style');
  // IssueLayer of the design: a requirement is a custom (profile-mapped) layer.
  const layerArb = fc.constantFrom('initiative', 'epic', 'work-item', 'sub-task', 'custom', undefined);
  const check = (before, after, level) => {
    assert.equal(after.length, before.length, 'nothing is dropped');
    after.forEach((f, i) => {
      assert.ok(sevIdx(f.severity) >= sevIdx(MAX[level]), `${f.severity} is within ${level}`);
      if (sevIdx(before[i].severity) >= sevIdx(MAX[level])) assert.deepEqual(f, before[i]);
      else assert.equal(f.severity, MAX[level]);
      assert.equal(f.concernKey, before[i].concernKey);
    });
  };
  fc.assert(
    fc.property(fc.array(findingArb, { maxLength: 10 }), styleArb, layerArb, fc.constantFrom('soft', 'moderate', 'strict'), (fs, style, layer, level) => {
      check(fs, capSeverity(fs, level), level);
      const applied = capSeverity(fs, style, layer);
      const expected = style === 'hybrid'
        ? (['initiative', 'epic', 'custom'].includes(layer) ? 'strict' : 'moderate')
        : strictnessFor(style, layer);
      check(fs, applied, expected);
    }),
    RUNS,
  );
});

// @doppel:end block=coordinator
