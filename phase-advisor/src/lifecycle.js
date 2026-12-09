import defaultModel from './data/lifecycle-model.json' with { type: 'json' };
import styleProfiles from './data/style-profiles.json' with { type: 'json' };

// @doppel:begin block=lifecycle-model req=R1,R19,R21,R22,R24 design=codegeist-phase-advisor/evidence

export const LIFECYCLE_PHASES = defaultModel.phases.map((p) => p.phase);
export const DEFAULT_MODEL = defaultModel;
export const STYLE_PROFILES = styleProfiles;

const SPECIALIST_IDS = [
  'safety-compliance',
  'requirements-traceability',
  'quality-testing',
  'delivery-readiness',
  'dependencies-integration',
];
const EVIDENCE_KINDS = ['link', 'field', 'page', 'graph', 'dev'];
const MAX_SEVERITY = { soft: 'low', moderate: 'high', strict: 'critical' };

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.length > 0;
const isPhase = (v) => LIFECYCLE_PHASES.includes(v);

function validAction(a) {
  return (
    isObj(a) &&
    isStr(a.id) &&
    isStr(a.label) &&
    Array.isArray(a.evidence) &&
    a.evidence.every((e) => isObj(e) && EVIDENCE_KINDS.includes(e.kind) && isStr(e.name))
  );
}

function validStringList(v) {
  return Array.isArray(v) && v.every(isStr);
}

function validPhaseMap(m) {
  const okRecord = (r) => isObj(r) && Object.entries(r).every(([k, v]) => isStr(k) && isPhase(v));
  return isObj(m) && (m.statuses === undefined || okRecord(m.statuses)) && (m.issueTypes === undefined || okRecord(m.issueTypes));
}

// @doppel:req R22 -- a malformed admin mapping is rejected as a whole
/** Returns true when the admin override has the expected shape. */
export function isValidOverride(o) {
  if (!isObj(o)) return false;
  if (o.phaseMap !== undefined && !validPhaseMap(o.phaseMap)) return false;
  if (o.allowedBackward !== undefined) {
    if (!Array.isArray(o.allowedBackward)) return false;
    if (!o.allowedBackward.every((a) => isObj(a) && isPhase(a.from) && isPhase(a.to))) return false;
  }
  if (o.phases !== undefined) {
    if (!isObj(o.phases)) return false;
    for (const [phase, def] of Object.entries(o.phases)) {
      if (!isPhase(phase) || !isObj(def)) return false;
      if (def.actions !== undefined && !(Array.isArray(def.actions) && def.actions.every(validAction))) return false;
      if (def.entry !== undefined && !validStringList(def.entry)) return false;
      if (def.exit !== undefined && !validStringList(def.exit)) return false;
      if (def.specialists !== undefined && !(validStringList(def.specialists) && def.specialists.every((s) => SPECIALIST_IDS.includes(s)))) return false;
    }
  }
  return true;
}

// @doppel:req R1 -- old five-phase names map to the seven lifecycle phases
/**
 * Maps a phase name (old or new) to a lifecycle phase. New names map to
 * themselves; an unknown name returns null.
 */
export function mapPhaseName(name, model = defaultModel) {
  if (typeof name !== 'string') return null;
  const key = name.trim().toLowerCase();
  if (isPhase(key)) return key;
  const mapped = model?.oldNames?.[key];
  return isPhase(mapped) ? mapped : null;
}

function normalizeStyle(style) {
  return isStr(style) && Object.hasOwn(styleProfiles, style) ? style : null;
}

// @doppel:req R24 -- the per-style table of phases, specialists, triggers, checks and strictness
/** Returns the style profile for a style name, or null for unknown styles. */
export function getStyleProfile(style) {
  const key = normalizeStyle(style);
  return key ? styleProfiles[key] : null;
}

// @doppel:req R24 -- strictness per style, and per issue layer for hybrid
export function strictnessFor(style, layer) {
  const profile = getStyleProfile(style);
  if (!profile) return 'moderate';
  return profile.strictnessByLayer?.[layer] ?? profile.strictness;
}

/** Highest severity a finding may carry under a strictness. */
export function maxSeverityFor(strictness) {
  return MAX_SEVERITY[strictness] ?? MAX_SEVERITY.moderate;
}

// @doppel:req R24 -- trigger set per style, and per issue layer for hybrid
export function triggerSetFor(style, layer) {
  const profile = getStyleProfile(style);
  if (!profile) return ['status'];
  return [...(profile.triggersByLayer?.[layer] ?? profile.triggers)];
}

/** Check ids that apply to a style (and issue layer for hybrid). */
export function checksFor(style, layer) {
  const profile = getStyleProfile(style);
  if (!profile) return [];
  return [...(profile.checksByLayer?.[layer] ?? profile.checks)];
}

function selectSpecialists(phaseDef, profile, adminList) {
  if (adminList) return [...adminList];
  if (!profile) return [...phaseDef.specialists];
  const allowed = new Set([...profile.specialists, ...(profile.alwaysOn ?? [])]);
  return phaseDef.specialists.filter((s) => allowed.has(s));
}

// @doppel:req R19,R22,R24 -- merge defaults and admin override, filter by style; admin values win
/**
 * Builds the effective lifecycle model. Pure.
 * - `defaults`: the default model (lifecycle-model.json shape)
 * - `override`: admin override from `lifecycle:{projectKey}`, or null/undefined
 * - `style`: a management style name; unknown styles apply no style filter
 * A malformed override is ignored and reported in `missing`.
 */
export function loadModel(defaults = defaultModel, override, style) {
  const missing = [];
  let admin = null;
  if (override !== undefined && override !== null) {
    if (isValidOverride(override)) admin = override;
    else missing.push('lifecycle override');
  }

  const styleName = normalizeStyle(style);
  const profile = styleName ? styleProfiles[styleName] : null;
  const adminPhases = admin?.phases ?? {};

  const phases = [];
  for (const def of defaults.phases) {
    if (profile && !profile.phases.includes(def.phase)) continue;
    const a = Object.hasOwn(adminPhases, def.phase) ? adminPhases[def.phase] : {};
    const actions = a.actions
      ? a.actions.map((x) => ({ ...x, source: 'admin' }))
      : def.actions.map((x) => ({ ...x, source: x.source ?? 'default' }));
    phases.push({
      phase: def.phase,
      entry: a.entry ? [...a.entry] : [...def.entry],
      exit: a.exit ? [...a.exit] : [...def.exit],
      actions,
      specialists: selectSpecialists(def, profile, a.specialists),
      styles: [...def.styles],
      source: a.actions || a.entry || a.exit || a.specialists ? 'admin' : 'default',
    });
  }

  const phaseMap = admin?.phaseMap
    ? { statuses: { ...(admin.phaseMap.statuses ?? {}) }, issueTypes: { ...(admin.phaseMap.issueTypes ?? {}) }, source: 'admin' }
    : { statuses: {}, issueTypes: {}, source: 'derived' };

  return {
    version: defaults.version,
    style: styleName ?? 'unknown',
    phases,
    allowedBackward: (admin?.allowedBackward ?? defaults.allowedBackward).map((x) => ({ ...x })),
    oldNames: { ...defaults.oldNames },
    phaseMap,
    strictness: strictnessFor(styleName),
    triggers: triggerSetFor(styleName),
    depthCap: profile?.depthCap ?? null,
    source: admin ? 'admin' : 'default',
    missing,
  };
}

// @doppel:end block=lifecycle-model
