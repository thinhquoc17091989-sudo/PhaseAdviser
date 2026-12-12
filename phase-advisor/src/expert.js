import api, { assumeTrustedRoute } from '@forge/api';

import { codePlaces, placesForAgent } from './code-places.js';
import { formatOperationError, getCrRisks as defaultGetCrRisks, shapeKnowledgePages } from './context.js';
import {
  checkSources, createKnowledgeStore, describeSources, LESSON_LABELS, lessonIssuesJql, lessonPagesCql, repoFileLink, repoOf,
} from './knowledge.js';
import { createModelReader } from './model-reader.js';
import { sanitizeTerm } from './query.js';
import { createReviewState } from './review-state.js';
import { viewTitle } from './views.js';

// @doppel:begin block=advisor-agent req=R1,R2,R3,R9,R11,R18 design=codegeist-phase-advisor

/*
 * The expert actions of the Rovo agent: they let a user ask about one risk they do not understand.
 *   explain-risk           one risk of a change request with its facts, checks and the parts it is about
 *   get-architecture-part  one part of the approved architecture: what it must do, who it talks to, its code
 *   find-lessons           lessons learnt: Confluence pages and resolved issues labelled as lessons
 *   get-knowledge-sources  what the expert is connected to for a project, and what it finds there
 * The spaces, labels and repository come from the project's knowledge settings (settings page).
 * All three read only, as the invoking user. Requirements are given by their text, never by id.
 * Injectable deps: `client` ({ jira, confluence }), `getCrRisks(issueKey, deps)`, `readModel(projectKey)`,
 * `knowledgeStore` ({ getKnowledge(projectKey) }).
 */

const ISSUE_KEY_PATTERN = /^[A-Z][A-Z0-9_]{1,19}-[1-9][0-9]*$/i;
const PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9_]{1,19}$/i;
const MAX_PARTS = 4;
const MAX_FACTS = 8;
const MAX_TERMS = 6;
const MAX_LESSONS = 8;

export { LESSON_LABELS };

const BEHAVIOUR = {
  state: 'a state view: the states it goes through and what moves it between them',
  activity: 'an activity view: the steps it takes, in order, with the decisions on the way',
  seq: 'a sequence view: the messages it exchanges with other parts, in order',
};
const STAGE_WORDS = { build: 'while building', verify: 'when testing and reviewing', release: 'before release' };

const arr = (v) => (Array.isArray(v) ? v : []);
const norm = (v) => (typeof v === 'string' ? v.trim().toUpperCase() : '');
const words = (s) => String(s ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2);

export function createUserClient() {
  return {
    jira: (path, init) => api.asUser().requestJira(assumeTrustedRoute(path), init),
    confluence: (path, init) => api.asUser().requestConfluence(assumeTrustedRoute(path), init),
  };
}

function issueKeyOf(payload = {}) {
  const supplied = norm(payload.issueKey);
  const key = ISSUE_KEY_PATTERN.test(supplied) ? supplied : norm(payload.context?.jira?.issueKey);
  if (!ISSUE_KEY_PATTERN.test(key)) throw new Error('Provide a valid Jira issue key or invoke the Agent from an issue.');
  return key;
}

function projectKeyOf(payload = {}) {
  const supplied = norm(payload.projectKey);
  if (PROJECT_KEY_PATTERN.test(supplied)) return supplied;
  const issueKey = norm(payload.issueKey) || norm(payload.context?.jira?.issueKey);
  if (ISSUE_KEY_PATTERN.test(issueKey)) return issueKey.slice(0, issueKey.lastIndexOf('-'));
  const fromContext = norm(payload.context?.jira?.projectKey);
  if (PROJECT_KEY_PATTERN.test(fromContext)) return fromContext;
  throw new Error('Provide a Jira project key or issue key, or invoke the Agent from an issue.');
}

const pageHref = (pageId) => (pageId ? `/wiki/pages/viewpage.action?pageId=${encodeURIComponent(pageId)}` : null);

/** What the inside view of a part is, from its id: `…/dock-network.state` → a state view. */
export function behaviourOf(detail) {
  if (typeof detail !== 'string' || !detail) return null;
  const kind = detail.slice(detail.lastIndexOf('.') + 1);
  return BEHAVIOUR[kind] ? { view: detail, kind, what: BEHAVIOUR[kind] } : { view: detail, kind: 'view', what: 'a view of the parts inside it' };
}

// @doppel:req R2 -- one part in plain facts: where it sits, what it must do (requirement text), what it sends and receives, where it runs, its code
/** The facts of one part of the model, or null when the id is unknown. */
export function partFacts(model, id, { repoUrl = null, commit = null } = {}) {
  const blocks = arr(model?.blocks);
  const block = blocks.find((b) => b.id === id);
  if (!block) return null;
  const name = (bid) => blocks.find((b) => b.id === bid)?.name ?? bid;
  const view = arr(model?.views).find((v) => v.id === block.view);
  const edges = arr(model?.edges);
  const platform = arr(model?.platform);
  return {
    id: block.id,
    name: block.name ?? block.id,
    kind: block.stereotype ?? block.type ?? null,
    outside: block.role === 'external',
    view: view ? viewTitle(view) : (block.view ?? null),
    mustDo: arr(block.requirements).map((r) => (typeof r === 'string' ? r : r?.text)).filter(Boolean),
    sends: edges.filter((e) => e.from === id).map((e) => ({ to: name(e.to), what: e.verb ?? e.label ?? '' })),
    receives: edges.filter((e) => e.to === id).map((e) => ({ from: name(e.from), what: e.verb ?? e.label ?? '' })),
    runsOn: arr(block.runsOn).map((r) => {
      const box = platform.find((p) => p.id === r);
      return box ? { name: box.name ?? r, tech: box.tech ?? null } : { name: r, tech: null };
    }),
    inside: behaviourOf(block.detail),
    code: arr(block.code).filter((p) => typeof p === 'string'),
    tests: arr(block.tests).filter((p) => typeof p === 'string'),
    // the files in the repository at the approved commit, when the project names its repository
    links: [...arr(block.code), ...arr(block.tests)]
      .map((file) => ({ file, link: repoFileLink(repoUrl, commit, file) }))
      .filter((l) => l.link),
    // where the part and each of its requirements are in the code, by line
    whereInCode: placesForAgent(codePlaces(model, {
      blocks: [block.id], requirements: arr(block.requirements).map((r) => r?.id).filter(Boolean), repoUrl, commit, max: 12,
    }).places),
  };
}

/** Finds a part by id or name; the closest names when nothing matches exactly. */
export function findPart(model, query) {
  const blocks = arr(model?.blocks);
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return { block: null, closest: blocks.slice(0, 10).map((b) => b.name ?? b.id) };
  const exact = blocks.find((b) => b.id.toLowerCase() === q || String(b.name ?? '').toLowerCase() === q);
  if (exact) return { block: exact, closest: [] };
  const qw = words(q);
  const scored = blocks
    .map((b) => {
      const bw = words(`${b.name ?? ''} ${b.id}`);
      return { b, score: qw.filter((w) => bw.some((x) => x.startsWith(w) || w.startsWith(x))).length };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
  if (scored.length && (scored.length === 1 || scored[0].score > scored[1].score)) return { block: scored[0].b, closest: [] };
  return { block: null, closest: scored.slice(0, 10).map((s) => s.b.name ?? s.b.id) };
}

// @doppel:req R2 -- the risk the user asks about: by row id, risk id or the words of its title; ambiguity is returned, never guessed
/** The row the user means, or null with the candidates. One open row is taken when no risk is named. */
export function findRow(rows, query) {
  const all = arr(rows);
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) {
    const open = all.filter((r) => r.state === 'open');
    return open.length === 1 ? { row: open[0], candidates: [] } : { row: null, candidates: all };
  }
  const byId = all.find((r) => r.id.toLowerCase() === q || arr(r.riskIds).some((id) => String(id).toLowerCase() === q));
  if (byId) return { row: byId, candidates: [] };
  const titleOf = (r) => String(r.fullTitle ?? r.title ?? '').toLowerCase();
  const byTitle = all.find((r) => titleOf(r) === q || String(r.title ?? '').toLowerCase() === q)
    ?? all.find((r) => { const t = titleOf(r); return t && (t.includes(q) || q.includes(t)); });
  if (byTitle) return { row: byTitle, candidates: [] };
  const qw = new Set(words(q));
  const scored = all
    .map((r) => ({ r, score: words(`${r.fullTitle ?? r.title} ${r.fullDetail ?? r.detail ?? ''} ${arr(r.focus).join(' ')}`).filter((w) => qw.has(w)).length }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
  if (scored.length && (scored.length === 1 || scored[0].score > scored[1].score)) return { row: scored[0].r, candidates: [] };
  return { row: null, candidates: scored.length ? scored.map((s) => s.r) : all };
}

const candidateList = (rows) => arr(rows).slice(0, 12).map((r) => ({ risk: r.id, title: r.fullTitle ?? r.title, severity: r.severity, state: r.state }));

// @doppel:req R8 -- lesson queries: fixed labels, escaped terms, never unbounded
/** CQL for lesson pages that mention any of the terms, in the project's spaces and labels; null without terms. */
export function lessonsCql(terms, { labels = LESSON_LABELS, spaces = [] } = {}) {
  const clean = arr(terms).map(sanitizeTerm).filter(Boolean).slice(0, MAX_TERMS);
  if (!clean.length) return null;
  return lessonPagesCql({ labels, spaces, terms: clean });
}

/** JQL for resolved issues with the lesson labels that mention any of the terms; null without terms. */
export function lessonsJql(terms, { labels = LESSON_LABELS } = {}) {
  const clean = arr(terms).map(sanitizeTerm).filter(Boolean).slice(0, MAX_TERMS);
  if (!clean.length) return null;
  return lessonIssuesJql({ labels, terms: clean });
}

function splitTerms(value) {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,;\n]/) : [];
  return [...new Set(list.map((t) => String(t).trim()).filter(Boolean))];
}

async function readJson(response, operation) {
  if (!response?.ok) throw new Error(formatOperationError(operation, response?.status));
  return response.json();
}

/** Builds the expert handlers over a client. */
export function createExpert(deps = {}) {
  const client = deps.client ?? createUserClient();
  const getCrRisks = deps.getCrRisks ?? defaultGetCrRisks;
  const readModel = deps.readModel ?? ((projectKey) => {
    const reviewState = deps.reviewState ?? createReviewState();
    return createModelReader({ client, cache: reviewState.cache }).readModel(projectKey);
  });
  const knowledgeStore = deps.knowledgeStore ?? createKnowledgeStore();
  const settingsOf = async (projectKey) => {
    try { return await knowledgeStore.getKnowledge(projectKey); } catch { return null; }
  };

  // @doppel:req R2,R47 -- explain-risk: the risk as the panel shows it, the parts it is about and where to look for lessons
  async function explainRisk(payload = {}) {
    const issueKey = issueKeyOf(payload);
    const panel = await getCrRisks(issueKey, { ...deps, client });
    if (panel.status !== 'ok') {
      return { issueKey, status: panel.status, message: panel.message ?? panel.headline ?? 'No risks for this issue.' };
    }
    const { row, candidates } = findRow(panel.rows, payload.risk);
    if (!row) {
      return {
        issueKey,
        status: 'choose',
        note: candidates.length ? 'Several risks could be meant. Ask the user which one, naming them by title.' : 'This change request has no risks.',
        risks: candidateList(candidates),
      };
    }
    const projectKey = issueKey.slice(0, issueKey.lastIndexOf('-'));
    const current = await readModel(projectKey).catch(() => null);
    const model = current?.model ?? null;
    const repo = { repoUrl: repoOf(await settingsOf(projectKey), model).url, commit: current?.approved?.commit ?? null };
    const parts = row.blocks.slice(0, MAX_PARTS).map((id) => partFacts(model, id, repo) ?? { id, name: panel.blockNames?.[id] ?? id });
    return {
      issueKey,
      status: 'ok',
      change: { touches: arr(panel.summary?.touches), phase: panel.phase ?? null, stage: STAGE_WORDS[panel.stage] ?? null },
      // the code linked to the change in Jira, and whether it moved on after the approved architecture
      code: panel.code ? { lines: panel.code.lines, warning: panel.code.stale ?? null } : null,
      risk: {
        title: row.fullTitle ?? row.title,
        severity: row.severity,
        state: row.state,
        askedFor: row.later ? `later, ${STAGE_WORDS[row.stage] ?? row.stage}` : `now, ${STAGE_WORDS[row.stage] ?? row.stage}`,
        source: row.suggestion ? 'AI suggestion: proposed by the AI from the change request and the architecture, not by a rule'
          : `rule ${row.rule ?? 'unknown'} of the ${row.pack ?? 'core'} pack`,
        about: row.fullDetail ?? row.detail ?? null,
        why: row.why ?? null,
        facts: row.facts.slice(0, MAX_FACTS).map((f) => ({
          text: f.text,
          from: f?.source?.kind === 'cr' ? `the change request${f.source.field ? ` (${f.source.field})` : ''}`
            : f?.source?.kind === 'user' ? 'picked by the user' : 'the approved architecture',
        })),
        checks: row.checks,
        evidence: row.evidence ?? null,
        files: row.files,
        tests: row.tests,
        // where in the code, by line, and how sure (marked in the code, found by name, a best guess, or only the file)
        whereInCode: placesForAgent(row.places),
        handled: row.handled ?? null,
        mark: row.mark ?? null,
      },
      parts,
      architecture: row.architecture?.pageId
        ? { version: row.architecture.version ?? null, link: pageHref(row.architecture.pageId), approved: panel.snapshot ?? panel.freshness ?? null }
        : { version: null, link: null, approved: panel.snapshot ?? panel.freshness ?? null },
      lessonTerms: parts.map((p) => p.name),
      note: 'Explain in plain words. Then call find-lessons with lessonTerms. Do not add facts that are not here.',
    };
  }

  // @doppel:req R2 -- get-architecture-part: one part of the approved architecture, by name
  async function getArchitecturePart(payload = {}) {
    const projectKey = projectKeyOf(payload);
    const current = await readModel(projectKey);
    if (!current?.model) {
      return { projectKey, status: 'no-pages', message: 'No architecture pages found for this project.' };
    }
    const { block, closest } = findPart(current.model, payload.part);
    if (!block) {
      return { projectKey, status: 'choose', note: 'No part matched exactly. Ask the user which one, naming these.', parts: closest };
    }
    return {
      projectKey,
      status: 'ok',
      part: partFacts(current.model, block.id, { repoUrl: repoOf(await settingsOf(projectKey), current.model).url, commit: current.approved?.commit ?? null }),
      architecture: { version: current.version ?? null, link: pageHref(current.pageId), approved: current.approved ?? null },
    };
  }

  // @doppel:req R2,R8 -- find-lessons: pages and resolved issues labelled as lessons that mention the parts
  async function findLessons(payload = {}) {
    let terms = splitTerms(payload.terms);
    let projectKey = null;
    try { projectKey = projectKeyOf(payload); } catch { projectKey = null; }
    const settings = projectKey ? await settingsOf(projectKey) : null;
    const labels = settings?.lessons?.labels?.length ? settings.lessons.labels : [...LESSON_LABELS];
    const spaces = settings?.lessons?.spaces ?? [];
    if (!terms.length && (payload.issueKey || payload.context?.jira?.issueKey)) {
      const issueKey = issueKeyOf(payload);
      const res = await client.jira(`/rest/api/3/issue/${issueKey}?fields=components`, { headers: { Accept: 'application/json' } });
      const issue = await readJson(res, `retrieve issue ${issueKey}`);
      terms = arr(issue.fields?.components).map((c) => c.name).filter(Boolean);
    }
    const cql = lessonsCql(terms, { labels, spaces });
    if (!cql) return { terms, pages: [], issues: [], note: 'No part names to search for. Ask which parts the question is about.' };

    const pageRes = await client.confluence(`/wiki/rest/api/search?cql=${encodeURIComponent(cql)}&limit=${MAX_LESSONS}&excerpt=highlight`, { headers: { Accept: 'application/json' } });
    const pages = shapeKnowledgePages(await readJson(pageRes, 'search lesson pages')).slice(0, MAX_LESSONS);

    const searchIssues = settings?.lessons?.jira !== false;
    const issueRes = !searchIssues ? null : await client.jira('/rest/api/3/search/jql', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ jql: lessonsJql(terms, { labels }), maxResults: MAX_LESSONS, fields: ['summary', 'resolution', 'resolutiondate', 'labels'] }),
    });
    const issues = !issueRes ? [] : arr((await readJson(issueRes, 'search lesson issues')).issues).map((i) => ({
      key: i.key,
      summary: i.fields?.summary ?? '',
      resolution: i.fields?.resolution?.name ?? null,
      resolvedOn: i.fields?.resolutiondate ?? null,
      link: `/browse/${i.key}`,
    }));
    return {
      terms,
      labels,
      spaces: spaces.length ? spaces : 'all spaces',
      pages,
      issues,
      note: pages.length || issues.length ? undefined
        : `No lessons learnt mention ${terms.join(', ')}. Say so; do not invent lessons. Lessons are pages or resolved issues labelled ${labels.join(', ')}.`,
    };
  }

  // @doppel:req R43 -- get-knowledge-sources: what the expert is connected to for the project, and what it finds there
  async function getKnowledgeSources(payload = {}) {
    const projectKey = projectKeyOf(payload);
    const knowledge = await settingsOf(projectKey);
    const sources = await checkSources(projectKey, { client, readModel, knowledge: knowledge ?? undefined });
    return {
      projectKey,
      sources: describeSources(sources).map(({ title, state, lines, links, via }) => ({ title, state, lines, links, from: via })),
      note: 'Say what each source is and what was found. A source with an error or not connected: say so and that a project admin sets it on the Phase Advisor project settings page.',
    };
  }

  return { explainRisk, getArchitecturePart, findLessons, getKnowledgeSources };
}

// Forge handlers: called as (payload, context); every request runs as the invoking user.
export const explainRisk = (payload) => createExpert().explainRisk(payload);
export const getArchitecturePart = (payload) => createExpert().getArchitecturePart(payload);
export const findLessons = (payload) => createExpert().findLessons(payload);
export const getKnowledgeSources = (payload) => createExpert().getKnowledgeSources(payload);
// @doppel:end block=advisor-agent
