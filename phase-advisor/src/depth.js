// @doppel:begin block=depth-scorer req=R9,R11,R13,R21,R23,R24 design=codegeist-phase-advisor/evidence
const ORDER = { Generic: 0, Partial: 1, Deep: 2 };
const LEVELS = ['Generic', 'Partial', 'Deep'];
const LOW_CONFIDENCE = 0.5;
const STYLE_MISSING = 'management style';
const SETUP_PROMPT = 'Setup is not completed: open the project settings page and confirm the management style so advice can follow your process.';

const count = (n) => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
const cap = (level, max) => (ORDER[level] > ORDER[max] ? max : level);

// @doppel:req R9 -- level from organization evidence counts; Generic with none, Deep only with workflow, 3 sources and an issue or page
function baseLevel(e) {
  const total = e.similarIssues + e.processPages + e.graphRelations;
  if (total === 0) return 'Generic';
  if (e.workflowKnown && total >= 3 && (e.similarIssues > 0 || e.processPages > 0)) return 'Deep';
  return 'Partial';
}

// @doppel:req R9,R13 -- what is missing, so the reader sees why the level is not higher
function missingItems(e) {
  const missing = [];
  if (e.similarIssues === 0) missing.push('similar issues');
  if (e.processPages === 0) missing.push('process pages');
  if (e.graphRelations === 0) missing.push('graph relations');
  if (!e.workflowKnown) missing.push('workflow');
  if (!e.gatesKnown) missing.push('gates');
  return missing;
}

// @doppel:req R21,R23,R24 -- style rule: unknown or low-confidence style (setup not done) and ad hoc cap at Partial
function styleRule(style, setup) {
  if (!style || typeof style !== 'object') return { capped: false, prompt: null };
  const completed = Boolean(setup && setup.completed);
  const name = style.style;
  const confidence = Number.isFinite(style.confidence) ? style.confidence : 0;
  if (name === 'ad-hoc') return { capped: true, prompt: completed ? null : SETUP_PROMPT };
  const unsure = name === 'unknown' || !name || confidence < LOW_CONFIDENCE;
  if (unsure && !completed) return { capped: true, prompt: SETUP_PROMPT };
  return { capped: false, prompt: null };
}

/**
 * Score depth for one answer or one topic.
 * evidence: { similarIssues, processPages, graphRelations, workflowKnown, gatesKnown, topic? }
 * context (optional): { style: { style, confidence }, setup: { completed } }
 * Without context.style no style rule applies (earlier contract).
 */
// @doppel:req R9,R21,R23,R24 -- assessDepth with optional topic, style cap and setup prompt
export function assessDepth(evidence = {}, context = {}) {
  const e = {
    similarIssues: count(evidence.similarIssues),
    processPages: count(evidence.processPages),
    graphRelations: count(evidence.graphRelations),
    workflowKnown: Boolean(evidence.workflowKnown),
    gatesKnown: Boolean(evidence.gatesKnown),
  };
  let level = baseLevel(e);
  const missing = missingItems(e);
  const rule = styleRule(context.style, context.setup);
  if (rule.capped) {
    level = cap(level, 'Partial');
    missing.push(STYLE_MISSING);
  }
  const out = { level, missing, setupPrompt: rule.prompt };
  if (typeof evidence.topic === 'string' && evidence.topic) out.topic = evidence.topic;
  return out;
}

// @doppel:req R9 -- panel depth: Deep if any non-abstaining specialist is Deep, else Partial if any is Partial, else Generic
export function panelDepth(assessments) {
  let best = 'Generic';
  for (const a of Array.isArray(assessments) ? assessments : []) {
    if (!a || a.abstained === true || a.level === 'Abstained' || !(a.level in ORDER)) continue;
    if (ORDER[a.level] > ORDER[best]) best = a.level;
  }
  return best;
}

// @doppel:req R9 -- render the depth line at the start of an answer
export function renderDepth(assessment) {
  const a = assessment || { level: 'Generic', missing: [], setupPrompt: null };
  const level = LEVELS.includes(a.level) ? a.level : 'Generic';
  const topic = a.topic ? ` (${a.topic})` : '';
  const lines = [`Depth${topic}: ${level}`];
  if (a.missing && a.missing.length) lines.push(`Missing: ${a.missing.join(', ')}`);
  if (a.setupPrompt) lines.push(a.setupPrompt);
  return lines.join('\n');
}

const refOf = (item) => (typeof item === 'string' ? item : item && typeof item.ref === 'string' ? item.ref : '');

/**
 * Label each risk org-specific (with a citation present in the evidence) or generic (null citation).
 * risks: { text, citation? }[] or strings; evidence: strings or { ref }[] (issue keys, page titles, relations).
 */
// @doppel:req R9,R11 -- labelRisks: origin org-specific only with a citation found in the evidence
export function labelRisks(risks, evidence) {
  const refs = [...new Set((Array.isArray(evidence) ? evidence : []).map(refOf).filter((r) => r.length > 0))];
  return (Array.isArray(risks) ? risks : []).map((risk) => {
    const text = typeof risk === 'string' ? risk : String((risk && risk.text) ?? '');
    const given = risk && typeof risk === 'object' && typeof risk.citation === 'string' ? risk.citation : null;
    const citation = given && refs.includes(given) ? given : refs.find((r) => text.includes(r)) ?? null;
    return citation ? { text, origin: 'org-specific', citation } : { text, origin: 'generic', citation: null };
  });
}
// @doppel:end block=depth-scorer
