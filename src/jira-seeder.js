import { MARKER } from './ledger.js';
import { projectTypesOf, resolveProjectTypes } from './config-guard.js';

// @doppel:begin block=jira-seeder req=R101,R102,R105,R108,R110,R111 design=phase-advisor-test-env/seeding
// Jira seeder: creates the five style projects, their boards, sprints, versions, components and issues
// through twg-adapter. Every created issue carries the PA-TEST label; every project description carries the
// marker. Commands confirmed with `twg <command> --help` (read-only):
//   jira space create --key --name --project-type-key --project-template-key --lead-account-id --description
//   jira space query --key              jira board query --project
//   jira sprint create --board-id --name --goal --start-date --end-date
//   jira sprint start|complete --id [--board-id --start-date --end-date]
//   jira space version create --key --name --released
//   jira space component create --key --name
//   jira workitem create --space --type --summary --description --description-format --assignee
//        --labels --parent       jira workitem update --id --fix-versions --components --story-points --sprint
//   jira workitem query --jql --fields --limit        whoami
// Deviation: issues are created one at a time with `jira workitem create`, not `create-bulk`: create-bulk takes
// one issue type per call and an undocumented --fields payload, and a child needs its parent's key first.
// Scenario data comes only from test-env/scenarios/ (passed in); nothing is hard-coded per scenario.

export const COMMANDS = {
  whoami: 'whoami',
  projectQuery: 'jira space query',
  projectCreate: 'jira space create',
  boardQuery: 'jira board query',
  sprintQuery: 'jira board sprints query',
  sprintCreate: 'jira sprint create',
  sprintStart: 'jira sprint start',
  sprintComplete: 'jira sprint complete',
  versionCreate: 'jira space version create',
  componentCreate: 'jira space component create',
  issueQuery: 'jira workitem query',
  issueCreate: 'jira workitem create',
  issueUpdate: 'jira workitem update',
};

// Company-managed: Scrum, V-model, Hybrid. Team-managed: Kanban and Ad hoc only (requirement 1.7 / 10.3).
// Override per site with config.projectTemplates = { company: {scrum, kanban, basic}, team: {...} }.
export const TEMPLATES = {
  company: {
    scrum: 'com.pyxis.greenhopper.jira:gh-simplified-scrum-classic',
    basic: 'com.pyxis.greenhopper.jira:gh-simplified-basic',
  },
  team: {
    kanban: 'com.pyxis.greenhopper.jira:gh-simplified-agility-kanban',
  },
};

const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;
const DAY = 86_400_000;

const OP_TYPES = 'jira workitem types query';

// @doppel:req R102,R108 -- trace link that stands in for a parent link the site's hierarchy does not allow
// (named in the scenario's own type names: Requirement under Safety Goal, Story or Epic under Requirement)
export function traceLinkFor(childType, parentType) {
  const c = String(childType).toLowerCase();
  const p = String(parentType).toLowerCase();
  if (c === 'requirement' && p === 'safety goal') return 'derived from';
  if ((c === 'story' || c === 'epic') && p === 'requirement') return 'implements';
  return 'Relates';
}

export class SeedStopError extends Error {
  constructor(capability, project, cause) {
    super(`site rejected ${capability} for project ${project}; stopping`);
    this.name = 'SeedStopError';
    this.capability = capability;
    this.project = project;
    this.operation = cause?.operation;
    this.exitStatus = cause?.exitStatus;
  }
}

// Depth-first list of every object in a twg answer, so the seeder does not depend on one envelope shape.
function objects(value, out = []) {
  if (Array.isArray(value)) value.forEach((v) => objects(v, out));
  else if (value && typeof value === 'object') {
    out.push(value);
    Object.values(value).forEach((v) => objects(v, out));
  }
  return out;
}
const findKey = (answer) => objects(answer).map((o) => o.key ?? o.issueKey).find((k) => typeof k === 'string' && ISSUE_KEY.test(k));
const findId = (answer) => objects(answer).map((o) => o.id).find((id) => id !== undefined && id !== null);
const summaryOf = (o) => o.fields?.summary ?? o.summary;
const quote = (s) => `"${String(s).replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
const str = (v) => (typeof v === 'string' ? v : v?.name);

/**
 * @param {object} options
 * @param {{run: Function}} options.adapter  twg-adapter or compatible fake
 * @param {object} options.ledger            ledger from src/ledger.js
 * @param {object} [options.config]          run config (projectKeys, leadAccountId, projectTemplates)
 * @param {{issueTypes?: object}} [options.fallbacks]  from preflight: missing type -> type to use
 * @param {() => Date} [options.now]
 */
export function createJiraSeeder({ adapter, ledger, config = {}, fallbacks = {}, now = () => new Date() }) {
  const cmd = COMMANDS;
  const typeFallbacks = fallbacks.issueTypes ?? {};
  let leadAccountId = config.leadAccountId;
  const projectInfo = new Map(); // project key -> { types: [{name, level, subtask}], map: { wanted: actual } | null }

  function limit(summary, text) {
    ledger.addLimitation(text);
    if (!summary.limitations.includes(text)) summary.limitations.push(text);
  }

  // @doppel:req R108 -- the project's own issue types (read-only): real spelling, fallbacks per project, hierarchy levels
  async function loadProjectTypes(scenario, key, summary) {
    let types = [];
    try {
      types = projectTypesOf(await adapter.run(OP_TYPES, { project: key, limit: 200 }));
    } catch { types = []; }
    if (types.length === 0) { projectInfo.set(key, { types: [], map: null }); return; }
    const wanted = [...new Set(scenario.issues.map((i) => i.type))];
    const res = resolveProjectTypes(key, wanted, types);
    for (const text of res.limitations) limit(summary, text);
    projectInfo.set(key, { types, map: res.issueTypes });
  }

  function typeFor(key, wanted) {
    return projectInfo.get(key)?.map?.[wanted] ?? fallbacks.projects?.[key]?.issueTypes?.[wanted] ?? typeFallbacks[wanted] ?? wanted;
  }

  const levelOf = (key, wanted) => {
    const name = String(typeFor(key, wanted)).toLowerCase();
    return projectInfo.get(key)?.types.find((t) => t.name.toLowerCase() === name)?.level;
  };

  // Any rejected write stops the run and names the capability and the project.
  async function write(capability, project, op, flags) {
    try {
      return await adapter.run(op, flags);
    } catch (err) {
      throw new SeedStopError(capability, project, err);
    }
  }

  async function lead(project) {
    if (leadAccountId) return leadAccountId;
    const me = await write('lead account lookup', project, cmd.whoami, {});
    leadAccountId = objects(me).map((o) => o.accountId ?? o.account_id).find((v) => typeof v === 'string');
    return leadAccountId;
  }

  function template(scenario) {
    const set = { ...TEMPLATES.company, ...(config.projectTemplates?.company ?? {}) };
    const team = { ...TEMPLATES.team, ...(config.projectTemplates?.team ?? {}) };
    if (scenario.projectType === 'team') return team.kanban;
    return scenario.board?.type === 'scrum' ? set.scrum : set.basic;
  }

  // @doppel:req R101,R105,R110 -- one project per style, ledger first, then search by marker, else create
  async function ensureProject(scenario, summary) {
    const key = scenario.projectKey;
    if (ledger.lookup('projects', key)) { summary.skipped.projects += 1; return key; }
    const found = objects(await adapter.run(cmd.projectQuery, { key: [key], expand: 'description', limit: 5 }))
      .find((p) => String(p.key ?? '').toUpperCase() === key.toUpperCase());
    if (found) {
      if (!JSON.stringify(found).includes(MARKER)) throw new SeedStopError('project key already used without the PA-TEST marker', key);
      ledger.record('projects', key, key);
      summary.adopted.projects += 1;
      return key;
    }
    const managed = scenario.projectType === 'team' ? 'team-managed' : 'company-managed';
    const flags = {
      key,
      name: scenario.projectName,
      projectTypeKey: 'software',
      projectTemplateKey: template(scenario),
      description: `${MARKER} dummy data for the Phase Advisor test environment (${scenario.style}).`,
      leadAccountId: await lead(key),
    };
    await write(`${managed} project creation`, key, cmd.projectCreate, flags);
    ledger.record('projects', key, key);
    summary.created.projects += 1;
    return key;
  }

  async function step(name, project, fn) {
    const id = `jira:${project}:${name}`;
    if (ledger.isStepDone(id)) return false;
    await fn();
    ledger.completeStep(id);
    return true;
  }

  // A version or component the site refuses (often because it already exists from an earlier run whose ledger
  // step was lost) is a limitation, not a stop: only project and issue creation are capabilities the run needs.
  async function softStep(name, project, summary, what, fn) {
    const id = `jira:${project}:${name}`;
    if (ledger.isStepDone(id)) return false;
    try {
      await fn();
    } catch {
      const text = `${project}: could not create ${what} (it may already exist)`;
      ledger.addLimitation(text);
      if (!summary.limitations.includes(text)) summary.limitations.push(text);
      return false;
    }
    ledger.completeStep(id);
    return true;
  }

  // @doppel:req R101,R110 -- versions and components of the project
  async function ensureVersionsAndComponents(scenario, key, summary) {
    for (const v of scenario.versions ?? []) {
      const name = str(v);
      const did = await softStep(`version:${name}`, key, summary, `version ${name}`, () => adapter.run(cmd.versionCreate, {
        key, name, released: String(Boolean(v.released)),
      }));
      summary.created.versions += did ? 1 : 0;
    }
    for (const c of scenario.components ?? []) {
      const name = str(c);
      const did = await softStep(`component:${name}`, key, summary, `component ${name}`, () => adapter.run(cmd.componentCreate, { key, name }));
      summary.created.components += did ? 1 : 0;
    }
  }

  async function findBoardId(key, type) {
    const answer = await adapter.run(cmd.boardQuery, { project: key });
    const boards = objects(answer).filter((o) => o.id !== undefined && (o.name !== undefined || o.type !== undefined));
    const match = boards.find((b) => String(b.type ?? '').toLowerCase() === type) ?? boards[0];
    return match?.id;
  }

  // @doppel:req R110 -- an issue is adopted from the ledger or a marker search before one is created
  async function ensureIssue(issue, scenario, key, keys, summary) {
    const known = ledger.lookup('issues', issue.ref);
    if (known) {
      keys[issue.ref] = known;
      summary.skipped.issues += 1;
      recordParentFallback(issue, scenario, key, keys, summary);
      await repairLabel(issue, known, key);
      await applyFields(issue, scenario, known, key, summary);
      return;
    }
    const answer = await adapter.run(cmd.issueQuery, {
      jql: `project = ${key} AND labels = ${quote(MARKER)} AND summary ~ ${quote(quote(issue.summary))}`,
      fields: 'summary', limit: 10,
    });
    const hit = objects(answer).find((o) => typeof o.key === 'string' && ISSUE_KEY.test(o.key) && (summaryOf(o) === undefined || summaryOf(o) === issue.summary));
    if (hit) {
      keys[issue.ref] = hit.key;
      ledger.record('issues', issue.ref, hit.key);
      summary.adopted.issues += 1;
      recordParentFallback(issue, scenario, key, keys, summary);
      await repairLabel(issue, hit.key, key);
      await applyFields(issue, scenario, hit.key, key, summary);
      return;
    }
    const flags = {
      space: key,
      type: typeFor(key, issue.type),
      summary: issue.summary,
      labels: MARKER,
    };
    if (issue.description) Object.assign(flags, { description: issue.description, descriptionFormat: 'plain' });
    const { impossible } = parentCheck(issue, scenario, key);
    if (issue.parentRef && !impossible) flags.parent = keys[issue.parentRef];
    const created = await write('issue creation', key, cmd.issueCreate, flags);
    const issueKey = findKey(created);
    if (!issueKey) throw new SeedStopError('issue creation (no key returned)', key);
    keys[issue.ref] = issueKey;
    ledger.record('issues', issue.ref, issueKey);
    ledger.completeStep(`jira:${key}:label:${issue.ref}`);
    summary.created.issues += 1;
    recordParentFallback(issue, scenario, key, keys, summary);
    await applyFields(issue, scenario, issueKey, key, summary);
  }

  // @doppel:req R102 -- a parent must sit on a higher hierarchy level than its child; otherwise no parent, a trace link instead
  function parentCheck(issue, scenario, key) {
    const parentIssue = issue.parentRef ? scenario.issues.find((i) => i.ref === issue.parentRef) : undefined;
    const lc = parentIssue ? levelOf(key, issue.type) : undefined;
    const lp = parentIssue ? levelOf(key, parentIssue.type) : undefined;
    return { parentIssue, impossible: lc !== undefined && lp !== undefined && !(lp > lc) };
  }

  // @doppel:req R102,R104 -- created, adopted or known alike: an impossible parent is recorded as a trace-link fallback,
  // so the link seeder links instead of retrying the parent
  function recordParentFallback(issue, scenario, key, keys, summary) {
    const { parentIssue, impossible } = parentCheck(issue, scenario, key);
    if (!impossible) return;
    const linkType = traceLinkFor(issue.type, parentIssue.type);
    ledger.recordLink({ kind: 'parent-fallback', child: issue.ref, parent: issue.parentRef, linkType });
    limit(summary, `${key}: ${keys[issue.ref]} (${issue.ref}, ${typeFor(key, issue.type)}) cannot be a child of ${keys[issue.parentRef] ?? issue.parentRef} (${issue.parentRef}, ${typeFor(key, parentIssue.type)}): ${typeFor(key, parentIssue.type)} is not on a higher hierarchy level; created without parent, linked "${linkType}" instead`);
  }

  // @doppel:req R110 -- an issue without the PA-TEST label gets it added (checked once per issue)
  async function repairLabel(issue, issueKey, key) {
    const id = `jira:${key}:label:${issue.ref}`;
    if (ledger.isStepDone(id)) return;
    const answer = await adapter.run(cmd.issueQuery, { jql: `key = ${issueKey} AND labels = ${quote(MARKER)}`, fields: 'summary', limit: 1 });
    const labelled = objects(answer).some((o) => o.key === issueKey);
    if (!labelled) await write('issue label repair', key, cmd.issueUpdate, { id: issueKey, addLabels: MARKER });
    ledger.completeStep(id);
  }

  // @doppel:req R101,R111 -- fix versions, components and estimate are set one field at a time; a rejected field
  // is a limitation (field + project), not a stop, because team-managed epics have no such field on their screen
  async function applyFields(issue, scenario, issueKey, key, summary) {
    const fields = [];
    const versions = (issue.versions ?? []).map((v) => versionName(scenario, v));
    if (versions.length) fields.push(['fix versions', 'fixVersions', versions.join(',')]);
    if ((issue.components ?? []).length) fields.push(['components', 'components', issue.components.join(',')]);
    if (issue.storyPoints !== undefined) fields.push(['estimate', 'storyPoints', issue.storyPoints]);
    for (const [label, flag, value] of fields) {
      const id = `jira:${key}:field:${issue.ref}:${flag}`;
      if (ledger.isStepDone(id)) continue;
      try {
        await adapter.run(cmd.issueUpdate, { id: issueKey, [flag]: value });
        ledger.completeStep(id);
      } catch {
        const text = `${key}: the site rejects the ${label} field on issues; not set`;
        ledger.addLimitation(text);
        if (!summary.limitations.includes(text)) summary.limitations.push(text);
      }
    }
  }
  function versionName(scenario, ref) {
    const v = (scenario.versions ?? []).find((x) => x.ref === ref || x.name === ref);
    return v?.name ?? ref;
  }

  // @doppel:req R101,R102 -- parents are created before children; the assignee is an invented person and is not set
  async function ensureIssues(scenario, key, summary) {
    const keys = summary.issueKeys; // filled in place, so a stop keeps the keys created so far
    let pending = [...scenario.issues];
    while (pending.length) {
      const ready = pending.filter((i) => !i.parentRef || keys[i.parentRef]);
      if (ready.length === 0) throw new SeedStopError(`issue creation (unresolved parent ${pending[0].parentRef})`, key);
      for (const issue of ready) await ensureIssue(issue, scenario, key, keys, summary);
      pending = pending.filter((i) => !ready.includes(i));
    }
    return keys;
  }

  // @doppel:req R101 -- board found by project, sprints created, started or completed to match the scenario state
  async function ensureSprints(scenario, key, keys, summary) {
    const sprints = scenario.board?.sprints ?? [];
    if (sprints.length === 0) return;
    const boardId = await findBoardId(key, scenario.board.type);
    if (boardId === undefined) {
      ledger.addLimitation(`${key}: no board found, sprints not created`);
      summary.limitations.push(`${key}: no board found, sprints not created`);
      return;
    }
    const order = { closed: 0, active: 1, future: 2 };
    const t = now().getTime();
    // Sprints already on the board are adopted by name (lowest id when a name is there twice), never created again.
    let listed = [];
    try {
      listed = objects(await adapter.run(cmd.sprintQuery, { boardId }))
        .filter((o) => o.id !== undefined && typeof o.name === 'string' && typeof o.state === 'string');
    } catch { listed = []; }
    for (const s of [...sprints].sort((a, b) => order[a.state] - order[b.state])) {
      const ref = s.ref ?? s.name;
      let created = false;
      const did = await step(`sprint:${ref}`, key, async () => {
        const existing = listed.filter((x) => x.name === s.name).sort((a, b) => Number(a.id) - Number(b.id))[0];
        let id = existing?.id;
        let state = existing?.state ?? 'future';
        if (id === undefined) {
          id = findId(await write('sprint creation', key, cmd.sprintCreate, { boardId, name: s.name, goal: s.goal }));
          created = true;
        }
        const span = s.state === 'closed' ? [t - 28 * DAY, t - 14 * DAY] : [t - 7 * DAY, t + 7 * DAY];
        if (s.state !== 'future' && state === 'future') {
          await write('sprint start', key, cmd.sprintStart, {
            boardId, id, name: s.name,
            startDate: new Date(span[0]).toISOString(), endDate: new Date(span[1]).toISOString(),
          });
          state = 'active';
        }
        // Assignment while the sprint is still open; the site wants the numeric sprint id, not the name.
        // A refusal is a limitation, not a stop.
        for (const issue of scenario.issues.filter((i) => i.sprint === s.ref || i.sprint === s.name)) {
          if (state === 'closed') {
            limit(summary, `${key}: sprint "${s.name}" is already closed, ${keys[issue.ref]} not assigned to it`);
            continue;
          }
          try {
            await adapter.run(cmd.issueUpdate, { id: keys[issue.ref], sprint: String(id) });
          } catch {
            limit(summary, `${key}: the site rejected assigning ${keys[issue.ref]} to sprint "${s.name}" (id ${id}); not assigned`);
          }
        }
        if (s.state === 'closed' && state !== 'closed') await write('sprint completion', key, cmd.sprintComplete, { id });
      });
      summary.created.sprints += did && created ? 1 : 0;
    }
  }

  // @doppel:req R101,R102,R105,R108,R110,R111 -- seed one style project; safe to repeat
  async function seedStyle(scenario) {
    const summary = {
      style: scenario.style, projectKey: scenario.projectKey, issueKeys: {}, limitations: [],
      created: { projects: 0, versions: 0, components: 0, sprints: 0, issues: 0 },
      adopted: { projects: 0, issues: 0 },
      skipped: { projects: 0, issues: 0 },
    };
    try {
      const key = await ensureProject(scenario, summary);
      await loadProjectTypes(scenario, key, summary);
      await ensureVersionsAndComponents(scenario, key, summary);
      summary.issueKeys = await ensureIssues(scenario, key, summary);
      await ensureSprints(scenario, key, summary.issueKeys, summary);
    } catch (err) {
      if (err instanceof SeedStopError) err.summary = summary;
      throw err;
    }
    return summary;
  }

  // Seeds every given style in order; a rejected capability stops the run and is returned, not thrown.
  async function seedAll(scenarios) {
    const results = [];
    for (const scenario of scenarios) {
      try {
        results.push(await seedStyle(scenario));
      } catch (err) {
        if (err instanceof SeedStopError) return { ok: false, results, partial: err.summary, stopped: { capability: err.capability, project: err.project, message: err.message } };
        throw err;
      }
    }
    return { ok: true, results };
  }

  return { seedStyle, seedAll };
}
// @doppel:end block=jira-seeder
