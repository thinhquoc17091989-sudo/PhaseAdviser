import { createHash } from 'node:crypto';
import { inferPhase } from './phase.js';
import { adfPictures, adfToText } from './adf.js';
import { createModelReader, ModelReaderError } from './model-reader.js';
import { collapse, crPlainText, mapImpactWithFallback } from './impact-mapper.js';
import { newPartCard, sketchChange } from './sketch.js';
import { readLessons, topConcerns } from './lessons.js';
import { colourBlocks, loadCorePackRules, loadSecurityPackRules, runRules } from './rule-engine.js';
import { overlayDiagram } from './diagram-overlay.js';
import { reasonRisks } from './risk-reasoner.js';
import { createReviewState } from './review-state.js';
import { createSettingsStore } from './settings.js';
import { createKnowledgeStore, repoCommitLink, repoFileLink, repoOf } from './knowledge.js';
import { codePlaces } from './code-places.js';
import { codeFacts, readDevSummary } from './dev-info.js';
import { sourceSummary } from './knowledge-cards.js';
import { buildRecord, decideHistory, isFrozen } from './analysis-history.js';
import { approvalLine, buildRows, notRunLines, summarise } from './panel-rows.js';
import { advanceTimeline, changeOfRow, flatChanges, labelNamer, rowSummaries, ticketFacts, timelineView } from './timeline.js';
import { plainText } from './marks.js';
import { talkLines } from './talk.js';
import { blocksOfView, checkSnapshot, fileNameHints, pickOutline, touchedViews, viewTitle } from './views.js';

// @doppel:begin block=context-actions req=R1,R2,R3,R4,R5,R6,R8,R13,R20,R35,R45,R47,R54 design=codegeist-phase-advisor/evidence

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

// @doppel:req R43 -- the stage of a ticket in the panel. Workflows differ per team, so no status name decides it:
// a ticket is in design and code until a person presses Start verifying, and stays in verify until a person presses
// Back to design and code, or the ticket is reopened (its status leaves a Done status after that press).
const STATUS_CATEGORY_CACHE = new Map();
async function statusCategoryOf(client, statusId) {
  const id = String(statusId ?? '');
  if (!id) return null;
  if (!STATUS_CATEGORY_CACHE.has(id)) {
    const r = await client.jira(`/rest/api/3/status/${encodeURIComponent(id)}`, { headers: { Accept: 'application/json' } });
    STATUS_CATEGORY_CACHE.set(id, r?.ok ? ((await r.json())?.statusCategory?.key ?? null) : null);
  }
  return STATUS_CATEGORY_CACHE.get(id);
}

/** When the issue left a Done status after `since` (ms), or null. Reads the changelog, at most 10 pages. */
export async function reopenedSince(client, issueKey, since) {
  const key = requireKey(issueKey);
  for (let startAt = 0, page = 0; page < 10; page += 1) {
    const data = await readJson(
      await client.jira(`/rest/api/3/issue/${key}/changelog?startAt=${startAt}&maxResults=100`, { headers: { Accept: 'application/json' } }),
      `read the changelog of ${key}`,
    );
    const values = Array.isArray(data?.values) ? data.values : [];
    for (const entry of values) {
      const at = Date.parse(entry?.created);
      if (!(at > since)) continue;
      for (const item of entry.items ?? []) {
        if (item.field !== 'status' && item.fieldId !== 'status') continue;
        if ((await statusCategoryOf(client, item.from)) === DONE) return at;
      }
    }
    if (data?.isLast !== false || values.length === 0) break;
    startAt += values.length;
  }
  return null;
}

const STAGES_KNOWN = ['build', 'verify'];
/**
 * The stage of a ticket now: `{ stage, by, at, reason }`. `by` and `at` say who moved it and when (null for the
 * default). A ticket analysed in verify before the stage was kept apart stays in verify ("kept").
 */
export async function decideStage(cr, { client, reviewState, previous = null, now = () => Date.now() }) {
  let chosen = typeof reviewState?.getStage === 'function' ? await reviewState.getStage(cr.issueKey) : null;
  if (!STAGES_KNOWN.includes(chosen?.stage)) chosen = null;
  if (!chosen && previous?.stage === 'verify' && typeof reviewState?.setStage === 'function') {
    chosen = { stage: 'verify', by: null, at: Number.isFinite(previous.analysedAt) ? previous.analysedAt : now(), reason: 'kept' };
    await reviewState.setStage(cr.issueKey, chosen);
  }
  if (chosen?.stage === 'verify' && client && Number.isFinite(chosen.at)) {
    const reopened = await reopenedSince(client, cr.issueKey, chosen.at).catch(() => null);
    if (reopened) {
      chosen = { stage: 'build', by: null, at: reopened, reason: 'reopened' };
      await reviewState.setStage(cr.issueKey, chosen);
    }
  }
  return chosen ? { stage: chosen.stage, by: chosen.by ?? null, at: chosen.at ?? null, reason: chosen.reason ?? null }
    : { stage: 'build', by: null, at: null, reason: null };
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

const CR_FIELDS = 'summary,description,labels,components,project,attachment,status,comment,assignee';
const CR_DESCRIPTION_LIMIT = 20000;

// @doppel:req R54 -- text attachments (.txt, .eml, .md, .log, .csv, .json) are read as the viewing user (size-limited, untrusted text); every other attachment is returned as notRead
const READABLE_ATTACHMENT = /\.(txt|eml|md|log|csv|json)$/i;
// Pictures are never read: the Forge LLM takes text only. They are listed so the person can say in words what one shows.
const PICTURE = /\.(png|jpe?g|gif|bmp|webp|svg|heic|tiff?)$/i;
export const PICTURE_REASON = 'picture, not read';
export const ATTACHMENT_FILE_LIMIT = 100 * 1024;
export const ATTACHMENT_TOTAL_LIMIT = 200 * 1024;
export const MAX_ATTACHMENTS_READ = 10;
// Control characters other than tab, newline and carriage return are dropped; the text is never interpreted.
const stripControl = (s) => String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');

/**
 * Reads the text attachments of an issue through `client.jira` (the viewing user), with GET only.
 * `attachments` is the issue's `fields.attachment` list. Returns
 * `{ text: [{ id, filename, text, truncated }], notRead: [{ id, filename, reason }] }`.
 * A readable attachment above the size limit, over the total budget, or whose read fails is listed as notRead
 * with the reason (status only, never the response body). The text is verbatim and untrusted.
 */
export async function readTextAttachments(client, attachments) {
  const text = [];
  const notRead = [];
  let budget = ATTACHMENT_TOTAL_LIMIT;
  for (const att of Array.isArray(attachments) ? attachments : []) {
    const filename = String(att?.filename ?? '');
    const id = String(att?.id ?? '');
    if (!id) continue;
    if (PICTURE.test(filename)) { notRead.push({ id, filename, reason: PICTURE_REASON, picture: true }); continue; }
    if (!READABLE_ATTACHMENT.test(filename)) { notRead.push({ id, filename, reason: 'file type not read' }); continue; }
    if (Number.isFinite(att.size) && att.size > ATTACHMENT_FILE_LIMIT) { notRead.push({ id, filename, reason: 'too large' }); continue; }
    if (text.length >= MAX_ATTACHMENTS_READ || budget <= 0) { notRead.push({ id, filename, reason: 'size limit reached' }); continue; }
    try {
      const response = await client.jira(`/rest/api/3/attachment/content/${encodeURIComponent(id)}`, { method: 'GET', redirect: 'follow' });
      if (!response?.ok) {
        notRead.push({ id, filename, reason: `read failed, status ${Number.isInteger(response?.status) ? response.status : 0}` });
        continue;
      }
      let body = stripControl(await response.text());
      const cap = Math.min(ATTACHMENT_FILE_LIMIT, budget);
      const truncated = body.length > cap;
      if (truncated) body = body.slice(0, cap);
      budget -= body.length;
      text.push({ id, filename, text: body, truncated });
    } catch {
      notRead.push({ id, filename, reason: 'read failed' });
    }
  }
  return { text, notRead };
}

/**
 * Pictures in the description. Jira Cloud keeps a pasted picture as an attachment too, so they are listed
 * only when no picture attachment is listed already: each picture once, never twice.
 */
export function descriptionPictures(description, notRead = []) {
  if (notRead.some((a) => a.picture)) return [];
  return adfPictures(description).map((p, i) => ({
    id: `description-picture-${i + 1}`, filename: p.alt ?? `picture ${i + 1} in the description`, reason: PICTURE_REASON, picture: true,
  }));
}

/** The attachment texts as one block of extra CR text, each under its file name; empty when none was read. */
export function attachmentText(read) {
  return (read ?? []).map((a) => `[attachment ${a.filename}]\n${a.text}`).join('\n\n');
}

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
  const attachments = await readTextAttachments(client, f.attachment);
  return {
    issueKey: key,
    projectKey: String(f.project?.key ?? key.split('-')[0]).toUpperCase(),
    statusCategory: statusCategory(f.status) ?? null,
    statusName: String(f.status?.name ?? ''),
    summary: String(f.summary ?? ''),
    description: adfToText(f.description, CR_DESCRIPTION_LIMIT),
    attachmentText: attachmentText(attachments.text),
    attachmentsRead: attachments.text.map((a) => ({ id: a.id, filename: a.filename, truncated: a.truncated })),
    notRead: [...attachments.notRead, ...descriptionPictures(f.description, attachments.notRead)],
    labels: (Array.isArray(f.labels) ? f.labels : []).filter((l) => typeof l === 'string'),
    components: (Array.isArray(f.components) ? f.components : []).map((c) => c?.name).filter((n) => typeof n === 'string' && n !== ''),
    // @doppel:req R43 -- only the ids of the comments, so the timeline can say one was added; their text is not read
    comments: (Array.isArray(f.comment?.comments) ? f.comment.comments : []).map((c) => c?.id).filter((id) => id != null).map(String),
    // @doppel:req R43 -- who works on the CR, so a part they own does not ask for their own OK
    assignee: String(f.assignee?.displayName ?? ''),
  };
}

/** The CR text the AI helpers read: summary, description and readable attachments, as plain text. */
export function aiTextOf(cr) {
  const full = cr?.attachmentText ? `${crPlainText(cr.description)}

${cr.attachmentText}` : crPlainText(cr?.description);
  return collapse(`${cr?.summary ?? ''}
${full}`);
}
/** The hash of that text: a rejected suggestion stays hidden while it is the same. */
export const textHashOf = (text) => createHash('sha256').update(String(text)).digest('hex').slice(0, 32);

const inputHashOf = (cr, model) => createHash('sha256')
  .update(JSON.stringify([cr.summary, cr.description, cr.labels, cr.components, model.pageId, model.version, cr.statusName ?? '']))
  .digest('hex');

// @doppel:req R35,R47 -- the pipeline for one CR: ModelReader, ImpactMapper, RuleEngine with the project's packs, RiskReasoner, ReviewState
/**
 * Runs the analysis of one change request and stores it.
 * deps: { client: { jira, confluence }, reviewState?, settingsStore?, llm?, reasonerEnabled? }
 * Returns the stored Analysis ({ status: 'ok', ... }), or `{ status: 'no-pages' | 'invalid-model', issueKey, projectKey, message }`
 * when there is nothing to analyse; those are not stored and report no risk.
 * The first analysis records the model page version; later analyses keep it as `firstModel`.
 */
/** At most this many diagrams are read and kept per change request. */
export const MAX_VIEWS = 4;

/**
 * The diagrams to show: every view the change touches (the first view when none does), each with its SVG
 * recoloured by the risks, and the snapshot check of those SVGs against the model.
 *   -> { views: [{ id, title, parent, blocks, own, direct, affected, inside, pageId, version, svg }], snapshot }
 */
async function readTouchedViews(reader, projectKey, current, { direct, indirect, risks, handled }) {
  const model = current.model;
  let shown = touchedViews(model, { direct, indirect, risks });
  if (shown.length === 0 && model.views?.length) {
    const v = model.views[0];
    const { own, all } = blocksOfView(model, v.id);
    shown = [{ id: v.id, title: v.title ?? v.id, parent: v.parent ?? null, blocks: all, own, direct: [], affected: [], inside: [] }];
  }
  const views = [];
  for (const v of shown.slice(0, MAX_VIEWS)) {
    const def = (model.views ?? []).find((x) => x.id === v.id);
    let page = null;
    try { page = await reader.readViewSvg(projectKey, def); } catch { page = null; }
    views.push({
      ...v, pageId: page?.pageId ?? null, version: page?.version ?? null, raw: page?.svg ?? null,
      svg: page ? overlayDiagram({ svg: page.svg, risks, handled }) : null,
    });
  }
  const snapshot = {
    ...checkSnapshot(model, views.map((v) => ({ viewId: v.id, svg: v.raw, pageId: v.pageId, version: v.version }))),
    modelPage: { pageId: current.pageId, version: current.version },
    viewCount: (model.views ?? []).length,
    blockCount: (model.blocks ?? []).length,
    ...(shown.length > MAX_VIEWS ? { moreViews: shown.length - MAX_VIEWS } : {}),
  };
  return { views: views.map(({ raw, ...v }) => v), snapshot };
}

export async function analyzeChangeRequest(issueKey, deps = {}) {
  const { client, llm, reasonerEnabled = false } = deps;
  const reviewState = deps.reviewState ?? createReviewState();
  const settingsStore = deps.settingsStore ?? createSettingsStore();
  const now = deps.now ?? (() => Date.now());

  const cr = await readChangeRequest(issueKey, { client });

  // @doppel:req R45 -- an issue in a done status shows its stored analysis and SVG unchanged; no analysis runs
  const storedForDone = cr.statusCategory === DONE ? await reviewState.getAnalysis(cr.issueKey) : null;
  if (isFrozen(cr.statusCategory, storedForDone) && storedForDone.status !== 'insufficient') {
    return {
      ...storedForDone,
      status: 'ok',
      issueKey: cr.issueKey,
      projectKey: storedForDone.projectKey ?? cr.projectKey,
      // the status as it is now: the analysis is frozen, the ticket moved on to done
      statusName: cr.statusName || (storedForDone.statusName ?? null),
      facts: ticketFacts(cr, { version: storedForDone.modelPageVersion ?? null, stage: storedForDone.stage ?? null }),
      history: decideHistory({ statusCategory: cr.statusCategory, stored: storedForDone }),
    };
  }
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
      message: 'No architecture page was found for this project in Confluence. Load the example from the project settings (Phase Advisor, Example), or publish one: https://github.com/thinhquoc17091989-sudo/PhaseAdviser/blob/main/docs/architecture-format.md',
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

  // @doppel:req R54 -- attachment text is extra CR text, kept verbatim and treated as data
  const fullText = cr.attachmentText ? `${cr.description}\n\n${cr.attachmentText}` : cr.description;
  // @doppel:req R53 -- blocks and change kinds the user picked come first and are always kept
  const confirmed = (typeof reviewState.getConfirmed === 'function' ? await reviewState.getConfirmed(cr.issueKey) : null) ?? null;
  const impact = await mapImpactWithFallback(
    { model: current.model, labels: cr.labels, components: cr.components, summary: cr.summary, description: fullText, confirmed },
    { llm, cache: reviewState.hashCache },
  );
  // docs/ai-strategy.html -- the AI helpers read the CR text; their answers are suggestions, cached by that text
  const aiText = aiTextOf(cr);
  const textHash = textHashOf(aiText);
  const storedNewPart = typeof reviewState.getNewPart === 'function' ? await reviewState.getNewPart(cr.issueKey) : null;
  // @doppel:req R39,R53 -- no block: no rule runs, no risk is computed, nothing is stored; the same status goes to the panel, get-cr-risks and analyze_change_request
  if (impact.status === 'insufficient') {
    const sketch = await sketchChange({ model: current.model, text: aiText, direct: [] }, { llm, cache: reviewState.hashCache });
    return {
      status: 'insufficient',
      issueKey: cr.issueKey,
      projectKey: cr.projectKey,
      message: 'Not enough to judge impact',
      depth: impact.depth,
      missing: impact.missing,
      // @doppel:req R53 -- words of a picture's file name are a hint, never a match: shown as a suggestion only
      suggestions: [...impact.suggestions, ...fileNameHints(current.model, cr.notRead, impact.suggestions)],
      unknownLabels: impact.unknownLabels,
      checklist: (current.model.blocks ?? []).map((b) => ({ id: b.id, name: b.name ?? b.id, view: b.view ?? null })),
      // @doppel:req R53 -- what the part picker walks: the views and the parts that open into another view (no SVG here)
      pick: pickOutline(current.model),
      changeKinds: Array.isArray(confirmed?.changeKinds) ? confirmed.changeKinds : [],
      description: typeof confirmed?.description === 'string' ? confirmed.description : '',
      notRead: cr.notRead,
      risks: [],
      newPart: newPartCard({ suggestion: sketch?.newPart ?? null, stored: storedNewPart, textHash, model: current.model }),
    };
  }

  const packSettings = await settingsStore.getPackSettings(cr.projectKey);
  // @doppel:req R43 -- the stage decides what each risk asks: design and code, or verify. A person moves it, not a status name.
  const moved = await decideStage(cr, { client, reviewState, previous, now });
  const stage = moved.stage;
  const phase = stage === 'verify' ? 'test' : (cr.statusCategory === 'new' ? 'requirements' : 'implementation');
  const packs = packSettings.security ? ['security'] : [];
  const rules = [...loadCorePackRules(), ...(packSettings.security ? loadSecurityPackRules() : [])];
  const crText = { summary: cr.summary, description: fullText };
  const ran = runRules({
    model: current.model, firstModel, impact, packs, rules, custom: packSettings.custom,
    issueKey: cr.issueKey, pageId: current.pageId, version: current.version, cr: { ...crText, assignee: cr.assignee ?? '' },
    changeKinds: confirmed?.changeKinds ?? [],
    stage,
  });

  const risks = await reasonRisks(
    { model: current.model, risks: ran.risks, cr: crText, enabled: reasonerEnabled === true, issueKey: cr.issueKey, pageId: current.pageId, version: current.version, stage, rules },
    { llm },
  );

  // docs/ai-strategy.html section 8 -- the AI sketch from the touched blocks, then the lessons learnt on those parts
  const directIds = impact.direct.map((d) => d.id);
  const sketch = await sketchChange({ model: current.model, text: aiText, direct: directIds }, { llm, cache: reviewState.hashCache });
  const knowledgeStore = deps.knowledgeStore ?? createKnowledgeStore();
  const knowledge = await knowledgeStore.getKnowledge(cr.projectKey).catch(() => null);
  const lessons = await (deps.readLessons ?? readLessons)(client, { spaces: knowledge?.lessons?.spaces ?? [], cache: reviewState.cache });
  const path = (sketch?.path ?? []).map((p) => p.id);
  const concerns = await topConcerns({
    lessons, model: current.model, direct: directIds, path, indirect: impact.indirect.map((d) => d.id).filter((id) => !path.includes(id)),
    kinds: confirmed?.changeKinds ?? [], text: aiText,
  }, { llm, cache: reviewState.hashCache });

  // @doppel:req R35 -- the stored analysis carries page id, version, approval, impacted blocks and the recoloured view SVG
  const impactedIds = [...new Set([...impact.direct, ...impact.indirect].map((d) => d.id))];
  // @doppel:req R35,R45 -- the risks come from the whole approved snapshot; the diagrams of every view the change touches are kept
  const { views, snapshot } = await readTouchedViews(reader, cr.projectKey, current, {
    direct: impact.direct.map((d) => d.id), indirect: impact.indirect.map((d) => d.id), risks, handled: [],
  });

  const analysis = {
    status: 'ok',
    issueKey: cr.issueKey,
    projectKey: cr.projectKey,
    modelPageId: current.pageId,
    modelPageVersion: current.version,
    approved: current.approved,
    blocks: impactedIds,
    phase,
    stage,
    stageMove: moved.at != null ? { by: moved.by, at: moved.at, reason: moved.reason } : null,
    statusName: cr.statusName ?? null,
    views,
    snapshot,
    analysedAt: now(),
    inputHash: inputHashOf({ ...cr, description: fullText }, current),
    notRead: cr.notRead,
    model: { pageId: current.pageId, version: current.version, viewId: views[0]?.id ?? current.model.views?.[0]?.id ?? null, ...(current.model.approved ? { approved: current.model.approved } : {}) },
    firstModel: firstRef,
    impacted: [
      ...impact.direct.map((d) => ({ block: d.id, how: 'direct', via: d.via[0]?.kind ?? null, evidence: d.via })),
      ...impact.indirect.map((d) => ({ block: d.id, how: 'indirect', via: 'edge', evidence: d.via })),
    ],
    unknownLabels: impact.unknownLabels,
    risks,
    // suggestions only: they never change the impacted blocks or the risks
    path: sketch?.path ?? [],
    newPart: newPartCard({ suggestion: sketch?.newPart ?? null, stored: storedNewPart, textHash, model: current.model }),
    concerns,
    lessonCount: lessons.length,
    textHash,
    skipped: ran.skipped,
    colours: ran.colours,
    packs: [...new Set(rules.map((r) => r.pack).concat(packSettings.custom.filter((p) => p.on === true).map((p) => p.pack)))],
    // @doppel:req R43,R45 -- what the timeline compares: hashes, names and ids of the ticket, the architecture version
    facts: ticketFacts(cr, { version: current.version, stage, stageReason: moved.reason }),
  };
  // @doppel:req R45 -- compare risk ids with the stored analysis, add the update notice, store the new record
  const history = decideHistory({
    statusCategory: cr.statusCategory, stored: previous, current: { pageId: current.pageId, version: current.version }, risks,
  });
  const record = buildRecord(analysis, current);
  await reviewState.saveAnalysis(cr.issueKey, record);
  return { ...record, history };
}

// ------------------------------------------------------------ panel JSON and the get-cr-risks action

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// @doppel:req R43,R47 -- the freshness line comes from the optional approval fields of the view, else of the model
function freshnessLine(model, viewId) {
  const view = (model?.views ?? []).find((v) => v.id === viewId);
  return approvalLine(view?.approved ?? model?.approved ?? null) ?? 'The published architecture does not say when it was approved.';
}

// @doppel:req R43,R45 -- one line on what the risks were checked against, and the snapshot warnings
function snapshotLine(snapshot) {
  if (!snapshot) return null;
  const parts = [];
  if (snapshot.viewCount) parts.push(plural(snapshot.viewCount, 'view', 'views'));
  if (snapshot.blockCount) parts.push(plural(snapshot.blockCount, 'part', 'parts'));
  return {
    line: `Risks checked against the whole approved architecture${parts.length ? ` (${parts.join(', ')})` : ''}.`,
    // the short form for the line under the diagram
    checked: parts.length ? `${parts.join(', ')} checked` : 'The whole approved architecture checked',
    consistent: snapshot.consistent !== false,
    warnings: Array.isArray(snapshot.warnings) ? snapshot.warnings : [],
    more: snapshot.moreViews ?? 0,
  };
}

let ruleTitleCache = null;
// Titles of the built-in rules, for rows and "not run" lines of rules without their own sentence.
function ruleTitles() {
  if (!ruleTitleCache) ruleTitleCache = new Map([...loadCorePackRules(), ...loadSecurityPackRules()].map((r) => [r.id, r.title]));
  return ruleTitleCache;
}
// Design checks that need extra architecture facts (owners, platform rules) are extras: when the architecture does not
// give those facts, the check stays quiet instead of adding a "not run" line to every panel.
let designRuleCache = null;
const designRules = () => (designRuleCache ??= new Set(loadCorePackRules().filter((r) => (r.tags ?? []).includes('design')).map((r) => r.id)));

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

  const history = analysis.history ?? null;
  const frozen = history?.frozen === true;
  const current = await reader.readModel(analysis.projectKey);
  const model = current?.model ?? { views: [], blocks: [], edges: [] };
  const names = new Map((model.blocks ?? []).map((b) => [b.id, b.name ?? b.id]));

  // @doppel:req R44 -- the marks of the stage the issue is in; in verify also the design-and-code answers, shown folded
  const stage = analysis.stage ?? 'build';
  const marks = new Map();
  const earlier = new Map();
  for (const risk of analysis.risks) {
    const mark = await reviewState.getHandled(analysis.issueKey, risk.id, stage);
    if (mark) marks.set(risk.id, mark);
    if (stage === 'verify') {
      const before = await reviewState.getHandled(analysis.issueKey, risk.id, 'build');
      if (before) earlier.set(risk.id, before);
    }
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
  // @doppel:req R45 -- each risk carries its history mark (new, unchanged) when the architecture page is newer than the stored analysis
  const historyMarks = history?.marks ?? {};
  const shape = (r, extra = {}) => {
    const mark = marks.get(r.id);
    const withFiles = { ...r, files: mapped(r, 'code'), tests: mapped(r, 'tests'), ...extra };
    if (earlier.has(r.id)) withFiles.earlier = earlier.get(r.id);
    if (historyMarks[r.id]) withFiles.mark = historyMarks[r.id];
    return mark
      ? { ...withFiles, status: 'handled', handled: { by: mark.by ?? null, at: mark.at ?? null, note: mark.note ?? '', ...(mark.skipped ? { skipped: true } : {}) } }
      : { ...withFiles, status: 'open' };
  };
  const risks = analysis.risks.map((r) => shape(r));

  // @doppel:req R42,R47 -- handled marks apply to the colours: a handled high risk leaves the red count and the fill
  const impact = {
    indirect: analysis.impacted
      .filter((i) => i.how === 'indirect')
      .map((i) => ({ id: i.block, via: Array.isArray(i.evidence) ? i.evidence : [] })),
  };
  const colours = colourBlocks(model, analysis.risks, impact, new Set(marks.keys()));

  const directIds = analysis.impacted.filter((i) => i.how === 'direct').map((i) => i.block);
  const indirectIds = analysis.impacted.filter((i) => i.how === 'indirect').map((i) => i.block);
  // @doppel:req R45 -- a frozen issue shows the stored diagrams unchanged; an older record kept one SVG
  let shownViews;
  let snapshot;
  if (frozen) {
    shownViews = Array.isArray(analysis.views) ? analysis.views
      : [{ ...(touchedViews(model, { direct: directIds })[0] ?? { id: analysis.model?.viewId ?? null, title: analysis.model?.viewId ?? '' }), svg: analysis.svg ?? null }];
    snapshot = analysis.snapshot ?? null;
  } else if (current) {
    ({ views: shownViews, snapshot } = await readTouchedViews(reader, analysis.projectKey, current, {
      direct: directIds, indirect: indirectIds, risks: analysis.risks, handled: [...marks.keys()],
    }));
  } else {
    shownViews = [];
    snapshot = null;
  }

  const headline = headlineOf(analysis, risks);
  // @doppel:req R45 -- risks that no longer apply are shown from the stored record, marked, and never counted as open
  for (const r of history?.gone ?? []) {
    const mark = await reviewState.getHandled(analysis.issueKey, r.id, stage);
    risks.push({
      ...r, files: mapped(r, 'code'), tests: mapped(r, 'tests'), mark: 'no longer applies', status: 'closed',
      ...(mark ? { handled: { by: mark.by ?? null, at: mark.at ?? null, note: mark.note ?? '', ...(mark.skipped ? { skipped: true } : {}) } } : {}),
    });
  }

  // @doppel:req R43 -- the panel reads rows: the risks of one rule merged, with a concrete sentence, high first
  const rows = buildRows(risks, { model, direct: directIds, ruleTitles: ruleTitles(), stage });
  // @doppel:req R43 -- the files of a row open in the repository at the approved commit, when the project names its repository
  const knowledgeStore = deps.knowledgeStore ?? createKnowledgeStore();
  const knowledge = await knowledgeStore.getKnowledge(analysis.projectKey).catch(() => null);
  // the repository set for the project, else the one the architecture names
  const repoUrl = repoOf(knowledge, model).url;
  const commit = current?.approved?.commit ?? null;
  for (const row of rows) {
    // @doppel:req R43 -- where the risk is in the code, by line, when the architecture says so; files without a place keep a file link
    const { places, more } = codePlaces(model, { blocks: row.blocks, requirements: row.requirements, repoUrl, commit });
    row.places = places;
    row.morePlaces = more;
    const placed = new Set(places.map((p) => p.file));
    row.links = [...row.files, ...row.tests].filter((file) => !placed.has(file))
      .map((file) => ({ file, link: repoFileLink(repoUrl, commit, file) })).filter((l) => l.link);
  }
  // @doppel:req R43,R45 -- the code linked to the change in Jira, and a warning when it moved on after the approved architecture
  const dev = client ? await (deps.readDevSummary ?? readDevSummary)(client, analysis.issueKey).catch(() => null) : null;
  const code = codeFacts(dev, { approvedAt: current?.approved?.at ?? null, approvedCommit: commit });

  // @doppel:req R43,R45 -- the timeline: what changed on the ticket since the last analysis, and what it did to the
  // questions; each row gets the latest change that touched it
  const nameOf = labelNamer(names);
  let events = [];
  if (analysis.facts && typeof reviewState.getTimeline === 'function') {
    const facts = { ...analysis.facts, code: dev ? { pullRequests: dev.pullRequests?.count ?? 0, prState: dev.pullRequests?.state ?? null, commits: dev.commits?.count ?? 0 } : null };
    const stored = await reviewState.getTimeline(analysis.issueKey);
    const summaries = rowSummaries(rows, (r) => plainText(r.fullTitleMarks ?? r.fullTitle ?? r.title ?? ''));
    const { timeline, event } = advanceTimeline(stored, { facts, rows: summaries, at: (deps.now ?? Date.now)() });
    if (event || JSON.stringify(stored?.rows ?? null) !== JSON.stringify(summaries)) await reviewState.saveTimeline(analysis.issueKey, timeline);
    events = timeline.events;
  }
  for (const row of rows) row.change = changeOfRow(row, events, { nameOf });

  const openRows = rows.filter((r) => r.state === 'open');
  const panelViews = shownViews.map((v) => {
    const own = Array.isArray(v.own) ? v.own : [];
    return {
      id: v.id,
      title: viewTitle(v),
      image: v.svg ?? null,
      blocks: Array.isArray(v.blocks) ? v.blocks : own,
      direct: Array.isArray(v.direct) ? v.direct : [],
      // the inside view of a part: clicking that part on its parent view offers this view
      detailOf: (model.blocks ?? []).find((b) => b.detail === v.id)?.id ?? null,
      open: openRows.filter((r) => r.blocks.some((b) => own.includes(b))).length,
      pageId: v.pageId ?? null,
      version: v.version ?? null,
    };
  });
  return {
    status: 'ok',
    issueKey: analysis.issueKey,
    headline,
    summary: summarise(rows, { model, direct: directIds, indirect: indirectIds }),
    phase: analysis.phase ?? null,
    stage,
    // @doppel:req R43 -- who moved the ticket to its stage and when; null while it is in design and code by default
    stageMove: frozen ? null : (analysis.stageMove ?? null),
    statusName: analysis.statusName ?? null,
    rows,
    directBlocks: directIds,
    blockNames: Object.fromEntries(names),
    notRun: notRunLines((analysis.skipped ?? []).filter((x) => !designRules().has(x?.rule)), ruleTitles()),
    history: history
      // the commit link: the stored one of a done issue, else the approved commit in the repository
      ? { frozen, line: history.line, notice: history.notice, update: history.update ?? null, historyUrl: history.historyUrl, commitUrl: history.commitUrl ?? repoCommitLink(repoUrl, commit) }
      : { frozen: false, line: null, notice: null, update: null, historyUrl: null, commitUrl: repoCommitLink(repoUrl, commit) },
    // the version of the architecture page the risks were checked against
    architectureVersion: Number.isFinite(current?.version) ? current.version : null,
    // @doppel:req R43 -- one diagram per touched view, most relevant first; `view` is the first
    views: panelViews,
    view: panelViews[0] ?? null,
    snapshot: snapshotLine(snapshot),
    freshness: snapshot?.commit ? (approvalLine(snapshot) ?? freshnessLine(model, panelViews[0]?.id)) : freshnessLine(model, panelViews[0]?.id),
    impacted: analysis.impacted.map((i) => ({ block: i.block, name: names.get(i.block) ?? i.block, how: i.how, via: i.via })),
    unknownLabels: analysis.unknownLabels ?? [],
    risks,
    skipped: analysis.skipped ?? [],
    colours,
    packs: analysis.packs ?? [],
    notRead: analysis.notRead ?? [],
    code,
    // @doppel:req R43,R45 -- the timeline, newest first, and the same flat: one entry per question that came, went or changed
    timeline: timelineView(events, { nameOf }),
    changes: flatChanges(events),
    // @doppel:req R43 -- which sources the expert uses, from the project settings
    sources: sourceSummary(knowledge ?? {}, { repoUrl }),
    // docs/ai-strategy.html section 8 -- the top concerns from lessons learnt, the AI's sketched path and new-part card
    concerns: Array.isArray(analysis.concerns) ? analysis.concerns : [],
    lessonCount: Number.isFinite(analysis.lessonCount) ? analysis.lessonCount : null,
    path: Array.isArray(analysis.path) ? analysis.path : [],
    newPart: frozen ? null : (analysis.newPart ?? null),
  };
}

// @doppel:req R47 -- get-cr-risks(issueKey) returns the panel JSON, read-only: nothing is written to Jira and no handled mark changes
/**
 * The action behind `get-cr-risks` and the MCP tool `analyze_change_request`.
 * Without an architecture or with an invalid model it returns { status, issueKey, message, headline, risks: [] }.
 */
export async function getCrRisks(issueKey, deps = {}) {
  const analysis = await analyzeChangeRequest(issueKey, deps);
  if (analysis.status === 'insufficient') return { ...analysis, headline: analysis.message };
  if (analysis.status !== 'ok') {
    return { status: analysis.status, issueKey: analysis.issueKey, message: analysis.message, headline: analysis.message, risks: [] };
  }
  const panel = await buildPanel(analysis, deps);
  // what people said in the panel about the lessons and questions, for the Rovo agent and MCP clients to weigh
  try {
    const reviewState = deps.reviewState ?? createReviewState();
    const talk = typeof reviewState.getTalk === 'function' ? await reviewState.getTalk(analysis.issueKey) : null;
    if (talk) panel.comments = talkLines(talk, { lessons: panel.concerns, rows: panel.rows });
  } catch { /* the comments are extra; the panel stands without them */ }
  return panel;
}

// @doppel:end block=context-actions
