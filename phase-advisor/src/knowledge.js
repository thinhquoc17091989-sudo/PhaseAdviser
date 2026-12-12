import { approvalOf, ARCHITECTURE_LABEL } from './model-reader.js';

// @doppel:begin block=settings-store req=R15,R16,R25,R51 design=codegeist-phase-advisor/auto-advice

/*
 * What the Phase Advisor expert knows, per project: where its knowledge comes from and what it
 * finds there now. Stored in Forge storage under `knowledge:<projectKey>`, written by the settings page.
 *   architecture  the approved architecture published to Confluence (label phase-advisor-architecture)
 *   lessons       Confluence spaces and labels of lessons-learnt pages; resolved Jira issues with those labels
 *   knowledge     Confluence spaces searched for other pages (empty: the whole site)
 *   code          the repository the architecture's files live in; files open at the approved commit
 * The check reads only, as the person on the settings page, so it shows what that person can see.
 */

/** The labels that mark a page or an issue as a lesson learnt, unless the project sets its own. */
export const LESSON_LABELS = Object.freeze([
  'lessons-learnt', 'lessons-learned', 'lesson-learnt', 'lesson-learned', 'postmortem', 'post-mortem', 'retrospective',
]);

export const knowledgeKey = (projectKey) => `knowledge:${projectKey}`;
export const MAX_SPACES = 10;
export const MAX_LABELS = 10;

export const DEFAULT_KNOWLEDGE = Object.freeze({
  architecture: Object.freeze({ source: 'confluence' }),
  lessons: Object.freeze({ spaces: Object.freeze([]), labels: LESSON_LABELS, jira: true }),
  knowledge: Object.freeze({ spaces: Object.freeze([]) }),
  code: Object.freeze({ repoUrl: '' }),
});

const SPACE_KEY = /^~?[A-Za-z0-9][A-Za-z0-9_-]{0,254}$/;
const LABEL = /^[a-z0-9][a-z0-9_.-]{0,99}$/;
// Only the three common hosts, so a file link can never point anywhere else.
const REPO_URL = /^https:\/\/(github\.com|gitlab\.com|bitbucket\.org)\/([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+)$/;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : []);
const fresh = () => ({
  architecture: { source: 'confluence' },
  lessons: { spaces: [], labels: [...LESSON_LABELS], jira: true },
  knowledge: { spaces: [] },
  code: { repoUrl: '' },
});

function list(value, pattern, max, what) {
  const items = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,;\s]+/) : null;
  if (!items) return { error: `${what} must be a list.` };
  const out = [];
  for (const raw of items) {
    const v = String(raw ?? '').trim();
    if (!v) continue;
    if (!pattern.test(v)) return { error: `"${v.slice(0, 60)}" is not a valid ${what.replace(/s$/, '')}.` };
    if (!out.includes(v)) out.push(v);
  }
  if (out.length > max) return { error: `At most ${max} ${what}.` };
  return { value: out };
}

/** The repository URL without a trailing slash or .git, or null when it is not a supported https URL. */
export function normaliseRepoUrl(url) {
  const m = REPO_URL.exec(String(url ?? '').trim().replace(/\/+$/, '').replace(/\.git$/i, ''));
  return m ? `https://${m[1]}/${m[2]}` : null;
}

// @doppel:req R15 -- strict validation of what the settings page saves; unknown fields are dropped
export function validateKnowledge(input) {
  if (!isObj(input)) return { error: 'Knowledge settings must be an object.' };
  const out = fresh();
  if (input.lessons !== undefined) {
    if (!isObj(input.lessons)) return { error: 'lessons must be an object.' };
    if (input.lessons.spaces !== undefined) {
      const s = list(input.lessons.spaces, SPACE_KEY, MAX_SPACES, 'space keys');
      if (s.error) return s;
      out.lessons.spaces = s.value;
    }
    if (input.lessons.labels !== undefined) {
      const l = list(String(Array.isArray(input.lessons.labels) ? input.lessons.labels.join(',') : input.lessons.labels ?? '').toLowerCase(), LABEL, MAX_LABELS, 'labels');
      if (l.error) return l;
      if (!l.value.length) return { error: 'Give at least one lessons-learnt label.' };
      out.lessons.labels = l.value;
    }
    if (input.lessons.jira !== undefined) {
      if (typeof input.lessons.jira !== 'boolean') return { error: 'lessons.jira must be true or false.' };
      out.lessons.jira = input.lessons.jira;
    }
  }
  if (input.knowledge !== undefined) {
    if (!isObj(input.knowledge)) return { error: 'knowledge must be an object.' };
    const s = list(input.knowledge.spaces ?? [], SPACE_KEY, MAX_SPACES, 'space keys');
    if (s.error) return s;
    out.knowledge.spaces = s.value;
  }
  if (input.code !== undefined) {
    if (!isObj(input.code)) return { error: 'code must be an object.' };
    const raw = String(input.code.repoUrl ?? '').trim();
    if (raw) {
      const url = normaliseRepoUrl(raw);
      if (!url) return { error: 'The repository must be an https link to GitHub, GitLab or Bitbucket, for example https://github.com/team/repo.' };
      out.code.repoUrl = url;
    }
  }
  return { value: out };
}

/** A stored value read leniently: anything invalid gives the defaults for that part. */
export function knowledgeFrom(raw) {
  if (!isObj(raw)) return fresh();
  const out = fresh();
  for (const part of ['lessons', 'knowledge', 'code']) {
    const v = validateKnowledge({ [part]: raw[part] });
    if (v.value) out[part] = v.value[part];
  }
  return out;
}

let defaultKvs = null;
async function forgeKvs() {
  if (!defaultKvs) defaultKvs = (await import('@forge/kvs')).kvs;
  return defaultKvs;
}

export function createKnowledgeStore({ kvs } = {}) {
  const client = async () => kvs ?? forgeKvs();
  return {
    async getKnowledge(projectKey) {
      try {
        return knowledgeFrom(await (await client()).get(knowledgeKey(projectKey)));
      } catch {
        return fresh();
      }
    },
    async saveKnowledge(projectKey, input) {
      const v = validateKnowledge(input);
      if (v.error) throw new Error(v.error);
      await (await client()).set(knowledgeKey(projectKey), v.value);
      return v.value;
    },
  };
}

// @doppel:req R43 -- the repository: the one set on the settings page, else the one the architecture names (Doppelgeist writes its git remote)
/** `{ url, from: 'settings' | 'architecture' | null }`; only github.com, gitlab.com and bitbucket.org addresses count. */
export function repoOf(knowledge, model) {
  const set = normaliseRepoUrl(knowledge?.code?.repoUrl);
  if (set) return { url: set, from: 'settings' };
  const named = normaliseRepoUrl(model?.repository);
  return named ? { url: named, from: 'architecture' } : { url: null, from: null };
}

// @doppel:req R43 -- a file of the architecture, opened in the repository at the approved commit
/** A link to a file at a commit, or null without a repository or commit. */
export function repoFileLink(repoUrl, commit, path) {
  const repo = normaliseRepoUrl(repoUrl);
  if (!repo || typeof path !== 'string' || !path || /(^|\/)\.\.(\/|$)/.test(path)) return null;
  const ref = typeof commit === 'string' && /^[0-9a-f]{7,40}$/i.test(commit) ? commit : null;
  if (!ref) return null;
  const file = path.replace(/^\.?\/+/, '').split('/').map(encodeURIComponent).join('/');
  if (repo.startsWith('https://bitbucket.org/')) return `${repo}/src/${ref}/${file}`;
  if (repo.startsWith('https://gitlab.com/')) return `${repo}/-/blob/${ref}/${file}`;
  return `${repo}/blob/${ref}/${file}`;
}

/** A link to a commit, or null. */
export function repoCommitLink(repoUrl, commit) {
  const repo = normaliseRepoUrl(repoUrl);
  if (!repo || typeof commit !== 'string' || !/^[0-9a-f]{7,40}$/i.test(commit)) return null;
  if (repo.startsWith('https://bitbucket.org/')) return `${repo}/commits/${commit}`;
  if (repo.startsWith('https://gitlab.com/')) return `${repo}/-/commit/${commit}`;
  return `${repo}/commit/${commit}`;
}

const cqlList = (values) => values.map((v) => `"${String(v).replace(/["\\]/g, '')}"`).join(', ');

/** CQL for lesson pages in the given spaces (all when none) with any of the labels; `terms` narrow it when given. */
export function lessonPagesCql({ labels = LESSON_LABELS, spaces = [], terms = [] } = {}, sanitize = (t) => t) {
  const ls = arr(labels).filter((l) => LABEL.test(l));
  if (!ls.length) return null;
  const parts = ['type = page', `label in (${cqlList(ls)})`];
  const ss = arr(spaces).filter((s) => SPACE_KEY.test(s));
  if (ss.length) parts.push(`space in (${cqlList(ss)})`);
  const ts = arr(terms).map(sanitize).filter(Boolean).slice(0, 6);
  if (ts.length) parts.push(`(${ts.map((t) => `(title ~ "${t}" OR text ~ "${t}")`).join(' OR ')})`);
  return `${parts.join(' AND ')} ORDER BY lastmodified DESC`;
}

/** JQL for resolved issues with any of the lesson labels; `terms` narrow it when given. */
export function lessonIssuesJql({ labels = LESSON_LABELS, projectKey = null, terms = [] } = {}, sanitize = (t) => t) {
  const ls = arr(labels).filter((l) => LABEL.test(l));
  if (!ls.length) return null;
  const parts = ['statusCategory = Done', `labels in (${cqlList(ls)})`];
  if (projectKey && /^[A-Z][A-Z0-9_]{1,19}$/i.test(projectKey)) parts.push(`project = "${projectKey.toUpperCase()}"`);
  const ts = arr(terms).map(sanitize).filter(Boolean).slice(0, 6);
  if (ts.length) parts.push(`(${ts.map((t) => `text ~ "${t}"`).join(' OR ')})`);
  return `${parts.join(' AND ')} ORDER BY resolutiondate DESC`;
}

const ok = async (res, what) => {
  if (!res?.ok) throw new Error(`${what} failed (status ${res?.status ?? 'unknown'})`);
  return res.json();
};
const GET = { headers: { Accept: 'application/json' } };

async function confluenceSearch(client, cql, limit) {
  const data = await ok(await client.confluence(`/wiki/rest/api/search?cql=${encodeURIComponent(cql)}&limit=${limit}`, GET), 'Confluence search');
  return { total: Number.isInteger(data?.totalSize) ? data.totalSize : arr(data?.results).length, results: arr(data?.results) };
}

async function jiraCount(client, jql) {
  const data = await ok(await client.jira('/rest/api/3/search/approximate-count', {
    method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ jql }),
  }), 'Jira count');
  return Number.isInteger(data?.count) ? data.count : 0;
}

/** The Confluence spaces the person can see, for the space pickers (at most 100). */
export async function listSpaces(client) {
  const { results } = await confluenceSearch(client, 'type = space ORDER BY title', 100);
  const out = [];
  for (const r of results) {
    const key = r?.space?.key ?? null;
    const name = r?.space?.name ?? r?.title ?? key;
    if (key && !out.some((s) => s.key === key)) out.push({ key, name });
  }
  return out;
}

const pageLink = (pageId) => (pageId ? `/wiki/pages/viewpage.action?pageId=${encodeURIComponent(pageId)}` : null);
const errorOf = (e) => ({ connected: false, error: e?.message ?? 'could not be read' });

// @doppel:req R43,R45 -- what the expert is connected to now: each source with what was found there, read-only
/**
 * Checks each source. Never throws: a source that cannot be read carries `error`.
 * deps: `client` ({ jira, confluence }), `readModel(projectKey)`, `knowledge` (the settings), `spaces` (optional list for names).
 */
export async function checkSources(projectKey, { client, readModel, knowledge = fresh() } = {}) {
  const k = knowledgeFrom(knowledge);
  const out = { projectKey, settings: k };

  let model = null;
  let approved = null;
  try {
    const current = await readModel(projectKey);
    if (!current?.model) {
      out.architecture = { connected: false, source: 'confluence', note: `No page labelled ${ARCHITECTURE_LABEL} names this project. Publish the architecture from Doppelgeist.` };
    } else {
      model = current.model;
      approved = current.approved ?? approvalOf(model);
      const blocks = arr(model.blocks);
      out.architecture = {
        connected: true,
        source: 'confluence',
        title: current.title ?? null,
        version: current.version ?? null,
        link: pageLink(current.pageId),
        approved,
        views: arr(model.views).length,
        parts: blocks.length,
        requirements: new Set(blocks.flatMap((b) => arr(b.requirements).map((r) => r?.text ?? r))).size,
        behaviourViews: blocks.filter((b) => typeof b.detail === 'string' && /\.(state|activity|seq)$/.test(b.detail)).length,
      };
    }
  } catch (e) {
    out.architecture = { source: 'confluence', ...errorOf(e) };
  }

  try {
    const cql = lessonPagesCql({ labels: k.lessons.labels, spaces: k.lessons.spaces });
    const found = await confluenceSearch(client, cql, 5);
    const lessons = {
      connected: true,
      spaces: k.lessons.spaces.length ? k.lessons.spaces : 'all spaces',
      labels: k.lessons.labels,
      pages: found.total,
      examples: found.results.map((r) => r?.content?.title ?? r?.title).filter(Boolean).slice(0, 5),
    };
    if (k.lessons.jira) {
      try {
        lessons.issues = await jiraCount(client, lessonIssuesJql({ labels: k.lessons.labels, projectKey }));
      } catch (e) {
        lessons.issuesError = e?.message ?? 'could not be counted';
      }
    }
    out.lessons = lessons;
  } catch (e) {
    out.lessons = { spaces: k.lessons.spaces, labels: k.lessons.labels, ...errorOf(e) };
  }

  out.knowledge = { connected: true, spaces: k.knowledge.spaces.length ? k.knowledge.spaces : 'all spaces' };

  const codeParts = model ? arr(model.blocks).filter((b) => arr(b.code).length > 0) : [];
  const files = codeParts.flatMap((b) => arr(b.code)).length;
  const firstFile = codeParts[0]?.code?.[0] ?? null;
  const repo = repoOf(k, model);
  out.code = {
    connected: Boolean(repo.url),
    repoUrl: repo.url,
    repoFrom: repo.from,
    commit: approved?.commit ?? null,
    commitLink: repoCommitLink(repo.url, approved?.commit),
    partsWithCode: codeParts.length,
    files,
    example: firstFile ? { file: firstFile, link: repoFileLink(repo.url, approved?.commit, firstFile) } : null,
  };
  if (!repo.url) out.code.note = 'Add the repository link so files open at the approved commit, or publish the architecture again from Doppelgeist: it names the repository.';
  else if (!approved?.commit) out.code.note = 'The published architecture names no approved commit, so files cannot be opened at it.';
  try {
    // Jira's development information: issues of this project with linked commits or pull requests
    out.code.issuesWithCode = await jiraCount(client, `project = "${projectKey}" AND (development[commits].all > 0 OR development[pullrequests].all > 0)`);
  } catch (e) {
    out.code.issuesWithCodeError = e?.message ?? 'could not be counted';
  }
  return out;
}

export { describeSources } from './knowledge-cards.js';

// @doppel:end block=settings-store
