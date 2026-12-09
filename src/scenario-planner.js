import { loadScenarios, DEFAULT_SCENARIO_DIR } from './scenario-files.js';
// @doppel:begin block=scenario-planner req=R101,R102,R103,R105,R110 design=phase-advisor-test-env/run-control
// Seed planner. Pure and read-only: builds the desired state of projects, spaces, issues, pages and links
// from the scenario data only (no scenario data in code) and, given the ledger, the change list shown in dry-run.
// It sends no request and writes no file.

const clone = (v) => JSON.parse(JSON.stringify(v));
const pageKey = (style, ref) => `${style}:${ref}`;

// Resolve a "keyConfig" such as "domainSpaceKeys.hybrid" or "spaceKey" against the config; undefined when absent.
function resolveKey(keyConfig, config) {
  if (!keyConfig || !config) return undefined;
  return keyConfig.split('.').reduce((o, k) => (o == null ? undefined : o[k]), config);
}

// @doppel:req R101,R102,R103,R110 -- desired state from the scenario files only
export function buildDesiredState(scenarios, { config } = {}) {
  const { shared, styles } = scenarios;
  const desired = { projects: [], spaces: [], issues: [], pages: [], links: [], transitions: [], expected: { styles: [], problems: [], crossDomainLinks: [] } };

  desired.spaces.push({
    ref: 'process-space',
    kind: 'process',
    key: config?.spaceKey ?? resolveKey(shared.processSpace?.keyConfig, config),
    title: shared.processSpace?.title ?? 'PA-TEST Process_Space',
  });
  for (const p of shared.pages) {
    desired.pages.push({ ref: p.ref, space: 'process-space', title: p.title, kind: p.kind, body: p.body, process: true });
  }

  for (const [style, s] of Object.entries(styles)) {
    const key = s.projectKey;
    desired.projects.push({
      ref: key, key, style, name: s.projectName ?? key, type: s.projectType,
      productDomain: s.productDomain ?? s.domain,
      issueTypes: clone(s.issueTypes ?? []), linkTypes: clone(s.linkTypes ?? []),
      workflow: clone(s.workflow ?? {}), board: clone(s.board ?? { type: 'none', sprints: [] }),
      versions: clone(s.versions ?? []), components: clone(s.components ?? []), people: clone(s.people ?? []),
    });
    desired.expected.styles.push({ style, projectKey: key, expectedStyle: s.expected?.style, expectedDepth: s.expected?.depth });

    // Pages of the domain space; older files keep them in a top-level "pages" list.
    const domain = s.domainSpace;
    const domainPages = domain?.pages ?? s.pages ?? [];
    if (domain || domainPages.length > 0) {
      const spaceRef = `domain-space:${style}`;
      desired.spaces.push({
        ref: spaceRef, kind: 'domain', style, projectKey: key,
        key: resolveKey(domain?.keyConfig, config) ?? config?.domainSpaceKeys?.[style],
        title: domain?.title ?? `${s.projectName ?? key} Design`,
      });
      for (const p of domainPages) {
        desired.pages.push({ ref: pageKey(style, p.ref), sourceRef: p.ref, space: spaceRef, style, projectKey: key, title: p.title, kind: p.kind, body: p.body, process: false });
        for (const ir of p.issueRefs ?? []) {
          desired.links.push({ type: 'page-issue', fromRef: pageKey(style, p.ref), toRef: ir, project: key });
        }
      }
    }
    for (const l of s.processPageLinks ?? []) {
      desired.links.push({ type: 'page-issue', fromRef: l.pageRef, toRef: l.issueRef, project: key });
    }

    for (const i of s.issues) {
      desired.issues.push({
        ref: i.ref, project: key, style, type: i.type, layer: i.layer, phase: i.phase, summary: i.summary,
        description: i.description, parentRef: i.parentRef, assignee: i.assignee, storyPoints: i.storyPoints,
        sprint: i.sprint, dueDate: i.dueDate, resolution: i.resolution,
        components: clone(i.components ?? []), versions: clone(i.versions ?? []),
      });
      if (i.parentRef) desired.links.push({ type: 'parent', fromRef: i.ref, toRef: i.parentRef, project: key });
      for (const l of i.links ?? []) {
        desired.links.push({ type: l.type, fromRef: i.ref, toRef: l.toRef, project: key, toProject: l.toProject, crossDomain: Boolean(l.crossDomain) });
      }
      for (const pr of i.pageRefs ?? []) {
        if (!desired.links.some((l) => l.type === 'page-issue' && l.toRef === i.ref && l.fromRef === pageKey(style, pr))) {
          desired.links.push({ type: 'page-issue', fromRef: pageKey(style, pr), toRef: i.ref, project: key });
        }
      }
      if (Array.isArray(i.statusPath) && i.statusPath.length > 0) {
        desired.transitions.push({ ref: i.ref, project: key, statusPath: clone(i.statusPath), resolution: i.resolution });
      }
      if (i.plantedProblem) {
        desired.expected.problems.push({
          problemId: i.plantedProblem.id, style, projectKey: key, issueRef: i.ref,
          finding: i.plantedProblem.expectedFinding, phase: i.plantedProblem.expectedPhase, depth: i.plantedProblem.expectedDepth,
          limitation: i.plantedProblem.limitation,
        });
      }
    }
    for (const c of s.crossDomainLinks ?? []) {
      desired.links.push({ type: c.type, fromRef: c.fromRef, toRef: c.toRef, project: key, toProject: c.toProject, crossDomain: true });
      desired.expected.crossDomainLinks.push({ type: c.type, fromRef: c.fromRef, toRef: c.toRef, fromProject: key, toProject: c.toProject });
    }
  }
  // The same cross-domain link may appear on the issue and in crossDomainLinks: keep one.
  const seen = new Set();
  desired.links = desired.links.filter((l) => {
    const k = `${l.type}|${l.fromRef}|${l.toRef}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return desired;
}

// @doppel:req R105 -- change list for dry-run: what a real seed would create, given what the ledger already holds
export function planChanges(desired, ledger) {
  const known = (kind, ref) => Boolean(ledger && ledger.lookup(kind, ref) !== undefined);
  const knownLink = (l) => Boolean(ledger?.hasLink?.({ type: l.type, fromRef: l.fromRef, toRef: l.toRef }));
  const changes = [];
  const add = (action, kind, ref, detail) => changes.push({ action, kind, ref, detail });
  const act = (exists) => (exists ? 'skip' : 'create');
  for (const p of desired.projects) add(act(known('projects', p.ref)), 'project', p.ref, `${p.key} ${p.name} (${p.type}, ${p.style})`);
  for (const s of desired.spaces) add(act(known('spaces', s.ref)), 'space', s.ref, s.title);
  for (const i of desired.issues) add(act(known('issues', i.ref)), 'issue', i.ref, `${i.project} ${i.type}: ${i.summary}`);
  for (const p of desired.pages) add(act(known('pages', p.ref)), 'page', p.ref, p.title);
  // A parent link the site's hierarchy does not allow was replaced by a trace link: not planned again.
  const fallbackLinks = ledger?.listMarkedIds?.().links?.filter((x) => x.kind === 'parent-fallback') ?? [];
  const parentFallback = (l) => l.type === 'parent' && fallbackLinks.some((x) => x.child === l.fromRef && x.parent === l.toRef);
  for (const l of desired.links) add(act(knownLink(l) || parentFallback(l)), 'link', `${l.type}:${l.fromRef}->${l.toRef}`, l.crossDomain ? 'cross-domain' : l.type);
  return changes;
}

export function summarizeChanges(changes) {
  const out = { create: 0, skip: 0, byKind: {} };
  for (const c of changes) {
    out[c.action] += 1;
    out.byKind[c.kind] ??= { create: 0, skip: 0 };
    out.byKind[c.kind][c.action] += 1;
  }
  return out;
}

// @doppel:req R101,R105 -- the scenario request from Cli: desired state, change list and summary
export function planFromScenarios(scenarios, { config, ledger } = {}) {
  const desired = buildDesiredState(scenarios, { config });
  const changes = planChanges(desired, ledger);
  return { desired, changes, summary: summarizeChanges(changes), ledgerCounts: ledger?.counts?.() };
}

// Reads the scenario files (read-only) then plans. Missing or invalid files throw ScenarioFileError before any write.
export async function planFromFiles({ dir = DEFAULT_SCENARIO_DIR, styles, config, ledger } = {}) {
  const scenarios = await loadScenarios(dir, styles ? { styles } : undefined);
  return planFromScenarios(scenarios, { config, ledger });
}
// @doppel:end block=scenario-planner
