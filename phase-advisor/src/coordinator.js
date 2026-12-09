import { createHash } from 'node:crypto';
import { createRunLedger } from './ledger.js';
import { panelDepth } from './depth.js';
import {
  runSpecialists as defaultRunSpecialists,
  answerChallenges as defaultAnswerChallenges,
  loadDefinitions,
} from './panel.js';
import {
  SEVERITIES, SPECIALIST_IDS, MAX_REPORT_FINDINGS, validateConsolidatedReport,
} from './schemas.js';
import { strictnessFor, maxSeverityFor } from './lifecycle.js';

// @doppel:begin block=coordinator req=R13,R14,R18,R24 design=codegeist-phase-advisor/auto-advice

/*
 * Coordinator: queue consumer. Round 0 (panel), deterministic reconciliation,
 * at most one challenge round, deterministic resolution and ranking. Only the
 * specialists' replies involve a model; everything here is a pure function of the
 * finding sets and replies, so the same inputs give the same report.
 *
 * Choices where the design leaves room:
 *  - A finding is "generic" when its origin is generic or its specialist's depth is
 *    Generic. Generic findings are capped at medium unless another specialist has an
 *    org-specific finding on the same concern; a Deep critical finding is never capped.
 *  - A Deep critical finding stays in `findings` even when it is generic, so it is
 *    never moved to the collapsed section.
 *  - capSeverity is the last step before ranking. A finding above the maximum of the Strictness
 *    is lowered to it (Req 24.6). That includes a Deep critical finding under soft or moderate
 *    Strictness, because the Strictness forbids critical there. Such a finding is still never
 *    dropped, never moved to the generic section and never cut by the output cap (Req 14.6).
 *  - A deterministic guard runs on every member before grouping: claim phrases (compliance,
 *    certification, enforcement) are neutralised (Req 18.3) and a member whose action asks the
 *    app to change Jira data is dropped (Req 14.12).
 *  - The output cap is 7 in total (findings plus generic checks). Deep critical
 *    findings rank first; they are cut only if there are more than 7 of them, which
 *    the report schema cannot hold.
 */

export const MAX_CHALLENGES_PER_SPECIALIST = 3;
export const MAX_CHALLENGES_TOTAL = 8;
export const SEVERITY_SCORE = { critical: 8, high: 4, medium: 2, low: 1 };
export const DEPTH_FACTOR = { Deep: 1.0, Partial: 0.6, Generic: 0.3 };
export const ORIGIN_FACTOR = { 'org-specific': 1.0, generic: 0.5 };
export const TIE_RATIO = 0.1;
export const GENERIC_CAP = 'medium';
// Pairs of action keys that cannot both be followed.
export const CONFLICT_TABLE = [
  ['release-now', 'hold-for-safety-case'],
  ['release-now', 'complete-test-evidence'],
  ['skip-review', 'complete-review'],
];

const sevIdx = (s) => SEVERITIES.indexOf(s);
const specIdx = (s) => SPECIALIST_IDS.indexOf(s);
const round4 = (n) => Math.round(n * 10000) / 10000;
const uniq = (list) => [...new Set(list)];
const cmpMember = (a, b) => specIdx(a.specialist) - specIdx(b.specialist) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// @doppel:req R14 -- weight = severity score x specialist depth factor x origin factor
export function weightOf(severity, depthLevel, origin) {
  return round4((SEVERITY_SCORE[severity] ?? 1) * (DEPTH_FACTOR[depthLevel] ?? DEPTH_FACTOR.Generic) * (ORIGIN_FACTOR[origin] ?? ORIGIN_FACTOR.generic));
}

const isDeepCritical = (m) => m.depth === 'Deep' && m.severity === 'critical';

/** Flattens the sets into members in a fixed order (specialist order, then id). */
export function membersOf(sets) {
  const out = [];
  for (const set of Array.isArray(sets) ? sets : []) {
    const depth = set?.depth?.level ?? 'Generic';
    for (const f of set?.findings ?? []) {
      out.push({
        ...f,
        evidence: (f.evidence ?? []).map((e) => ({ ...e })),
        depth,
        origin: f.origin === 'generic' || depth === 'Generic' ? 'generic' : 'org-specific',
        deepCritical: depth === 'Deep' && f.severity === 'critical',
      });
    }
  }
  return out.sort(cmpMember);
}

// ---------------------------------------------------------------- de-duplication

// @doppel:req R14 -- de-duplicate: same concern key, or a shared evidence reference and the same action key
/** Groups members; `edges` are extra [idA, idB] unions (merge replies). */
export function groupMembers(members, edges = []) {
  const parent = members.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const union = (a, b) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb); };
  for (let i = 0; i < members.length; i++) {
    for (let j = i + 1; j < members.length; j++) {
      const a = members[i]; const b = members[j];
      if (a.concernKey === b.concernKey) union(i, j);
      else if (a.actionKey === b.actionKey && a.evidence.some((e) => b.evidence.some((x) => x.ref === e.ref))) union(i, j);
    }
  }
  for (const [x, y] of edges) {
    const i = members.findIndex((m) => m.id === x);
    const j = members.findIndex((m) => m.id === y);
    if (i >= 0 && j >= 0) union(i, j);
  }
  const groups = new Map();
  members.forEach((m, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(m);
  });
  return [...groups.values()];
}

/** Severity used for ranking: a generic member is capped unless an org-specific member of another specialist is in the group. */
function effectiveSeverities(group) {
  const out = new Map();
  for (const m of group) {
    const rescued = group.some((o) => o.origin === 'org-specific' && o.specialist !== m.specialist);
    const capped = m.origin === 'generic' && !m.deepCritical && !rescued && sevIdx(m.severity) < sevIdx(GENERIC_CAP);
    out.set(m.id, capped ? GENERIC_CAP : m.severity);
  }
  return out;
}

const memberWeight = (m, eff) => weightOf(eff.get(m.id), m.depth, m.origin);
const position = (m, eff) => `${m.specialist}: ${eff.get(m.id)} - ${m.recommendedAction}`;

// ---------------------------------------------------------------- resolution of a group

/**
 * Applies the conflict rules to one group of duplicates and returns one finding.
 * Rules: 1 org-specific beats generic; 2 higher weight wins; 3 Deep critical is never
 * downgraded; 4 equal or within 10 percent keeps both as an open conflict, stricter first.
 */
// @doppel:req R14 -- conflict rules 1 to 4 inside a merged group
export function resolveGroup(group) {
  const eff = effectiveSeverities(group);
  const w = (m) => memberWeight(m, eff);
  const idxs = group.map((m) => sevIdx(eff.get(m.id)));
  const conflict = Math.max(...idxs) - Math.min(...idxs) >= 2;
  const rank = (a, b) => (a.origin !== b.origin ? (a.origin === 'org-specific' ? -1 : 1) : w(b) - w(a) || cmpMember(a, b));
  const sorted = [...group].sort(rank);
  let winner = sorted[0];
  let severity;
  let openConflict = null;
  const deep = group.filter((m) => m.deepCritical).sort((a, b) => w(b) - w(a) || cmpMember(a, b));
  if (deep.length) {
    winner = deep[0];
    severity = 'critical';
  } else if (!conflict) {
    winner = [...group].sort((a, b) => w(b) - w(a) || cmpMember(a, b))[0];
    severity = SEVERITIES[Math.min(...idxs)];
  } else {
    const rival = sorted.find((m) => Math.abs(sevIdx(eff.get(m.id)) - sevIdx(eff.get(winner.id))) >= 2);
    if (rival && rival.origin === winner.origin && Math.abs(w(winner) - w(rival)) < TIE_RATIO * Math.max(w(winner), w(rival)) + 1e-9) {
      const [strict, other] = sevIdx(eff.get(winner.id)) <= sevIdx(eff.get(rival.id)) ? [winner, rival] : [rival, winner];
      winner = strict;
      severity = eff.get(strict.id);
      openConflict = { positions: [position(strict, eff), position(other, eff)] };
    } else severity = eff.get(winner.id);
  }
  const origin = group.some((m) => m.origin === 'org-specific') ? 'org-specific' : 'generic';
  const evidence = [];
  for (const m of group) for (const e of m.evidence) if (!evidence.some((x) => x.ref === e.ref)) evidence.push({ kind: e.kind, ref: e.ref });
  const depthLevel = ['Deep', 'Partial', 'Generic'].find((l) => group.some((m) => m.depth === l)) ?? 'Generic';
  return {
    id: winner.id,
    concernKey: winner.concernKey,
    actionKey: winner.actionKey,
    severity,
    title: winner.title,
    recommendedAction: winner.recommendedAction,
    origin,
    contributors: uniq(group.map((m) => m.specialist)).sort((a, b) => specIdx(a) - specIdx(b)),
    evidence: origin === 'generic' ? [] : evidence,
    weight: weightOf(severity, depthLevel, origin),
    depthLevel,
    openConflict,
    deepCritical: group.some((m) => m.deepCritical),
    memberIds: group.map((m) => m.id),
  };
}

/** Resolves mutually exclusive actions between two findings of different groups. */
// @doppel:req R14 -- conflict rules 1, 2, 3 and 4 between findings whose actions exclude each other
export function resolveActionConflicts(findings, table = CONFLICT_TABLE) {
  const exclusive = (a, b) => table.some(([x, y]) => (a === x && b === y) || (a === y && b === x));
  const dropped = new Set();
  const out = findings.map((f) => ({ ...f }));
  const pos = (f) => `${f.contributors.join('+')}: ${f.severity} - ${f.recommendedAction}`;
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) {
      const a = out[i]; const b = out[j];
      if (dropped.has(i) || dropped.has(j) || !exclusive(a.actionKey, b.actionKey)) continue;
      const stricter = sevIdx(a.severity) <= sevIdx(b.severity) ? [a, b, i, j] : [b, a, j, i];
      let loser = null; let keep = null;
      if (a.origin !== b.origin) { [keep, loser] = a.origin === 'org-specific' ? [[a, i], [b, j]] : [[b, j], [a, i]]; }
      else if (Math.abs(a.weight - b.weight) < TIE_RATIO * Math.max(a.weight, b.weight) + 1e-9) {
        const positions = [pos(stricter[0]), pos(stricter[1])];
        if (a.deepCritical && b.deepCritical) { a.openConflict = { positions }; b.openConflict = { positions }; continue; }
        const loserIdx = stricter[3];
        const keeper = stricter[0];
        if (out[loserIdx].deepCritical) { a.openConflict = { positions }; b.openConflict = { positions }; continue; }
        keeper.openConflict = { positions };
        dropped.add(loserIdx);
        continue;
      } else { [keep, loser] = a.weight >= b.weight ? [[a, i], [b, j]] : [[b, j], [a, i]]; }
      if (loser[0].deepCritical) {
        const positions = [pos(stricter[0]), pos(stricter[1])];
        a.openConflict = { positions }; b.openConflict = { positions };
      } else dropped.add(loser[1]);
    }
  }
  return out.filter((_, i) => !dropped.has(i));
}

// ---------------------------------------------------------------- challenges

/**
 * Plans the challenges of round 1 from the round 0 sets. Conflict challenges go to the
 * lower-weight side; a critical finding that is generic gets a needs-evidence challenge.
 * At most 3 per specialist and 8 in total; the rest are resolved by the rules without a reply.
 */
// @doppel:req R14 -- challenges: at most 3 per specialist and 8 in total
export function planChallenges(sets, table = CONFLICT_TABLE) {
  const members = membersOf(sets);
  const groups = groupMembers(members);
  const cands = [];
  const seen = new Set();
  const add = (to, findingId, kind, counterpartFindingId) => {
    if (seen.has(findingId)) return;
    seen.add(findingId);
    cands.push({ to, findingId, kind, counterpartFindingId });
  };
  for (const g of groups) {
    const eff = effectiveSeverities(g);
    for (let i = 0; i < g.length; i++) {
      for (let j = i + 1; j < g.length; j++) {
        const a = g[i]; const b = g[j];
        if (a.specialist === b.specialist || Math.abs(sevIdx(eff.get(a.id)) - sevIdx(eff.get(b.id))) < 2) continue;
        const [win, lose] = memberWeight(a, eff) >= memberWeight(b, eff) ? [a, b] : [b, a];
        if (lose.deepCritical) continue;
        add(lose.specialist, lose.id, 'conflict', win.id);
      }
    }
  }
  const resolved = groups.map(resolveGroup);
  for (let i = 0; i < resolved.length; i++) {
    for (let j = i + 1; j < resolved.length; j++) {
      const a = resolved[i]; const b = resolved[j];
      if (!table.some(([x, y]) => (a.actionKey === x && b.actionKey === y) || (a.actionKey === y && b.actionKey === x))) continue;
      const [win, lose] = a.weight >= b.weight ? [a, b] : [b, a];
      const to = lose.contributors[0];
      if (lose.deepCritical || win.contributors.length === 1 && win.contributors[0] === to) continue;
      add(to, lose.id, 'conflict', win.id);
    }
  }
  for (const m of members) if (m.severity === 'critical' && m.origin === 'generic') add(m.specialist, m.id, 'needs-evidence', null);

  const perSpecialist = new Map();
  const out = [];
  for (const c of cands) {
    if (out.length >= MAX_CHALLENGES_TOTAL) break;
    const n = perSpecialist.get(c.to) ?? 0;
    if (n >= MAX_CHALLENGES_PER_SPECIALIST) continue;
    perSpecialist.set(c.to, n + 1);
    out.push({ id: `c${out.length + 1}`, ...c });
  }
  return out;
}

// ---------------------------------------------------------------- replies

/**
 * Applies the replies to the members. Returns { members, edges }. Only a reply from the
 * addressed specialist to an existing challenge counts, once. A withdraw or a downgrade
 * of a Deep critical finding is ignored (rule 3); other withdrawals are honoured (rule 5).
 */
// @doppel:req R14 -- one reply round: maintain, revise, withdraw or merge; Deep critical is never withdrawn or downgraded
export function applyReplies(members, challenges, replies) {
  const byId = new Map((challenges ?? []).map((c) => [c.id, c]));
  const answered = new Set();
  const alive = members.map((m) => ({ ...m, evidence: m.evidence.map((e) => ({ ...e })) }));
  const edges = [];
  for (const r of replies ?? []) {
    const c = byId.get(r?.challengeId);
    if (!c || answered.has(c.id) || r.from !== c.to) continue;
    answered.add(c.id);
    const m = alive.find((x) => x.id === c.findingId);
    if (!m || m.removed) continue;
    if (r.stance === 'withdraw') {
      if (!m.deepCritical) m.removed = true;
    } else if (r.stance === 'revise') {
      if (r.newSeverity && !m.deepCritical) m.severity = r.newSeverity;
      if (typeof r.newText === 'string' && r.newText.trim()) m.recommendedAction = r.newText.trim();
    } else if (r.stance === 'merge' && r.mergeInto) {
      edges.push([m.id, r.mergeInto]);
    }
    for (const e of r.extraEvidence ?? []) {
      if (!m.evidence.some((x) => x.ref === e.ref)) m.evidence.push({ kind: e.kind, ref: e.ref });
    }
    if (m.origin === 'generic' && m.evidence.length && m.depth !== 'Generic' && r.stance !== 'withdraw') m.origin = 'org-specific';
  }
  return { members: alive.filter((m) => !m.removed), edges };
}

// ---------------------------------------------------------------- guards and cap

// Claim phrases and what they become. Longer phrases come first.
export const CLAIM_PHRASES = [
  [/\b(?:guarantee[sd]?|ensure[sd]?|ensuring|certif(?:y|ies|ied|ying)|prove[sd]?|confirm(?:s|ed)?)\s+(?:full\s+)?compliance\b/gi, 'supports a review of compliance'],
  [/\b(?:fully\s+|100%\s+)?compliant\b/gi, 'to be checked against the standard'],
  [/\bcomplies\s+with\b/gi, 'is to be checked against'],
  [/\bcertified\b/gi, 'to be reviewed'],
  [/\bcertif(?:y|ies|ying|ication)\b/gi, 'review'],
  [/\benforce[sd]?\b|\benforcing\b/gi, 'recommend'],
];

// @doppel:req R18 -- no finding text claims to enforce a process or to certify compliance
/** Neutralises claim phrases in a text. Pure and deterministic. */
export function guardClaims(text) {
  let out = String(text ?? '');
  for (const [re, to] of CLAIM_PHRASES) out = out.replace(re, to);
  return out;
}

const WRITE_VERB = '(?:set|change|update|edit|transition|move|assign|reassign|close|resolve|delete|create|modify|label|relabel|link|reopen)';
const APP_ACTOR = '(?:the\\s+)?(?:phase[ -]?advisor|advisor|app|bot|assistant|tool|system|automation)';
const JIRA_WRITE_PATTERNS = [
  new RegExp(`\\b${APP_ACTOR}\\s+(?:should|must|shall|will|can|could|needs?\\s+to|to)?\\s*(?:automatically\\s+)?${WRITE_VERB}\\b`, 'i'),
  new RegExp(`\\b(?:ask|let|have|make|tell|allow|instruct)\\s+${APP_ACTOR}\\s+(?:to\\s+)?${WRITE_VERB}\\b`, 'i'),
  new RegExp(`\\bauto(?:matically)?[- ]?${WRITE_VERB}\\b`, 'i'),
];

// @doppel:req R14 -- a recommended action that asks the app to change Jira data is dropped
export function asksJiraWrite(text) {
  const t = String(text ?? '');
  return JIRA_WRITE_PATTERNS.some((re) => re.test(t));
}

/** Drops members whose action asks the app to write to Jira; neutralises claim phrases in the shown texts. */
export function guardMembers(members) {
  return members
    .filter((m) => !asksJiraWrite(m.recommendedAction) && !asksJiraWrite(m.title))
    .map((m) => ({ ...m, title: guardClaims(m.title), recommendedAction: guardClaims(m.recommendedAction) }));
}

// @doppel:req R24 -- no finding exceeds the maximum severity of the Strictness (soft low, moderate high, strict critical)
/**
 * Lowers each finding above the maximum severity of the Strictness to that maximum and
 * recomputes its weight. `strictness` is 'soft' | 'moderate' | 'strict', or a style name
 * resolved with `layer` through the Lifecycle model (hybrid: strict for the epic and
 * requirement layers, moderate below). It never drops a finding, a Deep critical one included.
 */
export function capSeverity(findings, strictness, layer) {
  const level = ['soft', 'moderate', 'strict'].includes(strictness) ? strictness : strictnessFor(strictness, layer);
  const maxIdx = sevIdx(maxSeverityFor(level));
  return findings.map((f) => {
    if (sevIdx(f.severity) >= maxIdx) return f;
    const severity = SEVERITIES[maxIdx];
    return { ...f, severity, weight: weightOf(severity, f.depthLevel ?? 'Generic', f.origin) };
  });
}

// ---------------------------------------------------------------- report

/** Hash of the sorted (concernKey, severity, actionKey) tuples of the shown findings. */
// @doppel:req R14 -- fingerprint of the report content
export function fingerprintOf(shown) {
  const lines = shown.map((f) => `${f.concernKey}|${f.severity}|${f.actionKey}`).sort();
  return createHash('sha256').update(lines.join('\n')).digest('hex');
}

const ranked = (a, b) => (b.deepCritical ? 1 : 0) - (a.deepCritical ? 1 : 0)
  || b.weight - a.weight
  || sevIdx(a.severity) - sevIdx(b.severity)
  || (a.concernKey < b.concernKey ? -1 : a.concernKey > b.concernKey ? 1 : 0)
  || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Deterministic reconciliation and ranking. `sets` are the valid FindingSets of round 0;
 * `challenges` and `replies` are those of round 1 (empty when none were needed).
 */
// @doppel:req R2,R13,R14 -- merge, resolve, rank, cap at 7 and count what is not shown
export function buildReport({
  issueKey, phase, transitionKey, sets, challenges = [], replies = [], rounds, table = CONFLICT_TABLE, style, layer, strictness,
}) {
  const orderedSets = [...sets].sort((a, b) => specIdx(a.specialist) - specIdx(b.specialist));
  const applied = applyReplies(membersOf(orderedSets), challenges, replies);
  const guarded = guardMembers(applied.members);
  const kept = new Set(guarded.map((m) => m.id));
  const edges = applied.edges.filter(([x, y]) => kept.has(x) && kept.has(y));
  let findings = resolveActionConflicts(groupMembers(guarded, edges).map(resolveGroup), table);
  // Last step before ranking (Req 24.6): the given strictness, else the one of the style and layer.
  // With neither a strictness nor a style given, nothing is capped.
  const level = strictness ?? (style ? strictnessFor(style, layer) : null);
  if (level) findings = capSeverity(findings, level, layer);
  findings = findings.sort(ranked);

  const shown = findings.slice(0, MAX_REPORT_FINDINGS);
  const notShownCount = findings.length - shown.length;
  const strip = ({ id, actionKey, deepCritical, memberIds, depthLevel, ...rest }) => rest;
  const isGenericCheck = (f) => f.origin === 'generic' && !f.deepCritical;
  const depths = orderedSets.map((s) => (s.abstain
    ? { specialist: s.specialist, level: 'Abstained', missing: [] }
    : { specialist: s.specialist, level: s.depth.level, missing: [...(s.depth.missing ?? [])] }));
  const report = {
    issueKey,
    phase,
    transitionKey,
    panelDepth: panelDepth(orderedSets.filter((s) => !s.abstain).map((s) => s.depth)),
    specialistDepths: depths,
    findings: shown.filter((f) => !isGenericCheck(f)).map(strip),
    genericChecks: shown.filter(isGenericCheck).map(strip),
    notShownCount,
    rounds: rounds ?? (challenges.length ? 2 : 1),
    fingerprint: fingerprintOf(shown),
  };
  const checked = validateConsolidatedReport(report);
  if (!checked.ok) throw new Error(`invalid ConsolidatedReport: ${checked.errors[0]}`);
  return checked.value;
}

// ---------------------------------------------------------------- queue consumer

/**
 * Creates the queue consumer. Injectable:
 *   ledger          run ledger (default: Forge storage)
 *   prepare(job)    -> { phase, context(def), enabled?, defs? }: the phase decision and the per-specialist context
 *   runSpecialists, answerChallenges, defs  the panel (defaults: src/panel.js)
 *   publish(report, { job, unavailable }) -> optional { status, reason } handed to the ledger
 *   now()
 * Returns { handle(job) }. It never throws: a failure marks the run failed in the ledger.
 */
// @doppel:req R13,R14 -- consume a job: resume from the checkpoint, round 0, challenges, one reply round, report
export function createCoordinator(deps = {}) {
  const ledger = deps.ledger ?? createRunLedger();
  const runSpecialists = deps.runSpecialists ?? defaultRunSpecialists;
  const answerChallenges = deps.answerChallenges ?? defaultAnswerChallenges;
  const now = deps.now ?? (() => Date.now());
  const table = deps.conflictTable ?? CONFLICT_TABLE;

  async function handle(job) {
    const key = job?.transitionKey;
    if (!key) return { status: 'ignored', reason: 'no-transition-key' };
    const rec = await ledger.getRun(key);
    if (!rec) return { status: 'ignored', reason: 'no-run' };
    if (!['claimed', 'running'].includes(rec.status)) return { status: 'ignored', reason: `already-${rec.status}` };
    try {
      await ledger.setStatus(key, 'running', null, now());
      const prep = await deps.prepare(job);
      const defs = prep.defs ?? deps.defs ?? loadDefinitions();
      const phase = prep.phase;
      let cp = await ledger.getCheckpoint(key);
      let contexts = null;

      if (!cp) {
        const r0 = await runSpecialists({
          phase, defs, context: prep.context, enabled: prep.enabled ?? null, llm: deps.llm ?? null, model: deps.model,
        });
        contexts = r0.contexts ?? null;
        if (r0.sets.length === 0) {
          if (r0.failed.length) {
            await ledger.markFailed(key, 'every specialist failed', now());
            return { status: 'failed', reason: 'every specialist failed', unavailable: r0.failed };
          }
          await ledger.setStatus(key, 'skipped', 'no-specialists', now());
          return { status: 'skipped', reason: 'no-specialists' };
        }
        cp = { stage: 'round0', sets: r0.sets, failed: r0.failed };
        await ledger.saveCheckpoint(key, cp, now());
      }

      if (cp.stage === 'round0') {
        const challenges = planChallenges(cp.sets, table);
        let replies = [];
        if (challenges.length) {
          if (!contexts) {
            contexts = new Map();
            for (const topic of uniq(challenges.map((c) => c.to))) {
              const def = defs.find((d) => d.topic === topic);
              if (def) contexts.set(topic, await prep.context(def));
            }
          }
          const r1 = await answerChallenges({
            challenges, sets: cp.sets, defs, contexts, phase, llm: deps.llm ?? null, model: deps.model,
          });
          replies = r1.replies ?? [];
        }
        cp = { ...cp, stage: 'round1', challenges, replies };
        await ledger.saveCheckpoint(key, cp, now());
      }

      const report = buildReport({
        issueKey: job.issueKey, phase, transitionKey: key, sets: cp.sets,
        challenges: cp.challenges, replies: cp.replies, table,
        style: prep.style, layer: prep.layer, strictness: prep.strictness,
      });
      const unavailable = cp.failed ?? [];
      if (!deps.publish) {
        await ledger.setStatus(key, 'skipped', 'no-publisher', now());
        return { status: 'skipped', reason: 'no-publisher', report, unavailable };
      }
      const out = await deps.publish(report, { job, unavailable });
      return { status: out?.status ?? 'done', reason: out?.reason ?? null, report, unavailable };
    } catch (err) {
      const reason = String(err?.message ?? err);
      try { await ledger.markFailed(key, reason, now()); } catch { /* keep the original reason */ }
      // Up to 3 attempts in total (Req 15.12): the ledger counts them; after the third the run stays failed.
      const retryable = typeof ledger.canRetry === 'function' ? await ledger.canRetry(key).catch(() => false) : false;
      return { status: 'failed', reason, retryable };
    }
  }

  return { handle };
}

// @doppel:end block=coordinator
