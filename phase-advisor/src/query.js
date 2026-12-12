// @doppel:begin block=context-actions req=R2,R8 design=codegeist-phase-advisor/evidence
const STOP_WORDS = new Set([
  'about', 'after', 'again', 'also', 'and', 'are', 'because', 'been', 'before', 'being',
  'could', 'does', 'for', 'from', 'have', 'into', 'issue', 'make', 'need', 'not', 'should',
  'that', 'the', 'their', 'then', 'there', 'this', 'update', 'when', 'where', 'will', 'with',
  'would', 'add', 'fix', 'new', 'use',
]);

const MAX_KEYWORDS = 6;
const MAX_LIST_ITEMS = 10;

// @doppel:req R8 -- escape terms so they cannot break out of a JQL or CQL string
/** Keeps letters, digits, spaces and hyphens so a term can never break out of a JQL/CQL string. */
export function sanitizeTerm(value) {
  return String(value ?? '')
    .replace(/[^\p{L}\p{N}\s_-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractKeywords(text, limit = MAX_KEYWORDS) {
  const seen = new Set();
  for (const word of sanitizeTerm(text).toLowerCase().split(' ')) {
    if (word.length > 3 && !STOP_WORDS.has(word)) seen.add(word);
    if (seen.size === limit) break;
  }
  return [...seen];
}

function quoted(values) {
  return values.map((value) => `"${sanitizeTerm(value)}"`).join(', ');
}

/**
 * Builds a JQL query for resolved issues that share components, labels or
 * wording with the given issue. Returns null when there is nothing to match on,
 * so the caller never sends an unbounded query.
 */
export function buildSimilarIssuesJql({ issueKey, components = [], labels = [], keywords = [] }) {
  const clauses = [];
  const cleanComponents = components.map(sanitizeTerm).filter(Boolean).slice(0, MAX_LIST_ITEMS);
  const cleanLabels = labels.map(sanitizeTerm).filter(Boolean).slice(0, MAX_LIST_ITEMS);

  if (cleanComponents.length) clauses.push(`component in (${quoted(cleanComponents)})`);
  if (cleanLabels.length) clauses.push(`labels in (${quoted(cleanLabels)})`);
  for (const keyword of keywords.map(sanitizeTerm).filter(Boolean).slice(0, MAX_KEYWORDS)) {
    clauses.push(`summary ~ "${keyword}"`);
  }
  if (!clauses.length) return null;

  const exclude = /^[A-Z][A-Z0-9_]+-\d+$/i.test(issueKey ?? '')
    ? ` AND key != "${issueKey.toUpperCase()}"`
    : '';
  return `statusCategory = Done${exclude} AND (${clauses.join(' OR ')}) ORDER BY updated DESC`;
}

/** Builds a CQL query for Confluence pages that mention any of the given terms, in the given spaces (all when none). */
export function buildKnowledgeCql(terms, spaces = []) {
  const clean = terms.map(sanitizeTerm).filter(Boolean).slice(0, MAX_KEYWORDS);
  if (!clean.length) return null;
  const matches = clean.map((term) => `(title ~ "${term}" OR text ~ "${term}")`);
  const keys = (Array.isArray(spaces) ? spaces : []).filter((k) => /^~?[A-Za-z0-9][A-Za-z0-9_-]{0,254}$/.test(k)).slice(0, MAX_LIST_ITEMS);
  const inSpaces = keys.length ? ` AND space in (${keys.map((k) => `"${k}"`).join(', ')})` : '';
  return `type = page${inSpaces} AND (${matches.join(' OR ')}) ORDER BY lastmodified DESC`;
}

// @doppel:req R2,R8 -- topic JQL: similar-issue query plus the topic's terms and link types, all escaped
/**
 * Like `buildSimilarIssuesJql`, but narrowed to a specialist topic. `topic` is an `evidenceSpec`:
 * `{ jqlTerms, linkTypes }`. The topic's terms must match the summary or a label, and each link type
 * must be present, so the result is a subset of what the unfiltered query finds. Returns null when
 * there is nothing to match on.
 */
export function buildTopicJql(issue = {}, topic = {}) {
  const terms = (topic.jqlTerms ?? []).map(sanitizeTerm).filter(Boolean).slice(0, MAX_KEYWORDS);
  const linkTypes = (topic.linkTypes ?? []).map(sanitizeTerm).filter(Boolean).slice(0, MAX_LIST_ITEMS);
  const base = buildSimilarIssuesJql(issue);
  if (!base && !terms.length) return null;

  const topicClauses = [
    ...terms.map((term) => `summary ~ "${term}"`),
    ...terms.map((term) => `labels = "${term.replace(/\s+/g, '-')}"`),
  ];
  const parts = ['statusCategory = Done'];
  if (/^[A-Z][A-Z0-9_]+-\d+$/i.test(issue.issueKey ?? '')) parts.push(`key != "${issue.issueKey.toUpperCase()}"`);
  if (base) {
    // The similar-issues clauses, already parenthesised: "... AND (clauses) ORDER BY ..."
    parts.push(base.slice(base.indexOf(' AND (') + 5, base.lastIndexOf(' ORDER BY')));
  }
  if (topicClauses.length) parts.push(`(${topicClauses.join(' OR ')})`);
  if (linkTypes.length) parts.push(`issueLinkType in (${quoted(linkTypes)})`);
  return `${parts.join(' AND ')} ORDER BY updated DESC`;
}

// @doppel:req R2,R8 -- topic CQL: the topic's terms plus profile terms, all escaped
/** Builds a CQL query from a topic's `cqlTerms`, the issue's own terms and the process profile's terms. */
export function buildTopicCql(issue = {}, topic = {}, profile = {}) {
  const terms = [
    ...(topic.cqlTerms ?? []),
    ...(profile?.terms ?? []),
    ...(issue.components ?? []),
  ].map(sanitizeTerm).filter(Boolean);
  const seen = new Set();
  const unique = terms.filter((t) => !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase())).slice(0, MAX_KEYWORDS);
  if (!(topic.cqlTerms ?? []).map(sanitizeTerm).some(Boolean)) return null;
  return buildKnowledgeCql(unique);
}
// @doppel:end block=context-actions
