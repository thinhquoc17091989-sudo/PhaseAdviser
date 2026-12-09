import { inferPhase } from './phase.js';

// @doppel:begin block=context-actions req=R1,R2,R3,R4,R6,R8,R13,R20 design=codegeist-phase-advisor/evidence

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

// @doppel:end block=context-actions
