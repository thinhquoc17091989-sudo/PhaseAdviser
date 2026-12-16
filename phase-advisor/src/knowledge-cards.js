// @doppel:begin block=settings-page req=R43 design=codegeist-phase-advisor/evidence
// No imports: the settings page (browser) and the agent action both use it.

const arr = (v) => (Array.isArray(v) ? v : []);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const dateOf = (at) => (typeof at === 'string' && at.length >= 10 ? at.slice(0, 10) : null);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "13 Dec 2026" from "2026-12-13..."; null when it is not a date. */
export function dayOf(at) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(typeof at === 'string' ? at : '');
  return m && MONTHS[Number(m[2]) - 1] ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : null;
}
/** One fact of a card: a label and its value in pieces, each piece text with an optional link. */
const fact = (label, ...pieces) => ({ label, parts: pieces.filter(Boolean).map((x) => (typeof x === 'string' ? { text: x } : x)) });
const dim = (f) => ({ ...f, dim: true });
const repoShort = (url) => (/^https:\/\/[^/]+\/(.+?)\/?$/.exec(String(url ?? ''))?.[1] ?? String(url ?? ''));
// how many lesson titles a card shows before "and N more"
export const EXAMPLES_SHOWN = 3;

// @doppel:req R43 -- the check in plain lines: one card per source, its state and what was found
/**
 * Cards for the settings page: { id, title, state: 'connected'|'missing'|'error', lines, links, via, facts }.
 * `via` says where each piece comes from: [{ from: 'Confluence'|'Jira'|'Repository'|'Teamwork Graph', what, short, on }].
 * `facts` are the same findings as a short label list: [{ label, parts: [{ text, href? }], dim? }]; the lessons card
 * also has `examples` (titles) and `more` (how many lessons beyond them). `lines` stay for the Rovo agent.
 */
export function describeSources(s = {}) {
  const cards = [];
  const a = s.architecture ?? {};
  cards.push({
    id: 'architecture',
    title: 'Architecture',
    state: a.error ? 'error' : a.connected ? 'connected' : 'missing',
    lines: a.error ? [`Confluence: ${a.error}`]
      : a.connected ? [
        `Confluence page "${a.title ?? 'architecture'}"${a.version != null ? `, version ${a.version}` : ''}.`,
        `${plural(a.views ?? 0, 'view', 'views')}, ${plural(a.parts ?? 0, 'part', 'parts')}, ${plural(a.requirements ?? 0, 'requirement', 'requirements')}${a.behaviourViews ? `, ${plural(a.behaviourViews, 'part', 'parts')} with an inside view` : ''}.`,
        a.approved?.commit
          ? `Approved${a.approved.by ? ` by ${a.approved.by}` : ''}${dateOf(a.approved.at) ? ` on ${dateOf(a.approved.at)}` : ''} at commit ${a.approved.commit.slice(0, 7)}.`
          : 'No approval recorded on the page.',
      ]
        : [a.note ?? 'No architecture found for this project.'],
    links: a.link ? [{ label: 'Open the architecture', href: a.link }] : [],
    via: [{ from: 'Confluence', what: 'the approved architecture page, published by Doppelgeist after each approval', short: 'approved page, published by Doppelgeist', on: a.connected === true }],
    facts: a.error ? [fact('Problem', a.error)]
      : a.connected ? [
        fact('Page', { text: a.title ?? 'architecture', href: a.link ?? undefined }, a.version != null ? ` · version ${a.version}` : null),
        fact('Holds', [plural(a.views ?? 0, 'view', 'views'), plural(a.parts ?? 0, 'part', 'parts'), plural(a.requirements ?? 0, 'requirement', 'requirements'), a.behaviourViews ? `${plural(a.behaviourViews, 'part', 'parts')} with an inside view` : null].filter(Boolean).join(' · ')),
        a.approved?.commit
          ? fact('Approved', [a.approved.by, dayOf(a.approved.at), `commit ${a.approved.commit.slice(0, 7)}`].filter(Boolean).join(' · '))
          : dim(fact('Approved', 'No approval recorded on the page')),
      ]
        : [fact('Status', a.note ?? 'No architecture found for this project.')],
  });
  const l = s.lessons ?? {};
  const where = Array.isArray(l.spaces) ? `spaces ${l.spaces.join(', ')}` : 'all spaces';
  cards.push({
    id: 'lessons',
    title: 'Lessons learnt',
    state: l.error ? 'error' : (l.pages ?? 0) + (l.issues ?? 0) > 0 ? 'connected' : 'missing',
    lines: l.error ? [`Confluence: ${l.error}`] : [
      `${plural(l.pages ?? 0, 'page', 'pages')} in ${where} labelled ${arr(l.labels).join(', ')}.`,
      ...(l.examples?.length ? [`For example: ${l.examples.join('; ')}.`] : []),
      ...(l.issues !== undefined ? [`${plural(l.issues, 'resolved issue', 'resolved issues')} in this project with those labels.`] : []),
      ...(l.issuesError ? [`Jira: ${l.issuesError}`] : []),
      ...((l.pages ?? 0) + (l.issues ?? 0) === 0 ? ['Nothing recorded yet: the expert will say no lesson is recorded.'] : []),
    ],
    links: [],
    via: [
      { from: 'Confluence', what: 'pages with the lesson labels', short: 'pages with the lesson labels', on: !l.error },
      { from: 'Jira', what: 'resolved issues with the lesson labels', short: 'resolved issues with the lesson labels', on: l.issues !== undefined },
    ],
    facts: l.error ? [fact('Problem', l.error)] : [
      (l.pages ?? 0) + (l.issues ?? 0) === 0
        ? fact('Found', 'Nothing recorded yet')
        : fact('Found', `${plural(l.pages ?? 0, 'page', 'pages')} in ${where}`, l.issues !== undefined ? { text: ` · ${plural(l.issues, 'resolved Jira issue', 'resolved Jira issues')}`, dim: true } : null),
      ...(l.issuesError ? [dim(fact('Jira', l.issuesError))] : []),
    ],
    examples: arr(l.examples).map((t) => String(t).replace(/^\s*lesson\s*:\s*/i, '')).slice(0, EXAMPLES_SHOWN),
    more: Math.max(0, (l.pages ?? 0) - Math.min(arr(l.examples).length, EXAMPLES_SHOWN)),
  });
  const c = s.code ?? {};
  const tw = s.teamworkGraph ?? { connected: false, what: 'commit dates and who changed a part: not connected yet' };
  cards.push({
    id: 'code',
    title: 'Code',
    state: c.connected ? 'connected' : 'missing',
    lines: [
      c.repoUrl ? `Repository ${c.repoUrl}${c.repoFrom === 'architecture' ? ', named by the architecture (set one here to use another)' : ''}.` : 'No repository set.',
      `${plural(c.files ?? 0, 'file', 'files')} mapped to ${plural(c.partsWithCode ?? 0, 'part', 'parts')} in the architecture.`,
      ...(c.issuesWithCode !== undefined ? [`${plural(c.issuesWithCode, 'issue', 'issues')} of this project with linked commits or pull requests in Jira.`] : []),
      ...(c.issuesWithCodeError ? [`Jira development information: ${c.issuesWithCodeError}`] : []),
      ...(c.note ? [c.note] : []),
    ],
    links: [
      ...(c.commitLink ? [{ label: `Approved commit ${String(c.commit).slice(0, 7)}`, href: c.commitLink }] : []),
      ...(c.example?.link ? [{ label: c.example.file, href: c.example.link }] : []),
    ],
    via: [
      { from: 'Confluence', what: 'which files belong to which part, from the architecture', short: 'which files belong to which part', on: (c.files ?? 0) > 0 },
      { from: 'Repository', what: 'the files themselves, opened at the approved commit', short: 'the files, at the approved commit', on: Boolean(c.repoUrl) },
      { from: 'Jira', what: 'commits, pull requests and builds linked to each issue (development information)', short: 'commits, pull requests and builds per issue', on: c.issuesWithCode !== undefined },
      { from: 'Teamwork Graph', what: tw.what, short: tw.connected === true ? 'who changed a part, and when' : 'who changed a part, and when: not connected yet', on: tw.connected === true },
    ],
    facts: [
      c.repoUrl
        ? fact('Repository', { text: repoShort(c.repoUrl), href: /^https:\/\//.test(c.repoUrl) ? c.repoUrl : undefined }, c.repoFrom === 'architecture' ? { text: ' · named by the architecture', dim: true } : null)
        : dim(fact('Repository', 'None set')),
      fact('Mapped', `${plural(c.files ?? 0, 'file', 'files')} to ${plural(c.partsWithCode ?? 0, 'part', 'parts')}`),
      ...(c.issuesWithCode === 0 ? [dim(fact('Linked work', 'No issue has linked commits or pull requests yet'))]
        : c.issuesWithCode !== undefined ? [fact('Linked work', `${plural(c.issuesWithCode, 'issue', 'issues')} with linked commits or pull requests`)] : []),
      ...(c.issuesWithCodeError ? [dim(fact('Jira', c.issuesWithCodeError))] : []),
      ...(c.commit ? [fact('Opens at', 'approved commit ', { text: String(c.commit).slice(0, 7), href: c.commitLink ?? undefined })] : []),
      ...(c.note ? [dim(fact('Note', c.note))] : []),
    ],
  });
  const k = s.knowledge ?? {};
  cards.push({
    id: 'knowledge',
    title: 'Other knowledge',
    state: 'connected',
    lines: [Array.isArray(k.spaces) ? `Confluence spaces ${k.spaces.join(', ')}.` : 'All Confluence spaces the person asking can see.'],
    links: [],
    via: [{ from: 'Confluence', what: 'search of design notes and standards pages', short: 'page search', on: true }],
    facts: [fact('Searches', Array.isArray(k.spaces) ? `Design notes and standards in spaces ${k.spaces.join(', ')}` : 'Design notes and standards in all spaces the person asking can see')],
  });
  return cards;
}

// @doppel:req R43 -- one line for the panel: which sources the expert uses and where they come from (the settings, not a live check)
/**
 * `knowledge` is the stored settings ({ lessons, knowledge, code }); `teamworkGraph` whether the graph is connected;
 * `repoUrl` the repository in use when the settings name none (the one the architecture names).
 */
export function sourceSummary(knowledge = {}, { teamworkGraph = false, repoUrl = null } = {}) {
  const spaces = (xs) => (arr(xs).length ? `spaces ${arr(xs).join(', ')}` : 'all spaces');
  const repo = String(knowledge?.code?.repoUrl || repoUrl || '');
  const HOSTS = { 'github.com': 'GitHub', 'gitlab.com': 'GitLab', 'bitbucket.org': 'Bitbucket' };
  const m = /^https:\/\/([^/]+)\/(.+)$/.exec(repo);
  const repoName = m ? `${HOSTS[m[1]] ?? m[1]} ${m[2].split('/').pop()}` : '';
  return [
    { source: 'Architecture', from: 'Confluence (approved page)', on: true },
    { source: 'Lessons learnt', from: `Confluence (${spaces(knowledge?.lessons?.spaces)})${knowledge?.lessons?.jira === false ? '' : ', Jira'}`, on: true },
    { source: 'Code', from: `${repoName ? `${repoName}, ` : 'no repository set, '}Jira development information`, on: Boolean(repoName) },
    { source: 'Other knowledge', from: `Confluence (${spaces(knowledge?.knowledge?.spaces)})`, on: true },
    { source: 'Teamwork Graph', from: teamworkGraph ? 'connected' : 'not connected', on: teamworkGraph === true },
  ];
}

// @doppel:end block=settings-page
