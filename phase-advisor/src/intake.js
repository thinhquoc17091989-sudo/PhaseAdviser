import { triggerSetFor } from './lifecycle.js';
import { readStoredScan, refreshStyles, resolveEffective } from './profile.js';
import { createProfileStore } from './profile-store.js';
import { createRunLedger } from './ledger.js';
import { createSettingsStore } from './settings.js';
import { createReviewState } from './review-state.js';

// @doppel:begin block=run-queue req=R12,R15 design=codegeist-phase-advisor/auto-advice

export const QUEUE_KEY = 'analysis-queue';
export const TRIGGERS = ['status', 'sprint-start', 'sprint-close', 'aging'];

let defaultQueue = null;
// Lazy so tests (and code that injects a queue) never load @forge/events.
async function forgeQueue() {
  if (!defaultQueue) {
    const { Queue } = await import('@forge/events');
    const q = new Queue({ key: QUEUE_KEY });
    // @forge/events v2: the job travels as `body` and the consumer reads `event.body`.
    defaultQueue = { push: (job) => q.push({ body: job }) };
  }
  return defaultQueue;
}

/**
 * The analysis queue. A job is `{ trigger, key, transitionKey, issueKey, issueId, projectKey }`;
 * the consumer is the Coordinator. `queue` is any object with `push(payload)`.
 */
// @doppel:req R12,R15 -- one job per claimed transition; the job carries its trigger type
export function createRunQueue({ queue } = {}) {
  return {
    async push(job) {
      if (!job || !TRIGGERS.includes(job.trigger) || typeof job.transitionKey !== 'string' || !job.transitionKey) {
        throw new Error('invalid analysis job');
      }
      return (queue ?? (await forgeQueue())).push(job);
    },
  };
}

// @doppel:end block=run-queue

// @doppel:begin block=event-intake req=R12,R15,R17,R25,R46 design=codegeist-phase-advisor/auto-advice

export const OPT_OUT_LABEL = 'no-phase-advice';
export const SPRINT_PAGE = 50;
const MAX_PAGES = 20;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

let defaultKvs = null;
async function forgeKvs() {
  if (!defaultKvs) defaultKvs = (await import('@forge/kvs')).kvs;
  return defaultKvs;
}

/** Reads `status` items from an issue-updated changelog; `readable:false` when the changelog is missing or malformed. */
function statusItem(event) {
  const items = event?.changelog?.items;
  if (!Array.isArray(items)) return { readable: false, item: null };
  const item = items.find((i) => isObj(i) && (i.field === 'status' || i.fieldId === 'status')) ?? null;
  return { readable: true, item };
}

/**
 * Decides whether an issue-updated event starts an analysis. Pure.
 * Returns `{ analyse, reason, readable }`; `readable:false` means the changelog item could not be read
 * and the caller must compare the current status with the ledger.
 */
// @doppel:req R12,R15 -- only real status changes of the user start an analysis; self events, opted-out projects and the opt-out label do not
export function shouldAnalyse(event, { labels, projectOn = true } = {}) {
  if (!isObj(event)) return { analyse: false, reason: 'no-event' };
  if (event.selfGenerated === true || event.ignoreSelf === true) return { analyse: false, reason: 'self-generated' };
  if (!projectOn) return { analyse: false, reason: 'opted-out' };
  const issueLabels = labels ?? event.issue?.fields?.labels ?? [];
  if (Array.isArray(issueLabels) && issueLabels.includes(OPT_OUT_LABEL)) return { analyse: false, reason: 'label' };
  const { readable, item } = statusItem(event);
  if (!readable) return { analyse: true, reason: 'unreadable', readable: false };
  if (!item) return { analyse: false, reason: 'no-status-change' };
  return { analyse: true, reason: 'status', readable: true };
}

/** `issueId | toStatusId | changelogId`, falling back to `issueId | toStatusId | timestamp` when the changelog id is absent. */
// @doppel:req R15 -- the idempotency key of a transition, with the timestamp fallback
export function transitionKey(issueId, toStatusId, changelogId, timestamp) {
  const last = changelogId !== undefined && changelogId !== null && changelogId !== '' ? changelogId : timestamp;
  return `${issueId}|${toStatusId}|${last}`;
}

export const sprintJobKey = (sprintId, trigger, issueId) => `${sprintId}|${trigger}|${issueId}`;
export const agingJobKey = (issueId, statusId, bucket) => `${issueId}|${statusId}|${bucket}`;

/** Number of whole thresholds elapsed; 0 means not aged yet. */
// @doppel:req R25 -- one aging job per whole threshold step, not one per scan
export function agingBucket(enteredAt, now, thresholdHours) {
  if (!(thresholdHours > 0) || !Number.isFinite(enteredAt)) return 0;
  return Math.max(0, Math.floor((now - enteredAt) / (thresholdHours * 3600000)));
}

const defaultLayer = (fields) => {
  const t = fields?.issuetype;
  if (!t) return 'work-item';
  if (t.subtask) return 'sub-task';
  const h = t.hierarchyLevel;
  if (h === 1) return 'epic';
  if (typeof h === 'number' && h > 1) return 'initiative';
  return 'work-item';
};

/**
 * Builds the intake. Dependencies are injectable:
 * `ledger`, `settings`, `queue` (`RunQueue`), `client` (`{ jira(path, init) }`), `getStyle(projectKey)`,
 * `kvs` (sprint states), `now()`.
 */
export function createEventIntake(deps = {}) {
  const ledger = deps.ledger ?? createRunLedger();
  const settings = deps.settings ?? createSettingsStore();
  const queue = deps.queue ?? createRunQueue();
  const client = deps.client;
  const now = deps.now ?? (() => Date.now());
  const kvs = async () => deps.kvs ?? forgeKvs();
  const layerOf = deps.layerOf ?? defaultLayer;
  const reviewState = deps.reviewState ?? createReviewState(deps.kvs ? { kvs: deps.kvs } : {});

  const getStyle = deps.getStyle ?? (async (projectKey) => {
    const scan = await readStoredScan(projectKey, deps.kvs ? { kvs: deps.kvs } : {});
    const setup = await createProfileStore(deps.kvs ? { kvs: deps.kvs } : {}).getSetupState(projectKey);
    return resolveEffective(scan, setup).style?.value ?? null;
  });

  async function jiraJson(path, init) {
    const res = await client.jira(path, init);
    if (res.ok === false) throw new Error(`Jira ${res.status}`);
    return res.json();
  }

  /** Checks the site switch first, then the project switch. */
  async function gate(projectKey) {
    const site = await settings.getSiteSettings();
    if (!site.autoAdviceEnabled) return { on: false, reason: 'site-disabled', site };
    const p = await settings.getProjectSettings(projectKey);
    if (!p.enabled) return { on: false, reason: 'opted-out', site };
    return { on: true, mode: p.mode, site, project: p };
  }

  /** The style trigger set for the project and layer (LifecycleModel). */
  async function triggersFor(projectKey, fields) {
    let style = null;
    try { style = await getStyle(projectKey); } catch { style = null; }
    return triggerSetFor(style, layerOf(fields));
  }

  /** Claims the key, then pushes one job; a push failure marks the run failed. */
  async function claimAndQueue(job, issueKey, { retryDeferred = false } = {}) {
    const t = now();
    let { claimed } = await ledger.claim(job.transitionKey, issueKey, t);
    if (!claimed && retryDeferred) {
      const rec = await ledger.getRun(job.transitionKey);
      if (rec?.status === 'deferred') {
        await ledger.setStatus(job.transitionKey, 'claimed', null, t);
        claimed = true;
      }
    }
    if (!claimed) return { queued: false, reason: 'already-claimed' };
    try {
      await queue.push(job);
    } catch (e) {
      await ledger.markFailed(job.transitionKey, `queue push failed: ${e?.message ?? e}`, t);
      return { queued: false, reason: 'push-failed' };
    }
    return { queued: true, reason: null };
  }

  const mkJob = (trigger, key, issue, projectKey, extra = {}) => ({
    trigger, key, transitionKey: key, issueKey: issue.key, issueId: String(issue.id), projectKey, ...extra,
  });

  async function currentIssue(issueKey) {
    return jiraJson(`/rest/api/3/issue/${encodeURIComponent(issueKey)}?fields=status,project,labels,issuetype,statuscategorychangedate`);
  }

  /** Latest status item of an issue's changelog, or null. */
  async function latestStatusChange(issueKey) {
    let startAt = 0;
    let latest = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const d = await jiraJson(`/rest/api/3/issue/${encodeURIComponent(issueKey)}/changelog?startAt=${startAt}&maxResults=100`);
      const values = d.values ?? [];
      for (const h of values) {
        const it = (h.items ?? []).find((i) => i.field === 'status' || i.fieldId === 'status');
        if (it) latest = { changelogId: h.id, toStatusId: it.to, created: Date.parse(h.created) };
      }
      if (d.isLast !== false || values.length === 0) break;
      startAt += values.length;
    }
    return latest;
  }

  /**
   * Records a user's status change into a status whose name contains "review" as `transition:<issue>`.
   * Queues nothing. Returns the record, or null when the event is not such a change.
   */
  // @doppel:req R46,R12 -- only user changes into a review status are recorded; the app's own changes and other statuses are not
  async function recordReviewTransition(event) {
    if (!isObj(event) || event.selfGenerated === true || event.ignoreSelf === true) return null;
    const item = statusItem(event).item;
    const name = item?.toString;
    if (typeof name !== 'string' || !name.toLowerCase().includes('review')) return null;
    const issue = event.issue ?? {};
    if (!issue.key) return null;
    const key = transitionKey(issue.id, item.to, event.changelog?.id, event.eventTimestamp ?? event.timestamp ?? now());
    const record = { transitionKey: key, toStatusId: String(item.to), toStatus: name, at: now() };
    await reviewState.setTransition(issue.key, record);
    return record;
  }

  // @doppel:req R12 -- the handler makes no model call: filter, claim, push one job
  async function handleStatusChange(event) {
    try { await recordReviewTransition(event); } catch { /* the flag is optional; never block intake */ }
    const issue = event?.issue ?? {};
    const projectKey = issue.fields?.project?.key ?? event?.project?.key ?? String(issue.key ?? '').split('-')[0];
    const g = await gate(projectKey);
    if (!g.on) return { queued: false, reason: g.reason };
    const d = shouldAnalyse(event);
    if (!d.analyse) return { queued: false, reason: d.reason };

    let issueKey = issue.key;
    let issueId = issue.id;
    let toStatusId;
    let changelogId = event.changelog?.id;
    let timestamp = event.eventTimestamp ?? event.timestamp ?? now();
    let fields = issue.fields;

    if (d.readable) {
      toStatusId = statusItem(event).item.to;
    } else {
      // R12.4: unreadable changelog item: read the current status and compare with the ledger.
      const cur = await currentIssue(issueKey);
      issueId = cur.id ?? issueId;
      fields = cur.fields ?? {};
      if ((fields.labels ?? []).includes(OPT_OUT_LABEL)) return { queued: false, reason: 'label' };
      toStatusId = fields.status?.id;
      changelogId = undefined;
      timestamp = Date.parse(fields.statuscategorychangedate) || timestamp;
      if (toStatusId === undefined) return { queued: false, reason: 'no-status' };
    }
    const triggers = await triggersFor(projectKey, fields);
    if (!triggers.includes('status')) return { queued: false, reason: 'trigger-not-in-style' };

    const key = transitionKey(issueId, toStatusId, changelogId, timestamp);
    const r = await claimAndQueue(mkJob('status', key, { id: issueId, key: issueKey }, projectKey, { toStatusId: String(toStatusId) }), issueKey);
    return r;
  }

  async function sprintIssues(sprintId) {
    const out = [];
    for (let page = 0, startAt = 0; page < MAX_PAGES; page++) {
      const d = await jiraJson(`/rest/agile/1.0/sprint/${encodeURIComponent(sprintId)}/issue?startAt=${startAt}&maxResults=${SPRINT_PAGE}&fields=project,labels,issuetype`);
      const issues = d.issues ?? [];
      out.push(...issues);
      startAt += issues.length;
      if (issues.length === 0 || startAt >= (d.total ?? 0)) break;
    }
    return out;
  }

  async function handleSprint(trigger, sprintId, { fromScan = false } = {}) {
    const result = { queued: 0, skipped: 0 };
    const issues = await sprintIssues(sprintId);
    for (const issue of issues) {
      const projectKey = issue.fields?.project?.key;
      if (!projectKey || (issue.fields.labels ?? []).includes(OPT_OUT_LABEL)) { result.skipped++; continue; }
      const g = await gate(projectKey);
      if (!g.on) { result.skipped++; continue; }
      if (!(await triggersFor(projectKey, issue.fields)).includes(trigger)) { result.skipped++; continue; }
      const key = sprintJobKey(sprintId, trigger, issue.id);
      const r = await claimAndQueue(mkJob(trigger, key, issue, projectKey, { sprintId: String(sprintId), fromScan }), issue.key);
      if (r.queued) result.queued++; else result.skipped++;
    }
    return result;
  }

  // @doppel:req R25 -- sprint start event: one job per sprint issue
  const handleSprintStart = (event) => handleSprint('sprint-start', event?.sprint?.id);
  // @doppel:req R25 -- sprint close event: one job per sprint issue
  const handleSprintClose = (event) => handleSprint('sprint-close', event?.sprint?.id);

  /**
   * Chooses the transitions the scan should queue: those with no ledger entry, or a deferred or
   * retryable failed one; each key once; at most `limit`. Candidates are
   * `{ transitionKey, issueKey, ... }`.
   */
  // @doppel:req R17 -- selectScanCandidates: missing, deferred or retryable-failed, each key once, up to the batch limit
  async function selectScanCandidates(candidates, limit) {
    const seen = new Set();
    const picked = [];
    for (const c of candidates) {
      if (picked.length >= limit) break;
      if (seen.has(c.transitionKey)) continue;
      seen.add(c.transitionKey);
      const rec = await ledger.getRun(c.transitionKey);
      if (!rec || rec.status === 'deferred' || (rec.status === 'failed' && (await ledger.canRetry(c.transitionKey)))) picked.push(c);
    }
    return picked;
  }

  async function optedInProjects() {
    const out = [];
    let startAt = 0;
    for (let page = 0; page < MAX_PAGES; page++) {
      const d = await jiraJson(`/rest/api/3/project/search?startAt=${startAt}&maxResults=50`);
      const values = d.values ?? [];
      for (const p of values) if ((await gate(p.key)).on) out.push(p.key);
      startAt += values.length;
      if (d.isLast !== false || values.length === 0) break;
    }
    return out;
  }

  async function searchIssues(jql, fields, max = 100) {
    const out = [];
    let nextPageToken;
    for (let page = 0; page < MAX_PAGES && out.length < max; page++) {
      const qs = `jql=${encodeURIComponent(jql)}&maxResults=50&fields=${fields}${nextPageToken ? `&nextPageToken=${encodeURIComponent(nextPageToken)}` : ''}`;
      const d = await jiraJson(`/rest/api/3/search/jql?${qs}`);
      out.push(...(d.issues ?? []));
      nextPageToken = d.nextPageToken;
      if (!nextPageToken || d.isLast) break;
    }
    return out;
  }

  /** Detects sprint starts and closes the events missed, comparing board sprint states with the last seen ones. */
  async function scanSprints(projectKey, batchLeft) {
    const store = await kvs();
    const boards = (await jiraJson(`/rest/agile/1.0/board?projectKeyOrId=${encodeURIComponent(projectKey)}&maxResults=50`)).values ?? [];
    const out = [];
    for (const b of boards) {
      const sprints = (await jiraJson(`/rest/agile/1.0/board/${b.id}/sprint?state=active,closed&maxResults=50`)).values ?? [];
      const seenKey = `sprint-states:${b.id}`;
      const prev = (await store.get(seenKey)) ?? null;
      const cur = Object.fromEntries(sprints.map((s) => [String(s.id), s.state]));
      if (prev) {
        for (const s of sprints) {
          const before = prev[String(s.id)];
          if (before === s.state) continue;
          if (s.state === 'active' && before === undefined) out.push(['sprint-start', s.id]);
          if (s.state === 'closed') {
            if (before === undefined) out.push(['sprint-start', s.id]);
            out.push(['sprint-close', s.id]);
          }
        }
      }
      await store.set(seenKey, cur);
    }
    return out.slice(0, Math.max(0, batchLeft));
  }

  // @doppel:req R17,R25 -- daily scan: missed transitions, missed sprint changes, aging jobs; at most scanBatchLimit
  async function handleDailyScan() {
    const site = await settings.getSiteSettings();
    const summary = { queued: 0, considered: 0, sprint: 0, aging: 0, skipped: site.autoAdviceEnabled ? null : 'site-disabled' };
    if (!site.autoAdviceEnabled) return summary;
    const limit = site.scanBatchLimit;
    const projects = await optedInProjects();
    const t = now();

    for (const projectKey of projects) {
      if (summary.queued >= limit) break;
      const p = await settings.getProjectSettings(projectKey);
      const issues = await searchIssues(
        `project = "${projectKey}" AND statusCategory != Done AND labels not in ("${OPT_OUT_LABEL}") ORDER BY updated DESC`,
        'status,project,labels,issuetype,statuscategorychangedate',
      );
      const statusCands = [];
      const agingCands = [];
      for (const issue of issues) {
        if ((issue.fields?.labels ?? []).includes(OPT_OUT_LABEL)) continue;
        const triggers = await triggersFor(projectKey, issue.fields);
        const latest = await latestStatusChange(issue.key);
        if (triggers.includes('status') && latest) {
          statusCands.push({ ...mkJob('status', transitionKey(issue.id, latest.toStatusId, latest.changelogId), issue, projectKey, { toStatusId: String(latest.toStatusId) }), issueKey: issue.key });
        }
        const statusId = issue.fields?.status?.id;
        const hours = p.agingThresholds?.[statusId];
        if (triggers.includes('aging') && hours && latest && String(latest.toStatusId) === String(statusId)) {
          const bucket = agingBucket(latest.created, t, hours);
          if (bucket >= 1) agingCands.push(mkJob('aging', agingJobKey(issue.id, statusId, bucket), issue, projectKey, { toStatusId: String(statusId), agingBucket: bucket }));
        }
      }
      for (const group of [statusCands, agingCands]) {
        const picked = await selectScanCandidates(group, limit - summary.queued);
        summary.considered += group.length;
        for (const job of picked) {
          const r = await claimAndQueue(job, job.issueKey, { retryDeferred: true });
          if (r.queued) { summary.queued++; if (job.trigger === 'aging') summary.aging++; }
        }
      }
      if (summary.queued < limit) {
        let missed = [];
        try { missed = await scanSprints(projectKey, limit - summary.queued); } catch { missed = []; }
        for (const [trigger, sprintId] of missed) {
          const r = await handleSprint(trigger, sprintId, { fromScan: true });
          summary.sprint += r.queued;
          summary.queued += r.queued;
        }
      }
    }
    return summary;
  }

  // @doppel:req R21,R24 -- weekly scheduled refresh of the style scan for opted-in projects
  async function handleWeeklyStyleRefresh() {
    const site = await settings.getSiteSettings();
    if (!site.autoAdviceEnabled) return { refreshed: [], skipped: 'site-disabled' };
    const projects = await optedInProjects();
    const store = createProfileStore(deps.kvs ? { kvs: deps.kvs } : {});
    const refreshed = await (deps.refreshStyles ?? refreshStyles)(projects, { client, store, kvs: deps.kvs, now: now() });
    return { refreshed, skipped: null };
  }

  return {
    handleStatusChange,
    handleSprintStart,
    handleSprintClose,
    handleDailyScan,
    handleWeeklyStyleRefresh,
    selectScanCandidates,
  };
}

// @doppel:end block=event-intake
