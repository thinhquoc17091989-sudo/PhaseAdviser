import { LIFECYCLE_PHASES, mapPhaseName } from './lifecycle.js';

// @doppel:begin block=state-checker req=R20 design=codegeist-phase-advisor/evidence

export const STATE_CHECKS = [
  'category-mismatch',
  'resolution-not-done',
  'skipped-phase',
  'backward-move',
  'parent-ahead',
  'linked-open',
];

const DONE = 'done';
const CLOSING_PHASES = ['review', 'deliver', 'done'];
const present = (v) => v !== undefined && v !== null;

const idx = (phase) => LIFECYCLE_PHASES.indexOf(phase);
const phaseOf = (name, model) => mapPhaseName(name, model);
const issueRef = (ref) => ({ kind: 'issue', ref: String(ref) });

function usualPath(model) {
  const fromProfile = Array.isArray(model?.usualPath) ? model.usualPath.map((p) => phaseOf(p, model)).filter(Boolean) : [];
  if (fromProfile.length > 0) return fromProfile;
  const fromModel = Array.isArray(model?.phases) ? model.phases.map((p) => p.phase).filter((p) => idx(p) >= 0) : [];
  return fromModel.length > 0 ? fromModel : [...LIFECYCLE_PHASES];
}

function isAllowedBackward(model, from, to) {
  return (model?.allowedBackward ?? []).some((a) => a.from === from && a.to === to);
}

function transitions(changelog, model) {
  const out = [];
  for (const entry of changelog) {
    const from = phaseOf(entry?.from ?? entry?.fromPhase, model);
    const to = phaseOf(entry?.to ?? entry?.toPhase, model);
    if (from && to && from !== to) out.push({ from, to, at: entry.at ?? entry.created });
  }
  return out;
}

// @doppel:req R20 -- deterministic state checks; each finding carries evidence; missing input skips a check
/**
 * Checks the ticket state. Pure and deterministic.
 * - issue: { key, phase, statusCategoryKey, resolution }
 * - changelog: [{ from, to, at? }] status moves as phase names (old names are mapped)
 * - parent: { key, phase } or null; children: [{ key, phase, statusCategoryKey }]
 * - links: [{ type, key, statusCategoryKey }]
 * - model: effective lifecycle model (allowedBackward, optional usualPath)
 * Returns { findings: StateFinding[], notRun: { check, reason }[] }.
 * A check whose input is missing (undefined or null) is skipped and listed in notRun.
 */
export function checkState(issue, changelog, parent, children, links, model) {
  const findings = [];
  const notRun = [];
  const skip = (check, reason) => notRun.push({ check, reason });
  const add = (check, severity, evidence, detail) => findings.push({ check, severity, evidence, detail });

  const key = issue?.key ?? 'issue';
  const phase = phaseOf(issue?.phase, model);
  const category = issue?.statusCategoryKey;

  // 1
  if (!phase) skip('category-mismatch', 'issue phase missing');
  else if (!present(category)) skip('category-mismatch', 'status category missing');
  else if (category === DONE && phase !== DONE) {
    add('category-mismatch', 'medium', [issueRef(key)], `${key} has status category done but is in phase ${phase}`);
  } else if (category !== DONE && phase === DONE) {
    add('category-mismatch', 'medium', [issueRef(key)], `${key} is in phase done but its status category is ${category}`);
  }

  // 2
  if (!phase) skip('resolution-not-done', 'issue phase missing');
  else if (issue?.resolution === undefined) skip('resolution-not-done', 'resolution missing');
  else if (issue.resolution && idx(phase) < idx(DONE)) {
    add('resolution-not-done', 'medium', [issueRef(key)], `${key} has a resolution but is in phase ${phase}`);
  }

  // 3 and 4 read the changelog
  const moves = Array.isArray(changelog) ? transitions(changelog, model) : null;
  const path = usualPath(model);
  if (!moves) {
    skip('skipped-phase', 'changelog missing');
    skip('backward-move', 'changelog missing');
  } else {
    for (const m of moves) {
      const a = path.indexOf(m.from);
      const b = path.indexOf(m.to);
      if (a >= 0 && b - a > 1) {
        const skipped = path.slice(a + 1, b);
        add('skipped-phase', 'low', [issueRef(`${key}: ${m.from} -> ${m.to}`)], `${key} moved from ${m.from} to ${m.to} and skipped ${skipped.join(', ')}`);
      }
    }
    for (const m of moves) {
      if (idx(m.to) < idx(m.from)) {
        const allowed = isAllowedBackward(model, m.from, m.to);
        add('backward-move', allowed ? 'low' : 'medium', [issueRef(`${key}: ${m.from} -> ${m.to}`)],
          `${key} moved back from ${m.from} to ${m.to}${allowed ? ' (an allowed backward move)' : ' (not an allowed backward move)'}`);
      }
    }
  }

  // 5
  if (!Array.isArray(children)) skip('parent-ahead', 'children missing');
  else if (!parent?.key) skip('parent-ahead', 'parent missing');
  else {
    const parentPhase = phaseOf(parent.phase, model);
    if (!parentPhase) skip('parent-ahead', 'parent phase missing');
    else {
      const open = children
        .map((c) => ({ c, p: phaseOf(c?.phase, model) }))
        .filter(({ c, p }) => p && p !== DONE && c.statusCategoryKey !== DONE);
      if (open.length > 0) {
        const lowest = open.reduce((m, x) => (idx(x.p) < idx(m.p) ? x : m));
        if (idx(parentPhase) > idx(lowest.p)) {
          add('parent-ahead', 'medium', [issueRef(parent.key), issueRef(lowest.c.key)],
            `${parent.key} is in phase ${parentPhase} but ${lowest.c.key} is still in phase ${lowest.p}`);
        }
      }
    }
  }

  // 6
  if (!Array.isArray(links)) skip('linked-open', 'links missing');
  else if (!phase) skip('linked-open', 'issue phase missing');
  else if (CLOSING_PHASES.includes(phase)) {
    for (const l of links) {
      const type = String(l?.type ?? '').toLowerCase();
      const blocker = type.includes('is blocked by');
      const tested = type.includes('is tested by');
      if ((blocker || tested) && l.key && l.statusCategoryKey !== DONE) {
        add('linked-open', blocker ? 'high' : 'medium', [issueRef(key), issueRef(l.key)],
          `${key} is in phase ${phase} but ${blocker ? 'blocker' : 'test'} ${l.key} is not done`);
      }
    }
  }

  return { findings, notRun };
}

// @doppel:end block=state-checker
