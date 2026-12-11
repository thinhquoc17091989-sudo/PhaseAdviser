import { createHash } from 'node:crypto';
import { inferPhase } from './phase.js';
import { adfToText } from './adf.js';
import { createModelReader, ModelReaderError } from './model-reader.js';
import { mapImpactWithFallback } from './impact-mapper.js';
import { colourBlocks, loadCorePackRules, loadSecurityPackRules, runRules } from './rule-engine.js';
import { diffModels } from './architecture-diff.js';
import { overlayDiagram } from './diagram-overlay.js';
import { reasonRisks } from './risk-reasoner.js';
import { createReviewState } from './review-state.js';
import { createSettingsStore } from './settings.js';

// @doppel:begin block=context-actions req=R1,R2,R3,R4,R5,R6,R8,R13,R20,R35,R47 design=codegeist-phase-advisor/evidence

/*
 * Evidence reads for the automated panel, the state checker and the gap checker.
 *
 * Every read goes through a `client`, so the logic is testable without Forge:
 *   client.jira(path, init)        -> fetch-like response (ok, status, json())
 *   client.confluence(path, init)  -> fetch-like response
 *   client.graph(issueKey, topic)  -> optional; resolves GraphRelation[] ({ type, key, title? })
 * A real client wraps `api.asUser()` or `api.asApp()`; no client code here reads a response body
 * except through `json()` on a successful response.
 */

const ISSUE_KEY = /^[A-Z][A-Z0-9_]{1,19}-[1-9][0-9]*$/i;
const DONE = 'done';
const norm = (s) => String(s ?? '').trim().toLowerCase();

// @doppel:req R6 -- error messages name the operation and the HTTP status, never the response body
/** Formats an error for the Agent or a log. Takes the operation name and the status only. */
export function formatOperationError(operation, status) {
  const code = Number.isInteger(status) ? status : 0;
  return `Unable to ${String(operation ?? 'complete the request')}. The product returned status ${code}.`;
}

/** Builds an `OperationError` from a failed response without touching its body. */
export function toOperationError(operation, response) {
  const status = Number.isInteger(response?.status) ? response.status : 0;
  return { operation: String(operation), status, message: formatOperationError(operation, status) };
}

class OperationFailure extends Error {
  constructor(operationError) {
    super(operationError.message);
    this.name = 'OperationError';
    this.operation = operationError.operation;
    this.status = operationError.status;
  }
}

async function readJson(response, operation) {
  if (!response || !response.ok) throw new OperationFailure(toOperationError(operation, response));
  return response.json();
}

function requireKey(issueKey) {
  const key = String(issueKey ?? '').trim().toUpperCase();
  if (!ISSUE_KEY.test(key)) throw new Error('A valid Jira issue key is required.');
  return key;
}

// @doppel:req R2,R8,R13 -- topic-filtered evidence is a subset of the total evidence
/**
 * Filters total evidence down to what one specialist topic cares about.
 * evidence: { similarIssues: [{ summary, labels, components }], processPages: [{ title, excerpt }],
 *             graphRelations: [{ type }], graphUnavailable? }
 * spec: { jqlTerms, cqlTerms, linkTypes }
 * Every returned list is a sub-list of the matching input list, so each count is at most the total.
 */
export function filterTopicEvidence(evidence = {}, spec = {}) {
  const jql = (spec.jqlTerms ?? []).map(norm).filter(Boolean);
  const cql = (spec.cqlTerms ?? []).map(norm).filter(Boolean);
  const types = new Set((spec.linkTypes ?? []).map(norm).filter(Boolean));

  const similarIssues = (evidence.similarIssues ?? []).filter((issue) => {
    const text = norm([issue?.summary, ...(issue?.labels ?? []), ...(issue?.components ?? [])].join(' '));
    return jql.some((term) => text.includes(term));
  });
  const processPages = (evidence.processPages ?? []).filter((page) => {
    const text = norm(`${page?.title ?? ''} ${page?.excerpt ?? ''}`);
    return cql.some((term) => text.includes(term));
  });
  const graphRelations = (evidence.graphRelations ?? []).filter((relation) => types.has(norm(relation?.type)));

  return { similarIssues, processPages, graphRelations, graphUnavailable: Boolean(evidence.graphUnavailable) };
}

/** Counts of filtered evidence in the `DepthEvidence` shape used by `assessDepth`. */
export function toDepthEvidence(filtered, { topic, workflowKnown = false, gatesKnown = false } = {}) {
  const out = {
    similarIssues: filtered.similarIssues.length,
    processPages: filtered.processPages.length,
    graphRelations: filtered.graphRelations.length,
    workflowKnown,
    gatesKnown,
  };
  if (topic) out.topic = topic;
  return out;
}

// @doppel:req R2 -- knowledge pages are complete (title, space, excerpt, url) and at most 10
const MAX_KNOWLEDGE_PAGES = 10;
const stripHighlight = (text) => String(text ?? '').replace(/@@@(end)?hl@@@/g, '');

/** Shapes a Confluence search response into at most 10 pages, dropping any with an empty title, space, excerpt or url. */
export function shapeKnowledgePages(data) {
  const base = typeof data?._links?.base === 'string' ? data._links.base : '';
  const pages = [];
  for (const result of Array.isArray(data?.results) ? data.results : []) {
    const page = {
      title: stripHighlight(result?.content?.title ?? result?.title).trim(),
      space: String(result?.resultGlobalContainer?.title ?? '').trim(),
      excerpt: stripHighlight(result?.excerpt).slice(0, 400).trim(),
      lastModified: result?.lastModified ?? null,
      url: result?.url ? `${base}${result.url}` : '',
    };
    if (page.title && page.space && page.excerpt && page.url) pages.push(page);
    if (pages.length === MAX_KNOWLEDGE_PAGES) break;
  }
  return pages;
}

// @doppel:req R4 -- Teamwork Graph fallback: a failure or an empty answer sets graphUnavailable
/** Reads graph relations. Never throws: a missing client, a failure or an empty result gives graphUnavailable. */
export async function readGraphRelations(client, issueKey, spec = {}) {
  if (typeof client?.graph !== 'function') return { relations: [], graphUnavailable: true };
  try {
    const result = await client.graph(requireKey(issueKey), spec);
    const wanted = new Set((spec.linkTypes ?? []).map(norm));
    const relations = (Array.isArray(result) ? result : []).filter(
      (r) => r && typeof r.type === 'string' && (wanted.size === 0 || wanted.has(norm(r.type))),
    );
    return { relations, graphUnavailable: relations.length === 0 };
  } catch {
    return { relations: [], graphUnavailable: true };
  }
}

// @doppel:req R20 -- changelog, parent, children and link reads in the input shapes of checkState
const statusCategory = (status) => status?.statusCategory?.key;

function phaseFromStatus(name, statusCategoryKey, profileMap) {
  const { phase } = inferPhase({ statusName: name, statusCategoryKey, profileMap });
  return phase === 'unknown' ? undefined : phase;
}

/** Status moves from the changelog as `{ from, to, at }` phase names, oldest first. */
export async function readChangelog(client, issueKey, profileMap) {
  const key = requireKey(issueKey);
  const data = await readJson(
    await client.jira(`/rest/api/3/issue/${key}/changelog?maxResults=100`, { headers: { Accept: 'application/json' } }),
    `read the changelog of ${key}`,
  );
  const moves = [];
  for (const entry of data.values ?? []) {
    for (const item of entry.items ?? []) {
      if (item.field !== 'status') continue;
      moves.push({
        from: phaseFromStatus(item.fromString, undefined, profileMap),
        to: phaseFromStatus(item.toString, undefined, profileMap),
        at: entry.created,
      });
    }
  }
  return moves.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

const READ_FIELDS = 'summary,issuetype,status,resolution,labels,components,fixVersions,parent,issuelinks,subtasks';

async function fetchFields(client, issueKey, operation) {
  const key = requireKey(issueKey);
  const issue = await readJson(
    await client.jira(`/rest/api/3/issue/${key}?fields=${READ_FIELDS}`, { headers: { Accept: 'application/json' } }),
    operation ?? `retrieve issue ${key}`,
  );
  return issue;
}

/** Issue input for `checkState`: `{ key, phase, statusCategoryKey, resolution }` (resolution is a name or null). */
export function stateIssue(issue, profileMap) {
  const f = issue?.fields ?? {};
  return {
    key: issue?.key,
    phase: phaseFromStatus(f.status?.name, statusCategory(f.status), profileMap) ?? 'unknown',
    statusCategoryKey: statusCategory(f.status),
    resolution: f.resolution?.name ?? null,
  };
}

/** Parent input: `{ key, phase }` or null when the issue has no parent. */
export function stateParent(issue, profileMap) {
  const parent = issue?.fields?.parent;
  if (!parent?.key) return null;
  const status = parent.fields?.status;
  return { key: parent.key, phase: phaseFromStatus(status?.name, statusCategory(status), profileMap) ?? 'unknown' };
}

/** Link input: `[{ type, key, statusCategoryKey }]` where `type` is the direction text, e.g. "is blocked by". */
export function stateLinks(issue) {
  return (issue?.fields?.issuelinks ?? []).map((link) => {
    const other = link.outwardIssue ?? link.inwardIssue;
    return {
      type: (link.outwardIssue ? link.type?.outward : link.type?.inward) ?? 'relates to',
      key: other?.key,
      statusCategoryKey: statusCategory(other?.fields?.status),
    };
  }).filter((l) => l.key);
}

/** Children input: `[{ key, phase, statusCategoryKey }]`, read with one bounded JQL search on the parent. */
export async function readChildren(client, issueKey, profileMap) {
  const key = requireKey(issueKey);
  const data = await readJson(
    await client.jira('/rest/api/3/search/jql', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ jql: `parent = "${key}"`, maxResults: 100, fields: ['status'] }),
    }),
    `read the children of ${key}`,
  );
  return (data.issues ?? []).map((child) => ({
    key: child.key,
    phase: phaseFromStatus(child.fields?.status?.name, statusCategory(child.fields?.status), profileMap) ?? 'unknown',
    statusCategoryKey: statusCategory(child.fields?.status),
  }));
}

/**
 * Collects the inputs of `checkState(issue, changelog, parent, children, links, model)`.
 * A read that fails yields `null` for that input, so StateChecker skips the dependent checks and lists
 * them as not run; the failure is returned in `errors` (operation and status only).
 */
export async function readStateInputs(client, issueKey, { profileMap } = {}) {
  const errors = [];
  const attempt = async (fn) => {
    try { return await fn(); } catch (error) {
      errors.push({ operation: error.operation ?? 'read', status: error.status ?? 0, message: error.message });
      return null;
    }
  };
  const raw = await attempt(() => fetchFields(client, issueKey));
  const [changelog, children] = await Promise.all([
    attempt(() => readChangelog(client, issueKey, profileMap)),
    attempt(() => readChildren(client, issueKey, profileMap)),
  ]);
  return {
    issue: raw ? stateIssue(raw, profileMap) : null,
    changelog,
    parent: raw ? stateParent(raw, profileMap) : null,
    children,
    links: raw ? stateLinks(raw) : null,
    errors,
  };
}

// @doppel:req R19 -- issue facts in the `found` item shape of findGaps
/**
 * Builds the `found` list for `findGaps` (see src/gaps.js).
 *  - links: from the issue's links, named by direction text, `done` and `open` from the linked status category
 *  - fields: `labels`, `statusCategory`, `resolution`, `fixVersions`, plus any `extraFields` map name -> value or values
 *  - pages and graph relations: one item per wanted name (`wantedNames.page`, `wantedNames.graph`) found in a title or type
 *  - dev: `devItems` names passed in (for example `commits`, `pullrequests`)
 */
export function buildFoundEvidence(issue, { pages = [], graphRelations = [], wantedNames = {}, extraFields = {}, devItems = [] } = {}) {
  const f = issue?.fields ?? {};
  const found = [];

  for (const link of stateLinks(issue)) {
    const done = link.statusCategoryKey === DONE;
    found.push({ kind: 'link', name: norm(link.type), done, open: !done });
  }

  const labels = Array.isArray(f.labels) ? f.labels : [];
  if (labels.length) found.push({ kind: 'field', name: 'labels', values: labels });
  const category = statusCategory(f.status);
  if (category) found.push({ kind: 'field', name: 'statusCategory', value: category });
  if (f.resolution?.name) found.push({ kind: 'field', name: 'resolution', value: f.resolution.name });
  if (Array.isArray(f.fixVersions) && f.fixVersions.length) {
    found.push({ kind: 'field', name: 'fixVersions', values: f.fixVersions.map((v) => v?.name).filter(Boolean) });
  }
  for (const [name, value] of Object.entries(extraFields)) {
    if (Array.isArray(value) ? value.length : value) {
      found.push(Array.isArray(value) ? { kind: 'field', name, values: value } : { kind: 'field', name, value: String(value) });
    }
  }

  for (const wanted of wantedNames.page ?? []) {
    if (pages.some((p) => norm(p?.title).includes(norm(wanted)))) found.push({ kind: 'page', name: norm(wanted) });
  }
  for (const wanted of wantedNames.graph ?? []) {
    if (graphRelations.some((r) => norm(r?.type) === norm(wanted) || norm(r?.title).includes(norm(wanted)))) {
      found.push({ kind: 'graph', name: norm(wanted) });
    }
  }
  for (const name of devItems) found.push({ kind: 'dev', name: norm(name) });
  return found;
}

/** Evidence names a phase asks for by kind, for `buildFoundEvidence`'s `wantedNames`. */
export function wantedNamesFor(model, phase) {
  const out = { page: [], graph: [] };
  const def = (model?.phases ?? []).find((p) => p.phase === phase);
  for (const action of def?.actions ?? []) {
    for (const ev of action.evidence ?? []) {
      if (out[ev.kind] && !out[ev.kind].includes(ev.name)) out[ev.kind].push(ev.name);
    }
  }
  return out;
}

// ------------------------------------------------------------ CR reader and analysis entry

const CR_FIELDS = 'summary,description,labels,components,project';
const CR_DESCRIPTION_LIMIT = 20000;

// @doppel:req R2,R35 -- the CR is read as the viewing or invoking user: summary, description as plain text, labels, components, project key
/**
 * Reads one change request through `client.jira` (which wraps `api.asUser()`).
 * Returns `{ issueKey, projectKey, summary, description, labels, components }`; `description` is plain text.
 */
export async function readChangeRequest(issueKey, { client } = {}) {
  const key = requireKey(issueKey);
  const issue = await readJson(
    await client.jira(`/rest/api/3/issue/${key}?fields=${CR_FIELDS}`, { headers: { Accept: 'application/json' } }),
    `read change request ${key}`,
  );
  const f = issue?.fields ?? {};
  return {
    issueKey: key,
    projectKey: String(f.project?.key ?? key.split('-')[0]).toUpperCase(),
    summary: String(f.summary ?? ''),
    description: adfToText(f.description, CR_DESCRIPTION_LIMIT),
    labels: (Array.isArray(f.labels) ? f.labels : []).filter((l) => typeof l === 'string'),
    components: (Array.isArray(f.components) ? f.components : []).map((c) => c?.name).filter((n) => typeof n === 'string' && n !== ''),
  };
}

const inputHashOf = (cr, model) => createHash('sha256')
  .update(JSON.stringify([cr.summary, cr.description, cr.labels, cr.components, model.pageId, model.version]))
  .digest('hex');

// @doppel:req R35,R47 -- the pipeline for one CR: ModelReader, ImpactMapper, RuleEngine with the project's packs, RiskReasoner, ReviewState
/**
 * Runs the analysis of one change request and stores it.
 * deps: { client: { jira, confluence }, reviewState?, settingsStore?, llm?, reasonerEnabled? }
 * Returns the stored Analysis ({ status: 'ok', ... }), or `{ status: 'no-pages' | 'invalid-model', issueKey, projectKey, message }`
 * when there is nothing to analyse; those are not stored and report no risk.
 * The first analysis records the model page version; later analyses keep it as `firstModel`.
 */
export async function analyzeChangeRequest(issueKey, deps = {}) {
  const { client, llm, reasonerEnabled = false } = deps;
  const reviewState = deps.reviewState ?? createReviewState();
  const settingsStore = deps.settingsStore ?? createSettingsStore();
  const now = deps.now ?? (() => Date.now());

  const cr = await readChangeRequest(issueKey, { client });
  const reader = createModelReader({ client, cache: reviewState.cache });

  let current;
  try {
    current = await reader.readModel(cr.projectKey);
  } catch (error) {
    if (error instanceof ModelReaderError && (error.operation === 'validate model' || error.operation === 'read model.json')) {
      return { status: 'invalid-model', issueKey: cr.issueKey, projectKey: cr.projectKey, message: error.message };
    }
    throw error;
  }
  if (!current) {
    return {
      status: 'no-pages',
      issueKey: cr.issueKey,
      projectKey: cr.projectKey,
      message: 'No architecture pages found for this project. See docs/architecture-format.md.',
    };
  }

  const previous = await reviewState.getAnalysis(cr.issueKey);
  const firstRef = previous?.firstModel?.version != null
    ? { pageId: previous.firstModel.pageId, version: previous.firstModel.version }
    : { pageId: current.pageId, version: current.version };

  // The first-analysis model feeds the changed-edge check; a failed read only loses that comparison.
  let firstModel = null;
  if (firstRef.version === current.version) firstModel = current.model;
  else {
    try { firstModel = (await reader.readModel(cr.projectKey, { version: firstRef.version }))?.model ?? null; } catch { firstModel = null; }
  }

  const impact = await mapImpactWithFallback(
    { model: current.model, labels: cr.labels, components: cr.components, summary: cr.summary, description: cr.description },
    { llm, cache: reviewState.hashCache },
  );

  const packSettings = await settingsStore.getPackSettings(cr.projectKey);
  const packs = packSettings.security ? ['security'] : [];
  const rules = [...loadCorePackRules(), ...(packSettings.security ? loadSecurityPackRules() : [])];
  const crText = { summary: cr.summary, description: cr.description };
  const ran = runRules({
    model: current.model, firstModel, impact, packs, rules, custom: packSettings.custom,
    issueKey: cr.issueKey, pageId: current.pageId, version: current.version, cr: crText,
  });

  const risks = await reasonRisks(
    { model: current.model, risks: ran.risks, cr: crText, enabled: reasonerEnabled === true, issueKey: cr.issueKey, pageId: current.pageId, version: current.version },
    { llm },
  );

  const analysis = {
    status: 'ok',
    issueKey: cr.issueKey,
    projectKey: cr.projectKey,
    analysedAt: now(),
    inputHash: inputHashOf(cr, current),
    model: { pageId: current.pageId, version: current.version, viewId: current.model.views?.[0]?.id ?? null, ...(current.model.approved ? { approved: current.model.approved } : {}) },
    firstModel: firstRef,
    impacted: [
      ...impact.direct.map((d) => ({ block: d.id, how: 'direct', via: d.via[0]?.kind ?? null, evidence: d.via })),
      ...impact.indirect.map((d) => ({ block: d.id, how: 'indirect', via: 'edge', evidence: d.via })),
    ],
    unknownLabels: impact.unknownLabels,
    risks,
    skipped: ran.skipped,
    colours: ran.colours,
    packs: [...new Set(rules.map((r) => r.pack).concat(packSettings.custom.filter((p) => p.on === true).map((p) => p.pack)))],
  };
  await reviewState.saveAnalysis(cr.issueKey, analysis);
  return analysis;
}

// ------------------------------------------------------------ panel JSON and the get-cr-risks action

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// @doppel:req R43,R47 -- the freshness line comes from the optional approval fields of the view, else of the model
function freshnessLine(model, viewId) {
  const view = (model?.views ?? []).find((v) => v.id === viewId);
  const approved = view?.approved ?? model?.approved ?? null;
  const none = 'The published architecture does not say when it was approved.';
  if (!approved || typeof approved !== 'object') return none;
  const parts = [];
  if (approved.at) parts.push(`on ${approved.at}`);
  if (approved.by) parts.push(`by ${approved.by}`);
  if (approved.commit) parts.push(`at commit ${approved.commit}`);
  return parts.length ? `Architecture approved ${parts.join(' ')}.` : none;
}

// @doppel:req R43,R47 -- one headline: open and handled risks and the blocks the change request touches
function headlineOf(analysis, risks) {
  const open = risks.filter((r) => r.status === 'open').length;
  const handled = risks.length - open;
  const blocks = analysis.impacted.filter((i) => i.how === 'direct').length;
  if (analysis.impacted.length === 0) return 'No block of the published architecture was matched. Add block:<block id> labels to the change request.';
  const tail = handled > 0 ? `, ${handled} handled` : '';
  return `${plural(open, 'open risk', 'open risks')}${tail}; the change request touches ${plural(blocks, 'block', 'blocks')} directly.`;
}

/**
 * Builds the panel JSON from an analysis. Reads only: the model (cached), the handled marks and the view SVG.
 * Risk status comes from the `handled:` marks. The colours are recomputed with those marks, so a handled
 * risk no longer colours its block, in the JSON and in the SVG.
 */
export async function buildPanel(analysis, deps = {}) {
  const { client } = deps;
  const reviewState = deps.reviewState ?? createReviewState();
  const reader = createModelReader({ client, cache: reviewState.cache });

  const current = await reader.readModel(analysis.projectKey);
  const model = current?.model ?? { views: [], blocks: [], edges: [] };
  const names = new Map((model.blocks ?? []).map((b) => [b.id, b.name ?? b.id]));

  const marks = new Map();
  for (const risk of analysis.risks) {
    const mark = await reviewState.getHandled(analysis.issueKey, risk.id);
    if (mark) marks.set(risk.id, mark);
  }
  // @doppel:req R43 -- the files and tests of a risk are the code and tests of its blocks in the model, so the modal can list them
  const blockById = new Map((model.blocks ?? []).map((b) => [b.id, b]));
  const mapped = (risk, field) => {
    const ids = (Array.isArray(risk.blocks) ? risk.blocks : []).filter((id) => typeof id === 'string');
    const out = [];
    for (const id of new Set(ids)) {
      for (const path of Array.isArray(blockById.get(id)?.[field]) ? blockById.get(id)[field] : []) {
        if (typeof path === 'string' && path && !out.includes(path)) out.push(path);
      }
    }
    return out;
  };
  const risks = analysis.risks.map((r) => {
    const mark = marks.get(r.id);
    const withFiles = { ...r, files: mapped(r, 'code'), tests: mapped(r, 'tests') };
    return mark
      ? { ...withFiles, status: 'handled', handled: { by: mark.by ?? null, at: mark.at ?? null, note: mark.note ?? '' } }
      : { ...withFiles, status: 'open' };
  });

  // @doppel:req R42,R47 -- handled marks apply to the colours: a handled high risk leaves the red count and the fill
  const impact = {
    indirect: analysis.impacted
      .filter((i) => i.how === 'indirect')
      .map((i) => ({ id: i.block, via: Array.isArray(i.evidence) ? i.evidence : [] })),
  };
  const colours = colourBlocks(model, analysis.risks, impact, new Set(marks.keys()));

  let diff = diffModels(null, null);
  if (analysis.firstModel?.version != null && analysis.firstModel.version !== current?.version) {
    try {
      const first = await reader.readModel(analysis.projectKey, { version: analysis.firstModel.version });
      diff = diffModels(first?.model ?? null, model);
    } catch { /* the comparison is lost, the panel still shows the risks */ }
  }
  const changedBlocks = [...diff.blocks.added.map((b) => b.id), ...diff.blocks.changed.map((b) => b.id)];

  const direct = analysis.impacted.find((i) => i.how === 'direct');
  const viewId = (model.blocks ?? []).find((b) => b.id === direct?.block)?.view ?? analysis.model?.viewId ?? model.views?.[0]?.id ?? null;
  const viewDef = (model.views ?? []).find((v) => v.id === viewId) ?? null;
  let image = null;
  if (viewDef) {
    try {
      const page = await reader.readViewSvg(analysis.projectKey, viewDef);
      if (page) image = overlayDiagram({ svg: page.svg, risks: analysis.risks, handled: [...marks.keys()], changedBlocks });
    } catch { image = null; }
  }

  return {
    status: 'ok',
    issueKey: analysis.issueKey,
    headline: headlineOf(analysis, risks),
    view: viewDef ? { id: viewDef.id, title: viewDef.title ?? viewDef.id, image } : null,
    freshness: freshnessLine(model, viewId),
    impacted: analysis.impacted.map((i) => ({ block: i.block, name: names.get(i.block) ?? i.block, how: i.how, via: i.via })),
    unknownLabels: analysis.unknownLabels ?? [],
    risks,
    skipped: analysis.skipped ?? [],
    diff,
    colours,
    packs: analysis.packs ?? [],
  };
}

// @doppel:req R47 -- get-cr-risks(issueKey) returns the panel JSON, read-only: nothing is written to Jira and no handled mark changes
/**
 * The action behind `get-cr-risks` and the MCP tool `analyze_change_request`.
 * Without an architecture or with an invalid model it returns { status, issueKey, message, headline, risks: [] }.
 */
export async function getCrRisks(issueKey, deps = {}) {
  const analysis = await analyzeChangeRequest(issueKey, deps);
  if (analysis.status !== 'ok') {
    return { status: analysis.status, issueKey: analysis.issueKey, message: analysis.message, headline: analysis.message, risks: [] };
  }
  return buildPanel(analysis, deps);
}

// @doppel:end block=context-actions
