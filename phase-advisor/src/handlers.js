import * as resolverModule from '@forge/resolver';

import { createEventIntake } from './intake.js';
import { createCoordinator } from './coordinator.js';
import { createPublisher } from './publisher.js';
import { createRunLedger } from './ledger.js';
import { createSettingsResolvers } from './settings-resolvers.js';
import { createChangeFlagResolvers } from './change-flag-resolvers.js';
import { createIssuePanelResolvers } from './issue-panel-resolvers.js';
import { createProfileStore } from './profile-store.js';
import { readStoredScan, refreshStyle, resolveEffective, depthContext } from './profile.js';
import { inferPhase } from './phase.js';
import { DEFAULT_MODEL, loadModel } from './lifecycle.js';
import { findGaps } from './gaps.js';
import { checkState } from './state.js';
import { assessDepth } from './depth.js';
import { buildSimilarIssuesJql, buildKnowledgeCql, extractKeywords } from './query.js';
import {
  buildFoundEvidence, filterTopicEvidence, readGraphRelations, readStateInputs,
  shapeKnowledgePages, toDepthEvidence, wantedNamesFor,
} from './context.js';

/*
 * Forge entry points. Thin wiring only: every export builds the real dependencies (Forge storage,
 * Jira and Confluence as the app, Forge LLMs) and hands over to the block that does the work.
 * The manifest points its `function` modules at the names exported here.
 */

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

/** Jira and Confluence as the app. `@forge/api` is loaded on first use, so tests never need it. */
export function createAppClient() {
  const call = (product) => async (path, init) => {
    const { default: api, assumeTrustedRoute } = await import('@forge/api');
    const as = api.asApp();
    return (product === 'jira' ? as.requestJira : as.requestConfluence)(assumeTrustedRoute(path), init);
  };
  return { jira: call('jira'), confluence: call('confluence') };
}

async function json(res, what) {
  if (!res || res.ok === false) throw new Error(`${what} failed with status ${res?.status ?? 'unknown'}`);
  return res.json();
}

const ISSUE_FIELDS = 'summary,issuetype,status,resolution,labels,components,fixVersions,parent,issuelinks,subtasks,priority';

/**
 * The `prepare(job)` of the Coordinator: reads the issue, decides the phase, builds the lifecycle model
 * and gives a `context(def)` that returns one specialist's evidence, depth, gaps and state findings.
 */
export function createPrepare({ client, store, kvs, now = () => Date.now(), graph = readGraphRelations } = {}) {
  return async function prepare(job) {
    const projectKey = job.projectKey;
    const issueKey = job.issueKey;

    let scan = await readStoredScan(projectKey, { kvs });
    if (!scan) scan = await refreshStyle({ projectKey }, { client, store, kvs, now: now() });
    if (scan?.error) throw new Error(scan.error);
    const effective = resolveEffective(scan, await store.getSetupState(projectKey));
    const override = await store.getLifecycleOverride(projectKey);
    const style = effective.style.value;
    const model = loadModel(DEFAULT_MODEL, override.missing ? null : override.value, style);
    const profileMap = effective.phaseMap;

    const issue = await json(await client.jira(`/rest/api/3/issue/${encodeURIComponent(issueKey)}?fields=${ISSUE_FIELDS}`, { headers: JSON_HEADERS }), `read ${issueKey}`);
    const f = issue.fields ?? {};
    const decision = inferPhase({
      statusName: f.status?.name,
      statusCategoryKey: f.status?.statusCategory?.key,
      issueType: f.issuetype?.name,
      hierarchyLevel: f.issuetype?.hierarchyLevel,
      profileMap,
    });
    const phase = decision.phase;
    const layer = decision.layer;

    // Evidence is read once and filtered per specialist.
    const components = (f.components ?? []).map((c) => c.name);
    const keywords = extractKeywords(f.summary ?? '');
    const total = { similarIssues: [], processPages: [], graphRelations: [], graphUnavailable: false };
    const jql = buildSimilarIssuesJql({ issueKey, components, labels: f.labels ?? [], keywords });
    if (jql) {
      try {
        const data = await json(await client.jira('/rest/api/3/search/jql', {
          method: 'POST', headers: JSON_HEADERS,
          body: JSON.stringify({ jql, maxResults: 50, fields: ['summary', 'labels', 'components', 'status'] }),
        }), 'search similar issues');
        total.similarIssues = (data.issues ?? []).map((i) => ({
          key: i.key, summary: i.fields?.summary ?? '', labels: i.fields?.labels ?? [],
          components: (i.fields?.components ?? []).map((c) => c.name),
        }));
      } catch { /* evidence stays empty; depth reports it */ }
    }
    const cql = buildKnowledgeCql([...components, ...keywords.slice(0, 3)]);
    if (cql) {
      try {
        const data = await json(await client.confluence(`/wiki/rest/api/search?cql=${encodeURIComponent(cql)}&limit=10&excerpt=highlight`, { headers: JSON_HEADERS }), 'search Confluence');
        total.processPages = shapeKnowledgePages(data).map((p) => ({ title: p.title, excerpt: p.excerpt, url: p.url }));
      } catch { /* evidence stays empty */ }
    }
    const g = await graph(client, issueKey);
    total.graphRelations = g.relations ?? [];
    total.graphUnavailable = Boolean(g.graphUnavailable);

    const state = await readStateInputs(client, issueKey, { profileMap });
    const stateFindings = state.issue
      ? checkState(state.issue, state.changelog, state.parent, state.children, state.links, model)
      : { findings: [], notRun: [] };
    const found = buildFoundEvidence(issue, {
      pages: total.processPages, graphRelations: total.graphRelations, wantedNames: wantedNamesFor(model, phase),
    });
    const gaps = findGaps(model, phase, found);
    const workflowKnown = Object.keys(profileMap.statuses ?? {}).length > 0;
    const gatesKnown = model.source === 'admin';
    const issueView = {
      key: issueKey, summary: f.summary ?? '', issueType: f.issuetype?.name ?? null, status: f.status?.name ?? null,
      phase, phaseSource: decision.source, layer, labels: f.labels ?? [], components,
    };

    return {
      phase,
      layer,
      style,
      strictness: effective.strictness.value,
      enabled: effective.specialists.value,
      context: async (def) => {
        const spec = def.evidenceSpec ?? {};
        const filtered = filterTopicEvidence(total, { jqlTerms: spec.terms, cqlTerms: spec.terms, linkTypes: spec.linkTypes ?? [] });
        const depth = assessDepth(toDepthEvidence(filtered, { topic: def.topic, workflowKnown, gatesKnown }), depthContext(effective));
        return {
          issue: issueView,
          evidence: { similarIssues: filtered.similarIssues, pages: filtered.processPages, graph: filtered.graphRelations },
          depth,
          gaps,
          stateFindings: stateFindings.findings ?? stateFindings,
        };
      },
    };
  };
}

// ---------------------------------------------------------------- lazily built singletons

let wiring = null;
function real() {
  if (wiring) return wiring;
  const client = createAppClient();
  const store = createProfileStore();
  const ledger = createRunLedger();
  const publisher = createPublisher({ ledger, client });
  const coordinator = createCoordinator({
    ledger,
    prepare: createPrepare({ client, store }),
    publish: (report, ctx) => publisher.publish(report, ctx),
  });
  wiring = { client, store, intake: createEventIntake({ client, ledger }), coordinator };
  return wiring;
}

// ---------------------------------------------------------------- event intake

export const onIssueUpdated = (event) => real().intake.handleStatusChange(event);
export const onSprintStarted = (event) => real().intake.handleSprintStart(event);
export const onSprintClosed = (event) => real().intake.handleSprintClose(event);
export const dailyScan = () => real().intake.handleDailyScan();
export const weeklyStyleRefresh = () => real().intake.handleWeeklyStyleRefresh();

// ---------------------------------------------------------------- queue consumer

/** @forge/events v2 consumer: the pushed job is `event.body`. */
export const analysisConsumer = (event) => real().coordinator.handle(event?.body);

// ---------------------------------------------------------------- settings page resolvers

// The package is CommonJS with a default export; Node ESM wraps it one level deeper than the bundler does.
const Resolver = typeof resolverModule.default === 'function' ? resolverModule.default : resolverModule.default.default;
const resolver = new Resolver();
const settings = () => createSettingsResolvers({ client: real().client });
for (const name of ['getSettings', 'saveSettings', 'getPackSettings', 'savePackSettings', 'getSetupView', 'saveSetup', 'getKnowledge', 'saveKnowledge', 'checkKnowledge', 'getExample', 'loadExample']) {
  resolver.define(name, (req) => settings()[name](req));
}
export const settingsResolver = resolver.getDefinitions();

// ---------------------------------------------------------------- change flag resolver

const flagResolver = new Resolver();
flagResolver.define('checkFlag', (req) => createChangeFlagResolvers().checkFlag(req));
export const changeFlagResolver = flagResolver.getDefinitions();

// ---------------------------------------------------------------- issue panel resolver

const panelResolver = new Resolver();
for (const name of ['getPanel', 'markHandled', 'saveConfirmed', 'getPickView', 'setStage', 'decideNewPart', 'draftLesson', 'nextWhy', 'saveLesson', 'addComment', 'setRelevance', 'reopen']) {
  panelResolver.define(name, (req) => createIssuePanelResolvers()[name](req));
}
export const issuePanelResolver = panelResolver.getDefinitions();
