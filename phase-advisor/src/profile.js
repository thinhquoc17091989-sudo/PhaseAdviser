import weights from './data/style-weights.json' with { type: 'json' };
import { LIFECYCLE_PHASES, getStyleProfile, strictnessFor } from './lifecycle.js';
import { inferPhase } from './phase.js';
import { isValidSetupState } from './profile-store.js';

// @doppel:begin block=profile-builder req=R10,R21,R23 design=codegeist-phase-advisor/evidence
const STYLES = ['scrum', 'kanban', 'v-model-regulated', 'hybrid', 'ad-hoc', 'unknown'];
const SCORED = ['scrum', 'kanban', 'v-model-regulated'];
const rank = (s) => {
  const i = weights.tieOrder.indexOf(s);
  return i < 0 ? weights.tieOrder.length : i;
};

// Weight entry for a signal: "name=value" first, then plain "name" when the value is truthy.
function weightKey(signal) {
  const exact = `${signal.name}=${signal.value}`;
  if (weights.signals[exact]) return exact;
  const v = signal.value;
  const on = v === true || (typeof v === 'number' && v > 0) || (typeof v === 'string' && v !== '');
  return on && weights.signals[signal.name] ? signal.name : null;
}

// Highest weight per style over the alternatives of one signal name, so the
// denominator never counts mutually exclusive values twice.
function maxPerStyle() {
  const byName = {};
  for (const [key, w] of Object.entries(weights.signals)) {
    const name = key.split('=')[0];
    byName[name] ??= {};
    for (const [style, n] of Object.entries(w)) byName[name][style] = Math.max(byName[name][style] ?? 0, n);
  }
  const max = Object.fromEntries(SCORED.map((s) => [s, 0]));
  for (const per of Object.values(byName)) for (const [s, n] of Object.entries(per)) max[s] += n;
  return { max, names: Object.keys(byName) };
}

const emptyScores = () => Object.fromEntries(STYLES.map((s) => [s, 0]));

// @doppel:req R21 -- classify the management style from weighted signals; admin style wins (R21.2, R21.3, R21.5, R21.6)
export function classifyStyle(signals, adminStyle) {
  if (adminStyle && STYLES.includes(adminStyle) && adminStyle !== 'unknown') {
    return {
      style: adminStyle, confidence: 1, scores: emptyScores(), evidence: [], missingSignals: [], source: 'admin',
    };
  }
  const list = Array.isArray(signals) ? signals.filter((s) => s && typeof s.name === 'string') : [];
  const { max, names } = maxPerStyle();
  const raw = Object.fromEntries(SCORED.map((s) => [s, 0]));
  const used = []; // { signal, key }
  for (const s of list) {
    if (s.present === false) continue;
    const key = weightKey(s);
    if (!key) continue;
    used.push({ s, key });
    for (const [style, n] of Object.entries(weights.signals[key])) raw[style] += n;
  }
  const scores = emptyScores();
  for (const st of SCORED) scores[st] = max[st] > 0 ? Math.min(1, raw[st] / max[st]) : 0;

  const seen = new Set(list.filter((s) => s.present !== false).map((s) => s.name));
  const missingSignals = names.filter((n) => !seen.has(n)).sort();

  const order = [...SCORED].sort((a, b) => scores[b] - scores[a] || rank(a) - rank(b));
  const [top, second] = order;
  const { hybridMin, hybridGap, adHocMax } = weights.thresholds;

  let style;
  let confidence;
  let deciding;
  if (used.length === 0) {
    style = 'unknown'; confidence = 0; deciding = [];
  } else if (scores[top] < adHocMax) {
    style = 'ad-hoc'; confidence = scores[top]; deciding = [top];
  } else if (scores[top] >= hybridMin && scores[second] >= hybridMin && scores[top] - scores[second] <= hybridGap) {
    style = 'hybrid'; confidence = scores[top]; deciding = [top, second];
  } else {
    style = top; confidence = scores[top] - scores[second]; deciding = [top];
  }
  const evidence = used
    .filter(({ key }) => deciding.some((d) => weights.signals[key][d]))
    .map(({ s, key }) => ({
      name: s.name,
      value: s.value,
      supports: Object.keys(weights.signals[key]).sort((a, b) => rank(a) - rank(b)),
      weight: Math.max(...Object.values(weights.signals[key])),
      present: true,
    }))
    .sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name));
  return { style, confidence, scores, evidence, missingSignals, source: 'derived' };
}

/*
 * Process profile, style scanner and setup answer.
 *
 * Reads go through an injected `client` so the logic runs without Forge:
 *   client.jira(path, init)        -> fetch-like response (ok, status, json())
 *   client.confluence(path, init)  -> fetch-like response
 *   client.graph(projectKey)       -> optional; resolves relation types ({ type } or strings)
 * A call that throws, is denied or returns a non-ok status records its signal as missing.
 */
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.length > 0;
const sortedUnique = (list) => [...new Set(list.filter(isStr))].sort();
const sortedRecord = (rec) => Object.fromEntries(Object.entries(rec).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
const round4 = (n) => Math.round(n * 10000) / 10000;
const field = (value, source) => ({ value, source });

export const SETUP_PROMPT = 'Setup is not completed: open the project settings page and confirm the management style so advice can follow your process.';
const LOW_CONFIDENCE = 0.5;
export const scanKey = (projectKey) => `scan:${projectKey}`;

const LIST_FIELDS = ['components', 'linkTypes', 'processPages', 'relationTypes'];
const MAP_FIELDS = ['statusMap', 'issueTypeMap'];

function validMap(m) {
  return isObj(m) && Object.entries(m).every(([k, v]) => isStr(k) && LIFECYCLE_PHASES.includes(v));
}

// @doppel:req R10 -- an admin profile is well formed, or it is ignored and reported missing (R10.5)
export function isValidAdminProfile(p) {
  if (!isObj(p)) return false;
  for (const f of MAP_FIELDS) if (p[f] !== undefined && !validMap(p[f])) return false;
  for (const f of LIST_FIELDS) if (p[f] !== undefined && !(Array.isArray(p[f]) && p[f].every(isStr))) return false;
  return true;
}

/**
 * Merges derived data and the admin profile into a ProcessProfile. Pure and deterministic:
 * keys and lists are sorted, nothing is undefined, so the result survives a JSON round trip.
 * Every field records its source; an admin value replaces the derived one on conflict.
 *
 * derived: { statusMap, issueTypeMap, components, linkTypes, processPages, relationTypes, style, missing }
 * admin: AdminProcessProfile ({ statusMap?, issueTypeMap?, lists..., style? }) or null
 */
// @doppel:req R10 -- buildProcessProfile: admin first, source per field, failed source recorded missing (R10.1-R10.5, R10.8)
export function buildProcessProfile({ derived = {}, admin = null, signals } = {}) {
  const d = isObj(derived) ? derived : {};
  const missing = new Set((Array.isArray(d.missing) ? d.missing : []).filter(isStr));
  let adm = null;
  if (admin !== null && admin !== undefined) {
    if (isValidAdminProfile(admin)) adm = admin;
    else missing.add('admin profile');
  }

  const profile = {};
  for (const f of MAP_FIELDS) {
    const out = {};
    const dm = validMap(d[f]) ? d[f] : {};
    for (const [k, v] of Object.entries(dm)) out[k] = field(v, 'derived');
    for (const [k, v] of Object.entries(adm?.[f] ?? {})) out[k] = field(v, 'admin');
    profile[f] = sortedRecord(out);
  }
  for (const f of LIST_FIELDS) {
    const useAdmin = Array.isArray(adm?.[f]);
    const list = useAdmin ? adm[f] : Array.isArray(d[f]) ? d[f] : [];
    profile[f] = field(sortedUnique(list), useAdmin ? 'admin' : 'derived');
  }

  const adminStyle = adm && isStr(adm.style) && STYLES.includes(adm.style) ? adm.style : undefined;
  if (adminStyle || Array.isArray(signals)) {
    profile.style = classifyStyle(signals ?? [], adminStyle);
  } else if (isObj(d.style) && STYLES.includes(d.style.style)) {
    profile.style = JSON.parse(JSON.stringify({ ...d.style, source: 'derived' }));
  } else {
    profile.style = classifyStyle([]);
  }

  profile.missing = [...missing].sort();
  profile.completeness = round4(Math.max(0, 1 - profile.missing.length / 8));
  return profile;
}

const STATUS_CATEGORY = new Set(['new', 'indeterminate', 'done']);

async function call(fn, path, init) {
  try {
    const res = await fn(path, init);
    if (!res || res.ok !== true) return null;
    return await res.json();
  } catch {
    return null;
  }
}

const SCAN_SOURCES = ['project', 'board', 'sprint', 'workflow', 'issue type', 'link type', 'version', 'process pages', 'relation types'];

/**
 * Collects style signals for one project. Never throws; a source that cannot be read adds its name
 * to `missing` and its signals are left out (present: false).
 */
// @doppel:req R21 -- style scanner: project, board, sprint, workflow, issue type, link type, version, process pages, graph (R21.1)
export async function collectStyleSignals(client, projectKey) {
  const key = encodeURIComponent(String(projectKey ?? ''));
  const signals = [];
  const missing = [];
  const inputs = { statuses: [], issueTypes: [], linkTypes: [], processPages: [], relationTypes: [] };
  const add = (name, value) => signals.push({ name, value, supports: [], weight: 0, present: true });
  const lost = (source, ...names) => {
    missing.push(source);
    for (const n of names) signals.push({ name: n, value: false, supports: [], weight: 0, present: false });
  };

  const project = await call(client?.jira, `/rest/api/3/project/${key}`);
  if (project) {
    const managed = project.simplified === true || project.style === 'next-gen' ? 'team-managed' : 'company-managed';
    add('project_type', managed);
  } else lost('project', 'project_type');

  const boards = await call(client?.jira, `/rest/agile/1.0/board?projectKeyOrId=${key}&maxResults=50`);
  let board = null;
  if (boards && Array.isArray(boards.values)) {
    const list = [...boards.values].filter((b) => isObj(b)).sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
    board = list.find((b) => b.type === 'scrum') ?? list[0] ?? null;
    if (board && (board.type === 'scrum' || board.type === 'kanban')) add('board_type', board.type);
  } else lost('board', 'board_type');

  if (board?.type === 'scrum') {
    const sprints = await call(client?.jira, `/rest/agile/1.0/board/${encodeURIComponent(board.id)}/sprint?maxResults=50`);
    if (sprints && Array.isArray(sprints.values)) add('sprint_usage', sprints.values.length);
    else lost('sprint', 'sprint_usage');
  } else if (board?.type === 'kanban') {
    add('sprint_usage', 0);
  } else {
    // No board: sprint usage cannot be told apart from "not read".
    lost('sprint', 'sprint_usage');
  }

  const statuses = await call(client?.jira, `/rest/api/3/project/${key}/statuses`);
  if (Array.isArray(statuses)) {
    const sets = new Set();
    const seen = new Map();
    for (const t of statuses) {
      const names = (Array.isArray(t?.statuses) ? t.statuses : []).map((s) => s?.name).filter(isStr).sort();
      sets.add(names.join('|'));
      for (const s of Array.isArray(t?.statuses) ? t.statuses : []) {
        if (isStr(s?.name) && !seen.has(s.name)) seen.set(s.name, s?.statusCategory?.key ?? '');
      }
    }
    inputs.statuses = [...seen.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, category]) => ({ name, category }));
    add('workflow_per_issue_type', sets.size > 1);
  } else lost('workflow', 'workflow_per_issue_type');

  const typeUrl = project?.id ? `/rest/api/3/issuetype/project?projectId=${encodeURIComponent(project.id)}` : null;
  const types = typeUrl ? await call(client?.jira, typeUrl) : null;
  if (Array.isArray(types)) {
    const names = types.map((t) => t?.name).filter(isStr);
    inputs.issueTypes = sortedUnique(names);
    const any = (re) => names.some((n) => re.test(n));
    add('requirement_issue_type', any(/requirement/i));
    add('safety_issue_type', any(/safety|hazard/i));
    add('test_case_issue_type', any(/test\s*case/i));
    add('issue_hierarchy_epic_story', types.some((t) => t?.hierarchyLevel === 1) && types.some((t) => t?.hierarchyLevel === 0));
  } else lost('issue type', 'requirement_issue_type', 'safety_issue_type', 'test_case_issue_type', 'issue_hierarchy_epic_story');

  const links = await call(client?.jira, '/rest/api/3/issueLinkType');
  if (links && Array.isArray(links.issueLinkTypes)) {
    inputs.linkTypes = sortedUnique(links.issueLinkTypes.map((l) => l?.name));
    add('tested_by_links', links.issueLinkTypes.some((l) => /test/i.test(`${l?.name} ${l?.inward} ${l?.outward}`)));
  } else lost('link type', 'tested_by_links');

  const versions = await call(client?.jira, `/rest/api/3/project/${key}/versions`);
  if (Array.isArray(versions)) add('versions_used', versions.length > 0);
  else lost('version', 'versions_used');

  const cql = 'type = page AND (text ~ "ASPICE" OR text ~ "ISO 26262" OR text ~ "V-model" OR title ~ "definition of done")';
  const pages = await call(client?.confluence, `/wiki/rest/api/search?cql=${encodeURIComponent(cql)}&limit=10`);
  if (pages && Array.isArray(pages.results)) {
    const titles = pages.results.map((r) => r?.content?.title ?? r?.title).filter(isStr);
    inputs.processPages = sortedUnique(titles);
    add('regulated_process_pages', pages.results.some((r) => /aspice|26262|v-model/i.test(`${r?.content?.title ?? r?.title ?? ''} ${r?.excerpt ?? ''}`)));
  } else lost('process pages', 'regulated_process_pages');

  if (typeof client?.graph === 'function') {
    let rel = null;
    try {
      rel = await client.graph(projectKey);
    } catch {
      rel = null;
    }
    if (Array.isArray(rel)) inputs.relationTypes = sortedUnique(rel.map((r) => (typeof r === 'string' ? r : r?.type)));
    else missing.push('relation types');
  } else missing.push('relation types');

  return { signals, missing: [...new Set(missing)].sort(), inputs };
}

function suggestedPhaseMap(inputs) {
  const statuses = {};
  for (const s of inputs.statuses ?? []) {
    const r = inferPhase({ statusName: s.name, statusCategoryKey: STATUS_CATEGORY.has(s.category) ? s.category : '' });
    if (r.phase !== 'unknown') statuses[s.name] = r.phase;
  }
  const issueTypes = {};
  for (const t of inputs.issueTypes ?? []) {
    if (/requirement/i.test(t)) issueTypes[t] = 'requirements';
    else if (/test\s*case/i.test(t)) issueTypes[t] = 'test';
  }
  return { statuses: sortedRecord(statuses), issueTypes: sortedRecord(issueTypes) };
}

/**
 * Scans one project: signals, classification (admin style wins), pre-filled phase map.
 * A source that could not be read lowers the confidence in proportion to the sources lost.
 */
// @doppel:req R21 -- scan: classify, lower confidence for missing sources, admin style wins (R21.2, R21.5)
export async function scanProject(client, projectKey, { adminStyle, now } = {}) {
  const { signals, missing, inputs } = await collectStyleSignals(client, projectKey);
  const style = classifyStyle(signals, adminStyle);
  if (style.source === 'derived' && missing.length > 0) {
    const lostShare = Math.min(1, missing.length / SCAN_SOURCES.length);
    style.confidence = round4(style.confidence * (1 - 0.5 * lostShare));
  }
  style.missingSignals = [...new Set([...style.missingSignals, ...missing.map((m) => `source: ${m}`)])].sort();
  const scan = {
    projectKey: String(projectKey),
    style,
    signals: signals.filter((s) => s.present),
    missing,
    suggestedPhaseMap: suggestedPhaseMap(inputs),
    inputs: {
      issueTypes: inputs.issueTypes, linkTypes: inputs.linkTypes,
      processPages: inputs.processPages, relationTypes: inputs.relationTypes,
    },
    scannedAt: Number.isFinite(now) ? now : null,
  };
  return JSON.parse(JSON.stringify(scan));
}

const validScan = (s) => isObj(s) && isObj(s.style) && STYLES.includes(s.style.style) && isObj(s.suggestedPhaseMap);

let defaultKvs = null;
async function forgeKvs() {
  if (!defaultKvs) defaultKvs = (await import('@forge/kvs')).kvs;
  return defaultKvs;
}

/** Reads the stored scan; a missing or malformed value gives null. */
export async function readStoredScan(projectKey, { kvs } = {}) {
  try {
    const v = await (kvs ?? (await forgeKvs())).get(scanKey(projectKey));
    return validScan(v) ? v : null;
  } catch {
    return null;
  }
}

async function adminStyleOf(store, projectKey) {
  if (!store) return undefined;
  const r = await store.getStyleOverride(projectKey);
  return r && !r.missing ? r.value : undefined;
}

/**
 * The `refresh-style` action: scans one project now and stores the result.
 * payload: { projectKey }. Returns the scan, or `{ error }` without response bodies.
 */
// @doppel:req R21 -- refresh-style action: refresh the style scan on demand (R21.4)
export async function refreshStyle(payload, { client, store, kvs, now = Date.now() } = {}) {
  const projectKey = typeof payload?.projectKey === 'string' ? payload.projectKey.trim() : '';
  if (!/^[A-Za-z][A-Za-z0-9_]{1,19}$/.test(projectKey)) return { error: 'Provide a valid Jira project key.' };
  const scan = await scanProject(client, projectKey, { adminStyle: await adminStyleOf(store, projectKey), now });
  try {
    await (kvs ?? (await forgeKvs())).set(scanKey(projectKey), scan);
  } catch {
    scan.missing = [...scan.missing, 'scan storage'].sort();
  }
  return scan;
}

/** Weekly refresh: scans every given project in key order; one failing project does not stop the rest. */
// @doppel:req R21 -- weekly scheduled refresh of the style scan (R21.4)
export async function refreshStyles(projectKeys, deps = {}) {
  const out = [];
  for (const k of sortedUnique(Array.isArray(projectKeys) ? projectKeys : [])) {
    try {
      out.push(await refreshStyle({ projectKey: k }, deps));
    } catch {
      out.push({ projectKey: k, error: 'The style scan failed.' });
    }
  }
  return out;
}

/**
 * Effective settings: a completed SetupState wins (source admin), then the scan.
 * `setup` is the store answer `{ value, missing }`, a SetupState, or null.
 * A malformed or absent SetupState gives the scan result and `setup.missing: true`.
 */
// @doppel:req R23 -- effective style, phase map, specialists and strictness: completed setup first, then the scan (R23.6)
export function resolveEffective(scan, setup) {
  const raw = isObj(setup) && 'missing' in setup && 'value' in setup ? (setup.missing ? null : setup.value) : setup;
  const state = isValidSetupState(raw) ? raw : null;
  const missing = !state;
  const completed = Boolean(state && state.completed === true);
  const detected = scan.style;
  const profile = getStyleProfile(detected.style);
  const scanSpecialists = profile ? [...profile.specialists] : [];
  const scanStrictness = strictnessFor(detected.style);

  if (!completed) {
    return {
      style: field(detected.style, detected.source === 'admin' ? 'admin' : 'derived'),
      confidence: detected.confidence,
      phaseMap: { statuses: sortedRecord(scan.suggestedPhaseMap.statuses ?? {}), issueTypes: sortedRecord(scan.suggestedPhaseMap.issueTypes ?? {}) },
      phaseMapSource: 'derived',
      specialists: field(sortedUnique(scanSpecialists), 'derived'),
      strictness: field(scanStrictness, 'derived'),
      setup: { completed, missing },
    };
  }
  const styleName = state.style ?? detected.style;
  const chosen = getStyleProfile(styleName);
  const base = state.style && chosen ? chosen.specialists : scanSpecialists;
  const toggles = isObj(state.specialists) ? state.specialists : {};
  const on = new Set(base);
  for (const [id, v] of Object.entries(toggles)) {
    if (v === true) on.add(id);
    else if (v === false) on.delete(id);
  }
  return {
    style: field(styleName, state.style ? 'admin' : detected.source === 'admin' ? 'admin' : 'derived'),
    confidence: state.style ? 1 : detected.confidence,
    phaseMap: {
      statuses: sortedRecord({ ...(scan.suggestedPhaseMap.statuses ?? {}), ...(state.phaseMap?.statuses ?? {}) }),
      issueTypes: sortedRecord({ ...(scan.suggestedPhaseMap.issueTypes ?? {}), ...(state.phaseMap?.issueTypes ?? {}) }),
    },
    phaseMapSource: 'admin',
    specialists: field(sortedUnique([...on]), 'admin'),
    strictness: field(state.strictness, 'admin'),
    setup: { completed: true, missing: false },
  };
}

/** What DepthScorer needs: the effective style and whether setup is completed (`assessDepth` context). */
// @doppel:req R23 -- report setup state to DepthScorer (R23.1)
export function depthContext(effective) {
  return {
    style: { style: effective.style.value, confidence: effective.confidence },
    setup: { completed: effective.setup.completed },
  };
}

/**
 * The detected-style answer for the settings page (`SetupView`). The scan is read from storage
 * or taken now when none is stored or `refresh` is set.
 */
// @doppel:req R23 -- SetupView: style, confidence, signals, pre-filled phase map, suggestions, setupRequired (R23.1-R23.4)
export async function getSetupView(projectKey, { client, store, kvs, refresh = false, now = Date.now() } = {}) {
  let scan = refresh ? null : await readStoredScan(projectKey, { kvs });
  if (!scan) scan = await refreshStyle({ projectKey }, { client, store, kvs, now });
  if (scan.error) return { error: scan.error };
  const setup = store ? await store.getSetupState(projectKey) : null;
  const effective = resolveEffective(scan, setup);
  const firstInstall = !setup || (setup.missing && setup.reason === 'not set');
  const setupRequired = !effective.setup.completed && (firstInstall || scan.style.confidence < LOW_CONFIDENCE || effective.setup.missing);
  return {
    detected: scan.style,
    signals: scan.signals,
    missing: scan.missing,
    suggestedPhaseMap: { statuses: scan.suggestedPhaseMap.statuses, issueTypes: scan.suggestedPhaseMap.issueTypes },
    suggestedSpecialists: sortedUnique(getStyleProfile(scan.style.style)?.specialists ?? []),
    suggestedStrictness: strictnessFor(scan.style.style),
    setupRequired,
    setupPrompt: setupRequired ? SETUP_PROMPT : null,
    effective,
  };
}
// @doppel:end block=profile-builder
