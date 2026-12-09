import { readFile } from 'node:fs/promises';

// @doppel:begin block=config-guard req=R105,R107,R109,R111 design=phase-advisor-test-env/run-control
// Config loading and the allowlist guard. Task 3.2 adds preflight and fallback selection
// below the "preflight" comment, inside this same region (do not open a second region).

export const DEMO_ALLOWLIST = ['https://one-atlas-ibep.atlassian.net'];

const STYLES = ['scrum', 'kanban', 'vmodel', 'hybrid', 'adhoc'];

// Fields that must be present before any request. `allowlist` is judged by the guard
// (a missing or empty list is a refusal naming the site), not here.
const REQUIRED_STRINGS = ['siteUrl', 'twgProfile', 'spaceKey', 'resultsDir', 'reportSource'];
const REQUIRED_NUMBERS = ['graphWaitSeconds', 'pollTimeoutSeconds'];
const REQUIRED_STYLE_MAPS = ['projectKeys', 'domainSpaceKeys'];

export class ConfigError extends Error {
  constructor(message, fields = []) {
    super(message);
    this.name = 'ConfigError';
    this.fields = fields;
  }
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim() !== '';
}

// Returns the list of problems (empty when valid). Pure, no I/O.
export function validateConfig(config) {
  const problems = [];
  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    return ['config must be a JSON object'];
  }
  for (const f of REQUIRED_STRINGS) {
    if (!isNonEmptyString(config[f])) problems.push(`missing field: ${f}`);
  }
  for (const f of REQUIRED_NUMBERS) {
    if (!(typeof config[f] === 'number' && Number.isFinite(config[f]) && config[f] > 0)) {
      problems.push(`missing field: ${f}`);
    }
  }
  for (const f of REQUIRED_STYLE_MAPS) {
    const m = config[f];
    if (m === null || typeof m !== 'object' || Array.isArray(m)) {
      problems.push(`missing field: ${f}`);
      continue;
    }
    for (const s of STYLES) {
      if (!isNonEmptyString(m[s])) problems.push(`missing field: ${f}.${s}`);
    }
  }
  if (config.allowlist !== undefined && !Array.isArray(config.allowlist)) {
    problems.push('allowlist must be an array of site URLs');
  }
  // @doppel:req R108 -- optional list of the styles a run works on
  if (config.styles !== undefined && !(Array.isArray(config.styles) && config.styles.length > 0 && config.styles.every((s) => STYLES.includes(s)))) {
    problems.push(`styles must be a non-empty array of: ${STYLES.join(', ')}`);
  }
  return problems;
}

// Reads and validates the single config file. Throws ConfigError before any request is made.
// The file holds no secret; nothing is read from the environment.
export async function loadConfig(path) {
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch {
    throw new ConfigError(`config file not found or unreadable: ${path}`);
  }
  let config;
  try {
    config = JSON.parse(text);
  } catch {
    throw new ConfigError(`config file is not valid JSON: ${path}`);
  }
  const problems = validateConfig(config);
  if (problems.length > 0) {
    throw new ConfigError(`invalid config ${path}: ${problems.join('; ')}`, problems);
  }
  return config;
}

// Scheme and host compare case-insensitively; a trailing slash is ignored.
export function normalizeSite(url) {
  if (typeof url !== 'string') return '';
  return url.trim().replace(/\/+$/, '').toLowerCase();
}

// @doppel:req R105,R111 -- refuse an empty or missing allowlist and a site not on it, naming the URL
// Returns { ok: true, writeAllowed, site } or { ok: false, refusal } (a refusal maps to exit 2).
// Pure and synchronous, so it runs before the adapter exists. In dry-run the site is
// accepted but write permission is withheld.
export function checkAllowlist(config, { dryRun = false } = {}) {
  const site = config && typeof config.siteUrl === 'string' ? config.siteUrl : '';
  const list = config && Array.isArray(config.allowlist) ? config.allowlist : [];
  const allowed = list.map(normalizeSite).filter((s) => s !== '');
  if (allowed.length === 0) {
    return { ok: false, refusal: `allowlist is empty or missing; refusing site ${site || '(none)'}` };
  }
  if (!allowed.includes(normalizeSite(site))) {
    return { ok: false, refusal: `site ${site || '(none)'} is not in the allowlist` };
  }
  return { ok: true, writeAllowed: !dryRun, site: site.trim().replace(/\/+$/, '') };
}

// @doppel:req R105,R107,R109,R111 -- load the config, then return write permission or a refusal
export async function guard(configPath, { dryRun = false } = {}) {
  const config = await loadConfig(configPath);
  return { config, ...checkAllowlist(config, { dryRun }) };
}

// preflight: read-only checks through the adapter, then fallback selection.
export const SEED_MARKER = 'PA-TEST';
export const PROJECT_KEYS = ['PAS', 'PAK', 'PAV', 'PAH', 'PAA'];
export const LOGIN_MESSAGE = 'run `twg login`';

export const REQUIRED_ISSUE_TYPES = ['Requirement', 'Safety Goal', 'Test Case', 'Change Request'];
export const REQUIRED_LINK_TYPES = ['is tested by', 'implements', 'derived from', 'depends on'];
// The gated V-model workflow is detected by its gate statuses (read with the statuses query).
// Override with config.adminSetup.gatedStatuses when the administrator named them differently.
export const DEFAULT_GATED_STATUSES = ['Gate Review', 'Verified'];

// Closest existing type to use when the Admin_Setup is missing.
export const ISSUE_TYPE_FALLBACKS = {
  Requirement: 'Story',
  'Safety Goal': 'Story',
  'Test Case': 'Bug',
  'Change Request': 'Task',
};
export const LINK_TYPE_FALLBACKS = {
  'is tested by': 'Relates',
  implements: 'Relates',
  'derived from': 'Relates',
  'depends on': 'Blocks',
};
export const WORKFLOW_FALLBACK = 'default workflow';

// Read commands sent through the adapter (full twg command paths).
const OP_PROJECTS = 'jira space query';
const OP_ISSUE_TYPES = 'jira workitem types query';
const OP_LINK_TYPES = 'jira workitem link-types query';
const OP_STATUSES = 'jira space status query';
const OP_USERS = 'user search';

function asList(raw) {
  const result = raw && !Array.isArray(raw) && raw.data !== undefined ? raw.data : raw; // twg wraps answers in { data }
  if (Array.isArray(result)) return result;
  if (result && typeof result === 'object') {
    for (const k of ['values', 'items', 'nodes', 'results', 'spaces', 'projects', 'issueTypes',
      'linkTypes', 'issueLinkTypes', 'statuses', 'users']) {
      if (Array.isArray(result[k])) return result[k];
    }
  }
  return [];
}

function namesOf(result) {
  const out = [];
  const visit = (o) => {
    if (typeof o === 'string') out.push(o);
    else if (o && typeof o === 'object') {
      if (typeof o.name === 'string') out.push(o.name);
      if (Array.isArray(o.statuses)) o.statuses.forEach(visit); // statuses grouped by category or issue type
    }
  };
  asList(result).forEach(visit);
  return out;
}

const lower = (s) => String(s).trim().toLowerCase();
const hasName = (names, wanted) => names.some((n) => lower(n) === lower(wanted));

function describe(err) {
  return err && err.operation
    ? `${err.operation} failed with exit status ${err.exitStatus}`
    : 'request failed';
}

// Issue types of one project as { name, level, subtask } from a `jira workitem types query` answer.
// `level` is the project's hierarchyLevel (undefined when the answer carries none).
export function projectTypesOf(raw) {
  return asList(raw)
    .filter((t) => t && typeof t.name === 'string')
    .map((t) => ({
      name: t.name,
      level: Number.isFinite(t.hierarchyLevel) ? t.hierarchyLevel : undefined,
      subtask: t.subtask === true,
    }));
}

// @doppel:req R108,R109 -- per-project issue type choice: the project's own spelling when the wanted type exists
// (case-insensitive), else the fallback, else a type the project has (Task, then the first level-0 type)
// Returns { issueTypes: { wanted: actualName }, limitations }. Pure.
export function resolveProjectTypes(project, wanted, projectTypes, preferred = ISSUE_TYPE_FALLBACKS) {
  const find = (name) => projectTypes.find((t) => lower(t.name) === lower(name));
  const issueTypes = {};
  const limitations = [];
  for (const w of wanted) {
    const own = find(w);
    if (own) { issueTypes[w] = own.name; continue; }
    const fb = preferred[w];
    const chosen = (fb && find(fb))
      ?? find('Task')
      ?? projectTypes.find((t) => t.level === 0 && !t.subtask);
    if (!chosen) continue; // the project lists no usable type: leave the wanted name, the site will say
    issueTypes[w] = chosen.name;
    limitations.push(`${project}: issue type "${w}" missing: using ${chosen.name}`);
  }
  return { issueTypes, limitations };
}

// @doppel:req R109,R111 -- preflight: session, allowlist, project keys, accounts, admin setup; every failed check is listed
// Never writes. Returns { ok, exitCode, checks, failures, fallbacks, limitations, adminSetup }.
// A failed check makes ok false (exit 2). Missing admin setup is not a failure: it selects fallbacks.
export async function runPreflight(config, adapter, { dryRun = false, dummyAccounts } = {}) {
  const checks = [];
  const record = (id, ok, message) => checks.push({ id, ok, message });

  // 1. Session. A doctor failure (the adapter throws with no body) means no usable session.
  let connected = false;
  try {
    const answer = await adapter.run('doctor');
    const doctor = answer && answer.data && typeof answer.data === 'object' ? answer.data : answer; // twg wraps answers in { data }
    connected = Boolean(doctor && doctor.connectivity && doctor.connectivity.ok === true);
  } catch {
    connected = false;
  }
  record('session', connected, connected ? 'twg session connected' : `twg is not connected: ${LOGIN_MESSAGE}`);

  // 2. Allowlist (local, pure).
  const allow = checkAllowlist(config, { dryRun });
  record('allowlist', allow.ok, allow.ok ? `site ${allow.site} is allowlisted` : allow.refusal);

  // fallbacks.issueTypes is the default for a project that does not exist yet; fallbacks.projects[key] holds the
  // issue type choice of every project that already exists, decided from that project's own types.
  const fallbacks = { issueTypes: {}, linkTypes: {}, workflow: null, projects: {} };
  const existingKeys = [];
  const limitations = [];
  const adminSetup = { issueTypes: {}, linkTypes: {}, workflow: false };

  if (connected && allow.ok) {
    // 3. Project keys free or marked.
    try {
      const projects = asList(await adapter.run(OP_PROJECTS, {
        key: PROJECT_KEYS, expand: 'description', limit: 200,
      }));
      const bad = [];
      for (const key of PROJECT_KEYS) {
        const found = projects.find((p) => p && lower(p.key ?? '') === lower(key));
        if (found && !JSON.stringify(found).includes(SEED_MARKER)) bad.push(key);
        else if (found) existingKeys.push(key);
      }
      record('project-keys', bad.length === 0, bad.length === 0
        ? 'project keys PAS, PAK, PAV, PAH, PAA are free or carry the PA-TEST marker'
        : `project key ${bad.join(', ')} already exists without the ${SEED_MARKER} marker; refusing to touch it`);
    } catch (err) {
      record('project-keys', false, `could not read projects (${describe(err)})`);
    }

    // 4. Dummy accounts.
    const emails = dummyAccounts ?? config.dummyAccounts ?? [];
    const missing = [];
    let userReadFailed = null;
    for (const email of emails) {
      try {
        if (asList(await adapter.run(OP_USERS, { email, limit: 1 })).length === 0) missing.push(email);
      } catch (err) {
        userReadFailed = describe(err);
        break;
      }
    }
    if (userReadFailed) record('dummy-accounts', false, `could not read accounts (${userReadFailed})`);
    else {
      record('dummy-accounts', missing.length === 0, missing.length === 0
        ? 'dummy accounts present'
        : `dummy accounts missing: ${missing.join(', ')}`);
    }

    // 5. Admin setup detection through read commands. A failed read counts as "not provided".
    const read = async (op, flags) => {
      try {
        return namesOf(await adapter.run(op, flags));
      } catch {
        return [];
      }
    };
    // Issue types are per project (`--project` is required); ask the V-model project like the status read.
    // Before the first seed it does not exist yet, the read fails, and the fallbacks apply.
    const types = await read(OP_ISSUE_TYPES, { project: PROJECT_KEYS[2], limit: 200 });
    const links = await read(OP_LINK_TYPES, { first: 200 });
    const gated = config.adminSetup?.gatedStatuses ?? DEFAULT_GATED_STATUSES;
    const statuses = await read(OP_STATUSES, { idOrKey: PROJECT_KEYS[2] });
    for (const t of REQUIRED_ISSUE_TYPES) adminSetup.issueTypes[t] = hasName(types, t);
    for (const l of REQUIRED_LINK_TYPES) adminSetup.linkTypes[l] = hasName(links, l);
    adminSetup.workflow = gated.every((s) => hasName(statuses, s));

    // 5b. Issue types per existing project: each project decides its own fallbacks.
    for (const key of existingKeys) {
      let projectTypes;
      try {
        projectTypes = projectTypesOf(await adapter.run(OP_ISSUE_TYPES, { project: key, limit: 200 }));
      } catch { continue; }
      if (projectTypes.length === 0) continue;
      const res = resolveProjectTypes(key, REQUIRED_ISSUE_TYPES, projectTypes);
      fallbacks.projects[key] = { issueTypes: res.issueTypes };
      limitations.push(...res.limitations);
    }

    // 6. Fallback selection for each missing element, reported as a limitation.
    for (const t of REQUIRED_ISSUE_TYPES) {
      if (adminSetup.issueTypes[t]) continue;
      if (fallbacks.projects[PROJECT_KEYS[2]]) continue; // the V-model project exists: its own choice is above
      fallbacks.issueTypes[t] = ISSUE_TYPE_FALLBACKS[t];
      limitations.push(`issue type "${t}" missing: using ${ISSUE_TYPE_FALLBACKS[t]}`);
    }
    for (const l of REQUIRED_LINK_TYPES) {
      if (adminSetup.linkTypes[l]) continue;
      const preferred = LINK_TYPE_FALLBACKS[l];
      const chosen = links.length === 0 || hasName(links, preferred) ? preferred
        : (hasName(links, 'Relates') ? 'Relates' : links[0]);
      fallbacks.linkTypes[l] = chosen;
      limitations.push(`link type "${l}" missing: using ${chosen}`);
    }
    if (!adminSetup.workflow) {
      fallbacks.workflow = WORKFLOW_FALLBACK;
      limitations.push(`gated V-model workflow missing: using the ${WORKFLOW_FALLBACK}`);
    }
  }

  const failures = checks.filter((c) => !c.ok).map((c) => c.message);
  const ok = failures.length === 0;
  return { ok, exitCode: ok ? 0 : 2, checks, failures, fallbacks, limitations, adminSetup };
}
// @doppel:end block=config-guard
