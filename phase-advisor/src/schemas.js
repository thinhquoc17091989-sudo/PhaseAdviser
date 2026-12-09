// @doppel:begin block=specialist-panel req=R9,R11,R13 design=codegeist-phase-advisor/auto-advice
import { LIFECYCLE_PHASES } from './lifecycle.js';

/*
 * Schemas of the four panel messages (design.md, Data Models):
 *   FindingSet (specialist -> coordinator), Challenge (coordinator -> specialist),
 *   Reply (specialist -> coordinator), ConsolidatedReport (coordinator output).
 * Each validator returns { ok: true, value } with a copy holding only the known
 * fields, or { ok: false, errors: [string] }. Unknown fields are dropped, so text
 * the model adds outside the schema never travels on.
 */

export const SEVERITIES = ['critical', 'high', 'medium', 'low'];
export const SPECIALIST_IDS = [
  'safety-compliance',
  'requirements-traceability',
  'quality-testing',
  'delivery-readiness',
  'dependencies-integration',
];
export const MAX_REPORT_FINDINGS = 7;
const EVIDENCE_KINDS = ['issue', 'page', 'graph', 'profile'];
const DEPTH_LEVELS = ['Deep', 'Partial', 'Generic'];
const STANCES = ['maintain', 'revise', 'withdraw', 'merge'];
const ORIGINS = ['org-specific', 'generic'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string';
const isNonEmpty = (v) => typeof v === 'string' && v.trim() !== '';
const isStrList = (v) => Array.isArray(v) && v.every(isStr);

function done(errors, value) {
  return errors.length ? { ok: false, errors } : { ok: true, value };
}

function evidenceList(list, path, errors) {
  if (!Array.isArray(list)) {
    errors.push(`${path} must be an array`);
    return [];
  }
  const out = [];
  list.forEach((e, i) => {
    if (!isObj(e) || !EVIDENCE_KINDS.includes(e.kind) || !isNonEmpty(e.ref)) {
      errors.push(`${path}[${i}] must be { kind, ref }`);
    } else out.push({ kind: e.kind, ref: e.ref });
  });
  return out;
}

function depthOf(d, path, errors, extraLevels = []) {
  if (!isObj(d) || ![...DEPTH_LEVELS, ...extraLevels].includes(d.level) || !isStrList(d.missing ?? [])) {
    errors.push(`${path} must be { level, missing }`);
    return { level: 'Generic', missing: [] };
  }
  const out = { level: d.level, missing: [...(d.missing ?? [])] };
  if (isStr(d.topic)) out.topic = d.topic;
  return out;
}

// @doppel:req R13 -- a Finding has severity, check text, origin and evidence; evidence is empty exactly when generic
export function validateFinding(f, path = 'finding') {
  const errors = [];
  if (!isObj(f)) return { ok: false, errors: [`${path} must be an object`] };
  for (const k of ['id', 'concernKey', 'actionKey', 'title', 'rationale', 'recommendedAction']) {
    if (!isNonEmpty(f[k])) errors.push(`${path}.${k} must be a non-empty string`);
  }
  if (!SPECIALIST_IDS.includes(f.specialist)) errors.push(`${path}.specialist is unknown`);
  if (!SEVERITIES.includes(f.severity)) errors.push(`${path}.severity is invalid`);
  if (!ORIGINS.includes(f.origin)) errors.push(`${path}.origin is invalid`);
  const evidence = evidenceList(f.evidence, `${path}.evidence`, errors);
  if (f.origin === 'generic' && evidence.length) errors.push(`${path} is generic but has evidence`);
  if (f.origin === 'org-specific' && evidence.length === 0 && Array.isArray(f.evidence)) {
    errors.push(`${path} is org-specific but has no evidence`);
  }
  return done(errors, {
    id: f.id,
    specialist: f.specialist,
    concernKey: f.concernKey,
    actionKey: f.actionKey,
    severity: f.severity,
    title: f.title,
    rationale: f.rationale,
    recommendedAction: f.recommendedAction,
    origin: f.origin,
    evidence,
  });
}

// @doppel:req R13,R14 -- FindingSet: depth, optional abstain, at most maxFindings findings
export function validateFindingSet(s, { maxFindings = 3 } = {}) {
  if (!isObj(s)) return { ok: false, errors: ['FindingSet must be an object'] };
  const errors = [];
  if (!SPECIALIST_IDS.includes(s.specialist)) errors.push('specialist is unknown');
  const depth = depthOf(s.depth, 'depth', errors);
  let abstain = null;
  if (s.abstain !== null && s.abstain !== undefined) {
    if (isObj(s.abstain) && isNonEmpty(s.abstain.reason)) abstain = { reason: s.abstain.reason };
    else errors.push('abstain must be null or { reason }');
  }
  const findings = [];
  if (!Array.isArray(s.findings)) errors.push('findings must be an array');
  else {
    if (s.findings.length > maxFindings) errors.push(`findings has more than ${maxFindings} items`);
    if (abstain && s.findings.length) errors.push('an abstaining specialist has no findings');
    s.findings.forEach((f, i) => {
      const r = validateFinding(f, `findings[${i}]`);
      if (!r.ok) errors.push(...r.errors);
      else if (r.value.specialist !== s.specialist) errors.push(`findings[${i}].specialist differs from the set`);
      else findings.push(r.value);
    });
  }
  return done(errors, { specialist: s.specialist, depth, abstain, findings });
}

export function validateChallenge(c) {
  if (!isObj(c)) return { ok: false, errors: ['Challenge must be an object'] };
  const errors = [];
  if (!isNonEmpty(c.id)) errors.push('id must be a non-empty string');
  if (!SPECIALIST_IDS.includes(c.to)) errors.push('to is unknown');
  if (!isNonEmpty(c.findingId)) errors.push('findingId must be a non-empty string');
  if (!['conflict', 'needs-evidence'].includes(c.kind)) errors.push('kind is invalid');
  const cp = c.counterpartFindingId ?? null;
  if (cp !== null && !isNonEmpty(cp)) errors.push('counterpartFindingId must be null or a string');
  if (c.kind === 'conflict' && cp === null) errors.push('a conflict challenge needs a counterpart');
  return done(errors, {
    id: c.id, to: c.to, findingId: c.findingId, kind: c.kind, counterpartFindingId: cp,
  });
}

// @doppel:req R14 -- a Reply is one of maintain, revise, withdraw or merge, with its data present
export function validateReply(r) {
  if (!isObj(r)) return { ok: false, errors: ['Reply must be an object'] };
  const errors = [];
  if (!isNonEmpty(r.challengeId)) errors.push('challengeId must be a non-empty string');
  if (!SPECIALIST_IDS.includes(r.from)) errors.push('from is unknown');
  if (!STANCES.includes(r.stance)) errors.push('stance is invalid');
  const newSeverity = r.newSeverity ?? null;
  if (newSeverity !== null && !SEVERITIES.includes(newSeverity)) errors.push('newSeverity is invalid');
  const newText = r.newText ?? null;
  if (newText !== null && !isStr(newText)) errors.push('newText must be null or a string');
  const mergeInto = r.mergeInto ?? null;
  if (mergeInto !== null && !isNonEmpty(mergeInto)) errors.push('mergeInto must be null or a string');
  if (r.stance === 'merge' && mergeInto === null) errors.push('a merge reply needs mergeInto');
  if (r.stance === 'revise' && newSeverity === null && newText === null) {
    errors.push('a revise reply needs newSeverity or newText');
  }
  if (!isStr(r.reason)) errors.push('reason must be a string');
  const extraEvidence = evidenceList(r.extraEvidence ?? [], 'extraEvidence', errors);
  return done(errors, {
    challengeId: r.challengeId, from: r.from, stance: r.stance, newSeverity, newText,
    mergeInto, reason: r.reason, extraEvidence,
  });
}

function consolidatedFinding(f, path, errors) {
  if (!isObj(f)) {
    errors.push(`${path} must be an object`);
    return null;
  }
  for (const k of ['concernKey', 'title', 'recommendedAction']) {
    if (!isNonEmpty(f[k])) errors.push(`${path}.${k} must be a non-empty string`);
  }
  if (!SEVERITIES.includes(f.severity)) errors.push(`${path}.severity is invalid`);
  if (!ORIGINS.includes(f.origin)) errors.push(`${path}.origin is invalid`);
  if (!Array.isArray(f.contributors) || f.contributors.length === 0
    || !f.contributors.every((c) => SPECIALIST_IDS.includes(c))) {
    errors.push(`${path}.contributors must list specialists`);
  }
  const evidence = evidenceList(f.evidence, `${path}.evidence`, errors);
  if (f.origin === 'generic' && evidence.length) errors.push(`${path} is generic but has evidence`);
  if (typeof f.weight !== 'number' || !Number.isFinite(f.weight)) errors.push(`${path}.weight must be a number`);
  let openConflict = null;
  if (f.openConflict !== null && f.openConflict !== undefined) {
    if (isObj(f.openConflict) && isStrList(f.openConflict.positions)) {
      openConflict = { positions: [...f.openConflict.positions] };
    } else errors.push(`${path}.openConflict must be null or { positions }`);
  }
  return {
    concernKey: f.concernKey, severity: f.severity, title: f.title,
    recommendedAction: f.recommendedAction, origin: f.origin,
    contributors: Array.isArray(f.contributors) ? [...f.contributors] : [],
    evidence, weight: f.weight, openConflict,
  };
}

// @doppel:req R14 -- ConsolidatedReport: at most 7 findings, one or two rounds, per-specialist depth
export function validateConsolidatedReport(r) {
  if (!isObj(r)) return { ok: false, errors: ['ConsolidatedReport must be an object'] };
  const errors = [];
  for (const k of ['issueKey', 'transitionKey', 'fingerprint']) {
    if (!isNonEmpty(r[k])) errors.push(`${k} must be a non-empty string`);
  }
  if (!LIFECYCLE_PHASES.includes(r.phase)) errors.push('phase is invalid');
  if (!DEPTH_LEVELS.includes(r.panelDepth)) errors.push('panelDepth is invalid');
  const specialistDepths = [];
  if (!Array.isArray(r.specialistDepths)) errors.push('specialistDepths must be an array');
  else {
    r.specialistDepths.forEach((d, i) => {
      if (!isObj(d) || !SPECIALIST_IDS.includes(d.specialist)
        || ![...DEPTH_LEVELS, 'Abstained'].includes(d.level) || !isStrList(d.missing)) {
        errors.push(`specialistDepths[${i}] must be { specialist, level, missing }`);
      } else specialistDepths.push({ specialist: d.specialist, level: d.level, missing: [...d.missing] });
    });
  }
  const list = (key) => {
    if (!Array.isArray(r[key])) {
      errors.push(`${key} must be an array`);
      return [];
    }
    return r[key].map((f, i) => consolidatedFinding(f, `${key}[${i}]`, errors)).filter(Boolean);
  };
  const findings = list('findings');
  const genericChecks = list('genericChecks');
  if (findings.length > MAX_REPORT_FINDINGS) errors.push(`findings has more than ${MAX_REPORT_FINDINGS} items`);
  if (!Number.isInteger(r.notShownCount) || r.notShownCount < 0) errors.push('notShownCount must be an integer >= 0');
  if (r.rounds !== 1 && r.rounds !== 2) errors.push('rounds must be 1 or 2');
  return done(errors, {
    issueKey: r.issueKey, phase: r.phase, transitionKey: r.transitionKey, panelDepth: r.panelDepth,
    specialistDepths, findings, genericChecks, notShownCount: r.notShownCount, rounds: r.rounds,
    fingerprint: r.fingerprint,
  });
}

const VALIDATORS = {
  FindingSet: validateFindingSet,
  Challenge: validateChallenge,
  Reply: validateReply,
  ConsolidatedReport: validateConsolidatedReport,
};

/** Parses a JSON string and validates it as the named message type. */
export function parseMessage(type, text) {
  const validate = VALIDATORS[type];
  if (!validate) return { ok: false, errors: [`unknown message type ${type}`] };
  let data;
  try {
    data = typeof text === 'string' ? JSON.parse(text) : text;
  } catch {
    return { ok: false, errors: ['not valid JSON'] };
  }
  return validate(data);
}
// @doppel:end block=specialist-panel
