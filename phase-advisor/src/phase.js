import { LIFECYCLE_PHASES, mapPhaseName } from './lifecycle.js';

// @doppel:begin block=context-actions req=R1,R2,R3,R4,R13,R20 design=codegeist-phase-advisor/evidence

/** The seven lifecycle phases, in order. Old five-phase names map onto these through LifecycleModel. */
export const PHASES = LIFECYCLE_PHASES;

/** Where a phase decision came from, in the order the sources are tried. */
export const PHASE_SOURCES = ['override', 'profile-map', 'name-pattern', 'status-category', 'unknown'];

export const ISSUE_LAYERS = ['initiative', 'epic', 'work-item', 'sub-task', 'custom'];

// Order matters: the first matching pattern wins, so "In Review" is a review
// status even though a later pattern could match other words in the name.
const STATUS_PATTERNS = [
  ['done', /\b(done|closed|resolved|complete\w*|cancel+ed)\b/i],
  ['deliver', /\b(releas|deliver|deploy|ship|roll ?out|go[- ]?live)\w*/i],
  ['review', /\b(review|approv|accept|sign[- ]?off)\w*/i],
  ['test', /\b(test|qa|verif|validat|integrat)\w*/i],
  ['design', /\b(design|architect|specif)\w*/i],
  ['implementation', /\b(progress|develop|implement|coding|build)\w*/i],
  ['requirements', /\b(change|request|requirement|triage|backlog|new|open|to ?do|analy|impact|refine|select)\w*/i],
];

const HIERARCHY_LAYERS = new Map([[2, 'initiative'], [1, 'epic'], [0, 'work-item'], [-1, 'sub-task']]);
const NAME_LAYERS = [
  ['initiative', /^initiative$/i],
  ['epic', /^epic$/i],
  ['sub-task', /^sub-?task$/i],
  ['work-item', /^(story|task|bug|improvement|spike)$/i],
];

const key = (s) => String(s ?? '').trim().toLowerCase();

function lookup(record, name) {
  if (!record || typeof record !== 'object' || !name) return null;
  const hit = Object.entries(record).find(([k]) => key(k) === key(name));
  return hit ? mapPhaseName(hit[1]) : null;
}

// @doppel:req R20 -- the issue layer comes from the hierarchy level or a profile mapping for custom types
/**
 * Decides the issue layer. A profile `layerMap` (issue type -> layer, or 'custom')
 * wins, then the hierarchy level, then well-known type names; other types are custom.
 */
export function inferLayer({ issueType, hierarchyLevel, layerMap } = {}) {
  const mapped = layerMap && typeof layerMap === 'object'
    ? Object.entries(layerMap).find(([k]) => key(k) === key(issueType))?.[1]
    : undefined;
  if (ISSUE_LAYERS.includes(mapped)) return mapped;
  if (typeof hierarchyLevel === 'number' && HIERARCHY_LAYERS.has(hierarchyLevel)) return HIERARCHY_LAYERS.get(hierarchyLevel);
  const named = NAME_LAYERS.find(([, re]) => re.test(String(issueType ?? '').trim()));
  if (named) return named[0];
  return issueType ? 'custom' : 'work-item';
}

// @doppel:req R1,R20 -- fixed order: override, profile map per issue type, name pattern, status category, unknown
/**
 * Infers the lifecycle phase of an issue from its workflow status.
 * Workflows differ per team, so the result states where it came from
 * (`source`, one of PHASE_SOURCES, and `basis`, a sentence) and the Agent is
 * told to confirm with the user when it is only a guess.
 *
 * `profileMap` is `{ byIssueType?: {type: {status: phase}}, statuses?, issueTypes? }`;
 * phases may use old or new names.
 */
export function inferPhase({
  statusName = '', statusCategoryKey = '', override, issueType, hierarchyLevel, layerMap, profileMap,
} = {}) {
  const layer = inferLayer({ issueType, hierarchyLevel, layerMap });
  const result = (phase, source, basis, confident) => ({ phase, source, basis, confident, layer });

  const overridden = mapPhaseName(override);
  if (overridden) return result(overridden, 'override', 'stated by the user', true);

  const mapped =
    lookup(profileMap?.byIssueType?.[Object.keys(profileMap?.byIssueType ?? {}).find((k) => key(k) === key(issueType))], statusName) ??
    lookup(profileMap?.statuses, statusName) ??
    lookup(profileMap?.issueTypes, issueType);
  if (mapped) return result(mapped, 'profile-map', `mapped by the project profile for status "${statusName}"`, true);

  for (const [phase, pattern] of STATUS_PATTERNS) {
    if (pattern.test(statusName)) {
      return result(phase, 'name-pattern', `inferred from status name "${statusName}"`, true);
    }
  }

  if (statusCategoryKey === 'done') {
    return result('done', 'status-category', 'inferred from the Done status category', true);
  }
  if (statusCategoryKey === 'new') {
    return result('requirements', 'status-category', 'inferred from the To Do status category', false);
  }
  if (statusCategoryKey === 'indeterminate') {
    return result('implementation', 'status-category', 'inferred from the In Progress status category', false);
  }

  return result('unknown', 'unknown', `status "${statusName}" does not map to a known phase`, false);
}

// @doppel:end block=context-actions
