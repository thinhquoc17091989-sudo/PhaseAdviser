// @doppel:begin block=context-actions req=R43,R45 design=codegeist-phase-advisor/evidence

/*
 * DevInfo: the code linked to a Jira issue, from Jira's development information (filled by the
 * GitHub, GitLab or Bitbucket app when a commit, branch or pull request names the issue key).
 * Read-only, as the given client. Never throws: no field, no app or a read failure gives null.
 *
 *   readDevSummary(client, issueKey) -> { commits, pullRequests, builds, deployments, branches } | null
 *     commits       { count, lastUpdated }        (Jira counts repositories with commits; the date is the last commit)
 *     pullRequests  { count, state, open, lastUpdated }
 *     builds        { count, failed, passed, lastUpdated }
 *     deployments   { count, lastUpdated }
 *   codeFacts(summary, { approvedAt }) -> { lines: [string], stale: string | null }
 */

export const DEV_SUMMARY_FIELD = 'com.atlassian.jira.plugins.jira-development-integration-plugin:devsummarycf';

const GET = { headers: { Accept: 'application/json' } };
let fieldIdCache = null;

/** The id of the Development field on this site (cached), or null. */
export async function devFieldId(client, { fresh = false } = {}) {
  if (fieldIdCache && !fresh) return fieldIdCache;
  const res = await client.jira('/rest/api/3/field', GET);
  if (!res?.ok) return null;
  const fields = await res.json();
  const field = (Array.isArray(fields) ? fields : []).find((f) => f?.schema?.custom === DEV_SUMMARY_FIELD);
  fieldIdCache = field?.id ?? null;
  return fieldIdCache;
}

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const date = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null);

/** Parses the Development field value: a summary string with a `json=` part, or an object. */
export function parseDevSummary(value) {
  let data = null;
  if (value && typeof value === 'object') data = value;
  else if (typeof value === 'string') {
    const at = value.indexOf('json=');
    if (at < 0) return null;
    const text = value.slice(at + 5);
    const end = text.lastIndexOf('}');
    for (let cut = end; cut > 0 && !data; cut = text.lastIndexOf('}', cut - 1)) {
      try { data = JSON.parse(text.slice(0, cut + 1)); } catch { data = null; }
    }
  }
  const s = data?.cachedValue?.summary ?? data?.summary ?? null;
  if (!s || typeof s !== 'object') return null;
  const o = (k) => s[k]?.overall ?? {};
  const pr = o('pullrequest');
  const build = o('build');
  const out = {
    commits: { count: num(o('repository').count), lastUpdated: date(o('repository').lastUpdated) },
    branches: { count: num(o('branch').count), lastUpdated: date(o('branch').lastUpdated) },
    pullRequests: { count: num(pr.count), state: typeof pr.state === 'string' ? pr.state : null, open: pr.open === true, lastUpdated: date(pr.lastUpdated) },
    builds: {
      count: num(build.count),
      failed: num(build.failedBuildCount),
      passed: num(build.successfulBuildCount),
      lastUpdated: date(build.lastUpdated),
    },
    deployments: { count: num(o('deployment-environment').count ?? o('deployment').count), lastUpdated: date(o('deployment-environment').lastUpdated ?? o('deployment').lastUpdated) },
  };
  return out;
}

/** The code linked to an issue in Jira, or null. */
export async function readDevSummary(client, issueKey) {
  try {
    const id = await devFieldId(client);
    if (!id) return null;
    const res = await client.jira(`/rest/api/3/issue/${encodeURIComponent(issueKey)}?fields=${encodeURIComponent(id)}`, GET);
    if (!res?.ok) return null;
    const issue = await res.json();
    return parseDevSummary(issue?.fields?.[id]);
  } catch {
    return null;
  }
}

const day = (at) => {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? String(at) : `${d.getUTCDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// @doppel:req R43,R45 -- what the code of the change shows, and whether it moved on after the approved architecture
/**
 * Plain lines about the linked code, and `stale` when the last commit or pull request update is newer than
 * the architecture approval: the code may have changed the design after the review.
 */
export function codeFacts(summary, { approvedAt = null, approvedCommit = null } = {}) {
  if (!summary) return { lines: [], stale: null, none: true };
  const { commits, pullRequests: pr, builds, deployments, branches } = summary;
  const lines = [];
  if (commits.count) lines.push(`Commits in ${plural(commits.count, 'repository', 'repositories')}${commits.lastUpdated ? `, last on ${day(commits.lastUpdated)}` : ''}.`);
  if (branches.count && !commits.count) lines.push(`${plural(branches.count, 'branch', 'branches')}, no commits yet.`);
  if (pr.count) lines.push(`${plural(pr.count, 'pull request')}${pr.state ? `, ${pr.state.toLowerCase()}` : ''}.`);
  if (builds.count) lines.push(builds.failed ? `Last builds: ${builds.failed} failing of ${builds.count}.` : `Last builds: all ${builds.count} passing.`);
  if (deployments.count) lines.push(`Deployed to ${plural(deployments.count, 'environment')}.`);
  const none = lines.length === 0;
  if (none) lines.push('No commits, branches or pull requests are linked to this issue in Jira yet.');
  const latest = [commits.lastUpdated, pr.lastUpdated].filter(Boolean).sort().pop() ?? null;
  const stale = latest && approvedAt && Date.parse(latest) > Date.parse(approvedAt)
    ? `The code of this change was updated on ${day(latest)}, after the architecture was approved on ${day(approvedAt)}${approvedCommit ? ` (commit ${String(approvedCommit).slice(0, 7)})` : ''}. If the code changed the design, the architecture needs a new review before these risks can be trusted.`
    : null;
  return { lines, stale, none };
}

/** For tests: forget the cached field id. */
export function resetDevFieldCache() { fieldIdCache = null; }

// @doppel:end block=context-actions
