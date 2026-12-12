import api, { assumeTrustedRoute } from '@forge/api';

import { adfToText } from './adf.js';
import { formatOperationError, getCrRisks, shapeKnowledgePages } from './context.js';
import { createKnowledgeStore } from './knowledge.js';
import { inferPhase } from './phase.js';
import { createProfileStore } from './profile-store.js';
import { getSetupView } from './profile.js';
import { buildKnowledgeCql, buildSimilarIssuesJql, extractKeywords } from './query.js';
import { rankSimilarIssues } from './rank.js';

// @doppel:begin block=mcp-module req=R5,R6,R47 design=codegeist-phase-advisor/evidence

/*
 * Read-only actions exposed to the Rovo agent and, through `rovo:mcp`, to external clients.
 * Every call runs as the invoking user (`api.asUser()`), so Jira and Confluence permissions apply.
 * There is no write handler here: nothing in this module creates, edits or deletes product data.
 * Handlers are built by `createHandlers(client, deps)`, so tests inject the client.
 *   client.jira(path, init)        -> fetch-like response
 *   client.confluence(path, init)  -> fetch-like response
 */

const ISSUE_KEY_PATTERN = /^[A-Z][A-Z0-9_]{1,19}-[1-9][0-9]*$/i;
const PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9_]{1,19}$/i;
const ISSUE_FIELDS = [
  'summary', 'description', 'issuetype', 'status', 'priority', 'labels',
  'components', 'resolution', 'resolutiondate', 'issuelinks',
];

// @doppel:req R5 -- the client calls Jira and Confluence as the invoking user
/** The default client: every request is made `asUser`. */
export function createUserClient() {
  return {
    jira: (path, init) => api.asUser().requestJira(assumeTrustedRoute(path), init),
    confluence: (path, init) => api.asUser().requestConfluence(assumeTrustedRoute(path), init),
  };
}

/** Builds the four read-only handlers over a client. `deps` may carry `store` and `kvs` for the profile. */
export function createHandlers(client, deps = {}) {
  const get = (path) => client.jira(path, { headers: { Accept: 'application/json' } });

  async function fetchIssue(issueKey) {
    const fields = encodeURIComponent(ISSUE_FIELDS.join(',')).replace(/%2C/g, ',');
    return readResponse(await get(`/rest/api/3/issue/${issueKey}?fields=${fields}`), `retrieve issue ${issueKey}`);
  }

  // @doppel:req R5 -- get-issue-context: the issue's fields and its phase, read-only
  async function getIssueContext(payload = {}) {
    const issue = await fetchIssue(resolveIssueKey(payload));
    return { ...summariseIssue(issue, 3000), phase: inferPhase({
      statusName: issue.fields?.status?.name,
      statusCategoryKey: issue.fields?.status?.statusCategory?.key,
      override: payload.phase,
    }) };
  }

  // @doppel:req R5 -- find-similar-issues: ranked resolved issues with the reason for each match
  async function findSimilarIssues(payload = {}) {
    const issue = await fetchIssue(resolveIssueKey(payload));
    const source = summariseIssue(issue, 0);
    const keywords = extractKeywords(`${source.summary} ${payload.keywords ?? ''}`);

    const jql = buildSimilarIssuesJql({
      issueKey: source.key,
      components: source.components,
      labels: source.labels,
      keywords,
    });
    if (!jql) {
      return { sourceIssue: source.key, matches: [], note: 'The issue has no components, labels or usable keywords to search on.' };
    }

    // The search endpoint takes the query in the body; it reads data and changes nothing.
    const response = await client.jira('/rest/api/3/search/jql', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ jql, maxResults: 50, fields: ISSUE_FIELDS }),
    });
    const data = await readResponse(response, 'search for similar issues');

    const candidates = (data.issues ?? []).map((candidate) => summariseIssue(candidate, 1200));
    const matches = rankSimilarIssues({ ...source, keywords }, candidates);

    return {
      sourceIssue: source.key,
      searchedFor: { components: source.components, labels: source.labels, keywords },
      matches,
      note: matches.length ? undefined : 'No resolved issues matched. Say so; do not invent history.',
    };
  }

  // @doppel:req R5 -- search-knowledge: Confluence pages for the terms or the issue's components
  async function searchKnowledge(payload = {}) {
    let terms = splitTerms(payload.terms);

    if (!terms.length) {
      const issue = await fetchIssue(resolveIssueKey(payload));
      const source = summariseIssue(issue, 0);
      terms = [...source.components, ...extractKeywords(source.summary, 3)];
    }

    // @doppel:req R43 -- the project's knowledge spaces narrow the search; none set means every space
    let spaces = [];
    let projectKey = null;
    try { projectKey = resolveProjectKey(payload); } catch { projectKey = null; }
    if (projectKey) {
      const store = deps.knowledgeStore ?? createKnowledgeStore({ kvs: deps.kvs });
      spaces = (await store.getKnowledge(projectKey).catch(() => null))?.knowledge?.spaces ?? [];
    }
    const cql = buildKnowledgeCql(terms, spaces);
    if (!cql) {
      return { terms, pages: [], note: 'No terms to search for. Ask the user for a component or topic.' };
    }

    const response = await client.confluence(
      `/wiki/rest/api/search?cql=${encodeURIComponent(cql)}&limit=10&excerpt=highlight`,
      { headers: { Accept: 'application/json' } },
    );
    const data = await readResponse(response, 'search Confluence');
    const pages = shapeKnowledgePages(data);

    return {
      terms,
      spaces: spaces.length ? spaces : 'all spaces',
      pages,
      note: pages.length ? undefined : 'No Confluence pages matched. Say so; do not invent documentation.',
    };
  }

  // @doppel:req R5,R6 -- get-process-profile: the detected style and process profile of a project, read-only
  async function getProcessProfile(payload = {}) {
    const projectKey = resolveProjectKey(payload);
    const store = deps.store ?? createProfileStore({ kvs: deps.kvs });
    const view = await getSetupView(projectKey, { client, store, kvs: deps.kvs, refresh: payload.refresh === true });
    if (view?.error) throw new Error(view.error);
    return { projectKey, ...view };
  }

  // @doppel:req R47 -- analyze_change_request: the same JSON as get-cr-risks, read-only, as the invoking user
  async function analyzeChangeRequest(payload = {}) {
    return getCrRisks(resolveIssueKey(payload), { ...deps, client });
  }

  return { getIssueContext, findSimilarIssues, searchKnowledge, getProcessProfile, analyzeChangeRequest };
}

/** The action ids exposed over `rovo:mcp`, mapped to the handler names. Read-only by construction. */
export const READ_ONLY_ACTIONS = Object.freeze({
  'get-issue-context': 'getIssueContext',
  'find-similar-issues': 'findSimilarIssues',
  'search-knowledge': 'searchKnowledge',
  'get-process-profile': 'getProcessProfile',
  analyze_change_request: 'analyzeChangeRequest',
});

// Forge handlers: called as (payload, context), so the client is always the invoking user's.
const forUser = () => createHandlers(createUserClient());
export const getIssueContext = (payload) => forUser().getIssueContext(payload);
export const findSimilarIssues = (payload) => forUser().findSimilarIssues(payload);
export const searchKnowledge = (payload) => forUser().searchKnowledge(payload);
export const getProcessProfile = (payload) => forUser().getProcessProfile(payload);
export const analyzeChangeRequest = (payload) => forUser().analyzeChangeRequest(payload);

function resolveIssueKey(payload = {}) {
  const supplied = normaliseKey(payload.issueKey);
  const fromContext = normaliseKey(payload.context?.jira?.issueKey);
  const issueKey = ISSUE_KEY_PATTERN.test(supplied) ? supplied : fromContext;

  if (!ISSUE_KEY_PATTERN.test(issueKey)) {
    throw new Error('Provide a valid Jira issue key or invoke the Agent from an issue.');
  }
  return issueKey;
}

function resolveProjectKey(payload = {}) {
  const supplied = normaliseKey(payload.projectKey);
  if (PROJECT_KEY_PATTERN.test(supplied)) return supplied;
  const issueKey = normaliseKey(payload.issueKey) || normaliseKey(payload.context?.jira?.issueKey);
  if (ISSUE_KEY_PATTERN.test(issueKey)) return issueKey.slice(0, issueKey.lastIndexOf('-'));
  const fromContext = normaliseKey(payload.context?.jira?.projectKey);
  if (PROJECT_KEY_PATTERN.test(fromContext)) return fromContext;
  throw new Error('Provide a valid Jira project key or invoke the Agent from a project.');
}

function normaliseKey(value) {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

function summariseIssue(issue, descriptionLength) {
  const fields = issue.fields ?? {};
  return {
    key: issue.key,
    summary: fields.summary ?? '',
    issueType: fields.issuetype?.name ?? 'Unknown',
    status: fields.status?.name ?? 'Unknown',
    priority: fields.priority?.name ?? 'None',
    labels: fields.labels ?? [],
    components: (fields.components ?? []).map(({ name }) => name),
    resolution: fields.resolution?.name ?? null,
    resolvedOn: fields.resolutiondate ?? null,
    description: descriptionLength ? adfToText(fields.description, descriptionLength) : '',
    linkedIssues: (fields.issuelinks ?? []).slice(0, 15).map((link) => {
      const other = link.outwardIssue ?? link.inwardIssue;
      return {
        relationship: (link.outwardIssue ? link.type?.outward : link.type?.inward) ?? 'relates to',
        key: other?.key ?? 'Unknown',
        summary: other?.fields?.summary ?? '',
      };
    }),
  };
}

function splitTerms(value) {
  return typeof value === 'string' ? value.split(/[,;\n]/).map((term) => term.trim()).filter(Boolean) : [];
}

// @doppel:req R6 -- errors name the operation and the status, never the response body
async function readResponse(response, operation) {
  if (!response?.ok) throw new Error(formatOperationError(operation, response?.status));
  return response.json();
}
// @doppel:end block=mcp-module
