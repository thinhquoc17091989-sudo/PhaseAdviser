import { createRunLedger } from './ledger.js';
import { createSettingsStore } from './settings.js';

// @doppel:begin block=publisher req=R14,R15,R18 design=codegeist-phase-advisor/auto-advice

/*
 * Publisher: decides whether a consolidated report becomes a Jira comment, renders the
 * fixed template and writes the comment as the app (asApp). One comment per issue and
 * phase: created once, then updated in place when the fingerprint changes.
 *
 * Choices where the design leaves room:
 *  - The report is stored for the issue in every case, also for a skip and in dry-run,
 *    so the Rovo agent (`get-panel-report`) can show it.
 *  - Order of the skip reasons: disabled, dry-run, all-generic, same-fingerprint,
 *    cooldown, hourly-cap, daily-cap. The ledger records a cap as `rate-limited (<cap>)`.
 *  - The cooldown and both caps count posts and updates alike.
 *  - Only evidence of kind issue (key) and page (title) is cited; nothing else.
 */

export const HEADER_PREFIX = 'Phase Advisor: advice for ';
export const FOOTER = 'Advice only. Phase Advisor does not enforce your process and does not certify compliance.';
export const GENERIC_TITLE = 'Generic checks (not based on your organization\'s data)';

const SEVERITY_LABEL = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };

// ---------------------------------------------------------------- decision

/** A report whose panel depth is Generic, or that has no organization-specific finding, is all generic. */
const isAllGeneric = (report) => report.panelDepth === 'Generic'
  || (report.findings ?? []).every((f) => f.origin === 'generic' && f.severity !== 'critical');

/**
 * Pure. `ledgerState` is `{ lastPost: {commentId, fingerprint}|null, lastPostAt: ms|null, counters: {hour, day} }`.
 * `settings` is `{ enabled, mode, postGeneric, cooldownMinutes, maxPostsPerHour, maxPostsPerDay, autoAdviceEnabled }`;
 * a missing value means "no limit" or the permissive default.
 * Returns `{ action: 'post' | 'update' | 'skip', reason? }`.
 */
// @doppel:req R15,R14 -- post, update or skip: disabled, dry-run, all-generic, same fingerprint, cooldown, hourly cap, daily cap
export function decidePost(report, ledgerState, settings, now) {
  const st = ledgerState ?? {};
  const cfg = settings ?? {};
  if (cfg.autoAdviceEnabled === false || cfg.enabled === false) return { action: 'skip', reason: 'disabled' };
  if (cfg.mode === 'dry-run') return { action: 'skip', reason: 'dry-run' };
  if (isAllGeneric(report) && !cfg.postGeneric) return { action: 'skip', reason: 'all-generic' };
  const last = st.lastPost ?? null;
  if (last && last.fingerprint === report.fingerprint) return { action: 'skip', reason: 'same-fingerprint' };
  const cooldownMs = (Number.isFinite(cfg.cooldownMinutes) ? cfg.cooldownMinutes : 0) * 60000;
  if (cooldownMs > 0 && Number.isFinite(st.lastPostAt) && now - st.lastPostAt < cooldownMs) {
    return { action: 'skip', reason: 'cooldown' };
  }
  if (Number.isFinite(cfg.maxPostsPerHour) && (st.counters?.hour ?? 0) >= cfg.maxPostsPerHour) {
    return { action: 'skip', reason: 'hourly-cap' };
  }
  if (Number.isFinite(cfg.maxPostsPerDay) && (st.counters?.day ?? 0) >= cfg.maxPostsPerDay) {
    return { action: 'skip', reason: 'daily-cap' };
  }
  return { action: last?.commentId ? 'update' : 'post' };
}

// ---------------------------------------------------------------- template

const text = (t, marks) => (marks ? { type: 'text', text: t, marks } : { type: 'text', text: t });
const para = (...content) => ({ type: 'paragraph', content });
const bullets = (items) => ({
  type: 'bulletList',
  content: items.map((c) => ({ type: 'listItem', content: [para(...c)] })),
});

/** Cited sources: issue keys and page titles only; never excerpts or descriptions. */
// @doppel:req R16,R14 -- cite issue keys and page titles only
export function sourcesOf(finding) {
  const out = [];
  for (const e of finding.evidence ?? []) {
    if ((e.kind === 'issue' || e.kind === 'page') && typeof e.ref === 'string' && !out.includes(e.ref)) out.push(e.ref);
  }
  return out;
}

function findingItem(f) {
  const line = [text(`${SEVERITY_LABEL[f.severity] ?? f.severity}: `, [{ type: 'strong' }]), text(`${f.title}. ${f.recommendedAction}`)];
  const src = sourcesOf(f);
  if (src.length) line.push(text(` Sources: ${src.join(', ')}.`));
  return line;
}

/**
 * Renders the ADF body from fixed text. `mention` is `{ id, text }` of the assignee, used only
 * when the report has a critical finding. Model text appears only in finding titles and actions.
 */
// @doppel:req R14,R15,R18,R16 -- fixed template: header, depth per specialist, findings, collapsed generic checks, conflicts, unavailable, advice-only footer
export function renderComment(report, { unavailable = [], mention = null } = {}) {
  const content = [{ type: 'heading', attrs: { level: 3 }, content: [text(`${HEADER_PREFIX}${report.phase}`)] }];
  if (mention && (report.findings ?? []).some((f) => f.severity === 'critical')) {
    content.push(para(
      { type: 'mention', attrs: { id: mention.id, text: mention.text ?? '@assignee' } },
      text(' this advice contains a critical finding to check.'),
    ));
  }
  content.push(para(text(`Depth of the advice: ${report.panelDepth}`, [{ type: 'strong' }])));
  const depths = report.specialistDepths ?? [];
  if (depths.length) {
    content.push(bullets(depths.map((d) => [text(`${d.specialist}: ${d.level}${d.missing?.length ? `. Missing: ${d.missing.join(', ')}` : ''}`)])));
  }
  if ((report.findings ?? []).length) {
    content.push(para(text('Checks to consider', [{ type: 'strong' }])));
    content.push({
      type: 'orderedList',
      content: report.findings.map((f) => ({ type: 'listItem', content: [para(...findingItem(f))] })),
    });
  } else content.push(para(text('No organization-specific checks for this phase.')));
  const conflicts = (report.findings ?? []).concat(report.genericChecks ?? []).filter((f) => f.openConflict);
  if (conflicts.length) {
    content.push(para(text('Open conflicts between specialists', [{ type: 'strong' }])));
    content.push(bullets(conflicts.map((f) => [text(`${f.title}: ${f.openConflict.positions.join(' | ')}`)])));
  }
  if ((report.genericChecks ?? []).length) {
    content.push({
      type: 'expand',
      attrs: { title: GENERIC_TITLE },
      content: [bullets(report.genericChecks.map((f) => [text(`${SEVERITY_LABEL[f.severity] ?? f.severity}: ${f.title}. ${f.recommendedAction}`)]))],
    });
  }
  if (report.notShownCount > 0) content.push(para(text(`${report.notShownCount} more checks were not shown.`)));
  if (unavailable.length) {
    content.push(para(text(`Unavailable specialists: ${unavailable.map((u) => u.specialist ?? u).join(', ')}.`)));
  }
  content.push({ type: 'rule' });
  content.push(para(text(FOOTER, [{ type: 'em' }])));
  return { version: 1, type: 'doc', content };
}

// ---------------------------------------------------------------- Jira write

/** The default client: Jira as the app. Loaded lazily so tests never import @forge/api. */
export function createAppClient() {
  return {
    async jira(path, init) {
      const { default: api, assumeTrustedRoute } = await import('@forge/api');
      return api.asApp().requestJira(assumeTrustedRoute(path), init);
    },
  };
}

const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' };
const failure = (what, res) => new Error(`${what} failed with status ${res?.status ?? 'unknown'}`);

/**
 * Builds the publisher. Injectable: `ledger`, `settings`, `client` (`{ jira(path, init) }`, as the app), `now()`.
 * Returns `{ publish(report, { job, unavailable }), getLatestReport(issueKey) }`.
 */
export function createPublisher(deps = {}) {
  const ledger = deps.ledger ?? createRunLedger();
  const settingsStore = deps.settings ?? createSettingsStore();
  const client = deps.client ?? createAppClient();
  const now = deps.now ?? (() => Date.now());

  async function assigneeMention(issueKey) {
    try {
      const res = await client.jira(`/rest/api/3/issue/${encodeURIComponent(issueKey)}?fields=assignee`, { headers: { Accept: 'application/json' } });
      if (res.ok === false) return null;
      const a = (await res.json())?.fields?.assignee;
      return a?.accountId ? { id: a.accountId, text: `@${a.displayName ?? 'assignee'}` } : null;
    } catch {
      return null;
    }
  }

  async function createComment(issueKey, body) {
    const res = await client.jira(`/rest/api/3/issue/${encodeURIComponent(issueKey)}/comment`, {
      method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ body }),
    });
    if (res.ok === false) throw failure('create comment', res);
    const id = (await res.json())?.id;
    if (!id) throw new Error('create comment returned no id');
    return String(id);
  }

  // @doppel:req R15 -- update the comment of the same issue and phase in place; a deleted comment is created again
  async function updateComment(issueKey, commentId, body) {
    const res = await client.jira(`/rest/api/3/issue/${encodeURIComponent(issueKey)}/comment/${encodeURIComponent(commentId)}`, {
      method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ body }),
    });
    if (res.status === 404) return createComment(issueKey, body);
    if (res.ok === false) throw failure('update comment', res);
    return String(commentId);
  }

  // @doppel:req R14,R15,R16,R18,R6 -- decide, then write the one advisory comment as the app; a failed write fails the run and stores no fingerprint
  async function publish(report, { job = {}, unavailable = [] } = {}) {
    const issueKey = report.issueKey;
    const transitionKey = job.transitionKey ?? report.transitionKey;
    const projectKey = job.projectKey ?? String(issueKey).split('-')[0];
    const t = now();
    try {
      const [project, site] = await Promise.all([settingsStore.getProjectSettings(projectKey), settingsStore.getSiteSettings()]);
      const cfg = { ...project, maxPostsPerDay: site.maxPostsPerDay, autoAdviceEnabled: site.autoAdviceEnabled };
      await ledger.saveReport(issueKey, { report, unavailable, phase: report.phase, transitionKey, storedAt: t });
      const state = {
        lastPost: await ledger.getPost(issueKey, report.phase),
        lastPostAt: await ledger.getLastPostAt(issueKey),
        counters: await ledger.getCounters(projectKey, t),
      };
      const decision = decidePost(report, state, cfg, t);
      if (decision.action === 'skip') {
        const rate = decision.reason === 'hourly-cap' || decision.reason === 'daily-cap';
        await ledger.setStatus(transitionKey, 'skipped', rate ? `rate-limited (${decision.reason})` : decision.reason, t);
        return { status: 'skipped', reason: decision.reason };
      }
      const hasCritical = (report.findings ?? []).some((f) => f.severity === 'critical');
      const mention = hasCritical ? await assigneeMention(issueKey) : null;
      const body = renderComment(report, { unavailable, mention });
      const commentId = decision.action === 'update'
        ? await updateComment(issueKey, state.lastPost.commentId, body)
        : await createComment(issueKey, body);
      await ledger.recordPost(issueKey, report.phase, { commentId, fingerprint: report.fingerprint, postedAt: t });
      await ledger.incrementPosts(projectKey, t);
      await ledger.setStatus(transitionKey, 'posted', null, t);
      return { status: 'posted', reason: null, action: decision.action, commentId };
    } catch (err) {
      const reason = String(err?.message ?? err);
      try { await ledger.markFailed(transitionKey, reason, t); } catch { /* keep the original reason */ }
      return { status: 'failed', reason };
    }
  }

  // @doppel:req R14 -- the latest stored report of an issue, for get-panel-report
  async function getLatestReport(issueKey) {
    return (await ledger.getReport(issueKey)) ?? null;
  }

  return { publish, getLatestReport };
}

let defaultPublisher = null;
const getDefault = () => (defaultPublisher ??= createPublisher());

/** Matches the Coordinator's `deps.publish(report, { job, unavailable })`. */
export const publish = (report, ctx) => getDefault().publish(report, ctx);
/** Used by the `get-panel-report` action. */
export const getLatestReport = (issueKey) => getDefault().getLatestReport(issueKey);

// @doppel:end block=publisher
